// SPDX-License-Identifier: Apache-2.0
// Task 3431b3e2: MCP HTTP security - per-startup write token required for
// mutating tool calls (including a loopback Origin on another port), read
// calls stay token-free, server timeout/connection bounds and body cap
// parity with the local API server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadLimits } from '../src/core/policy.mjs';
import {
  MCP_HTTP_HEADERS_TIMEOUT_MS, MCP_HTTP_KEEP_ALIVE_TIMEOUT_MS,
  MCP_HTTP_MAX_CONNECTIONS, MCP_HTTP_REQUEST_TIMEOUT_MS,
  MCP_WRITE_TOKEN_HEADER, startMCPHttpServer,
} from '../src/mcp/server.mjs';
import { listGoals } from '../src/core/worklog.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

function post(port, body, { host, origin, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path: '/mcp', method: 'POST',
      headers: {
        host: host ?? `127.0.0.1:${port}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'content-length': Buffer.byteLength(raw),
        ...(origin === undefined ? {} : { origin }),
        ...headers,
      },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
    req.end(raw);
  });
}

async function withServer(options, fn) {
  const { dir, ctx } = bootstrappedCtx();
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

const toolCall = (name, args = {}) => ({
  jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name, arguments: args },
});

test('MCP HTTP applies API parity server bounds and body cap', async () => {
  await withServer({}, async (port, _ctx, server) => {
    assert.equal(server.headersTimeout, MCP_HTTP_HEADERS_TIMEOUT_MS);
    assert.equal(server.headersTimeout, 10000);
    assert.equal(server.requestTimeout, MCP_HTTP_REQUEST_TIMEOUT_MS);
    assert.equal(server.requestTimeout, 30000);
    assert.equal(server.keepAliveTimeout, MCP_HTTP_KEEP_ALIVE_TIMEOUT_MS);
    assert.equal(server.keepAliveTimeout, 5000);
    assert.equal(server.maxConnections, MCP_HTTP_MAX_CONNECTIONS);
    assert.equal(server.maxConnections, 64);
    assert.equal(server.writeToken, null);
    const huge = 'x'.repeat(loadLimits().maxDocumentBytes + 8192);
    const res = await post(port, {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'scopegrain_status', arguments: { pad: huge } },
    });
    assert.equal(res.status, 422);
    assert.equal(JSON.parse(res.body).error.code, 'DOCUMENT_TOO_LARGE');
  });
});

test('mutating MCP HTTP tools require the per-startup token; reads do not', async () => {
  await withServer({ allowWrite: true }, async (port, ctx, server) => {
    assert.match(server.writeToken, /^[0-9a-f]{64}$/);
    // No token -> 403 WRITE_TOKEN_REQUIRED, no mutation.
    const none = await post(port,
      toolCall('scopegrain_goal_create', { title: 'no token' }));
    assert.equal(none.status, 403);
    assert.equal(JSON.parse(none.body).error.code, 'WRITE_TOKEN_REQUIRED');
    assert.equal(listGoals(ctx).goals.length, 0);
    // Wrong token -> 403 WRITE_TOKEN_INVALID, no mutation.
    const wrong = await post(port,
      toolCall('scopegrain_goal_create', { title: 'bad token' }),
      { headers: { [MCP_WRITE_TOKEN_HEADER]: '0'.repeat(64) } });
    assert.equal(wrong.status, 403);
    assert.equal(JSON.parse(wrong.body).error.code, 'WRITE_TOKEN_INVALID');
    assert.equal(listGoals(ctx).goals.length, 0);
    // Loopback Origin on a foreign port (CSRF shape) is rejected too.
    const csrf = await post(port,
      toolCall('scopegrain_goal_create', { title: 'csrf' }),
      { origin: 'http://127.0.0.1:5173' });
    assert.equal(csrf.status, 403);
    assert.equal(JSON.parse(csrf.body).error.code, 'WRITE_TOKEN_REQUIRED');
    assert.equal(listGoals(ctx).goals.length, 0);
    // Correct token succeeds.
    const ok = await post(port,
      toolCall('scopegrain_goal_create', { title: 'with token' }),
      { headers: { [MCP_WRITE_TOKEN_HEADER]: server.writeToken } });
    assert.equal(ok.status, 200);
    const parsed = JSON.parse(ok.body);
    assert.notEqual(parsed.result.isError, true);
    assert.equal(listGoals(ctx).goals.length, 1);
    // Read tools never need the token.
    const read = await post(port, toolCall('scopegrain_list_tasks', {}));
    assert.equal(read.status, 200);
    const listed = JSON.parse(read.body);
    assert.notEqual(listed.result.isError, true);
    // Read without allowWrite is unaffected by the token requirement.
  });
});

test('MCP HTTP accepts a caller-pinned write token (supervisor parity)', async () => {
  await withServer({
    allowWrite: true, writeToken: 'a'.repeat(64),
  }, async (port, _ctx, server) => {
    assert.equal(server.writeToken, 'a'.repeat(64));
    const res = await post(port,
      toolCall('scopegrain_goal_create', { title: 'pinned' }),
      { headers: { [MCP_WRITE_TOKEN_HEADER]: 'a'.repeat(64) } });
    assert.equal(res.status, 200);
    assert.notEqual(JSON.parse(res.body).result.isError, true);
  });
});
