// SPDX-License-Identifier: Apache-2.0
// MCP resources: the context packet and the catalog are addressable by URI,
// read-only, and never write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMCPServer } from '../src/mcp/server.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

async function withWire(dir, body) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { server } = await createMCPServer({ project: dir });
  const client = new Client({ name: 'mcp-resources-test', version: '0.0.0' });
  try {
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverT), client.connect(clientT)]);
    await body(client);
  } finally {
    try { await client.close(); } finally { await server.close(); }
  }
}

test('the catalog and context packet are exposed as read-only resources', async () => {
  const { dir, ctx } = bootstrappedCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  try {
    await withWire(dir, async (client) => {
      const list = await client.listResources();
      const uris = list.resources.map((r) => r.uri);
      assert.ok(uris.includes('scopegrain://catalog'), uris.join(','));
      assert.ok(uris.includes('scopegrain://context'), uris.join(','));

      const catalog = await client.readResource({ uri: 'scopegrain://catalog' });
      const parsed = JSON.parse(catalog.contents[0].text);
      assert.ok(Array.isArray(parsed.entries) && parsed.entries.length > 0);
      assert.ok(parsed.entries.every((e) => e.kind && e.id));

      const context = await client.readResource({ uri: 'scopegrain://context' });
      const packet = JSON.parse(context.contents[0].text);
      assert.equal(packet.schemaVersion, 1);
      assert.ok(packet.tasks && packet.tokenEstimate !== undefined);
    });
  } finally { cleanup(dir); }
});
