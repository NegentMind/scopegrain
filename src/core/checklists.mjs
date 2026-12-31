// SPDX-License-Identifier: Apache-2.0
// Reviewer-owned requirement checklists (spec-kit CHK### parity): a named
// list of verification items bound to a task. Items are CHK001-indexed,
// carry pass/fail/na verdicts, and their open/failed items surface as
// convergence findings. Records live under <configDir>/checklists/ and are
// updated through read-validate-CAS-rewrite, like task meta updates.

import fs from 'node:fs';
import crypto from 'node:crypto';
import { err, revisionMismatch, toErrorPayload } from './errors.mjs';
import { configRel, resolveInside } from './paths.mjs';
import {
  lstatOrNull, readFileLimited, decodeUtf8Strict, renameSyncWithRetry,
  writeFileExclusive, removeIfExists,
} from './fsx.mjs';
import { loadLimits } from './policy.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { getTask } from './tasks.mjs';
import { isCanonicalTime } from './artifacts.mjs';

const ITEM_STATUSES = new Set(['pending', 'pass', 'fail', 'na']);
export const MAX_CHECKLIST_ITEMS = 999;
const CHK_RE = /^CHK[0-9]{3}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dirRel = (ctx) => configRel(ctx, 'checklists');
const fileRel = (ctx, id) => `${dirRel(ctx)}/${id.toLowerCase()}.json`;

function closed(obj, keys, label) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const k of Object.keys(obj)) {
    if (!keys.has(k)) {
      throw err('UNKNOWN_KEY', `${label} has unknown key '${k}'`);
    }
  }
}

function validateChecklist(c, label) {
  closed(c, new Set(['schemaVersion', 'id', 'taskId', 'title', 'items',
    'revision', 'createdAt', 'updatedAt']), label);
  if (c.schemaVersion !== 1) throw err('MALFORMED', `${label} schemaVersion`);
  // Identity fields are load-bearing: without a UUID id/taskId the record
  // cannot be attributed (findings filter on taskId), so a parseable but
  // identity-less record must surface as MALFORMED for every task rather
  // than being silently discarded (317 point 3).
  if (typeof c.id !== 'string' || !UUID_RE.test(c.id)) {
    throw err('MALFORMED', `${label}.id must be a UUID`);
  }
  if (typeof c.taskId !== 'string' || !UUID_RE.test(c.taskId)) {
    throw err('MALFORMED', `${label}.taskId must be a UUID`);
  }
  if (typeof c.title !== 'string' || c.title.trim() === '') {
    throw err('MALFORMED', `${label}.title must be a non-empty string`);
  }
  if (!Array.isArray(c.items)) {
    throw err('MALFORMED', `${label}.items must be an array`);
  }
  // Date-ordered lists compare timestamps lexicographically, which is
  // chronological only for the canonical ...sssZ form tasks/sessions
  // already demand (same round-trip primitive). A hand-edited offset
  // stamp (+02:00) must fall to malformed[] instead of sorting by its
  // local-time digits in silence (504).
  for (const ts of ['createdAt', 'updatedAt']) {
    if (!isCanonicalTime(c[ts])) {
      throw err('MALFORMED',
        `${label}.${ts} must be a canonical ISO timestamp`);
    }
  }
  const seen = new Set();
  c.items.forEach((it, i) => {
    closed(it, new Set(['id', 'text', 'status', 'note']),
      `${label}.items[${i}]`);
    if (!CHK_RE.test(it.id)) {
      throw err('MALFORMED', `${label}.items[${i}].id must be CHK###`);
    }
    if (seen.has(it.id)) throw err('MALFORMED', `duplicate ${it.id}`);
    seen.add(it.id);
    if (!ITEM_STATUSES.has(it.status)) {
      throw err('MALFORMED', `${label}.items[${i}].status '${it.status}'`);
    }
  });
  return c;
}

export function getChecklist(ctx, id) {
  const rel = fileRel(ctx, id);
  const abs = resolveInside(ctx.projectRoot, rel, 'checklist');
  const st = lstatOrNull(abs);
  if (!st) throw err('NOT_FOUND', `checklist ${id} not found`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', `${rel} is not a regular file`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  let doc;
  try { doc = JSON.parse(decodeUtf8Strict(limited.content, 'MALFORMED', rel)); }
  catch (e) { throw e.code ? e : err('MALFORMED', `${rel}: ${e.message}`); }
  return validateChecklist(doc, `checklist ${id}`);
}

// Detailed listing mirrors the API store scan (listStoreDir): valid
// records plus every unreadable file as {file, error}, in sorted
// filename order (317 points 2 and 5). Malformed entries are never
// filtered by taskId — a broken record cannot be attributed to a task,
// so it stays visible (and blocking) instead of disappearing. The CLI
// `task checklist` surface uses this; listChecklists keeps the legacy
// valid-only array for existing callers.
export function listChecklistsDetailed(ctx, taskId = null) {
  const checklists = [];
  const malformed = [];
  const abs = resolveInside(ctx.projectRoot, dirRel(ctx), 'checklists');
  const st = lstatOrNull(abs);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) {
    return { checklists, malformed };
  }
  const names = fs.readdirSync(abs)
    .filter((n) => n.endsWith('.json')).sort();
  for (const n of names) {
    try {
      const c = getChecklist(ctx, n.slice(0, -5));
      if (taskId === null || c.taskId === taskId) checklists.push(c);
    } catch (e) {
      malformed.push({ file: n, error: toErrorPayload(e) });
    }
  }
  return { checklists, malformed };
}

export function listChecklists(ctx, taskId = null) {
  return listChecklistsDetailed(ctx, taskId).checklists;
}

// input: {taskId, title, items:[{text} | {id,text,status,note}]}
// Validates the input and builds the checklist record plus its target
// file — the CLI previews this without writing (create convention).
export function prepareChecklist(ctx, input) {
  closed(input, new Set(['taskId', 'title', 'items']), 'checklist input');
  if (typeof input.title !== 'string' || input.title.trim() === '') {
    throw err('INVALID_VALUE', 'checklist title must be non-empty');
  }
  getTask(ctx, input.taskId); // binding must name a real task
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw err('INVALID_VALUE', 'checklist requires at least one item');
  }
  if (input.items.length > MAX_CHECKLIST_ITEMS) {
    throw err('INVALID_VALUE',
      `checklist supports at most ${MAX_CHECKLIST_ITEMS} items (CHK###)`);
  }
  const at = new Date().toISOString();
  const record = validateChecklist({
    schemaVersion: 1,
    id: crypto.randomUUID(),
    taskId: input.taskId,
    title: input.title,
    items: input.items.map((it, i) => ({
      id: `CHK${String(i + 1).padStart(3, '0')}`,
      text: requireText(it.text, `items[${i}].text`),
      status: it.status ?? 'pending',
      note: it.note ?? null,
    })),
    revision: 0,
    createdAt: at,
    updatedAt: at,
  }, 'prepared checklist');
  const rel = fileRel(ctx, record.id);
  return {
    record,
    file: {
      rel,
      abs: resolveInside(ctx.projectRoot, rel, 'checklist'),
      content: JSON.stringify(record, null, 2) + '\n',
    },
  };
}

export function createChecklist(ctx, input) {
  const { record, file } = prepareChecklist(ctx, input);
  fs.mkdirSync(resolveInside(
    ctx.projectRoot, dirRel(ctx), 'checklists'), { recursive: true });
  const fd = fs.openSync(file.abs, 'wx');
  try {
    fs.writeSync(fd, file.content);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  return record;
}

function requireText(v, label) {
  if (typeof v !== 'string' || v.trim() === '') {
    throw err('INVALID_VALUE', `${label} must be non-empty`);
  }
  return v;
}

// Best-effort directory fsync (same local pattern as journal /
// gate-decisions): persist the rename's directory entry before the mark
// is durable. Unsupported platforms (Windows dir fsync) swallow.
function syncDir(dirAbs) {
  let fd;
  try {
    fd = fs.openSync(dirAbs, 'r');
    fs.fsyncSync(fd);
  } catch { /* directory fsync unsupported or directory gone */ }
  finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* descriptor may be broken */ }
    }
  }
}

// Shared read-only validation for marking one item: dry-run previews and
// the locked apply path evaluate status, note, revision and item presence
// through this exact function, so a preview can never advertise a mark the
// apply path refuses.
/**
 * @param {any} checklist
 * @param {string} chkId
 * @param {{ status: string, note?: string | null, expectedRevision?: number }} input
 */
export function validateChecklistMark(checklist, chkId,
    { status, note, expectedRevision }) {
  if (expectedRevision !== undefined && expectedRevision !== checklist.revision) {
    throw revisionMismatch(expectedRevision, checklist.revision,
      `checklist revision ${checklist.revision}, expected ${expectedRevision}`);
  }
  const item = checklist.items.find((i) => i.id === chkId);
  if (!item) throw err('NOT_FOUND', `no item ${chkId} in checklist ${checklist.id}`);
  if (!ITEM_STATUSES.has(status)) {
    throw err('INVALID_VALUE', `status must be one of ${[...ITEM_STATUSES]}`);
  }
  if (note !== undefined && typeof note !== 'string') {
    throw err('INVALID_VALUE', 'note must be a string');
  }
  return item;
}

// CAS update under a verified per-file lock: expectedRevision guards the
// rewrite; reviewer-owned means a human marks items, the harness only
// enforces shape and atomicity. The lock serializes concurrent reviewers
// so the read-check-write cycle cannot lose a mark (a lost `fail` could
// let ACCEPT through). The temporal goes through writeFileExclusive
// (complete-write loop + fsync, ownership only after a successful 'wx'
// open — updateTaskMeta pattern): a failed exclusive open never deletes
// a foreign temp, and a short write can never publish truncated JSON.
// After the rename the directory is fsync'd so the new entry survives
// power loss (340).
/**
 * @param {any} ctx
 * @param {string} id
 * @param {string} chkId
 * @param {{ status: string, note?: string | null, expectedRevision?: number }} input
 */
export function markChecklistItem(ctx, id, chkId,
    { status, note, expectedRevision }) {
  const abs = resolveInside(ctx.projectRoot, fileRel(ctx, id), 'checklist');
  const dirAbs = resolveInside(ctx.projectRoot, dirRel(ctx), 'checklists');
  // Create the directory before the lock (like createChecklist): an
  // absent directory must surface getChecklist's semantic NOT_FOUND,
  // never the lock open's raw ENOENT (340).
  fs.mkdirSync(dirAbs, { recursive: true });
  const lock = acquireVerifiedLock(`${abs}.lock`, 'CHECKLIST_LOCKED',
    'checklist is locked by another live marking operation');
  let result;
  let failure;
  let tmp = null;
  let tmpOwned = false;
  try {
    const c = getChecklist(ctx, id);
    const item = validateChecklistMark(c, chkId,
      { status, note, expectedRevision });
    item.status = status;
    if (note !== undefined) item.note = note;
    c.revision += 1;
    c.updatedAt = new Date().toISOString();
    tmp = `${abs}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    writeFileExclusive(tmp, JSON.stringify(c, null, 2) + '\n');
    tmpOwned = true;
    renameSyncWithRetry(tmp, abs);
    tmpOwned = false;
    syncDir(dirAbs);
    result = c;
  } catch (e) {
    failure = e;
  } finally {
    if (tmpOwned) removeIfExists(tmp);
    try {
      releaseVerifiedLock(lock);
    } catch (e) {
      if (!failure) failure = e;
    }
  }
  if (failure) throw failure;
  return result;
}

// Gate surface for converge/methodology: open and failed items on any
// checklist bound to the task. Read-only, never throws on absent dir.
// An unreadable checklist is a blocking finding, not an absence: a
// reviewer-owned gate must never disappear because its JSON broke.
export function checklistFindings(ctx, taskId) {
  const findings = [];
  const abs = resolveInside(ctx.projectRoot, dirRel(ctx), 'checklists');
  const st = lstatOrNull(abs);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return findings;
  // Sorted scan: the findings order (and therefore the ACCEPT gate's
  // `first:`) is deterministic across filesystems (317 point 5).
  for (const n of fs.readdirSync(abs)
    .filter((x) => x.endsWith('.json')).sort()) {
    let c;
    try { c = getChecklist(ctx, n.slice(0, -5)); }
    catch (e) {
      findings.push({ code: 'CHECKLIST_MALFORMED', severity: 'blocking',
        detail: `${n}: ${e.code ?? 'MALFORMED'} ${e.message ?? String(e)}` });
      continue;
    }
    if (taskId !== null && c.taskId !== taskId) continue;
    for (const it of c.items) {
      if (it.status === 'fail') {
        findings.push({ code: 'CHECKLIST_FAIL', severity: 'blocking',
          detail: `${c.title} ${it.id} failed: ${it.text}` });
      } else if (it.status === 'pending') {
        findings.push({ code: 'CHECKLIST_OPEN', severity: 'major',
          detail: `${c.title} ${it.id} pending: ${it.text}` });
      }
    }
  }
  return findings;
}
