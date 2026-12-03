import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { prepareData, parseFilters, buildDashboard, FilterError } from './data.js';

const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/view.js', ['view.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Cache-Control': 'no-store',
};

export function createApp(dataset) {
  return http.createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': type, ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, value, extra) => send(status, 'application/json; charset=utf-8', JSON.stringify(value), extra);
    try {
      if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'Use GET or HEAD.' }, { Allow: 'GET, HEAD' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/dashboard') {
        try {
          return json(200, buildDashboard(dataset, parseFilters(url.searchParams, dataset.meta)));
        } catch (error) {
          if (error instanceof FilterError) return json(400, { error: error.message, meta: dataset.meta });
          throw error;
        }
      }
      const asset = publicFiles.get(url.pathname);
      if (!asset) return json(404, { error: 'Not found.' });
      const body = await readFile(new URL(`../public/${asset[0]}`, import.meta.url));
      send(200, asset[1], body);
    } catch (error) {
      console.error('Request failed:', error.message);
      json(500, { error: 'Could not load the dashboard. Try again.' });
    }
  });
}

export async function loadDataset() {
  return prepareData(JSON.parse(await readFile(new URL('../data/service-usage.json', import.meta.url), 'utf8')));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const dataset = await loadDataset();
    if (!dataset.records.length) throw new Error('No usable records in the source dataset.');
    const port = Number(process.env.PORT ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
    const server = createApp(dataset);
    server.on('error', error => { console.error(`Could not start: ${error.message}`); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log(`SafeAI operations: http://127.0.0.1:${port}`));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } catch (error) {
    console.error(`Could not start: ${error.message}`);
    process.exitCode = 1;
  }
}
