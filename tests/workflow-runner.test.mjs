// SPDX-License-Identifier: Apache-2.0
// Declarative workflow runner (`dist run`) contract: task.transition
// carries verification/review evidence into transitionTask, args are
// closed per op, and failures record into the resumable run state.
// Synthetic attestations only — no check is executed by these fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadRun, runWorkflow } from '../src/core/workflow-runner.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { transitionTask, updateTaskMeta } from '../src/core/transition.mjs';
import { loadPolicy } from '../src/core/policy.mjs';
import { configRel } from '../src/core/paths.mjs';
import {
  createChecklist, markChecklistItem, getChecklist,
} from '../src/core/checklists.mjs';
import { recordConvergence } from '../src/core/converge.mjs';
import { lightFixture } from './methodology-fixtures.mjs';
import { cleanup } from './helpers.mjs';

const passVerification = {
  checks: [{ command: 'declared-fixture-check', cwd: '.', status: 'pass',
    evidence: 'synthetic declared passing result, not execution' }],
};
const freshReview = {
  mode: 'fresh', reviewer: 'declared fixture reviewer',
  authorContext: 'fixture-author',
  reviewerContext: 'different-fixture-context', verdict: 'approve',
};
const step = (id, to, expectedRevision, extra = {}) => ({
  id, op: 'task.transition',
  args: { taskId: extra.taskId, to, expectedRevision,
    ...(extra.args ?? {}) },
});

test('dist run carries VERIFY->EVALUATE->REVIEW->ACCEPT with attached evidence', () => {
  const f = lightFixture();
  try {
    const doc = {
      schemaVersion: 1, id: 'verify-to-accept',
      steps: [
        step('to-act', 'ACT', 0, { taskId: f.task.id }),
        step('to-verify', 'VERIFY', 1, { taskId: f.task.id }),
        // 'evidence' is the legacy alias of 'verification'.
        step('to-evaluate', 'EVALUATE', 2, {
          taskId: f.task.id, args: { evidence: passVerification } }),
        step('to-review', 'REVIEW', 3, {
          taskId: f.task.id, args: { review: freshReview } }),
        step('to-accept', 'ACCEPT', 4, { taskId: f.task.id }),
      ],
    };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.deepEqual(run.completed,
      ['to-act', 'to-verify', 'to-evaluate', 'to-review', 'to-accept']);
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'ACCEPT');
    assert.equal(task.verification.checks[0].command,
      'declared-fixture-check');
    assert.equal(task.review.mode, 'fresh');
    assert.equal(task.review.verdict, 'approve');
  } finally { cleanup(f.dir); }
});

test('task.transition honors the canonical verification key (recordable != acceptable)', () => {
  const f = lightFixture();
  try {
    const doc = {
      schemaVersion: 1, id: 'verification-key',
      steps: [
        step('to-act', 'ACT', 0, { taskId: f.task.id }),
        step('to-verify', 'VERIFY', 1, { taskId: f.task.id }),
        step('to-evaluate', 'EVALUATE', 2, {
          taskId: f.task.id,
          args: { verification: {
            checks: [{ command: 'declared-fixture-check', cwd: '.',
              status: 'fail', evidence: 'honest failed attestation' }],
          } } }),
      ],
    };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'EVALUATE');
    assert.equal(task.verification.checks[0].status, 'fail');
    assert.equal(task.review, null);
  } finally { cleanup(f.dir); }
});

test('unknown or ambiguous args are rejected before any run state exists', () => {
  const f = lightFixture();
  try {
    const mk = (id, op, args) => ({ schemaVersion: 1, id,
      steps: [{ id: 's1', op, args }] });
    // Misspelled evidence key: previously dropped silently.
    assert.throws(() => runWorkflow(f.ctx, mk('bad-1', 'task.transition', {
      taskId: f.task.id, to: 'ACT', expectedRevision: 0, evidenc: {},
    })), (e) => e.code === 'UNKNOWN_KEY');
    // 'evidence' + 'verification' together are ambiguous.
    assert.throws(() => runWorkflow(f.ctx, mk('bad-2', 'task.transition', {
      taskId: f.task.id, to: 'VERIFY', expectedRevision: 0,
      verification: {}, evidence: {},
    })), (e) => e.code === 'INVALID_VALUE');
    // args must be an object.
    assert.throws(() => runWorkflow(f.ctx,
      mk('bad-3', 'noop', ['x'])), (e) => e.code === 'INVALID_VALUE');
    // The closed contract is per-op: 'to' is not a converge.evaluate arg.
    assert.throws(() => runWorkflow(f.ctx, mk('bad-4', 'converge.evaluate', {
      taskId: f.task.id, to: 'ACT',
    })), (e) => e.code === 'UNKNOWN_KEY');
    // Rejected documents persist no run state.
    for (const id of ['bad-1', 'bad-2', 'bad-3', 'bad-4']) {
      assert.equal(loadRun(f.ctx, id), null, id);
    }
    assert.equal(getTask(f.ctx, f.task.id).state, 'PLAN');
  } finally { cleanup(f.dir); }
});

test('evidence on ->ACT fails the step; a corrected doc resumes the run', () => {
  const f = lightFixture();
  try {
    const doc = (withEvidence) => ({
      schemaVersion: 1, id: 'retry-run',
      steps: [step('to-act', 'ACT', 0, {
        taskId: f.task.id,
        ...(withEvidence ? { args: { verification: passVerification } } : {}),
      })],
    });
    const first = runWorkflow(f.ctx, doc(true));
    assert.equal(first.run.status, 'failed');
    assert.equal(first.run.failedStep, 'to-act');
    assert.equal(first.run.results['to-act'].error.code, 'INVALID_EVIDENCE');
    // Same workflow id, corrected step: resumes at the incomplete step.
    const second = runWorkflow(f.ctx, doc(false));
    assert.equal(second.run.status, 'completed');
    assert.equal(getTask(f.ctx, f.task.id).state, 'ACT');
  } finally { cleanup(f.dir); }
});

test('canonical policy declares the runtime-enforced constraints (frozen)', () => {
  const c = loadPolicy().constraints;
  assert.deepEqual([...c.terminalDispositions].sort(),
    ['cancelled', 'discarded']);
  assert.equal(c.terminalDispositionTarget, 'ABANDON');
  assert.deepEqual([...c.methodologyRevalidatedTargets].sort(),
    ['ACCEPT', 'ACT', 'CLOSE']);
  assert.ok(Object.isFrozen(c));
});

test('terminal dispositions funnel to the policy-declared target via dist run', () => {
  const f = lightFixture();
  try {
    updateTaskMeta(f.ctx, { id: f.task.id, expectedRevision: 0,
      disposition: { kind: 'discarded', reason: 'triage fixture' } });
    const doc = (id, to) => ({ schemaVersion: 1, id,
      steps: [step('go', to, 1, { taskId: f.task.id })] });
    const blocked = runWorkflow(f.ctx, doc('disp-act', 'ACT'));
    assert.equal(blocked.run.status, 'failed');
    assert.equal(blocked.run.results.go.error.code, 'DISPOSITION_BLOCKS');
    const ok = runWorkflow(f.ctx, doc('disp-abandon', 'ABANDON'));
    assert.equal(ok.run.status, 'completed');
    assert.equal(getTask(f.ctx, f.task.id).state, 'ABANDON');
  } finally { cleanup(f.dir); }
});

test('a concurrent run of the same workflow id is rejected by the run lock', async () => {
  const f = lightFixture();
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { configRel } = await import('../src/core/paths.mjs');
  try {
    const runDir = path.resolve(
      f.ctx.projectRoot, configRel(f.ctx, 'workflow-runs'));
    fs.mkdirSync(runDir, { recursive: true });
    const lock = path.join(runDir, 'locked-run.json.lock');
    fs.writeFileSync(lock, `${JSON.stringify(
      { t: 'held', pid: process.pid, at: Date.now() })}\n`);
    const doc = { schemaVersion: 1, id: 'locked-run',
      steps: [{ id: 'check', op: 'converge.evaluate',
        args: { taskId: f.task.id } }] };
    assert.throws(() => runWorkflow(f.ctx, doc),
      (e) => e.code === 'WORKFLOW_RUN_LOCKED');
    fs.unlinkSync(lock);
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
  } finally { cleanup(f.dir); }
});

// --- 255: crash window between a step's effect and its checkpoint --------
// The run file on disk after a crash mid-step is simulated directly: an
// intent record (written BEFORE the effect) plus whatever the effect left
// behind. Resume must reconcile instead of blindly repeating the effect.
function stableStringify(v) {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  return `{${Object.keys(v).sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}
const intentKey = (workflowId, s) => crypto.createHash('sha256')
  .update(stableStringify({ args: s.args ?? {}, op: s.op,
    step: s.id, workflow: workflowId })).digest('hex');
function writeCrashRun(f, run) {
  const dir = path.join(f.ctx.projectRoot,
    configRel(f.ctx, 'workflow-runs'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${run.id}.json`),
    JSON.stringify(run, null, 2) + '\n');
}
const crashRun = (id, intent) => ({
  schemaVersion: 1, id, status: 'running', completed: [], results: {},
  startedAt: '2026-12-12T00:00:00.000Z', intent,
});

test('255: crash after effect, before checkpoint -> reconciled, not repeated', () => {
  const f = lightFixture();
  try {
    const s1 = step('to-act', 'ACT', 0, { taskId: f.task.id });
    // The effect landed (PLAN->ACT, rev 0->1) but the checkpoint did not.
    transitionTask(f.ctx, { id: f.task.id, to: 'ACT', expectedRevision: 0 });
    writeCrashRun(f, crashRun('crash-applied', {
      stepId: 'to-act', op: 'task.transition',
      key: intentKey('crash-applied', s1), at: '2026-12-12T00:00:00.000Z',
    }));
    const doc = { schemaVersion: 1, id: 'crash-applied', steps: [s1] };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.deepEqual(run.completed, ['to-act']);
    assert.equal(run.results['to-act'].result.reconciled, true,
      'result must declare recovery, not a fresh execution');
    assert.equal(run.intent, undefined, 'intent cleared with completion');
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'ACT');
    assert.equal(task.revision, 1, 'effect applied exactly once');
  } finally { cleanup(f.dir); }
});

test('255: crash before the effect -> resume executes it exactly once', () => {
  const f = lightFixture();
  try {
    const s1 = step('to-act', 'ACT', 0, { taskId: f.task.id });
    writeCrashRun(f, crashRun('crash-before', {
      stepId: 'to-act', op: 'task.transition',
      key: intentKey('crash-before', s1), at: '2026-12-12T00:00:00.000Z',
    }));
    const doc = { schemaVersion: 1, id: 'crash-before', steps: [s1] };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.notEqual(run.results['to-act'].result?.reconciled, true,
      'a normally executed step is not dressed up as recovered');
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'ACT');
    assert.equal(task.revision, 1);
  } finally { cleanup(f.dir); }
});

test('255: crash with unprovable outcome -> typed fail-closed, no repeat', () => {
  const f = lightFixture();
  try {
    const s1 = step('to-act', 'ACT', 0, { taskId: f.task.id });
    // Moved on past the step postcondition (rev 2): cannot prove whether
    // this step's effect is the one that landed.
    transitionTask(f.ctx, { id: f.task.id, to: 'ACT', expectedRevision: 0 });
    transitionTask(f.ctx, { id: f.task.id, to: 'VERIFY', expectedRevision: 1 });
    writeCrashRun(f, crashRun('crash-ambiguous', {
      stepId: 'to-act', op: 'task.transition',
      key: intentKey('crash-ambiguous', s1), at: '2026-12-12T00:00:00.000Z',
    }));
    const doc = { schemaVersion: 1, id: 'crash-ambiguous', steps: [s1] };
    assert.throws(() => runWorkflow(f.ctx, doc),
      (e) => e.code === 'WORKFLOW_STEP_AMBIGUOUS');
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'VERIFY');
    assert.equal(task.revision, 2, 'resume must not re-apply the step');
    const saved = loadRun(f.ctx, 'crash-ambiguous');
    assert.equal(saved.status, 'failed');
    assert.equal(saved.results['to-act'].error.code,
      'WORKFLOW_STEP_AMBIGUOUS');
    assert.ok(saved.intent, 'intent retained: every resume fails closed');
  } finally { cleanup(f.dir); }
});

test('255: checklist.mark crash after effect -> reconciled via CAS postcondition', () => {
  const f = lightFixture();
  try {
    const cl = createChecklist(f.ctx, { taskId: f.task.id, title: 'gate',
      items: [{ text: 'one' }] });
    const s1 = { id: 'mark', op: 'checklist.mark', args: {
      checklistId: cl.id, itemId: 'CHK001', status: 'pass',
      note: 'crash-window', expectedRevision: 0 } };
    markChecklistItem(f.ctx, cl.id, 'CHK001', { status: 'pass',
      note: 'crash-window', expectedRevision: 0 });
    writeCrashRun(f, crashRun('crash-checklist', {
      stepId: 'mark', op: 'checklist.mark',
      key: intentKey('crash-checklist', s1), at: '2026-12-12T00:00:00.000Z',
    }));
    const doc = { schemaVersion: 1, id: 'crash-checklist', steps: [s1] };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.equal(run.results.mark.result.reconciled, true);
    assert.equal(getChecklist(f.ctx, cl.id).revision, 1,
      'mark applied exactly once');
  } finally { cleanup(f.dir); }
});

test('255: converge.record crash after effect -> reconciled, no duplicate record', () => {
  const f = lightFixture();
  try {
    const s1 = { id: 'rec', op: 'converge.record',
      args: { taskId: f.task.id } };
    const first = recordConvergence(f.ctx, f.task.id); // 001-<task>.json
    const task = getTask(f.ctx, f.task.id);
    writeCrashRun(f, crashRun('crash-converge', {
      stepId: 'rec', op: 'converge.record',
      key: intentKey('crash-converge', s1), at: '2026-12-12T00:00:00.000Z',
      probe: { taskId: f.task.id, taskRevision: task.revision,
        taskState: task.state, maxIndex: 0 },
    }));
    const doc = { schemaVersion: 1, id: 'crash-converge', steps: [s1] };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.equal(run.results.rec.result.reconciled, true);
    assert.equal(run.results.rec.result.record, first.record);
    const dir = path.join(f.ctx.projectRoot, configRel(f.ctx, 'convergence'));
    assert.deepEqual(fs.readdirSync(dir).sort(),
      [path.basename(first.record)], 'no second record appended');
  } finally { cleanup(f.dir); }
});

test('255: legacy run file (no intent) still resumes completed steps', () => {
  const f = lightFixture();
  try {
    transitionTask(f.ctx, { id: f.task.id, to: 'ACT', expectedRevision: 0 });
    writeCrashRun(f, {
      schemaVersion: 1, id: 'legacy-run', status: 'running',
      completed: ['to-act'],
      results: { 'to-act': { ok: true, result: {} } },
      startedAt: '2026-12-12T00:00:00.000Z',
    });
    const doc = { schemaVersion: 1, id: 'legacy-run', steps: [
      step('to-act', 'ACT', 0, { taskId: f.task.id }),
      step('to-verify', 'VERIFY', 1, { taskId: f.task.id }),
    ] };
    const { run } = runWorkflow(f.ctx, doc);
    assert.equal(run.status, 'completed');
    assert.deepEqual(run.completed, ['to-act', 'to-verify']);
    const task = getTask(f.ctx, f.task.id);
    assert.equal(task.state, 'VERIFY');
    assert.equal(task.revision, 2);
  } finally { cleanup(f.dir); }
});
