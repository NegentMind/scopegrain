// SPDX-License-Identifier: Apache-2.0
// Evidence payloads are attestations supplied by the operator or agent.
// They record declared commands, results and reviewer contexts; they are not
// authenticated identity nor proof that checks actually ran.
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { decodeUtf8Strict } from './fsx.mjs';
import { toCanonicalRelative } from './paths.mjs';
import { loadLimits, loadPolicy } from './policy.mjs';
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
  'reason', 'identity',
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
    // Federated identity (task 447) is an optional recorded attestation: the
    // token was verified before recording (offline, against an injected
    // JWKS) and only normalized claims plus a digest are stored. The block
    // never turns the review into authenticated identity -- it stays an
    // attestation, and schemaVersion 1 legacy evidence keeps its shape.
    let identity;
    if (review.identity !== undefined) {
      if (schemaVersion !== 2) {
        throw err('INVALID_EVIDENCE',
          'review.identity requires review.schemaVersion 2');
      }
      identity = validateFederatedIdentityAttestation(review.identity);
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
      ...(identity !== undefined ? { identity } : {}),
      verdict: review.verdict,
    };
  }
  if (review.mode === 'waived') {
    if (review.schemaVersion !== undefined || hasContextIds) {
      throw err('INVALID_EVIDENCE',
        'waived review must not carry fresh-context schema or ids');
    }
    if (review.identity !== undefined) {
      throw err('INVALID_EVIDENCE',
        'waived review must not carry an identity attestation');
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

// ── Federated identity (task 447) ───────────────────────────────────────
// Scopegrain consumes identity from the client's IdP; it is never an IdP and
// never stores IdP credentials. Everything below is pure and offline: the
// OIDC discovery document and the JWKS are supplied by the host/operator
// (file, mounted secret or host adapter), never fetched here. A token that
// verifies proves a signature over caller-supplied keys -- not who the human
// behind the host session is -- so the recorded attestation stays an
// attestation, `authenticatesEvidence` stays false, and the local mode
// without an IdP is labelled `declared` instead of pretending authentication.

export const FEDERATED_IDENTITY_ROLES = Object.freeze([
  'author', 'reviewer', 'owner',
]);
// Closed algorithm table: asymmetric OIDC ID-token algorithms only. `none`
// and HMAC (HS*) are structurally absent -- a shared secret can never be
// mistaken for IdP-issued identity.
export const FEDERATED_IDENTITY_ALGORITHMS = Object.freeze([
  'RS256', 'ES256', 'EdDSA',
]);

const FEDERATION_MODES = Object.freeze(['local', 'oidc']);
const FEDERATION_MAX_TOKEN_BYTES = 65536;
const FEDERATION_MAX_KEYS = 100;
const FEDERATION_MAX_GROUPS = 200;
const FEDERATION_MAX_STRING = 2048;
const MAX_EPOCH_SECONDS = 253402300799; // 9999-12-31T23:59:59Z
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export const FEDERATED_IDENTITY_DEFAULTS = Object.freeze({
  mode: 'local',
  algorithms: FEDERATED_IDENTITY_ALGORITHMS,
  clockSkewSeconds: 60,
  groupsClaim: 'groups',
  groupRoleMapping: Object.freeze({
    author: Object.freeze([]), reviewer: Object.freeze([]),
    owner: Object.freeze([]),
  }),
});

function federationMalformed(message) {
  return err('POLICY_MALFORMED',
    `operation-limits.federatedIdentity: ${message}`);
}

function hasControlCharacter(value) {
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

// Group -> role mapping shared by policy loading, token verification and the
// recorded attestation. One group belongs to exactly one role: a group that
// maps to two roles would silently grant both, so it is a configuration
// error, never a widened privilege.
function normalizeGroupRoleMapping(value, label) {
  if (value === undefined) {
    return { author: [], reviewer: [], owner: [] };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw federationMalformed(`${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!FEDERATED_IDENTITY_ROLES.includes(key)) {
      throw federationMalformed(`${label} has unknown role '${key}'`);
    }
  }
  const owner = new Map();
  const out = {};
  for (const role of FEDERATED_IDENTITY_ROLES) {
    const list = value[role] ?? [];
    if (!Array.isArray(list)) {
      throw federationMalformed(`${label}.${role} must be an array of groups`);
    }
    const groups = [];
    for (const [i, group] of list.entries()) {
      if (typeof group !== 'string' || group === '' || group !== group.trim()
          || group.length > 256) {
        throw federationMalformed(
          `${label}.${role}[${i}] must be a non-empty group name without surrounding whitespace`);
      }
      if (groups.includes(group)) {
        throw federationMalformed(`${label}.${role} repeats group '${group}'`);
      }
      if (owner.has(group)) {
        throw federationMalformed(
          `${label} maps group '${group}' to both '${owner.get(group)}' and '${role}'`);
      }
      owner.set(group, role);
      groups.push(group);
    }
    out[role] = groups;
  }
  return out;
}

/**
 * Validate and normalize the `federatedIdentity` block of
 * policy/operation-limits.json. Absence yields the local default (no IdP,
 * empty role mapping); a present-but-invalid block fails closed with
 * POLICY_MALFORMED instead of silently falling back to a laxer reading.
 */
export function validateFederatedIdentityPolicy(value) {
  if (value === undefined) {
    return {
      mode: FEDERATED_IDENTITY_DEFAULTS.mode,
      algorithms: [...FEDERATED_IDENTITY_ALGORITHMS],
      clockSkewSeconds: FEDERATED_IDENTITY_DEFAULTS.clockSkewSeconds,
      groupsClaim: FEDERATED_IDENTITY_DEFAULTS.groupsClaim,
      groupRoleMapping: { author: [], reviewer: [], owner: [] },
    };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw federationMalformed('must be an object');
  }
  const known = [
    'mode', 'algorithms', 'clockSkewSeconds', 'groupsClaim', 'groupRoleMapping',
  ];
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      throw federationMalformed(`unknown key '${key}'`);
    }
  }
  const mode = value.mode ?? FEDERATED_IDENTITY_DEFAULTS.mode;
  if (!FEDERATION_MODES.includes(mode)) {
    throw federationMalformed(
      `mode must be one of: ${FEDERATION_MODES.join(', ')}`);
  }
  const algorithms = value.algorithms ?? [...FEDERATED_IDENTITY_ALGORITHMS];
  if (!Array.isArray(algorithms) || algorithms.length === 0) {
    throw federationMalformed('algorithms must be a non-empty array');
  }
  const seenAlg = new Set();
  for (const alg of algorithms) {
    if (!FEDERATED_IDENTITY_ALGORITHMS.includes(alg)) {
      throw federationMalformed(
        `algorithm '${String(alg)}' is not supported (${FEDERATED_IDENTITY_ALGORITHMS.join(', ')})`);
    }
    if (seenAlg.has(alg)) throw federationMalformed(`algorithm '${alg}' is repeated`);
    seenAlg.add(alg);
  }
  const skew = value.clockSkewSeconds
    ?? FEDERATED_IDENTITY_DEFAULTS.clockSkewSeconds;
  if (!Number.isSafeInteger(skew) || skew < 0 || skew > 300) {
    throw federationMalformed('clockSkewSeconds must be an integer between 0 and 300');
  }
  const groupsClaim = value.groupsClaim
    ?? FEDERATED_IDENTITY_DEFAULTS.groupsClaim;
  if (typeof groupsClaim !== 'string' || groupsClaim === ''
      || groupsClaim !== groupsClaim.trim() || groupsClaim.length > 256
      || hasControlCharacter(groupsClaim)) {
    throw federationMalformed(
      'groupsClaim must be a non-empty claim name without whitespace padding or control characters');
  }
  const groupRoleMapping = normalizeGroupRoleMapping(
    value.groupRoleMapping, 'groupRoleMapping');
  if (mode === 'local'
      && FEDERATED_IDENTITY_ROLES.some((r) => groupRoleMapping[r].length > 0)) {
    throw federationMalformed(
      'mode local cannot declare groupRoleMapping; set mode to oidc');
  }
  return {
    mode, algorithms: [...algorithms], clockSkewSeconds: skew,
    groupsClaim, groupRoleMapping,
  };
}

/** Load the declared federation policy from the canonical operation limits. */
export function loadFederatedIdentityPolicy(opts = {}) {
  return validateFederatedIdentityPolicy(
    loadLimits(opts).federatedIdentity);
}

const FEDERATION_ALGORITHM_SPECS = Object.freeze({
  RS256: {
    kty: 'RSA', digest: 'sha256',
    verify: { padding: crypto.constants.RSA_PKCS1_PADDING },
  },
  ES256: {
    kty: 'EC', crv: 'P-256', digest: 'sha256',
    verify: { dsaEncoding: 'ieee-p1363' },
  },
  EdDSA: {
    kty: 'OKP', crv: 'Ed25519', digest: null, verify: {},
  },
});

function algorithmAllowlist(value) {
  if (!Array.isArray(value) || value.length === 0
      || value.some((a) => !FEDERATED_IDENTITY_ALGORITHMS.includes(a))) {
    throw err('INVALID_EVIDENCE',
      `oidc algorithm allowlist must be a non-empty subset of ${FEDERATED_IDENTITY_ALGORITHMS.join(', ')}`);
  }
  return [...value];
}

function decodeJwtSegment(segment, label) {
  if (typeof segment !== 'string' || !BASE64URL_RE.test(segment)) {
    throw err('INVALID_EVIDENCE', `${label} is not base64url`);
  }
  const bytes = Buffer.from(segment, 'base64url');
  if (bytes.length === 0 || bytes.toString('base64url') !== segment) {
    throw err('INVALID_EVIDENCE', `${label} is not canonical base64url`);
  }
  return bytes;
}

function parseJwtObject(segment, label) {
  const bytes = decodeJwtSegment(segment, label);
  const text = decodeUtf8Strict(bytes, 'INVALID_EVIDENCE', label);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw err('INVALID_EVIDENCE', `${label} is not valid JSON`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_EVIDENCE', `${label} must be a JSON object`);
  }
  return value;
}

const PRIVATE_JWK_MEMBERS = [
  'd', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth',
];

function federationPublicKey(jwk, alg, label) {
  if (jwk === null || typeof jwk !== 'object' || Array.isArray(jwk)) {
    throw err('INVALID_EVIDENCE', `${label} must be a JWK object`);
  }
  for (const member of PRIVATE_JWK_MEMBERS) {
    if (Object.hasOwn(jwk, member)) {
      throw err('INVALID_EVIDENCE',
        `${label} contains private key material; only public JWKs are accepted`);
    }
  }
  if (jwk.use !== undefined && jwk.use !== 'sig') {
    throw err('INVALID_EVIDENCE', `${label} is not a signing key (use)`);
  }
  if (jwk.key_ops !== undefined
      && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes('verify'))) {
    throw err('INVALID_EVIDENCE', `${label} does not allow verify (key_ops)`);
  }
  const spec = FEDERATION_ALGORITHM_SPECS[alg];
  if (jwk.kty !== spec.kty) {
    throw err('INVALID_EVIDENCE',
      `${label} key type does not match algorithm ${alg}`);
  }
  if (jwk.alg !== undefined && jwk.alg !== alg) {
    throw err('INVALID_EVIDENCE',
      `${label} declares algorithm '${String(jwk.alg)}', token uses ${alg}`);
  }
  if (spec.crv !== undefined && jwk.crv !== spec.crv) {
    throw err('INVALID_EVIDENCE',
      `${label} curve does not match algorithm ${alg}`);
  }
  try {
    return crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    throw err('INVALID_EVIDENCE', `${label} is not an importable public JWK`);
  }
}

function federationVerificationKey(jwks, alg, kid) {
  if (jwks === null || typeof jwks !== 'object' || Array.isArray(jwks)
      || !Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    throw err('INVALID_EVIDENCE',
      'oidc verification requires a JWKS with a non-empty keys array');
  }
  if (jwks.keys.length > FEDERATION_MAX_KEYS) {
    throw err('INVALID_EVIDENCE',
      `oidc JWKS exceeds ${FEDERATION_MAX_KEYS} keys`);
  }
  const matches = [];
  for (const [i, jwk] of jwks.keys.entries()) {
    if (jwk !== null && typeof jwk === 'object' && !Array.isArray(jwk)
        && jwk.kid === kid) {
      matches.push([i, jwk]);
    }
  }
  if (matches.length === 0) {
    throw err('INVALID_EVIDENCE',
      `oidc token kid '${kid}' is not present in the supplied JWKS`);
  }
  if (matches.length > 1) {
    throw err('INVALID_EVIDENCE',
      `oidc JWKS has multiple keys for kid '${kid}'`);
  }
  const [index, jwk] = matches[0];
  return federationPublicKey(jwk, alg, `jwks.keys[${index}]`);
}

function epochSeconds(value, label) {
  if (!Number.isSafeInteger(value) || value < 0
      || value > MAX_EPOCH_SECONDS) {
    throw err('INVALID_EVIDENCE',
      `${label} must be an epoch-seconds integer`);
  }
  return value;
}

function tokenAudiences(value) {
  const list = typeof value === 'string' ? [value]
    : (Array.isArray(value) ? value : null);
  if (list === null || list.length === 0
      || list.some((a) => typeof a !== 'string' || a === ''
        || a.length > FEDERATION_MAX_STRING)) {
    throw err('INVALID_EVIDENCE',
      'oidc token aud must be a string or an array of non-empty strings');
  }
  return [...new Set(list)].sort();
}

function tokenGroups(raw, groupsClaim) {
  let list;
  if (raw === undefined) list = [];
  else if (typeof raw === 'string') list = raw.split(/\s+/).filter(Boolean);
  else if (Array.isArray(raw)) list = raw;
  else {
    throw err('INVALID_EVIDENCE',
      `oidc claim '${groupsClaim}' must be a string or an array of strings`);
  }
  if (list.length > FEDERATION_MAX_GROUPS) {
    throw err('INVALID_EVIDENCE',
      `oidc claim '${groupsClaim}' exceeds ${FEDERATION_MAX_GROUPS} groups`);
  }
  const out = [];
  for (const [i, group] of list.entries()) {
    if (typeof group !== 'string' || group === '' || group.length > 256) {
      throw err('INVALID_EVIDENCE',
        `oidc claim '${groupsClaim}'[${i}] must be a non-empty string`);
    }
    out.push(group);
  }
  return [...new Set(out)].sort();
}

/**
 * Verify an OIDC/OAuth ID token offline, fail-closed, against an injected
 * JWKS. The token is never returned or persisted: the result carries only
 * normalized claims, the mapped roles (when a mapping is supplied) and a
 * sha256 digest. No network, no secret, no IdP discovery -- the caller
 * supplies the expected issuer, audience and key set it already trusts.
 */
export function verifyFederatedIdToken(token, options = {}) {
  if (typeof token !== 'string' || token === ''
      || Buffer.byteLength(token, 'utf8') > FEDERATION_MAX_TOKEN_BYTES) {
    throw err('INVALID_EVIDENCE',
      `oidc token must be a non-empty string of at most ${FEDERATION_MAX_TOKEN_BYTES} bytes`);
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw err('INVALID_EVIDENCE',
      'oidc token must have exactly three JWT segments');
  }
  const header = parseJwtObject(parts[0], 'oidc token header');
  const payload = parseJwtObject(parts[1], 'oidc token payload');
  const signature = decodeJwtSegment(parts[2], 'oidc token signature');

  const needsPolicy = options.algorithms === undefined
    || options.clockSkewSeconds === undefined
    || options.groupsClaim === undefined;
  const policy = needsPolicy ? loadFederatedIdentityPolicy() : null;
  const algorithms = algorithmAllowlist(
    options.algorithms ?? policy.algorithms);
  if (header.alg === 'none') {
    throw err('INVALID_EVIDENCE', "oidc token alg 'none' is never accepted");
  }
  if (typeof header.alg !== 'string' || !algorithms.includes(header.alg)) {
    throw err('INVALID_EVIDENCE',
      `oidc token alg must be one of: ${algorithms.join(', ')}`);
  }
  if (header.crit !== undefined) {
    throw err('INVALID_EVIDENCE', 'oidc token crit header is not supported');
  }
  for (const key of ['jku', 'jwk', 'x5u']) {
    if (Object.hasOwn(header, key)) {
      throw err('INVALID_EVIDENCE',
        `oidc token header '${key}' is not accepted: keys are supplied out of band`);
    }
  }
  if (typeof header.kid !== 'string' || header.kid === ''
      || header.kid.length > 256) {
    throw err('INVALID_EVIDENCE',
      'oidc token header must carry a non-empty kid');
  }
  if (header.typ !== undefined
      && String(header.typ).toLowerCase() !== 'jwt') {
    throw err('INVALID_EVIDENCE',
      "oidc token typ must be 'JWT' when present");
  }
  if (typeof options.issuer !== 'string' || options.issuer === ''
      || options.issuer.length > FEDERATION_MAX_STRING) {
    throw err('INVALID_EVIDENCE',
      'oidc verification requires the expected issuer');
  }
  if (typeof options.audience !== 'string' || options.audience === ''
      || options.audience.length > FEDERATION_MAX_STRING) {
    throw err('INVALID_EVIDENCE',
      'oidc verification requires the expected audience');
  }
  const now = options.now ?? Math.floor(Date.now() / 1000);
  epochSeconds(now, 'oidc verification time');
  const skew = options.clockSkewSeconds ?? policy.clockSkewSeconds;
  if (!Number.isSafeInteger(skew) || skew < 0 || skew > 300) {
    throw err('INVALID_EVIDENCE',
      'oidc clockSkewSeconds must be an integer between 0 and 300');
  }

  const key = federationVerificationKey(
    options.jwks, header.alg, header.kid);
  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const spec = FEDERATION_ALGORITHM_SPECS[header.alg];
  let signatureOk = false;
  try {
    signatureOk = crypto.verify(
      spec.digest, signingInput, { key, ...spec.verify }, signature);
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) {
    throw err('INVALID_EVIDENCE',
      'oidc token signature does not verify against the supplied JWKS');
  }

  // Claims are checked only after the signature proves the payload is
  // IdP-signed for this key set; a failure never reflects unverified claims.
  if (payload.iss !== options.issuer) {
    throw err('INVALID_EVIDENCE',
      'oidc token issuer does not match the expected issuer');
  }
  const audiences = tokenAudiences(payload.aud);
  if (!audiences.includes(options.audience)) {
    throw err('INVALID_EVIDENCE',
      'oidc token audience does not include the expected audience');
  }
  if (payload.azp !== undefined && payload.azp !== options.audience) {
    throw err('INVALID_EVIDENCE',
      'oidc token azp does not match the expected audience');
  }
  if (typeof payload.sub !== 'string' || payload.sub === ''
      || payload.sub.length > 512) {
    throw err('INVALID_EVIDENCE',
      'oidc token sub must be a non-empty string');
  }
  const exp = epochSeconds(payload.exp, 'oidc token exp');
  if (now >= exp + skew) {
    throw err('INVALID_EVIDENCE', 'oidc token is expired');
  }
  const iat = epochSeconds(payload.iat, 'oidc token iat');
  if (iat > now + skew) {
    throw err('INVALID_EVIDENCE', 'oidc token iat is in the future');
  }
  if (payload.nbf !== undefined
      && epochSeconds(payload.nbf, 'oidc token nbf') > now + skew) {
    throw err('INVALID_EVIDENCE', 'oidc token is not valid yet (nbf)');
  }
  if (options.nonce !== undefined) {
    if (typeof options.nonce !== 'string' || options.nonce === '') {
      throw err('INVALID_EVIDENCE',
        'expected oidc nonce must be a non-empty string');
    }
    if (payload.nonce !== options.nonce) {
      throw err('INVALID_EVIDENCE',
        'oidc token nonce does not match the expected nonce');
    }
  }
  const groupsClaim = options.groupsClaim ?? policy.groupsClaim;
  if (typeof groupsClaim !== 'string' || groupsClaim === '') {
    throw err('INVALID_EVIDENCE',
      'oidc groupsClaim must be a non-empty claim name');
  }
  const groups = tokenGroups(payload[groupsClaim], groupsClaim);
  const out = {
    issuer: options.issuer,
    subject: payload.sub,
    audience: audiences,
    groups,
    algorithm: header.alg,
    keyId: header.kid,
    issuedAt: new Date(iat * 1000).toISOString(),
    expiresAt: new Date(exp * 1000).toISOString(),
    verifiedAt: new Date(now * 1000).toISOString(),
    tokenDigest: crypto.createHash('sha256').update(token, 'utf8').digest('hex'),
  };
  if (options.groupRoleMapping !== undefined) {
    out.roles = mapGroupsToPolicyRoles(groups, options.groupRoleMapping);
  }
  return out;
}

/**
 * Validate an OIDC discovery document supplied by the host. Pure: it pins
 * the issuer (when expected), requires an absolute https jwks_uri and
 * intersects the IdP's advertised signing algorithms with the allowlist.
 * The core never performs the discovery request itself.
 */
export function validateOidcDiscovery(value, options = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_EVIDENCE',
      'oidc discovery document must be an object');
  }
  const requireHttps = (v, label) => {
    if (typeof v !== 'string' || v === ''
        || v.length > FEDERATION_MAX_STRING) {
      throw err('INVALID_EVIDENCE',
        `oidc discovery ${label} must be a non-empty string`);
    }
    let url;
    try {
      url = new URL(v);
    } catch {
      throw err('INVALID_EVIDENCE',
        `oidc discovery ${label} must be an absolute URL`);
    }
    if (url.protocol !== 'https:') {
      throw err('INVALID_EVIDENCE',
        `oidc discovery ${label} must use https`);
    }
    return v;
  };
  const issuer = requireHttps(value.issuer, 'issuer');
  const jwksUri = requireHttps(value.jwks_uri, 'jwks_uri');
  if (options.issuer !== undefined && issuer !== options.issuer) {
    throw err('INVALID_EVIDENCE',
      'oidc discovery issuer does not match the expected issuer');
  }
  const allow = algorithmAllowlist(
    options.algorithms ?? [...FEDERATED_IDENTITY_ALGORITHMS]);
  let algorithms = [...allow];
  const advertised = value.id_token_signing_alg_values_supported;
  if (advertised !== undefined) {
    if (!Array.isArray(advertised) || advertised.length === 0
        || advertised.some((a) => typeof a !== 'string')) {
      throw err('INVALID_EVIDENCE',
        'oidc discovery id_token_signing_alg_values_supported must be a non-empty array of strings');
    }
    algorithms = allow.filter((a) => advertised.includes(a));
    if (algorithms.length === 0) {
      throw err('INVALID_EVIDENCE',
        'oidc discovery advertises no algorithm from the allowlist');
    }
  }
  return { issuer, jwksUri, algorithms };
}

/**
 * Map IdP groups to the existing policy roles (author/reviewer/owner).
 * Exact, case-sensitive group names; unknown groups grant nothing; the
 * mapping is disjoint by construction (one group, one role).
 */
export function mapGroupsToPolicyRoles(groups, groupRoleMapping) {
  if (!Array.isArray(groups)) {
    throw err('INVALID_EVIDENCE', 'identity groups must be an array');
  }
  const seen = new Set();
  for (const [i, group] of groups.entries()) {
    if (typeof group !== 'string' || group === '' || group.length > 256) {
      throw err('INVALID_EVIDENCE',
        `identity groups[${i}] must be a non-empty string`);
    }
    if (seen.has(group)) {
      throw err('INVALID_EVIDENCE', `identity group '${group}' is duplicated`);
    }
    seen.add(group);
  }
  const mapping = normalizeGroupRoleMapping(
    groupRoleMapping, 'groupRoleMapping');
  return FEDERATED_IDENTITY_ROLES.filter(
    (role) => groups.some((g) => mapping[role].includes(g)));
}

const DECLARED_IDENTITY_KEYS = new Set(['source']);
const OIDC_IDENTITY_KEYS = new Set([
  'source', 'issuer', 'subject', 'audience', 'groups', 'roles', 'algorithm',
  'keyId', 'issuedAt', 'expiresAt', 'verifiedAt', 'tokenDigest',
]);
const OIDC_IDENTITY_REQUIRED = [
  'issuer', 'subject', 'audience', 'groups', 'roles', 'algorithm', 'keyId',
  'verifiedAt', 'expiresAt', 'tokenDigest',
];

// Raw credentials must never reach a record: only normalized claims and a
// digest are allowed. The check runs before the closed-key check so the
// error names the leak instead of merely "unknown key".
function rejectCredentialMaterial(value, label) {
  for (const key of Object.keys(value)) {
    if (key === 'tokenDigest') continue;
    if (/(token|secret|credential|password|authorization|assertion|jwt|bearer)/i
      .test(key)) {
      throw err('INVALID_EVIDENCE',
        `${label}.${key}: raw credentials are never stored; record normalized claims and tokenDigest only`);
    }
  }
}

function isoInstant(value, label) {
  if (typeof value !== 'string' || !ISO_UTC_RE.test(value)) {
    throw err('INVALID_EVIDENCE',
      `${label} must be an ISO-8601 UTC timestamp`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw err('INVALID_EVIDENCE',
      `${label} must be an ISO-8601 UTC timestamp`);
  }
  return new Date(ms).toISOString();
}

function stringList(value, label, { max = FEDERATION_MAX_STRING } = {}) {
  if (!Array.isArray(value) || value.length === 0) {
    throw err('INVALID_EVIDENCE', `${label} must be a non-empty array`);
  }
  const out = [];
  for (const [i, item] of value.entries()) {
    if (typeof item !== 'string' || item === '' || item.length > max) {
      throw err('INVALID_EVIDENCE',
        `${label}[${i}] must be a non-empty string`);
    }
    if (out.includes(item)) {
      throw err('INVALID_EVIDENCE', `${label} repeats '${item}'`);
    }
    out.push(item);
  }
  return out;
}

/**
 * Validate the recorded federated-identity attestation. `declared` is the
 * honest local-mode label; `oidc` records only normalized claims, mapped
 * roles and a token digest -- never the token itself. When options.
 * groupRoleMapping is supplied the recorded roles must equal the mapping of
 * the recorded groups (no self-asserted role).
 */
export function validateFederatedIdentityAttestation(value, options = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_EVIDENCE', 'identity must be an object');
  }
  rejectCredentialMaterial(value, 'identity');
  if (value.source === 'declared') {
    checkKeys(value, DECLARED_IDENTITY_KEYS, 'identity');
    return { source: 'declared' };
  }
  if (value.source !== 'oidc') {
    throw err('INVALID_EVIDENCE',
      "identity.source must be 'declared' or 'oidc'");
  }
  checkKeys(value, OIDC_IDENTITY_KEYS, 'identity');
  for (const key of OIDC_IDENTITY_REQUIRED) {
    if (!Object.hasOwn(value, key)) {
      throw err('INVALID_EVIDENCE', `identity is missing '${key}'`);
    }
  }
  if (typeof value.issuer !== 'string' || value.issuer === ''
      || value.issuer.length > FEDERATION_MAX_STRING) {
    throw err('INVALID_EVIDENCE', 'identity.issuer must be a non-empty string');
  }
  if (typeof value.subject !== 'string' || value.subject === ''
      || value.subject.length > 512) {
    throw err('INVALID_EVIDENCE', 'identity.subject must be a non-empty string');
  }
  const audience = stringList(value.audience, 'identity.audience');
  if (typeof value.algorithm !== 'string'
      || !FEDERATED_IDENTITY_ALGORITHMS.includes(value.algorithm)) {
    throw err('INVALID_EVIDENCE',
      `identity.algorithm must be one of: ${FEDERATED_IDENTITY_ALGORITHMS.join(', ')}`);
  }
  if (typeof value.keyId !== 'string' || value.keyId === ''
      || value.keyId.length > 256) {
    throw err('INVALID_EVIDENCE', 'identity.keyId must be a non-empty string');
  }
  if (typeof value.tokenDigest !== 'string'
      || !HASH_RE.test(value.tokenDigest)) {
    throw err('INVALID_EVIDENCE',
      'identity.tokenDigest must be a lowercase sha256 hex digest');
  }
  const groups = value.groups;
  if (!Array.isArray(groups) || groups.length > FEDERATION_MAX_GROUPS
      || groups.some((g) => typeof g !== 'string' || g === ''
        || g.length > 256)) {
    throw err('INVALID_EVIDENCE',
      'identity.groups must be an array of non-empty strings');
  }
  const uniqueGroups = [...new Set(groups)];
  if (uniqueGroups.length !== groups.length) {
    throw err('INVALID_EVIDENCE', 'identity.groups repeats a group');
  }
  const roles = value.roles;
  if (!Array.isArray(roles)
      || roles.some((r) => !FEDERATED_IDENTITY_ROLES.includes(r))
      || new Set(roles).size !== roles.length) {
    throw err('INVALID_EVIDENCE',
      `identity.roles must be unique values from: ${FEDERATED_IDENTITY_ROLES.join(', ')}`);
  }
  if (options.groupRoleMapping !== undefined) {
    const mapped = mapGroupsToPolicyRoles(
      groups, options.groupRoleMapping);
    const recorded = FEDERATED_IDENTITY_ROLES.filter(
      (role) => roles.includes(role));
    if (JSON.stringify(mapped) !== JSON.stringify(recorded)) {
      throw err('INVALID_EVIDENCE',
        `identity.roles do not match the declared group mapping (expected: ${mapped.join(', ') || 'none'})`);
    }
  }
  const verifiedAt = isoInstant(value.verifiedAt, 'identity.verifiedAt');
  const expiresAt = isoInstant(value.expiresAt, 'identity.expiresAt');
  if (Date.parse(expiresAt) <= Date.parse(verifiedAt)) {
    throw err('INVALID_EVIDENCE',
      'identity.expiresAt must be after identity.verifiedAt');
  }
  let issuedAt;
  if (value.issuedAt !== undefined) {
    issuedAt = isoInstant(value.issuedAt, 'identity.issuedAt');
    if (Date.parse(issuedAt) > Date.parse(expiresAt)) {
      throw err('INVALID_EVIDENCE',
        'identity.issuedAt must not be after identity.expiresAt');
    }
  }
  return {
    source: 'oidc',
    issuer: value.issuer,
    subject: value.subject,
    audience,
    groups: [...groups].sort(),
    roles: FEDERATED_IDENTITY_ROLES.filter((r) => roles.includes(r)),
    algorithm: value.algorithm,
    keyId: value.keyId,
    ...(issuedAt !== undefined ? { issuedAt } : {}),
    expiresAt,
    verifiedAt,
    tokenDigest: value.tokenDigest,
  };
}

/**
 * Build the attestation a host records for a review/approval. Local mode (or
 * no token) degrades to the explicit `{source:'declared'}` label; a token
 * without an IdP configuration is refused rather than silently declared. In
 * oidc mode the token is verified offline and groups are mapped to roles.
 */
export function buildFederatedIdentityAttestation(options = {}) {
  const policy = options.policy !== undefined
    ? validateFederatedIdentityPolicy(options.policy)
    : loadFederatedIdentityPolicy();
  if (options.token === undefined) {
    return { source: 'declared' };
  }
  if (policy.mode !== 'oidc') {
    throw err('INVALID_EVIDENCE',
      'a federated token was supplied but federatedIdentity.mode is local; configure the IdP or omit the token');
  }
  const verified = verifyFederatedIdToken(options.token, {
    jwks: options.jwks,
    issuer: options.issuer,
    audience: options.audience,
    now: options.now,
    nonce: options.nonce,
    algorithms: policy.algorithms,
    clockSkewSeconds: policy.clockSkewSeconds,
    groupsClaim: policy.groupsClaim,
    groupRoleMapping: policy.groupRoleMapping,
  });
  return validateFederatedIdentityAttestation({
    source: 'oidc',
    issuer: verified.issuer,
    subject: verified.subject,
    audience: verified.audience,
    groups: verified.groups,
    roles: verified.roles,
    algorithm: verified.algorithm,
    keyId: verified.keyId,
    issuedAt: verified.issuedAt,
    expiresAt: verified.expiresAt,
    verifiedAt: verified.verifiedAt,
    tokenDigest: verified.tokenDigest,
  }, { groupRoleMapping: policy.groupRoleMapping });
}
