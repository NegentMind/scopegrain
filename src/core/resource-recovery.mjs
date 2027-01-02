// SPDX-License-Identifier: Apache-2.0
// Resource recovery: read-only diagnosis plus a guarded restore flow that
// only ever sources bytes from THIS installation at the SHA the project
// snapshot expects. Never downloads, never uses legacy/global fallbacks.
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { resolveInside } from './paths.mjs';
import { lstatOrNull, readFileLimited } from './fsx.mjs';
import { loadLimits } from './policy.mjs';
import {
  catalogDestRel, getResource, loadCatalog, loadWorkspaceCatalog,
  resolveCatalogEntry,
} from './catalog.mjs';
import { applyPlan, preflightPlan } from './bootstrap.mjs';

const SHA = /^[0-9a-f]{64}$/i;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const VALID_KIND = /^(command|agent|skill|rule|reference|profile|prompt|mcp)$/;

const FIND_KEYS = new Set(['kind', 'query']);
const DIAG_KEYS = new Set(['kind', 'id']);
const RESTORE_KEYS = new Set(['kind', 'id', 'expectedCurrentHash']);

function requireClosed(v, keys, label) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    throw err('INVALID_ARGS', `${label} must be an object`);
  }
  for (const k of Object.keys(v)) {
    if (!keys.has(k)) {
      throw err('INVALID_ARGS', `unknown ${label} key '${k}'`);
    }
  }
}

function requireKindId({ kind, id }) {
  if (typeof kind !== 'string' || !VALID_KIND.test(kind)) {
    throw err('INVALID_ARGS', `invalid resource kind '${kind}'`);
  }
  if (typeof id !== 'string' || id === '') {
    throw err('INVALID_ARGS', 'id must be a non-empty string');
  }
}

function configDirAbs(ctx) {
  return ctx.configDir === '.'
    ? ctx.projectRoot
    : resolveInside(ctx.projectRoot, ctx.configDir, 'config directory');
}

// Bounded read resolved through the project root: catches junctions even
// when the configDir itself was swapped after load.
function readProjectFile(ctx, rel) {
  const abs = resolveInside(ctx.projectRoot,
    `${ctx.configDir === '.' ? '' : `${ctx.configDir}/`}${rel}`,
    `resource ${rel}`);
  return readFileLimited(abs, loadLimits().maxDocumentBytes);
}

const SUGGEST_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'for', 'and', 'to', 'in', 'on', 'with', 'is',
  'are', 'or', 'when', 'that', 'this', 'it', 'as', 'be', 'by', 'at',
]);
const sugTok = (s) => new Set(String(s).toLowerCase()
  .split(/[^a-z0-9]+/)
  .filter((t) => t !== '' && !SUGGEST_STOPWORDS.has(t)));

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Deterministic relevance ranking over catalog metadata. Scores are
// declared with their reasons so a suggestion is auditable, never opaque.
// Catalog has no recency data — that signal is intentionally absent.
function scoreSuggestions(catalog, kind, id, limit = 5) {
  const idToks = sugTok(id);
  const low = id.toLowerCase();
  const out = [];
  for (const e of catalog.entries) {
    let score = 0;
    const reasons = [];
    const shared = [...idToks].filter((t) => sugTok(e.id).has(t));
    if (shared.length) {
      score += shared.length * 3;
      reasons.push(`id:${shared.join(',')}`);
    }
    const eLow = e.id.toLowerCase();
    if (eLow.includes(low) || low.includes(eLow)) {
      score += 2;
      reasons.push('id-substring');
    }
    // A near-identical id is the strongest typo signal: without it, token
    // matches (e.g. every *plan* command) crowd out the intended target.
    const dist = editDistance(low, eLow);
    if (dist <= 2) {
      score += 4;
      reasons.push(`edit:${dist}`);
    }
    const dShared = [...idToks]
      .filter((t) => sugTok(e.description ?? '').has(t));
    if (dShared.length) {
      score += dShared.length;
      reasons.push(`desc:${dShared.join(',')}`);
    }
    if (e.kind === kind) { score += 2; reasons.push('same-kind'); }
    if (Array.isArray(e.modes) && e.modes.includes(low)) {
      score += 3;
      reasons.push(`mode:${low}`);
    }
    const deps = ['agents', 'skills', 'rules', 'references', 'prompts']
      .flatMap((k) => (Array.isArray(e[k]) ? e[k] : []));
    if (deps.includes(id)) { score += 4; reasons.push('binds-id'); }
    if (score > 0) out.push({ kind: e.kind, id: e.id, score, reasons });
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return out.slice(0, limit);
}

const STATUS_HINT = {
  'missing': 'run `resource restore` to rewrite snapshot-pinned bytes from this installation',
  'drift': 'diff the body, then `resource restore` with the current sha256 as expectedCurrentHash — or re-pin the catalog if the drift is intended',
  'invalid-form': 'path is a link or non-file; remove it and `resource restore`',
  'unreadable': 'fix read access, then re-diagnose',
  'oversized': 'body exceeds maxDocumentBytes; shrink the resource or raise the limit deliberately',
  'legacy-unpinned': 'snapshot v1 entry without sha256; migrate the snapshot before restore is possible',
};

function resolveEntry(catalog, kind, id) {
  const { entry } = resolveCatalogEntry(catalog, kind, id);
  if (!entry) {
    const near = scoreSuggestions(catalog, kind, id, 3);
    throw err('CATALOG_UNKNOWN_ID',
      `unknown ${kind} '${id}'`
        + (near.length
          ? ` — did you mean ${near.map((s) => s.id).join(', ')}?`
          : ''));
  }
  return entry;
}

export function findResources(ctx, input = {}) {
  requireClosed(input, FIND_KEYS, 'search input');
  const { kind, query } = input;
  if (kind !== undefined
      && (typeof kind !== 'string' || !VALID_KIND.test(kind))) {
    throw err('INVALID_ARGS', `invalid resource kind '${kind}'`);
  }
  if (query !== undefined && typeof query !== 'string') {
    throw err('INVALID_ARGS', 'query must be a string');
  }
  // Metadata-only so search works even when a body is missing.
  const catalog = loadWorkspaceCatalog(ctx, { verifyResources: false });
  const q = query?.toLowerCase() ?? null;
  return {
    entries: catalog.entries
      .filter((e) => (kind === undefined || e.kind === kind)
        && (q === null || e.id.toLowerCase().includes(q)
          || e.description.toLowerCase().includes(q)))
      .map((e) => ({
        kind: e.kind, id: e.id, path: catalogDestRel(e),
        description: e.description,
      })),
    integrity: catalog.integrity, warnings: catalog.warnings,
  };
}

// Presence/form first; only a regular file gets a hash comparison.
export function diagnoseResource(ctx, input) {
  requireClosed(input, DIAG_KEYS, 'diagnose input');
  requireKindId(input);
  const { kind, id } = input;
  const catalog = loadWorkspaceCatalog(ctx, { verifyResources: false });
  const e = resolveEntry(catalog, kind, id);
  const rel = catalogDestRel(e);
  const abs = path.join(configDirAbs(ctx), rel);
  const st = lstatOrNull(abs);
  const base = {
    kind, id, requestedId: id, canonicalId: e.id,
    path: rel, integrity: catalog.integrity,
    warnings: catalog.warnings,
    transport: 'not-probed',
    requiresSeparateActivation: true,
  };
  const withDiagnosis = (status, extra = {}) => ({
    ...base, status,
    hint: STATUS_HINT[status] ?? null,
    suggestions: scoreSuggestions(catalog, kind, e.id),
    ...extra,
  });
  if (!st) return withDiagnosis('missing');
  if (!st.isFile() || st.isSymbolicLink()) {
    return withDiagnosis('invalid-form');
  }
  if (catalog.snapshotVersion === 1) {
    return withDiagnosis('legacy-unpinned');
  }
  let limited;
  try {
    limited = readProjectFile(ctx, rel);
  } catch (readErr) {
    return withDiagnosis('unreadable', { error: readErr.code ?? 'READ_FAILED' });
  }
  if (limited.exceeded) return withDiagnosis('oversized');
  const actual = sha(limited.content);
  if (actual !== e.sha256.toLowerCase()) {
    return withDiagnosis('drift', { actualSha256: actual });
  }
  return { ...base, status: 'healthy', actualSha256: actual };
}

// Dry-run plan only. Origin is always this installation's canonical entry
// — and only when its bytes hash exactly to the snapshot expectation.
/**
 * @param {any} ctx
 * @param {any} input
 * @param {{ installRoot?: string }} [options]
 */
export function prepareResourceRestore(ctx, input, { installRoot } = {}) {
  requireClosed(input, RESTORE_KEYS, 'restore input');
  requireKindId(input);
  const { kind, id, expectedCurrentHash } = input;
  if (expectedCurrentHash !== null
      && (typeof expectedCurrentHash !== 'string'
        || !SHA.test(expectedCurrentHash))) {
    throw err('INVALID_ARGS',
      'expectedCurrentHash must be null or a sha256 hex string');
  }
  const catalog = loadWorkspaceCatalog(ctx, { verifyResources: false });
  const e = resolveEntry(catalog, kind, id);
  if (catalog.snapshotVersion !== 2 || !e.sha256) {
    throw err('RESOURCE_UNPINNED',
      `${kind}/${id} is a legacy-unpinned snapshot entry; explicit migration required`);
  }
  const rel = catalogDestRel(e);
  const abs = path.join(configDirAbs(ctx), rel);
  const st = lstatOrNull(abs);
  if (st && (!st.isFile() || st.isSymbolicLink())) {
    throw err('RESOURCE_RESTORE_CONFLICT',
      `${rel} exists as link or non-file; manual reconciliation required`);
  }
  if (st && expectedCurrentHash === null) {
    throw err('RESOURCE_RESTORE_CONFLICT',
      `${rel} exists but expectedCurrentHash is null; refusing overwrite`);
  }
  if (!st && expectedCurrentHash !== null) {
    throw err('RESOURCE_RESTORE_CONFLICT',
      'expectedCurrentHash given but target is absent');
  }
  if (st) {
    const limited = readProjectFile(ctx, rel);
    const actual = limited.exceeded ? null : sha(limited.content);
    if (actual === null || actual !== expectedCurrentHash.toLowerCase()) {
      throw err('RESOURCE_RESTORE_CONFLICT',
        'target content differs from expectedCurrentHash; refusing overwrite');
    }
    if (actual === e.sha256.toLowerCase()) {
      return { action: 'noop', kind, id, path: rel };
    }
    // File exists, matches the caller's CAS, but differs from the pinned
    // SHA: overwriting it is a divergence — conflict at prepare.
    throw err('RESOURCE_RESTORE_CONFLICT',
      `${rel} diverges from the pinned snapshot hash; manual reconciliation required`);
  }
  // Source: this installation's canonical entry, and ONLY if it hashes to
  // exactly what the snapshot expects. Metadata-only install catalog so a
  // missing unrelated body cannot block the restore.
  const install = loadCatalog({ installRoot, verifyResources: false });
  const { entry: src } = resolveCatalogEntry(install, kind, e.id);
  if (!src) {
    throw err('RESOURCE_VERSION_UNAVAILABLE',
      `no installed ${kind}/${id} to source the restore`);
  }
  let body;
  try {
    body = getResource(src.kind, src.id, { catalog: install });
  } catch {
    throw err('RESOURCE_VERSION_UNAVAILABLE',
      `installed ${kind}/${id} body is missing`);
  }
  if (sha(body.content) !== e.sha256.toLowerCase()) {
    throw err('RESOURCE_VERSION_UNAVAILABLE',
      `installed ${kind}/${id} does not match the snapshot-pinned SHA256`);
  }
  return {
    action: 'create', kind, id, path: rel,
    files: [{ rel: path.relative(ctx.projectRoot, abs)
      .replace(/\\/g, '/'), content: body.content }],
  };
}

export function applyResourceRestore(ctx, input) {
  const plan = prepareResourceRestore(ctx, input); // revalidate under apply
  if (plan.action === 'noop') return plan;
  const planned = preflightPlan(ctx.projectRoot, plan.files);
  applyPlan(ctx.projectRoot, planned);
  return { action: 'created', kind: plan.kind, id: plan.id, path: plan.path };
}
