// SPDX-License-Identifier: Apache-2.0
// Distribution machinery (spec-kit catalog/bundle/extension/preset
// parity), constrained to local file:// sources — the remote boundary is
// CLOSED by design, not deferred: http(s) catalog URIs validate their
// shape but refuse at load (REMOTE_CATALOG_UNSUPPORTED), and no inert
// "future remote" flags exist. Everything here is declarative:
// validation, composition and planning; never download or execute.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { assertSafeId } from './identifiers.mjs';
import { configRel, isInside, resolveInside } from './paths.mjs';
import {
  CATALOG_TIERS, ID_RE, loadCatalog, loadWorkspaceCatalog,
} from './catalog.mjs';
import {
  applyJournaledCreation, applyJournaledRecordUpdate,
} from './journal.mjs';
import { bindWorkspace, getWorkspace } from './workspaces.mjs';
import {
  lstatOrNull, readFileLimited, decodeUtf8Strict,
  renameSyncWithRetry } from './fsx.mjs';
import { loadLimits } from './policy.mjs';
import {
  SECRET_INGEST_CODE, secretPatternTag,
} from './secret-patterns.mjs';
import {
  acquireVerifiedLock, releaseVerifiedLock,
} from './locks.mjs';
import {
  ECC_TARGET_KINDS, classifyEccNature, convertEccSnapshot,
  eccLicenseState, eccNoticeGroup, sniffHeader,
} from './ecc-converter.mjs';

const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const OPS = new Set(['replace', 'prepend', 'append', 'wrap',
  'replace-section']);

// ---- D7: catalog submission validation ---------------------------------
// {id, version, source:{uri, sha256}, description?}
export function validateSubmission(doc, label = 'submission', extraKeys = []) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw err('INVALID_VALUE', `${label} must be an object`);
  }
  for (const k of Object.keys(doc)) {
    if (!['schemaVersion', 'id', 'version', 'source', 'description',
      'entries', ...extraKeys].includes(k)) {
      throw err('UNKNOWN_KEY', `${label} has unknown key '${k}'`);
    }
  }
  assertSafeId(doc.id, `${label}.id`);
  if (!SEMVER_RE.test(doc.version ?? '')) {
    throw err('INVALID_VALUE', `${label}.version must be semver x.y.z`);
  }
  const s = doc.source;
  if (s === null || typeof s !== 'object' || typeof s.uri !== 'string') {
    throw err('INVALID_VALUE', `${label}.source.uri required`);
  }
  const remote = s.uri.startsWith('http://') || s.uri.startsWith('https://');
  const local = s.uri.startsWith('file://');
  if (!remote && !local) {
    throw err('INVALID_VALUE',
      `${label}.source.uri must be file:// or https://`);
  }
  // URL pinning: remote sources MUST pin a sha256; local sources SHOULD.
  if (remote && !SHA_RE.test(s.sha256 ?? '')) {
    throw err('PIN_REQUIRED',
      `${label} remote source requires a pinned sha256`);
  }
  if (s.sha256 !== undefined && !SHA_RE.test(s.sha256)) {
    throw err('INVALID_VALUE', `${label}.source.sha256 must be 64 hex`);
  }
  // Optional source-snapshot pin (ECC packs, task 569): a 40-hex git
  // commit SHA of the pinned snapshot the source bytes were packed from.
  // It is distinct from the sha256 content pin above and is carried
  // through install provenance, the mounted layer and the dist journal
  // so a later re-pin is detectable instead of silent. Absent is fine
  // for ordinary submissions; present-but-malformed fails closed.
  if (s.pinnedSha !== undefined && !/^[0-9a-f]{40}$/.test(s.pinnedSha)) {
    throw err('INVALID_VALUE', `${label}.source.pinnedSha must be 40 hex`);
  }
  return {
    id: doc.id, version: doc.version,
    source: { uri: s.uri, sha256: s.sha256 ?? null, remote,
      ...(s.pinnedSha !== undefined ? { pinnedSha: s.pinnedSha } : {}) },
    description: typeof doc.description === 'string' ? doc.description : '',
  };
}

// ---- D3: multi-source catalog stack (file:// only) ----------------------
// Stack entries come from config.catalogs: [{uri, priority}]. Remote URIs
// validate but refuse to load — the remote boundary is a hard error, not
// silent skip, so a config cannot imply network access.
export function loadCatalogStack(ctx, sources) {
  if (!Array.isArray(sources)) {
    throw err('INVALID_VALUE', 'catalog sources must be an array');
  }
  const layers = [];
  for (const [i, src] of sources.entries()) {
    if (src === null || typeof src !== 'object' || typeof src.uri !== 'string') {
      throw err('INVALID_VALUE', `catalogs[${i}].uri required`);
    }
    if (src.uri.startsWith('http://') || src.uri.startsWith('https://')) {
      throw err('REMOTE_CATALOG_UNSUPPORTED',
        `catalogs[${i}] is remote; remote catalogs are not supported — `
        + 'download manually and reference file://');
    }
    if (!src.uri.startsWith('file://')) {
      throw err('INVALID_VALUE', `catalogs[${i}].uri must be file://`);
    }
    const rel = src.uri.slice('file://'.length);
    const abs = resolveInside(ctx.projectRoot, rel, 'catalog source');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      throw err('NOT_FOUND', `catalog source ${rel} not found`);
    }
    const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
    if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
    const doc = JSON.parse(decodeUtf8Strict(
      l.content, 'CATALOG_MALFORMED', rel));
    if (doc === null || typeof doc !== 'object'
        || !Array.isArray(doc.entries)) {
      throw err('CATALOG_MALFORMED', `${rel} requires {entries:[]}`);
    }
    layers.push({
      uri: src.uri, priority: src.priority ?? i,
      entries: doc.entries.map((e) => ({
        ...e, _layer: i, _uri: src.uri,
      })),
    });
  }
  // Highest priority wins per entry identity; stable order by layer
  // then entry. Identity is kind-qualified when the entry declares a
  // kind (task 569): the same bare id in two domains (e.g. the ECC
  // cross-kind pairs `skill/<id>` and `command/<id>`) is two entries,
  // never a silent priority collapse onto whichever layer ran last.
  // Kind-less legacy entries keep the historical bare-id merge.
  layers.sort((a, b) => a.priority - b.priority);
  const merged = new Map();
  for (const layer of layers) {
    for (const e of layer.entries) {
      const key = typeof e.kind === 'string' && e.kind !== ''
        ? `${e.kind}/${String(e.id).toLowerCase()}`
        : e.id;
      merged.set(key, e);
    }
  }
  return Object.freeze({ layers: layers.length,
    entries: [...merged.values()] });
}

// ---- D2: layered resource composition ------------------------------------
export function composeResource(base, layers) {
  let text = String(base);
  for (const layer of layers) {
    if (layer === null || typeof layer !== 'object' || !OPS.has(layer.op)) {
      throw err('INVALID_VALUE', `layer op must be one of ${[...OPS]}`);
    }
    if (typeof layer.content !== 'string') {
      throw err('INVALID_VALUE', 'layer.content must be a string');
    }
    switch (layer.op) {
      case 'replace': text = layer.content; break;
      case 'prepend': text = layer.content + text; break;
      case 'append': text = text + layer.content; break;
      case 'wrap': {
        const [pre, post] = layer.content.split('{{BODY}}');
        if (pre === undefined || post === undefined) {
          throw err('INVALID_VALUE', 'wrap content requires {{BODY}}');
        }
        text = pre + text + post;
        break;
      }
      case 'replace-section': {
        text = replaceSection(text, layer.selector, layer.content);
        break;
      }
      default: break;
    }
  }
  return text;
}

// replace-section: bounded Markdown section override (spec-kit parity).
// `selector` is a lowercase heading anchor; the override replaces the BODY
// under the first matching heading — everything from after the heading line
// to the next heading at the same or higher level, or EOF. Subordinate
// sections are part of that body; the heading itself is preserved. An empty
// content deletes the body. No matching heading leaves the text unchanged —
// a '*' target must not fail per-resource on documents lacking the section.
const SELECTOR_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HEADING_RE = /^(#{1,6})[ \t]+(.*?)[ \t]*$/;
const anchorOf = (h) => h.toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function replaceSection(text, selector, content) {
  if (typeof selector !== 'string' || !SELECTOR_RE.test(selector)) {
    throw err('INVALID_VALUE',
      'replace-section requires a lowercase anchor selector');
  }
  const lines = String(text).split('\n');
  let head = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = HEADING_RE.exec(lines[i]);
    if (m && anchorOf(m[2]) === selector) {
      head = i;
      level = m[1].length;
      break;
    }
  }
  if (head === -1) return String(text);
  let end = lines.length;
  for (let j = head + 1; j < lines.length; j++) {
    const m = HEADING_RE.exec(lines[j]);
    if (m && m[1].length <= level) { end = j; break; }
  }
  const body = String(content);
  const merged = body === ''
    ? [...lines.slice(0, head + 1), ...lines.slice(end)]
    : [...lines.slice(0, head + 1),
      ...body.replace(/\n+$/, '').split('\n'), '', ...lines.slice(end)];
  return merged.join('\n');
}

// Preset override targets: '*', '<kind>/*' or '<kind>/<id>'.
const RESOURCE_KINDS = new Set(['agent', 'command', 'mcp', 'profile',
  'prompt', 'reference', 'rule', 'skill']);
const TARGET_RE = /^[a-z]+\/[a-z0-9][a-z0-9-]{0,63}$/;

function validateOverrideTarget(t, label) {
  if (t === '*') return;
  if (typeof t !== 'string'
      || !(TARGET_RE.test(t) || /^[a-z]+\/\*$/.test(t))) {
    throw err('INVALID_VALUE',
      `${label} must be '*', '<kind>/*' or '<kind>/<id>'`);
  }
  const kind = t.split('/', 1)[0];
  if (!RESOURCE_KINDS.has(kind)) {
    throw err('INVALID_VALUE', `${label} has unknown kind '${kind}'`);
  }
}

// Select the override layers from a preset list matching kind/id, in
// ascending priority order (higher priority applies last, consistent
// with the catalog stack). Returns layers plus an audit trail.
export function presetLayers(presets, kind, id) {
  const key = `${kind}/${id}`.toLowerCase();
  const layers = [];
  const applied = [];
  for (const p of presets.slice()
    .sort((a, b) => a.priority - b.priority)) {
    for (const o of p.overrides) {
      const t = o.target.toLowerCase();
      if (t === '*' || t === key
          || (t.endsWith('/*') && key.startsWith(t.slice(0, -1)))) {
        layers.push(o);
        applied.push({ preset: p.id, target: o.target, op: o.op });
      }
    }
  }
  return { layers, applied };
}

export function applyPresets(ctx, kind, id, text) {
  const { layers, applied } =
    presetLayers(listRegistry(ctx, 'presets'), kind, id);
  return { text: composeResource(text, layers), applied };
}

// ---- D4: bundles ----------------------------------------------------------
// {id, version, requires:[{id, sha256}], contributes:[id]}
export function validateBundle(doc, catalogIds) {
  const v = validateSubmission(
    { ...doc, source: doc.source ?? { uri: 'file://bundle' } },
    'bundle', ['requires', 'contributes']);
  if (!Array.isArray(doc.requires)) {
    throw err('INVALID_VALUE', 'bundle.requires must be an array');
  }
  const missing = [];
  for (const [i, r] of doc.requires.entries()) {
    if (r === null || typeof r !== 'object') {
      throw err('INVALID_VALUE', `bundle.requires[${i}].id invalid`);
    }
    assertSafeId(r.id, `bundle.requires[${i}].id`);
    // Optional kind (task 569): ECC packs declare it so a bare id that
    // exists in several domains resolves deterministically to the kind
    // the pack was cut from; a bare require against such a stack fails
    // closed at install time instead of guessing a domain.
    if (r.kind !== undefined && !RESOURCE_KINDS.has(r.kind)) {
      throw err('INVALID_VALUE', `bundle.requires[${i}].kind invalid`);
    }
    if (r.sha256 !== undefined && !SHA_RE.test(r.sha256)) {
      throw err('INVALID_VALUE', `bundle.requires[${i}].sha256 invalid`);
    }
    if (catalogIds && !catalogIds.has(r.id)) missing.push(r.id);
  }
  return Object.freeze({ ...v, requires: doc.requires,
    contributes: Array.isArray(doc.contributes) ? doc.contributes : [],
    missing });
}

// ---- D5/D6: extension + preset registries ---------------------------------
const REGISTRY_RELS = {
  extensions: 'extensions.json',
  presets: 'presets.json',
};

function loadRegistry(ctx, kind) {
  const rel = configRel(ctx, REGISTRY_RELS[kind]);
  const abs = resolveInside(ctx.projectRoot, rel, `${kind} registry`);
  const st = lstatOrNull(abs);
  if (!st) return { schemaVersion: 1, [kind]: [] };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', `${rel} is not a regular file`);
  }
  const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  const doc = JSON.parse(decodeUtf8Strict(l.content, 'MALFORMED', rel));
  if (doc === null || typeof doc !== 'object'
      || !Array.isArray(doc[kind])) {
    throw err('MALFORMED', `${rel} has invalid shape`);
  }
  return doc;
}

// ---- dist journal -------------------------------------------------------
// Append-only mutation trail for distribution state. Every registry/payload
// mutation under the dist lock records the previous file hash (CAS proof)
// and a monotonic revision. When the project has a bound workspace the
// registry write itself is routed through the shared journal kernel (real
// byte-level CAS + outbox events); without one the write stays local and
// this log is the authoritative trail. Deletions and payload files cannot
// be expressed as journal records — the dist journal covers them.
const DIST_JOURNAL_REL = 'dist-journal.jsonl';
const DIST_JOURNAL_MAX = 4 * 1024 * 1024;

function sha256Buf(b) {
  return crypto.createHash('sha256').update(b).digest('hex');
}

function atomicWriteFile(abs, bytes) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, bytes, { flag: 'wx' });
  try { renameSyncWithRetry(tmp, abs); }
  catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
}

function distJournalAbs(ctx) {
  return resolveInside(ctx.projectRoot,
    configRel(ctx, DIST_JOURNAL_REL), 'dist journal');
}

// Bounded scan of the trail: highest global revision plus the highest
// revision recorded for one registry (its journaled sourceRevision).
function distJournalState(ctx, registry) {
  const abs = distJournalAbs(ctx);
  const st = lstatOrNull(abs);
  const state = { last: 0, perRegistry: 0 };
  if (!st || !st.isFile() || st.isSymbolicLink()) return state;
  const l = readFileLimited(abs, DIST_JOURNAL_MAX * 2);
  if (l.exceeded) return state;
  for (const line of decodeUtf8Strict(l.content, 'MALFORMED',
    DIST_JOURNAL_REL).split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (Number.isSafeInteger(e?.revision) && e.revision > state.last) {
      state.last = e.revision;
    }
    if (e?.registry === registry
        && Number.isSafeInteger(e?.revision)
        && e.revision > state.perRegistry) {
      state.perRegistry = e.revision;
    }
  }
  return state;
}

function distJournalAppend(ctx, entry, state) {
  const abs = distJournalAbs(ctx);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const line = JSON.stringify(
    { revision: state.last + 1, ...entry }) + '\n';
  const st = lstatOrNull(abs);
  if (st && st.isFile() && !st.isSymbolicLink()
      && st.size + line.length > DIST_JOURNAL_MAX) {
    // Compaction keeps the newest half of the bounded trail, atomic swap.
    const l = readFileLimited(abs, DIST_JOURNAL_MAX * 2);
    if (!l.exceeded) {
      const lines = decodeUtf8Strict(l.content, 'MALFORMED',
        DIST_JOURNAL_REL).split('\n').filter((x) => x.trim());
      const keep = lines.slice(Math.floor(lines.length / 2));
      atomicWriteFile(abs, Buffer.from(keep.join('\n') + '\n', 'utf8'));
    }
  }
  fs.appendFileSync(abs, line);
}

// Bounded reader for the mutation trail. Parse is tolerant (corrupt lines
// are reported, never fatal); filters narrow by registry/op/id; `chain`
// verifies the per-file CAS property — each entry's previousSha256 must
// equal the newest earlier newSha256 for the same rel (or be null when
// that file was first written). tail keeps only the newest N entries.
export function readDistJournal(ctx,
    { tail = null, registry = null, op = null, id = null } = {}) {
  const abs = distJournalAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) {
    return Object.freeze({ entries: [], corrupt: [], chain: 'empty' });
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', 'dist journal is not a regular file');
  }
  const l = readFileLimited(abs, DIST_JOURNAL_MAX * 2);
  if (l.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', 'dist journal exceeds read bound');
  }
  const entries = [];
  const corrupt = [];
  decodeUtf8Strict(l.content, 'MALFORMED', DIST_JOURNAL_REL)
    .split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      try {
        entries.push(JSON.parse(line));
      } catch {
        corrupt.push({ line: i + 1 });
      }
    });
  // Per-rel CAS chain: each write's previousSha256 must equal the most
  // recent earlier newSha256 for that file (null for a first write).
  const newest = new Map();
  let chainBroken = null;
  for (const e of entries) {
    if (typeof e?.rel !== 'string' || !Number.isSafeInteger(e?.revision)) {
      continue; // shape-tolerant: only real entries chain
    }
    const prev = newest.get(e.rel) ?? null;
    if (e.previousSha256 !== prev) {
      chainBroken = chainBroken ?? e.revision;
    }
    newest.set(e.rel, e.newSha256 ?? null);
  }
  let out = entries;
  if (registry) out = out.filter((e) => e.registry === registry);
  if (op) out = out.filter((e) => e.op === op);
  if (id) out = out.filter((e) => e.id === id);
  if (Number.isSafeInteger(tail) && tail >= 0) out = out.slice(-tail);
  return Object.freeze({
    entries: Object.freeze(out),
    corrupt: Object.freeze(corrupt),
    chain: entries.length === 0 ? 'empty'
      : chainBroken === null ? 'valid' : `broken@${chainBroken}`,
  });
}

// Best-effort bound workspace for the opt-in journaled path: a project
// without an enrolled workspace (or with no areas) simply writes locally;
// the dist journal still records the mutation with journaled:false.
function tryBindDist(ctx) {
  try {
    const ws = getWorkspace(ctx);
    const areaIds = (ws.areas ?? []).map((a) => a.id);
    if (areaIds.length === 0) return null;
    return bindWorkspace(ctx, { areaIds });
  } catch {
    return null;
  }
}

// Commit a registry JSON file under the dist lock. Bound workspace: the
// kernel enforces CAS (previousHash == current bytes) and emits events.
// Unbound: temp+rename directly. Either way the mutation lands in the
// dist journal with its previous/new hashes.
function commitRegistryFile(ctx, { registry, rel, bytes, op, id = null,
  journalExtra = null }) {
  const cfgRel = configRel(ctx, rel);
  const abs = resolveInside(ctx.projectRoot, cfgRel, `${registry} registry`);
  const st = lstatOrNull(abs);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw err('INVALID_PATH', `${cfgRel} is not a regular file`);
  }
  const prevBytes = st ? fs.readFileSync(abs) : null;
  const prevSha = prevBytes ? sha256Buf(prevBytes) : null;
  const state = distJournalState(ctx, registry);
  const bound = tryBindDist(ctx);
  let journaled = false;
  if (bound) {
    const change = {
      sourceKind: 'dist-registry', recordId: registry,
      areaIds: [...bound.areaIds],
      file: { rel: cfgRel, content: bytes },
    };
    if (prevSha === null) {
      applyJournaledCreation(bound,
        [{ ...change, sourceRevision: null }]);
    } else {
      applyJournaledRecordUpdate(bound, () => [{
        ...change, sourceRevision: state.perRegistry,
        previousHash: prevSha,
      }]);
    }
    journaled = true;
  } else {
    atomicWriteFile(abs, bytes);
  }
  distJournalAppend(ctx, {
    at: new Date().toISOString(), op, registry, id, rel: cfgRel,
    previousSha256: prevSha, newSha256: sha256Buf(bytes), journaled,
    ...(journalExtra ?? {}),
  }, state);
  return { journaled };
}

function saveRegistry(ctx, kind, doc, meta) {
  return commitRegistryFile(ctx, {
    registry: kind, rel: REGISTRY_RELS[kind],
    bytes: Buffer.from(JSON.stringify(doc, null, 2) + '\n', 'utf8'),
    op: meta?.op ?? 'registry-write', id: meta?.id ?? null,
    journalExtra: meta?.journalExtra ?? null,
  });
}

// Registry mutations are read-modify-write: hold the dist lock for the
// whole load+save cycle so two CLIs cannot interleave a lost update.
export function withDistLock(ctx, fn) {
  const lockAbs = resolveInside(ctx.projectRoot,
    configRel(ctx, 'dist.lock'), 'dist lock');
  fs.mkdirSync(path.dirname(lockAbs), { recursive: true });
  const lock = acquireVerifiedLock(lockAbs, 'DIST_LOCKED',
    'another distribution operation holds the lock');
  try { return fn(); }
  finally { releaseVerifiedLock(lock); }
}

// Extension declaration: {id, version, lifecycle:{onInstall?,onActivate?},
// contributes:[ids]} — declarative; hooks are data labels only.
export function registerExtension(ctx, input) {
  const doc = validateSubmission(
    { ...input, source: input?.source ?? { uri: 'file://local' } },
    'extension', ['lifecycle', 'contributes']);
  const lifecycle = input.lifecycle ?? {};
  for (const k of Object.keys(lifecycle)) {
    if (!['onInstall', 'onActivate', 'onRemove'].includes(k)) {
      throw err('UNKNOWN_KEY', `extension.lifecycle unknown key '${k}'`);
    }
  }
  const contributes = Array.isArray(input.contributes)
    ? input.contributes : [];
  for (const [i, c] of contributes.entries()) {
    if (!TARGET_RE.test(c ?? '')) {
      throw err('INVALID_VALUE',
        `extension.contributes[${i}] must be '<kind>/<id>'`);
    }
    if (!RESOURCE_KINDS.has(c.split('/', 1)[0])) {
      throw err('INVALID_VALUE',
        `extension.contributes[${i}] has unknown kind`);
    }
  }
  return withDistLock(ctx, () => {
    const reg = loadRegistry(ctx, 'extensions');
    if (reg.extensions.some((e) => e.id === doc.id)) {
      throw err('CONFLICT', `extension '${doc.id}' already registered`);
    }
    reg.extensions.push({
      ...doc, lifecycle, contributes, state: 'registered',
      registeredAt: new Date().toISOString(),
    });
    saveRegistry(ctx, 'extensions', reg,
      { op: 'extension-register', id: doc.id });
    return Object.freeze(reg.extensions.at(-1));
  });
}

// Removal is create-only symmetric: the entry must exist and be disabled
// (an active extension must be deactivated first — no silent teardown).
export function removeExtension(ctx, id) {
  assertSafeId(id, 'extension id');
  return withDistLock(ctx, () => {
    const reg = loadRegistry(ctx, 'extensions');
    const i = reg.extensions.findIndex((e) => e.id === id);
    if (i < 0) throw err('NOT_FOUND', `extension '${id}' not registered`);
    if (reg.extensions[i].state === 'active') {
      throw err('CONFLICT',
        `extension '${id}' is active; deactivate before removing`);
    }
    const removed = reg.extensions.splice(i, 1)[0];
    saveRegistry(ctx, 'extensions', reg,
      { op: 'extension-remove', id });
    return Object.freeze({ removed: removed.id });
  });
}

// Lifecycle: registered -> active <-> disabled. Activation validates the
// extension's contributed resource ids against the workspace catalog —
// an extension cannot go active claiming resources that do not exist.
export function setExtensionState(ctx, id, state) {
  if (!['active', 'disabled'].includes(state)) {
    throw err('INVALID_VALUE', "state must be 'active' or 'disabled'");
  }
  assertSafeId(id, 'extension id');
  return withDistLock(ctx, () => {
    const reg = loadRegistry(ctx, 'extensions');
    const ext = reg.extensions.find((e) => e.id === id);
    if (!ext) throw err('NOT_FOUND', `extension '${id}' not registered`);
    // Registry is disk state: a hand-edited contributes must not crash
    // or bypass validation with a non-array value.
    if (state === 'active' && !Array.isArray(ext.contributes)) {
      throw err('MALFORMED',
        `extension '${id}' registry record is malformed`);
    }
    if (state === 'active' && ext.contributes.length > 0) {
      const cat = loadWorkspaceCatalog(ctx);
      const missing = ext.contributes
        .filter((c) => !cat.byKey.has(c.toLowerCase()));
      if (missing.length > 0) {
        throw err('NOT_FOUND',
          `extension contributes unknown resources: ${missing.join(', ')}`);
      }
    }
    ext.state = state;
    delete ext.activatedAt;
    delete ext.deactivatedAt;
    ext[`${state === 'active' ? 'activat' : 'deactivat'}edAt`] =
      new Date().toISOString();
    saveRegistry(ctx, 'extensions', reg,
      { op: 'extension-state', id });
    return Object.freeze(ext);
  });
}

// Preset: an installed override layer with priority — consumed through
// applyPresets at resource-projection time (workflow packets).
export function registerPreset(ctx, input) {
  if (input === null || typeof input !== 'object'
      || !Array.isArray(input.overrides)) {
    throw err('INVALID_VALUE', 'preset requires {id, overrides:[]}');
  }
  assertSafeId(input.id, 'preset.id');
  for (const [i, o] of input.overrides.entries()) {
    if (o === null || typeof o !== 'object' || !OPS.has(o.op)) {
      throw err('INVALID_VALUE',
        `preset.overrides[${i}] requires a valid op`);
    }
    validateOverrideTarget(o.target, `preset.overrides[${i}].target`);
    if (o.op === 'replace-section'
        && (typeof o.selector !== 'string' || !SELECTOR_RE.test(o.selector))) {
      throw err('INVALID_VALUE',
        `preset.overrides[${i}].selector must be a lowercase anchor`);
    }
  }
  return withDistLock(ctx, () => {
    const reg = loadRegistry(ctx, 'presets');
    if (reg.presets.some((p) => p.id === input.id)) {
      throw err('CONFLICT', `preset '${input.id}' already registered`);
    }
    reg.presets.push({
      id: input.id, priority: input.priority ?? 0,
      overrides: input.overrides,
      registeredAt: new Date().toISOString(),
    });
    saveRegistry(ctx, 'presets', reg,
      { op: 'preset-register', id: input.id });
    return Object.freeze(reg.presets.at(-1));
  });
}

export function removePreset(ctx, id) {
  assertSafeId(id, 'preset id');
  return withDistLock(ctx, () => {
    const reg = loadRegistry(ctx, 'presets');
    const i = reg.presets.findIndex((p) => p.id === id);
    if (i < 0) throw err('NOT_FOUND', `preset '${id}' not registered`);
    const removed = reg.presets.splice(i, 1)[0];
    saveRegistry(ctx, 'presets', reg,
      { op: 'preset-remove', id });
    return Object.freeze({ removed: removed.id });
  });
}

export function listRegistry(ctx, kind) {
  return loadRegistry(ctx, kind)[kind];
}

// ---- bundle install (file:// only, bounded, provenance-recorded) -------
const MAX_BUNDLE_FILES = 256;
const MAX_BUNDLE_DEPTH = 32;
const MAX_BUNDLE_TOTAL = 16 * 1024 * 1024; // 16 MiB per bundle install
// Conventional main file per kind — how a directory source resolves to
// the single document a mounted catalog entry points at.
const KIND_MAIN = {
  skill: 'SKILL.md', agent: 'AGENT.md', command: 'COMMAND.md',
  rule: 'RULE.md', reference: 'REFERENCE.md', prompt: 'PROMPT.md',
  profile: 'PROFILE.json', mcp: 'MCP.json',
};

function sha256File(abs, maxBytes) {
  // fstat on the open fd bounds the read to the file we actually opened —
  // a post-lstat size blow-up cannot turn this into an unbounded read.
  const fd = fs.openSync(abs, 'r');
  try {
    const st = fs.fstatSync(fd);
    if (maxBytes !== undefined && st.size > maxBytes) {
      throw err('DOCUMENT_TOO_LARGE', `file exceeds limit: ${abs}`);
    }
    return crypto.createHash('sha256')
      .update(fs.readFileSync(fd)).digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

// Secret gate for bundle packs (task 616): pack payload is imported
// content, so every file that would be installed or mounted is screened
// with the shared 446 catalog (core/secret-patterns.mjs) BEFORE any bytes
// are copied or a catalog entry is written. A hit fails closed carrying
// the pattern TAG and the path only -- the matched bytes are never copied
// into the error (same no-echo contract as the journal ingest). Shape
// only: a clean result never proves a value is not a secret, and a
// placeholder-shaped false positive is adjudicated by the owner with
// path evidence, never auto-waived here.
function assertPackSecretClean(abs, rel, limits) {
  const l = readFileLimited(abs, limits.maxDocumentBytes);
  if (l.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', `bundle file exceeds limit: ${rel}`);
  }
  const text = l.content.toString('utf8');
  // The installed rel is the catalog entry id, so a file source named
  // `id_rsa` would lose its credential name: screen the source basename
  // too when it differs from the rel it is stored under.
  const sourceName = path.basename(abs);
  const tag = secretPatternTag(text, rel)
    ?? (sourceName === rel ? null : secretPatternTag('', sourceName));
  if (tag !== null) {
    // Scoped wording (task 569, optional point of the 616 R1 review):
    // the shared catalog message offers registering a waiver, a path
    // the journal ingest honors but bundle install/mount do NOT (owner
    // decision 616: no waiver). The pack gate therefore states its own
    // fail-closed text here — same stable code and tag-only contract,
    // without touching the 446 mechanism or its other callers.
    throw err(SECRET_INGEST_CODE,
      `bundle pack '${rel}' matched ${tag}; credential-shaped material `
      + 'is blocked before persistence — remove and rotate it; bundle '
      + 'install/mount registers no waiver (task 616)');
  }
}

// Collect the regular files of a file:// source (file or dir), bounded
// in count, depth and bytes — incrementally, so a hostile wide tree
// aborts DURING traversal instead of after materializing it.
function collectSourceFiles(abs, relBase, state, depth = 0) {
  if (depth > MAX_BUNDLE_DEPTH) {
    throw err('BUNDLE_TOO_LARGE',
      `bundle source exceeds depth ${MAX_BUNDLE_DEPTH}: ${relBase}`);
  }
  const st = fs.lstatSync(abs);
  if (st.isSymbolicLink()) {
    throw err('INVALID_PATH', `bundle source contains a link: ${relBase}`);
  }
  if (st.isFile()) {
    state.count += 1;
    state.bytes += st.size;
    if (state.count > MAX_BUNDLE_FILES
        || state.bytes > MAX_BUNDLE_TOTAL) {
      throw err('BUNDLE_TOO_LARGE',
        `bundle source exceeds file/byte bounds: ${relBase}`);
    }
    state.out.push({ rel: relBase, abs, size: st.size });
    return;
  }
  if (!st.isDirectory()) {
    throw err('INVALID_PATH', `bundle source is not file/dir: ${relBase}`);
  }
  for (const name of fs.readdirSync(abs).sort()) {
    collectSourceFiles(
      path.join(abs, name), `${relBase}/${name}`, state, depth + 1);
  }
}

// Resolve one bundle require against the merged stack (task 569). A
// kind-qualified require (what ECC packs emit) binds exactly that
// domain's entry. A bare require binds only when every match agrees on
// a single kind: the same bare id in several domains is the cross-
// domain collision the stack now keeps visible, and guessing a domain
// here would install another kind's bytes under this bundle's pin —
// fail closed with CATALOG_DUPLICATE instead.
function resolveStackEntry(stack, req) {
  const byId = stack.entries.filter((e) => e.id === req.id);
  if (req.kind) {
    const typed = byId.filter((e) => e.kind === req.kind);
    if (typed.length === 1) return typed[0];
    if (typed.length === 0) {
      throw err('NOT_FOUND',
        `bundle entry '${req.kind}/${req.id}' not found in catalog stack`);
    }
    throw err('CATALOG_DUPLICATE',
      `catalog stack duplicates ${req.kind}/${req.id}`);
  }
  const kinds = [...new Set(byId
    .map((e) => e.kind).filter((k) => typeof k === 'string' && k !== ''))]
    .sort();
  if (kinds.length > 1) {
    throw err('CATALOG_DUPLICATE',
      `bundle entry id '${req.id}' is ambiguous across kinds `
      + `(${kinds.join(', ')}); declare kind in requires`);
  }
  return byId.at(-1);
}

// Resolve the bundle's requires against the local stack and produce an
// install plan: [{id, rel, sha256}]. Dry-run by default; apply copies the
// files under <configDir>/bundles/<bundle-id>/ and records provenance.
// The apply phase holds the dist lock so provenance can never be read
// mid-write by a concurrent mount/uninstall.
export function installBundle(ctx, bundleDoc, sources, { apply = false } = {}) {
  const stack = loadCatalogStack(ctx, sources);
  const catalogIds = new Set(stack.entries.map((e) => e.id));
  const bundle = validateBundle(bundleDoc, catalogIds);
  if (bundle.missing.length > 0) {
    throw err('NOT_FOUND',
      `bundle requires missing entries: ${bundle.missing.join(', ')}`);
  }
  const limits = loadLimits();
  const state = { count: 0, bytes: 0, out: [] };
  const files = [];
  for (const req of bundle.requires) {
    const entry = resolveStackEntry(stack, req);
    const uri = entry?.source?.uri ?? '';
    if (!uri.startsWith('file://')) {
      throw err('INVALID_VALUE',
        `entry '${req.id}' has no installable file:// source`);
    }
    const abs = resolveInside(
      ctx.projectRoot, uri.slice('file://'.length), 'bundle entry');
    const st = lstatOrNull(abs);
    if (!st) throw err('NOT_FOUND', `bundle source for '${req.id}' missing`);
    collectSourceFiles(abs, req.id, state);
    for (const f of state.out.splice(0)) {
      if (f.size > limits.maxDocumentBytes) {
        throw err('DOCUMENT_TOO_LARGE',
          `bundle file exceeds limit: ${f.rel}`);
      }
      assertPackSecretClean(f.abs, f.rel, limits);
      const sha = sha256File(f.abs, limits.maxDocumentBytes);
      files.push({ rel: f.rel, abs: f.abs, sha256: sha });
    }
  }
  // File sources pin their own sha; directory sources pin their kind's
  // conventional main file. A declared pin that binds to NOTHING fails
  // closed — a pin that silently binds nothing is worse than no pin.
  for (const req of bundle.requires) {
    if (!req.sha256) continue;
    const entry = resolveStackEntry(stack, req);
    const reqFiles = files.filter(
      (f) => f.rel === req.id || f.rel.startsWith(`${req.id}/`));
    const single = reqFiles.find((f) => f.rel === req.id);
    const mainFile = single ?? (KIND_MAIN[entry?.kind]
      ? reqFiles.find((f) => f.rel === `${req.id}/${KIND_MAIN[entry.kind]}`)
      : null);
    if (!mainFile) {
      throw err('HASH_MISMATCH',
        `bundle entry '${req.id}' pin binds to no file`);
    }
    if (mainFile.sha256 !== req.sha256) {
      throw err('HASH_MISMATCH',
        `bundle entry '${req.id}' sha256 mismatch`);
    }
  }
  const destRel = configRel(ctx, `bundles/${bundle.id}`);
  const destAbs = resolveInside(ctx.projectRoot, destRel, 'bundle install');
  const plan = files.map((f) => ({
    rel: `${destRel}/${f.rel}`, sha256: f.sha256,
    exists: fs.existsSync(path.join(destAbs, f.rel)),
  }));
  if (!apply) {
    return Object.freeze({ mode: 'dry-run', applied: false,
      bundle: { id: bundle.id, version: bundle.version },
      files: plan });
  }
  return withDistLock(ctx, () => {
    // Apply: create-only per file — existing bytes are never overwritten.
    // Each destination is RE-RESOLVED at write time: the ancestor chain
    // is re-verified right before use, shrinking the ancestor-swap window.
    for (const [i, f] of files.entries()) {
      const dest = resolveInside(ctx.projectRoot, plan[i].rel,
        'bundle install destination');
      const st = lstatOrNull(dest);
      if (st) {
        if (!st.isFile() || st.isSymbolicLink()
            || sha256File(dest, limits.maxDocumentBytes) !== f.sha256) {
          throw err('CONFLICT',
            `bundle install destination diverged: ${plan[i].rel}`);
        }
        continue; // identical content already installed — idempotent
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, fs.readFileSync(f.abs), { flag: 'wx' });
      try { renameSyncWithRetry(tmp, dest); }
      catch (e) {
        try { fs.unlinkSync(tmp); } catch { /* best effort */ }
        throw e;
      }
    }
    // Provenance is content-addressed: identical inputs produce identical
    // bytes, which is what makes re-install a no-op rather than a
    // conflict. Written atomically — readers under the lock never see a
    // half-written provenance document.
    const provenance = {
      schemaVersion: 1, id: bundle.id, version: bundle.version,
      // Source pin (task 569): recorded only when the bundle declares
      // one (ECC packs), so ordinary bundles keep their exact legacy
      // provenance shape. Its hash is inside provBytes, hence inside
      // the dist-journal CAS anchor below.
      ...(bundle.source.pinnedSha !== undefined ? { source: {
        uri: bundle.source.uri, sha256: bundle.source.sha256,
        pinnedSha: bundle.source.pinnedSha,
      } } : {}),
      requires: bundle.requires, contributes: bundle.contributes,
      entries: bundle.requires.map((r) => {
        const e = resolveStackEntry(stack, r);
        // File sources resolve to themselves; directory sources resolve
        // to the kind's conventional main file (else file stays null and
        // the entry cannot be mounted — reported, not guessed).
        const reqFiles = files.filter(
          (f) => f.rel === r.id || f.rel.startsWith(`${r.id}/`));
        const main = KIND_MAIN[e?.kind];
        const single = reqFiles.find((f) => f.rel === r.id);
        const mainFile = single
          ?? (main
            ? reqFiles.find((f) => f.rel === `${r.id}/${main}`) : null);
        return { id: r.id, kind: e?.kind ?? null,
          file: mainFile?.rel ?? null, sha256: mainFile?.sha256 ?? null,
          ...(Array.isArray(e?.modes) ? { modes: e.modes } : {}),
          ...(typeof e?.description === 'string'
            ? { description: e.description } : {}) };
      }),
      files: plan.map((p) => ({ rel: p.rel, sha256: p.sha256 })),
    };
    const provAbs = resolveInside(ctx.projectRoot,
      `${destRel}/provenance.json`, 'bundle provenance');
    const provBytes = JSON.stringify(provenance, null, 2) + '\n';
    const provExisting = lstatOrNull(provAbs);
    let prevProvSha = null;
    if (provExisting) {
      // Re-install: identical provenance is a no-op; different bytes
      // under the same bundle id mean divergent content — refuse to
      // clobber.
      const prev = readFileLimited(provAbs, limits.maxDocumentBytes);
      if (prev.exceeded || prev.content.toString('utf8') !== provBytes) {
        throw err('CONFLICT',
          `bundle '${bundle.id}' provenance diverged; refusing to overwrite`);
      }
      prevProvSha = sha256Buf(prev.content);
    } else {
      const tmp = `${provAbs}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, provBytes, { flag: 'wx' });
      try { renameSyncWithRetry(tmp, provAbs); }
      catch (e) {
        try { fs.unlinkSync(tmp); } catch { /* best effort */ }
        throw e;
      }
    }
    // Payload write trail: the provenance bytes carry every file hash,
    // so its hash is the CAS anchor for the whole install.
    distJournalAppend(ctx, {
      at: new Date().toISOString(), op: 'bundle-install',
      registry: 'bundles', id: bundle.id,
      rel: `${destRel}/provenance.json`,
      previousSha256: prevProvSha,
      newSha256: sha256Buf(Buffer.from(provBytes, 'utf8')),
      journaled: false,
      ...(bundle.source.pinnedSha !== undefined
        ? { sourcePin: bundle.source.pinnedSha } : {}),
    }, distJournalState(ctx, 'bundles'));
    return Object.freeze({ mode: 'applied', applied: true,
      bundle: { id: bundle.id, version: bundle.version },
      files: plan, provenance: `${destRel}/provenance.json` });
  });
}

// ---- ECC packs (task 568): pinned file:// packs by domain ----------------
// Builds installable packs from the pinned ECC snapshot through the 566
// converter (which already applies the 558 license closed lists and the
// 560(a) declarative frontier) and splits them BY DOMAIN (destination
// kind) under the CURRENT bundle-install cap — 256 files / 16 MiB per
// pack, never raised here (owner decision on task 567: split packs by
// domain instead of lifting the cap). Each pack is a staging directory
// holding payload files, a per-pack NOTICE, a catalog document, a bundle
// document (green under validateBundle and consumable by installBundle)
// and a provenance manifest with a sha256 pin per file and per pack.
// Nothing is executed: ECC bytes are read as untrusted data, screened
// with the shared 616 secret catalog, and credential-shaped pieces fail
// closed OUT of the packs (reported by tag + path only, never waived,
// never copied). Dry-run by default; apply is create-only under the dist
// lock, mirroring installBundle.
export const ECC_PACK_SCHEMA = 1;
export const ECC_PACK_LIMITS = Object.freeze({
  maxFiles: MAX_BUNDLE_FILES,
  maxTotalBytes: MAX_BUNDLE_TOTAL,
  maxDepth: MAX_BUNDLE_DEPTH,
});
const ECC_PIN_RE = /^[0-9a-f]{40}$/;
// NOTICE rows per license group present in a pack (558 §3; holder and
// license only — the row text is generated, never copied from ECC).
const ECC_PACK_NOTICE_GROUPS = Object.freeze({
  base: Object.freeze({
    holder: 'Affaan Mustafa', license: 'MIT',
    note: 'ECC repository license (pinned snapshot)',
  }),
  'matt-pocock': Object.freeze({
    holder: 'Matt Pocock', license: 'MIT',
    note: 'own LICENSE in context-and-decisions pieces',
  }),
  supabase: Object.freeze({
    holder: 'Supabase team (credit preserved)', license: 'MIT',
    note: 'adapted postgres-patterns / database-reviewer pieces',
  }),
  vercel: Object.freeze({
    holder: 'Vercel Engineering', license: 'MIT',
    note: 'adapted react-performance pieces',
  }),
  evos: Object.freeze({
    holder: 'evos', license: 'Apache-2.0',
    note: 'frontmatter license/author declarations preserved',
  }),
  insaits: Object.freeze({
    holder: 'Cristi Bogdan / YuyAI (InsAIts)', license: 'Apache-2.0',
    note: 'module docstring author/license preserved',
  }),
});

function eccPackNoticeGroupOf(file) {
  if (file.licenseState === 'incluida-condicionada-NOTICE') {
    return eccNoticeGroup(file.sourcePath) ?? 'base';
  }
  return 'base';
}

function buildEccPackNotice(packId, source, entries) {
  const groups = new Map();
  for (const e of entries) {
    for (const f of e.files) {
      const g = eccPackNoticeGroupOf(f);
      groups.set(g, (groups.get(g) ?? 0) + 1);
    }
  }
  const lines = [
    `# ECC pack NOTICE - ${packId}`,
    '',
    `Source: ${source.uri} @ ${source.pinnedSha} (pinned snapshot, file://)`,
    'Content is untrusted imported data, packed as declarative documents',
    'only: nothing in this pack is executed, installed as code or',
    'auto-activated. License state is recorded per piece in',
    'provenance.json (558 closed lists: excluded pieces are absent).',
    '',
    '## Licenses present in this pack',
    '',
  ];
  for (const g of [...groups.keys()].sort()) {
    const row = ECC_PACK_NOTICE_GROUPS[g] ?? ECC_PACK_NOTICE_GROUPS.base;
    lines.push(
      `- ${row.holder} - ${row.license} (${groups.get(g)} files; `
      + `${row.note})`);
  }
  lines.push('', '## Pieces', '');
  for (const e of entries) {
    lines.push(
      `- ${e.kind}/${e.id} [${e.licenseState}] sha256 ${e.sha256}`);
  }
  lines.push('');
  return lines.join('\n');
}

// Pure plan: converted snapshot -> packs within ECC_PACK_LIMITS, chunked
// greedily per domain (kind) in deterministic kind/id order. An entry is
// never split across packs (the mount main-file contract needs the whole
// entry in one bundle); an entry that alone breaks the cap fails closed.
// Secret-shaped entries are excluded whole and reported, never waived.
/**
 * @param {{converted?: any, sourceRoot?: string, pinnedSha?: string, version?: string, noticeGroups?: string[]}} [options]
 */
export function planEccPacks({
  converted, sourceRoot, pinnedSha, version = '0.1.0', noticeGroups = [],
} = {}) {
  if (!pinnedSha) {
    throw err('PIN_REQUIRED', 'ECC packs require a pinned snapshot SHA');
  }
  if (!ECC_PIN_RE.test(pinnedSha)) {
    throw err('INVALID_VALUE',
      'pinnedSha must be a 40-hex git commit SHA');
  }
  if (!SEMVER_RE.test(version ?? '')) {
    throw err('INVALID_VALUE', 'ECC pack version must be semver x.y.z');
  }
  if (converted === null || typeof converted !== 'object'
      || !Array.isArray(converted.entries)
      || !Array.isArray(converted.files)) {
    throw err('INVALID_VALUE', 'converted ECC plan (entries/files) required');
  }
  if (!Array.isArray(noticeGroups)) {
    throw err('INVALID_VALUE',
      'ECC pack noticeGroups must be an array of NOTICE group names');
  }
  const noticeSet = new Set(noticeGroups);
  // Re-verification (R1): `converted` is a public parameter, so the
  // packer never trusts the row's declared licenseState. The state is
  // derived from the source path via the converter's own 558 lists
  // (eccLicenseState), a divergent declaration fails closed, and a
  // conditioned piece without its NOTICE group in `noticeSet` is
  // rejected outright instead of slipping the converter gate.
  const checkPackLicense = (sourcePath, declaredState, subject) => {
    const derived = eccLicenseState(sourcePath);
    if (derived === 'excluida') {
      throw err('CONFLICT',
        `excluded-558 ${subject} reached ECC packs: ${sourcePath}`);
    }
    if (declaredState !== undefined && declaredState !== derived) {
      throw err('CONFLICT',
        `ECC pack licenseState mismatch for ${sourcePath}: `
        + `declared '${declaredState}', path derives '${derived}'`);
    }
    if (derived === 'incluida-condicionada-NOTICE') {
      const group = eccNoticeGroup(sourcePath);
      if (!noticeSet.has(group)) {
        throw err('CONFLICT',
          `conditioned-558 ${subject} without NOTICE group '${group}' `
          + `reached ECC packs: ${sourcePath}`);
      }
    }
    return derived;
  };
  const rootAbs = path.resolve(String(sourceRoot ?? ''));
  const uri = converted.source?.uri
    ?? `file://${rootAbs.split(path.sep).join('/')}`;
  const source = Object.freeze({ uri, pinnedSha });
  const renderedByRel = new Map(converted.files.map((f) => [f.rel, f.content]));
  const rowByEntry = new Map();
  for (const row of converted.rows ?? []) {
    if (row?.entry) rowByEntry.set(row.entry, row);
  }
  const limits = loadLimits();
  const excludedBySecret = [];
  const payloads = []; // {kind,id,path,sha256,sourcePath,licenseState,files:[{rel,bytes,sha256,sourcePath,licenseState}]}
  const seen = new Set();
  const entries = converted.entries.slice().sort((a, b) => {
    const ka = `${a.kind}/${a.id}`;
    const kb = `${b.kind}/${b.id}`;
    return ka < kb ? -1 : (ka > kb ? 1 : 0);
  });
  for (const entry of entries) {
    if (!ECC_TARGET_KINDS.includes(entry.kind)) {
      throw err('INVALID_VALUE',
        `ECC pack entry kind outside frontier: ${entry.kind}`);
    }
    assertSafeId(entry.id, 'ECC pack entry id');
    const key = `${entry.kind}/${entry.id}`.toLowerCase();
    if (seen.has(key)) {
      throw err('CONFLICT', `duplicate ECC pack entry: ${key}`);
    }
    seen.add(key);
    const row = rowByEntry.get(entry);
    if (!row) {
      throw err('INVALID_VALUE',
        `converted row missing for entry ${entry.kind}/${entry.id}`);
    }
    const primaryText = renderedByRel.get(entry.path);
    if (typeof primaryText !== 'string') {
      throw err('NOT_FOUND',
        `rendered content missing for entry ${entry.kind}/${entry.id}`);
    }
    const primaryBytes = Buffer.from(primaryText, 'utf8');
    const primarySha = sha256Buf(primaryBytes);
    if (typeof entry.sha256 !== 'string' || entry.sha256 === '') {
      throw err('INVALID_VALUE',
        `ECC pack entry '${entry.kind}/${entry.id}' has no sha256 pin`);
    }
    if (entry.sha256 !== primarySha) {
      throw err('HASH_MISMATCH',
        `ECC pack entry '${entry.id}' rendered sha256 mismatch`);
    }
    const sourcePath = row.sourcePath;
    if (typeof sourcePath !== 'string' || sourcePath === '') {
      throw err('INVALID_VALUE',
        `ECC pack entry '${entry.id}' has no sourcePath`);
    }
    const licenseState = checkPackLicense(
      sourcePath, row.licenseState, 'piece');
    const ext = path.posix.extname(entry.path).toLowerCase();
    if (ext !== '.md' && ext !== '.json') {
      throw err('INVALID_VALUE',
        `ECC pack entry '${entry.id}' is not a declarative document`);
    }
    const files = [{
      rel: entry.path, bytes: primaryBytes, sha256: primarySha,
      sourcePath, licenseState,
    }];
    for (const sup of row.supportFiles ?? []) {
      const supAbs = path.resolve(rootAbs, ...sup.sourcePath.split('/'));
      const st = lstatOrNull(supAbs);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        throw err('NOT_FOUND', `ECC support piece missing: ${sup.sourcePath}`);
      }
      // Same bounded header sniff as the converter (first 128 bytes of
      // the source file): an extensionless shebang script classifies as
      // ejecutable, never as a declarative document, on either the
      // source or the destination rel.
      const needsSniff = path.posix.extname(sup.rel) === ''
        || path.posix.extname(sup.sourcePath) === '';
      const supHeader = needsSniff
        ? sniffHeader(rootAbs, sup.sourcePath) : null;
      if (classifyEccNature(sup.rel, supHeader) !== 'declarativo'
          || classifyEccNature(sup.sourcePath, supHeader) !== 'declarativo') {
        throw err('INVALID_VALUE',
          `executable support payload must not pack ECC: ${sup.rel}`);
      }
      const supLicenseState = checkPackLicense(
        sup.sourcePath, sup.licenseState, 'support piece');
      const l = readFileLimited(supAbs, limits.maxDocumentBytes);
      if (l.exceeded) {
        throw err('DOCUMENT_TOO_LARGE',
          `ECC support piece exceeds limit: ${sup.sourcePath}`);
      }
      const supSha = sha256Buf(l.content);
      if (sup.sha256 !== undefined && sup.sha256 !== supSha) {
        throw err('HASH_MISMATCH',
          `ECC support piece sha256 mismatch: ${sup.sourcePath}`);
      }
      files.push({
        rel: sup.rel, bytes: l.content, sha256: supSha,
        sourcePath: sup.sourcePath,
        licenseState: supLicenseState,
      });
    }
    // 616 secret screen over every payload byte before packing; a hit
    // drops the whole entry (tag + path reported, bytes never echoed).
    let secretTag = null;
    for (const f of files) {
      secretTag = secretPatternTag(f.bytes.toString('utf8'), f.rel);
      if (secretTag !== null) break;
    }
    if (secretTag !== null) {
      excludedBySecret.push(Object.freeze({
        kind: entry.kind, id: entry.id, path: entry.path,
        sourcePath, tag: secretTag,
      }));
      continue;
    }
    payloads.push({
      kind: entry.kind, id: entry.id, path: entry.path,
      sha256: primarySha, sourcePath, licenseState, files,
      // Catalog-facing metadata (task 569): the converter entry carries
      // the description the mounted catalog requires; modes travel when
      // the converted entry declares them (commands synthesized below).
      ...(typeof entry.description === 'string'
        ? { description: entry.description } : {}),
      ...(Array.isArray(entry.modes) ? { modes: entry.modes } : {}),
    });
  }
  // Chunk per domain in deterministic order; ids are `ecc-<kind>` then
  // `ecc-<kind>-2`, `-3`, ... so the same input always names the same packs.
  const byKind = new Map();
  for (const p of payloads) {
    if (!byKind.has(p.kind)) byKind.set(p.kind, []);
    byKind.get(p.kind).push(p);
  }
  const packs = [];
  for (const kind of [...byKind.keys()].sort()) {
    let chunk = null;
    let n = 0;
    const close = () => {
      if (!chunk || chunk.entries.length === 0) return;
      n += 1;
      const id = n === 1 ? `ecc-${kind}` : `ecc-${kind}-${n}`;
      const fileLines = chunk.entries
        .flatMap((e) => e.files.map((f) => `${f.rel} ${f.sha256}`))
        .sort();
      chunk.id = id;
      chunk.kind = kind;
      chunk.version = version;
      chunk.packSha256 = sha256Buf(
        Buffer.from(`${fileLines.join('\n')}\n`, 'utf8'));
      packs.push(chunk);
      chunk = null;
    };
    for (const p of byKind.get(kind)) {
      const fBytes = p.files.reduce((s, f) => s + f.bytes.length, 0);
      if (p.files.length > ECC_PACK_LIMITS.maxFiles
          || fBytes > ECC_PACK_LIMITS.maxTotalBytes) {
        throw err('BUNDLE_TOO_LARGE',
          `ECC entry '${p.kind}/${p.id}' alone exceeds pack limits`);
      }
      const depth = Math.max(
        ...p.files.map((f) => f.rel.split('/').length - 1));
      if (depth > ECC_PACK_LIMITS.maxDepth) {
        throw err('BUNDLE_TOO_LARGE',
          `ECC entry '${p.kind}/${p.id}' exceeds pack depth`);
      }
      if (chunk && (chunk.fileCount + p.files.length
            > ECC_PACK_LIMITS.maxFiles
          || chunk.totalBytes + fBytes > ECC_PACK_LIMITS.maxTotalBytes)) {
        close();
      }
      if (!chunk) chunk = { entries: [], fileCount: 0, totalBytes: 0 };
      chunk.entries.push(p);
      chunk.fileCount += p.files.length;
      chunk.totalBytes += fBytes;
    }
    close();
  }
  return Object.freeze({
    schemaVersion: ECC_PACK_SCHEMA, source,
    limits: ECC_PACK_LIMITS, version,
    packs, excludedBySecret,
  });
}

// Per-pack staging documents (pure): catalog + bundle + provenance +
// NOTICE bytes. The bundle source pin is the catalog digest; the pack
// digest binds every payload file hash in sorted rel order.
function eccPackDocuments(plan, pack, outRel) {
  const packRel = `${outRel}/${pack.id}`;
  const catalogEntries = pack.entries.map((e) => {
    const main = KIND_MAIN[e.kind];
    const base = path.posix.basename(e.path);
    const srcRel = main && base === main
      ? `${packRel}/payload/${path.posix.dirname(e.path)}`
      : `${packRel}/payload/${e.path}`;
    return {
      id: e.id, kind: e.kind,
      source: { uri: `file://${srcRel}` },
      // Description/modes (task 569): installBundle copies both into
      // provenance and mountBundle into the mounted catalog, whose
      // loader REQUIRES modes on commands. The converter emits no mode
      // axis for ECC commands, so a command without declared modes
      // maps to the single conventional mode 'default' — the same
      // implicit mode resolveInvocation assumes.
      ...(typeof e.description === 'string'
        ? { description: e.description } : {}),
      ...(e.kind === 'command'
        ? { modes: Array.isArray(e.modes) && e.modes.length > 0
            ? e.modes : ['default'] }
        : (Array.isArray(e.modes) ? { modes: e.modes } : {})),
    };
  });
  const catalog = { entries: catalogEntries };
  const catalogBytes = Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`,
    'utf8');
  const catalogSha = sha256Buf(catalogBytes);
  const bundle = {
    id: pack.id, version: pack.version,
    source: {
      uri: `file://${packRel}/catalog.json`, sha256: catalogSha,
      // Pinned snapshot the pack was cut from (task 569): carried
      // through install provenance and the dist journal so doctor can
      // signal when a re-pin stages newer packs than the mounted ones.
      pinnedSha: plan.source.pinnedSha,
    },
    // Kind-qualified requires: ECC bare ids repeat across domains
    // (cross-kind pairs), and a pack is one domain — the require binds
    // exactly the kind this pack cut.
    requires: pack.entries.map((e) => ({
      id: e.id, kind: e.kind, sha256: e.sha256,
    })),
    contributes: pack.entries.map((e) => `${e.kind}/${e.id}`),
  };
  // Fail fast in the packer itself: a pack that bundle-validate would
  // reject must never reach disk.
  validateBundle(bundle);
  const provenance = {
    schemaVersion: 1, pack: pack.id, domain: pack.kind,
    version: pack.version,
    source: { uri: plan.source.uri, pinnedSha: plan.source.pinnedSha },
    limits: {
      maxFiles: ECC_PACK_LIMITS.maxFiles,
      maxTotalBytes: ECC_PACK_LIMITS.maxTotalBytes,
      maxDepth: ECC_PACK_LIMITS.maxDepth,
    },
    fileCount: pack.fileCount, totalBytes: pack.totalBytes,
    packSha256: pack.packSha256, catalogSha256: catalogSha,
    entries: pack.entries.map((e) => ({
      kind: e.kind, id: e.id, path: e.path, sha256: e.sha256,
      sourcePath: e.sourcePath, licenseState: e.licenseState,
    })),
    files: pack.entries.flatMap((e) => e.files.map((f) => ({
      rel: f.rel, sha256: f.sha256, bytes: f.bytes.length,
      entry: e.id, sourcePath: f.sourcePath,
      licenseState: f.licenseState,
    }))),
  };
  return {
    packRel, catalog, catalogBytes, bundle, provenance,
    notice: buildEccPackNotice(pack.id, plan.source, pack.entries),
  };
}

function writeEccPackFile(ctx, rel, bytes) {
  const abs = resolveInside(ctx.projectRoot, rel, 'ECC pack staging');
  const st = lstatOrNull(abs);
  if (st) {
    if (!st.isFile() || st.isSymbolicLink()
        || sha256Buf(fs.readFileSync(abs)) !== sha256Buf(bytes)) {
      throw err('CONFLICT', `ECC pack staging diverged: ${rel}`);
    }
    return; // identical bytes already staged — reproducible re-pack
  }
  atomicWriteFile(abs, bytes);
}

// Precedence baseline for a self-converted pack (task 569): the
// workspace catalog (snapshot + mounted + local layers — exactly what
// mountBundle will collide against), else the installation catalog.
// Null only when neither loads (a project too broken to pack into);
// the converter then sees empty sets, which is the pre-569 behavior.
function eccPrecedenceCatalog(ctx) {
  try { return loadWorkspaceCatalog(ctx); } catch { /* fall through */ }
  try { return loadCatalog(); } catch { return null; }
}

// Pack a pinned ECC snapshot into file:// packs by domain. Dry-run by
// default (plan + digests only); apply stages the pack directories under
// outRel (project-relative; default <configDir>/ecc-packs) create-only.
// The summary carries everything needed to drive `dist bundle-validate`
// and `dist bundle-install` over the staged bundle/catalog documents.
/**
 * @param {any} ctx
 * @param {{sourceRoot?: string, pinnedSha?: string, converted?: any, outRel?: string|null, version?: string, apply?: boolean, noticeGroups?: string[]}} [options]
 */
export function packEccSnapshot(ctx, {
  sourceRoot, pinnedSha, converted = null, outRel = null,
  version = '0.1.0', apply = false, noticeGroups = [],
} = {}) {
  if (typeof sourceRoot !== 'string' || sourceRoot === '') {
    throw err('INVALID_VALUE', 'ECC pack sourceRoot required');
  }
  const rootAbs = path.isAbsolute(sourceRoot)
    ? sourceRoot
    : resolveInside(ctx.projectRoot, sourceRoot, 'ECC pack source');
  const st = lstatOrNull(rootAbs);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    throw err('ECC_SOURCE_INVALID',
      `sourceRoot must be an existing real directory: ${rootAbs}`);
  }
  const rel = outRel ?? configRel(ctx, 'ecc-packs');
  const outAbs = resolveInside(ctx.projectRoot, rel, 'ECC pack staging');
  if (!isInside(ctx.projectRoot, outAbs)) {
    throw err('INVALID_PATH', 'ECC pack staging must stay in the project');
  }
  const plan = planEccPacks({
    // Precedence baseline (565 phase 0, task 569): when the packer
    // converts the snapshot itself it must classify ids against the
    // LIVE catalog — the workspace catalog this pack will mount into,
    // falling back to the installation catalog — so exact/alias
    // collisions are namespaced (`architect` -> `ecc-architect`)
    // instead of staging packs that mountBundle must refuse whole.
    // An explicitly supplied `converted` plan is the caller's own
    // precedence responsibility and is used as-is.
    converted: converted
      ?? convertEccSnapshot({ sourceRoot: rootAbs, pinnedSha, noticeGroups,
        catalog: eccPrecedenceCatalog(ctx) }),
    sourceRoot: rootAbs, pinnedSha, version, noticeGroups,
  });
  const summarize = (docs) => ({
    source: plan.source, outRel: rel,
    limits: plan.limits,
    packs: plan.packs.map((p, i) => ({
      id: p.id, domain: p.kind, version: p.version,
      entries: p.entries.length,
      fileCount: p.fileCount, totalBytes: p.totalBytes,
      packSha256: p.packSha256,
      ...(docs ? {
        bundle: `${docs[i].packRel}/bundle.json`,
        catalog: `${docs[i].packRel}/catalog.json`,
        provenance: `${docs[i].packRel}/provenance.json`,
        notice: `${docs[i].packRel}/NOTICE.md`,
      } : {}),
    })),
    excludedBySecret: plan.excludedBySecret,
    totals: {
      packs: plan.packs.length,
      entries: plan.packs.reduce((s, p) => s + p.entries.length, 0),
      files: plan.packs.reduce((s, p) => s + p.fileCount, 0),
      bytes: plan.packs.reduce((s, p) => s + p.totalBytes, 0),
      secretExcluded: plan.excludedBySecret.length,
    },
  });
  if (!apply) {
    return Object.freeze({
      mode: 'dry-run', applied: false, ...summarize(null),
    });
  }
  // Documents are built (and bundle-validated) before any write, so a
  // bad pack fails before staging anything.
  const docs = plan.packs.map((p) => eccPackDocuments(plan, p, rel));
  return withDistLock(ctx, () => {
    for (const [i, pack] of plan.packs.entries()) {
      const d = docs[i];
      for (const e of pack.entries) {
        for (const f of e.files) {
          writeEccPackFile(ctx, `${d.packRel}/payload/${f.rel}`, f.bytes);
        }
      }
      writeEccPackFile(ctx, `${d.packRel}/NOTICE.md`,
        Buffer.from(d.notice, 'utf8'));
      writeEccPackFile(ctx, `${d.packRel}/catalog.json`, d.catalogBytes);
      writeEccPackFile(ctx, `${d.packRel}/bundle.json`,
        Buffer.from(`${JSON.stringify(d.bundle, null, 2)}\n`, 'utf8'));
      writeEccPackFile(ctx, `${d.packRel}/provenance.json`,
        Buffer.from(`${JSON.stringify(d.provenance, null, 2)}\n`, 'utf8'));
    }
    const manifest = {
      schemaVersion: 1,
      source: { uri: plan.source.uri, pinnedSha: plan.source.pinnedSha },
      limits: plan.limits,
      packs: plan.packs.map((p, i) => ({
        id: p.id, domain: p.kind, version: p.version,
        entries: p.entries.map((e) => `${e.kind}/${e.id}`),
        fileCount: p.fileCount, totalBytes: p.totalBytes,
        packSha256: p.packSha256,
        bundle: `${docs[i].packRel}/bundle.json`,
        catalog: `${docs[i].packRel}/catalog.json`,
        provenance: `${docs[i].packRel}/provenance.json`,
        notice: `${docs[i].packRel}/NOTICE.md`,
      })),
      excludedBySecret: plan.excludedBySecret,
    };
    writeEccPackFile(ctx, `${rel}/manifest.json`,
      Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    return Object.freeze({
      mode: 'applied', applied: true, ...summarize(docs),
      manifest: `${rel}/manifest.json`,
    });
  });
}

// ---- mounted catalog layer ------------------------------------------------
// <configDir>/mounted-catalog.json: entries contributed by installed
// bundles, merged into the workspace catalog at load time. Paths are
// configDir-relative (same resolution as snapshot entries).
const MOUNTED_REL = 'mounted-catalog.json';

export function loadMounted(ctx) {
  const rel = configRel(ctx, MOUNTED_REL);
  const abs = resolveInside(ctx.projectRoot, rel, 'mounted catalog');
  const st = lstatOrNull(abs);
  if (!st) return { schemaVersion: 1, entries: [] };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', `${rel} is not a regular file`);
  }
  const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  const doc = JSON.parse(decodeUtf8Strict(l.content, 'MALFORMED', rel));
  if (doc === null || typeof doc !== 'object'
      || !Array.isArray(doc.entries)) {
    throw err('MALFORMED', `${rel} has invalid shape`);
  }
  return doc;
}

function saveMounted(ctx, doc, meta) {
  return commitRegistryFile(ctx, {
    registry: 'mounted-catalog', rel: MOUNTED_REL,
    bytes: Buffer.from(JSON.stringify(doc, null, 2) + '\n', 'utf8'),
    op: meta?.op ?? 'mounted-write', id: meta?.id ?? null,
    journalExtra: meta?.journalExtra ?? null,
  });
}

// Exported for doctor's mounted-bundle audit (task 569): provenance is
// the only record of what an installed bundle contributes and of its
// source pin when it declared one.
export function loadProvenance(ctx, bundleId) {
  const rel = configRel(ctx, `bundles/${bundleId}/provenance.json`);
  const abs = resolveInside(ctx.projectRoot, rel, 'bundle provenance');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('NOT_FOUND', `bundle '${bundleId}' is not installed`);
  }
  const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  return JSON.parse(decodeUtf8Strict(l.content, 'MALFORMED', rel));
}

function bundleProvenanceRel(ctx, bundleId) {
  return configRel(ctx, `bundles/${bundleId}/provenance.json`);
}

// The install-time CAS anchor (task 569-R3): installBundle journals
// the sha256 of the provenance.json bytes (op bundle-install) — the
// anchor for the whole pack, because provenance carries every file
// hash and the source pin. Editing provenance to bless drifted bytes
// changes its hash, so mount and doctor both verify the live bytes
// against the NEWEST bundle-install anchor for that exact rel in the
// dist journal. No anchor in the retained (bounded, compactable)
// journal fails closed (MALFORMED): an unanchored provenance is not
// auditable, and silently mounting it would re-open the re-bless
// bypass. A malformed or divergent anchor sha is HASH_MISMATCH.
export function verifyBundleProvenanceAnchor(ctx, bundleId,
    journal = null) {
  assertSafeId(bundleId, 'bundle id');
  const rel = bundleProvenanceRel(ctx, bundleId);
  const abs = resolveInside(ctx.projectRoot, rel, 'bundle provenance');
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    throw err('NOT_FOUND', `bundle '${bundleId}' is not installed`);
  }
  const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  const sha256 = sha256Buf(l.content);
  const trail = journal ?? readDistJournal(ctx);
  const anchor = [...trail.entries].reverse().find(
    (e) => e.op === 'bundle-install' && e.id === bundleId && e.rel === rel);
  if (!anchor) {
    throw err('MALFORMED',
      `bundle '${bundleId}' provenance.json has no dist-journal `
      + 'bundle-install anchor; refusing an unanchored pack (task 569)');
  }
  if (typeof anchor.newSha256 !== 'string' || !SHA_RE.test(anchor.newSha256)
      || anchor.newSha256 !== sha256) {
    throw err('HASH_MISMATCH',
      `bundle '${bundleId}' provenance.json bytes diverge from the `
      + 'dist-journal bundle-install anchor');
  }
  return Object.freeze({ rel, sha256, anchor });
}

// Bounded on-disk inventory of a bundle dir (task 569-R1): walk real
// directories only — symlinks and non-regular entries fail closed,
// never followed — under the same count/depth bounds install used
// (payload cap plus provenance.json itself). Returns absolute paths
// of every regular file actually present.
function listBundleDiskFiles(ctx, bundleId, bundleAbs) {
  const out = [];
  const shownRel = (abs) => path.relative(ctx.projectRoot, abs)
    .split(path.sep).join('/');
  const walk = (dirAbs, depth) => {
    if (depth > MAX_BUNDLE_DEPTH) {
      throw err('MALFORMED',
        `bundle '${bundleId}' directory exceeds depth `
        + `${MAX_BUNDLE_DEPTH}: ${shownRel(dirAbs)}`);
    }
    let names;
    try {
      names = fs.readdirSync(dirAbs).sort();
    } catch (e) {
      if (e.code === 'ENOENT') {
        throw err('NOT_FOUND', `bundle '${bundleId}' directory missing`);
      }
      throw e;
    }
    for (const name of names) {
      const abs = path.join(dirAbs, name);
      const st = lstatOrNull(abs);
      if (!st) {
        throw err('MALFORMED',
          `bundle '${bundleId}' file vanished during scan: ${shownRel(abs)}`);
      }
      if (st.isSymbolicLink()) {
        throw err('MALFORMED',
          `bundle '${bundleId}' contains a link: ${shownRel(abs)}`);
      }
      if (st.isDirectory()) {
        walk(abs, depth + 1);
        continue;
      }
      if (!st.isFile()) {
        throw err('MALFORMED',
          `bundle '${bundleId}' contains a non-regular file: `
          + shownRel(abs));
      }
      out.push(abs);
      if (out.length > MAX_BUNDLE_FILES + 1) {
        throw err('MALFORMED',
          `bundle '${bundleId}' directory exceeds the installed-file `
          + `bound: ${shownRel(abs)}`);
      }
    }
  };
  walk(bundleAbs, 0);
  return out;
}

// Re-verify and re-screen EVERY installed file of a bundle before it
// can mount (tasks 569 + 616-R1): provenance.files is the install-time
// manifest covering main files AND support pieces of directory
// entries, so a support file tampered with after install — or a
// provenance edited to bless tampered bytes — still fails closed
// here, before saveMounted, with the same tag-only secret gate
// install used. The manifest alone is never trusted as the inventory
// (task 569-R1): the bundle directory is walked (bounded, links
// refused) and the on-disk regular-file set must equal
// provenance.files ∪ {provenance.json} — installBundle writes exactly
// the payload files plus provenance.json (tmp staging is renamed away
// under the lock), so any other regular file is unlisted by
// construction. Deleting a support record from the manifest while
// replacing the support on disk, or planting an extra file in the
// bundle dir, therefore fails closed (MALFORMED) instead of escaping
// the re-screen. An absent/malformed files manifest, a record
// escaping the bundle dir, a missing file or a sha mismatch all
// refuse the mount, and every mountable entry's main file must be
// covered by the manifest. Returns the number of files scanned.
function rescanBundleFiles(ctx, bundleId, prov, typed, limits) {
  if (!Array.isArray(prov.files)) {
    throw err('MALFORMED',
      `bundle '${bundleId}' provenance lacks a files manifest; `
      + 'refusing to mount an unverified pack');
  }
  const mountable = typed.filter((e) => typeof e.file === 'string');
  if (mountable.length > 0 && prov.files.length === 0) {
    throw err('MALFORMED',
      `bundle '${bundleId}' provenance files manifest is empty `
      + 'but entries declare files');
  }
  const bundleAbs = resolveInside(ctx.projectRoot,
    configRel(ctx, `bundles/${bundleId}`), 'bundle dir');
  const covered = new Set();
  const records = [];
  for (const f of prov.files) {
    if (f === null || typeof f !== 'object'
        || typeof f.rel !== 'string' || f.rel === ''
        || typeof f.sha256 !== 'string' || !SHA_RE.test(f.sha256)) {
      throw err('MALFORMED',
        `bundle '${bundleId}' provenance file record is malformed`);
    }
    const abs = resolveInside(ctx.projectRoot, f.rel, 'bundle file');
    if (!isInside(bundleAbs, abs)) {
      throw err('MALFORMED',
        `provenance file outside bundle dir: ${f.rel}`);
    }
    records.push({ rel: f.rel, abs, sha256: f.sha256 });
    covered.add(abs);
  }
  // Disk-set equality (task 569-R1): every regular file in the bundle
  // dir must be listed in provenance.files, and every listed file (and
  // provenance.json itself) must be present. An unlisted regular file
  // is an unscanned payload path; a listed-but-absent record means the
  // manifest no longer describes the bytes that would mount. Both are
  // MALFORMED, before any hash/secret verdict and before saveMounted.
  const provAbs = resolveInside(ctx.projectRoot,
    bundleProvenanceRel(ctx, bundleId), 'bundle provenance');
  const expected = new Set(covered);
  expected.add(provAbs);
  const shownRel = (abs) => path.relative(ctx.projectRoot, abs)
    .split(path.sep).join('/');
  const onDisk = listBundleDiskFiles(ctx, bundleId, bundleAbs);
  const diskSet = new Set(onDisk);
  for (const abs of onDisk) {
    if (!expected.has(abs)) {
      throw err('MALFORMED',
        `bundle '${bundleId}' contains unlisted file: ${shownRel(abs)}; `
        + 'the on-disk set must equal provenance.files plus '
        + 'provenance.json');
    }
  }
  for (const abs of expected) {
    if (!diskSet.has(abs)) {
      throw err('MALFORMED',
        `bundle '${bundleId}' provenance lists a file absent on disk: `
        + shownRel(abs));
    }
  }
  for (const rec of records) {
    const fst = lstatOrNull(rec.abs);
    if (!fst || fst.isSymbolicLink() || !fst.isFile()) {
      throw err('NOT_FOUND', `bundle file missing: ${rec.rel}`);
    }
    if (sha256File(rec.abs, limits.maxDocumentBytes) !== rec.sha256) {
      throw err('HASH_MISMATCH', `bundle file diverged: ${rec.rel}`);
    }
    assertPackSecretClean(rec.abs, rec.rel, limits);
  }
  for (const e of mountable) {
    const abs = resolveInside(ctx.projectRoot,
      configRel(ctx, `bundles/${bundleId}/${e.file}`),
      'mounted resource');
    if (!covered.has(abs)) {
      throw err('MALFORMED',
        `bundle entry ${e.kind}/${e.id} file is not covered by the `
        + `provenance files manifest: ${e.file}`);
    }
  }
  return prov.files.length;
}

// Mount an installed bundle: its typed entries join the workspace catalog
// so workflow packets and hosts resolve them like any snapshot resource.
// Directory sources mount their kind's conventional main file (recorded
// in provenance at install time); entries without one are reported, not
// silently dropped. Precedence is fail-closed and deterministic: the
// snapshot (and other bundles' mounts) keep their ids — a same-kind
// collision, a same-kind alias shadow, or a bare id already taken in
// ANOTHER kind (by an entry OR by a snapshot alias of another kind,
// task 569-R2) is CATALOG_DUPLICATE, never a silent overwrite — while
// re-mounting THIS bundle's own entry refreshes it in place. The
// cross-kind bare-id rule (task 569) exists because host projection
// flattens kinds (commands project as skills on several hosts), so
// `skill/<id>` + `command/<id>` mounted together collide downstream
// even though the catalog keys them apart; the first mount wins the
// bare id and a later domain pack is refused until the holder is
// unmounted. Every check runs before saveMounted, so a refused mount
// leaves the previous mounted state untouched and can never persist
// a mounted-catalog the loader would reject.
export function mountBundle(ctx, bundleId) {
  assertSafeId(bundleId, 'bundle id');
  return withDistLock(ctx, () => {
    const prov = loadProvenance(ctx, bundleId);
    // Provenance is disk data: a malformed entries array must not
    // persist a bad kind into mounted-catalog (which then breaks every
    // catalog load until hand-repaired).
    if (!Array.isArray(prov.entries)) {
      throw err('MALFORMED', `bundle '${bundleId}' provenance is malformed`);
    }
    const typed = prov.entries.filter((e) => e !== null
      && typeof e === 'object' && RESOURCE_KINDS.has(e.kind));
    const limits = loadLimits();
    // Source pin (task 569): provenance is disk data, so a present pin
    // must be a well-formed snapshot SHA or the mount refuses to
    // bless it into the mounted layer and the dist journal.
    const sourcePin = prov.source?.pinnedSha ?? null;
    if (sourcePin !== null && !ECC_PIN_RE.test(sourcePin)) {
      throw err('MALFORMED',
        `bundle '${bundleId}' provenance source.pinnedSha is malformed`);
    }
    const mounted = loadMounted(ctx);
    const snapshot = loadWorkspaceCatalog(ctx);
    // Mount is the last gate before the catalog consumes the pack:
    // every installed file (mains and supports alike) is re-hashed
    // against provenance.files and re-screened here, before anything
    // is written — a pack whose bytes drifted after install, or whose
    // provenance was edited to match drifted bytes, cannot mount.
    // The rescan runs first so its HASH_MISMATCH/SECRET verdicts keep
    // precedence; the provenance CAS anchor then closes the remaining
    // re-bless case — clean-but-different bytes whose hashes were
    // edited into provenance pass the rescan, but the edited
    // provenance.json bytes no longer match the dist-journal
    // bundle-install anchor (task 569-R3). No anchor in the retained
    // journal is MALFORMED, fail closed.
    // (After the snapshot load so an already-mounted tampered entry
    // still surfaces RESOURCE_INTEGRITY_MISMATCH from the catalog
    // loader, the established mount-remount contract.)
    const filesScanned = rescanBundleFiles(ctx, bundleId, prov, typed,
      limits);
    verifyBundleProvenanceAnchor(ctx, bundleId);
    const unmounted = [];
    const addedPaths = new Set();
    const newEntries = [];
    // Bare-id index over everything already catalogued (snapshot
    // entries and aliases, prior mounts, local overlay) plus entries
    // added by this mount: bare id (lowercased) -> Map(kind -> id as
    // catalogued).
    const bareKinds = new Map();
    const indexBare = (x) => {
      const bare = String(x.id).toLowerCase();
      if (!bareKinds.has(bare)) bareKinds.set(bare, new Map());
      bareKinds.get(bare).set(x.kind, x.id);
    };
    for (const x of snapshot.entries) indexBare(x);
    // Snapshot aliases hold bare ids too (task 569-R2): a native
    // command alias pipeline->plan-work occupies bare 'pipeline' in
    // kind command, so a mounted skill/pipeline must fail closed as a
    // cross-kind bare-id collision instead of colliding with the
    // alias at host projection (commands project as skills). Bare ids
    // are matched whole: namespaced ids (ecc-pipeline) never clash
    // with the bare alias they were namespaced away from.
    for (const a of snapshot.aliases ?? []) indexBare(a);
    for (const e of typed) {
      const key = `${e.kind}/${e.id}`.toLowerCase();
      if (typeof e.file !== 'string') {
        unmounted.push(key);
        continue;
      }
      if (typeof e.id !== 'string' || !ID_RE.test(e.id)) {
        throw err('MALFORMED', `bundle entry ${key} has invalid id`);
      }
      // A mounted entry without a recorded sha would skip integrity
      // verification — provenance tampering to null must fail closed.
      if (typeof e.sha256 !== 'string' || !SHA_RE.test(e.sha256)) {
        throw err('MALFORMED',
          `bundle entry ${key} lacks a sha256 pin`);
      }
      // byKey includes already-mounted entries: re-mounting THIS bundle's
      // own entry is a refresh; snapshot ids and other bundles' ids are
      // real collisions.
      const existing = snapshot.byKey.get(key);
      if (existing && existing.bundle !== bundleId) {
        throw err('CATALOG_DUPLICATE',
          `mounted entry ${key} collides with catalog`);
      }
      if (snapshot.aliases.some((a) => a.kind === e.kind
          && a.id.toLowerCase() === e.id.toLowerCase())) {
        throw err('CATALOG_DUPLICATE',
          `mounted ${key} shadows a catalog alias`);
      }
      // Cross-domain bare-id collision (task 569): the same bare id
      // under a different kind already catalogued (or added earlier
      // in this very mount) fails closed here, at the governed
      // writer, instead of surfacing as a downstream projection
      // collision. Own-bundle same-kind refresh is exempt.
      const clash = bareKinds.get(e.id.toLowerCase());
      if (clash) {
        for (const [kind, id] of clash) {
          if (kind !== e.kind) {
            throw err('CATALOG_DUPLICATE',
              `mounted entry ${key} bare id '${e.id}' already exists `
              + `as ${kind}/${id}; cross-domain bare-id collisions `
              + 'fail closed (unmount the holder or rename the entry)');
          }
        }
      }
      // The mounted loader requires modes on commands: refuse here
      // instead of persisting a mounted-catalog every later load
      // would reject. (After the collision checks above: precedence
      // errors name the colliding entry, not its shape.)
      if (e.kind === 'command'
          && (!Array.isArray(e.modes) || e.modes.length === 0
            || !e.modes.every((m) => typeof m === 'string' && m.trim() !== '')
            || new Set(e.modes).size !== e.modes.length)) {
        throw err('MALFORMED',
          `mounted command/${e.id} requires unique non-empty modes`);
      }
      if (e.tier !== undefined && !CATALOG_TIERS.includes(e.tier)) {
        throw err('MALFORMED',
          `bundle entry ${key} has invalid tier '${e.tier}'`);
      }
      const i = mounted.entries.findIndex(
        (x) => `${x.kind}/${x.id}`.toLowerCase() === key);
      const pathRel = `bundles/${bundleId}/${e.file}`;
      if (addedPaths.has(pathRel.toLowerCase())) {
        throw err('CATALOG_DUPLICATE',
          `duplicate mounted path ${pathRel}`);
      }
      addedPaths.add(pathRel.toLowerCase());
      const fileRel = configRel(ctx, pathRel);
      const fileAbs = resolveInside(
        ctx.projectRoot, fileRel, 'mounted resource');
      const fst = lstatOrNull(fileAbs);
      if (!fst || fst.isSymbolicLink() || !fst.isFile()) {
        throw err('NOT_FOUND',
          `bundle file missing for ${key}: ${e.file}`);
      }
      const sha = sha256File(fileAbs);
      if (sha !== e.sha256) {
        throw err('HASH_MISMATCH',
          `bundle file diverged for ${key}: ${e.file}`);
      }
      const entry = { kind: e.kind, id: e.id,
        path: pathRel, sha256: sha,
        bundle: bundleId,
        ...(Array.isArray(e.modes) ? { modes: e.modes } : {}),
        ...(typeof e.description === 'string'
          ? { description: e.description } : {}),
        ...(e.tier !== undefined ? { tier: e.tier } : {}),
        ...(sourcePin !== null ? { sourcePin } : {}) };
      newEntries.push(entry);
      indexBare(entry);
      if (i >= 0) mounted.entries[i] = entry;
      else mounted.entries.push(entry);
    }
    saveMounted(ctx, mounted, { op: 'bundle-mount', id: bundleId,
      journalExtra: sourcePin !== null ? { sourcePin } : null });
    return Object.freeze({ bundle: bundleId,
      mounted: typed.filter((e) => typeof e.file === 'string')
        .map((e) => `${e.kind}/${e.id}`),
      unmounted, filesScanned });
  });
}

function unmountInner(ctx, bundleId) {
  const mounted = loadMounted(ctx);
  const before = mounted.entries.length;
  mounted.entries = mounted.entries.filter(
    (e) => e.bundle !== bundleId);
  saveMounted(ctx, mounted, { op: 'bundle-unmount', id: bundleId });
  return { unmounted: before - mounted.entries.length,
    bundle: bundleId };
}

export function unmountBundle(ctx, bundleId) {
  assertSafeId(bundleId, 'bundle id');
  return withDistLock(ctx,
    () => Object.freeze(unmountInner(ctx, bundleId)));
}

// Uninstall: unmount, then delete only files still matching provenance —
// user-modified bytes are left behind, never clobbered.
export function uninstallBundle(ctx, bundleId, { keepFiles = false } = {}) {
  assertSafeId(bundleId, 'bundle id');
  return withDistLock(ctx, () => {
    const unmounted = unmountInner(ctx, bundleId);
    const provAbs0 = resolveInside(ctx.projectRoot,
      configRel(ctx, `bundles/${bundleId}/provenance.json`),
      'bundle provenance');
    const provSt = lstatOrNull(provAbs0);
    const provSha = (provSt && provSt.isFile() && !provSt.isSymbolicLink())
      ? sha256Buf(readFileLimited(provAbs0,
          loadLimits().maxDocumentBytes).content)
      : null;
    const prov = loadProvenance(ctx, bundleId);
    const deleted = [];
    const leftBehind = [];
    if (!keepFiles) {
      const baseRel = configRel(ctx, `bundles/${bundleId}`);
      for (const f of prov.files ?? []) {
        // Provenance is disk data: rel paths MUST stay inside the bundle
        // directory or a tampered provenance would delete unrelated files.
        // startsWith alone is bypassable via `bundles/x/../y` — check the
        // resolved path.
        if (typeof f.rel !== 'string') {
          throw err('MALFORMED', 'provenance file rel must be a string');
        }
        const bundleAbs = resolveInside(
          ctx.projectRoot, baseRel, 'bundle dir');
        const abs = resolveInside(
          ctx.projectRoot, f.rel, 'bundle uninstall');
        if (!isInside(bundleAbs, abs)) {
          throw err('MALFORMED',
            `provenance file outside bundle dir: ${f.rel}`);
        }
        const st = lstatOrNull(abs);
        if (!st) continue;
        if (st.isSymbolicLink() || !st.isFile()
            || sha256File(abs) !== f.sha256) {
          leftBehind.push(f.rel);
          continue;
        }
        fs.unlinkSync(abs);
        deleted.push(f.rel);
      }
      const provAbs = resolveInside(ctx.projectRoot,
        `${baseRel}/provenance.json`, 'bundle provenance');
      const pst = lstatOrNull(provAbs);
      if (pst && !pst.isSymbolicLink() && pst.isFile()) {
        fs.unlinkSync(provAbs);
        deleted.push(`${baseRel}/provenance.json`);
      }
      // Prune the bundle directory only when nothing is left in it: a
      // diverged or user file (leftBehind, or any extra file) keeps the
      // directory and its bytes intact.
      if (leftBehind.length === 0) {
        const bundleAbs = resolveInside(
          ctx.projectRoot, baseRel, 'bundle dir');
        const bst = lstatOrNull(bundleAbs);
        if (bst && bst.isDirectory() && !bst.isSymbolicLink()) {
          try { fs.rmdirSync(bundleAbs); }
          catch (e) {
            // ENOTEMPTY: content still inside; ENOENT: already gone.
            if (e.code !== 'ENOTEMPTY' && e.code !== 'ENOENT') throw e;
          }
        }
      }
    }
    distJournalAppend(ctx, {
      at: new Date().toISOString(), op: 'bundle-uninstall',
      registry: 'bundles', id: bundleId,
      rel: configRel(ctx, `bundles/${bundleId}/provenance.json`),
      previousSha256: provSha, newSha256: null, journaled: false,
      keepFiles,
    }, distJournalState(ctx, 'bundles'));
    return Object.freeze({ bundle: bundleId, ...unmounted,
      deleted, leftBehind });
  });
}

// ---- G7: distribution self-test ----------------------------------------
// End-to-end probe of the distribution loop (discovery -> validation ->
// dry-run -> install -> mount -> unmount -> uninstall) against a fixture
// generated inside the project and always removed afterwards. Each step
// is recorded pass/fail; the report is a diagnostic, not telemetry.
const SELFTEST_ID = 'scopegrain-selftest';

export function selfTestDist(ctx) {
  const steps = [];
  const scratchRel = configRel(ctx, 'selftest-scratch');
  const scratchAbs = resolveInside(
    ctx.projectRoot, scratchRel, 'selftest scratch');
  const bundleRel = configRel(ctx, `bundles/${SELFTEST_ID}`);
  const step = (name, fn) => {
    try {
      const detail = fn();
      steps.push({ step: name, ok: true, detail: detail ?? null });
      return true;
    } catch (e) {
      steps.push({ step: name, ok: false,
        error: { code: e.code ?? 'ERROR', message: String(e.message ?? e) } });
      return false;
    }
  };
  const cleanup = () => {
    try { fs.rmSync(scratchAbs, { recursive: true, force: true }); }
    catch { /* best effort */ }
    try {
      const bundleAbs = resolveInside(
        ctx.projectRoot, bundleRel, 'selftest bundle');
      fs.rmSync(bundleAbs, { recursive: true, force: true });
    } catch { /* best effort */ }
    // A mounted remnant must not stay behind: drop its entries if the
    // unmount step never ran.
    try {
      withDistLock(ctx, () => {
        const mounted = loadMounted(ctx);
        const filtered = mounted.entries.filter(
          (e) => e.bundle !== SELFTEST_ID);
        if (filtered.length !== mounted.entries.length) {
          mounted.entries = filtered;
          saveMounted(ctx, mounted,
            { op: 'selftest-cleanup', id: SELFTEST_ID });
        }
      });
    } catch { /* best effort */ }
  };
  try {
    const skillBody = '# selftest\nscopegrain distribution probe\n';
    const skillSha = sha256Buf(Buffer.from(skillBody, 'utf8'));
    step('prepare', () => {
      fs.mkdirSync(scratchAbs, { recursive: true });
      fs.writeFileSync(path.join(scratchAbs, 'SKILL.md'), skillBody);
      const cat = { entries: [{ id: 'selftest-skill', kind: 'skill',
        source: { uri: `file://${scratchRel}/SKILL.md` } }] };
      fs.writeFileSync(path.join(scratchAbs, 'cat.json'),
        JSON.stringify(cat));
      return { scratch: scratchRel };
    });
    let stack = null;
    step('discovery', () => {
      stack = loadCatalogStack(ctx,
        [{ uri: `file://${scratchRel}/cat.json` }]);
      if (!stack.entries.some((e) => e.id === 'selftest-skill')) {
        throw err('NOT_FOUND', 'selftest entry not discovered');
      }
      return { entries: stack.entries.length };
    });
    let bundle = null;
    step('validate', () => {
      bundle = validateBundle({ id: SELFTEST_ID, version: '0.0.1',
        requires: [{ id: 'selftest-skill', sha256: skillSha }] },
        new Set((stack?.entries ?? []).map((e) => e.id)));
      return { requires: bundle.requires?.length ?? 1 };
    });
    step('dry-run', () => {
      const dry = installBundle(ctx, { id: SELFTEST_ID, version: '0.0.1',
        requires: [{ id: 'selftest-skill', sha256: skillSha }] },
        [{ uri: `file://${scratchRel}/cat.json` }]);
      if (dry.mode !== 'dry-run' || dry.files.length < 1) {
        throw err('INVALID_VALUE', 'dry-run did not plan files');
      }
      return { files: dry.files.length };
    });
    step('install', () => {
      const done = installBundle(ctx, { id: SELFTEST_ID, version: '0.0.1',
        requires: [{ id: 'selftest-skill', sha256: skillSha }] },
        [{ uri: `file://${scratchRel}/cat.json` }], { apply: true });
      if (done.applied !== true) {
        throw err('INVALID_VALUE', 'install did not apply');
      }
      const prov = loadProvenance(ctx, SELFTEST_ID);
      if (!Array.isArray(prov.files) || prov.files.length < 1) {
        throw err('MALFORMED', 'provenance missing file records');
      }
      return { provenance: prov.files.length };
    });
    step('mount', () => {
      const m = mountBundle(ctx, SELFTEST_ID);
      const mounted = loadMounted(ctx);
      if (!mounted.entries.some((e) => e.bundle === SELFTEST_ID)) {
        throw err('NOT_FOUND', 'bundle not in mounted catalog');
      }
      return { mounted: m.mounted.length };
    });
    step('unmount', () => {
      const u = unmountBundle(ctx, SELFTEST_ID);
      if (loadMounted(ctx).entries
        .some((e) => e.bundle === SELFTEST_ID)) {
        throw err('INVALID_VALUE', 'mounted entries not removed');
      }
      return { unmounted: u.unmounted };
    });
    step('uninstall', () => {
      const u = uninstallBundle(ctx, SELFTEST_ID);
      if (lstatOrNull(resolveInside(ctx.projectRoot,
        `${bundleRel}/provenance.json`, 'selftest provenance'))) {
        throw err('INVALID_VALUE', 'bundle files left behind');
      }
      return { deleted: u.deleted.length };
    });
  } finally {
    cleanup();
  }
  return Object.freeze({
    ok: steps.every((s) => s.ok) && steps.length === 8,
    steps: Object.freeze(steps),
  });
}
