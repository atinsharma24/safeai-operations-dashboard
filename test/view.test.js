import test from 'node:test';
import assert from 'node:assert/strict';
import { chartMarkup, dashboardMarkup, scopeLabel } from '../public/view.js';
import { prepareData, parseFilters, buildDashboard } from '../src/data.js';
import { loadDataset } from '../src/server.js';
const dataset = await loadDataset();
const view = query => buildDashboard(dataset, parseFilters(new URLSearchParams(query), dataset.meta));

test('view renders actual metrics with denominators, units, partial cost, and dated p95', () => {
  const html = dashboardMarkup(view(''));
  assert.match(html, /0\.38%/);
  assert.match(html, /167,518 errors \/ 44,229,319 requests/);
  assert.match(html, /\$16,713\.25/);
  assert.match(html, /238 usable costs \/ 239 observations/);
  assert.match(html, /Latest daily p95/);
  assert.match(html, /1,389/);
  assert.match(html, /Oct 30/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
});
test('view renders real review evidence and makes the inspection action available', () => {
  const html = dashboardMarkup(view(''));
  assert.match(html, /search error rate is rising/);
  assert.match(html, /0\.84% → 2\.70%/);
  assert.match(html, /42,156 errors \/ 1,564,182 requests/);
  assert.match(html, /data-service="search">Inspect search/);
  assert.match(html, /Review heuristic, not an SLA alert/);
});
test('empty view offers reset and has no misleading empty chart', () => {
  const html = dashboardMarkup(view('q=not-found'));
  assert.match(html, /No observations match/);
  assert.match(html, /data-reset/);
  assert.match(html, /Unavailable/);
  assert.doesNotMatch(html, /<svg/);
});
test('chart breaks the path at missing observations and exposes exact daily values', () => {
  const html = dashboardMarkup(view('service=web-gateway&from=2026-10-18&to=2026-10-20'));
  assert.equal((html.match(/class="chart-line"/g) || []).length, 2);
  assert.equal((html.match(/class="chart-point"/g) || []).length, 2);
  assert.match(html, /Daily weighted error rate/);
  assert.match(html, /aria-label="Daily usage values"/);
  assert.match(html, /Oct 19<\/th><td>Unavailable<\/td>/);
});
test('single-day chart never emits invalid coordinates and null p95 stays unavailable', () => {
  const html = dashboardMarkup(view('service=media-resize&from=2026-10-05&to=2026-10-05'));
  assert.equal((html.match(/class="chart-point"/g) || []).length, 1);
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.match(html, /<td>Unavailable<span class="cell-note">Oct 5/);
});
test('compact charts retain every daily point, zero-based scale and readable endpoint ticks', () => {
  const data = view('service=search');
  for (const width of [280, 345, 960]) {
    const html = chartMarkup(data.daily, width);
    assert.match(html, new RegExp(`viewBox="0 0 ${width} `));
    assert.equal((html.match(/class="chart-point"/g) || []).length, 30);
    const points = [...html.matchAll(/cx="([\d.]+)" cy="([\d.]+)"/g)].map(match => match.slice(1).map(Number));
    const height = width < 560 ? 220 : 240;
    const baseline = height - 42;
    const max = Math.max(0.4, ...data.daily.map(day => day.errorRate * 100)) * 1.15;
    points.forEach(([x, y], i) => {
      assert(x >= 0 && x <= width);
      assert.equal(y, baseline - data.daily[i].errorRate * 100 / max * (height - 24 - 42));
    });
    const dateTicks = [...html.matchAll(/<text class="axis-label"[^>]*>Oct \d+<\/text>/g)].map(match => match[0]);
    assert.equal(dateTicks.length, width < 560 ? 3 : 5);
    assert.match(dateTicks[0], />Oct 1</);
    assert.match(dateTicks.at(-1), />Oct 30</);
    assert.match(html, />0\.00%<\/text>/);
    assert.match(html, /Oct 30: 3\.59%; 9,911 errors \/ 276,439 requests/);
  }
});
test('compact missing-day chart still breaks paths and service table describes keyboard scrolling', () => {
  const data = view('service=web-gateway&from=2026-10-18&to=2026-10-20');
  const chart = chartMarkup(data.daily, 280);
  assert.equal((chart.match(/class="chart-line"/g) || []).length, 2);
  assert.equal((chart.match(/class="chart-point"/g) || []).length, 2);
  const html = dashboardMarkup(data);
  assert.match(html, /id="service-scroll-hint"/);
  assert.match(html, /focus the table and use ← →/);
  assert.match(html, /tabindex="0" role="region" aria-label="Service usage breakdown" aria-describedby="service-scroll-hint"/);
});
test('source-derived region and audit text are HTML escaped', () => {
  const source = prepareData([{ date: '2026-10-01', service: 'search', region: '<img src=x onerror="alert(1)">', requests: 10, errors: 0, cost_usd: 1, p95_ms: 10 }]);
  const html = dashboardMarkup(buildDashboard(source, { service: '', q: '', from: '2026-10-01', to: '2026-10-01' }));
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});
test('applied scope exposes exact dates and search without treating it as HTML', () => {
  const label = scopeLabel(view('service=search&from=2026-10-01&to=2026-10-07&q=south'));
  assert.equal(label, 'Oct 1–Oct 7, 2026 · search · “south”');
});
