// SPDX-License-Identifier: Apache-2.0
// OpenCode Console interop (task b1ea69ee, experimental): read a locally
// DECLARED workspace budget snapshot (remaining caps, applicable policies,
// workspace/tenant, provenance, capture/expiry dates) and let an external
// runner clamp its local budgets to the client's declared headroom.
//
// Hard boundaries:
// - No network client, no Console credentials, no remote writes and no
//   billing/ledger of our own. The declaration is a local record of declared
//   values with provenance; identifiers and dates are claims, not
//   authenticated identity.
// - Credential-bearing keys are rejected everywhere in the declaration, and
//   values are never echoed in errors.
// - Without a declaration (project not federated / no Console), resolution
//   degrades to the project's local declared budgets (effectiveBudgetLimits),
//   and policy defaults apply exactly as before.
// - A present-but-stale declaration fails closed for dispatch instead of
//   silently falling back to local ceilings that could exceed the client cap.
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from './fsx.mjs';
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { BUDGET_LIMIT_KEYS } from './policy.mjs';
import { effectiveBudgetLimits, exhaustedBudgetMeasures } from './budgets.mjs';

export const CONSOLE_WORKSPACE_DECLARATION_SCHEMA = 1;
export const CONSOLE_DECLARATION_MAX_BYTES = 131072;
const CONSOLE_DECLARATION_REL = 'console/workspace-budget.json';

const DECLARATION_KEYS = Object.freeze([
  'schemaVersion', 'workspace', 'capturedAt', 'expiresAt', 'provenance',
  'remaining', 'policies',
]);
const WORKSPACE_KEYS = Object.freeze(['workspaceId', 'tenant']);
const PROVENANCE_KEYS = Object.freeze([
  'source', 'ref', 'recordedBy', 'recordedAt',
]);
const PROVENANCE_SOURCES = Object.freeze([
  'console-api', 'console-export', 'operator-declared',
]);
const POLICY_KEYS = Object.freeze(['id', 'applies', 'ref']);
const MAX_POLICIES = 64;

// Anything that looks like a credential carrier is refused, at any depth,
// before any field is interpreted. No value is ever included in the error.
const CREDENTIAL_KEY_RE =
  /secret|token|password|passwd|api[-_]?key|apikey|authorization|cookie|credential|bearer|private[-_]?key/i;
const POLICY_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// Opaque reference only: scheme://path with no userinfo, query or fragment,
// so a URL-shaped reference cannot smuggle a token or a password.
const OPAQUE_REF_RE = /^[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9._~:/-]+$/;
const MAX_REF_CHARS = 512;
const MAX_LABEL_CHARS = 128;

const isCanon = (v) => typeof v === 'string'
  && Number.isFinite(Date.parse(v))
  && new Date(Date.parse(v)).toISOString() === v;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function malformed(message) {
  return err('POLICY_MALFORMED', `console interop declaration: ${message}`);
}

function credentialKeyIn(value, path) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = credentialKeyIn(value[i], `${path}[${i}]`);
      if (hit !== null) return hit;
    }
    return null;
  }
  if (!isObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (CREDENTIAL_KEY_RE.test(key)) return `${path}.${key}`;
    const hit = credentialKeyIn(value[key], `${path}.${key}`);
    if (hit !== null) return hit;
  }
  return null;
}

function requireLabel(value, label) {
  if (typeof value !== 'string' || value.trim() === ''
      || value.trim() !== value || value.length > MAX_LABEL_CHARS) {
    throw malformed(`${label} must be a non-empty string of at most `
      + `${MAX_LABEL_CHARS} characters`);
  }
  return value;
}

function requireRef(value, label) {
  if (typeof value !== 'string' || value.length > MAX_REF_CHARS
      || !OPAQUE_REF_RE.test(value)) {
    throw malformed(`${label} must be an opaque scheme://path reference without `
      + 'userinfo, query or fragment');
  }
  return value;
}

function checkKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw malformed(`${label} has unknown key '${key}'`);
    }
  }
}

function validateWorkspace(value) {
  if (!isObject(value)) throw malformed('workspace must be an object');
  checkKeys(value, WORKSPACE_KEYS, 'workspace');
  return {
    workspaceId: requireLabel(value.workspaceId, 'workspace.workspaceId'),
    tenant: requireLabel(value.tenant, 'workspace.tenant'),
  };
}

function validateProvenance(value) {
  if (!isObject(value)) throw malformed('provenance must be an object');
  checkKeys(value, PROVENANCE_KEYS, 'provenance');
  if (!PROVENANCE_SOURCES.includes(value.source)) {
    throw malformed('provenance.source must be one of '
      + PROVENANCE_SOURCES.join('|'));
  }
  if (!isCanon(value.recordedAt)) {
    throw malformed('provenance.recordedAt must be a canonical ISO-8601 UTC timestamp');
  }
  return {
    source: value.source,
    ref: requireRef(value.ref, 'provenance.ref'),
    recordedBy: requireLabel(value.recordedBy, 'provenance.recordedBy'),
    recordedAt: value.recordedAt,
  };
}

function validateRemaining(value) {
  if (!isObject(value)) throw malformed('remaining must be an object');
  const out = {};
  for (const key of Object.keys(value)) {
    if (!BUDGET_LIMIT_KEYS.includes(key)) {
      throw malformed(`remaining has unknown measure '${key}'`);
    }
    const cap = value[key];
    if (!Number.isSafeInteger(cap) || cap < 0) {
      throw malformed(`remaining.${key} must be a non-negative integer`);
    }
    out[key] = cap;
  }
  return out;
}

function validatePolicies(value) {
  if (!Array.isArray(value)) throw malformed('policies must be an array');
  if (value.length > MAX_POLICIES) {
    throw malformed(`policies allows at most ${MAX_POLICIES} entries`);
  }
  return value.map((item, i) => {
    const label = `policies[${i}]`;
    if (!isObject(item)) throw malformed(`${label} must be an object`);
    checkKeys(item, POLICY_KEYS, label);
    if (typeof item.id !== 'string' || !POLICY_ID_RE.test(item.id)) {
      throw malformed(`${label}.id must match ${POLICY_ID_RE}`);
    }
    if (typeof item.applies !== 'boolean') {
      throw malformed(`${label}.applies must be boolean`);
    }
    const policy = { id: item.id, applies: item.applies };
    if (item.ref !== undefined) {
      policy.ref = requireRef(item.ref, `${label}.ref`);
    }
    return policy;
  });
}

// The exact field matrix this module consumes (and the reference documents).
export function consoleDeclarationFields() {
  return [
    'schemaVersion',
    'workspace.workspaceId',
    'workspace.tenant',
    'capturedAt',
    'expiresAt',
    'provenance.source',
    'provenance.ref',
    'provenance.recordedBy',
    'provenance.recordedAt',
    ...BUDGET_LIMIT_KEYS.map((key) => `remaining.${key}`),
    'policies[].id',
    'policies[].applies',
    'policies[].ref',
  ];
}

export function validateConsoleDeclaration(value) {
  if (!isObject(value)) throw malformed('must be a JSON object');
  const credential = credentialKeyIn(value, 'declaration');
  if (credential !== null) {
    throw malformed(`must not carry credential-bearing field at ${credential}`);
  }
  checkKeys(value, DECLARATION_KEYS, 'declaration');
  if (value.schemaVersion !== CONSOLE_WORKSPACE_DECLARATION_SCHEMA) {
    throw malformed(`schemaVersion must be ${CONSOLE_WORKSPACE_DECLARATION_SCHEMA}`);
  }
  const workspace = validateWorkspace(value.workspace);
  if (!isCanon(value.capturedAt)) {
    throw malformed('capturedAt must be a canonical ISO-8601 UTC timestamp');
  }
  if (!isCanon(value.expiresAt)) {
    throw malformed('expiresAt must be a canonical ISO-8601 UTC timestamp');
  }
  if (Date.parse(value.expiresAt) <= Date.parse(value.capturedAt)) {
    throw malformed('expiresAt must be later than capturedAt');
  }
  return {
    schemaVersion: CONSOLE_WORKSPACE_DECLARATION_SCHEMA,
    workspace,
    capturedAt: value.capturedAt,
    expiresAt: value.expiresAt,
    provenance: validateProvenance(value.provenance),
    remaining: validateRemaining(value.remaining),
    policies: validatePolicies(value.policies),
  };
}

export function consoleDeclarationRel(ctx) {
  return `${ctx.config.paths.state}/${CONSOLE_DECLARATION_REL}`;
}

function declarationAbs(ctx, rel) {
  return resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'console workspace declaration');
}

// Read + validate the optional local declaration. Absence is the
// not-federated default; a present malformed or credential-bearing file fails
// closed instead of being silently ignored.
export function loadConsoleDeclaration(ctx) {
  const rel = consoleDeclarationRel(ctx);
  const abs = declarationAbs(ctx, rel);
  const st = lstatOrNull(abs);
  if (st === null) return { present: false, rel, declaration: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed('must be a real file');
  }
  const limited = readFileLimited(abs, CONSOLE_DECLARATION_MAX_BYTES);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `console workspace declaration exceeds ${CONSOLE_DECLARATION_MAX_BYTES} bytes`);
  }
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8Strict(
      limited.content, 'POLICY_MALFORMED', 'console workspace declaration'));
  } catch (e) {
    if (e && e.code === 'POLICY_MALFORMED') throw e;
    throw malformed('is not valid JSON');
  }
  return { present: true, rel, declaration: validateConsoleDeclaration(parsed) };
}

function normalizeUsage(usage) {
  if (usage === null || usage === undefined) {
    return Object.fromEntries(BUDGET_LIMIT_KEYS.map((key) => [key, 0]));
  }
  if (!isObject(usage)) {
    throw err('INVALID_VALUE', 'budget usage must be an object');
  }
  const out = {};
  for (const key of Object.keys(usage)) {
    const value = usage[key];
    if (!BUDGET_LIMIT_KEYS.includes(key)) {
      throw err('UNKNOWN_KEY', `budget usage has unknown measure '${key}'`);
    }
    if (!Number.isSafeInteger(value) || value < 0) {
      throw err('INVALID_VALUE', `budget usage.${key} must be a non-negative integer`);
    }
    out[key] = value;
  }
  for (const key of BUDGET_LIMIT_KEYS) {
    if (!Object.hasOwn(out, key)) out[key] = 0;
  }
  return out;
}

// Resolve the ceilings a runner should respect for a task/plan.
//
// - No declaration: mode 'local-declared', degraded to effectiveBudgetLimits.
// - Fresh declaration: mode 'workspace-declared'; each declared remaining
//   measure is an absolute ceiling in the caller's usage basis and clamps the
//   local ceiling to the most restrictive value (min(localLimit, remaining)).
// - Stale declaration (now outside [capturedAt, expiresAt]): fail closed -
//   status 'stale', allowed false, no silent fallback to local ceilings.
export function resolveConsoleBudget({ ctx, task = null, plan = null,
    usage = {}, now = new Date().toISOString() }) {
  if (!isCanon(now)) {
    throw err('INVALID_VALUE', 'console budget now must be a canonical ISO timestamp');
  }
  const normalizedUsage = normalizeUsage(usage);
  const local = effectiveBudgetLimits(task, { plan, ctx });
  const loaded = loadConsoleDeclaration(ctx);
  const localExhausted = exhaustedBudgetMeasures(local, normalizedUsage);

  if (!loaded.present) {
    return {
      mode: 'local-declared',
      federated: false,
      status: 'not-federated',
      degraded: true,
      degradedReason: 'not-federated',
      allowed: localExhausted.length === 0,
      workspace: null,
      provenance: null,
      capturedAt: null,
      expiresAt: null,
      remaining: null,
      policies: null,
      limits: { ...local },
      usage: normalizedUsage,
      exhausted: localExhausted,
      declarationRel: null,
    };
  }

  const { declaration, rel } = loaded;
  const nowMs = Date.parse(now);
  const fresh = nowMs >= Date.parse(declaration.capturedAt)
    && nowMs <= Date.parse(declaration.expiresAt);
  if (!fresh) {
    return {
      mode: 'workspace-declared',
      federated: true,
      status: 'stale',
      degraded: false,
      degradedReason: null,
      allowed: false,
      workspace: { ...declaration.workspace },
      provenance: { ...declaration.provenance },
      capturedAt: declaration.capturedAt,
      expiresAt: declaration.expiresAt,
      remaining: { ...declaration.remaining },
      policies: declaration.policies.map((p) => ({ ...p })),
      limits: { ...local },
      usage: normalizedUsage,
      exhausted: localExhausted,
      declarationRel: rel,
    };
  }

  const limits = { ...local };
  for (const key of BUDGET_LIMIT_KEYS) {
    if (!Object.hasOwn(declaration.remaining, key)) continue;
    const cap = declaration.remaining[key];
    const localLimit = local[key];
    limits[key] = Number.isSafeInteger(localLimit)
      ? Math.min(localLimit, cap) : cap;
  }
  const exhausted = exhaustedBudgetMeasures(limits, normalizedUsage);
  return {
    mode: 'workspace-declared',
    federated: true,
    status: 'fresh',
    degraded: false,
    degradedReason: null,
    allowed: exhausted.length === 0,
    workspace: { ...declaration.workspace },
    provenance: { ...declaration.provenance },
    capturedAt: declaration.capturedAt,
    expiresAt: declaration.expiresAt,
    remaining: { ...declaration.remaining },
    policies: declaration.policies.map((p) => ({ ...p })),
    limits,
    usage: normalizedUsage,
    exhausted,
    declarationRel: rel,
  };
}
