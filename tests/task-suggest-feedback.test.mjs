// SPDX-License-Identifier: Apache-2.0
// Feedback-loop capability discovery: recorded skill outcomes adjust the
// deterministic score, risk pins force protective skills, and a quality
// skill is guaranteed when those risk signals fire.
import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestCapabilities } from '../src/core/task-suggest.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';
import { bootstrappedMetaCtx, cleanup } from './helpers.mjs';

const input = (overrides = {}) => ({
  title: 'review quality', contract: 'C', authorContext: 'a', scope: [],
  ...overrides,
});

function outcome(ctx, taskId, result, skills) {
  appendWorklog(ctx, 'outcomes', { taskId, outcome: result, skills });
}

test('skill outcomes boost deterministic scoring with auditable reasons', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, input());
    const before = suggestCapabilities(ctx, task, { limit: 50 })
      .suggestions.find((s) => s.id === 'code-review-and-quality');
    outcome(ctx, task.id, 'ok', ['code-review-and-quality']);
    outcome(ctx, task.id, 'ok', ['code-review-and-quality']);
    const after = suggestCapabilities(ctx, task, { limit: 50 })
      .suggestions.find((s) => s.id === 'code-review-and-quality');
    assert.ok(before, 'metadata alone must rank the quality skill');
    assert.ok(after, 'the outcome-fed quality skill must still rank');
    assert.equal(after.score, before.score + 2);
    assert.ok(after.reasons.includes('outcome:ok=2,fail=0,boost=+2'));
    const repeated = suggestCapabilities(ctx, task, { limit: 50 })
      .suggestions.find((s) => s.id === 'code-review-and-quality');
    assert.deepEqual(after, repeated);
  } finally { cleanup(dir); }
});

test('negative outcome evidence subtracts without hiding the counts', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, input());
    const before = suggestCapabilities(ctx, task, { limit: 50 })
      .suggestions.find((s) => s.id === 'code-review-and-quality');
    outcome(ctx, task.id, 'fail', ['code-review-and-quality']);
    outcome(ctx, task.id, 'fail', ['code-review-and-quality']);
    outcome(ctx, task.id, 'ok', ['code-review-and-quality']);
    const after = suggestCapabilities(ctx, task, { limit: 50 })
      .suggestions.find((s) => s.id === 'code-review-and-quality');
    assert.equal(after.score, before.score - 1);
    assert.ok(after.reasons.includes('outcome:ok=1,fail=2,boost=-1'));
  } finally { cleanup(dir); }
});

test('path risk signal force-includes the protective skill even without lexical score', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, input({
      title: 'login boundary', contract: 'C', authorContext: 'a',
      scope: ['src/auth/login.ts'],
    }));
    const r = suggestCapabilities(ctx, task, { limit: 50 });
    const pin = r.suggestions.find((s) => s.id === 'security-and-hardening');
    assert.ok(pin, 'auth scope must force the security protective skill');
    assert.equal(pin.pinned, true);
    assert.deepEqual(pin.pinSignals, ['security']);
    assert.ok(pin.reasons.includes('pin:security'));
    // A quality skill joins the specialized protective pin as diversity quota.
    const quality = r.suggestions.find((s) => s.id === 'code-review-and-quality');
    assert.ok(quality, 'risk signal must include one quality skill');
    assert.equal(quality.pinned, true);
    assert.deepEqual(quality.pinSignals, ['quality-diversity']);
  } finally { cleanup(dir); }
});

test('security/migration/breaking pins bypass tier filtering and remain explainable', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, input({
      title: 'security migration breaking change',
      contract: 'compatibility and credential migration contract',
      scope: ['src/migrations/auth.ts'],
    }));
    const r = suggestCapabilities(ctx, task, { limit: 50 });
    const security = r.suggestions.find((s) => s.id === 'security-and-hardening');
    const migration = r.suggestions.find((s) => s.id === 'deprecation-and-migration');
    const quality = r.suggestions.find((s) => s.id === 'code-review-and-quality');
    assert.ok(security?.pinned);
    assert.ok(migration?.pinned);
    assert.equal(migration.tier, 'advanced',
      'the advanced protective skill is forced by policy despite the default core tier');
    assert.deepEqual(migration.pinSignals, ['breaking', 'migration']);
    assert.ok(migration.reasons.includes('pin:breaking'));
    assert.ok(migration.reasons.includes('pin:migration'));
    assert.ok(quality?.pinned);
    assert.deepEqual(quality.pinSignals, ['quality-diversity']);
    assert.deepEqual(r.omittedPins, []);
  } finally { cleanup(dir); }
});

test('declared quality skills satisfy the diversity quota without duplication', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const task = createTask(ctx, input({
      title: 'auth migration', scope: ['src/auth/x.ts'],
      skills: ['code-review-and-quality'],
    }));
    const r = suggestCapabilities(ctx, task, { limit: 50 });
    assert.deepEqual(r.declared, ['code-review-and-quality']);
    assert.ok(!r.suggestions.some((s) => s.id === 'code-review-and-quality'));
    assert.ok(!r.suggestions.some((s) => s.pinSignals?.includes('quality-diversity')));
    assert.ok(r.suggestions.some((s) => s.id === 'security-and-hardening' && s.pinned));
  } finally { cleanup(dir); }
});
