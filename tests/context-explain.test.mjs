// SPDX-License-Identifier: Apache-2.0
// Context packet X-ray layer (--explain): per-section provenance, flag
// accounting and --fields projection reporting. The layer is a pure
// projection over the assembled packet — it never mutates state and
// tokenEstimate figures never cover it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import {
  appendWorklog, createGoal, isGoalOpen, transitionGoal,
} from '../src/core/worklog.mjs';
import { TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { bootstrappedMiniCtx, cleanup, fakeIO, writeFile }
  from './helpers.mjs';

function ctxWithWorkspace() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx };
}

test('context --explain: off by default, on adds registered provenance', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const plain = await assembleContextPacket(ctx, { noVantadb: true });
    assert.equal(plain.explain, undefined);

    const out = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    assert.equal(out.explain.schemaVersion, 1);
    assert.equal(out.explain.estimator, TOKEN_ESTIMATOR);
    // Every packet section carries a registered entry — no generic
    // 'section without registered provenance' fallbacks for known keys.
    for (const k of Object.keys(out)) {
      if (k === 'explain') continue;
      assert.ok(out.explain.sections[k], `missing section ${k}`);
      assert.notEqual(out.explain.sections[k].basis,
        'section without registered provenance', `unregistered ${k}`);
      assert.equal(typeof out.explain.sections[k].source, 'string');
    }
  } finally {
    cleanup(dir);
  }
});

test('context --explain: flags drive exclusion notes', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, {
      explain: true, noVantadb: true, noStructure: true, tail: 2,
    });
    const { flags, sections } = out.explain;
    assert.equal(flags.noVantadb, true);
    assert.equal(flags.noStructure, true);
    assert.equal(flags.tail, 2);
    assert.ok(sections.vantadb.notes.some(
      (n) => n.includes('--no-vantadb')));
    assert.ok(sections.structure.notes.some(
      (n) => n.includes('--no-structure')));
    assert.equal(sections.progress.basis, 'tail 2');
  } finally {
    cleanup(dir);
  }
});

test('context --explain: per-section tokens match tokenEstimate', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    for (const [k, s] of Object.entries(out.explain.sections)) {
      // tokenEstimate excludes its own section (excludesSelf contract):
      // the explain layer reports null there, matching nothing else.
      const declared = out.tokenEstimate.sections[k];
      assert.equal(s.estimatedTokens,
        declared === undefined ? null : declared.estimatedTokens, k);
    }
    // The explain block itself is appended after the estimate pass and
    // stays outside the declared figures — the note says so.
    assert.ok(out.explain.note.includes('exclude'));
    assert.equal(out.tokenEstimate.sections.explain, undefined);
  } finally {
    cleanup(dir);
  }
});

test('context --explain: --fields reports matched and unknown names', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const out = await assembleContextPacket(ctx, {
      noVantadb: true, explain: true,
      fields: 'tasks,explain,bogus-field',
    });
    assert.deepEqual(out.explain.projection.requested,
      ['tasks', 'explain', 'bogus-field']);
    assert.deepEqual(out.explain.projection.matched, ['tasks', 'explain']);
    assert.deepEqual(out.explain.projection.unknown, ['bogus-field']);
    assert.equal(out.explain.projection.appliedAfter, 'assembly');
    assert.equal(out.explain.flags.fields, 'tasks,explain,bogus-field');
  } finally {
    cleanup(dir);
  }
});

test('context --explain: userContext provenance reflects the real file', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const absent = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    assert.ok(absent.explain.sections.userContext.notes.some(
      (n) => n.includes('absent')));

    writeFile(dir, '.scopegrain/context.md', '# owner notes\n');
    const present = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    assert.equal(present.explain.sections.userContext.source,
      '.scopegrain/context.md');
    assert.equal(present.explain.sections.userContext.notes, undefined);
  } finally {
    cleanup(dir);
  }
});

test('context --explain --fields: explain projects like a normal key', async () => {
  const { dir } = ctxWithWorkspace();
  try {
    const { run } = await import('../src/cli.mjs');
    const kept = fakeIO();
    assert.equal(await run(
      ['context', '--project', dir, '--no-vantadb', '--explain',
        '--fields', 'tasks,explain'], kept), 0);
    const keptPacket = JSON.parse(kept.out.stdout.join(''));
    assert.ok(keptPacket.tasks);
    assert.ok(keptPacket.explain);
    const dropped = fakeIO();
    assert.equal(await run(
      ['context', '--project', dir, '--no-vantadb', '--explain',
        '--fields', 'tasks'], dropped), 0);
    const droppedPacket = JSON.parse(dropped.out.stdout.join(''));
    assert.ok(droppedPacket.tasks);
    // --fields tasks drops explain like any unlisted key; the typo
    // surface lives in explain.projection, only reachable when explain
    // itself is kept.
    assert.equal(droppedPacket.explain, undefined);
  } finally {
    cleanup(dir);
  }
});

test('context --explain: goalsTruncated carries a truncation note', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    // Exceed the BYTE window: goals are latest-per-id and are no longer
    // amputated by the 1000-line cap (BC-CORE-005) or by a normally
    // rotated archive segment (BC-CORE-004); only a foreign oversized
    // file (past cap + one maximum line) leaves open goals possibly
    // missing, and the packet must declare it instead of presenting a
    // partial list.
    const mem = ctx.config.paths.memory;
    const padLine = JSON.stringify({ note: 'x'.repeat(1024) });
    const lines = Array.from(
      { length: Math.ceil(
        (loadLimits().maxDocumentBytes + 16 * 1024) / padLine.length) + 5 },
      () => padLine);
    writeFile(dir, `${mem}/goals.jsonl`, `${lines.join('\n')}\n`);
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    assert.equal(out.goalsTruncated, true);
    assert.ok(out.explain.sections.goalsTruncated.notes.some(
      (n) => n.includes('truncated')));
  } finally {
    cleanup(dir);
  }
});

test('context --explain: tail-truncated progress/activity note older entries, distinct from read error', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    // BC-VI-008 residual (464): truncated:true is the NORMAL case for any
    // log exceeding the tail. The packet section already carries
    // truncated:true, but explain must say so in words a host cannot
    // misread as a read degradation — and must not label it a read error.
    const taskId = crypto.randomUUID();
    for (let i = 0; i < 3; i += 1) {
      appendWorklog(ctx, 'progress', { taskId, title: `p${i}` });
      appendWorklog(ctx, 'activity', { taskId, title: `a${i}` });
    }
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true, tail: 2 });
    for (const key of ['progress', 'activity']) {
      assert.equal(out[key].truncated, true, `${key} section truncated`);
      assert.equal(out[key].entries.length, 2, `${key} tail window`);
      assert.equal(out[key].error, undefined, `${key} is not an error`);
      const notes = out.explain.sections[key].notes ?? [];
      assert.ok(notes.some((n) => n.includes('older entries beyond tail')),
        `${key} explain notes older entries beyond tail, got ${JSON.stringify(notes)}`);
      assert.ok(!notes.some((n) => n.includes('read error')),
        `${key} truncation must not be labelled a read error`);
    }
    // Control: a window covering the whole log carries no such note.
    const full = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true, tail: 50 });
    assert.equal(full.progress.truncated, false);
    assert.equal(full.explain.sections.progress.notes, undefined);
    assert.equal(full.explain.sections.activity.notes, undefined);
  } finally {
    cleanup(dir);
  }
});

test('context packet: non-terminal V2 goals appear with their status', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const mk = (title, to) => {
      const g = createGoal(ctx, { title });
      if (to) transitionGoal(ctx, g.id, to);
      return g;
    };
    const expected = [
      [mk('legacy open', null), 'open'],
      [mk('proposed one', 'proposed'), 'proposed'],
      [mk('active one', 'active'), 'active'],
      [mk('at-risk one', 'at-risk'), 'at-risk'],
      [mk('verifying one', 'verifying'), 'verifying'],
      [mk('stalled one', 'stalled'), 'stalled'],
    ];
    mk('done one', 'achieved');
    mk('abandoned one', 'abandoned');
    mk('dropped one', 'dropped');
    const out = await assembleContextPacket(ctx, { noVantadb: true });
    const byId = new Map(out.goals.map((g) => [g.id, g]));
    for (const [goal, status] of expected) {
      assert.equal(byId.get(goal.id)?.status, status, `goal in ${status}`);
    }
    assert.equal(out.goals.length, expected.length);
  } finally {
    cleanup(dir);
  }
});

test('isGoalOpen: unknown/absent statuses are never open; viewer mirror stays in parity', async () => {
  for (const s of ['flying', undefined, null, 42]) {
    assert.equal(isGoalOpen(s), false, String(s));
  }
  // Parity universe is derived, never hand-listed: the GOAL_STATUSES
  // literal in worklog.mjs is the authoritative core set (same
  // source-reading pattern as mcp-audit.test.mjs), so a future status
  // is covered — and must be mirrored — without editing this test.
  const core = fs.readFileSync(
    new URL('../src/core/worklog.mjs', import.meta.url), 'utf8');
  const coreMatch = core.match(
    /const GOAL_STATUSES = new Set\(\[([^\]]*)\]\)/);
  assert.ok(coreMatch, 'core GOAL_STATUSES literal present');
  const universe = [...coreMatch[1].matchAll(/'([^']+)'/g)]
    .map((x) => x[1]);
  assert.ok(universe.length > 0, 'core GOAL_STATUSES is not empty');
  const expectedOpen = universe.filter((s) => isGoalOpen(s));
  // Anchored to this module, not process.cwd(): the runner may start
  // anywhere and must still read this checkout's mirror.
  const tsx = fs.readFileSync(new URL(
    '../viewer/src/components/WorkspaceDomainGrid.tsx', import.meta.url),
  'utf8');
  const m = tsx.match(/GOAL_OPEN_STATUSES = new Set\(\[([^\]]+)\]\)/s);
  assert.ok(m, 'viewer GOAL_OPEN_STATUSES mirror present');
  const mirrored = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  // Ordered-set equality: catches a missing mirror entry, an extra
  // entry, a duplicate, or a reorder — for present and future states.
  assert.deepEqual(mirrored, expectedOpen,
    `viewer GOAL_OPEN_STATUSES must equal core open statuses ${JSON.stringify(expectedOpen)}`);
  // --explain provenance states the real filter, not the legacy rule.
  const { dir, ctx } = ctxWithWorkspace();
  try {
    createGoal(ctx, { title: 'Explained' });
    const out = await assembleContextPacket(ctx,
      { noVantadb: true, explain: true });
    assert.match(out.explain.sections.goals.basis, /non-terminal/);
  } finally { cleanup(dir); }
});

test('context --explain: deterministic across calls', async () => {
  const { dir, ctx } = ctxWithWorkspace();
  try {
    const opts = { noVantadb: true, noStructure: true, explain: true };
    const a = await assembleContextPacket(ctx, opts);
    const b = await assembleContextPacket(ctx, opts);
    assert.deepEqual(a.explain, b.explain);
  } finally {
    cleanup(dir);
  }
});
