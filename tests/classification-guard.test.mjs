// SPDX-License-Identifier: Apache-2.0
// Task 761 (audit finding R-1): dataClassification is monotonic through
// `task meta`. The ladder is public < internal < confidential < pii
// (declared once in src/core/classification.mjs): raising or keeping the
// effective level is free, lowering it (including clearing a declared level
// and shadowing a plan-inherited one) is refused with
// CLASSIFICATION_DOWNGRADE unless the caller presents `approvalRef`, the
// digest of an approved approval in the content-bound approvals ledger that
// targets THIS task's current static projection. One approval authorizes at
// most one downgrade: the trace lands in task history and cannot be
// replayed. sideEffects/blastRadius are deliberately not guarded (no
// declared order).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import {
  effectiveTaskDataClassification,
} from '../src/core/methodology.mjs';
import { getPlan, preparePlan } from '../src/core/plans.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, writeJson,
} from './helpers.mjs';

const BASE = {
  title: 'T', contract: 'C', authorContext: 'fixture-author', scope: ['src/x'],
};

const isDowngradeRefusal = (e) => e.code === 'CLASSIFICATION_DOWNGRADE';

// Registers (and optionally approves) a task approval, returning its digest.
function taskApproval(ctx, dir, taskId, { approve = true } = {}) {
  const { target } = describeApprovalTarget(ctx, { kind: 'task', id: taskId });
  const prepared = prepareApproval(ctx, { target });
  const abs = path.join(dir, '.scopegrain/decisions/approvals',
    `${prepared.approval.id}.json`);
  if (!fs.existsSync(abs)) applyPlan(dir, [prepared.file]);
  if (!approve) return prepared.approval.id;
  return answerApproval(ctx, {
    id: prepared.approval.id, answer: 'approve',
    expectedRevision: 0, expectedTargetDigest: target.digest,
    actor: 'owner',
  }).id;
}

test('raising the ladder is free and leaves no approval trace', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'public' });
    const next = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'pii' },
    });
    assert.equal(next.dataClassification, 'pii');
    assert.equal(next.revision, 1);
    assert.equal(next.history.at(-1).approvalRef, undefined);
    assert.equal(next.history.at(-1).downgrade, undefined);
  } finally { cleanup(dir); }
});

test('lowering without approvalRef is refused without effects', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'public' },
    }), isDowngradeRefusal);
    const stored = getTask(ctx, task.id);
    assert.equal(stored.revision, 0);
    assert.equal(stored.dataClassification, 'pii');
  } finally { cleanup(dir); }
});

test('clearing a declared level is a downgrade', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'confidential' });
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: null },
    }), isDowngradeRefusal);
    assert.equal(getTask(ctx, task.id).dataClassification, 'confidential');
  } finally { cleanup(dir); }
});

test('a pending approval is not consent', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const ref = taskApproval(ctx, dir, task.id, { approve: false });
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'internal' }, approvalRef: ref,
    }), isDowngradeRefusal);
  } finally { cleanup(dir); }
});

test('an approval for another task does not authorize this task', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const a = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const b = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const ref = taskApproval(ctx, dir, b.id);
    assert.throws(() => updateTaskMeta(ctx, {
      id: a.id, expectedRevision: 0,
      set: { dataClassification: 'public' }, approvalRef: ref,
    }), isDowngradeRefusal);
  } finally { cleanup(dir); }
});

test('approved approval authorizes one downgrade, records it, and cannot be replayed', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const ref = taskApproval(ctx, dir, task.id);
    const next = updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'confidential' }, approvalRef: ref,
    });
    assert.equal(next.dataClassification, 'confidential');
    const trace = next.history.at(-1);
    assert.equal(trace.event, 'meta-update');
    assert.equal(trace.approvalRef, ref);
    assert.deepEqual(trace.downgrade, {
      field: 'dataClassification', from: 'pii', to: 'confidential',
    });
    // Raise back (free), then try to reuse the same approval.
    updateTaskMeta(ctx, {
      id: task.id, expectedRevision: next.revision,
      set: { dataClassification: 'pii' },
    });
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: next.revision + 1,
      set: { dataClassification: 'internal' }, approvalRef: ref,
    }), isDowngradeRefusal);
  } finally { cleanup(dir); }
});

test('unknown classification values are still rejected as before', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'top-secret' },
    }), (e) => e.code === 'INVALID_VALUE');
    assert.throws(() => updateTaskMeta(ctx, {
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'public' }, approvalRef: 'NOT-A-DIGEST',
    }), (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(dir); }
});

test('a plan-inherited level cannot be shadowed downward without approval', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const plan = preparePlan(ctx, {
      key: 'class-plan', title: 'P', authorContext: 'fixture-author',
      // V3 plan so a dataClassification may be declared on it.
      triage: null, appetite: null, cynefin: 'clear', riskRegister: null,
      premortem: null, stopConditions: null, budget: null,
      tasks: [{ key: 'm', title: 'M', contract: 'C',
        scope: ['src/m'], dependsOn: [] }],
    });
    applyPlan(dir, plan.files);
    const memberId = getPlan(ctx, 'class-plan').tasks[0].id;
    const member = getTask(ctx, memberId);
    assert.equal(member.dataClassification, undefined);
    // The plan declares the level after materialization (the fallback the
    // methodology evaluator documents for members written before it).
    const planFile = path.join(dir, ...ctx.config.paths.plans.split('/'),
      'class-plan.json');
    const planData = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    planData.dataClassification = 'pii';
    fs.writeFileSync(planFile, JSON.stringify(planData));
    assert.equal(effectiveTaskDataClassification(ctx, member), 'pii');
    assert.throws(() => updateTaskMeta(ctx, {
      id: memberId, expectedRevision: member.revision,
      set: { dataClassification: 'public' },
    }), isDowngradeRefusal);
    const ref = taskApproval(ctx, dir, memberId);
    const next = updateTaskMeta(ctx, {
      id: memberId, expectedRevision: member.revision,
      set: { dataClassification: 'public' }, approvalRef: ref,
    });
    assert.equal(effectiveTaskDataClassification(ctx, next), 'public');
  } finally { cleanup(dir); }
});

test('CLI: task meta refuses a downgrade without approval and accepts one with it', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const metaInput = writeJson(dir, '.inputs/meta.json',
      { set: { dataClassification: 'internal' } });
    let io = fakeIO();
    assert.notEqual(await run([
      'task', 'meta', task.id, '--project', dir,
      '--revision', '0', '--input', metaInput, '--apply',
    ], io), 0);
    assert.match(io.out.stderr.at(-1), /CLASSIFICATION_DOWNGRADE/);
    const ref = taskApproval(ctx, dir, task.id);
    const approvedInput = writeJson(dir, '.inputs/meta-approved.json',
      { set: { dataClassification: 'internal' }, approvalRef: ref });
    io = fakeIO();
    assert.equal(await run([
      'task', 'meta', task.id, '--project', dir,
      '--revision', '0', '--input', approvedInput, '--apply',
    ], io), 0);
    const out = JSON.parse(io.out.stdout.at(-1));
    assert.equal(out.mode, 'applied');
    assert.equal(out.task.dataClassification, 'internal');
    assert.equal(out.task.history.at(-1).approvalRef, ref);
  } finally { cleanup(dir); }
});

test('MCP: scopegrain_task_meta goes through the same guard', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { createMCPTools } = await import('../src/mcp/server.mjs');
    const { z } = await import('zod');
    const tools = new Map(
      createMCPTools(ctx, z).map((tool) => [tool.name, tool]));
    const meta = tools.get('scopegrain_task_meta');
    const task = createTask(ctx, { ...BASE, dataClassification: 'pii' });
    const refused = await meta.handler({
      id: task.id, expectedRevision: 0,
      set: { dataClassification: 'public' },
    });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /CLASSIFICATION_DOWNGRADE/);
    const ref = taskApproval(ctx, dir, task.id);
    const accepted = await meta.handler({
      id: task.id, expectedRevision: 0, apply: true,
      set: { dataClassification: 'public' }, approvalRef: ref,
    });
    assert.equal(accepted.isError, undefined);
    assert.equal(JSON.parse(accepted.content[0].text).task.dataClassification,
      'public');
  } finally { cleanup(dir); }
});
