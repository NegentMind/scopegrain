// SPDX-License-Identifier: Apache-2.0
// Native archive for terminal task records. Terminal tasks (CLOSE/ABANDON)
// are moved, as a .json/.md pair, from paths.tasks into a sibling
// <configDir>/archive/tasks/ store with a hash manifest and a verified
// backup. Nothing is deleted: every moved byte exists in the archive and
// in the run backup before the live source is unlinked, and restore copies
// the archived bytes back only after re-verifying the manifest hash and
// proving there is no conflicting live record.
//
// Layout (derived from paths.tasks, so fixtures with a custom tasks path
// keep the archive next to it):
//   <archiveRoot>/tasks/<uuid>.json       archived authoritative records
//   <archiveRoot>/tasks/<uuid>.md         archived derived task documents
//   <archiveRoot>/manifest.json           {schemaVersion, updatedAt, entries}
//   <archiveRoot>/backups/<runId>/...     pre-move copy + backup-manifest.json
//
// Default readers (listTasks, context, doctor, metrics, viewer APIs) only
// look at paths.tasks, so archived records are excluded by default. Audit
// readers opt in (listTasks {includeArchived:true}, task list
// --include-archived, metrics --include-archived) or read one archived
// record explicitly (getArchivedTask, task show, API /api/tasks/:id,
// deriveTaskOutcome).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  renameSyncWithRetry, writeFileExclusive,
} from './fsx.mjs';
import { assertDestination, resolveInside } from './paths.mjs';
import { knownStates, loadLimits, terminalStates } from './policy.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { listTasks, parseTaskDocument } from './tasks.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/;
const RUN_ID_RE = /^[A-Za-z0-9._-]{1,160}$/;
const MANIFEST_SCHEMA = 1;
// The manifest carries one bounded entry per archived task; 793 records are
// ~250 KB, so the limit stays generous while still refusing unbounded reads.
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const ARCHIVE_LOCK_NAME = '.archive.lock';

const isPlainObject = (v) => v !== null && typeof v === 'object'
  && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

function isCanonicalIso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

export function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function nowIso() {
  return new Date().toISOString();
}

// Canonical archive layout derived from paths.tasks. The archive root is the
// sibling `archive` directory of the tasks directory (default
// .scopegrain/archive for .scopegrain/tasks).
export function archiveLayout(ctx) {
  const tasksRel = assertDestination(ctx.config.paths.tasks, 'paths.tasks');
  const parent = path.posix.dirname(tasksRel);
  const rootRel = parent === '.' ? 'archive' : `${parent}/archive`;
  const rootAbs = resolveInside(ctx.projectRoot, rootRel, 'archive root');
  const archiveTasksRel = `${rootRel}/tasks`;
  const backupsRel = `${rootRel}/backups`;
  return {
    tasksRel,
    tasksDirAbs: resolveInside(ctx.projectRoot, tasksRel, 'paths.tasks'),
    rootRel,
    rootAbs,
    archiveTasksRel,
    archiveTasksAbs: resolveInside(ctx.projectRoot, archiveTasksRel,
      'archive tasks'),
    manifestRel: `${rootRel}/manifest.json`,
    manifestAbs: resolveInside(ctx.projectRoot, `${rootRel}/manifest.json`,
      'archive manifest'),
    backupsRel,
  };
}

export function archiveRootRel(ctx) {
  return archiveLayout(ctx).rootRel;
}

export function archiveTasksDirRel(ctx) {
  return archiveLayout(ctx).archiveTasksRel;
}

export function archiveManifestRel(ctx) {
  return archiveLayout(ctx).manifestRel;
}

function entryRelPaths(layout, id) {
  const lower = id.toLowerCase();
  return {
    sourceJson: `${layout.tasksRel}/${lower}.json`,
    sourceMd: `${layout.tasksRel}/${lower}.md`,
    archiveJson: `${layout.archiveTasksRel}/${lower}.json`,
    archiveMd: `${layout.archiveTasksRel}/${lower}.md`,
  };
}

function validateFileRef(ref, expectedPath, label) {
  if (!isPlainObject(ref)) {
    throw err('ARCHIVE_MALFORMED', `${label} must be an object`);
  }
  for (const key of Object.keys(ref)) {
    if (!['path', 'sha256', 'bytes'].includes(key)) {
      throw err('ARCHIVE_MALFORMED',
        `${label} received unknown key '${key}'`);
    }
  }
  if (ref.path !== expectedPath) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.path must be '${expectedPath}'`);
  }
  if (typeof ref.sha256 !== 'string' || !HASH_RE.test(ref.sha256)) {
    throw err('ARCHIVE_MALFORMED', `${label}.sha256 must be a sha256 hex`);
  }
  if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0) {
    throw err('ARCHIVE_MALFORMED', `${label}.bytes must be a non-negative integer`);
  }
}

function validateArchiveEntry(entry, layout, projectRoot, seen, index) {
  const label = `archive manifest entries[${index}]`;
  if (!isPlainObject(entry)) {
    throw err('ARCHIVE_MALFORMED', `${label} must be an object`);
  }
  const keys = new Set(['id', 'state', 'slug', 'title', 'archivedAt', 'runId',
    'source', 'files', 'backupDir']);
  for (const key of Object.keys(entry)) {
    if (!keys.has(key)) {
      throw err('ARCHIVE_MALFORMED',
        `${label} received unknown key '${key}'`);
    }
  }
  if (typeof entry.id !== 'string' || !UUID_RE.test(entry.id)) {
    throw err('ARCHIVE_MALFORMED', `${label}.id must be a UUID`);
  }
  const lower = entry.id.toLowerCase();
  if (seen.has(lower)) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.id duplicates ${entry.id}`);
  }
  seen.add(lower);
  if (!knownStates().includes(entry.state)) {
    throw err('ARCHIVE_MALFORMED', `${label}.state is unknown`);
  }
  if (entry.slug !== null && typeof entry.slug !== 'string') {
    throw err('ARCHIVE_MALFORMED', `${label}.slug must be a string or null`);
  }
  if (typeof entry.title !== 'string') {
    throw err('ARCHIVE_MALFORMED', `${label}.title must be a string`);
  }
  if (!isCanonicalIso(entry.archivedAt)) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.archivedAt must be a canonical ISO timestamp`);
  }
  if (typeof entry.runId !== 'string' || !RUN_ID_RE.test(entry.runId)) {
    throw err('ARCHIVE_MALFORMED', `${label}.runId is invalid`);
  }
  const expected = entryRelPaths(layout, entry.id);
  if (!isPlainObject(entry.source)) {
    throw err('ARCHIVE_MALFORMED', `${label}.source must be an object`);
  }
  for (const key of Object.keys(entry.source)) {
    if (!['json', 'md'].includes(key)) {
      throw err('ARCHIVE_MALFORMED',
        `${label}.source received unknown key '${key}'`);
    }
  }
  if (entry.source.json !== expected.sourceJson) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.source.json must be '${expected.sourceJson}'`);
  }
  if (entry.source.md !== null && entry.source.md !== expected.sourceMd) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.source.md must be null or '${expected.sourceMd}'`);
  }
  if (!isPlainObject(entry.files)) {
    throw err('ARCHIVE_MALFORMED', `${label}.files must be an object`);
  }
  for (const key of Object.keys(entry.files)) {
    if (!['json', 'md'].includes(key)) {
      throw err('ARCHIVE_MALFORMED',
        `${label}.files received unknown key '${key}'`);
    }
  }
  validateFileRef(entry.files.json, expected.archiveJson,
    `${label}.files.json`);
  if (entry.files.md !== null) {
    validateFileRef(entry.files.md, expected.archiveMd,
      `${label}.files.md`);
  }
  if ((entry.files.md === null) !== (entry.source.md === null)) {
    throw err('ARCHIVE_MALFORMED',
      `${label} source.md and files.md must agree on presence`);
  }
  if (typeof entry.backupDir !== 'string') {
    throw err('ARCHIVE_MALFORMED', `${label}.backupDir must be a string`);
  }
  const backupDir = assertDestination(entry.backupDir, `${label}.backupDir`);
  const backupPrefix = `${layout.backupsRel}/`;
  if (!backupDir.startsWith(backupPrefix)
      || backupDir.length <= backupPrefix.length) {
    throw err('ARCHIVE_MALFORMED',
      `${label}.backupDir must live under ${layout.backupsRel}/`);
  }
  resolveInside(projectRoot, backupDir, `${label}.backupDir`);
  return entry;
}

function validateArchiveManifest(parsed, layout, projectRoot) {
  if (!isPlainObject(parsed)) {
    throw err('ARCHIVE_MALFORMED', 'archive manifest must be an object');
  }
  for (const key of Object.keys(parsed)) {
    if (!['schemaVersion', 'updatedAt', 'entries'].includes(key)) {
      throw err('ARCHIVE_MALFORMED',
        `archive manifest received unknown key '${key}'`);
    }
  }
  if (parsed.schemaVersion !== MANIFEST_SCHEMA) {
    throw err('ARCHIVE_MALFORMED',
      `archive manifest schemaVersion must be ${MANIFEST_SCHEMA}`);
  }
  if (parsed.updatedAt !== null && !isCanonicalIso(parsed.updatedAt)) {
    throw err('ARCHIVE_MALFORMED',
      'archive manifest updatedAt must be null or a canonical ISO timestamp');
  }
  if (!Array.isArray(parsed.entries)) {
    throw err('ARCHIVE_MALFORMED', 'archive manifest entries must be an array');
  }
  const seen = new Set();
  parsed.entries.forEach((entry, index) =>
    validateArchiveEntry(entry, layout, projectRoot, seen, index));
  return parsed;
}

// Process-local manifest cache keyed by path + stat signature: the manifest
// is read once per plan-status/member pass instead of re-reading and
// re-validating the whole manifest (hundreds of entries) for every archived
// member resolved. Writers replace the manifest atomically (rename), so a
// changed stat signature always misses; errors are never cached.
let manifestCache = null;

function manifestSignature(st) {
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
}

function readArchiveManifestFor(ctx, layout) {
  const st = lstatOrNull(layout.manifestAbs);
  if (!st) {
    return {
      exists: false,
      layout,
      manifest: { schemaVersion: MANIFEST_SCHEMA, updatedAt: null, entries: [] },
      entries: [],
    };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('ARCHIVE_MALFORMED',
      'archive manifest is not a regular file');
  }
  const signature = manifestSignature(st);
  if (manifestCache !== null && manifestCache.abs === layout.manifestAbs
      && manifestCache.signature === signature) {
    return manifestCache.info;
  }
  const limited = readFileLimited(layout.manifestAbs, MAX_MANIFEST_BYTES);
  if (limited.exceeded) {
    throw err('ARCHIVE_MALFORMED',
      'archive manifest exceeds the size limit');
  }
  const text = decodeUtf8Strict(
    limited.content, 'ARCHIVE_MALFORMED', 'archive manifest');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw err('ARCHIVE_MALFORMED', 'archive manifest contains malformed JSON');
  }
  validateArchiveManifest(parsed, layout, ctx.projectRoot);
  const info = { exists: true, layout, manifest: parsed, entries: parsed.entries };
  manifestCache = { abs: layout.manifestAbs, signature, info };
  return info;
}

export function readArchiveManifest(ctx) {
  return readArchiveManifestFor(ctx, archiveLayout(ctx));
}

function writeArchiveManifest(ctx, layout, entries, updatedAt) {
  const manifest = {
    schemaVersion: MANIFEST_SCHEMA,
    updatedAt,
    entries: [...entries].sort((a, b) =>
      a.id.toLowerCase() < b.id.toLowerCase() ? -1
        : a.id.toLowerCase() > b.id.toLowerCase() ? 1 : 0),
  };
  validateArchiveManifest(manifest, layout, ctx.projectRoot);
  mkdirpSync(layout.rootAbs);
  const tmp = `${layout.manifestAbs}.tmp-${process.pid}-`
    + `${crypto.randomBytes(4).toString('hex')}`;
  const content = JSON.stringify(manifest, null, 2) + '\n';
  writeFileExclusive(tmp, content);
  try {
    renameSyncWithRetry(tmp, layout.manifestAbs);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
  return { manifest, sha256: sha256Hex(Buffer.from(content)) };
}

function readRegularFileOrNull(abs, label, maxBytes) {
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `${label} is not a regular file`);
  }
  const limited = readFileLimited(abs, maxBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `${label} exceeds ${maxBytes} bytes`);
  }
  return limited.content;
}

function hashInfo(rel, bytes) {
  return { path: rel, sha256: sha256Hex(bytes), bytes: bytes.length };
}

// Process-local parsed-record cache for archived tasks, keyed by file path +
// stat signature + the manifest hash it was verified against. A repeat read
// (plan status + readiness + waves + breakdown over the same members) still
// re-lstats the file and re-checks the manifest signature; only unchanged
// bytes skip re-hash/re-parse. Tampering changes the stat and fails closed
// through the full verification path; errors are never cached.
const MAX_ARCHIVED_TASK_CACHE = 4096;
const archivedTaskCache = new Map();

function archivedTaskFileSignature(st) {
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`
    + `:${st.isSymbolicLink() ? 'L' : st.isFile() ? 'F' : 'O'}`;
}

function rememberArchivedTask(abs, entry) {
  archivedTaskCache.delete(abs);
  archivedTaskCache.set(abs, entry);
  if (archivedTaskCache.size > MAX_ARCHIVED_TASK_CACHE) {
    archivedTaskCache.delete(archivedTaskCache.keys().next().value);
  }
}

// Read one archived task record. When the manifest names the record its
// stored hash is enforced (tampering fails closed with ARCHIVE_INTEGRITY).
function readArchivedTaskInfoFor(ctx, layout, id, verifiedDirs = null) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw err('INVALID_ID', `task id must be a UUID, got: ${String(id)}`);
  }
  const lower = id.toLowerCase();
  const rel = `${layout.archiveTasksRel}/${lower}.json`;
  const abs = resolveInside(ctx.projectRoot, rel, 'archived task',
    verifiedDirs === null ? null : { verifiedDirs });
  const st = lstatOrNull(abs);
  if (st === null) {
    throw err('TASK_NOT_FOUND', `task not found: ${lower}`);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED', `archived task ${lower} is not a regular file`);
  }
  // The manifest is checked on every read (cache-backed): an unlisted
  // record has no expected hash, a listed one binds the cached parse to
  // the exact expected digest.
  const info = readArchiveManifestFor(ctx, layout);
  const entry = info.entries.find((e) => e.id.toLowerCase() === lower) ?? null;
  const expectedSha = entry?.files.json.sha256 ?? null;
  const expectedBytes = entry?.files.json.bytes ?? null;
  const signature = archivedTaskFileSignature(st);
  const hit = archivedTaskCache.get(abs);
  if (hit !== undefined && hit.signature === signature
      && hit.expectedSha === expectedSha
      && hit.expectedBytes === expectedBytes) {
    return { task: hit.task, entry };
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `archived task ${lower} exceeds ${loadLimits().maxDocumentBytes} bytes`);
  }
  const bytes = limited.content;
  if (entry !== null) {
    const sha256 = sha256Hex(bytes);
    if (sha256 !== entry.files.json.sha256
        || bytes.length !== entry.files.json.bytes) {
      throw err('ARCHIVE_INTEGRITY',
        `archived task ${lower} does not match its manifest hash`);
    }
  }
  const task = parseTaskDocument(bytes, lower, abs);
  rememberArchivedTask(abs, { signature, expectedSha, expectedBytes, task });
  return { task, entry };
}

export function getArchivedTaskInfo(ctx, id) {
  const layout = archiveLayout(ctx);
  return readArchivedTaskInfoFor(ctx, layout, id);
}

export function getArchivedTask(ctx, id) {
  return getArchivedTaskInfo(ctx, id).task;
}

// Per-operation archived-record reader: resolves the archive layout once
// and shares the verified-directory cache across member reads (plan status,
// readiness, breakdowns) so a plan with many archived members does not
// re-validate the same path chain for every member. Entries are memoized
// for this reader's lifetime; create a fresh reader per request/derivation
// so changes surface on the next read.
export function createArchivedTaskResolver(ctx) {
  const layout = archiveLayout(ctx);
  const verifiedDirs = new Set();
  const cache = new Map();
  return {
    layout,
    resolve(id) {
      const key = typeof id === 'string' ? id.toLowerCase() : '';
      const hit = cache.get(key);
      if (hit !== undefined) {
        if (hit.error !== undefined) throw hit.error;
        return hit.value;
      }
      try {
        const value = readArchivedTaskInfoFor(ctx, layout, id, verifiedDirs);
        cache.set(key, { value });
        return value;
      } catch (error) {
        cache.set(key, { error });
        throw error;
      }
    },
  };
}

export function listArchivedTasks(ctx) {
  const layout = archiveLayout(ctx);
  const out = { tasks: [], malformed: [] };
  const st = lstatOrNull(layout.archiveTasksAbs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'archive tasks path is not a real directory');
  }
  const entries = fs.readdirSync(layout.archiveTasksAbs, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith('.json')) continue;
    if (entry.isSymbolicLink() || !entry.isFile()) continue;
    const file = path.join(layout.archiveTasksAbs, name);
    const fst = lstatOrNull(file);
    if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
    const stem = name.slice(0, -'.json'.length);
    if (!UUID_RE.test(stem)) {
      out.malformed.push({
        file: name,
        archived: true,
        error: { code: 'TASK_MALFORMED', message: 'filename is not a UUID' },
      });
      continue;
    }
    try {
      const bytes = readRegularFileOrNull(file, `archived task ${name}`,
        loadLimits().maxDocumentBytes);
      if (bytes === null) continue;
      out.tasks.push(parseTaskDocument(bytes, stem, file));
    } catch (e) {
      out.malformed.push({
        file: name,
        archived: true,
        error: { code: e.code || 'INTERNAL', message: e.message },
      });
    }
  }
  return out;
}

// Slugs claimed by archived records (from the manifest, without parsing the
// archived task files) so new live records never reuse an archived NNN-slug.
export function listArchivedSlugs(ctx) {
  try {
    const { entries } = readArchiveManifest(ctx);
    return entries.map((e) => e.slug).filter((s) => typeof s === 'string');
  } catch {
    return [];
  }
}

// Resolve UUID or NNN-slug against the archive. Returns null when nothing
// matches; integrity/malformed errors still throw (fail closed).
export function resolveArchivedTaskRef(ctx, ref) {
  const value = String(ref ?? '').trim();
  if (value === '') return null;
  if (UUID_RE.test(value)) {
    try {
      return getArchivedTaskInfo(ctx, value);
    } catch (e) {
      if (e && e.code === 'TASK_NOT_FOUND') return null;
      throw e;
    }
  }
  const { tasks } = listArchivedTasks(ctx);
  const task = tasks.find((t) => t.slug === value);
  if (!task) return null;
  const { entries } = readArchiveManifest(ctx);
  const entry = entries.find(
    (e) => e.id.toLowerCase() === task.id.toLowerCase()) ?? null;
  return { task, entry };
}

function normalizeArchiveStates(states) {
  const terminals = terminalStates();
  let list;
  if (states === undefined || states === null) {
    list = terminals;
  } else if (typeof states === 'string') {
    list = states.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (Array.isArray(states)) {
    list = states.map((s) => String(s).trim()).filter(Boolean);
  } else {
    throw err('INVALID_ARGS',
      'states must be a comma-separated string or array of state names');
  }
  const known = knownStates();
  const out = [];
  for (const s of list) {
    if (!known.includes(s)) {
      throw err('INVALID_ARGS', `unknown task state '${s}'`);
    }
    if (!terminals.includes(s)) {
      throw err('INVALID_ARGS',
        `archive only accepts terminal states (${terminals.join(', ')}); got '${s}'`);
    }
    if (!out.includes(s)) out.push(s);
  }
  if (out.length === 0) {
    throw err('INVALID_ARGS', 'archive requires at least one terminal state');
  }
  return out;
}

function normalizeIdList(ids, label) {
  if (typeof ids === 'string') {
    return ids.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(ids)) {
    return ids.map((s) => String(s).trim()).filter(Boolean);
  }
  throw err('INVALID_ARGS', `${label} must be a UUID list`);
}

function makeRunId(at) {
  const stamp = String(at).replace(/[:.]/g, '-');
  return `${stamp}-${crypto.randomBytes(4).toString('hex')}`;
}

function readSourcePair(ctx, layout, task) {
  const rels = entryRelPaths(layout, task.id);
  const jsonAbs = resolveInside(ctx.projectRoot, rels.sourceJson,
    'task file');
  const jsonBytes = readRegularFileOrNull(jsonAbs, `task ${task.id}.json`,
    loadLimits().maxDocumentBytes);
  if (jsonBytes === null) {
    throw err('TASK_NOT_FOUND', `task not found: ${task.id}`);
  }
  const parsed = parseTaskDocument(jsonBytes, task.id, jsonAbs);
  const mdAbs = resolveInside(ctx.projectRoot, rels.sourceMd,
    'task doc');
  const mdBytes = readRegularFileOrNull(mdAbs, `task ${task.id}.md`,
    loadLimits().maxDocumentBytes);
  return {
    jsonAbs,
    mdAbs,
    jsonBytes,
    mdBytes,
    json: hashInfo(rels.sourceJson, jsonBytes),
    md: mdBytes === null ? null : hashInfo(rels.sourceMd, mdBytes),
    parsed,
    rels,
  };
}

function checkArchiveDestinationConflict(ctx, rel, expectedHash) {
  const abs = resolveInside(ctx.projectRoot, rel, 'archive destination');
  const existing = readRegularFileOrNull(abs, rel,
    loadLimits().maxDocumentBytes);
  if (existing === null) return { abs, exists: false };
  const hash = sha256Hex(existing);
  if (hash !== expectedHash) {
    throw err('ARCHIVE_CONFLICT',
      `archive destination already exists with different content: ${rel}`);
  }
  return { abs, exists: true };
}

function buildArchivePlan(ctx, options) {
  const layout = archiveLayout(ctx);
  const allowed = normalizeArchiveStates(options.states);
  const { tasks } = listTasks(ctx);
  const manifestInfo = readArchiveManifest(ctx);
  const byId = new Map(tasks.map((t) => [t.id.toLowerCase(), t]));
  const alreadyArchived = [];
  let selected = [];
  if (options.ids !== undefined && options.ids !== null) {
    const rawIds = normalizeIdList(options.ids, 'ids');
    if (rawIds.length === 0) {
      throw err('INVALID_ARGS', 'ids must not be empty');
    }
    const seen = new Set();
    for (const raw of rawIds) {
      if (!UUID_RE.test(raw)) {
        throw err('INVALID_ID', `task id must be a UUID, got: ${raw}`);
      }
      const lower = raw.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      const task = byId.get(lower);
      if (!task) {
        const entry = manifestInfo.entries.find(
          (e) => e.id.toLowerCase() === lower);
        const rel = `${layout.archiveTasksRel}/${lower}.json`;
        const abs = resolveInside(ctx.projectRoot, rel, 'archive destination');
        if (entry || lstatOrNull(abs) !== null) {
          alreadyArchived.push(lower);
          continue;
        }
        throw err('TASK_NOT_FOUND', `task not found: ${raw}`);
      }
      if (!allowed.includes(task.state)) {
        throw err('INVALID_STATE',
          `task ${task.id} is in state ${task.state}; archive accepts only `
          + `terminal states (${allowed.join(', ')})`);
      }
      selected.push(task);
    }
  } else {
    selected = tasks.filter((t) => allowed.includes(t.state));
  }
  const entries = [];
  for (const task of selected) {
    const source = readSourcePair(ctx, layout, task);
    if (!allowed.includes(source.parsed.state)) {
      throw err('INVALID_STATE',
        `task ${task.id} changed to state ${source.parsed.state}`);
    }
    resolveInside(ctx.projectRoot, source.rels.archiveJson,
      'archive destination');
    checkArchiveDestinationConflict(ctx, source.rels.archiveJson,
      source.json.sha256);
    const mdExpected = source.md === null ? null : source.md.sha256;
    if (source.md === null) {
      const strayAbs = resolveInside(ctx.projectRoot, source.rels.archiveMd,
        'archive destination');
      if (lstatOrNull(strayAbs) !== null) {
        throw err('ARCHIVE_CONFLICT',
          `archive document exists without a live source: ${source.rels.archiveMd}`);
      }
    } else {
      checkArchiveDestinationConflict(ctx, source.rels.archiveMd, mdExpected);
    }
    const existingEntry = manifestInfo.entries.find(
      (e) => e.id.toLowerCase() === task.id.toLowerCase());
    if (existingEntry) {
      const sameJson = existingEntry.files.json.sha256 === source.json.sha256
        && existingEntry.files.json.bytes === source.json.bytes;
      const sameMd = (existingEntry.files.md === null && source.md === null)
        || (existingEntry.files.md !== null && source.md !== null
          && existingEntry.files.md.sha256 === source.md.sha256
          && existingEntry.files.md.bytes === source.md.bytes);
      if (!sameJson || !sameMd) {
        throw err('ARCHIVE_CONFLICT',
          `manifest entry for task ${task.id} disagrees with live record`);
      }
    }
    entries.push({
      task, source, existingEntry,
      alreadyArchived: false,
    });
  }
  return { layout, allowed, entries, alreadyArchived, manifestInfo };
}

function publicPlanEntry(entry) {
  return {
    id: entry.task.id,
    title: entry.task.title,
    state: entry.source.parsed.state,
    slug: entry.task.slug ?? null,
    source: { json: entry.source.json, md: entry.source.md },
    archive: {
      json: entry.source.rels.archiveJson,
      md: entry.source.md === null ? null : entry.source.rels.archiveMd,
    },
  };
}

function backupTasksSource(ctx, layout, entries, runId) {
  const backupDirRel = `${layout.backupsRel}/${runId}`;
  const backupDirAbs = resolveInside(ctx.projectRoot, backupDirRel,
    'archive backup');
  mkdirpSync(backupDirAbs);
  const files = [];
  for (const entry of entries) {
    const lower = entry.task.id.toLowerCase();
    const copy = (relName, bytes, expectedHash) => {
      const abs = path.join(backupDirAbs, relName);
      writeFileExclusive(abs, bytes);
      const check = readRegularFileOrNull(abs, `archive backup ${relName}`,
        loadLimits().maxDocumentBytes);
      if (check === null || sha256Hex(check) !== expectedHash) {
        throw err('ARCHIVE_BACKUP_FAILED',
          `backup verification failed for ${relName}`);
      }
      files.push({ file: `${backupDirRel}/${relName}`, sha256: expectedHash,
        bytes: bytes.length });
    };
    copy(`${lower}.json`, entry.source.jsonBytes, entry.source.json.sha256);
    if (entry.source.mdBytes !== null) {
      copy(`${lower}.md`, entry.source.mdBytes, entry.source.md.sha256);
    }
  }
  const backupManifest = {
    schemaVersion: 1,
    runId,
    createdAt: nowIso(),
    files,
  };
  writeFileExclusive(path.join(backupDirAbs, 'backup-manifest.json'),
    JSON.stringify(backupManifest, null, 2) + '\n');
  return { backupDirRel, backupDirAbs, files };
}

function makeArchiveEntry(entry, runId, archivedAt, backupDirRel) {
  const lower = entry.task.id.toLowerCase();
  const rels = entry.source.rels;
  return {
    id: lower,
    state: entry.source.parsed.state,
    slug: entry.task.slug ?? null,
    title: entry.task.title,
    archivedAt,
    runId,
    source: {
      json: rels.sourceJson,
      md: entry.source.md === null ? null : rels.sourceMd,
    },
    files: {
      json: { path: rels.archiveJson, sha256: entry.source.json.sha256,
        bytes: entry.source.json.bytes },
      md: entry.source.md === null ? null : {
        path: rels.archiveMd, sha256: entry.source.md.sha256,
        bytes: entry.source.md.bytes,
      },
    },
    backupDir: backupDirRel,
  };
}

export function archiveTasks(ctx, options = {}) {
  const apply = options.apply === true;
  const at = options.now ?? nowIso();
  if (!apply) {
    const preview = buildArchivePlan(ctx, options);
    return {
      mode: 'dry-run',
      applied: false,
      command: 'task archive',
      states: preview.allowed,
      selected: preview.entries.length,
      archived: 0,
      alreadyArchived: preview.alreadyArchived,
      tasks: preview.entries.map(publicPlanEntry),
      target: {
        tasksDir: preview.layout.archiveTasksRel,
        manifest: preview.layout.manifestRel,
        backupsDir: preview.layout.backupsRel,
      },
      counts: {
        selected: preview.entries.length,
        archived: 0,
        alreadyArchived: preview.alreadyArchived.length,
      },
    };
  }
  const initial = buildArchivePlan(ctx, options);
  const layout = initial.layout;
  if (initial.entries.length === 0) {
    return {
      mode: 'applied',
      applied: false,
      command: 'task archive',
      states: initial.allowed,
      selected: 0,
      archived: 0,
      alreadyArchived: initial.alreadyArchived,
      tasks: [],
      counts: { selected: 0, archived: 0,
        alreadyArchived: initial.alreadyArchived.length },
      note: 'no terminal tasks to archive',
    };
  }
  mkdirpSync(layout.rootAbs);
  const lock = acquireVerifiedLock(
    path.join(layout.rootAbs, ARCHIVE_LOCK_NAME), 'ARCHIVE_LOCKED',
    'another task archive/restore operation holds the archive lock');
  try {
    // Re-plan under the lock so manifest/source checks cannot race a
    // concurrent archive writer.
    const plan = buildArchivePlan(ctx, options);
    if (plan.entries.length === 0) {
      return {
        mode: 'applied',
        applied: false,
        command: 'task archive',
        states: plan.allowed,
        selected: 0,
        archived: 0,
        alreadyArchived: plan.alreadyArchived,
        tasks: [],
        counts: { selected: 0, archived: 0,
          alreadyArchived: plan.alreadyArchived.length },
        note: 'no terminal tasks to archive',
      };
    }
    const runId = makeRunId(at);
    const backup = backupTasksSource(ctx, layout, plan.entries, runId);
    mkdirpSync(layout.archiveTasksAbs);
    const output = [];
    for (const entry of plan.entries) {
      const rels = entry.source.rels;
      const destJsonAbs = resolveInside(ctx.projectRoot, rels.archiveJson,
        'archive destination');
      let destExists = lstatOrNull(destJsonAbs) !== null;
      if (!destExists) {
        writeFileExclusive(destJsonAbs, entry.source.jsonBytes);
      }
      const jsonCheck = readRegularFileOrNull(destJsonAbs,
        `archived task ${entry.task.id}.json`,
        loadLimits().maxDocumentBytes);
      if (jsonCheck === null || sha256Hex(jsonCheck) !== entry.source.json.sha256) {
        throw err('ARCHIVE_INTEGRITY',
          `archived copy verification failed for task ${entry.task.id}`);
      }
      if (entry.source.md !== null) {
        const destMdAbs = resolveInside(ctx.projectRoot, rels.archiveMd,
          'archive destination');
        if (lstatOrNull(destMdAbs) === null) {
          writeFileExclusive(destMdAbs, entry.source.mdBytes);
        }
        const mdCheck = readRegularFileOrNull(destMdAbs,
          `archived task ${entry.task.id}.md`,
          loadLimits().maxDocumentBytes);
        if (mdCheck === null
            || sha256Hex(mdCheck) !== entry.source.md.sha256) {
          throw err('ARCHIVE_INTEGRITY',
            `archived document verification failed for task ${entry.task.id}`);
        }
      }
      output.push({ id: entry.task.id, state: entry.source.parsed.state,
        json: entry.source.json, md: entry.source.md });
    }
    // Prove every live source still matches the bytes we archived before
    // committing the manifest or unlinking anything.
    for (const entry of plan.entries) {
      const sourceNow = readSourcePair(ctx, layout, entry.task);
      if (sourceNow.json.sha256 !== entry.source.json.sha256
          || (entry.source.md === null ? sourceNow.md !== null
            : sourceNow.md === null
              || sourceNow.md.sha256 !== entry.source.md.sha256)) {
        throw err('ARCHIVE_SOURCE_CHANGED',
          `task ${entry.task.id} changed while archiving; nothing unlinked`);
      }
    }
    const byId = new Map(plan.manifestInfo.entries.map(
      (e) => [e.id.toLowerCase(), e]));
    for (const entry of plan.entries) {
      const record = makeArchiveEntry(entry, runId, at, backup.backupDirRel);
      byId.set(record.id.toLowerCase(), record);
    }
    const written = writeArchiveManifest(ctx, layout, [...byId.values()], at);
    let unlinked = 0;
    for (const entry of plan.entries) {
      const rels = entry.source.rels;
      const jsonAbs = resolveInside(ctx.projectRoot, rels.sourceJson,
        'task file');
      const st = lstatOrNull(jsonAbs);
      if (st && st.isFile() && !st.isSymbolicLink()) {
        fs.unlinkSync(jsonAbs);
        unlinked += 1;
      }
      if (entry.source.md !== null) {
        const mdAbs = resolveInside(ctx.projectRoot, rels.sourceMd,
          'task doc');
        const mst = lstatOrNull(mdAbs);
        if (mst && mst.isFile() && !mst.isSymbolicLink()) {
          fs.unlinkSync(mdAbs);
          unlinked += 1;
        }
      }
    }
    return {
      mode: 'applied',
      applied: true,
      command: 'task archive',
      states: plan.allowed,
      selected: plan.entries.length,
      archived: plan.entries.length,
      alreadyArchived: plan.alreadyArchived,
      tasks: output,
      backup: {
        dir: backup.backupDirRel,
        files: backup.files.length,
        verified: true,
        manifest: `${backup.backupDirRel}/backup-manifest.json`,
      },
      manifest: {
        path: layout.manifestRel,
        entries: byId.size,
        sha256: written.sha256,
      },
      counts: {
        selected: plan.entries.length,
        archived: plan.entries.length,
        unlinkedFiles: unlinked,
        alreadyArchived: plan.alreadyArchived.length,
      },
    };
  } finally {
    try { releaseVerifiedLock(lock); } catch { /* best effort */ }
  }
}

function failingPreflight(msg) {
  return err('ARCHIVE_INTEGRITY', msg);
}

function buildRestorePlan(ctx, options) {
  const layout = archiveLayout(ctx);
  const all = options.all === true;
  const rawIds = options.ids === undefined || options.ids === null
    ? [] : normalizeIdList(options.ids, 'ids');
  if (all && rawIds.length > 0) {
    throw err('INVALID_ARGS', 'restore accepts either ids or all, not both');
  }
  if (!all && rawIds.length === 0) {
    throw err('INVALID_ARGS', 'restore requires an id or --all');
  }
  const manifestInfo = readArchiveManifest(ctx);
  let requested;
  if (all) {
    requested = manifestInfo.entries.map((e) => e.id.toLowerCase());
  } else {
    const seen = new Set();
    requested = [];
    for (const raw of rawIds) {
      if (!UUID_RE.test(raw)) {
        throw err('INVALID_ID', `task id must be a UUID, got: ${raw}`);
      }
      const lower = raw.toLowerCase();
      if (!seen.has(lower)) { seen.add(lower); requested.push(lower); }
    }
  }
  const plan = [];
  for (const lower of requested) {
    const entry = manifestInfo.entries.find(
      (e) => e.id.toLowerCase() === lower);
    if (!entry) {
      throw err('ARCHIVE_NOT_FOUND', `no archived task matches '${lower}'`);
    }
    const rels = entryRelPaths(layout, entry.id);
    const archiveJsonAbs = resolveInside(ctx.projectRoot, rels.archiveJson,
      'archived task');
    const archiveMdAbs = resolveInside(ctx.projectRoot, rels.archiveMd,
      'archived task doc');
    const liveJsonAbs = resolveInside(ctx.projectRoot, rels.sourceJson,
      'task file');
    const liveMdAbs = resolveInside(ctx.projectRoot, rels.sourceMd,
      'task doc');
    const archiveJson = readRegularFileOrNull(archiveJsonAbs,
      `archived task ${lower}.json`, loadLimits().maxDocumentBytes);
    const liveJson = readRegularFileOrNull(liveJsonAbs,
      `task ${lower}.json`, loadLimits().maxDocumentBytes);
    const liveJsonHash = liveJson === null ? null : sha256Hex(liveJson);
    const liveMatchesJson = liveJson !== null
      && liveJsonHash === entry.files.json.sha256
      && liveJson.length === entry.files.json.bytes;
    if (liveJson !== null && !liveMatchesJson) {
      throw err('RESTORE_CONFLICT',
        `live task file already exists with different content: ${lower}`);
    }
    let archiveBytes = archiveJson;
    if (archiveBytes === null) {
      if (!liveMatchesJson) {
        throw failingPreflight(
          `archived task ${lower} is missing from the archive`);
      }
    } else {
      if (sha256Hex(archiveBytes) !== entry.files.json.sha256
          || archiveBytes.length !== entry.files.json.bytes) {
        throw failingPreflight(
          `archived task ${lower} does not match its manifest hash`);
      }
      parseTaskDocument(archiveBytes, lower, archiveJsonAbs);
    }
    let mdArchiveBytes = null;
    let mdLiveMatches = false;
    if (entry.files.md !== null) {
      const archiveMd = readRegularFileOrNull(archiveMdAbs,
        `archived task ${lower}.md`, loadLimits().maxDocumentBytes);
      const liveMd = readRegularFileOrNull(liveMdAbs,
        `task ${lower}.md`, loadLimits().maxDocumentBytes);
      const liveMdHash = liveMd === null ? null : sha256Hex(liveMd);
      mdLiveMatches = liveMd !== null
        && liveMdHash === entry.files.md.sha256
        && liveMd.length === entry.files.md.bytes;
      if (liveMd !== null && !mdLiveMatches) {
        throw err('RESTORE_CONFLICT',
          `live task document already exists with different content: ${lower}.md`);
      }
      if (archiveMd === null) {
        if (!mdLiveMatches) {
          throw failingPreflight(
            `archived task document ${lower}.md is missing from the archive`);
        }
      } else {
        if (sha256Hex(archiveMd) !== entry.files.md.sha256
            || archiveMd.length !== entry.files.md.bytes) {
          throw failingPreflight(
            `archived task document ${lower}.md does not match its manifest hash`);
        }
        mdArchiveBytes = archiveMd;
      }
    } else {
      const strayArchiveMd = lstatOrNull(archiveMdAbs);
      if (strayArchiveMd !== null) {
        throw failingPreflight(
          `unexpected archived document ${lower}.md is not in the manifest`);
      }
    }
    plan.push({
      entry,
      rels,
      archiveJsonAbs,
      archiveMdAbs,
      liveJsonAbs,
      liveMdAbs,
      archiveJsonBytes: archiveBytes,
      archiveMdBytes: mdArchiveBytes,
      alreadyLiveJson: liveMatchesJson,
      alreadyLiveMd: mdLiveMatches,
    });
  }
  return { layout, manifestInfo, plan };
}

function describeRestoreEntry(item) {
  return {
    id: item.entry.id,
    state: item.entry.state,
    title: item.entry.title,
    archivedAt: item.entry.archivedAt,
    sha256: {
      json: item.entry.files.json.sha256,
      md: item.entry.files.md === null ? null : item.entry.files.md.sha256,
    },
    archive: {
      json: item.rels.archiveJson,
      md: item.entry.files.md === null ? null : item.rels.archiveMd,
    },
    live: {
      json: item.rels.sourceJson,
      md: item.entry.files.md === null ? null : item.rels.sourceMd,
    },
    alreadyLive: item.alreadyLiveJson
      && (item.entry.files.md === null || item.alreadyLiveMd),
  };
}

export function restoreTasks(ctx, options = {}) {
  const apply = options.apply === true;
  const at = options.now ?? nowIso();
  const preview = buildRestorePlan(ctx, options);
  if (!apply) {
    return {
      mode: 'dry-run',
      applied: false,
      command: 'task restore',
      selected: preview.plan.length,
      restored: 0,
      tasks: preview.plan.map(describeRestoreEntry),
      counts: { selected: preview.plan.length, restored: 0 },
    };
  }
  if (preview.plan.length === 0) {
    return {
      mode: 'applied',
      applied: false,
      command: 'task restore',
      selected: 0,
      restored: 0,
      tasks: [],
      counts: { selected: 0, restored: 0 },
      note: 'no archived tasks to restore',
    };
  }
  const layout = preview.layout;
  mkdirpSync(layout.rootAbs);
  const lock = acquireVerifiedLock(
    path.join(layout.rootAbs, ARCHIVE_LOCK_NAME), 'ARCHIVE_LOCKED',
    'another task archive/restore operation holds the archive lock');
  try {
    const plan = buildRestorePlan(ctx, options);
    if (plan.plan.length === 0) {
      return {
        mode: 'applied', applied: false, command: 'task restore',
        selected: 0, restored: 0, tasks: [],
        counts: { selected: 0, restored: 0 },
        note: 'no archived tasks to restore',
      };
    }
    mkdirpSync(layout.tasksDirAbs);
    for (const item of plan.plan) {
      if (!item.alreadyLiveJson) {
        try {
          writeFileExclusive(item.liveJsonAbs, item.archiveJsonBytes);
        } catch (e) {
          if (!e || e.code !== 'EEXIST') throw e;
          const current = readRegularFileOrNull(item.liveJsonAbs,
            `task ${item.entry.id}.json`, loadLimits().maxDocumentBytes);
          if (current === null
              || sha256Hex(current) !== item.entry.files.json.sha256) {
            throw err('RESTORE_CONFLICT',
              `live task file appeared during restore: ${item.entry.id}`);
          }
        }
      }
      const liveCheck = readRegularFileOrNull(item.liveJsonAbs,
        `task ${item.entry.id}.json`, loadLimits().maxDocumentBytes);
      if (liveCheck === null
          || sha256Hex(liveCheck) !== item.entry.files.json.sha256
          || liveCheck.length !== item.entry.files.json.bytes) {
        throw failingPreflight(
          `restored task ${item.entry.id} failed hash verification`);
      }
      if (item.entry.files.md !== null && !item.alreadyLiveMd) {
        try {
          writeFileExclusive(item.liveMdAbs, item.archiveMdBytes);
        } catch (e) {
          if (!e || e.code !== 'EEXIST') throw e;
          const current = readRegularFileOrNull(item.liveMdAbs,
            `task ${item.entry.id}.md`, loadLimits().maxDocumentBytes);
          if (current === null
              || sha256Hex(current) !== item.entry.files.md.sha256) {
            throw err('RESTORE_CONFLICT',
              `live task document appeared during restore: ${item.entry.id}`);
          }
        }
        const mdCheck = readRegularFileOrNull(item.liveMdAbs,
          `task ${item.entry.id}.md`, loadLimits().maxDocumentBytes);
        if (mdCheck === null
            || sha256Hex(mdCheck) !== item.entry.files.md.sha256
            || mdCheck.length !== item.entry.files.md.bytes) {
          throw failingPreflight(
            `restored task document ${item.entry.id} failed hash verification`);
        }
      }
    }
    const restoredIds = new Set(plan.plan.map(
      (item) => item.entry.id.toLowerCase()));
    const remaining = plan.manifestInfo.entries.filter(
      (e) => !restoredIds.has(e.id.toLowerCase()));
    const written = writeArchiveManifest(ctx, layout, remaining, at);
    for (const item of plan.plan) {
      for (const abs of [item.archiveJsonAbs, item.archiveMdAbs]) {
        const st = lstatOrNull(abs);
        if (st && st.isFile() && !st.isSymbolicLink()) {
          fs.unlinkSync(abs);
        }
      }
    }
    return {
      mode: 'applied',
      applied: true,
      command: 'task restore',
      selected: plan.plan.length,
      restored: plan.plan.length,
      tasks: plan.plan.map(describeRestoreEntry),
      manifest: {
        path: layout.manifestRel,
        entries: remaining.length,
        sha256: written.sha256,
      },
      counts: {
        selected: plan.plan.length,
        restored: plan.plan.length,
        remainingArchived: remaining.length,
      },
    };
  } finally {
    try { releaseVerifiedLock(lock); } catch { /* best effort */ }
  }
}

// Integrity audit over the archive manifest: every listed record and
// document must exist and match its recorded hash, and every verified backup
// byte must match too. Unlisted task-shaped files under archive/tasks are
// reported as well (nothing silently orphaned).
export function verifyArchive(ctx, { verifyBackup = true } = {}) {
  const layout = archiveLayout(ctx);
  const info = readArchiveManifest(ctx);
  const out = {
    exists: info.exists,
    ok: true,
    entries: info.entries.length,
    missing: [],
    mismatched: [],
    unlisted: [],
    backupMissing: [],
    backupMismatched: [],
  };
  if (!info.exists) return out;
  const listed = new Set(info.entries.map((e) => e.id.toLowerCase()));
  for (const entry of info.entries) {
    const lower = entry.id.toLowerCase();
    const rels = entryRelPaths(layout, entry.id);
    const checkFile = (rel, expected, label) => {
      const abs = resolveInside(ctx.projectRoot, rel, label);
      let bytes;
      try {
        bytes = readRegularFileOrNull(abs, label,
          loadLimits().maxDocumentBytes);
      } catch (e) {
        out.mismatched.push({ id: lower, file: rel, error: e.code ?? 'ERROR' });
        return;
      }
      if (bytes === null) {
        out.missing.push({ id: lower, file: rel });
        return;
      }
      if (sha256Hex(bytes) !== expected.sha256
          || bytes.length !== expected.bytes) {
        out.mismatched.push({ id: lower, file: rel,
          error: 'HASH_MISMATCH' });
      }
    };
    checkFile(rels.archiveJson, entry.files.json, `archived task ${lower}`);
    if (entry.files.md !== null) {
      checkFile(rels.archiveMd, entry.files.md,
        `archived task document ${lower}`);
    }
    if (verifyBackup) {
      const backupDirAbs = resolveInside(ctx.projectRoot, entry.backupDir,
        'archive backup');
      const backupJsonRel = `${entry.backupDir}/${lower}.json`;
      const backupJsonAbs = resolveInside(ctx.projectRoot, backupJsonRel,
        'archive backup');
      const bst = lstatOrNull(backupDirAbs);
      if (!bst || !bst.isDirectory() || bst.isSymbolicLink()) {
        out.backupMissing.push({ id: lower, file: entry.backupDir });
      } else {
        let bytes = null;
        try {
          bytes = readRegularFileOrNull(backupJsonAbs,
            `archive backup ${lower}.json`,
            loadLimits().maxDocumentBytes);
        } catch (e) {
          out.backupMismatched.push({ id: lower, file: backupJsonRel,
            error: e.code ?? 'ERROR' });
        }
        if (bytes === null) {
          if (!out.backupMismatched.some((x) => x.id === lower
              && x.file === backupJsonRel)) {
            out.backupMissing.push({ id: lower, file: backupJsonRel });
          }
        } else if (sha256Hex(bytes) !== entry.files.json.sha256
            || bytes.length !== entry.files.json.bytes) {
          out.backupMismatched.push({ id: lower, file: backupJsonRel,
            error: 'HASH_MISMATCH' });
        }
        if (entry.files.md !== null) {
          const backupMdRel = `${entry.backupDir}/${lower}.md`;
          const backupMdAbs = resolveInside(ctx.projectRoot, backupMdRel,
            'archive backup');
          let md = null;
          try {
            md = readRegularFileOrNull(backupMdAbs,
              `archive backup ${lower}.md`, loadLimits().maxDocumentBytes);
          } catch (e) {
            out.backupMismatched.push({ id: lower, file: backupMdRel,
              error: e.code ?? 'ERROR' });
          }
          if (md === null) {
            if (!out.backupMismatched.some((x) => x.id === lower
                && x.file === backupMdRel)) {
              out.backupMissing.push({ id: lower, file: backupMdRel });
            }
          } else if (sha256Hex(md) !== entry.files.md.sha256
              || md.length !== entry.files.md.bytes) {
            out.backupMismatched.push({ id: lower, file: backupMdRel,
              error: 'HASH_MISMATCH' });
          }
        }
      }
    }
  }
  const st = lstatOrNull(layout.archiveTasksAbs);
  if (st && st.isDirectory() && !st.isSymbolicLink()) {
    const names = fs.readdirSync(layout.archiveTasksAbs, { withFileTypes: true });
    for (const dirent of names) {
      if (!dirent.isFile() || !dirent.name.endsWith('.json')) continue;
      const stem = dirent.name.slice(0, -'.json'.length);
      if (!UUID_RE.test(stem)) continue;
      if (!listed.has(stem.toLowerCase())) {
        out.unlisted.push(`${layout.archiveTasksRel}/${dirent.name}`);
      }
    }
  }
  out.ok = out.missing.length === 0 && out.mismatched.length === 0
    && out.unlisted.length === 0 && out.backupMissing.length === 0
    && out.backupMismatched.length === 0;
  return out;
}

// Summary surfaced by task archive --verify / audit reads without loading
// every archived task record.
export function archiveStatus(ctx) {
  const layout = archiveLayout(ctx);
  const info = readArchiveManifest(ctx);
  const byState = {};
  for (const entry of info.entries) {
    byState[entry.state] = (byState[entry.state] ?? 0) + 1;
  }
  return {
    archiveDir: layout.archiveTasksRel,
    manifest: layout.manifestRel,
    manifestExists: info.exists,
    entries: info.entries.length,
    byState,
    backupsDir: layout.backupsRel,
    updatedAt: info.manifest.updatedAt,
  };
}
