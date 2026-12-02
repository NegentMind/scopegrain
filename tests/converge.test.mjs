// SPDX-License-Identifier: Apache-2.0
// Convergence on formal tasks: the planKey branch must resolve the stored
// plan record (present -> no finding, absent -> PLAN_MISSING major) and
// must stay inert for records without a plan key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  evaluateConvergence, recordConvergence,
} from '../src/core/converge.mjs';
import { planFileAbs, preparePlan } from '../src/core/plans.mjs';
import {
  prepareDesign, prepareSpecification,
} from '../src/core/specifications.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { seedState } from './methodology-fixtures.mjs';
import { bootstrappedCtx, cleanup } from './helpers.mjs';

const SPEC = {
  originalRequest: 'converge fixture spec',
  title: 'Spec',
  outcome: { statement: 'o', evidencePlan: 'e' },
  requirements: [{
    id: 'R1', statement: 's',
    scenarios: [{ id: 'S1', given: 'g', when: 'w', then: 't' }],
  }],
  scope: [],
};

// Formal pair + V2 plan applied through the real writers, so the member
// record carries planKey 'p1'; SYNTHETIC ACCEPT state via the fixture
// helper (declared attestation, not an executed lifecycle).
function fixture() {
  const { dir, ctx } = bootstrappedCtx();
  const spec = prepareSpecification(ctx, SPEC);
  applyPlan(dir, [spec.file]);
  const des = prepareDesign(ctx, {
    specId: spec.artifact.id, title: 'd', body: 'b' });
  applyPlan(dir, [des.file]);
  const prepared = preparePlan(ctx, {
    key: 'p1', title: 'P', authorContext: 'a',
    specId: spec.artifact.id, designId: des.artifact.id,
    tasks: [{
      key: 't1', title: 'T1', contract: 'C', scope: [],
      scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
    }],
  });
  applyPlan(dir, prepared.files);
  const f = { dir, ctx };
  const task = seedState(f, getTask(ctx, prepared.plan.tasks[0].id), 'ACCEPT');
  return { ...f, task };
}

test('stored plan resolves: no PLAN_MISSING and the record persists', () => {
  const f = fixture();
  try {
    assert.equal(f.task.planKey, 'p1');
    const r = evaluateConvergence(f.ctx, f.task);
    assert.deepEqual(r.findings, []);
    assert.equal(r.verdict, 'converged');
    const recorded = recordConvergence(f.ctx, f.task.id);
    assert.equal(recorded.verdict, 'converged');
    assert.match(recorded.record, /convergence\/001-/);
  } finally { cleanup(f.dir); }
});

test('missing plan record emits PLAN_MISSING as major', () => {
  const f = fixture();
  try {
    fs.unlinkSync(planFileAbs(f.ctx, 'p1'));
    const r = evaluateConvergence(f.ctx, f.task);
    assert.deepEqual(r.findings.map((x) => [x.code, x.severity]),
      [['PLAN_MISSING', 'major']]);
    assert.equal(r.verdict, 'partial');
  } finally { cleanup(f.dir); }
});

test('task without planKey never evaluates plans', () => {
  const { dir, ctx } = bootstrappedCtx();
  try {
    const task = seedState({ dir, ctx }, createTask(ctx, {
      title: 'no plan', contract: 'C', authorContext: 'a', scope: [],
    }), 'ACCEPT');
    assert.equal(task.schemaVersion, 1);
    assert.ok(!task.planKey); // no plans directory exists in this fixture
    const r = evaluateConvergence(ctx, task);
    assert.deepEqual(r.findings, []);
    assert.equal(r.verdict, 'converged');
  } finally { cleanup(dir); }
});
