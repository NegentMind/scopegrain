// SPDX-License-Identifier: Apache-2.0
// Contract tests for schemaVersion-2 verification evidence: a check is
// machine-checkable only when it binds to the exact committed verify-run
// artifact produced by the supervised executor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  applyAddCommand, applyApproveCommand, runVerifyCommand,
} from '../src/core/verify-commands.mjs';
import { inspectVerifyRunBinding } from '../src/core/verify-runs.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { validateVerification } from '../src/core/evidence.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  bootstrappedMiniCtx, cleanup, writeFile,
} from './helpers.mjs';

function enrolledFixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'project', name: 'Project' }],
  });
  applyPlan(dir, [prepared.file]);
  return { dir, ctx, workspace: prepared.workspace };
}

async function executedOk(ctx, dir) {
  writeFile(dir, 'scripts/ok.mjs', "console.log('binding-ok');\n");
  const { record } = applyAddCommand(ctx, { command: 'node scripts/ok.mjs' });
  applyApproveCommand(ctx, record.id);
  return runVerifyCommand(ctx, record.id);
}

function makeTask(ctx) {
  return createTask(ctx, {
    title: 'Bind verification', contract: 'C', authorContext: 'author-label',
    scope: [],
  });
}

function move(ctx, id, to, extra = {}) {
  return transitionTask(ctx, {
    id, to, expectedRevision: getTask(ctx, id).revision, ...extra,
  });
}

function toReviewWith(ctx, task, verification, review = null) {
  move(ctx, task.id, 'ACT');
  move(ctx, task.id, 'VERIFY');
  move(ctx, task.id, 'EVALUATE');
  return move(ctx, task.id, 'REVIEW', {
    verification,
    ...(review ? { review } : {}),
  });
}

function boundVerification(run, overrides = {}) {
  return {
    schemaVersion: 2,
    checks: [{
      command: run.command,
      cwd: run.cwd,
      status: 'pass',
      evidence: 'journaled verify-run artifact',
      verifyRun: run.runEvidence.reference,
      ...overrides,
    }],
  };
}

test('verify run journals immutable execution evidence in an enrolled workspace', async () => {
  const { dir, ctx } = enrolledFixture();
  try {
    const run = await executedOk(ctx, dir);
    assert.equal(run.runEvidence.state, 'journaled');
    assert.equal(run.runEvidence.journalState, 'confirmed');
    assert.ok(run.runEvidence.reference);
    const ref = run.runEvidence.reference;
    assert.equal(ref.commandId, run.id);
    const artifactRel = run.runEvidence.sourceRel;
    assert.ok(fs.existsSync(path.join(dir, ...artifactRel.split('/'))));
    const artifact = JSON.parse(fs.readFileSync(
      path.join(dir, ...artifactRel.split('/')), 'utf8'));
    assert.equal(artifact.id, ref.runId);
    assert.equal(artifact.result, 'pass');
    assert.equal(artifact.command, run.command);
    assert.equal(artifact.stdoutSha256.length, 64);
    assert.equal(Object.hasOwn(artifact, 'stdout'), false,
      'durable evidence commits output digests, not output content');

    const inspected = inspectVerifyRunBinding(ctx, {
      command: run.command, cwd: run.cwd, status: 'pass', verifyRun: ref,
    });
    assert.equal(inspected.state, 'bound');
    assert.equal(inspected.ok, true);
  } finally { cleanup(dir); }
});

test('schemaVersion 2 verification attaches and ACCEPTs only a matching journaled run', async () => {
  const { dir, ctx } = enrolledFixture();
  try {
    const run = await executedOk(ctx, dir);
    const task = makeTask(ctx);
    const verification = boundVerification(run);
    const review = {
      mode: 'waived', owner: 'owner', reference: 'waiver-1',
      reason: 'test waiver', verdict: 'approve',
    };
    const reviewed = toReviewWith(ctx, task, verification, review);
    assert.equal(reviewed.verification.schemaVersion, 2);
    const accepted = move(ctx, task.id, 'ACCEPT', {
      verification: reviewed.verification, review: reviewed.review,
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.verification.checks[0].verifyRun.runId,
      run.runEvidence.reference.runId);
    assert.equal(move(ctx, task.id, 'CLOSE').state, 'CLOSE');
  } finally { cleanup(dir); }
});

test('CLOSE re-resolves strict evidence and fails if the journal proof is adulterated or lost', async () => {
  const { dir, ctx } = enrolledFixture();
  try {
    const run = await executedOk(ctx, dir);
    const task = makeTask(ctx);
    const review = {
      mode: 'waived', owner: 'owner', reference: 'waiver-1',
      reason: 'test waiver', verdict: 'approve',
    };
    const reviewed = toReviewWith(ctx, task, boundVerification(run), review);
    move(ctx, task.id, 'ACCEPT', {
      verification: reviewed.verification, review: reviewed.review,
    });
    const snapshotPath = path.join(dir, '.scopegrain', 'state', 'journal',
      'snapshots', `${run.runEvidence.reference.sourceHash}.blob`);
    const snapshotBytes = fs.readFileSync(snapshotPath);
    fs.writeFileSync(snapshotPath, Buffer.concat([
      Buffer.from('tampered'), snapshotBytes.subarray(8)]));
    assert.throws(() => move(ctx, task.id, 'CLOSE'),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message.includes('JOURNAL_SNAPSHOT_MISMATCH'));
    fs.writeFileSync(snapshotPath, snapshotBytes);

    const opDir = path.join(dir, '.scopegrain', 'state', 'journal',
      'operations', run.runEvidence.reference.operationId);
    fs.rmSync(opDir, { recursive: true, force: true });
    assert.throws(() => move(ctx, task.id, 'CLOSE'),
      (e) => e.code === 'INVALID_EVIDENCE');
    assert.equal(getTask(ctx, task.id).state, 'ACCEPT');
  } finally { cleanup(dir); }
});

test('schemaVersion 2 rejects missing, forged, mismatched and reused-wrong bindings', async () => {
  const { dir, ctx } = enrolledFixture();
  try {
    const run = await executedOk(ctx, dir);
    const ref = run.runEvidence.reference;

    assert.throws(() => validateVerification({
      schemaVersion: 2,
      checks: [{ command: run.command, cwd: run.cwd, status: 'pass',
        evidence: 'missing ref' }],
    }), (e) => e.code === 'INVALID_EVIDENCE' && /verifyRun is required/.test(e.message));
    assert.throws(() => validateVerification({
      schemaVersion: 2,
      checks: [
        { command: run.command, cwd: run.cwd, status: 'pass',
          evidence: 'first', verifyRun: ref },
        { command: run.command, cwd: run.cwd, status: 'pass',
          evidence: 'reuse', verifyRun: ref },
      ],
    }), (e) => e.code === 'INVALID_EVIDENCE' && /reuses run/.test(e.message));

    const task = makeTask(ctx);
    move(ctx, task.id, 'ACT');
    move(ctx, task.id, 'VERIFY');
    move(ctx, task.id, 'EVALUATE');
    const tryAttach = (verification) => transitionTask(ctx, {
      id: task.id, to: 'REVIEW',
      expectedRevision: getTask(ctx, task.id).revision,
      verification,
    });

    const forgedHash = {
      ...ref,
      sourceHash: ref.sourceHash.startsWith('0')
        ? `1${ref.sourceHash.slice(1)}` : `0${ref.sourceHash.slice(1)}`,
    };
    assert.throws(() => tryAttach(boundVerification(
      run, { verifyRun: forgedHash })),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message.includes('VERIFY_RUN_HASH_MISMATCH'));

    assert.throws(() => tryAttach(boundVerification(
      run, { command: 'node scripts/other.mjs' })),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message.includes('VERIFY_RUN_BINDING_MISMATCH'));

    // Reuse of genuine evidence is not enough: the recorded check status
    // must equal the executor-derived artifact result, not the claimant's.
    assert.throws(() => tryAttach(boundVerification(
      run, { status: 'fail' })),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message.includes('VERIFY_RUN_BINDING_MISMATCH'));

    // Every failed attach leaves the task at EVALUATE with no evidence.
    const current = getTask(ctx, task.id);
    assert.equal(current.state, 'EVALUATE');
    assert.equal(current.verification, null);
  } finally { cleanup(dir); }
});

test('unenrolled runs are explicitly not journaled and cannot satisfy strict evidence', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const run = await executedOk(ctx, dir);
    assert.equal(run.runEvidence.state, 'not-journaled');
    assert.equal(run.runEvidence.reference, null);
    assert.equal(run.runEvidence.code, 'WORKSPACE_NOT_FOUND');

    const task = makeTask(ctx);
    move(ctx, task.id, 'ACT');
    move(ctx, task.id, 'VERIFY');
    move(ctx, task.id, 'EVALUATE');
    const fakeRef = {
      runId: crypto.randomUUID(), commandId: run.id,
      operationId: crypto.randomUUID(), eventId: crypto.randomUUID(),
      sourceHash: '0'.repeat(64),
    };
    assert.throws(() => transitionTask(ctx, {
      id: task.id, to: 'REVIEW',
      expectedRevision: getTask(ctx, task.id).revision,
      verification: boundVerification(run, { verifyRun: fakeRef }),
    }), (e) => e.code === 'INVALID_EVIDENCE');
  } finally { cleanup(dir); }
});

test('doctor distinguishes bound strict evidence from grandfathered unbound attestations', async () => {
  const { dir, ctx } = enrolledFixture();
  try {
    const run = await executedOk(ctx, dir);
    const strictTask = makeTask(ctx);
    toReviewWith(ctx, strictTask, boundVerification(run));
    let doctor = runDoctor(ctx);
    let check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, true);
    assert.equal(check.bound, 1);

    const legacyTask = createTask(ctx, {
      title: 'Legacy', contract: 'C', authorContext: 'author-label', scope: [],
    });
    move(ctx, legacyTask.id, 'ACT');
    move(ctx, legacyTask.id, 'VERIFY');
    move(ctx, legacyTask.id, 'EVALUATE');
    move(ctx, legacyTask.id, 'REVIEW', {
      verification: {
        checks: [{ command: run.command, cwd: run.cwd, status: 'pass',
          evidence: 'legacy attestation' }],
      },
      review: {
        mode: 'fresh', reviewer: 'reviewer-label',
        authorContext: 'author-label', reviewerContext: 'other-label',
        verdict: 'approve',
      },
    });
    doctor = runDoctor(ctx);
    check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.equal(check.legacyUnbound, 1);
    // Task 548 (path b): the legacy warning must explain itself in its own
    // detail/fix — declared evidence is grandfathered and expected in daily
    // operation, not a remediation order; the enrolled schemaVersion-2 path
    // is the strict/release posture, not the daily requirement.
    assert.match(check.detail, /expected in daily operation, non-blocking/);
    assert.match(check.fix, /grandfathered/);
    assert.match(check.fix, /daily operation/);
    assert.match(check.fix, /release/);
    const reviewCheck = doctor.checks.find(
      (c) => c.name === 'review-independence');
    assert.equal(reviewCheck.ok, false);
    assert.equal(reviewCheck.severity, 'warning');
    assert.match(reviewCheck.detail, /expected in daily operation, non-blocking/);
    assert.match(reviewCheck.fix, /grandfathered/);
    assert.match(reviewCheck.fix, /release/);

    // An explicit owner baseline accepts only exact legacy counts and keeps
    // the historical evidence untouched; a different count stays visible.
    const baseline = (legacyUnbound, legacyUnregistered) => JSON.stringify({
      schemaVersion: 1,
      accepted: [
        { name: 'verification-evidence', legacyUnbound,
          reason: 'audited legacy evidence', approvedBy: 'owner',
          approvedAt: '2026-12-28' },
        { name: 'review-independence', legacyUnregistered,
          reason: 'audited legacy reviews', approvedBy: 'owner',
          approvedAt: '2026-12-28' },
      ],
    });
    writeFile(dir, '.scopegrain/state/doctor-baseline.json',
      baseline(1, 1));
    doctor = runDoctor(ctx);
    assert.ok(!doctor.warnings.some((w) =>
      w.startsWith('verification-evidence:')
      || w.startsWith('review-independence:')));
    check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, true);
    assert.equal(check.baselineAccepted.approvedBy, 'owner');
    assert.match(check.detail, /legacy baseline accepted/);
    assert.equal(check.legacyUnbound, 1);
    const acceptedReview = doctor.checks.find(
      (c) => c.name === 'review-independence');
    assert.equal(acceptedReview.ok, true);
    assert.equal(acceptedReview.baselineAccepted.approvedBy, 'owner');

    writeFile(dir, '.scopegrain/state/doctor-baseline.json',
      baseline(2, 1));
    doctor = runDoctor(ctx);
    check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.ok(doctor.warnings.some((w) =>
      w.startsWith('verification-evidence:')));

    // Malformed JSON and disallowed check names fail closed: the legacy
    // warning stays visible, never silently accepted.
    writeFile(dir, '.scopegrain/state/doctor-baseline.json', '{not-json');
    doctor = runDoctor(ctx);
    check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, false);
    writeFile(dir, '.scopegrain/state/doctor-baseline.json', JSON.stringify({
      schemaVersion: 1,
      accepted: [{ name: 'rule-lint', reason: 'x', approvedBy: 'owner',
        approvedAt: '2026-12-28' }],
    }));
    doctor = runDoctor(ctx);
    check = doctor.checks.find((c) => c.name === 'verification-evidence');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
  } finally { cleanup(dir); }
});
