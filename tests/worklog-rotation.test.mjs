// SPDX-License-Identifier: Apache-2.0
// Operational-memory rotation: byte rotation remains backwards compatible,
// episodic JSONL logs rotate at the maximum readable line window and at the
// session inactivity TTL derived from operation limits. Archive segments are
// immutable evidence and opt-in readers continue backwards across them.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  appendWorklog, createGoal, listGoals, memoryRotationThresholds, readWorklog,
  skillOutcomeStats, transitionGoal,
} from '../src/core/worklog.mjs';
import { proposeMemoryRules } from '../src/core/memory-rules.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bootstrappedMiniCtx, cleanup, writeFile } from './helpers.mjs';

const memoryAbs = (dir, ctx, ...parts) => path.join(
  dir, ...ctx.config.paths.memory.split('/'), ...parts);
const linesOf = (file) => fs.readFileSync(file, 'utf8')
  .split('\n').filter((l) => l.trim() !== '');
const archives = (dir, ctx, name) => {
  const archiveDir = memoryAbs(dir, ctx, 'archive');
  return fs.existsSync(archiveDir)
    ? fs.readdirSync(archiveDir).filter((n) => n.startsWith(`${name}-`))
    : [];
};
const goalLine = (id, title, status = 'open') => JSON.stringify({
  at: new Date().toISOString(), id, title, description: null,
  status, horizon: null, metrics: null,
});
const samePath = (a, b) => path.resolve(String(a)) === path.resolve(b);

test('rotation thresholds are derived from the JSONL reader and session budget policy', () => {
  const limits = loadLimits();
  const t = memoryRotationThresholds(limits);
  assert.equal(t.maxDocumentBytes, limits.maxDocumentBytes);
  assert.equal(t.maxActiveLines, 1000);
  assert.equal(t.sessionTtlMs,
    limits.budgetDefaults.maxDurationMinutes * 60 * 1000);
  assert.equal(t.basis.maxActiveLines, 'worklog.MAX_TAIL read window');
  assert.equal(t.basis.sessionTtlMs,
    'operation-limits.budgetDefaults.maxDurationMinutes');
});

test('line-count rotation archives the full segment and archive-aware reads keep recent evidence', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const active = memoryAbs(dir, ctx, 'lessons.jsonl');
    const at = new Date().toISOString();
    const seed = [];
    for (let i = 0; i < 1000; i += 1) {
      seed.push(JSON.stringify({
        at, topic: 'bulk', text: `lesson ${i}`, ref: null, taskId: null,
      }));
    }
    writeFile(dir, '.scopegrain/memory/lessons.jsonl', `${seed.join('\n')}\n`);
    appendWorklog(ctx, 'lessons', { topic: 'bulk', text: 'new lesson' });
    assert.equal(archives(dir, ctx, 'lessons').length, 1);
    assert.equal(linesOf(active).length, 1);

    const activeOnly = readWorklog(ctx, 'lessons', { tail: 1000 });
    assert.equal(activeOnly.entries.length, 1);
    assert.equal(activeOnly.truncated, false);
    const across = readWorklog(ctx, 'lessons', { tail: 1000, archives: true });
    assert.equal(across.entries.length, 1000);
    // BC-VI-008: the 1001st (oldest) line fell outside the tail window
    // across segments, so the read must say so.
    assert.equal(across.truncated, true);
    assert.equal(across.entries[0].text, 'lesson 1',
      'the newest 1000 of 1001 entries drop exactly the oldest line');
    assert.equal(across.entries.at(-1).text, 'new lesson');
    // Memory-rule proposals opt into the archive chain: rotation does not
    // erase recurrence evidence from the lessons feedback loop.
    const proposals = proposeMemoryRules(ctx);
    assert.ok(proposals.proposals.some((p) => p.topic === 'bulk'));
  } finally { cleanup(dir); }
});

test('session inactivity TTL starts a fresh segment and outcomes feedback reads across it', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'outcome source', contract: 'c', authorContext: 'a', scope: [],
    });
    const ttl = memoryRotationThresholds().sessionTtlMs;
    const oldAt = new Date(Date.now() - ttl - 60_000).toISOString();
    writeFile(dir, '.scopegrain/memory/outcomes.jsonl', `${JSON.stringify({
      at: oldAt, taskId: task.id, outcome: 'ok',
      skills: ['security-and-hardening'],
    })}\n`);
    appendWorklog(ctx, 'outcomes', {
      taskId: task.id, outcome: 'ok', skills: ['security-and-hardening'],
    });
    assert.equal(archives(dir, ctx, 'outcomes').length, 1);
    const active = memoryAbs(dir, ctx, 'outcomes.jsonl');
    assert.equal(linesOf(active).length, 1);
    const stats = skillOutcomeStats(ctx);
    assert.equal(stats.skillOutcomes['security-and-hardening'].ok, 2,
      'the feedback loop must not lose the newest archived outcome at rotation');
  } finally { cleanup(dir); }
});

test('the pre-existing byte-cap rotation remains intact', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const active = writeFile(dir, '.scopegrain/memory/progress.jsonl', '{}\n');
    fs.truncateSync(active, loadLimits().maxDocumentBytes + 1);
    appendWorklog(ctx, 'progress', {
      taskId: crypto.randomUUID(), title: 'new progress',
    });
    assert.equal(archives(dir, ctx, 'progress').length, 1);
    assert.equal(linesOf(memoryAbs(dir, ctx, 'progress.jsonl')).length, 1);
  } finally { cleanup(dir); }
});

test('structurally malformed foreign outcome rows are skipped, never fatal to feedback', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'outcome source', contract: 'c', authorContext: 'a', scope: [],
    });
    appendWorklog(ctx, 'outcomes', {
      taskId: task.id, outcome: 'ok', skills: ['security-and-hardening'],
    });
    fs.appendFileSync(memoryAbs(dir, ctx, 'outcomes.jsonl'),
      '{"outcome":"ok","skills":"not-an-array"}\n', 'utf8');
    const stats = skillOutcomeStats(ctx);
    assert.equal(stats.skillOutcomes['security-and-hardening'].ok, 1);
    assert.equal(stats.skipped, 1);
  } finally { cleanup(dir); }
});

test('goals are not line/TTL rotated because latest-entry-per-id resolution needs the active log', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const at = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const seed = [];
    for (let i = 0; i < 1000; i += 1) {
      seed.push(JSON.stringify({
        at, id: crypto.randomUUID(), title: `goal ${i}`, description: null,
        status: 'open', horizon: null, metrics: null,
      }));
    }
    writeFile(dir, '.scopegrain/memory/goals.jsonl', `${seed.join('\n')}\n`);
    appendWorklog(ctx, 'goals', { id: crypto.randomUUID(), title: 'new goal' });
    assert.equal(archives(dir, ctx, 'goals').length, 0);
    assert.equal(linesOf(memoryAbs(dir, ctx, 'goals.jsonl')).length, 1001);
  } finally { cleanup(dir); }
});

test('a goal rotated into archive still resolves (never INVALID_ID)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const goal = createGoal(ctx, { title: 'Rotated goal' });
    // Force the byte rotation: a foreign oversized active segment rotates
    // whole on the next append, carrying the goal into archive/.
    const padLine = JSON.stringify({ note: 'x'.repeat(1024) });
    const pad = Array.from(
      { length: Math.ceil(
        loadLimits().maxDocumentBytes / padLine.length) + 5 },
      () => padLine);
    fs.appendFileSync(memoryAbs(dir, ctx, 'goals.jsonl'),
      `${pad.join('\n')}\n`, 'utf8');
    appendWorklog(ctx, 'goals', { id: crypto.randomUUID(), title: 'trigger' });
    assert.ok(archives(dir, ctx, 'goals').length >= 1,
      'the oversized segment rotated into archive');
    const listed = listGoals(ctx);
    assert.equal(listed.truncated, false);
    assert.ok(listed.goals.some((g) => g.id === goal.id),
      'the rotated goal is still listed');
    assert.equal(transitionGoal(ctx, goal.id, 'active').status, 'active');
    // A hierarchy parent living only in the archive still validates.
    const child = createGoal(ctx, { title: 'Child of rotated', parentGoalId: goal.id });
    assert.equal(child.parentGoalId, goal.id);
  } finally { cleanup(dir); }
});

// Task 332 (BC-CORE-004 follow-up P3): the tail:Infinity whole-segment
// read must survive concurrent appends to the segment it is reading.
// The pre-fix segment cap was min(segment size at stat, cap + one maximum
// line): an append landing between that stat and readFileLimited made the
// bounded read report `exceeded` with null content, and decoding that
// null threw a raw TypeError out of listGoals.
test('tail:Infinity concurrent append between stat and read never TypeErrors (fixed segment window)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const goal = createGoal(ctx, { title: 'goal before the race' });
    const racedId = crypto.randomUUID();
    const active = memoryAbs(dir, ctx, 'goals.jsonl');
    const racedLine = `${goalLine(racedId, 'appended during the read')}\n`;
    const origOpen = fs.openSync;
    const origFstat = fs.fstatSync;
    const targetFds = new Set();
    let appended = false;
    fs.openSync = (p, flags, ...a) => {
      const fd = origOpen.call(fs, p, flags, ...a);
      if (samePath(p, active)) targetFds.add(fd);
      return fd;
    };
    fs.fstatSync = (fd, ...a) => {
      // The concurrent append lands after the reader statted the segment
      // but before readFileLimited snapshots its size.
      if (targetFds.has(fd) && !appended) {
        appended = true;
        fs.appendFileSync(active, racedLine, 'utf8');
      }
      return origFstat.call(fs, fd, ...a);
    };
    let listed;
    try {
      listed = listGoals(ctx);
    } finally {
      fs.openSync = origOpen;
      fs.fstatSync = origFstat;
    }
    assert.equal(appended, true, 'the race seam must actually be exercised');
    assert.equal(listed.truncated, false);
    assert.ok(listed.goals.some((g) => g.id === goal.id));
    assert.ok(listed.goals.some((g) => g.id === racedId),
      'an append inside the fixed window stays visible, not an error');
  } finally { cleanup(dir); }
});

test('tail:Infinity segment growing past the fixed window during read degrades to truncated, never TypeError', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    createGoal(ctx, { title: 'goal in the oversized segment' });
    const active = memoryAbs(dir, ctx, 'goals.jsonl');
    const origOpen = fs.openSync;
    const origFstat = fs.fstatSync;
    const targetFds = new Set();
    fs.openSync = (p, flags, ...a) => {
      const fd = origOpen.call(fs, p, flags, ...a);
      if (samePath(p, active)) targetFds.add(fd);
      return fd;
    };
    // Simulated concurrent growth past cap + MAX_LINE_BYTES (16 KiB)
    // between the segment stat and the bounded read: readFileLimited
    // reports exceeded with null content.
    fs.fstatSync = (fd, ...a) => {
      const st = origFstat.call(fs, fd, ...a);
      return targetFds.has(fd)
        ? { ...st, size: loadLimits().maxDocumentBytes + 16 * 1024 + 1 }
        : st;
    };
    let read;
    let listed;
    try {
      read = readWorklog(ctx, 'goals', { tail: Infinity, archives: true });
      listed = listGoals(ctx);
    } finally {
      fs.openSync = origOpen;
      fs.fstatSync = origFstat;
    }
    assert.deepEqual(read.entries, [],
      'the exceeded segment degrades to no lines, never a decode of null');
    assert.equal(read.truncated, true);
    assert.equal(listed.truncated, true,
      'goals callers fail closed on truncated instead of a TypeError');
  } finally { cleanup(dir); }
});

test('tail:Infinity archived segment disappearing between listing and reading marks truncated', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const activeGoal = createGoal(ctx, { title: 'active survivor' });
    const archivedId = crypto.randomUUID();
    const archAbs = writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-02T00-00-00-000-000002.jsonl',
      `${goalLine(archivedId, 'vanishing archived goal')}\n`);
    const origLstat = fs.lstatSync;
    let vanished = false;
    fs.lstatSync = (p, ...a) => {
      if (samePath(p, archAbs) && !vanished) {
        vanished = true;
        fs.unlinkSync(archAbs);
      }
      return origLstat.call(fs, p, ...a);
    };
    let read;
    try {
      read = readWorklog(ctx, 'goals', { tail: Infinity, archives: true });
    } finally { fs.lstatSync = origLstat; }
    assert.equal(vanished, true, 'the disappearance seam must be exercised');
    assert.equal(read.truncated, true,
      'a segment gone between listing and reading is truncated in Infinity mode');
    assert.ok(read.entries.some((e) => e.id === activeGoal.id));
    assert.ok(!read.entries.some((e) => e.id === archivedId));
  } finally { cleanup(dir); }
});

test('tail:Infinity archived segment vanishing between lstat and open marks truncated, never ENOENT', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const activeGoal = createGoal(ctx, { title: 'active survivor' });
    const archivedId = crypto.randomUUID();
    const archAbs = writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-02T00-00-00-000-000002.jsonl',
      `${goalLine(archivedId, 'vanishing archived goal')}\n`);
    const origOpen = fs.openSync;
    let vanished = false;
    fs.openSync = (p, flags, ...a) => {
      if (samePath(p, archAbs) && !vanished) {
        vanished = true;
        fs.unlinkSync(archAbs);
      }
      return origOpen.call(fs, p, flags, ...a);
    };
    let read;
    try {
      read = readWorklog(ctx, 'goals', { tail: Infinity, archives: true });
    } finally { fs.openSync = origOpen; }
    assert.equal(vanished, true, 'the disappearance seam must be exercised');
    assert.equal(read.truncated, true);
    assert.ok(read.entries.some((e) => e.id === activeGoal.id));
    assert.ok(!read.entries.some((e) => e.id === archivedId));
  } finally { cleanup(dir); }
});

test('listGoals after transition: the active entry wins over the archived entry', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const id = crypto.randomUUID();
    writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-01T00-00-00-000-000001.jsonl',
      `${goalLine(id, 'archived goal', 'proposed')}\n`);
    assert.equal(
      listGoals(ctx).goals.find((g) => g.id === id)?.status, 'proposed');
    transitionGoal(ctx, id, 'active');
    const after = listGoals(ctx);
    assert.equal(after.truncated, false);
    const wins = after.goals.filter((g) => g.id === id);
    assert.equal(wins.length, 1, 'latest entry per id wins across segments');
    assert.equal(wins[0].status, 'active',
      'the active segment entry beats the archived one');
  } finally { cleanup(dir); }
});

test('tail:Infinity order is chronological across two archived segments and the active segment', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const old1 = crypto.randomUUID();
    const old2 = crypto.randomUUID();
    const newer = crypto.randomUUID();
    writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-01T00-00-00-000-000001.jsonl',
      `${goalLine(old1, 'oldest')}\n${goalLine(old2, 'older')}\n`);
    writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-02T00-00-00-000-000002.jsonl',
      `${goalLine(newer, 'newer archived')}\n`);
    const active = createGoal(ctx, { title: 'active newest' });
    const expected = [old1, old2, newer, active.id];
    const read = readWorklog(ctx, 'goals', { tail: Infinity, archives: true });
    assert.equal(read.truncated, false);
    assert.deepEqual(read.entries.map((e) => e.id), expected);
    assert.deepEqual(listGoals(ctx).goals.map((g) => g.id), expected);
  } finally { cleanup(dir); }
});

test('finite tail does not mark droppedOlder for empty unexamined segments, but does for non-empty ones', () => {
  // BC-VI-008 residual (464): droppedOlder used to mark truncated:true
  // whenever segments remained unexamined after the tail filled, even if
  // every remaining segment was empty — a bounded fail-closed false
  // positive. A size check before marking keeps the honesty (non-empty
  // unexamined segments still flag) without crying truncation over zero
  // bytes.
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    appendWorklog(ctx, 'lessons', { topic: 't', text: 'one' });
    appendWorklog(ctx, 'lessons', { topic: 't', text: 'two' });
    writeFile(dir,
      '.scopegrain/memory/archive/lessons-2026-01-01T00-00-00-000-000001.jsonl',
      '');
    const empty = readWorklog(ctx, 'lessons', { tail: 2, archives: true });
    assert.deepEqual(empty.entries.map((e) => e.text), ['one', 'two']);
    assert.equal(empty.truncated, false,
      'an empty unexamined segment holds no older entries to drop');

    writeFile(dir,
      '.scopegrain/memory/archive/lessons-2026-01-02T00-00-00-000-000002.jsonl',
      `${JSON.stringify({ at: new Date().toISOString(), topic: 't', text: 'older', ref: null, taskId: null })}\n`);
    const nonEmpty = readWorklog(ctx, 'lessons',
      { tail: 2, archives: true });
    assert.deepEqual(nonEmpty.entries.map((e) => e.text), ['one', 'two']);
    assert.equal(nonEmpty.truncated, true,
      'a non-empty unexamined segment still flags dropped older entries');
  } finally { cleanup(dir); }
});

test('archived listing beyond MAX_TAIL entries propagates truncated to listGoals', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    createGoal(ctx, { title: 'active goal beside a bounded listing' });
    const archiveDir = memoryAbs(dir, ctx, 'archive');
    fs.mkdirSync(archiveDir, { recursive: true });
    for (let i = 0; i <= 1000; i += 1) {
      fs.writeFileSync(
        path.join(archiveDir,
          `goals-2026-01-01T00-00-00-000-${String(i).padStart(6, '0')}.jsonl`),
        `${goalLine(crypto.randomUUID(), `archived ${i}`)}\n`);
    }
    const listed = listGoals(ctx);
    assert.equal(listed.truncated, true,
      'a bounded archive listing must fail closed, never read as complete');
  } finally { cleanup(dir); }
});

// Task 326 (BC-CORE-005 follow-up): the goals whole-log read must not echo
// a finite tail count. listGoals reads tail:Infinity; reporting MAX_TAIL
// left a residual '1000 entries' surface for callers to announce even
// though no finite window was ever applied.
test('listGoals echoes the whole-log window, never a finite entry count (326)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const goal = createGoal(ctx, { title: 'whole-log goal' });
    const listed = listGoals(ctx);
    assert.equal(listed.truncated, false);
    assert.equal(listed.tail, Infinity,
      'tail is the effective whole-log window, not a line count');
    assert.ok(listed.goals.some((g) => g.id === goal.id));
  } finally { cleanup(dir); }
});

// Task 326: the Infinity+archives traversal bound counts segments OF THE
// REQUESTED LOG. Bounding by total archive-dir entries let other logs'
// rotated segments starve (or falsely truncate) this log: with >MAX_TAIL
// foreign segments present, a goals read seeded truncated:true even when
// every goals segment was listed and read.
test('archive listing bound counts only segments of the requested log (326)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const archivedId = crypto.randomUUID();
    writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-01T00-00-00-000-000001.jsonl',
      `${goalLine(archivedId, 'archived goal beside foreign flood')}\n`);
    appendWorklog(ctx, 'lessons', { topic: 't', text: 'one' });
    appendWorklog(ctx, 'lessons', { topic: 't', text: 'two' });
    const activeGoal = createGoal(ctx, { title: 'active goal' });
    const archiveDir = memoryAbs(dir, ctx, 'archive');
    for (let i = 0; i <= 1000; i += 1) {
      fs.writeFileSync(
        path.join(archiveDir,
          `progress-2026-01-01T00-00-00-000-${String(i).padStart(6, '0')}.jsonl`),
        `${JSON.stringify({ at: new Date().toISOString(), note: i })}\n`);
    }
    const listed = listGoals(ctx);
    assert.equal(listed.truncated, false,
      'foreign archive segments beyond the bound do not truncate goals');
    assert.ok(listed.goals.some((g) => g.id === archivedId),
      'the archived goal is listed');
    assert.ok(listed.goals.some((g) => g.id === activeGoal.id));
    const finite = readWorklog(ctx, 'lessons', { tail: 2, archives: true });
    assert.deepEqual(finite.entries.map((e) => e.text), ['one', 'two']);
    assert.equal(finite.truncated, false,
      'a finite window fully covered by the active segment is not '
      + 'truncated by a foreign archive flood');
  } finally { cleanup(dir); }
});

// Task 326 finite/Infinity edge: a listed segment that vanishes between
// listing and reading held entries inside the requested window. Infinity
// mode already flags it (332); finite mode silently shifted the window to
// older entries and presented it as complete.
test('finite tail marks truncated when a listed segment vanishes before reading (326)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const activeGoal = createGoal(ctx, { title: 'active survivor' });
    const archivedId = crypto.randomUUID();
    const archAbs = writeFile(dir,
      '.scopegrain/memory/archive/goals-2026-01-02T00-00-00-000-000002.jsonl',
      `${goalLine(archivedId, 'vanishing archived goal')}\n`);
    const origLstat = fs.lstatSync;
    let vanished = false;
    fs.lstatSync = (p, ...a) => {
      if (samePath(p, archAbs) && !vanished) {
        vanished = true;
        fs.unlinkSync(archAbs);
      }
      return origLstat.call(fs, p, ...a);
    };
    let read;
    try {
      read = readWorklog(ctx, 'goals', { tail: 10, archives: true });
    } finally { fs.lstatSync = origLstat; }
    assert.equal(vanished, true, 'the disappearance seam must be exercised');
    assert.equal(read.truncated, true,
      'a listed segment gone before reading is truncated in finite mode too');
    assert.ok(read.entries.some((e) => e.id === activeGoal.id));
    assert.ok(!read.entries.some((e) => e.id === archivedId));
  } finally { cleanup(dir); }
});
