// SPDX-License-Identifier: Apache-2.0
// HTTP transport (opt-in): binds loopback only, refuses a non-loopback Host
// (anti-DNS-rebinding, same posture as the local API) and serves a real
// MCP initialize over Streamable HTTP with JSON responses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startMCPHttpServer } from '../src/mcp/server.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

function post(port, host, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: '/mcp', method: 'POST',
      headers: {
        host, 'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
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
    assert.equal(bad.status, 403);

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
