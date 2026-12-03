import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import handler from "../api/dashboard.js";

test("hosting adapter serves the same dashboard and rejects invalid filters", async () => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/dashboard`;
    const response = await fetch(base);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.summary.requests, 44229319);
    assert.equal(data.services.length, 8);
    const invalid = await fetch(`${base}?service=unknown`);
    assert.equal(invalid.status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
