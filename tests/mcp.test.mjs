// SPDX-License-Identifier: Apache-2.0
// MCP cases: importing never connects; descriptors are read-only and share
// the same bound context as the CLI. SDK/zod are hard dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { createTask, taskFilePath } from '../src/core/tasks.mjs';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import {
  VALID_ANSWERS, bootstrappedCtx, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const EXPECTED_TOOLS = [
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


test('importing server.mjs does not start a server or require deps', async () => {
  const mod = await import('../src/mcp/server.mjs');
  assert.equal(typeof mod.startMCPServer, 'function');
  assert.equal(typeof mod.createMCPServer, 'function');
  assert.equal(typeof mod.createMCPTools, 'function');
});

test('descriptors are exactly 79 tools bound to ctx', async (t) => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { resolveContext } = await import('../src/core/context.mjs');
  const { dir, ctx } = bootstrappedCtx();
  try {
    const tools = createMCPTools(ctx, z);
    assert.equal(tools.length, 79);
    assert.equal(new Set(tools.map((x) => x.name)).size, 79);
    assert.deepEqual(tools.map((x) => x.name).sort(), [...EXPECTED_TOOLS].sort());
    const BACKEND_TOOLS = new Set([
      'scopegrain_context', 'scopegrain_session_resume',
      'scopegrain_memory_get', 'scopegrain_memory_search',
      'scopegrain_memory_recall', 'scopegrain_memory_context',
    ]);
    const DISCARD_TOOLS = new Set([
      'scopegrain_task_disposition', 'scopegrain_goal_transition',
    ]);
    for (const tool of tools) {
      assert.equal(
        tool.config.annotations.destructiveHint,
        DISCARD_TOOLS.has(tool.name), tool.name);
      assert.equal(
        tool.config.annotations.openWorldHint,
        BACKEND_TOOLS.has(tool.name), tool.name);
    }
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const get = tools.find((x) => x.name === 'scopegrain_get_task');
    // Unknown args are rejected outright, never silently redirected.
    const rejected = await get.handler({ id: task.id, project: '/etc' });
    assert.equal(rejected.isError, true);
    const res = await get.handler({ id: task.id });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.id, task.id);
    const bad = await get.handler({ id: '../escape' });
    assert.equal(bad.isError, true);
    const check = tools.find((x) => x.name === 'scopegrain_check_action');
    const ok = await check.handler({ taskId: task.id, action: 'read' });
    assert.equal(JSON.parse(ok.content[0].text).allowed, true);
  } finally { cleanup(dir); }
});

test('task_repair mirrors the CLI: dry-run previews, apply persists, owned fails closed', async (t) => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { dir, ctx } = bootstrappedCtx();
  try {
    const tools = createMCPTools(ctx, z);
    const repair = tools.find((x) => x.name === 'scopegrain_task_repair');
    assert.ok(repair, 'scopegrain_task_repair descriptor exists');
    assert.equal(repair.config.annotations.readOnlyHint, false);
    const task = createTask(ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const file = taskFilePath(ctx, task.id);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    const corruptBytes = fs.readFileSync(file);
    const input = {
      id: task.id, expectedRevision: task.revision,
      clear: ['verification'], reason: 'corrupt evidence', actor: 'owner',
    };
    // Duplicates are rejected by the same core validator the CLI runs.
    const dup = await repair.handler({
      ...input, clear: ['verification', 'verification'],
    });
    assert.equal(dup.isError, true);
    assert.equal(JSON.parse(dup.content[0].text).error.code, 'INVALID_VALUE');
    // Dry-run by default: previews the exact record, writes nothing.
    const dry = await repair.handler(input);
    assert.equal(dry.isError, undefined);
    const preview = JSON.parse(dry.content[0].text);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.task.verification, null);
    assert.equal(preview.task.revision, task.revision + 1);
    assert.equal(preview.task.history.at(-1).event, 'evidence-repair');
    assert.deepEqual(preview.task.history.at(-1).fields, ['verification']);
    assert.ok(fs.readFileSync(file).equals(corruptBytes));
    // apply:true commits through the same core writer; shape matches the
    // dry-run envelope (mode/applied/task), only the mode flips.
    const appliedRes = await repair.handler({ ...input, apply: true });
    assert.equal(appliedRes.isError, undefined);
    const applied = JSON.parse(appliedRes.content[0].text);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.applied, true);
    assert.equal(applied.task.verification, null);
    assert.equal(applied.task.revision, task.revision + 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).verification, null);
    // Nothing left to clear: explicit typed error, never a silent no-op.
    const again = await repair.handler({
      ...input, expectedRevision: applied.task.revision, apply: true,
    });
    assert.equal(again.isError, true);
    assert.equal(JSON.parse(again.content[0].text).error.code, 'INVALID_VALUE');
    // Owned-store records fail closed on this surface too (core-owned),
    // with zero bytes written to task or sidecar.
    const owned = createTask(ctx, {
      title: 'O', contract: 'C', authorContext: 'a', scope: [],
    });
    const ownedFile = taskFilePath(ctx, owned.id);
    const ownedStored = JSON.parse(fs.readFileSync(ownedFile, 'utf8'));
    ownedStored.verification = { bogus: true };
    fs.writeFileSync(ownedFile, JSON.stringify(ownedStored, null, 2) + '\n');
    const sidecarRel =
      `${ctx.config.paths.state}/record-ownership/task/${owned.id}.json`;
    writeJson(dir, sidecarRel, { marker: 'ownership metadata exists' });
    const ownedBefore = fs.readFileSync(ownedFile);
    const refused = await repair.handler({
      id: owned.id, expectedRevision: owned.revision,
      clear: ['verification'], reason: 'corrupt evidence', actor: 'owner',
      apply: true,
    });
    assert.equal(refused.isError, true);
    assert.equal(JSON.parse(refused.content[0].text).error.code,
      'OWNED_TASK_REPAIR_UNSUPPORTED');
    assert.ok(fs.readFileSync(ownedFile).equals(ownedBefore));
  } finally { cleanup(dir); }
});

test('in-memory transport round-trip lists and calls tools', async (t) => {
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-transport');
  let server;
  let client;
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    ({ server } = await createMCPServer({ project: dir }));
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([
      server.connect(serverT), client.connect(clientT),
    ]);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 79);
    assert.equal(new Set(tools.map((x) => x.name)).size, 79);
    assert.deepEqual(tools.map((x) => x.name).sort(), [...EXPECTED_TOOLS].sort());
    const DISCARD_TOOLS = new Set([
      'scopegrain_task_disposition', 'scopegrain_goal_transition',
    ]);
    assert.ok(tools.every((x) =>
      x.annotations?.destructiveHint === DISCARD_TOOLS.has(x.name)));
    const res = await client.callTool({
      name: 'scopegrain_check_action',
      arguments: { taskId: '00000000-0000-4000-8000-000000000000', action: 'read' },
    });
    assert.equal(res.isError, true); // task does not exist -> isError, not crash
  } finally {
    try { if (client) await client.close(); }
    finally {
      try { if (server) await server.close(); }
      finally { cleanup(dir); }
    }
  }
});

test('createMCPServer registers all tools without connecting', async (t) => {
  const { createMCPServer } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-server');
  let server;
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const created = await createMCPServer({ project: dir });
    server = created.server;
    assert.ok(server);
    assert.equal(created.ctx.projectRoot, dir);
  } finally {
    try { if (server) await server.close(); }
    finally { cleanup(dir); }
  }
});

test('memory tools: status reports unenrolled; get/search/recall fail closed without config', async (t) => {
  const { z } = await import('zod');
  const { resolveContext } = await import('../src/core/context.mjs');
  const { prepareWorkspace } = await import('../src/core/workspaces.mjs');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const dir = makeTempDir('mcp-memory');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const prepared = prepareWorkspace(ctx, { areas: [{ key: 'a', name: 'A' }] });
    applyPlan(dir, [prepared.file]);
    const tools = new Map(createMCPTools(ctx, z).map((x) => [x.name, x]));

    const status = await tools.get('scopegrain_memory_status').handler({});
    const parsed = JSON.parse(status.content[0].text);
    assert.equal(parsed.configured, false);
    assert.equal(parsed.pendingCommittedEvents, 0);

    for (const [name, args] of [
      ['scopegrain_memory_get', { namespace: 'n', key: 'k' }],
      ['scopegrain_memory_search', { namespace: 'n', query: 'q' }],
      ['scopegrain_memory_recall', { query: 'q' }],
    ]) {
      const res = await tools.get(name).handler(args);
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /VANTADB_NOT_CONFIGURED/);
    }
    // Arg bounds rejected by wrap() before the handler runs.
    const bad = await tools.get('scopegrain_memory_get')
      .handler({ namespace: 'x'.repeat(5000), key: 'k' });
    assert.equal(bad.isError, true);
  } finally { cleanup(dir); }
});

test('scopegrain_context returns the shared session-start packet', async () => {
  const { z } = await import('zod');
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { assembleContextPacket } =
    await import('../src/core/context-packet.mjs');
  const { prepareWorkspace } = await import('../src/core/workspaces.mjs');
  const { applyPlan } = await import('../src/core/bootstrap.mjs');
  const { dir, ctx } = bootstrappedCtx();
  try {
    // Enroll a workspace so the parity packet carries the real identity
    // section; declared absence is covered by
    // tests/context-workspace-degradation.test.mjs.
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const tools = createMCPTools(ctx, z);
    const tool = tools.find((x) => x.name === 'scopegrain_context');
    assert.ok(tool);
    const res = await tool.handler({});
    assert.equal(res.isError, undefined);
    const viaMcp = JSON.parse(res.content[0].text);
    // Untrusted-provenance marking is MCP-surface metadata — the packet
    // itself is identical modulo the two mark fields.
    assert.equal(viaMcp.trust, 'untrusted');
    assert.equal(viaMcp.source, 'session-packet');
    const direct = await assembleContextPacket(ctx, {});
    // Parity contract: identical section set; generatedAt/vantadb timing
    // legitimately differs between two calls. mcpParity is an MCP-only
    // augmentation (CLI context stays unchanged).
    assert.deepEqual(Object.keys(viaMcp)
      .filter((k) => !['trust', 'source', 'mcpParity'].includes(k)).sort(),
      Object.keys(direct).sort());
    assert.equal(direct.mcpParity, undefined);
    assert.equal(viaMcp.mcpParity.profile, 'full');
    assert.equal(viaMcp.mcpParity.fullTaskFlowViaMcp, true);
    assert.match(viaMcp.mcpParity.fullTaskFlowScope,
      /light\/typed-v1 task flow/i);
    assert.equal(viaMcp.mcpParity.shellFallbackRequired, true);
    assert.ok(viaMcp.mcpParity.cliOnly.some((e) =>
      e.capability === 'plan create'));
    assert.ok(viaMcp.mcpParity.cliOnly.every((e) =>
      e.needsShell === true && typeof e.whenRequired === 'string'
      && e.whenRequired.length > 0));
    assert.equal(tool.config.outputSchema.safeParse(viaMcp).success, true);
    for (const key of ['instructions', 'config', 'methodology', 'intake',
        'project', 'workspace', 'tasks', 'goals',
        'pendingJournalOperations']) {
      assert.deepEqual(viaMcp[key], direct[key]);
    }
    // Unknown args are rejected by strictify, never silently stripped.
    const rejected = await tool.handler({ bogus: 1 });
    assert.equal(rejected.isError, true);
    // explain arg: MCP parity with the CLI --explain flag — the same
    // provenance layer lands on the tool payload.
    const explained = await tool.handler({ explain: true });
    assert.equal(
      JSON.parse(explained.content[0].text).explain.schemaVersion, 1);
  } finally { cleanup(dir); }
});
