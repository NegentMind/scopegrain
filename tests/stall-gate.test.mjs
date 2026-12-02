// SPDX-License-Identifier: Apache-2.0
// Consecutive-stall loop prevention: repeated no-progress STALL cycles are
// counted on the task record; the policy threshold closes non-progress
// transitions until progress, terminal ABANDON, or an audited owner reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { transitionTask } from '../src/core/transition.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { lightFixture, saveTask } from './methodology-fixtures.mjs';
import { cleanup } from './helpers.mjs';

function move(f, to, extra = {}) {
  return transitionTask(f.ctx, {
    id: f.task.id,
    to,
    expectedRevision: getTask(f.ctx, f.task.id).revision,
    ...extra,
  });
}

test('stall cycling bypass is counted and the threshold blocks a silent reset', () => {
  const f = lightFixture();
  try {
    assert.equal(move(f, 'ACT').consecutiveStalls, undefined);
    assert.equal(move(f, 'STALL').consecutiveStalls, 1);
    // STALL -> PLAN alone is not owner clearance: the consecutive count is
    // preserved, closing the rework-counter bypass through non-rework edges.
    assert.equal(move(f, 'PLAN').consecutiveStalls, 1);
    assert.equal(move(f, 'ACT').consecutiveStalls, 1);
    const second = move(f, 'STALL');
    assert.equal(second.consecutiveStalls, 2);

    const before = getTask(f.ctx, f.task.id);
    assert.throws(() => move(f, 'PLAN'), (e) => {
      assert.equal(e.code, 'STALL_GATE_BLOCKED');
      assert.match(e.message, /threshold 2 reached \(2\)/);
      assert.match(e.message, /stallClearance on STALL -> PLAN/);
      return true;
    });
    assert.deepEqual(getTask(f.ctx, f.task.id), before);

    const clearance = { by: 'owner', reason: 'owner approved re-planning' };
    const reset = move(f, 'PLAN', { stallClearance: clearance });
    assert.equal(reset.consecutiveStalls, 0);
    assert.deepEqual(reset.history.at(-1).stallClearance, clearance);
  } finally { cleanup(f.dir); }
});

test('recorded downstream progress resets the consecutive stall counter', () => {
  const f = lightFixture();
  try {
    move(f, 'ACT');
    move(f, 'STALL');
    move(f, 'PLAN');
    move(f, 'ACT');
    assert.equal(getTask(f.ctx, f.task.id).consecutiveStalls, 1);
    assert.equal(move(f, 'VERIFY').consecutiveStalls, 0);
    // A later stall starts a new consecutive sequence rather than
    // accumulating across proven progress.
    assert.equal(move(f, 'STALL').consecutiveStalls, 1);
  } finally { cleanup(f.dir); }
});

test('pre-feature records derive the count from transition history', () => {
  const f = lightFixture();
  try {
    const at = f.task.createdAt;
    const seeded = {
      ...f.task,
      state: 'STALL',
      revision: 5,
      updatedAt: at,
      history: [
        f.task.history[0],
        { at, event: 'transition', from: 'PLAN', to: 'ACT', revision: 1 },
        { at, event: 'transition', from: 'ACT', to: 'STALL', revision: 2 },
        { at, event: 'transition', from: 'STALL', to: 'PLAN', revision: 3 },
        { at, event: 'transition', from: 'PLAN', to: 'ACT', revision: 4 },
        { at, event: 'transition', from: 'ACT', to: 'STALL', revision: 5 },
      ],
    };
    delete seeded.consecutiveStalls;
    saveTask(f, seeded);
    assert.throws(() => move(f, 'PLAN'),
      (e) => e.code === 'STALL_GATE_BLOCKED');
  } finally { cleanup(f.dir); }
});

test('clearance is closed metadata and cannot be attached outside STALL -> PLAN', () => {
  const f = lightFixture();
  try {
    move(f, 'ACT');
    assert.throws(() => move(f, 'VERIFY', {
      stallClearance: { by: 'owner', reason: 'wrong edge' },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id,
      to: 'STALL',
      expectedRevision: getTask(f.ctx, f.task.id).revision,
      stallClearance: { by: 'owner', reason: 'wrong target' },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id,
      to: 'PLAN',
      expectedRevision: getTask(f.ctx, f.task.id).revision,
      stallClearance: { by: 'owner', reason: '' },
    }), (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(f.dir); }
});
