// SPDX-License-Identifier: Apache-2.0
// Plan cases: DAG validation, atomic creation, dependency readiness.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  getPlan, goalRollup, listPlans, nextPlanTasks, planMembershipsForTask,
  planStatus, preparePlan,
} from '../src/core/plans.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask, updateTaskMeta } from '../src/core/transition.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { assessment, seedState } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, exists, makeTempDir,
  trySymlink, writeJson,
} from './helpers.mjs';

const GOOD = {
  key: 'rel-1',
  title: 'Release 1',
  authorContext: 'ctx-a',
  tasks: [
    { key: 'base', title: 'Base', contract: 'c', scope: [], dependsOn: [] },
    { key: 'api', title: 'API', contract: 'c', scope: [], dependsOn: ['base'] },
    { key: 'docs', title: 'Docs', contract: 'c', scope: [], dependsOn: ['api'] },
  ],
};

function ctxFixture() {
  const dir = makeTempDir('plans');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  return { dir, ctx };
}

test('preparePlan is read-only; apply creates plan+tasks atomically', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    assert.equal(prepared.files.length, 5); // 3 tasks + plan doc + membership mirror
    assert.ok(!exists(dir, 'docs/agent/plans/rel-1.json'));
    assert.ok(!exists(dir, 'docs/agent/tasks'));
    const planned = preflightPlan(dir, prepared.files);
    const result = applyPlan(dir, planned);
    assert.equal(result.created, 5);
    const plan = getPlan(ctx, 'rel-1');
    assert.equal(plan.tasks.length, 3);
    for (const t of plan.tasks) {
      const task = getTask(ctx, t.id);
      assert.equal(task.state, 'PLAN');
      assert.equal(task.revision, 0);
    }
  } finally { cleanup(dir); }
});

test('input validation: keys, duplicates, cycles, missing deps, size', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const bad = [
      [{ ...GOOD, key: 'Bad Key' }],
      [{ ...GOOD, tasks: [] }],
      [{ ...GOOD, tasks: [...GOOD.tasks, GOOD.tasks[0]] }],
      [{ ...GOOD, tasks: [
        { key: 'a', title: 't', contract: 'c', dependsOn: ['b'] },
        { key: 'b', title: 't', contract: 'c', dependsOn: ['a'] },
      ] }],
      [{ ...GOOD, tasks: [
        { key: 'a', title: 't', contract: 'c', dependsOn: ['a'] },
      ] }],
      [{ ...GOOD, tasks: [
        { key: 'a', title: 't', contract: 'c', dependsOn: ['ghost'] },
      ] }],
      [{ ...GOOD, tasks: [
        { key: 'a', title: 't', contract: 'c', scope: ['../x'] },
      ] }],
      [{ ...GOOD, tasks: Array.from({ length: 101 }, (_, i) =>
        ({ key: `t${i}`, title: 't', contract: 'c' })) }],
      [{ ...GOOD, tasks: [undefined] }],
      [{ ...GOOD, tasks: [{ key: 'a', title: 't', contract: 'c', bogus: 1 }] }],
      [{ ...GOOD, bogus: true }],
    ];
    for (const [input] of bad) {
      assert.throws(() => preparePlan(ctx, input),
        (e) => e.code !== 'INTERNAL', JSON.stringify(input).slice(0, 80));
    }
  } finally { cleanup(dir); }
});

test('existing plan is a conflict; nothing is overwritten', () => {
  const { dir, ctx } = ctxFixture();
  try {
    applyPlan(dir, preflightPlan(dir, preparePlan(ctx, GOOD).files));
    const again = preparePlan(ctx, GOOD);
    assert.throws(() => preflightPlan(dir, again.files),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(listPlans(ctx).plans.length, 1);
  } finally { cleanup(dir); }
});

test('write failure rolls back plan and task files together', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    const planned = preflightPlan(dir, prepared.files);
    const orig = fs.writeSync;
    fs.writeSync = () => 0;
    try {
      assert.throws(() => applyPlan(dir, planned));
    } finally {
      fs.writeSync = orig;
    }
    assert.ok(!exists(dir, 'docs/agent/plans/rel-1.json'));
    // Rollback removes created files only; parent dirs it made may remain.
    const tasksDir = `${dir}/docs/agent/tasks`;
    const leftovers = fs.existsSync(tasksDir)
      ? fs.readdirSync(tasksDir).filter((n) => n.endsWith('.json')) : [];
    assert.deepEqual(leftovers, []);
  } finally { cleanup(dir); }
});

test('nextPlanTasks reports ready/blocked/active/closed from real state', () => {
  const { dir, ctx } = ctxFixture();
  try {
    applyPlan(dir, preflightPlan(dir, preparePlan(ctx, GOOD).files));
    let next = nextPlanTasks(ctx, 'rel-1');
    const st = Object.fromEntries(next.map((t) => [t.key, t.status]));
    assert.equal(st.base, 'ready');
    assert.equal(st.api, 'blocked');
    assert.equal(st.docs, 'blocked');
    const plan = getPlan(ctx, 'rel-1');
    const base = plan.tasks.find((t) => t.key === 'base');
    transitionTask(ctx, { id: base.id, to: 'ACT', expectedRevision: 0 });
    next = nextPlanTasks(ctx, 'rel-1');
    assert.equal(next.find((t) => t.key === 'base').status, 'active');
    assert.throws(() => getTask(ctx, 'nonexistent'),
      (e) => e.code === 'INVALID_ID' || e.code === 'TASK_NOT_FOUND');
    // Corrupt a task file: readiness reports error, not empty success.
    const api = plan.tasks.find((t) => t.key === 'api');
    fs.writeFileSync(
      `${dir}/docs/agent/tasks/${api.id}.json`, '{broken');
    assert.throws(() => nextPlanTasks(ctx, 'rel-1'),
      (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('nextPlanTasks walks transitive deps like the ACT gate', () => {
  const { dir, ctx } = ctxFixture();
  try {
    applyPlan(dir, preflightPlan(dir, preparePlan(ctx, GOOD).files));
    const plan = getPlan(ctx, 'rel-1');
    const apiId = plan.tasks.find((t) => t.key === 'api').id;
    // Synthetic CLOSE on the middle link: docs's direct dep is closed but
    // its transitive ancestor base is still PLAN. The ACT gate
    // (checkDependencies, PLAN_DEPENDENCY_OPEN) walks the whole ancestor
    // chain and would reject ACT, so reporting 'ready' would be a lie.
    seedState({ dir, ctx }, getTask(ctx, apiId), 'CLOSE', null);
    const next = Object.fromEntries(
      nextPlanTasks(ctx, 'rel-1').map((t) => [t.key, t]));
    assert.equal(next.base.status, 'ready');
    assert.equal(next.api.status, 'closed');
    assert.equal(next.docs.status, 'blocked');
    assert.deepEqual(next.docs.blockedBy, ['base']);
  } finally { cleanup(dir); }
});

test('malformed stored plan surfaces in list', () => {
  const { dir, ctx } = ctxFixture();
  try {
    applyPlan(dir, preflightPlan(dir, preparePlan(ctx, GOOD).files));
    writeJson(dir, 'docs/agent/plans/broken-plan.json', { nope: 1 });
    const out = listPlans(ctx);
    assert.equal(out.plans.length, 1);
    assert.equal(out.malformed.length, 1);
  } finally { cleanup(dir); }
});

test('organic-sdd plan tasks carry their own light assessments', () => {
  const { dir, ctx } = ctxFixture();
  ctx.config.methodology = 'organic-sdd';
  try {
    const prepared = preparePlan(ctx, {
      key: 'light-1', title: 'Light plan', authorContext: 'ctx',
      tasks: [
        { key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [],
          methodology: assessment() },
        { key: 'b', title: 'B', contract: 'c', scope: [], dependsOn: ['a'],
          methodology: assessment() },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    for (const t of prepared.plan.tasks) {
      const task = getTask(ctx, t.id);
      assert.equal(task.schemaVersion, 2);
      assert.equal(task.methodology.request, 'declared D2 fixture change');
      assert.equal(task.state, 'PLAN');
    }
  } finally { cleanup(dir); }
});

test('organic-sdd plan without assessments stays gated', () => {
  const { dir, ctx } = ctxFixture();
  ctx.config.methodology = 'organic-sdd';
  try {
    assert.throws(() => preparePlan(ctx, GOOD),
      (e) => e.code === 'METHODOLOGY_REQUIRED');
  } finally { cleanup(dir); }
});

test('plan task classified sdd without the formal pair is rejected', () => {
  const { dir, ctx } = ctxFixture();
  ctx.config.methodology = 'organic-sdd';
  try {
    assert.throws(() => preparePlan(ctx, {
      key: 'x-1', title: 'X', authorContext: 'ctx',
      tasks: [{ key: 'a', title: 'A', contract: 'c', scope: [],
        dependsOn: [], methodology: assessment({
          risk: 'named', riskCategories: ['security'] }) }],
    }), (e) => e.code === 'METHODOLOGY_REQUIRED');
  } finally { cleanup(dir); }
});

test('manual-mode plan task may carry an assessment (V2 record)', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, {
      key: 'man-1', title: 'M', authorContext: 'ctx',
      tasks: [{ key: 'a', title: 'A', contract: 'c', scope: [],
        dependsOn: [], methodology: assessment() }],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const task = getTask(ctx, prepared.plan.tasks[0].id);
    assert.equal(task.schemaVersion, 2);
    assert.equal(task.methodology.request, 'declared D2 fixture change');
  } finally { cleanup(dir); }
});

test('deleting a plan file fails closed instead of dropping its governance', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const memberId = getPlan(ctx, 'rel-1').tasks[0].id;
    // Intact plan: membership resolves.
    assert.equal(planMembershipsForTask(ctx, memberId).length, 1);
    // The plan document is the only source of its gates: deleting it must
    // block, not silently return no memberships.
    const planPath = path.join(dir, 'docs/agent/plans/rel-1.json');
    const bytes = fs.readFileSync(planPath);
    fs.rmSync(planPath);
    assert.throws(() => planMembershipsForTask(ctx, memberId),
      (e) => e.code === 'PLAN_GOVERNANCE_MISSING');
    // Restoring the plan unblocks: the mirror is evidence, not a tombstone.
    fs.writeFileSync(planPath, bytes);
    assert.equal(planMembershipsForTask(ctx, memberId).length, 1);
  } finally { cleanup(dir); }
});

// Task 324 (6): the missing-plan block is selective — a task the mirror
// does not list is not blocked by another plan's disappearance.
test('deleted plan blocks only the tasks its mirror lists', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const outsider = createTask(ctx, {
      title: 'Outsider', contract: 'c', authorContext: 'ctx-a', scope: [] });
    const memberId = getPlan(ctx, 'rel-1').tasks[0].id;
    fs.rmSync(path.join(dir, 'docs/agent/plans/rel-1.json'));
    assert.throws(() => planMembershipsForTask(ctx, memberId),
      (e) => e.code === 'PLAN_GOVERNANCE_MISSING');
    // Not listed in the mirror: no membership, no block.
    assert.deepEqual(planMembershipsForTask(ctx, outsider.id), []);
  } finally { cleanup(dir); }
});

// Task 324 (6): a mirror that is a symlink or not a regular file is
// unreadable governance, never silently skipped.
test('mirror symlink or non-regular entry fails closed', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const memberId = getPlan(ctx, 'rel-1').tasks[0].id;
    const mirrorAbs = path.join(
      dir, 'docs/agent/plans/.members/rel-1.json');
    // Non-regular: a directory wearing the mirror's name.
    fs.rmSync(mirrorAbs);
    fs.mkdirSync(mirrorAbs);
    assert.throws(() => planMembershipsForTask(ctx, memberId),
      (e) => e.code === 'PLAN_GOVERNANCE_UNREADABLE');
    // Symlink/junction: evidence through a link is not evidence.
    fs.rmSync(mirrorAbs, { recursive: true });
    const target = path.join(dir, 'mirror-target');
    fs.mkdirSync(target);
    if (trySymlink(target, mirrorAbs)) {
      assert.throws(() => planMembershipsForTask(ctx, memberId),
        (e) => e.code === 'PLAN_GOVERNANCE_UNREADABLE');
    }
  } finally { cleanup(dir); }
});

// Task 324 (3): mirror validation is strict — members must be non-empty
// and every member id a UUID; anything else is unreadable governance.
test('malformed mirrors fail closed: empty members, non-UUID ids', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, GOOD);
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const memberId = getPlan(ctx, 'rel-1').tasks[0].id;
    const mirrorRel = 'docs/agent/plans/.members/rel-1.json';
    writeJson(dir, mirrorRel,
      { schemaVersion: 1, planKey: 'rel-1', members: [], writtenAt: 'x' });
    assert.throws(() => planMembershipsForTask(ctx, memberId),
      (e) => e.code === 'PLAN_GOVERNANCE_UNREADABLE');
    writeJson(dir, mirrorRel, { schemaVersion: 1, planKey: 'rel-1',
      members: [{ key: 'base', id: 'not-a-uuid', dependsOn: [] }],
      writtenAt: 'x' });
    assert.throws(() => planMembershipsForTask(ctx, memberId),
      (e) => e.code === 'PLAN_GOVERNANCE_UNREADABLE');
    // A well-formed mirror resolves membership again.
    writeJson(dir, mirrorRel, { schemaVersion: 1, planKey: 'rel-1',
      members: [{ key: 'base', id: memberId, dependsOn: [] }],
      writtenAt: 'x' });
    assert.equal(planMembershipsForTask(ctx, memberId).length, 1);
  } finally { cleanup(dir); }
});

// Task 324 (5): a failing readdir of .members is governance-unreadable,
// not a raw filesystem error escaping the gate.
test('members readdir failure is PLAN_GOVERNANCE_UNREADABLE', () => {
  const { dir, ctx } = ctxFixture();
  const readdirSync = fs.readdirSync;
  try {
    const prepared = preparePlan(ctx, GOOD);
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const memberId = getPlan(ctx, 'rel-1').tasks[0].id;
    fs.readdirSync = function (file, ...args) {
      if (String(file).includes('.members')) {
        const error = new Error('fixture readdir failure');
        error.code = 'ENOENT';
        throw error;
      }
      return readdirSync.call(this, file, ...args);
    };
    try {
      assert.throws(() => planMembershipsForTask(ctx, memberId),
        (e) => e.code === 'PLAN_GOVERNANCE_UNREADABLE');
    } finally { fs.readdirSync = readdirSync; }
  } finally { fs.readdirSync = readdirSync; cleanup(dir); }
});

// Residual 726 (decision): `done`/`percent` in scanPlanMembers/goalRollup
// count the shared finished definition (isFinishedPlanMember) — including
// ABANDON+discarded/cancelled, which is finished for dependency purposes
// since 726. Percent therefore measures finished share (no remaining
// blocking work), NOT successful outcome: it can read 100 while
// derivedStatus stays 'failed' (any ABANDON outranks in the outcome
// taxonomy). ABANDON with any other/no disposition is not finished and
// counts as not done. Excluding ABANDON here would reintroduce a
// per-surface finished variant (the task-256 bug); no gate consumes
// done/percent — the ACT gate uses isFinishedPlanMember via blockers.
test('726 residual: ABANDON+terminal disposition counts as done; percent stays finished share while derivedStatus is failed', () => {
  const f = bootstrappedMiniCtx();
  try {
    const prepared = preparePlan(f.ctx, { key: 'fin-726r', title: 'P',
      authorContext: 'fixture-author',
      tasks: [
        { key: 'ground', title: 'Ground', contract: 'C', scope: ['src/g'],
          dependsOn: [] },
        { key: 'top', title: 'Top', contract: 'C', scope: ['src/t'],
          dependsOn: ['ground'] },
      ] });
    applyPlan(f.dir, preflightPlan(f.dir, prepared.files));
    const groundId = getPlan(f.ctx, 'fin-726r').tasks[0].id;
    const goal = createGoal(f.ctx, { title: 'Residual goal',
      linkedPlanKeys: ['fin-726r'] });
    const abandonWith = (kind) => {
      updateTaskMeta(f.ctx, { id: groundId,
        expectedRevision: getTask(f.ctx, groundId).revision,
        disposition: { kind, reason: 'descoped by owner' } });
      seedState(f, getTask(f.ctx, groundId), 'ABANDON', null);
    };
    updateTaskMeta(f.ctx, { id: groundId,
      expectedRevision: getTask(f.ctx, groundId).revision,
      set: { goalIds: [goal.id] } });

    // ABANDON + discarded: finished (726) — done in both rollups, the
    // dependent is unblocked, yet the outcome axis still reads failed.
    abandonWith('discarded');
    const st = planStatus(f.ctx, 'fin-726r');
    assert.equal(st.done, 1);
    assert.equal(st.total, 2);
    assert.equal(st.percent, 50);
    assert.equal(st.terminalMembers, 1);
    assert.deepEqual(st.counts, { ABANDON: 1, PLAN: 1 });
    assert.equal(st.derivedStatus, 'failed');
    const next = Object.fromEntries(
      nextPlanTasks(f.ctx, 'fin-726r').map((t) => [t.key, t]));
    assert.equal(next.top.status, 'ready');
    assert.deepEqual(next.top.blockedBy, []);
    const roll = goalRollup(f.ctx, goal.id);
    assert.equal(roll.taskCount, 1);
    assert.equal(roll.percent, 100);
    assert.deepEqual(roll.counts, { ABANDON: 1 });
    assert.deepEqual(roll.plans, [{ key: 'fin-726r', status: 'failed',
      percent: 50 }]);

    // ABANDON + icebox (a dropped label, not a workflow terminal
    // disposition on ABANDON): not finished — done drops to 0 and the
    // dependent blocks again.
    abandonWith('icebox');
    const stIce = planStatus(f.ctx, 'fin-726r');
    assert.equal(stIce.done, 0);
    assert.equal(stIce.percent, 0);
    assert.equal(stIce.derivedStatus, 'failed');
    const nextIce = Object.fromEntries(
      nextPlanTasks(f.ctx, 'fin-726r').map((t) => [t.key, t]));
    assert.equal(nextIce.top.status, 'blocked');
    assert.deepEqual(nextIce.top.blockedBy, ['ground']);
    assert.equal(goalRollup(f.ctx, goal.id).percent, 0);
  } finally { cleanup(f.dir); }
});
