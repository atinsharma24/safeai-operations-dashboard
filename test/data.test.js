import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { prepareData, summarize, parseFilters, buildDashboard, findAttention, isDate, FilterError } from '../src/data.js';
import { loadDataset } from '../src/server.js';

const dataset = await loadDataset();
const filters = query => parseFilters(new URLSearchParams(query), dataset.meta);
const row = overrides => ({ date: '2026-10-01', service: 'search', region: 'ap-southeast-1', requests: 100, errors: 1, p95_ms: 200, cost_usd: 1.23, ...overrides });

test('raw assignment data is preserved byte-for-byte', async () => {
  const bytes = await readFile(new URL('../data/service-usage.json', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'b819e48538d09905f4a7a8b7c9cafab2da390ae0dc642480c698ec87220412c3');
});
test('audit finds actual duplicate, ambiguous service, nulls, negative cost, and date disorder', () => {
  assert.equal(dataset.quality.rawRows, 241);
  assert.equal(dataset.quality.retainedRows, 239);
  assert.equal(dataset.quality.duplicates, 1);
  assert.equal(dataset.quality.quarantined, 1);
  assert.equal(dataset.quality.outOfOrder, 1);
  assert.deepEqual(dataset.quality.issues.map(i => [i.type, i.row]).sort(), [ ['duplicate', 91], ['quarantined', 152], ['latency', 38], ['cost', 67], ['latency', 114] ].sort());
  assert.equal(dataset.records.some(r => r.service === 'Payments-API'), false);
  assert.equal(dataset.records.filter(r => r.service === 'payments-api').length, 30);
  assert.equal(dataset.records.filter(r => r.service === 'web-gateway').length, 29);
});
test('negative cost is not flipped, zero-filled, or allowed to discard valid traffic', () => {
  const record = dataset.records.find(r => r.date === '2026-10-09' && r.service === 'search');
  assert.equal(record.costCents, null);
  assert.equal(record.requests, 273809);
  assert.equal(record.errors, 1695);
});
test('missing daily p95 remains unavailable; valid traffic/cost is retained', () => {
  const record = dataset.records.find(r => r.date === '2026-10-05' && r.service === 'media-resize');
  assert.equal(record.p95_ms, null);
  assert.equal(record.costCents, 7688);
  assert.equal(record.requests, 56975);
});
test('duplicate identity ignores property order and does not mutate input', () => {
  const first = row();
  const second = Object.fromEntries(Object.entries(first).reverse());
  const input = [first, second];
  const snapshot = structuredClone(input);
  const result = prepareData(input);
  assert.equal(result.records.length, 1);
  assert.equal(result.quality.duplicates, 1);
  assert.deepEqual(input, snapshot);
});
test('conflicting date/service/region observations are all quarantined', () => {
  const result = prepareData([row(), row({ requests: 200 })]);
  assert.equal(result.records.length, 0);
  assert.equal(result.quality.quarantined, 2);
  assert.equal(result.quality.issues.every(i => i.type === 'conflict'), true);
});
test('strict dates reject rolled dates and unrecognized identities are not normalized', () => {
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2024-02-29'), true);
  assert.equal(isDate('2026-10-1'), false);
  const result = prepareData([row({ date: '2026-02-29' }), row({ service: 'Payments-API' }), row({ region: '' })]);
  assert.equal(result.quality.quarantined, 3);
  assert.equal(result.records.length, 0);
  assert.throws(() => prepareData({}), /array/);
});
test('invalid request/error pairs are excluded together without numeric coercion', () => {
  for (const values of [{ requests: -1 }, { errors: -1 }, { requests: '100' }, { requests: 1.5 }, { errors: 101 }, { errors: null }, { requests: Infinity }, { requests: Number.MAX_SAFE_INTEGER + 1 }]) {
    const result = prepareData([row(values)]);
    assert.equal(result.records[0].requests, null);
    assert.equal(result.records[0].errors, null);
    assert.equal(summarize(result.records).errorRate, null);
    assert.equal(summarize(result.records).costCents, 123);
  }
});
test('weighted error rate uses total requests, not an average of row rates', () => {
  const result = prepareData([row({ requests: 10, errors: 5 }), row({ date: '2026-10-02', requests: 990, errors: 0 })]);
  assert.equal(summarize(result.records).errorRate, 0.005);
});
test('zero denominators and no observations have unavailable rates/costs', () => {
  const zero = summarize(prepareData([row({ requests: 0, errors: 0, cost_usd: 0 })]).records);
  assert.equal(zero.errorRate, null);
  assert.equal(zero.costCents, 0);
  assert.equal(zero.latencyRows, 0);
  const empty = summarize([]);
  assert.equal(empty.errorRate, null);
  assert.equal(empty.costCents, null);
  assert.equal(empty.requests, 0);
});
test('USD values are summed as integer cents', () => {
  const result = prepareData([row({ cost_usd: 0.1 }), row({ date: '2026-10-02', cost_usd: 0.2 })]);
  assert.equal(summarize(result.records).costCents, 30);
});
test('nonfinite and negative latency/cost are unavailable, rather than imputed', () => {
  for (const value of [-1, null, Infinity, '20']) {
    const record = prepareData([row({ p95_ms: value, cost_usd: value })]).records[0];
    assert.equal(record.p95_ms, null);
    assert.equal(record.costCents, null);
  }
});
test('full dataset totals are independently reconciled', () => {
  const result = buildDashboard(dataset, filters(''));
  assert.equal(result.summary.requests, 44229319);
  assert.equal(result.summary.errors, 167518);
  assert.equal(result.summary.errorRate, 167518 / 44229319);
  assert.equal(result.summary.costCents, 1671325);
  assert.equal(result.summary.costRows, 238);
  assert.equal(result.summary.latencyRows, 237);
  assert.equal(result.services.reduce((sum, s) => sum + s.requests, 0), result.summary.requests);
  assert.equal(result.daily.reduce((sum, d) => sum + d.errors, 0), result.summary.errors);
});
test('date range is inclusive, search is case-insensitive, and filters intersect', () => {
  const result = buildDashboard(dataset, filters('service=search&from=2026-10-09&to=2026-10-09&q=AP-SOUTHEAST'));
  assert.equal(result.summary.rows, 1);
  assert.equal(result.summary.requests, 273809);
  assert.equal(result.summary.costCents, null);
  assert.equal(result.services[0].latestP95, 248);
  assert.equal(result.daily.length, 1);
  assert.equal(result.attention.flags.length, 0);
});
test('unobserved day stays a gap, with no synthetic zero rate', () => {
  const result = buildDashboard(dataset, filters('service=web-gateway&from=2026-10-18&to=2026-10-20'));
  assert.equal(result.summary.rows, 2);
  assert.equal(result.daily[1].rows, 0);
  assert.equal(result.daily[1].errorRate, null);
  assert.equal(result.daily[1].costCents, null);
});
test('empty search and empty prepared data return understandable empty results', () => {
  const result = buildDashboard(dataset, filters('q=no-such-region'));
  assert.equal(result.services.length, 0);
  assert.equal(result.summary.rows, 0);
  assert.equal(result.summary.errorRate, null);
  assert.equal(result.daily.length, 30);
  assert.equal(result.attention.eligible, 0);
  assert.equal(prepareData([]).meta.from, null);
});
test('latest daily p95 is dated and never averaged across dates or regions', () => {
  const result = buildDashboard(dataset, filters('service=search'));
  assert.equal(result.services[0].latestP95, 1389);
  assert.equal(result.services[0].latestDate, '2026-10-30');
  const missing = buildDashboard(dataset, filters('service=auth-api&from=2026-10-14&to=2026-10-15'));
  assert.equal(missing.services[0].latestP95, null);
  const multi = prepareData([row(), row({ region: 'eu-west-1', p95_ms: 500 })]);
  const combined = buildDashboard(multi, { service: '', q: '', from: '2026-10-01', to: '2026-10-01' });
  assert.equal(combined.services[0].latestP95, null);
});
test('invalid, unknown, repeated, reversed and out-of-bounds filters are rejected', () => {
  for (const query of ['service=Payments-API', 'from=2026-10-31', 'to=2026-09-30', 'from=2026-10-20&to=2026-10-10', 'from=2026-02-30', 'region=x', 'service=search&service=ledger', `q=${'a'.repeat(101)}`]) {
    assert.throws(() => filters(query), FilterError, query);
  }
});
test('review signal identifies search with exact window evidence', () => {
  const result = buildDashboard(dataset, filters(''));
  assert.equal(result.attention.eligible, 7);
  assert.equal(result.attention.flags.length, 1);
  const flag = result.attention.flags[0];
  assert.equal(flag.service, 'search');
  assert.equal(flag.recent.errors, 42156);
  assert.equal(flag.recent.requests, 1564182);
  assert.equal(flag.prior.errors, 13495);
  assert.equal(flag.prior.requests, 1605568);
  assert.deepEqual(result.attention.windows, { recentFrom: '2026-10-24', recentTo: '2026-10-30', priorFrom: '2026-10-17', priorTo: '2026-10-23' });
});
test('review requires 14 selected days and complete per-service observation windows', () => {
  assert.equal(buildDashboard(dataset, filters('from=2026-10-18')).attention.flags.length, 0);
  assert.equal(buildDashboard(dataset, filters('service=web-gateway')).attention.eligible, 0);
  const incomplete = dataset.records.filter(r => !(r.service === 'search' && r.date === '2026-10-29'));
  assert.equal(findAttention(incomplete, '2026-10-01', '2026-10-30').flags.length, 0);
});
test('review thresholds require material absolute change and enough errors', () => {
  const series = (priorErrors, recentErrors, requests = 10000) => Array.from({ length: 14 }, (_, i) => row({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, requests, errors: i < 7 ? priorErrors : recentErrors }));
  const signal = values => findAttention(prepareData(values).records, '2026-10-01', '2026-10-14');
  assert.equal(signal(series(10, 50)).flags.length, 1);
  assert.equal(signal(series(1, 2)).flags.length, 0);
  assert.equal(signal(series(50, 60)).flags.length, 0);
  assert.equal(signal(series(0, 10, 100)).flags.length, 0);
  assert.equal(signal(series(0, 50)).flags[0].ratio, null);
});
