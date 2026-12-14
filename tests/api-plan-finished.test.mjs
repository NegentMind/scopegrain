// SPDX-License-Identifier: Apache-2.0
// Task 735: the API read surfaces for plans (done/progress) and goals
// (tasksDone/progress) must share the ONE finished definition
// (isFinishedPlanMember, read.mjs): CLOSE; a terminal disposition on a
// non-ABANDON member (task 256); on ABANDON only discarded/cancelled
// (task 726). ABANDON+icebox/future/deferred is terminal but not
// finished, so it must never count as done/progress here even though a
// plan-level `derivedStatus` still reports the plan as failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiQueries } from '../src/api/queries.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { getPlan, preparePlan } from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { seedState } from './methodology-fixtures.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const KEYS = [
  'close', 'dropped', 'abandon-discarded', 'abandon-cancelled',
  'abandon-icebox', 'abandon-future', 'abandon-deferred', 'abandon-null',
];

test('735: api plans/goals done+progress share isFinishedPlanMember', () => {
  const f = bootstrappedMiniCtx();
  try {
    const prepared = preparePlan(f.ctx, {
      key: 'api-fin-735', title: 'API finished definition',
      authorContext: 'fixture-author',
      tasks: KEYS.map((key) => ({
        key, title: key, contract: 'C', scope: [`src/${key}`], dependsOn: [],
      })),
    });
    applyPlan(f.dir, preflightPlan(f.dir, prepared.files));
    const ids = Object.fromEntries(getPlan(f.ctx, 'api-fin-735').tasks
      .map((t) => [t.key, t.id]));
    const goal = createGoal(f.ctx, { title: '735 goal' });
    for (const id of Object.values(ids)) {
      updateTaskMeta(f.ctx, {
        id, expectedRevision: getTask(f.ctx, id).revision,
        set: { goalIds: [goal.id] },
      });
    }
    const dispose = (key, kind) => updateTaskMeta(f.ctx, {
      id: ids[key], expectedRevision: getTask(f.ctx, ids[key]).revision,
      disposition: { kind, reason: 'descoped by owner' },
    });
    const abandon = (key, kind) => {
      if (kind !== null) dispose(key, kind);
      seedState(f, getTask(f.ctx, ids[key]), 'ABANDON', null);
    };
    seedState(f, getTask(f.ctx, ids.close), 'CLOSE', null);
    // Non-ABANDON dropped keeps the task-256 meaning: finished.
    dispose('dropped', 'discarded');
    abandon('abandon-discarded', 'discarded');
    abandon('abandon-cancelled', 'cancelled');
    abandon('abandon-icebox', 'icebox');
    abandon('abandon-future', 'future');
    abandon('abandon-deferred', 'deferred');
    abandon('abandon-null', null);

    const q = createApiQueries(f.ctx);
    // Done = CLOSE + non-ABANDON dropped + ABANDON+discarded/cancelled = 4/8.
    const listed = q.plans().plans.find((p) => p.key === 'api-fin-735');
    assert.equal(listed.total, 8);
    assert.equal(listed.done, 4);
    assert.equal(listed.progress, 50);
    const detail = q.plan('api-fin-735');
    assert.equal(detail.done, 4);
    assert.equal(detail.progress, 50);
    const goalItem = q.goals().goals.find((g) => g.id === goal.id);
    assert.equal(goalItem.taskCount, 8);
    assert.equal(goalItem.tasksDone, 4);
    assert.equal(goalItem.progress, 50);
  } finally { cleanup(f.dir); }
});
