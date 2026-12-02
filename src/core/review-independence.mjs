// SPDX-License-Identifier: Apache-2.0
// Machine-checkable review-context independence. SchemaVersion-2 fresh
// review evidence carries session identifiers in addition to the legacy
// human-readable context labels. The identifiers are declarations resolved
// against registered session records; they are not authenticated identity.
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readFileLimited,
} from './fsx.mjs';
import { resolveInside } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { validateSessionShape } from './sessions.mjs';

function readRegisteredSession(ctx, id) {
  const rel = `${ctx.config.paths.state}/sessions/${id.toLowerCase()}.json`;
  const abs = resolveInside(ctx.projectRoot, rel, 'review context session');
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
export function inspectReviewIndependence(ctx, task, review) {
  if (!review || typeof review !== 'object') {
    return { state: 'absent', ok: false, code: 'REVIEW_ABSENT',
      detail: 'task carries no review evidence' };
  }
  if (review.mode === 'waived') {
    return { state: 'waived', ok: true, code: 'REVIEW_WAIVED',
      detail: 'independence explicitly waived by owner evidence' };
  }
  if (review.mode !== 'fresh') {
    return { state: 'invalid', ok: false, code: 'REVIEW_MODE_INVALID',
      detail: 'review mode is not fresh or waived' };
  }
  if (review.schemaVersion !== 2) {
    const sameContext = review.reviewerContext === review.authorContext;
    return {
      state: sameContext ? 'same-context-declared' : 'legacy-declared',
      ok: !sameContext,
      code: sameContext ? 'REVIEW_SAME_CONTEXT' : 'REVIEW_CONTEXTS_UNREGISTERED',
      detail: sameContext
        ? 'legacy labels declare same-context review'
        : 'legacy labels differ but no registered context ids are recorded',
    };
  }
  try {
    validateRegisteredReviewContexts(ctx, task, review);
    return { state: 'separate-registered', ok: true,
      code: 'REVIEW_CONTEXTS_REGISTERED',
      detail: 'author and reviewer context ids resolve to distinct registered sessions' };
  } catch (e) {
    return { state: 'invalid', ok: false, code: e.code ?? 'INVALID_EVIDENCE',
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
  return {
    authorContext: {
      id: author.id.toLowerCase(), taskId: author.taskId.toLowerCase(),
      journaledOwnership: lstatOrNull(path.join(
        ctx.projectRoot, ...`${ctx.config.paths.state}/session-ownership/${author.id.toLowerCase()}.json`.split('/'))) !== null,
    },
    reviewerContext: {
      id: reviewer.id.toLowerCase(), taskId: reviewer.taskId.toLowerCase(),
      journaledOwnership: lstatOrNull(path.join(
        ctx.projectRoot, ...`${ctx.config.paths.state}/session-ownership/${reviewer.id.toLowerCase()}.json`.split('/'))) !== null,
    },
  };
}
