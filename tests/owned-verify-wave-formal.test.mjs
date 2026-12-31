// SPDX-License-Identifier: Apache-2.0
// Wave task e761a4fb/0517d601: formal-route ACCEPT/CLOSE and the methodology
// ACCEPT gate require schemaVersion 2 verification with verifyRun bindings.
// Legacy schemaVersion 1 evidence is refused; the only safe backfill is a
// newly executed verify run plus schemaVersion 2 evidence (never a
// synthesized binding).
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMethodology } from '../src/core/methodology.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { getTask } from '../src/core/tasks.mjs';
import {
  FORMAL_VERIFICATION_SCHEMA_2_REQUIRED,
  assertFormalVerificationBound,
} from '../src/core/evidence.mjs';
import {
  formalFixture, formalVerification, fresh, outcome, seedState, verification,
  waiver,
} from './methodology-fixtures.mjs';
import { cleanup } from './helpers.mjs';

test('formal ACCEPT/CLOSE gates reject legacy schemaVersion 1 verification', () => {
  const f = formalFixture();
  try {
    const legacy = verification();
    f.task = seedState(f, f.task, 'REVIEW', legacy);
    const check = checkMethodology(f.ctx, {
      taskId: f.task.id, to: 'ACCEPT',
    });
    assert.equal(check.allowed, false);
    const issue = check.issues.find((i) => i.code === 'INVALID_EVIDENCE'
      && /verification/.test(i.message));
    assert.ok(issue, JSON.stringify(check.issues));
    assert.match(issue.message, /schemaVersion 2/);
    assert.match(issue.message, /verifyRun/);
    assert.match(issue.message, /backfill/);

    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'ACCEPT', expectedRevision: f.task.revision,
      verification: legacy, review: waiver(),
    }), (e) => e.code === 'INVALID_EVIDENCE'
      && /schemaVersion 2/.test(e.message)
      && /verifyRun/.test(e.message)
      && /never synthesize a binding/.test(e.message));
    assert.equal(getTask(f.ctx, f.task.id).state, 'REVIEW');

    // CLOSE revalidates the formal evidence floor even if a stored ACCEPT
    // record was seeded with legacy evidence.
    const accepted = seedState(f, { ...f.task }, 'ACCEPT', legacy);
    assert.throws(() => transitionTask(f.ctx, {
      id: accepted.id, to: 'CLOSE', expectedRevision: accepted.revision,
    }), (e) => e.code === 'INVALID_EVIDENCE'
      && /schemaVersion 2/.test(e.message));
    assert.equal(getTask(f.ctx, accepted.id).state, 'ACCEPT');
  } finally { cleanup(f.dir); }
});

test('formal ACCEPT and CLOSE accept real committed verify-run schemaVersion 2 evidence', () => {
  const f = formalFixture();
  try {
    f.task = seedState(f, f.task, 'REVIEW', formalVerification(f));
    assert.equal(f.task.verification.schemaVersion, 2);
    const report = outcome(f, getTask(f.ctx, f.task.id));
    const accepted = transitionTask(f.ctx, {
      id: f.task.id, to: 'ACCEPT', expectedRevision: f.task.revision,
      verification: {
        ...f.task.verification, outcomeEvidenceId: report.artifact.id,
      },
      review: fresh(f.task),
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.verification.schemaVersion, 2);
    assert.ok(accepted.verification.checks[0].verifyRun.operationId);
    const closed = transitionTask(f.ctx, {
      id: f.task.id, to: 'CLOSE', expectedRevision: accepted.revision,
    });
    assert.equal(closed.state, 'CLOSE');
  } finally { cleanup(f.dir); }
});

test('schema floor helper keeps light/manual legacy readable and states the backfill', () => {
  assert.doesNotThrow(() => assertFormalVerificationBound(
    { schemaVersion: 2, checks: [] }));
  for (const legacy of [undefined, null, { checks: [] },
    { schemaVersion: 1, checks: [] }]) {
    assert.throws(() => assertFormalVerificationBound(legacy),
      (e) => e.code === 'INVALID_EVIDENCE'
        && e.message === FORMAL_VERIFICATION_SCHEMA_2_REQUIRED);
  }
  assert.match(FORMAL_VERIFICATION_SCHEMA_2_REQUIRED, /new verify run/);
  assert.match(FORMAL_VERIFICATION_SCHEMA_2_REQUIRED, /never synthesize/);
});
