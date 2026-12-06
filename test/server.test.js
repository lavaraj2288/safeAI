import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, loadDataset } from '../src/localServer.js';
import healthHandler from '../api/health.js';
import usageHandler from '../api/usage.js';

async function withServer(run) {
  const cleanedData = loadDataset();
  const server = createServer({ cleanedData });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

function invokeHandler(handler, url, method = 'GET') {
  return new Promise((resolve) => {
    let statusCode = 200;
    const req = { method, url };
    const res = {
      writeHead(code) {
        statusCode = code;
      },
      end(body) {
        resolve({ statusCode, body: JSON.parse(body) });
      },
    };
    handler(req, res);
  });
}

test('GET /api/health returns row counts', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.rawRowCount, 241);
    assert.equal(body.rowsLoaded, 239);
  });
});

test('GET /api/usage supports service, date range, and search filters', async () => {
  await withServer(async (baseUrl) => {
    const res = await fetch(
      `${baseUrl}/api/usage?service=search&startDate=2026-10-21&endDate=2026-10-30`
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.services.length, 1);
    assert.equal(body.services[0].service, 'search');
    assert.equal(body.daily.length, 10);
    assert.ok(body.summary.errorRatePct > 1.5);
  });
});

test('GET /api/usage validates date parameters and returns 404 on unknown API routes', async () => {
  await withServer(async (baseUrl) => {
    const badDate = await fetch(`${baseUrl}/api/usage?startDate=10-01-2026`);
    assert.equal(badDate.status, 400);

    const invertedRange = await fetch(
      `${baseUrl}/api/usage?startDate=2026-10-20&endDate=2026-10-10`
    );
    assert.equal(invertedRange.status, 400);

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
  });
});

test('Vercel serverless handlers /api/health and /api/usage return expected responses', async () => {
  const health = await invokeHandler(healthHandler, '/api/health');
  assert.equal(health.statusCode, 200);
  assert.equal(health.body.rowsLoaded, 239);

  const usage = await invokeHandler(usageHandler, '/api/usage?service=search');
  assert.equal(usage.statusCode, 200);
  assert.equal(usage.body.services.length, 1);
  assert.equal(usage.body.services[0].service, 'search');
});
