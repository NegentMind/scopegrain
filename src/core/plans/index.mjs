// SPDX-License-Identifier: Apache-2.0
// Plan records: atomic creation of a dependency DAG plus its task files.
// preparePlan is read-only; applyPlan (bootstrap) performs exclusive writes.
// Stored plans and tasks are validated on every read; dependency readiness
// is computed from actual task state, never cached.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err, toErrorPayload } from '../errors.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  removeIfExists, renameSyncWithRetry } from '../fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../locks.mjs';
import {
  assertDestination, resolveInside,
} from '../paths.mjs';
import { loadPolicy, loadLimits } from '../policy.mjs';
import {
  buildTaskRecord, DATA_CLASSIFICATIONS, getTask, listTasks,
  nextTaskSlug, normalizeTaskInput, validateBlastRadiusShape,
  validateBudgetShape, validateSharedContext, validateTagsShape,
  validateTaskShape,
} from '../tasks.mjs';
import { canonicalDigest, canonicalJSON } from '../digests.mjs';
import { estimateJson, TOKEN_ESTIMATOR } from '../tokens.mjs';
import { getArtifact, isCanonicalTime, prepareArtifact } from '../artifacts.mjs';
import { appendWorklog, listGoals, readWorklog } from '../worklog.mjs';
import { getSpecification } from '../specifications.mjs';
import { allScenarioRefs, planCarriesFormalPair }
  from '../methodology-data.mjs';
import {
  applyPlan as applyExclusiveFiles, preflightPlan,
} from '../bootstrap.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
} from '../journal.mjs';
import {
  assertRecordObject, authorizeScope, bindOwnedStore, cloneRecordJSON,
  normalizeOwnedInput, ownedDocumentBytes, ownedScope, parseOwnedJson,
  readOwnedCurrent, resolveWorkspaceState, sha256Hex,
  validateChainOwnership, walkOwnedIndex,
} from '../owned-chain.mjs';

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TRIAGE_DECISIONS = new Set(['do', 'defer', 'skip', 'blocked']);
const CYNEFIN_DOMAINS = new Set(
  ['clear', 'complicated', 'complex', 'chaotic', 'confused']);
const RISK_GRADES = new Set(['low', 'medium', 'high']);
const APPETITES = new Set(['hours', 'day', 'days', 'weeks']);
// Task V3 fields a plan task entry may forward to its task record.
// 'dependsOn' is intentionally excluded: inside a plan it names plan
// keys (the DAG), not task-record UUIDs.
const TASK_V3_FORWARD = [
  'backlog', 'priority', 'severity', 'type', 'effort', 'estimate',
  'source', 'relations', 'goalIds', 'analysis', 'steps', 'notes',
  'skills', 'uncertainty', 'allowedTools', 'requiredCapabilities',
  'agentRole', 'expectedOutputs', 'sideEffects', 'executionType',
  'outputContract', 'reviewRubric', 'fallback', 'contextInheritance',
  'modelTier', 'directives', 'sharedContext', 'dataClassification',
  'tags', 'blastRadius',
];
const PLAN_V3_KEYS = new Set([
  'triage', 'appetite', 'cynefin', 'riskRegister', 'premortem',
  'stopConditions', 'budget',
]);
// Additive V3 extension keys: tolerated on stored V3 records that predate
// them, validated when present, emitted with defaults whenever a plan is
// written as V3. Never required by the stored shape — the required set is
// PLAN_V3_KEYS and stays frozen.
const PLAN_V3_EXT_KEYS = new Set([
  'request', 'planType', 'trigger', 'acceptanceCriteria', 'deliverables',
  'synthesisStrategy', 'replanPolicy', 'executiveSummary',
  'autonomyPolicy', 'concurrencyPolicy', 'ttlSeconds', 'supersedes',
  'version', 'createKey', 'ioBindings', 'directives', 'sharedContext',
  'dataClassification', 'waveOrder', 'aggregateRisk', 'closeContract',
  'standingAuthorizations',
]);
// Non-null defaults emitted on write; every other ext key defaults to null.
const PLAN_V3_EXT_DEFAULTS = { version: 1 };
// Optional per-member annotations (V3 layer): validated when present on
// input and stored members, emitted with null defaults on V3 writes.
const PLAN_MEMBER_EXT_KEYS = new Set(
  ['rationale', 'parameterOverrides', 'instructionPatches',
    'wave', 'lane', 'origin', 'blocking']);
// Per-member plan-brief metadata restored from the legacy planning
// contract. These fields describe why/how the planner admitted the member;
// they stay on the plan entry and are not copied into the task record.
const PLAN_MEMBER_BRIEF_KEYS = new Set([
  'premortem', 'stopConditions', 'cynefin', 'riskRegister',
  'gateJustification', 'verifiedEvidence', 'isItNow',
]);
const PLAN_MEMBER_ALL_EXT_KEYS = new Set([
  ...PLAN_MEMBER_EXT_KEYS, ...PLAN_MEMBER_BRIEF_KEYS,
]);
const EFFORT_ORDER = new Map(
  ['hours', 'day', 'days', 'weeks'].map((v, i) => [v, i]));
const PLAN_TYPES = new Set(['static', 'dynamic', 'hybrid']);
const TRIGGER_KINDS = new Set(['manual', 'scheduled', 'event', 'derived']);
const SYNTHESIS_STRATEGIES = new Set(
  ['last-task', 'aggregate', 'summarizer', 'manual']);
const REPLAN_POLICIES = new Set(
  ['strict-abort', 'insert-remediation', 'prune-branch', 'manual']);
const AUTONOMY_POLICIES = new Set(
  ['full-auto', 'approve-first', 'gate-on-critical']);
const CONCURRENCY_POLICIES = new Set(
  ['allow-parallel', 'queue', 'cancel-replace']);
// Declared execution cohorts are labels, not DAG edges. Uppercase legacy
// spellings such as W15 are valid; the label itself carries no ordering —
// only its position in plan.waveOrder does.
const WAVE_LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLOSE_REQUIREMENT_MODES = new Set(['required', 'optional']);
const CLOSE_REVIEW_MODES = new Set(
  ['independent-required', 'owner-waiver-allowed']);
export const OWNER_DECISION_BLOCKING_CLASS = 'owner-decision';
const BLOCKING_STATUSES = new Set(['pending', 'resolved']);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const PLAN_INPUT_KEYS = new Set(
  ['key', 'title', 'authorContext', 'tasks', 'specId', 'designId',
    ...PLAN_V3_KEYS, ...PLAN_V3_EXT_KEYS]);
const PLAN_TASK_KEYS = new Set(
  ['key', 'title', 'contract', 'scope', 'dependsOn', 'scenarioRefs',
    'triage', 'triageReason', 'methodology', ...TASK_V3_FORWARD,
    ...PLAN_MEMBER_ALL_EXT_KEYS]);
const PLAN_KEYS = new Set([
  'schemaVersion', 'key', 'title', 'authorContext', 'inputDigest',
  'tasks', 'createdAt', 'specId', 'designId', ...PLAN_V3_KEYS,
  ...PLAN_V3_EXT_KEYS,
]);

function validateTriageEntry(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_PLAN', `${label} must be an object`);
  }
  for (const k of Object.keys(value)) {
    if (!['decision', 'reason'].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (!TRIAGE_DECISIONS.has(value.decision)) {
    throw err('INVALID_PLAN',
      `${label}.decision must be do|defer|skip|blocked`);
  }
  if (value.reason !== undefined && value.reason !== null
      && typeof value.reason !== 'string') {
    throw err('INVALID_PLAN', `${label}.reason must be a string`);
  }
  return { decision: value.decision, reason: value.reason ?? null };
}

function validateRiskRegister(value, label, code = 'INVALID_PLAN') {
  if (!Array.isArray(value)) {
    throw err(code, `${label} must be an array`);
  }
  return value.map((r, i) => {
    const rl = `${label}[${i}]`;
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw err(code, `${rl} must be an object`);
    }
    for (const k of Object.keys(r)) {
      if (!['risk', 'likelihood', 'impact', 'mitigation', 'trigger']
        .includes(k)) {
        throw err('UNKNOWN_KEY', `${rl} received unknown key '${k}'`);
      }
    }
    if (typeof r.risk !== 'string' || r.risk.trim() === '') {
      throw err(code, `${rl}.risk must be a non-empty string`);
    }
    for (const g of ['likelihood', 'impact']) {
      if (r[g] !== undefined && r[g] !== null && !RISK_GRADES.has(r[g])) {
        throw err(code, `${rl}.${g} must be low|medium|high`);
      }
    }
    for (const g of ['mitigation', 'trigger']) {
      if (r[g] !== undefined && r[g] !== null
          && typeof r[g] !== 'string') {
        throw err(code, `${rl}.${g} must be a string`);
      }
    }
    return {
      risk: r.risk, likelihood: r.likelihood ?? null,
      impact: r.impact ?? null, mitigation: r.mitigation ?? null,
      trigger: r.trigger ?? null,
    };
  });
}

// Direction metadata accepts either a calendar date (legacy planning
// notation, yyyy-mm-dd) or a canonical ISO timestamp. The value is stored
// verbatim; no timezone normalization is invented.
function isDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(ms)
    && new Date(ms).toISOString().slice(0, 10) === value;
}

function isPlanDate(value) {
  return isDateOnly(value) || isCanonicalTime(value);
}

function validatePlanDate(value, label, code) {
  if (!isPlanDate(value)) {
    throw err(code,
      `${label} must be a yyyy-mm-dd date or canonical ISO timestamp`);
  }
  return value;
}

function planDateMs(value) {
  return Date.parse(isDateOnly(value) ? `${value}T00:00:00.000Z` : value);
}

function validateWaveOrder(value, label, code) {
  if (!Array.isArray(value) || value.length === 0
      || value.length > loadLimits().maxPlanTasks) {
    throw err(code,
      `${label} must contain 1..${loadLimits().maxPlanTasks} wave labels`);
  }
  const seen = new Set();
  return value.map((wave, i) => {
    if (typeof wave !== 'string' || !WAVE_LABEL_RE.test(wave)) {
      throw err(code,
        `${label}[${i}] must match ${WAVE_LABEL_RE}`);
    }
    if (seen.has(wave)) {
      throw err(code, `${label} duplicates wave '${wave}'`);
    }
    seen.add(wave);
    return wave;
  });
}

// aggregateRisk is the planner/owner's declared whole-plan judgement. It is
// deliberately not derived from riskRegister: the register itemizes discrete
// risks, while interactions between them can make the plan-level posture
// higher (or explicitly lower) than any single row.
function validateAggregateRisk(value, label, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object`);
  }
  for (const k of Object.keys(value)) {
    if (!['level', 'rationale', 'assessedAt', 'assessedBy'].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (!RISK_GRADES.has(value.level)) {
    throw err(code, `${label}.level must be low|medium|high`);
  }
  if (typeof value.rationale !== 'string' || value.rationale.trim() === '') {
    throw err(code, `${label}.rationale must be a non-empty string`);
  }
  if (value.assessedAt !== undefined && value.assessedAt !== null) {
    validatePlanDate(value.assessedAt, `${label}.assessedAt`, code);
  }
  if (value.assessedBy !== undefined && value.assessedBy !== null
      && (typeof value.assessedBy !== 'string'
        || value.assessedBy.trim() === '')) {
    throw err(code, `${label}.assessedBy must be a non-empty string or null`);
  }
  return {
    level: value.level, rationale: value.rationale,
    assessedAt: value.assessedAt ?? null,
    assessedBy: value.assessedBy ?? null,
  };
}

// closeContract is uniform close-posture data for every member. It is not
// a command runner and does not weaken transition/methodology gates; those
// layers remain responsible for enforcement. Its free-text requirements stay
// declarative host/reviewer guidance.
function validateCloseContract(value, label, code) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object`);
  }
  const keys = ['appliesTo', 'verification', 'review', 'outcome',
    'requirements', 'notes'];
  for (const k of Object.keys(value)) {
    if (!keys.includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  const appliesTo = value.appliesTo ?? 'all-members';
  if (appliesTo !== 'all-members') {
    throw err(code, `${label}.appliesTo must be 'all-members'`);
  }
  for (const k of ['verification', 'outcome']) {
    if (value[k] !== undefined && value[k] !== null
        && !CLOSE_REQUIREMENT_MODES.has(value[k])) {
      throw err(code, `${label}.${k} must be required|optional or null`);
    }
  }
  if (value.review !== undefined && value.review !== null
      && !CLOSE_REVIEW_MODES.has(value.review)) {
    throw err(code,
      `${label}.review must be independent-required|owner-waiver-allowed or null`);
  }
  if (value.requirements !== undefined && value.requirements !== null
      && (!Array.isArray(value.requirements)
        || !value.requirements.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
    throw err(code,
      `${label}.requirements must be an array of non-empty strings or null`);
  }
  if (value.notes !== undefined && value.notes !== null
      && (typeof value.notes !== 'string' || value.notes.trim() === '')) {
    throw err(code, `${label}.notes must be a non-empty string or null`);
  }
  const requirements = value.requirements ?? null;
  const meaningful = value.verification != null || value.review != null
    || value.outcome != null || (requirements?.length ?? 0) > 0;
  if (!meaningful) {
    throw err(code,
      `${label} must declare at least one requirement or close posture`);
  }
  return {
    appliesTo,
    verification: value.verification ?? null,
    review: value.review ?? null,
    outcome: value.outcome ?? null,
    requirements,
    notes: value.notes ?? null,
  };
}

// standingAuthorizations are references to owner authorization evidence with
// plan-wide scope. They are declarations and audit links, not executable
// grants: actor/reference are declared provenance (never authenticated), and
// approvalId is digest-shaped so the approvals ledger can resolve it,
// but this module intentionally does not import the approval core (which
// already imports plans). Read-side resolution therefore belongs to a
// higher-level integration seam outside this module.
function validateStandingAuthorizations(value, label, code) {
  if (!Array.isArray(value)) {
    throw err(code, `${label} must be an array`);
  }
  const seen = new Set();
  return value.map((a, i) => {
    const al = `${label}[${i}]`;
    if (a === null || typeof a !== 'object' || Array.isArray(a)) {
      throw err(code, `${al} must be an object`);
    }
    const keys = ['id', 'actor', 'reference', 'approvalId', 'scope',
      'issuedAt', 'expiresAt', 'note'];
    for (const k of Object.keys(a)) {
      if (!keys.includes(k)) {
        throw err('UNKNOWN_KEY', `${al} received unknown key '${k}'`);
      }
    }
    if (typeof a.id !== 'string' || !KEY_RE.test(a.id)) {
      throw err(code, `${al}.id must match ${KEY_RE}`);
    }
    if (seen.has(a.id)) {
      throw err(code, `${label} duplicates authorization id '${a.id}'`);
    }
    seen.add(a.id);
    for (const k of ['actor', 'reference']) {
      if (typeof a[k] !== 'string' || a[k].trim() === '') {
        throw err(code, `${al}.${k} must be a non-empty string`);
      }
    }
    if (a.approvalId !== undefined && a.approvalId !== null
        && (typeof a.approvalId !== 'string'
          || !SHA256_HEX_RE.test(a.approvalId))) {
      throw err(code, `${al}.approvalId must be a sha256 hex digest or null`);
    }
    const scope = a.scope ?? 'plan';
    if (scope !== 'plan') {
      throw err(code, `${al}.scope must be 'plan'`);
    }
    if (a.issuedAt === undefined || a.issuedAt === null) {
      throw err(code, `${al}.issuedAt is required`);
    }
    validatePlanDate(a.issuedAt, `${al}.issuedAt`, code);
    if (a.expiresAt !== undefined && a.expiresAt !== null) {
      validatePlanDate(a.expiresAt, `${al}.expiresAt`, code);
      if (planDateMs(a.expiresAt) < planDateMs(a.issuedAt)) {
        throw err(code, `${al}.expiresAt must not precede issuedAt`);
      }
    }
    if (a.note !== undefined && a.note !== null
        && (typeof a.note !== 'string' || a.note.trim() === '')) {
      throw err(code, `${al}.note must be a non-empty string or null`);
    }
    return {
      id: a.id, actor: a.actor, reference: a.reference,
      approvalId: a.approvalId?.toLowerCase() ?? null,
      scope, issuedAt: a.issuedAt, expiresAt: a.expiresAt ?? null,
      note: a.note ?? null,
    };
  });
}

function completePlanV3(v3) {
  const out = { ...v3 };
  for (const k of PLAN_V3_KEYS) {
    if (out[k] === undefined) out[k] = null;
  }
  for (const k of PLAN_V3_EXT_KEYS) {
    if (out[k] === undefined) out[k] = PLAN_V3_EXT_DEFAULTS[k] ?? null;
  }
  return out;
}

// Plan-level semantic layer (schemaVersion 3): the legacy plan file's
// triage gate, appetite, Cynefin classification, risk register, pre-mortem,
// stop conditions and budget — normalized identically at input and at
// stored-shape validation.
function normalizePlanV3(input, taskKeys, errorFn) {
  const has = (k) => input[k] !== undefined;
  const v3 = {};
  if (has('triage')) {
    if (input.triage !== null
        && (typeof input.triage !== 'object' || Array.isArray(input.triage))) {
      throw errorFn('triage must be an object map taskKey->{decision,reason}');
    }
    if (input.triage !== null) {
      const clean = {};
      for (const k of Object.keys(input.triage)) {
        if (!taskKeys.has(k)) {
          throw errorFn(`triage references unknown task key '${k}'`);
        }
        clean[k] = validateTriageEntry(input.triage[k], `triage['${k}']`);
      }
      v3.triage = clean;
    } else v3.triage = null;
  }
  if (has('appetite')) {
    if (input.appetite !== null && !APPETITES.has(input.appetite)) {
      throw errorFn('appetite must be hours|day|days|weeks or null');
    }
    v3.appetite = input.appetite;
  }
  if (has('cynefin')) {
    if (input.cynefin !== null && !CYNEFIN_DOMAINS.has(input.cynefin)) {
      throw errorFn(
        'cynefin must be clear|complicated|complex|chaotic|confused or null');
    }
    v3.cynefin = input.cynefin;
  }
  if (has('riskRegister')) {
    v3.riskRegister = input.riskRegister === null ? null
      : validateRiskRegister(input.riskRegister, 'riskRegister');
  }
  if (has('premortem')) {
    if (input.premortem !== null && typeof input.premortem !== 'string') {
      throw errorFn('premortem must be a string or null');
    }
    v3.premortem = input.premortem;
  }
  if (has('stopConditions')) {
    if (input.stopConditions !== null
        && (!Array.isArray(input.stopConditions)
          || !input.stopConditions.every((s) => typeof s === 'string'))) {
      throw errorFn('stopConditions must be an array of strings or null');
    }
    v3.stopConditions = input.stopConditions;
  }
  if (has('budget')) {
    v3.budget = input.budget === null ? null
      : validateBudgetShape(input.budget, 'budget', 'INVALID_PLAN');
  }
  if (has('request')) {
    if (input.request !== null
        && (typeof input.request !== 'string'
          || input.request.trim() === '')) {
      throw errorFn('request must be a non-empty string or null');
    }
    v3.request = input.request;
  }
  if (has('planType')) {
    if (input.planType !== null && !PLAN_TYPES.has(input.planType)) {
      throw errorFn('planType must be static|dynamic|hybrid or null');
    }
    v3.planType = input.planType;
  }
  if (has('trigger')) {
    v3.trigger = input.trigger === null ? null
      : validatePlanTrigger(input.trigger, 'trigger');
  }
  if (has('acceptanceCriteria')) {
    if (input.acceptanceCriteria !== null
        && (!Array.isArray(input.acceptanceCriteria)
          || !input.acceptanceCriteria.every(
            (s) => typeof s === 'string' && s.trim() !== ''))) {
      throw errorFn(
        'acceptanceCriteria must be an array of non-empty strings or null');
    }
    v3.acceptanceCriteria = input.acceptanceCriteria;
  }
  if (has('deliverables')) {
    v3.deliverables = input.deliverables === null ? null
      : validatePlanDeliverables(input.deliverables, 'deliverables');
  }
  if (has('synthesisStrategy')) {
    if (input.synthesisStrategy !== null
        && !SYNTHESIS_STRATEGIES.has(input.synthesisStrategy)) {
      throw errorFn(
        'synthesisStrategy must be last-task|aggregate|summarizer|manual or null');
    }
    v3.synthesisStrategy = input.synthesisStrategy;
  }
  if (has('replanPolicy')) {
    if (input.replanPolicy !== null
        && !REPLAN_POLICIES.has(input.replanPolicy)) {
      throw errorFn(
        'replanPolicy must be strict-abort|insert-remediation|prune-branch|manual or null');
    }
    v3.replanPolicy = input.replanPolicy;
  }
  if (has('executiveSummary')) {
    if (input.executiveSummary !== null
        && (typeof input.executiveSummary !== 'string'
          || input.executiveSummary.trim() === '')) {
      throw errorFn('executiveSummary must be a non-empty string or null');
    }
    v3.executiveSummary = input.executiveSummary;
  }
  if (has('autonomyPolicy')) {
    if (input.autonomyPolicy !== null
        && !AUTONOMY_POLICIES.has(input.autonomyPolicy)) {
      throw errorFn(
        'autonomyPolicy must be full-auto|approve-first|gate-on-critical or null');
    }
    v3.autonomyPolicy = input.autonomyPolicy;
  }
  if (has('concurrencyPolicy')) {
    if (input.concurrencyPolicy !== null
        && !CONCURRENCY_POLICIES.has(input.concurrencyPolicy)) {
      throw errorFn(
        'concurrencyPolicy must be allow-parallel|queue|cancel-replace or null');
    }
    v3.concurrencyPolicy = input.concurrencyPolicy;
  }
  if (has('ttlSeconds')) {
    if (input.ttlSeconds !== null
        && (!Number.isSafeInteger(input.ttlSeconds)
          || input.ttlSeconds < 0)) {
      throw errorFn('ttlSeconds must be an integer >= 0 or null');
    }
    v3.ttlSeconds = input.ttlSeconds;
  }
  if (has('supersedes')) {
    if (input.supersedes !== null
        && (typeof input.supersedes !== 'string'
          || !KEY_RE.test(input.supersedes))) {
      throw errorFn('supersedes must be a plan key or null');
    }
    v3.supersedes = input.supersedes;
  }
  if (has('version')) {
    if (input.version !== null
        && (!Number.isSafeInteger(input.version) || input.version < 1)) {
      throw errorFn('version must be an integer >= 1 or null');
    }
    v3.version = input.version ?? null;
  }
  if (has('createKey')) {
    if (input.createKey !== null
        && (typeof input.createKey !== 'string'
          || input.createKey.trim() === '')) {
      throw errorFn('createKey must be a non-empty string or null');
    }
    v3.createKey = input.createKey;
  }
  if (has('ioBindings')) {
    v3.ioBindings = input.ioBindings === null ? null
      : validateIoBindings(input.ioBindings, 'ioBindings', taskKeys);
  }
  if (has('directives')) {
    if (input.directives !== null && (!Array.isArray(input.directives)
        || !input.directives.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
      throw errorFn(
        'directives must be an array of non-empty strings or null');
    }
    v3.directives = input.directives;
  }
  if (has('sharedContext')) {
    v3.sharedContext = input.sharedContext === null ? null
      : validateSharedContext(input.sharedContext, 'sharedContext',
        'INVALID_PLAN');
  }
  if (has('dataClassification')) {
    if (input.dataClassification !== null
        && !DATA_CLASSIFICATIONS.has(input.dataClassification)) {
      throw errorFn(
        'dataClassification must be public|internal|confidential|pii or null');
    }
    v3.dataClassification = input.dataClassification;
  }
  if (has('waveOrder')) {
    v3.waveOrder = input.waveOrder === null ? null
      : validateWaveOrder(input.waveOrder, 'waveOrder', 'INVALID_PLAN');
  }
  if (has('aggregateRisk')) {
    v3.aggregateRisk = input.aggregateRisk === null ? null
      : validateAggregateRisk(input.aggregateRisk, 'aggregateRisk',
        'INVALID_PLAN');
  }
  if (has('closeContract')) {
    v3.closeContract = input.closeContract === null ? null
      : validateCloseContract(input.closeContract, 'closeContract',
        'INVALID_PLAN');
  }
  if (has('standingAuthorizations')) {
    v3.standingAuthorizations = input.standingAuthorizations === null ? null
      : validateStandingAuthorizations(input.standingAuthorizations,
        'standingAuthorizations', 'INVALID_PLAN');
  }
  // Any V3-layer input upgrades the document to a complete V3 shape. Null
  // is the explicit "not declared" value for both core and extension tiers.
  return Object.keys(v3).length ? completePlanV3(v3) : null;
}

function validatePlanTrigger(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_PLAN', `${label} must be an object or null`);
  }
  for (const k of Object.keys(value)) {
    if (!['kind', 'ref'].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (!TRIGGER_KINDS.has(value.kind)) {
    throw err('INVALID_PLAN',
      `${label}.kind must be manual|scheduled|event|derived`);
  }
  if (value.ref !== undefined && value.ref !== null
      && typeof value.ref !== 'string') {
    throw err('INVALID_PLAN', `${label}.ref must be a string or null`);
  }
  return { kind: value.kind, ref: value.ref ?? null };
}

function validateWaveLaneLabel(value, label, code) {
  if (value !== null && (typeof value !== 'string'
      || !WAVE_LABEL_RE.test(value))) {
    throw err(code, `${label} must match ${WAVE_LABEL_RE} or be null`);
  }
  return value;
}

// Member provenance. `original` is an explicit declaration, not a default:
// null means the plan does not know/declare the origin. A residual member
// must carry both the cause and the date it was discovered mid-execution.
function validateMemberOrigin(value, label, code) {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object or null`);
  }
  for (const k of Object.keys(value)) {
    if (!['kind', 'cause', 'discoveredAt'].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (value.kind !== 'original' && value.kind !== 'residual') {
    throw err(code, `${label}.kind must be original|residual`);
  }
  if (value.kind === 'original') {
    if ((value.cause !== undefined && value.cause !== null)
        || (value.discoveredAt !== undefined
          && value.discoveredAt !== null)) {
      throw err(code,
        `${label} original may not carry cause or discoveredAt`);
    }
    return { kind: 'original', cause: null, discoveredAt: null };
  }
  if (typeof value.cause !== 'string' || value.cause.trim() === '') {
    throw err(code, `${label}.cause is required for residual members`);
  }
  if (value.discoveredAt === undefined || value.discoveredAt === null) {
    throw err(code, `${label}.discoveredAt is required for residual members`);
  }
  validatePlanDate(value.discoveredAt, `${label}.discoveredAt`, code);
  return {
    kind: 'residual', cause: value.cause,
    discoveredAt: value.discoveredAt,
  };
}

// Plan-level owner escalation annotation. This intentionally does NOT mutate
// task disposition: tasks.mjs owns lifecycle dispositions, while a plan can
// already explain why a member is waiting on an owner design decision.
function validateMemberBlocking(value, label, code) {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object or null`);
  }
  const keys = ['class', 'reason', 'since', 'decisionRef', 'status',
    'resolution'];
  for (const k of Object.keys(value)) {
    if (!keys.includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (value.class !== OWNER_DECISION_BLOCKING_CLASS) {
    throw err(code, `${label}.class must be owner-decision`);
  }
  if (typeof value.reason !== 'string' || value.reason.trim() === '') {
    throw err(code, `${label}.reason must be a non-empty string`);
  }
  const status = value.status ?? 'pending';
  if (!BLOCKING_STATUSES.has(status)) {
    throw err(code, `${label}.status must be pending|resolved`);
  }
  if (value.since !== undefined && value.since !== null) {
    validatePlanDate(value.since, `${label}.since`, code);
  }
  if (value.decisionRef !== undefined && value.decisionRef !== null
      && (typeof value.decisionRef !== 'string'
        || value.decisionRef.trim() === '')) {
    throw err(code, `${label}.decisionRef must be a non-empty string or null`);
  }
  if (value.resolution !== undefined && value.resolution !== null
      && (typeof value.resolution !== 'string'
        || value.resolution.trim() === '')) {
    throw err(code, `${label}.resolution must be a non-empty string or null`);
  }
  if (status === 'resolved'
      && (typeof value.resolution !== 'string'
        || value.resolution.trim() === '')) {
    throw err(code, `${label}.resolution is required when status is resolved`);
  }
  if (status === 'pending' && value.resolution != null) {
    throw err(code, `${label}.resolution requires status resolved`);
  }
  return {
    class: OWNER_DECISION_BLOCKING_CLASS,
    reason: value.reason,
    since: value.since ?? null,
    decisionRef: value.decisionRef ?? null,
    status,
    resolution: value.resolution ?? null,
  };
}

// Per-member annotation validators shared by input and stored-shape
// validation. code is INVALID_PLAN at input and PLAN_MALFORMED on disk.
function validatePlanMemberExt(t, label, code) {
  const out = {};
  if (t.rationale !== undefined) {
    if (t.rationale !== null
        && (typeof t.rationale !== 'string' || t.rationale.trim() === '')) {
      throw err(code,
        `${label}.rationale must be a non-empty string or null`);
    }
    out.rationale = t.rationale;
  }
  if (t.parameterOverrides !== undefined) {
    if (t.parameterOverrides !== null
        && (typeof t.parameterOverrides !== 'object'
          || Array.isArray(t.parameterOverrides)
          || !Object.values(t.parameterOverrides).every(
            (v) => ['string', 'number', 'boolean'].includes(typeof v)))) {
      throw err(code,
        `${label}.parameterOverrides must be an object of scalar values or null`);
    }
    out.parameterOverrides = t.parameterOverrides;
  }
  if (t.instructionPatches !== undefined) {
    if (t.instructionPatches !== null
        && (!Array.isArray(t.instructionPatches)
          || !t.instructionPatches.every(
            (s) => typeof s === 'string' && s.trim() !== ''))) {
      throw err(code,
        `${label}.instructionPatches must be an array of non-empty strings or null`);
    }
    out.instructionPatches = t.instructionPatches;
  }
  if (t.wave !== undefined) {
    out.wave = validateWaveLaneLabel(t.wave, `${label}.wave`, code);
  }
  if (t.lane !== undefined) {
    out.lane = validateWaveLaneLabel(t.lane, `${label}.lane`, code);
  }
  if (t.origin !== undefined) {
    out.origin = validateMemberOrigin(t.origin, `${label}.origin`, code);
  }
  if (t.blocking !== undefined) {
    out.blocking = validateMemberBlocking(t.blocking, `${label}.blocking`, code);
  }
  return out;
}

// Per-member plan-brief metadata. These are deliberately free-form strings
// where the planning prompt asks for a reasoned answer; the harness validates
// shape and preserves evidence, but does not infer truth or booleans from it.
function validatePlanMemberBrief(t, label, code) {
  const out = {};
  const nonEmptyText = (k) => {
    if (t[k] === undefined) return;
    if (t[k] !== null
        && (typeof t[k] !== 'string' || t[k].trim() === '')) {
      throw err(code, `${label}.${k} must be a non-empty string or null`);
    }
    out[k] = t[k];
  };
  for (const k of ['premortem', 'gateJustification', 'verifiedEvidence',
    'isItNow']) nonEmptyText(k);
  if (t.stopConditions !== undefined) {
    if (t.stopConditions !== null
        && (!Array.isArray(t.stopConditions)
          || !t.stopConditions.every(
            (s) => typeof s === 'string' && s.trim() !== ''))) {
      throw err(code,
        `${label}.stopConditions must be an array of non-empty strings or null`);
    }
    out.stopConditions = t.stopConditions;
  }
  if (t.cynefin !== undefined) {
    if (t.cynefin !== null && !CYNEFIN_DOMAINS.has(t.cynefin)) {
      throw err(code,
        `${label}.cynefin must be clear|complicated|complex|chaotic|confused or null`);
    }
    out.cynefin = t.cynefin;
  }
  if (t.riskRegister !== undefined) {
    out.riskRegister = t.riskRegister === null ? null
      : validateRiskRegister(t.riskRegister, `${label}.riskRegister`, code);
  }
  return out;
}

// Declarative output->input wiring between members: each binding names
// the producer member (from.output) feeding a consumer member input
// (to.input). The harness validates references and shape only — hosts
// resolve and evaluate the bindings at run time.
function validateIoBindings(value, label, memberKeys) {
  if (!Array.isArray(value)) {
    throw err('INVALID_PLAN', `${label} must be an array or null`);
  }
  const seen = new Set();
  return value.map((b, i) => {
    const bl = `${label}[${i}]`;
    if (b === null || typeof b !== 'object' || Array.isArray(b)) {
      throw err('INVALID_PLAN', `${bl} must be an object`);
    }
    for (const k of Object.keys(b)) {
      if (!['to', 'input', 'from', 'output'].includes(k)) {
        throw err('UNKNOWN_KEY', `${bl} received unknown key '${k}'`);
      }
    }
    for (const k of ['to', 'input', 'from', 'output']) {
      if (typeof b[k] !== 'string' || b[k].trim() === '') {
        throw err('INVALID_PLAN', `${bl}.${k} must be a non-empty string`);
      }
    }
    for (const k of ['to', 'from']) {
      if (!memberKeys.has(b[k])) {
        throw err('INVALID_PLAN',
          `${bl}.${k} references unknown task key '${b[k]}'`);
      }
    }
    if (b.to === b.from) {
      throw err('INVALID_PLAN',
        `${bl} binds member '${b.to}' to itself`);
    }
    const pair = `${b.to}|${b.input}`;
    if (seen.has(pair)) {
      throw err('INVALID_PLAN',
        `${bl} duplicates binding to '${b.to}.${b.input}'`);
    }
    seen.add(pair);
    return { to: b.to, input: b.input, from: b.from, output: b.output };
  });
}

// Same entry shape as task expectedOutputs: a canonical path the plan
// promises to leave behind, plus optional existence hints for the host.
function validatePlanDeliverables(value, label) {
  if (!Array.isArray(value)) {
    throw err('INVALID_PLAN',
      `${label} must be an array of deliverable entries or null`);
  }
  return value.map((o, i) => {
    const ol = `${label}[${i}]`;
    if (o === null || typeof o !== 'object' || Array.isArray(o)) {
      throw err('INVALID_PLAN', `${ol} must be an object`);
    }
    for (const k of Object.keys(o)) {
      if (!['path', 'mustExist', 'mustBeNonEmpty'].includes(k)) {
        throw err('UNKNOWN_KEY', `${ol} received unknown key '${k}'`);
      }
    }
    if (typeof o.path !== 'string' || o.path.trim() === '') {
      throw err('INVALID_PLAN', `${ol}.path must be a non-empty string`);
    }
    for (const k of ['mustExist', 'mustBeNonEmpty']) {
      if (o[k] !== undefined && typeof o[k] !== 'boolean') {
        throw err('INVALID_PLAN', `${ol}.${k} must be a boolean`);
      }
    }
    const item = {
      path: assertDestination(o.path, `${ol}.path`),
    };
    if (o.mustExist !== undefined) item.mustExist = o.mustExist;
    if (o.mustBeNonEmpty !== undefined) {
      item.mustBeNonEmpty = o.mustBeNonEmpty;
    }
    return item;
  });
}
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUUID = (v) => typeof v === 'string' && UUID_RE.test(v);

export function plansDirAbs(ctx) {
  return resolveInside(ctx.projectRoot, ctx.config.paths.plans, 'paths.plans');
}

export function planFileAbs(ctx, key) {
  return path.join(plansDirAbs(ctx), `${key}.json`);
}

// Bounded creation lock (task 261): one verified token lock per plans
// directory serializes plan createKey check + file writes across
// processes (legacy CLI apply and the owned store alike). Live holders
// are never reclaimed; contenders fail fast with typed PLAN_LOCKED and
// write nothing. Not a .json record, so listings never see it.
export function planCreationLockPath(ctx) {
  return path.join(plansDirAbs(ctx), '.create.lock');
}

export function acquirePlanCreationLock(ctx) {
  mkdirpSync(plansDirAbs(ctx));
  return acquireVerifiedLock(planCreationLockPath(ctx), 'PLAN_LOCKED',
    'another live plan creation holds the creation lock');
}

function requireKey(value, label) {
  if (typeof value !== 'string' || !KEY_RE.test(value)) {
    throw err('INVALID_VALUE',
      `${label} must match ${KEY_RE}`);
  }
  return value;
}

// Cross-field wave consistency. Semantics are deliberately complementary,
// not a replacement scheduler: the dependency DAG remains authoritative for
// eligibility. Declared waves order cohorts for human/host coordination;
// when both ends of a dependency declare waves, the dependency must sit in
// a strictly earlier cohort. A member may remain unassigned, in which case
// the derived scheduler still places it by dependency depth.
function validateDeclaredWaveConsistency(tasks, waveOrder, label, code) {
  const assigned = tasks.filter((t) => t.wave !== undefined
    && t.wave !== null);
  if (assigned.length === 0) return;
  if (!Array.isArray(waveOrder) || waveOrder.length === 0) {
    throw err(code,
      `${label}: member wave assignments require a declared waveOrder`);
  }
  const order = new Map(waveOrder.map((wave, i) => [wave, i]));
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  for (const t of assigned) {
    if (!order.has(t.wave)) {
      throw err(code,
        `${label}: task '${t.key}' uses undeclared wave '${t.wave}'`);
    }
  }
  const depsOf = new Map(tasks.map((t) => [t.key, t.dependsOn ?? []]));
  const transitiveMemo = new Map();
  const transitiveDeps = (key) => {
    if (transitiveMemo.has(key)) return transitiveMemo.get(key);
    const out = new Set();
    const pending = [...(depsOf.get(key) ?? [])];
    // Dedupe before expansion: this terminates even for a cyclic input. The
    // DAG validator remains the authority for reporting the cycle itself.
    while (pending.length > 0) {
      const dep = pending.pop();
      if (out.has(dep)) continue;
      out.add(dep);
      pending.push(...(depsOf.get(dep) ?? []));
    }
    transitiveMemo.set(key, out);
    return out;
  };
  for (const t of tasks) {
    if (t.wave === undefined || t.wave === null) continue;
    for (const depKey of transitiveDeps(t.key)) {
      const dep = byKey.get(depKey);
      if (dep?.wave === undefined || dep?.wave === null) continue;
      if (order.get(dep.wave) >= order.get(t.wave)) {
        throw err(code,
          `${label}: dependency '${depKey}' must be in an earlier wave than '${t.key}'`);
      }
    }
  }
}

// Strict input validation + DAG check. Pure: no file access beyond scope
// resolution inside the project root.
export function validatePlanInput(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_PLAN', 'plan input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!PLAN_INPUT_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `plan input has unknown key '${k}'`);
    }
  }
  const key = requireKey(input.key, 'plan.key');
  const title = typeof input.title === 'string' && input.title.trim() !== ''
    ? input.title
    : (() => { throw err('INVALID_VALUE', 'plan.title must be non-empty'); })();
  const authorContext =
    typeof input.authorContext === 'string' && input.authorContext.trim() !== ''
      ? input.authorContext
      : (() => { throw err('INVALID_VALUE', 'plan.authorContext must be non-empty'); })();
  // Fail fast on plan-level shared fields: the member loop below forwards
  // them into task records before normalizePlanV3 runs, so invalid input
  // must surface here as INVALID_PLAN, not as a task-level error.
  if (input.directives !== undefined && input.directives !== null
      && (!Array.isArray(input.directives)
        || !input.directives.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
    throw err('INVALID_PLAN',
      'plan input directives must be an array of non-empty strings or null');
  }
  if (input.sharedContext !== undefined && input.sharedContext !== null) {
    validateSharedContext(input.sharedContext,
      'plan input sharedContext', 'INVALID_PLAN');
  }
  if (input.dataClassification !== undefined
      && input.dataClassification !== null
      && !DATA_CLASSIFICATIONS.has(input.dataClassification)) {
    throw err('INVALID_PLAN',
      'plan input dataClassification must be public|internal|confidential|pii or null');
  }
  // Optional formal pair: both UUIDs together, design bound to the spec at
  // its current digest — resolved at prepare, stored at V2.
  const hasPair = input.specId !== undefined || input.designId !== undefined;
  let spec = null;
  let design = null;
  if (hasPair) {
    if (!isUUID(input.specId) || !isUUID(input.designId)) {
      throw err('INVALID_ID', 'plan specId and designId must both be UUIDs');
    }
    spec = getSpecification(ctx, input.specId);
    design = getArtifact(ctx, 'design', input.designId);
    if (design.schemaVersion !== 2 || design.data === undefined
        || design.data.specId.toLowerCase() !== spec.id.toLowerCase()
        || design.data.specDigest !== canonicalDigest(spec)) {
      throw err('INVALID_PLAN',
        'design must belong to the referenced spec at its current digest');
    }
  }
  const maxTasks = loadLimits().maxPlanTasks;
  if (!Array.isArray(input.tasks)
      || input.tasks.length === 0 || input.tasks.length > maxTasks) {
    throw err('INVALID_PLAN', `plan.tasks must contain 1..${maxTasks} tasks`);
  }

  const seen = new Set();
  const tasks = input.tasks.map((t, i) => {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      throw err('INVALID_PLAN', `tasks[${i}] is not an object`);
    }
    for (const k of Object.keys(t)) {
      if (!PLAN_TASK_KEYS.has(k)) {
        throw err('UNKNOWN_KEY', `tasks[${i}] has unknown key '${k}'`);
      }
    }
    const tkey = requireKey(t.key, `tasks[${i}].key`);
    if (seen.has(tkey)) {
      throw err('INVALID_PLAN', `duplicate task key '${tkey}'`);
    }
    seen.add(tkey);
    // scenarioRefs requires the plan pair — reject before normalization.
    if (!hasPair && t.scenarioRefs !== undefined) {
      throw err('METHODOLOGY_REQUIRED',
        `tasks[${i}].scenarioRefs requires plan specId+designId`);
    }
    if (t.triage !== undefined && !TRIAGE_DECISIONS.has(t.triage)) {
      throw err('INVALID_PLAN',
        `tasks[${i}].triage must be do|defer|skip|blocked`);
    }
    if (t.triageReason !== undefined
        && typeof t.triageReason !== 'string') {
      throw err('INVALID_PLAN', `tasks[${i}].triageReason must be a string`);
    }
    const memberExt = {
      ...validatePlanMemberExt(t, `tasks[${i}]`, 'INVALID_PLAN'),
      ...validatePlanMemberBrief(t, `tasks[${i}]`, 'INVALID_PLAN'),
    };
    // tags/blastRadius are task-record fields projected through the embedded
    // member spec. Validate them against the canonical task validators here
    // as well, so malformed plan input names the member spec instead of
    // surfacing as an anonymous nested task normalization failure.
    if (t.tags !== undefined && t.tags !== null) {
      validateTagsShape(t.tags, `tasks[${i}].tags`, 'INVALID_PLAN');
    }
    if (t.blastRadius !== undefined && t.blastRadius !== null) {
      validateBlastRadiusShape(t.blastRadius,
        `tasks[${i}].blastRadius`, 'INVALID_PLAN');
    }
    const v3Forward = {};
    for (const k of TASK_V3_FORWARD) {
      if (t[k] !== undefined) v3Forward[k] = t[k];
    }
    // Plan-level shared fields flow to members: directives inherit
    // whole-field when the member doesn't declare its own; sharedContext
    // merges plan keys under member keys (member wins per key), and an
    // explicit member null clears the plan map for that member. Member
    // records still validate the forwarded value through
    // normalizeTaskInput, so invalid plan-level input cannot slip through.
    if (v3Forward.directives === undefined
        && input.directives !== undefined) {
      v3Forward.directives = input.directives;
    }
    if (t.sharedContext === null) {
      v3Forward.sharedContext = null;
    } else if (input.sharedContext !== undefined
        || t.sharedContext !== undefined) {
      v3Forward.sharedContext = {
        ...(input.sharedContext ?? {}), ...(t.sharedContext ?? {}),
      };
    }
    if (v3Forward.dataClassification === undefined
        && input.dataClassification !== undefined) {
      v3Forward.dataClassification = input.dataClassification;
    }
    const clean = normalizeTaskInput(ctx, {
      title: t.title, contract: t.contract,
      authorContext, scope: t.scope === undefined ? [] : t.scope,
      methodology: t.methodology,
      ...v3Forward,
      ...(hasPair ? {
        specId: input.specId, designId: input.designId,
        planKey: key, scenarioRefs: t.scenarioRefs,
      } : {}),
    });
    const effortRank = EFFORT_ORDER.get(clean.v3?.effort);
    const appetiteRank = EFFORT_ORDER.get(clean.v3?.estimate?.appetite);
    if (effortRank !== undefined && appetiteRank !== undefined
        && appetiteRank < effortRank) {
      throw err('INVALID_PLAN',
        `tasks[${i}].estimate.appetite must be greater than or equal to effort`);
    }
    const dependsOn = t.dependsOn === undefined ? [] : t.dependsOn;
    if (!Array.isArray(dependsOn)) {
      throw err('INVALID_PLAN', `tasks[${i}].dependsOn must be an array`);
    }
    const deps = dependsOn.map((d) => requireKey(d, `tasks[${i}].dependsOn`));
    return {
      key: tkey, ...clean, dependsOn: deps, ...memberExt,
      ...(t.triage !== undefined || t.triageReason !== undefined
        ? { triage: t.triage ?? null, triageReason: t.triageReason ?? null }
        : {}),
    };
  });

  let v3 = normalizePlanV3(input, seen,
    (msg) => err('INVALID_PLAN', `plan input: ${msg}`));
  // New direction-only member annotations are V3 data. Unlike legacy member
  // triage (which predates the versioned member extension contract and is
  // still ignored on V1 for compatibility), these keys did not exist before
  // this layer, so using one unambiguously upgrades the plan instead of
  // silently dropping the declaration.
  const hasDirectionMember = input.tasks.some((t) => t !== null
    && typeof t === 'object' && !Array.isArray(t)
    && ['wave', 'lane', 'origin', 'blocking'].some((k) => t[k] !== undefined));
  if (v3 === null && hasDirectionMember) v3 = completePlanV3({});
  validateDeclaredWaveConsistency(tasks, v3?.waveOrder ?? null,
    'plan input', 'INVALID_PLAN');
  if (v3?.supersedes != null
      && !lstatOrNull(planFileAbs(ctx, v3.supersedes))) {
    throw err('PLAN_NOT_FOUND',
      `supersedes references unknown plan '${v3.supersedes}'`);
  }
  // Idempotent creation: plans have no terminal state, so a createKey is
  // held for as long as the plan exists — always a hard conflict, never a
  // silent return of the original (same contract as task createKey).
  if (v3?.createKey != null) {
    const dup = listPlans(ctx).plans.find(
      (p) => p.createKey === v3.createKey);
    if (dup) {
      throw err('PLAN_CONFLICT',
        `createKey '${v3.createKey}' already held by plan '${dup.key}'`);
    }
  }
  validateDag(tasks.map((t) => ({ key: t.key, dependsOn: t.dependsOn })),
    'plan input', seen);
  // Formal coverage: union of task assignments must cover the whole spec —
  // overlaps allowed, no holes. (Membership/live-union re-check is a gate.)
  if (hasPair) {
    const all = allScenarioRefs(spec);
    const union = new Set();
    for (const t of tasks) {
      for (const r of t.scenarioRefs) {
        union.add(`${r.requirementId}/${r.scenarioId}`);
      }
    }
    for (const { requirementId, scenarioId } of all) {
      if (!union.has(`${requirementId}/${scenarioId}`)) {
        throw err('INVALID_PLAN',
          `plan leaves scenario ${requirementId}/${scenarioId} uncovered`);
      }
    }
  }
  return { key, title, authorContext, tasks, v3,
    specId: spec?.id, designId: design?.id };
}

// Shared DAG check used by input validation AND stored-record validation:
// unknown refs, self-deps and cycles are all rejected.
export function validateDag(entries, label, seenSet = null) {
  const known = seenSet || new Set(entries.map((t) => t.key));
  const depsOf = new Map(entries.map((t) => [t.key, t.dependsOn]));
  for (const [tkey, deps] of depsOf) {
    for (const d of deps) {
      if (d === tkey) {
        throw err('INVALID_PLAN', `${label}: task '${tkey}' depends on itself`);
      }
      if (!known.has(d)) {
        throw err('INVALID_PLAN',
          `${label}: task '${tkey}' depends on unknown key '${d}'`);
      }
    }
  }
  const state = new Map(); // 0=visiting 1=done
  const visit = (k, chain) => {
    if (state.get(k) === 1) return;
    if (state.get(k) === 0) {
      throw err('INVALID_PLAN',
        `${label}: dependency cycle through '${[...chain, k].join('->')}'`);
    }
    state.set(k, 0);
    for (const d of depsOf.get(k)) visit(d, [...chain, k]);
    state.set(k, 1);
  };
  for (const k of depsOf.keys()) visit(k, []);
}

function planDigest(input) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(input)).digest('hex');
}

// Read-only plan build: returns {plan, files} where files covers the plan
// document plus every task document, each preflighted by the caller.
// File order is the apply order (task 261): the plan document and its
// membership mirror come FIRST, member task files after. A kill
// mid-apply then leaves at most an incomplete plan whose missing
// members are named by the plan itself — never member tasks orphaned
// without any plan referencing them (the previous tasks-first order).
export function preparePlan(ctx, input) {
  const clean = validatePlanInput(ctx, input);
  const policy = loadPolicy();
  const at = new Date().toISOString();
  const tasks = [];
  const files = [];
  const maxBytes = loadLimits().maxDocumentBytes;
  const assertDoc = (content, label) => {
    if (Buffer.byteLength(content, 'utf8') > maxBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `${label} would exceed ${maxBytes} bytes`);
    }
    return content;
  };
  const plannedSlugs = [];
  const prepared = [];
  for (const t of clean.tasks) {
    const id = crypto.randomUUID();
    const slug = nextTaskSlug(ctx, t.title, plannedSlugs);
    const record = buildTaskRecord(t, {
      id, at, initial: policy.initial, slug });
    // nextTaskSlug scans stored tasks only; in-plan records reserve their
    // slug so two plan tasks with equal titles never share one.
    plannedSlugs.push(slug);
    prepared.push({ key: t.key, id, record, deps: t.dependsOn, t });
  }
  // Propagate the plan DAG into the record layer: plan dependsOn names
  // plan keys, but once every member id is known the record can store the
  // resolved UUIDs. Records without V3 fields (V1/V2 plan tasks) cannot
  // hold dependsOn and are left untouched.
  const idByKey = new Map(prepared.map((p) => [p.key, p.id]));
  for (const p of prepared) {
    if (p.record.dependsOn !== undefined && p.deps.length > 0) {
      p.record.dependsOn = p.deps.map((k) => idByKey.get(k));
    }
    validateTaskShape(p.record, `plan task '${p.key}'`);
    tasks.push({
      key: p.key, id: p.id, dependsOn: p.deps,
      ...(clean.v3
        ? { triage: p.t.triage ?? null,
          triageReason: p.t.triageReason ?? null,
          rationale: p.t.rationale ?? null,
          parameterOverrides: p.t.parameterOverrides ?? null,
          instructionPatches: p.t.instructionPatches ?? null,
          wave: p.t.wave ?? null,
          lane: p.t.lane ?? null,
          origin: p.t.origin ?? null,
          blocking: p.t.blocking ?? null,
          premortem: p.t.premortem ?? null,
          stopConditions: p.t.stopConditions ?? null,
          cynefin: p.t.cynefin ?? null,
          riskRegister: p.t.riskRegister ?? null,
          gateJustification: p.t.gateJustification ?? null,
          verifiedEvidence: p.t.verifiedEvidence ?? null,
          isItNow: p.t.isItNow ?? null }
        : {}),
    });
    const rel = `${ctx.config.paths.tasks}/${p.id}.json`;
    files.push({
      rel,
      abs: resolveInside(ctx.projectRoot, rel, 'task file'),
      content: assertDoc(JSON.stringify(p.record, null, 2) + '\n', 'task'),
    });
  }
  const plan = {
    schemaVersion: clean.v3 ? 3 : (clean.specId !== undefined ? 2 : 1),
    key: clean.key,
    title: clean.title,
    authorContext: clean.authorContext,
    inputDigest: planDigest(input),
    tasks,
    createdAt: at,
    ...(clean.v3
      ? {
        specId: clean.specId ?? null, designId: clean.designId ?? null,
        ...clean.v3,
      }
      : clean.specId !== undefined
        ? { specId: clean.specId, designId: clean.designId } : {}),
  };
  validatePlanShape(plan, 'prepared plan');
  const planRel = `${ctx.config.paths.plans}/${clean.key}.json`;
  const planContent = assertDoc(JSON.stringify(plan, null, 2) + '\n', 'plan');
  const planFileEntry = {
    rel: planRel,
    abs: planFileAbs(ctx, clean.key),
    content: planContent,
  };
  // Membership mirror: the plan document is the only source of plan
  // governance (DAG, owner-decision, closeContract). If it is deleted or
  // renamed, planMembershipsForTask must fail closed instead of silently
  // returning no memberships; the mirror proves a plan once governed this
  // key. It lives in a subdirectory so plan listings never see it, and it
  // is retired by hand (documented) when a plan is decommissioned.
  const mirrorRel = `${ctx.config.paths.plans}/.members/${clean.key}.json`;
  const mirrorFileEntry = {
    rel: mirrorRel,
    abs: resolveInside(ctx.projectRoot, mirrorRel, 'plan mirror'),
    content: assertDoc(JSON.stringify({
      schemaVersion: 1,
      planKey: clean.key,
      members: tasks.map((t) => ({
        key: t.key, id: t.id, dependsOn: t.dependsOn,
      })),
      writtenAt: at,
    }, null, 2) + '\n', 'plan mirror'),
  };
  // Apply order (task 261): plan root, mirror, then member tasks.
  return { plan, files: [planFileEntry, mirrorFileEntry, ...files] };
}

export function validatePlanShape(plan, label = 'plan') {
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) {
    throw err('PLAN_MALFORMED', `${label} is not an object`);
  }
  for (const k of Object.keys(plan)) {
    if (!PLAN_KEYS.has(k)) {
      throw err('PLAN_MALFORMED', `${label} has unknown key '${k}'`);
    }
  }
  const maxTasks = loadLimits().maxPlanTasks;
  const iso = (v) => typeof v === 'string' && v !== ''
    && !Number.isNaN(Date.parse(v))
    && new Date(Date.parse(v)).toISOString() === v;
  if ((plan.schemaVersion !== 1 && plan.schemaVersion !== 2
        && plan.schemaVersion !== 3)
      || (plan.schemaVersion === 2
        && (!isUUID(plan.specId) || !isUUID(plan.designId)))
      || (plan.schemaVersion === 1
        && (plan.specId !== undefined || plan.designId !== undefined))
      || (plan.schemaVersion === 3
        && (plan.specId === undefined || plan.designId === undefined
          || (plan.specId !== null && !isUUID(plan.specId))
          || (plan.designId !== null && !isUUID(plan.designId))
          || (plan.specId === null) !== (plan.designId === null)))
      || typeof plan.title !== 'string' || plan.title.trim() === ''
      || typeof plan.authorContext !== 'string'
      || plan.authorContext.trim() === ''
      || typeof plan.inputDigest !== 'string'
      || !/^[0-9a-f]{64}$/i.test(plan.inputDigest)
      || !iso(plan.createdAt)) {
    throw err('PLAN_MALFORMED', `${label} has invalid required fields`);
  }
  requireKey(plan.key, `${label}.key`);
  if (!Array.isArray(plan.tasks) || plan.tasks.length === 0
      || plan.tasks.length > maxTasks) {
    throw err('PLAN_MALFORMED', `${label}.tasks must contain 1..${maxTasks}`);
  }
  const keys = new Set();
  const ids = new Set();
  const taskEntryRequired = ['key', 'id', 'dependsOn', 'triage',
    'triageReason'];
  const taskEntryKeys = plan.schemaVersion === 3
    ? [...taskEntryRequired, ...PLAN_MEMBER_ALL_EXT_KEYS]
    : ['key', 'id', 'dependsOn'];
  for (const [i, t] of plan.tasks.entries()) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) {
      throw err('PLAN_MALFORMED', `${label}.tasks[${i}] is not an object`);
    }
    for (const k of taskEntryRequired) {
      if (plan.schemaVersion === 3 && t[k] === undefined) {
        throw err('PLAN_MALFORMED', `${label}.tasks[${i}] requires '${k}'`);
      }
    }
    for (const k of Object.keys(t)) {
      if (!taskEntryKeys.includes(k)) {
        throw err('PLAN_MALFORMED', `${label}.tasks[${i}] has unknown key '${k}'`);
      }
    }
    if (plan.schemaVersion === 3) {
      if (t.triage !== null && !TRIAGE_DECISIONS.has(t.triage)) {
        throw err('PLAN_MALFORMED',
          `${label}.tasks[${i}].triage must be do|defer|skip|blocked or null`);
      }
      if (t.triageReason !== null && typeof t.triageReason !== 'string') {
        throw err('PLAN_MALFORMED',
          `${label}.tasks[${i}].triageReason must be a string or null`);
      }
      validatePlanMemberExt(t, `${label}.tasks[${i}]`, 'PLAN_MALFORMED');
      validatePlanMemberBrief(t, `${label}.tasks[${i}]`, 'PLAN_MALFORMED');
    }
    requireKey(t.key, `${label}.tasks[${i}].key`);
    if (keys.has(t.key)) {
      throw err('PLAN_MALFORMED', `${label} duplicates task key '${t.key}'`);
    }
    keys.add(t.key);
    if (!isUUID(t.id)) {
      throw err('PLAN_MALFORMED', `${label}.tasks[${i}].id is not a UUID`);
    }
    const lid = t.id.toLowerCase();
    if (ids.has(lid)) {
      throw err('PLAN_MALFORMED', `${label} duplicates task id ${t.id}`);
    }
    ids.add(lid);
    if (!Array.isArray(t.dependsOn)
        || !t.dependsOn.every((d) => KEY_RE.test(d))) {
      throw err('PLAN_MALFORMED', `${label}.tasks[${i}].dependsOn invalid`);
    }
  }
  if (plan.schemaVersion === 3) {
    for (const k of PLAN_V3_KEYS) {
      if (plan[k] === undefined) {
        throw err('PLAN_MALFORMED', `${label} V3 requires '${k}'`);
      }
    }
    // Same validators as input: triage map keys must be plan task keys.
    try {
      normalizePlanV3(plan, keys, (m) => { throw new Error(m); });
      validateDeclaredWaveConsistency(plan.tasks, plan.waveOrder ?? null,
        label, 'PLAN_MALFORMED');
    } catch (e) {
      if (e && e.code === 'PLAN_MALFORMED') throw e;
      throw err('PLAN_MALFORMED', `${label}: ${e.message}`);
    }
  } else {
    for (const k of [...PLAN_V3_KEYS, ...PLAN_V3_EXT_KEYS]) {
      if (plan[k] !== undefined) {
        throw err('PLAN_MALFORMED',
          `${label} V${plan.schemaVersion} may not carry '${k}'`);
      }
    }
  }
  // Stored records get the same DAG check as inputs: self, missing, cycles.
  try {
    validateDag(plan.tasks.map((t) => ({
      key: t.key, dependsOn: t.dependsOn,
    })), label, keys);
  } catch (e) {
    if (e && e.code === 'INVALID_PLAN') {
      throw err('PLAN_MALFORMED', e.message);
    }
    throw e;
  }
  return plan;
}

export function getPlan(ctx, key) {
  requireKey(key, 'plan key');
  const file = planFileAbs(ctx, key);
  const st = lstatOrNull(file);
  if (!st) throw err('PLAN_NOT_FOUND', `plan not found: ${key}`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `plan file may not be a link: ${key}`);
  }
  const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('PLAN_MALFORMED', `plan ${key} exceeds document limit`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'PLAN_MALFORMED', `plan ${key}`);
  let plan;
  try {
    plan = JSON.parse(text);
  } catch {
    throw err('PLAN_MALFORMED', `plan ${key} contains malformed JSON`);
  }
  try {
    plan = validatePlanShape(plan, `plan ${key}`);
  } catch (e) {
    if (e && e.code === 'PLAN_MALFORMED') throw e;
    throw err('PLAN_MALFORMED', `plan ${key} failed validation: ${e.message}`);
  }
  if (plan.key !== key) {
    throw err('PLAN_MALFORMED', `plan key ${plan.key} does not match filename`);
  }
  return plan;
}

export function listPlans(ctx) {
  const dir = plansDirAbs(ctx);
  const out = { plans: [], malformed: [] };
  const st = lstatOrNull(dir);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'plans path is not a real directory');
  }
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const fst = lstatOrNull(file);
    if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
    const key = name.slice(0, -'.json'.length);
    try {
      out.plans.push(getPlan(ctx, key));
    } catch (e) {
      out.malformed.push({
        file: name,
        error: { code: e.code || 'INTERNAL', message: e.message },
      });
    }
  }
  return out;
}

// Reverse membership lookup used by transition/methodology integration
// gates. Formal tasks normally name their plan through planKey, but plan
// membership itself lives in the plan document and informal members have no
// back-reference; the valid plan set is therefore the authoritative source.
// A malformed plan file is not ignored here: because membership cannot be
// disproven, treating it as absent would silently disable a governance gate.
// The workflow gate fails closed until the registry entry is repaired. Read
// surfaces still use listPlans().malformed without making that transition
// decision.
export function planMembershipsForTask(ctx, taskId) {
  if (!isUUID(taskId)) {
    throw err('INVALID_ID', `task id must be a UUID, got: ${String(taskId)}`);
  }
  const listed = listPlans(ctx);
  if (listed.malformed.length > 0) {
    const first = listed.malformed[0];
    const e = err('PLAN_GOVERNANCE_UNREADABLE',
      `cannot prove plan-member governance while plan file '${first.file}' is malformed `
      + `(${first.error.code}: ${first.error.message}); repair or remove it before lifecycle transitions`);
    /** @type {any} */ (e).malformed = listed.malformed;
    throw e;
  }
  const planKeys = new Set(listed.plans.map((p) => p.key));
  // Membership mirrors: a plan that once governed members must never vanish
  // silently. A mirror without its source plan means the document was
  // deleted or renamed under the members' feet, so the governance gate fails
  // closed for the tasks the mirror lists. Blocking every task would let one
  // stray file stop the whole project; the mirror names its members, so the
  // block is exact.
  const mirrorDir = path.join(plansDirAbs(ctx), '.members');
  const mst = lstatOrNull(mirrorDir);
  if (mst) {
    if (mst.isSymbolicLink() || !mst.isDirectory()) {
      throw err('PLAN_GOVERNANCE_UNREADABLE',
        `plan membership mirror path '${mirrorDir}' is not a real directory`);
    }
    const needle0 = taskId.toLowerCase();
    let mirrorNames;
    try {
      mirrorNames = fs.readdirSync(mirrorDir);
    } catch (e) {
      throw err('PLAN_GOVERNANCE_UNREADABLE',
        `cannot list plan membership mirrors in '${mirrorDir}': `
        + `${e.code ?? 'READ_FAILED'}: ${e.message}`);
    }
    for (const name of mirrorNames.sort()) {
      if (!name.endsWith('.json')) continue;
      const abs = path.join(mirrorDir, name);
      const st = lstatOrNull(abs);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `plan membership mirror '${name}' is not a regular file; `
          + 'repair or remove it before lifecycle transitions');
      }
      const key = name.slice(0, -'.json'.length);
      let mirror;
      try {
        const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', name);
        mirror = JSON.parse(decodeUtf8Strict(limited.content, 'MALFORMED', name));
      } catch (e) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `cannot read plan membership mirror '${name}': `
          + `${e.code ?? 'MALFORMED'}: ${e.message}`);
      }
      if (mirror === null || typeof mirror !== 'object'
          || mirror.planKey !== key || !Array.isArray(mirror.members)
          || mirror.members.length === 0
          || !mirror.members.every((m) => m !== null && typeof m === 'object'
            && isUUID(m.id))) {
        throw err('PLAN_GOVERNANCE_UNREADABLE',
          `plan membership mirror '${name}' is malformed; `
          + 'repair or remove it before lifecycle transitions');
      }
      if (!planKeys.has(key)
          && mirror.members.some((m) => m.id.toLowerCase() === needle0)) {
        throw err('PLAN_GOVERNANCE_MISSING',
          `plan '${key}' governed this task but its source file is gone; `
          + `restore ${key}.json or retire ${path.join('.members', name)} deliberately`);
      }
    }
  }
  // A task naming a plan that does not exist is the same silent relaxation:
  // the plan's gates would apply to nobody.
  const task = getTask(ctx, taskId);
  if (typeof task.planKey === 'string' && !planKeys.has(task.planKey)) {
    throw err('PLAN_GOVERNANCE_MISSING',
      `task ${taskId} declares planKey '${task.planKey}' but that plan does not exist; `
      + 'restore the plan file before transitions');
  }
  const needle = taskId.toLowerCase();
  const out = [];
  for (const plan of listed.plans) {
    const member = plan.tasks.find((m) => m.id.toLowerCase() === needle);
    if (member) out.push({ plan, member });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The ONE definition of a finished plan member (task 256 / H-07), shared by
// every derived surface in this module: planStatus/derivePlanStatus,
// nextPlanTasks, planWaves/planRunState, previewPlan, goalRollup,
// concludePlan outcomes and the planMemberBlockers ACT gate. Before 256
// each surface derived its own variant: status counted terminal
// dispositions as done while next/run kept scheduling those members, so a
// plan could read completed and blocked at the same time.
//
// finished  = CLOSE, or a terminal disposition (discarded, cancelled,
//             icebox, future, deferred) on a non-ABANDON member: dropped
//             work the plan intentionally gave up counts as done.
// terminal  = finished, or ABANDON. ABANDON is a terminal failure: it is
//             never finished, never scheduled, never satisfies a
//             dependent, and outranks a dropped disposition (the
//             derivePlanStatus/memberOutcome precedence).
// Purely computed at read time from the live task record; nothing here
// persists a new state or reads one the record does not declare.
// ---------------------------------------------------------------------------
const PLAN_MEMBER_DROPPED_KINDS = new Set(
  ['discarded', 'cancelled', 'icebox', 'future', 'deferred']);

function hasTerminalDisposition(member) {
  return PLAN_MEMBER_DROPPED_KINDS.has(member?.disposition?.kind);
}

function isFinishedPlanMember(member) {
  if (member == null || member.state === 'ABANDON') return false;
  return member.state === 'CLOSE' || hasTerminalDisposition(member);
}

function isTerminalPlanMember(member) {
  return isFinishedPlanMember(member) || member?.state === 'ABANDON';
}

// Dropped-bucket label: a terminal disposition on a member that is not
// ABANDON (ABANDON keeps its own bucket/outcome; see precedence above).
function isDroppedPlanMember(member) {
  return member?.state !== 'ABANDON' && hasTerminalDisposition(member);
}

// Governance blockers one plan membership imposes on a member, derived
// from ACTUAL stored task state: transitive open dependencies plus a
// pending owner-decision annotation. Shared by the ACT methodology gate
// (checkDependencies/transition) and the session-start context packet, so
// "ready" is the same predicate everywhere instead of three drifting
// definitions. A dependency record that cannot be read is reported as
// missing, never silently treated as closed.
export function planMemberBlockers(ctx, plan, member) {
  const out = [];
  if (member.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
      && member.blocking.status === 'pending') {
    out.push({
      code: 'OWNER_DECISION_REQUIRED',
      planKey: plan.key,
      memberKey: member.key,
      decisionRef: member.blocking.decisionRef ?? null,
      detail: `plan '${plan.key}' member '${member.key}' has a pending `
        + 'owner-decision'
        + (member.blocking.decisionRef
          ? ` (${member.blocking.decisionRef})` : '')
        + `: ${member.blocking.reason ?? 'decision required'}`,
    });
  }
  const refs = new Map(plan.tasks.map((r) => [r.key, r]));
  const seen = new Set();
  const pending = [...member.dependsOn];
  while (pending.length > 0) {
    const key = pending.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const ref = refs.get(key); // DAG and keys validated by the actual getter
    if (!ref) continue;
    let ancestor = null;
    try { ancestor = getTask(ctx, ref.id); } catch { ancestor = null; }
    if (ancestor === null || !isFinishedPlanMember(ancestor)) {
      out.push({
        code: 'PLAN_DEPENDENCY_OPEN',
        planKey: plan.key,
        memberKey: member.key,
        dependencyKey: key,
        dependencyId: ref.id,
        state: ancestor === null ? null : ancestor.state,
        detail: `plan dependency '${key}' (${ref.id}) must be finished `
          + `(CLOSE or terminal disposition), currently `
          + (ancestor === null ? 'missing' : ancestor.state),
      });
    }
    // Even a finished direct dependency cannot hide an unfinished ancestor.
    pending.push(...ref.dependsOn);
  }
  return out;
}

// All blockers across every plan containing the task. Fail-closed on an
// unreadable plan registry: membership cannot be disproven, so silence
// would disable the gate (see planMembershipsForTask).
export function planBlockersForTask(ctx, taskId) {
  const out = [];
  for (const { plan, member } of planMembershipsForTask(ctx, taskId)) {
    out.push(...planMemberBlockers(ctx, plan, member));
  }
  return out;
}

// Dependency readiness from ACTUAL stored task state, over the shared
// finished definition above: ready = PLAN with every dependency finished;
// closed = finished member (CLOSE or terminal disposition); abandoned =
// ABANDON (terminal failure, never scheduled); blocked = PLAN with
// unfinished deps; anything else = active. Missing/malformed tasks are
// errors.
// The ancestor walk mirrors the ACT gate (checkDependencies in
// methodology.mjs): transitive, so a closed direct dependency cannot hide
// an unfinished ancestor and 'ready' is exactly 'would pass the gate now'.
// getPlan re-validates the stored DAG, so `seen` only bounds each walk to
// the plan's own task count (maxPlanTasks) as a defensive measure.
export function nextPlanTasks(ctx, key) {
  const plan = getPlan(ctx, key);
  const states = new Map();
  for (const t of plan.tasks) {
    const task = getTask(ctx, t.id);
    states.set(t.key, task);
  }
  const depsOf = new Map(plan.tasks.map((t) => [t.key, t.dependsOn]));
  return plan.tasks.map((t) => {
    const task = states.get(t.key);
    const unfinished = [];
    const seen = new Set();
    const pending = [...t.dependsOn];
    while (pending.length > 0) {
      const d = pending.pop();
      if (seen.has(d)) continue;
      seen.add(d);
      if (!isFinishedPlanMember(states.get(d))) unfinished.push(d);
      const deps = depsOf.get(d); // keys/DAG re-validated by getPlan
      if (deps) pending.push(...deps);
    }
    let status;
    if (task.state === 'ABANDON') status = 'abandoned';
    else if (isFinishedPlanMember(task)) status = 'closed';
    else if (t.triage && t.triage !== 'do') status = 'triaged';
    else if (task.state === 'PLAN' && unfinished.length === 0) status = 'ready';
    else if (task.state === 'PLAN') status = 'blocked';
    else status = 'active';
    return {
      key: t.key, id: task.id, state: task.state, status,
      blockedBy: unfinished,
      ...(task.disposition ? { disposition: task.disposition } : {}),
      ...(t.triage !== undefined
        ? { triage: t.triage, triageReason: t.triageReason } : {}),
      ...(t.wave !== undefined ? { wave: t.wave } : {}),
      ...(t.lane !== undefined ? { lane: t.lane } : {}),
      ...(t.origin !== undefined ? { origin: t.origin } : {}),
      ...(t.blocking !== undefined ? { blocking: t.blocking } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// Owned plans: opt-in journal-backed mutable plan documents.
//
// The owned record is the plan DOCUMENT plus a mutable 'plan-ownership'
// sidecar. Creation commits a two-event create op (plan + sidecar rev0);
// membership/state evolution commits two-event update ops (CAS on both
// files) through applyJournaledRecordUpdate. The sidecar carries the
// append-only operations list the kernel does not index, so reads can
// rebuild and verify the whole chain. Member task files stay in the task
// domain: they are created by the legacy all-or-nothing writer and are
// never adopted, deleted or rewritten by this store. Readiness
// (nextPlanTasks) is a derived read over live task files and is
// deliberately NOT part of the proof. The legacy writers above are
// byte-identical and unchanged.
// ---------------------------------------------------------------------------

const OWNED_PLAN_INPUT = 'INVALID_OWNED_PLAN_INPUT';
const OWNED_PLAN_UPDATE_KEYS = ['key', 'expectedRevision', 'plan'];
const GOVERNANCE_UPDATE_KEYS = ['key', 'expectedRevision',
  'resolveBlocking', 'declareBlocking', 'closeContract'];
const OWNED_PLAN_KIND = 'plan-ownership';

function ownedPlanMalformed(message) {
  throw err('OWNED_PLAN_MALFORMED', message);
}

const ownedPlanBytes = ownedDocumentBytes;
const ownedPlanSha = sha256Hex;

// Closed 11-field mutable ownership sidecar. sourceRevision tracks the
// plan document revision (0 at create, +1 per committed update op) and
// operations lists every op that produced a revision, in order.
function validatePlanOwnership(value, label = 'plan ownership') {
  return validateChainOwnership(value, {
    sourceKind: OWNED_PLAN_KIND,
    recordIdOk: (id) => typeof id === 'string' && KEY_RE.test(id),
    indexKey: 'operations', updatedAt: true, indexUnique: false,
    code: 'OWNED_PLAN_MALFORMED', label });
}

// Single serializer for the sidecar: fixed key order so the proof can
// byte-rebuild the expected document for any chain prefix.
function buildPlanOwnership(fields) {
  const scope = fields.scope;
  return {
    schemaVersion: 1, sourceKind: OWNED_PLAN_KIND,
    recordId: fields.recordId, sourceRevision: fields.sourceRevision,
    sourceRel: fields.sourceRel, sourceHash: fields.sourceHash,
    operationId: fields.operationId, operations: [...fields.operations],
    scope: {
      workspaceId: scope.workspaceId, projectId: scope.projectId,
      repositoryId: scope.repositoryId, areaIds: [...scope.areaIds],
    },
    createdAt: fields.createdAt, updatedAt: fields.updatedAt,
  };
}

export function createOwnedPlanStore(ctx, options) {
  const { privateCtx, bound } = bindOwnedStore(ctx, options,
    OWNED_PLAN_INPUT, 'owned plan store');
  const plansRel = assertDestination(privateCtx.config.paths.plans,
    'paths.plans');
  const stateRel = assertDestination(privateCtx.config.paths.state,
    'paths.state');
  const planRelFor = (key) => `${plansRel}/${key}.json`;
  const ownershipRelFor = (key) =>
    `${stateRel}/plan-ownership/${key}.json`;
  const mirrorRelFor = (key) => `${plansRel}/.members/${key}.json`;

  // Retire a membership mirror and REPORT failure instead of swallowing
  // it (removeIfExists is best-effort): a stranded mirror keeps blocking
  // its members, so callers declare the degradation on their result.
  // Returns null when the mirror is gone, the cause error otherwise.
  function tryRetireMirror(abs) {
    try {
      fs.rmSync(abs, { force: true });
    } catch (e) {
      return e;
    }
    return lstatOrNull(abs)
      ? err('PLAN_MIRROR_CLEANUP_FAILED',
        `membership mirror still present after removal: ${abs}`)
      : null;
  }

  function mirrorCleanupWarning(rel, cause) {
    return toErrorPayload(err('PLAN_MIRROR_CLEANUP_FAILED',
      `could not retire membership mirror '${rel}': `
      + `${cause.code ?? 'REMOVE_FAILED'}: ${cause.message}; `
      + `retire ${rel} deliberately`));
  }

  // Rewrite the membership mirror from a confirmed plan document, in the
  // exact shape preparePlan writes at create. Published via an exclusive
  // temp + rename in the same directory (create-or-overwrite; a rename
  // over a symlink replaces the link, never its target). Only ever
  // called after a confirmed journal update, so the mirror always
  // reflects the last CONFIRMED membership, never a prepared one.
  function refreshMirror(key, doc) {
    const { projectRoot } = resolveWorkspaceState(bound);
    const rel = mirrorRelFor(key);
    const abs = resolveInside(projectRoot, rel, 'plan mirror');
    const content = JSON.stringify({
      schemaVersion: 1,
      planKey: key,
      members: doc.tasks.map((t) => ({
        key: t.key, id: t.id, dependsOn: [...t.dependsOn],
      })),
      writtenAt: new Date().toISOString(),
    }, null, 2) + '\n';
    if (Buffer.byteLength(content, 'utf8')
        > loadLimits().maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan mirror for '${key}' exceeds document limit`);
    }
    mkdirpSync(path.dirname(abs));
    const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(tmpAbs, content, { flag: 'wx' });
      renameSyncWithRetry(tmpAbs, abs);
    } catch (e) {
      try { fs.rmSync(tmpAbs, { force: true }); } catch { /* tmp is ours; best-effort */ }
      throw e;
    }
  }

  function scope(areaIds) {
    return ownedScope(bound, areaIds);
  }

  function requirePlanKey(value, label) {
    if (typeof value !== 'string' || !KEY_RE.test(value)) {
      throw err(OWNED_PLAN_INPUT,
        `${label} must match ${KEY_RE}`);
    }
    return value;
  }

  function parseStoredPlan(bytes, key) {
    const parsed = parseOwnedJson(bytes, 'OWNED_PLAN_MALFORMED',
      'plan source');
    let record;
    try {
      record = validatePlanShape(parsed, `owned plan ${key}`);
    } catch (e) {
      ownedPlanMalformed(
        `stored plan failed validation: ${e.message}`);
    }
    if (record.key !== key) {
      ownedPlanMalformed('plan document key does not match its proof');
    }
    return record;
  }

  // Full chain proof shared by get and update: sidecar first, scope
  // authorization before any content, then every claimed operation must
  // be committed, shaped and chained, with each op's sidecar snapshot
  // byte-equal to the expected document for its prefix. Tip post-images
  // must equal the current bytes. No listing, adoption or fallback.
  function proveOwnership(key) {
    const planRel = planRelFor(key);
    const ownershipRel = ownershipRelFor(key);
    const sidecarBytes = readOwnedCurrent(bound, ownershipRel, {
      missingCode: 'OWNED_PLAN_NOT_FOUND',
      nonRegularCode: 'OWNED_PLAN_MALFORMED', label: 'plan ownership' });
    const owned = validatePlanOwnership(
      parseOwnedJson(sidecarBytes, 'OWNED_PLAN_MALFORMED',
        'plan ownership'));
    if (owned.recordId !== key || owned.sourceRel !== planRel) {
      ownedPlanMalformed('plan ownership does not name this record');
    }
    authorizeScope(bound, owned.scope);
    const scopeJson = canonicalJSON(owned.scope);
    let genesisAt = null;
    let tipPlanEvent = null;
    let tipPlanSnapshot = null;
    let tipSidecarSnapshot = null;
    for (const hop of walkOwnedIndex(bound, owned.operations, {
      sourceKind: 'plan', sidecarKind: OWNED_PLAN_KIND,
      recordId: key, sourceRel: planRel, sidecarRel: ownershipRel,
      scopeJson, code: 'OWNED_PLAN_MALFORMED',
      notCommittedCode: 'OWNED_PLAN_NOT_COMMITTED',
      label: 'plan' })) {
      if (hop.index === 0) genesisAt = hop.loaded.intent.createdAt;
      const expected = ownedPlanBytes(validatePlanOwnership(
        buildPlanOwnership({
          recordId: key, sourceRevision: hop.index, sourceRel: planRel,
          sourceHash: hop.source.sourceHash,
          operationId: hop.operationId,
          operations: owned.operations.slice(0, hop.index + 1),
          scope: owned.scope, createdAt: genesisAt,
          updatedAt: hop.loaded.intent.createdAt }),
        'plan ownership'), 'plan ownership');
      if (!hop.sidecarSnapshot.equals(expected)) {
        ownedPlanMalformed(
          'plan ownership chain does not match its operations');
      }
      tipPlanEvent = hop.source;
      tipPlanSnapshot = hop.sourceSnapshot;
      tipSidecarSnapshot = hop.sidecarSnapshot;
    }
    if (!tipSidecarSnapshot.equals(sidecarBytes)) {
      throw err('OWNED_PLAN_SOURCE_CHANGED',
        'current plan ownership differs from its snapshot');
    }
    const currentPlan = readOwnedCurrent(bound, planRel, {
      missingCode: 'OWNED_PLAN_NOT_FOUND',
      nonRegularCode: 'OWNED_PLAN_SOURCE_CHANGED', label: 'owned plan' });
    if (!currentPlan.equals(tipPlanSnapshot)) {
      throw err('OWNED_PLAN_SOURCE_CHANGED',
        'current plan source differs from its snapshot');
    }
    return {
      record: parseStoredPlan(Buffer.from(tipPlanSnapshot), key),
      ownership: owned, tipPlanEvent, tipPlanSnapshot,
      currentPlanBytes: currentPlan, currentSidecarBytes: sidecarBytes,
    };
  }

  function normalizeCreateInput(input) {
    return normalizeOwnedInput(input, 'plan', OWNED_PLAN_INPUT,
      'owned plan input');
  }

  // Update-time domain rules on the caller's next document: stored shape
  // + DAG (validatePlanShape), immutable provenance fields, stable member
  // ids for surviving keys, existing files for new member ids and, for
  // V2 plans, formal member refs plus full scenario coverage.
  function validateNextPlanDoc(key, doc, current) {
    validatePlanShape(doc, 'owned plan update');
    if (doc.key !== key) {
      throw err(OWNED_PLAN_INPUT,
        'plan update key does not match the record');
    }
    if (doc.schemaVersion !== current.schemaVersion
        || doc.authorContext !== current.authorContext
        || doc.inputDigest !== current.inputDigest
        || doc.createdAt !== current.createdAt
        || (doc.specId ?? null) !== (current.specId ?? null)
        || (doc.designId ?? null) !== (current.designId ?? null)) {
      throw err(OWNED_PLAN_INPUT,
        'plan update cannot change immutable provenance fields');
    }
    const oldByKey = new Map(current.tasks.map((t) => [t.key, t]));
    for (const t of doc.tasks) {
      const prev = oldByKey.get(t.key);
      if (prev && prev.id.toLowerCase() !== t.id.toLowerCase()) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' cannot be rebound to another task id`);
      }
    }
    const oldIds = new Set(current.tasks.map((t) => t.id.toLowerCase()));
    for (const t of doc.tasks) {
      if (!oldIds.has(t.id.toLowerCase())) {
        getTask(privateCtx, t.id); // TASK_NOT_FOUND/TASK_MALFORMED propagate
      }
    }
    if (planCarriesFormalPair(current)) {
      const spec = getSpecification(privateCtx, current.specId);
      const union = new Set();
      for (const t of doc.tasks) {
        const member = getTask(privateCtx, t.id);
        if ((member.schemaVersion !== 2 && member.schemaVersion !== 3)
            || typeof member.specId !== 'string'
            || typeof member.designId !== 'string'
            || member.specId.toLowerCase() !== current.specId.toLowerCase()
            || member.designId.toLowerCase() !== current.designId.toLowerCase()
            || member.planKey !== key) {
          throw err('PLAN_MEMBERSHIP_INVALID',
            `member '${t.key}' lacks matching V2/V3 formal refs`);
        }
        for (const r of member.scenarioRefs) {
          union.add(`${r.requirementId}/${r.scenarioId}`);
        }
      }
      for (const { requirementId, scenarioId } of allScenarioRefs(spec)) {
        if (!union.has(`${requirementId}/${scenarioId}`)) {
          throw err('INVALID_PLAN',
            `plan leaves scenario ${requirementId}/${scenarioId} uncovered`);
        }
      }
    }
    // Governance monotonicity (task 254): an owned update may declare a
    // blocking, resolve a pending one, edit a still-pending record, or
    // tighten closeContract — but it may never erase a blocking record,
    // reopen or rewrite a resolved one, or weaken a machine-checkable
    // closeContract posture. Without this the generic full-document
    // update could dodge the very owner-decision/close gates the plan
    // declares (ACT entry and ACCEPT/CLOSE evidence), and the targeted
    // governance surface below inherits the same rule for free. The rule
    // binds the PREVIOUS document's members too: a key that disappears
    // from the next document — the member deleted, or renamed away —
    // may not carry a blocking record, or the erasure above would be
    // dodged by removing the member instead of nulling its blocking.
    const normalizeBlocking = (value) => (value == null ? null
      : validateMemberBlocking(structuredClone(value),
        'member blocking', 'PLAN_MALFORMED'));
    const newKeys = new Set(doc.tasks.map((t) => t.key));
    for (const t of current.tasks) {
      if (!newKeys.has(t.key)
          && normalizeBlocking(t.blocking ?? null) !== null) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' blocking record may not be erased `
          + 'by removing the member');
      }
    }
    for (const t of doc.tasks) {
      const prev = oldByKey.get(t.key);
      if (!prev) continue;
      const prevBlocking = normalizeBlocking(prev.blocking ?? null);
      const nextBlocking = normalizeBlocking(t.blocking ?? null);
      if (prevBlocking !== null && nextBlocking === null) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' blocking record may not be erased; `
          + 'resolve it with a resolution instead');
      }
      if (prevBlocking?.status === 'resolved'
          && (nextBlocking?.status !== 'resolved'
            || canonicalJSON(nextBlocking) !== canonicalJSON(prevBlocking))) {
        throw err(OWNED_PLAN_INPUT,
          `member '${t.key}' resolved blocking may not be reopened `
          + 'or rewritten');
      }
    }
    const prevContract = current.closeContract ?? null;
    const nextContract = doc.closeContract ?? null;
    if (prevContract !== null) {
      const weakened = (dim, strong) => prevContract[dim] === strong
        && nextContract?.[dim] !== strong;
      if (weakened('verification', 'required')
          || weakened('outcome', 'required')
          || weakened('review', 'independent-required')) {
        throw err(OWNED_PLAN_INPUT,
          'plan update may not weaken closeContract '
          + 'machine-checkable postures');
      }
    }
    // Re-emit in the canonical stored field order (same shape the create
    // serializer produces) so byte identity is stable across updates.
    // V3 documents keep their plan-level keys AND per-member triage keys —
    // dropping either would emit a document every subsequent reader
    // rejects as malformed.
    const next = {
      schemaVersion: doc.schemaVersion, key: doc.key, title: doc.title,
      authorContext: doc.authorContext, inputDigest: doc.inputDigest,
      tasks: doc.tasks.map((t) => ({ key: t.key, id: t.id,
        dependsOn: [...t.dependsOn],
        ...(doc.schemaVersion === 3
          ? { triage: t.triage, triageReason: t.triageReason,
            rationale: t.rationale ?? null,
            parameterOverrides: t.parameterOverrides ?? null,
            instructionPatches: t.instructionPatches ?? null,
            wave: t.wave ?? null,
            lane: t.lane ?? null,
            origin: t.origin ?? null,
            blocking: t.blocking ?? null,
            premortem: t.premortem ?? null,
            stopConditions: t.stopConditions ?? null,
            cynefin: t.cynefin ?? null,
            riskRegister: t.riskRegister ?? null,
            gateJustification: t.gateJustification ?? null,
            verifiedEvidence: t.verifiedEvidence ?? null,
            isItNow: t.isItNow ?? null }
          : {}) })),
      createdAt: doc.createdAt,
      ...(doc.schemaVersion >= 2
        ? { specId: doc.specId, designId: doc.designId } : {}),
      ...(doc.schemaVersion === 3
        ? completePlanV3(Object.fromEntries(
          [...PLAN_V3_KEYS, ...PLAN_V3_EXT_KEYS].map((k) => [k, doc[k]])))
        : {}),
    };
    // Revalidate the emitted shape before the CAS write: a malformed
    // re-emission must fail the update, never persist an unreadable tip.
    validatePlanShape(next, `update ${doc.key}`);
    return next;
  }

  function prepare(input) {
    const normalized = normalizeCreateInput(input);
    authorizeScope(bound, scope(normalized.areaIds));
    const prepared = preparePlan(privateCtx, normalized.plan);
    const record = prepared.plan;
    const planRel = planRelFor(record.key);
    const ownershipRel = ownershipRelFor(record.key);
    const { projectRoot } = resolveWorkspaceState(bound);
    resolveInside(projectRoot, planRel, 'plan source');
    resolveInside(projectRoot, ownershipRel, 'plan ownership');
    const planFile = prepared.files.find((f) => f.rel === planRel);
    if (!planFile) {
      throw err('INTERNAL', 'prepared plan file does not match its path');
    }
    const planBytes = Buffer.from(planFile.content, 'utf8');
    ownedPlanBytes(record, 'plan source');
    const probeOwnership = ownedPlanBytes(validatePlanOwnership(
      buildPlanOwnership({
        recordId: record.key, sourceRevision: 0, sourceRel: planRel,
        sourceHash: ownedPlanSha(planBytes),
        operationId: '00000000-0000-0000-0000-000000000000',
        operations: ['00000000-0000-0000-0000-000000000000'],
        scope: scope(normalized.areaIds),
        createdAt: record.createdAt, updatedAt: record.createdAt }),
      'plan ownership'), 'plan ownership');
    const planned = preflightPlan(projectRoot, [
      ...prepared.files.map((f) => ({ rel: f.rel, content: f.content })),
      { rel: ownershipRel, content: probeOwnership },
    ]);
    return { mode: 'dry-run', record, sourceRel: planRel, ownershipRel,
      files: planned.map((f) => ({ path: f.rel, action: f.action })),
      reservesIds: false };
  }

  function create(input) {
    const normalized = normalizeCreateInput(input);
    authorizeScope(bound, scope(normalized.areaIds));
    // Task 261: the plan creation lock serializes prepare (createKey
    // check) + task writes + journaled plan commit against concurrent
    // creators. Read-only validation runs first (approvals pattern), so
    // basic input failures surface before contention or any write.
    preparePlan(privateCtx, normalized.plan);
    const lock = acquirePlanCreationLock(privateCtx);
    let result;
    let failure;
    try {
      result = createLocked(normalized);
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

  function createLocked(normalized) {
    const { projectRoot } = resolveWorkspaceState(bound);
    const prepared = preparePlan(privateCtx, normalized.plan);
    const record = prepared.plan;
    const planRel = planRelFor(record.key);
    const ownershipRel = ownershipRelFor(record.key);
    // Fail before the task leg when either owned destination exists.
    for (const rel of [planRel, ownershipRel]) {
      const abs = resolveInside(projectRoot, rel,
        'owned plan destination');
      if (lstatOrNull(abs)) {
        throw err('OWNED_PLAN_CONFLICT',
          `owned plan destination exists: ${rel}`);
      }
    }
    // Member task files stay in the task domain: legacy all-or-nothing
    // writer, byte-identical. (The legacy applyPlan order is plan-first
    // since task 261; here the journaled commit is the plan's existence
    // point, so member files precede that commit by design — a failed
    // journal op leaves inert unreferenced tasks, never a committed
    // plan missing its members.) The membership mirror is not a task file: it
    // is written around the journaled plan create so a failed create never
    // leaves an orphan mirror. The mirror is bound to the CONFIRMED
    // receipt: a create that throws OR returns unconfirmed (journal left
    // prepared, ownershipConfirmed:false) retires it, so an
    // abandon-prepared recovery can never strand a mirror blocking its
    // members. A later finalize-committed recovery therefore leaves the
    // plan without a mirror until the next confirmed update refreshes it
    // — degraded protection, never a false block. A failed journal op
    // afterwards can leave inert unreferenced task files - never a
    // committed plan missing them (the reverse ordering is worse).
    const mirrorPrefix = `${privateCtx.config.paths.plans}/.members/`;
    const mirrorFile = prepared.files.find(
      (f) => f.rel.startsWith(mirrorPrefix));
    const taskFiles = prepared.files.filter((f) =>
      f.rel !== planRel && !f.rel.startsWith(mirrorPrefix));
    const appliedTasks = applyExclusiveFiles(projectRoot, taskFiles);
    let built = null;
    if (mirrorFile) {
      applyExclusiveFiles(projectRoot, [mirrorFile]);
    }
    let journal;
    try {
      journal = applyJournaledRecordCreation(bound, (identity) => {
        const planFile = prepared.files.find((f) => f.rel === planRel);
        if (!planFile) {
          throw err('INTERNAL', 'prepared plan file does not match its path');
        }
        const sourceBytes = Buffer.from(planFile.content, 'utf8');
      const owned = validatePlanOwnership(buildPlanOwnership({
        recordId: record.key, sourceRevision: 0, sourceRel: planRel,
        sourceHash: ownedPlanSha(sourceBytes),
        operationId: identity.operationId,
        operations: [identity.operationId],
        scope: scope(normalized.areaIds),
        createdAt: identity.createdAt, updatedAt: identity.createdAt }),
        'plan ownership');
      const sidecarBytes = ownedPlanBytes(owned, 'plan ownership');
      built = { record, sourceRel: planRel, ownershipRel };
      return [
        { sourceKind: 'plan', recordId: record.key, sourceRevision: 0,
          areaIds: [...normalized.areaIds],
          file: { rel: planRel, content: sourceBytes } },
        { sourceKind: OWNED_PLAN_KIND, recordId: record.key,
          sourceRevision: 0, areaIds: [...normalized.areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    } catch (e) {
      if (mirrorFile) {
        const cause = tryRetireMirror(
          resolveInside(projectRoot, mirrorFile.rel, 'plan mirror'));
        if (cause) {
          // Declared, not swallowed: the stranded mirror keeps blocking
          // its members until it is retired deliberately.
          e.mirrorCleanupFailed = true;
          e.mirrorCleanupWarning = mirrorCleanupWarning(mirrorFile.rel, cause);
        }
      }
      throw e;
    }
    const confirmed = journal.status === 'committed'
      && journal.journalState === 'confirmed';
    let mirrorCleanupFailed = false;
    if (!confirmed && mirrorFile) {
      const cause = tryRetireMirror(
        resolveInside(projectRoot, mirrorFile.rel, 'plan mirror'));
      if (cause) {
        mirrorCleanupFailed = true;
        journal.warnings.push(mirrorCleanupWarning(mirrorFile.rel, cause));
      }
    }
    return { mode: 'applied', record: built.record,
      sourceRel: built.sourceRel, ownershipRel: built.ownershipRel,
      taskFiles: appliedTasks.files,
      ownershipConfirmed: confirmed,
      ...(mirrorCleanupFailed ? { mirrorCleanupFailed: true } : {}),
      journal };
  }

  function update(input) {
    assertRecordObject(input, OWNED_PLAN_UPDATE_KEYS,
      OWNED_PLAN_UPDATE_KEYS, OWNED_PLAN_INPUT, 'owned plan update input');
    const key = requirePlanKey(input.key, 'owned plan update key');
    if (!Number.isSafeInteger(input.expectedRevision)
        || input.expectedRevision < 0) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan update expectedRevision must be an integer >= 0');
    }
    const next = cloneRecordJSON(input.plan);
    // Prove the current chain first: a forged or lagging sidecar is
    // rejected before any new op, never adopted into the history.
    const proven = proveOwnership(key);
    if (input.expectedRevision !== proven.ownership.sourceRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${input.expectedRevision} but stored `
        + proven.ownership.sourceRevision);
    }
    const planRel = planRelFor(key);
    const ownershipRel = ownershipRelFor(key);
    const doc = validateNextPlanDoc(key, next, proven.record);
    const nextBytes = ownedPlanBytes(doc, 'plan source');
    const currentBytes = proven.currentPlanBytes;
    if (nextBytes.equals(currentBytes)) {
      return { mode: 'unchanged', record: proven.record,
        sourceRel: planRel, ownershipRel,
        sourceRevision: proven.ownership.sourceRevision };
    }
    const areaIds = [...proven.ownership.scope.areaIds];
    const previousRevision = proven.ownership.sourceRevision;
    let built = null;
    const journal = applyJournaledRecordUpdate(bound, (identity) => {
      const owned = validatePlanOwnership(buildPlanOwnership({
        recordId: key, sourceRevision: previousRevision + 1,
        sourceRel: planRel, sourceHash: ownedPlanSha(nextBytes),
        operationId: identity.operationId,
        operations: [...proven.ownership.operations,
          identity.operationId],
        scope: proven.ownership.scope,
        createdAt: proven.ownership.createdAt,
        updatedAt: identity.createdAt }), 'plan ownership');
      const sidecarBytes = ownedPlanBytes(owned, 'plan ownership');
      built = { record: doc };
      return [
        { sourceKind: 'plan', recordId: key,
          sourceRevision: previousRevision,
          previousHash: ownedPlanSha(currentBytes), areaIds: [...areaIds],
          file: { rel: planRel, content: nextBytes } },
        { sourceKind: OWNED_PLAN_KIND, recordId: key,
          sourceRevision: previousRevision,
          previousHash: ownedPlanSha(proven.currentSidecarBytes),
          areaIds: [...areaIds],
          file: { rel: ownershipRel, content: sidecarBytes } },
      ];
    });
    const confirmed = journal.status === 'committed'
      && journal.journalState === 'confirmed';
    // Refresh the membership mirror from the confirmed document, so a
    // member added (or a dependency changed) by this update stays
    // protected if the plan document later disappears. An unconfirmed
    // receipt leaves the mirror at the last confirmed membership. A
    // refresh failure never fails the committed update: it is declared
    // on the result and in the journal warnings instead.
    let mirrorRefreshFailed = false;
    if (confirmed) {
      try {
        refreshMirror(key, doc);
      } catch (e) {
        mirrorRefreshFailed = true;
        journal.warnings.push(toErrorPayload(
          err('PLAN_MIRROR_REFRESH_FAILED',
            `confirmed plan update for '${key}' did not refresh its `
            + `membership mirror '${mirrorRelFor(key)}': `
            + `${e.code ?? 'WRITE_FAILED'}: ${e.message}`)));
      }
    }
    return { mode: 'applied', record: built.record,
      sourceRel: planRel, ownershipRel,
      sourceRevision: previousRevision + 1,
      updateConfirmed: confirmed,
      ...(mirrorRefreshFailed ? { mirrorRefreshFailed: true } : {}),
      journal };
  }

  // Targeted governance patch (task 254): resolve or declare
  // owner-decision blockings and/or replace closeContract on a proven
  // owned plan — the minimum surface the hard ACT/close gates need to
  // unblock, without exposing arbitrary full-document edits. The patch
  // is built on the proven current document and committed through the
  // same CAS update() path, so validateNextPlanDoc's governance
  // monotonicity (no erased/reopened blockings, no weakened
  // closeContract postures), immutable provenance, member-id stability
  // and formal coverage all apply unchanged. Every rejection happens
  // before the journal write: the stored plan stays byte-identical.
  // Legacy (unproven) plans are never adopted here.
  function updateGovernance(input, options = {}) {
    assertRecordObject(input, GOVERNANCE_UPDATE_KEYS,
      ['key', 'expectedRevision'], OWNED_PLAN_INPUT,
      'owned plan governance update input');
    assertRecordObject(options, ['dryRun'], [], OWNED_PLAN_INPUT,
      'owned plan governance update options');
    if (options.dryRun !== undefined && typeof options.dryRun !== 'boolean') {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update options.dryRun must be a boolean');
    }
    const key = requirePlanKey(input.key,
      'owned plan governance update key');
    if (!Number.isSafeInteger(input.expectedRevision)
        || input.expectedRevision < 0) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update expectedRevision '
        + 'must be an integer >= 0');
    }
    const hasResolve = input.resolveBlocking !== undefined;
    const hasDeclare = input.declareBlocking !== undefined;
    const hasContract = Object.hasOwn(input, 'closeContract');
    if (!hasResolve && !hasDeclare && !hasContract) {
      throw err(OWNED_PLAN_INPUT,
        'owned plan governance update requires at least one of '
        + 'resolveBlocking, declareBlocking, closeContract');
    }
    const entries = (value, allowed, required, label) => {
      if (!Array.isArray(value) || value.length === 0) {
        throw err(OWNED_PLAN_INPUT, `${label} must be a non-empty array`);
      }
      for (const [i, entry] of value.entries()) {
        assertRecordObject(entry, allowed, required, OWNED_PLAN_INPUT,
          `${label}[${i}]`);
      }
      return value;
    };
    const claimed = new Set();
    const claimMember = (memberKey, label) => {
      const mk = requirePlanKey(memberKey, `${label} memberKey`);
      if (claimed.has(mk)) {
        throw err(OWNED_PLAN_INPUT,
          `${label} duplicates member '${mk}'`);
      }
      claimed.add(mk);
      return mk;
    };
    if (hasResolve) {
      for (const e of entries(input.resolveBlocking,
        ['memberKey', 'resolution'], ['memberKey', 'resolution'],
        'resolveBlocking')) {
        claimMember(e.memberKey, 'resolveBlocking');
        if (typeof e.resolution !== 'string' || e.resolution.trim() === '') {
          throw err(OWNED_PLAN_INPUT,
            `resolveBlocking member '${e.memberKey}' resolution `
            + 'must be a non-empty string');
        }
      }
    }
    if (hasDeclare) {
      for (const e of entries(input.declareBlocking,
        ['memberKey', 'blocking'], ['memberKey', 'blocking'],
        'declareBlocking')) {
        claimMember(e.memberKey, 'declareBlocking');
        assertRecordObject(e.blocking, ['reason', 'decisionRef', 'since'],
          ['reason'], OWNED_PLAN_INPUT,
          `declareBlocking member '${e.memberKey}'.blocking`);
      }
    }
    let nextContract;
    if (hasContract) {
      if (input.closeContract === undefined) {
        throw err(OWNED_PLAN_INPUT,
          'closeContract must be an object or null');
      }
      nextContract = input.closeContract === null ? null
        : validateCloseContract(cloneRecordJSON(input.closeContract),
          'closeContract', OWNED_PLAN_INPUT);
    }
    // Prove the current chain first (same as update): only a proven
    // owned document is ever patched.
    const proven = proveOwnership(key);
    if (input.expectedRevision !== proven.ownership.sourceRevision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${input.expectedRevision} but stored `
        + proven.ownership.sourceRevision);
    }
    if (proven.record.schemaVersion !== 3) {
      throw err(OWNED_PLAN_INPUT,
        'plan governance update requires a schemaVersion 3 plan '
        + 'document (blocking and closeContract are V3 data)');
    }
    const doc = structuredClone(proven.record);
    const byKey = new Map(doc.tasks.map((t) => [t.key, t]));
    const memberOf = (memberKey, label) => {
      const member = byKey.get(memberKey);
      if (!member) {
        throw err(OWNED_PLAN_INPUT,
          `${label} references unknown member '${memberKey}'`);
      }
      return member;
    };
    if (hasResolve) {
      for (const e of input.resolveBlocking) {
        const member = memberOf(e.memberKey, 'resolveBlocking');
        const currentBlocking = member.blocking == null ? null
          : validateMemberBlocking(member.blocking,
            `tasks.${e.memberKey}.blocking`, OWNED_PLAN_INPUT);
        if (currentBlocking?.status !== 'pending') {
          throw err(OWNED_PLAN_INPUT,
            `member '${e.memberKey}' has no pending blocking to resolve`);
        }
        member.blocking = {
          ...currentBlocking, status: 'resolved',
          resolution: e.resolution,
        };
      }
    }
    if (hasDeclare) {
      for (const e of input.declareBlocking) {
        const member = memberOf(e.memberKey, 'declareBlocking');
        if (member.blocking != null) {
          throw err(OWNED_PLAN_INPUT,
            `member '${e.memberKey}' already carries a blocking record`);
        }
        member.blocking = validateMemberBlocking({
          class: OWNER_DECISION_BLOCKING_CLASS,
          reason: e.blocking.reason,
          since: e.blocking.since ?? null,
          decisionRef: e.blocking.decisionRef ?? null,
          status: 'pending', resolution: null,
        }, `tasks.${e.memberKey}.blocking`, OWNED_PLAN_INPUT);
      }
    }
    if (hasContract) doc.closeContract = nextContract;
    // Full next-document validation (shape, DAG, provenance, membership,
    // formal coverage, governance monotonicity) before any write.
    const validated = validateNextPlanDoc(key, doc, proven.record);
    if (options.dryRun === true) {
      return { mode: 'dry-run', applied: false, record: validated,
        sourceRel: planRelFor(key), ownershipRel: ownershipRelFor(key),
        sourceRevision: input.expectedRevision };
    }
    // Committed through the ordinary CAS update, which re-proves the
    // chain and re-validates: a concurrent write since the prove above
    // surfaces as REVISION_MISMATCH / source-changed, never a lost update.
    return update({ key, expectedRevision: input.expectedRevision,
      plan: validated });
  }

  function get(key) {
    requirePlanKey(key, 'owned plan key');
    const proven = proveOwnership(key);
    return { record: proven.record, ownership: proven.ownership,
      locator: { operationId: proven.ownership.operationId,
        eventId: proven.tipPlanEvent.eventId },
      sourceRevision: proven.ownership.sourceRevision,
      isCurrentSource: true, memoryConsulted: false };
  }

  return Object.freeze({ prepare, create, get, update, updateGovernance });
}

function emptyWaveCounts() {
  return {
    total: 0, ready: 0, blocked: 0, active: 0, closed: 0, triaged: 0,
    abandoned: 0,
    residual: 0, ownerDecision: 0,
  };
}

function countWaveMembers(members) {
  const counts = emptyWaveCounts();
  for (const m of members) {
    counts.total += 1;
    if (Object.hasOwn(counts, m.status)) counts[m.status] += 1;
    if (m.origin?.kind === 'residual') counts.residual += 1;
    if (m.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
        && m.blocking.status === 'pending') {
      counts.ownerDecision += 1;
    }
  }
  return counts;
}

function summarizeWaveMembers(members) {
  const lanes = new Map();
  for (const m of members) {
    const lane = m.lane ?? null;
    if (!lanes.has(lane)) lanes.set(lane, []);
    lanes.get(lane).push(m);
  }
  return {
    counts: countWaveMembers(members),
    lanes: [...lanes.entries()].map(([lane, laneMembers]) => ({
      lane,
      laneMode: lane === null ? 'not-lane-constrained' : 'serial-within-lane',
      tasks: laneMembers.map((m) => m.key),
      counts: countWaveMembers(laneMembers),
    })),
    tasks: members,
  };
}

// Declared-wave readiness is an overlay on live readiness. It deliberately
// complements rather than replaces the derived DAG schedule: waveOrder
// coordinates human/host cohorts and lanes, while dependency depth remains
// the machine authority for what may start. All plan members are counted,
// including closed and triaged members, so a wave retrospective does not
// lose work already done or intentionally dropped.
function buildDeclaredWaveReadiness(plan, readiness) {
  if (plan.schemaVersion !== 3 || !Array.isArray(plan.waveOrder)) return null;
  const live = new Map(readiness.map((t) => [t.key, t]));
  const members = plan.tasks.map((t) => {
    const r = live.get(t.key) ?? {};
    return {
      key: t.key,
      id: r.id ?? t.id,
      state: r.state ?? null,
      status: r.status ?? 'unknown',
      blockedBy: r.blockedBy ?? [],
      wave: t.wave ?? null,
      lane: t.lane ?? null,
      origin: t.origin ?? null,
      blocking: t.blocking ?? null,
      triage: t.triage ?? null,
      triageReason: t.triageReason ?? null,
    };
  });
  const grouped = new Map(plan.waveOrder.map((wave) => [wave, []]));
  const unassigned = [];
  for (const m of members) {
    if (m.wave !== null && grouped.has(m.wave)) grouped.get(m.wave).push(m);
    else unassigned.push(m);
  }
  return {
    semantics: 'declared-cohorts-complement-derived-dag-waves',
    ordering: [...plan.waveOrder],
    waves: plan.waveOrder.map((wave) => ({
      wave,
      ...summarizeWaveMembers(grouped.get(wave)),
    })),
    unassigned: { wave: null, ...summarizeWaveMembers(unassigned) },
    counts: countWaveMembers(members),
  };
}

// Execution schedule: groups a plan's open, non-triaged tasks into waves
// by dependency depth. A task enters wave W once every unfinished
// dependency sits in an earlier wave; finished deps (CLOSE or terminal
// disposition) are already satisfied. Abandoned members are terminal
// failures: never scheduled, reported under `abandoned`.
// Tasks in the same wave are dependency-free among themselves and safe
// to run in parallel — the host executes; the harness only schedules.
export function planWaves(ctx, key) {
  const plan = getPlan(ctx, key);
  const statuses = new Map(nextPlanTasks(ctx, key).map((t) => [t.key, t]));
  const depth = new Map();
  const waves = [];
  const depsOf = new Map(plan.tasks.map((t) => [t.key, t.dependsOn ?? []]));
  // Task 685 (design decision (b)): a blocked member whose transitive
  // unfinished set intersects an ABANDON member is permanently blocked —
  // ABANDON is absorbing (policy/workflow.json) and never satisfies a
  // dependent (task 256) — so it must never enter a wave; it remains in
  // `unscheduled` carrying its blockedBy reason. This deliberately
  // diverges from the triage-block precedent: a triaged dependency can
  // still finish (the annotation is reversible), so dependency-depth
  // grouping stays informative there, while an abandoned one never can.
  const abandonedKeys = new Set([...statuses.values()]
    .filter((t) => t.status === 'abandoned').map((t) => t.key));
  const neverSchedulable = new Set([...statuses.values()]
    .filter((t) => t.status === 'blocked'
      && (t.blockedBy ?? []).some((d) => abandonedKeys.has(d)))
    .map((t) => t.key));
  const pending = new Set([...statuses.entries()]
    .filter(([, t]) => t.status === 'ready' || t.status === 'blocked'
      || t.status === 'active')
    .map(([k]) => k));
  let safety = pending.size + 1;
  while (pending.size > 0 && safety-- > 0) {
    const wave = [];
    for (const k of pending) {
      if (neverSchedulable.has(k)) continue; // task 685: abandon-blocked
      const unsatisfied = (depsOf.get(k) ?? [])
        .filter((d) => pending.has(d));
      if (unsatisfied.length === 0) wave.push(k);
    }
    if (wave.length === 0) break; // cyclic/unsatisfiable remainder
    for (const k of wave) {
      pending.delete(k);
      depth.set(k, waves.length);
    }
    waves.push(wave.map((k) => {
      const t = statuses.get(k);
      return { key: k, id: t.id, state: t.state, status: t.status,
        ...(t.triage !== undefined ? { triage: t.triage } : {}),
        ...(t.wave !== undefined ? { wave: t.wave } : {}),
        ...(t.lane !== undefined ? { lane: t.lane } : {}),
        ...(t.origin !== undefined ? { origin: t.origin } : {}),
        ...(t.blocking !== undefined ? { blocking: t.blocking } : {}) };
    }));
  }
  const readiness = [...statuses.values()];
  return {
    plan: { key: plan.key, title: plan.title },
    waves: waves.map((tasks, i) => {
      const laneGroups = [...tasks.reduce((lanes, t) => {
        const lane = t.lane ?? null;
        if (!lanes.has(lane)) lanes.set(lane, []);
        lanes.get(lane).push(t.key);
        return lanes;
      }, new Map()).entries()].map(([lane, keys]) => ({
        lane,
        laneMode: lane === null ? 'not-lane-constrained' : 'serial-within-lane',
        tasks: keys,
      }));
      return {
        wave: i,
        // Dependency-parallel remains the legacy meaning of `parallel`; lanes
        // are a coordination protocol layered on top. A host that honors lanes
        // treats entries in one lane as a serial channel and may parallelize
        // across distinct lanes only when scope/policy allow it.
        parallel: tasks.length > 1,
        lanes: laneGroups,
        laneParallelWidth: laneGroups.reduce((width, group) => width
          + (group.lane === null ? group.tasks.length : 1), 0),
        tasks,
      };
    }),
    waveReadiness: buildDeclaredWaveReadiness(plan, readiness),
    unscheduled: [...pending].map((k) => ({ key: k,
      ...(statuses.get(k) ?? {}) })),
    // `closed` = finished members (CLOSE or terminal disposition), the
    // same finished set planStatus counts as done.
    closed: [...statuses.values()].filter((t) => t.status === 'closed')
      .map((t) => t.key),
    abandoned: [...statuses.values()].filter((t) => t.status === 'abandoned')
      .map((t) => t.key),
    triaged: [...statuses.values()].filter((t) => t.status === 'triaged')
      .map((t) => ({ key: t.key, triage: t.triage, reason: t.triageReason })),
  };
}

// Read model used by the CLI: the derived DAG schedule plus the declared
// cohort overlay in one bounded payload. `declared` is null for plans that
// do not opt into waveOrder; `derived` remains populated either way.
export function planWaveReadiness(ctx, key) {
  const schedule = planWaves(ctx, key);
  return {
    schemaVersion: 1,
    plan: schedule.plan,
    declared: schedule.waveReadiness,
    derived: {
      waves: schedule.waves,
      unscheduled: schedule.unscheduled,
      closed: schedule.closed,
      abandoned: schedule.abandoned,
      triaged: schedule.triaged,
    },
  };
}

// Derived plan status — computed from member task states, never
// persisted. Done = the shared finished definition (isFinishedPlanMember,
// defined above planMemberBlockers): CLOSE or a terminal disposition.
const PLAN_STATUS_ACTIVE = new Set(
  ['RESEARCH', 'ACT', 'VERIFY', 'COLLATERAL', 'EVALUATE', 'REVIEW',
    'ACCEPT']);

export function derivePlanStatus(members) {
  if (members.length === 0) return 'empty';
  const isDone = (m) => isFinishedPlanMember(m);
  // An ABANDONed member is a terminal failure of the plan as declared:
  // nothing models a replacement member, so it fails loudly regardless
  // of remaining work.
  if (members.some((m) => m.state === 'ABANDON')) return 'failed';
  if (members.every(isDone)) return 'completed';
  if (members.some((m) => m.state === 'STALL')) return 'blocked';
  if (members.some((m) => PLAN_STATUS_ACTIVE.has(m.state))) return 'active';
  if (members.some(isDone)) return 'partial';
  return 'draft';
}

// Shared member scan for the derived-status read surfaces (planStatus and
// listPlansWithDerivedStatus). Per-member reads tolerate unreadable files:
// they fold into the `unreadable` bucket and count as neither done nor
// terminal. `terminalMembers` counts provably terminal members — CLOSE,
// ABANDON or a terminal disposition. Purely computed at read time: callers
// expose it, nothing persists it on the stored plan record.
function scanPlanMembers(ctx, plan) {
  const counts = {};
  const activeTasks = [];
  let done = 0;
  let terminalMembers = 0;
  const members = plan.tasks.map((t) => {
    let state = null;
    let disposition = null;
    let error = null;
    try {
      const rec = getTask(ctx, t.id);
      state = rec.state;
      disposition = rec.disposition ?? null;
    } catch (e) { error = e.code ?? 'ERROR'; }
    const dropped = isDroppedPlanMember({ state, disposition });
    const bucket = error !== null ? 'unreadable'
      : dropped ? 'dropped' : state;
    counts[bucket] = (counts[bucket] ?? 0) + 1;
    if (isFinishedPlanMember({ state, disposition })) done += 1;
    if (isTerminalPlanMember({ state, disposition })) {
      terminalMembers += 1;
    }
    if (PLAN_STATUS_ACTIVE.has(state)) {
      activeTasks.push({ key: t.key, id: t.id, state });
    }
    return { key: t.key, id: t.id, state, disposition, error };
  });
  return { members, counts, activeTasks, done, terminalMembers };
}

// `plan status KEY`: the derived view — status plus a per-state count
// histogram, the in-flight members and a percent over done work.
// Disposition-dropped members fold into `dropped`; unreadable members
// fold into `unreadable` (they count as neither done nor active).
export function planStatus(ctx, key) {
  const plan = getPlan(ctx, key);
  const { members, counts, activeTasks, done, terminalMembers } =
    scanPlanMembers(ctx, plan);
  const total = members.length;
  const status = derivePlanStatus(members);
  return {
    plan: key,
    status,
    // Canonical derived name (the field `plan preview` and the API already
    // use): a plan whose members are all terminal reads `completed` here
    // with terminalMembers === total, never an unexplained live plan.
    derivedStatus: status,
    terminalMembers,
    percent: total === 0 ? null : Math.round((done / total) * 100),
    done, total, counts, activeTasks, members,
  };
}

// `plan list` view: the stored plan documents enriched with their derived
// status and terminal-member count, computed at read time. Raw listPlans()
// stays untouched for governance/internal consumers and no plan record
// gains a persisted status field. Malformed entries pass through as-is.
export function listPlansWithDerivedStatus(ctx) {
  const { plans, malformed } = listPlans(ctx);
  return {
    plans: plans.map((plan) => {
      const { members, done, terminalMembers } = scanPlanMembers(ctx, plan);
      const total = members.length;
      return {
        ...plan,
        derivedStatus: derivePlanStatus(members),
        terminalMembers,
        done,
        total,
        percent: total === 0 ? null : Math.round((done / total) * 100),
      };
    }),
    malformed,
  };
}

// `goal show ID` rollup: derives task linkage (task.goalIds), plan
// linkage (member planKey ∪ goal.linkedPlanKeys), per-state counts,
// percent, evaluated successMetrics and a coarse deadline health.
// Read-only — nothing persists. Lives here rather than worklog.mjs
// because it joins plans (planStatus) — worklog cannot import this
// module without a cycle.
// `plan preview KEY`: the pre-execution x-ray — members, wave schedule,
// initial readiness, ordering risks and an aggregate token estimate of
// what a host reads to run the plan. Strictly read-only: nothing is
// persisted, mirroring the recordPlanRun preview contract.
export function previewPlan(ctx, key) {
  const plan = getPlan(ctx, key);
  // planStatus tolerates unreadable member files (per-member try/catch);
  // nextPlanTasks and planWaves throw on them — so member records are
  // read first and readiness/waves degrade when any read fails.
  const status = planStatus(ctx, key);
  const records = new Map();
  const risks = [];
  for (const t of plan.tasks) {
    try {
      records.set(t.key, getTask(ctx, t.id));
    } catch (e) {
      risks.push({ kind: 'unreadable', member: t.key,
        error: e.code ?? 'ERROR' });
    }
  }
  const schedulable = !risks.some((r) => r.kind === 'unreadable');
  const next = schedulable ? nextPlanTasks(ctx, key) : [];
  const schedule = schedulable
    ? planWaves(ctx, key) : { waves: null, unscheduled: null };

  if (schedule.unscheduled?.length > 0) {
    risks.push({ kind: 'unschedulable',
      members: schedule.unscheduled.map((u) => u.key),
      note: 'wave solver left members unscheduled — inspect dependsOn '
        + 'for cycles or unsatisfiable chains' });
  }
  const triaged = new Map(plan.tasks
    // V3 descriptors carry explicit `triage: null` — truthy check, same
    // as nextPlanTasks; `!== undefined` would count nulls as triaged.
    .filter((t) => t.triage && t.triage !== 'do')
    .map((t) => [t.key, t.triage]));
  for (const n of next) {
    if (n.status !== 'blocked') continue;
    const hit = n.blockedBy.filter((d) => triaged.has(d));
    if (hit.length > 0) {
      risks.push({ kind: 'triage-block', member: n.key, blockers: hit,
        note: 'blocked by triaged member(s)' });
    }
  }
  // Task 685 (design decision (b)): dependents of an ABANDON member are
  // permanently blocked — ABANDON never transitions out and never
  // satisfies a dependent (task 256) — and the solver leaves them
  // unscheduled. Surface the abandoned blocker(s) as their own risk so
  // the x-ray states the reason instead of only the generic
  // unschedulable note. There is no waiver path in this read model: the
  // owner resolves it by disposing/abandoning the dependent or by
  // replanning, each recorded on the task/plan history.
  const abandonedMembers = new Set(next
    .filter((n) => n.status === 'abandoned').map((n) => n.key));
  for (const n of next) {
    if (n.status !== 'blocked') continue;
    const hit = n.blockedBy.filter((d) => abandonedMembers.has(d));
    if (hit.length > 0) {
      risks.push({ kind: 'abandon-block', member: n.key, blockers: hit,
        note: 'blocked by abandoned member(s) — terminal failure that '
          + 'never satisfies dependents; dispose or abandon the '
          + 'dependent, or replan' });
    }
  }
  // Owner-decision annotations are escalation points, not task dispositions.
  // Surface them in the x-ray even when the DAG would otherwise call the
  // member ready: dependency readiness and decision readiness are distinct.
  for (const t of plan.tasks) {
    if (t.blocking?.class === OWNER_DECISION_BLOCKING_CLASS
        && t.blocking.status === 'pending') {
      risks.push({ kind: 'owner-decision', member: t.key,
        reason: t.blocking.reason, since: t.blocking.since,
        decisionRef: t.blocking.decisionRef,
        note: 'member is waiting on an owner decision (plan annotation)' });
    }
  }
  // Terminal dispositions share the finished definition with
  // nextPlanTasks/planWaves (task 256): a dropped member reports
  // status 'closed' there and is never scheduled, so there is no
  // dropped-scheduled contradiction left to flag.
  // Parallel wave members declaring overlapping write regions can
  // collide — same equal-or-containment rule as preAction hooks; an
  // empty scope declares no region and never overlaps.
  for (const w of schedule.waves ?? []) {
    if (!w.parallel) continue;
    const scoped = w.tasks
      .map((t) => [t.key, records.get(t.key)?.scope ?? []])
      .filter(([, s]) => s.length > 0);
    for (let i = 0; i < scoped.length; i++) {
      for (let j = i + 1; j < scoped.length; j++) {
        const [ka, sa] = scoped[i];
        const [kb, sb] = scoped[j];
        const overlaps = sa.some((a) => sb.some((b) => a === b
          || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)));
        if (overlaps) {
          risks.push({ kind: 'scope-overlap', wave: w.wave,
            members: [ka, kb],
            note: 'parallel members declare overlapping write regions' });
        }
      }
    }
  }

  const members = plan.tasks.map((t) => ({
    key: t.key, id: t.id,
    estimatedTokens: records.has(t.key)
      ? estimateJson(records.get(t.key)).estimatedTokens : null,
  }));
  const membersTokens = members
    .reduce((acc, m) => acc + (m.estimatedTokens ?? 0), 0);
  // estimateJson measures the re-serialized doc — file whitespace is
  // lost; heuristic only, not a byte count.
  const planTokens = estimateJson(plan).estimatedTokens;
  const byStatus = (s) => next.filter((n) => n.status === s);
  return {
    schemaVersion: 1,
    mode: 'preview',
    plan: { key: plan.key, title: plan.title },
    derivedStatus: status.status,
    terminalMembers: status.terminalMembers,
    done: status.done,
    total: status.total,
    percent: status.percent,
    readiness: schedulable ? {
      counts: status.counts,
      ready: byStatus('ready').map((n) => n.key),
      blocked: byStatus('blocked')
        .map((n) => ({ key: n.key, blockedBy: n.blockedBy })),
      active: byStatus('active').map((n) => n.key),
      closed: byStatus('closed').map((n) => n.key),
      triaged: byStatus('triaged')
        .map((n) => ({ key: n.key, triage: n.triage,
          reason: n.triageReason ?? null })),
      abandoned: byStatus('abandoned').map((n) => n.key),
    } : { degraded: true, counts: status.counts,
      note: 'member read failures — see orderingRisks' },
    waves: schedule.waves,
    unscheduled: schedule.unscheduled,
    waveReadiness: schedule.waveReadiness ?? null,
    governance: {
      // Plan-level declarations are constraints/evidence for hosts and
      // reviewers. They do not weaken member transition gates: budget and
      // closeContract remain policy inputs, and standingAuthorizations are
      // references to owner approval evidence rather than executable grants.
      aggregateRisk: plan.aggregateRisk ?? null,
      closeContract: plan.closeContract ?? null,
      standingAuthorizations: plan.standingAuthorizations ?? null,
      budget: plan.budget ?? null,
      enforcement: 'transition-and-approval-gates-enforce-owner-decision-and-closeContract; requirements-and-standingAuthorizations-declarative',
    },
    orderingRisks: risks,
    tokenEstimate: {
      estimator: TOKEN_ESTIMATOR,
      plan: planTokens,
      members,
      total: planTokens + membersTokens,
    },
  };
}

// `plan validate KEY` (task 358): collect-mode structural report over the
// STORED plan document — unique member keys/ids, plan-internal dependsOn
// resolvability, acyclicity and declared-wave coherence with the
// topological order. Read-only: nothing is persisted and no execution is
// scheduled. Unlike getPlan (which throws PLAN_MALFORMED on the first
// defect), this never throws on a plan defect: every defect becomes an
// issue entry so an external runner can consume {valid, issues} on
// stdout. Only a malformed plan KEY (INVALID_VALUE from requireKey, same
// as every other plan verb) still throws.
//
// Reuse, not reimplementation: cycle detection is delegated to the shared
// validateDag and wave coherence to validateDeclaredWaveConsistency (the
// same checks validatePlanShape/getPlan run at load); this function only
// enumerates the simple set defects (duplicates, unknown/self deps) that
// those throw-first validators cannot report exhaustively, and only
// consults validatePlanShape when enumeration found nothing, to surface
// residual shape defects (title, schemaVersion, unknown keys...).
// Readiness/derived status reuse nextPlanTasks (ready/blockedBy) and
// planStatus (derivePlanStatus) unchanged.
//
// Delegated, deliberately NOT duplicated here (triage 399 precedence):
// referential existence for task-record links — a member's relations /
// goalIds naming records that may not exist — belongs to audit task
// 289-datos-integridad-referencial-de-enlaces (still PLAN when 358 was
// implemented). Plan-internal dependsOn resolvability above is 358's own
// contract and is fully checked. Member task files that cannot be read
// are surfaced as unreadableMembers (previewPlan degradation semantics),
// not as a structural invalidity.
export function validatePlan(ctx, key) {
  requireKey(key, 'plan key');
  const delegatedChecks = [{
    check: 'referential-existence',
    fields: ['relations', 'goalIds'],
    delegatedTo: '289-datos-integridad-referencial-de-enlaces',
    note: 'existence of task-record links is owned by task 289 '
      + '(triage 399: 289 before 358 in overlaps); plan-internal '
      + 'dependsOn resolvability is checked above via validateDag',
  }];
  const report = (issues) => ({
    schemaVersion: 1,
    plan: key,
    valid: issues.length === 0,
    issues,
    checks: {
      uniqueKeys: !issues.some((i) => i.code === 'DUPLICATE_TASK_KEY'),
      uniqueTaskIds: !issues.some((i) => i.code === 'DUPLICATE_TASK_ID'),
      dependsOnResolvable: !issues.some(
        (i) => i.code === 'UNKNOWN_DEPENDENCY'
          || i.code === 'SELF_DEPENDENCY'),
      acyclic: !issues.some((i) => i.code === 'DEPENDENCY_CYCLE'),
      wavesCoherent: !issues.some(
        (i) => i.code === 'WAVE_INCOHERENT' || i.code === 'DUPLICATE_WAVE'),
    },
    topologicalOrder: null,
    derivedWaves: null,
    declaredWaveOrder: null,
    derivedStatus: null,
    readiness: null,
    unreadableMembers: [],
    delegatedChecks,
  });

  const file = planFileAbs(ctx, key);
  const st = lstatOrNull(file);
  if (!st) {
    return report([{
      code: 'PLAN_NOT_FOUND', message: `plan not found: ${key}`,
    }]);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return report([{
      code: 'SYMLINK_REJECTED',
      message: `plan file may not be a link: ${key}`,
    }]);
  }
  let plan;
  try {
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    if (limited.exceeded) {
      return report([{
        code: 'DOCUMENT_TOO_LARGE',
        message: `plan ${key} exceeds document limit`,
      }]);
    }
    const text = decodeUtf8Strict(
      limited.content, 'PLAN_MALFORMED', `plan ${key}`);
    try {
      plan = JSON.parse(text);
    } catch {
      return report([{
        code: 'PLAN_MALFORMED',
        message: `plan ${key} contains malformed JSON`,
      }]);
    }
  } catch (e) {
    return report([{
      code: e.code || 'PLAN_MALFORMED', message: e.message,
    }]);
  }
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) {
    return report([{
      code: 'PLAN_MALFORMED', message: `plan ${key} is not an object`,
    }]);
  }

  const issues = [];
  if (typeof plan.key === 'string' && plan.key !== key) {
    issues.push({
      code: 'PLAN_KEY_MISMATCH',
      message: `plan key ${plan.key} does not match filename ${key}`,
    });
  }
  if (!Array.isArray(plan.tasks) || plan.tasks.length === 0) {
    issues.push({
      code: 'EMPTY_PLAN',
      message: Array.isArray(plan.tasks)
        ? `plan ${key} declares no tasks`
        : `plan ${key} has no tasks array`,
    });
    return report(issues);
  }

  // Enumerate set defects exhaustively (validateDag/validatePlanShape
  // stop at the first one). Malformed entries are skipped for graph
  // purposes and reported once each.
  const allKeys = new Set(plan.tasks
    .filter((t) => t !== null && typeof t === 'object'
      && typeof t.key === 'string')
    .map((t) => t.key));
  const keySet = new Set();
  const idSet = new Map();
  const entries = []; // {key, dependsOn<string[]>, wave} — first occurrence
  for (const [i, t] of plan.tasks.entries()) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)
        || typeof t.key !== 'string' || !KEY_RE.test(t.key)) {
      issues.push({
        code: 'MALFORMED_TASK',
        message: `plan ${key}.tasks[${i}] has no usable key`,
      });
      continue;
    }
    let deps = [];
    if (t.dependsOn !== undefined) {
      if (!Array.isArray(t.dependsOn)
          || !t.dependsOn.every((d) => typeof d === 'string')) {
        issues.push({
          code: 'MALFORMED_DEPENDENCY', task: t.key,
          message: `plan ${key} task '${t.key}'.dependsOn must be an `
            + 'array of task keys',
        });
      } else {
        deps = [...new Set(t.dependsOn)];
      }
    }
    const dupKey = keySet.has(t.key);
    if (dupKey) {
      issues.push({
        code: 'DUPLICATE_TASK_KEY', task: t.key,
        message: `plan ${key} duplicates task key '${t.key}'`,
      });
    } else {
      keySet.add(t.key);
    }
    if (typeof t.id === 'string' && t.id !== '') {
      const lid = t.id.toLowerCase();
      if (idSet.has(lid)) {
        issues.push({
          code: 'DUPLICATE_TASK_ID', task: t.key, id: t.id,
          message: `plan ${key} duplicates task id ${t.id} `
            + `(first on '${idSet.get(lid)}')`,
        });
      } else {
        idSet.set(lid, t.key);
      }
    }
    if (dupKey) continue;
    entries.push({ key: t.key, dependsOn: deps, wave: t.wave });
    for (const dep of deps) {
      if (dep === t.key) {
        issues.push({
          code: 'SELF_DEPENDENCY', task: t.key, dependency: dep,
          message: `plan ${key}: task '${t.key}' depends on itself`,
        });
      } else if (!allKeys.has(dep)) {
        issues.push({
          code: 'UNKNOWN_DEPENDENCY', task: t.key, dependency: dep,
          message: `plan ${key}: task '${t.key}' depends on unknown `
            + `key '${dep}'`,
        });
      }
    }
  }

  // Cycles: delegate to the shared DAG validator over the resolvable
  // subgraph (unknown/self edges already reported above), so cycle
  // semantics stay single-sourced in validateDag.
  try {
    validateDag(entries.map((e) => ({
      key: e.key,
      dependsOn: e.dependsOn.filter((d) => d !== e.key && keySet.has(d)),
    })), `plan ${key}`, keySet);
  } catch (e) {
    const chain = /through '([^']+)'/.exec(e.message || '')?.[1]
      ?.split('->') ?? null;
    issues.push({
      code: 'DEPENDENCY_CYCLE',
      ...(chain ? { cycle: chain } : {}),
      message: e.message,
    });
  }

  // Declared waves: duplicate waveOrder entries are a set defect;
  // coherence itself is delegated to validateDeclaredWaveConsistency.
  if (Array.isArray(plan.waveOrder)) {
    const seenWaves = new Set();
    for (const wave of plan.waveOrder) {
      if (typeof wave !== 'string') continue;
      if (seenWaves.has(wave)) {
        issues.push({
          code: 'DUPLICATE_WAVE', wave,
          message: `plan ${key} duplicates declared wave '${wave}'`,
        });
      }
      seenWaves.add(wave);
    }
  }
  try {
    validateDeclaredWaveConsistency(entries,
      plan.waveOrder ?? null, `plan ${key}`, 'PLAN_INVALID_WAVE');
  } catch (e) {
    issues.push({ code: 'WAVE_INCOHERENT', message: e.message });
  }

  // Residual shape defects (everything validatePlanShape checks beyond
  // the graph): surface its first error only when enumeration found
  // nothing more specific to report.
  let shapeOk = issues.length === 0;
  if (shapeOk) {
    try {
      validatePlanShape(plan, `plan ${key}`);
    } catch (e) {
      shapeOk = false;
      issues.push({
        code: e.code || 'PLAN_MALFORMED', message: e.message,
      });
    }
  }

  const out = report(issues);
  out.declaredWaveOrder = Array.isArray(plan.waveOrder)
    ? [...plan.waveOrder] : null;
  if (!shapeOk || issues.length > 0) return out;

  // Valid: topological order by Kahn levels over the stored order (the
  // DAG is proven acyclic by validateDag above), then readiness/status
  // through the existing derived machinery.
  const done = new Set();
  const levels = [];
  const order = [];
  while (done.size < entries.length) {
    const level = entries.filter((e) => !done.has(e.key)
      && e.dependsOn.every((d) => done.has(d))).map((e) => e.key);
    if (level.length === 0) break; // unreachable for a validated DAG
    levels.push(level);
    for (const k of level) { done.add(k); order.push(k); }
  }
  out.topologicalOrder = order;
  out.derivedWaves = levels;
  try {
    out.derivedStatus = planStatus(ctx, key).derivedStatus;
  } catch { out.derivedStatus = null; }
  try {
    const next = nextPlanTasks(ctx, key);
    out.readiness = {
      ready: next.filter((n) => n.status === 'ready').map((n) => n.key),
      blocked: next.filter((n) => n.status === 'blocked')
        .map((n) => ({ key: n.key, blockedBy: n.blockedBy })),
    };
  } catch {
    // nextPlanTasks fails closed on the first unreadable member; mirror
    // previewPlan and enumerate them instead of failing the report.
    for (const t of plan.tasks) {
      try { getTask(ctx, t.id); } catch { out.unreadableMembers.push(t.key); }
    }
  }
  return out;
}

function evaluateGoalMetric(m) {
  const out = { ...m, met: null };
  if (m.current === null || m.current === undefined) return out;
  const num = typeof m.target === 'number' && typeof m.current === 'number';
  const cmp = num ? (a, b) => a - b
    : typeof m.target === 'string' && typeof m.current === 'string'
      ? (a, b) => (a < b ? -1 : a > b ? 1 : 0) : null;
  if (cmp === null) return out; // mixed types: unevaluable, not failed
  const d = cmp(m.current, m.target);
  out.met = m.operator === 'eq' ? d === 0
    : m.operator === 'lt' ? d < 0
    : m.operator === 'lte' ? d <= 0
    : m.operator === 'gte' ? d >= 0
    : d > 0;
  return out;
}

export function goalRollup(ctx, goalId) {
  if (!isUUID(goalId)) {
    throw err('INVALID_ID', 'goal id must be a UUID');
  }
  // Resolving against a truncated window would answer INVALID_ID for a
  // goal that exists: fail closed like every other goal-id resolution.
  const listed = listGoals(ctx);
  if (listed.truncated) {
    throw err('GOAL_LOG_TRUNCATED',
      'goals log exceeds the readable window; '
      + 'goal rollup cannot resolve goal ids — compact the goals log below the byte window and retry');
  }
  const goal = listed.goals.find(
    (g) => g.id.toLowerCase() === goalId.toLowerCase());
  if (!goal) {
    throw err('INVALID_ID', `goal ${goalId} not found`);
  }
  const gid = goal.id.toLowerCase();
  const linked = listTasks(ctx).tasks.filter(
    (t) => (t.goalIds ?? []).some((id) =>
      typeof id === 'string' && id.toLowerCase() === gid));
  const counts = {};
  let done = 0;
  for (const t of linked) {
    const dropped = isDroppedPlanMember(t);
    counts[dropped ? 'dropped' : t.state] =
      (counts[dropped ? 'dropped' : t.state] ?? 0) + 1;
    if (isFinishedPlanMember(t)) done += 1;
  }
  const percent = linked.length === 0 ? null
    : Math.round((done / linked.length) * 100);
  const planKeys = new Set(
    linked.map((t) => t.planKey).filter((k) => typeof k === 'string'));
  for (const k of goal.linkedPlanKeys ?? []) planKeys.add(k);
  const plans = [...planKeys].sort().map((k) => {
    try {
      const st = planStatus(ctx, k);
      return { key: k, status: st.status, percent: st.percent };
    } catch (e) {
      return { key: k, status: null, error: e.code ?? 'ERROR' };
    }
  });
  const deadline = typeof goal.deadline === 'string'
    ? Date.parse(goal.deadline) : NaN;
  const health = !Number.isFinite(deadline) ? null
    : percent === 100 ? 'on-track'
    : Date.now() > deadline ? 'at-risk' : 'on-track';
  return {
    goal,
    tasks: linked.map((t) => ({
      id: t.id, title: t.title ?? null, state: t.state,
      disposition: t.disposition ?? null, planKey: t.planKey ?? null,
    })),
    taskCount: linked.length,
    counts,
    percent,
    plans,
    successMetrics: (goal.successMetrics ?? []).map(evaluateGoalMetric),
    health,
  };
}

const MAX_PLAN_RUN_CHECKPOINTS = 50;
const MAX_PLAN_CONCLUSIONS = 50;

export function planConclusionRel(ctx, key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw err('INVALID_VALUE', 'plan key must be a lowercase slug');
  }
  return `${ctx.config.paths.state}/plan-conclusions/${key}.json`;
}

function readPlanConclusionRecord(ctx, key) {
  const rel = planConclusionRel(ctx, key);
  const abs = resolveInside(ctx.projectRoot, rel, 'plan conclusion');
  const st = lstatOrNull(abs);
  if (!st) return { abs, rel, record: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('PLAN_RUN_MALFORMED',
      `plan conclusion path is not a regular file: ${rel}`);
  }
  const limits = loadLimits();
  let parsed;
  try {
    const limited = readFileLimited(abs, limits.maxDocumentBytes);
    if (limited.exceeded) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan conclusion '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    const text = decodeUtf8Strict(limited.content, 'PLAN_RUN_MALFORMED', rel);
    parsed = JSON.parse(text);
  } catch (e) {
    if (e && e.code) throw e;
    throw err('PLAN_RUN_MALFORMED',
      `plan conclusion '${key}' is not valid JSON`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
      || parsed.schemaVersion !== 1 || parsed.planKey !== key
      || !Number.isSafeInteger(parsed.revision) || parsed.revision < 0
      || !Array.isArray(parsed.conclusions)
      || parsed.conclusions.length > MAX_PLAN_CONCLUSIONS) {
    throw err('PLAN_RUN_MALFORMED',
      `plan conclusion record for '${key}' has invalid shape`);
  }
  return { abs, rel, record: parsed };
}

// Terminal member outcomes for the retrospective: CLOSE -> 'ok',
// ABANDON -> 'fail', terminal disposition -> 'dropped' (descoped, not
// failed — the outcomes log has no third value, so dropped members get
// no outcome entry, only a place in the summary/report).
function memberOutcome(state, disposition) {
  if (state === 'CLOSE') return 'ok';
  if (state === 'ABANDON') return 'fail';
  if (hasTerminalDisposition({ disposition })) return 'dropped';
  return null;
}

// Crash-window idempotency for concludePlan: the conclusion record is the
// durable marker, but the worklog side effects land before it. A retry after
// a crash between both used to append the same lines again. An identical
// entry in a bounded tail of the very log we write to carries no new
// information, so skipping it is safe even when it came from an earlier
// conclusion. The window is bounded by the reader tail, like every other
// worklog consumer.
function recentOutcomeKeys(ctx) {
  try {
    return new Set(readWorklog(ctx, 'outcomes', { tail: 1000 }).entries
      .filter((e) => e && typeof e.taskId === 'string'
        && Array.isArray(e.skills))
      .map((e) => `${e.taskId}:${e.outcome}:${e.skills.join(',')}`));
  } catch { return new Set(); }
}

function activityAlreadyRecorded(ctx, entry) {
  try {
    return readWorklog(ctx, 'activity', { tail: 200 }).entries.some(
      (e) => e && e.kind === entry.kind && e.title === entry.title
        && e.summary === entry.summary && e.linked === entry.linked);
  } catch { return false; }
}

// `plan conclude KEY`: retrospective over member outcomes. Read-only
// without apply; with apply it appends per-member outcomes to the
// worklog (once per member — earlier conclusions are remembered), a
// plan-level activity line, an optional report artifact and a bounded
// conclusion record that makes repeat calls idempotent.
/**
 * @param {any} ctx
 * @param {string} key
 * @param {{apply?: boolean, partial?: boolean, report?: boolean,
 *   now?: string}} options
 */
export function concludePlan(ctx, key,
    { apply = false, partial = false, report = false, now } = {}) {
  const plan = getPlan(ctx, key);
  const members = plan.tasks.map((t) => {
    let rec = null;
    let error = null;
    try { rec = getTask(ctx, t.id); } catch (e) {
      error = e.code ?? 'ERROR';
    }
    const state = rec?.state ?? null;
    const disposition = rec?.disposition ?? null;
    const outcome = error !== null ? null
      : memberOutcome(state, disposition);
    const created = rec?.createdAt ? Date.parse(rec.createdAt) : null;
    const updated = rec?.updatedAt ? Date.parse(rec.updatedAt) : null;
    return {
      key: t.key, id: t.id, state, disposition, outcome, error,
      skills: Array.isArray(rec?.skills) ? rec.skills : [],
      durationMs: created !== null && updated !== null
        ? Math.max(0, updated - created) : null,
    };
  });
  const pending = members.filter((m) => m.outcome === null);
  if (pending.length > 0 && !partial) {
    throw err('PLAN_NOT_TERMINAL',
      `plan '${key}' has ${pending.length} non-terminal member(s): `
        + pending.map((m) => m.key).join(', ')
        + ' — pass --partial to conclude anyway');
  }
  const counts = {};
  for (const m of members) {
    const bucket = m.error !== null ? 'unreadable' : (m.outcome ?? m.state);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  const summary = {
    plan: key,
    status: derivePlanStatus(members),
    partial,
    counts,
    ...(plan.closeContract ? { closeContract: plan.closeContract } : {}),
    members: members.map((m) => ({
      key: m.key, id: m.id, state: m.state, outcome: m.outcome,
      durationMs: m.durationMs, skills: m.skills,
      ...(m.disposition ? { disposition: m.disposition } : {}),
      ...(m.error ? { error: m.error } : {}),
    })),
  };
  // Idempotency digest over the member outcome set.
  const digest = canonicalDigest({
    members: members.map((m) => [m.id, m.state, m.disposition?.kind ?? null]),
    partial,
  });
  const ts = typeof now === 'string' && now ? now : new Date().toISOString();

  if (!apply) {
    const { rel, record } = readPlanConclusionRecord(ctx, key);
    const latest = record?.conclusions[record.conclusions.length - 1] ?? null;
    const recorded = new Set(
      (record?.conclusions ?? []).flatMap((c) => c.wroteMembers ?? []));
    const toWrite = members.filter(
      (m) => (m.outcome === 'ok' || m.outcome === 'fail')
        && !recorded.has(m.id));
    return {
      mode: 'preview', plan: key, summary, digest,
      alreadyConcluded: latest !== null && latest.digest === digest,
      wouldWrite: {
        outcomes: toWrite.map((m) => m.id),
        activity: true, report,
      },
      path: rel,
    };
  }

  const rel = planConclusionRel(ctx, key);
  const abs = resolveInside(ctx.projectRoot, rel, 'plan conclusion');
  mkdirpSync(path.dirname(abs));
  const lock = acquireVerifiedLock(
    `${abs}.lock`, 'PLAN_RUN_LOCKED',
    `plan conclusion for '${key}' is locked by another writer`);
  const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  try {
    // Re-read under the lock so a writer that landed between the caller's
    // snapshot and lock acquisition cannot have its conclusion overwritten.
    const { record } = readPlanConclusionRecord(ctx, key);
    const latest = record?.conclusions[record.conclusions.length - 1] ?? null;
    if (latest !== null && latest.digest === digest) {
      return {
        mode: 'noop', plan: key, summary: latest.summary, digest,
        wrote: { outcomes: 0, activity: false, report: false },
        path: rel,
      };
    }
    const recorded = new Set(
      (record?.conclusions ?? []).flatMap((c) => c.wroteMembers ?? []));
    const toWrite = members.filter(
      (m) => (m.outcome === 'ok' || m.outcome === 'fail')
        && !recorded.has(m.id));
    // Worklog side effects happen first; the record only marks them as
    // written after they actually land, so a crash mid-write leaves no
    // phantom marks and the next call simply retries. The retry skips lines
    // already present in a bounded tail of each log, so it cannot duplicate
    // the outcome or activity entries it wrote before the crash.
    let appendedOutcomes = 0;
    const alreadyOutcomes = recentOutcomeKeys(ctx);
    for (const m of toWrite) {
      const keyOf = `${m.id}:${m.outcome}:${m.skills.join(',')}`;
      if (alreadyOutcomes.has(keyOf)) continue;
      appendWorklog(ctx, 'outcomes', {
        taskId: m.id, outcome: m.outcome, skills: m.skills });
      alreadyOutcomes.add(keyOf);
      appendedOutcomes += 1;
    }
    const activityEntry = {
      taskId: null,
      title: `plan conclude '${key}'`,
      summary: `status ${summary.status}; ok ${counts.ok ?? 0}, fail `
        + `${counts.fail ?? 0}, dropped ${counts.dropped ?? 0}`
        + (partial ? `, ${pending.length} pending (partial)` : ''),
      kind: 'plan-conclusion',
      linked: `plan:${key}`,
    };
    if (!activityAlreadyRecorded(ctx, activityEntry)) {
      appendWorklog(ctx, 'activity', activityEntry);
    }
    let reportRel = null;
    if (report) {
      const prepared = prepareArtifact(ctx, 'report', {
        title: `plan conclusion '${key}'`,
        body: JSON.stringify(summary, null, 2),
        references: [],
      });
      mkdirpSync(path.dirname(prepared.file.abs));
      const rtmp = `${prepared.file.abs}.tmp.`
        + crypto.randomBytes(8).toString('hex');
      fs.writeFileSync(rtmp, prepared.file.content, { flag: 'wx' });
      renameSyncWithRetry(rtmp, prepared.file.abs);
      reportRel = prepared.file.rel;
    }
    const conclusion = {
      at: ts, digest, partial,
      summary,
      wroteMembers: toWrite.map((m) => m.id),
      ...(reportRel !== null ? { report: reportRel } : {}),
    };
    const next = {
      schemaVersion: 1,
      planKey: key,
      revision: (record?.revision ?? -1) + 1,
      createdAt: record?.createdAt ?? ts,
      updatedAt: ts,
      conclusions: [...(record?.conclusions ?? []), conclusion]
        .slice(-MAX_PLAN_CONCLUSIONS),
    };
    const payload = JSON.stringify(next, null, 2) + '\n';
    const limits = loadLimits();
    if (Buffer.byteLength(payload, 'utf8') > limits.maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan conclusion record for '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    fs.writeFileSync(tmpAbs, payload, { flag: 'wx' });
    renameSyncWithRetry(tmpAbs, abs);
    return {
      mode: 'applied', plan: key, summary, digest,
      wrote: {
        outcomes: appendedOutcomes, activity: true,
        report: reportRel !== null,
        ...(reportRel !== null ? { reportPath: reportRel } : {}),
      },
      path: rel,
    };
  } catch (e) {
    removeIfExists(tmpAbs);
    throw e;
  } finally {
    releaseVerifiedLock(lock);
  }
}


export function planRunRel(ctx, key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw err('INVALID_VALUE', 'plan key must be a lowercase slug');
  }
  return `${ctx.config.paths.state}/plan-runs/${key}.json`;
}

function validatePlanRunRecord(raw, key) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('PLAN_RUN_MALFORMED', `plan run record for '${key}' must be an object`);
  }
  if (raw.schemaVersion !== 1 || raw.planKey !== key
      || !Number.isSafeInteger(raw.revision) || raw.revision < 0
      || !Array.isArray(raw.checkpoints)
      || raw.checkpoints.length > MAX_PLAN_RUN_CHECKPOINTS) {
    throw err('PLAN_RUN_MALFORMED', `plan run record for '${key}' has invalid shape`);
  }
  return raw;
}

function readPlanRunRecord(ctx, key) {
  const rel = planRunRel(ctx, key);
  const abs = resolveInside(ctx.projectRoot, rel, 'plan run');
  const st = lstatOrNull(abs);
  if (!st) return { abs, rel, record: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('PLAN_RUN_MALFORMED', `plan run path is not a regular file: ${rel}`);
  }
  const limits = loadLimits();
  let parsed;
  try {
    const limited = readFileLimited(abs, limits.maxDocumentBytes);
    if (limited.exceeded) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan run '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    const text = decodeUtf8Strict(limited.content, 'PLAN_RUN_MALFORMED', rel);
    parsed = JSON.parse(text);
  } catch (e) {
    if (e && e.code) throw e;
    throw err('PLAN_RUN_MALFORMED', `plan run '${key}' is not valid JSON`);
  }
  return { abs, rel, record: validatePlanRunRecord(parsed, key) };
}

function summarizeResume(schedule, record) {
  const remainingTasks = schedule.waves.flatMap((w) => w.tasks.map((t) => t.key));
  // Abandoned members count toward the total but never toward completed:
  // a plan with a terminal failure is never 'complete' in run state.
  const totalTasks = remainingTasks.length + schedule.closed.length
    + schedule.abandoned.length + schedule.triaged.length
    + schedule.unscheduled.length;
  const completedTasks = schedule.closed.length;
  const percent = totalTasks === 0 ? 100
    : Math.round((completedTasks / totalTasks) * 100);
  const prevClosed = new Set(record?.latest?.closed ?? []);
  const completedSinceLastCheckpoint = schedule.closed.filter(
    (k) => !prevClosed.has(k));
  return {
    totalTasks,
    completedTasks,
    remainingTasks,
    remainingWaves: schedule.waves.length,
    percent,
    nextWave: schedule.waves[0] ?? null,
    completedSinceLastCheckpoint,
    complete: remainingTasks.length === 0 && schedule.abandoned.length === 0
      && schedule.unscheduled.length === 0,
  };
}

// Read-only view of persisted plan-run progress combined with live wave
// readiness so interrupted multi-task runs can resume accurately.
export function planRunState(ctx, key) {
  const schedule = planWaves(ctx, key);
  const { rel, record } = readPlanRunRecord(ctx, key);
  const resume = summarizeResume(schedule, record);
  return {
    persisted: record !== null,
    path: rel,
    run: record,
    resume,
  };
}

// Computes the wave schedule and builds a bounded execution checkpoint.
// Without apply=true it is strictly read-only (preview); with apply=true
// it persists atomically under a verified lock at <state>/plan-runs/<key>.json.
/**
 * @param {any} ctx
 * @param {string} key
 * @param {{apply?: boolean, now?: string}} options
 */
export function recordPlanRun(ctx, key, { apply = false, now } = {}) {
  const schedule = planWaves(ctx, key);
  const ts = typeof now === 'string' && now ? now : new Date().toISOString();
  const buildNext = (existing) => {
    const resume = summarizeResume(schedule, existing);
    const checkpoint = {
      at: ts,
      waveCount: schedule.waves.length,
      closed: [...schedule.closed],
      remaining: [...resume.remainingTasks],
      completedTasks: resume.completedTasks,
      totalTasks: resume.totalTasks,
      percent: resume.percent,
      waves: schedule.waves.map((w) => ({
        wave: w.wave,
        parallel: w.parallel,
        tasks: w.tasks.map((t) => ({
          key: t.key, id: t.id, state: t.state, status: t.status,
        })),
      })),
    };
    const prevCheckpoints = existing ? existing.checkpoints : [];
    const checkpoints = [...prevCheckpoints, checkpoint]
      .slice(-MAX_PLAN_RUN_CHECKPOINTS);
    return {
      resume,
      record: {
        schemaVersion: 1,
        planKey: schedule.plan.key,
        planTitle: schedule.plan.title,
        revision: existing ? existing.revision + 1 : 0,
        createdAt: existing ? existing.createdAt : ts,
        updatedAt: ts,
        checkpoints,
        latest: checkpoint,
      },
    };
  };

  if (!apply) {
    const { rel, record: existing } = readPlanRunRecord(ctx, key);
    const { resume, record } = buildNext(existing);
    return {
      ...schedule,
      mode: 'preview',
      persisted: existing !== null,
      path: rel,
      run: existing,
      proposedCheckpoint: record.latest,
      resume,
    };
  }

  const rel = planRunRel(ctx, key);
  const abs = resolveInside(ctx.projectRoot, rel, 'plan run');
  mkdirpSync(path.dirname(abs));
  const lock = acquireVerifiedLock(
    `${abs}.lock`, 'PLAN_RUN_LOCKED',
    `plan run for '${key}' is locked by another writer`);
  const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  try {
    const { record: existing } = readPlanRunRecord(ctx, key);
    const { resume, record } = buildNext(existing);
    const payload = JSON.stringify(record, null, 2) + '\n';
    const limits = loadLimits();
    if (Buffer.byteLength(payload, 'utf8') > limits.maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        `plan run record for '${key}' exceeds ${limits.maxDocumentBytes} bytes`);
    }
    fs.writeFileSync(tmpAbs, payload, { flag: 'wx' });
    renameSyncWithRetry(tmpAbs, abs);
    return {
      ...schedule,
      mode: 'applied',
      persisted: true,
      path: rel,
      run: record,
      resume,
    };
  } finally {
    try { if (lstatOrNull(tmpAbs)) fs.unlinkSync(tmpAbs); } catch { /* noop */ }
    releaseVerifiedLock(lock);
  }
}
