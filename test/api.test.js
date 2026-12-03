import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp, loadDataset } from '../src/server.js';

const dataset = await loadDataset();
// Exercise the real server request listener without requiring a TCP bind.
// This adapter checks routing, serialization, status, headers and actual assets;
// the separate transport test below checks the real HTTP stack when permitted.
async function request(path, method = 'GET', data = dataset) {
  const app = createApp(data);
  return new Promise((resolve, reject) => {
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { resolve({ status: this.status, headers: this.headers, body: body?.toString() ?? '' }); },
    };
    const listener = app.listeners('request')[0];
    listener({ url: path, method }, response).catch(reject);
  });
}

test('API route integrates real data, filtering and JSON serialization', async () => {
  const response = await request('/api/dashboard?service=search&from=2026-10-30&to=2026-10-30');
  assert.equal(response.status, 200);
  assert.match(response.headers['Content-Type'], /application\/json/);
  const body = JSON.parse(response.body);
  assert.equal(body.summary.requests, 276439);
  assert.equal(body.summary.errors, 9911);
  assert.equal(body.services.length, 1);
  assert.equal(body.services[0].latestP95, 1389);
});
test('invalid API filters return 400 with recovery metadata', async () => {
  const response = await request('/api/dashboard?service=unknown');
  assert.equal(response.status, 400);
  const body = JSON.parse(response.body);
  assert.match(body.error, /recognized service/);
  assert.equal(body.meta.from, '2026-10-01');
});
test('empty API selection is 200, with unavailable rates rather than NaN', async () => {
  const response = await request('/api/dashboard?q=absent');
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).summary.errorRate, null);
  assert.doesNotMatch(response.body, /NaN|Infinity/);
});
test('page and its actual static assets are served with expected media types', async () => {
  for (const [path, type, content] of [ ['/', /text\/html/, /Operations overview/], ['/app.js', /javascript/, /fetch\(/], ['/view.js', /javascript/, /dashboardMarkup/], ['/styles.css', /text\/css/, /@media/], ['/favicon.svg', /image\/svg\+xml/, /<svg/] ]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.match(response.headers['Content-Type'], type);
    assert.match(response.body, content);
  }
});
test('allowlisted paths prevent source/raw file exposure and traversal', async () => {
  for (const path of ['/data/service-usage.json', '/src/server.js', '/package.json', '/.env', '/%2e%2e/src/server.js', '/missing']) {
    const response = await request(path);
    assert.equal(response.status, 404, path);
  }
});
test('unsupported methods and HEAD requests have correct status and body', async () => {
  const response = await request('/api/dashboard', 'POST');
  assert.equal(response.status, 405);
  assert.equal(response.headers.Allow, 'GET, HEAD');
  assert.equal((await request('/', 'HEAD')).body, '');
  assert.equal((await request('/api/dashboard', 'HEAD')).body, '');
});
test('security headers keep assets local and disallow inline executable scripts', async () => {
  const response = await request('/');
  assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.match(response.headers['Content-Security-Policy'], /script-src 'self'/);
  assert.doesNotMatch(response.headers['Content-Security-Policy'], /unsafe-inline|unsafe-eval/);
});
test('internal failures return a generic 500 without exposing internals', async () => {
  const original = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);
  try {
    const response = await request('/api/dashboard', 'GET', { meta: dataset.meta, records: null });
    assert.equal(response.status, 500);
    assert.deepEqual(JSON.parse(response.body), { error: 'Could not load the dashboard. Try again.' });
    assert.equal(logs.length, 1);
  } finally { console.error = original; }
});
test('real HTTP smoke test (requires loopback permission)', async t => {
  const server = createApp(dataset);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip(`Environment denied loopback bind: ${error.code}`);
      return;
    }
    throw error;
  }
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${base}/api/dashboard`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).summary.requests, 44229319);
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Operations overview/);
});
