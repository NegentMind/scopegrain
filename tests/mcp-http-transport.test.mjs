// SPDX-License-Identifier: Apache-2.0
// HTTP transport (opt-in): binds loopback only, refuses a non-loopback Host
// (anti-DNS-rebinding, same posture as the local API) and serves a real
// MCP initialize over Streamable HTTP with JSON responses.
// Guard parity with the view server (task 650, audit 425 MEDIA-1): a foreign
// Origin is rejected with the typed 421 before the transport, and write
// tools (readOnlyHint:false) are disabled over HTTP unless the server was
// started with the --allow-write opt-in. The shared stateless transport
// serves one request per server instance in practice, so each scenario
// below starts a fresh ephemeral server and makes its single request first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startMCPHttpServer } from '../src/mcp/server.mjs';
import { listGoals } from '../src/core/worklog.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

function post(port, host, body, origin, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const headers = {
      host, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders,
    };
    if (origin !== undefined) headers.origin = origin;
    const req = http.request({
      host: '127.0.0.1', port, path: '/mcp', method: 'POST',
      headers,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
    req.end(JSON.stringify(body));
  });
}

test('http transport refuses a non-loopback Host and serves a loopback initialize', async () => {
  const { dir, ctx } = bootstrappedCtx();
  let server;
  try {
    server = await startMCPHttpServer({ project: ctx.projectRoot, port: 0 });
    const { port, address } = server.address();
    assert.equal(address, '127.0.0.1');

    const bad = await post(port, 'evil.example.com',
      { jsonrpc: '2.0', id: 1, method: 'ping' });
    assert.equal(bad.status, 421);
    assert.equal(JSON.parse(bad.body).error.code, 'MISDIRECTED_REQUEST');

    const init = await post(port, `127.0.0.1:${port}`, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {},
        clientInfo: { name: 't', version: '1' } },
    });
    assert.equal(init.status, 200);
    const parsed = JSON.parse(init.body);
    assert.equal(parsed.jsonrpc, '2.0');
    assert.ok(parsed.result, 'initialize returns a result');
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
    cleanup(dir);
  }
});

// Starts a fresh ephemeral HTTP server, hands {port, ctx} to fn, closes.
async function withHttpServer(options, fn) {
  const { dir, ctx } = bootstrappedCtx(undefined, { includeNative: true });
  let server;
  try {
    server = await startMCPHttpServer({
      project: ctx.projectRoot, port: 0, ...options,
    });
    await fn(server.address().port, ctx, server);
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
    cleanup(dir);
  }
}

function toolCall(name, args) {
  return { jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: args } };
}

test('http transport rejects a foreign Origin before the transport', async () => {
  await withHttpServer({}, async (port) => {
    const bad = await post(port, `127.0.0.1:${port}`,
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      'https://evil.example.com');
    assert.equal(bad.status, 421);
    assert.equal(JSON.parse(bad.body).error.code, 'MISDIRECTED_REQUEST');
  });
});

test('http transport accepts a loopback Origin', async () => {
  await withHttpServer({}, async (port) => {
    const ok = await post(port, `127.0.0.1:${port}`,
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      `http://127.0.0.1:${port}`);
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body).result, {});
  });
});

test('http transport disables write tools without the opt-in', async () => {
  await withHttpServer({}, async (port, ctx) => {
    const res = await post(port, `127.0.0.1:${port}`,
      toolCall('scopegrain_goal_create', { title: 'must not persist' }));
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body);
    assert.equal(parsed.result.isError, true);
    const payload = JSON.parse(parsed.result.content[0].text).error;
    assert.equal(payload.code, 'WRITE_DISABLED');
    assert.match(payload.message, /allow-write/);
    assert.equal(listGoals(ctx).goals.length, 0,
      'blocked write must not reach the backend');
  });
});

test('http transport disables verify_run without the allow-write opt-in', async () => {
  await withHttpServer({}, async (port) => {
    const res = await post(port, `127.0.0.1:${port}`,
      toolCall('scopegrain_verify_run', { id: `vc${'0'.repeat(12)}` }));
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body);
    assert.equal(parsed.result.isError, true);
    const payload = JSON.parse(parsed.result.content[0].text).error;
    assert.equal(payload.code, 'WRITE_DISABLED');
    assert.match(payload.message, /allow-write/);
  });
});

test('http transport accepts write tools with the allow-write opt-in and token', async () => {
  await withHttpServer({ allowWrite: true }, async (port, ctx, server) => {
    assert.match(server.writeToken, /^[0-9a-f]{64}$/);
    const res = await post(port, `127.0.0.1:${port}`,
      toolCall('scopegrain_goal_create', { title: 'opted in' }),
      undefined,
      { 'X-Scopegrain-Write-Token': server.writeToken });
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body);
    assert.notEqual(parsed.result.isError, true);
    const created = JSON.parse(parsed.result.content[0].text);
    assert.equal(created.title, 'opted in');
    assert.equal(listGoals(ctx).goals.length, 1);
  });
});

test('http transport serves read tools without the opt-in', async () => {
  await withHttpServer({}, async (port) => {
    const res = await post(port, `127.0.0.1:${port}`,
      toolCall('scopegrain_status', {}));
    assert.equal(res.status, 200);
    const parsed = JSON.parse(res.body);
    assert.notEqual(parsed.result.isError, true);
    const status = JSON.parse(parsed.result.content[0].text);
    assert.equal(status.status, 'ready');
  });
});
