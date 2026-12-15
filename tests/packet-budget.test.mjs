// SPDX-License-Identifier: Apache-2.0
// Packet token accounting: tokenEstimate wire honesty (self-inclusive
// fixed point), command.rendered deduplication, advisory route-aware
// workflow budgets, the legacy context-packet budget and lazy posture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import {
  buildWorkflowPacket, packetBudgetForRoute,
} from '../src/core/workflows.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { createTask, taskFilePath } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import { appendWorklog, createGoal, readWorklog }
  from '../src/core/worklog.mjs';
import {
  bootstrappedCtx, bootstrappedMiniCtx, cleanup, writeFile,
} from './helpers.mjs';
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

// --- 694 default-packet budget gate -------------------------------------
// The advisory ceiling is 16000 estTok (utf8-bytes/4, policy
// packetBudgetTokens). This lane is the CI gate: it measures the DEFAULT
// session-start context packet (no tokenBudget opt-in, no --full) on
// (a) a clean first-time bootstrap and (b) a representative grown fixture
// (hundreds of PLAN tasks, plan-blocked members, realistic worklog tails),
// and fails if either default packet exceeds the ceiling. The grown
// enrolled repo itself is measured for information only (see RESULT);
// it is not the gate fixture, because its state is operator data, not a
// reproducible product fixture.
test('694 gate: clean first-session default packets fit the 16000 budget', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    const wire = out.tokenEstimate.wire.estimatedTokens;
    assert.equal(out.tokenEstimate.wire.estimator, TOKEN_ESTIMATOR);
    assert.ok(wire <= 16000,
      `clean default context packet must fit 16000 estTok, got ${wire}`);
    assert.deepEqual(out.warnings, []);
    // Mandatory packet information survives any trim: present as keys
    // (values may be null/[] on a clean session, never absent keys).
    for (const k of ['instructions', 'config', 'methodology', 'intake',
      'userContext', 'goals', 'pendingJournalOperations', 'tasks']) {
      assert.ok(Object.hasOwn(out, k), `mandatory section ${k} present`);
    }
    // Default workflow packet: minimal core profile + lazy (index-only)
    // catalog selection is the default posture, and it also fits 16000.
    const wf = buildWorkflowPacket(ctx, { command: 'pipeline' });
    assert.equal(wf.posture.current, 'lazy');
    assert.equal(wf.profile.id, 'core');
    const wfEst = estimateJson(wf).estimatedTokens;
    assert.ok(wfEst <= 16000,
      `clean default workflow packet must fit 16000 estTok, got ${wfEst}`);
  } finally { cleanup(dir); }
});

test('694 gate: grown representative default context packet fits 16000', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    // One plan: a root plus 80 dependents -> 80 blocked rows, each row
    // repeating its task title (the grown-repo inflation shape).
    const planTasks = [{
      key: 'root', title: 'Root task representative grown state fixture task',
      contract: 'c', scope: ['src/x'], dependsOn: [],
    }];
    for (let i = 0; i < 80; i++) {
      planTasks.push({
        key: `d${i}`,
        title: `Dependent task ${i} representative grown state fixture`,
        contract: 'c', scope: ['src/x'], dependsOn: ['root'],
      });
    }
    const prep = preparePlan(ctx, { key: 'grown-694',
      title: 'Grown representative', authorContext: 'a', tasks: planTasks });
    applyPlan(dir, preflightPlan(dir, prep.files));
    // 250 standalone ready tasks seeded by cloning one valid record
    // (createTask per record is ~0.4 s each; direct record writes are
    // the saveTask precedent used by the fixtures above). Every clone
    // keeps the template's valid V3 shape with a fresh id/slug/title.
    const tpl = createTask(ctx, {
      title: 'Representative task 0 cargar contexto de sesion por defecto',
      contract: 'c', authorContext: 'a', scope: ['src/x'],
      priority: 'p1', backlog: 'representative-grown' });
    const priorities = ['p0', 'p1', 'p2', 'p3', 'backlog'];
    for (let i = 1; i < 250; i++) {
      const rec = structuredClone(tpl);
      rec.id = crypto.randomUUID();
      rec.slug = `${String(i).padStart(3, '0')}-rep-${i}`;
      rec.title = `Representative task ${i} cargar contexto de sesion por defecto`;
      rec.priority = priorities[i % priorities.length];
      rec.backlog = 'representative-grown';
      fs.writeFileSync(taskFilePath(ctx, rec.id),
        JSON.stringify(rec, null, 2) + '\n');
    }
    createGoal(ctx, { title: 'Representative open goal', status: 'open' });
    const rootId = prep.plan.tasks[0].id;
    for (let i = 0; i < 5; i++) {
      appendWorklog(ctx, 'progress', { taskId: rootId, title: `progress ${i}`,
        summary: 'p'.repeat(900) });
      appendWorklog(ctx, 'activity', { taskId: rootId, title: `activity ${i}`,
        summary: 'a'.repeat(900) });
    }
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    const wire = out.tokenEstimate.wire.estimatedTokens;
    assert.ok(wire <= 16000,
      `grown representative default packet must fit 16000 estTok, got ${wire}`);
    assert.ok(!out.warnings.some((w) => w.includes('packetBudgetTokens')),
      `no budget warning expected inside the gate, got ${out.warnings}`);
    // Untrimmed totals stay truthful: trimming is declared, never silent.
    assert.equal(out.tasks.total, 331);
    assert.equal(out.tasks.open, 331);
    assert.equal(out.tasks.readyTotal, 251);
    assert.equal(out.tasks.blockedTotal, 80);
    assert.equal(out.tasks.readyTruncated, true);
    assert.equal(out.tasks.blockedTruncated, true);
    assert.ok(out.tasks.ready.length < out.tasks.readyTotal);
    assert.ok(out.tasks.blocked.length < out.tasks.blockedTotal);
    assert.ok(Array.isArray(out.tasks.ready) && out.tasks.ready.length > 0);
    assert.ok(Array.isArray(out.tasks.blocked) && out.tasks.blocked.length > 0);
    for (const k of ['instructions', 'config', 'methodology', 'intake',
      'userContext', 'goals', 'pendingJournalOperations']) {
      assert.ok(Object.hasOwn(out, k), `mandatory section ${k} present`);
    }
    assert.equal(out.goals.length, 1);
  } finally { cleanup(dir); }
});

// --- 612 catalog package budget -----------------------------------------
// The eager catalog index is the injected context cost of a mounted ECC
// catalog; resource bodies stay on-demand material (744's available vs
// injected split). The full-init fixture projects every governed manifest
// entry, so these tests run against the complete catalog mounted.
test('612 gate: complete catalog mounted, minimal/core packets fit 16000', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    for (const profile of ['minimal', 'core']) {
      const out = await assembleContextPacket(ctx,
        { noVantadb: true, catalogBudget: { profile } });
      const s = out.catalogBudget;
      assert.equal(s.profile, profile);
      assert.equal(s.index.requestedTokens, 16000);
      assert.equal(s.index.basis, 'projected-catalog-index');
      assert.equal(s.index.withinBudget, true,
        `${profile} eager index must fit 16000, got ${s.index.estimatedTokens}`);
      assert.equal(s.entries.truncated, false);
      assert.equal(s.entries.kept, s.entries.total);
      assert.deepEqual(s.warnings, []);
      // The whole packet stays under the advisory ceiling as well.
      assert.ok(out.tokenEstimate.wire.estimatedTokens <= 16000,
        `${profile} packet wire must fit 16000`);
      // 694 caps unchanged: capped lists keep their declared totals.
      assert.equal(typeof out.tasks.readyTotal, 'number');
      assert.equal(typeof out.tasks.blockedTotal, 'number');
      assert.equal(typeof out.tasks.readyTruncated, 'boolean');
      assert.equal(typeof out.tasks.blockedTruncated, 'boolean');
      assert.ok(out.tasks.ready.length <= 25);
      assert.ok(out.tasks.blocked.length <= 20);
      assert.equal(out.tasks.total, 0);
    }
    const full = await assembleContextPacket(ctx,
      { noVantadb: true, catalogBudget: { profile: 'full' } });
    const s = full.catalogBudget;
    assert.ok(s.entries.total > 100);
    assert.equal(s.entries.truncated, true);
    assert.ok(s.entries.kept < s.entries.total);
    assert.equal(s.index.withinBudget, true);
    assert.ok(s.warnings.length >= 1);
    // Priority: every core-tier entry survives before advanced ones.
    assert.equal(s.byTier.core.kept, s.byTier.core.total);
    assert.ok(s.byTier.advanced.kept < s.byTier.advanced.total);
    // Bodies are declared as available material, never injected context.
    assert.equal(s.bodies.onDemand, true);
    assert.ok(s.bodies.bytes > 0);
    // Per-section summary: the figure in tokenEstimate is the section's.
    assert.equal(full.tokenEstimate.sections.catalogBudget.estimatedTokens,
      estimateJson(s).estimatedTokens);
  } finally { cleanup(dir); }
});

test('612: tokenBudget shares one number and the adaptive trim declares drops', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    // The catalog budget reads the 306 opt-in number instead of a new flag.
    const shared = await assembleContextPacket(ctx, {
      noVantadb: true, catalogBudget: { profile: 'full' }, tokenBudget: 100000,
    });
    assert.equal(shared.catalogBudget.index.requestedTokens, 100000);
    assert.equal(shared.budget.requestedTokens, 100000);
    // Force an over-budget packet with an irreducible section (~80 KiB task
    // title): the catalog summary is trimmed first, and every drop stays
    // declared instead of being silently dropped.
    createTask(ctx, { title: 'x'.repeat(80 * 1024), contract: 'c',
      authorContext: 'a', scope: [] });
    const p = await assembleContextPacket(ctx, {
      noVantadb: true, catalogBudget: { profile: 'full' }, tokenBudget: 5000,
    });
    assert.equal(p.catalogBudget.byKind, undefined);
    assert.equal(p.catalogBudget.byKindDroppedForBudget, true);
    assert.equal(p.catalogBudget.droppedForBudget, true);
    assert.equal(p.budget.withinBudget, false);
  } finally { cleanup(dir); }
});

test('612: a synthetic large catalog stays bounded with declared totals', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const catalogAbs = path.join(dir, '.scopegrain', 'catalog.json');
    const doc = JSON.parse(fs.readFileSync(catalogAbs, 'utf8'));
    const baseEntries = doc.entries.length;
    const baseSkills = doc.entries.filter((e) => e.kind === 'skill').length;
    const added = 200;
    for (let i = 0; i < added; i++) {
      const rel = `skills/synth-${i}/SKILL.md`;
      const content = `# synthetic skill ${i}\n`;
      writeFile(dir, `.scopegrain/${rel}`, content);
      doc.entries.push({
        kind: 'skill', id: `synth-${i}`, path: rel,
        description: `synthetic scaling entry ${i} for catalog budget`,
        sha256: sha(Buffer.from(content, 'utf8')), tier: 'advanced',
      });
    }
    fs.writeFileSync(catalogAbs, JSON.stringify(doc, null, 2) + '\n');
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, catalogBudget: { profile: 'full' } });
    const s = out.catalogBudget;
    assert.equal(s.entries.total, baseEntries + added);
    assert.equal(s.byKind.skill.total, baseSkills + added);
    assert.equal(s.entries.truncated, true);
    assert.ok(s.entries.kept < s.entries.total);
    assert.equal(s.index.withinBudget, true);
    assert.equal(s.byTier.core.kept, s.byTier.core.total,
      'priority content survives a growing catalog');
    assert.ok(s.warnings.some((w) => w.includes('truncated')));
    // The packet itself stays bounded although the catalog grew.
    assert.ok(out.tokenEstimate.wire.estimatedTokens <= 16000);
    // minimal/core are untouched by the advanced frontier growth.
    for (const profile of ['minimal', 'core']) {
      const small = await assembleContextPacket(ctx,
        { noVantadb: true, catalogBudget: { profile } });
      assert.equal(small.catalogBudget.entries.truncated, false);
      assert.equal(small.catalogBudget.index.withinBudget, true);
    }
  } finally { cleanup(dir); }
});
