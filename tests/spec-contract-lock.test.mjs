// SPDX-License-Identifier: Apache-2.0
// Contract lock (task 353): PLAN -> ACT on a formal task (specId+designId
// pair) requires the bound specification to have every lock section
// populated, on top of the existing digest-bound spec approval (the
// pre-existing lock mechanism; there is no stored spec_locked field).
// Section mapping over structured spec data (specification-data.mjs):
//   purpose            <- outcome.statement
//   scope              <- scope[]
//   acceptanceCriteria <- requirements[].scenarios[].then
//   risksDependencies  <- constraints[] or a subspec dependency link
//   verification       <- outcome.evidencePlan
// Light/manual tasks without the formal pair are unaffected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { loadPolicy } from '../src/core/policy.mjs';
import { prepareDesign, prepareSpecification } from '../src/core/specifications.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import {
  approve, formalFixture, lightFixture, refs, snapshot,
} from './methodology-fixtures.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function formalLockFixture({ specScope = ['src/a'], taskScope = ['src/a'],
  constraints = ['declared fixture risk/dependency'], approved = true } = {}) {
  const f = bootstrappedMiniCtx();
  const s = prepareSpecification(f.ctx, {
    originalRequest: 'spec contract lock fixture request',
    title: 'Lock fixture spec',
    outcome: { statement: 'declared purpose', evidencePlan: 'declared verification' },
    requirements: [{ id: 'R1', statement: 'declared requirement',
      scenarios: [{ id: 'S1', given: 'fixture', when: 'declared check',
        then: 'declared acceptance result' }] }],
    scope: specScope, constraints, nonGoals: [], openQuestions: [],
  });
  applyPlan(f.dir, [s.file]);
  const d = prepareDesign(f.ctx, { specId: s.artifact.id,
    title: 'Lock fixture design', body: 'declared design' });
  applyPlan(f.dir, [d.file]);
  const task = createTask(f.ctx, { title: 'Lock fixture task', contract: 'C',
    authorContext: 'fixture-author', scope: taskScope,
    scenarioRefs: refs('S1'), specId: s.artifact.id, designId: d.artifact.id });
  Object.assign(f, { spec: s, design: d, task, approvals: {} });
  if (approved) {
    f.approvals.spec = approve(f, 'spec', s.artifact.id);
    f.approvals.design = approve(f, 'design', d.artifact.id);
    f.approvals.task = approve(f, 'task', task.id);
  }
  return f;
}

function move(f, to = 'ACT', id = f.task.id) {
  return transitionTask(f.ctx, { id, to,
    expectedRevision: getTask(f.ctx, id).revision });
}

test('policy declares the spec-lock constraint on PLAN -> ACT', () => {
  const c = loadPolicy().constraints;
  assert.equal(c.specLockFromState, 'PLAN');
  assert.equal(c.specLockToState, 'ACT');
  assert.deepEqual([...c.specLockRequiredSections].sort(), [
    'acceptanceCriteria', 'purpose', 'risksDependencies', 'scope',
    'verification']);
  assert.ok(Object.isFrozen(c.specLockRequiredSections));
});

test('PLAN -> ACT blocked with incomplete spec (empty scope) even when approved', () => {
  const f = formalLockFixture({ specScope: [], taskScope: [] });
  try {
    const before = snapshot(f.dir);
    assert.throws(() => move(f), (e) => {
      assert.equal(e.code, 'METHODOLOGY_BLOCKED');
      assert.ok(e.issues.some((i) => i.code === 'SPEC_LOCK_INCOMPLETE'
        && i.message.includes('scope')), JSON.stringify(e.issues));
      return true;
    });
    assert.deepEqual(snapshot(f.dir), before);
    assert.equal(getTask(f.ctx, f.task.id).state, 'PLAN');
  } finally { cleanup(f.dir); }
});

test('PLAN -> ACT allowed with complete spec and digest-bound approval lock', () => {
  const f = formalLockFixture();
  try {
    assert.equal(move(f).state, 'ACT');
  } finally { cleanup(f.dir); }
});

test('complete spec without approval lock stays blocked, without lock-incomplete issue', () => {
  const f = formalLockFixture({ approved: false });
  try {
    assert.throws(() => move(f), (e) => {
      assert.equal(e.code, 'METHODOLOGY_BLOCKED');
      assert.ok(e.issues.some((i) => i.code === 'APPROVAL_NOT_FOUND'),
        JSON.stringify(e.issues));
      assert.ok(!e.issues.some((i) => i.code === 'SPEC_LOCK_INCOMPLETE'),
        JSON.stringify(e.issues));
      return true;
    });
  } finally { cleanup(f.dir); }
});

test('formal fixture (complete sections + approvals) still enters ACT', () => {
  const f = formalFixture();
  try {
    assert.equal(move(f).state, 'ACT');
  } finally { cleanup(f.dir); }
});

test('light task without formal spec is unaffected by the spec lock', () => {
  const f = lightFixture({ mode: 'organic-sdd' });
  try {
    assert.equal(f.task.specId, null);
    assert.equal(move(f).state, 'ACT');
  } finally { cleanup(f.dir); }
});
