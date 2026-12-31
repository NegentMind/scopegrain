// SPDX-License-Identifier: Apache-2.0
// Feynman wave: review independence arms + defect-escape proxy, and
// read-only approval decision-checkpoint telemetry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import {
  answerApproval, describeApprovalTarget, prepareApproval,
} from '../src/core/approvals.mjs';
import {
  approvalTelemetry, summarizeApprovalTelemetry,
} from '../src/core/approval-telemetry.mjs';
import {
  compareReviewArms, defectEscapeReport, reviewArmOfTask,
} from '../src/core/review-escape.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const task = (id, review, history) => ({ id, review, history });
const trans = (from, to) => ({ at: '2026-01-01T00:00:00.000Z',
  event: 'transition', from, to });

test('reviewArmOfTask classifies declared and registered review arms', () => {
  assert.equal(reviewArmOfTask(task('a', null, [])), 'absent');
  assert.equal(reviewArmOfTask(task('a', { mode: 'waived' }, [])), 'waived');
  assert.equal(reviewArmOfTask(task('a', {
    mode: 'fresh', schemaVersion: 2,
  }, [])), 'fresh-registered');
  assert.equal(reviewArmOfTask(task('a', {
    mode: 'fresh', schemaVersion: 1,
    authorContext: 'x', reviewerContext: 'y',
  }, [])), 'fresh-declared');
  assert.equal(reviewArmOfTask(task('a', {
    mode: 'fresh', schemaVersion: 1,
    authorContext: 'x', reviewerContext: 'x',
  }, [])), 'same-context');
  assert.equal(reviewArmOfTask(task('a', {
    mode: 'fresh', schemaVersion: 99,
  }, [])), 'invalid');
});

test('defectEscapeReport measures post-ACCEPT rework proxy per arm', () => {
  const fixture = [
    task('t1', { mode: 'fresh', schemaVersion: 2 },
      [trans('REVIEW', 'ACCEPT'), trans('ACCEPT', 'CLOSE')]),
    task('t2', { mode: 'waived' },
      [trans('REVIEW', 'ACCEPT'), trans('ACCEPT', 'ACT')]),
    task('t3', { mode: 'fresh', schemaVersion: 1,
      authorContext: 'a', reviewerContext: 'b' },
    [trans('REVIEW', 'ACCEPT'), trans('ACCEPT', 'CLOSE')]),
    task('t4', null, [trans('PLAN', 'ACT')]),
  ];
  const report = defectEscapeReport(fixture);
  assert.equal(report.basis, 'post-accept-rework-proxy');
  assert.match(report.limitation, /proxy/);
  assert.equal(report.accepted, 3);
  assert.equal(report.escaped, 1);
  assert.equal(report.escapeRate, 0.333333);
  assert.equal(report.scanner.tasksScanned, 4);
  assert.equal(report.byArm['fresh-registered'].accepted, 1);
  assert.equal(report.byArm.waived.escaped, 1);
  assert.equal(report.byArm.waived.escapeRate, 1);
  assert.equal(report.byArm.absent.accepted, 0);
});

test('compareReviewArms compares seeded fixture arms without inventing data', () => {
  const report = compareReviewArms([
    { arm: 'independent', accepted: 10, escaped: 1 },
    { arm: 'self-review', accepted: 10, escaped: 4 },
  ]);
  assert.equal(report.arms.independent.escapeRate, 0.1);
  assert.equal(report.arms['self-review'].escapeRate, 0.4);
  assert.equal(report.comparison.selfMinusIndependent, 0.3);
  assert.throws(() => compareReviewArms([
    { arm: 'independent', accepted: 2, escaped: 3 },
  ]), /escaped <= accepted/);
});

test('summarizeApprovalTelemetry aggregates volume/latency without identities', () => {
  const approvals = [
    {
      status: 'approved', createdAt: '2026-01-01T00:00:00.000Z',
      target: { kind: 'artifact', artifactKind: 'spec' },
      actor: 'SECRET-ACTOR', comment: 'SECRET-COMMENT',
      history: [
        { at: '2026-01-01T00:00:00.000Z', event: 'created', answer: null,
          actor: 'SECRET-ACTOR', comment: 'SECRET-COMMENT' },
        { at: '2026-01-01T00:00:01.000Z', event: 'answered',
          answer: 'approve', actor: 'SECRET-ACTOR',
          comment: 'SECRET-COMMENT' },
      ],
    },
    {
      status: 'declined', createdAt: '2026-01-01T01:00:00.000Z',
      target: { kind: 'task' },
      history: [
        { at: '2026-01-01T01:00:00.000Z', event: 'created', answer: null },
        { at: '2026-01-01T01:00:03.000Z', event: 'answered',
          answer: 'decline' },
        { at: '2026-01-01T01:00:05.000Z', event: 'answered',
          answer: 'decline' },
      ],
    },
    {
      status: 'pending', createdAt: '2026-01-01T02:00:00.000Z',
      target: { kind: 'plan' },
      history: [
        { at: '2026-01-01T02:00:00.000Z', event: 'created', answer: null },
      ],
    },
  ];
  const report = summarizeApprovalTelemetry(approvals, {
    nowMs: Date.parse('2026-01-01T02:00:10.000Z'), malformed: 1,
  });
  assert.equal(report.privacy.aggregateOnly, true);
  assert.equal(report.privacy.identitiesIncluded, false);
  assert.equal(report.privacy.commentsIncluded, false);
  assert.equal(report.volume.total, 3);
  assert.deepEqual(report.volume.byStatus,
    { approved: 1, declined: 1, pending: 1 });
  assert.deepEqual(report.volume.byTarget,
    { 'artifact:spec': 1, task: 1, plan: 1 });
  assert.equal(report.volume.answers, 3);
  assert.equal(report.volume.reAnswers, 1);
  assert.equal(report.latencyMs.firstResponseSample, 2);
  assert.equal(report.latencyMs.firstResponseP50, 1000);
  assert.equal(report.latencyMs.firstResponseP95, 3000);
  assert.equal(report.latencyMs.pendingSample, 1);
  assert.equal(report.latencyMs.pendingMax, 10000);
  assert.equal(report.coverage.malformed, 1);
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('SECRET-ACTOR'), false);
  assert.equal(serialized.includes('SECRET-COMMENT'), false);
});

test('approvalTelemetry reads the stored ledger read-only and stays aggregate', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const spec = prepareSpecification(ctx, {
      originalRequest: 'telemetry fixture', title: 'Spec',
      outcome: { statement: 'o', evidencePlan: 'e' },
      requirements: [{ id: 'R1', statement: 's',
        scenarios: [{ id: 'S1', given: 'g', when: 'w', then: 't' }] }],
      scope: ['src/x'], openQuestions: [],
    });
    applyPlan(dir, [spec.file]);
    const { target } = describeApprovalTarget(ctx, {
      kind: 'artifact', artifactKind: 'spec', id: spec.artifact.id,
    });
    const prepared = prepareApproval(ctx, { target });
    applyPlan(dir, [prepared.file]);
    answerApproval(ctx, {
      id: prepared.approval.id, answer: 'approve', expectedRevision: 0,
      expectedTargetDigest: target.digest, actor: 'SECRET-ACTOR-NAME',
      comment: 'SECRET-COMMENT-TEXT',
    });
    const report = approvalTelemetry(ctx,
      { nowMs: Date.parse('2026-12-31T00:00:00Z') });
    assert.equal(report.coverage.total, 1);
    assert.equal(report.coverage.malformed, 0);
    assert.equal(report.volume.byStatus.approved, 1);
    assert.equal(report.volume.answers, 1);
    assert.equal(report.latencyMs.firstResponseSample, 1);
    const text = JSON.stringify(report);
    assert.equal(text.includes('SECRET-ACTOR-NAME'), false);
    assert.equal(text.includes('SECRET-COMMENT-TEXT'), false);
  } finally { cleanup(dir); }
});
