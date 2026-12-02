// SPDX-License-Identifier: Apache-2.0
// Contract tests for schemaVersion-2 fresh review independence: distinct
// context labels are not enough; both labels must be backed by distinct
// registered session records, with the author-side session bound to the task.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { validateReview } from '../src/core/evidence.mjs';
import { prepareSession } from '../src/core/sessions.mjs';
import {
  inspectReviewIndependence,
  validateRegisteredReviewContexts,
} from '../src/core/review-independence.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function makeTask(ctx, title = 'Reviewed task') {
  return createTask(ctx, {
    title, contract: 'C', authorContext: 'author-label', scope: [],
  });
}

function makeSession(ctx, task) {
  const prepared = prepareSession(ctx, { taskId: task.id, limit: 3 });
  applyPlan(ctx.projectRoot, preflightPlan(ctx.projectRoot, [prepared.file]));
  return prepared.session;
}

function move(ctx, id, to, extra = {}) {
  return transitionTask(ctx, {
    id, to, expectedRevision: getTask(ctx, id).revision, ...extra,
  });
}

function legacyVerification() {
  return {
    checks: [{ command: 'node scripts/ok.mjs', cwd: '.', status: 'pass',
      evidence: 'legacy attestation' }],
  };
}

function strictReview(task, authorSession, reviewerSession, overrides = {}) {
  return {
    schemaVersion: 2,
    mode: 'fresh',
    reviewer: 'reviewer-agent',
    authorContext: task.authorContext,
    reviewerContext: 'reviewer-label',
    authorContextId: authorSession.id,
    reviewerContextId: reviewerSession.id,
    verdict: 'approve',
    ...overrides,
  };
}

function toReview(ctx, task, review) {
  move(ctx, task.id, 'ACT');
  move(ctx, task.id, 'VERIFY');
  move(ctx, task.id, 'EVALUATE');
  return move(ctx, task.id, 'REVIEW', {
    verification: legacyVerification(), review,
  });
}

test('schemaVersion 2 fresh review requires distinct UUID context registrations', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const author = makeSession(ctx, task);
    const reviewer = makeSession(ctx, task);
    const base = strictReview(task, author, reviewer);

    assert.throws(() => validateReview({
      ...base, authorContextId: undefined,
    }, task), (e) => e.code === 'INVALID_EVIDENCE'
      && e.message.includes('authorContextId'));
    assert.throws(() => validateReview({
      ...base, reviewerContextId: author.id,
    }, task), (e) => e.code === 'INVALID_EVIDENCE'
      && e.message.includes('must differ'));
    assert.throws(() => validateReview({
      ...base, schemaVersion: 1,
    }, task), (e) => e.code === 'INVALID_EVIDENCE'
      && e.message.includes('schemaVersion 2'));

    const normalized = validateReview(base, task);
    assert.equal(normalized.authorContextId, author.id.toLowerCase());
    const resolved = validateRegisteredReviewContexts(ctx, task, normalized);
    assert.equal(resolved.authorContext.id, author.id.toLowerCase());
    assert.equal(resolved.reviewerContext.id, reviewer.id.toLowerCase());
    assert.notEqual(resolved.authorContext.id, resolved.reviewerContext.id);
  } finally { cleanup(dir); }
});

test('strict fresh review attaches and ACCEPTs with distinct registered sessions', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const other = makeTask(ctx, 'Reviewer host task');
    const author = makeSession(ctx, task);
    const reviewer = makeSession(ctx, other);
    const reviewed = toReview(ctx, task, strictReview(task, author, reviewer));
    assert.equal(reviewed.review.schemaVersion, 2);
    const accepted = move(ctx, task.id, 'ACCEPT', {
      verification: reviewed.verification, review: reviewed.review,
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.review.reviewerContextId, reviewer.id.toLowerCase());
  } finally { cleanup(dir); }
});

test('missing, wrong-task or same-context registrations fail closed without writes', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const other = makeTask(ctx, 'Other task');
    const author = makeSession(ctx, task);
    const reviewer = makeSession(ctx, other);
    move(ctx, task.id, 'ACT');
    move(ctx, task.id, 'VERIFY');
    move(ctx, task.id, 'EVALUATE');
    const rev = getTask(ctx, task.id).revision;
    const tryAttach = (review) => transitionTask(ctx, {
      id: task.id, to: 'REVIEW', expectedRevision: rev,
      verification: legacyVerification(), review,
    });

    assert.throws(() => tryAttach(strictReview(task, author, reviewer, {
      reviewerContextId: crypto.randomUUID(),
    })), (e) => e.code === 'INVALID_EVIDENCE'
      && e.message.includes('not registered'));

    const wrongAuthor = makeSession(ctx, other);
    assert.throws(() => tryAttach(strictReview(task, wrongAuthor, reviewer)),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message.includes('not registered for the reviewed task'));

    assert.throws(() => tryAttach(strictReview(task, author, reviewer, {
      reviewerContextId: author.id,
    })), (e) => e.code === 'INVALID_EVIDENCE');

    const current = getTask(ctx, task.id);
    assert.equal(current.state, 'EVALUATE');
    assert.equal(current.review, null);
  } finally { cleanup(dir); }
});

test('review independence classifier exposes legacy, same-context and registered states', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = makeTask(ctx);
    const author = makeSession(ctx, task);
    const reviewer = makeSession(ctx, task);
    const legacy = {
      mode: 'fresh', reviewer: 'r', authorContext: task.authorContext,
      reviewerContext: 'different-label', verdict: 'approve',
    };
    assert.equal(inspectReviewIndependence(ctx, task, legacy).state,
      'legacy-declared');
    assert.equal(inspectReviewIndependence(ctx, task, {
      ...legacy, reviewerContext: task.authorContext,
    }).state, 'same-context-declared');
    assert.equal(inspectReviewIndependence(ctx, task,
      strictReview(task, author, reviewer)).state, 'separate-registered');
    assert.equal(inspectReviewIndependence(ctx, task, {
      mode: 'waived', owner: 'o', reference: 'r', reason: 'w', verdict: 'approve',
    }).state, 'waived');
  } finally { cleanup(dir); }
});

test('doctor reports registered strict reviews and grandfathered label-only reviews', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const strictTask = makeTask(ctx, 'Strict review');
    const author = makeSession(ctx, strictTask);
    const reviewer = makeSession(ctx, strictTask);
    toReview(ctx, strictTask, strictReview(strictTask, author, reviewer));

    let doctor = runDoctor(ctx);
    let check = doctor.checks.find((c) => c.name === 'review-independence');
    assert.equal(check.ok, true);
    assert.equal(check.registered, 1);

    const legacyTask = makeTask(ctx, 'Legacy review');
    toReview(ctx, legacyTask, {
      mode: 'fresh', reviewer: 'reviewer-agent',
      authorContext: legacyTask.authorContext,
      reviewerContext: 'different-label', verdict: 'approve',
    });
    doctor = runDoctor(ctx);
    check = doctor.checks.find((c) => c.name === 'review-independence');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.equal(check.legacyUnregistered, 1);
    assert.equal(check.registered, 1);
  } finally { cleanup(dir); }
});
