// SPDX-License-Identifier: Apache-2.0
// Context/memory wave (task 9e465b01): opt-in worklog compression validated
// deterministically, adaptive trim tiering (declared drop order) and the
// active-vs-archive memory tiers. No host model, tokenizer or VantaDB backend
// is involved: every assertion is a pure deterministic fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { appendWorklog, readWorklog } from '../src/core/worklog.mjs';
import {
  assembleContextPacket, compressLogEntries,
} from '../src/core/context-packet.mjs';
import {
  bootstrappedCtx, bootstrappedMiniCtx, cleanup, writeFile,
} from './helpers.mjs';

test('compressLogEntries is deterministic, pure and fails closed on bounds', () => {
  const entries = Array.from({ length: 20 }, (_, i) => ({
    i, at: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z`,
  }));
  const snapshot = structuredClone(entries);
  const a = compressLogEntries(entries, 6);
  const b = compressLogEntries(entries, 6);
  assert.deepEqual(a, b);
  assert.deepEqual(entries, snapshot, 'input entries are never mutated');
  assert.deepEqual(a.compressed, {
    strategy: 'evenly-spaced-head-tail', read: 20, kept: 6, maxEntries: 6,
  });
  assert.equal(a.entries[0].i, 0);
  assert.equal(a.entries.at(-1).i, 19);
  // Boundary: exactly maxEntries is a no-op with no declared drop.
  const exact = compressLogEntries(entries.slice(0, 6), 6);
  assert.equal(exact.compressed, null);
  assert.deepEqual(exact.entries, entries.slice(0, 6));
  assert.equal(compressLogEntries(entries, 2).entries.length, 2);
  assert.deepEqual(compressLogEntries(entries, 2).entries.map((e) => e.i),
    [0, 19]);
  // Non-array input degrades to a no-op; invalid bounds fail closed.
  const notArray = { nope: true };
  assert.deepEqual(compressLogEntries(notArray), {
    entries: notArray, compressed: null,
  });
  for (const bad of [0, 1, -1, 1.5, '6']) {
    assert.throws(() => compressLogEntries(entries, bad),
      (e) => e.code === 'INVALID_ARGS', `maxEntries=${String(bad)}`);
  }
});

test('packet compression is opt-in for both progress and activity tails', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const task = createTask(ctx, {
      title: 'Compression task', contract: 'c',
      authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 12; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `p-${i}`, summary: 's'.repeat(2000),
      });
      appendWorklog(ctx, 'activity', {
        taskId: task.id, title: `a-${i}`, summary: 't'.repeat(2000),
      });
    }
    const opts = { noVantadb: true, noStructure: true, tail: 12 };
    const plain = await assembleContextPacket(ctx, opts);
    assert.equal(plain.progress.compressed, undefined);
    assert.equal(plain.activity.compressed, undefined);
    assert.equal(plain.progress.entries.length, 12);
    const compressed = await assembleContextPacket(ctx,
      { ...opts, compress: true });
    for (const key of ['progress', 'activity']) {
      assert.deepEqual(compressed[key].compressed, {
        strategy: 'evenly-spaced-head-tail', read: 12, kept: 6, maxEntries: 6,
      });
      assert.equal(compressed[key].entries.length, 6);
      assert.match(compressed[key].entries.at(-1).title,
        key === 'progress' ? /^p-11$/ : /^a-11$/);
    }
    // Tail shorter than the default keeps everything: compression is a
    // declared no-op (no misleading compressed block).
    const small = await assembleContextPacket(ctx,
      { noVantadb: true, noStructure: true, tail: 4, compress: true });
    assert.equal(small.progress.compressed, undefined);
    assert.equal(small.activity.compressed, undefined);
    // Same fixture/options twice produce the same compressed sections.
    const again = await assembleContextPacket(ctx,
      { ...opts, compress: true });
    assert.deepEqual(again.progress, compressed.progress);
    assert.deepEqual(again.activity, compressed.activity);
  } finally { cleanup(dir); }
});

test('adaptive trim drops payload in declared tiers and keeps mandatory sections', async () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const task = createTask(ctx, {
      title: 'Tier fixture', contract: 'c', authorContext: 'a', scope: [],
    });
    for (let i = 0; i < 6; i += 1) {
      appendWorklog(ctx, 'progress', {
        taskId: task.id, title: `progress-${i}`, summary: 's'.repeat(3000),
      });
      appendWorklog(ctx, 'activity', {
        taskId: task.id, title: `activity-${i}`, summary: 'a'.repeat(3000),
      });
    }
    // Baseline: no budget block and no drops (strictly opt-in trim).
    const baseline = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true, tail: 6,
      catalogBudget: { profile: 'full' },
    });
    assert.equal(baseline.budget, undefined);
    assert.ok(baseline.catalogBudget.byKind);
    assert.equal(baseline.activity.droppedForBudget, undefined);
    assert.equal(baseline.progress.droppedForBudget, undefined);

    // Tight budget: lowest-value payload goes first — catalog summary
    // (per-kind rows, then the whole section), then activity, then progress.
    const tight = await assembleContextPacket(ctx, {
      noVantadb: true, noStructure: true, tail: 6,
      catalogBudget: { profile: 'full' }, tokenBudget: 2000,
    });
    assert.equal(tight.catalogBudget.byKind, undefined);
    assert.equal(tight.catalogBudget.byKindDroppedForBudget, true);
    assert.equal(tight.catalogBudget.droppedForBudget, true);
    assert.equal(tight.activity.droppedForBudget, true);
    assert.equal(tight.activity.entries.length, 1);
    assert.deepEqual(tight.activity.summary, {
      read: 6, kept: 1,
      firstAt: tight.activity.entries[0].at,
      lastAt: tight.activity.entries.at(-1).at,
    });
    assert.equal(tight.progress.droppedForBudget, true);
    assert.equal(tight.progress.entries.length, 1);
    assert.equal(tight.progress.summary.read, 6);
    assert.equal(tight.progress.summary.kept, 1);
    assert.ok(tight.warnings.some((w) => w.includes('budget=')),
      JSON.stringify(tight.warnings));
    // Irreducible mandatory sections stay present and untrimmed.
    for (const k of ['instructions', 'config', 'methodology', 'intake',
      'workspace', 'tasks', 'goals', 'userContext']) {
      assert.ok(Object.hasOwn(tight, k), `mandatory section ${k} present`);
    }
    assert.equal(tight.tasks.total, 1);
  } finally { cleanup(dir); }
});

test('memory tiers: active log is separate from immutable archive segments', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const activeLine = JSON.stringify({
      at: new Date().toISOString(), topic: 'tier', text: 'active lesson',
      ref: null, taskId: null,
    });
    const archivedLine = JSON.stringify({
      at: '2026-01-01T00:00:00.000Z', topic: 'tier', text: 'archived lesson',
      ref: null, taskId: null,
    });
    writeFile(dir, '.scopegrain/memory/lessons.jsonl', `${activeLine}\n`);
    writeFile(dir,
      '.scopegrain/memory/archive/lessons-2026-01-01T00-00-00-000Z-abc123.jsonl',
      `${archivedLine}\n`);

    // Default read is the active operational tier only.
    const activeOnly = readWorklog(ctx, 'lessons', { tail: 10 });
    assert.equal(activeOnly.entries.length, 1);
    assert.equal(activeOnly.entries[0].text, 'active lesson');
    // Archive-aware read reaches the older immutable tier, oldest first.
    const both = readWorklog(ctx, 'lessons', { tail: 10, archives: true });
    assert.deepEqual(both.entries.map((e) => e.text),
      ['archived lesson', 'active lesson']);
    // Appends keep writing the active tier without touching the archive.
    appendWorklog(ctx, 'lessons', { topic: 'tier', text: 'fresh lesson' });
    const afterAppend = readWorklog(ctx, 'lessons', { tail: 10 });
    assert.deepEqual(afterAppend.entries.map((e) => e.text),
      ['active lesson', 'fresh lesson']);
    const archivedAgain = readWorklog(ctx, 'lessons',
      { tail: 10, archives: true });
    assert.equal(archivedAgain.entries[0].text, 'archived lesson');
  } finally { cleanup(dir); }
});

test('memory log names are a closed namespace (no path escape into another log)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const name of ['../progress', 'progress/../../x', 'unknown-log', '']) {
      assert.throws(
        () => appendWorklog(ctx, name, {
          taskId: crypto.randomUUID(), title: 'escape attempt',
        }),
        (e) => e.code === 'INVALID_ARGS', `log name ${JSON.stringify(name)}`);
    }
    // No file was created by the rejected mutations.
    assert.equal(readWorklog(ctx, 'lessons', { tail: 5 }).entries.length, 0);
    assert.equal(readWorklog(ctx, 'progress', { tail: 5 }).entries.length, 0);
  } finally { cleanup(dir); }
});
