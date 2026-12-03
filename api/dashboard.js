import { createApp, loadDataset } from "../src/server.js";

// Vercel invokes the same request handler used by the local HTTP server.
const handler = loadDataset().then(dataset => createApp(dataset).listeners("request")[0]);

export default async function dashboard(req, res) {
  return (await handler)(req, res);
}
