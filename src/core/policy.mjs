// SPDX-License-Identifier: Apache-2.0
// Canonical workflow policy loader: policy/workflow.json is the single
// source of truth for states, transitions, actions and acceptance rules.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { err } from './errors.mjs';
import { decodeUtf8Strict, readFileLimited, readJsonFile } from './fsx.mjs';

const LIMIT_BYTES = 1048576; // 1MiB policy-file bound (no policy/fsx cycle)

const POLICY_DIR = fileURLToPath(new URL('../../policy/', import.meta.url));
const POLICY_PATH = fileURLToPath(
  new URL('../../policy/workflow.json', import.meta.url));

// Policy objects are immutable declared facts: deep-freeze before caching
// so a caller can never tune them, and only cache on success so a failed
// load never poisons subsequent reads.
function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

// Authored workflow graph: transitions, actions and the acceptance
// contract are pinned in code like constraints (transition.mjs) and
// methodology.json — file divergence fails closed with POLICY_INVALID.
const AUTHORED = deepFreeze({
  initial: 'PLAN',
  transitions: {
    PLAN: ['ACT', 'RESEARCH', 'STALL', 'ABANDON'],
    ACT: ['VERIFY', 'STALL', 'ABANDON'],
    VERIFY: ['COLLATERAL', 'EVALUATE', 'ACT', 'STALL', 'ABANDON'],
    COLLATERAL: ['RESEARCH', 'ACT', 'EVALUATE', 'STALL', 'ABANDON'],
    RESEARCH: ['PLAN', 'ACT', 'STALL', 'ABANDON'],
    EVALUATE: ['REVIEW', 'ACT', 'STALL', 'ABANDON'],
    REVIEW: ['ACCEPT', 'ACT', 'STALL', 'ABANDON'],
    ACCEPT: ['CLOSE', 'ACT', 'STALL', 'ABANDON'],
    CLOSE: [],
    STALL: ['PLAN', 'ABANDON'],
    ABANDON: [],
  },
  actions: {
    PLAN: ['read', 'research', 'propose'],
    ACT: ['read', 'edit', 'propose'],
    VERIFY: ['read', 'verify', 'propose'],
    COLLATERAL: ['read', 'research', 'propose'],
    RESEARCH: ['read', 'research', 'propose'],
    EVALUATE: ['read', 'evaluate'],
    REVIEW: ['read', 'review'],
    ACCEPT: ['read'],
    CLOSE: ['read'],
    STALL: ['read'],
    ABANDON: ['read'],
  },
  acceptance: {
    verificationStatuses: ['pass'],
    recordableVerificationStatuses: ['pass', 'fail', 'error'],
    recordableReviewVerdicts: ['approve', 'reject', 'changes-requested'],
    reviewVerdict: 'approve',
    freshContextsMustDiffer: true,
    waiverRequiredFields: ['owner', 'reference', 'reason'],
  },
});
const POLICY_ROOT_KEYS = ['schemaVersion', 'initial', 'transitions',
  'actions', 'constraints', 'acceptance', 'execution'];
// policy/workflow.json is machine-only (owner decision 2026-12-31):
// values are short identifiers/tokens, never prose or internal task/decision
// IDs. Narrative lives in docs/adr and docs/architecture. Keys named like
// free-text notes are rejected outright.
const POLICY_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const POLICY_PROSE_KEYS = new Set(['note', 'notes', 'description', 'comment',
  'comments', 'rationale', 'history', 'reason']);

function validateMachinePolicy(value, label = 'policy') {
  if (typeof value === 'string') {
    if (value.length > 80 || !POLICY_TOKEN_RE.test(value)) {
      throw err('POLICY_INVALID',
        `${label} must be a machine token, not prose`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => validateMachinePolicy(item, `${label}[${i}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (POLICY_PROSE_KEYS.has(key.toLowerCase())) {
        throw err('POLICY_INVALID',
          `policy/workflow.json may not declare prose key '${key}'`);
      }
      validateMachinePolicy(item, `${label}.${key}`);
    }
  }
}

// Order-insensitive authored equality: arrays compare as sets (edge and
// vocabulary order is not semantic), objects compare as closed key sets
// recursively, scalars compare strictly.
function authoredEqual(got, want) {
  if (Array.isArray(want)) {
    return Array.isArray(got) && got.length === want.length
      && got.every((x) => want.includes(x));
  }
  if (want !== null && typeof want === 'object') {
    return got !== null && typeof got === 'object' && !Array.isArray(got)
      && Object.keys(got).length === Object.keys(want).length
      && Object.keys(want).every((k) => authoredEqual(got[k], want[k]));
  }
  return got === want;
}

let cached = null;

export function loadPolicy() {
  if (cached) return cached;
  const policy = readJsonFile(POLICY_PATH, 'workflow policy');
  if (policy.schemaVersion !== 1
      || typeof policy.initial !== 'string'
      || policy.transitions === null || typeof policy.transitions !== 'object'
      || policy.actions === null || typeof policy.actions !== 'object'
      || policy.acceptance === null || typeof policy.acceptance !== 'object') {
    throw err('POLICY_INVALID', 'policy/workflow.json has an unexpected shape');
  }
  if (!Array.isArray(policy.transitions[policy.initial])) {
    throw err('POLICY_INVALID', 'policy initial state is not declared in transitions');
  }
  for (const [state, next] of Object.entries(policy.transitions)) {
    if (!Array.isArray(next) || !Array.isArray(policy.actions[state])) {
      throw err('POLICY_INVALID', `policy state '${state}' lacks transitions or actions`);
    }
  }
  const rootKeys = Object.keys(policy);
  if (policy.initial !== AUTHORED.initial
      || rootKeys.length !== POLICY_ROOT_KEYS.length
      || !rootKeys.every((k) => POLICY_ROOT_KEYS.includes(k))
      || !authoredEqual(policy.transitions, AUTHORED.transitions)
      || !authoredEqual(policy.actions, AUTHORED.actions)
      || !authoredEqual(policy.acceptance, AUTHORED.acceptance)) {
    throw err('POLICY_INVALID',
      'policy/workflow.json diverges from the authored workflow graph');
  }
  validateMachinePolicy(policy);
  cached = deepFreeze(policy);
  return cached;
}

export function knownStates() {
  return Object.keys(loadPolicy().transitions);
}

export function isTransitionAllowed(from, to) {
  const policy = loadPolicy();
  const next = policy.transitions[from];
  return Array.isArray(next) && next.includes(to);
}

// States with no outgoing transitions are terminal (CLOSE, ABANDON and
// any future terminal state the authored graph may add) — metrics and
// readiness counts must exclude them rather than name them one by one.
export function terminalStates() {
  const { transitions } = loadPolicy();
  return Object.keys(transitions)
    .filter((s) => Array.isArray(transitions[s])
      && transitions[s].length === 0);
}

export function knownActions() {
  const all = new Set();
  for (const list of Object.values(loadPolicy().actions)) {
    for (const a of list) all.add(a);
  }
  return all;
}

function loadPolicyFile(name, label, dir = POLICY_DIR) {
  const file = path.join(dir, name);
  let data;
  try {
    const limited = readFileLimited(file, LIMIT_BYTES);
    if (limited.exceeded) {
      throw err('POLICY_MALFORMED',
        `${label} exceeds ${LIMIT_BYTES} bytes: policy/${name}`);
    }
    data = JSON.parse(decodeUtf8Strict(
      limited.content, 'POLICY_MALFORMED', `${label}: policy/${name}`));
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      throw err('POLICY_NOT_FOUND', `${label} not found: policy/${name}`);
    }
    if (e && e.code === 'POLICY_MALFORMED') {
      throw e;
    }
    throw err('POLICY_MALFORMED', `${label} is not valid JSON: policy/${name}`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw err('POLICY_MALFORMED', `${label} must be a JSON object`);
  }
  if (data.schemaVersion !== 1) {
    throw err('POLICY_MALFORMED', `${label} schemaVersion must be 1`);
  }
  return data;
}

// Operational budget limit keys shared by policy defaults
// (operation-limits.budgetDefaults) and per-record `budget` overrides on
// plans and tasks. Names describe what the harness can honestly measure:
// recorded journal operations and member dispatches, never native tool
// calls (budgetMeasures:'explicitly-recorded-operations-only').
export const BUDGET_LIMIT_KEYS = Object.freeze([
  'maxIterations', 'maxRecordedOperations', 'maxSubAgentDispatches',
  'maxConsecutiveFails', 'maxDurationMinutes',
]);

// Declared gate coverage (operation-limits.gateCoverage): which native-tool
// classes the installed host hook-gates actually evaluate. `edit-class` was
// the original shipped scope (Edit/Write/MultiEdit/NotebookEdit through
// `task gate`, ADR 0004). Since task 606 (owner decision 605, ADR 0008),
// the shipped declaration is `full`: edit-class AND exec-class tools
// delegating always in `task gate` where a host surface is wired — per-host
// wired flags in hooks-policy.mjs govern, network/MCP/UI/reads stay out,
// and `full` never claims a sandbox. Closed enum, and absence keeps the
// historical edit-class posture so pinned project copies and fixtures
// authored before the field stay loadable.
export const GATE_COVERAGE_VALUES = Object.freeze(['edit-class', 'full']);
export const GATE_COVERAGE_DEFAULT = 'edit-class';

// Journal retention block (task 444): closed declarative keys beside the
// other operation-limit validators. The validator lives here — not in
// journal/retention.mjs — because the domain-packages boundary only
// allows entering the journal package through journal/index.mjs, and
// the kernel already imports this loader; importing the kernel back
// would be a cycle. journal/retention.mjs re-exports these for journal
// consumers that want one import surface.
//
// Closed design: retention here can only HARDEN keeping data. The
// records journal archives intact and is never deleted by configuration;
// snapshot/worklog TTLs therefore accept only null (retained forever) —
// a purge TTL for evidence is a typed refusal, never a silent no-op.
export const JOURNAL_RETENTION_KEYS = Object.freeze([
  'terminalOperationTtlDays',
  'snapshotTtlDays',
  'worklogTtlDays',
]);
export const JOURNAL_RETENTION_DEFAULTS = Object.freeze({
  terminalOperationTtlDays: null,
  snapshotTtlDays: null,
  worklogTtlDays: null,
});

/**
 * Validate and normalize the declared journalRetention block. Absence
 * (undefined) yields the conservative defaults — pinned project copies
 * authored before the field keep loading. A present-but-invalid block
 * throws POLICY_MALFORMED (fail closed, never a silent fallback).
 */
export function validateJournalRetentionPolicy(value) {
  const malformed = (message) => err('POLICY_MALFORMED',
    `operation-limits.journalRetention: ${message}`);
  if (value === undefined) return { ...JOURNAL_RETENTION_DEFAULTS };
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype
        && Object.getPrototypeOf(value) !== null)) {
    throw malformed('must be a plain object');
  }
  for (const key of Object.keys(value)) {
    if (!JOURNAL_RETENTION_KEYS.includes(key)) {
      throw malformed(`unknown key '${key}'`);
    }
  }
  const ttl = value.terminalOperationTtlDays;
  if (ttl !== undefined && ttl !== null
      && (!Number.isSafeInteger(ttl) || ttl < 0)) {
    throw malformed(
      'terminalOperationTtlDays must be a non-negative integer or null');
  }
  for (const key of ['snapshotTtlDays', 'worklogTtlDays']) {
    if (value[key] !== undefined && value[key] !== null) {
      throw malformed(
        `${key} must be null: snapshots and worklogs are journal `
        + 'evidence and are never purged by retention policy');
    }
  }
  return {
    terminalOperationTtlDays: ttl ?? null,
    snapshotTtlDays: null,
    worklogTtlDays: null,
  };
}

// Derived-artifact GC block (task 290): same closed loader lane as
// journalRetention above, deliberately NOT inside that block — the 444
// keys govern records-journal eligibility and must stay null-only for
// evidence, while these keys govern only DERIVED local artifacts that
// are regenerable by construction: the state cache files
// (structure/catalog), SIEM export copies under integrity/, and
// orphaned harness staging temps. A null TTL (the default) disables a
// class entirely: nothing ages out, exactly the historical behaviour.
// A non-negative integer only makes artifacts OLDER than the TTL
// eligible for the journal GC pass (journal/index.mjs); it can never
// reach records, snapshots, worklogs, checkpoints or signing keys —
// those paths are simply never enumerated by the GC.
export const DERIVED_GC_KEYS = Object.freeze([
  'structureCacheTtlDays',
  'siemExportTtlDays',
  'orphanTempTtlDays',
]);
export const DERIVED_GC_DEFAULTS = Object.freeze({
  structureCacheTtlDays: null,
  siemExportTtlDays: null,
  orphanTempTtlDays: null,
});

/**
 * Validate and normalize the declared derivedGc block. Absence
 * (undefined) yields the disabled defaults — pinned project copies
 * authored before the field keep loading. A present-but-invalid block
 * throws POLICY_MALFORMED (fail closed, never a silent fallback), so
 * the GC pass refuses typed before enumerating or deleting anything.
 */
export function validateDerivedGcPolicy(value) {
  const malformed = (message) => err('POLICY_MALFORMED',
    `operation-limits.derivedGc: ${message}`);
  if (value === undefined) return { ...DERIVED_GC_DEFAULTS };
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype
        && Object.getPrototypeOf(value) !== null)) {
    throw malformed('must be a plain object');
  }
  for (const key of Object.keys(value)) {
    if (!DERIVED_GC_KEYS.includes(key)) {
      throw malformed(`unknown key '${key}'`);
    }
  }
  const result = {};
  for (const key of DERIVED_GC_KEYS) {
    const ttl = value[key];
    if (ttl !== undefined && ttl !== null
        && (!Number.isSafeInteger(ttl) || ttl < 0)) {
      throw malformed(`${key} must be a non-negative integer or null`);
    }
    result[key] = ttl ?? null;
  }
  return result;
}

// Discovery scan bounds (task 274): same closed loader lane as
// derivedGc/journalRetention above. Depth and entry caps for the
// read-only project scan (src/discovery/inspect.mjs) were hardcoded
// constants (4 / 1000); they are declared facts now so an installation
// can tune them deliberately instead of by editing code. The fallback
// defaults remain 4 / 1000 for pinned copies authored before the field;
// this project's policy explicitly declares 8 / 5000 because its live
// tree exceeds the old caps (raising a cap to silence SCAN_TRUNCATED /
// SCAN_PARTIAL_DEPTH is an explicit policy decision, never a hidden
// constant change). A
// present-but-invalid block — unknown keys, non-positive or
// non-integer caps — throws POLICY_MALFORMED here, so inspectProject
// fails closed typed before scanning anything.
export const DISCOVERY_SCAN_KEYS = Object.freeze([
  'maxDepth',
  'maxEntries',
]);
export const DISCOVERY_SCAN_DEFAULTS = Object.freeze({
  maxDepth: 4,
  maxEntries: 1000,
});

/**
 * Validate and normalize the declared discoveryScan block. Absence
 * (undefined) yields the historical defaults; any other malformed
 * shape throws POLICY_MALFORMED (fail closed, never a silent fallback).
 */
export function validateDiscoveryScanPolicy(value) {
  const malformed = (message) => err('POLICY_MALFORMED',
    `operation-limits.discoveryScan: ${message}`);
  if (value === undefined) return { ...DISCOVERY_SCAN_DEFAULTS };
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype
        && Object.getPrototypeOf(value) !== null)) {
    throw malformed('must be a plain object');
  }
  for (const key of Object.keys(value)) {
    if (!DISCOVERY_SCAN_KEYS.includes(key)) {
      throw malformed(`unknown key '${key}'`);
    }
  }
  const result = {};
  for (const key of DISCOVERY_SCAN_KEYS) {
    const cap = value[key];
    if (cap !== undefined
        && (!Number.isSafeInteger(cap) || cap <= 0)) {
      throw malformed(`${key} must be a positive integer`);
    }
    result[key] = cap ?? DISCOVERY_SCAN_DEFAULTS[key];
  }
  return result;
}

// Caller-declared contract paths (task 708): same closed loader lane
// as discoveryScan above. classifyRisk (task 280) already accepts
// exact extraContractPaths and stays generic — it never hardcodes a
// product's catalog path — but until now no caller passed the option
// and no closed policy key declared the paths, so the CLI classified
// this installation's own resources/manifest.json as medium instead
// of public-contract/high. The declaration lives here beside the
// other operation-limit validators: an array of exact path strings,
// no empties, no duplicates. Absence yields the historical empty
// default (generic projects are unchanged, pinned copies authored
// before the field keep loading); a present-but-invalid value throws
// POLICY_MALFORMED here, and the assess caller re-validates at its
// frontier — so a typo can never silently downgrade high to medium.
export const EXTRA_CONTRACT_PATHS_DEFAULT = Object.freeze([]);

/**
 * Validate and normalize the declared extraContractPaths list.
 * Absence (undefined) yields the empty default; any other malformed
 * shape — non-array, non-string or blank entries, surrounding
 * whitespace (which could never match an exact diff path), or
 * duplicates — throws POLICY_MALFORMED (fail closed, never a silent
 * fallback). Returns a fresh copy the caller may not mutate back
 * into the frozen policy.
 */
export function validateExtraContractPathsPolicy(value) {
  const malformed = (message) => err('POLICY_MALFORMED',
    `operation-limits.extraContractPaths: ${message}`);
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw malformed('must be an array of path strings');
  }
  const seen = new Set();
  for (const p of value) {
    if (typeof p !== 'string' || p.trim() === '' || p !== p.trim()) {
      throw malformed('entries must be non-empty path strings '
        + 'without surrounding whitespace');
    }
    if (seen.has(p)) {
      throw malformed(`duplicate entry '${p}'`);
    }
    seen.add(p);
  }
  return [...value];
}

// Federated identity (tasks 447/739): closed declarative block for the
// optional OIDC IdP. The validator lives here beside the other
// operation-limit validators so loadLimits fails closed before any consumer
// reads the block; token verification and the recorded attestation (which
// never authenticate identity) stay in evidence.mjs.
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
export function normalizeGroupRoleMapping(value, label) {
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

// Authored operation limits (policy/operation-limits.json): document size
// bounds, plan/session caps, capability flags (including the declared
// gateCoverage scope above) and operational budget defaults applied when a
// plan or task record declares no `budget` of its own. A null inside
// budgetDefaults means that measure has no cap.
// Cached per policyDir: production code always reads the canonical dir,
// while tests injecting fixtures keep isolated caches per temp root.
const limitsCache = new Map();
export function loadLimits(opts = {}) {
  const key = path.resolve(opts.policyDir ?? POLICY_DIR);
  const hit = limitsCache.get(key);
  if (hit) return hit;
  const d = loadPolicyFile('operation-limits.json', 'operation limits', key);
  for (const limitKey of ['maxDocumentBytes', 'maxPlanTasks', 'maxSessionEvents']) {
    if (!Number.isInteger(d[limitKey]) || d[limitKey] <= 0) {
      throw err('POLICY_MALFORMED', `operation-limits.${limitKey} must be a positive integer`);
    }
  }
  for (const flagKey of ['executesProjectCommands', 'authenticatesEvidence',
    'interceptsNativeTools']) {
    if (typeof d[flagKey] !== 'boolean') {
      throw err('POLICY_MALFORMED', `operation-limits.${flagKey} must be boolean`);
    }
  }
  // Gate coverage is a closed enum, never free text: a typo would otherwise
  // read as "some coverage declared" while the runtime gate keeps its real
  // edit-class scope. Absence is the only tolerated shape (legacy default);
  // an explicit null or an unknown value fails closed.
  if (Object.hasOwn(d, 'gateCoverage')
      && !GATE_COVERAGE_VALUES.includes(d.gateCoverage)) {
    throw err('POLICY_MALFORMED',
      'operation-limits.gateCoverage must be one of '
      + GATE_COVERAGE_VALUES.join('|'));
  }
  // Route-aware workflow packet budgets are either absent (legacy scalar
  // fallback) or exact: all three declared routes, no unknown keys, each a
  // positive safe integer. A partial or malformed map must fail closed —
  // otherwise one route silently loses its advisory ceiling.
  if (d.packetBudgetByRoute !== undefined) {
    const routes = d.packetBudgetByRoute;
    const expected = ['trivial', 'light', 'sdd'];
    if (routes === null || typeof routes !== 'object' || Array.isArray(routes)) {
      throw err('POLICY_MALFORMED',
        'operation-limits.packetBudgetByRoute must be an object');
    }
    for (const k of Object.keys(routes)) {
      if (!expected.includes(k)) {
        throw err('POLICY_MALFORMED',
          `operation-limits.packetBudgetByRoute received unknown key '${k}'`);
      }
    }
    for (const k of expected) {
      if (!Number.isSafeInteger(routes[k]) || routes[k] <= 0) {
        throw err('POLICY_MALFORMED',
          `operation-limits.packetBudgetByRoute.${k} must be a positive integer`);
      }
    }
  }
  // Journal retention (task 444) is a closed declarative block: absence
  // keeps the conservative defaults (no eligibility delay, no purge —
  // the journal archives intact by design), while a present-but-invalid
  // block — unknown keys, malformed TTLs, or a purge TTL for snapshots /
  // worklogs (evidence, never purgeable) — fails closed here so no
  // consumer can silently fall back to a laxer reading.
  if (d.journalRetention !== undefined) {
    validateJournalRetentionPolicy(d.journalRetention);
  }
  // Derived-artifact GC (task 290) is likewise a closed declarative
  // block: absence keeps every class disabled (null TTLs), while a
  // present-but-invalid block — unknown keys or malformed TTLs — fails
  // closed here so no GC caller can silently fall back to a laxer
  // reading. It can only ever schedule deletion of regenerable derived
  // artifacts; records are never in its reach (see the validator).
  if (d.derivedGc !== undefined) {
    validateDerivedGcPolicy(d.derivedGc);
  }
  // Discovery scan bounds (task 274) are likewise closed: absence keeps
  // the historical 4 / 1000 defaults at the consumer
  // (validateDiscoveryScanPolicy), while a present-but-invalid block
  // fails closed here so no scan can silently fall back to a laxer or
  // tighter reading than the installation declared.
  if (d.discoveryScan !== undefined) {
    validateDiscoveryScanPolicy(d.discoveryScan);
  }
  // Caller-declared contract paths (task 708) are likewise closed:
  // absence keeps the historical empty default at the consumer
  // (validateExtraContractPathsPolicy), while a present-but-invalid
  // list fails closed here so no assess caller can silently fall
  // back to classifying a declared public-contract path as medium.
  if (d.extraContractPaths !== undefined) {
    validateExtraContractPathsPolicy(d.extraContractPaths);
  }
  // Federated identity (tasks 447/739) is the same closed lane: absence
  // keeps the local default at the consumer, while a present-but-invalid
  // block fails closed here so no consumer reads a laxer interpretation
  // (or defers the error until after a token was already trusted).
  if (d.federatedIdentity !== undefined) {
    validateFederatedIdentityPolicy(d.federatedIdentity);
  }
  if (d.budgetDefaults !== undefined) {
    const b = d.budgetDefaults;
    if (b === null || typeof b !== 'object' || Array.isArray(b)) {
      throw err('POLICY_MALFORMED',
        'operation-limits.budgetDefaults must be an object');
    }
    for (const k of Object.keys(b)) {
      if (!BUDGET_LIMIT_KEYS.includes(k)) {
        throw err('POLICY_MALFORMED',
          `operation-limits.budgetDefaults received unknown key '${k}'`);
      }
      const v = b[k];
      if (v !== null && (!Number.isSafeInteger(v) || v <= 0)) {
        throw err('POLICY_MALFORMED',
          `operation-limits.budgetDefaults.${k} must be a positive integer or null`);
      }
    }
  }
  const frozen = deepFreeze(d);
  limitsCache.set(key, frozen);
  return frozen;
}

let cachedJournalPolicy = null;
export function loadJournalPolicy() {
  if (cachedJournalPolicy) return cachedJournalPolicy;
  const d = loadPolicyFile('journal.json', 'journal policy');
  const keys = ['schemaVersion', 'maxOperationEvents', 'maxPendingOperations',
    'defaultPageSize', 'maxPageSize'];
  if (Object.keys(d).some((key) => !keys.includes(key))
      || keys.some((key) => !Object.hasOwn(d, key))) {
    throw err('POLICY_MALFORMED', 'journal policy has missing or unknown keys');
  }
  for (const key of keys.slice(1)) {
    if (!Number.isSafeInteger(d[key]) || d[key] <= 0) {
      throw err('POLICY_MALFORMED', `journal.${key} must be a positive safe integer`);
    }
  }
  if (d.defaultPageSize > d.maxPageSize) {
    throw err('POLICY_MALFORMED', 'journal.defaultPageSize exceeds maxPageSize');
  }
  cachedJournalPolicy = deepFreeze(d);
  return cachedJournalPolicy;
}

// Authored methodology policy (policy/methodology.json): modes, defaults,
// risk categories, gated states, research escalation and false capabilities.
// Immutable declared facts — never tunable thresholds. Validated against
// the authored contract BEFORE any .includes access (no raw TypeErrors),
// deep-frozen before caching, and a failed load never poisons the cache.
let cachedMethodology = null;
export function loadMethodologyPolicy() {
  if (cachedMethodology) return cachedMethodology;
  const d = loadPolicyFile('methodology.json', 'methodology policy');
  const bad = (field, why) => err('POLICY_MALFORMED',
    `methodology.${field}: ${why}`);
  const closed = (v, keys, label) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      throw bad(label, 'must be an object');
    }
    for (const k of Object.keys(v)) {
      if (!keys.includes(k)) {
        throw bad(label, `unknown key '${k}'`);
      }
    }
  };
  closed(d, ['schemaVersion', 'modes', 'legacyDefault', 'interactiveDefault',
    'oddDefinition', 'smallTaskTracking', 'riskCategories', 'gatedTaskStates',
    'researchEscalation', 'authenticatesApprovalIdentity',
    'authenticatesEvidence', 'interceptsNativeTools', 'executesAgents'],
    'root');
  const exactUniqueSet = (v, want, field) => {
    if (!Array.isArray(v) || v.length !== want.length
        || !v.every((x) => typeof x === 'string')
        || new Set(v.map((s) => s.toLowerCase())).size !== v.length
        || ![...v].every((x) => want.includes(x))) {
      throw bad(field, `must be exactly ${JSON.stringify(want)}, unique`);
    }
  };
  exactUniqueSet(d.modes, ['manual', 'organic-sdd', 'sdd'], 'modes');
  if (d.legacyDefault !== 'manual') {
    throw bad('legacyDefault', "must be 'manual'");
  }
  if (d.interactiveDefault !== 'organic-sdd') {
    throw bad('interactiveDefault', "must be 'organic-sdd'");
  }
  if (d.oddDefinition !== 'organic-driven') {
    throw bad('oddDefinition', "must be 'organic-driven'");
  }
  if (d.smallTaskTracking !== 'task-record') {
    throw bad('smallTaskTracking', "must be 'task-record'");
  }
  exactUniqueSet(d.gatedTaskStates, ['ACT', 'ACCEPT'], 'gatedTaskStates');
  exactUniqueSet(d.riskCategories, [
    'security', 'data-integrity', 'public-contract', 'concurrency',
    'delivery', 'external-effects', 'verification-gap', 'other'],
    'riskCategories');
  closed(d.researchEscalation, [
    'investigateAfterSimilarFailures',
    'revisitDesignAfterAttemptsWithoutProgress', 'network',
    'causalGrouping'], 'researchEscalation');
  const esc = d.researchEscalation;
  if (esc.investigateAfterSimilarFailures !== 2) {
    throw bad('researchEscalation.investigateAfterSimilarFailures',
      'must be 2');
  }
  if (esc.revisitDesignAfterAttemptsWithoutProgress !== 3) {
    throw bad('researchEscalation.revisitDesignAfterAttemptsWithoutProgress',
      'must be 3');
  }
  if (esc.network !== 'ask') {
    throw bad('researchEscalation.network', "must be 'ask'");
  }
  if (esc.causalGrouping
      !== 'explicitly-recorded-hypothesis-not-inferred-from-counts') {
    throw bad('researchEscalation.causalGrouping', 'must be the authored value');
  }
  for (const k of ['authenticatesApprovalIdentity', 'authenticatesEvidence',
    'interceptsNativeTools', 'executesAgents']) {
    if (d[k] !== false) {
      throw bad(k, 'must be false');
    }
  }
  // Deep-freeze the whole graph before caching — the returned object is
  // immutable declared policy, never a tunable.
  const frozen = Object.freeze({
    ...d,
    modes: Object.freeze([...d.modes]),
    riskCategories: Object.freeze([...d.riskCategories]),
    gatedTaskStates: Object.freeze([...d.gatedTaskStates]),
    researchEscalation: Object.freeze({ ...d.researchEscalation }),
  });
  cachedMethodology = frozen;
  return frozen;
}

// Authored onboarding defaults (policy/onboarding-defaults.json): workspace,
// default artifact paths, versioning flags and review subdirectory.
let cachedOnboarding = null;
export function loadOnboardingDefaults() {
  if (cachedOnboarding) return cachedOnboarding;
  const d = loadPolicyFile('onboarding-defaults.json', 'onboarding defaults');
  if (typeof d.workspace !== 'string' || d.workspace === '') {
    throw err('POLICY_MALFORMED', 'onboarding-defaults.workspace must be a string');
  }
  cachedOnboarding = deepFreeze(d);
  return cachedOnboarding;
}

// Test seam: drops every cached policy so a fixture can re-author one.
// Production callers must not rely on this — a reset only releases the
// frozen references; already-returned objects stay immutable either way.
export function resetPolicyCaches() {
  cached = null;
  cachedJournalPolicy = null;
  cachedMethodology = null;
  cachedOnboarding = null;
  limitsCache.clear();
}

export function actionsFor(state) {
  return loadPolicy().actions[state] || [];
}
