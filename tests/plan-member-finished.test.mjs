// SPDX-License-Identifier: Apache-2.0
// Task 256 (H-07): ONE definition of a finished plan member, consumed by
// plan status / next / waves / run / preview / blockers / conclude.
// Finished = CLOSE or a terminal disposition (discarded, cancelled,
// icebox, future, deferred). ABANDON is terminal-but-not-finished: never
// scheduled, never satisfies a dependent, plan derived status 'failed'.
// Task 685 (design decision (b)): a dependent of an ABANDON member is
// permanently blocked — the wave solver never schedules it (it lands in
// `unscheduled`) and plan preview surfaces an `abandon-block` ordering
// risk naming the abandoned blocker(s). No waiver/rescue path exists in
// the read model; the owner acts on the dependent itself (terminal
// disposition, ABANDON, or replan).
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  concludePlan, getPlan, nextPlanTasks, planBlockersForTask, planRunState,
  planStatus, planWaves, preparePlan, previewPlan,
} from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import { seedState } from './methodology-fixtures.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function mkPlan(f, key, tasks) {
  const plan = preparePlan(f.ctx, { key, title: 'P',
    authorContext: 'fixture-author',
    tasks: tasks.map((t) => ({ title: t.key.toUpperCase(), contract: 'C',
      scope: [`src/${t.key}`], ...t })) });
  applyPlan(f.dir, plan.files);
  return Object.fromEntries(getPlan(f.ctx, key).tasks
    .map((t) => [t.key, t.id]));
}

function discard(f, id, kind = 'discarded') {
  updateTaskMeta(f.ctx, { id, expectedRevision: getTask(f.ctx, id).revision,
    disposition: { kind, reason: 'descoped by owner' } });
}

test('256: a discarded member is finished everywhere (next/waves/run/gate)', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-1', [
      { key: 'base', dependsOn: [] },
      { key: 'api', dependsOn: ['base'] },
      { key: 'docs', dependsOn: ['api'] },
      { key: 'solo', dependsOn: [] },
    ]);
    discard(f, ids.base);

    // status already counted the dropped member as done...
    const st = planStatus(f.ctx, 'fin-1');
    assert.equal(st.counts.dropped, 1);
    assert.equal(st.done, 1);
    assert.equal(st.terminalMembers, 1);

    // ...but next must not schedule it, and its dependent must not block on it.
    const next = Object.fromEntries(
      nextPlanTasks(f.ctx, 'fin-1').map((t) => [t.key, t]));
    assert.equal(next.base.status, 'closed');
    assert.equal(next.api.status, 'ready');
    assert.deepEqual(next.api.blockedBy, []);
    assert.equal(next.docs.status, 'blocked');
    assert.deepEqual(next.docs.blockedBy, ['api']);

    // The ACT gate shares the same predicate (light route via blockers).
    const blockers = planBlockersForTask(f.ctx, ids.api)
      .filter((b) => b.code === 'PLAN_DEPENDENCY_OPEN');
    assert.deepEqual(blockers, []);

    // Waves schedule only unfinished members; run resume counts the drop.
    const waves = planWaves(f.ctx, 'fin-1');
    const scheduled = waves.waves.flatMap((w) => w.tasks.map((t) => t.key));
    assert.ok(!scheduled.includes('base'));
    assert.ok(scheduled.includes('api'));
    assert.deepEqual(waves.closed, ['base']);

    const run = planRunState(f.ctx, 'fin-1');
    assert.equal(run.resume.completedTasks, 1);
    assert.ok(!run.resume.remainingTasks.includes('base'));
    assert.equal(run.resume.complete, false);

    // Preview x-ray agrees; the old dropped-scheduled risk is gone.
    const pv = previewPlan(f.ctx, 'fin-1');
    assert.deepEqual(pv.readiness.ready.sort(), ['api', 'solo']);
    assert.deepEqual(pv.readiness.closed, ['base']);
    assert.equal(pv.orderingRisks.some(
      (r) => r.kind === 'dropped-scheduled'), false);
  } finally { cleanup(f.dir); }
});

test('256: all members finished (CLOSE + dropped) reads complete in run too', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-2', [
      { key: 'base', dependsOn: [] },
      { key: 'api', dependsOn: ['base'] },
    ]);
    discard(f, ids.base, 'cancelled');
    seedState(f, getTask(f.ctx, ids.api), 'CLOSE', null);

    const st = planStatus(f.ctx, 'fin-2');
    assert.equal(st.derivedStatus, 'completed');
    assert.equal(st.percent, 100);
    assert.equal(st.terminalMembers, 2);

    const run = planRunState(f.ctx, 'fin-2');
    assert.equal(run.resume.complete, true);
    assert.equal(run.resume.percent, 100);
    assert.equal(run.resume.completedTasks, 2);
    assert.deepEqual(run.resume.remainingTasks, []);

    // Conclude agrees: dropped is a terminal outcome, no --partial needed.
    const pre = concludePlan(f.ctx, 'fin-2');
    assert.equal(pre.summary.status, 'completed');
    assert.equal(pre.summary.counts.dropped, 1);
    assert.equal(pre.summary.counts.ok, 1);
  } finally { cleanup(f.dir); }
});

test('256: ABANDON is terminal but never finished, scheduled or satisfying', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-3', [
      { key: 'ground', dependsOn: [] },
      { key: 'top', dependsOn: ['ground'] },
    ]);
    seedState(f, getTask(f.ctx, ids.ground), 'ABANDON', null);

    const next = Object.fromEntries(
      nextPlanTasks(f.ctx, 'fin-3').map((t) => [t.key, t]));
    assert.equal(next.ground.status, 'abandoned');
    assert.equal(next.top.status, 'blocked');
    assert.deepEqual(next.top.blockedBy, ['ground']);

    const waves = planWaves(f.ctx, 'fin-3');
    const scheduled = waves.waves.flatMap((w) => w.tasks.map((t) => t.key));
    assert.ok(!scheduled.includes('ground'));
    assert.deepEqual(waves.abandoned, ['ground']);
    assert.deepEqual(waves.closed, []);

    const blockers = planBlockersForTask(f.ctx, ids.top)
      .filter((b) => b.code === 'PLAN_DEPENDENCY_OPEN');
    assert.equal(blockers.length, 1);

    assert.equal(planStatus(f.ctx, 'fin-3').derivedStatus, 'failed');

    const pv = previewPlan(f.ctx, 'fin-3');
    assert.deepEqual(pv.readiness.abandoned, ['ground']);
    assert.ok(!pv.readiness.ready.includes('ground'));
  } finally { cleanup(f.dir); }
});

test('685: dependent of ABANDON is never scheduled (unscheduled, with reason)', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-685a', [
      { key: 'ground', dependsOn: [] },
      { key: 'top', dependsOn: ['ground'] },
      { key: 'free', dependsOn: [] },
    ]);
    seedState(f, getTask(f.ctx, ids.ground), 'ABANDON', null);

    // Readiness still blocks it (256 invariant, unchanged).
    const next = Object.fromEntries(
      nextPlanTasks(f.ctx, 'fin-685a').map((t) => [t.key, t]));
    assert.equal(next.top.status, 'blocked');
    assert.deepEqual(next.top.blockedBy, ['ground']);
    assert.equal(next.top.state, 'PLAN');

    // The solver must not wave-schedule it: wave 0 holds only `free`,
    // and `top` is reported unscheduled carrying its blockedBy reason.
    const waves = planWaves(f.ctx, 'fin-685a');
    const scheduled = waves.waves.flatMap((w) => w.tasks.map((t) => t.key));
    assert.deepEqual(scheduled, ['free']);
    assert.deepEqual(waves.unscheduled.map((u) => u.key), ['top']);
    assert.deepEqual(waves.unscheduled[0].blockedBy, ['ground']);
    assert.equal(waves.unscheduled[0].status, 'blocked');
    assert.deepEqual(waves.abandoned, ['ground']);

    // Run state derives from the same schedule: nextWave excludes `top`.
    const run = planRunState(f.ctx, 'fin-685a');
    assert.ok(!run.resume.nextWave.tasks.some((t) => t.key === 'top'));
    assert.equal(run.resume.complete, false);

    // Never counted as satisfied/done.
    const st = planStatus(f.ctx, 'fin-685a');
    assert.equal(st.done, 0);
    assert.equal(st.percent, 0);
    assert.equal(st.derivedStatus, 'failed');
  } finally { cleanup(f.dir); }
});

test('685: abandon-block propagates transitively to grandchildren', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-685b', [
      { key: 'root', dependsOn: [] },
      { key: 'mid', dependsOn: ['root'] },
      { key: 'leaf', dependsOn: ['mid'] },
      { key: 'solo', dependsOn: [] },
    ]);
    seedState(f, getTask(f.ctx, ids.root), 'ABANDON', null);

    const waves = planWaves(f.ctx, 'fin-685b');
    const scheduled = waves.waves.flatMap((w) => w.tasks.map((t) => t.key));
    assert.deepEqual(scheduled, ['solo']);
    assert.deepEqual(waves.unscheduled.map((u) => u.key).sort(),
      ['leaf', 'mid']);

    const pv = previewPlan(f.ctx, 'fin-685b');
    const hits = pv.orderingRisks
      .filter((r) => r.kind === 'abandon-block');
    assert.deepEqual(hits.map((r) => r.member).sort(), ['leaf', 'mid']);
    // Both risks name the abandoned root, not the intermediate member.
    for (const hit of hits) assert.deepEqual(hit.blockers, ['root']);
  } finally { cleanup(f.dir); }
});

test('685: preview surfaces abandon-block risk with explicit reason', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-685c', [
      { key: 'ground', dependsOn: [] },
      { key: 'top', dependsOn: ['ground'] },
    ]);
    seedState(f, getTask(f.ctx, ids.ground), 'ABANDON', null);

    const pv = previewPlan(f.ctx, 'fin-685c');
    assert.deepEqual(pv.readiness.blocked,
      [{ key: 'top', blockedBy: ['ground'] }]);
    assert.deepEqual(pv.readiness.abandoned, ['ground']);
    assert.ok(!pv.readiness.ready.includes('top'));

    const risk = pv.orderingRisks.find((r) => r.kind === 'abandon-block');
    assert.ok(risk, 'preview must carry an abandon-block risk');
    assert.equal(risk.member, 'top');
    assert.deepEqual(risk.blockers, ['ground']);
    assert.match(risk.note, /abandoned/i);
  } finally { cleanup(f.dir); }
});

test('685: dependent of a CLOSEd member still schedules (regression guard)', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-685d', [
      { key: 'base', dependsOn: [] },
      { key: 'top', dependsOn: ['base'] },
    ]);
    seedState(f, getTask(f.ctx, ids.base), 'CLOSE', null);

    const waves = planWaves(f.ctx, 'fin-685d');
    const scheduled = waves.waves.flatMap((w) => w.tasks.map((t) => t.key));
    assert.deepEqual(scheduled, ['top']);
    assert.deepEqual(waves.unscheduled, []);

    const pv = previewPlan(f.ctx, 'fin-685d');
    assert.equal(pv.orderingRisks.some(
      (r) => r.kind === 'abandon-block'), false);
  } finally { cleanup(f.dir); }
});

test('256: a lone abandoned member keeps runState incomplete at 0%', () => {
  const f = bootstrappedMiniCtx();
  try {
    const ids = mkPlan(f, 'fin-4', [{ key: 'only', dependsOn: [] }]);
    seedState(f, getTask(f.ctx, ids.only), 'ABANDON', null);
    const run = planRunState(f.ctx, 'fin-4');
    assert.equal(run.resume.complete, false);
    assert.equal(run.resume.percent, 0);
    assert.equal(run.resume.completedTasks, 0);
    assert.equal(run.resume.totalTasks, 1);
  } finally { cleanup(f.dir); }
});
