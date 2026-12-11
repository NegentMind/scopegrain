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
import { bootstrappedCtx, cleanup, writeFile } from './helpers.mjs';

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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
  const { dir, ctx } = bootstrappedCtx();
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
