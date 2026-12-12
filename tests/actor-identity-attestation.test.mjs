// SPDX-License-Identifier: Apache-2.0
// Actor/reviewer identity is a declared attestation, never authenticated
// identity (task 288). What can be checked mechanically today is registered
// session resolution -- existence/shape of the session record and, where the
// target is a task, binding of that session to the task -- never who the
// human/agent behind the label is. Unverifiable cases must degrade to an
// explicit declared attestation in the inspection output, and legacy
// records (label-only reviews, approvals without actorSessionId, dangling
// session ids) stay readable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { prepareSession } from '../src/core/sessions.mjs';
import {
  inspectReviewIndependence,
  validateRegisteredReviewContexts,
} from '../src/core/review-independence.mjs';
import {
  answerApproval, describeApprovalTarget, getApproval,
  inspectApprovalActorAttestation, prepareApproval,
} from '../src/core/approvals.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function makeTask(ctx, title = 'Identity task') {
  return createTask(ctx, {
    title, contract: 'C', authorContext: 'author-label', scope: [],
  });
}

function makeSession(ctx, task) {
  const prepared = prepareSession(ctx, { taskId: task.id, limit: 3 });
  applyPlan(ctx.projectRoot, preflightPlan(ctx.projectRoot, [prepared.file]));
  return prepared.session;
}

function makeTaskApproval(ctx, dir, task) {
  const { target } = describeApprovalTarget(ctx, { kind: 'task', id: task.id });
  const p = prepareApproval(ctx, { target });
  const abs = `${dir}/.scopegrain/decisions/approvals/${p.approval.id}.json`;
  if (!fs.existsSync(abs)) applyPlan(dir, [p.file]);
  return getApproval(ctx, p.approval.id);
}

function answerInput(a, extra = {}) {
  return {
    id: a.id, answer: 'approve', expectedRevision: a.revision,
    expectedTargetDigest: a.target.digest, actor: 'tester', ...extra,
  };
}

test('review inspection labels every state as declared attestation, never authenticated', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const author = makeSession(ctx, task);
    const reviewer = makeSession(ctx, task);
    const legacy = {
      mode: 'fresh', reviewer: 'r', authorContext: task.authorContext,
      reviewerContext: 'different-label', verdict: 'approve',
    };
    const legacyInspected = inspectReviewIndependence(ctx, task, legacy);
    assert.equal(legacyInspected.state, 'legacy-declared');
    assert.equal(legacyInspected.attestation, 'declared');
    assert.equal(legacyInspected.authenticated, false);
    assert.deepEqual(legacyInspected.mechanicallyVerified, []);

    const strict = {
      schemaVersion: 2, mode: 'fresh', reviewer: 'r',
      authorContext: task.authorContext, reviewerContext: 'reviewer-label',
      authorContextId: author.id, reviewerContextId: reviewer.id,
      verdict: 'approve',
    };
    const registeredInspected = inspectReviewIndependence(ctx, task, strict);
    assert.equal(registeredInspected.state, 'separate-registered');
    assert.equal(registeredInspected.attestation, 'declared');
    assert.equal(registeredInspected.authenticated, false);
    assert.ok(registeredInspected.mechanicallyVerified.includes(
      'author-reviewer-session-distinctness'));
    assert.ok(registeredInspected.mechanicallyVerified.includes(
      'author-session-task-binding'));

    const resolved = validateRegisteredReviewContexts(ctx, task, strict);
    for (const side of ['authorContext', 'reviewerContext']) {
      assert.equal(resolved[side].sessionRegistered, true, side);
      assert.equal(resolved[side].attestation, 'declared', side);
      assert.equal(resolved[side].authenticated, false, side);
    }
  } finally { cleanup(dir); }
});

test('approval without actorSessionId stays a declared attestation and legacy-readable', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const a = makeTaskApproval(ctx, dir, task);
    const next = answerApproval(ctx, answerInput(a));
    assert.equal(Object.keys(next.history[1]).length, 7);
    assert.equal('actorSessionId' in next.history[1], false);
    const inspected = inspectApprovalActorAttestation(ctx, getApproval(ctx, a.id));
    assert.equal(inspected.attestation, 'declared');
    assert.equal(inspected.authenticated, false);
    assert.equal(inspected.actors.length, 1);
    assert.equal(inspected.actors[0].actor, 'tester');
    assert.equal(inspected.actors[0].actorSessionId, null);
    assert.equal(inspected.actors[0].sessionRegistered, false);
    assert.equal(inspected.actors[0].authenticated, false);
    assert.deepEqual(inspected.actors[0].mechanicallyVerified, []);
  } finally { cleanup(dir); }
});

test('approval answer rejects malformed or unregistered actorSessionId without writes', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const a = makeTaskApproval(ctx, dir, task);
    assert.throws(() => answerApproval(ctx,
      answerInput(a, { actorSessionId: 'not-a-uuid' })),
      (e) => e.code === 'APPROVAL_INVALID'
        && e.message.includes('actorSessionId'));
    assert.throws(() => answerApproval(ctx,
      answerInput(a, { actorSessionId: crypto.randomUUID() })),
      (e) => e.code === 'APPROVAL_INVALID'
        && e.message.includes('not a registered session'));
    const stored = getApproval(ctx, a.id);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.revision, 0);
  } finally { cleanup(dir); }
});

test('approval answer with a session bound to the target task records mechanical verification, still declared', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const session = makeSession(ctx, task);
    const a = makeTaskApproval(ctx, dir, task);
    const next = answerApproval(ctx,
      answerInput(a, { actorSessionId: session.id }));
    assert.equal(next.history[1].actorSessionId, session.id.toLowerCase());
    const stored = getApproval(ctx, a.id);
    assert.equal(stored.history[1].actorSessionId, session.id.toLowerCase());
    const inspected = inspectApprovalActorAttestation(ctx, stored);
    assert.equal(inspected.authenticated, false);
    assert.equal(inspected.actors[0].sessionRegistered, true);
    assert.equal(inspected.actors[0].sessionTaskId, task.id.toLowerCase());
    assert.ok(inspected.actors[0].mechanicallyVerified.includes(
      'actor-session-registered'));
    assert.ok(inspected.actors[0].mechanicallyVerified.includes(
      'actor-session-bound-to-target-task'));
  } finally { cleanup(dir); }
});

test('approval answer with a session of another task fails closed for a task target', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const other = makeTask(ctx, 'Other identity task');
    const foreign = makeSession(ctx, other);
    const a = makeTaskApproval(ctx, dir, task);
    assert.throws(() => answerApproval(ctx,
      answerInput(a, { actorSessionId: foreign.id })),
      (e) => e.code === 'APPROVAL_INVALID'
        && e.message.includes('not registered for the target task'));
    assert.equal(getApproval(ctx, a.id).revision, 0);
    assert.equal(getTask(ctx, task.id).id, task.id);
  } finally { cleanup(dir); }
});

test('dangling actorSessionId in a stored approval stays readable and inspects as unregistered', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const session = makeSession(ctx, task);
    const a = makeTaskApproval(ctx, dir, task);
    answerApproval(ctx, answerInput(a, { actorSessionId: session.id }));
    const sessionAbs =
      `${dir}/.scopegrain/state/sessions/${session.id.toLowerCase()}.json`;
    fs.rmSync(sessionAbs);
    const stored = getApproval(ctx, a.id); // shape-only validity: grandfathered
    const inspected = inspectApprovalActorAttestation(ctx, stored);
    assert.equal(inspected.actors[0].actorSessionId, session.id.toLowerCase());
    assert.equal(inspected.actors[0].sessionRegistered, false);
    assert.deepEqual(inspected.actors[0].mechanicallyVerified, []);
    assert.equal(inspected.authenticated, false);
  } finally { cleanup(dir); }
});
