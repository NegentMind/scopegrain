// SPDX-License-Identifier: Apache-2.0
// MCP wave-2 tools: next_task selection/claim, meta patches, dispositions,
// worklog add/read, goals and metrics through the real handlers.
// SDK/zod are hard dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createConfig } from '../src/core/config.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

async function setup() {
  const { createMCPTools } = await import('../src/mcp/server.mjs');
  const { z } = await import('zod');
  const dir = makeTempDir('mcp-worklog');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const { resolveContext } = await import('../src/core/context.mjs');
  const ctx = resolveContext({ project: dir });
  const tools = new Map(createMCPTools(ctx, z).map((x) => [x.name, x]));
  return { dir, ctx, tools };
}

const call = async (tools, name, args) => {
  const res = await tools.get(name).handler(args);
  if (res.isError) {
    throw new Error(res.content[0].text);
  }
  return JSON.parse(res.content[0].text);
};

const BASE = {
  title: 'T', contract: 'C', authorContext: 'a', scope: ['src/x'],
};

test('next_task selects by priority, skips claimed/iced/met-deps', async (t) => {
  const { dir, ctx, tools } = await setup();
  try {
    const low = createTask(ctx, { ...BASE, priority: 'p3' });
    const hi = createTask(ctx, { ...BASE, priority: 'p0' });
    createTask(ctx, BASE); // no priority, unclaimed
    const dep = createTask(ctx, {
      ...BASE, dependsOn: ['not-a-real-id'], priority: 'p0',
    });
    const iced = createTask(ctx, { ...BASE, priority: 'p0' });
    updateTaskMeta(ctx, {
      id: iced.id, expectedRevision: iced.revision,
      disposition: { kind: 'icebox' },
    });
    const r1 = await call(tools, 'scopegrain_next_task', {});
    assert.equal(r1.next.id, hi.id); // p0 beats p3 and unset
    // claim it; the next call must skip it
    const r2 = await call(tools, 'scopegrain_next_task',
      { claimBy: 'agent-a' });
    assert.equal(r2.claimed, true);
    const r3 = await call(tools, 'scopegrain_next_task', {});
    assert.equal(r3.next.id, low.id); // claimed + iced + unmet-deps all skipped
    // backlog filter
    const bl = createTask(ctx, { ...BASE, backlog: 'futuro' });
    const r4 = await call(tools, 'scopegrain_next_task',
      { backlog: 'futuro' });
    assert.equal(r4.next.id, bl.id);
  } finally { cleanup(dir); }
});

test('goal_create carries the Goals V2 fields and transition drives V2 states', async () => {
  const { dir, ctx, tools } = await setup();
  try {
    const parent = await call(tools, 'scopegrain_goal_create',
      { title: 'Parent', status: 'active' });
    const g = await call(tools, 'scopegrain_goal_create', {
      title: 'V2 over MCP',
      description: 'full surface',
      horizon: 'Q1',
      status: 'proposed',
      successMetrics: [
        { name: 'coverage', operator: 'gte', target: 80, current: 62 },
        { name: 'launch', operator: 'eq', target: 'done' },
      ],
      guardrails: ['no PII in logs',
        { name: 'p95', operator: 'lt', target: 250 }],
      priority: 'p1',
      deadline: '2026-12-31',
      modality: 'continuous',
      parentGoalId: parent.id,
      linkedPlanKeys: ['rel-3', 'rel-3'],
      notes: 'quarterly',
    });
    assert.equal(g.status, 'proposed');
    assert.equal(g.priority, 'p1');
    assert.equal(g.modality, 'continuous');
    assert.equal(g.deadline, '2026-12-31');
    assert.equal(g.notes, 'quarterly');
    assert.equal(g.parentGoalId, parent.id);
    assert.deepEqual(g.linkedPlanKeys, ['rel-3']); // core dedups
    assert.equal(g.successMetrics[0].operator, 'gte');
    assert.equal(g.successMetrics[1].current, null);
    assert.equal(g.guardrails[1].name, 'p95');
    // Every V2 status is reachable and the rich fields survive the
    // append-only re-write.
    for (const to of ['at-risk', 'verifying', 'stalled', 'abandoned']) {
      await call(tools, 'scopegrain_goal_transition', { id: g.id, to });
      const listed = (await call(tools, 'scopegrain_goal_list', {}))
        .goals.find((x) => x.id === g.id);
      assert.equal(listed.status, to);
      assert.equal(listed.priority, 'p1');
      assert.deepEqual(listed.linkedPlanKeys, ['rel-3']);
    }
    // The core still owns field semantics; failures surface as isError.
    const create = tools.get('scopegrain_goal_create');
    const badPriority = await create.handler({ title: 'X', priority: 'p9' });
    assert.equal(badPriority.isError, true);
    assert.match(badPriority.content[0].text, /INVALID_VALUE/);
    const badStatus = await create.handler({ title: 'X', status: 'bogus' });
    assert.equal(badStatus.isError, true);
    const dangling = await create.handler({
      title: 'X',
      parentGoalId: '11111111-1111-4111-8111-111111111111',
    });
    assert.equal(dangling.isError, true);
    assert.match(dangling.content[0].text, /INVALID_ID/);
    const unknown = await create.handler({ title: 'X', bogus: 1 });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0].text, /INVALID_ARGS/);
    const badTo = await tools.get('scopegrain_goal_transition')
      .handler({ id: g.id, to: 'in-progress' });
    assert.equal(badTo.isError, true);
  } finally { cleanup(dir); }
});

test('goal_update runs the same core verb: CAS by revision, closed patch', async () => {
  const { dir, ctx, tools } = await setup();
  try {
    const g = await call(tools, 'scopegrain_goal_create', {
      title: 'Update over MCP', priority: 'p2', notes: 'keep',
      successMetrics: [{ name: 'old', operator: 'lt', target: 1 }],
    });
    const listed = (await call(tools, 'scopegrain_goal_list', {}))
      .goals.find((x) => x.id === g.id);
    assert.equal(listed.revision, 0);
    const updated = await call(tools, 'scopegrain_goal_update', {
      id: g.id, revision: 0,
      successMetrics: [{ name: 'coverage', operator: 'gte', target: 80 }],
      guardrails: ['no PII'],
    });
    assert.equal(updated.revision, 1);
    assert.equal(updated.title, 'Update over MCP');
    assert.equal(updated.priority, 'p2');
    assert.equal(updated.notes, 'keep');
    assert.equal(updated.successMetrics[0].name, 'coverage');
    assert.deepEqual(updated.guardrails, ['no PII']);
    // Same core error codes as the CLI, never a second validator.
    const stale = await tools.get('scopegrain_goal_update').handler({
      id: g.id, revision: 0, metrics: ['x'],
    });
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /REVISION_MISMATCH/);
    const badShape = await tools.get('scopegrain_goal_update').handler({
      id: g.id, revision: 1,
      successMetrics: [{ name: 'x', operator: 'neq', target: 1 }],
    });
    assert.equal(badShape.isError, true);
    assert.match(badShape.content[0].text, /INVALID_VALUE/);
    const immutable = await tools.get('scopegrain_goal_update').handler({
      id: g.id, revision: 1, title: 'rewritten',
    });
    assert.equal(immutable.isError, true);
    assert.match(immutable.content[0].text, /INVALID_ARGS/);
  } finally { cleanup(dir); }
});

test('task_meta, disposition and memory/goal/metrics via handlers', async (t) => {
  const { dir, ctx, tools } = await setup();
  try {
    const task = createTask(ctx, {
      ...BASE, steps: [{ name: 'a' }],
    });
    // 'core' is new in this store: register the deciding file under the
    // fixture decisions path (task 400 backlog freeze reference).
    writeJson(dir, 'docs/agent/decisions/backlog-core.json',
      { decision: 'core backlog approved for this fixture' });
    const meta = await call(tools, 'scopegrain_task_meta', {
      id: task.id, expectedRevision: task.revision, apply: true,
      set: { priority: 'p1', backlog: 'core', source: 'backlog-core.json' },
      addNote: 'from mcp',
      stepIndex: 0, stepStatus: 'done',
    });
    assert.equal(meta.mode, 'applied');
    assert.equal(meta.task.schemaVersion, 3);
    assert.equal(meta.task.priority, 'p1');
    assert.equal(meta.task.steps[0].status, 'done');
    assert.deepEqual(meta.task.notes, ['from mcp']);
    const disp = await call(tools, 'scopegrain_task_disposition', {
      id: task.id, expectedRevision: meta.task.revision, apply: true,
      kind: 'deferred', reason: 'waiting', by: 'mcp',
    });
    assert.equal(disp.task.disposition.kind, 'deferred');
    // memory logs
    const added = await call(tools, 'scopegrain_memory_add', {
      log: 'lessons', entry: { topic: 'x', text: 'learned' },
    });
    assert.ok(added.at);
    const read = await call(tools, 'scopegrain_memory_read',
      { log: 'lessons' });
    assert.equal(read.entries.length, 1);
    // goals
    const g = await call(tools, 'scopegrain_goal_create',
      { title: 'Ship', horizon: 'Q1' });
    await call(tools, 'scopegrain_goal_transition',
      { id: g.id, to: 'achieved' });
    const goals = await call(tools, 'scopegrain_goal_list', {});
    assert.equal(goals.goals[0].status, 'achieved');
    // metrics reflects everything
    const m = await call(tools, 'scopegrain_metrics', {});
    assert.equal(m.tasks.total, 1);
    assert.equal(m.tasks.byDisposition.deferred, 1);
    // error paths surface as isError, not throws
    const bad = await tools.get('scopegrain_task_meta').handler({
      id: task.id, expectedRevision: 99, set: { priority: 'p0' },
    });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /REVISION_MISMATCH/);
    const badKind = await tools.get('scopegrain_task_disposition').handler({
      id: task.id, expectedRevision: disp.task.revision,
      kind: 'bogus', apply: true,
    });
    // strictify rejects the unknown enum? no - kind is a known arg; the
    // core validator rejects the invalid kind value.
    assert.equal(badKind.isError, true);
  } finally { cleanup(dir); }
});
