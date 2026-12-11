// SPDX-License-Identifier: Apache-2.0
// Packet token accounting: tokenEstimate wire honesty (self-inclusive
// fixed point), command.rendered deduplication, advisory route-aware
// workflow budgets, the legacy context-packet budget and lazy posture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  buildWorkflowPacket, packetBudgetForRoute,
} from '../src/core/workflows.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import { appendWorklog, createGoal, readWorklog }
  from '../src/core/worklog.mjs';
import { bootstrappedCtx, cleanup, writeFile } from './helpers.mjs';
import {
  formalFixture, lightFixture, saveTask,
} from './methodology-fixtures.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function ctxWithWorkspace() {
  const { dir, ctx } = bootstrappedCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

// Grows a task contract until the surrounding workflow packet lands near
// target estTok. estimateJson is bytes/4 over serialized JSON, so ASCII
// padding gives a deterministic packet-size control without mutating the
// canonical policy fixture.
function scaleTaskContract(f, task, packetOpts, targetTokens) {
  const probe = buildWorkflowPacket(f.ctx, packetOpts);
  const missing = Math.max(0,
    targetTokens - estimateJson(probe).estimatedTokens);
  const currentBytes = Buffer.byteLength(task.contract, 'utf8');
  return saveTask(f, {
    ...task, contract: 'x'.repeat(currentBytes + missing * 4 + 512),
  });
}

test('operation-limits declares packet budgets for trivial/light/sdd routes', () => {
  const doc = JSON.parse(fs.readFileSync(
    new URL('../policy/operation-limits.json', import.meta.url), 'utf8'));
  assert.deepEqual(doc.packetBudgetByRoute, {
    trivial: 2000,
    light: 8000,
    sdd: 16000,
  });
});

test('packetBudgetForRoute proves legacy fallback and malformed maps fail closed', () => {
  assert.deepEqual(packetBudgetForRoute(
    { packetBudgetTokens: 16000 }, 'trivial'),
    { tokens: 16000, field: 'packetBudgetTokens' });
  assert.equal(packetBudgetForRoute({}, 'light'), null);
  for (const bad of [
    'not-an-object',
    [2000, 8000, 16000],
    { trivial: 2000, light: 8000 },
    { trivial: 2000, light: 8000, sdd: 0 },
    { trivial: 2000, light: 8000, sdd: -1 },
  ]) {
    assert.throws(() => packetBudgetForRoute(
      { packetBudgetByRoute: bad, packetBudgetTokens: 16000 }, 'sdd'),
      (e) => e.code === 'POLICY_MALFORMED');
  }
});

test('context tokenEstimate: total excludes the block, wire is honest', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    const { tokenEstimate, ...rest } = out;
    assert.equal(tokenEstimate.estimator, TOKEN_ESTIMATOR);
    assert.equal(tokenEstimate.excludesSelf, true);
    // Historical contract: total covers the packet minus this block.
    assert.equal(tokenEstimate.total, estimateJson(rest).estimatedTokens);
    // wire is the self-inclusive figure and must equal the real wire:
    // it is declared inside the block it measures, iterated to a fixed
    // point.
    assert.equal(tokenEstimate.wire.estimator, TOKEN_ESTIMATOR);
    assert.equal(tokenEstimate.wire.estimatedTokens,
      estimateJson(out).estimatedTokens);
    assert.ok(tokenEstimate.wire.estimatedTokens > tokenEstimate.total);
  } finally { cleanup(dir); }
});

test('context packet warnings field exists; under budget it stays empty', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    assert.ok(Array.isArray(out.warnings));
    assert.equal(out.warnings.length, 0);
  } finally { cleanup(dir); }
});

test('context packet exposes the project basename, never the absolute root', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    // The host (and every MCP client) must not receive the operator's
    // filesystem layout: identity is the basename plus an explicit flag.
    assert.equal(out.project.root, path.basename(dir));
    assert.equal(out.project.rootAbsolute, false);
    assert.ok(!path.isAbsolute(out.project.root));
  } finally { cleanup(dir); }
});

test('context packet goals window completeness is declared, not assumed', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const goal = createGoal(ctx, { title: 'Objective', status: 'open' });
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    // A complete window says so instead of staying silent.
    assert.equal(out.goalsTruncated, false);
    assert.deepEqual(out.goals,
      [{ id: goal.id, title: 'Objective', status: 'open' }]);
  } finally { cleanup(dir); }
});

test('context tasks.open excludes terminal states, not just CLOSE', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    createTask(ctx, { title: 'alive', contract: 'c',
      authorContext: 'a', scope: [] });
    createTask(ctx, { title: 'alive-2', contract: 'c',
      authorContext: 'a', scope: [] });
    const dead = createTask(ctx, { title: 'dead', contract: 'c',
      authorContext: 'a', scope: [] });
    // Reported bug: ABANDON counted as open. terminalStates() derives
    // terminality from the transition graph, so CLOSE is covered too.
    transitionTask(ctx, { id: dead.id, expectedRevision: 0, to: 'ABANDON' });
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(out.tasks.total, 3);
    assert.equal(out.tasks.open, 2);
    assert.equal(out.tasks.byState.ABANDON, 1);
  } finally { cleanup(dir); }
});

test('context packet over packetBudgetTokens emits a warning, not an error', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    // ~80 KiB of task title lands in tasks.ready -> ~20k estTok wire.
    createTask(ctx, { title: 'x'.repeat(80 * 1024), contract: 'c',
      authorContext: 'a', scope: [] });
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    assert.ok(out.warnings.some((w) => w.includes('packetBudgetTokens')));
    // The warning's own bytes are inside the recomputed wire figure.
    assert.equal(out.tokenEstimate.wire.estimatedTokens,
      estimateJson(out).estimatedTokens);
  } finally { cleanup(dir); }
});

test('workflow packet emits rendered only when it differs from content', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    // No placeholders in 'pipeline': rendered would duplicate content.
    const p = buildWorkflowPacket(ctx, { command: 'pipeline' });
    assert.equal(p.command.rendered, undefined);
    assert.equal(p.command.sameAsContent, true);
    assert.equal(typeof p.command.content, 'string');

    // A command body with $ARGUMENTS resolves into `rendered`.
    const body = 'Do $ARGUMENTS now.\n';
    writeFile(dir, '.scopegrain/commands/ph-args.md', body);
    const catAbs = `${dir}/.scopegrain/catalog.json`;
    const doc = JSON.parse(fs.readFileSync(catAbs, 'utf8'));
    doc.entries.push({
      kind: 'command', id: 'ph-args', path: 'commands/ph-args.md',
      description: 'placeholder command', modes: ['default'],
      sha256: sha(Buffer.from(body, 'utf8')),
    });
    fs.writeFileSync(catAbs, JSON.stringify(doc, null, 2) + '\n');
    const withArgs = buildWorkflowPacket(ctx,
      { command: 'ph-args', arguments: 'THINGS' });
    assert.equal(withArgs.command.rendered, 'Do THINGS now.\n');
    assert.equal(withArgs.command.sameAsContent, undefined);
    // Backward-compat consumer idiom: rendered ?? content.
    const fallback = (c) => c.rendered ?? (c.sameAsContent ? c.content : null);
    assert.equal(fallback(p.command), p.command.content);
    assert.equal(fallback(withArgs.command), 'Do THINGS now.\n');
  } finally { cleanup(dir); }
});

test('workflow packet declares posture and advisory token budget', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    // Lazy is the default posture: an unadorned call must not inline
    // bodies. Budget outcomes are catalog-size dependent and covered by
    // controlled route fixtures below rather than hard-coded here.
    const lazy = buildWorkflowPacket(ctx, { command: 'intake' });
    assert.deepEqual(lazy.posture,
      { current: 'lazy', recommended: 'lazy' });

    // Full inlining is an explicit opt-in and still trips the budget.
    const full = buildWorkflowPacket(ctx, { command: 'intake', full: true });
    assert.deepEqual(full.posture,
      { current: 'full', recommended: 'lazy' });
    assert.ok(full.warnings.some((w) =>
      w.includes('packetBudgetByRoute.trivial=2000')
      && w.includes('(budget route trivial)')),
      'full intake packet (~40k estTok) must trip the trivial-route budget');

    // Legacy explicit lazy:false keeps forcing full for old callers.
    const legacy = buildWorkflowPacket(ctx,
      { command: 'intake', lazy: false });
    assert.equal(legacy.posture.current, 'full');

    // full and lazy contradict each other and fail closed.
    assert.throws(
      () => buildWorkflowPacket(ctx, { command: 'intake', full: true, lazy: true }),
      (e) => e.code === 'INVALID_ARGS');

    // Packet warnings must not leak into the shared catalog object.
    const catalog = loadWorkspaceCatalog(ctx);
    assert.ok(!(catalog.warnings ?? [])
      .some((w) => String(w).includes('packetBudget')));
  } finally { cleanup(dir); }
});

test('workflow budget warning follows light and sdd methodology routes', () => {
  const targetTokens = 12000; // between the light (8000) and sdd (16000) budgets
  const light = lightFixture({ full: true });
  try {
    const opts = { command: 'pipeline', mode: 'task',
      taskId: light.task.id };
    light.task = scaleTaskContract(light, light.task, opts, targetTokens);
    const p = buildWorkflowPacket(light.ctx, opts);
    const est = estimateJson(p).estimatedTokens;
    assert.equal(p.methodology.taskCheck.route, 'light');
    assert.ok(est > 8000 && est < 16000,
      `fixture packet must sit between light/sdd budgets, got ${est}`);
    assert.ok(p.warnings.some((w) =>
      w.includes('packetBudgetByRoute.light=8000')
      && w.includes('(budget route light)')));
  } finally { cleanup(light.dir); }

  const formal = formalFixture({ full: true });
  try {
    const opts = { command: 'pipeline', mode: 'task',
      taskId: formal.task.id };
    formal.task = scaleTaskContract(formal, formal.task, opts, targetTokens);
    const p = buildWorkflowPacket(formal.ctx, opts);
    const est = estimateJson(p).estimatedTokens;
    assert.equal(p.methodology.taskCheck.route, 'sdd');
    assert.ok(est > 8000 && est < 16000,
      `fixture packet must sit between light/sdd budgets, got ${est}`);
    assert.ok(!p.warnings.some((w) => w.includes('packetBudget')),
      'the same packet size remains under the larger sdd-route budget');

    formal.task = scaleTaskContract(formal, formal.task, opts, 17000);
    const over = buildWorkflowPacket(formal.ctx, opts);
    const overEst = estimateJson(over).estimatedTokens;
    assert.ok(overEst > 16000,
      `scaled sdd packet must exceed its exact budget, got ${overEst}`);
    assert.ok(over.warnings.some((w) =>
      w.includes('packetBudgetByRoute.sdd=16000')
      && w.includes('(budget route sdd)')),
      'sdd packet over 16000 must name the exact sdd budget');
  } finally { cleanup(formal.dir); }
});

test('readWorklog serves a bounded tail window instead of the whole file', () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const task = createTask(ctx, { title: 'T', contract: 'C',
      authorContext: 'a', scope: [] });
    // ~200 KiB log: larger than the take*MAX_LINE_BYTES window for tail=5
    // (~80 KiB) but under the 1 MiB document cap.
    for (let i = 0; i < 40; i++) {
      appendWorklog(ctx, 'progress',
        { taskId: task.id, title: `e${i}`, summary: 's'.repeat(4000) });
    }
    const bounded = readWorklog(ctx, 'progress', { tail: 5 });
    assert.equal(bounded.truncated, true);
    assert.equal(bounded.entries.length, 5);
    assert.equal(bounded.entries.at(-1).title, 'e39');
    // tail:0 consumes nothing and never opens the file window.
    const none = readWorklog(ctx, 'progress', { tail: 0 });
    assert.deepEqual(none,
      { entries: [], malformed: [], truncated: false, tail: 0 });
    // A small log still reads fully and reports truncated:false.
    const { dir: dir2, ctx: ctx2 } = ctxWithWorkspace();
    try {
      const t2 = createTask(ctx2, { title: 'T2', contract: 'C',
        authorContext: 'a', scope: [] });
      appendWorklog(ctx2, 'progress', { taskId: t2.id, title: 'only' });
      const small = readWorklog(ctx2, 'progress', { tail: 5 });
      assert.equal(small.truncated, false);
      assert.equal(small.entries.length, 1);
    } finally { cleanup(dir2); }
  } finally { cleanup(dir); }
});
