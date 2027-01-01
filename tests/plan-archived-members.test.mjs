// SPDX-License-Identifier: Apache-2.0
// Task ec1a52b3: derived plan status, readiness and API breakdowns resolve
// plan members from archive/tasks once a terminal task is archived, instead
// of folding every archived member into `unreadable` / TASK_NOT_FOUND.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiQueries } from '../src/api/queries.mjs';
import { archiveTasks } from '../src/core/archive.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import {
  getPlan, listPlansWithDerivedStatus, nextPlanTasks, planStatus,
  preparePlan,
} from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { seedState } from './methodology-fixtures.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const PLAN_V3 = { triage: null, appetite: null, cynefin: 'clear',
  riskRegister: null, premortem: null, stopConditions: null, budget: null };

function archivedPlanFixture() {
  const f = bootstrappedMiniCtx();
  const prepared = preparePlan(f.ctx, {
    key: 'archived-members', title: 'Archived members',
    authorContext: 'fixture-author', ...PLAN_V3,
    tasks: [
      { key: 'closed', title: 'Closed member', contract: 'C',
        scope: ['src/closed'], dependsOn: [] },
      { key: 'open', title: 'Open member', contract: 'C',
        scope: ['src/open'], dependsOn: ['closed'] },
      { key: 'gone', title: 'Gone member', contract: 'C',
        scope: ['src/gone'], dependsOn: [] },
    ],
  });
  applyPlan(f.dir, preflightPlan(f.dir, prepared.files));
  const ids = Object.fromEntries(getPlan(f.ctx, 'archived-members').tasks
    .map((t) => [t.key, t.id]));
  seedState(f, getTask(f.ctx, ids.closed), 'CLOSE', null);
  const archived = archiveTasks(f.ctx, { apply: true, ids: [ids.closed] });
  assert.equal(archived.archived, 1);
  return { ...f, ids };
}

test('plan status resolves archived terminal members without losing progress', () => {
  const f = archivedPlanFixture();
  try {
    const status = planStatus(f.ctx, 'archived-members');
    assert.equal(status.status, 'partial');
    assert.equal(status.derivedStatus, 'partial');
    assert.equal(status.done, 1);
    assert.equal(status.total, 3);
    assert.equal(status.percent, 33);
    assert.deepEqual(status.counts, { CLOSE: 1, PLAN: 2 });
    assert.equal(status.counts.unreadable, undefined);
    const closed = status.members.find((m) => m.key === 'closed');
    assert.equal(closed.state, 'CLOSE');
    assert.equal(closed.error, null);
    assert.equal(closed.archived, true);

    const listed = listPlansWithDerivedStatus(f.ctx)
      .plans.find((p) => p.key === 'archived-members');
    assert.equal(listed.derivedStatus, 'partial');
    assert.equal(listed.done, 1);
    assert.equal(listed.percent, 33);

    // Readiness keeps the archived closed dependency as closed instead of
    // failing the derivation with TASK_NOT_FOUND; the open member is ready.
    const readiness = nextPlanTasks(f.ctx, 'archived-members');
    const closedByKey = readiness.find((r) => r.key === 'closed');
    assert.equal(closedByKey.status, 'closed');
    assert.equal(closedByKey.state, 'CLOSE');
    const openByKey = readiness.find((r) => r.key === 'open');
    assert.equal(openByKey.status, 'ready');
    assert.deepEqual(openByKey.blockedBy, []);
  } finally { cleanup(f.dir); }
});

test('API plans/status resolve archived members; truly missing members stay explicit', async () => {
  const f = archivedPlanFixture();
  try {
    const q = createApiQueries(f.ctx);
    const listed = q.plans().plans.find((p) => p.key === 'archived-members');
    assert.equal(listed.readinessError, null);
    assert.equal(listed.done, 1);
    assert.equal(listed.total, 3);
    assert.equal(listed.progress, 33);
    assert.equal(listed.derivedStatus, 'partial');
    const member = listed.tasks.find((t) => t.key === 'closed');
    assert.equal(member.error, null);
    assert.equal(member.state, 'CLOSE');
    assert.equal(member.title, 'Closed member');
    assert.equal(member.archived, true);

    const detail = q.plan('archived-members');
    assert.equal(detail.readinessError, null);
    assert.equal(detail.wavesError, null);
    assert.equal(detail.runStateError, null);
    assert.equal(detail.done, 1);
    assert.equal(detail.tasks.find((t) => t.key === 'closed').error, null);

    const status = q.planStatus('archived-members');
    assert.equal(status.runStateError, null);
    assert.equal(status.done, 1);
    assert.equal(status.counts.unreadable, undefined);
    assert.equal(status.counts.CLOSE, 1);
    assert.equal(status.members.find((m) => m.key === 'closed').archived, true);

    // A member that exists neither live nor archived still surfaces the
    // typed TASK_NOT_FOUND in the breakdown and folds into unreadable in
    // the derived status (progress is preserved for readable members).
    const fs = await import('node:fs');
    const path = await import('node:path');
    fs.unlinkSync(path.join(f.dir, f.ctx.config.paths.tasks,
      `${f.ids.gone}.json`));
    const after = createApiQueries(f.ctx);
    const detailAfter = after.plan('archived-members');
    const gone = detailAfter.tasks.find((t) => t.key === 'gone');
    assert.equal(gone.error.code, 'TASK_NOT_FOUND');
    assert.equal(gone.archived, undefined);
    const statusAfter = after.planStatus('archived-members');
    assert.equal(statusAfter.counts.unreadable, 1);
    assert.equal(statusAfter.counts.CLOSE, 1);
    assert.equal(statusAfter.done, 1);
  } finally { cleanup(f.dir); }
});
