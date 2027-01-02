// SPDX-License-Identifier: Apache-2.0
// Local deterministic eval promotion registry. Ports the ecc2
// harness-eval promotion gate over Scopegrain state: immutable
// content-addressed candidates (SHA-256 over canonical config and sorted
// trace/evidence refs), paired-seed recorded scores, declared promotion
// thresholds (minimum samples / mean delta / win rate), a recorded health
// assertion gate with rollback evidence and an append-only, hash-chained
// audit log under <paths.state>/eval. Everything here is inert local
// state: nothing spawns a process, calls the network, runs an evaluator
// or promotes configuration into a runtime - callers read the active
// pointer explicitly.
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from './errors.mjs';
import { canonicalJSON } from './digests.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  removeIfExists, writeFileExclusive,
} from './fsx.mjs';
import {
  assertDestination, assertOperationalWritable, mkdirpVerified,
  renameInsideVerified, resolveInside, resolveOperationalForContext,
} from './paths.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';

const EVAL_DIR = 'eval';
const EVALUATOR = 'recorded-v1';
const CANDIDATE_ID_RE = /^[0-9a-f]{64}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const MAX_CANDIDATE_CONFIG_BYTES = 1024 * 1024;
const MAX_CANDIDATE_FILE_BYTES = 4 * 1024 * 1024;
const MAX_REFS = 100;
const MAX_REF_CHARS = 4096;
const MAX_SEEDS = 10000;
const MAX_SCORE_ENTRIES = 20000;
const MAX_CANDIDATES = 1024;
const MAX_AUDIT_BYTES = 4 * 1024 * 1024;
const AUDIT_GENESIS = '0'.repeat(64);
const EVENT_TYPES = [
  'initial_activation', 'promotion_rejected', 'promoted',
  'promotion_rolled_back', 'rollback',
];
const RECORD_KEYS = [
  'schemaVersion', 'config', 'traceRefs', 'evidenceRefs',
];
const CANDIDATE_FILE_KEYS = [
  'schemaVersion', 'id', 'canonicalConfig', 'traceRefs', 'evidenceRefs',
];
const ACTIVE_KEYS = ['schemaVersion', 'slot', 'candidateId', 'updatedAt'];
const PROMOTE_KEYS = [
  'schemaVersion', 'candidateId', 'baselineId', 'seeds', 'measurements',
  'policy', 'evidenceRef',
];
const MEASUREMENT_KEYS = ['evaluator', 'scores', 'health'];
const POLICY_KEYS = ['minSamples', 'minMeanDelta', 'minWinRate'];
const AUDIT_KEYS = [
  'schemaVersion', 'seq', 'prevHash', 'hash', 'eventType', 'candidateId',
  'priorCandidateId', 'evidenceRef', 'createdAt', 'evaluation',
  'healthEvidence', 'healthCheckStatus',
];
const EVALUATION_KEYS = [
  'candidateId', 'baselineId', 'evaluator', 'seeds', 'samples', 'policy',
  'comparison',
];
const SAMPLE_KEYS = ['seed', 'candidateScore', 'baselineScore'];
const COMPARISON_KEYS = [
  'passed', 'sampleCount', 'candidateMean', 'baselineMean', 'meanDelta',
  'winRate', 'failures',
];
const HEALTH_EVIDENCE_KEYS = [
  'schemaVersion', 'evaluator', 'candidateId', 'assertedHealthy', 'sha256',
];

function malformed(message) {
  return err('EVAL_MALFORMED', message);
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function requireObject(value, label) {
  if (!isPlainObject(value)) throw malformed(`${label} must be an object`);
  return value;
}

function checkKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw malformed(`${label} has unknown key '${key}'`);
  }
}

function isCanonTime(value) {
  if (typeof value !== 'string') return false;
  const t = Date.parse(value);
  return !Number.isNaN(t) && new Date(t).toISOString() === value;
}

function validateCandidateId(id, label = 'candidate id') {
  if (typeof id !== 'string' || !CANDIDATE_ID_RE.test(id)) {
    throw malformed(`${label} must be a 64-character lowercase sha256 hex string`);
  }
  return id;
}

function validateEvidenceRef(ref) {
  if (typeof ref !== 'string' || ref.trim() === ''
      || ref.length > MAX_REF_CHARS || CONTROL_CHARS.test(ref.trim())) {
    throw malformed(
      'evidence reference must be a non-empty string of at most 4096 characters without control characters');
  }
  return ref.trim();
}

function normalizeRefs(kind, refs) {
  if (!Array.isArray(refs) || refs.length === 0) {
    throw malformed(`at least one non-empty ${kind} reference is required`);
  }
  if (refs.length > MAX_REFS) {
    throw malformed(`${kind} references exceed bounded limits`);
  }
  const normalized = [];
  for (const ref of refs) {
    if (typeof ref !== 'string' || ref.length > MAX_REF_CHARS) {
      throw malformed(`${kind} references exceed bounded limits`);
    }
    if (ref.trim() === '' || CONTROL_CHARS.test(ref.trim())) {
      throw malformed(`at least one non-empty ${kind} reference is required`);
    }
    normalized.push(ref.trim());
  }
  normalized.sort();
  const unique = [];
  for (const ref of normalized) {
    if (unique.at(-1) !== ref) unique.push(ref);
  }
  return unique;
}

// Content-addressed candidate: id = sha256(canonical {config, traceRefs,
// evidenceRefs}). Config is canonical JSON (sorted keys) capped at 1 MiB;
// refs are trimmed, sorted, deduped and bounded (<=100 refs, <=4096 chars).
export function candidateSpec(config, traceRefs, evidenceRefs) {
  if (config === undefined) {
    throw malformed('candidate configuration is required');
  }
  let canonicalConfig;
  try {
    canonicalConfig = canonicalJSON(config);
  } catch (e) {
    throw malformed(`candidate configuration is not canonical JSON: ${e.message}`);
  }
  if (Buffer.byteLength(canonicalConfig, 'utf8') > MAX_CANDIDATE_CONFIG_BYTES) {
    throw malformed('candidate configuration exceeds 1 MiB');
  }
  const normalizedTrace = normalizeRefs('trace', traceRefs);
  const normalizedEvidence = normalizeRefs('evidence', evidenceRefs);
  const artifact = canonicalJSON({
    config,
    traceRefs: normalizedTrace,
    evidenceRefs: normalizedEvidence,
  });
  return {
    id: sha256Hex(artifact),
    canonicalConfig,
    traceRefs: normalizedTrace,
    evidenceRefs: normalizedEvidence,
  };
}

function validateCandidateRecord(doc, expectedId) {
  requireObject(doc, 'eval candidate record');
  checkKeys(doc, CANDIDATE_FILE_KEYS, 'eval candidate record');
  if (doc.schemaVersion !== 1 || !HASH_RE.test(doc.id || '')
      || typeof doc.canonicalConfig !== 'string'
      || doc.canonicalConfig === ''
      || Buffer.byteLength(doc.canonicalConfig, 'utf8')
        > MAX_CANDIDATE_CONFIG_BYTES) {
    throw malformed('eval candidate record has invalid fields');
  }
  if (expectedId !== undefined && doc.id !== expectedId) {
    throw malformed('eval candidate record id does not match its content address');
  }
  let parsedConfig;
  try {
    parsedConfig = JSON.parse(doc.canonicalConfig);
  } catch {
    throw malformed('eval candidate canonical configuration is not valid JSON');
  }
  if (canonicalJSON(parsedConfig) !== doc.canonicalConfig) {
    throw malformed('eval candidate canonical configuration is not canonical JSON');
  }
  const traceRefs = normalizeRefs('trace', doc.traceRefs);
  const evidenceRefs = normalizeRefs('evidence', doc.evidenceRefs);
  if (canonicalJSON(traceRefs) !== canonicalJSON(doc.traceRefs)
      || canonicalJSON(evidenceRefs) !== canonicalJSON(doc.evidenceRefs)) {
    throw malformed('eval candidate references are not normalized');
  }
  const rebuilt = candidateSpec(parsedConfig, traceRefs, evidenceRefs);
  if (rebuilt.canonicalConfig !== doc.canonicalConfig
      || rebuilt.id !== doc.id) {
    throw malformed('eval candidate content address or canonical configuration is invalid');
  }
  return rebuilt;
}

function parseRecordInput(input) {
  requireObject(input, 'eval record input');
  checkKeys(input, RECORD_KEYS, 'eval record input');
  if (input.schemaVersion !== 1) {
    throw malformed('eval record input requires schemaVersion 1');
  }
  if (!Object.hasOwn(input, 'config')) {
    throw malformed('eval record input requires config');
  }
  return candidateSpec(input.config, input.traceRefs, input.evidenceRefs);
}

function candidateRecordBytes(spec) {
  const doc = {
    schemaVersion: 1,
    id: spec.id,
    canonicalConfig: spec.canonicalConfig,
    traceRefs: spec.traceRefs,
    evidenceRefs: spec.evidenceRefs,
  };
  return Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

function validatePolicy(policyInput) {
  const policy = requireObject(policyInput, 'promotion policy');
  checkKeys(policy, POLICY_KEYS, 'promotion policy');
  if (!Number.isSafeInteger(policy.minSamples) || policy.minSamples <= 0) {
    throw malformed('minimum samples must be positive');
  }
  if (typeof policy.minMeanDelta !== 'number'
      || !Number.isFinite(policy.minMeanDelta)) {
    throw malformed('minimum mean delta must be finite');
  }
  if (typeof policy.minWinRate !== 'number'
      || !Number.isFinite(policy.minWinRate)
      || policy.minWinRate < 0 || policy.minWinRate > 1) {
    throw malformed('minimum win rate must be between 0 and 1');
  }
  return {
    minSamples: policy.minSamples,
    minMeanDelta: policy.minMeanDelta,
    minWinRate: policy.minWinRate,
  };
}

function validateSampleScore(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)
      || value < 0 || value > 1) {
    throw malformed(`${label}: scores must be finite and between 0 and 1`);
  }
  return value;
}

// Deterministic threshold comparison (ecc2 PromotionPolicy::compare):
// every declared threshold must pass. Win rate counts strictly greater
// candidate scores (a tie is not a win); an insufficient sample count is a
// failed threshold, not an error.
export function comparePolicy(policyInput, samplesInput) {
  const policy = validatePolicy(policyInput);
  if (!Array.isArray(samplesInput) || samplesInput.length === 0) {
    throw malformed('samples cannot be empty');
  }
  if (samplesInput.length > MAX_SEEDS) {
    throw malformed('seed count exceeds 10000');
  }
  const seen = new Set();
  const samples = samplesInput.map((entry, index) => {
    const label = `samples[${index}]`;
    const sample = requireObject(entry, label);
    checkKeys(sample, SAMPLE_KEYS, label);
    if (!Number.isSafeInteger(sample.seed) || sample.seed < 0) {
      throw malformed(`${label}.seed must be a non-negative safe integer`);
    }
    if (seen.has(sample.seed)) {
      throw malformed('sample seeds must be unique');
    }
    seen.add(sample.seed);
    return {
      seed: sample.seed,
      candidateScore: validateSampleScore(sample.candidateScore, label),
      baselineScore: validateSampleScore(sample.baselineScore, label),
    };
  });
  const count = samples.length;
  const candidateMean = samples.reduce(
    (sum, s) => sum + s.candidateScore, 0) / count;
  const baselineMean = samples.reduce(
    (sum, s) => sum + s.baselineScore, 0) / count;
  const meanDelta = candidateMean - baselineMean;
  const winRate = samples.filter(
    (s) => s.candidateScore > s.baselineScore).length / count;
  const failures = [];
  if (count < policy.minSamples) {
    failures.push(
      `minimum sample count is ${policy.minSamples}, got ${count}`);
  }
  if (meanDelta < policy.minMeanDelta) {
    failures.push(
      `mean delta ${meanDelta.toFixed(6)} is below ${policy.minMeanDelta.toFixed(6)}`);
  }
  if (winRate < policy.minWinRate) {
    failures.push(
      `win rate ${winRate.toFixed(6)} is below ${policy.minWinRate.toFixed(6)}`);
  }
  return {
    passed: failures.length === 0,
    sampleCount: count,
    candidateMean,
    baselineMean,
    meanDelta,
    winRate,
    failures,
  };
}

function validateSeeds(seedsInput) {
  if (!Array.isArray(seedsInput) || seedsInput.length === 0) {
    throw malformed('at least one explicit seed is required');
  }
  if (seedsInput.length > MAX_SEEDS) {
    throw malformed('seed count exceeds 10000');
  }
  const seen = new Set();
  const seeds = [];
  for (const [index, seed] of seedsInput.entries()) {
    if (!Number.isSafeInteger(seed) || seed < 0) {
      throw malformed(`seeds[${index}] must be a non-negative safe integer`);
    }
    if (seen.has(seed)) throw malformed('seeds must be unique');
    seen.add(seed);
    seeds.push(seed);
  }
  return seeds;
}

// Recorded measurements are inert scores keyed by candidate id and seed:
// evaluator is fixed to recorded-v1 (no shell or network evaluator), at
// most 20000 score entries, exactly one candidate-keyed boolean health
// assertion. Scores are validated eagerly, range [0, 1].
function parseMeasurements(input) {
  const measurements = requireObject(input, 'measurements');
  checkKeys(measurements, MEASUREMENT_KEYS, 'measurements');
  if (measurements.evaluator !== EVALUATOR) {
    throw malformed(`evaluator must be ${EVALUATOR}`);
  }
  const scoresObject = requireObject(measurements.scores, 'measurements.scores');
  const scores = new Map();
  let total = 0;
  for (const [candidateId, seedsObject] of Object.entries(scoresObject)) {
    validateCandidateId(candidateId, 'measurements.scores candidate id');
    const entries = requireObject(
      seedsObject, `measurements.scores[${candidateId}]`);
    const perCandidate = new Map();
    for (const [seedKey, rawScore] of Object.entries(entries)) {
      if (!/^(0|[1-9][0-9]*)$/.test(seedKey)) {
        throw malformed(
          `score seed '${seedKey}' is not a canonical decimal integer`);
      }
      const seed = Number(seedKey);
      if (!Number.isSafeInteger(seed)) {
        throw malformed(`score seed '${seedKey}' exceeds the safe integer range`);
      }
      total += 1;
      if (total > MAX_SCORE_ENTRIES) {
        throw malformed('recorded evidence exceeds bounded score limits');
      }
      perCandidate.set(seed, validateSampleScore(
        rawScore, `measurements.scores[${candidateId}][${seed}]`));
    }
    scores.set(candidateId, perCandidate);
  }
  const healthObject = requireObject(measurements.health, 'measurements.health');
  const healthKeys = Object.keys(healthObject);
  if (healthKeys.length !== 1) {
    throw malformed('exactly one candidate-keyed health assertion is required');
  }
  const healthCandidate = validateCandidateId(
    healthKeys[0], 'health assertion candidate id');
  const assertedHealthy = healthObject[healthCandidate];
  if (typeof assertedHealthy !== 'boolean') {
    throw malformed('health assertion must be a boolean');
  }
  return { evaluator: EVALUATOR, scores, healthCandidate, assertedHealthy };
}

function buildPairedSamples(measurements, candidateId, baselineId, seeds) {
  const candidateScores = measurements.scores.get(candidateId);
  const baselineScores = measurements.scores.get(baselineId);
  return seeds.map((seed) => {
    const candidateScore = candidateScores?.get(seed);
    if (candidateScore === undefined) {
      throw malformed(`missing recorded score for ${candidateId} seed ${seed}`);
    }
    const baselineScore = baselineScores?.get(seed);
    if (baselineScore === undefined) {
      throw malformed(`missing recorded score for ${baselineId} seed ${seed}`);
    }
    return { seed, candidateScore, baselineScore };
  });
}

function healthEvidenceSnapshot(candidateId, assertedHealthy) {
  const core = {
    schemaVersion: 1,
    evaluator: EVALUATOR,
    candidateId,
    assertedHealthy,
  };
  return { ...core, sha256: sha256Hex(canonicalJSON(core)) };
}

export function parsePromotionInput(input) {
  const document = requireObject(input, 'eval promotion input');
  checkKeys(document, PROMOTE_KEYS, 'eval promotion input');
  if (document.schemaVersion !== 1) {
    throw malformed('eval promotion input requires schemaVersion 1');
  }
  const candidateId = validateCandidateId(
    document.candidateId, 'candidateId');
  const baselineId = validateCandidateId(document.baselineId, 'baselineId');
  if (candidateId === baselineId) {
    throw malformed('candidate and baseline must differ');
  }
  const evidenceRef = validateEvidenceRef(document.evidenceRef);
  const seeds = validateSeeds(document.seeds);
  const measurements = parseMeasurements(document.measurements);
  if (measurements.healthCandidate !== candidateId) {
    throw malformed('health evidence does not match promoted candidate');
  }
  const samples = buildPairedSamples(
    measurements, candidateId, baselineId, seeds);
  const policy = validatePolicy(document.policy);
  const comparison = comparePolicy(policy, samples);
  return {
    candidateId,
    baselineId,
    seeds,
    samples,
    policy,
    comparison,
    evidenceRef,
    healthEvidence: healthEvidenceSnapshot(
      candidateId, measurements.assertedHealthy),
    healthCheckStatus: measurements.assertedHealthy ? 'healthy' : 'unhealthy',
  };
}

function promotionDecision(parsed) {
  if (!parsed.comparison.passed) {
    return {
      eventType: 'promotion_rejected',
      promoted: false,
      rolledBack: false,
      failures: [...parsed.comparison.failures],
      healthCheckStatus: null,
    };
  }
  if (parsed.healthEvidence.assertedHealthy) {
    return {
      eventType: 'promoted',
      promoted: true,
      rolledBack: false,
      failures: [],
      healthCheckStatus: 'healthy',
    };
  }
  return {
    eventType: 'promotion_rolled_back',
    promoted: false,
    rolledBack: true,
    failures: ['post-promotion health check returned false'],
    healthCheckStatus: 'unhealthy',
  };
}

// ---------------------------------------------------------------------------
// Local store: <paths.state>/eval/{candidates/<id>.json, active.json,
// audit.jsonl}. Reads verify every candidate record and the whole audit
// hash chain before trusting the active pointer.
// ---------------------------------------------------------------------------

export function evalStoreRel(ctx) {
  const stateRel = assertDestination(ctx.config.paths.state, 'paths.state');
  return `${stateRel}/${EVAL_DIR}`;
}

function storePaths(ctx) {
  const op = resolveOperationalForContext(ctx);
  const evalRel = evalStoreRel(ctx);
  return {
    rootAbs: op.rootAbs,
    evalRel,
    evalAbs: resolveInside(op.rootAbs, evalRel, 'eval state'),
    candidatesRel: `${evalRel}/candidates`,
    candidatesAbs: resolveInside(op.rootAbs, `${evalRel}/candidates`,
      'eval candidates'),
    activeRel: `${evalRel}/active.json`,
    activeAbs: resolveInside(op.rootAbs, `${evalRel}/active.json`,
      'eval active pointer'),
    auditRel: `${evalRel}/audit.jsonl`,
    auditAbs: resolveInside(op.rootAbs, `${evalRel}/audit.jsonl`,
      'eval audit log'),
    lockAbs: resolveInside(op.rootAbs, `${evalRel}/eval.lock`, 'eval lock'),
    tmpAbs: resolveInside(op.rootAbs, `${evalRel}/tmp`, 'eval tmp'),
  };
}

function candidateLocation(ctx, id) {
  const paths = storePaths(ctx);
  validateCandidateId(id);
  const rel = `${paths.candidatesRel}/${id}.json`;
  return {
    paths,
    rel,
    abs: resolveInside(paths.rootAbs, rel, 'eval candidate'),
  };
}

function readCandidateFile(ctx, id) {
  const { rel, abs } = candidateLocation(ctx, id);
  const st = lstatOrNull(abs);
  if (!st) throw err('NOT_FOUND', `eval candidate ${id} is not registered`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed(`eval candidate file is not a regular file: ${rel}`);
  }
  const limited = readFileLimited(abs, MAX_CANDIDATE_FILE_BYTES);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `eval candidate exceeds the bounded store limit: ${rel}`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'EVAL_MALFORMED', `eval candidate: ${rel}`);
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw malformed(`eval candidate is not valid JSON: ${rel}`);
  }
  return validateCandidateRecord(doc, id);
}

function listCandidateIds(ctx) {
  const paths = storePaths(ctx);
  const st = lstatOrNull(paths.candidatesAbs);
  if (!st) return [];
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw malformed('eval candidate store is not a regular directory');
  }
  const scanned = readDirBounded(paths.candidatesAbs, MAX_CANDIDATES);
  if (scanned.truncated) {
    throw malformed('eval candidate store exceeds bounded limits');
  }
  const ids = [];
  for (const entry of scanned.entries) {
    if (!entry.isFile() || entry.isSymbolicLink()
        || !/^[0-9a-f]{64}\.json$/.test(entry.name)) {
      throw malformed(
        `unexpected entry in eval candidate store: ${entry.name}`);
    }
    ids.push(entry.name.slice(0, 64));
  }
  ids.sort();
  return ids;
}

function readActiveFile(ctx) {
  const paths = storePaths(ctx);
  const st = lstatOrNull(paths.activeAbs);
  if (!st) return { activeId: null, exists: false };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed('eval active pointer is not a regular file');
  }
  const limited = readFileLimited(paths.activeAbs, 4096);
  if (limited.exceeded) {
    throw malformed('eval active pointer exceeds bounded limits');
  }
  const text = decodeUtf8Strict(
    limited.content, 'EVAL_MALFORMED', 'eval active pointer');
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw malformed('eval active pointer is not valid JSON');
  }
  requireObject(doc, 'eval active pointer');
  checkKeys(doc, ACTIVE_KEYS, 'eval active pointer');
  if (doc.schemaVersion !== 1 || doc.slot !== 'default'
      || !CANDIDATE_ID_RE.test(doc.candidateId || '')
      || !isCanonTime(doc.updatedAt)) {
    throw malformed('eval active pointer has invalid fields');
  }
  return { activeId: doc.candidateId, exists: true };
}

function readAuditLines(ctx) {
  const paths = storePaths(ctx);
  const st = lstatOrNull(paths.auditAbs);
  if (!st) return [];
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed('eval audit log is not a regular file');
  }
  const limited = readFileLimited(paths.auditAbs, MAX_AUDIT_BYTES);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      'eval audit log exceeds the bounded store limit');
  }
  const text = decodeUtf8Strict(
    limited.content, 'EVAL_MALFORMED', 'eval audit log');
  if (text === '') return [];
  if (!text.endsWith('\n')) {
    throw malformed('eval audit log has an unterminated tail');
  }
  return text.slice(0, -1).split('\n');
}

function validateComparisonShape(comparison, label) {
  const obj = requireObject(comparison, `${label}.comparison`);
  checkKeys(obj, COMPARISON_KEYS, `${label}.comparison`);
  if (typeof obj.passed !== 'boolean'
      || !Number.isSafeInteger(obj.sampleCount) || obj.sampleCount <= 0
      || typeof obj.candidateMean !== 'number' || !Number.isFinite(obj.candidateMean)
      || typeof obj.baselineMean !== 'number' || !Number.isFinite(obj.baselineMean)
      || typeof obj.meanDelta !== 'number' || !Number.isFinite(obj.meanDelta)
      || typeof obj.winRate !== 'number' || !Number.isFinite(obj.winRate)
      || !Array.isArray(obj.failures)
      || obj.failures.some((f) => typeof f !== 'string')) {
    throw malformed(`${label}.comparison has invalid fields`);
  }
  return {
    passed: obj.passed,
    sampleCount: obj.sampleCount,
    candidateMean: obj.candidateMean,
    baselineMean: obj.baselineMean,
    meanDelta: obj.meanDelta,
    winRate: obj.winRate,
    failures: [...obj.failures],
  };
}

function validateStoredEvaluation(evaluation, label) {
  const obj = requireObject(evaluation, label);
  checkKeys(obj, EVALUATION_KEYS, label);
  const candidateId = validateCandidateId(
    obj.candidateId, `${label}.candidateId`);
  const baselineId = validateCandidateId(
    obj.baselineId, `${label}.baselineId`);
  if (candidateId === baselineId) {
    throw malformed(`${label} candidate and baseline must differ`);
  }
  if (obj.evaluator !== EVALUATOR) {
    throw malformed(`${label} evaluator must be ${EVALUATOR}`);
  }
  const seeds = validateSeeds(obj.seeds);
  if (!Array.isArray(obj.samples) || obj.samples.length !== seeds.length) {
    throw malformed(`${label} samples must match its declared seeds`);
  }
  const samples = obj.samples.map((entry, index) => {
    const sampleLabel = `${label}.samples[${index}]`;
    const sample = requireObject(entry, sampleLabel);
    checkKeys(sample, SAMPLE_KEYS, sampleLabel);
    if (!Number.isSafeInteger(sample.seed) || sample.seed < 0
        || sample.seed !== seeds[index]) {
      throw malformed(
        `${label} sample seed order does not match declared seeds`);
    }
    return {
      seed: sample.seed,
      candidateScore: validateSampleScore(
        sample.candidateScore, sampleLabel),
      baselineScore: validateSampleScore(
        sample.baselineScore, sampleLabel),
    };
  });
  const policy = validatePolicy(obj.policy);
  const comparison = comparePolicy(policy, samples);
  const storedComparison = validateComparisonShape(
    obj.comparison, label);
  if (canonicalJSON(storedComparison) !== canonicalJSON(comparison)) {
    throw malformed(`${label} comparison is inconsistent with its samples`);
  }
  return {
    candidateId, baselineId, evaluator: EVALUATOR, seeds, samples, policy,
    comparison,
  };
}

function validateHealthEvidence(evidence, expected, label) {
  const obj = requireObject(evidence, label);
  checkKeys(obj, HEALTH_EVIDENCE_KEYS, label);
  if (obj.schemaVersion !== 1 || obj.evaluator !== EVALUATOR
      || !CANDIDATE_ID_RE.test(obj.candidateId || '')
      || typeof obj.assertedHealthy !== 'boolean'
      || !HASH_RE.test(obj.sha256 || '')) {
    throw malformed(`${label} has invalid fields`);
  }
  const core = {
    schemaVersion: 1,
    evaluator: EVALUATOR,
    candidateId: obj.candidateId,
    assertedHealthy: obj.assertedHealthy,
  };
  if (sha256Hex(canonicalJSON(core)) !== obj.sha256) {
    throw malformed(`${label} digest mismatch`);
  }
  if (obj.candidateId !== expected.candidateId) {
    throw malformed(`${label} does not match the candidate`);
  }
  if (obj.assertedHealthy !== expected.assertedHealthy) {
    throw malformed(`${label} contradicts the audit outcome`);
  }
  return { ...core, sha256: obj.sha256 };
}

function entryHash(entry) {
  const { hash: _hash, ...rest } = entry;
  return sha256Hex(canonicalJSON(rest));
}

function validateAuditEntry(doc, expectedSeq, expectedPrevHash, ensureCandidate) {
  const label = `eval audit entry ${expectedSeq}`;
  requireObject(doc, label);
  checkKeys(doc, AUDIT_KEYS, label);
  if (doc.schemaVersion !== 1 || doc.seq !== expectedSeq
      || !HASH_RE.test(doc.hash || '')
      || !HASH_RE.test(doc.prevHash || '')
      || doc.prevHash !== expectedPrevHash
      || !EVENT_TYPES.includes(doc.eventType)
      || !CANDIDATE_ID_RE.test(doc.candidateId || '')
      || !isCanonTime(doc.createdAt)
      || doc.evidenceRef !== validateEvidenceRef(doc.evidenceRef)) {
    throw malformed(`${label} has invalid fields or a broken hash chain`);
  }
  if (doc.hash !== entryHash(doc)) {
    throw malformed(`${label} hash does not match its contents`);
  }
  ensureCandidate(doc.candidateId, label);
  if (doc.priorCandidateId !== null) {
    validateCandidateId(doc.priorCandidateId, `${label}.priorCandidateId`);
    ensureCandidate(doc.priorCandidateId, label);
  }
  const eventType = doc.eventType;
  if (eventType === 'initial_activation') {
    if (doc.priorCandidateId !== null || doc.evaluation !== null
        || doc.healthEvidence !== null || doc.healthCheckStatus !== null) {
      throw malformed(`${label} initial activation carries invalid state`);
    }
  } else if (eventType === 'rollback') {
    if (doc.evaluation !== null || doc.healthEvidence !== null
        || doc.healthCheckStatus !== null
        || doc.priorCandidateId === null
        || doc.candidateId === doc.priorCandidateId) {
      throw malformed(`${label} rollback carries invalid state`);
    }
  } else {
    const evaluation = validateStoredEvaluation(
      doc.evaluation, `${label}.evaluation`);
    if (evaluation.candidateId !== doc.candidateId
        || evaluation.baselineId !== doc.priorCandidateId) {
      throw malformed(`${label} evaluation does not match its candidate pair`);
    }
    ensureCandidate(evaluation.candidateId, label);
    ensureCandidate(evaluation.baselineId, label);
    if (eventType === 'promotion_rejected') {
      if (evaluation.comparison.passed
          || doc.healthEvidence !== null || doc.healthCheckStatus !== null) {
        throw malformed(`${label} rejected promotion carries invalid state`);
      }
    } else {
      const promoted = eventType === 'promoted';
      if (!evaluation.comparison.passed
          || doc.healthCheckStatus !== (promoted ? 'healthy' : 'unhealthy')) {
        throw malformed(`${label} outcome is inconsistent with its comparison`);
      }
      validateHealthEvidence(doc.healthEvidence, {
        candidateId: doc.candidateId,
        assertedHealthy: promoted,
      }, `${label}.healthEvidence`);
    }
  }
  return {
    schemaVersion: 1,
    seq: doc.seq,
    prevHash: doc.prevHash,
    hash: doc.hash,
    eventType: doc.eventType,
    candidateId: doc.candidateId,
    priorCandidateId: doc.priorCandidateId,
    evidenceRef: doc.evidenceRef,
    createdAt: doc.createdAt,
    evaluation: doc.evaluation,
    healthEvidence: doc.healthEvidence,
    healthCheckStatus: doc.healthCheckStatus,
  };
}

function loadRegistryState(ctx) {
  const paths = storePaths(ctx);
  const candidateCache = new Map();
  const ensureCandidate = (id, label) => {
    if (candidateCache.has(id)) return candidateCache.get(id);
    let spec;
    try {
      spec = readCandidateFile(ctx, id);
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        throw malformed(`${label} references unknown eval candidate ${id}`);
      }
      throw e;
    }
    candidateCache.set(id, spec);
    return spec;
  };
  const lines = readAuditLines(ctx);
  const entries = [];
  let active = null;
  let prevHash = AUDIT_GENESIS;
  for (const [index, line] of lines.entries()) {
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      throw malformed(`eval audit entry ${index + 1} is not valid JSON`);
    }
    const entry = validateAuditEntry(
      doc, index + 1, prevHash, ensureCandidate);
    prevHash = entry.hash;
    if (entry.eventType === 'initial_activation') {
      if (active !== null) {
        throw malformed(
          `eval audit entry ${entry.seq}: initial activation requires no active candidate`);
      }
      active = entry.candidateId;
    } else if (entry.eventType === 'promoted') {
      if (active !== entry.priorCandidateId) {
        throw malformed(
          `eval audit entry ${entry.seq}: baseline is not the active candidate`);
      }
      active = entry.candidateId;
    } else if (entry.eventType === 'rollback') {
      if (active !== entry.priorCandidateId) {
        throw malformed(
          `eval audit entry ${entry.seq}: rollback does not start from the active candidate`);
      }
      active = entry.candidateId;
    } else if (active !== entry.priorCandidateId) {
      throw malformed(
        `eval audit entry ${entry.seq}: baseline is not the active candidate`);
    }
    entries.push(entry);
  }
  const activeFile = readActiveFile(ctx);
  if (activeFile.activeId !== active) {
    throw malformed('eval active pointer does not match the audit history');
  }
  if (active !== null) ensureCandidate(active, 'eval active pointer');
  return {
    store: paths.evalRel,
    active: activeFile.activeId,
    entries,
    lastHash: prevHash,
    candidateCache,
  };
}

function assertOperationalState(ctx, surface) {
  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, surface);
  return op;
}

function withEvalLock(ctx, surface, fn) {
  assertOperationalState(ctx, surface);
  const paths = storePaths(ctx);
  mkdirpVerified(paths.rootAbs, paths.evalAbs);
  const lock = acquireVerifiedLock(
    paths.lockAbs, 'EVAL_LOCKED',
    'eval registry is locked by another live operation');
  let result;
  let failure;
  try {
    assertOperationalState(ctx, surface);
    storePaths(ctx);
    result = fn();
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return result;
}

function writeStateFile(paths, destAbs, bytes) {
  mkdirpVerified(paths.rootAbs, path.dirname(destAbs));
  mkdirpVerified(paths.rootAbs, paths.tmpAbs);
  const tmpAbs = path.join(paths.tmpAbs,
    `${path.basename(destAbs)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  writeFileExclusive(tmpAbs, bytes);
  try {
    renameInsideVerified(paths.rootAbs, tmpAbs, destAbs);
  } catch (e) {
    removeIfExists(tmpAbs);
    throw e;
  }
}

function writeAudit(ctx, paths, entries) {
  const text = entries.map((entry) => canonicalJSON(entry)).join('\n') + '\n';
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > MAX_AUDIT_BYTES) {
    throw err('DOCUMENT_TOO_LARGE',
      'eval audit log would exceed the bounded store limit');
  }
  writeStateFile(paths, paths.auditAbs, bytes);
}

function writeActive(paths, candidateId, at) {
  const doc = {
    schemaVersion: 1,
    slot: 'default',
    candidateId,
    updatedAt: at,
  };
  writeStateFile(paths, paths.activeAbs,
    Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, 'utf8'));
}

function nextEntryFields(state, fields) {
  const prevHash = state.lastHash;
  const base = {
    schemaVersion: 1,
    seq: state.entries.length + 1,
    prevHash,
    ...fields,
  };
  const hash = sha256Hex(canonicalJSON(base));
  return { ...base, hash };
}

function ensureCandidateLookup(ctx) {
  return (id, label) => {
    try {
      return readCandidateFile(ctx, id);
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        throw malformed(`${label} references unknown eval candidate ${id}`);
      }
      throw e;
    }
  };
}

function validateNewEntry(ctx, entry, prevHash) {
  validateAuditEntry(
    entry, entry.seq, prevHash, ensureCandidateLookup(ctx));
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export function prepareRecordCandidate(ctx, input) {
  const spec = parseRecordInput(input);
  const { paths, rel, abs } = candidateLocation(ctx, spec.id);
  let alreadyRecorded = false;
  if (lstatOrNull(abs) !== null) {
    const existing = readCandidateFile(ctx, spec.id);
    if (existing.canonicalConfig !== spec.canonicalConfig
        || canonicalJSON(existing.traceRefs) !== canonicalJSON(spec.traceRefs)
        || canonicalJSON(existing.evidenceRefs) !== canonicalJSON(spec.evidenceRefs)) {
      throw malformed('candidate id collision with different immutable content');
    }
    alreadyRecorded = true;
  }
  return {
    store: paths.evalRel,
    candidate: spec,
    alreadyRecorded,
    file: { rel, action: alreadyRecorded ? 'unchanged' : 'create' },
  };
}

export function applyRecordCandidate(ctx, input) {
  const spec = parseRecordInput(input);
  return withEvalLock(ctx, 'eval candidate store', () => {
    const { paths, rel, abs } = candidateLocation(ctx, spec.id);
    if (lstatOrNull(abs) !== null) {
      const existing = readCandidateFile(ctx, spec.id);
      if (existing.canonicalConfig !== spec.canonicalConfig
          || canonicalJSON(existing.traceRefs) !== canonicalJSON(spec.traceRefs)
          || canonicalJSON(existing.evidenceRefs) !== canonicalJSON(spec.evidenceRefs)) {
        throw malformed(
          'candidate id collision with different immutable content');
      }
      return {
        store: paths.evalRel,
        candidate: spec,
        alreadyRecorded: true,
        file: { rel, action: 'unchanged' },
      };
    }
    mkdirpVerified(paths.rootAbs, paths.candidatesAbs);
    writeStateFile(paths, abs, candidateRecordBytes(spec));
    return {
      store: paths.evalRel,
      candidate: spec,
      alreadyRecorded: false,
      file: { rel, action: 'create' },
    };
  });
}

export function prepareActivateCandidate(ctx, candidateId, evidenceRefInput) {
  const id = validateCandidateId(candidateId);
  const evidenceRef = validateEvidenceRef(evidenceRefInput);
  const state = loadRegistryState(ctx);
  const candidate = readCandidateFile(ctx, id);
  if (state.active !== null) {
    throw err('INVALID_STATE',
      'an active eval candidate already exists; promote through eval promote');
  }
  return {
    store: state.store,
    candidateId: id,
    evidenceRef,
    candidate,
    active: null,
    eventType: 'initial_activation',
  };
}

export function applyActivateCandidate(ctx, candidateId, evidenceRefInput) {
  const id = validateCandidateId(candidateId);
  const evidenceRef = validateEvidenceRef(evidenceRefInput);
  return withEvalLock(ctx, 'eval activation', () => {
    const state = loadRegistryState(ctx);
    readCandidateFile(ctx, id);
    if (state.active !== null) {
      throw err('INVALID_STATE',
        'an active eval candidate already exists; promote through eval promote');
    }
    const at = new Date().toISOString();
    const paths = storePaths(ctx);
    const entry = nextEntryFields(state, {
      eventType: 'initial_activation',
      candidateId: id,
      priorCandidateId: null,
      evidenceRef,
      createdAt: at,
      evaluation: null,
      healthEvidence: null,
      healthCheckStatus: null,
    });
    validateNewEntry(ctx, entry, state.lastHash);
    writeAudit(ctx, paths, [...state.entries, entry]);
    writeActive(paths, id, at);
    return {
      store: state.store,
      eventType: 'initial_activation',
      candidateId: id,
      evidenceRef,
      activeBefore: null,
      activeAfter: id,
      auditSeq: entry.seq,
    };
  });
}

function assertActiveBaseline(state, parsed) {
  if (state.active === null) {
    throw err('INVALID_STATE', 'no active eval baseline configuration');
  }
  if (state.active !== parsed.baselineId) {
    throw err('INVALID_STATE',
      'baseline is not the active eval configuration');
  }
}

function buildEvaluation(parsed) {
  return {
    candidateId: parsed.candidateId,
    baselineId: parsed.baselineId,
    evaluator: EVALUATOR,
    seeds: parsed.seeds,
    samples: parsed.samples,
    policy: parsed.policy,
    comparison: parsed.comparison,
  };
}

function promoteResult(state, parsed, decision, extra) {
  return {
    store: state.store,
    eventType: decision.eventType,
    promoted: decision.promoted,
    rolledBack: decision.rolledBack,
    failures: [...decision.failures],
    evaluation: buildEvaluation(parsed),
    healthEvidence: decision.healthCheckStatus === null
      ? null : parsed.healthEvidence,
    healthCheckStatus: decision.healthCheckStatus,
    activeBefore: state.active,
    activeAfter: decision.promoted ? parsed.candidateId : state.active,
    auditSeq: extra.auditSeq,
  };
}

export function preparePromote(ctx, input) {
  const parsed = parsePromotionInput(input);
  const state = loadRegistryState(ctx);
  readCandidateFile(ctx, parsed.candidateId);
  readCandidateFile(ctx, parsed.baselineId);
  assertActiveBaseline(state, parsed);
  const decision = promotionDecision(parsed);
  return promoteResult(state, parsed, decision, { auditSeq: null });
}

export function applyPromote(ctx, input) {
  const parsed = parsePromotionInput(input);
  return withEvalLock(ctx, 'eval promotion', () => {
    const state = loadRegistryState(ctx);
    readCandidateFile(ctx, parsed.candidateId);
    readCandidateFile(ctx, parsed.baselineId);
    assertActiveBaseline(state, parsed);
    const decision = promotionDecision(parsed);
    const at = new Date().toISOString();
    const paths = storePaths(ctx);
    const storedHealth = decision.healthCheckStatus === null
      ? null : parsed.healthEvidence;
    const entry = nextEntryFields(state, {
      eventType: decision.eventType,
      candidateId: parsed.candidateId,
      priorCandidateId: parsed.baselineId,
      evidenceRef: parsed.evidenceRef,
      createdAt: at,
      evaluation: buildEvaluation(parsed),
      healthEvidence: storedHealth,
      healthCheckStatus: decision.healthCheckStatus,
    });
    validateNewEntry(ctx, entry, state.lastHash);
    writeAudit(ctx, paths, [...state.entries, entry]);
    if (decision.promoted) {
      writeActive(paths, parsed.candidateId, at);
    }
    return {
      ...promoteResult(state, parsed, decision, { auditSeq: entry.seq }),
      activeAfter: decision.promoted ? parsed.candidateId : state.active,
    };
  });
}

// Rollback restores the candidate that was active before the last
// activation change (initial activation has no prior candidate). The
// restored transition is itself audited with its evidence reference, so a
// later rollback reverses the last rollback.
function rollbackTarget(state) {
  let current = null;
  let previous = null;
  for (const entry of state.entries) {
    if (entry.eventType === 'initial_activation') {
      current = entry.candidateId;
      previous = null;
    } else if (entry.eventType === 'promoted'
        || entry.eventType === 'rollback') {
      previous = current;
      current = entry.candidateId;
    }
  }
  if (current === null || state.active === null) {
    throw err('INVALID_STATE', 'no active eval candidate to roll back');
  }
  if (previous === null) {
    throw err('INVALID_STATE',
      'the active eval candidate has no prior candidate to restore');
  }
  return previous;
}

export function prepareRollback(ctx, evidenceRefInput) {
  const evidenceRef = validateEvidenceRef(evidenceRefInput);
  const state = loadRegistryState(ctx);
  const restoreCandidateId = rollbackTarget(state);
  readCandidateFile(ctx, restoreCandidateId);
  return {
    store: state.store,
    eventType: 'rollback',
    activeBefore: state.active,
    active: restoreCandidateId,
    restoredCandidateId: restoreCandidateId,
    evidenceRef,
  };
}

export function applyRollback(ctx, evidenceRefInput) {
  const evidenceRef = validateEvidenceRef(evidenceRefInput);
  return withEvalLock(ctx, 'eval rollback', () => {
    const state = loadRegistryState(ctx);
    const restoreCandidateId = rollbackTarget(state);
    readCandidateFile(ctx, restoreCandidateId);
    const at = new Date().toISOString();
    const paths = storePaths(ctx);
    const entry = nextEntryFields(state, {
      eventType: 'rollback',
      candidateId: restoreCandidateId,
      priorCandidateId: state.active,
      evidenceRef,
      createdAt: at,
      evaluation: null,
      healthEvidence: null,
      healthCheckStatus: null,
    });
    validateNewEntry(ctx, entry, state.lastHash);
    writeAudit(ctx, paths, [...state.entries, entry]);
    writeActive(paths, restoreCandidateId, at);
    return {
      store: state.store,
      eventType: 'rollback',
      activeBefore: state.active,
      active: restoreCandidateId,
      restoredCandidateId: restoreCandidateId,
      evidenceRef,
      auditSeq: entry.seq,
    };
  });
}

export function readEvalRegistry(ctx) {
  const state = loadRegistryState(ctx);
  const ids = listCandidateIds(ctx);
  const candidates = ids.map((id) => readCandidateFile(ctx, id));
  const eventCounts = {};
  let evaluations = 0;
  for (const entry of state.entries) {
    if (entry.evaluation !== null) evaluations += 1;
    eventCounts[entry.eventType] = (eventCounts[entry.eventType] ?? 0) + 1;
  }
  return {
    store: state.store,
    active: state.active,
    candidates,
    audit: state.entries,
    summary: {
      candidates: candidates.length,
      evaluations,
      events: state.entries.length,
      lastSeq: state.entries.length,
      eventCounts,
    },
  };
}
