// SPDX-License-Identifier: Apache-2.0
// Governed manual edits of project data (f3-project-data-edit).
//
// The viewer's data editor is NOT a free-form JSON/document editor: this
// module owns a CLOSED catalog of fields and routes every one through the
// mechanism that already owns that data:
//   - `context-md` edits the OWNER's <configDir>/context.md. The owner file
//     is never touched by an agent or an automatic path: an edit here is an
//     explicit owner action, previewed with a current->proposed diff, CAS
//     checked on the sha256 of the live bytes, backed up and written
//     atomically under a verified lock.
//   - `note` never mutates a note: notes are append-only, so a correction
//     is a NEW note carrying a `supersedes` link to the existing one, built
//     and validated by the proven note store.
//   - `task-disposition`, `task-priority`, `task-backlog` and `task-meta`
//     go through updateTaskMeta (CAS on the task revision, history entry,
//     task-shape validation); `task-backlog` also applies the shared task
//     400 backlog freeze.
//
// Anything outside the catalog fails with a typed error and writes
// nothing: lifecycle state, evidence/verification/review, contract content,
// journal, workspace, identity, active rules, deletions and the other stores
// with their own governed channels are excluded and declared in
// DATA_EDIT_EXCLUDED.
import crypto from 'node:crypto';
import path from 'node:path';
import { err, revisionMismatch } from './errors.mjs';
import { canonicalJSON } from './digests.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  removeIfExists, renameSyncWithRetry, writeFileExclusive,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { configRel, resolveInside } from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { getWorkspace } from './workspaces.mjs';
import { createNoteStore } from './notes.mjs';
import { normalizeNoteInput } from './note-data.mjs';
import { TASK_EDIT_ENUMS, getTask } from './tasks.mjs';
import {
  evaluateTaskMeta, updateTaskMeta, validateMetaUpdateInput,
} from './transition.mjs';
import { assertBacklogAssignmentAllowed } from './backlog-freeze.mjs';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function digestOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// --- closed catalog -------------------------------------------------------

// `target`: null (no target), 'note-id' or 'task-id'.
// `mechanism`: 'digest' (expectedDigest) or 'revision' (expectedRevision).
// `kind` drives the closed viewer form; `keys` lists the only task-meta keys.
const META_KEYS = Object.freeze([
  Object.freeze({ id: 'backlog', kind: 'text', nullable: true }),
  Object.freeze({ id: 'priority', kind: 'enum', nullable: true,
    options: TASK_EDIT_ENUMS.priority }),
  Object.freeze({ id: 'severity', kind: 'enum', nullable: true,
    options: TASK_EDIT_ENUMS.severity }),
  Object.freeze({ id: 'type', kind: 'enum', nullable: true,
    options: TASK_EDIT_ENUMS.type }),
  Object.freeze({ id: 'effort', kind: 'enum', nullable: true,
    options: TASK_EDIT_ENUMS.effort }),
  Object.freeze({ id: 'source', kind: 'text', nullable: true }),
  Object.freeze({ id: 'dependsOn', kind: 'list', nullable: true }),
  Object.freeze({ id: 'goalIds', kind: 'list', nullable: true }),
]);

/** @type {ReadonlyArray<{ id: string, target?: string | null, mechanism: string, kind: string, nullable?: boolean, options?: readonly string[], keys?: ReadonlyArray<{ id: string, kind: string, options?: readonly string[], nullable?: boolean }> }>} */
const FIELD_SPECS = Object.freeze([
  Object.freeze({ id: 'context-md', target: null, mechanism: 'digest',
    kind: 'text' }),
  Object.freeze({ id: 'note', target: 'note-id', mechanism: 'digest',
    kind: 'note' }),
  Object.freeze({ id: 'task-disposition', target: 'task-id',
    mechanism: 'revision', kind: 'disposition', nullable: true,
    options: TASK_EDIT_ENUMS.disposition }),
  Object.freeze({ id: 'task-priority', target: 'task-id',
    mechanism: 'revision', kind: 'enum', nullable: true,
    options: TASK_EDIT_ENUMS.priority }),
  Object.freeze({ id: 'task-backlog', target: 'task-id',
    mechanism: 'revision', kind: 'text', nullable: true }),
  Object.freeze({ id: 'task-meta', target: 'task-id', mechanism: 'revision',
    kind: 'object', keys: META_KEYS }),
]);

export const DATA_EDIT_FIELDS = FIELD_SPECS;

// Declared exclusions: every data surface the editor refuses to touch, with
// the reason. The catalog check is by absence, so this list can never widen
// what is writable - it is documentation plus the payload the viewer renders.
export const DATA_EDIT_EXCLUDED = Object.freeze([
  Object.freeze({ id: 'task-state',
    reason: 'lifecycle transitions are gated (evidence, methodology, CAS) and '
      + 'have their own verb: task transition' }),
  Object.freeze({ id: 'task-verification',
    reason: 'verification evidence is bound to the approval digest and is '
      + 'recorded by the verify/transition path, never hand-edited' }),
  Object.freeze({ id: 'task-review',
    reason: 'review evidence is produced by a reviewer through the review gate' }),
  Object.freeze({ id: 'task-contract',
    reason: 'title/contract/authorContext/scope are content fields bound into '
      + 'the approval digest: they change through the lifecycle, not a patch' }),
  Object.freeze({ id: 'task-steps',
    reason: 'the step sequence is an ordered operational structure; steps are '
      + 'updated by the task step verb' }),
  Object.freeze({ id: 'task-notes-append',
    reason: 'appending a task note is a sequenced operation (task note), not a '
      + 'data field; project notes are edited through the note field' }),
  Object.freeze({ id: 'task-meta.estimate',
    reason: 'structured {turns, appetite} object, set by the task workflow' }),
  Object.freeze({ id: 'task-meta.relations',
    reason: 'typed relation graph, edited by task link/unlink' }),
  Object.freeze({ id: 'task-meta.analysis',
    reason: 'multi-key analysis bundle produced by task analyze' }),
  Object.freeze({ id: 'task-meta.dataClassification',
    reason: 'an ordered exposure ladder: lowering requires a registered '
      + 'approval (approvalRef), which this closed body cannot carry' }),
  Object.freeze({ id: 'task-meta.budget',
    reason: 'a ceiling change is checked against the task self-elevation rule; '
      + 'not a plain data field' }),
  Object.freeze({ id: 'journal',
    reason: 'the journal is append-only and governed by its own recovery verbs' }),
  Object.freeze({ id: 'workspace',
    reason: 'the workspace descriptor is owned by the workspace commands' }),
  Object.freeze({ id: 'identity',
    reason: 'project name/root are fixed at init' }),
  Object.freeze({ id: 'active-rules',
    reason: 'rules are catalog resources with their own governed commands' }),
  Object.freeze({ id: 'delete',
    reason: 'there is no deletion path: records are terminalized or superseded, '
      + 'never removed from the viewer' }),
  Object.freeze({ id: 'captures',
    reason: 'capture records have their own review flow; not part of this '
      + 'closed catalog' }),
  Object.freeze({ id: 'catalog-docs',
    reason: 'catalog documents have their own opt-in channel '
      + '(PUT /api/catalog/:kind/:id with --allow-write)' }),
  Object.freeze({ id: 'config',
    reason: 'project configuration has its own opt-in channel '
      + '(PUT /api/config with --allow-config-write)' }),
  Object.freeze({ id: 'context-md-lifecycle',
    reason: 'the context-md field edits content only; moving, renaming or '
      + 'deleting the owner file is never offered' }),
]);

/** @type {Map<string, any>} */
const FIELD_BY_ID = new Map(FIELD_SPECS.map((spec) => [spec.id, spec]));

function specOf(field) {
  const spec = typeof field === 'string' ? FIELD_BY_ID.get(field) : undefined;
  if (!spec) {
    throw err('INVALID_FIELD',
      `unknown data field '${String(field)}'; editable: `
      + FIELD_SPECS.map((s) => s.id).join(', '));
  }
  return spec;
}

function assertTarget(spec, target) {
  if (spec.target === null) {
    if (target !== undefined && target !== null) {
      throw err('INVALID_VALUE', `${spec.id} takes no target`);
    }
    return;
  }
  if (typeof target !== 'string' || target.trim() === '') {
    throw err('INVALID_VALUE', `${spec.id} requires a target (${spec.target})`);
  }
  if (spec.target === 'task-id' && !UUID_RE.test(target)) {
    throw err('INVALID_ID', `task target must be a UUID, got: ${target}`);
  }
  if (spec.target === 'note-id' && !UUID_RE.test(target)) {
    throw err('INVALID_ID', `note target must be a UUID, got: ${target}`);
  }
}

// --- context.md -----------------------------------------------------------

function contextAbs(ctx) {
  return resolveInside(ctx.projectRoot, configRel(ctx, 'context.md'),
    'context.md');
}

function readContextState(ctx) {
  const abs = contextAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) {
    return { abs, exists: false, bytes: Buffer.alloc(0), text: '',
      digest: null };
  }
  if (st.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED',
      `context.md may not be a symlink: ${configRel(ctx, 'context.md')}`);
  }
  if (!st.isFile()) {
    throw err('DATA_NOT_FILE',
      `context.md is not a regular file: ${configRel(ctx, 'context.md')}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `context.md exceeds the document limit: ${configRel(ctx, 'context.md')}`);
  }
  const text = decodeUtf8Strict(limited.content, 'MALFORMED_UTF8',
    `context.md: ${configRel(ctx, 'context.md')}`);
  return { abs, exists: true, bytes: limited.content, text,
    digest: digestOf(limited.content) };
}

function validateContextValue(value) {
  if (typeof value !== 'string') {
    throw err('INVALID_VALUE', 'context-md value must be a string');
  }
  if (value.includes('\0')) {
    throw err('INVALID_VALUE', 'context-md value must not contain NUL');
  }
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.toString('utf8') !== value) {
    throw err('INVALID_VALUE',
      'context-md value must be well-formed UTF-16 (no lone surrogates)');
  }
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE',
      `context-md value exceeds the document limit `
      + `(${loadLimits().maxDocumentBytes} bytes)`);
  }
  return bytes;
}

// Line diff with common prefix/suffix trimming: exact around the unchanged
// edges, one removed block followed by one added block in the middle. Bounded
// so a huge rewrite cannot flood the API response; `truncated` declares it.
const DIFF_MAX_LINES = 400;

export function lineDiff(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const lines = [];
  for (let i = 0; i < start; i += 1) lines.push({ op: 'context', text: a[i] });
  for (let i = start; i < endA; i += 1) lines.push({ op: 'del', text: a[i] });
  for (let i = start; i < endB; i += 1) lines.push({ op: 'add', text: b[i] });
  for (let i = endA; i < a.length; i += 1) {
    lines.push({ op: 'context', text: a[i] });
  }
  if (lines.length > DIFF_MAX_LINES) {
    return { lines: lines.slice(0, DIFF_MAX_LINES), truncated: true };
  }
  return { lines, truncated: false };
}

function previewContextMd(ctx, value) {
  const state = readContextState(ctx);
  const bytes = validateContextValue(value);
  const diff = lineDiff(state.text, value);
  return {
    mode: 'dry-run',
    field: 'context-md',
    mechanism: 'digest',
    path: configRel(ctx, 'context.md'),
    exists: state.exists,
    current: state.text,
    proposed: value,
    diff: diff.lines,
    diffTruncated: diff.truncated,
    changed: state.text !== value,
    digest: state.digest,
    bytes: { current: state.bytes.length, proposed: bytes.length },
    maxBytes: loadLimits().maxDocumentBytes,
  };
}

function writeDataBackup(ctx, field, bytes, ext) {
  const stateAbs = resolveInside(
    ctx.projectRoot, ctx.config.paths.state, 'paths.state');
  const dirAbs = path.join(stateAbs, 'data-backups');
  mkdirpSync(dirAbs);
  const dirRel = path.relative(ctx.projectRoot, dirAbs)
    .split(path.sep).join('/');
  resolveInside(ctx.projectRoot, dirRel, 'data backups');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${field}.${stamp}.${crypto.randomBytes(4).toString('hex')}${ext}`;
  const rel = `${dirRel}/${name}`;
  writeFileExclusive(resolveInside(ctx.projectRoot, rel, 'data backup'),
    bytes);
  return rel;
}

function writeContextAtomic(abs, content, expectedDigest) {
  const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  writeFileExclusive(tmp, content);
  try {
    // Re-check right before the replace: the destination must still be the
    // same regular file (or still absent) AND still hash to the token the
    // caller presented. The CAS window is closed to the last moment.
    renameSyncWithRetry(tmp, abs, 20, () => {
      const now = lstatOrNull(abs);
      if (expectedDigest === null) {
        if (now !== null) {
          throw err('WRITE_CONFLICT',
            'context.md appeared on disk since the preview; reload and retry');
        }
        return;
      }
      if (!now || now.isSymbolicLink() || !now.isFile()) {
        throw err('WRITE_CONFLICT',
          'context.md changed on disk since the preview; reload and retry');
      }
      const live = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (live.exceeded || digestOf(live.content) !== expectedDigest) {
        throw err('WRITE_CONFLICT',
          'context.md changed on disk since the preview; reload and retry');
      }
    });
  } catch (e) {
    removeIfExists(tmp);
    if (e && e.code === 'WRITE_CONFLICT') throw e;
    throw err('WRITE_FAILED',
      `context.md rename failed (${e && e.code ? e.code : e})`);
  }
}

function assertContextDigestToken(expectedDigest) {
  if (expectedDigest === null) return null;
  if (typeof expectedDigest !== 'string'
      || !SHA256_HEX_RE.test(expectedDigest.toLowerCase())) {
    throw err('INVALID_VALUE',
      'expectedDigest must be the sha256 hex digest from the preview '
      + '(or null when context.md does not exist)');
  }
  return expectedDigest.toLowerCase();
}

function applyContextMd(ctx, value, expectedDigest) {
  const token = assertContextDigestToken(expectedDigest);
  const bytes = validateContextValue(value);
  const abs = contextAbs(ctx);
  const lock = acquireVerifiedLock(`${abs}.lock`, 'DATA_CONFLICT',
    'context.md is locked by another writer; retry after it finishes');
  try {
    const state = readContextState(ctx);
    const liveToken = state.exists ? state.digest : null;
    if (liveToken !== token) {
      throw err('WRITE_CONFLICT',
        'context.md changed since the preview; reload and retry');
    }
    const result = {
      mode: 'applied',
      field: 'context-md',
      path: configRel(ctx, 'context.md'),
      previous: state.text,
      current: value,
    };
    if (state.exists && state.text === value) {
      return { ...result, changed: false, digest: state.digest, backup: null };
    }
    const backup = state.exists
      ? writeDataBackup(ctx, 'context-md', state.bytes, '.md') : null;
    writeContextAtomic(abs, bytes, token);
    return { ...result, changed: true, digest: digestOf(bytes), backup };
  } finally {
    releaseVerifiedLock(lock);
  }
}

// --- notes (append-only: a correction is a superseding note) --------------

function noteStoreFor(ctx) {
  const ws = getWorkspace(ctx);
  const areaIds = ws.areas.map((area) => area.id);
  return {
    store: createNoteStore(ctx, { areaIds, origin: 'api-viewer' }),
    areaIds,
  };
}

function noteTargetRecord(store, target) {
  if (typeof target !== 'string' || !UUID_RE.test(target)) {
    throw err('INVALID_ID', 'note target must be a UUID');
  }
  return store.get(target);
}

function noteDigest(record) {
  return digestOf(Buffer.from(canonicalJSON(record), 'utf8'));
}

// The correction keeps the superseded note's classification: the proposed
// tags must include every existing tag (extra tags are allowed), and the
// new note covers the whole enrolled workspace, which contains the old
// note's areas. The value object is closed: {title, body, tags?}.
function buildNoteInput(targetRec, value, areaIds) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE',
      'note value must be an object {title, body, tags?}');
  }
  for (const key of Object.keys(value)) {
    if (!['title', 'body', 'tags'].includes(key)) {
      throw err('UNKNOWN_KEY', `note value received unknown key '${key}'`);
    }
  }
  if (!Object.hasOwn(value, 'title') || !Object.hasOwn(value, 'body')) {
    throw err('INVALID_VALUE', 'note value requires title and body');
  }
  const tags = value.tags === undefined
    ? [...targetRec.record.tags] : value.tags;
  const normalized = normalizeNoteInput({
    title: value.title,
    body: value.body,
    tags,
    areaIds,
    links: [{ kind: 'supersedes', id: targetRec.record.id }],
  });
  const missing = targetRec.record.tags
    .filter((tag) => !normalized.tags.includes(tag));
  if (missing.length > 0) {
    throw err('INVALID_VALUE',
      'note correction must keep the superseded note tags (missing: '
      + `${missing.join(', ')})`);
  }
  return normalized;
}

function previewNote(ctx, target, value) {
  const { store, areaIds } = noteStoreFor(ctx);
  const targetRec = noteTargetRecord(store, target);
  const input = buildNoteInput(targetRec, value, areaIds);
  // Full store validation (closed input, 446 secret scan, supersedes
  // precheck = the target must still be a proven note). Writes nothing.
  store.prepare(input);
  return {
    mode: 'dry-run',
    field: 'note',
    target: targetRec.record.id,
    mechanism: 'digest',
    digest: noteDigest(targetRec.record),
    current: {
      id: targetRec.record.id,
      title: targetRec.record.title,
      tags: [...targetRec.record.tags],
      createdAt: targetRec.record.createdAt,
    },
    proposed: {
      title: input.title,
      body: input.body,
      tags: [...input.tags],
      links: input.links.map((link) => ({ ...link })),
      areaIds: [...input.areaIds],
    },
    changed: true,
  };
}

function applyNote(ctx, target, value, expectedDigest) {
  if (typeof expectedDigest !== 'string'
      || !SHA256_HEX_RE.test(expectedDigest.toLowerCase())) {
    throw err('INVALID_VALUE',
      'expectedDigest must be the sha256 hex digest from the preview');
  }
  const { store, areaIds } = noteStoreFor(ctx);
  const targetRec = noteTargetRecord(store, target);
  const live = noteDigest(targetRec.record);
  if (live !== expectedDigest.toLowerCase()) {
    throw err('WRITE_CONFLICT',
      'the superseded note changed since the preview; reload and retry');
  }
  const input = buildNoteInput(targetRec, value, areaIds);
  const created = store.create(input);
  return {
    mode: 'applied',
    field: 'note',
    target: targetRec.record.id,
    supersedes: targetRec.record.id,
    note: {
      id: created.record.id,
      title: created.record.title,
      tags: [...created.record.tags],
      createdAt: created.record.createdAt,
      sourceRel: created.sourceRel,
    },
    changed: true,
    digest: live,
    ownershipConfirmed: created.ownershipConfirmed === true,
  };
}

// --- task semantic fields (CAS on the task revision) ----------------------

function taskTarget(ctx, target) {
  return getTask(ctx, target);
}

function taskPatch(spec, value) {
  if (spec.id === 'task-disposition') {
    if (value !== null) {
      if (typeof value !== 'object' || Array.isArray(value)) {
        throw err('INVALID_VALUE',
          'task-disposition value must be null or {kind, reason?, by?}');
      }
      for (const key of Object.keys(value)) {
        if (!['kind', 'reason', 'by'].includes(key)) {
          throw err('UNKNOWN_KEY',
            `task-disposition received unknown key '${key}'`);
        }
      }
    }
    return { disposition: value };
  }
  if (spec.id === 'task-priority') return { set: { priority: value } };
  if (spec.id === 'task-backlog') return { set: { backlog: value } };
  // task-meta: a closed object of the catalogued keys only.
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('INVALID_VALUE', 'task-meta value must be an object');
  }
  const keys = Object.keys(value);
  if (keys.length === 0) {
    throw err('INVALID_VALUE', 'task-meta value must set at least one key');
  }
  /** @type {Set<string>} */
  const allowed = new Set(META_KEYS.map((k) => k.id));
  for (const key of keys) {
    if (!allowed.has(key)) {
      throw err('UNKNOWN_KEY', `task-meta received unknown key '${key}'`);
    }
  }
  return { set: { ...value } };
}

// Task 400 freeze, shared with the CLI/MCP surfaces. The reference is the
// task's existing `source` (or the source the same patch sets), and the
// target task never counts as its own justification.
function guardTaskBacklog(ctx, task, patch) {
  const backlog = patch.disposition !== undefined
    ? undefined : patch.set?.backlog;
  if (backlog === undefined) return;
  const ref = patch.set?.source !== undefined
    ? patch.set.source : task.source;
  assertBacklogAssignmentAllowed(ctx, {
    backlog, ref, selfRefs: [task.id, task.slug],
  });
}

function metaInputFor(task, patch, expectedRevision) {
  return { id: task.id, expectedRevision, ...patch };
}

function touchedKeys(patch) {
  if (patch.disposition !== undefined) return ['disposition'];
  return Object.keys(patch.set ?? {});
}

function pickKeys(record, keys) {
  const out = {};
  for (const key of keys) out[key] = record[key] ?? null;
  return out;
}

function taskSummary(record, keys) {
  return {
    id: record.id,
    revision: record.revision,
    state: record.state,
    values: pickKeys(record, keys),
  };
}

function previewTaskField(ctx, spec, target, value) {
  const task = taskTarget(ctx, target);
  const patch = taskPatch(spec, value);
  guardTaskBacklog(ctx, task, patch);
  const input = metaInputFor(task, patch, task.revision);
  validateMetaUpdateInput(input);
  const evaluated = evaluateTaskMeta(ctx, task, input);
  const keys = touchedKeys(patch);
  const current = pickKeys(task, keys);
  const proposed = pickKeys(evaluated.next, keys);
  return {
    mode: 'dry-run',
    field: spec.id,
    target: task.id,
    mechanism: 'revision',
    revision: task.revision,
    nextRevision: evaluated.next.revision,
    current,
    proposed,
    changed: JSON.stringify(current) !== JSON.stringify(proposed),
  };
}

function applyTaskField(ctx, spec, target, value, expectedRevision) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw err('INVALID_VALUE',
      'expectedRevision must be the non-negative task revision from the preview');
  }
  const task = taskTarget(ctx, target);
  if (task.revision !== expectedRevision) {
    throw revisionMismatch(expectedRevision, task.revision);
  }
  const patch = taskPatch(spec, value);
  guardTaskBacklog(ctx, task, patch);
  const keys = touchedKeys(patch);
  const previous = pickKeys(task, keys);
  const next = updateTaskMeta(ctx,
    metaInputFor(task, patch, expectedRevision));
  const current = pickKeys(next, keys);
  return {
    mode: 'applied',
    field: spec.id,
    target: next.id,
    mechanism: 'revision',
    revision: next.revision,
    previous,
    current,
    changed: JSON.stringify(previous) !== JSON.stringify(current),
    task: taskSummary(next, keys),
  };
}

// --- public surface -------------------------------------------------------

function publicFieldSpec(ctx, spec) {
  const base = {
    id: spec.id,
    target: spec.target ?? 'none',
    mechanism: spec.mechanism,
    kind: spec.kind,
  };
  if (spec.options) base.options = [...spec.options];
  if (spec.nullable) base.nullable = true;
  if (spec.keys) {
    base.keys = spec.keys.map((k) => ({
      id: k.id, kind: k.kind,
      ...(k.options ? { options: [...k.options] } : {}),
      ...(k.nullable ? { nullable: true } : {}),
    }));
  }
  if (spec.id === 'context-md') {
    const state = readContextState(ctx);
    base.path = configRel(ctx, 'context.md');
    base.maxBytes = loadLimits().maxDocumentBytes;
    base.current = {
      exists: state.exists,
      bytes: state.bytes.length,
      digest: state.digest,
      content: state.text,
    };
  }
  return base;
}

// Read-only catalog for the viewer: the closed editable set with its
// per-field mechanism, plus the declared exclusions.
export function dataEditCatalog(ctx) {
  return {
    fields: FIELD_SPECS.map((spec) => publicFieldSpec(ctx, spec)),
    excluded: DATA_EDIT_EXCLUDED.map((entry) => ({ ...entry })),
  };
}

// Dry run: validates the field/target/value through the mechanism that owns
// the data and reports current -> proposed with the CAS token the later
// apply must present. Writes nothing - context.md included.
/**
 * @param {any} ctx
 * @param {{ field?: string, target?: string | null, value?: any }} [options]
 */
export function prepareDataEdit(ctx, { field, target, value } = {}) {
  const spec = specOf(field);
  assertTarget(spec, target);
  if (spec.id === 'context-md') return previewContextMd(ctx, value);
  if (spec.id === 'note') return previewNote(ctx, target, value);
  return previewTaskField(ctx, spec, target, value);
}

// CAS-checked apply. Digest fields take expectedDigest (sha256 hex; null is
// valid only for an absent context.md); revision fields take
// expectedRevision (the task revision from the preview). A mismatch is a
// conflict and nothing is written.
/**
 * @param {any} ctx
 * @param {{ field?: string, target?: string | null, value?: any, expectedDigest?: string | null, expectedRevision?: number }} [options]
 */
export function applyDataEdit(ctx,
  { field, target, value, expectedDigest, expectedRevision } = {}) {
  const spec = specOf(field);
  assertTarget(spec, target);
  if (spec.mechanism === 'digest') {
    if (expectedRevision !== undefined) {
      throw err('INVALID_VALUE',
        `${spec.id} applies with expectedDigest, not expectedRevision`);
    }
    if (spec.id === 'context-md') {
      return applyContextMd(ctx, value, expectedDigest);
    }
    return applyNote(ctx, target, value, expectedDigest);
  }
  if (expectedDigest !== undefined) {
    throw err('INVALID_VALUE',
      `${spec.id} applies with expectedRevision, not expectedDigest`);
  }
  return applyTaskField(ctx, spec, target, value, expectedRevision);
}
