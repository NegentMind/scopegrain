// SPDX-License-Identifier: Apache-2.0
// Task 400 backlog freeze: the ONE implementation of the rule every surface
// that can set a named backlog applies (CLI task create/meta, MCP task
// create/meta, the viewer data editor). Setting backlog to a named value
// (new OR existing: create in it, move to it, create it) requires a bound
// registered-decision reference carried in the existing free-form `source`
// field: a DIFFERENT task record already in the store whose
// title/contract/notes mention that concrete backlog (named by slug or id),
// or a file under the configured decisions path (named relative to it)
// whose content mentions it. Self-reference (the task this very operation
// creates/updates) never counts, nor does a mention only in a record's own
// `source` or `backlog` field. The reference is always evaluated against
// the store as it was BEFORE this operation writes (callers assert before
// createTask/updateTaskMeta runs), so a `source` written by the very same
// operation can never satisfy its own guard. The canonical default
// (null/'default') is never frozen. Direct core-library callers of
// createTask/updateTaskMeta and plans are deliberately not gated: the
// backlog taxonomy stays project-owned below the surfaces; this module is
// imported by the surfaces (and by the governed data-edit catalog).
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import { readFileLimited } from './fsx.mjs';
import { listTasks } from './tasks.mjs';

const DECISION_FILE_MAX_BYTES = 1048576;

function taskMentionsBacklog(task, backlog) {
  const texts = [task.title, task.contract,
    ...(Array.isArray(task.notes) ? task.notes : [])];
  return texts.some((v) => typeof v === 'string' && v.includes(backlog));
}

function decisionFileMentionsBacklog(ctx, ref, backlog) {
  const rel = ctx.config?.paths?.decisions;
  if (typeof rel !== 'string' || rel === '') return false;
  const base = path.resolve(ctx.projectRoot, rel);
  const cand = path.resolve(base, ref);
  if (!cand.startsWith(base + path.sep)) return false;
  let limited;
  try {
    if (!fs.statSync(cand).isFile()) return false;
    limited = readFileLimited(cand, DECISION_FILE_MAX_BYTES);
  } catch { return false; }
  return !limited.exceeded
    && limited.content.toString('utf8').includes(backlog);
}

function hasBoundDecision(ctx, tasks, ref, backlog, selfRefs) {
  if (typeof ref !== 'string' || ref.trim() === '') return false;
  if (selfRefs.has(ref)) return false;
  const cand = tasks.find((t) => t.id === ref || t.slug === ref);
  if (cand !== undefined) {
    if (selfRefs.has(cand.id)
        || (typeof cand.slug === 'string' && selfRefs.has(cand.slug))) {
      return false;
    }
    return taskMentionsBacklog(cand, backlog);
  }
  return decisionFileMentionsBacklog(ctx, ref, backlog);
}

// `tasks` may carry the caller's pre-operation snapshot; omitted, the store
// is listed now (still before the caller's write). `selfRefs` names the task
// (id and/or slug) the operation targets.
/**
 * @param {any} ctx
 * @param {{ backlog?: string | null, ref?: string | null, selfRefs?: string[], tasks?: any[] }} [options]
 */
export function assertBacklogAssignmentAllowed(ctx,
  { backlog, ref, selfRefs = [], tasks } = {}) {
  if (backlog == null || backlog === 'default') return;
  if (typeof backlog !== 'string') return; // core validation owns the type
  const all = tasks ?? listTasks(ctx).tasks;
  const self = new Set(selfRefs.filter((v) => typeof v === 'string'));
  const selfTask = all.find((t) => self.has(t.id) || self.has(t.slug));
  if (selfTask !== undefined) {
    self.add(selfTask.id);
    if (typeof selfTask.slug === 'string') self.add(selfTask.slug);
  }
  if (hasBoundDecision(ctx, all, ref, backlog, self)) return;
  throw err('BACKLOG_CREATION_FROZEN',
    `setting named backlog '${backlog}' (new or existing) requires a `
    + `bound registered decision reference in 'source' mentioning `
    + `'${backlog}' (a different task by slug/id whose `
    + `title/contract/notes mention it, or a file under `
    + `${ctx.config?.paths?.decisions ?? 'decisions'} whose content `
    + `mentions it); self-reference does not count`);
}
