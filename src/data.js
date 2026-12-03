// These eight unambiguous names occur consistently in the assignment data.
// Do not guess which service an unfamiliar spelling was meant to identify.
export const SERVICES = Object.freeze([
  'auth-api', 'ledger', 'media-resize', 'notifications',
  'payments-api', 'reports', 'search', 'web-gateway',
]);
const DAY = 86_400_000;
export const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const dayNumber = date => Date.parse(date) / DAY;
const dateAt = day => new Date(day * DAY).toISOString().slice(0, 10);
const nonnegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function prepareData(raw) {
  if (!Array.isArray(raw)) throw new Error('Expected an array of usage records.');
  const issues = [];
  const groups = new Map();
  const seen = new Map();
  let duplicates = 0;
  let quarantined = 0;
  let outOfOrder = 0;
  let previousDate;
  const issue = (type, row, record, message) => issues.push({
    type, row, date: record?.date ?? null, service: record?.service ?? null, message,
  });
  raw.forEach((record, index) => {
    const row = index + 1;
    if (isDate(record?.date)) {
      if (previousDate && record.date < previousDate) outOfOrder++;
      previousDate = record.date;
    }
    if (!record || !isDate(record.date) || !SERVICES.includes(record.service)
      || typeof record.region !== 'string' || !record.region.trim()) {
      quarantined++;
      issue('quarantined', row, record, 'Unrecognized service or invalid date/region; entire row excluded. No inferred service mapping.');
      return;
    }
    const fingerprint = JSON.stringify(Object.keys(record).sort().map(key => [key, record[key]]));
    if (seen.has(fingerprint)) {
      duplicates++;
      issue('duplicate', row, record, `Exact duplicate of row ${seen.get(fingerprint)}; counted once.`);
      return;
    }
    seen.set(fingerprint, row);
    const key = JSON.stringify([record.date, record.service, record.region]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ record, row });
  });
  const records = [];
  for (const entries of groups.values()) {
    // A conflicting observation is not a second independent traffic bucket.
    if (entries.length > 1) {
      for (const { record, row } of entries) {
        quarantined++;
        issue('conflict', row, record, 'Conflicting date/service/region key; all conflicting observations excluded.');
      }
      continue;
    }
    const { record, row } = entries[0];
    const countsValid = count(record.requests) && count(record.errors) && record.errors <= record.requests;
    const costValid = nonnegative(record.cost_usd);
    const latencyValid = nonnegative(record.p95_ms) && record.requests !== 0;
    if (!countsValid) issue('counts', row, record, 'Invalid request/error pair; both excluded from traffic and error-rate calculations.');
    if (!costValid) issue('cost', row, record, 'Cost unavailable or negative; excluded from recorded nonnegative cost subtotal. A negative may be a credit; meaning is unconfirmed.');
    if (!latencyValid) issue('latency', row, record, 'Daily p95 unavailable or invalid; no replacement value.');
    records.push({
      date: record.date, service: record.service, region: record.region,
      requests: countsValid ? record.requests : null, errors: countsValid ? record.errors : null,
      p95_ms: latencyValid ? record.p95_ms : null,
      costCents: costValid ? Math.round(record.cost_usd * 100) : null,
    });
  }
  records.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service) || a.region.localeCompare(b.region));
  const dates = [...new Set(records.map(r => r.date))];
  return {
    records,
    meta: { from: dates[0] ?? null, to: dates.at(-1) ?? null, services: SERVICES, days: dates.length },
    quality: { rawRows: raw.length, retainedRows: records.length, duplicates, quarantined, outOfOrder, issues },
  };
}

export function summarize(records) {
  const validCounts = records.filter(r => r.requests !== null && r.errors !== null);
  const requests = validCounts.reduce((sum, r) => sum + r.requests, 0);
  const errors = validCounts.reduce((sum, r) => sum + r.errors, 0);
  const costs = records.filter(r => r.costCents !== null);
  return {
    rows: records.length, countRows: validCounts.length,
    requests, errors, errorRate: requests > 0 ? errors / requests : null,
    costCents: costs.length ? costs.reduce((sum, r) => sum + r.costCents, 0) : null,
    costRows: costs.length, latencyRows: records.filter(r => r.p95_ms !== null).length,
    observedDays: new Set(records.map(r => r.date)).size,
  };
}

export class FilterError extends Error {}
export function parseFilters(params, meta) {
  for (const key of params.keys()) {
    if (!['service', 'from', 'to', 'q'].includes(key)) throw new FilterError(`Unknown filter: ${key}`);
    if (params.getAll(key).length !== 1) throw new FilterError(`Repeated filter: ${key}`);
  }
  const service = params.get('service') || '';
  const from = params.get('from') || meta.from;
  const to = params.get('to') || meta.to;
  const q = (params.get('q') || '').trim();
  if (service && !SERVICES.includes(service)) throw new FilterError('Choose a recognized service.');
  if (!isDate(from) || !isDate(to) || from > to) throw new FilterError('Use valid inclusive dates with the start on or before the end.');
  if (from < meta.from || to > meta.to) throw new FilterError(`Dates must be within ${meta.from} and ${meta.to}.`);
  if (q.length > 100) throw new FilterError('Search must be 100 characters or fewer.');
  return { service, from, to, q };
}

export function findAttention(records, from, to) {
  if (dayNumber(to) - dayNumber(from) + 1 < 14) return { eligible: 0, flags: [], windows: null };
  const recentFrom = dateAt(dayNumber(to) - 6);
  const priorFrom = dateAt(dayNumber(to) - 13);
  const priorTo = dateAt(dayNumber(to) - 7);
  const flags = [];
  let eligible = 0;
  for (const service of SERVICES) {
    const rows = records.filter(r => r.service === service && r.requests !== null && r.errors !== null);
    const recentRows = rows.filter(r => r.date >= recentFrom && r.date <= to);
    const priorRows = rows.filter(r => r.date >= priorFrom && r.date <= priorTo);
    const recent = summarize(recentRows);
    const prior = summarize(priorRows);
    if (recent.observedDays !== 7 || prior.observedDays !== 7 || recent.errorRate === null || prior.errorRate === null) continue;
    eligible++;
    const delta = recent.errorRate - prior.errorRate;
    if (recent.errors >= 100 && delta >= 0.003 && recent.errorRate >= prior.errorRate * 1.5) {
      flags.push({ service, recent, prior, delta, ratio: prior.errorRate > 0 ? recent.errorRate / prior.errorRate : null });
    }
  }
  flags.sort((a, b) => b.delta - a.delta);
  return { eligible, flags, windows: { recentFrom, recentTo: to, priorFrom, priorTo } };
}

export function buildDashboard(dataset, filters) {
  const query = filters.q.toLowerCase();
  const records = dataset.records.filter(r => r.date >= filters.from && r.date <= filters.to
    && (!filters.service || r.service === filters.service)
    && (!query || `${r.service} ${r.region}`.toLowerCase().includes(query)));
  const days = dayNumber(filters.to) - dayNumber(filters.from) + 1;
  const services = [...new Set(records.map(r => r.service))].map(service => {
    const rows = records.filter(r => r.service === service);
    const latestDate = rows.at(-1).date;
    const latest = rows.filter(r => r.date === latestDate);
    return {
      service, regions: [...new Set(rows.map(r => r.region))], ...summarize(rows),
      latestP95: latest.length === 1 ? latest[0].p95_ms : null,
      latestDate,
    };
  }).sort((a, b) => b.errors - a.errors || a.service.localeCompare(b.service));
  const daily = Array.from({ length: days }, (_, i) => {
    const date = dateAt(dayNumber(filters.from) + i);
    return { date, ...summarize(records.filter(r => r.date === date)) };
  });
  return {
    meta: dataset.meta, quality: dataset.quality, filters, days,
    summary: summarize(records), services, daily,
    attention: findAttention(records, filters.from, filters.to),
  };
}
