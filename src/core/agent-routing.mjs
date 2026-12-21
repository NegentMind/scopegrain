// SPDX-License-Identifier: Apache-2.0
// Declarative project-level agent routing. The table maps task/plan key
// prefixes or backlog domains to a declared agentRole plus capability
// baselines. It never dispatches anything: workflow packets expose the
// resolution for the host/orchestrator, and absent matches preserve the
// task declaration or the orchestrator default.
//
// Model lanes (tasks 359/360; single-source decision 397): the optional
// modelPresets/agentModels/tierModels maps extend THIS policy — there is
// deliberately no parallel models.json. A lane is either a scalar model
// (plus optional variant) or an ordered chain of fallback entries kept
// as declared data: no host executes a chain by field, and the OpenCode
// projection emits only the first entry. Presets compose with `extends`
// (ancestor fields first, child fields override per-field); an
// agentModels/tierModels entry may reference a preset and override it
// inline. Absent maps resolve to no lane and change no routing outcome.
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
const MAX_PRESETS = 64;
const MAX_AGENT_MODELS = 64;
const MAX_CHAIN = 8;
// Project-declared model ids are data, never catalog entries: bounded
// token shapes only (provider/model style), no whitespace/quotes/host
// interpolation sequences can pass.
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._\-/@:]{0,127}$/;
const VARIANT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PRESET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PRESET_KEYS = ['extends', 'model', 'variant', 'chain'];
const MODEL_LANE_ENTRY_KEYS = ['preset', 'model', 'variant', 'chain'];
const CHAIN_ENTRY_KEYS = ['model', 'variant'];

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

function validateChain(value, label) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CHAIN) {
    throw malformed(`${label} must be an array of 1..${MAX_CHAIN} entries`);
  }
  return value.map((entry, i) => {
    const el = `${label}[${i}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw malformed(`${el} must be an object`);
    }
    closedKeys(entry, CHAIN_ENTRY_KEYS, el);
    const out = { model: nonEmptyString(entry.model, `${el}.model`, MODEL_ID) };
    if (entry.variant !== undefined) {
      out.variant = nonEmptyString(entry.variant, `${el}.variant`, VARIANT_ID);
    }
    return out;
  });
}

// Normalized model/variant/chain fields of one lane declaration. A raw
// declaration never mixes a scalar model with a chain; inheritance
// resolves the same invariant per resolved lane (see mergeModelLane).
function modelLaneFields(value, label, allowed) {
  closedKeys(value, allowed, label);
  if (value.model !== undefined && value.chain !== undefined) {
    throw malformed(`${label} must not declare both model and chain`);
  }
  const out = {};
  if (value.model !== undefined) {
    out.model = nonEmptyString(value.model, `${label}.model`, MODEL_ID);
  }
  if (value.variant !== undefined) {
    out.variant = nonEmptyString(value.variant, `${label}.variant`, VARIANT_ID);
  }
  if (value.chain !== undefined) {
    out.chain = validateChain(value.chain, `${label}.chain`);
  }
  return out;
}

const emptyModelLane = () => ({ model: null, variant: null, chain: null });

// Per-field inheritance: the overriding layer wins for each field it
// declares. Defining a chain replaces any scalar model/variant;
// defining a scalar model replaces any inherited chain. A variant-only
// override on a chain lane is left in place here and rejected when an
// agent/tier lane is completed (assertCompleteModelLane).
function mergeModelLane(base, over) {
  const out = {
    model: base.model,
    variant: base.variant,
    chain: base.chain
      ? base.chain.map((e) => ({ model: e.model, variant: e.variant ?? null }))
      : null,
  };
  if (over.chain !== undefined) {
    out.chain = over.chain.map((e) => ({
      model: e.model, variant: e.variant ?? null,
    }));
    out.model = null;
    out.variant = null;
  } else {
    if (over.model !== undefined) {
      out.model = over.model;
      out.chain = null;
    }
    if (over.variant !== undefined) out.variant = over.variant;
  }
  return out;
}

function assertCompleteModelLane(modelLane, label) {
  if (modelLane.chain && modelLane.variant !== null) {
    throw malformed(
      `${label} sets variant on a chain model lane; override the chain instead`);
  }
  if (!modelLane.model && !modelLane.chain) {
    throw malformed(`${label} resolves to no model or chain`);
  }
  return modelLane;
}

function resolvePresetModelLane(presets, name, label, stack = new Set()) {
  if (stack.has(name)) {
    throw malformed(`modelPresets cycle detected at '${name}'`);
  }
  const preset = presets?.[name];
  if (preset === undefined) {
    throw malformed(`${label} references unknown preset '${name}'`);
  }
  stack.add(name);
  let base = emptyModelLane();
  if (preset.extends !== undefined) {
    base = resolvePresetModelLane(presets, preset.extends, label, stack);
  }
  stack.delete(name);
  return mergeModelLane(base, modelLaneFields(preset, `${label} '${name}'`, PRESET_KEYS));
}

function resolveModelLaneEntry(presets, entry, label) {
  closedKeys(entry, MODEL_LANE_ENTRY_KEYS, label);
  if (entry.preset === undefined && entry.model === undefined
      && entry.variant === undefined && entry.chain === undefined) {
    throw malformed(
      `${label} must declare preset, model, variant and/or chain`);
  }
  const fields = modelLaneFields(entry, label, MODEL_LANE_ENTRY_KEYS);
  let base = emptyModelLane();
  if (entry.preset !== undefined) {
    nonEmptyString(entry.preset, `${label}.preset`, PRESET_NAME);
    base = resolvePresetModelLane(presets, entry.preset, `${label}.preset`);
  }
  return mergeModelLane(base, fields);
}

function validateModelPresets(value) {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw malformed('modelPresets must be an object');
  }
  const names = Object.keys(value);
  if (names.length > MAX_PRESETS) {
    throw malformed(`modelPresets must declare at most ${MAX_PRESETS} presets`);
  }
  const out = {};
  for (const name of names) {
    nonEmptyString(name, 'modelPresets key', PRESET_NAME);
    const label = `modelPresets.${name}`;
    const preset = value[name];
    if (preset === null || typeof preset !== 'object' || Array.isArray(preset)) {
      throw malformed(`${label} must be an object`);
    }
    closedKeys(preset, PRESET_KEYS, label);
    if (Object.keys(preset).length === 0) {
      throw malformed(
        `${label} must declare extends, model, variant and/or chain`);
    }
    const normalized = modelLaneFields(preset, label, PRESET_KEYS);
    if (preset.extends !== undefined) {
      normalized.extends = nonEmptyString(
        preset.extends, `${label}.extends`, PRESET_NAME);
    }
    out[name] = normalized;
  }
  // Dangling extends targets and cycles fail closed even when the
  // preset is never referenced: a broken composition is a policy error,
  // not inert data. A preset may still resolve partially (e.g. a
  // variant-only base); completeness is required only at agent/tier use.
  for (const name of names) resolvePresetModelLane(out, name, 'modelPresets');
  return out;
}

function validateModelLaneMap(value, label, presets, { max, keyCheck }) {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw malformed(`${label} must be an object`);
  }
  const keys = Object.keys(value);
  if (keys.length > max) {
    throw malformed(`${label} must declare at most ${max} entries`);
  }
  const out = {};
  for (const key of keys) {
    keyCheck(key);
    const entryLabel = `${label}.${key}`;
    const entry = value[key];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw malformed(`${entryLabel} must be an object`);
    }
    const resolved = resolveModelLaneEntry(presets, entry, entryLabel);
    assertCompleteModelLane(resolved, entryLabel);
    const normalized = modelLaneFields(entry, entryLabel, MODEL_LANE_ENTRY_KEYS);
    if (entry.preset !== undefined) {
      normalized.preset = nonEmptyString(
        entry.preset, `${entryLabel}.preset`, PRESET_NAME);
    }
    out[key] = normalized;
  }
  return out;
}

function validateAgentModels(value, presets) {
  return validateModelLaneMap(value, 'agentModels', presets, {
    max: MAX_AGENT_MODELS,
    keyCheck: (key) => nonEmptyString(key, 'agentModels key', SLUGISH),
  });
}

function validateTierModels(value, presets) {
  return validateModelLaneMap(value, 'tierModels', presets, {
    max: MODEL_TIERS.length,
    keyCheck: (key) => {
      if (!MODEL_TIERS.includes(key)) {
        throw malformed(`tierModels has unknown tier '${key}'`);
      }
    },
  });
}

// Resolved model lane for a role: agentModels[role] (preset ancestors
// < preset < inline overrides) wins; otherwise tierModels[tier] with
// tier defaulting to the policy defaultModelTier. Returns null when the
// policy declares no lane for the role/tier. The whole maps are
// validated on every call so a hand-built or injected policy fails
// closed exactly like a loaded one.
export function resolveRoleModelLane(policy, role, tier = undefined) {
  if (policy === null || policy === undefined) return null;
  if (typeof policy !== 'object' || Array.isArray(policy)) {
    throw malformed('agent-routing policy must be an object');
  }
  const presets = validateModelPresets(policy.modelPresets);
  const agentModels = validateAgentModels(policy.agentModels, presets);
  const tierModels = validateTierModels(policy.tierModels, presets);
  const effectiveTier = tier ?? policy.defaultModelTier ?? null;
  if (role !== null && role !== undefined && agentModels[role] !== undefined) {
    const modelLane = resolveModelLaneEntry(
      presets, agentModels[role], `agentModels.${role}`);
    return {
      ...assertCompleteModelLane(modelLane, `agentModels.${role}`),
      source: 'agent', preset: agentModels[role].preset ?? null,
    };
  }
  if (effectiveTier !== null && tierModels[effectiveTier] !== undefined) {
    const modelLane = resolveModelLaneEntry(
      presets, tierModels[effectiveTier], `tierModels.${effectiveTier}`);
    return {
      ...assertCompleteModelLane(modelLane, `tierModels.${effectiveTier}`),
      source: 'tier', preset: tierModels[effectiveTier].preset ?? null,
    };
  }
  return null;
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
      modelPresets: {}, agentModels: {}, tierModels: {},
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
  closedKeys(data, ['schemaVersion', 'rules', 'defaultModelTier',
    'modelEscalation', 'modelPresets', 'agentModels', 'tierModels'], 'root');
  if (data.schemaVersion !== 1) throw malformed('schemaVersion must be 1');
  if (!Array.isArray(data.rules) || data.rules.length > MAX_RULES) {
    throw malformed(`rules must be an array of at most ${MAX_RULES}`);
  }
  const defaultModelTier = data.defaultModelTier === undefined ? null
    : modelTierValue(data.defaultModelTier, 'defaultModelTier');
  const modelEscalation = validateModelEscalation(data.modelEscalation);
  const modelPresets = validateModelPresets(data.modelPresets);
  const agentModels = validateAgentModels(data.agentModels, modelPresets);
  const tierModels = validateTierModels(data.tierModels, modelPresets);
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
    modelPresets, agentModels, tierModels,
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
  const pins = ctx?.config?.personal?.modelPins ?? null;
  const declaredModelTier = pins === 'single-pin' ? null : (task.modelTier ?? null);
  const inputModelTier = pins === 'single-pin'
    ? (policy.defaultModelTier ?? 'fast')
    : (declaredModelTier ?? policy.defaultModelTier);
  const index = policy.rules.findIndex(
    (r) => ruleMatches(r, task, inputModelTier));
  const rule = index >= 0 ? policy.rules[index] : null;
  const effectiveRequiredCapabilities = [...new Set([
    ...(rule?.requiredCapabilities ?? []),
    ...(Array.isArray(task.requiredCapabilities) ? task.requiredCapabilities : []),
  ])];
  let effectiveModelTier = rule?.modelTier ?? declaredModelTier
    ?? policy.defaultModelTier ?? null;
  if (pins === 'single-pin') effectiveModelTier = policy.defaultModelTier ?? 'fast';
  const observed = options.sameErrorFailures === undefined
    ? trailingSameErrorFailures(task)
    : {
      count: options.sameErrorFailures,
      fingerprint: null,
      basis: 'caller-provided same-error failure count',
    };
  let modelEscalation = escalationResolution(
    policy, effectiveModelTier, observed);
  if (pins === 'single-pin' || pins === 'per-role') {
    modelEscalation = {
      ...modelEscalation,
      enabled: false,
      action: 'disabled',
      steps: 0,
      recommendedModelTier: effectiveModelTier,
      humanEscalation: false,
    };
  }
  const effectiveAgentRole = rule?.agentRole ?? task.agentRole ?? null;
  // Declared lane for the effective role/tier, or null: advisory data
  // for the host projection only - it never selects a model by itself.
  const effectiveModelLane = resolveRoleModelLane(
    policy, effectiveAgentRole, effectiveModelTier);
  return {
    source: policy.source,
    matched: rule !== null,
    ruleIndex: rule ? index : null,
    ruleId: rule?.id ?? null,
    match: rule?.match ?? null,
    declaredAgentRole: task.agentRole ?? null,
    declaredRequiredCapabilities: Array.isArray(task.requiredCapabilities)
      ? task.requiredCapabilities : [],
    effectiveAgentRole,
    effectiveRequiredCapabilities,
    declaredModelTier,
    policyDefaultModelTier: policy.defaultModelTier,
    effectiveModelTier,
    modelTierFallback: pins === 'single-pin' ? 'personal-single-pin'
      : (rule?.modelTier ? 'rule'
        : (declaredModelTier ? 'declared'
          : (policy.defaultModelTier ? 'policy-default' : 'none'))),
    modelEscalation,
    effectiveModelLane,
    fallback: rule ? 'rule' : (task.agentRole ? 'declared' : 'orchestrator-default'),
    ...(pins !== null ? { personalModelPins: pins } : {}),
  };
}
