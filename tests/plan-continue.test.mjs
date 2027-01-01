// SPDX-License-Identifier: Apache-2.0
// Between-turn plan continuation driver (`plan continue`): run-state
// resume, hooks halt kill switch, declared/default budgets, fail modes,
// terminal stop, Gate V/approval waits, idempotent repeated ticks and
// bounded no-progress loop protection.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  getPlan, planContinuationRel, planContinue, preparePlan,
  recordPlanRun,
} from '../src/core/plans.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { getTask } from '../src/core/tasks.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import { setPolicyHalt } from '../src/core/hooks-policy.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, exists, fakeIO, makeTempDir, writeJson,
} from './helpers.mjs';

const T0 = '2026-12-31T10:00:00.000Z';

function basePlan(key, extra = {}) {
  return {
    key,
    title: 'Continuation plan',
    authorContext: 'ctx-cont',
    tasks: [
      { key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [] },
      { key: 'b', title: 'B', contract: 'c', scope: [], dependsOn: [] },
    ],
    ...extra,
  };
}

function fixture(plan) {
  const dir = makeTempDir('plan-continue');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const prepared = preparePlan(ctx, plan);
  applyPlan(dir, preflightPlan(dir, prepared.files));
  return { dir, ctx };
}

function closeTask(ctx, id) {
  const rev = () => getTask(ctx, id).revision;
  let r = rev();
  for (const to of ['ACT', 'VERIFY', 'EVALUATE', 'REVIEW']) {
    r = transitionTask(ctx, { id, to, expectedRevision: r }).revision;
  }
  r = transitionTask(ctx, {
    id, to: 'REVIEW', expectedRevision: r,
    verification: {
      checks: [{ command: 'test', cwd: '.', status: 'pass', evidence: 'ok' }],
    },
    review: {
      mode: 'fresh', reviewer: 'r', authorContext: 'ctx',
      reviewerContext: 'other', verdict: 'approve',
    },
  }).revision;
  r = transitionTask(ctx, { id, to: 'ACCEPT', expectedRevision: r }).revision;
  transitionTask(ctx, { id, to: 'CLOSE', expectedRevision: r });
}

test('plan continue previews the next iteration and writes nothing', async () => {
  const f = fixture(basePlan('cont-preview'));
  try {
    const before = await planContinue(f.ctx, 'cont-preview', { now: T0 });
    assert.equal(before.mode, 'preview');
    assert.equal(before.applied, false);
    assert.equal(before.decision, 'continue');
    assert.equal(before.reason, 'ready-task');
    assert.equal(before.next.prompt, 'iteration-loop');
    assert.equal(before.next.task.key, 'a');
    assert.deepEqual(before.next.tasks.map((t) => t.key), ['a', 'b']);
    assert.equal(before.halt.halted, false);
    assert.equal(before.budgets.limits.maxIterations, 10);
    assert.equal(before.budgets.usage.maxIterations, 0);
    assert.deepEqual(before.budgets.exhausted, []);
    assert.equal(before.checkpoint.persisted, false);
    assert.equal(before.continuation.persisted, false);
    assert.equal(before.continuation.path, planContinuationRel(f.ctx, 'cont-preview'));
    assert.ok(!exists(f.dir, planContinuationRel(f.ctx, 'cont-preview')));
    assert.ok(!exists(f.dir, before.checkpoint.path));
  } finally { cleanup(f.dir); }
});

test('plan continue --apply persists state/checkpoint and bounds repeated no-progress ticks', async () => {
  const f = fixture(basePlan('cont-apply'));
  try {
    const first = await planContinue(f.ctx, 'cont-apply', { apply: true, now: T0 });
    assert.equal(first.mode, 'applied');
    assert.equal(first.applied, true);
    assert.equal(first.decision, 'continue');
    assert.equal(first.continuation.iterations, 1);
    assert.equal(first.continuation.signatureTicks, 1);
    assert.equal(first.continuation.dispatches, 1);
    assert.equal(first.continuation.revision, 0);
    assert.equal(first.checkpoint.persisted, true);
    assert.equal(first.checkpoint.revision, 0);
    assert.ok(exists(f.dir, first.continuation.path));
    assert.ok(exists(f.dir, first.checkpoint.path));
    const saved = JSON.parse(fs.readFileSync(
      path.join(f.dir, ...first.continuation.path.split('/')), 'utf8'));
    assert.equal(saved.planKey, 'cont-apply');
    assert.equal(saved.iterations, 1);

    // Same observed plan state: the second tick is still allowed (one
    // no-progress iteration), the third trips the stall bound and stops.
    const second = await planContinue(f.ctx, 'cont-apply', {
      apply: true, now: '2026-12-31T10:01:00.000Z',
    });
    assert.equal(second.decision, 'continue');
    assert.equal(second.applied, true);
    assert.equal(second.continuation.iterations, 2);
    assert.equal(second.continuation.signatureTicks, 2);

    const third = await planContinue(f.ctx, 'cont-apply', {
      apply: true, now: '2026-12-31T10:02:00.000Z',
    });
    assert.equal(third.decision, 'stop');
    assert.equal(third.reason, 'no-progress');
    assert.equal(third.applied, false);
    assert.equal(third.gate.kind, 'V');
    assert.equal(third.gate.signatureRepeats, 3);
    assert.equal(third.gate.stallLimit, 2);
    assert.equal(third.continuation.iterations, 2);

    // Stop decisions are idempotent: repeating writes nothing.
    const fourth = await planContinue(f.ctx, 'cont-apply', {
      apply: true, now: '2026-12-31T10:03:00.000Z',
    });
    assert.equal(fourth.decision, 'stop');
    assert.equal(fourth.reason, 'no-progress');
    assert.equal(fourth.applied, false);
    assert.equal(fourth.continuation.revision, third.continuation.revision);

    // Recorded progress changes the signature and resets the stall count.
    const id = getPlan(f.ctx, 'cont-apply').tasks.find((t) => t.key === 'a').id;
    transitionTask(f.ctx, { id, to: 'ACT', expectedRevision: 0 });
    const progressed = await planContinue(f.ctx, 'cont-apply', {
      apply: true, now: '2026-12-31T10:04:00.000Z',
    });
    assert.equal(progressed.decision, 'continue');
    assert.equal(progressed.reason, 'active-task');
    assert.equal(progressed.next.task.key, 'a');
    assert.equal(progressed.continuation.iterations, 3);
    assert.equal(progressed.continuation.signatureTicks, 1);
    assert.equal(progressed.checkpoint.persisted, true);
  } finally { cleanup(f.dir); }
});

test('plan continue stops on hooks halt (block and require-gate) without applying', async () => {
  const f = fixture(basePlan('cont-halt'));
  for (const effect of ['block', 'require-gate']) {
    const haltRoot = makeTempDir(`halt-${effect}`);
    try {
      setPolicyHalt({ installRoot: haltRoot, effect, apply: true,
        reason: 'owner stop' });
      const result = await planContinue(f.ctx, 'cont-halt', {
        apply: true, now: T0, installRoot: haltRoot,
      });
      assert.equal(result.decision, 'stop');
      assert.equal(result.reason, 'halted');
      assert.equal(result.applied, false);
      assert.equal(result.halt.halted, true);
      assert.equal(result.halt.effect, effect);
      assert.equal(result.halt.reason, 'owner stop');
      assert.ok(!exists(f.dir, result.continuation.path));

      // Resume removes the kill switch; the same plan advances again.
      const { clearPolicyHalt } = await import('../src/core/hooks-policy.mjs');
      clearPolicyHalt({ installRoot: haltRoot, apply: true });
      const resumed = await planContinue(f.ctx, 'cont-halt', {
        now: T0, installRoot: haltRoot,
      });
      assert.equal(resumed.decision, 'continue');
    } finally { cleanup(haltRoot); }
  }
  cleanup(f.dir);
});

test('plan continue stops at terminal plan states', async () => {
  const f = fixture({
    key: 'cont-done', title: 'Done plan', authorContext: 'ctx',
    tasks: [{ key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [] }],
  });
  try {
    const id = getPlan(f.ctx, 'cont-done').tasks[0].id;
    closeTask(f.ctx, id);
    const result = await planContinue(f.ctx, 'cont-done', { now: T0 });
    assert.equal(result.decision, 'stop');
    assert.equal(result.reason, 'plan-completed');
    assert.equal(result.next, null);
    assert.equal(result.plan.derivedStatus, 'completed');
  } finally { cleanup(f.dir); }

  const g = fixture({
    key: 'cont-triaged', title: 'Triaged only', authorContext: 'ctx',
    triage: null, appetite: null, cynefin: null, riskRegister: null,
    premortem: null, stopConditions: null, budget: null,
    tasks: [{
      key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [],
      triage: 'defer', triageReason: 'later',
    }],
  });
  try {
    const result = await planContinue(g.ctx, 'cont-triaged', { now: T0 });
    assert.equal(result.decision, 'stop');
    assert.equal(result.reason, 'plan-complete');
    assert.equal(result.plan.derivedStatus, 'draft');
  } finally { cleanup(g.dir); }
});

test('plan continue respects member STALL fail modes (stall/abandon/needs-human)', async () => {
  for (const [failMode, reason] of [
    [null, 'stalled'],
    ['stall', 'stalled'],
    ['abandon', 'abandon'],
    ['needs-human', 'needs-human'],
  ]) {
    const key = `cont-fail-${failMode ?? 'default'}`;
    const plan = {
      key, title: 'Fail plan', authorContext: 'ctx',
      tasks: [{
        key: 'a', title: 'A', contract: 'c', scope: [], dependsOn: [],
        ...(failMode === null ? {} : { fallback: { onFail: failMode } }),
      }],
    };
    const f = fixture(plan);
    try {
      const id = getPlan(f.ctx, key).tasks[0].id;
      transitionTask(f.ctx, { id, to: 'STALL', expectedRevision: 0 });
      const result = await planContinue(f.ctx, key, { apply: true, now: T0 });
      assert.equal(result.decision, 'stop', key);
      assert.equal(result.reason, reason, key);
      assert.equal(result.gate.kind, 'V', key);
      assert.equal(result.gate.failMode, failMode ?? 'stall', key);
      assert.equal(result.applied, false, key);
    } finally { cleanup(f.dir); }
  }
});

test('plan continue waits for a pending approval and advances after approval', async () => {
  const f = fixture(basePlan('cont-approval'));
  try {
    const { target } = describeApprovalTarget(f.ctx, {
      kind: 'plan', id: 'cont-approval',
    });
    const prepared = prepareApproval(f.ctx, { target });
    applyPlan(f.dir, [prepared.file]);

    const pending = await planContinue(f.ctx, 'cont-approval', {
      apply: true, now: T0,
    });
    assert.equal(pending.decision, 'stop');
    assert.equal(pending.reason, 'approval-pending');
    assert.equal(pending.applied, false);
    assert.equal(pending.gate.pendingApprovals.length, 1);
    assert.equal(pending.gate.pendingApprovals[0].kind, 'plan');
    assert.equal(pending.gate.pendingApprovals[0].targetId, 'cont-approval');

    answerApproval(f.ctx, {
      id: prepared.approval.id, answer: 'approve', expectedRevision: 0,
      expectedTargetDigest: target.digest, actor: 'owner',
    });
    const approved = await planContinue(f.ctx, 'cont-approval', { now: T0 });
    assert.equal(approved.decision, 'continue');
    assert.equal(approved.reason, 'ready-task');
  } finally { cleanup(f.dir); }
});

test('plan continue enforces declared and default budgets', async () => {
  const f = fixture(basePlan('cont-budget', {
    budget: { maxIterations: 1, maxSubAgentDispatches: 1 },
  }));
  try {
    const first = await planContinue(f.ctx, 'cont-budget', {
      apply: true, now: T0,
    });
    assert.equal(first.decision, 'continue');
    assert.equal(first.budgets.limits.maxIterations, 1);
    assert.equal(first.budgets.limits.maxRecordedOperations, 40);
    assert.equal(first.budgets.usage.maxIterations, 1);

    const second = await planContinue(f.ctx, 'cont-budget', {
      apply: true, now: '2026-12-31T10:01:00.000Z',
    });
    assert.equal(second.decision, 'stop');
    assert.equal(second.reason, 'budget-exhausted');
    assert.ok(second.budgets.exhausted.includes('maxIterations'));
    assert.ok(second.budgets.exhausted.includes('maxSubAgentDispatches'));
    assert.equal(second.applied, false);
  } finally { cleanup(f.dir); }

  const g = fixture(basePlan('cont-duration', {
    budget: { maxDurationMinutes: 1 },
  }));
  try {
    const first = await planContinue(g.ctx, 'cont-duration', {
      apply: true, now: T0,
    });
    assert.equal(first.decision, 'continue');
    const expired = await planContinue(g.ctx, 'cont-duration', {
      apply: true, now: '2026-12-31T10:02:00.000Z',
    });
    assert.equal(expired.decision, 'stop');
    assert.equal(expired.reason, 'budget-exhausted');
    assert.ok(expired.budgets.exhausted.includes('maxDurationMinutes'));
  } finally { cleanup(g.dir); }
});

test('plan continue resumes from an existing run-state checkpoint', async () => {
  const f = fixture(basePlan('cont-resume'));
  try {
    recordPlanRun(f.ctx, 'cont-resume', { apply: true, now: T0 });
    const result = await planContinue(f.ctx, 'cont-resume', { now: T0 });
    assert.equal(result.decision, 'continue');
    assert.equal(result.checkpoint.persisted, true);
    assert.equal(result.checkpoint.revision, 0);
    assert.equal(result.checkpoint.completedTasks, 0);
    assert.equal(result.checkpoint.totalTasks, 2);
    assert.deepEqual(result.checkpoint.remainingTasks.sort(), ['a', 'b']);
  } finally { cleanup(f.dir); }
});

test('plan continue fails closed on a malformed continuation record', async () => {
  const f = fixture(basePlan('cont-corrupt'));
  try {
    const rel = planContinuationRel(f.ctx, 'cont-corrupt');
    const abs = path.join(f.dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, '{not json');
    await assert.rejects(
      () => planContinue(f.ctx, 'cont-corrupt', { now: T0 }),
      (e) => e.code === 'PLAN_RUN_MALFORMED');
  } finally { cleanup(f.dir); }
});

test('CLI plan continue previews, applies and exposes help', async () => {
  const f = fixture(basePlan('cont-cli'));
  try {
    const help = fakeIO();
    assert.equal(await run(
      ['plan', 'continue', '--help'], help), 0);
    const helpPayload = JSON.parse(help.out.stdout.at(-1));
    assert.equal(helpPayload.command, 'plan continue');
    assert.match(helpPayload.usage, /plan continue --project PATH KEY/);

    const preview = fakeIO();
    assert.equal(await run(
      ['plan', 'continue', '--project', f.dir, 'cont-cli'], preview), 0);
    const previewPayload = JSON.parse(preview.out.stdout.at(-1));
    assert.equal(previewPayload.mode, 'preview');
    assert.equal(previewPayload.decision, 'continue');
    assert.equal(previewPayload.next.task.key, 'a');
    assert.ok(!exists(f.dir, planContinuationRel(f.ctx, 'cont-cli')));

    const applied = fakeIO();
    assert.equal(await run(
      ['plan', 'continue', '--project', f.dir, 'cont-cli', '--apply'],
      applied), 0);
    const appliedPayload = JSON.parse(applied.out.stdout.at(-1));
    assert.equal(appliedPayload.mode, 'applied');
    assert.equal(appliedPayload.applied, true);
    assert.ok(exists(f.dir, planContinuationRel(f.ctx, 'cont-cli')));
  } finally { cleanup(f.dir); }
});
