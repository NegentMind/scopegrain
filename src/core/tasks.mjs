// SPDX-License-Identifier: Apache-2.0
// Task state operations: JSON documents under paths.tasks, guarded by
// per-task exclusive locks and compare-and-swap on revision.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited, writeFileExclusive } from './fsx.mjs';
import {
  assertDestination, isSameOrAncestor, resolveInside,
  resolveOperationalForContext,
} from './paths.mjs';
import { knownStates, loadLimits, loadPolicy, BUDGET_LIMIT_KEYS }
  from './policy.mjs';
import { validateReview, validateVerification } from './evidence.mjs';
import { canonicalDigest } from './digests.mjs';
import { getArtifact } from './artifacts.mjs';
import { getSpecification } from './specifications.mjs';
import {
  classifyWork, normalizeScenarioRefs, validateMethodologyData,
} from './methodology-data.mjs';
import { validateSpecificationItemId } from './specification-data.mjs';
import { validateMethodologyMode } from './config.mjs';
import { validateTriggerProvenancePacket } from './trigger-provenance.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import {
  forgetTaskFile, pruneTaskIndex, readTaskThroughIndex, taskFileSignature,
} from './task-registry.mjs';
import { listArchivedSlugs, listArchivedTasks } from './archive.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUUID = (v) => typeof v === 'string' && UUID_RE.test(v);

const TASK_KEYS = new Set([
  'schemaVersion', 'id', 'title', 'contract', 'authorContext', 'scope',
  'state', 'revision', 'verification', 'review', 'createdAt', 'updatedAt',
  'history', 'methodology', 'specId', 'designId', 'planKey', 'scenarioRefs',
  'slug', 'createKey',
  // V3 semantic extensions (parity with the legacy backlog/task-file model)
  'backlog', 'disposition', 'priority', 'severity', 'type', 'effort',
  'estimate', 'source', 'relations', 'dependsOn', 'goalIds', 'analysis',
  'steps', 'notes', 'skills', 'uncertainty',
  // V3 extension fields (optional on read, emitted on write)
  'allowedTools', 'requiredCapabilities', 'agentRole', 'expectedOutputs',
  'sideEffects', 'executionType', 'outputContract', 'reviewRubric',
  'fallback', 'contextInheritance', 'modelTier', 'directives',
  'sharedContext', 'dataClassification', 'budget', 'tags', 'blastRadius',
  // Runtime-owned loop-prevention counter (optional on stored records;
  // absent means zero for pre-feature tasks). Never user-input normalized.
  'consecutiveStalls',
]);
const V3_KEYS = new Set([
  'backlog', 'disposition', 'priority', 'severity', 'type', 'effort',
  'estimate', 'source', 'relations', 'dependsOn', 'goalIds', 'analysis',
  'steps', 'notes', 'skills', 'uncertainty',
]);
// Additive fields introduced after V3 shipped. Stored V3 records may omit
// them entirely (same rule as slug): validated when present, never
// required on read, and always emitted by new writes via V3_DEFAULTS.
const V3_EXT_KEYS = new Set([
  'allowedTools', 'requiredCapabilities', 'agentRole', 'expectedOutputs',
  'sideEffects', 'executionType', 'outputContract', 'reviewRubric',
  'fallback', 'contextInheritance', 'modelTier', 'directives',
  'sharedContext', 'dataClassification', 'budget', 'tags', 'blastRadius',
]);
const TASK_PRIORITIES = new Set(['p0', 'p1', 'p2', 'p3', 'backlog']);
const TASK_SEVERITIES = new Set(['critical', 'high', 'medium', 'low', 'info']);
const TASK_TYPES = new Set([
  'bug', 'feature', 'refactor', 'research', 'docs', 'ops', 'mixed',
]);
const TASK_EFFORTS = new Set(['hours', 'day', 'days', 'weeks']);
const TASK_DISPOSITIONS = new Set([
  'deferred', 'icebox', 'future', 'discarded', 'cancelled',
]);
const TASK_SIDE_EFFECTS = new Set(['none', 'reversible', 'irreversible']);
// 'consensus' (multi-agent debate) is deliberately absent: personas do
// not invoke personas per references/orchestration-patterns.md.
const TASK_EXECUTION_TYPES = new Set(['atomic', 'delegated', 'hitl']);
const TASK_FALLBACK_ON_FAIL = new Set(['stall', 'abandon', 'needs-human']);
const TASK_CONTEXT_INHERITANCE = new Set(['isolated', 'summary', 'full']);
const TASK_MODEL_TIERS = new Set(['fast', 'standard', 'reasoning']);
// The semantic enums a governed editor may offer (viewer data editor): the
// SAME sets the stored-record validators enforce, exported read-only so the
// closed catalog never duplicates them.
export const TASK_EDIT_ENUMS = Object.freeze({
  disposition: Object.freeze([...TASK_DISPOSITIONS]),
  priority: Object.freeze([...TASK_PRIORITIES]),
  severity: Object.freeze([...TASK_SEVERITIES]),
  type: Object.freeze([...TASK_TYPES]),
  effort: Object.freeze([...TASK_EFFORTS]),
});
// The enum and its monotonic order live together in classification.mjs;
// re-exported here because this module is the task-record surface.
import { DATA_CLASSIFICATIONS } from './classification.mjs';
export { DATA_CLASSIFICATIONS };
const SHARED_CONTEXT_MAX_KEYS = 32;
const SHARED_CONTEXT_MAX_VALUE_BYTES = 1024;
// Closed string->string dict shared between plan and task records. Used
// by normalizeV3Input, validateTaskShape and the plan-level equivalent.
export function validateSharedContext(value, label, code = 'INVALID_VALUE') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object or null`);
  }
  const entries = Object.entries(value);
  if (entries.length > SHARED_CONTEXT_MAX_KEYS) {
    throw err(code,
      `${label} allows at most ${SHARED_CONTEXT_MAX_KEYS} keys`);
  }
  const out = {};
  for (const [k, v] of entries) {
    if (k.trim() === '') {
      throw err(code, `${label} keys must be non-empty strings`);
    }
    if (typeof v !== 'string') {
      throw err(code, `${label}['${k}'] must be a string`);
    }
    if (Buffer.byteLength(v, 'utf8') > SHARED_CONTEXT_MAX_VALUE_BYTES) {
      throw err(code,
        `${label}['${k}'] exceeds ${SHARED_CONTEXT_MAX_VALUE_BYTES} bytes`);
    }
    out[k] = v;
  }
  return out;
}
// Record `budget` shape shared by task and plan records: optional per-record
// overrides of the policy budgetDefaults (BUDGET_LIMIT_KEYS) plus the legacy
// free-form {turns, notes}. Any omitted limit falls back to the policy
// default at enforcement time; a null disables that measure.
export function validateBudgetShape(value, label, code = 'INVALID_VALUE') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object or null`);
  }
  for (const k of Object.keys(value)) {
    if (!['turns', 'notes', ...BUDGET_LIMIT_KEYS].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (value.turns !== undefined && value.turns !== null
      && (!Number.isSafeInteger(value.turns) || value.turns < 0)) {
    throw err(code, `${label}.turns must be an integer >= 0`);
  }
  if (value.notes !== undefined && value.notes !== null
      && typeof value.notes !== 'string') {
    throw err(code, `${label}.notes must be a string`);
  }
  for (const k of BUDGET_LIMIT_KEYS) {
    if (value[k] !== undefined && value[k] !== null
        && (!Number.isSafeInteger(value[k]) || value[k] <= 0)) {
      throw err(code, `${label}.${k} must be a positive integer or null`);
    }
  }
  const out = { turns: value.turns ?? null, notes: value.notes ?? null };
  for (const k of BUDGET_LIMIT_KEYS) {
    if (value[k] !== undefined) out[k] = value[k];
  }
  return out;
}

const TAG_MAX_COUNT = 32;
const TAG_MAX_BYTES = 64;
const BLAST_RADIUS_MAX_PATHS = 64;
const BLAST_RADIUS_SUMMARY_MAX_BYTES = 512;
const BLAST_RADIUS_RISK_NOTE_MAX_BYTES = 1024;
const BLAST_RADIUS_KEYS = new Set(['summary', 'affectedPaths', 'riskNote']);

function boundedNonEmptyString(value, label, maxBytes, code) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw err(code, `${label} must be a non-empty string`);
  }
  if (Buffer.byteLength(value, 'utf8') > maxBytes) {
    throw err(code, `${label} exceeds ${maxBytes} bytes`);
  }
  return value;
}

// Free-form cross-cutting classification labels. Tags are deliberately not
// enum-constrained: the backlog taxonomy is project-owned, while the count
// and byte bounds keep one record inside the document budget.
export function validateTagsShape(value, label = 'tags', code = 'INVALID_VALUE') {
  if (!Array.isArray(value)) {
    throw err(code, `${label} must be an array of non-empty strings or null`);
  }
  if (value.length > TAG_MAX_COUNT) {
    throw err(code, `${label} allows at most ${TAG_MAX_COUNT} entries`);
  }
  return value.map((tag, i) => {
    if (typeof tag !== 'string' || tag.trim() === '') {
      throw err(code, `${label}[${i}] must be a non-empty string`);
    }
    if (Buffer.byteLength(tag, 'utf8') > TAG_MAX_BYTES) {
      throw err(code, `${label}[${i}] exceeds ${TAG_MAX_BYTES} bytes`);
    }
    return tag;
  });
}

// Structured failure/revert impact. `affectedPaths` is explicit even when
// empty: omitting it is malformed input, while [] honestly means "no
// project-path impact identified". Components/consumers that are not paths
// belong in summary/riskNote rather than in a fake path encoding.
export function validateBlastRadiusShape(value, label = 'blastRadius',
    code = 'INVALID_VALUE', { canonicalize = true } = {}) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err(code, `${label} must be an object or null`);
  }
  for (const k of Object.keys(value)) {
    if (!BLAST_RADIUS_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  const summary = boundedNonEmptyString(value.summary,
    `${label}.summary`, BLAST_RADIUS_SUMMARY_MAX_BYTES, code);
  if (!Array.isArray(value.affectedPaths)) {
    throw err(code, `${label}.affectedPaths must be an array of relative paths`);
  }
  if (value.affectedPaths.length > BLAST_RADIUS_MAX_PATHS) {
    throw err(code,
      `${label}.affectedPaths allows at most ${BLAST_RADIUS_MAX_PATHS} entries`);
  }
  const affectedPaths = value.affectedPaths.map((p, i) => {
    const itemLabel = `${label}.affectedPaths[${i}]`;
    if (typeof p !== 'string' || p.trim() === '') {
      throw err(code, `${itemLabel} must be a non-empty string`);
    }
    const canonical = assertDestination(p, itemLabel);
    if (!canonicalize && canonical !== p) {
      throw err(code, `${itemLabel} is not canonical: ${p}`);
    }
    return canonical;
  });
  const out = { summary, affectedPaths };
  if (value.riskNote !== undefined) {
    out.riskNote = boundedNonEmptyString(value.riskNote,
      `${label}.riskNote`, BLAST_RADIUS_RISK_NOTE_MAX_BYTES, code);
  }
  return out;
}
export const RELATION_KINDS = new Set(
  ['see', 'supersedes', 'duplicateOf', 'blocks']);
const STEP_STATUSES = new Set(['pending', 'done', 'skipped']);
const BACKLOG_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CREATE_KEYS = new Set([
  'title', 'contract', 'authorContext', 'scope', 'methodology',
  'specId', 'designId', 'planKey', 'scenarioRefs', 'createKey',
  'backlog', 'priority', 'severity', 'type', 'effort', 'estimate',
  'source', 'relations', 'dependsOn', 'goalIds', 'analysis', 'steps',
  'notes', 'skills', 'uncertainty', 'allowedTools', 'requiredCapabilities',
  'agentRole', 'expectedOutputs', 'sideEffects', 'executionType',
  'outputContract', 'reviewRubric', 'fallback', 'contextInheritance',
  'modelTier', 'directives', 'sharedContext', 'dataClassification',
  'budget', 'tags', 'blastRadius',
  // Create-input only (never stored): FP2 trigger provenance packet.
  'provenancePacket',
]);
const V2_KEYS = new Set(
  ['methodology', 'specId', 'designId', 'planKey', 'scenarioRefs']);
const PLAN_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SLUG_RE = /^[0-9]{3}-[a-z0-9][a-z0-9-]{0,60}$/;

// NNN- slug from a title (spec-kit feature-dir parity). The sequence
// number is the max existing NNN among stored task slugs + 1, so slugs
// stay unique and monotonic even when tasks are deleted.
export function slugifyTitle(title) {
  const s = String(title).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
    .replace(/-+$/g, '');
  return s === '' ? 'task' : s;
}

export function nextTaskSlug(ctx, title, reserved = []) {
  let max = 0;
  const consider = (s) => {
    const m = typeof s === 'string' && s.match(/^([0-9]{3})-/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  };
  for (const t of listTasks(ctx).tasks) consider(t.slug);
  // Archived slugs stay reserved: a restored task must never collide with a
  // newer live task that reused its NNN sequence.
  for (const s of listArchivedSlugs(ctx)) consider(s);
  for (const s of reserved) consider(s);
  return `${String(max + 1).padStart(3, '0')}-${slugifyTitle(title)}`;
}

export function taskBySlug(ctx, slug) {
  return listTasks(ctx).tasks.find((t) => t.slug === slug) ?? null;
}

function validateV3Fields(task, label) {
  if (task.backlog !== null && (typeof task.backlog !== 'string'
      || !BACKLOG_NAME_RE.test(task.backlog))) {
    throw err('TASK_MALFORMED', `${label}.backlog must be a backlog name or null`);
  }
  if (task.disposition !== null) {
    const d = task.disposition;
    if (d === null || typeof d !== 'object' || Array.isArray(d)
        || !TASK_DISPOSITIONS.has(d.kind)) {
      throw err('TASK_MALFORMED',
        `${label}.disposition must be null or {kind:<disposition>,reason,at,by}`);
    }
    for (const k of Object.keys(d)) {
      if (!['kind', 'reason', 'at', 'by'].includes(k)) {
        throw err('TASK_MALFORMED', `${label}.disposition unknown key '${k}'`);
      }
    }
    for (const k of ['reason', 'at', 'by']) {
      if (d[k] !== null && d[k] !== undefined && typeof d[k] !== 'string') {
        throw err('TASK_MALFORMED',
          `${label}.disposition.${k} must be a string or null`);
      }
    }
    if ((d.kind === 'discarded' || d.kind === 'cancelled')
        && (typeof d.reason !== 'string' || d.reason.trim() === '')) {
      throw err('TASK_MALFORMED',
        `${label}.disposition ${d.kind} requires a non-empty reason`);
    }
  }
  if (task.priority !== null && !TASK_PRIORITIES.has(task.priority)) {
    throw err('TASK_MALFORMED', `${label}.priority must be p0..p3/backlog or null`);
  }
  if (task.severity !== null && !TASK_SEVERITIES.has(task.severity)) {
    throw err('TASK_MALFORMED', `${label}.severity invalid`);
  }
  if (task.type !== null && !TASK_TYPES.has(task.type)) {
    throw err('TASK_MALFORMED', `${label}.type invalid`);
  }
  if (task.effort !== null && !TASK_EFFORTS.has(task.effort)) {
    throw err('TASK_MALFORMED', `${label}.effort invalid`);
  }
  if (task.estimate !== null) {
    const e = task.estimate;
    if (e === null || typeof e !== 'object' || Array.isArray(e)
        || (e.turns !== undefined
          && (!Number.isSafeInteger(e.turns) || e.turns < 0))
        || (e.appetite !== undefined && !TASK_EFFORTS.has(e.appetite))) {
      throw err('TASK_MALFORMED',
        `${label}.estimate must be null or {turns:int,appetite:<effort>}`);
    }
    for (const k of Object.keys(e)) {
      if (!['turns', 'appetite'].includes(k)) {
        throw err('TASK_MALFORMED', `${label}.estimate unknown key '${k}'`);
      }
    }
  }
  if (task.source !== null && typeof task.source !== 'string') {
    throw err('TASK_MALFORMED', `${label}.source must be a string or null`);
  }
  if (task.budget !== null && task.budget !== undefined) {
    validateBudgetShape(task.budget, `${label}.budget`, 'TASK_MALFORMED');
  }
  if (task.tags !== undefined && task.tags !== null) {
    validateTagsShape(task.tags, `${label}.tags`, 'TASK_MALFORMED');
  }
  if (task.blastRadius !== undefined && task.blastRadius !== null) {
    validateBlastRadiusShape(task.blastRadius, `${label}.blastRadius`,
      'TASK_MALFORMED', { canonicalize: false });
  }
  if (task.relations !== null) {
    const r = task.relations;
    if (typeof r !== 'object' || Array.isArray(r)) {
      throw err('TASK_MALFORMED', `${label}.relations must be an object or null`);
    }
    for (const k of Object.keys(r)) {
      if (!RELATION_KINDS.has(k)) {
        throw err('TASK_MALFORMED',
          `${label}.relations unknown kind '${k}'`);
      }
      if (!Array.isArray(r[k])
          || !r[k].every((v) => typeof v === 'string' && v.trim() !== '')) {
        throw err('TASK_MALFORMED',
          `${label}.relations.${k} must be an array of strings`);
      }
    }
  }
  if (task.dependsOn !== null && (!Array.isArray(task.dependsOn)
      || !task.dependsOn.every((v) => typeof v === 'string' && v.trim() !== ''))) {
    throw err('TASK_MALFORMED', `${label}.dependsOn must be an array of ids or null`);
  }
  if (task.goalIds !== null && (!Array.isArray(task.goalIds)
      || !task.goalIds.every((v) => typeof v === 'string' && v.trim() !== ''))) {
    throw err('TASK_MALFORMED', `${label}.goalIds must be an array of ids or null`);
  }
  if (task.analysis !== null) {
    const a = task.analysis;
    if (typeof a !== 'object' || Array.isArray(a)) {
      throw err('TASK_MALFORMED', `${label}.analysis must be an object or null`);
    }
    for (const k of Object.keys(a)) {
      if (!['blastRadius', 'impact', 'invariants', 'debt', 'debugEvidence',
        'security', 'performance'].includes(k)) {
        throw err('TASK_MALFORMED', `${label}.analysis unknown key '${k}'`);
      }
    }
  }
  if (task.steps !== null && (!Array.isArray(task.steps)
      || !task.steps.every((s) => s !== null && typeof s === 'object'
        && typeof s.name === 'string' && s.name.trim() !== ''
        && STEP_STATUSES.has(s.status)
        && (s.verify === undefined || typeof s.verify === 'string')))) {
    throw err('TASK_MALFORMED',
      `${label}.steps must be [{name,status:pending|done|skipped,verify?}]`);
  }
  if (task.notes !== null && (!Array.isArray(task.notes)
      || !task.notes.every((n) => typeof n === 'string'))) {
    throw err('TASK_MALFORMED', `${label}.notes must be an array of strings or null`);
  }
  if (task.skills !== null && (!Array.isArray(task.skills)
      || !task.skills.every((s) => typeof s === 'string' && s.trim() !== ''))) {
    throw err('TASK_MALFORMED', `${label}.skills must be an array of strings or null`);
  }
  if (task.allowedTools !== undefined && task.allowedTools !== null
      && (!Array.isArray(task.allowedTools)
        || !task.allowedTools.every((v) => typeof v === 'string' && v.trim() !== ''))) {
    throw err('TASK_MALFORMED',
      `${label}.allowedTools must be an array of tool names or null`);
  }
  if (task.requiredCapabilities !== undefined
      && task.requiredCapabilities !== null
      && (!Array.isArray(task.requiredCapabilities)
        || !task.requiredCapabilities.every(
          (v) => typeof v === 'string' && v.trim() !== ''))) {
    throw err('TASK_MALFORMED',
      `${label}.requiredCapabilities must be an array of capability names or null`);
  }
  if (task.agentRole !== undefined && task.agentRole !== null
      && (typeof task.agentRole !== 'string' || task.agentRole.trim() === '')) {
    throw err('TASK_MALFORMED',
      `${label}.agentRole must be a non-empty string or null`);
  }
  if (task.expectedOutputs !== undefined && task.expectedOutputs !== null) {
    const shapeOk = Array.isArray(task.expectedOutputs)
      && task.expectedOutputs.every((o) => o !== null
        && typeof o === 'object' && !Array.isArray(o)
        && typeof o.path === 'string'
        && (o.mustExist === undefined || typeof o.mustExist === 'boolean')
        && (o.mustBeNonEmpty === undefined
          || typeof o.mustBeNonEmpty === 'boolean')
        && Object.keys(o).every(
          (k) => ['path', 'mustExist', 'mustBeNonEmpty'].includes(k)));
    if (!shapeOk) {
      throw err('TASK_MALFORMED',
        `${label}.expectedOutputs must be [{path,mustExist?,mustBeNonEmpty?}] or null`);
    }
    for (const o of task.expectedOutputs) {
      // Stored paths must already be canonical (like stored scope).
      if (assertDestination(o.path, `${label}.expectedOutputs`) !== o.path) {
        throw err('TASK_MALFORMED',
          `${label}.expectedOutputs entry is not canonical: ${o.path}`);
      }
    }
  }
  if (task.directives !== undefined && task.directives !== null
      && (!Array.isArray(task.directives)
        || !task.directives.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
    throw err('TASK_MALFORMED',
      `${label}.directives must be [non-empty string] or null`);
  }
  if (task.sharedContext !== undefined && task.sharedContext !== null) {
    validateSharedContext(task.sharedContext,
      `${label}.sharedContext`, 'TASK_MALFORMED');
  }
  if (task.dataClassification !== undefined
      && task.dataClassification !== null
      && !DATA_CLASSIFICATIONS.has(task.dataClassification)) {
    throw err('TASK_MALFORMED',
      `${label}.dataClassification must be public|internal|confidential|pii or null`);
  }
  if (task.sideEffects !== undefined && task.sideEffects !== null
      && !TASK_SIDE_EFFECTS.has(task.sideEffects)) {
    throw err('TASK_MALFORMED',
      `${label}.sideEffects must be none|reversible|irreversible or null`);
  }
  if (task.executionType !== undefined && task.executionType !== null
      && !TASK_EXECUTION_TYPES.has(task.executionType)) {
    throw err('TASK_MALFORMED',
      `${label}.executionType must be atomic|delegated|hitl or null`);
  }
  if (task.outputContract !== undefined && task.outputContract !== null
      && (typeof task.outputContract !== 'string'
        || task.outputContract.trim() === '')) {
    throw err('TASK_MALFORMED',
      `${label}.outputContract must be a non-empty string or null`);
  }
  if (task.reviewRubric !== undefined && task.reviewRubric !== null
      && (typeof task.reviewRubric !== 'string'
        || task.reviewRubric.trim() === '')) {
    throw err('TASK_MALFORMED',
      `${label}.reviewRubric must be a non-empty string or null`);
  }
  if (task.fallback !== undefined && task.fallback !== null) {
    const f = task.fallback;
    if (typeof f !== 'object' || Array.isArray(f)
        || !TASK_FALLBACK_ON_FAIL.has(f.onFail)
        || (f.note !== undefined && typeof f.note !== 'string')
        || Object.keys(f).some((k) => !['onFail', 'note'].includes(k))) {
      throw err('TASK_MALFORMED',
        `${label}.fallback must be null or {onFail: stall|abandon|needs-human, note?}`);
    }
  }
  if (task.contextInheritance !== undefined && task.contextInheritance !== null
      && !TASK_CONTEXT_INHERITANCE.has(task.contextInheritance)) {
    throw err('TASK_MALFORMED',
      `${label}.contextInheritance must be one of ${[...TASK_CONTEXT_INHERITANCE].join(', ')} or null`);
  }
  if (task.modelTier !== undefined && task.modelTier !== null
      && !TASK_MODEL_TIERS.has(task.modelTier)) {
    throw err('TASK_MALFORMED',
      `${label}.modelTier must be one of ${[...TASK_MODEL_TIERS].join(', ')} or null`);
  }
  if (task.uncertainty !== null) {
    const u = task.uncertainty;
    if (typeof u !== 'object' || Array.isArray(u)
        || (u.uphill !== undefined
          && (!Number.isSafeInteger(u.uphill) || u.uphill < 0))
        || (u.downhill !== undefined
          && (!Number.isSafeInteger(u.downhill) || u.downhill < 0))) {
      throw err('TASK_MALFORMED',
        `${label}.uncertainty must be null or {uphill:int,downhill:int}`);
    }
    for (const k of Object.keys(u)) {
      if (!['uphill', 'downhill'].includes(k)) {
        throw err('TASK_MALFORMED', `${label}.uncertainty unknown key '${k}'`);
      }
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

export function tasksDirAbs(ctx) {
  return resolveInside(ctx.projectRoot, ctx.config.paths.tasks, 'paths.tasks');
}

export function taskFilePath(ctx, id) {
  if (!isUUID(id)) {
    throw err('INVALID_ID', `task id must be a UUID, got: ${String(id)}`);
  }
  return path.join(tasksDirAbs(ctx), `${id.toLowerCase()}.json`);
}

function requireNonEmpty(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw err('INVALID_VALUE', `${label} must be a non-empty string`);
  }
  return value;
}

export function validateTaskShape(task, label = 'task', options = {}) {
  if (task === null || typeof task !== 'object' || Array.isArray(task)) {
    throw err('TASK_MALFORMED', `${label} is not an object`);
  }
  for (const key of Object.keys(task)) {
    if (!TASK_KEYS.has(key)) {
      throw err('TASK_MALFORMED', `${label} contains unknown key '${key}'`);
    }
  }
  if (task.schemaVersion !== 1 && task.schemaVersion !== 2
      && task.schemaVersion !== 3) {
    throw err('TASK_MALFORMED',
      `${label}.schemaVersion must be 1, 2 or 3`);
  }
  // V1 forbids the methodology fields entirely; V2 requires all five in
  // their normalized forms — no defaults are ever invented on read.
  if (task.schemaVersion === 1) {
    for (const k of [...V2_KEYS, ...V3_KEYS, ...V3_EXT_KEYS]) {
      if (task[k] !== undefined) {
        throw err('TASK_MALFORMED',
          `${label} V1 may not carry '${k}'`);
      }
    }
  } else {
    for (const k of V2_KEYS) {
      if (task[k] === undefined) {
        throw err('TASK_MALFORMED',
          `${label} V2 requires '${k}'`);
      }
    }
    validateV2Fields(task, label);
    if (task.schemaVersion === 2) {
      for (const k of [...V3_KEYS, ...V3_EXT_KEYS]) {
        if (task[k] !== undefined) {
          throw err('TASK_MALFORMED',
            `${label} V2 may not carry '${k}'`);
        }
      }
    } else {
      for (const k of V3_KEYS) {
        if (task[k] === undefined) {
          throw err('TASK_MALFORMED',
            `${label} V3 requires '${k}'`);
        }
      }
      validateV3Fields(task, label);
    }
  }
  if (!isUUID(task.id)) {
    throw err('TASK_MALFORMED', `${label} has a non-UUID id`);
  }
  // slug is optional on stored records (legacy tasks predate it); when
  // present it must be the canonical NNN-slug form.
  if (task.slug !== undefined && task.slug !== null
      && (typeof task.slug !== 'string' || !SLUG_RE.test(task.slug))) {
    throw err('TASK_MALFORMED', `${label}.slug must match NNN-slug form`);
  }
  // createKey is optional on stored records; when present it must be a
  // non-empty client-supplied idempotency identity.
  if (task.createKey !== undefined && task.createKey !== null
      && (typeof task.createKey !== 'string' || task.createKey.trim() === '')) {
    throw err('TASK_MALFORMED',
      `${label}.createKey must be a non-empty string`);
  }
  requireNonEmpty(task.title, `${label}.title`);
  requireNonEmpty(task.contract, `${label}.contract`);
  requireNonEmpty(task.authorContext, `${label}.authorContext`);
  if (!Array.isArray(task.scope)
      || !task.scope.every((s) => typeof s === 'string')) {
    throw err('TASK_MALFORMED', `${label}.scope must be an array of strings`);
  }
  for (const s of task.scope) {
    // Stored scope must already be canonical and safe. The task gate may
    // explicitly authorize edits under the OpenCode host root '.opencode',
    // so that one reserved prefix is admitted in task scope (everything
    // else stays rejected).
    if (assertDestination(s, `${label}.scope`, { allowOpencode: true }) !== s) {
      throw err('TASK_MALFORMED', `${label}.scope entry is not canonical: ${s}`);
    }
  }
  if (!knownStates().includes(task.state)) {
    throw err('TASK_MALFORMED', `${label} has unknown state '${task.state}'`);
  }
  if (!Number.isSafeInteger(task.revision) || task.revision < 0) {
    throw err('TASK_MALFORMED', `${label}.revision must be a non-negative integer`);
  }
  if (task.consecutiveStalls !== undefined
      && (!Number.isSafeInteger(task.consecutiveStalls)
        || task.consecutiveStalls < 0)) {
    throw err('TASK_MALFORMED',
      `${label}.consecutiveStalls must be a non-negative integer`);
  }
  const isCanon = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v))
    && new Date(Date.parse(v)).toISOString() === v;
  for (const ts of ['createdAt', 'updatedAt']) {
    if (!isCanon(task[ts])) {
      throw err('TASK_MALFORMED', `${label}.${ts} must be a canonical ISO timestamp`);
    }
  }
  if (Date.parse(task.createdAt) > Date.parse(task.updatedAt)) {
    throw err('TASK_MALFORMED', `${label}.createdAt must not exceed updatedAt`);
  }
  if (!Array.isArray(task.history) || task.history.length === 0
      || !task.history.every((h) => h !== null && typeof h === 'object'
        && isCanon(h.at) && typeof h.event === 'string'
        && (h.runId === undefined || UUID_RE.test(h.runId)))) {
    throw err('TASK_MALFORMED',
      `${label}.history must be a non-empty array of {at,event,...} records`);
  }
  // Chronology: nondecreasing event times within [createdAt, updatedAt];
  // the first event IS creation, the last IS the latest update.
  const first = Date.parse(task.history[0].at);
  const last = Date.parse(task.history.at(-1).at);
  let prev = first;
  for (const h of task.history) {
    const t = Date.parse(h.at);
    if (t < prev || t < Date.parse(task.createdAt)
        || t > Date.parse(task.updatedAt)) {
      throw err('TASK_MALFORMED', `${label}.history chronology invalid`);
    }
    prev = t;
  }
  if (first !== Date.parse(task.createdAt)
      || last !== Date.parse(task.updatedAt)) {
    throw err('TASK_MALFORMED', `${label}.history bounds must match created/updated`);
  }
  // Stored evidence is structural data: validate it, never trust it.
  // The repair path (skipEvidence) is the single exception: it must read a
  // record whose evidence is exactly what it is going to quarantine, and
  // every other shape check still applies.
  if (!options.skipEvidence) {
    if (task.verification !== null && task.verification !== undefined) {
      validateVerification(task.verification);
    }
    if (task.review !== null && task.review !== undefined) {
      validateReview(task.review, task);
    }
  }
  return task;
}

export function parseTaskDocument(bytes, id, file, options = {}) {
  const text = decodeUtf8Strict(
    bytes, 'TASK_MALFORMED', `task ${id}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw err('TASK_MALFORMED', `task ${id} contains malformed JSON`);
  }
  let task;
  try {
    task = validateTaskShape(parsed, `task ${id}`, options);
  } catch (e) {
    // Any structural validation failure on STORED data is malformed data:
    // normalize to TASK_MALFORMED regardless of which check tripped.
    if (e && e.code === 'TASK_MALFORMED') throw e;
    throw err('TASK_MALFORMED',
      `task ${id} failed structural validation: ${e.message}`);
  }
  // A stored id that disagrees with its filename is malformed, not a task.
  const fileId = path.basename(file, '.json');
  if (UUID_RE.test(fileId) && task.id.toLowerCase() !== fileId.toLowerCase()) {
    throw err('TASK_MALFORMED',
      `task id ${task.id} does not match filename ${fileId}`);
  }
  return task;
}

function readTaskFile(file, id, options = {}, stat = null) {
  const st = stat ?? lstatOrNull(file);
  if (!st) throw err('TASK_NOT_FOUND', `task not found: ${id}`);
  if (st.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED', `task file may not be a symlink: ${id}`);
  }
  const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TASK_MALFORMED', `task ${id} exceeds document limit`);
  }
  return parseTaskDocument(limited.content, id, file, options);
}

export function getTask(ctx, id) {
  return readTaskFile(taskFilePath(ctx, id), id);
}

// Repair-only reader: same file safety and base shape validation, but the
// stored evidence is left unvalidated so a wedged record can be inspected
// and quarantined. Never use it for ordinary reads or gates.
export function getTaskForRepair(ctx, id) {
  return readTaskFile(taskFilePath(ctx, id), id, { skipEvidence: true });
}

// Malformed entries are surfaced, never silently dropped.
//
// Records are read through the derived stat-keyed index (task-registry.mjs):
// an unchanged (path,size,mtime) signature reuses the validated record, so
// repeated gates and create-key checks stop re-parsing the whole registry.
// Any write changes the signature; the returned records are shared and
// must be treated as immutable.
//
// Default reads cover the live tasks directory only; archived terminal
// records live under the sibling archive store and are excluded unless the
// caller opts into the audit view with {includeArchived:true}.
export function listTasks(ctx, options = {}) {
  const dir = tasksDirAbs(ctx);
  const out = { tasks: [], malformed: [] };
  const st = lstatOrNull(dir);
  if (!st) {
    if (options?.includeArchived === true) {
      return mergeArchivedTasks(ctx, out);
    }
    return out;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', `tasks path is not a real directory`);
  }
  const livePaths = new Set();
  // P-04: dirents give the file type without a first lstat, and the
  // single lstat used for the cache signature is passed to readTaskFile
  // so the record read does not lstat the same file a second time.
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith('.json')) continue;
    if (entry.isSymbolicLink() || !entry.isFile()) continue;
    const file = path.join(dir, name);
    const fst = lstatOrNull(file);
    if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
    livePaths.add(file);
    const stem = name.slice(0, -'.json'.length);
    if (!UUID_RE.test(stem)) {
      out.malformed.push({
        file: name,
        error: { code: 'TASK_MALFORMED', message: 'filename is not a UUID' },
      });
      continue;
    }
    try {
      out.tasks.push(readTaskThroughIndex(
        file, taskFileSignature(fst),
        () => readTaskFile(file, name, {}, fst)));
    } catch (e) {
      out.malformed.push({
        file: name,
        error: { code: e.code || 'INTERNAL', message: e.message },
      });
    }
  }
  pruneTaskIndex(dir, livePaths);
  if (options?.includeArchived === true) {
    return mergeArchivedTasks(ctx, out);
  }
  return out;
}

// Audit/history view: merge the archived store after the live records
// (tagged archived:true/false so consumers can tell them apart without a
// second scan). Default listTasks never calls this.
function mergeArchivedTasks(ctx, liveOut) {
  const archived = listArchivedTasks(ctx);
  const liveIds = new Set(liveOut.tasks.map((t) => t.id.toLowerCase()));
  const tasks = liveOut.tasks.map((t) => ({ ...t, archived: false }));
  for (const t of archived.tasks) {
    if (liveIds.has(t.id.toLowerCase())) continue;
    tasks.push({ ...t, archived: true });
  }
  const malformed = [...liveOut.malformed,
    ...archived.malformed.map((m) => ({ ...m, archived: true }))];
  return {
    tasks,
    malformed,
    archived: {
      count: archived.tasks.length,
      malformed: archived.malformed.length,
    },
  };
}

// Referential-existence collector for V3 links (task 289): the shape
// checks above prove a link is a non-empty string or a slug; they cannot
// prove the named record exists, and must not try — a historical record
// stays readable after its target disappears. This pure collector is the
// existence layer reader surfaces consume instead: given the live task
// records and the id/key sets that exist, it reports every link that
// names nothing, is malformed, points at itself, or closes a dependsOn
// cycle. Collect mode: dangling data is an issue entry, never a throw;
// only a malformed collector argument throws (INVALID_ARGS). No I/O and
// no mutation of the input records.
//   taskIds   ids that exist; defaults to the ids in `tasks`
//   goalIds   goal ids that exist; existence skipped when omitted
//   planKeys  plan keys that exist; existence skipped when omitted
// Id comparison folds case (UUIDs are case-insensitive throughout the
// store); plan keys are slugs and stay case-sensitive. Format checks
// (UUID/slug shape) always apply. A relations entry that is not
// UUID-shaped is an external reference ('ext:doc-42') by design — only
// UUID-shaped refs assert task linkage and must resolve.
/**
 * @param {any[]} tasks
 * @param {{taskIds?: Iterable<string>, goalIds?: Iterable<string>, planKeys?: Iterable<string>}} [options]
 */
export function collectTaskReferenceIssues(tasks,
    { taskIds, goalIds, planKeys } = {}) {
  if (!Array.isArray(tasks)) {
    throw err('INVALID_ARGS',
      'collectTaskReferenceIssues requires an array of task records');
  }
  const foldSet = (values, label) => {
    if (values === undefined) return null;
    if (values === null || typeof values === 'string'
        || typeof values[Symbol.iterator] !== 'function') {
      throw err('INVALID_ARGS',
        `${label} must be an iterable of ids or omitted`);
    }
    return new Set([...values].map((v) => String(v).toLowerCase()));
  };
  const keySet = (values, label) => {
    if (values === undefined) return null;
    if (values === null || typeof values === 'string'
        || typeof values[Symbol.iterator] !== 'function') {
      throw err('INVALID_ARGS',
        `${label} must be an iterable of keys or omitted`);
    }
    return new Set([...values]);
  };
  const taskSet = foldSet(taskIds, 'taskIds') ?? new Set(
    tasks.filter((t) => t !== null && typeof t === 'object'
      && typeof t.id === 'string').map((t) => t.id.toLowerCase()));
  const goalSet = foldSet(goalIds, 'goalIds');
  const planKeySet = keySet(planKeys, 'planKeys');
  const issues = [];
  const seen = new Set();
  const push = (issue) => {
    const k = JSON.stringify(issue);
    if (!seen.has(k)) {
      seen.add(k);
      issues.push(issue);
    }
  };
  const valueOf = (v) => (typeof v === 'string' ? v : null);
  const ownFold = (t) => (typeof t.id === 'string'
    ? t.id.toLowerCase() : null);
  const checkIdList = (t, field, codes, knownSet, { self = false } = {}) => {
    const values = t[field];
    if (values === null || values === undefined) return;
    const base = { taskId: valueOf(t.id), field };
    if (!Array.isArray(values)) {
      push({ ...base, code: 'INVALID_LINK_ID', value: null });
      return;
    }
    for (const entry of values) {
      if (typeof entry !== 'string' || entry.trim() === '') {
        push({ ...base, code: 'INVALID_LINK_ID', value: valueOf(entry) });
      } else if (self && ownFold(t) !== null
          && entry.toLowerCase() === ownFold(t)) {
        push({ ...base, code: 'SELF_REFERENCE', value: entry });
      } else if (!isUUID(entry)) {
        push({ ...base, code: 'INVALID_LINK_ID', value: entry });
      } else if (knownSet !== null
          && !knownSet.has(entry.toLowerCase())) {
        push({ ...base, code: codes.dangling, value: entry });
      }
    }
  };
  for (const t of tasks) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)) continue;
    checkIdList(t, 'dependsOn', { dangling: 'DANGLING_DEPENDS_ON' }, taskSet,
      { self: true });
    checkIdList(t, 'goalIds', { dangling: 'DANGLING_GOAL_ID' }, goalSet);
    const relations = t.relations;
    if (relations !== null && relations !== undefined) {
      const base = { taskId: valueOf(t.id), field: 'relations' };
      if (typeof relations !== 'object' || Array.isArray(relations)) {
        push({ ...base, code: 'INVALID_LINK_ID', value: null });
      } else {
        for (const [kind, refs] of Object.entries(relations)) {
          if (!Array.isArray(refs)) {
            push({ ...base, kind, code: 'INVALID_LINK_ID', value: null });
            continue;
          }
          for (const entry of refs) {
            if (typeof entry !== 'string' || entry.trim() === '') {
              push({ ...base, kind, code: 'INVALID_LINK_ID',
                value: valueOf(entry) });
            } else if (ownFold(t) !== null
                && entry.toLowerCase() === ownFold(t)) {
              push({ ...base, kind, code: 'SELF_REFERENCE', value: entry });
            } else if (isUUID(entry)
                && !taskSet.has(entry.toLowerCase())) {
              push({ ...base, kind, code: 'DANGLING_RELATION',
                value: entry });
            }
            // Non-UUID relation entries are external references: allowed.
          }
        }
      }
    }
    const planKey = t.planKey;
    if (planKey !== null && planKey !== undefined) {
      const base = { taskId: valueOf(t.id), field: 'planKey' };
      if (typeof planKey !== 'string' || !PLAN_KEY_RE.test(planKey)) {
        push({ ...base, code: 'INVALID_LINK_ID', value: valueOf(planKey) });
      } else if (planKeySet !== null && !planKeySet.has(planKey)) {
        push({ ...base, code: 'DANGLING_PLAN_KEY', value: planKey });
      }
    }
  }
  // dependsOn cycles: edges only between records in the input, self-edges
  // excluded (already SELF_REFERENCE). One issue per distinct cycle set.
  const idByFold = new Map();
  const edges = new Map();
  for (const t of tasks) {
    if (t === null || typeof t !== 'object' || Array.isArray(t)
        || typeof t.id !== 'string' || !isUUID(t.id)) continue;
    const fold = t.id.toLowerCase();
    if (idByFold.has(fold)) continue;
    idByFold.set(fold, t.id);
    const deps = Array.isArray(t.dependsOn) ? t.dependsOn : [];
    edges.set(fold, [...new Set(deps.filter((d) => typeof d === 'string')
      .map((d) => d.toLowerCase())
      .filter((d) => d !== fold && isUUID(d)))]);
  }
  const color = new Map(); // fold -> 'gray' | 'black'
  const stack = [];
  const cycleKeys = new Set();
  const visit = (fold) => {
    color.set(fold, 'gray');
    stack.push(fold);
    for (const dep of edges.get(fold) ?? []) {
      if (!idByFold.has(dep)) continue;
      if (color.get(dep) === 'gray') {
        const members = stack.slice(stack.indexOf(dep));
        const key = [...new Set(members)].sort().join('\n');
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          push({
            code: 'DEPENDENCY_CYCLE',
            taskId: idByFold.get(members[0]),
            field: 'dependsOn',
            value: null,
            cycle: [...members, dep].map((f) => idByFold.get(f)),
          });
        }
      } else if (!color.has(dep)) {
        visit(dep);
      }
    }
    stack.pop();
    color.set(fold, 'black');
  };
  for (const fold of edges.keys()) {
    if (!color.has(fold)) visit(fold);
  }
  issues.sort((a, b) => {
    for (const k of ['taskId', 'field', 'kind', 'code', 'value']) {
      const av = a[k] ?? '';
      const bv = b[k] ?? '';
      if (av < bv) return -1;
      if (av > bv) return 1;
    }
    return 0;
  });
  return issues;
}

// Stored V2 field coherence — OWN record shape only, no live foreign-key
// lookups (a historical task stays readable if its spec disappears).
function validateV2Fields(task, label) {
  if (task.methodology !== null) {
    try {
      validateMethodologyData(task.methodology,
        `${label}.methodology`, { stored: true });
    } catch (e) {
      throw err('TASK_MALFORMED',
        `${label}.methodology: ${e.message}`);
    }
  }
  const hasSpec = task.specId !== null || task.designId !== null;
  if (hasSpec) {
    if (task.specId === null || task.designId === null
        || !isUUID(task.specId) || !isUUID(task.designId)) {
      throw err('TASK_MALFORMED',
        `${label} formal refs require specId AND designId UUIDs`);
    }
    if (task.planKey !== null && (typeof task.planKey !== 'string'
        || !PLAN_KEY_RE.test(task.planKey))) {
      throw err('TASK_MALFORMED', `${label}.planKey must be a slug or null`);
    }
    if (!Array.isArray(task.scenarioRefs) || task.scenarioRefs.length === 0) {
      throw err('TASK_MALFORMED',
        `${label} formal tasks require >=1 scenario pair`);
    }
    const seen = new Set();
    for (const r of task.scenarioRefs) {
      if (r === null || typeof r !== 'object' || Array.isArray(r)
          || Object.keys(r).length !== 2) {
        throw err('TASK_MALFORMED',
          `${label}.scenarioRefs pairs need exactly 2 keys`);
      }
      let rid;
      let sid;
      try {
        rid = validateSpecificationItemId(r.requirementId,
          `${label}.scenarioRefs.requirementId`);
        sid = validateSpecificationItemId(r.scenarioId,
          `${label}.scenarioRefs.scenarioId`);
      } catch (e) {
        throw err('TASK_MALFORMED',
          `${label}.scenarioRefs: ${e.message}`);
      }
      const k = `${rid.toLowerCase()}/${sid.toLowerCase()}`;
      if (seen.has(k)) {
        throw err('TASK_MALFORMED',
          `${label}.scenarioRefs duplicate ${rid}/${sid}`);
      }
      seen.add(k);
    }
  } else {
    // No formal refs: only a light assessment may occupy V2. null or a
    // methodology whose classification requires formal refs is malformed.
    if (task.designId !== null || task.planKey !== null
        || !Array.isArray(task.scenarioRefs) || task.scenarioRefs.length !== 0) {
      throw err('TASK_MALFORMED',
        `${label} light tasks store null refs and empty scenarioRefs`);
    }
    if (task.methodology === null && task.schemaVersion !== 3) {
      throw err('TASK_MALFORMED',
        `${label} V2 without refs requires a methodology assessment, not null`);
    }
    // V3 manual-mode records (upgraded V1) legitimately store a null
    // methodology with empty refs; the methodology requirement lives at
    // input normalization and the transition gates, not the stored shape.
    if (task.methodology === null) {
      return;
    }
    // A structurally valid assessment that classifies sdd without formal
    // refs is a gate problem (METHODOLOGY_REQUIRED at ACT), not malformed
    // data: the record must stay readable so `task reassess` can repair
    // it — a TASK_MALFORMED here wedges the record past every verb.
    try {
      classifyWork(task.methodology);
    } catch (e) {
      throw err('TASK_MALFORMED',
        `${label}.methodology: ${e.message}`);
    }
  }
}

// Registered-session existence for trigger packets: a parseable session
// record under the state sessions path whose id matches (full shape
// validation stays in sessions.mjs; importing it here would cycle
// tasks <-> sessions). Any read/parse failure reads as unregistered.
function sessionRegistered(ctx, id) {
  try {
    const rel = `${ctx.config.paths.state}/sessions/${String(id).toLowerCase()}.json`;
    const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
      'session file');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) return false;
    const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
    if (limited.exceeded) return false;
    const data = JSON.parse(
      decodeUtf8Strict(limited.content, 'INVALID_VALUE', 'session file'));
    return data !== null && typeof data === 'object' && !Array.isArray(data)
      && typeof data.id === 'string'
      && data.id.toLowerCase() === String(id).toLowerCase();
  } catch {
    return false;
  }
}

// Pure input normalization shared by prepareTask/createTask/preparePlan:
// strict keys, non-empty fields, canonical scope contained in the root,
// methodology refs resolved against live artifacts at prepare time.
export function normalizeTaskInput(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_VALUE', 'task input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!CREATE_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `task input received unknown key '${key}'`);
    }
  }
  const title = requireNonEmpty(input.title, 'title');
  const contract = requireNonEmpty(input.contract, 'contract');
  const authorContext = requireNonEmpty(input.authorContext, 'authorContext');
  const scope = input.scope === undefined ? [] : input.scope;
  if (!Array.isArray(scope)) {
    throw err('INVALID_VALUE', 'scope must be an array of relative paths');
  }
  const cleanScope = [...new Set(
    scope.map((s, i) => assertDestination(s, `scope[${i}]`,
      { allowOpencode: true })))];
  for (const s of cleanScope) {
    resolveInside(ctx.projectRoot, s, 'scope');
  }
  const mode = validateMethodologyMode(
    ctx.config.methodology, 'config.methodology');
  const hasRefs = input.specId !== undefined || input.designId !== undefined;
  if (!hasRefs && (input.planKey !== undefined || input.scenarioRefs !== undefined)) {
    throw err('METHODOLOGY_REQUIRED',
      'planKey/scenarioRefs require the specId+designId pair');
  }
  if (hasRefs
      && (!isUUID(input.specId) || !isUUID(input.designId))) {
    throw err('INVALID_ID', 'specId and designId must both be UUIDs');
  }
  // Explicit null without formal refs is a silent-V1 downgrade, not a
  // legal form — the field only means something with the pair.
  if (!hasRefs && input.methodology === null) {
    throw err('METHODOLOGY_REQUIRED',
      'methodology: explicit null requires the specId+designId pair');
  }
  const assessment = input.methodology === undefined
    ? undefined
    : input.methodology === null ? null
      : validateMethodologyData(input.methodology, 'task.methodology');
  // Trigger provenance packet (FP2, §412): create-input only, never
  // stored — validated here so CLI --input, MCP input documents and plan
  // members share one gate, then transcribed into the existing anchors
  // (context = authorContext, channelRef = source, target.createKey =
  // idempotency key) per intake Step 2a. Absent packet: human path below
  // is byte-identical to before. Malformed creates nothing.
  let packet = null;
  if (input.provenancePacket !== undefined) {
    packet = validateTriggerProvenancePacket(input.provenancePacket, {
      isRegisteredSession: (sessionId) => sessionRegistered(ctx, sessionId),
    });
    if (packet.context !== authorContext) {
      throw err('PROVENANCE_PACKET_MALFORMED',
        `provenancePacket.context: must equal authorContext '${authorContext}'`);
    }
    if (assessment
        && (packet.authorization.status !== assessment.authorization.status
          || packet.authorization.actor !== assessment.authorization.actor
          || packet.authorization.reference
            !== assessment.authorization.reference)) {
      throw err('PROVENANCE_PACKET_MALFORMED',
        'provenancePacket.authorization: must equal methodology.authorization');
    }
    if (packet.channelRef !== null && input.source !== undefined
        && input.source !== packet.channelRef) {
      throw err('PROVENANCE_PACKET_MALFORMED',
        'provenancePacket.channelRef: must equal input source when both are supplied');
    }
    const packetKey = packet.target?.createKey ?? null;
    if (packetKey !== null && input.createKey !== undefined
        && input.createKey !== packetKey) {
      throw err('PROVENANCE_PACKET_MALFORMED',
        'provenancePacket.target.createKey: must equal input createKey when both are supplied');
    }
  }
  const out = { title, contract, authorContext, scope: cleanScope };
  const effectiveCreateKey = packet?.target?.createKey ?? input.createKey;
  if (effectiveCreateKey !== undefined) {
    if (typeof effectiveCreateKey !== 'string'
        || effectiveCreateKey.trim() === '') {
      throw err('INVALID_VALUE', 'createKey must be a non-empty string');
    }
    out.createKey = effectiveCreateKey;
  }
  const v3Input = packet !== null && packet.channelRef !== null
    && input.source === undefined
    ? { ...input, source: packet.channelRef } : input;
  out.v3 = normalizeV3Input(v3Input);
  if (!hasRefs) {
    // Mode gating for non-formal creation.
    if (mode === 'sdd') {
      throw err('METHODOLOGY_REQUIRED',
        'mode sdd requires the specId+designId pair');
    }
    if (mode === 'organic-sdd' && assessment === undefined) {
      throw err('METHODOLOGY_REQUIRED',
        'mode organic-sdd requires an assessment or the formal pair');
    }
    if (assessment) {
      const { route } = classifyWork(assessment);
      if (route === 'sdd') {
        const causes = [];
        if (assessment.preferredRoute === 'sdd') {
          causes.push('preferredRoute=sdd');
        }
        if (assessment.risk === 'named') causes.push('risk=named');
        if (assessment.continuity === 'record-required') {
          causes.push('continuity=record-required');
        }
        throw err('METHODOLOGY_REQUIRED',
          'classified sdd requires the formal refs pair'
          + (causes.length > 0 ? ` (caused by ${causes.join(', ')})` : ''));
      }
      // light / blocked / read-only draft: stores assessment, no refs.
      out.methodology = assessment;
      out.specId = null; out.designId = null; out.planKey = null;
      out.scenarioRefs = [];
      out.schemaVersion = 2;
    } else if (mode !== 'manual') {
      throw err('METHODOLOGY_REQUIRED',
        'explicit formal refs or a methodology assessment required');
    }
    return out; // V1 manual: no new fields
  }
  // Formal: resolve the pair, verify binding, scope subset, scenarios.
  const spec = getSpecification(ctx, input.specId);
  const design = getArtifact(ctx, 'design', input.designId);
  // UUID refs are case-insensitive: bind on folded ids, not raw spelling.
  if (design.schemaVersion !== 2 || design.data === undefined
      || design.data.specId.toLowerCase() !== spec.id.toLowerCase()
      || design.data.specDigest !== canonicalDigest(spec)) {
    throw err('METHODOLOGY_REQUIRED',
      'design must belong to the referenced spec at its current digest');
  }
  for (const s of cleanScope) {
    const ok = spec.data.scope.some((sp) =>
      isSameOrAncestor(sp, s, { caseSensitive: true, allowOpencode: true }));
    if (!ok) {
      throw err('METHODOLOGY_REQUIRED',
        `scope '${s}' is not contained in spec scope`);
    }
  }
  out.specId = spec.id;
  out.designId = design.id;
  out.planKey = input.planKey === undefined ? null
    : (() => {
      if (typeof input.planKey !== 'string' || !PLAN_KEY_RE.test(input.planKey)) {
        throw err('INVALID_VALUE', 'planKey must be a slug');
      }
      return input.planKey;
    })();
  out.scenarioRefs = normalizeScenarioRefs(spec, input.scenarioRefs);
  out.methodology = assessment === undefined ? null : assessment;
  out.schemaVersion = 2;
  return out;
}

// Optional V3 semantic fields: normalized at input, validated against the
// same enums the stored shape enforces. Any V3 field present upgrades the
// record to schemaVersion 3; absence keeps the record at its natural version.
// Exported for metadata patches (updateTaskMeta): same per-key rules apply.
export function normalizeV3Input(input) {
  const v3 = {};
  const has = (k) => input[k] !== undefined;
  if (has('backlog')) {
    if (input.backlog !== null
        && (typeof input.backlog !== 'string'
          || !BACKLOG_NAME_RE.test(input.backlog))) {
      throw err('INVALID_VALUE', 'backlog must be a backlog-name slug or null');
    }
    v3.backlog = input.backlog;
  }
  const enumField = (k, set, label) => {
    if (!has(k)) return;
    if (input[k] !== null && !set.has(input[k])) {
      throw err('INVALID_VALUE',
        `${label} must be one of ${[...set].join('|')} or null`);
    }
    v3[k] = input[k];
  };
  enumField('priority', TASK_PRIORITIES, 'priority');
  enumField('severity', TASK_SEVERITIES, 'severity');
  enumField('type', TASK_TYPES, 'type');
  enumField('effort', TASK_EFFORTS, 'effort');
  enumField('sideEffects', TASK_SIDE_EFFECTS, 'sideEffects');
  enumField('executionType', TASK_EXECUTION_TYPES, 'executionType');
  if (has('estimate')) {
    v3.estimate = input.estimate === null ? null : (() => {
      const e = input.estimate;
      if (typeof e !== 'object' || Array.isArray(e)
          || (e.turns !== undefined
            && (!Number.isSafeInteger(e.turns) || e.turns < 0))
          || (e.appetite !== undefined && !TASK_EFFORTS.has(e.appetite))) {
        throw err('INVALID_VALUE',
          'estimate must be {turns:int,appetite:<effort>} or null');
      }
      for (const k of Object.keys(e)) {
        if (!['turns', 'appetite'].includes(k)) {
          throw err('UNKNOWN_KEY', `estimate received unknown key '${k}'`);
        }
      }
      return { turns: e.turns, appetite: e.appetite };
    })();
  }
  if (has('source')) {
    if (input.source !== null && typeof input.source !== 'string') {
      throw err('INVALID_VALUE', 'source must be a string or null');
    }
    v3.source = input.source;
  }
  if (has('budget')) {
    v3.budget = input.budget === null ? null
      : validateBudgetShape(input.budget, 'budget');
  }
  if (has('tags')) {
    v3.tags = input.tags === null ? null
      : validateTagsShape(input.tags, 'tags');
  }
  if (has('blastRadius')) {
    v3.blastRadius = input.blastRadius === null ? null
      : validateBlastRadiusShape(input.blastRadius, 'blastRadius');
  }
  const nonEmptyStr = (k) => {
    if (!has(k)) return;
    if (input[k] !== null
        && (typeof input[k] !== 'string' || input[k].trim() === '')) {
      throw err('INVALID_VALUE', `${k} must be a non-empty string or null`);
    }
    v3[k] = input[k];
  };
  nonEmptyStr('agentRole');
  nonEmptyStr('outputContract');
  nonEmptyStr('reviewRubric');
  if (has('fallback')) {
    v3.fallback = input.fallback === null ? null : (() => {
      const f = input.fallback;
      if (typeof f !== 'object' || Array.isArray(f)
          || !TASK_FALLBACK_ON_FAIL.has(f.onFail)
          || (f.note !== undefined && typeof f.note !== 'string')) {
        throw err('INVALID_VALUE',
          'fallback must be {onFail: stall|abandon|needs-human, note?} or null');
      }
      for (const k of Object.keys(f)) {
        if (!['onFail', 'note'].includes(k)) {
          throw err('UNKNOWN_KEY', `fallback received unknown key '${k}'`);
        }
      }
      const clean = { onFail: f.onFail };
      if (f.note !== undefined) clean.note = f.note;
      return clean;
    })();
  }
  enumField('contextInheritance', TASK_CONTEXT_INHERITANCE,
    'contextInheritance');
  enumField('modelTier', TASK_MODEL_TIERS, 'modelTier');
  if (has('expectedOutputs')) {
    v3.expectedOutputs = input.expectedOutputs === null ? null : (() => {
      const arr = input.expectedOutputs;
      if (!Array.isArray(arr)) {
        throw err('INVALID_VALUE',
          'expectedOutputs must be an array of output entries or null');
      }
      return arr.map((o, i) => {
        if (o === null || typeof o !== 'object' || Array.isArray(o)) {
          throw err('INVALID_VALUE',
            `expectedOutputs[${i}] must be an object`);
        }
        for (const k of Object.keys(o)) {
          if (!['path', 'mustExist', 'mustBeNonEmpty'].includes(k)) {
            throw err('UNKNOWN_KEY',
              `expectedOutputs[${i}] received unknown key '${k}'`);
          }
        }
        if (typeof o.path !== 'string' || o.path.trim() === '') {
          throw err('INVALID_VALUE',
            `expectedOutputs[${i}].path must be a non-empty string`);
        }
        for (const k of ['mustExist', 'mustBeNonEmpty']) {
          if (o[k] !== undefined && typeof o[k] !== 'boolean') {
            throw err('INVALID_VALUE',
              `expectedOutputs[${i}].${k} must be a boolean`);
          }
        }
        const item = { path: assertDestination(o.path, `expectedOutputs[${i}].path`) };
        if (o.mustExist !== undefined) item.mustExist = o.mustExist;
        if (o.mustBeNonEmpty !== undefined) item.mustBeNonEmpty = o.mustBeNonEmpty;
        return item;
      });
    })();
  }
  if (has('relations')) {
    v3.relations = input.relations === null ? null : (() => {
      const r = input.relations;
      if (typeof r !== 'object' || Array.isArray(r)) {
        throw err('INVALID_VALUE', 'relations must be an object or null');
      }
      const clean = {};
      for (const k of Object.keys(r)) {
        if (!RELATION_KINDS.has(k)) {
          throw err('UNKNOWN_KEY', `relations received unknown kind '${k}'`);
        }
        if (!Array.isArray(r[k])
            || !r[k].every((v) => typeof v === 'string' && v.trim() !== '')) {
          throw err('INVALID_VALUE',
            `relations.${k} must be an array of non-empty strings`);
        }
        clean[k] = r[k];
      }
      return clean;
    })();
  }
  const idArray = (k, label = 'ids') => {
    if (!has(k)) return;
    if (input[k] !== null && (!Array.isArray(input[k])
        || !input[k].every((v) => typeof v === 'string' && v.trim() !== ''))) {
      throw err('INVALID_VALUE', `${k} must be an array of ${label} or null`);
    }
    v3[k] = input[k];
  };
  idArray('dependsOn');
  idArray('goalIds');
  idArray('skills');
  idArray('allowedTools', 'tool names');
  idArray('requiredCapabilities', 'capability names');
  if (has('analysis')) {
    if (input.analysis !== null
        && (typeof input.analysis !== 'object' || Array.isArray(input.analysis))) {
      throw err('INVALID_VALUE', 'analysis must be an object or null');
    }
    if (input.analysis !== null) {
      for (const k of Object.keys(input.analysis)) {
        if (!['blastRadius', 'impact', 'invariants', 'debt', 'debugEvidence',
          'security', 'performance'].includes(k)) {
          throw err('UNKNOWN_KEY', `analysis received unknown key '${k}'`);
        }
      }
    }
    v3.analysis = input.analysis;
  }
  if (has('steps')) {
    if (input.steps !== null && (!Array.isArray(input.steps)
        || !input.steps.every((s) => s !== null && typeof s === 'object'
          && typeof s.name === 'string' && s.name.trim() !== ''
          && (s.status === undefined || STEP_STATUSES.has(s.status))
          && (s.verify === undefined || typeof s.verify === 'string')
          && Object.keys(s).every((k) =>
            ['name', 'status', 'verify', 'files', 'action'].includes(k))))) {
      throw err('INVALID_VALUE',
        'steps must be [{name,status?,verify?,files?,action?}]');
    }
    v3.steps = input.steps === null ? null
      : input.steps.map((s) => ({ status: 'pending', ...s }));
  }
  if (has('notes')) {
    if (input.notes !== null && (!Array.isArray(input.notes)
        || !input.notes.every((n) => typeof n === 'string'))) {
      throw err('INVALID_VALUE', 'notes must be an array of strings or null');
    }
    v3.notes = input.notes;
  }
  if (has('uncertainty')) {
    v3.uncertainty = input.uncertainty === null ? null : (() => {
      const u = input.uncertainty;
      if (typeof u !== 'object' || Array.isArray(u)
          || (u.uphill !== undefined
            && (!Number.isSafeInteger(u.uphill) || u.uphill < 0))
          || (u.downhill !== undefined
            && (!Number.isSafeInteger(u.downhill) || u.downhill < 0))) {
        throw err('INVALID_VALUE',
          'uncertainty must be {uphill:int,downhill:int} or null');
      }
      for (const k of Object.keys(u)) {
        if (!['uphill', 'downhill'].includes(k)) {
          throw err('UNKNOWN_KEY', `uncertainty received unknown key '${k}'`);
        }
      }
      return { uphill: u.uphill ?? 0, downhill: u.downhill ?? 0 };
    })();
  }
  if (has('directives')) {
    if (input.directives !== null && (!Array.isArray(input.directives)
        || !input.directives.every(
          (s) => typeof s === 'string' && s.trim() !== ''))) {
      throw err('INVALID_VALUE',
        'directives must be an array of non-empty strings or null');
    }
    v3.directives = input.directives;
  }
  if (has('sharedContext')) {
    v3.sharedContext = input.sharedContext === null ? null
      : validateSharedContext(input.sharedContext, 'sharedContext');
  }
  if (has('dataClassification')) {
    if (input.dataClassification !== null
        && !DATA_CLASSIFICATIONS.has(input.dataClassification)) {
      throw err('INVALID_VALUE',
        'dataClassification must be public|internal|confidential|pii or null');
    }
    v3.dataClassification = input.dataClassification;
  }
  return Object.keys(v3).length ? v3 : null;
}

export const V3_DEFAULTS = {
  backlog: null, disposition: null, priority: null, severity: null,
  type: null, effort: null, estimate: null, source: null, relations: null,
  dependsOn: null, goalIds: null, analysis: null, steps: null, notes: null,
  skills: null, uncertainty: null,
  allowedTools: null, requiredCapabilities: null, agentRole: null,
  expectedOutputs: null, sideEffects: null, executionType: null,
  outputContract: null, reviewRubric: null, fallback: null,
  budget: null, tags: null, blastRadius: null,
  contextInheritance: null, modelTier: null, directives: null,
  sharedContext: null, dataClassification: null,
};

// Pure task record factory: no I/O, no side effects. V2 records carry the
// normalized methodology bundle; V1 stays byte-identical to before.
export function buildTaskRecord(input, { id, at, initial, slug }) {
  const base = {
    schemaVersion: 1,
    id,
    title: input.title,
    slug: slug ?? null,
    contract: input.contract,
    authorContext: input.authorContext,
    scope: input.scope,
    state: initial,
    revision: 0,
    verification: null,
    review: null,
    createdAt: at,
    updatedAt: at,
    history: [{ at, event: 'created', state: initial, revision: 0,
      runId: crypto.randomUUID() }],
    ...(input.createKey !== undefined ? { createKey: input.createKey } : {}),
  };
  const v3 = input.v3;
  if (input.schemaVersion === 2 || input.schemaVersion === 3) {
    return {
      ...base,
      schemaVersion: v3 ? 3 : input.schemaVersion,
      methodology: input.methodology,
      specId: input.specId,
      designId: input.designId,
      planKey: input.planKey,
      scenarioRefs: input.scenarioRefs,
      ...(v3 ? { ...V3_DEFAULTS, ...v3 } : {}),
    };
  }
  if (v3) {
    // V1 manual records cannot carry methodology, but V3 semantic fields
    // are orthogonal: upgrade to V3 and store the methodology keys as null
    // so the stored shape stays canonical.
    return {
      ...base,
      schemaVersion: 3,
      methodology: null,
      specId: null,
      designId: null,
      planKey: null,
      scenarioRefs: [],
      ...V3_DEFAULTS,
      ...v3,
    };
  }
  return base;
}

// Idempotent creation: a createKey held by an active record conflicts.
// Active = not ABANDON and not cancelled/discarded disposition — a
// CLOSED record still conflicts (the intent was delivered; a new task
// needs a new key). The scan runs through the stat-keyed task index
// (task-registry.mjs), so repeated checks under the creation lock do not
// re-validate the whole registry.
// Exported so writers that apply a previously prepared record (CLI
// finishCreation) can re-run the check under the creation lock instead
// of trusting a check made before a concurrent writer could commit.
export function assertTaskCreateKeyAvailable(ctx, createKey, exceptId = null) {
  if (createKey === undefined) return;
  const dup = listTasks(ctx).tasks.find((t) =>
    t.createKey === createKey
    && t.id !== exceptId
    && t.state !== 'ABANDON'
    && !(t.disposition && (t.disposition.kind === 'cancelled'
      || t.disposition.kind === 'discarded')));
  if (dup) {
    throw err('TASK_CONFLICT',
      `createKey '${createKey}' already held by task ${dup.id}`);
  }
}

// Bounded creation lock (task 261, following the approvals pattern):
// one verified token lock per tasks directory serializes the
// createKey check + exclusive write across processes. A live holder
// is never reclaimed; contenders fail fast with the typed TASK_LOCKED
// and write nothing (stale locks with a dead pid are reclaimed by the
// shared lock layer). The lock file is not a .json record, so listings
// never see it; a kill mid-create can only strand it until its pid is
// provably dead, after which the next acquire reclaims it.
export function taskCreationLockPath(ctx) {
  return path.join(tasksDirAbs(ctx), '.create.lock');
}

export function acquireTaskCreationLock(ctx) {
  mkdirpSync(tasksDirAbs(ctx));
  return acquireVerifiedLock(taskCreationLockPath(ctx), 'TASK_LOCKED',
    'another live task creation holds the creation lock');
}

// Read-only prospective creation: returns the record and its file plan
// without writing. Shared factory with createTask.
export function prepareTask(ctx, input) {
  const clean = normalizeTaskInput(ctx, input);
  assertTaskCreateKeyAvailable(ctx, clean.createKey);
  const policy = loadPolicy();
  const id = crypto.randomUUID();
  const at = nowIso();
  const task = buildTaskRecord(clean, {
    id, at, initial: policy.initial, slug: nextTaskSlug(ctx, clean.title),
  });
  validateTaskShape(task, `prepared task`);
  const content = JSON.stringify(task, null, 2) + '\n';
  if (Buffer.byteLength(content, 'utf8') > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE',
      `task record exceeds ${loadLimits().maxDocumentBytes} bytes`);
  }
  const rel = `${ctx.config.paths.tasks}/${id.toLowerCase()}.json`;
  const abs = resolveInside(ctx.projectRoot, rel, 'task file');
  return { task, file: { rel, abs, content } };
}

export function createTask(ctx, input) {
  // Preflight outside the lock (read-only validation, zero writes on a
  // bad input), then reprepare INSIDE the creation lock so the createKey
  // check and the exclusive write are atomic against concurrent creators
  // (task 261). A domain failure is never masked by a release failure.
  prepareTask(ctx, input);
  const lock = acquireTaskCreationLock(ctx);
  let task;
  let failure;
  try {
    const prepared = prepareTask(ctx, input);
    mkdirpSync(path.dirname(prepared.file.abs));
    try {
      writeFileExclusive(prepared.file.abs, prepared.file.content);
      // A just-written record must never be answered from a stale index entry
      // (same-tick rewrite / coarse filesystem timestamps).
      forgetTaskFile(prepared.file.abs);
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        throw err('TASK_CONFLICT', `task id collision: ${prepared.task.id}`);
      }
      throw e;
    }
    task = prepared.task;
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock); // unlinks only the lock proven ours
    } catch (e) {
      if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return task;
}
