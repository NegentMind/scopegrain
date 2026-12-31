// SPDX-License-Identifier: Apache-2.0
// Progressive disclosure (task 753): in the core profile the
// scopegrain_find_tool meta-tool discovers tools outside the daily
// subset and activates them in the live session. The MCP SDK server
// advertises tools.listChanged and sends the notification on
// register/update, and its list handler filters disabled tools — so
// activation is observable by a real client without a restart. In the
// full profile the meta-tool is absent (exact 79-tool contract).
// SDK/zod are hard dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfig } from '../src/core/config.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

async function coreDescriptors() {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  const tools = new Map(
    createMCPTools(ctx, z, { profile: 'core' }).map((x) => [x.name, x]));
  return { dir, ctx, tools };
}

const parse = (res) => JSON.parse(res.content[0].text);

test('find_tool discovers by query and by exact name (direct descriptors)', async () => {
  const { dir, tools } = await coreDescriptors();
  try {
    const find = tools.get('scopegrain_find_tool');
    assert.ok(find, 'discovery meta-tool advertised in core');
    const search = await find.handler({ query: 'metrics' });
    assert.equal(search.isError, undefined);
    const found = parse(search);
    const hit = found.matches.find((m) => m.name === 'scopegrain_metrics');
    assert.ok(hit, 'query metrics finds scopegrain_metrics');
    assert.equal(hit.inCore, false);

    const exact = await find.handler({ name: 'scopegrain_metrics' });
    const info = parse(exact);
    assert.equal(info.name, 'scopegrain_metrics');
    assert.equal(info.inCore, false);
    assert.equal(info.active, false);
    assert.equal(info.activation, 'full-profile');
    assert.deepEqual(info.arguments, []);
    // JSON Schema conversion is available via zod v4 (toJSONSchema) or
    // the optional zod-to-json-schema package; either way it is an object.
    assert.equal(typeof info.inputSchema, 'object');
    assert.equal(info.inputSchema.type, 'object');

    // Pinned-deps probe (zod 4 toJSONSchema path): a tool with nested
    // object arguments must return a real converted schema, not just
    // an empty shell or the null fallback.
    const planInfo = parse(await find.handler({ name: 'scopegrain_plan_update' }));
    assert.equal(planInfo.inputSchema.type, 'object');
    assert.ok(Object.keys(planInfo.inputSchema.properties || {}).length > 0,
      'plan_update schema carries converted properties');
    const goalInfo = parse(await find.handler({ name: 'scopegrain_goal_create' }));
    assert.equal(goalInfo.inputSchema.type, 'object');
    assert.ok(Object.keys(goalInfo.inputSchema.properties || {}).length > 0,
      'goal_create schema carries converted properties');

    const coreHit = await find.handler({ name: 'scopegrain_get_task' });
    const coreInfo = parse(coreHit);
    assert.equal(coreInfo.inCore, true);
    assert.equal(coreInfo.active, true);
    assert.equal(coreInfo.activation, 'core');
    assert.deepEqual(coreInfo.arguments, ['id', 'owned']);
  } finally { cleanup(dir); }
});

test('find_tool without a live server never simulates activation', async () => {
  const { dir, tools } = await coreDescriptors();
  try {
    const find = tools.get('scopegrain_find_tool');
    const res = await find.handler({ name: 'scopegrain_metrics', activate: true });
    const info = parse(res);
    assert.equal(info.activated, false);
    assert.equal(info.active, false);
    assert.equal(info.activation, 'full-profile');
    assert.match(info.hint, /--tools full/);

    const unknown = await find.handler({ name: 'scopegrain_nope' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /INVALID_ARGS/);
    const neither = await find.handler({});
    assert.equal(neither.isError, true);
    const queryActivate = await find.handler({ query: 'metrics', activate: true });
    assert.equal(queryActivate.isError, true);
  } finally { cleanup(dir); }
});

test('find_tool is absent from the full profile (exact 79-tool contract)', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const full = createMCPTools(ctx, z, { profile: 'full' });
    assert.equal(full.length, 79);
    assert.ok(!full.some((t) => t.name === 'scopegrain_find_tool'));
  } finally { cleanup(dir); }
});

async function connectCoreClient(options) {
  const { InMemoryTransport } =
    await import('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-lazy');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const { server, profile } = await createMCPServer({ project: dir, ...options });
  assert.equal(profile, 'core');
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'lazy-test', version: '0.0.0' });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return {
    dir, server, client,
    cleanupAll: async () => {
      try { await client.close(); }
      finally {
        try { await server.close(); }
        finally { cleanup(dir); }
      }
    },
  };
}

test('end to end: core start -> discover -> activate -> listTools includes it -> call works', async () => {
  const { ToolListChangedNotificationSchema } =
    await import('@modelcontextprotocol/sdk/types.js');
  const { client, cleanupAll } =
    await connectCoreClient({ profile: 'core' });
  try {
    // The SDK server advertises dynamic listing when McpServer tools are
    // registered (setToolRequestHandlers registers the capability).
    const caps = client.getServerCapabilities();
    assert.equal(caps.tools.listChanged, true);

    let listed = (await client.listTools()).tools;
    assert.equal(listed.length, 26, '25 daily tools + discovery meta-tool');
    assert.ok(!listed.some((t) => t.name === 'scopegrain_metrics'));

    const refused = await client.callTool({
      name: 'scopegrain_metrics', arguments: {},
    });
    assert.equal(refused.isError, true);

    const notified = new Promise((resolve) => {
      client.setNotificationHandler(ToolListChangedNotificationSchema,
        () => resolve(true));
    });
    const discovered = await client.callTool({
      name: 'scopegrain_find_tool',
      arguments: { name: 'scopegrain_metrics', activate: true },
    });
    assert.notEqual(discovered.isError, true);
    const info = JSON.parse(discovered.content[0].text);
    assert.equal(info.activation, 'dynamic');
    assert.equal(info.activated, true);
    assert.equal(info.active, true);

    const sawNotification = await Promise.race([
      notified,
      new Promise((r) => setTimeout(() => r(false), 5000)),
    ]);
    assert.equal(sawNotification, true,
      'client received notifications/tools/list_changed');

    listed = (await client.listTools()).tools;
    assert.equal(listed.length, 27);
    const advertised = listed.find((t) => t.name === 'scopegrain_metrics');
    assert.ok(advertised, 'metrics now advertised');
    assert.equal(advertised.inputSchema.type, 'object');

    const called = await client.callTool({
      name: 'scopegrain_metrics', arguments: {},
    });
    assert.notEqual(called.isError, true);
    const payload = JSON.parse(called.content[0].text);
    assert.equal(typeof payload.schemaVersion, 'number');

    // Second activation is an honest no-op, not a re-registration.
    const again = await client.callTool({
      name: 'scopegrain_find_tool',
      arguments: { name: 'scopegrain_metrics', activate: true },
    });
    const againInfo = JSON.parse(again.content[0].text);
    assert.equal(againInfo.activated, false);
    assert.equal(againInfo.active, true);
    assert.equal(againInfo.activation, 'dynamic');
  } finally { await cleanupAll(); }
}, { timeout: 120_000 });

test('activation respects the HTTP write gate: gated write tools stay WRITE_DISABLED', async () => {
  const { client, cleanupAll } =
    await connectCoreClient({ profile: 'core', allowWrite: false });
  try {
    const discovered = await client.callTool({
      name: 'scopegrain_find_tool',
      arguments: { name: 'scopegrain_plan_update', activate: true },
    });
    assert.equal(JSON.parse(discovered.content[0].text).activation, 'dynamic');
    const called = await client.callTool({
      name: 'scopegrain_plan_update',
      arguments: { key: 'p', expectedRevision: 0, apply: true },
    });
    assert.equal(called.isError, true);
    assert.match(called.content[0].text, /WRITE_DISABLED/);
  } finally { await cleanupAll(); }
}, { timeout: 120_000 });
