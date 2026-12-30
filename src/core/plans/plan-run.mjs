// SPDX-License-Identifier: Apache-2.0
// Plan run checkpoints: planRunState/recordPlanRun resume tracking
// over plan waves.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { err } from '../errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited, renameSyncWithRetry,
} from '../fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../locks.mjs';
import {
  assertOperationalWritable, resolveInside, resolveOperationalForContext,
} from '../paths.mjs';
import { loadLimits } from '../policy.mjs';
import { KEY_RE } from './validation.mjs';
import { planWaves } from './waves.mjs';

const MAX_PLAN_RUN_CHECKPOINTS = 50;

export function planRunRel(ctx, key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw err('INVALID_VALUE', 'plan key must be a lowercase slug');
  }
  return `${ctx.config.paths.state}/plan-runs/${key}.json`;
}

function isCanonicalTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function validateClosedKeys(value, keys, required, label, key) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw err('PLAN_RUN_MALFORMED',
      `plan run record for '${key}' has invalid ${label}`);
  }
  for (const k of Object.keys(value)) {
    if (!keys.includes(k)) {
      throw err('PLAN_RUN_MALFORMED',
        `plan run record for '${key}' has invalid ${label} property '${k}'`);
    }
  }
  for (const k of required) {
    if (!Object.hasOwn(value, k)) {
      throw err('PLAN_RUN_MALFORMED',
        `plan run record for '${key}' is missing ${label} '${k}'`);
    }
  }
}

const CHECKPOINT_KEYS = ['at', 'waveCount', 'closed', 'remaining',
  'completedTasks', 'totalTasks', 'percent', 'waves'];
const WAVE_KEYS = ['wave', 'parallel', 'tasks'];
const WAVE_TASK_KEYS = ['key', 'id', 'state', 'status'];

function isStringArray(value) {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function validateCheckpoint(value, key, label) {
  validateClosedKeys(value, CHECKPOINT_KEYS, CHECKPOINT_KEYS, label, key);
  if (!isCanonicalTime(value.at)
      || !Number.isSafeInteger(value.waveCount) || value.waveCount < 0
      || !isStringArray(value.closed) || !isStringArray(value.remaining)
      || !Number.isSafeInteger(value.completedTasks) || value.completedTasks < 0
      || !Number.isSafeInteger(value.totalTasks) || value.totalTasks < 0
      || !Number.isSafeInteger(value.percent)
      || value.percent < 0 || value.percent > 100
      || !Array.isArray(value.waves)) {
    throw err('PLAN_RUN_MALFORMED',
      `plan run record for '${key}' has invalid ${label}`);
  }
  for (const wave of value.waves) {
    validateClosedKeys(wave, WAVE_KEYS, WAVE_KEYS, `${label} wave`, key);
    if (!Number.isSafeInteger(wave.wave) || wave.wave < 0
        || typeof wave.parallel !== 'boolean' || !Array.isArray(wave.tasks)) {
      throw err('PLAN_RUN_MALFORMED',
        `plan run record for '${key}' has invalid ${label} wave`);
    }
    for (const task of wave.tasks) {
      validateClosedKeys(task, WAVE_TASK_KEYS, WAVE_TASK_KEYS,
        `${label} wave task`, key);
      if (typeof task.key !== 'string' || task.key === ''
          || typeof task.id !== 'string'
          || typeof task.state !== 'string'
          || typeof task.status !== 'string') {
        throw err('PLAN_RUN_MALFORMED',
          `plan run record for '${key}' has invalid ${label} wave task`);
      }
    }
  }
  return value;
}

function validatePlanRunRecord(raw, key) {
  validateClosedKeys(raw,
    ['schemaVersion', 'planKey', 'planTitle', 'revision', 'createdAt',
      'updatedAt', 'checkpoints', 'latest'],
    ['schemaVersion', 'planKey', 'planTitle', 'revision', 'createdAt',
      'updatedAt', 'checkpoints', 'latest'],
    'record', key);
  if (raw.schemaVersion !== 1 || raw.planKey !== key
      || typeof raw.planTitle !== 'string'
      || !Number.isSafeInteger(raw.revision) || raw.revision < 0
      || !isCanonicalTime(raw.createdAt)
      || !isCanonicalTime(raw.updatedAt)
      || !Array.isArray(raw.checkpoints)
      || raw.checkpoints.length === 0
      || raw.checkpoints.length > MAX_PLAN_RUN_CHECKPOINTS) {
    throw err('PLAN_RUN_MALFORMED', `plan run record for '${key}' has invalid shape`);
  }
  for (let i = 0; i < raw.checkpoints.length; i += 1) {
    validateCheckpoint(raw.checkpoints[i], key, `checkpoint ${i}`);
  }
  validateCheckpoint(raw.latest, key, 'latest checkpoint');
  if (!isDeepStrictEqual(raw.latest, raw.checkpoints.at(-1))) {
    throw err('PLAN_RUN_MALFORMED',
      `plan run record for '${key}' latest checkpoint disagrees with checkpoints`);
  }
  return raw;
}

function readPlanRunRecord(ctx, key) {
  const rel = planRunRel(ctx, key);
  const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'plan run');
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
  if (now !== undefined && !isCanonicalTime(now)) {
    throw err('INVALID_VALUE',
      'plan run now must be a canonical ISO timestamp');
  }
  const schedule = planWaves(ctx, key);
  const ts = now ?? new Date().toISOString();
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

  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, 'plan run record');
  const rel = planRunRel(ctx, key);
  const abs = resolveInside(op.rootAbs, rel, 'plan run');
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
