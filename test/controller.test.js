// This is a lightweight DOM adapter, not a browser/layout test. It exercises
// the real app controller and renderer against the real in-process API listener.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { chartMarkup, dashboardMarkup, scopeLabel } from '../public/view.js';
import { createApp, loadDataset } from '../src/server.js';
const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/^import .*?;\n/, '');
const dataset = await loadDataset();
class Element {
  constructor() { this.value = ''; this.hidden = false; this.innerHTML = ''; this.textContent = ''; this.children = []; this.attributes = {}; this.events = {}; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(key, listener) { this.events[key] = listener; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
}
const settle = () => new Promise(resolve => setImmediate(resolve));
async function waitUntil(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) { if (predicate()) return; await settle(); }
  throw new Error('Controller did not settle.');
}
function setup(search = '') {
  const ids = ['dashboard', 'filters', 'service', 'q', 'from', 'to', 'status', 'error', 'scope', 'reset'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const server = createApp(dataset);
  let shouldFail = false;
  const urls = [];
  const apiFetch = async url => {
    urls.push(url);
    if (shouldFail) throw new Error('Network unavailable');
    return new Promise((resolve, reject) => {
      const response = {
        writeHead(status) { this.status = status; },
        end(body) { resolve({ ok: this.status >= 200 && this.status < 300, json: async () => JSON.parse(body) }); },
      };
      server.listeners('request')[0]({ method: 'GET', url }, response).catch(reject);
    });
  };
  const location = { search, pathname: '/', hash: '' };
  const observers = [];
  const context = {
    document: { querySelector: selector => elements[selector.slice(1)], createElement: () => new Element() },
    chartMarkup, dashboardMarkup, scopeLabel, fetch: apiFetch, AbortController, URLSearchParams, location,
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
      disconnect() { this.targets = []; }
      observe(target) { this.targets.push(target); }
    },
    FormData: class { *[Symbol.iterator]() { for (const key of ['service', 'q', 'from', 'to']) yield [key, elements[key].value]; } },
    history: { replaceState(_state, _title, url) { location.result = url; } },
    window: { addEventListener() {} },
  };
  vm.runInNewContext(source, context, { filename: 'public/app.js' });
  return { elements, urls, location, observers, fail(value) { shouldFail = value; } };
}

test('controller bootstraps real data, populates services and renders the full scope', async () => {
  const { elements: e, location } = setup();
  assert.equal(e.dashboard.attributes['aria-busy'], 'true');
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.error.hidden, true);
  assert.equal(e.dashboard.hidden, false);
  assert.equal(e.service.children.length, 9);
  assert.equal(e.from.min, '2026-10-01');
  assert.equal(e.to.max, '2026-10-30');
  assert.equal(e.status.textContent, '239 observations shown');
  assert.match(e.dashboard.innerHTML, /\$16,713\.25/);
  assert.match(location.result, /from=2026-10-01/);
});
test('controller applies date/service/search filters, renders empty state, and resets', async () => {
  const { elements: e, urls } = setup();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  e.service.value = 'search'; e.from.value = '2026-10-09'; e.to.value = '2026-10-09'; e.q.value = 'southeast';
  e.filters.events.submit({ preventDefault() {} });
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.match(urls.at(-1), /service=search/);
  assert.equal(e.status.textContent, '1 observations shown');
  assert.match(e.dashboard.innerHTML, /273,809 recorded requests/);
  assert.match(e.dashboard.innerHTML, /0 usable costs \/ 1 observations/);
  e.q.value = 'no-match'; e.filters.events.submit({ preventDefault() {} });
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.match(e.dashboard.innerHTML, /No observations match/);
  e.reset.events.click();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.status.textContent, '239 observations shown');
  assert.equal(e.q.value, '');
});
test('controller hides stale data on network failure and Retry recovers real results', async () => {
  const app = setup(); const e = app.elements;
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  app.fail(true); e.reset.events.click();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.dashboard.hidden, true);
  assert.equal(e.error.hidden, false);
  assert.equal(e.error.children[0].textContent, 'Network unavailable');
  app.fail(false); e.error.children[1].events.click();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.error.hidden, true);
  assert.equal(e.dashboard.hidden, false);
  assert.equal(e.status.textContent, '239 observations shown');
});
test('controller handles invalid URL filters with recovery metadata and reset', async () => {
  const { elements: e } = setup('?service=unknown');
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.dashboard.hidden, true);
  assert.equal(e.service.children.length, 9);
  assert.match(e.error.children[0].textContent, /recognized service/);
  e.error.children[2].events.click();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.equal(e.dashboard.hidden, false);
  assert.equal(e.error.hidden, true);
});
test('delegated flag link opens, focuses and scrolls to the current explanation after rerender', async () => {
  const { elements: e, location } = setup();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  for (let render = 0; render < 2; render++) {
    const summary = { focus(options) { this.options = options; } };
    const details = { open: false, querySelector: () => summary, scrollIntoView(options) { this.scrolled = options.block; } };
    e['signal-method'] = details;
    let prevented = false;
    e.dashboard.events.click({
      target: { closest: selector => selector === 'a[href="#signal-method"]' ? {} : null },
      preventDefault() { prevented = true; },
    });
    assert(prevented);
    assert(details.open);
    assert(summary.options.preventScroll);
    assert.equal(details.scrolled, 'start');
    assert.equal(location.result, '/#signal-method');
    e.reset.events.click();
    await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  }
});
test('layout observation resizes the full chart and exposes scroll instructions only on overflow', async () => {
  const { elements: e, observers } = setup();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  const chart = { matches: selector => selector === '.chart-scroll' };
  const table = { matches: selector => selector === '.services-panel .table-scroll', scrollWidth: 724, clientWidth: 296 };
  e['service-scroll-hint'] = {};
  // The DOM adapter resolves selectors by dropping their first character.
  e['chart-scroll'] = chart;
  e['services-panel .table-scroll'] = table;
  e.reset.events.click();
  await waitUntil(() => e.dashboard.attributes['aria-busy'] === 'false');
  assert.deepEqual(observers[0].targets, [chart, table]);
  observers[0].callback([{ target: chart, contentRect: { width: 280 } }, { target: table, contentRect: { width: 296 } }]);
  assert.match(chart.innerHTML, /viewBox="0 0 280 220"/);
  assert.equal(e['service-scroll-hint'].hidden, false);
  table.clientWidth = 1000;
  observers[0].callback([{ target: table, contentRect: { width: 1000 } }]);
  assert.equal(e['service-scroll-hint'].hidden, true);
});
