// SPDX-License-Identifier: Apache-2.0
// Referential-existence validation for V3 links (audit task 289): goalIds,
// planKey, relations and dependsOn were validated by shape only, so a link
// naming a record that does not exist (or a malformed id, a self-edge, or a
// dependsOn cycle) persisted silently and no reader surface reported it.
// The pure collectors below surface those defects without touching the
// stored shape or the read path: a dangling historical record stays
// readable, and the collector is the layer that says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  collectTaskReferenceIssues, createTask, getTask, listTasks,
} from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import {
  collectGoalReferenceIssues, createGoal, listGoals,
} from '../src/core/worklog.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

function setup() {
  const dir = makeTempDir('task-references');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

const BASE = {
  title: 'T', contract: 'C', authorContext: 'a', scope: ['src/x'],
};

function linkTask(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    dependsOn: null,
    goalIds: null,
    relations: null,
    planKey: null,
    ...overrides,
  };
}

// ---------------- pure task collector ----------------

test('valid links produce no issues', () => {
  const goalId = crypto.randomUUID();
  const b = linkTask();
  const a = linkTask({
    dependsOn: [b.id],
    goalIds: [goalId],
    relations: { see: [b.id], blocks: [] },
    planKey: 'plan-x',
  });
  assert.deepEqual(collectTaskReferenceIssues([a, b], {
    goalIds: [goalId], planKeys: ['plan-x'],
  }), []);
});

test('dangling dependsOn/goalIds/planKey are reported by field', () => {
  const a = linkTask({
    dependsOn: [crypto.randomUUID()],
    goalIds: [crypto.randomUUID()],
    planKey: 'ghost-plan',
  });
  const issues = collectTaskReferenceIssues([a], {
    goalIds: [], planKeys: [],
  });
  assert.deepEqual(issues.map((i) => i.code).sort(), [
    'DANGLING_DEPENDS_ON', 'DANGLING_GOAL_ID', 'DANGLING_PLAN_KEY',
  ]);
  const byCode = new Map(issues.map((i) => [i.code, i]));
  assert.equal(byCode.get('DANGLING_DEPENDS_ON').taskId, a.id);
  assert.equal(byCode.get('DANGLING_DEPENDS_ON').field, 'dependsOn');
  assert.equal(byCode.get('DANGLING_DEPENDS_ON').value, a.dependsOn[0]);
  assert.equal(byCode.get('DANGLING_GOAL_ID').field, 'goalIds');
  assert.equal(byCode.get('DANGLING_GOAL_ID').value, a.goalIds[0]);
  assert.equal(byCode.get('DANGLING_PLAN_KEY').field, 'planKey');
  assert.equal(byCode.get('DANGLING_PLAN_KEY').value, 'ghost-plan');
});

test('omitted existence dimensions are skipped, taskIds default to the input', () => {
  const ghost = crypto.randomUUID();
  const a = linkTask({
    dependsOn: [ghost],
    goalIds: [crypto.randomUUID()],
    planKey: 'ghost-plan',
  });
  // No goalIds/planKeys options: only the task-id dimension (defaulted
  // from the provided records) can be judged.
  const issues = collectTaskReferenceIssues([a]);
  assert.deepEqual(issues.map((i) => i.code), ['DANGLING_DEPENDS_ON']);
});

test('malformed link ids are INVALID_LINK_ID, never dangling', () => {
  const a = linkTask({
    dependsOn: ['not-a-real-id', '', 42],
    goalIds: ['goal-1'],
    planKey: 'Bad Key',
  });
  const issues = collectTaskReferenceIssues([a], {
    goalIds: ['goal-1'], planKeys: ['Bad Key'],
  });
  const invalid = issues.filter((i) => i.code === 'INVALID_LINK_ID');
  assert.equal(invalid.filter((i) => i.field === 'dependsOn').length, 3);
  assert.equal(invalid.filter((i) => i.field === 'goalIds').length, 1);
  assert.equal(invalid.filter((i) => i.field === 'planKey').length, 1);
  assert(!issues.some((i) => i.code.startsWith('DANGLING')));
});

test('UUID-shaped relation refs must exist; external refs are allowed', () => {
  const b = linkTask();
  const a = linkTask({
    relations: {
      see: ['ext:doc-42', b.id],
      supersedes: [crypto.randomUUID()],
    },
  });
  const issues = collectTaskReferenceIssues([a, b]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'DANGLING_RELATION');
  assert.equal(issues[0].field, 'relations');
  assert.equal(issues[0].kind, 'supersedes');
  assert.equal(issues[0].value, a.relations.supersedes[0]);
});

test('self-edges are SELF_REFERENCE in dependsOn and relations', () => {
  const a = linkTask({
    dependsOn: [null], // replaced below with the record's own id
    relations: { see: [null] },
  });
  a.dependsOn = [a.id.toUpperCase()];
  a.relations = { see: [a.id] };
  const issues = collectTaskReferenceIssues([a]);
  assert.deepEqual(issues.map((i) => [i.code, i.field]).sort(), [
    ['SELF_REFERENCE', 'dependsOn'],
    ['SELF_REFERENCE', 'relations'],
  ]);
});

test('dependsOn cycles are reported once; diamonds are not cycles', () => {
  const c = linkTask();
  const b = linkTask({ dependsOn: [c.id] });
  const a = linkTask({ dependsOn: [b.id] });
  c.dependsOn = [a.id];
  const issues = collectTaskReferenceIssues([a, b, c]);
  const cycles = issues.filter((i) => i.code === 'DEPENDENCY_CYCLE');
  assert.equal(cycles.length, 1);
  assert.deepEqual(
    new Set(cycles[0].cycle.map((id) => id.toLowerCase())),
    new Set([a.id, b.id, c.id].map((id) => id.toLowerCase())));

  const d = linkTask();
  const e = linkTask({ dependsOn: [d.id] });
  const f = linkTask({ dependsOn: [d.id] });
  const g = linkTask({ dependsOn: [e.id, f.id] });
  assert.deepEqual(collectTaskReferenceIssues([d, e, f, g]), []);
});

test('duplicate dangling entries dedupe; UUID case folds', () => {
  const b = linkTask();
  const ghost = crypto.randomUUID();
  const a = linkTask({
    dependsOn: [ghost, ghost, b.id.toUpperCase()],
  });
  const issues = collectTaskReferenceIssues([a, b]);
  assert.deepEqual(issues.map((i) => i.code), ['DANGLING_DEPENDS_ON']);
});

test('non-array input is a typed INVALID_ARGS', () => {
  assert.throws(() => collectTaskReferenceIssues(null),
    (e) => e.code === 'INVALID_ARGS');
  assert.throws(() => collectGoalReferenceIssues('x'),
    (e) => e.code === 'INVALID_ARGS');
});

// ---------------- pure goal collector ----------------

test('goal links: dangling parent/linked plans reported, valid ones not', () => {
  const parent = { id: crypto.randomUUID(), parentGoalId: null, linkedPlanKeys: null };
  const ghostParent = crypto.randomUUID();
  const child = {
    id: crypto.randomUUID(),
    parentGoalId: ghostParent,
    linkedPlanKeys: ['ghost-plan', 'real-plan', 'Bad Key'],
  };
  const issues = collectGoalReferenceIssues([parent, child], {
    planKeys: ['real-plan'],
  });
  assert.deepEqual(issues.map((i) => i.code).sort(), [
    'DANGLING_LINKED_PLAN', 'DANGLING_PARENT_GOAL', 'INVALID_LINK_ID',
  ]);
  const byCode = new Map(issues.map((i) => [i.code, i]));
  assert.equal(byCode.get('DANGLING_PARENT_GOAL').goalId, child.id);
  assert.equal(byCode.get('DANGLING_PARENT_GOAL').field, 'parentGoalId');
  assert.equal(byCode.get('DANGLING_PARENT_GOAL').value, ghostParent);
  assert.equal(byCode.get('DANGLING_LINKED_PLAN').field, 'linkedPlanKeys');
  assert.equal(byCode.get('DANGLING_LINKED_PLAN').value, 'ghost-plan');
  assert.equal(byCode.get('INVALID_LINK_ID').value, 'Bad Key');

  const ok = {
    ...child, parentGoalId: parent.id, linkedPlanKeys: ['real-plan'],
  };
  assert.deepEqual(collectGoalReferenceIssues([parent, ok], {
    planKeys: ['real-plan'],
  }), []);
});

test('goal self-parent and omitted plan dimension', () => {
  const g = {
    id: crypto.randomUUID(), parentGoalId: null, linkedPlanKeys: ['ghost'],
  };
  g.parentGoalId = g.id;
  const issues = collectGoalReferenceIssues([g]);
  assert.deepEqual(issues.map((i) => i.code), ['SELF_REFERENCE']);
});

// ---------------- integration over the live stores ----------------

test('collector surfaces links written dangling through the meta path', () => {
  const { dir, ctx } = setup();
  try {
    const goal = createGoal(ctx, { title: 'G' });
    const b = createTask(ctx, BASE);
    const a = createTask(ctx, {
      ...BASE, dependsOn: [b.id], goalIds: [goal.id],
    });
    const clean = () => collectTaskReferenceIssues(listTasks(ctx).tasks, {
      goalIds: listGoals(ctx).goals.map((g) => g.id),
      planKeys: [],
    });
    assert.deepEqual(clean(), []);

    // Writers still accept these today (external refs and legacy imports
    // stay possible); the record also stays readable. What changes is
    // that the dangling edges are now reportable instead of silent.
    const ghostDep = crypto.randomUUID();
    const ghostGoal = crypto.randomUUID();
    const ghostRel = crypto.randomUUID();
    updateTaskMeta(ctx, {
      id: a.id, expectedRevision: a.revision,
      set: {
        dependsOn: [ghostDep],
        goalIds: [ghostGoal],
        relations: { see: [ghostRel, 'ext:doc-1'] },
      },
    });
    assert.equal(getTask(ctx, a.id).dependsOn[0], ghostDep); // readable
    assert.deepEqual(clean().map((i) => i.code).sort(), [
      'DANGLING_DEPENDS_ON', 'DANGLING_GOAL_ID', 'DANGLING_RELATION',
    ]);
  } finally { cleanup(dir); }
});

test('goal collector flags a ghost linkedPlanKeys entry from the live log', () => {
  const { dir, ctx } = setup();
  try {
    createGoal(ctx, { title: 'G', linkedPlanKeys: ['ghost-plan'] });
    const issues = collectGoalReferenceIssues(listGoals(ctx).goals, {
      planKeys: [],
    });
    assert.deepEqual(issues.map((i) => i.code), ['DANGLING_LINKED_PLAN']);
    assert.equal(issues[0].value, 'ghost-plan');
  } finally { cleanup(dir); }
});
