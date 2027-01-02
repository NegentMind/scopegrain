// SPDX-License-Identifier: Apache-2.0
// Catalog loader: validates catalog/manifest.json and serves model-facing
// resources verbatim. Content is data, never interpreted or executed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited, renameSyncWithRetry } from './fsx.mjs';
import {
  assertOperationalWritable, configRel, isInside, portableKey, resolveInside,
  resolveOperationalForContext, toCanonicalRelative,
} from './paths.mjs';
import { loadLimits } from './policy.mjs';
import { loadResourceBundles } from './provenance.mjs';
import { parseRuleMeta, stripRuleFrontmatter } from './rule-meta.mjs';
import { estimateTokens, TOKEN_ESTIMATOR } from './tokens.mjs';

export const INSTALL_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// V2 layout: resources/manifest.json is canonical. catalog/manifest.json is
// accepted ONLY when the new manifest is absent; a corrupt new manifest
// never falls back to the old one.
const MANIFEST_REL = 'resources/manifest.json';
const MANIFEST_REL_V1 = 'catalog/manifest.json';
const LEGACY_REL = 'provenance/legacy-inventory.json';
const KINDS = new Set([
  'command', 'agent', 'skill', 'rule', 'reference', 'profile',
  'prompt', 'mcp',
]);
// Catalog tier metadata classifies selective-loading exposure. Canonical
// installation content is physically grouped under resources/<tier>/, while
// workspace projections flatten each entry to its logical component path:
// core is the backwards-compatible default, advanced is explicit opt-in
// depth, and experimental is reserved for explicitly marked provisional
// entries.
export const CATALOG_TIERS = Object.freeze([
  'core', 'advanced', 'experimental',
]);
const TIER_SET = new Set(CATALOG_TIERS);
const DEP_KEYS = ['agents', 'skills', 'rules', 'references', 'prompts', 'mcps'];
const DEP_KIND = {
  agents: 'agent', skills: 'skill', rules: 'rule', references: 'reference',
  prompts: 'prompt', mcps: 'mcp',
};
// Exported for the ECC converter (566), which must validate every final id
// against the same grammar the catalog enforces.
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
// Per-kind required component folder; skills may also live in templates/.
const KIND_DIR = {
  command: 'commands', agent: 'agents', skill: 'skills', rule: 'rules',
  reference: 'references', profile: 'profiles', prompt: 'prompts',
  mcp: 'mcps',
};
const KIND_PREFIX = {
  command: ['resources/commands/', 'commands/'],
  agent: ['resources/agents/', 'agents/'],
  skill: ['resources/skills/', 'skills/', 'templates/skills/'],
  rule: ['resources/rules/', 'rules/'],
  reference: ['resources/references/', 'references/'],
  profile: ['resources/profiles/', 'profiles/'],
  prompt: ['resources/prompts/', 'prompts/'],
  mcp: ['resources/mcps/', 'mcps/'],
};
const ENTRY_KEYS = new Set([
  'kind', 'id', 'path', 'description', 'modes', 'sha256', 'tier', ...DEP_KEYS,
]);
const SHA_RE = /^[0-9a-f]{64}$/i;
const ALIAS_KEYS = new Set([
  'kind', 'id', 'mode', 'default', 'target', 'targetMode', 'parameters',
]);
const PROFILE_KEYS = new Set([
  'schemaVersion', 'id', 'description', 'skills', 'rules', 'references',
  'mcps', 'activation', 'externalServices', 'selection',
]);
// skills/rules/references are required; mcps is optional so profiles
// authored before MCP gating stay valid without a schema bump.
const PROFILE_LIST_KEYS = ['skills', 'rules', 'references'];
const PROFILE_OPTIONAL_LIST_KEYS = ['mcps'];
export const PROFILE_DEP_KIND = {
  skills: 'skill', rules: 'rule', references: 'reference', mcps: 'mcp',
};
// Optional selection map: ECC-compatible profile presets (--profile
// minimal|core|full) and component capabilities (--with capability:*) are
// declared as data by profile resources and resolved onto THIS catalog's
// entries. Nothing is loaded from ECC: full is bounded by the governed
// catalog, never by the upstream skill count. Shape is validated here;
// loadCatalog() resolves references and rejects duplicate names across
// profiles so a selection can never silently shadow or miss an entry.
const SELECTION_KEYS = new Set(['profiles', 'capabilities']);
const SELECTION_TARGET_KEYS = new Set(['tiers', 'profiles', 'resources']);
const COMPONENT_RE = /^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/;

function selectionList(where, value) {
  if (!Array.isArray(value) || value.length === 0
      || !value.every((x) => typeof x === 'string' && x !== '')) {
    throw err('PROFILE_MALFORMED', `${where} must be a non-empty string array`);
  }
  const dup = value.find((x, i) => value.indexOf(x) !== i);
  if (dup !== undefined) {
    throw err('PROFILE_MALFORMED', `${where} duplicates '${dup}'`);
  }
  return value;
}

function validateSelectionTarget(id, name, target) {
  const where = `profile ${id}.selection '${name}'`;
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    throw err('PROFILE_MALFORMED', `${where} must be an object`);
  }
  for (const k of Object.keys(target)) {
    if (!SELECTION_TARGET_KEYS.has(k)) {
      throw err('PROFILE_MALFORMED', `${where} has unknown key '${k}'`);
    }
  }
  if (Object.keys(target).length === 0) {
    throw err('PROFILE_MALFORMED',
      `${where} must declare tiers, profiles or resources`);
  }
  for (const lk of ['tiers', 'profiles', 'resources']) {
    if (target[lk] !== undefined) selectionList(`${where}.${lk}`, target[lk]);
  }
  for (const t of target.tiers ?? []) {
    if (!TIER_SET.has(t)) {
      throw err('PROFILE_MALFORMED', `${where} has unknown tier '${t}'`);
    }
  }
  for (const ref of target.resources ?? []) {
    const parts = ref.split('/');
    if (parts.length !== 2 || !KINDS.has(parts[0]) || !ID_RE.test(parts[1])) {
      throw err('PROFILE_MALFORMED',
        `${where} has invalid resource '${ref}' (expected kind/id)`);
    }
  }
  return target;
}

function validateSelection(id, selection) {
  if (selection === null || typeof selection !== 'object'
      || Array.isArray(selection)) {
    throw err('PROFILE_MALFORMED', `profile ${id}.selection must be an object`);
  }
  for (const k of Object.keys(selection)) {
    if (!SELECTION_KEYS.has(k)) {
      throw err('PROFILE_MALFORMED',
        `profile ${id}.selection has unknown key '${k}'`);
    }
  }
  for (const [section, re, label] of /** @type {Array<['profiles'|'capabilities', RegExp, string]>} */ ([
    ['profiles', ID_RE, 'preset'],
    ['capabilities', COMPONENT_RE, 'capability'],
  ])) {
    const map = selection[section];
    if (map === undefined) continue;
    if (map === null || typeof map !== 'object' || Array.isArray(map)) {
      throw err('PROFILE_MALFORMED',
        `profile ${id}.selection.${section} must be an object`);
    }
    for (const [name, target] of Object.entries(map)) {
      if (!re.test(name)) {
        throw err('PROFILE_MALFORMED',
          `profile ${id}.selection.${section} has invalid ${label} name '${name}'`);
      }
      validateSelectionTarget(id, name, target);
    }
  }
  return selection;
}

// Per-process content memo for installation catalog documents (P-02/P-05
// wave): repeated checks in one process (doctor runs checkCatalog,
// loadCatalog, catalogFiles and renderNativeAdapters over the same ~300
// resource files) share one read per file instead of reopening and
// re-reading it each time. The cache key is the absolute path and the value
// is bound to the file's stat signature (size + mtime + ctime + document
// limit), so any content change that moves the stat tuple re-reads. It is
// intentionally bypassed for snapshot deliveries/verifications
// (`memo: false`): getResource still re-reads and re-hashes every snapshot
// byte so a stat-preserving tamper fails closed, exactly as before.
const DOC_CONTENT_CACHE_MAX = 1024;
const docContentCache = new Map();

function docSignature(st, maxBytes) {
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${maxBytes}`;
}

function limitedDoc(abs, label, { memo = true, stat = undefined } = {}) {
  // `stat` is the leaf stat a caller's own resolveInside already produced
  // for this same path in the same synchronous operation (undefined = the
  // caller supplied none, so lstat here exactly as before).
  const st = stat === undefined ? lstatOrNull(abs) : stat;
  if (!st) throw err('CATALOG_MISSING_FILE', `${label} missing: ${abs}`);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('CATALOG_INVALID_FILE', `${label} is a link or non-file`);
  }
  const maxBytes = loadLimits().maxDocumentBytes;
  const signature = docSignature(st, maxBytes);
  if (memo) {
    const hit = docContentCache.get(abs);
    if (hit !== undefined && hit.signature === signature) {
      // LRU touch keeps the hot installation resources resident.
      docContentCache.delete(abs);
      docContentCache.set(abs, hit);
      return hit.content;
    }
  }
  const limited = readFileLimited(abs, maxBytes);
  if (limited.exceeded) {
    throw err('CATALOG_INVALID_FILE', `${label} exceeds document limit`);
  }
  if (memo) {
    docContentCache.set(abs, { signature, content: limited.content });
    if (docContentCache.size > DOC_CONTENT_CACHE_MAX) {
      docContentCache.delete(docContentCache.keys().next().value);
    }
  }
  return limited.content;
}

// Resolves `rel` (a POSIX path inside `root`) so the FINAL filesystem path
// is built under containmentRoot and resolveInside walks every ancestor
// against the real filesystem. A lexical isInside(root) alone cannot see a
// junction swapped in after the catalog was loaded.
function safeResourceAbs(root, rel, containmentRoot, verifiedDirs = null,
    leafStats = null) {
  const canonical = toCanonicalRelative(rel, `catalog resource ${rel}`);
  const base = path.resolve(root);
  const limit = path.resolve(containmentRoot ?? root);
  if (base !== limit && !isInside(limit, base)) {
    throw err('CATALOG_INVALID_FILE',
      `catalog root escapes containment: ${base}`);
  }
  const candidate = path.resolve(base, ...canonical.split('/'));
  const relative = path.relative(limit, candidate)
    .split(path.sep).join('/');
  return resolveInside(limit, relative, `catalog resource ${rel}`,
    verifiedDirs === null && leafStats === null
      ? null : { verifiedDirs, leafStats });
}

// verifiedDirs is an optional per-operation directory cache (P-02b, see
// paths.mjs): callers that read many entries in one logical operation
// (loadCatalog, catalogFiles, resolveEccSelection) pass one Set so shared
// directory prefixes are lstat'ed once while the leaf and root are still
// re-checked on every read. The set is discarded when the operation ends.
function readEntryContent(root, rel, containmentRoot = root,
  { memo = true, verifiedDirs = null } = {}) {
  // The leaf stat resolveInside produces is reused for the document read
  // instead of lstat'ing the same file a second time immediately after.
  const leafStats = new Map();
  const abs = safeResourceAbs(root, rel, containmentRoot, verifiedDirs,
    leafStats);
  const stat = leafStats.has(abs) ? leafStats.get(abs) : undefined;
  return limitedDoc(abs, 'catalog resource', { memo, stat });
}

// Shared authored profile shape validation (exact keys, string lists,
// activation string, externalServices string array, id match).
export function validateProfile(id, content) {
  const text = Buffer.isBuffer(content)
    ? decodeUtf8Strict(content, 'PROFILE_MALFORMED', `profile ${id}`)
    : content;
  let p;
  try {
    p = JSON.parse(text);
  } catch {
    throw err('PROFILE_MALFORMED', `profile ${id} is not valid JSON`);
  }
  if (p === null || typeof p !== 'object' || Array.isArray(p)) {
    throw err('PROFILE_MALFORMED', `profile ${id} must be an object`);
  }
  for (const k of Object.keys(p)) {
    if (!PROFILE_KEYS.has(k)) {
      throw err('PROFILE_MALFORMED', `profile ${id} has unknown key '${k}'`);
    }
  }
  if (p.schemaVersion !== 1 || p.id !== id
      || typeof p.description !== 'string' || p.description === '') {
    throw err('PROFILE_MALFORMED', `profile ${id} has invalid header fields`);
  }
  for (const lk of [...PROFILE_LIST_KEYS, ...PROFILE_OPTIONAL_LIST_KEYS]) {
    if (p[lk] === undefined && PROFILE_OPTIONAL_LIST_KEYS.includes(lk)) {
      continue;
    }
    if (!Array.isArray(p[lk])
        || !p[lk].every((x) => typeof x === 'string')) {
      throw err('PROFILE_MALFORMED', `profile ${id}.${lk} must be a string array`);
    }
    const dup = p[lk].find((x, i) => p[lk].indexOf(x) !== i);
    if (dup !== undefined) {
      throw err('PROFILE_MALFORMED', `profile ${id}.${lk} duplicates '${dup}'`);
    }
  }
  if (typeof p.activation !== 'string' || p.activation === '') {
    throw err('PROFILE_MALFORMED', `profile ${id}.activation must be a string`);
  }
  if (!Array.isArray(p.externalServices)
      || !p.externalServices.every((x) => typeof x === 'string')) {
    throw err('PROFILE_MALFORMED',
      `profile ${id}.externalServices must be a string array`);
  }
  if (p.selection !== undefined) validateSelection(id, p.selection);
  return p;
}

// Missing tier means core for backwards compatibility with pre-tier
// install manifests and project snapshots. Mounted bundle entries are
// optional extensions, not canonical core content, so their compatibility
// default is advanced unless the mounted catalog entry itself declares a
// tier. A present but unknown value is malformed input and fails closed
// rather than being silently widened.
function catalogTier(value, label, defaultTier = 'core') {
  if (value === undefined) return defaultTier;
  if (typeof value !== 'string' || !TIER_SET.has(value)) {
    throw err('CATALOG_MALFORMED', `${label} has invalid tier`);
  }
  return value;
}

// Strict load+validate. Throws on the first structural problem.
// manifestRel forces an explicit path (used by loadWorkspaceCatalog with
// 'catalog.json'); otherwise prefer resources/manifest.json and accept
// catalog/manifest.json only when the new manifest is absent.
/**
 * @param {{installRoot?: string, manifestRel?: string,
 *   verifyResources?: boolean, snapshot?: boolean,
 *   containmentRoot?: string, bundles?: string[],
 *   virtualFiles?: Map<string, Buffer|string>}} [options]
 */
export function loadCatalog({
  installRoot = INSTALL_ROOT, manifestRel, verifyResources,
  snapshot = false, containmentRoot, bundles: requestedBundles,
  virtualFiles: virtualInput,
} = {}) {
  const opts = { verifyResources };
  // Prospective catalog (update --reconcile plans against files the incoming
  // plan is about to write): an in-memory rel -> bytes overlay read instead
  // of disk for the manifest and for entries present in it. Never persisted
  // and never bypasses structural/hash validation.
  const virtualFiles = virtualInput instanceof Map ? virtualInput : null;
  const virtualBytes = (vrel) => {
    if (virtualFiles === null) return null;
    const key = toCanonicalRelative(vrel, `virtual resource ${vrel}`);
    const hit = virtualFiles.get(key);
    if (hit === undefined) return null;
    const buf = Buffer.isBuffer(hit) ? hit : Buffer.from(String(hit));
    if (buf.length > loadLimits().maxDocumentBytes) {
      throw err('CATALOG_INVALID_FILE',
        'catalog resource exceeds document limit');
    }
    return buf;
  };
  let rel = manifestRel ?? MANIFEST_REL;
  if (!manifestRel) {
    const st = lstatOrNull(path.join(installRoot, MANIFEST_REL));
    if (!st) rel = MANIFEST_REL_V1;
  }
  const isSnapshot = snapshot === true;
  // Every manifest/resource path is contained under containmentRoot
  // (defaults to installRoot; a workspace configDir may sit inside
  // projectRoot and is re-validated against it).
  const root = containmentRoot ?? installRoot;
  const manifestAbs = safeResourceAbs(installRoot, rel, root);
  const memoContent = !isSnapshot;
  const verifiedDirs = new Set();
  let manifest;
  try {
    const manifestBytes = virtualFiles !== null
      ? virtualBytes(rel) : null;
    manifest = JSON.parse(decodeUtf8Strict(
      manifestBytes ?? limitedDoc(manifestAbs, 'catalog manifest',
        { memo: memoContent }), 'CATALOG_MALFORMED', rel));
  } catch (e) {
    if (e && e.code === 'CATALOG_MISSING_FILE') {
      throw err(isSnapshot ? 'WORKSPACE_CATALOG_MISSING' : 'CATALOG_NOT_FOUND',
        `${rel} not found`);
    }
    if (e instanceof SyntaxError) {
      throw err('CATALOG_MALFORMED', `${rel} is not valid JSON`);
    }
    throw e;
  }
  if (manifest === null || typeof manifest !== 'object'
      || Array.isArray(manifest)) {
    throw err('CATALOG_MALFORMED', 'manifest must be an object');
  }
  // 'version' is optional install-manifest metadata: the resource-set
  // content version bumped by CI when resources/ changes (never projected
  // into snapshots — they are pinned by sha256, not by version).
  const allowedTop = ['schemaVersion', 'entries', 'aliases', 'version'];
  for (const k of Object.keys(manifest)) {
    if (!allowedTop.includes(k)) {
      throw err('CATALOG_MALFORMED', `manifest has unknown key '${k}'`);
    }
  }
  // Install manifests are V1; project snapshots are V2. A V1 document in
  // the project slot is a legacy snapshot: usable but unpinned (warning).
  const isV1Snapshot = isSnapshot && manifest.schemaVersion === 1;
  const version = isSnapshot ? (isV1Snapshot ? 1 : 2) : 1;
  if (![1, 2].includes(manifest.schemaVersion)
      || manifest.schemaVersion !== version
      || !Array.isArray(manifest.entries)
      || manifest.entries.length === 0) {
    throw err('CATALOG_MALFORMED',
      `manifest requires schemaVersion ${version} and entries`);
  }
  if (manifest.version !== undefined
      && (typeof manifest.version !== 'string'
        || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(manifest.version))) {
    throw err('CATALOG_MALFORMED',
      'manifest.version must be semver x.y.z when present');
  }

  // Optional resource bundles (resources/bundles/*.json): base entries are
  // always present; `bundles: [...]` adds the listed optional bundles.
  // `bundles: []` is the base-only catalog. Default (undefined) keeps the
  // historical full catalog for backward compatibility.
  let catalogBundles = { bundles: new Map(), bundleByKey: new Map() };
  if (!isSnapshot) {
    catalogBundles = loadResourceBundles({ installRoot });
  }
  let requestedBundleSet = null;
  if (requestedBundles !== undefined) {
    if (isSnapshot) {
      throw err('INVALID_ARGS',
        'bundles filtering applies to the installation catalog, not snapshots');
    }
    if (!Array.isArray(requestedBundles)
        || !requestedBundles.every((id) => (
          typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id)))) {
      throw err('INVALID_ARGS',
        'bundles must be an array of bundle ids');
    }
    if (new Set(requestedBundles).size !== requestedBundles.length) {
      throw err('INVALID_ARGS', 'bundles contains duplicates');
    }
    for (const id of requestedBundles) {
      if (!catalogBundles.bundles.has(id)) {
        const declared = [...catalogBundles.bundles.keys()].sort()
          .join(', ') || 'none';
        throw err('CATALOG_UNKNOWN_BUNDLE',
          `unknown optional bundle '${id}' (declared: ${declared})`);
      }
    }
    requestedBundleSet = new Set(requestedBundles);
  }

  // Snapshot entries resolve relative to the manifest's own directory
  // (configDir), NOT the install root. verifyResources=false loads metadata
  // only (integrity:'not-checked') for diagnosis/restore planning.
  const verify = opts.verifyResources !== false;
  const contentRoot = isSnapshot ? path.dirname(manifestAbs) : installRoot;
  const byKey = new Map();
  const byDest = new Map();
  const byProj = new Map();
  const warnings = [];
  const entries = manifest.entries.map((e, i) => {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
      throw err('CATALOG_MALFORMED', `entries[${i}] is not an object`);
    }
    for (const key of Object.keys(e)) {
      if (!ENTRY_KEYS.has(key)) {
        throw err('CATALOG_MALFORMED', `entries[${i}] has unknown key '${key}'`);
      }
    }
    if (!KINDS.has(e.kind)) {
      throw err('CATALOG_UNKNOWN_KIND', `unknown catalog kind '${e.kind}'`);
    }
    if (typeof e.id !== 'string' || !ID_RE.test(e.id)) {
      throw err('CATALOG_MALFORMED', `entries[${i}] has invalid id`);
    }
    if (typeof e.description !== 'string' || e.description.trim() === '') {
      throw err('CATALOG_MALFORMED', `${e.kind}/${e.id} needs a description`);
    }
    const entryRel = toCanonicalRelative(e.path, `${e.kind}/${e.id}.path`);
    const tier = catalogTier(e.tier, `${e.kind}/${e.id}`);
    const tiered = /^resources\/(core|advanced|experimental)\/([^/]+)\//.exec(entryRel);
    // Kind prefixes apply to snapshots too — a snapshot may not smuggle a
    // config.json in as a command body. Installation entries may use the
    // tiered layout resources/<tier>/<kind>/; snapshots stay flat.
    const tierPrefix = `resources/${tier}/${KIND_DIR[e.kind]}/`;
    const prefixOk = isSnapshot
      ? KIND_PREFIX[e.kind].some((p) =>
        entryRel.startsWith(p.replace('resources/', ''))
        || entryRel.startsWith(p))
      : KIND_PREFIX[e.kind].some((p) => entryRel.startsWith(p))
        || entryRel.startsWith(tierPrefix);
    if (!prefixOk) {
      throw err('CATALOG_INVALID_FILE',
        `${e.kind}/${e.id} is outside its component folder: ${entryRel}`);
    }
    if (!isSnapshot && tiered) {
      if (tiered[1] !== tier || tiered[2] !== KIND_DIR[e.kind]) {
        throw err('CATALOG_INVALID_FILE',
          `${e.kind}/${e.id} tier/path mismatch: ${entryRel} (tier ${tier})`);
      }
    }
    if (e.sha256 !== undefined
        && (typeof e.sha256 !== 'string' || !SHA_RE.test(e.sha256))) {
      throw err('CATALOG_MALFORMED',
        `${e.kind}/${e.id} has malformed sha256`);
    }
    if (isSnapshot && manifest.schemaVersion === 2
        && e.sha256 === undefined) {
      throw err('CATALOG_MALFORMED',
        `snapshot entry ${e.kind}/${e.id} requires sha256`);
    }
    const key = `${e.kind}/${e.id}`.toLowerCase();
    if (byKey.has(key)) {
      throw err('CATALOG_DUPLICATE', `duplicate ${key} (case-insensitive)`);
    }
    const canon = { ...e, path: entryRel, tier };
    byKey.set(key, canon);
    const dest = portableKey(entryRel);
    if (byDest.has(dest)) {
      throw err('CATALOG_DUPLICATE', `duplicate catalog path ${entryRel}`);
    }
    byDest.set(dest, canon);
    // Post-mapping destination collisions are also detected at load so
    // checkCatalog (not only catalogFiles) catches them.
    const proj = portableKey(catalogDestRel(canon));
    if (byProj.has(proj) && byProj.get(proj) !== `${e.kind}/${e.id}`) {
      throw err('CATALOG_DUPLICATE',
        `projected destination collision: ${catalogDestRel(canon)}`);
    }
    byProj.set(proj, `${e.kind}/${e.id}`);
    for (const dk of DEP_KEYS) {
      if (e[dk] !== undefined && (!Array.isArray(e[dk])
          || !e[dk].every((x) => typeof x === 'string'))) {
        throw err('CATALOG_MALFORMED', `${e.kind}/${e.id}.${dk} must be a string array`);
      }
    }
    if (e.kind === 'command') {
      if (!Array.isArray(e.modes) || e.modes.length === 0
          || !e.modes.every((m) => typeof m === 'string' && m.trim() !== '')
          || new Set(e.modes).size !== e.modes.length) {
        throw err('CATALOG_MALFORMED',
          `command/${e.id} requires unique non-empty modes`);
      }
    }
    if (verify) {
      const bytes = virtualBytes(entryRel)
        ?? readEntryContent(contentRoot, entryRel, root,
          { memo: memoContent, verifiedDirs });
      if (isSnapshot && manifest.schemaVersion === 2) {
        const digest = crypto.createHash('sha256').update(bytes).digest('hex');
        if (digest !== e.sha256.toLowerCase()) {
          throw err('RESOURCE_INTEGRITY_MISMATCH',
            `${e.kind}/${e.id} content diverges from snapshot hash`);
        }
      }
    }
    return canon;
  });

  // Strict alias validation BEFORE dependency checks: dep/profile refs may
  // cite aliases and dedupe by canonical target.
  const VALID_PARAM_VALUES = {
    focus: new Set(['architecture']),
    interaction: new Set(['guided']),
  };
  const aliases = [];
  if (manifest.aliases !== undefined) {
    if (!Array.isArray(manifest.aliases)) {
      throw err('CATALOG_MALFORMED', 'aliases must be an array');
    }
    const seen = new Set();
    const defaultCount = new Map();
    for (const [ai, a] of manifest.aliases.entries()) {
      if (a === null || typeof a !== 'object' || Array.isArray(a)) {
        throw err('CATALOG_MALFORMED', `alias[${ai}] must be an object`);
      }
      const required = ['kind', 'id', 'target'];
      const allowed = a.kind === 'command'
        ? ALIAS_KEYS : new Set(required);
      for (const k of Object.keys(a)) {
        if (!allowed.has(k)) {
          throw err('CATALOG_MALFORMED',
            `alias ${a.id} has unknown key '${k}'`);
        }
      }
      if (!KINDS.has(a.kind)
          || typeof a.id !== 'string' || !ID_RE.test(a.id)
          || typeof a.target !== 'string' || !ID_RE.test(a.target)) {
        throw err('CATALOG_MALFORMED',
          `alias[${ai}] needs ID_RE-valid kind/id/target`);
      }
      if (byKey.has(`${a.kind}/${a.id}`.toLowerCase())) {
        throw err('CATALOG_DUPLICATE',
          `alias ${a.kind}/${a.id} collides with a canonical id`);
      }
      const target = byKey.get(`${a.kind}/${a.target}`.toLowerCase());
      if (!target) {
        throw err('CATALOG_MISSING_DEP',
          `alias ${a.kind}/${a.id} targets missing ${a.kind}/${a.target}`);
      }
      // Commands may declare one alias per mode; non-command kinds get
      // exactly one entry per alias id.
      const dup = a.kind === 'command'
        ? `${a.kind}/${a.id}/${a.mode ?? ''}`.toLowerCase()
        : `${a.kind}/${a.id}`.toLowerCase();
      if (seen.has(dup)) {
        throw err('CATALOG_DUPLICATE', `duplicate alias ${dup}`);
      }
      seen.add(dup);
      if (a.kind === 'command') {
        if (typeof a.mode !== 'string' || a.mode.trim() === '') {
          throw err('CATALOG_MALFORMED',
            `command alias ${a.id} requires a non-empty mode`);
        }
        if (typeof a.default !== 'boolean') {
          throw err('CATALOG_MALFORMED',
            `command alias ${a.id} requires explicit boolean default`);
        }
        const tm = a.targetMode ?? 'default';
        if (!target.modes.includes(tm)) {
          throw err('CATALOG_MALFORMED',
            `alias ${a.id} targetMode '${tm}' not declared on ${a.target}`);
        }
        // Default must be EXACTLY one per alias-id group (kind/id
        // casefold), regardless of how many mode rows the group has.
        const groupKey = `${a.kind}/${a.id}`.toLowerCase();
        defaultCount.set(groupKey, (defaultCount.get(groupKey) ?? 0)
          + (a.default === true ? 1 : 0));
        if (a.parameters !== undefined) {
          if (a.parameters === null || typeof a.parameters !== 'object'
              || Array.isArray(a.parameters)) {
            throw err('CATALOG_MALFORMED',
              `alias ${a.id}.parameters must be an object`);
          }
          for (const [pk, pv] of Object.entries(a.parameters)) {
            if (!VALID_PARAM_VALUES[pk]?.has(pv)) {
              throw err('CATALOG_MALFORMED',
                `alias ${a.id} has invalid parameter '${pk}=${pv}'`);
            }
          }
        }
      }
      aliases.push({ ...a });
    }
    for (const [gk, n] of defaultCount) {
      if (n !== 1) {
        throw err('CATALOG_MALFORMED',
          `alias ${gk} must have exactly one default`);
      }
    }
  }
  // Canonical resolution for deps/profiles cited by alias.
  const canon = (kind, id) => {
    const entry = byKey.get(`${kind}/${id}`.toLowerCase());
    if (entry) return entry.id;
    const a = aliases.find((x) => x.kind === kind
      && x.id.toLowerCase() === id.toLowerCase());
    return a ? a.target : id;
  };
  // Dependency references must resolve to existing entries of the right kind.
  for (const e of entries) {
    for (const dk of DEP_KEYS) {
      for (const dep of e[dk] || []) {
        if (!byKey.has(`${DEP_KIND[dk]}/${canon(DEP_KIND[dk], dep)}`
          .toLowerCase())) {
          throw err('CATALOG_MISSING_DEP',
            `${e.kind}/${e.id} references unknown ${DEP_KIND[dk]} '${dep}'`);
        }
      }
    }
  }
  // Profile entries are validated eagerly only when bodies are read;
  // metadata-only loads (verifyResources:false) skip body reads entirely.
  // Selection names are global (one owner per preset/capability) and every
  // reference must resolve now, so a declared map can never half-load.
  const selection = { profiles: new Map(), capabilities: new Map() };
  if (verify) for (const e of entries) {
    if (e.kind !== 'profile') continue;
    const profile = validateProfile(
      e.id, virtualBytes(e.path)
        ?? readEntryContent(contentRoot, e.path, root,
          { memo: memoContent, verifiedDirs }));
    for (const lk of Object.keys(PROFILE_DEP_KIND)) {
      if (!Array.isArray(profile[lk])) continue;
      for (const dep of profile[lk]) {
        if (!byKey.has(
          `${PROFILE_DEP_KIND[lk]}/${canon(PROFILE_DEP_KIND[lk], dep)}`
            .toLowerCase())) {
          throw err('CATALOG_MISSING_DEP',
            `profile/${e.id} references unknown ${PROFILE_DEP_KIND[lk]} '${dep}'`);
        }
      }
    }
    for (const [section, table] of /** @type {Array<['profiles'|'capabilities', Map<string, any>]>} */ ([
      ['profiles', selection.profiles],
      ['capabilities', selection.capabilities],
    ])) {
      for (const [name, target]
        of Object.entries(profile.selection?.[section] ?? {})) {
        if (table.has(name)) {
          throw err('CATALOG_DUPLICATE',
            `selection ${section} '${name}' is declared by both `
            + `'${table.get(name).owner}' and '${e.id}'`);
        }
        for (const pid of target.profiles ?? []) {
          if (!byKey.has(`profile/${canon('profile', pid)}`.toLowerCase())) {
            throw err('CATALOG_MISSING_DEP',
              `selection '${name}' references unknown profile '${pid}'`);
          }
        }
        for (const ref of target.resources ?? []) {
          const [kind, rid] = ref.split('/');
          if (!byKey.has(`${kind}/${canon(kind, rid)}`.toLowerCase())) {
            throw err('CATALOG_MISSING_DEP',
              `selection '${name}' references unknown ${kind} '${rid}'`);
          }
        }
        table.set(name, { owner: e.id, ...target });
      }
    }
  }
  const integrity = !verify ? 'not-checked'
    : isSnapshot
      ? (isV1Snapshot ? 'legacy-unpinned' : 'hash-verified')
      : 'installation';
  if (isV1Snapshot) {
    warnings.push('snapshot is legacy-unpinned: no sha256 coverage');
  }

  let finalEntries = entries;
  let finalByKey = byKey;
  let finalAliases = aliases;
  if (requestedBundleSet !== null) {
    const keep = new Set();
    for (const e of entries) {
      const key = `${e.kind}/${e.id}`.toLowerCase();
      const bundle = catalogBundles.bundleByKey.get(key);
      if (bundle === undefined || requestedBundleSet.has(bundle)) {
        keep.add(key);
      }
    }
    finalEntries = entries.filter(
      (e) => keep.has(`${e.kind}/${e.id}`.toLowerCase()));
    finalByKey = new Map(
      [...byKey].filter(([key]) => keep.has(key)));
    finalAliases = aliases.filter((a) => (
      finalByKey.has(`${a.kind}/${a.target}`.toLowerCase())));
    // A bundle selection must not silently strand a dependency of a kept
    // entry: fail closed referencing the dependency.
    const hasDep = (kind, id) => {
      const key = `${kind}/${id}`.toLowerCase();
      if (finalByKey.has(key)) return true;
      const alias = finalAliases.find((a) => a.kind === kind
        && a.id.toLowerCase() === String(id).toLowerCase());
      return alias !== undefined
        && finalByKey.has(`${alias.kind}/${alias.target}`.toLowerCase());
    };
    for (const e of finalEntries) {
      for (const dk of DEP_KEYS) {
        for (const dep of e[dk] ?? []) {
          if (!hasDep(DEP_KIND[dk], dep)) {
            throw err('CATALOG_MISSING_DEP',
              `${e.kind}/${e.id} references ${DEP_KIND[dk]} '${dep}' `
              + 'outside the selected bundles');
          }
        }
      }
    }
  }

  return {
    installRoot, entries: finalEntries, byKey: finalByKey,
    aliases: finalAliases, warnings, selection,
    bundles: catalogBundles.bundles,
    bundleByKey: catalogBundles.bundleByKey,
    selectedBundles: requestedBundleSet === null
      ? null : [...requestedBundleSet].sort(),
    snapshot: isSnapshot, snapshotVersion: isSnapshot ? version : null,
    contentRoot, containmentRoot: root, integrity, manifestRel: rel,
    version: manifest.version ?? null,
    ...(virtualFiles !== null ? { virtualFiles } : {}),
  };
}

// Canonical entry for a kind/id, alias-aware: canonical id first; command
// aliases resolve through their declared DEFAULT row (not the first match);
// other kinds have a unique alias. Returns {entry, alias|null}.
export function resolveCatalogEntry(catalog, kind, id) {
  const e = catalog.byKey.get(`${kind}/${id}`.toLowerCase());
  if (e) return { entry: e, alias: null };
  if (kind === 'command') {
    if (!catalog.aliases.some((a) => a.kind === 'command'
        && a.id.toLowerCase() === String(id).toLowerCase())) {
      return { entry: null, alias: null };
    }
    const inv = resolveInvocation(catalog, { command: id });
    return {
      entry: catalog.byKey.get(`command/${inv.canonicalId}`.toLowerCase()),
      alias: catalog.aliases.find((x) => x.kind === 'command'
        && x.id.toLowerCase() === String(id).toLowerCase()
        && x.default === true) ?? null,
    };
  }
  const a = catalog.aliases?.find((x) => x.kind === kind
    && x.id.toLowerCase() === String(id).toLowerCase()) ?? null;
  if (!a) return { entry: null, alias: null };
  return {
    entry: catalog.byKey.get(`${kind}/${a.target}`.toLowerCase()),
    alias: a,
  };
}

export function getResource(kind, id, opts = {}) {
  const catalog = opts.catalog || loadCatalog(opts);
  if (!KINDS.has(kind)) {
    throw err('CATALOG_UNKNOWN_KIND', `unknown catalog kind '${kind}'`);
  }
  const { entry: e, alias: a } = resolveCatalogEntry(catalog, kind, id);
  if (!e) {
    throw err('CATALOG_UNKNOWN_ID', `unknown ${kind} '${id}'`);
  }
  const ov = catalog.overridesByKey?.get(`${e.kind}/${e.id}`.toLowerCase())
    ?? null;
  // Snapshot delivery stays a fresh read + re-hash every call (stat-preserving
  // tamper fails closed); installation content is memoized per process.
  // A prospective catalog (update --reconcile planning against the incoming
  // plan bytes) may supply virtualFiles keyed by snapshot-relative path; an
  // explicit local override still wins and is read from disk.
  const virtual = ov === null && catalog.virtualFiles instanceof Map
    ? catalog.virtualFiles.get(e.path)
    : undefined;
  const virtualBuf = virtual === undefined ? null
    : Buffer.isBuffer(virtual) ? virtual : Buffer.from(String(virtual));
  const content = ov !== null
    ? readEntryContent(catalog.contentRoot ?? catalog.installRoot,
      ov.overridePath, catalog.containmentRoot, {
        memo: catalog.snapshot !== true,
        verifiedDirs: opts.verifiedDirs instanceof Set ? opts.verifiedDirs : null,
      })
    : virtualBuf ?? readEntryContent(catalog.contentRoot ?? catalog.installRoot,
      e.path, catalog.containmentRoot, {
        memo: catalog.snapshot !== true,
        verifiedDirs: opts.verifiedDirs instanceof Set ? opts.verifiedDirs : null,
      });
  // Snapshot bytes are always re-verified before being handed out.
  const expectedSha = ov ? ov.sha256 : e.sha256;
  if (catalog.snapshot && expectedSha) {
    const digest = crypto.createHash('sha256').update(content).digest('hex');
    if (digest !== expectedSha.toLowerCase()) {
      throw err('RESOURCE_INTEGRITY_MISMATCH',
        `${kind}/${id} content diverges from snapshot hash`);
    }
  }
  // Rule resources hydrate their declared metadata from the file's own
  // frontmatter: single source of truth, parsed post-integrity-check so
  // only verified bytes produce meta. Malformed blocks fail closed.
  const meta = e.kind === 'rule'
    ? parseRuleMeta(content, `${kind}/${e.id}`,
      (e.overlay === 'local' || ov)
        ? { source: 'local' } : undefined)
    : undefined;
  return {
    ...e,
    ...(ov ? { overridePath: ov.overridePath,
      overriddenFrom: ov.overriddenFrom, sha256: ov.sha256,
      overlay: 'override' } : {}),
    content,
    ...(meta !== undefined ? { meta } : {}),
    requestedId: id, canonicalId: e.id, resolvedVia: a ? 'alias' : 'canonical',
  };
}

// Collect-mode validation used by CLI/doctor; never throws on issues.
export function checkCatalog(opts = {}) {
  try {
    const catalog = loadCatalog(opts);
    return { ok: true, issues: [], entries: catalog.entries.length };
  } catch (e) {
    return {
      ok: false,
      issues: [{ code: e.code || 'INTERNAL', message: e.message }],
      entries: 0,
    };
  }
}

// Projected destination of a catalog entry underneath the config directory:
// skill sources under templates/ map to skills/<id>/SKILL.md; all other
// entries keep their component-relative path.
export function catalogDestRel(e) {
  if (e.path.startsWith('templates/skills/')) {
    return `skills/${e.id}/SKILL.md`;
  }
  const tiered = /^resources\/(core|advanced|experimental)\/(.+)$/.exec(e.path);
  if (tiered) return tiered[2];
  if (e.path.startsWith('resources/')) {
    return e.path.slice('resources/'.length);
  }
  return e.path;
}

// Copy set for bootstrap: resources projected under the selected config
// directory plus a PROJECTED manifest (catalog.json) whose entry paths are
// the generated destinations. Destination collisions after mapping are
// detected as duplicates. An optional resolved `selection` (from
// resolveEccSelection) projects only the selected entries, so a minimal
// project mounts the declared subset instead of the whole catalog.
/**
 * @param {{installRoot?: string, catalog?: any, selection?: any,
 *   bundles?: string[]}} [options]
 */
export function catalogFiles(
  { installRoot = INSTALL_ROOT, catalog: given, selection, bundles } = {}) {
  const catalog = given
    ?? loadCatalog(bundles === undefined
      ? { installRoot } : { installRoot, bundles });
  const chosen = selection === undefined ? null
    : new Set(selection.entries.map(
      (e) => `${e.kind}/${e.id}`.toLowerCase()));
  if (chosen !== null) {
    // A selection resolved against another catalog must fail closed instead
    // of silently projecting the intersection.
    for (const k of chosen) {
      if (!catalog.byKey.has(k)) {
        throw err('CATALOG_UNKNOWN_ID',
          `selection entry '${k}' is not in this catalog`);
      }
    }
  }
  const files = [];
  const seenDest = new Map();
  const projectedEntries = [];
  const verifiedDirs = new Set();
  for (const e of catalog.entries) {
    if (chosen !== null && !chosen.has(`${e.kind}/${e.id}`.toLowerCase())) {
      continue;
    }
    const rel = catalogDestRel(e);
    const key = portableKey(rel);
    if (seenDest.has(key)) {
      throw err('CATALOG_DUPLICATE',
        `projected destination collision: ${rel} (entries '${seenDest.get(key)}' and '${e.id}')`);
    }
    seenDest.set(key, e.id);
    // The same buffer is used for projection and its SHA256 binding.
    const content = readEntryContent(catalog.installRoot, e.path, catalog.installRoot,
      { memo: catalog.snapshot !== true, verifiedDirs });
    files.push({ rel, content });
    projectedEntries.push({
      ...e, path: rel,
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
    });
  }
  const aliases = chosen === null ? catalog.aliases
    : catalog.aliases.filter(
      (a) => chosen.has(`${a.kind}/${a.target}`.toLowerCase()));
  files.push({
    rel: 'catalog.json',
    content: JSON.stringify({
      schemaVersion: 2, entries: projectedEntries,
      aliases,
    }, null, 2) + '\n',
  });
  return files;
}

// Workspace-bound catalog: configDir/catalog.json, manifestRel explicit.
// Missing -> WORKSPACE_CATALOG_MISSING; never falls back to installation.
const MOUNTED_KEYS = new Set([
  'kind', 'id', 'path', 'description', 'modes', 'sha256', 'bundle', 'tier',
  'sourcePin',
  ...DEP_KEYS,
]);
const SOURCE_PIN_RE = /^[0-9a-f]{40}$/;

// Mounted bundle layer: entries installed by `dist bundle-mount` live in
// <configDir>/mounted-catalog.json, confined to paths under bundles/ and
// pinned by sha256 verified against actual bytes. They merge into the
// workspace catalog AFTER snapshot validation — the snapshot manifest
// itself is never modified.
function mergeMounted(cat, configDir, containmentRoot, verify) {
  const mountedAbs = path.join(configDir, 'mounted-catalog.json');
  const st = lstatOrNull(mountedAbs);
  if (!st) { cat.mounted = 0; return cat; }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', 'mounted-catalog.json is not a regular file');
  }
  const l = readFileLimited(mountedAbs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', 'mounted-catalog.json');
  const doc = JSON.parse(decodeUtf8Strict(
    l.content, 'CATALOG_MALFORMED', 'mounted-catalog.json'));
  if (doc === null || typeof doc !== 'object'
      || !Array.isArray(doc.entries)) {
    throw err('CATALOG_MALFORMED', 'mounted-catalog.json requires {entries:[]}');
  }
  const mountedPaths = new Set();
  for (const [i, e] of doc.entries.entries()) {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
      throw err('CATALOG_MALFORMED', `mounted entries[${i}] is not an object`);
    }
    for (const key of Object.keys(e)) {
      if (!MOUNTED_KEYS.has(key)) {
        throw err('CATALOG_MALFORMED',
          `mounted entries[${i}] has unknown key '${key}'`);
      }
    }
    if (!KINDS.has(e.kind)) {
      throw err('CATALOG_UNKNOWN_KIND', `unknown mounted kind '${e.kind}'`);
    }
    if (typeof e.id !== 'string' || !ID_RE.test(e.id)) {
      throw err('CATALOG_MALFORMED', `mounted entries[${i}] has invalid id`);
    }
    if (typeof e.sha256 !== 'string' || !SHA_RE.test(e.sha256)) {
      throw err('CATALOG_MALFORMED',
        `mounted ${e.kind}/${e.id} requires sha256`);
    }
    // Optional source-snapshot pin (task 569): when a bundle declared
    // one at install time, mount records it per entry; a present but
    // malformed value is hand-edited state and fails closed.
    if (e.sourcePin !== undefined
        && (typeof e.sourcePin !== 'string'
          || !SOURCE_PIN_RE.test(e.sourcePin))) {
      throw err('CATALOG_MALFORMED',
        `mounted ${e.kind}/${e.id} has malformed sourcePin`);
    }
    const tier = catalogTier(e.tier, `mounted ${e.kind}/${e.id}`, 'advanced');
    // The owning bundle must be a safe id AND the path must live under
    // bundles/<bundle>/ — else a forged entry mounts another bundle's
    // files and escapes unmount-by-bundle.
    if (typeof e.bundle !== 'string' || !ID_RE.test(e.bundle)) {
      throw err('CATALOG_MALFORMED',
        `mounted ${e.kind}/${e.id} has invalid bundle id`);
    }
    const rel = toCanonicalRelative(e.path, `mounted ${e.kind}/${e.id}`);
    if (!rel.startsWith(`bundles/${e.bundle}/`)) {
      throw err('CATALOG_INVALID_FILE',
        `mounted ${e.kind}/${e.id} path outside bundles/${e.bundle}/: ${rel}`);
    }
    if (e.kind === 'command'
        && (!Array.isArray(e.modes) || e.modes.length === 0
          || !e.modes.every((m) => typeof m === 'string' && m.trim() !== '')
          || new Set(e.modes).size !== e.modes.length)) {
      throw err('CATALOG_MALFORMED',
        `mounted command/${e.id} requires unique non-empty modes`);
    }
    for (const dk of DEP_KEYS) {
      if (e[dk] !== undefined && (!Array.isArray(e[dk])
          || !e[dk].every((x) => typeof x === 'string'))) {
        throw err('CATALOG_MALFORMED',
          `mounted ${e.kind}/${e.id}.${dk} must be a string array`);
      }
    }
    const key = `${e.kind}/${e.id}`.toLowerCase();
    if (cat.byKey.has(key)) {
      throw err('CATALOG_DUPLICATE',
        `mounted entry ${key} collides with catalog`);
    }
    // A mounted id that shadows a canonical alias would make the alias
    // silently unreachable — byKey resolves before alias lookup.
    if (cat.aliases.some((a) => a.kind === e.kind
        && a.id.toLowerCase() === e.id.toLowerCase())) {
      throw err('CATALOG_DUPLICATE',
        `mounted ${key} shadows a catalog alias`);
    }
    const destKey = portableKey(rel);
    if (mountedPaths.has(destKey)) {
      throw err('CATALOG_DUPLICATE',
        `duplicate mounted path ${rel}`);
    }
    mountedPaths.add(destKey);
    if (verify) {
      const bytes = readEntryContent(configDir, rel, containmentRoot,
        { memo: false });
      const digest = crypto.createHash('sha256').update(bytes).digest('hex');
      if (digest !== e.sha256.toLowerCase()) {
        throw err('RESOURCE_INTEGRITY_MISMATCH',
          `mounted ${e.kind}/${e.id} content diverges from hash`);
      }
    }
    const canon = { ...e, path: rel, tier,
      description: e.description ?? `mounted:${e.bundle}` };
    cat.entries.push(canon);
    cat.byKey.set(key, canon);
  }
  cat.mounted = doc.entries.length;
  return cat;
}

// --- Local rules overlay ---
// <configDir>/rules/local/*.md merge into the workspace catalog as
// un-pinned rule entries (overlay:'local'): owner-authored rules that
// live outside the signed snapshot. sha256 is stamped from the bytes
// read at merge time so served resources still re-hash at delivery —
// a file edited between load and serve fails closed at getResource.
// A local id colliding with a canonical or mounted entry, or shadowing
// an alias, is an explicit error — never silent shadowing.
const LOCAL_RULES_REL = 'rules/local';
const LOCAL_RULES_MAX = 128;

function localRuleDescription(bytes, id) {
  const body = stripRuleFrontmatter(decodeUtf8Strict(
    bytes, 'CATALOG_MALFORMED', `local rule ${id}`));
  for (const line of body.split(/\r?\n/)) {
    const t = line.trim().replace(/^[#>\s*_]+/, '').slice(0, 120);
    if (t !== '') return t;
  }
  return `local:${id}`;
}

function mergeLocalOverlay(cat, configDir, containmentRoot) {
  cat.localRules = 0;
  const dirAbs = path.join(configDir, LOCAL_RULES_REL);
  const st = lstatOrNull(dirAbs);
  if (st === null) return cat; // no overlay — the common case
  if (!st.isDirectory() || st.isSymbolicLink()) {
    throw err('CATALOG_INVALID_FILE',
      `${LOCAL_RULES_REL} exists but is not a real directory`);
  }
  const names = fs.readdirSync(dirAbs)
    .filter((n) => n.toLowerCase().endsWith('.md')).sort();
  if (names.length > LOCAL_RULES_MAX) {
    throw err('CATALOG_MALFORMED',
      `${LOCAL_RULES_REL} exceeds ${LOCAL_RULES_MAX} files`);
  }
  for (const name of names) {
    const id = name.slice(0, -3);
    if (!ID_RE.test(id)) {
      // Declared, not silent: an unusable filename is a warning, not a
      // load failure — the file simply never becomes a rule entry.
      cat.warnings.push(
        `local rule file '${name}' has an invalid id — skipped`);
      continue;
    }
    const rel = `${LOCAL_RULES_REL}/${name}`;
    const fileSt = lstatOrNull(path.join(dirAbs, name));
    if (fileSt === null || fileSt.isSymbolicLink() || !fileSt.isFile()) {
      // Declared, not silent: directories, symlinks and ghosts named
      // *.md never become rule entries.
      cat.warnings.push(
        `local rule file '${name}' is not a regular file — skipped`);
      continue;
    }
    const key = `rule/${id}`.toLowerCase();
    if (cat.byKey.has(key)) {
      throw err('CATALOG_DUPLICATE',
        `local rule ${key} collides with a catalog entry`);
    }
    if (cat.aliases.some((a) => a.kind === 'rule'
        && a.id.toLowerCase() === id.toLowerCase())) {
      throw err('CATALOG_DUPLICATE',
        `local rule ${key} shadows a catalog alias`);
    }
    const bytes = readEntryContent(configDir, rel, containmentRoot,
      { memo: false });
    const canon = { kind: 'rule', id, path: rel,
      description: localRuleDescription(bytes, id),
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      overlay: 'local', tier: 'core' };
    cat.entries.push(canon);
    cat.byKey.set(key, canon);
    cat.localRules += 1;
  }
  return cat;
}

// Local resource overrides: <configDir>/overrides/ mirrors projected
// catalog destination paths (prompts/plan-brief.md, references/foo.md, ...).
// A matching override replaces the served bytes for that entry without
// touching the pinned snapshot or mutating the snapshot entry itself (so
// upgrade comparison still sees pristine manifest metadata). Overrides are
// owner-authored local data, bounded and never executed.
const OVERRIDES_REL = 'overrides';
const OVERRIDES_MAX = 512;
const OVERRIDES_MAX_DEPTH = 8;

function mergeOverridesOverlay(cat, configDir, containmentRoot) {
  cat.overrides = 0;
  cat.overridesByKey = new Map();
  const rootAbs = path.join(configDir, OVERRIDES_REL);
  const st = lstatOrNull(rootAbs);
  if (st === null) return cat;
  if (!st.isDirectory() || st.isSymbolicLink()) {
    throw err('CATALOG_INVALID_FILE',
      `${OVERRIDES_REL} exists but is not a real directory`);
  }
  const byDest = new Map();
  for (const e of cat.entries) {
    const dest = portableKey(catalogDestRel(e));
    if (!byDest.has(dest)) byDest.set(dest, e);
  }
  const files = [];
  const walk = (dir, rel, depth) => {
    if (depth > OVERRIDES_MAX_DEPTH) {
      throw err('CATALOG_MALFORMED',
        `${OVERRIDES_REL} exceeds depth ${OVERRIDES_MAX_DEPTH}`);
    }
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, d.name);
      const relNext = rel === '' ? d.name : `${rel}/${d.name}`;
      if (d.isSymbolicLink()) {
        throw err('CATALOG_INVALID_FILE',
          `local override '${OVERRIDES_REL}/${relNext}' must not be a symlink`);
      }
      if (d.isDirectory()) { walk(abs, relNext, depth + 1); continue; }
      if (!d.isFile()) continue;
      if (files.length >= OVERRIDES_MAX) {
        throw err('CATALOG_MALFORMED',
          `${OVERRIDES_REL} exceeds ${OVERRIDES_MAX} files`);
      }
      files.push({ rel: relNext, abs });
    }
  };
  walk(rootAbs, '', 0);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const f of files) {
    const target = byDest.get(portableKey(f.rel));
    if (!target) {
      cat.warnings.push(
        `local override '${OVERRIDES_REL}/${f.rel}' does not match any catalog resource - ignored`);
      continue;
    }
    if (target.kind === 'rule') {
      cat.warnings.push(
        `local override '${OVERRIDES_REL}/${f.rel}' targets a rule - rules use rules/local/ instead; ignored`);
      continue;
    }
    const overrideRel = `${OVERRIDES_REL}/${f.rel}`;
    const bytes = readEntryContent(configDir, overrideRel, containmentRoot,
      { memo: false });
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const key = `${target.kind}/${target.id}`.toLowerCase();
    cat.overridesByKey.set(key, {
      overridePath: overrideRel,
      overriddenFrom: target.path,
      sha256: sha,
    });
    cat.overrides += 1;
  }
  return cat;
}

// Per-process reuse of the verified workspace catalog. The eager sha256
// pass over every snapshot and mounted entry is repeated only when the
// fingerprint changes: manifest and mounted-catalog bytes hashed (two
// small files) plus a size+mtimeMs stat tuple for every covered entry
// file. Any stat-changing write invalidates; a stat-preserving byte edit
// escapes only the eager pass — getResource re-hashes served bytes, so
// delivery still fails closed. That narrows the eager-detection window
// to the same TOCTOU caveat already documented for on-disk state.
// Callers must not mutate the returned catalog's containers.
const VERIFIED_CACHE_MAX = 64;
const verifiedCache = new Map();

function coveredFileTuple(abs) {
  const st = lstatOrNull(abs);
  return st !== null && st.isFile() ? `${st.size}:${st.mtimeMs}` : 'absent';
}

function overrideTreeFingerprint(configDir) {
  const root = path.join(configDir, OVERRIDES_REL);
  const parts = [];
  const walk = (dir, rel, depth) => {
    if (depth > OVERRIDES_MAX_DEPTH) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const d of entries) {
      const abs = path.join(dir, d.name);
      const next = rel === '' ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) { walk(abs, next, depth + 1); continue; }
      const st = lstatOrNull(abs);
      if (st && st.isFile()) parts.push(`${next}:${st.size}:${st.mtimeMs}`);
    }
  };
  walk(root, '', 0);
  return parts.join('|');
}

function verifyFingerprint(cat, manifestAbs, mountedAbs, configDir) {
  const lim = loadLimits().maxDocumentBytes;
  const fileSha = (abs) => {
    if (lstatOrNull(abs) === null) return 'absent';
    const l = readFileLimited(abs, lim);
    return l.exceeded ? 'exceeded'
      : crypto.createHash('sha256').update(l.content).digest('hex');
  };
  const parts = [fileSha(manifestAbs), fileSha(mountedAbs), overrideTreeFingerprint(configDir)];
  for (const e of cat.entries) {
    parts.push(coveredFileTuple(path.join(configDir, e.path)));
  }
  return parts.join('|');
}

// Cross-process tier of the verified cache, persisted under
// <paths.state>/cache/catalog-fingerprint.json (one record per project,
// bound to the resolved configDir so a --config switch never aliases).
// The file stores ONLY the fingerprint — never catalog content — so a
// forged record cannot inject entries: the catalog is always re-parsed
// from the live manifest, and the fingerprint is always recomputed from
// live stat tuples before it is trusted.
// THREAT MODEL: a write-capable attacker can forge, corrupt or delete
// the record. Corrupt/mismatched values are ignored (fail closed → full
// verify). A forged value can only claim "the fingerprint you are about
// to compute anyway" — it cannot name a different state. The real
// residual is the same one the in-process tier documents: a
// stat-preserving byte edit (size+mtime unchanged) evades the eager
// pass; getResource re-hashes every served byte, so delivery still
// fails closed. Persistence widens that window from one process
// lifetime to the time between verifies — an accepted trade-off for
// skipping ~285 ms of sha256 on every one-shot CLI invocation.
const FP_SCHEMA = 1;
function fingerprintRel(ctx) {
  const stateRel = typeof ctx.config?.paths?.state === 'string'
    ? ctx.config.paths.state
    : configRel(ctx, 'state');
  return `${stateRel}/cache/catalog-fingerprint.json`;
}

function readPersistedFingerprint(ctx) {
  try {
    const rel = fingerprintRel(ctx);
    const abs = resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
      'catalog fingerprint');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) return null;
    const l = readFileLimited(abs, 64 * 1024);
    if (l.exceeded) return null;
    const doc = JSON.parse(decodeUtf8Strict(
      l.content, 'CATALOG_MALFORMED', rel));
    if (doc === null || typeof doc !== 'object'
        || doc.schemaVersion !== FP_SCHEMA
        || typeof doc.configDir !== 'string'
        || typeof doc.fingerprint !== 'string') {
      return null;
    }
    return doc;
  } catch { return null; }
}

function persistFingerprint(ctx, doc) {
  // Best-effort derived cache, tmp+rename like the structure index — an
  // unwritable state dir must never fail a catalog load.
  try {
    // Derived-cache write (724): the diverged/malformed guard throws
    // inside this try and is swallowed like every other opportunistic
    // cache failure — the load still succeeds via full verify and no
    // fingerprint is persisted to a diverged side.
    const op = resolveOperationalForContext(ctx);
    assertOperationalWritable(op, 'catalog fingerprint cache');
    const rel = fingerprintRel(ctx);
    const abs = resolveInside(op.rootAbs, rel, 'catalog fingerprint');
    const existing = lstatOrNull(abs);
    if (existing && (existing.isSymbolicLink() || !existing.isFile())) return;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + '\n', { flag: 'wx' });
      renameSyncWithRetry(tmp, abs);
    } finally {
      try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
    }
  } catch { /* opportunistic cache write — ignore */ }
}

// requireSelection skips both verified-cache fast paths: they are
// metadata-only by design (profile bodies are never read), so the
// `selection` map they return is empty. A caller that resolves presets
// (catalog select) asks for the full verified pass instead of mistaking
// "not scanned" for "nothing declared".
/**
 * @param {any} ctx
 * @param {{verifyResources?: boolean, requireSelection?: boolean,
 *   virtualFiles?: Map<string, Buffer|string>}} [options]
 * @returns {any}
 */
export function loadWorkspaceCatalog(ctx, {
  verifyResources = true, requireSelection = false, virtualFiles,
} = {}) {
  const configDir = ctx.configDir === '.'
    ? ctx.projectRoot
    : resolveInside(ctx.projectRoot, ctx.configDir, 'config directory');
  const load = (verify) => mergeOverridesOverlay(
    mergeLocalOverlay(mergeMounted(loadCatalog({
      installRoot: configDir, manifestRel: 'catalog.json',
      verifyResources: verify,
      snapshot: true, containmentRoot: ctx.projectRoot,
      ...(virtualFiles !== undefined ? { virtualFiles } : {}),
    }), configDir, ctx.projectRoot, verify),
    configDir, ctx.projectRoot),
    configDir, ctx.projectRoot);
  // A prospective catalog (in-memory plan bytes) is never cached or
  // fingerprint-bound to disk state: every call verifies the overlay bytes.
  if (virtualFiles !== undefined) return load(verifyResources);
  if (!verifyResources) return load(false);
  const manifestAbs = path.join(configDir, 'catalog.json');
  const mountedAbs = path.join(configDir, 'mounted-catalog.json');
  const key = path.resolve(configDir);
  // Metadata-only parse first: manifest corruption still fails closed,
  // and its entry list defines which files the fingerprint must cover.
  const fingerprint = verifyFingerprint(
    load(false), manifestAbs, mountedAbs, configDir);
  const hit = requireSelection ? null : verifiedCache.get(key);
  if (hit && hit.fingerprint === fingerprint) {
    verifiedCache.delete(key);
    verifiedCache.set(key, hit);
    const c = hit.catalog;
    return { ...c, entries: c.entries.slice(), byKey: new Map(c.byKey),
      overridesByKey: new Map(c.overridesByKey ?? []),
      aliases: c.aliases?.slice(), warnings: c.warnings?.slice() };
  }
  const persisted = requireSelection ? null : readPersistedFingerprint(ctx);
  if (persisted !== null && persisted.configDir === key
      && persisted.fingerprint === fingerprint) {
    // A previous process hash-verified exactly this fingerprint-bound
    // state. The catalog is still freshly parsed from the live manifest
    // (metadata only), and every served resource is re-hashed at
    // delivery — only the redundant eager pass is skipped.
    const cat = load(false);
    cat.integrity = cat.snapshotVersion === 2
      ? 'hash-verified' : 'legacy-unpinned';
    verifiedCache.set(key, { fingerprint, catalog: cat });
    if (verifiedCache.size > VERIFIED_CACHE_MAX) {
      verifiedCache.delete(verifiedCache.keys().next().value);
    }
    return { ...cat, entries: cat.entries.slice(), byKey: new Map(cat.byKey),
      overridesByKey: new Map(cat.overridesByKey ?? []),
      aliases: cat.aliases?.slice(), warnings: cat.warnings?.slice() };
  }
  const cat = load(true);
  const verifiedFp = verifyFingerprint(
    cat, manifestAbs, mountedAbs, configDir);
  verifiedCache.set(key, { fingerprint: verifiedFp, catalog: cat });
  if (verifiedCache.size > VERIFIED_CACHE_MAX) {
    verifiedCache.delete(verifiedCache.keys().next().value);
  }
  // Persist only AFTER a successful full verify: a failed verify never
  // seeds the cache, so tampering always re-verifies next process.
  persistFingerprint(ctx, {
    schemaVersion: FP_SCHEMA, configDir: key, fingerprint: verifiedFp,
    verifiedAt: new Date().toISOString(),
  });
  return cat;
}

// Alias/mode resolution for a requested command invocation.
/**
 * Validated alias parameters. The catalog loader rejects every other key
 * and value before an invocation can be resolved.
 * @typedef {object} InvocationParameters
 * @property {'architecture'} [focus]
 * @property {'guided'} [interaction]
 */
/**
 * @typedef {object} CommandInvocation
 * @property {string} requestedId
 * @property {string} requestedMode
 * @property {string} canonicalId
 * @property {string} canonicalMode
 * @property {boolean} deprecated
 * @property {InvocationParameters} parameters
 */
/**
 * @param {any} catalog
 * @param {{command: string, mode?: string}} options
 * @returns {CommandInvocation}
 */
export function resolveInvocation(catalog, { command, mode }) {
  if (typeof command !== 'string' || command === '') {
    throw err('INVALID_ARGS', 'command id must be a non-empty string');
  }
  const canon = catalog.byKey.get(`command/${command}`.toLowerCase());
  if (canon) {
    const m = mode ?? canon.modes[0];
    if (!canon.modes.includes(m)) {
      throw err('INVALID_MODE',
        `command '${command}' has no mode '${m}'`);
    }
    return {
      requestedId: command, requestedMode: m,
      canonicalId: canon.id, canonicalMode: m,
      deprecated: false, parameters: {},
    };
  }
  const byId = catalog.aliases.filter(
    (a) => a.kind === 'command'
      && a.id.toLowerCase() === command.toLowerCase());
  if (byId.length === 0) {
    throw err('CATALOG_UNKNOWN_ID', `unknown command '${command}'`);
  }
  const matches = mode === undefined
    ? byId : byId.filter((a) => a.mode === mode);
  const chosen = mode === undefined
    ? matches.find((a) => a.default === true)
    : matches.find((a) => a.mode === mode);
  if (!chosen) {
    throw err('INVALID_MODE',
      `alias '${command}' has no mode '${mode}'`);
  }
  const target = catalog.byKey.get(`command/${chosen.target}`.toLowerCase());
  return {
    requestedId: command, requestedMode: mode ?? chosen.mode,
    canonicalId: target.id, canonicalMode: chosen.targetMode ?? 'default',
    deprecated: true, parameters: chosen.parameters ?? {},
  };
}

// --- Declarative selection presets (ECC-compatible) ---
// Resolves an ECC-style `--profile <preset>` plus `--with <family>:<name>`
// (or a `family:*` wildcard) through the selection map declared by profile
// resources. The result is dependency-closed over the catalog's OWN declared
// entries: it never reaches into ECC content, and `full` is bounded by this
// governed catalog rather than by the 328 upstream skills. Unknown presets,
// families or names fail closed before any entry is selected.
//
// 612: a selection is also a CONTEXT PACKAGE, so it reports the two figures
// the ECC context-budget discipline (and 744) separates:
//  - the EAGER index a host actually puts in front of the model: the
//    projected catalog.json document catalogFiles would write (id,
//    description, path, tier, modes, dependencies, sha256, aliases);
//  - the BODIES, on-demand material: resource contents stay available on
//    disk and are only read when a resource is served.
// `budgetTokens` (opt-in positive integer, same utf8-bytes/4 estimator as
// every packet) bounds ONLY the eager index. Entries are kept in priority
// order - explicitly requested profile/capability targets and their
// dependency closure first, then core > advanced > experimental tier, then
// catalog order - and untrimmed totals, the per-kind summary and every drop
// stay declared. Without `budgetTokens` the previous fields keep their exact
// meaning (every selected entry, counts, bytes) and the breakdown is additive.
const TIER_PRIORITY = Object.freeze({ core: 0, advanced: 1, experimental: 2 });
const INDEX_INDENT = 4;

const entryKey = (e) => `${e.kind}/${e.id}`.toLowerCase();

function indexRowText(value) {
  return JSON.stringify(value, null, 2)
    .split('\n').map((l) => ' '.repeat(INDEX_INDENT) + l).join('\n');
}

// Exact projected catalog.json document for a row set: the same shape the
// mount writes (schemaVersion 2 + entries + aliases), so the measured figure
// is the real eager index, never an invented one.
function renderCatalogIndex(rows, aliases) {
  const block = (items) => (items.length === 0
    ? '[]' : `[\n${items.join(',\n')}\n  ]`);
  return `{\n  "schemaVersion": 2,\n  "entries": ${block(rows)},\n`
    + `  "aliases": ${block(aliases)}\n}\n`;
}

/**
 * @param {any} catalog
 * @param {{profile?: string, with?: string[], budgetTokens?: number}} [options]
 */
export function resolveEccSelection(catalog,
  { profile = 'core', with: withList = [], budgetTokens } = {}) {
  if (typeof profile !== 'string' || profile === '') {
    throw err('INVALID_ARGS', 'profile must be a non-empty id');
  }
  if (budgetTokens !== undefined
      && (!Number.isInteger(budgetTokens) || budgetTokens <= 0)) {
    throw err('INVALID_ARGS',
      'budgetTokens must be a positive integer when present');
  }
  if (catalog.selection === undefined) {
    throw err('INVALID_ARGS', 'catalog carries no selection metadata');
  }
  const { profiles, capabilities } = catalog.selection;
  const preset = profiles.get(profile);
  if (!preset) {
    const declared = [...profiles.keys()].sort().join(', ') || 'none';
    throw err('INVALID_ARGS',
      `unknown profile preset '${profile}' (declared: ${declared})`);
  }
  if (!Array.isArray(withList)) {
    throw err('INVALID_ARGS', 'with must be an array of family:name strings');
  }
  const requested = [];
  for (const raw of withList) {
    const m = typeof raw === 'string'
      ? /^([a-z][a-z0-9-]*):(\*|[a-z0-9][a-z0-9-]*)$/.exec(raw) : null;
    if (!m) {
      throw err('INVALID_ARGS',
        `with expects 'family:name' or 'family:*', got '${raw}'`);
    }
    const [, family, name] = m;
    if (name === '*') {
      const keys = [...capabilities.keys()]
        .filter((k) => k.startsWith(`${family}:`)).sort();
      if (keys.length === 0) {
        throw err('INVALID_ARGS',
          `no capability is declared in family '${family}'`);
      }
      requested.push(...keys);
    } else {
      if (!capabilities.has(raw)) {
        const declared = [...capabilities.keys()].sort().join(', ') || 'none';
        throw err('INVALID_ARGS',
          `unknown capability '${raw}' (declared: ${declared})`);
      }
      requested.push(raw);
    }
  }
  const caps = [...new Set(requested)];
  const targets = [preset, ...caps.map((n) => capabilities.get(n))];
  const tierSet = new Set();
  for (const t of targets) for (const tier of t.tiers ?? []) tierSet.add(tier);
  const tiers = CATALOG_TIERS.filter((t) => tierSet.has(t));

  const chosen = new Set();
  const verifiedDirs = new Set();
  // Entries reached from an explicitly requested target (or from its
  // dependency closure) outrank tier-only entries when a budget trims.
  const direct = new Set();
  const add = (kind, id, isDirect) => {
    const { entry } = resolveCatalogEntry(catalog, kind, id);
    if (!entry) {
      throw err('CATALOG_UNKNOWN_ID',
        `selection references unknown ${kind} '${id}'`);
    }
    const key = entryKey(entry);
    chosen.add(key);
    if (isDirect) direct.add(key);
    return entry;
  };
  // A profile target mounts the profile; its authored body lists are pulled
  // in by the dependency closure below, like any other declared dependency.
  for (const e of catalog.entries) {
    if (tierSet.has(e.tier)) chosen.add(entryKey(e));
  }
  for (const t of targets) {
    for (const pid of t.profiles ?? []) add('profile', pid, true);
    for (const ref of t.resources ?? []) {
      const [kind, id] = ref.split('/');
      add(kind, id, true);
    }
  }
  // Dependency closure: a mounted subset is only useful if every declared
  // dependency of a selected entry travels with it. Profile bodies declare
  // their resources in the authored document, not on the manifest entry, so
  // a selected profile is expanded here regardless of how it was selected.
  // `direct` propagates: a dependency required by a requested target is as
  // requested as its parent, while tier-only entries stay tier-only.
  const queue = [...chosen].map(
    (key) => ({ key, fromDirect: direct.has(key) }));
  while (queue.length > 0) {
    const { key, fromDirect } = queue.pop();
    const entry = catalog.byKey.get(key);
    if (!entry) continue;
    if (fromDirect) direct.add(key);
    const deps = [];
    for (const dk of DEP_KEYS) {
      for (const dep of entry[dk] ?? []) deps.push([DEP_KIND[dk], dep]);
    }
    if (entry.kind === 'profile') {
      const body = validateProfile(entry.id, readEntryContent(
        catalog.contentRoot ?? catalog.installRoot, entry.path,
        catalog.containmentRoot, {
          memo: catalog.snapshot !== true,
          verifiedDirs,
        }));
      for (const lk of Object.keys(PROFILE_DEP_KIND)) {
        for (const dep of body[lk] ?? []) deps.push([PROFILE_DEP_KIND[lk], dep]);
      }
    }
    for (const [kind, dep] of deps) {
      const { entry: target } = resolveCatalogEntry(catalog, kind, dep);
      if (!target) {
        throw err('CATALOG_MISSING_DEP',
          `${entry.kind}/${entry.id} references unknown ${kind} '${dep}'`);
      }
      const targetKey = entryKey(target);
      if (!chosen.has(targetKey)) {
        chosen.add(targetKey);
        queue.push({ key: targetKey, fromDirect });
      } else if (fromDirect && !direct.has(targetKey)) {
        direct.add(targetKey);
        queue.push({ key: targetKey, fromDirect: true });
      }
    }
  }

  const order = new Map(catalog.entries.map((e, i) => [entryKey(e), i]));
  const selected = catalog.entries.filter((e) => chosen.has(entryKey(e)));
  const records = [];
  let bodyBytesTotal = 0;
  for (const e of selected) {
    const content = readEntryContent(
      catalog.contentRoot ?? catalog.installRoot, e.path,
      catalog.containmentRoot, {
        memo: catalog.snapshot !== true,
        verifiedDirs,
      });
    bodyBytesTotal += content.length;
    records.push({
      entry: e, bodyBytes: content.length,
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
    });
  }
  const rowText = new Map(records.map((r) => [entryKey(r.entry), indexRowText({
    ...r.entry, path: catalogDestRel(r.entry), sha256: r.sha256,
  })]));
  const aliasRecords = (catalog.aliases ?? [])
    .filter((a) => chosen.has(`${a.kind}/${a.target}`.toLowerCase()))
    .map((a) => ({ target: `${a.kind}/${a.target}`.toLowerCase(),
      text: indexRowText(a) }));
  const tierRank = (e) => TIER_PRIORITY[e.tier] ?? CATALOG_TIERS.length;
  const priority = [...records].sort((a, b) =>
    (direct.has(entryKey(a.entry)) ? 0 : 1)
    - (direct.has(entryKey(b.entry)) ? 0 : 1)
    || tierRank(a.entry) - tierRank(b.entry)
    || order.get(entryKey(a.entry)) - order.get(entryKey(b.entry)));
  const fullIndex = estimateTokens(renderCatalogIndex(
    priority.map((r) => rowText.get(entryKey(r.entry))),
    aliasRecords.map((a) => a.text)));

  let kept = priority;
  let budget = null;
  if (budgetTokens !== undefined) {
    const maxBytes = budgetTokens * 4;
    // Every alias is reserved up front (they are filtered by the kept set at
    // the end), so the running figure never under-counts the final document.
    let running = Buffer.byteLength(
      renderCatalogIndex([], aliasRecords.map((a) => a.text)), 'utf8');
    const keptRows = [];
    const keptRecords = [];
    for (const r of priority) {
      const row = rowText.get(entryKey(r.entry));
      const rowBytes = Buffer.byteLength(row, 'utf8');
      const delta = keptRows.length === 0 ? rowBytes + 4 : rowBytes + 2;
      if (running + delta > maxBytes) continue;
      keptRecords.push(r);
      keptRows.push(row);
      running += delta;
    }
    const keptSet = new Set(keptRecords.map((r) => entryKey(r.entry)));
    const eager = estimateTokens(renderCatalogIndex(keptRows,
      aliasRecords.filter((a) => keptSet.has(a.target)).map((a) => a.text)));
    budget = {
      requestedTokens: budgetTokens,
      estimatedTokens: eager.estimatedTokens,
      estimator: TOKEN_ESTIMATOR,
      basis: 'projected-catalog-index',
      withinBudget: eager.estimatedTokens <= budgetTokens,
    };
    kept = keptRecords;
  }

  const keptSet = new Set(kept.map((r) => entryKey(r.entry)));
  const entries = selected.filter((e) => keptSet.has(entryKey(e)));
  let keptBytes = 0;
  const keptByKind = {};
  const keptByTier = {};
  const totalByKind = {};
  const totalByTier = {};
  const bytesByKind = {};
  for (const r of records) {
    const k = r.entry.kind;
    const t = r.entry.tier;
    totalByKind[k] = (totalByKind[k] ?? 0) + 1;
    totalByTier[t] = (totalByTier[t] ?? 0) + 1;
    if (!keptSet.has(entryKey(r.entry))) continue;
    keptBytes += r.bodyBytes;
    keptByKind[k] = (keptByKind[k] ?? 0) + 1;
    keptByTier[t] = (keptByTier[t] ?? 0) + 1;
    bytesByKind[k] = (bytesByKind[k] ?? 0) + r.bodyBytes;
  }
  const droppedRecords = records.filter(
    (r) => !keptSet.has(entryKey(r.entry)));
  const droppedByKind = {};
  const droppedByTier = {};
  for (const r of droppedRecords) {
    droppedByKind[r.entry.kind] = (droppedByKind[r.entry.kind] ?? 0) + 1;
    droppedByTier[r.entry.tier] = (droppedByTier[r.entry.tier] ?? 0) + 1;
  }
  const droppedIndex = droppedRecords.length === 0 ? null : estimateTokens(
    renderCatalogIndex(
      droppedRecords.map((r) => rowText.get(entryKey(r.entry))),
      aliasRecords.filter((a) => !keptSet.has(a.target)).map((a) => a.text)));
  const summaryByKind = {};
  for (const k of Object.keys(totalByKind).sort()) {
    summaryByKind[k] = {
      total: totalByKind[k], kept: keptByKind[k] ?? 0,
      bytes: bytesByKind[k] ?? 0,
    };
  }
  const summaryByTier = {};
  for (const t of CATALOG_TIERS) {
    if (!totalByTier[t]) continue;
    summaryByTier[t] = { total: totalByTier[t], kept: keptByTier[t] ?? 0 };
  }
  const warnings = [];
  if (budget !== null && droppedRecords.length > 0) {
    warnings.push(
      `catalog selection truncated for budgetTokens=${budgetTokens}: `
      + `kept ${kept.length} of ${records.length} entries `
      + `(${budget.estimatedTokens} estTok projected index, estimator `
      + `${TOKEN_ESTIMATOR}); dropped ${droppedRecords.length} entries `
      + `(${droppedIndex.estimatedTokens} estTok); `
      + `${bodyBytesTotal} B of resource bodies stay available on demand`);
  }
  if (budget !== null && !budget.withinBudget) {
    warnings.push(
      `catalog selection is still over budgetTokens=${budgetTokens}: `
      + `${budget.estimatedTokens} estTok with no lower-priority entry left`);
  }
  return {
    profile, capabilities: caps, tiers, entries,
    counts: { total: entries.length, byKind: keptByKind, byTier: keptByTier },
    bytes: keptBytes,
    totals: {
      entries: records.length, byKind: totalByKind, byTier: totalByTier,
      bytes: bodyBytesTotal, index: fullIndex,
    },
    summary: { byKind: summaryByKind, byTier: summaryByTier },
    truncated: {
      entries: kept.length < records.length,
      byKind: Object.fromEntries(Object.entries(summaryByKind)
        .map(([k, v]) => [k, v.kept < v.total])),
    },
    dropped: droppedRecords.length === 0 ? null : {
      entries: droppedRecords.length, byKind: droppedByKind,
      byTier: droppedByTier, bytes: bodyBytesTotal - keptBytes,
      index: droppedIndex,
    },
    budget,
    warnings,
  };
}

// --- Frozen provenance ledger (metadata only) ---
// provenance/legacy-inventory.json is authored frozen data: counts, hashes and
// review indicators. Bodies are never read or served; originalActivation is
// 'blocked' for every entry.

export function loadLegacyInventory({ installRoot = INSTALL_ROOT } = {}) {
  const abs = resolveInside(installRoot, LEGACY_REL, 'legacy inventory');
  let data;
  try {
    data = JSON.parse(decodeUtf8Strict(
      limitedDoc(abs, 'legacy inventory'), 'LEGACY_MALFORMED', 'legacy inventory'));
  } catch (e) {
    if (e && e.code === 'CATALOG_MISSING_FILE') {
      throw err('LEGACY_NOT_FOUND',
        'provenance/legacy-inventory.json not found; '
        + 'the frozen ledger ships only with the source repository');
    }
    if (e instanceof SyntaxError) {
      throw err('LEGACY_MALFORMED', 'legacy inventory is not valid JSON');
    }
    throw e;
  }
  if (data === null || typeof data !== 'object' || !Array.isArray(data.entries)) {
    throw err('LEGACY_MALFORMED', 'legacy inventory requires an entries array');
  }
  return data;
}

/**
 * @param {{kind?: string}} [options]
 * @param {any} [opts]
 */
export function legacyList({ kind } = {}, opts = {}) {
  const data = loadLegacyInventory(opts);
  if (kind !== undefined) {
    if (typeof kind !== 'string' || kind === '') {
      throw err('CATALOG_UNKNOWN_KIND', `unknown legacy kind '${kind}'`);
    }
    if (!data.entries.some((e) => e.kind === kind)) {
      throw err('CATALOG_UNKNOWN_KIND', `unknown legacy kind '${kind}'`);
    }
  }
  const entries = kind
    ? data.entries.filter((e) => e.kind === kind) : data.entries;
  // Active catalog is loaded ONCE per public call; its absence produces an
  // explicit warning and captured replacements, never a silent current path.
  const active = activeCatalogOnce(opts);
  const cls = loadClassification(opts);
  return {
    schemaVersion: data.schemaVersion,
    claim: data.claim ?? null,
    sourceBodiesIncluded: data.sourceBodiesIncluded ?? null,
    counts: data.counts ?? {},
    warnings: active.warning ? [active.warning] : [],
    entries: entries.map((e) => decorateLegacy(e, active.catalog, cls)),
  };
}

function activeCatalogOnce(opts) {
  try {
    return { catalog: opts.catalog || loadCatalog(opts), warning: null };
  } catch (e) {
    return {
      catalog: null,
      warning: `active catalog unavailable (${e.code || 'INTERNAL'}): `
        + 'currentReplacement falls back to captured metadata',
    };
  }
}

// Frozen identifier triage: provenance/legacy-classification.json entries carry
// {id,category,family,basis,reviewRequired,...} (no kind). Joined ONLY for
// legacy kind 'skill' by id. Missing file is optional; malformed or
// oversized content is a structured error, never swallowed.
const CLASSIFICATION_REL = 'provenance/legacy-classification.json';
function loadClassification(opts = {}) {
  const abs = resolveInside(
    opts.installRoot || INSTALL_ROOT, CLASSIFICATION_REL, 'classification');
  const st = lstatOrNull(abs);
  if (!st) return new Map();
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('LEGACY_MALFORMED', 'classification file is not a regular file');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('LEGACY_MALFORMED', 'classification exceeds document limit');
  }
  const text = decodeUtf8Strict(
    limited.content, 'LEGACY_MALFORMED', 'legacy classification');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw err('LEGACY_MALFORMED', 'classification is not valid JSON');
  }
  if (data === null || typeof data !== 'object'
      || !Array.isArray(data.entries)) {
    throw err('LEGACY_MALFORMED', 'classification requires an entries array');
  }
  const byId = new Map();
  for (const e of data.entries) {
    if (e && typeof e.id === 'string') byId.set(e.id, e);
  }
  return byId;
}

function decorateLegacy(e, activeCatalog, clsById) {
  let currentReplacement = e.replacement ?? null;
  if (activeCatalog) {
    const active = activeCatalog.byKey.get(`${e.kind}/${e.id}`.toLowerCase());
    if (active) currentReplacement = catalogDestRel(active);
  }
  const out = {
    ...e, originalActivation: 'blocked', currentReplacement,
  };
  if (e.kind === 'skill' && clsById) {
    const c = clsById.get(e.id);
    if (c) {
      for (const k of ['category', 'family', 'basis', 'reviewRequired']) {
        if (c[k] !== undefined) out[k] = c[k];
      }
    }
  }
  return out;
}

export function legacyGet(kind, id, opts = {}) {
  const data = loadLegacyInventory(opts);
  const e = data.entries.find((x) => x.kind === kind && x.id === id);
  if (!e) {
    throw err('CATALOG_UNKNOWN_ID', `unknown legacy ${kind} '${id}'`);
  }
  const active = activeCatalogOnce(opts);
  const cls = loadClassification(opts);
  const out = decorateLegacy(e, active.catalog, cls);
  if (active.warning) out.warnings = [active.warning];
  return out;
}
