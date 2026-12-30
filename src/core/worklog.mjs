// SPDX-License-Identifier: Apache-2.0
// Operational memory: bounded JSONL stores under paths.memory.
// Lessons, skill outcomes, progress archive and goals reproduce the
// legacy lessons.md / skill-outcomes.json / avance / strategy loops as
// machine-readable, journal-friendly append logs. Metrics are derived
// on read from the task store — nothing is precomputed on write.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadPersonalPolicy } from './personal-policy.mjs';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync,
  readFileLimited, renameSyncWithRetry }
  from './fsx.mjs';
import { resolveInside } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { listTasks } from './tasks.mjs';
import {
  acquireVerifiedLock, releaseVerifiedLock,
} from './locks.mjs';
import {
  SIGNATURE_RECORD_KEYS, validateSignatureRecord,
} from './error-signature.mjs';
import {
  rejectSecretMaterial, secretPatternTag,
} from './secret-patterns.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUUID = (v) => typeof v === 'string' && UUID_RE.test(v);

// ecc-memory (608) holds ONLY imported ECC vault records, written through
// importEccMemory: it is a declared-data store, not a lessons feed, so the
// proposal producers keep reading their own logs and nothing auto-promotes.
const LOG_NAMES = new Set(['lessons', 'outcomes', 'progress', 'goals',
  'activity', 'error-signatures', 'ecc-memory', 'learnings', 'learning-gate']);
const MAX_LINE_BYTES = 16 * 1024;
const MAX_TAIL = 1000;
// Lessons/outcomes/progress/activity are episodic evidence streams: their
// newest tail is the operational surface. goals is deliberately excluded —
// it is a latest-entry-per-id store whose correctness depends on older
// records staying visible to the bounded reader.
const EPISODIC_LOGS = new Set(['lessons', 'outcomes', 'progress', 'activity',
  'error-signatures']);
// Goals V2: the lifecycle widened to proposed|active|at-risk|verifying|
// stalled|abandoned while legacy open|achieved|dropped stay valid — no
// migration, both spellings coexist in the log.
const GOAL_STATUSES = new Set([
  'open', 'achieved', 'dropped',
  'proposed', 'active', 'at-risk', 'verifying', 'stalled', 'abandoned',
]);
// Terminal goal states: the row is closed history. Everything else —
// legacy `open` plus the V2 lifecycle — is still live work. Unknown
// statuses are never open (fail toward excluded, never toward included).
const GOAL_TERMINAL_STATUSES = new Set([
  'achieved', 'dropped', 'abandoned',
]);
export function isGoalOpen(status) {
  return GOAL_STATUSES.has(status) && !GOAL_TERMINAL_STATUSES.has(status);
}
const GOAL_V2_KEYS = new Set([
  'successMetrics', 'guardrails', 'priority', 'deadline', 'modality',
  'parentGoalId', 'linkedPlanKeys', 'notes',
]);
const GOAL_METRIC_KEYS = new Set(
  ['name', 'operator', 'target', 'current', 'source']);
const GOAL_OPERATORS = new Set(['lt', 'lte', 'eq', 'gte', 'gt']);
const GOAL_PRIORITIES = new Set(['p0', 'p1', 'p2', 'p3']);
const GOAL_MODALITIES = new Set(['milestone', 'continuous']);
const GOAL_PLAN_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Fields an owner may change on an existing goal through the update verb.
// Everything else (id, title, status, hierarchy, priority...) is immutable
// there by construction: the re-appended record copies it from the stored
// latest entry, and an input naming it is rejected as an unknown key.
const GOAL_UPDATE_KEYS = new Set(['metrics', 'successMetrics', 'guardrails']);
const GOAL_UPDATE_MAX_ITEMS = 64;

function validateGoalMetric(m, label) {
  if (m === null || typeof m !== 'object' || Array.isArray(m)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const k of Object.keys(m)) {
    if (!GOAL_METRIC_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
  if (typeof m.name !== 'string' || m.name.trim() === '') {
    throw err('INVALID_VALUE', `${label}.name must be a non-empty string`);
  }
  if (!GOAL_OPERATORS.has(m.operator)) {
    throw err('INVALID_VALUE',
      `${label}.operator must be lt|lte|eq|gte|gt`);
  }
  const okScalar = (v) => (typeof v === 'number' && Number.isFinite(v))
    || (typeof v === 'string' && v.trim() !== '');
  if (!okScalar(m.target)) {
    throw err('INVALID_VALUE',
      `${label}.target must be a number or non-empty string`);
  }
  if (m.current !== undefined && m.current !== null && !okScalar(m.current)) {
    throw err('INVALID_VALUE',
      `${label}.current must be a number or non-empty string`);
  }
  if (m.source !== undefined && m.source !== null
      && (typeof m.source !== 'string' || m.source.trim() === '')) {
    throw err('INVALID_VALUE', `${label}.source must be a non-empty string`);
  }
  return {
    name: m.name,
    operator: m.operator,
    target: m.target,
    current: m.current ?? null,
    source: m.source ?? null,
  };
}

function validateGoalMetrics(v, label) {
  if (!Array.isArray(v)) {
    throw err('INVALID_VALUE', `${label} must be an array`);
  }
  return v.map((m, i) => validateGoalMetric(m, `${label}[${i}]`));
}

// One declarative item list shared by guardrails and the legacy metrics
// slot: each item is a non-empty label string or a closed metric object.
function validateMetricOrStringList(v, label) {
  if (!Array.isArray(v)) {
    throw err('INVALID_VALUE', `${label} must be an array`);
  }
  return v.map((g, i) => {
    if (typeof g === 'string') {
      if (g.trim() === '') {
        throw err('INVALID_VALUE',
          `${label}[${i}] must be a non-empty string`);
      }
      return g;
    }
    return validateGoalMetric(g, `${label}[${i}]`);
  });
}

function validateGuardrails(v, label) {
  return validateMetricOrStringList(v, label);
}

function boundedGoalList(v, label, validate) {
  if (!Array.isArray(v)) {
    throw err('INVALID_VALUE', `${label} must be an array`);
  }
  if (v.length > GOAL_UPDATE_MAX_ITEMS) {
    throw err('INVALID_VALUE',
      `${label} accepts at most ${GOAL_UPDATE_MAX_ITEMS} items`);
  }
  return validate(v, label);
}

// `metrics` is the legacy free-form metric slot: stored logs hold string
// labels, and the structured successor (successMetrics) uses the closed
// metric object. Update accepts null or a bounded list in which each item is
// one of those two declarative forms — never arbitrary JSON. Null clears it.
function validateGoalMetricsSlot(v, label) {
  if (v === null) return null;
  return boundedGoalList(v, label, validateMetricOrStringList);
}

// The update patch is a closed subset: at least one of the three measuring
// fields, nothing else. It never carries identity, title or lifecycle state.
export function validateGoalUpdatePatch(patch, label = 'goal update') {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const k of Object.keys(patch)) {
    if (!GOAL_UPDATE_KEYS.has(k)) {
      throw err('UNKNOWN_KEY',
        `${label} received unknown key '${k}' (updatable fields: `
        + 'metrics, successMetrics, guardrails)');
    }
  }
  if (Object.keys(patch).length === 0) {
    throw err('INVALID_VALUE',
      `${label} must set at least one of metrics, successMetrics, guardrails`);
  }
  const out = {};
  if (patch.metrics !== undefined) {
    out.metrics = validateGoalMetricsSlot(patch.metrics, `${label}.metrics`);
  }
  if (patch.successMetrics !== undefined) {
    out.successMetrics = patch.successMetrics === null
      ? null
      : boundedGoalList(patch.successMetrics,
        `${label}.successMetrics`, validateGoalMetrics);
  }
  if (patch.guardrails !== undefined) {
    out.guardrails = patch.guardrails === null
      ? null
      : boundedGoalList(patch.guardrails,
        `${label}.guardrails`, validateGuardrails);
  }
  // A key explicitly set to undefined validates to nothing: reject it
  // instead of appending an identical copy of the goal.
  if (Object.keys(out).length === 0) {
    throw err('INVALID_VALUE',
      `${label} must set at least one of metrics, successMetrics, guardrails`);
  }
  return out;
}

// V2 optional fields, closed-form: each validated only when present,
// emitted as null when absent (same convention as horizon/metrics).
// linkedPlanKeys are format-checked only — worklog cannot import
// plans.mjs (circular), so linkage existence is verified where the
// caller has ctx, not here.
function validateGoalV2Fields(fields, label) {
  const out = {};
  // null is treated as absent everywhere: transitions re-append stored
  // entries whose unset V2 fields are null.
  if (fields.successMetrics !== undefined && fields.successMetrics !== null) {
    out.successMetrics = validateGoalMetrics(
      fields.successMetrics, `${label}.successMetrics`);
  }
  if (fields.guardrails !== undefined && fields.guardrails !== null) {
    out.guardrails = validateGuardrails(
      fields.guardrails, `${label}.guardrails`);
  }
  if (fields.priority !== undefined && fields.priority !== null) {
    if (!GOAL_PRIORITIES.has(fields.priority)) {
      throw err('INVALID_VALUE',
        `${label}.priority must be p0|p1|p2|p3`);
    }
    out.priority = fields.priority;
  }
  if (fields.deadline !== undefined && fields.deadline !== null) {
    const d = fields.deadline;
    if (typeof d !== 'string'
        || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?)?$/.test(d)
        || !Number.isFinite(Date.parse(d))) {
      throw err('INVALID_VALUE',
        `${label}.deadline must be an ISO date (YYYY-MM-DD[THH:mm])`);
    }
    out.deadline = d;
  }
  if (fields.modality !== undefined && fields.modality !== null) {
    if (!GOAL_MODALITIES.has(fields.modality)) {
      throw err('INVALID_VALUE',
        `${label}.modality must be milestone|continuous`);
    }
    out.modality = fields.modality;
  }
  if (fields.parentGoalId !== undefined) {
    if (fields.parentGoalId !== null && !isUUID(fields.parentGoalId)) {
      throw err('INVALID_ID',
        `${label}.parentGoalId must be a goal UUID or null`);
    }
    out.parentGoalId = fields.parentGoalId;
  }
  if (fields.linkedPlanKeys !== undefined && fields.linkedPlanKeys !== null) {
    if (!Array.isArray(fields.linkedPlanKeys)
        || !fields.linkedPlanKeys.every(
          (k) => typeof k === 'string' && GOAL_PLAN_KEY_RE.test(k))) {
      throw err('INVALID_VALUE',
        `${label}.linkedPlanKeys must be an array of plan slugs`);
    }
    out.linkedPlanKeys = [...new Set(fields.linkedPlanKeys)];
  }
  if (fields.notes !== undefined) {
    if (fields.notes !== null && typeof fields.notes !== 'string') {
      throw err('INVALID_VALUE', `${label}.notes must be a string or null`);
    }
    out.notes = fields.notes;
  }
  return out;
}

function memoryDirAbs(ctx) {
  return resolveInside(ctx.projectRoot, ctx.config.paths.memory, 'paths.memory');
}

function logPath(ctx, name) {
  if (!LOG_NAMES.has(name)) {
    throw err('INVALID_ARGS', `unknown memory log '${String(name)}'`);
  }
  return path.join(memoryDirAbs(ctx), `${name}.jsonl`);
}

function validateEntryFields(entry, allowed, label) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const k of Object.keys(entry)) {
    if (!allowed.has(k)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${k}'`);
    }
  }
}

// Rotation thresholds are derived from the mechanics of this store, not
// copied from the legacy markdown rotation script:
// - bytes: the existing operation-limits document cap (backwards compatible);
// - lines: MAX_TAIL, because 1000 is the largest window any reader can
//   consume — a larger active segment would be partially invisible by
//   construction;
// - session TTL: operation-limits.budgetDefaults.maxDurationMinutes, the
//   only authored wall-clock budget for a work session. For episodic JSONL
//   memory it marks an inactivity boundary: the first append after that
//   gap starts a fresh archived segment. A null budget disables this trigger
//   instead of inventing a replacement lifetime.
/**
 * @param {any} [limits]
 * @param {{choice?: string|null, limits?: {maxDocumentBytes?: number, maxActiveLines?: number, sessionTtlMinutes?: number|null}}} [options]
 */
export function memoryRotationThresholds(limits = loadLimits(),
    { choice = null, limits: overrides = {} } = {}) {
  const minutes = limits.budgetDefaults?.maxDurationMinutes;
  const maxDocumentBytes = overrides.maxDocumentBytes
    ?? limits.maxDocumentBytes;
  const maxActiveLines = overrides.maxActiveLines ?? MAX_TAIL;
  const explicitTtl = Object.hasOwn(overrides, 'sessionTtlMinutes');
  let sessionTtlMs;
  if (explicitTtl) {
    sessionTtlMs = Number.isSafeInteger(overrides.sessionTtlMinutes)
      && overrides.sessionTtlMinutes > 0
      ? overrides.sessionTtlMinutes * 60 * 1000 : null;
  } else {
    sessionTtlMs = choice === 'retention-bands' ? null
      : (Number.isSafeInteger(minutes) && minutes > 0
        ? minutes * 60 * 1000 : null);
  }
  return {
    maxDocumentBytes,
    maxActiveLines,
    sessionTtlMs,
    basis: {
      maxDocumentBytes: overrides.maxDocumentBytes !== undefined
        ? 'policy/personal.json limits.memoryRotation.maxDocumentBytes'
        : 'operation-limits.maxDocumentBytes',
      maxActiveLines: overrides.maxActiveLines !== undefined
        ? 'policy/personal.json limits.memoryRotation.maxActiveLines'
        : 'worklog.MAX_TAIL read window',
      sessionTtlMs: explicitTtl
        ? 'policy/personal.json limits.memoryRotation.sessionTtlMinutes'
        : (choice === 'retention-bands'
          ? 'policy/personal.json memoryRotation=retention-bands (no inactivity trigger)'
          : 'operation-limits.budgetDefaults.maxDurationMinutes'),
    },
  };
}

export function appendWorklog(ctx, name, fields) {
  let entry;
  if (name === 'lessons') {
    validateEntryFields(fields,
      new Set(['topic', 'text', 'ref', 'taskId']), 'lesson');
    if (typeof fields.text !== 'string' || fields.text.trim() === '') {
      throw err('INVALID_VALUE', 'lesson.text must be a non-empty string');
    }
    entry = {
      topic: fields.topic ?? null,
      text: fields.text,
      ref: fields.ref ?? null,
      taskId: fields.taskId === undefined ? null : fields.taskId,
    };
  } else if (name === 'outcomes') {
    validateEntryFields(fields,
      new Set(['taskId', 'outcome', 'skills']), 'outcome');
    if (!isUUID(fields.taskId)) {
      throw err('INVALID_ID', 'outcome.taskId must be a task UUID');
    }
    if (!['ok', 'fail'].includes(fields.outcome)) {
      throw err('INVALID_VALUE', "outcome.outcome must be 'ok' or 'fail'");
    }
    if (!Array.isArray(fields.skills)
        || !fields.skills.every((s) => typeof s === 'string' && s.trim())) {
      throw err('INVALID_VALUE', 'outcome.skills must be an array of strings');
    }
    entry = { taskId: fields.taskId, outcome: fields.outcome, skills: fields.skills };
  } else if (name === 'progress') {
    validateEntryFields(fields,
      new Set(['taskId', 'title', 'result', 'outcome', 'verifyRuns', 'summary',
        'domain', 'ref', 'kind', 'files', 'author', 'linked']),
      'progress');
    if (!isUUID(fields.taskId)) {
      throw err('INVALID_ID', 'progress.taskId must be a task UUID');
    }
    if (typeof fields.title !== 'string' || fields.title.trim() === '') {
      throw err('INVALID_VALUE', 'progress.title must be a non-empty string');
    }
    if (fields.outcome !== undefined
        && fields.outcome !== 'ok' && fields.outcome !== 'fail') {
      throw err('INVALID_VALUE', "progress.outcome must be 'ok' or 'fail'");
    }
    if (fields.verifyRuns !== undefined
        && (!Array.isArray(fields.verifyRuns)
          || !fields.verifyRuns.every(isUUID)
          || new Set(fields.verifyRuns).size !== fields.verifyRuns.length)) {
      throw err('INVALID_ID',
        'progress.verifyRuns must be unique verify-run UUIDs');
    }
    if (fields.files !== undefined
        && (!Array.isArray(fields.files)
          || !fields.files.every((f) => typeof f === 'string' && f !== ''))) {
      throw err('INVALID_VALUE', 'progress.files must be strings');
    }
    entry = {
      taskId: fields.taskId,
      title: fields.title,
      result: fields.result ?? null,
      // Legacy entries predate the minimum measurement frame: the fields
      // stay absent instead of normalizing to null on new appends.
      ...(fields.outcome !== undefined ? { outcome: fields.outcome } : {}),
      ...(fields.verifyRuns !== undefined
        ? { verifyRuns: fields.verifyRuns } : {}),
      summary: fields.summary ?? null,
      domain: fields.domain ?? null,
      ref: fields.ref ?? null,
      kind: fields.kind ?? null,
      files: fields.files ?? null,
      author: fields.author ?? null,
      linked: fields.linked ?? null,
    };
  } else if (name === 'activity') {
    // Retroactive activity evidence — a commit, an ad-hoc action — that
    // is bookkeeping, NOT a work item. taskId is nullable: unlinkable
    // activity is still recorded (evidence beats linkage), never forced
    // through task lifecycle gates it cannot honestly satisfy.
    validateEntryFields(fields,
      new Set(['taskId', 'title', 'summary', 'domain', 'ref',
        'kind', 'files', 'author', 'linked']),
      'activity');
    if (fields.taskId !== undefined && fields.taskId !== null
        && !isUUID(fields.taskId)) {
      throw err('INVALID_ID',
        'activity.taskId must be a task UUID or null');
    }
    if (typeof fields.title !== 'string' || fields.title.trim() === '') {
      throw err('INVALID_VALUE', 'activity.title must be a non-empty string');
    }
    if (fields.files !== undefined
        && (!Array.isArray(fields.files)
          || !fields.files.every((f) => typeof f === 'string' && f !== ''))) {
      throw err('INVALID_VALUE', 'activity.files must be strings');
    }
    entry = {
      taskId: fields.taskId ?? null,
      title: fields.title,
      summary: fields.summary ?? null,
      domain: fields.domain ?? null,
      ref: fields.ref ?? null,
      kind: fields.kind ?? null,
      files: fields.files ?? null,
      author: fields.author ?? null,
      linked: fields.linked ?? null,
    };
  } else if (name === 'error-signatures') {
    // Persisted failure-signature index (286): one cumulative record per
    // signature, latest per signature wins on read (like goals). The
    // closed record shape is owned by error-signature.mjs so the stored
    // index and the pure merge helpers never drift apart.
    validateEntryFields(fields,
      new Set(SIGNATURE_RECORD_KEYS), 'error-signature record');
    entry = validateSignatureRecord(fields, 'error-signature record');
  } else if (name === 'ecc-memory') {
    // Imported ECC vault records only (608): the stored shape carries its
    // provenance and a content digest that is re-verified here, so a
    // hand-written entry cannot claim content it does not hold.
    entry = validateEccMemoryEntry(fields);
  } else if (name === LEARNING_LOG) {
    // Continuous-learning ledger (610): a declared lifecycle record, never
    // an authenticated statement. `at` is stamped by this append below.
    entry = validateLearningEntry(fields,
      { label: 'learning', allowAt: false });
  } else if (name === LEARNING_GATE_LOG) {
    // Persisted learning automation level (610 fix): the declared gate
    // record the promotion path reads. `at` is stamped by this append.
    entry = validateLearningGateEntry(fields,
      { label: 'learning gate', allowAt: false });
  } else if (name === 'goals') {
    validateEntryFields(fields,
      new Set(['id', 'title', 'description', 'status', 'horizon', 'metrics',
        ...GOAL_V2_KEYS]),
      'goal');
    if (!isUUID(fields.id)) {
      throw err('INVALID_ID', 'goal.id must be a UUID');
    }
    if (typeof fields.title !== 'string' || fields.title.trim() === '') {
      throw err('INVALID_VALUE', 'goal.title must be a non-empty string');
    }
    if (fields.status !== undefined && !GOAL_STATUSES.has(fields.status)) {
      throw err('INVALID_VALUE',
        'goal.status must be open|proposed|active|at-risk|verifying|achieved|stalled|abandoned|dropped');
    }
    const v2 = validateGoalV2Fields(fields, 'goal');
    entry = {
      id: fields.id,
      title: fields.title,
      description: fields.description ?? null,
      status: fields.status ?? 'open',
      horizon: fields.horizon ?? null,
      metrics: fields.metrics ?? null,
      successMetrics: v2.successMetrics ?? null,
      guardrails: v2.guardrails ?? null,
      priority: v2.priority ?? null,
      deadline: v2.deadline ?? null,
      modality: v2.modality ?? null,
      parentGoalId: v2.parentGoalId ?? null,
      linkedPlanKeys: v2.linkedPlanKeys ?? null,
      notes: v2.notes ?? null,
    };
  }
  const record = { at: new Date().toISOString(), ...entry };
  const line = JSON.stringify(record) + '\n';
  if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
    throw err('INVALID_VALUE', `${name} entry exceeds ${MAX_LINE_BYTES} bytes`);
  }
  const file = logPath(ctx, name);
  mkdirpSync(path.dirname(file));
  rotateIfNeeded(ctx, file, name);
  fs.appendFileSync(file, line, 'utf8');
  return record;
}

// Inspect the active JSONL segment just enough to evaluate the rotation
// triggers. The byte trigger never needs a full scan, but the scan is still
// bounded to the document cap plus one maximum line: larger foreign files
// rotate on size anyway and must not impose unbounded append cost.
function inspectJsonlSegment(file, maxBytes) {
  const limited = readFileLimited(file, maxBytes);
  if (limited.exceeded) {
    return { lineCount: Number.POSITIVE_INFINITY, newestAt: null };
  }
  const bytes = limited.content;
  let lineCount = 0;
  let start = 0;
  let lastLine = null;
  for (;;) {
    const nl = bytes.indexOf(0x0a, start);
    if (nl === -1) break;
    if (nl > start) lastLine = bytes.subarray(start, nl);
    lineCount += 1;
    start = nl + 1;
  }
  if (start < bytes.length) {
    lineCount += 1;
    lastLine = bytes.subarray(start);
  }
  let newestAt = null;
  if (lastLine !== null && lastLine.length <= MAX_LINE_BYTES) {
    try {
      const parsed = JSON.parse(lastLine.toString('utf8'));
      if (typeof parsed?.at === 'string' && Number.isFinite(Date.parse(parsed.at))) {
        newestAt = parsed.at;
      }
    } catch { /* foreign/malformed lines simply carry no timestamp signal */ }
  }
  return { lineCount, newestAt };
}

// The active segment is rotated, whole and immutable, into
// <memory>/archive/. Size rotation is the pre-existing hard bound; line
// and session-TTL rotation are finer triggers for episodic logs so the
// active segment remains inside the window readers can actually consume.
// Archived segments are evidence and are never deleted. Rotation is
// best-effort: another process holding the file open (Windows rename
// semantics) defers it rather than failing the append.
function rotateIfNeeded(ctx, file, name) {
  const policy = loadPersonalPolicy(ctx);
  if (policy.memoryRotation === 'keep-all') return;
  const st = lstatOrNull(file);
  if (!st || !st.isFile()) return;
  const thresholds = memoryRotationThresholds(loadLimits(), {
    choice: policy.memoryRotation ?? null,
    limits: policy.limits?.memoryRotation ?? {},
  });
  const reasons = [];
  if (st.size > thresholds.maxDocumentBytes) reasons.push('maxDocumentBytes');
  if (EPISODIC_LOGS.has(name)) {
    const scan = inspectJsonlSegment(
      file, thresholds.maxDocumentBytes + MAX_LINE_BYTES);
    // appendWorklog rotates BEFORE writing. At MAX_TAIL - 1 lines the new
    // entry still fits the maximum reader window exactly; at MAX_TAIL the
    // append would make the oldest line invisible, so the boundary is >=.
    if (scan.lineCount >= thresholds.maxActiveLines) reasons.push('maxActiveLines');
    if (thresholds.sessionTtlMs !== null && scan.newestAt !== null) {
      const ageMs = Date.now() - Date.parse(scan.newestAt);
      if (ageMs >= thresholds.sessionTtlMs) reasons.push('sessionTtl');
    }
  }
  if (reasons.length === 0) return;
  const archiveDir = path.join(memoryDirAbs(ctx), 'archive');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(archiveDir,
    `${name}-${stamp}-${crypto.randomBytes(3).toString('hex')}.jsonl`);
  try {
    mkdirpSync(archiveDir);
    renameSyncWithRetry(file, dest);
  } catch { /* deferred — the append below still succeeds */ }
}

// Append-only logs outgrow the document cap eventually; session start
// must never break on them. Oversized logs are read from the tail: the
// newest bounded window is what callers consume anyway.
function readTailWindow(file, capBytes, label) {
  const fd = fs.openSync(file, 'r');
  try {
    const st = fs.fstatSync(fd);
    const size = Number(st.size);
    const take = Math.min(size, capBytes);
    const buf = Buffer.alloc(take);
    let off = 0;
    while (off < take) {
      const n = fs.readSync(fd, buf, off, take - off, size - take + off);
      if (n <= 0) break;
      off += n;
    }
    let start = 0;
    if (size > take) {
      // Drop the leading partial line at the BYTE level — its head lives
      // before the window and may cut a multi-byte UTF-8 sequence.
      const nl = buf.indexOf(0x0a);
      start = nl === -1 ? off : nl + 1;
    }
    return decodeUtf8Strict(buf.subarray(start, off), 'MALFORMED', label);
  } finally {
    fs.closeSync(fd);
  }
}

function readSegmentLines(file, window, cap, label) {
  const st = lstatOrNull(file);
  if (!st) return { lines: [], truncated: false, missing: true };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', `${label} is not a real file`);
  }
  let text;
  let truncated = false;
  try {
    if (Number(st.size) > window) {
      text = readTailWindow(file, window, label);
      truncated = true;
    } else {
      // size <= window <= cap at lstat time. A concurrent append can
      // still grow the segment past cap before readFileLimited
      // snapshots it; that reports exceeded with null content, which
      // must degrade to an empty truncated segment below — decoding
      // the null would throw a raw TypeError out of whole-log readers.
      const limited = readFileLimited(file, cap);
      if (limited.exceeded) {
        return { lines: [], truncated: true, missing: false };
      }
      text = decodeUtf8Strict(limited.content, 'MALFORMED', label);
    }
  } catch (e) {
    // The segment vanished between the lstat above and the open
    // (rotation rename by a peer writer): report it missing through
    // the same channel as an absent lstat, never as a raw ENOENT.
    if (e && e.code === 'ENOENT') {
      return { lines: [], truncated: false, missing: true };
    }
    throw e;
  }
  return {
    lines: text.split('\n').filter((l) => l.trim() !== ''),
    truncated,
    missing: false,
  };
}

// Archive filenames embed the rotation instant in fixed-width ISO order.
// Reverse lexical order is therefore newest-first; the random suffix only
// breaks same-millisecond ties deterministically.
function archiveSegmentFiles(ctx, name) {
  const archiveDir = path.join(memoryDirAbs(ctx), 'archive');
  const st = lstatOrNull(archiveDir);
  if (!st) return { files: [], truncated: false };
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'memory archive is not a real directory');
  }
  // Task 326: the traversal bound counts segments OF THIS LOG, not total
  // archive-dir entries. Bounding by total entries let other logs' rotated
  // segments starve the listing and seed truncated:true for a window that
  // was in fact completely listed. The scan streams dirents (metadata
  // only, no content reads); the expensive bound — at most MAX_TAIL
  // segments of this log, each read within its segment window — is
  // preserved, with one matching peek beyond the cap flagging truncated
  // exactly like readDirBounded's extra-entry peek.
  const prefix = `${name}-`;
  const files = [];
  let truncated = false;
  const dir = fs.opendirSync(archiveDir);
  try {
    for (;;) {
      const entry = dir.readSync();
      if (entry === null) break;
      if (!entry.name.startsWith(prefix) || !entry.name.endsWith('.jsonl')) {
        continue;
      }
      if (files.length >= MAX_TAIL) {
        truncated = true; // one matching peek, never processed
        break;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) {
        throw err('INVALID_PATH',
          `${name} archive segment is not a real file: ${entry.name}`);
      }
      files.push(path.join(archiveDir, entry.name));
    }
  } finally {
    dir.closeSync();
  }
  files.sort((a, b) => path.basename(b).localeCompare(path.basename(a)));
  return { files, truncated };
}

// Bounded tail reader. By default it preserves the historical active-only
// contract. With archives:true it continues backwards through rotated
// immutable segments until the same bounded tail is full, so rotation does
// not amputate recent evidence merely because a segment boundary was hit.
export function readWorklog(ctx, name, { tail = 50, archives = false } = {}) {
  // R-07: validate the window before any arithmetic/slice. NaN, strings,
  // fractions and negatives used to slip through Math.min/Math.max and
  // bypass MAX_TAIL (slice(-NaN) === slice(0)).
  if (typeof tail !== 'number'
      || !(tail === Infinity
        || (Number.isSafeInteger(tail) && tail >= 0))) {
    throw err('INVALID_VALUE',
      'tail must be a non-negative safe integer or Infinity');
  }
  const file = logPath(ctx, name);
  const active = lstatOrNull(file);
  const archiveInfo = archives
    ? archiveSegmentFiles(ctx, name) : { files: [], truncated: false };
  const archiveFiles = archiveInfo.files;
  const out = {
    entries: [], malformed: [], truncated: archiveInfo.truncated,
    // Effective window size (Infinity for whole-log reads); present even on
    // the early returns so API layers can always echo it (BC-VI-008).
    tail: tail === Infinity ? Infinity : Math.min(tail, MAX_TAIL),
  };
  if (!active && archiveFiles.length === 0) return out;
  if (active && (active.isSymbolicLink() || !active.isFile())) {
    throw err('INVALID_PATH', `${name} log is not a real file`);
  }
  // `tail: Infinity` is the whole-segment contract: logs whose correctness
  // depends on older records (goals) must not be amputated by MAX_TAIL; the
  // byte window still bounds the read.
  const take = tail === Infinity ? Infinity : Math.min(tail, MAX_TAIL);
  out.tail = take;
  if (take === 0) return out; // nothing is parsed — skip the read entirely
  const cap = loadLimits().maxDocumentBytes;
  // Bounded read: only the newest `take` lines are parsed and appendWorklog
  // caps each line at MAX_LINE_BYTES, so need*(MAX_LINE_BYTES+1) bytes of
  // tail provably cover the lines still missing from each segment.
  // `truncated` means "the returned window may not be the whole log": the
  // byte window cut a segment, the archive listing was bounded, OR older
  // lines fell outside the finite tail (see droppedOlder below). A
  // foreign-written log with lines longer than MAX_LINE_BYTES may surface
  // fewer than `take` entries, same degradation class as the over-cap path.
  const segments = [
    ...(active ? [{ file, label: `${name} log` }] : []),
    ...archiveFiles.map((f) => ({ file: f, label: `${name} archive segment` })),
  ];
  const chunks = [];
  let covered = 0;
  // Window honesty (BC-VI-008): a finite tail that drops older lines must
  // say so. `truncated` previously only flagged byte-window/archive
  // degradation, so a 500-line log read with tail=200 silently presented
  // the newest 200 as the whole log. Dropped older lines — within a
  // segment (`read.lines` longer than what was taken) or in segments the
  // loop never reached because the tail filled up — now also flag it.
  // tail:Infinity never drops by count, so whole-log callers (goals) are
  // unaffected.
  let droppedOlder = false;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (covered >= take) {
      // BC-VI-008 residual (464): size-check the unexamined segments
      // before claiming dropped older entries. An empty (zero-byte)
      // regular segment holds nothing to drop, so it must not flag
      // truncated; any segment with bytes — or not provably a regular
      // file — still flags, fail-closed. A whitespace-only segment
      // (size > 0, no lines) still flags: proving it empty would need
      // the read this break exists to skip.
      droppedOlder = segments.slice(i).some((seg) => {
        try {
          const st = lstatOrNull(seg.file);
          return st !== null && (st.size > 0 || !st.isFile());
        } catch { return true; }
      });
      break;
    }
    const need = take - covered;
    // Whole-segment contract (tail: Infinity): read each segment fully.
    // The whole-read bound is the FIXED window cap + MAX_LINE_BYTES: a
    // segment produced by rotateIfNeeded is at most cap + one maximum
    // line (rotation runs before the crossing append). The window must
    // not be tied to a stat taken here — a concurrent append between
    // that stat and the bounded read would push the segment past the
    // stale cap and surface as a decode of null content. The bound is
    // soft, though: rotation is deferred while a peer holds the file
    // open (Windows rename semantics) and concurrent appenders that
    // already passed the rotation check can still exceed it. Exceeding
    // it degrades to truncated:true (see readSegmentLines), which goals
    // callers surface as GOAL_LOG_TRUNCATED — the desired fail-closed
    // consequence, never a TypeError or a silently incomplete listing.
    // Aggregate bound for tail:Infinity + archives (326): the segment
    // count itself is capped upstream — archiveSegmentFiles collects at
    // most MAX_TAIL segments of this log and flags truncated beyond
    // that — so total text read is at most MAX_TAIL segment windows.
    // Whole-log callers fail closed on truncated instead of traversing
    // an unbounded archive chain.
    let window = Math.min(cap, need * (MAX_LINE_BYTES + 1));
    let segCap = cap;
    if (take === Infinity) {
      segCap = cap + MAX_LINE_BYTES;
      window = segCap;
    }
    const read = readSegmentLines(
      segment.file, window, segCap, segment.label);
    if (read.truncated) out.truncated = true;
    // A segment that disappeared between listing and reading (missing)
    // was expected to hold entries in either window: whole-log reads
    // never saw older records it may have held, and a finite tail
    // silently shifts to older entries in its place. Both degrade to
    // truncated, exactly like a byte-window cut (326; Infinity since 332).
    if (read.missing) out.truncated = true;
    const selected = read.lines.slice(-need);
    if (read.lines.length > selected.length) droppedOlder = true;
    chunks.unshift(selected);
    covered += selected.length;
  }
  if (droppedOlder) out.truncated = true;
  const slice = chunks.flat().slice(-take);
  for (const l of slice) {
    try {
      out.entries.push(JSON.parse(l));
    } catch {
      out.malformed.push({ line: l.slice(0, 120) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Goals — the meta/objective layer tasks link to via task.goalIds.
// Implemented over the goals.jsonl log: latest entry per id wins.
// ---------------------------------------------------------------------------

// `truncated` reports that older goal entries may exist beyond the read
// window. Goals read the WHOLE log — active segment plus every rotated
// archive segment (tail: Infinity, archives: true) — because the log is
// latest-entry-per-id and correctness depends on older records staying
// visible across rotation. Truncated now means only: a segment exceeded
// the byte window, a listed segment disappeared before it could be read,
// or the archive listing itself was bounded. Callers that
// need the WHOLE log to answer (existence checks) must fail closed on it,
// never read absence as non-existence.
//
// Each returned goal carries a derived `revision`: the number of stored
// entries for its id minus one (0 at creation, +1 per re-append). Goals
// have no persisted revision field, and the append-only log is exactly
// what the update CAS compares against under the store lock. It is added
// on read only and never written back into goals.jsonl.
export function listGoals(ctx) {
  const { entries, malformed, truncated, tail } =
    readWorklog(ctx, 'goals', { tail: Infinity, archives: true });
  const byId = new Map();
  const revisions = new Map();
  for (const e of entries) {
    if (e && isUUID(e.id)) {
      const key = e.id.toLowerCase();
      byId.set(key, e);
      revisions.set(key, (revisions.get(key) ?? 0) + 1);
    }
  }
  return {
    goals: [...byId.entries()].map(([key, goal]) => ({
      ...goal, revision: revisions.get(key) - 1,
    })),
    malformed,
    truncated,
    // Effective window actually read (Infinity for the whole log):
    // echoing the legacy finite MAX_TAIL left a residual count callers
    // could announce as a bound that no longer applies (task 326).
    tail,
  };
}

// Referential-existence collector for goal links (task 289): the mirror
// of collectTaskReferenceIssues for the goals log. parentGoalId is
// existence-checked at createGoal time, but a stored entry can still name
// a parent or a plan that does not exist (hand-edited log, plan deleted
// after the link) — and linkedPlanKeys were format-checked only. This
// pure collector reports those defects without touching the log or the
// read path. Collect mode: dangling data is an issue entry, never a
// throw; only a malformed collector argument throws (INVALID_ARGS).
//   goalIds   goal ids that exist; defaults to the ids in `goals`
//   planKeys  plan keys that exist; existence skipped when omitted
// Format checks (UUID/slug shape) always apply; id comparison folds case.
/**
 * @param {any[]} goals
 * @param {{goalIds?: Iterable<string>, planKeys?: Iterable<string>}} [options]
 */
export function collectGoalReferenceIssues(goals,
    { goalIds, planKeys } = {}) {
  if (!Array.isArray(goals)) {
    throw err('INVALID_ARGS',
      'collectGoalReferenceIssues requires an array of goal records');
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
  const planKeySet = (() => {
    if (planKeys === undefined) return null;
    if (planKeys === null || typeof planKeys === 'string'
        || typeof planKeys[Symbol.iterator] !== 'function') {
      throw err('INVALID_ARGS',
        'planKeys must be an iterable of keys or omitted');
    }
    return new Set([...planKeys]);
  })();
  const goalSet = foldSet(goalIds, 'goalIds') ?? new Set(
    goals.filter((g) => g !== null && typeof g === 'object'
      && typeof g.id === 'string').map((g) => g.id.toLowerCase()));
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
  for (const g of goals) {
    if (g === null || typeof g !== 'object' || Array.isArray(g)) continue;
    const base = { goalId: valueOf(g.id) };
    const ownFold = typeof g.id === 'string' ? g.id.toLowerCase() : null;
    const parent = g.parentGoalId;
    if (parent !== null && parent !== undefined) {
      if (typeof parent === 'string' && ownFold !== null
          && parent.toLowerCase() === ownFold) {
        push({ ...base, field: 'parentGoalId', code: 'SELF_REFERENCE',
          value: parent });
      } else if (typeof parent !== 'string' || !isUUID(parent)) {
        push({ ...base, field: 'parentGoalId', code: 'INVALID_LINK_ID',
          value: valueOf(parent) });
      } else if (!goalSet.has(parent.toLowerCase())) {
        push({ ...base, field: 'parentGoalId',
          code: 'DANGLING_PARENT_GOAL', value: parent });
      }
    }
    const linked = g.linkedPlanKeys;
    if (linked !== null && linked !== undefined) {
      if (!Array.isArray(linked)) {
        push({ ...base, field: 'linkedPlanKeys', code: 'INVALID_LINK_ID',
          value: null });
      } else {
        for (const entry of linked) {
          if (typeof entry !== 'string' || !GOAL_PLAN_KEY_RE.test(entry)) {
            push({ ...base, field: 'linkedPlanKeys',
              code: 'INVALID_LINK_ID', value: valueOf(entry) });
          } else if (planKeySet !== null && !planKeySet.has(entry)) {
            push({ ...base, field: 'linkedPlanKeys',
              code: 'DANGLING_LINKED_PLAN', value: entry });
          }
        }
      }
    }
  }
  issues.sort((a, b) => {
    for (const k of ['goalId', 'field', 'code', 'value']) {
      const av = a[k] ?? '';
      const bv = b[k] ?? '';
      if (av < bv) return -1;
      if (av > bv) return 1;
    }
    return 0;
  });
  return issues;
}

// Resolving a goal id against a truncated window would answer INVALID_ID
// for a goal that exists, and would let a dangling parentGoalId through:
// fail closed with an explicit store error instead.
function completeGoalsWindow(ctx, action) {
  const listed = listGoals(ctx);
  if (listed.truncated) {
    throw err('GOAL_LOG_TRUNCATED',
      `goals log exceeds the readable window; ${action} cannot resolve `
      + 'goal ids — compact the goals log below the byte window and retry');
  }
  return listed;
}

export function createGoal(ctx, input) {
  validateEntryFields(input,
    new Set(['title', 'description', 'horizon', 'metrics', 'status',
      ...GOAL_V2_KEYS]),
    'goal input');
  if (typeof input.title !== 'string' || input.title.trim() === '') {
    throw err('INVALID_VALUE', 'goal.title must be a non-empty string');
  }
  // A declared parent must exist — a dangling hierarchy is broken data,
  // not a forward reference (the log is append-only, order matters).
  if (input.parentGoalId !== undefined && input.parentGoalId !== null) {
    const parent = completeGoalsWindow(ctx, 'goal create').goals.find(
      (g) => g.id.toLowerCase() === String(input.parentGoalId).toLowerCase());
    if (!parent) {
      throw err('INVALID_ID',
        `goal.parentGoalId '${input.parentGoalId}' not found`);
    }
  }
  const record = appendWorklog(ctx, 'goals', {
    id: crypto.randomUUID(),
    title: input.title,
    description: input.description ?? null,
    horizon: input.horizon ?? null,
    metrics: input.metrics ?? null,
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...Object.fromEntries(
      [...GOAL_V2_KEYS].filter((k) => input[k] !== undefined)
        .map((k) => [k, input[k]])),
  });
  return record;
}

// Status change for an existing goal: the log is append-only, so a
// transition re-appends the current entry with the new status (latest
// entry per id wins on read). Goal entries carry no revision a
// caller-visible CAS token could bind to, so the read-modify-append is
// serialized under the store lock instead — the check and the append
// can no longer interleave with another transitionGoal writer.
export function transitionGoal(ctx, id, status) {
  if (!isUUID(id)) {
    throw err('INVALID_ID', 'goal id must be a UUID');
  }
  if (!GOAL_STATUSES.has(status)) {
    throw err('INVALID_VALUE',
      'goal status must be open|proposed|active|at-risk|verifying|achieved|stalled|abandoned|dropped');
  }
  const file = logPath(ctx, 'goals');
  mkdirpSync(path.dirname(file));
  const lock = acquireVerifiedLock(`${file}.lock`, 'GOAL_LOCKED',
    'goals log is locked by another live operation');
  let result;
  let failure;
  try {
    const { goals } = completeGoalsWindow(ctx, 'goal transition');
    const current = goals.find(
      (g) => g.id.toLowerCase() === id.toLowerCase());
    if (!current) {
      throw err('INVALID_ID', `goal ${id} not found`);
    }
    result = appendWorklog(ctx, 'goals', {
      id: current.id,
      title: current.title,
      description: current.description,
      status,
      horizon: current.horizon,
      metrics: current.metrics,
      successMetrics: current.successMetrics,
      guardrails: current.guardrails,
      priority: current.priority,
      deadline: current.deadline,
      modality: current.modality,
      parentGoalId: current.parentGoalId,
      linkedPlanKeys: current.linkedPlanKeys,
      notes: current.notes,
    });
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e; // a domain failure is never masked
    }
  }
  if (failure) throw failure;
  return result;
}

// Measurement update for an existing goal: only metrics, successMetrics and
// guardrails move; every other stored field is copied verbatim into the new
// entry, so a patch can never rewrite identity, title or lifecycle state.
// The CAS token is the derived revision from listGoals (entry count - 1):
// the caller passes the revision it read, and the compare happens under the
// same store lock as the append, so a concurrent transition/update turns a
// stale write into REVISION_MISMATCH instead of a lost update.
/**
 * @param {any} ctx
 * @param {string} id
 * @param {{revision?: number, patch?: any}} [options]
 */
export function updateGoal(ctx, id, { revision, patch } = {}) {
  if (!isUUID(id)) {
    throw err('INVALID_ID', 'goal id must be a UUID');
  }
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw err('INVALID_ARGS',
      'goal update revision must be a non-negative safe integer');
  }
  const validated = validateGoalUpdatePatch(patch);
  const file = logPath(ctx, 'goals');
  mkdirpSync(path.dirname(file));
  const lock = acquireVerifiedLock(`${file}.lock`, 'GOAL_LOCKED',
    'goals log is locked by another live operation');
  let result;
  let failure;
  try {
    const { goals } = completeGoalsWindow(ctx, 'goal update');
    const current = goals.find(
      (g) => g.id.toLowerCase() === id.toLowerCase());
    if (!current) {
      throw err('INVALID_ID', `goal ${id} not found`);
    }
    if (current.revision !== revision) {
      throw err('REVISION_MISMATCH',
        `expected revision ${revision} but stored ${current.revision}`);
    }
    result = {
      ...appendWorklog(ctx, 'goals', {
        id: current.id,
        title: current.title,
        description: current.description,
        status: current.status,
        horizon: current.horizon,
        metrics: 'metrics' in validated
          ? validated.metrics : current.metrics,
        successMetrics: 'successMetrics' in validated
          ? validated.successMetrics : current.successMetrics,
        guardrails: 'guardrails' in validated
          ? validated.guardrails : current.guardrails,
        priority: current.priority,
        deadline: current.deadline,
        modality: current.modality,
        parentGoalId: current.parentGoalId,
        linkedPlanKeys: current.linkedPlanKeys,
        notes: current.notes,
      }),
      revision: revision + 1,
    };
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e; // a domain failure is never masked
    }
  }
  if (failure) throw failure;
  return result;
}

// ---------------------------------------------------------------------------
// Persisted failure-signature index (286). Records are cumulative
// snapshots produced by error-signature.mjs merge helpers; appending a
// merged record supersedes the same signature's earlier snapshots. The
// log is episodic (it rotates like the other evidence logs) but readers
// use the whole-log contract — active segment plus every archive — so
// rotation never erases the baseline the way a bounded tail read does.
// ---------------------------------------------------------------------------

export function appendFailureSignatureIndex(ctx, records) {
  if (!Array.isArray(records)) {
    throw err('INVALID_ARGS',
      'failure signature index records must be an array');
  }
  const appended = [];
  for (const record of records) {
    appended.push(appendWorklog(ctx, 'error-signatures', record));
  }
  return appended;
}

export function readFailureSignatureIndex(ctx) {
  const { entries, malformed, truncated } = readWorklog(
    ctx, 'error-signatures', { tail: Infinity, archives: true });
  const bySig = new Map();
  let skipped = 0;
  for (const e of entries) {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
      skipped += 1;
      continue;
    }
    // Stored entries also carry the append `at`; pick only record fields
    // so the shared validator sees exactly the index shape.
    const candidate = {
      signature: e.signature, count: e.count, sample: e.sample,
      firstSeen: e.firstSeen, lastSeen: e.lastSeen,
    };
    let rec;
    try {
      rec = validateSignatureRecord(candidate, 'stored signature record');
    } catch {
      skipped += 1;
      continue;
    }
    bySig.set(rec.signature, rec); // latest snapshot per signature wins
  }
  const records = [...bySig.values()].sort((a, b) => (a.signature < b.signature
    ? -1 : a.signature > b.signature ? 1 : 0));
  return {
    records, entries: entries.length, skipped, malformed, truncated,
  };
}

// ---------------------------------------------------------------------------
// Metrics — derived aggregates, the tracer/eval-summary equivalent.
// ---------------------------------------------------------------------------

// Minimum measurement frame applied at CLOSE: one ok/fail outcome per closed
// task plus the journaled verify-run ids that back its verification evidence
// (verification schemaVersion 2 binds each check to a run; legacy v1 checks
// carry none, so the list is honest about being empty). ok requires every
// recorded check to pass AND an approving independent review; anything else
// is fail. Shared by the CLI and MCP CLOSE paths so the archive cannot drift.
export function closeProgressOutcome(task) {
  const checks = Array.isArray(task?.verification?.checks)
    ? task.verification.checks : [];
  const verifyRuns = [...new Set(checks
    .map((c) => c?.verifyRun?.runId)
    .filter((id) => typeof id === 'string'))];
  const passed = checks.length > 0 && checks.every((c) => c.status === 'pass');
  const approved = task?.review?.verdict === 'approve';
  return { outcome: passed && approved ? 'ok' : 'fail', verifyRuns };
}

// Per-skill outcome counts are the feedback-loop seam shared by taskMetrics
// and capability suggestion. They are derived from the append-only outcomes
// log on every read — never precomputed on write — and opt into archive
// segments so rotation does not erase the newest evidence window.
export function skillOutcomeStats(ctx, { tail = MAX_TAIL } = {}) {
  const { entries, malformed, truncated } = readWorklog(ctx, 'outcomes', {
    tail, archives: true,
  });
  const skillOutcomes = {};
  let skipped = 0;
  for (const e of entries) {
    if (e === null || typeof e !== 'object' || Array.isArray(e)
        || !['ok', 'fail'].includes(e.outcome)
        || !Array.isArray(e.skills)) {
      skipped += 1;
      continue;
    }
    for (const s of e.skills) {
      if (typeof s !== 'string' || s.trim() === '') {
        skipped += 1;
        continue;
      }
      const agg = skillOutcomes[s] ?? (skillOutcomes[s] = { ok: 0, fail: 0 });
      agg[e.outcome === 'ok' ? 'ok' : 'fail'] += 1;
    }
  }
  return {
    skillOutcomes,
    entries: entries.length,
    skipped,
    malformed,
    truncated,
  };
}

export function taskMetrics(ctx) {
  const { tasks, malformed } = listTasks(ctx);
  const byState = {};
  const byBacklog = {};
  const byType = {};
  const byPriority = {};
  const byDisposition = { active: 0, deferred: 0, icebox: 0, future: 0, discarded: 0, cancelled: 0 };
  const durations = [];
  let verifyPass = 0;
  let verifyTotal = 0;
  let firstTryPass = 0;
  let firstTryTotal = 0;
  for (const t of tasks) {
    byState[t.state] = (byState[t.state] ?? 0) + 1;
    const backlog = t.backlog ?? 'default';
    byBacklog[backlog] = (byBacklog[backlog] ?? 0) + 1;
    if (t.type) byType[t.type] = (byType[t.type] ?? 0) + 1;
    if (t.priority) byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1;
    byDisposition[t.disposition?.kind ?? 'active'] += 1;
    if (t.state === 'CLOSE') {
      const span = Date.parse(t.updatedAt) - Date.parse(t.createdAt);
      if (Number.isFinite(span) && span >= 0) durations.push(span);
    }
    const checks = t.verification?.checks;
    if (Array.isArray(checks) && checks.length) {
      verifyTotal += checks.length;
      verifyPass += checks.filter((c) => c.status === 'pass').length;
      firstTryTotal += 1;
      if (checks[0].status === 'pass') firstTryPass += 1;
    }
  }
  durations.sort((a, b) => a - b);
  const pct = (p) => durations.length
    ? durations[Math.min(durations.length - 1, Math.floor(durations.length * p))]
    : null;
  const { skillOutcomes: skillRates } = skillOutcomeStats(ctx);
  return {
    schemaVersion: 1,
    tasks: {
      total: tasks.length,
      byState,
      byBacklog,
      byType,
      byPriority,
      byDisposition,
    },
    verification: {
      checksTotal: verifyTotal,
      checksPassed: verifyPass,
      passRate: verifyTotal ? verifyPass / verifyTotal : null,
      firstTryTotal,
      firstTryPass,
      firstTryRate: firstTryTotal ? firstTryPass / firstTryTotal : null,
    },
    durationMs: { count: durations.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
    skillOutcomes: skillRates,
    malformed,
  };
}

// ---------------------------------------------------------------------------
// ECC memory import (task 608): the ECC Memory Vault is a foreign, unified
// store shared by several harnesses (Claude, Codex, Hermes, Cursor, OpenCode,
// ...). Its records enter Scopegrain ONLY as declared data appended to the
// `ecc-memory` log: validated by closed shape, screened for credential
// material, bounded, and never executed. Nothing auto-promotes: lessons,
// goals, rules and capture proposals keep reading their own logs, so an
// imported record stays a declared memory entry until an owner-run surface
// explicitly acts on it.
//
// The pinned ECC snapshot is not vendored in this checkout, so the accepted
// subset is a DECLARED contract (flat object, closed keys) rather than a
// claim about every ECC record: anything outside it fails closed, and a
// re-pin of the ECC source must re-check this contract. ECC scope is kept as
// declared metadata (project|team|user); it is never mapped onto Scopegrain
// areas, which come from the enrolled workspace alone. User-scope memory is
// refused unless the caller passes allowUserScope, mirroring ECC's own
// operator gate (ECC_MEMORY_ALLOW_USER_SCOPE).
// ---------------------------------------------------------------------------

export const ECC_MEMORY_LOG = 'ecc-memory';
export const ECC_MEMORY_SCHEMA = 1;
export const ECC_MEMORY_KINDS = Object.freeze(['memory', 'learning', 'decision']);
export const ECC_MEMORY_SCOPES = Object.freeze(['project', 'team', 'user']);
export const ECC_MEMORY_MAX_RECORDS = 200;
export const ECC_MEMORY_SOURCE_DEFAULT = Object.freeze({
  repository: 'affaan-m/ECC', ref: null,
});
const ECC_MEMORY_TEXT_MAX = 8 * 1024;
const ECC_MEMORY_TITLE_MAX = 200;
const ECC_MEMORY_TAG_MAX = 64;
const ECC_MEMORY_TAGS_MAX = 16;
// Opaque ECC id: a bounded token used only as a dedupe key and a label, never
// as a path segment, so no traversal shape can escape into the filesystem.
const ECC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ECC_HARNESS_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ECC_SOURCE_REPOSITORY_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ECC_SHA_RE = /^[0-9a-f]{40}$/;
const HASH64_RE = /^[0-9a-f]{64}$/;
const ECC_MEMORY_RECORD_KEYS = new Set([
  'schemaVersion', 'kind', 'id', 'scope', 'title', 'text', 'tags',
  'createdAt', 'harness',
]);
const ECC_MEMORY_ENTRY_KEYS = new Set([
  'schemaVersion', 'eccId', 'eccKind', 'scope', 'title', 'text', 'tags',
  'eccCreatedAt', 'harness', 'eccSource', 'contentSha256', 'at',
]);
const ECC_SOURCE_KEYS = new Set(['repository', 'ref']);
// Keys that name an executable, networked or installable ECC surface. They
// are rejected as a KIND error (never copied as memory), every other
// undeclared key as an unknown key. Classification is by declared field, never
// by text: memory prose may legitimately mention a command.
const ECC_EXECUTABLE_KEYS = new Set([
  'command', 'commands', 'args', 'argv', 'script', 'scripts', 'code', 'exec',
  'execute', 'hook', 'hooks', 'mcp', 'mcpServers', 'env', 'environment',
  'url', 'urls', 'install', 'installs', 'run', 'runs', 'shell', 'bin',
  'binary', 'payload', 'tools', 'toolCalls', 'permissions', 'settings',
]);
export const ECC_EXECUTABLE_SURFACE_KEYS = Object.freeze(
  [...ECC_EXECUTABLE_KEYS].sort());

// Plain JSON object with only declared, enumerable data properties: accessors,
// symbols, exotic prototypes and non-enumerables are rejected without ever
// being invoked (untrusted content must not run during validation).
export function assertEccDeclarativeKeys(value, allowed, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.getOwnPropertySymbols(value).length) {
    throw err('INVALID_VALUE', `${label} must be a plain JSON object`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw err('UNKNOWN_KEY', `${label} has invalid property '${key}'`);
    }
    if (allowed.has(key)) continue;
    if (ECC_EXECUTABLE_KEYS.has(key)) {
      throw err('INVALID_KIND',
        `${label}: executable surface '${key}' is never imported`);
    }
    throw err('UNKNOWN_KEY', `${label} received unknown key '${key}'`);
  }
  return value;
}

// Dense array of primitive values, read through descriptors: holes,
// accessors, extra properties and subclasses are rejected unread.
export function eccDeclarativeValues(value, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1) {
    throw err('INVALID_VALUE', `${label} must be a dense array`);
  }
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable
        || !Object.hasOwn(descriptor, 'value')) {
      throw err('INVALID_VALUE', `${label} must contain only values`);
    }
    out.push(descriptor.value);
  }
  return out;
}

const eccBoundedString = (value, max, label) => {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    throw err('INVALID_VALUE',
      `${label} must be a non-empty string of at most ${max} chars`);
  }
  return value;
};
const eccCanonicalTime = (value, label) => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))
      || new Date(Date.parse(value)).toISOString() !== value) {
    throw err('INVALID_VALUE',
      `${label} must be a canonical ISO-8601 UTC timestamp`);
  }
  return value;
};

function assertNoEccSecret(text, label) {
  const tag = secretPatternTag(text, 'ecc-memory');
  if (tag !== null) rejectSecretMaterial(tag, label);
}

// Closed record shape of one ECC vault note as the bridge accepts it.
// Returns an independent normalized clone; the caller's object is never kept.
export function validateEccMemoryRecord(value,
    { allowUserScope = false, label = 'ECC memory record' } = {}) {
  assertEccDeclarativeKeys(value, ECC_MEMORY_RECORD_KEYS, label);
  for (const key of ECC_MEMORY_RECORD_KEYS) {
    if (!Object.hasOwn(value, key) && !['tags', 'harness'].includes(key)) {
      throw err('INVALID_VALUE', `${label} is missing '${key}'`);
    }
  }
  if (value.schemaVersion !== ECC_MEMORY_SCHEMA) {
    throw err('INVALID_VALUE',
      `${label} schemaVersion must be ${ECC_MEMORY_SCHEMA}`);
  }
  if (!ECC_MEMORY_KINDS.includes(value.kind)) {
    throw err('INVALID_VALUE',
      `${label} kind must be one of ${ECC_MEMORY_KINDS.join(', ')}`);
  }
  if (typeof value.id !== 'string' || !ECC_ID_RE.test(value.id)) {
    throw err('INVALID_ID',
      `${label} id must be an opaque token of 1..128 [A-Za-z0-9._:-] chars`);
  }
  if (!ECC_MEMORY_SCOPES.includes(value.scope)) {
    throw err('INVALID_VALUE',
      `${label} scope must be one of ${ECC_MEMORY_SCOPES.join(', ')}`);
  }
  if (value.scope === 'user' && allowUserScope !== true) {
    throw err('SCOPE_DENIED',
      `${label}: user-scope memory requires explicit allowUserScope`);
  }
  const title = eccBoundedString(value.title, ECC_MEMORY_TITLE_MAX,
    `${label} title`);
  const text = eccBoundedString(value.text, ECC_MEMORY_TEXT_MAX,
    `${label} text`);
  const rawTags = value.tags === undefined ? [] : eccDeclarativeValues(
    value.tags, `${label} tags`);
  if (rawTags.length > ECC_MEMORY_TAGS_MAX) {
    throw err('INVALID_VALUE',
      `${label} tags must hold at most ${ECC_MEMORY_TAGS_MAX} entries`);
  }
  const tags = rawTags.map((tag, i) =>
    eccBoundedString(tag, ECC_MEMORY_TAG_MAX, `${label} tags[${i}]`));
  const createdAt = eccCanonicalTime(value.createdAt, `${label} createdAt`);
  let harness = null;
  if (value.harness !== undefined && value.harness !== null) {
    if (typeof value.harness !== 'string'
        || !ECC_HARNESS_RE.test(value.harness)) {
      throw err('INVALID_VALUE',
        `${label} harness must be a lowercase identity slug`);
    }
    harness = value.harness;
  }
  assertNoEccSecret([title, text, harness ?? '', ...tags].join('\n'), label);
  return {
    schemaVersion: ECC_MEMORY_SCHEMA, kind: value.kind, id: value.id,
    scope: value.scope, title, text, tags, createdAt, harness,
  };
}

// Canonical digest of a normalized record's substantive fields. It is the
// idempotence key half: the same ECC id with a different digest is a
// divergence, never a silent overwrite.
function eccRecordDigest(record) {
  return crypto.createHash('sha256').update(JSON.stringify([
    ECC_MEMORY_SCHEMA, record.id, record.kind, record.scope, record.title,
    record.text, record.tags, record.createdAt, record.harness,
  ]), 'utf8').digest('hex');
}

export function eccMemoryContentSha256(value) {
  return eccRecordDigest(
    validateEccMemoryRecord(value, { allowUserScope: true }));
}

function normalizeEccImportSource(source) {
  const value = source === undefined ? ECC_MEMORY_SOURCE_DEFAULT : source;
  assertEccDeclarativeKeys(value, ECC_SOURCE_KEYS, 'ECC import source');
  if (typeof value.repository !== 'string'
      || !ECC_SOURCE_REPOSITORY_RE.test(value.repository)) {
    throw err('INVALID_VALUE',
      'ECC import source repository must be <owner>/<name>');
  }
  const ref = value.ref === undefined ? null : value.ref;
  if (ref !== null && (typeof ref !== 'string' || !ECC_SHA_RE.test(ref))) {
    throw err('INVALID_VALUE',
      'ECC import source ref must be a 40-hex pinned sha or null');
  }
  return { repository: value.repository, ref };
}

function eccMemoryEntryOf(record, source) {
  return {
    schemaVersion: ECC_MEMORY_SCHEMA,
    eccId: record.id,
    eccKind: record.kind,
    scope: record.scope,
    title: record.title,
    text: record.text,
    tags: [...record.tags],
    eccCreatedAt: record.createdAt,
    harness: record.harness,
    eccSource: { repository: source.repository, ref: source.ref },
    contentSha256: eccRecordDigest(record),
  };
}

// Stored-entry validator: closed shape, provenance, and a digest that is
// recomputed from the entry's own fields, so a hand-written line cannot claim
// content it does not hold.
export function validateEccMemoryEntry(value,
    { label = 'ECC memory entry' } = {}) {
  assertEccDeclarativeKeys(value, ECC_MEMORY_ENTRY_KEYS, label);
  for (const key of ECC_MEMORY_ENTRY_KEYS) {
    if (key !== 'at' && !Object.hasOwn(value, key)) {
      throw err('INVALID_VALUE', `${label} is missing '${key}'`);
    }
  }
  if (value.at !== undefined) {
    eccCanonicalTime(value.at, `${label} at`);
  }
  if (value.schemaVersion !== ECC_MEMORY_SCHEMA) {
    throw err('INVALID_VALUE',
      `${label} schemaVersion must be ${ECC_MEMORY_SCHEMA}`);
  }
  const record = {
    schemaVersion: ECC_MEMORY_SCHEMA,
    kind: value.eccKind, id: value.eccId, scope: value.scope,
    title: value.title, text: value.text, tags: value.tags,
    createdAt: value.eccCreatedAt, harness: value.harness,
  };
  if (!ECC_MEMORY_KINDS.includes(record.kind)
      || !ECC_MEMORY_SCOPES.includes(record.scope)
      || typeof record.id !== 'string' || !ECC_ID_RE.test(record.id)
      || record.harness !== null && (typeof record.harness !== 'string'
        || !ECC_HARNESS_RE.test(record.harness))) {
    throw err('INVALID_VALUE', `${label} has invalid fields`);
  }
  eccBoundedString(record.title, ECC_MEMORY_TITLE_MAX, `${label} title`);
  eccBoundedString(record.text, ECC_MEMORY_TEXT_MAX, `${label} text`);
  const tags = eccDeclarativeValues(record.tags, `${label} tags`);
  if (tags.length > ECC_MEMORY_TAGS_MAX) {
    throw err('INVALID_VALUE', `${label} tags are out of bounds`);
  }
  for (const [i, tag] of tags.entries()) {
    eccBoundedString(tag, ECC_MEMORY_TAG_MAX, `${label} tags[${i}]`);
  }
  // Ingest screening applies to the stored shape too: `memory add --log
  // ecc-memory` must not become a side door for credential material.
  assertNoEccSecret([record.title, record.text, record.harness ?? '',
    ...tags].join('\n'), label);
  eccCanonicalTime(record.createdAt, `${label} eccCreatedAt`);
  const source = { repository: null, ref: null };
  assertEccDeclarativeKeys(value.eccSource, ECC_SOURCE_KEYS,
    `${label} eccSource`);
  if (!Object.hasOwn(value.eccSource, 'repository')
      || !Object.hasOwn(value.eccSource, 'ref')) {
    throw err('INVALID_VALUE', `${label} eccSource is incomplete`);
  }
  ({ repository: source.repository, ref: source.ref } = value.eccSource);
  normalizeEccImportSource(source);
  if (typeof value.contentSha256 !== 'string'
      || !HASH64_RE.test(value.contentSha256)) {
    throw err('INVALID_VALUE', `${label} contentSha256 must be a sha256`);
  }
  const expected = eccMemoryEntryOf({ ...record, tags },
    source).contentSha256;
  if (value.contentSha256 !== expected) {
    throw err('HASH_MISMATCH',
      `${label} contentSha256 does not match its content`);
  }
  return {
    schemaVersion: ECC_MEMORY_SCHEMA, eccId: record.id,
    eccKind: record.kind, scope: record.scope, title: record.title,
    text: record.text, tags: [...tags], eccCreatedAt: record.createdAt,
    harness: record.harness,
    eccSource: { repository: source.repository, ref: source.ref },
    contentSha256: value.contentSha256,
  };
}

// Idempotence plan over the whole readable log (active + archives). A
// truncated or unreadable store cannot prove absence, so it fails closed
// instead of importing a possible duplicate.
function planEccMemoryImport(ctx, entries) {
  const stored = readWorklog(ctx, ECC_MEMORY_LOG, {
    tail: Infinity, archives: true,
  });
  if (stored.truncated) {
    throw err('DOCUMENT_TOO_LARGE',
      'ECC memory log exceeds the readable window; idempotence cannot be '
      + 'proven');
  }
  if (stored.malformed.length > 0) {
    throw err('INVALID_STATE',
      'ECC memory log contains unreadable lines; idempotence cannot be proven');
  }
  const seen = new Map();
  for (const entry of stored.entries) {
    let valid;
    try {
      valid = validateEccMemoryEntry(entry);
    } catch (e) {
      throw err('INVALID_STATE',
        `ECC memory log contains an invalid entry (${e.code}); idempotence `
        + 'cannot be proven');
    }
    seen.set(valid.eccId, valid.contentSha256);
  }
  const pending = [];
  const skipped = [];
  for (const entry of entries) {
    const prior = seen.get(entry.eccId);
    if (prior === undefined) {
      pending.push(entry);
      seen.set(entry.eccId, entry.contentSha256);
    } else if (prior === entry.contentSha256) {
      skipped.push({ eccId: entry.eccId, reason: 'duplicate' });
    } else {
      skipped.push({ eccId: entry.eccId, reason: 'content-changed' });
    }
  }
  return { pending, skipped };
}

// Import ECC vault records as declared memory. Dry-run reads and classifies;
// apply appends under the log lock only after the whole batch is validated
// and deduplicated. Rejected records are reported with a typed code and are
// never written (a partial batch writes only its accepted records).
export function importEccMemory(ctx, options = {}) {
  assertEccDeclarativeKeys(options,
    new Set(['records', 'source', 'apply', 'allowUserScope']),
    'ECC memory import options');
  const { records, source, apply = false, allowUserScope = false } = options;
  if (!Array.isArray(records) || records.length === 0
      || records.length > ECC_MEMORY_MAX_RECORDS) {
    throw err('INVALID_VALUE',
      `records must be an array of 1..${ECC_MEMORY_MAX_RECORDS} ECC memory `
      + 'records');
  }
  if (typeof apply !== 'boolean' || typeof allowUserScope !== 'boolean') {
    throw err('INVALID_VALUE', 'apply/allowUserScope must be booleans');
  }
  const normalizedSource = normalizeEccImportSource(source);
  const accepted = [];
  const rejected = [];
  // Rejected ids are read through descriptors only: a failed record may still
  // carry an accessor that validation refused to invoke.
  const idOf = (value) => {
    if (value === null || typeof value !== 'object') return null;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'id');
    return descriptor && Object.hasOwn(descriptor, 'value')
      && typeof descriptor.value === 'string' ? descriptor.value : null;
  };
  eccDeclarativeValues(records, 'ECC memory records').forEach((value, index) => {
    try {
      const record = validateEccMemoryRecord(value, { allowUserScope });
      const entry = eccMemoryEntryOf(record, normalizedSource);
      if (Buffer.byteLength(
        JSON.stringify({ at: '1970-01-01T00:00:00.000Z', ...entry }) + '\n',
        'utf8') > MAX_LINE_BYTES) {
        throw err('DOCUMENT_TOO_LARGE',
          `ECC memory record ${record.id} does not fit a ${MAX_LINE_BYTES}`
          + '-byte log line');
      }
      accepted.push(entry);
    } catch (e) {
      rejected.push({
        index,
        eccId: idOf(value),
        code: e.code ?? 'INTERNAL',
        message: String(e.message ?? e),
      });
    }
  });
  const result = {
    schemaVersion: 1,
    mode: apply ? 'applied' : 'dry-run',
    applied: apply,
    source: normalizedSource,
    accepted,
    rejected,
    skipped: [],
    written: 0,
    promotion: 'none',
  };
  if (!apply) {
    const planned = planEccMemoryImport(ctx, accepted);
    result.skipped = planned.skipped;
    result.planned = planned.pending.length;
    return result;
  }
  const file = logPath(ctx, ECC_MEMORY_LOG);
  mkdirpSync(path.dirname(file));
  const lock = acquireVerifiedLock(`${file}.lock`, 'ECC_MEMORY_LOCKED',
    'ECC memory log is locked by another live operation');
  let failure;
  try {
    const planned = planEccMemoryImport(ctx, accepted);
    result.skipped = planned.skipped;
    for (const entry of planned.pending) {
      appendWorklog(ctx, ECC_MEMORY_LOG, entry);
      result.written += 1;
    }
  } catch (e) {
    failure = e;
  } finally {
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e; // a domain failure is never masked
    }
  }
  if (failure) throw failure;
  return result;
}

// ---------------------------------------------------------------------------
// Continuous-learning ledger (task 610): the `learnings` log is an
// append-only, latest-entry-per-id record of DECLARED learning lifecycle
// states. A record is a declaration, never an authenticated identity: the
// approval it may carry is a recorded claim by the gate that produced it.
//
// Every transition appends a new line with the same learningId; the newest
// line per id is the effective state (like goals). A rollback is recorded as
// a NEW lineage whose `rollbackOf` names the active learning it reverts, so
// the reverted id is derived as deprecated without rewriting history.
//
// The log never carries executable content and is screened for credential
// material at ingest like the ECC memory log. It is deliberately NOT an
// episodic stream: correctness depends on older lines staying visible, so
// readers take tail:Infinity and rotation is size-triggered only.
// ---------------------------------------------------------------------------

export const LEARNING_LOG = 'learnings';
export const LEARNING_SCHEMA = 1;
export const LEARNING_STATUSES = Object.freeze([
  'draft', 'in-review', 'active', 'deprecated', 'expired',
]);
export const LEARNING_SOURCES = Object.freeze([
  'lessons', 'ecc-memory', 'journal', 'manual',
]);
export const LEARNING_RISKS = Object.freeze(['low', 'normal', 'high']);
// The automation levels of the owner decision (task 609). They exist here as
// the record's closed vocabulary only: nothing in this module decides which
// one is in force, and no rule is ever activated silently.
export const LEARNING_APPROVAL_LEVELS = Object.freeze([
  'proposals-only', 'low-risk-audit', 'auto-activate',
]);
const LEARNING_STATEMENT_MAX = 8 * 1024;
const LEARNING_REF_MAX = 200;
const LEARNING_EVIDENCE_MAX = 16;
const LEARNING_ACTOR_MAX = 120;
const LEARNING_REASON_MAX = 2000;
const LEARNING_RULE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const LEARNING_ENTRY_KEYS = new Set([
  'schemaVersion', 'learningId', 'proposalId', 'statement', 'status',
  'source', 'ruleId', 'risk', 'evidence', 'approval', 'reason', 'expiresAt',
  'supersedes', 'rollbackOf', 'at',
]);
const LEARNING_SOURCE_KEYS = new Set(['producer', 'ref']);
const LEARNING_APPROVAL_KEYS = new Set(['level', 'actor']);

function learningObject(value, allowed, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw err('UNKNOWN_KEY', `${label} received unknown key '${key}'`);
    }
  }
  return value;
}

function learningText(value, max, label) {
  if (typeof value !== 'string' || value.trim() === ''
      || value.length > max) {
    throw err('INVALID_VALUE',
      `${label} must be a non-empty string of at most ${max} chars`);
  }
  return value;
}

function learningCanonicalTime(value, label) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))
      || new Date(Date.parse(value)).toISOString() !== value) {
    throw err('INVALID_VALUE',
      `${label} must be a canonical ISO-8601 UTC timestamp`);
  }
  return value;
}

function learningRef(value, label) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim() === ''
      || value.length > LEARNING_REF_MAX) {
    throw err('INVALID_VALUE',
      `${label} must be null or a non-empty string of at most `
      + `${LEARNING_REF_MAX} chars`);
  }
  return value;
}

function learningOptionalId(value, label, ownId) {
  if (value === null) return null;
  if (!isUUID(value)) {
    throw err('INVALID_ID', `${label} must be null or a UUID`);
  }
  if (ownId !== null && value === ownId) {
    throw err('INVALID_VALUE',
      `${label} must not name the record's own learningId`);
  }
  return value;
}

function assertNoLearningSecret(text, label) {
  const tag = secretPatternTag(text, 'learnings');
  if (tag !== null) rejectSecretMaterial(tag, label);
}

// Closed shape of one learning ledger entry. Returns an independent
// normalized clone with every optional field explicit (null when absent).
// `allowAt:false` is the append contract: the timestamp is stamped by
// appendWorklog, never supplied by the caller.
export function validateLearningEntry(value,
    { label = 'learning entry', allowAt = true } = {}) {
  const allowed = allowAt ? LEARNING_ENTRY_KEYS
    : new Set([...LEARNING_ENTRY_KEYS].filter((key) => key !== 'at'));
  learningObject(value, allowed, label);
  if (value.schemaVersion !== LEARNING_SCHEMA) {
    throw err('INVALID_VALUE', `${label} schemaVersion must be ${LEARNING_SCHEMA}`);
  }
  if (!isUUID(value.learningId)) {
    throw err('INVALID_ID', `${label} learningId must be a UUID`);
  }
  const proposalId = learningOptionalId(
    value.proposalId ?? null, `${label} proposalId`, value.learningId);
  const statement = learningText(
    value.statement, LEARNING_STATEMENT_MAX, `${label} statement`);
  if (!LEARNING_STATUSES.includes(value.status)) {
    throw err('INVALID_VALUE',
      `${label} status must be one of ${LEARNING_STATUSES.join(', ')}`);
  }
  learningObject(value.source, LEARNING_SOURCE_KEYS, `${label} source`);
  if (!Object.hasOwn(value.source, 'producer')
      || !Object.hasOwn(value.source, 'ref')) {
    throw err('INVALID_VALUE', `${label} source is incomplete`);
  }
  if (!LEARNING_SOURCES.includes(value.source.producer)) {
    throw err('INVALID_VALUE',
      `${label} source.producer must be one of ${LEARNING_SOURCES.join(', ')}`);
  }
  const sourceRef = learningRef(value.source.ref, `${label} source.ref`);
  const ruleId = value.ruleId ?? null;
  if (ruleId !== null && (typeof ruleId !== 'string'
      || !LEARNING_RULE_ID_RE.test(ruleId))) {
    throw err('INVALID_ID',
      `${label} ruleId must be null or a rule id slug`);
  }
  if (!LEARNING_RISKS.includes(value.risk)) {
    throw err('INVALID_VALUE',
      `${label} risk must be one of ${LEARNING_RISKS.join(', ')}`);
  }
  const rawEvidence = eccDeclarativeValues(value.evidence, `${label} evidence`);
  if (rawEvidence.length === 0 || rawEvidence.length > LEARNING_EVIDENCE_MAX) {
    throw err('INVALID_VALUE',
      `${label} evidence must hold 1..${LEARNING_EVIDENCE_MAX} entries`);
  }
  const evidence = rawEvidence.map(
    (ref, i) => learningText(ref, LEARNING_REF_MAX, `${label} evidence[${i}]`));
  let approval = null;
  if ((value.approval ?? null) !== null) {
    learningObject(value.approval, LEARNING_APPROVAL_KEYS, `${label} approval`);
    if (!LEARNING_APPROVAL_LEVELS.includes(value.approval.level)) {
      throw err('INVALID_VALUE',
        `${label} approval.level must be one of `
        + `${LEARNING_APPROVAL_LEVELS.join(', ')}`);
    }
    const actor = value.approval.actor ?? null;
    if (actor !== null) learningText(actor, LEARNING_ACTOR_MAX,
      `${label} approval.actor`);
    approval = { level: value.approval.level, actor };
  }
  const expiresAt = (value.expiresAt ?? null) === null ? null
    : learningCanonicalTime(value.expiresAt, `${label} expiresAt`);
  const reason = (value.reason ?? null) === null ? null
    : learningText(value.reason, LEARNING_REASON_MAX, `${label} reason`);
  const supersedes = learningOptionalId(
    value.supersedes ?? null, `${label} supersedes`, value.learningId);
  const rollbackOf = learningOptionalId(
    value.rollbackOf ?? null, `${label} rollbackOf`, value.learningId);
  assertNoLearningSecret([statement, sourceRef ?? '', reason ?? '',
    approval?.actor ?? '', ...evidence].join('\n'), label);
  const out = {
    schemaVersion: LEARNING_SCHEMA,
    learningId: value.learningId,
    proposalId,
    statement,
    status: value.status,
    source: { producer: value.source.producer, ref: sourceRef },
    ruleId,
    risk: value.risk,
    evidence: [...evidence],
    approval,
    reason,
    expiresAt,
    supersedes,
    rollbackOf,
  };
  if (allowAt && value.at !== undefined) {
    out.at = learningCanonicalTime(value.at, `${label} at`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Persisted learning gate (610 fix): the `learning-gate` log holds the
// DECLARED automation level in force. Recording is an explicit act separate
// from any promotion; the latest entry wins. Absence of any entry means no
// level beyond the fail-closed `proposals-only` default is in force, and a
// caller-supplied level is never, by itself, this record. Entries are
// declarations screened for credential material like the ledger above.
// ---------------------------------------------------------------------------

export const LEARNING_GATE_LOG = 'learning-gate';
const LEARNING_GATE_ENTRY_KEYS = new Set([
  'schemaVersion', 'level', 'actor', 'reason', 'at',
]);

// Closed shape of one learning-gate record. `allowAt:false` is the append
// contract: the timestamp is stamped by appendWorklog, never supplied.
export function validateLearningGateEntry(value,
    { label = 'learning gate entry', allowAt = true } = {}) {
  const allowed = allowAt ? LEARNING_GATE_ENTRY_KEYS
    : new Set([...LEARNING_GATE_ENTRY_KEYS].filter((key) => key !== 'at'));
  learningObject(value, allowed, label);
  if (value.schemaVersion !== LEARNING_SCHEMA) {
    throw err('INVALID_VALUE', `${label} schemaVersion must be ${LEARNING_SCHEMA}`);
  }
  if (!LEARNING_APPROVAL_LEVELS.includes(value.level)) {
    throw err('INVALID_VALUE',
      `${label} level must be one of ${LEARNING_APPROVAL_LEVELS.join(', ')}`);
  }
  const actor = (value.actor ?? null) === null ? null
    : learningText(value.actor, LEARNING_ACTOR_MAX, `${label} actor`);
  const reason = (value.reason ?? null) === null ? null
    : learningText(value.reason, LEARNING_REASON_MAX, `${label} reason`);
  assertNoLearningSecret([actor ?? '', reason ?? ''].join('\n'), label);
  const out = {
    schemaVersion: LEARNING_SCHEMA,
    level: value.level,
    actor,
    reason,
  };
  if (allowAt && value.at !== undefined) {
    out.at = learningCanonicalTime(value.at, `${label} at`);
  }
  return out;
}
