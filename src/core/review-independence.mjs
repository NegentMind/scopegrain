// SPDX-License-Identifier: Apache-2.0
// Machine-checkable review-context independence. SchemaVersion-2 fresh
// review evidence carries session identifiers in addition to the legacy
// human-readable context labels. The identifiers are declarations resolved
// against registered session records; they are not authenticated identity.
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited,
} from './fsx.mjs';
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { validateSessionShape } from './sessions.mjs';

function readRegisteredSession(ctx, id) {
  const rel = `${ctx.config.paths.state}/sessions/${id.toLowerCase()}.json`;
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'review context session');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_EVIDENCE',
      `review context session is not registered: ${id}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('INVALID_EVIDENCE',
      `review context session exceeds document limit: ${id}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8Strict(
      limited.content, 'SESSION_MALFORMED', rel));
  } catch (e) {
    throw err('INVALID_EVIDENCE',
      `review context session is malformed: ${id}: ${e.message}`);
  }
  try {
    const session = validateSessionShape(parsed, `review context session ${id}`);
    if (session.id.toLowerCase() !== id.toLowerCase()) {
      throw err('INVALID_EVIDENCE',
        `review context session id mismatch: ${id}`);
    }
    return session;
  } catch (e) {
    if (e && e.code === 'INVALID_EVIDENCE') throw e;
    throw err('INVALID_EVIDENCE',
      `review context session is malformed: ${id}: ${e.message}`);
  }
}

function same(a, b) {
  return typeof a === 'string' && typeof b === 'string'
    && a.toLowerCase() === b.toLowerCase();
}

// Returns a non-throwing classification for doctor/reporting. States:
// waived, legacy-declared, same-context-declared, invalid, or
// separate-registered. 'separate-registered' means distinct existing session
// records, and the author-side session belongs to the reviewed task.
// Identity honesty (task 288): every state carries an explicit attestation
// classification. `attestation: 'declared'` and `authenticated: false` are
// unconditional -- session resolution mechanically verifies record
// existence/distinctness/task binding, never who the human or agent behind
// a context label is. `mechanicallyVerified` names exactly what was proven;
// legacy label-only states prove nothing mechanically and stay readable as
// grandfathered declared attestations (doctor reports them as warnings).
const DECLARED = { attestation: 'declared', authenticated: false };
export function inspectReviewIndependence(ctx, task, review) {
  if (!review || typeof review !== 'object') {
    return { state: 'absent', ok: false, code: 'REVIEW_ABSENT',
      ...DECLARED, mechanicallyVerified: [],
      detail: 'task carries no review evidence' };
  }
  if (review.mode === 'waived') {
    return { state: 'waived', ok: true, code: 'REVIEW_WAIVED',
      ...DECLARED, mechanicallyVerified: [],
      detail: 'independence explicitly waived by owner evidence' };
  }
  if (review.mode !== 'fresh') {
    return { state: 'invalid', ok: false, code: 'REVIEW_MODE_INVALID',
      ...DECLARED, mechanicallyVerified: [],
      detail: 'review mode is not fresh or waived' };
  }
  if (review.schemaVersion !== 2) {
    const sameContext = review.reviewerContext === review.authorContext;
    return {
      state: sameContext ? 'same-context-declared' : 'legacy-declared',
      ok: !sameContext,
      code: sameContext ? 'REVIEW_SAME_CONTEXT' : 'REVIEW_CONTEXTS_UNREGISTERED',
      ...DECLARED, mechanicallyVerified: [],
      detail: sameContext
        ? 'legacy labels declare same-context review (declared attestation, not authenticated identity)'
        : 'legacy labels differ but no registered context ids are recorded (declared attestation, not authenticated identity)',
    };
  }
  try {
    validateRegisteredReviewContexts(ctx, task, review);
    return { state: 'separate-registered', ok: true,
      code: 'REVIEW_CONTEXTS_REGISTERED',
      ...DECLARED,
      mechanicallyVerified: [
        'author-reviewer-session-distinctness',
        'author-session-task-binding',
      ],
      detail: 'author and reviewer context ids resolve to distinct registered sessions (declared attestation, not authenticated identity)' };
  } catch (e) {
    return { state: 'invalid', ok: false, code: e.code ?? 'INVALID_EVIDENCE',
      ...DECLARED, mechanicallyVerified: [],
      detail: e.message };
  }
}

export function validateRegisteredReviewContexts(ctx, task, review) {
  if (!same(review.authorContext, task.authorContext)) {
    throw err('INVALID_EVIDENCE',
      'review.authorContext does not match the stored task author');
  }
  if (same(review.authorContextId, review.reviewerContextId)) {
    throw err('INVALID_EVIDENCE',
      'reviewerContextId must differ from authorContextId for a fresh review');
  }
  const author = readRegisteredSession(ctx, review.authorContextId);
  const reviewer = readRegisteredSession(ctx, review.reviewerContextId);
  if (!same(author.taskId, task.id)) {
    throw err('INVALID_EVIDENCE',
      'authorContextId session is not registered for the reviewed task');
  }
  // The reviewer session may belong to another task or even a review-only
  // task; requiring a taskId would falsely claim a host identity boundary.
  // Existence plus distinctness is the registered separation this contract
  // can machine-check honestly.
  // Resolved against registered session records; the context labels remain
  // declared attestations -- `sessionRegistered` proves the record exists,
  // never authenticated identity (task 288; federated identity is task 447).
  const resolved = (session) => ({
    id: session.id.toLowerCase(), taskId: session.taskId.toLowerCase(),
    sessionRegistered: true, attestation: 'declared', authenticated: false,
    journaledOwnership: lstatOrNull(resolveInside(
      resolveOperationalForContext(ctx).rootAbs,
      `${ctx.config.paths.state}/session-ownership/${session.id.toLowerCase()}.json`,
      'session ownership')) !== null,
  });
  return {
    authorContext: resolved(author),
    reviewerContext: resolved(reviewer),
  };
}
