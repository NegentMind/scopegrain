// SPDX-License-Identifier: Apache-2.0
// Approval decision-checkpoint surface wave: checkpoint summary, aggregate
// fatigue indicators, CLI/MCP/API additive surfaces and read-only behavior.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import {
  answerApproval, approvalCheckpointSummary, describeApprovalTarget,
  prepareApproval,
} from '../src/core/approvals.mjs';
import {
  approvalTelemetry, summarizeApprovalTelemetry,
} from '../src/core/approval-telemetry.mjs';
import { createApiQueries } from '../src/api/queries/index.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO,
} from './helpers.mjs';

function makeApprovedFixture(ctx, dir, { actor, comment }) {
  const spec = prepareSpecification(ctx, {
    originalRequest: 'approval wave fixture', title: 'Approval wave spec',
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
  const answered = answerApproval(ctx, {
    id: prepared.approval.id, answer: 'approve', expectedRevision: 0,
    expectedTargetDigest: target.digest, actor, comment,
  });
  return { spec: spec.artifact, approval: answered, target };
}

test('approvalCheckpointSummary exposes owner, evidence and honest confidence absence', () => {
  const pending = approvalCheckpointSummary({
    schemaVersion: 1, id: 'a'.repeat(64), status: 'pending', revision: 0,
    target: { kind: 'artifact', artifactKind: 'spec', id: '1'.repeat(64),
      digest: 'a'.repeat(64) },
    scope: { paths: ['src/x'], effects: ['permit-next-harness-gate-for-bound-content'] },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    history: [{ at: '2026-01-01T00:00:00.000Z', event: 'created' }],
  }, { nowMs: Date.parse('2026-01-01T00:00:10.000Z') });
  assert.equal(pending.owner.actor, null);
  assert.equal(pending.owner.declared, false);
  assert.equal(pending.owner.authenticated, false);
  assert.equal(pending.owner.basis, 'unassigned');
  assert.equal(pending.evidence.digestBound, true);
  assert.equal(pending.evidence.target.kind, 'artifact');
  assert.deepEqual(pending.evidence.scope.paths, ['src/x']);
  assert.equal(pending.confidence.recorded, false);
  assert.equal(pending.confidence.level, null);
  assert.match(pending.confidence.note, /no confidence field/);
  assert.equal(pending.decision.firstResponseMs, null);
  assert.equal(pending.decision.pendingAgeMs, 10000);

  const answered = approvalCheckpointSummary({
    id: 'b'.repeat(64), status: 'approved', revision: 1,
    target: { kind: 'task', id: '2'.repeat(64), digest: 'b'.repeat(64) },
    scope: { paths: [], effects: [] },
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:02.000Z',
    history: [
      { at: '2026-01-01T00:00:00.000Z', event: 'created' },
      { at: '2026-01-01T00:00:02.000Z', event: 'answered',
        actor: 'owner-ana', answer: 'approve' },
    ],
  });
  assert.equal(answered.owner.actor, 'owner-ana');
  assert.equal(answered.owner.declared, true);
  assert.equal(answered.owner.basis, 'last-answered-actor');
  assert.equal(answered.decision.firstResponseMs, 2000);
  // Total on null/invalid input: never throws or fabricates fields.
  const empty = approvalCheckpointSummary(null);
  assert.equal(empty.id, null);
  assert.equal(empty.evidence.target, null);
  assert.equal(empty.confidence.recorded, false);
});

test('summarizeApprovalTelemetry adds aggregate fatigue indicators only', () => {
  const approvals = [
    {
      status: 'approved', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:01.000Z',
      target: { kind: 'artifact', artifactKind: 'spec' },
      actor: 'SECRET-ACTOR', comment: 'SECRET-COMMENT',
      history: [
        { at: '2026-01-01T00:00:00.000Z', event: 'created' },
        { at: '2026-01-01T00:00:01.000Z', event: 'answered',
          answer: 'approve', actor: 'SECRET-ACTOR', comment: 'SECRET-COMMENT' },
      ],
    },
    {
      status: 'declined', createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      target: { kind: 'task' },
      history: [
        { at: '2026-01-01T00:00:00.000Z', event: 'created' },
        { at: '2026-01-02T00:00:00.000Z', event: 'answered',
          answer: 'decline' },
        { at: '2026-01-02T00:00:00.000Z', event: 'answered',
          answer: 'decline' },
      ],
    },
    {
      status: 'pending', createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      target: { kind: 'plan' },
      history: [{ at: '2026-01-02T00:00:00.000Z', event: 'created' }],
    },
  ];
  const report = summarizeApprovalTelemetry(approvals, {
    nowMs: Date.parse('2026-01-02T00:00:10.000Z'), malformed: 1,
  });
  assert.equal(report.fatigue.scope, 'aggregate-workload-only');
  assert.equal(report.fatigue.pendingBacklog, 1);
  assert.equal(report.fatigue.reAnswers, 1);
  assert.equal(report.fatigue.reAnswerRatio, 0.333333);
  assert.deepEqual(report.fatigue.observedWindow, {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-01-02T00:00:00.000Z',
    spanMs: 86400000,
    spanDays: 1,
  });
  assert.equal(report.fatigue.approvalsPerDay, 3);
  assert.equal(report.fatigue.decisionsPerDay, 3);
  assert.deepEqual(report.fatigue.peakDayDecisions,
    { date: '2026-01-02', decisions: 2 });
  assert.match(report.fatigue.interpretation, /not.*per-person|no per-person/);
  assert.equal(report.latencyMs.pendingMax, 10000);
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('SECRET-ACTOR'), false);
  assert.equal(serialized.includes('SECRET-COMMENT'), false);
});

test('API approvals list carries aggregate telemetry additively without actors', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { approval } = makeApprovedFixture(ctx, dir, {
      actor: 'SECRET-ACTOR-NAME', comment: 'SECRET-COMMENT-TEXT',
    });
    const response = createApiQueries(ctx).approvals({ limit: 200, offset: 0 });
    assert.ok(response.telemetry);
    assert.equal(response.telemetry.privacy.aggregateOnly, true);
    assert.equal(response.telemetry.privacy.identitiesIncluded, false);
    assert.equal(response.telemetry.volume.total, 1);
    assert.equal(response.telemetry.volume.byStatus.approved, 1);
    assert.equal(response.telemetry.fatigue.pendingBacklog, 0);
    const row = response.approvals.find((x) => x.id === approval.id);
    assert.ok(row);
    // Existing list row whitelist stays intact.
    assert.deepEqual(Object.keys(row).sort(), [
      'answers', 'answersCount', 'createdAt', 'id', 'revision',
      'specId', 'status', 'target', 'updatedAt',
    ]);
    const text = JSON.stringify(response);
    assert.equal(text.includes('SECRET-ACTOR-NAME'), false);
    assert.equal(text.includes('SECRET-COMMENT-TEXT'), false);
  } finally { cleanup(dir); }
});

test('CLI approval show adds checkpoint and read-only summary over approvalTelemetry', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { approval } = makeApprovedFixture(ctx, dir, {
      actor: 'SECRET-ACTOR-NAME', comment: 'SECRET-COMMENT-TEXT',
    });
    const file = path.join(dir, '.scopegrain/decisions/approvals',
      `${approval.id}.json`);
    const before = fs.readFileSync(file);

    const showIo = fakeIO();
    assert.equal(await run(['approval', 'show', approval.id,
      '--project', dir], showIo), 0);
    const shown = JSON.parse(showIo.out.stdout.at(-1));
    assert.equal(shown.status, 'approved');
    assert.equal(shown.checkpoint.owner.actor, 'SECRET-ACTOR-NAME');
    assert.equal(shown.checkpoint.owner.authenticated, false);
    assert.equal(shown.checkpoint.confidence.recorded, false);
    assert.equal(shown.checkpoint.decision.firstResponseMs !== null, true);

    const summaryIo = fakeIO();
    assert.equal(await run(['approval', 'show', 'summary',
      '--project', dir], summaryIo), 0);
    const summary = JSON.parse(summaryIo.out.stdout.at(-1));
    assert.equal(summary.schemaVersion, 1);
    assert.equal(summary.volume.total, 1);
    assert.equal(summary.privacy.aggregateOnly, true);
    assert.ok(summary.fatigue);
    assert.equal(JSON.stringify(summary).includes('SECRET-ACTOR-NAME'), false);
    assert.equal(JSON.stringify(summary).includes('SECRET-COMMENT-TEXT'), false);
    assert.deepEqual(fs.readFileSync(file), before);

    const badIo = fakeIO();
    assert.equal(await run(['approval', 'show', 'not-a-digest',
      '--project', dir], badIo), 1);
    assert.equal(JSON.parse(badIo.out.stderr.at(-1)).error.code,
      'APPROVAL_INVALID');
  } finally { cleanup(dir); }
});

test('MCP approval_get exposes checkpoint and telemetry:true read-only', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { approval } = makeApprovedFixture(ctx, dir, {
      actor: 'SECRET-ACTOR-NAME', comment: 'SECRET-COMMENT-TEXT',
    });
    const { z } = await import('zod');
    const { createMCPTools } = await import('../src/mcp/server.mjs');
    const tools = createMCPTools(ctx, z);
    assert.equal(tools.length, 79);
    const get = tools.find((t) => t.name === 'scopegrain_approval_get');
    assert.ok(get);
    const recordResult = await get.handler({ id: approval.id });
    const record = JSON.parse(recordResult.content[0].text);
    assert.equal(record.status, 'approved');
    assert.equal(record.checkpoint.owner.actor, 'SECRET-ACTOR-NAME');
    assert.equal(record.checkpoint.confidence.recorded, false);

    const telemetryResult = await get.handler({ telemetry: true });
    const telemetry = JSON.parse(telemetryResult.content[0].text);
    assert.equal(telemetry.volume.total, 1);
    assert.equal(telemetry.privacy.aggregateOnly, true);
    assert.equal(JSON.stringify(telemetry).includes('SECRET-ACTOR-NAME'), false);
    assert.equal(JSON.stringify(telemetry).includes('SECRET-COMMENT-TEXT'), false);

    const missing = await get.handler({});
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /APPROVAL_INVALID/);
    const ownedTelemetry = await get.handler({ telemetry: true, owned: true });
    assert.equal(ownedTelemetry.isError, true);
    assert.match(ownedTelemetry.content[0].text, /INVALID_ARGS/);

    // Direct core telemetry stays read-only and aggregate.
    const direct = approvalTelemetry(ctx,
      { nowMs: Date.parse('2026-12-31T00:00:00Z') });
    assert.equal(direct.volume.total, 1);
  } finally { cleanup(dir); }
});
