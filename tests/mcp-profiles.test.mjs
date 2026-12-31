// SPDX-License-Identifier: Apache-2.0
// MCP tool profiles (task 752): 'full' advertises all 79 tools (default —
// installed clients unchanged); 'core' advertises only the justified
// daily lifecycle subset. Selection: explicit profile / --tools flag >
// SCOPEGRAIN_MCP_TOOLS env > 'full'. SDK/zod are hard dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../src/core/config.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  VALID_ANSWERS, bootstrappedCtx, cleanup, makeTempDir, withEnv, writeJson,
} from './helpers.mjs';

const EXPECTED_FULL = [
  'scopegrain_inspect', 'scopegrain_status', 'scopegrain_context',
  'scopegrain_list_tasks',
  'scopegrain_get_task', 'scopegrain_check_action',
  'scopegrain_task_suggest', 'scopegrain_task_link_suggest',
  'scopegrain_catalog_list', 'scopegrain_catalog_get',
  'scopegrain_skills_status', 'scopegrain_skills_list',
  'scopegrain_skills_show', 'scopegrain_skills_search',
  'scopegrain_workflow_packet', 'scopegrain_plan_get',
  'scopegrain_plan_next', 'scopegrain_plan_preview',
  'scopegrain_plan_update',
  'scopegrain_memory_proposals',
  'scopegrain_artifact_get',
  'scopegrain_session_get', 'scopegrain_session_resume',
  'scopegrain_resource_search', 'scopegrain_resource_diagnose',
  'scopegrain_specification_get', 'scopegrain_approval_get',
  'scopegrain_migration_get', 'scopegrain_migration_create',
  'scopegrain_migration_apply', 'scopegrain_methodology_check',
  'scopegrain_memory_status', 'scopegrain_memory_get',
  'scopegrain_memory_search', 'scopegrain_memory_recall',
  'scopegrain_memory_context',
  'scopegrain_next_task', 'scopegrain_task_meta',
  'scopegrain_task_disposition', 'scopegrain_task_transition',
  'scopegrain_task_repair',
  'scopegrain_task_create', 'scopegrain_memory_add',
  'scopegrain_memory_read', 'scopegrain_note_create', 'scopegrain_note_get',
  'scopegrain_note_list', 'scopegrain_note_search', 'scopegrain_note_links',
  'scopegrain_goal_create',
  'scopegrain_goal_list', 'scopegrain_goal_transition',
  'scopegrain_goal_update',
  'scopegrain_tools_list', 'scopegrain_tools_show',
  'scopegrain_tools_register', 'scopegrain_tools_remove',
  'scopegrain_tools_discover',
  'scopegrain_metrics', 'scopegrain_mcp_inventory',
  'scopegrain_verify_list',
  'scopegrain_verify_add',
  'scopegrain_verify_approve',
  'scopegrain_verify_run',
  'scopegrain_approval_target',
  'scopegrain_approval_create',
  'scopegrain_approval_answer',
  'scopegrain_specification_create',
  'scopegrain_design_create',
  'scopegrain_outcome_create',
  'scopegrain_task_authorize',
  'scopegrain_task_reassess',
  'scopegrain_task_link',
  'scopegrain_task_unlink',
  'scopegrain_checklist_create',
  'scopegrain_checklist_get',
  'scopegrain_checklist_list',
  'scopegrain_checklist_mark',
  'scopegrain_goal_show',
];

// The daily subset, pinned independently of the exported constant so a
// silent edit on either side fails: session packet + status, the task
// lifecycle (list/get/next/create/transition/meta/disposition/check),
// worklog memory (read/add), notes (create/get/list/search), plan
// readiness, and catalog browsing (list/get).
const EXPECTED_CORE = [
  'scopegrain_context',
  'scopegrain_status',
  'scopegrain_list_tasks',
  'scopegrain_get_task',
  'scopegrain_next_task',
  'scopegrain_task_create',
  'scopegrain_task_transition',
  'scopegrain_task_meta',
  'scopegrain_task_disposition',
  'scopegrain_check_action',
  'scopegrain_memory_read',
  'scopegrain_memory_add',
  'scopegrain_note_create',
  'scopegrain_note_get',
  'scopegrain_note_list',
  'scopegrain_note_search',
  'scopegrain_plan_next',
  'scopegrain_catalog_list',
  'scopegrain_catalog_get',
  'scopegrain_workflow_packet',
  'scopegrain_skills_search',
  'scopegrain_verify_list',
  'scopegrain_verify_add',
  'scopegrain_verify_approve',
  'scopegrain_verify_run',
];

// Advertised core surface: the daily subset plus the progressive-
// disclosure meta-tool (task 753), 26 tools in total.
const EXPECTED_CORE_ADVERTISED = [...EXPECTED_CORE, 'scopegrain_find_tool'];

const sorted = (xs) => [...xs].sort();

test('profile resolution: default full, env selects, explicit beats env, unknown fails closed', async () => {
  const { resolveMcpToolProfile } = await import('../src/mcp/server.mjs');
  await withEnv({ SCOPEGRAIN_MCP_TOOLS: null }, async () => {
    assert.equal(resolveMcpToolProfile(), 'full');
    assert.equal(resolveMcpToolProfile({}), 'full');
    assert.equal(resolveMcpToolProfile({ env: 'core' }), 'core');
    assert.equal(resolveMcpToolProfile({ profile: 'core', env: 'full' }), 'core');
    assert.equal(resolveMcpToolProfile({ profile: 'full', env: 'core' }), 'full');
    assert.equal(resolveMcpToolProfile({ profile: ' core ' }), 'core');
    assert.equal(resolveMcpToolProfile({ env: '' }), 'full');
  });
  await withEnv({ SCOPEGRAIN_MCP_TOOLS: 'core' }, async () => {
    assert.equal(resolveMcpToolProfile(), 'core');
    assert.equal(resolveMcpToolProfile({ profile: 'full' }), 'full');
  });
  assert.throws(() => resolveMcpToolProfile({ profile: 'bogus' }),
    (e) => e.code === 'INVALID_ARGS' && /bogus/.test(e.message));
  assert.throws(() => resolveMcpToolProfile({ env: 'bogus' }),
    (e) => e.code === 'INVALID_ARGS');
});

test('core profile: exactly the daily subset, no non-core tool advertised', async () => {
  const { z } = await import('zod');
  const { createMCPTools, CORE_TOOL_NAMES } = await import('../src/mcp/server.mjs');
  assert.deepEqual(sorted(CORE_TOOL_NAMES), sorted(EXPECTED_CORE));
  const { dir, ctx } = bootstrappedCtx();
  try {
    const core = createMCPTools(ctx, z, { profile: 'core' });
    assert.equal(core.length, EXPECTED_CORE_ADVERTISED.length);
    assert.deepEqual(sorted(core.map((t) => t.name)),
      sorted(EXPECTED_CORE_ADVERTISED));
    const nonCore = EXPECTED_FULL.filter((n) => !EXPECTED_CORE.includes(n));
    assert.equal(nonCore.length, EXPECTED_FULL.length - EXPECTED_CORE.length);
    for (const name of nonCore) {
      assert.ok(!core.some((t) => t.name === name),
        `${name} must not be advertised in core`);
    }
    const full = createMCPTools(ctx, z, { profile: 'full' });
    assert.equal(full.length, 79);
    assert.deepEqual(sorted(full.map((t) => t.name)), sorted(EXPECTED_FULL));
    // Omitted profile = documented default: full.
    const dflt = createMCPTools(ctx, z);
    assert.deepEqual(sorted(dflt.map((t) => t.name)), sorted(EXPECTED_FULL));
    assert.throws(() => createMCPTools(ctx, z, { profile: 'bogus' }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('core handlers are functional: task lifecycle and memory round-trip', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const tools = new Map(
      createMCPTools(ctx, z, { profile: 'core' }).map((x) => [x.name, x]));
    const got = await tools.get('scopegrain_get_task').handler({ id: task.id });
    assert.equal(JSON.parse(got.content[0].text).id, task.id);
    const listed = await tools.get('scopegrain_list_tasks').handler({});
    assert.ok(JSON.parse(listed.content[0].text).tasks
      .some((t) => t.id === task.id));
    const check = await tools.get('scopegrain_check_action')
      .handler({ taskId: task.id, action: 'read' });
    assert.equal(JSON.parse(check.content[0].text).allowed, true);
    const added = await tools.get('scopegrain_memory_add')
      .handler({ log: 'lessons', entry: { text: 'profile-probe' } });
    assert.notEqual(added.isError, true, added.content[0].text);
    const read = await tools.get('scopegrain_memory_read')
      .handler({ log: 'lessons' });
    assert.match(read.content[0].text, /profile-probe/);
  } finally { cleanup(dir); }
});

async function listOverTransport(created, clientName) {
  const { InMemoryTransport } =
    await import('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: '0.0.0' });
  try {
    await Promise.all([created.server.connect(serverT), client.connect(clientT)]);
    const { tools } = await client.listTools();
    return { client, names: tools.map((t) => t.name) };
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  }
}

test('server default is full (documented): wrong-env-free start advertises 79', async () => {
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-profile-default');
  let server;
  let client;
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    await withEnv({ SCOPEGRAIN_MCP_TOOLS: null }, async () => {
      const created = await createMCPServer({ project: dir });
      server = created.server;
      assert.equal(created.profile, 'full');
      const linked = await listOverTransport(created, 'profile-default');
      client = linked.client;
      assert.equal(linked.names.length, 79);
      assert.deepEqual(sorted(linked.names), sorted(EXPECTED_FULL));
    });
  } finally {
    try { if (client) await client.close(); }
    finally {
      try { if (server) await server.close(); }
      finally { cleanup(dir); }
    }
  }
});

test('server core profile over in-memory transport: 26 tools, calls work, non-core refused', async () => {
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-profile-core');
  let server;
  let client;
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const created = await createMCPServer({ project: dir, profile: 'core' });
    server = created.server;
    assert.equal(created.profile, 'core');
    const linked = await listOverTransport(created, 'profile-core');
    client = linked.client;
    assert.deepEqual(sorted(linked.names), sorted(EXPECTED_CORE_ADVERTISED));
    const res = await client.callTool({
      name: 'scopegrain_list_tasks', arguments: {},
    });
    assert.notEqual(res.isError, true);
    assert.ok(Array.isArray(JSON.parse(res.content[0].text).tasks));
    // A non-core tool is not advertised and cannot be called: it is
    // registered disabled (progressive disclosure, task 753), so the
    // SDK answers a disabled-tool error instead of running the handler.
    const refused = await client.callTool({
      name: 'scopegrain_plan_update',
      arguments: { key: 'p', expectedRevision: 0 },
    });
    assert.equal(refused.isError, true);
    assert.match(JSON.stringify(refused), /disabled|not found|unknown/i);
  } finally {
    try { if (client) await client.close(); }
    finally {
      try { if (server) await server.close(); }
      finally { cleanup(dir); }
    }
  }
});

test('server rejects an unknown profile before registering tools', async () => {
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-profile-bogus');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    await assert.rejects(createMCPServer({ project: dir, profile: 'bogus' }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('CLI --tools core over stdio advertises only the core subset', async (t) => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } =
    await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { cleanEnv } = await import('./eval/lib/driver.mjs');
  const { dir } = bootstrappedCtx();
  const BIN = fileURLToPath(new URL('../bin/scopegrain.mjs', import.meta.url));
  let client;
  try {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BIN, 'mcp', '--project', dir, '--tools', 'core'],
      env: cleanEnv(),
      stderr: 'pipe',
    });
    client = new Client({ name: 'profile-cli-test', version: '0.0.0' },
      { capabilities: {} });
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(sorted(tools.map((x) => x.name)),
      sorted(EXPECTED_CORE_ADVERTISED));
    const res = await client.callTool({
      name: 'scopegrain_list_tasks', arguments: {},
    });
    assert.notEqual(res.isError, true);
  } finally {
    try { if (client) await client.close(); }
    finally { cleanup(dir); }
  }
}, { timeout: 120_000 });

test('CLI --tools bogus fails closed instead of starting a server', async () => {
  const { spawn } = await import('node:child_process');
  const { dir } = bootstrappedCtx();
  const BIN = fileURLToPath(new URL('../bin/scopegrain.mjs', import.meta.url));
  try {
    const out = await new Promise((resolve) => {
      const child = spawn(process.execPath,
        [BIN, 'mcp', '--project', dir, '--tools', 'bogus'],
        { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      const timer = setTimeout(() => { child.kill(); resolve({ code: -1, stderr }); }, 20000);
      child.stderr.on('data', (c) => { stderr += c; });
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
    });
    assert.notEqual(out.code, 0, 'bogus profile must not start the server');
    assert.match(out.stderr, /INVALID_ARGS/);
  } finally { cleanup(dir); }
}, { timeout: 60_000 });
