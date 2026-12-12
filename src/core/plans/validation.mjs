// SPDX-License-Identifier: Apache-2.0
// Plan shape validation: V3 constants, pure field/member validators,
// validatePlanShape/validateDag. No filesystem IO (see index.mjs map).
import { err } from '../errors.mjs';
import { assertDestination } from '../paths.mjs';
import { loadLimits } from '../policy.mjs';
import {
  DATA_CLASSIFICATIONS, validateBudgetShape, validateSharedContext,
} from '../tasks.mjs';
import { isCanonicalTime } from '../artifacts.mjs';

export const KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const TRIAGE_DECISIONS = new Set(['do', 'defer', 'skip', 'blocked']);

const CYNEFIN_DOMAINS = new Set(
  ['clear', 'complicated', 'complex', 'chaotic', 'confused']);

const RISK_GRADES = new Set(['low', 'medium', 'high']);

const APPETITES = new Set(['hours', 'day', 'days', 'weeks']);

// Task V3 fields a plan task entry may forward to its task record.
// 'dependsOn' is intentionally excluded: inside a plan it names plan
// keys (the DAG), not task-record UUIDs.
export const TASK_V3_FORWARD = [
  'backlog', 'priority', 'severity', 'type', 'effort', 'estimate',
  'source', 'relations', 'goalIds', 'analysis', 'steps', 'notes',
  'skills', 'uncertainty', 'allowedTools', 'requiredCapabilities',
  'agentRole', 'expectedOutputs', 'sideEffects', 'executionType',
  'outputContract', 'reviewRubric', 'fallback', 'contextInheritance',
  'modelTier', 'directives', 'sharedContext', 'dataClassification',
  'tags', 'blastRadius',
];

export const PLAN_V3_KEYS = new Set([
  'triage', 'appetite', 'cynefin', 'riskRegister', 'premortem',
  'stopConditions', 'budget',
]);

// Additive V3 extension keys: tolerated on stored V3 records that predate
// them, validated when present, emitted with defaults whenever a plan is
// written as V3. Never required by the stored shape — the required set is
// PLAN_V3_KEYS and stays frozen.
export const PLAN_V3_EXT_KEYS = new Set([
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

export const EFFORT_ORDER = new Map(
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

export const PLAN_INPUT_KEYS = new Set(
  ['key', 'title', 'authorContext', 'tasks', 'specId', 'designId',
    ...PLAN_V3_KEYS, ...PLAN_V3_EXT_KEYS]);

export const PLAN_TASK_KEYS = new Set(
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
export function validateCloseContract(value, label, code) {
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

export function completePlanV3(v3) {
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
export function normalizePlanV3(input, taskKeys, errorFn) {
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
export function validateMemberBlocking(value, label, code) {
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
export function validatePlanMemberExt(t, label, code) {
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
export function validatePlanMemberBrief(t, label, code) {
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

export const isUUID = (v) => typeof v === 'string' && UUID_RE.test(v);

export function requireKey(value, label) {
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
export function validateDeclaredWaveConsistency(tasks, waveOrder, label, code) {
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
