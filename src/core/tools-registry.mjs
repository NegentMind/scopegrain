// SPDX-License-Identifier: Apache-2.0
// Project tools registry (f2-tools-registry): a closed, versioned JSON
// manifest of the project's own helper scripts under
// <configDir>/tools/tools.json. Every record names one entry file inside
// the project and pins its content hash; the hash is ALWAYS derived here
// from the real file bytes, never accepted from a caller. The registry is
// inert data: nothing in it is ever executed by this module.
//
// Operations: list, show (by id or name), register, remove (by id or name)
// and discover (scan the scratch scripts dir and the project scripts/
// directory for executable candidates, reporting unregistered entries and
// registered entries whose hash changed). Mutations are lock-guarded and
// published with a same-directory temp + verified rename, so a reader
// never sees a half-written store.
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  removeIfExists, writeFileExclusive,
} from './fsx.mjs';
import {
  configRel, mkdirpVerified, renameInsideVerified, resolveInside,
  toCanonicalRelative,
} from './paths.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { loadLimits } from './policy.mjs';

export const TOOLS_REGISTRY_NAME = 'tools/tools.json';
export const TOOLS_SCHEMA_VERSION = 1;

// Extension -> language. Discovery only walks executable extensions; a
// registration of any other extension is still allowed, it just carries no
// derived language (the record key is optional).
export const TOOL_LANGUAGES = Object.freeze({
  '.mjs': 'javascript',
  '.js': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.ps1': 'powershell',
  '.sh': 'shell',
});
export const DISCOVER_EXTENSIONS = Object.freeze(Object.keys(TOOL_LANGUAGES));

const STORE_KEYS = new Set(['schemaVersion', 'tools']);
const RECORD_KEYS = new Set([
  'id', 'name', 'purpose', 'entry', 'sha256', 'language',
  'createdAt', 'updatedAt',
]);
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
export const MAX_TOOLS = 256;
const MAX_PURPOSE_CHARS = 512;
const MAX_DISCOVER_FILES = 512;
const MAX_DISCOVER_DEPTH = 4;
const MAX_DIR_ENTRIES = 256;

function isCanonTime(value) {
  if (typeof value !== 'string') return false;
  const t = Date.parse(value);
  return !Number.isNaN(t) && new Date(t).toISOString() === value;
}

function malformed(message) {
  return err('TOOLS_STORE_MALFORMED', message);
}

export function toolsRegistryRel(ctx) {
  return configRel(ctx, TOOLS_REGISTRY_NAME);
}

export function toolsRegistryAbs(ctx) {
  return resolveInside(
    ctx.projectRoot, toolsRegistryRel(ctx), 'tools registry');
}

// Language derived from the entry extension; null for anything unknown.
export function languageForEntry(entryRel) {
  if (typeof entryRel !== 'string') return null;
  return TOOL_LANGUAGES[path.posix.extname(entryRel).toLowerCase()] ?? null;
}

// One validated record: exact key set, canonical identity fields and a
// coherent language (only ever the extension-derived one). Hand-edited
// bytes fail validation instead of being honored.
export function validateToolRecord(rec, label = 'tool record') {
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) {
    throw malformed(`${label} is not an object`);
  }
  for (const key of Object.keys(rec)) {
    if (!RECORD_KEYS.has(key)) {
      throw malformed(`${label} has unknown key '${key}'`);
    }
  }
  const ok = UUID_RE.test(rec.id || '')
    && NAME_RE.test(rec.name || '')
    && typeof rec.purpose === 'string'
    && rec.purpose.trim() !== ''
    && rec.purpose === rec.purpose.trim()
    && rec.purpose.length <= MAX_PURPOSE_CHARS
    && !CONTROL_CHARS.test(rec.purpose)
    && typeof rec.entry === 'string' && rec.entry !== ''
    && HASH_RE.test(rec.sha256 || '')
    && isCanonTime(rec.createdAt)
    && isCanonTime(rec.updatedAt)
    && rec.updatedAt >= rec.createdAt;
  if (!ok) throw malformed(`${label} has invalid fields`);
  let canonical;
  try {
    canonical = toCanonicalRelative(rec.entry, `${label} entry`);
  } catch (e) {
    throw malformed(`${label} entry is invalid: ${e.message}`);
  }
  if (canonical !== rec.entry) {
    throw malformed(`${label} entry is not canonical: ${rec.entry}`);
  }
  if (rec.language !== undefined) {
    const derived = languageForEntry(rec.entry);
    if (derived === null || rec.language !== derived) {
      throw malformed(`${label} language does not match its entry extension`);
    }
  }
  return rec;
}

export function validateToolsStore(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw malformed('tools registry is not an object');
  }
  for (const key of Object.keys(doc)) {
    if (!STORE_KEYS.has(key)) {
      throw malformed(`tools registry has unknown key '${key}'`);
    }
  }
  if (doc.schemaVersion !== TOOLS_SCHEMA_VERSION
      || !Array.isArray(doc.tools) || doc.tools.length > MAX_TOOLS) {
    throw malformed('tools registry has invalid fields');
  }
  const ids = new Set();
  const names = new Set();
  for (const rec of doc.tools) {
    validateToolRecord(rec);
    if (ids.has(rec.id)) throw malformed(`duplicate tool id '${rec.id}'`);
    if (names.has(rec.name)) throw malformed(`duplicate tool name '${rec.name}'`);
    ids.add(rec.id);
    names.add(rec.name);
  }
  return doc;
}

function emptyStore() {
  return { schemaVersion: TOOLS_SCHEMA_VERSION, tools: [] };
}

function readStore(ctx) {
  const abs = toolsRegistryAbs(ctx);
  const rel = toolsRegistryRel(ctx);
  const st = lstatOrNull(abs);
  if (!st) return { abs, rel, exists: false, doc: emptyStore() };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('SYMLINK_REJECTED',
      `tools registry must be a regular file, never a link: ${rel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', `tools registry exceeds the document limit: ${rel}`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'TOOLS_STORE_MALFORMED', `tools registry: ${rel}`);
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw malformed(`tools registry is not valid JSON: ${rel}`);
  }
  return { abs, rel, exists: true, doc: validateToolsStore(doc) };
}

function hashEntryAbs(ctx, entryRel) {
  const abs = resolveInside(ctx.projectRoot, entryRel, 'tool entry');
  const st = lstatOrNull(abs);
  if (!st) {
    throw err('TOOL_ENTRY_NOT_FOUND', `tool entry not found: ${entryRel}`);
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('TOOL_ENTRY_REJECTED',
      `tool entry must be a regular file, never a link: ${entryRel}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('TOOL_ENTRY_TOO_LARGE',
      `tool entry exceeds the document limit: ${entryRel}`);
  }
  return crypto.createHash('sha256').update(limited.content).digest('hex');
}

// Mutations go through an exclusive lock plus atomic temp+rename. A
// dry-run preview is never trusted: every apply re-reads and re-validates
// the current store and re-hashes the real entry bytes.
function withStoreLock(ctx, fn) {
  const abs = toolsRegistryAbs(ctx);
  mkdirpVerified(ctx.projectRoot, path.dirname(abs));
  const lock = acquireVerifiedLock(`${abs}.lock`, 'TOOLS_LOCKED',
    'tools registry is locked by another live operation');
  let tmpPath = null;
  let tmpOwned = false;
  let result;
  let failure;
  try {
    const current = readStore(ctx).doc;
    const out = fn(current);
    if (out.doc !== null) {
      const serialized = Buffer.from(JSON.stringify(out.doc, null, 2) + '\n');
      if (serialized.length > loadLimits().maxDocumentBytes) {
        throw err('DOCUMENT_TOO_LARGE',
          'mutated tools registry would exceed the document limit');
      }
      validateToolsStore(JSON.parse(serialized.toString('utf8')));
      tmpPath = `${abs}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      writeFileExclusive(tmpPath, serialized);
      tmpOwned = true;
      renameInsideVerified(ctx.projectRoot, tmpPath, abs);
      tmpOwned = false;
    }
    result = out.result;
  } catch (e) {
    failure = e;
  } finally {
    if (tmpOwned) removeIfExists(tmpPath);
    try {
      releaseVerifiedLock(lock); // unlinks only the lock proven ours
    } catch (e) {
      if (!failure) failure = e; // a domain failure is never masked
    }
  }
  if (failure) throw failure;
  return result;
}

function closedInput(input, keys, label) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_TOOL_INPUT', `${label} must be an object`);
  }
  for (const key of Object.keys(input)) {
    if (!keys.includes(key)) {
      throw err('INVALID_TOOL_INPUT', `${label} has unknown key '${key}'`);
    }
  }
  return input;
}

function registerSpec(input) {
  const opts = closedInput(input, ['name', 'purpose', 'entry'], 'register options');
  if (typeof opts.name !== 'string' || !NAME_RE.test(opts.name)) {
    throw err('INVALID_TOOL_INPUT',
      'name must be a lowercase slug (letters, digits, dot, dash, '
      + `underscore; 1..64 chars): ${opts.name}`);
  }
  const purpose = typeof opts.purpose === 'string'
    ? opts.purpose.trim() : '';
  if (purpose === '' || purpose.length > MAX_PURPOSE_CHARS
      || CONTROL_CHARS.test(purpose)) {
    throw err('INVALID_TOOL_INPUT',
      `purpose must be a non-empty string of at most ${MAX_PURPOSE_CHARS} `
      + 'chars without control characters');
  }
  let entry;
  try {
    entry = toCanonicalRelative(opts.entry, 'tool entry');
  } catch (e) {
    throw err('INVALID_TOOL_INPUT', `entry is invalid: ${e.message}`);
  }
  return { name: opts.name, purpose, entry };
}

function buildRecord(spec, sha256, at) {
  const language = languageForEntry(spec.entry);
  return {
    id: crypto.randomUUID(),
    name: spec.name,
    purpose: spec.purpose,
    entry: spec.entry,
    sha256,
    ...(language !== null ? { language } : {}),
    createdAt: at,
    updatedAt: at,
  };
}

function filePreview(rel, exists) {
  return { rel, action: exists ? 'update' : 'create' };
}

function findTool(doc, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') {
    throw err('INVALID_TOOL_INPUT', 'id or name is required');
  }
  // Id first: a user-chosen name can never shadow a generated UUID.
  const rec = doc.tools.find((t) => t.id === ref)
    ?? doc.tools.find((t) => t.name === ref);
  if (!rec) throw err('TOOL_NOT_FOUND', `tool not found: ${ref}`);
  return rec;
}

// --- read operations -------------------------------------------------------

export function listTools(ctx) {
  const { rel, exists, doc } = readStore(ctx);
  return {
    store: rel,
    exists,
    schemaVersion: doc.schemaVersion,
    tools: [...doc.tools].sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
}

// One record plus live entry status: a stored hash is a pin, not a claim
// that the file still matches it.
export function showTool(ctx, ref) {
  const { rel, doc } = readStore(ctx);
  const tool = findTool(doc, ref);
  let entryStatus = { exists: false, changed: null, currentSha256: null };
  try {
    const current = hashEntryAbs(ctx, tool.entry);
    entryStatus = {
      exists: true, changed: current !== tool.sha256, currentSha256: current,
    };
  } catch (e) {
    if (e.code !== 'TOOL_ENTRY_NOT_FOUND' && e.code !== 'TOOL_ENTRY_REJECTED'
        && e.code !== 'TOOL_ENTRY_TOO_LARGE') {
      throw e;
    }
    entryStatus = {
      exists: e.code !== 'TOOL_ENTRY_NOT_FOUND',
      changed: null, currentSha256: null,
      issue: e.code,
    };
  }
  return { store: rel, tool, entryStatus };
}

// --- register --------------------------------------------------------------

export function prepareRegisterTool(ctx, input) {
  const spec = registerSpec(input);
  const { rel, exists, doc } = readStore(ctx);
  if (doc.tools.some((t) => t.name === spec.name)) {
    throw err('TOOL_EXISTS', `tool name already registered: ${spec.name}`);
  }
  const sha256 = hashEntryAbs(ctx, spec.entry);
  const tool = buildRecord(spec, sha256, new Date().toISOString());
  return { tool, store: rel, file: filePreview(rel, exists) };
}

export function applyRegisterTool(ctx, input) {
  const spec = registerSpec(input);
  return withStoreLock(ctx, (current) => {
    if (current.tools.some((t) => t.name === spec.name)) {
      throw err('TOOL_EXISTS', `tool name already registered: ${spec.name}`);
    }
    if (current.tools.length >= MAX_TOOLS) {
      throw err('TOOL_LIMIT', `tools registry holds ${MAX_TOOLS} tools`);
    }
    // The hash always comes from the real file bytes at write time.
    const sha256 = hashEntryAbs(ctx, spec.entry);
    const tool = buildRecord(spec, sha256, new Date().toISOString());
    return {
      doc: {
        schemaVersion: TOOLS_SCHEMA_VERSION,
        tools: [...current.tools, tool],
      },
      result: {
        tool, store: toolsRegistryRel(ctx),
        file: filePreview(toolsRegistryRel(ctx),
          lstatOrNull(toolsRegistryAbs(ctx)) !== null),
        added: true,
      },
    };
  });
}

// --- remove ----------------------------------------------------------------

export function prepareRemoveTool(ctx, ref) {
  const { rel, doc } = readStore(ctx);
  const tool = findTool(doc, ref);
  return { tool, store: rel, file: filePreview(rel, true) };
}

export function applyRemoveTool(ctx, ref) {
  return withStoreLock(ctx, (current) => {
    const tool = findTool(current, ref);
    return {
      doc: {
        schemaVersion: TOOLS_SCHEMA_VERSION,
        tools: current.tools.filter((t) => t.id !== tool.id),
      },
      result: {
        tool, removed: true, store: toolsRegistryRel(ctx),
        file: filePreview(toolsRegistryRel(ctx), true),
      },
    };
  });
}

// --- discover --------------------------------------------------------------

function byName(a, b) {
  if (a.name < b.name) return -1;
  return a.name > b.name ? 1 : 0;
}

// Executable-name candidate for an entry: basename slug, lowercased.
export function toolNameFromEntry(entryRel) {
  const base = path.posix.basename(
    entryRel, path.posix.extname(entryRel));
  const slug = base.toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-.]+$/, '')
    .slice(0, 64);
  return slug === '' ? 'tool' : slug;
}

function discoveryRoots(ctx) {
  const roots = [];
  const scratch = ctx.config?.paths?.scratch;
  if (typeof scratch === 'string' && scratch.trim() !== '') {
    roots.push(`${toCanonicalRelative(scratch, 'paths.scratch')}/scripts`);
  }
  roots.push('scripts');
  return [...new Set(roots)];
}

// Bounded, deterministic walk of the discovery roots. Symlinks (files and
// dirs) are skipped, never followed; the file cap bounds hashing work.
// Oversized or unreadable candidates are declared, never silently dropped
// and never allowed to abort the whole scan.
function scanProjectEntries(ctx) {
  const found = [];
  const skipped = [];
  const seen = new Set();
  const walk = (dirAbs, depth) => {
    if (depth > MAX_DISCOVER_DEPTH || found.length >= MAX_DISCOVER_FILES) return;
    const { entries } = readDirBounded(dirAbs, MAX_DIR_ENTRIES);
    for (const d of [...entries].sort(byName)) {
      if (found.length >= MAX_DISCOVER_FILES) return;
      if (d.isSymbolicLink()) continue;
      const abs = path.join(dirAbs, d.name);
      if (d.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      if (!d.isFile()) continue;
      if (!DISCOVER_EXTENSIONS.includes(
        path.extname(d.name).toLowerCase())) continue;
      const entry = path.relative(ctx.projectRoot, abs)
        .split(path.sep).join('/');
      if (seen.has(entry)) continue;
      seen.add(entry);
      let limited;
      try {
        limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
      } catch {
        skipped.push({ entry, reason: 'read-failed' });
        continue;
      }
      if (limited.exceeded) {
        skipped.push({ entry, reason: 'too-large' });
        continue;
      }
      found.push({
        entry,
        name: toolNameFromEntry(entry),
        language: languageForEntry(entry),
        sha256: crypto.createHash('sha256')
          .update(limited.content).digest('hex'),
      });
    }
  };
  for (const rel of discoveryRoots(ctx)) {
    const abs = resolveInside(ctx.projectRoot, rel, 'tools discovery root');
    const st = lstatOrNull(abs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    walk(abs, 0);
  }
  return {
    candidates: found.sort((a, b) => (a.entry < b.entry ? -1 : 1)),
    skipped,
  };
}

// Read-only scan: partitions the executable candidates into unregistered
// entries and registered entries whose stored hash no longer matches the
// file. Writes nothing.
export function discoverTools(ctx) {
  const { rel, doc } = readStore(ctx);
  const byEntry = new Map(doc.tools.map((t) => [t.entry, t]));
  const unregistered = [];
  const changed = [];
  const { candidates, skipped } = scanProjectEntries(ctx);
  for (const candidate of candidates) {
    const rec = byEntry.get(candidate.entry);
    if (!rec) {
      unregistered.push(candidate);
    } else if (rec.sha256 !== candidate.sha256) {
      changed.push({
        id: rec.id, name: rec.name, entry: rec.entry,
        storedSha256: rec.sha256, currentSha256: candidate.sha256,
      });
    }
  }
  return {
    store: rel,
    scanned: candidates.length,
    unregistered,
    changed,
    skipped,
  };
}

// --apply for discover: registers every unregistered candidate under its
// derived name (skipping name conflicts) and refreshes the hash of changed
// registered entries. Re-scans and re-hashes inside the lock.
export function applyDiscoveredTools(ctx) {
  return withStoreLock(ctx, (current) => {
    const { candidates, skipped: scanSkipped } = scanProjectEntries(ctx);
    const now = new Date().toISOString();
    const tools = [...current.tools];
    const registered = [];
    const refreshed = [];
    const skipped = [...scanSkipped];
    let unchanged = 0;
    for (const candidate of candidates) {
      const index = tools.findIndex((t) => t.entry === candidate.entry);
      if (index >= 0) {
        const rec = tools[index];
        if (rec.sha256 === candidate.sha256) {
          unchanged += 1;
          continue;
        }
        const next = {
          ...rec,
          sha256: candidate.sha256,
          ...(candidate.language !== null ? { language: candidate.language } : {}),
          updatedAt: now >= rec.createdAt ? now : rec.createdAt,
        };
        tools[index] = next;
        refreshed.push(next);
        continue;
      }
      if (tools.some((t) => t.name === candidate.name)) {
        skipped.push({
          entry: candidate.entry, name: candidate.name,
          reason: 'name-conflict',
        });
        continue;
      }
      if (tools.length >= MAX_TOOLS) {
        skipped.push({
          entry: candidate.entry, name: candidate.name, reason: 'limit',
        });
        continue;
      }
      const rec = {
        id: crypto.randomUUID(),
        name: candidate.name,
        purpose: 'discovered',
        entry: candidate.entry,
        sha256: candidate.sha256,
        ...(candidate.language !== null ? { language: candidate.language } : {}),
        createdAt: now,
        updatedAt: now,
      };
      tools.push(rec);
      registered.push(rec);
    }
    return {
      doc: registered.length > 0 || refreshed.length > 0
        ? { schemaVersion: TOOLS_SCHEMA_VERSION, tools } : null,
      result: {
        store: toolsRegistryRel(ctx),
        registered, refreshed, skipped, unchanged,
      },
    };
  });
}
