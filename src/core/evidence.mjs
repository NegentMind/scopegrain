// SPDX-License-Identifier: Apache-2.0
// Evidence payloads are attestations supplied by the operator or agent.
// They record declared commands, results and reviewer contexts; they are not
// authenticated identity nor proof that checks actually ran.
import { err } from './errors.mjs';
import { toCanonicalRelative } from './paths.mjs';
import { loadPolicy } from './policy.mjs';
import { validateSpecificationItemId } from './specification-data.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/;
const COMMAND_ID_RE = /^vc[0-9a-f]{12}$/;
const VERIFY_RUN_REF_KEYS = new Set([
  'runId', 'commandId', 'operationId', 'eventId', 'sourceHash',
]);

const VERIFICATION_KEYS = new Set(
  ['schemaVersion', 'checks', 'coverage', 'outcomeEvidenceId']);
const CHECK_KEYS = new Set(
  ['command', 'cwd', 'status', 'evidence', 'verifyRun']);
const COVERAGE_KEYS = new Set(
  ['requirementId', 'scenarioId', 'checkIndexes']);
const REVIEW_KEYS = new Set([
  'schemaVersion', 'mode', 'reviewer', 'authorContext', 'reviewerContext',
  'authorContextId', 'reviewerContextId', 'verdict', 'owner', 'reference',
  'reason',
]);

function nonEmpty(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw err('INVALID_EVIDENCE', `${label} must be a non-empty string`);
  }
  return value;
}

function checkKeys(obj, allowed, label) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw err('INVALID_EVIDENCE', `${label} must be an object`);
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw err('INVALID_EVIDENCE', `${label} contains unknown key '${key}'`);
    }
  }
}

// Pure shape contract for a check -> verify-run binding. Resolution of the
// journal event and artifact stays in verify-runs.mjs; evidence.mjs remains
// free of storage and journal I/O.
export function validateVerifyRunRef(value, label = 'verifyRun') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_EVIDENCE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!VERIFY_RUN_REF_KEYS.has(key)) {
      throw err('INVALID_EVIDENCE', `${label} contains unknown key '${key}'`);
    }
  }
  for (const key of VERIFY_RUN_REF_KEYS) {
    if (!Object.hasOwn(value, key)) {
      throw err('INVALID_EVIDENCE', `${label} is missing '${key}'`);
    }
  }
  if (!UUID_RE.test(value.runId) || !UUID_RE.test(value.operationId)
      || !UUID_RE.test(value.eventId) || !COMMAND_ID_RE.test(value.commandId)
      || !HASH_RE.test(value.sourceHash)) {
    throw err('INVALID_EVIDENCE', `${label} has invalid fields`);
  }
  return {
    runId: value.runId.toLowerCase(), commandId: value.commandId,
    operationId: value.operationId.toLowerCase(),
    eventId: value.eventId.toLowerCase(), sourceHash: value.sourceHash,
  };
}

export function validateVerification(verification) {
  const acceptance = loadPolicy().acceptance;
  checkKeys(verification, VERIFICATION_KEYS, 'verification');
  const schemaVersion = verification.schemaVersion ?? 1;
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    throw err('INVALID_EVIDENCE',
      'verification.schemaVersion must be 1 or 2 when present');
  }
  const checks = verification.checks;
  if (!Array.isArray(checks) || checks.length === 0) {
    throw err('INVALID_EVIDENCE', 'verification.checks must be a non-empty array');
  }
  // Recordable ≠ acceptable: a failed check must be recordable honestly
  // (forcing 'pass' would push agents toward false attestations), while
  // acceptance keeps requiring verificationStatuses.
  const recordable = acceptance.recordableVerificationStatuses
    ?? acceptance.verificationStatuses;
  const seenRunIds = new Set();
  const out = /** @type {any} */ ({
    ...(verification.schemaVersion !== undefined ? { schemaVersion } : {}),
    checks: Array.from(checks, (c, i) => {
      checkKeys(c, CHECK_KEYS, `verification.checks[${i}]`);
      for (const key of ['command', 'cwd', 'status', 'evidence']) {
        if (!(key in c)) {
          throw err('INVALID_EVIDENCE',
            `verification.checks[${i}] is missing '${key}'`);
        }
      }
      nonEmpty(c.command, `checks[${i}].command`);
      nonEmpty(c.evidence, `checks[${i}].evidence`);
      if (!recordable.includes(c.status)) {
        throw err('INVALID_EVIDENCE',
          `checks[${i}].status must be one of: ${recordable.join(', ')}`);
      }
      if (schemaVersion === 2 && c.verifyRun === undefined) {
        throw err('INVALID_EVIDENCE',
          `verification.checks[${i}].verifyRun is required by schemaVersion 2`);
      }
      if (schemaVersion === 1 && c.verifyRun !== undefined) {
        throw err('INVALID_EVIDENCE',
          `verification.checks[${i}].verifyRun requires verification.schemaVersion 2`);
      }
      // A working directory of '.' means the project root.
      const cwd = c.cwd === '.' ? '.' : toCanonicalRelative(c.cwd, `checks[${i}].cwd`);
      const verifyRun = c.verifyRun === undefined ? undefined
        : validateVerifyRunRef(
          c.verifyRun, `verification.checks[${i}].verifyRun`);
      if (verifyRun !== undefined) {
        if (seenRunIds.has(verifyRun.runId)) {
          throw err('INVALID_EVIDENCE',
            `verification.checks[${i}].verifyRun reuses run ${verifyRun.runId}`);
        }
        seenRunIds.add(verifyRun.runId);
      }
      return {
        command: c.command, cwd, status: c.status, evidence: c.evidence,
        ...(verifyRun !== undefined ? { verifyRun } : {}),
      };
    }),
  });
  // Optional coverage: exactly {requirementId,scenarioId,checkIndexes}
  // entries, casefold-unique pairs, indexes bounded by checks.length.
  if (verification.coverage !== undefined) {
    if (!Array.isArray(verification.coverage)) {
      throw err('INVALID_EVIDENCE', 'verification.coverage must be an array');
    }
    const seen = new Set();
    const cov = [];
    for (const [i, c] of verification.coverage.entries()) {
      checkKeys(c, COVERAGE_KEYS, `verification.coverage[${i}]`);
      for (const key of COVERAGE_KEYS) {
        if (!(key in c)) {
          throw err('INVALID_EVIDENCE',
            `verification.coverage[${i}] is missing '${key}'`);
        }
      }
      let rid;
      let sid;
      try {
        rid = validateSpecificationItemId(c.requirementId,
          `coverage[${i}].requirementId`);
        sid = validateSpecificationItemId(c.scenarioId,
          `coverage[${i}].scenarioId`);
      } catch (e) {
        throw err('INVALID_EVIDENCE', `coverage[${i}]: ${e.message}`);
      }
      const idx = c.checkIndexes;
      if (!Array.isArray(idx) || idx.length === 0) {
        throw err('INVALID_EVIDENCE',
          `coverage[${i}].checkIndexes must be a non-empty array`);
      }
      for (const [j, n] of idx.entries()) {
        if (!Number.isSafeInteger(n) || n < 0 || n >= checks.length) {
          throw err('INVALID_EVIDENCE',
            `coverage[${i}].checkIndexes[${j}] out of range`);
        }
      }
      const k = `${rid.toLowerCase()}/${sid.toLowerCase()}`;
      if (seen.has(k)) {
        throw err('INVALID_EVIDENCE',
          `coverage pair ${rid}/${sid} duplicated`);
      }
      seen.add(k);
      cov.push({ requirementId: rid, scenarioId: sid,
        checkIndexes: [...idx] });
    }
    out.coverage = cov;
  }
  if (verification.outcomeEvidenceId !== undefined) {
    if (typeof verification.outcomeEvidenceId !== 'string'
        || !UUID_RE.test(verification.outcomeEvidenceId)) {
      throw err('INVALID_EVIDENCE',
        'verification.outcomeEvidenceId must be a UUID string');
    }
    out.outcomeEvidenceId = verification.outcomeEvidenceId;
  }
  return out;
}

export function validateReview(review, task) {
  const acceptance = loadPolicy().acceptance;
  checkKeys(review, REVIEW_KEYS, 'review');
  const schemaVersion = review.schemaVersion ?? 1;
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    throw err('INVALID_EVIDENCE',
      'review.schemaVersion must be 1 or 2 when present');
  }
  const hasContextIds = review.authorContextId !== undefined
    || review.reviewerContextId !== undefined;
  if (schemaVersion === 1 && hasContextIds) {
    throw err('INVALID_EVIDENCE',
      'review context ids require review.schemaVersion 2');
  }
  const verdicts = acceptance.recordableReviewVerdicts
    ?? [acceptance.reviewVerdict];
  if (!verdicts.includes(review.verdict)) {
    throw err('INVALID_EVIDENCE',
      `review.verdict must be one of: ${verdicts.join(', ')}`);
  }
  if (review.mode === 'fresh') {
    for (const key of ['reviewer', 'authorContext', 'reviewerContext']) {
      nonEmpty(review[key], `review.${key}`);
    }
    if (review.authorContext !== task.authorContext) {
      throw err('INVALID_EVIDENCE',
        'review.authorContext does not match the stored task author');
    }
    if (acceptance.freshContextsMustDiffer
        && review.reviewerContext === review.authorContext) {
      throw err('INVALID_EVIDENCE',
        'reviewerContext must differ from authorContext for a fresh review');
    }
    if (schemaVersion === 2) {
      for (const key of ['authorContextId', 'reviewerContextId']) {
        if (typeof review[key] !== 'string' || !UUID_RE.test(review[key])) {
          throw err('INVALID_EVIDENCE',
            `review.${key} must be a UUID string in schemaVersion 2`);
        }
      }
      if (acceptance.freshContextsMustDiffer
          && review.reviewerContextId.toLowerCase()
            === review.authorContextId.toLowerCase()) {
        throw err('INVALID_EVIDENCE',
          'reviewerContextId must differ from authorContextId for a fresh review');
      }
    }
    return {
      ...(review.schemaVersion !== undefined ? { schemaVersion } : {}),
      mode: 'fresh',
      reviewer: review.reviewer,
      authorContext: review.authorContext,
      reviewerContext: review.reviewerContext,
      ...(schemaVersion === 2 ? {
        authorContextId: review.authorContextId.toLowerCase(),
        reviewerContextId: review.reviewerContextId.toLowerCase(),
      } : {}),
      verdict: review.verdict,
    };
  }
  if (review.mode === 'waived') {
    if (review.schemaVersion !== undefined || hasContextIds) {
      throw err('INVALID_EVIDENCE',
        'waived review must not carry fresh-context schema or ids');
    }
    for (const key of acceptance.waiverRequiredFields) {
      nonEmpty(review[key], `review.${key}`);
    }
    return {
      mode: 'waived',
      owner: review.owner,
      reference: review.reference,
      reason: review.reason,
      verdict: review.verdict,
    };
  }
  throw err('INVALID_EVIDENCE',
    `review.mode must be 'fresh' or 'waived', got: ${String(review.mode)}`);
}
