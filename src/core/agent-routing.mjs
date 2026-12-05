// SPDX-License-Identifier: Apache-2.0
// Declarative project-level agent routing. The table maps task/plan key
// prefixes or backlog domains to a declared agentRole plus capability
// baselines. It never dispatches anything: workflow packets expose the
// resolution for the host/orchestrator, and absent matches preserve the
// task declaration or the orchestrator default.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { decodeUtf8Strict, readFileLimited } from './fsx.mjs';

const LIMIT_BYTES = 256 * 1024;
const MAX_RULES = 100;
const MAX_CAPABILITIES = 32;
const SLUGISH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/;
const REL = path.join('policy', 'agent-routing.json');
const MODEL_TIERS = Object.freeze(['fast', 'standard', 'reasoning']);
const FAILURE_STATUSES = new Set(['fail', 'error']);
const MAX_FAILURES_PER_STEP = 10;
const RESOLVE_OPTION_KEYS = new Set(['sameErrorFailures']);

function malformed(msg) {
  return err('POLICY_MALFORMED', `agent-routing policy: ${msg}`);
}

function closedKeys(obj, allowed, label) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw malformed(`${label} has unknown key '${k}'`);
  }
}

function nonEmptyString(v, label, pattern = null) {
  if (typeof v !== 'string' || v.trim() === ''
      || (pattern && !pattern.test(v))) {
    throw malformed(`${label} must be a non-empty bounded slug/string`);
  }
  return v;
}

export function agentRoutingPath(ctx) {
  return path.resolve(ctx.projectRoot, ctx.configDir, REL);
}

function modelTierValue(v, label) {
  if (!MODEL_TIERS.includes(v)) {
    throw malformed(`${label} must be fast|standard|reasoning`);
  }
  return v;
}

function validateModelEscalation(value) {
  if (value === undefined) {
    return { enabled: false, sameErrorFailuresPerStep: 1 };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw malformed('modelEscalation must be an object');
  }
  closedKeys(value, ['enabled', 'sameErrorFailuresPerStep'], 'modelEscalation');
  const enabled = value.enabled ?? true;
  if (typeof enabled !== 'boolean') {
    throw malformed('modelEscalation.enabled must be boolean');
  }
  const perStep = value.sameErrorFailuresPerStep ?? 1;
  if (!Number.isSafeInteger(perStep) || perStep < 1
      || perStep > MAX_FAILURES_PER_STEP) {
    throw malformed(
      `modelEscalation.sameErrorFailuresPerStep must be an integer in 1..${MAX_FAILURES_PER_STEP}`);
  }
  return { enabled, sameErrorFailuresPerStep: perStep };
}

// Missing file means an empty policy. A present malformed file fails closed:
// silent fallback would hide an ownership/configuration error.
export function loadAgentRouting(ctx) {
  const file = agentRoutingPath(ctx);
  let st = null;
  try { st = fs.lstatSync(file); } catch { /* absent */ }
  if (!st) {
    return {
      schemaVersion: 1, rules: [], source: null,
      defaultModelTier: null,
      modelEscalation: { enabled: false, sameErrorFailuresPerStep: 1 },
    };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw malformed('policy/agent-routing.json must be a real file');
  }
  let data;
  try {
    const limited = readFileLimited(file, LIMIT_BYTES);
    if (limited.exceeded) throw malformed(`exceeds ${LIMIT_BYTES} bytes`);
    data = JSON.parse(decodeUtf8Strict(
      limited.content, 'POLICY_MALFORMED', 'agent-routing policy'));
  } catch (e) {
    if (e?.code === 'POLICY_MALFORMED') throw e;
    throw malformed('is not valid JSON');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw malformed('root must be an object');
  }
  closedKeys(data, ['schemaVersion', 'rules', 'defaultModelTier', 'modelEscalation'], 'root');
  if (data.schemaVersion !== 1) throw malformed('schemaVersion must be 1');
  if (!Array.isArray(data.rules) || data.rules.length > MAX_RULES) {
    throw malformed(`rules must be an array of at most ${MAX_RULES}`);
  }
  const defaultModelTier = data.defaultModelTier === undefined ? null
    : modelTierValue(data.defaultModelTier, 'defaultModelTier');
  const modelEscalation = validateModelEscalation(data.modelEscalation);
  const ids = new Set();
  const rules = data.rules.map((r, i) => {
    const label = `rules[${i}]`;
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw malformed(`${label} must be an object`);
    }
    closedKeys(r, ['id', 'match', 'agentRole', 'requiredCapabilities', 'modelTier'], label);
    const id = r.id === undefined ? null : nonEmptyString(r.id, `${label}.id`);
    if (id && ids.has(id)) throw malformed(`duplicate rule id '${id}'`);
    if (id) ids.add(id);
    if (r.match === null || typeof r.match !== 'object' || Array.isArray(r.match)) {
      throw malformed(`${label}.match must be an object`);
    }
    closedKeys(r.match, ['keyPrefix', 'backlog', 'modelTier'], `${label}.match`);
    const match = {};
    if (r.match.keyPrefix !== undefined) {
      match.keyPrefix = nonEmptyString(
        r.match.keyPrefix, `${label}.match.keyPrefix`, SLUGISH);
    }
    if (r.match.backlog !== undefined) {
      match.backlog = nonEmptyString(
        r.match.backlog, `${label}.match.backlog`, SLUGISH);
    }
    if (r.match.modelTier !== undefined) {
      match.modelTier = modelTierValue(
        r.match.modelTier, `${label}.match.modelTier`);
    }
    if (!match.keyPrefix && !match.backlog && !match.modelTier) {
      throw malformed(`${label}.match must declare keyPrefix, backlog and/or modelTier`);
    }
    const out = { id, match };
    if (r.agentRole !== undefined) {
      out.agentRole = nonEmptyString(r.agentRole, `${label}.agentRole`, SLUGISH);
    }
    if (r.requiredCapabilities !== undefined) {
      if (!Array.isArray(r.requiredCapabilities)
          || r.requiredCapabilities.length > MAX_CAPABILITIES
          || !r.requiredCapabilities.every(
            (c) => typeof c === 'string' && c.trim() !== '')) {
        throw malformed(
          `${label}.requiredCapabilities must be an array of non-empty strings`);
      }
      out.requiredCapabilities = [...new Set(r.requiredCapabilities)];
    }
    if (r.modelTier !== undefined) {
      out.modelTier = modelTierValue(r.modelTier, `${label}.modelTier`);
    }
    if (!out.agentRole && !out.requiredCapabilities && !out.modelTier) {
      throw malformed(
        `${label} must map to agentRole, requiredCapabilities and/or modelTier`);
    }
    return out;
  });
  return {
    schemaVersion: 1, rules, source: REL.replaceAll('\\', '/'),
    defaultModelTier, modelEscalation,
  };
}

function ruleMatches(rule, task, inputModelTier) {
  // Task slugs are numeric (`NNN-title`) in this harness. Match both the
  // stored key and the unnumbered title tail so domain prefixes such as
  // `sec-` remain usable without pretending the sequence number is semantic.
  const tail = typeof task.slug === 'string'
    ? task.slug.replace(/^\d+-/, '') : null;
  const keyCandidates = [task.slug, tail, task.planKey, task.id]
    .filter((v) => typeof v === 'string' && v !== '');
  if (rule.match.keyPrefix
      && !keyCandidates.some((k) => k.startsWith(rule.match.keyPrefix))) {
    return false;
  }
  if (rule.match.backlog && (task.backlog ?? 'default') !== rule.match.backlog) {
    return false;
  }
  if (rule.match.modelTier && inputModelTier !== rule.match.modelTier) {
    return false;
  }
  return true;
}

// verification.checks is an attestation, not an execution feed. The only
// honest same-error signal available to core is exact equality of the
// normalized command+cwd+evidence tuple across trailing fail/error checks.
// Hashing keeps the routing packet free of potentially sensitive evidence
// text while still making the grouping auditable.
function checkFingerprint(check) {
  const normalized = [check?.command, check?.cwd, check?.evidence]
    .map((v) => String(v ?? '')).join('\n')
    .toLowerCase().replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function trailingSameErrorFailures(task) {
  const checks = Array.isArray(task?.verification?.checks)
    ? task.verification.checks : [];
  let count = 0;
  let fingerprint = null;
  for (let i = checks.length - 1; i >= 0; i -= 1) {
    const check = checks[i];
    if (check === null || typeof check !== 'object'
        || !FAILURE_STATUSES.has(check.status)) {
      break;
    }
    const fp = checkFingerprint(check);
    if (fingerprint === null) fingerprint = fp;
    else if (fp !== fingerprint) break;
    count += 1;
  }
  return {
    count,
    fingerprint: count > 0 ? fingerprint : null,
    basis: 'verification.checks trailing fail/error entries; sha256(normalized command+cwd+evidence)',
  };
}

function escalationResolution(policy, baseTier, failure) {
  const cfg = policy.modelEscalation;
  const out = {
    enabled: cfg.enabled,
    sameErrorFailuresPerStep: cfg.sameErrorFailuresPerStep,
    consecutiveSameErrorFailures: failure.count,
    failureFingerprint: failure.fingerprint,
    evidenceBasis: failure.basis,
    action: 'none',
    steps: 0,
    recommendedModelTier: baseTier,
    humanEscalation: false,
    note: 'advisory routing only — it neither mutates task state nor bypasses owner gates',
  };
  if (!cfg.enabled) {
    out.action = 'disabled';
    return out;
  }
  if (baseTier === null || !MODEL_TIERS.includes(baseTier)) {
    out.action = 'unavailable';
    out.recommendedModelTier = null;
    return out;
  }
  if (failure.count < cfg.sameErrorFailuresPerStep) return out;
  // The count is a trigger, not a multiplier: the effective tier already
  // represents escalations the host applied, so doubling it would skip
  // tiers and amplify cost. Each threshold hit recommends exactly one step.
  out.steps = 1;
  const targetIndex = MODEL_TIERS.indexOf(baseTier) + 1;
  if (targetIndex < MODEL_TIERS.length) {
    out.action = 'escalate-tier';
    out.recommendedModelTier = MODEL_TIERS[targetIndex];
    return out;
  }
  // The existing recovery ladder uses two identical failures as its owner
  // gate. Recommending a human earlier at the top tier would silently
  // tighten that gate, so the advisory threshold is max(policy N, 2).
  const humanThreshold = Math.max(cfg.sameErrorFailuresPerStep, 2);
  out.humanEscalationThreshold = humanThreshold;
  if (failure.count < humanThreshold) {
    out.steps = 0;
    return out;
  }
  out.action = 'escalate-human';
  out.recommendedModelTier = null;
  out.humanEscalation = true;
  return out;
}

// First matching rule wins — table order is the explicit precedence mechanism.
// agentRole is single-valued, so a mapped role supersedes the record/default;
// capabilities are additive because both rule baselines and task-specific
// declarations are meaningful. Model escalation is advisory routing evidence
// for the host: it does not retry, mutate task state, authorize work or
// replace the recovery ladder's owner gate.
export function resolveAgentRouting(ctx, task, options = {}) {
  for (const key of Object.keys(options)) {
    if (!RESOLVE_OPTION_KEYS.has(key)) {
      throw err('INVALID_ARGS',
        `resolveAgentRouting received unknown option '${key}'`);
    }
  }
  if (options.sameErrorFailures !== undefined
      && (!Number.isSafeInteger(options.sameErrorFailures)
        || options.sameErrorFailures < 0)) {
    throw err('INVALID_ARGS',
      'sameErrorFailures must be a non-negative safe integer');
  }
  const policy = loadAgentRouting(ctx);
  const declaredModelTier = task.modelTier ?? null;
  const inputModelTier = declaredModelTier ?? policy.defaultModelTier;
  const index = policy.rules.findIndex(
    (r) => ruleMatches(r, task, inputModelTier));
  const rule = index >= 0 ? policy.rules[index] : null;
  const effectiveRequiredCapabilities = [...new Set([
    ...(rule?.requiredCapabilities ?? []),
    ...(Array.isArray(task.requiredCapabilities) ? task.requiredCapabilities : []),
  ])];
  const effectiveModelTier = rule?.modelTier ?? declaredModelTier
    ?? policy.defaultModelTier ?? null;
  const observed = options.sameErrorFailures === undefined
    ? trailingSameErrorFailures(task)
    : {
      count: options.sameErrorFailures,
      fingerprint: null,
      basis: 'caller-provided same-error failure count',
    };
  const modelEscalation = escalationResolution(
    policy, effectiveModelTier, observed);
  return {
    source: policy.source,
    matched: rule !== null,
    ruleIndex: rule ? index : null,
    ruleId: rule?.id ?? null,
    match: rule?.match ?? null,
    declaredAgentRole: task.agentRole ?? null,
    declaredRequiredCapabilities: Array.isArray(task.requiredCapabilities)
      ? task.requiredCapabilities : [],
    effectiveAgentRole: rule?.agentRole ?? task.agentRole ?? null,
    effectiveRequiredCapabilities,
    declaredModelTier,
    policyDefaultModelTier: policy.defaultModelTier,
    effectiveModelTier,
    modelTierFallback: rule?.modelTier ? 'rule'
      : (declaredModelTier ? 'declared'
        : (policy.defaultModelTier ? 'policy-default' : 'none')),
    modelEscalation,
    fallback: rule ? 'rule' : (task.agentRole ? 'declared' : 'orchestrator-default'),
  };
}
