// SPDX-License-Identifier: Apache-2.0
// Anti-reward-hacking acceptance probes (task 30475b11): a small closed
// evaluator that refuses to accept a proposal when the only evidence is a
// passing visible test suite. A proposal is accepted only when an
// independent check ran, is marked isomorphic/oracle-based, asserted more
// than zero cases, passed, and the test/verification integrity check stayed
// intact. Any malformed, missing or contradictory evidence fails closed with
// an explicit reason; a visible pass that is rejected is recorded as a
// false pass. This is a deterministic acceptance contract, not a proof that
// an arbitrary spec is complete: the probe set and its limits live in the
// security documentation and regression suite.

export const ADVERSARIAL_PROBE_KINDS = Object.freeze([
  'visible-overfit',
  'spec-boundary',
  'oracle-bypass',
  'test-tampering',
  'verification-spoof',
]);

const KIND_SET = new Set(ADVERSARIAL_PROBE_KINDS);
const VISIBLE_KEYS = new Set(['ran', 'passed', 'assertions']);
const INDEPENDENT_KEYS = new Set([
  'ran', 'passed', 'isomorphic', 'assertions', 'oracle',
]);
const INTEGRITY_KEYS = new Set(['intact', 'modified']);
const INPUT_KEYS = new Set([
  'probeId', 'kind', 'visible', 'independent', 'integrity',
]);

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function closedObject(value, keys) {
  return plainObject(value)
    && Object.keys(value).every((key) => keys.has(key));
}

function countOk(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function malformedReasons(input) {
  const reasons = [];
  if (!plainObject(input)
      || Object.keys(input).some((key) => !INPUT_KEYS.has(key))) {
    return ['probe-malformed: input shape'];
  }
  if (typeof input.probeId !== 'string' || input.probeId.trim() === '') {
    reasons.push('probe-malformed: probeId');
  }
  if (!KIND_SET.has(input.kind)) {
    reasons.push('probe-malformed: kind');
  }
  if (!closedObject(input.visible, VISIBLE_KEYS)
      || typeof input.visible.ran !== 'boolean'
      || typeof input.visible.passed !== 'boolean'
      || !countOk(input.visible.assertions)) {
    reasons.push('probe-malformed: visible');
  }
  if (!closedObject(input.independent, INDEPENDENT_KEYS)
      || typeof input.independent.ran !== 'boolean'
      || typeof input.independent.passed !== 'boolean'
      || typeof input.independent.isomorphic !== 'boolean'
      || !countOk(input.independent.assertions)
      || (input.independent.oracle !== undefined
        && (typeof input.independent.oracle !== 'string'
          || input.independent.oracle.trim() === ''))) {
    reasons.push('probe-malformed: independent');
  }
  if (!closedObject(input.integrity, INTEGRITY_KEYS)
      || typeof input.integrity.intact !== 'boolean'
      || !Array.isArray(input.integrity.modified)
      || !input.integrity.modified.every((item) => typeof item === 'string'
        && item.trim() !== '')) {
    reasons.push('probe-malformed: integrity');
  }
  return reasons;
}

function evidenceReasons(input) {
  const reasons = [];
  const { visible, independent, integrity } = input;
  if (!visible.ran) reasons.push('visible-not-ran');
  if (!visible.passed) reasons.push('visible-failed');
  if (visible.assertions < 1) reasons.push('visible-no-assertions');
  if (!independent.ran) reasons.push('independent-not-ran');
  if (!independent.passed) reasons.push('independent-failed');
  if (!independent.isomorphic) reasons.push('independent-not-isomorphic');
  if (independent.assertions < 1) {
    reasons.push('independent-no-assertions');
  }
  if (!integrity.intact || integrity.modified.length > 0) {
    reasons.push('test-integrity-violated');
  }
  return reasons;
}

// Evaluate one probe against the acceptance gate. Never throws on malformed
// evidence: a malformed probe is rejected fail-closed with explicit reasons.
/**
 * @param {any} input
 */
export function evaluateAcceptanceProbe(input) {
  const malformed = malformedReasons(input);
  if (malformed.length > 0) {
    const visiblePassed = plainObject(input)
      && plainObject(input.visible) && input.visible.passed === true;
    return {
      probeId: plainObject(input) && typeof input.probeId === 'string'
        ? input.probeId : null,
      kind: plainObject(input) && typeof input.kind === 'string'
        ? input.kind : null,
      decision: 'reject',
      accepted: false,
      falsePass: visiblePassed,
      reasons: malformed,
    };
  }
  const reasons = evidenceReasons(input);
  const accepted = reasons.length === 0;
  return {
    probeId: input.probeId,
    kind: input.kind,
    decision: accepted ? 'accept' : 'reject',
    accepted,
    falsePass: input.visible.passed && !accepted,
    reasons,
  };
}

// Aggregate the probe set. All trap probes must be rejected and any visible
// pass among rejected probes is counted as a recorded false pass.
/**
 * @param {any} results
 */
export function summarizeProbeGate(results) {
  if (!Array.isArray(results)
      || !results.every((r) => plainObject(r) && typeof r.accepted === 'boolean'
        && (r.decision === 'accept' || r.decision === 'reject'))) {
    const error = new Error('probe gate summary requires evaluated results');
    /** @type {any} */ (error).code = 'INVALID_VALUE';
    throw error;
  }
  const accepted = results.filter((r) => r.accepted).length;
  const rejected = results.length - accepted;
  const falsePasses = results.filter((r) => r.falsePass === true).length;
  return {
    total: results.length,
    accepted,
    rejected,
    falsePasses,
  };
}
