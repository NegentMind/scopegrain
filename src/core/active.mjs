// SPDX-License-Identifier: Apache-2.0
// Active-task pointer (spec-kit SPECIFY_FEATURE parity): one reference to
// the task a session is working on. Resolution order is explicit:
// SCOPEGRAIN_TASK env (id or NNN-slug) wins over the persisted pointer at
// <configDir>/active-task. The file is overwritten only through this
// module's atomic temp+rename write — never create-only state.

import fs from 'node:fs';
import { err } from './errors.mjs';
import { configRel, resolveInside } from './paths.mjs';
import { lstatOrNull, readFileLimited, decodeUtf8Strict, renameSyncWithRetry } from './fsx.mjs';
import { getTask, listTasks, taskBySlug } from './tasks.mjs';

const POINTER_REL = 'active-task';
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// States in which the workflow permits neither `edit` nor `verify`. Native
// edit/exec hooks evaluate those two actions through `task gate`; leaving a
// persisted pointer on a task in one of these states turned every shell call
// into a hard deny with no CLI recovery path. ACT and VERIFY intentionally
// keep the pointer (they authorize edit and verify respectively).
// Keep this aligned with policy/workflow.json (pinned by tests).
export const ACTIVE_TASK_RELEASE_STATES = Object.freeze([
  'PLAN', 'COLLATERAL', 'RESEARCH', 'EVALUATE', 'REVIEW', 'ACCEPT',
  'CLOSE', 'STALL', 'ABANDON',
]);

export function stateReleasesActiveTask(state) {
  return ACTIVE_TASK_RELEASE_STATES.includes(state);
}

export function activeTaskRel(ctx) {
  return configRel(ctx, POINTER_REL);
}

// Resolve a user reference (uuid or NNN-slug) to a stored task record.
export function resolveTaskRef(ctx, ref) {
  const value = String(ref ?? '').trim();
  if (value === '') {
    throw err('INVALID_ARGS', 'task reference is empty');
  }
  if (UUID_RE.test(value)) return getTask(ctx, value);
  const task = taskBySlug(ctx, value);
  if (!task) {
    throw err('NOT_FOUND', `no task matches reference '${value}'`);
  }
  return task;
}

function pointerAbs(ctx) {
  return resolveInside(ctx.projectRoot, activeTaskRel(ctx), 'active-task');
}

// env is injectable for tests; production reads process.env.
export function getActiveTask(ctx, env = process.env) {
  const fromEnv = env.SCOPEGRAIN_TASK;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
    const task = resolveTaskRef(ctx, fromEnv);
    return { task, source: 'env' };
  }
  const abs = pointerAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) return { task: null, source: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_STATE', `${activeTaskRel(ctx)} is not a regular file`);
  }
  const limited = readFileLimited(abs, 4096);
  if (limited.exceeded) {
    throw err('INVALID_STATE', `${activeTaskRel(ctx)} exceeds 4096 bytes`);
  }
  const ref = decodeUtf8Strict(
    limited.content, 'POINTER_MALFORMED', activeTaskRel(ctx)).trim();
  if (ref === '') return { task: null, source: null };
  const task = resolveTaskRef(ctx, ref);
  return { task, source: 'file' };
}

export function setActiveTask(ctx, ref) {
  const task = resolveTaskRef(ctx, ref);
  const abs = pointerAbs(ctx);
  const st = lstatOrNull(abs);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw err('INVALID_STATE', `${activeTaskRel(ctx)} is not a regular file`);
  }
  const tmp = `${abs}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${task.id}\n`, { flag: 'wx' });
  try {
    renameSyncWithRetry(tmp, abs);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
  return { task, source: 'file' };
}

export function clearActiveTask(ctx) {
  const abs = pointerAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) return { cleared: false };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_STATE', `${activeTaskRel(ctx)} is not a regular file`);
  }
  fs.unlinkSync(abs);
  return { cleared: true };
}

// Release the persisted pointer only when it still names `taskId`. The
// pointer is session metadata and best-effort at transition boundaries:
// callers catch failures so a committed transition is never rolled back.
// SCOPEGRAIN_TASK wins at resolution and belongs to the caller's
// environment, so this inspects the file-backed pointer only ({} env) and
// never claims to unset an env override.
export function releaseActiveTaskIfMatches(ctx, taskId) {
  const current = getActiveTask(ctx, {});
  if (current.task && current.task.id === taskId) {
    return clearActiveTask(ctx);
  }
  return { cleared: false };
}

// Lifecycle alignment for transition callers: entering ACT arms the
// pointer; entering a release state clears it only when it names this task;
// all other states (VERIFY, and any future edit/verify-capable state) leave
// it untouched for default verify-run association and continuity.
export function syncActiveTaskOnTransition(ctx, taskId, state) {
  if (state === 'ACT') return setActiveTask(ctx, taskId);
  if (stateReleasesActiveTask(state)) {
    return releaseActiveTaskIfMatches(ctx, taskId);
  }
  return { cleared: false };
}

// List-backed slug lookup lives here and in tasks.mjs (taskBySlug) so
// callers get a single canonical resolver.
export function slugsInUse(ctx) {
  return listTasks(ctx).tasks.map((t) => t.slug).filter(Boolean);
}
