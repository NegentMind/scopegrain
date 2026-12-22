// SPDX-License-Identifier: Apache-2.0
// Effective personalization of the eight onboarding families (f4-questions ->
// f4-task-system): config families live in config.personal (validated closed
// choices), policy families and project overrides live in the project's own
// policy/personal.json. Absent fields preserve the historical behavior.
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import { decodeUtf8Strict, readFileLimited } from './fsx.mjs';
import { resolveInside } from './paths.mjs';
import { BUDGET_LIMIT_KEYS } from './policy.mjs';
import {
  PERSONAL_QUESTIONS, personalQuestion, recommendedChoice,
} from './personal-decisions.mjs';

export const CONFIG_PERSONAL_FIELDS = Object.freeze([
  'rosterPermissions', 'modelPins', 'pluginsStyle', 'sandbox',
  'skillScoring', 'telemetry',
]);
export const POLICY_PERSONAL_FIELDS = Object.freeze([
  'memoryRotation', 'pipelineCheckpoints',
]);
export const PERSONAL_POLICY_REL = 'policy/personal.json';
const MAX_POLICY_BYTES = 131072;
const SKILL_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function badPolicy(message) {
  return err('POLICY_MALFORMED', `personal policy: ${message}`);
}

function validateChoice(field, value, label, code = 'INVALID_VALUE') {
  const q = PERSONAL_QUESTIONS.find((item) => item.field === field);
  const ids = q.options.map((o) => o.id);
  if (typeof value !== 'string' || !ids.includes(value)) {
    throw err(code, `${label} must be one of ${ids.join(', ')}`);
  }
  return value;
}

// Config families: optional partial closed object under config.personal.
export function validatePersonalConfig(value, label = 'config.personal') {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!CONFIG_PERSONAL_FIELDS.includes(key)) {
      throw err('UNKNOWN_KEY', `${label} contains unknown key '${key}'`);
    }
  }
  const out = {};
  for (const field of CONFIG_PERSONAL_FIELDS) {
    if (Object.hasOwn(value, field)) {
      out[field] = validateChoice(field, value[field], `${label}.${field}`);
    }
  }
  return out;
}

export function personalConfigFromAnswers(personal) {
  const out = {};
  for (const field of CONFIG_PERSONAL_FIELDS) out[field] = personal[field];
  return out;
}

export function personalPolicyFromAnswers(personal) {
  const out = { schemaVersion: 1 };
  for (const field of POLICY_PERSONAL_FIELDS) out[field] = personal[field];
  return out;
}

export function personalPolicyRel(configDir) {
  return configDir === '.' ? PERSONAL_POLICY_REL
    : `${configDir}/${PERSONAL_POLICY_REL}`;
}

export function personalPolicyAbs(ctx) {
  const dir = ctx.configDir
    ?? (typeof ctx.configPath === 'string'
      ? path.posix.dirname(ctx.configPath) : '.scopegrain');
  const rel = personalPolicyRel(dir === '.' ? '.' : dir);
  return resolveInside(ctx.projectRoot, rel, 'personal policy');
}

export function validatePersonalPolicy(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw badPolicy('must be a JSON object');
  }
  const allowed = new Set(['schemaVersion', 'memoryRotation',
    'pipelineCheckpoints', 'limits', 'skillOverrides']);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw badPolicy(`unknown key '${key}'`);
  }
  if (value.schemaVersion !== 1) throw badPolicy('schemaVersion must be 1');
  const out = { schemaVersion: 1 };
  if (value.memoryRotation !== undefined) {
    out.memoryRotation = validateChoice(
      'memoryRotation', value.memoryRotation,
      'personal policy memoryRotation', 'POLICY_MALFORMED');
  }
  if (value.pipelineCheckpoints !== undefined) {
    out.pipelineCheckpoints = validateChoice(
      'pipelineCheckpoints', value.pipelineCheckpoints,
      'personal policy pipelineCheckpoints', 'POLICY_MALFORMED');
  }
  if (value.limits !== undefined) {
    const limits = value.limits;
    if (limits === null || typeof limits !== 'object' || Array.isArray(limits)) {
      throw badPolicy('limits must be an object');
    }
    for (const key of Object.keys(limits)) {
      if (!['budgetDefaults', 'memoryRotation'].includes(key)) {
        throw badPolicy(`limits has unknown key '${key}'`);
      }
    }
    out.limits = {};
    if (limits.budgetDefaults !== undefined) {
      const b = limits.budgetDefaults;
      if (b === null || typeof b !== 'object' || Array.isArray(b)) {
        throw badPolicy('limits.budgetDefaults must be an object');
      }
      const clean = {};
      for (const [key, v] of Object.entries(b)) {
        if (!BUDGET_LIMIT_KEYS.includes(key)) {
          throw badPolicy(`limits.budgetDefaults has unknown key '${key}'`);
        }
        if (v !== null && (!Number.isSafeInteger(v) || v <= 0)) {
          throw badPolicy(
            `limits.budgetDefaults.${key} must be a positive integer or null`);
        }
        clean[key] = v;
      }
      out.limits.budgetDefaults = clean;
    }
    if (limits.memoryRotation !== undefined) {
      const m = limits.memoryRotation;
      if (m === null || typeof m !== 'object' || Array.isArray(m)) {
        throw badPolicy('limits.memoryRotation must be an object');
      }
      const clean = {};
      for (const [key, v] of Object.entries(m)) {
        if (!['maxDocumentBytes', 'maxActiveLines', 'sessionTtlMinutes']
          .includes(key)) {
          throw badPolicy(`limits.memoryRotation has unknown key '${key}'`);
        }
        if (key === 'sessionTtlMinutes') {
          if (v !== null && (!Number.isSafeInteger(v) || v <= 0)) {
            throw badPolicy(
              'limits.memoryRotation.sessionTtlMinutes must be a positive integer or null');
          }
        } else if (!Number.isSafeInteger(v) || v <= 0) {
          throw badPolicy(
            `limits.memoryRotation.${key} must be a positive integer`);
        }
        clean[key] = v;
      }
      out.limits.memoryRotation = clean;
    }
  }
  if (value.skillOverrides !== undefined) {
    const overrides = value.skillOverrides;
    if (overrides === null || typeof overrides !== 'object'
        || Array.isArray(overrides)) {
      throw badPolicy('skillOverrides must be an object');
    }
    const entries = Object.entries(overrides);
    if (entries.length > 64) throw badPolicy('skillOverrides allows at most 64 entries');
    const clean = {};
    for (const [id, delta] of entries) {
      if (!SKILL_ID_RE.test(id)) {
        throw badPolicy(`skillOverrides key '${id}' must be a skill id`);
      }
      if (!Number.isSafeInteger(delta) || delta < -10 || delta > 10) {
        throw badPolicy(`skillOverrides.${id} must be an integer in [-10,10]`);
      }
      clean[id] = delta;
    }
    out.skillOverrides = clean;
  }
  return out;
}

// Read + validate the optional project policy/personal.json. Absence is the
// historical default (no personal overrides); a present malformed file fails
// closed instead of silently falling back.
export function loadPersonalPolicy(ctx) {
  const dir = ctx.configDir
    ?? (typeof ctx.configPath === 'string'
      ? path.posix.dirname(ctx.configPath) : '.scopegrain');
  const rel = personalPolicyRel(dir === '.' ? '.' : dir);
  const abs = resolveInside(ctx.projectRoot, rel, 'personal policy');
  let st = null;
  try { st = fs.lstatSync(abs); } catch { /* absent */ }
  if (!st) return { present: false, schemaVersion: 1, rel };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw badPolicy('policy/personal.json must be a real file');
  }
  let data;
  try {
    const limited = readFileLimited(abs, MAX_POLICY_BYTES);
    if (limited.exceeded) {
      throw badPolicy(`policy/personal.json exceeds ${MAX_POLICY_BYTES} bytes`);
    }
    data = JSON.parse(decodeUtf8Strict(
      limited.content, 'POLICY_MALFORMED', 'personal policy'));
  } catch (e) {
    if (e?.code === 'POLICY_MALFORMED') throw e;
    throw badPolicy('is not valid JSON');
  }
  const normalized = validatePersonalPolicy(data);
  return { present: true, ...normalized, rel };
}

// Resolve all eight choices from config.personal + project policy, falling
// back to the catalog recommendation. This is read-only and never writes.
/** @returns {Record<string, any>} */
export function resolvePersonalPreferences(ctx) {
  const config = ctx?.config?.personal ?? {};
  const policy = loadPersonalPolicy(ctx);
  /** @type {Record<string, any>} */
  const preferences = { schemaVersion: 1 };
  for (const q of PERSONAL_QUESTIONS) {
    if (CONFIG_PERSONAL_FIELDS.includes(q.field)) {
      preferences[q.field] = config[q.field] ?? recommendedChoice(q.family);
    } else {
      preferences[q.field] = policy[q.field] ?? recommendedChoice(q.family);
    }
  }
  return {
    ...preferences,
    source: {
      config: Object.keys(config).length > 0,
      policy: policy.present === true,
    },
    limits: policy.limits ?? null,
    skillOverrides: policy.skillOverrides ?? {},
  };
}

export function hasExplicitPersonal(ctx) {
  if (ctx?.config?.personal !== undefined) return true;
  return loadPersonalPolicy(ctx).present === true;
}

// Optional block for read-only packets (context/workflow): present only when
// the project opted into personalization, so default packet bytes stay
// unchanged for projects without choices.
export function personalPacketBlock(ctx) {
  if (!hasExplicitPersonal(ctx)) return null;
  const p = resolvePersonalPreferences(ctx);
  return {
    schemaVersion: p.schemaVersion,
    rosterPermissions: p.rosterPermissions,
    modelPins: p.modelPins,
    pluginsStyle: p.pluginsStyle,
    sandbox: p.sandbox,
    skillScoring: p.skillScoring,
    memoryRotation: p.memoryRotation,
    pipelineCheckpoints: p.pipelineCheckpoints,
    telemetry: p.telemetry,
    source: p.source,
  };
}

// Sandbox family enforcement: read-only-specialists denies `edit` for a task
// whose declared agentRole is a specialist (not lead/implementer); the other
// choices keep the historical action surface (scope/methodology still apply).
export function personalSandboxAllowsEdit(ctx, task) {
  const sandbox = ctx?.config?.personal?.sandbox;
  if (sandbox !== 'read-only-specialists') return true;
  const role = typeof task?.agentRole === 'string' ? task.agentRole.trim() : '';
  return role === '' || role === 'lead' || role === 'implementer';
}

export { personalQuestion };
