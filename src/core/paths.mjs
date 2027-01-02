// SPDX-License-Identifier: Apache-2.0
// Path safety: canonical relative paths, containment and link rejection.
// Stored paths are project-relative POSIX strings.
//
// PORTABLE COMPARISON POLICY: all structural comparisons (reserved prefixes,
// overlap, plan collisions, duplicate detection) lowercase both operands on
// every platform. Windows filesystems are case-insensitive and Linux ones are
// usually not, so case-insensitive comparison is the conservative choice: it
// may reject two names that could coexist on a case-sensitive volume, which
// is acceptable for harness-owned destinations. Real filesystem containment
// and reads still use the actual path bytes.
//
// DECLARED CANONICALIZATION (task 282 / F20 — single form for every surface):
// stored project-relative paths use toCanonicalRelative: backslashes become
// '/' and '.'/'..'/empty segments, absolutes, UNC, drives, ':' and the
// forbidden set <>|?*" plus Windows device names are REJECTED on every
// platform. That conservative posture is MAINTAINED (not relaxed per
// platform): stored harness destinations must stay addressable when a
// checkout moves between win32 and POSIX, so a Linux-only name such as
// 'a:b.txt' is deliberately not a stored path even though POSIX allows it.
// Comparison never re-derives its own rules: portableKey below is the one
// comparison canonicalization ('\' -> '/', empty/'.' segments dropped,
// '..' resolved lexically, then lowercase), applied to canonical stored
// paths by structural comparisons and to OS absolute paths by the few
// consumers that compare roots. toCanonicalRelative stays strict —
// portableKey leniency never widens what may be stored or resolved.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, displayPath, lstatOrNull, readFileLimited,
  renameSyncWithRetry, writeFileExclusive,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';

export const RESERVED_PREFIXES = new Set(['.git', 'node_modules', 'legacy', '.opencode']);

const DEVICE_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'clock$', 'conin$', 'conout$',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);
const FORBIDDEN_CHARS = /[<>:"|?*]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f]/;

// The single comparison canonicalization (see DECLARED CANONICALIZATION in
// the header). Non-throwing for string inputs so absolute-path consumers
// (workspaces sameRoot: resolveProjectRoot vs path.resolve) keep working:
// drive ('C:'), drive-absolute ('C:/'), root ('/') and UNC ('//') prefixes
// are preserved, a leading '..' of a relative path is preserved, and '..'
// at a root is dropped. Already-canonical stored paths pass through
// unchanged apart from lowercasing, so existing keys do not move.
export function portableKey(rel) {
  const slashed = rel.replace(/\\/g, '/');
  let prefix = '';
  let rest = slashed;
  let rooted = false;
  const drive = /^[A-Za-z]:/.exec(slashed);
  if (drive) {
    prefix = drive[0];
    rest = slashed.slice(2);
    if (rest.startsWith('/')) {
      prefix += '/';
      rooted = true;
      rest = rest.slice(1);
    }
  } else if (slashed.startsWith('//')) {
    prefix = '//';
    rooted = true;
    rest = slashed.slice(2);
  } else if (slashed.startsWith('/')) {
    prefix = '/';
    rooted = true;
    rest = slashed.slice(1);
  }
  const segments = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (segments.length > 0 && segments.at(-1) !== '..') segments.pop();
      else if (!rooted) segments.push('..');
      continue;
    }
    segments.push(seg);
  }
  return (prefix + segments.join('/')).toLowerCase();
}

function validateSegment(seg, original) {
  if (seg === '') {
    throw err('INVALID_PATH', `path contains an empty segment: ${original}`);
  }
  if (seg === '.' || seg === '..') {
    throw err('INVALID_PATH', `path contains a '${seg}' segment: ${original}`);
  }
  if (seg.endsWith(' ') || seg.endsWith('.')) {
    throw err('INVALID_PATH',
      `path segment may not end in space or dot: ${original}`);
  }
  // Win32 strips trailing spaces/dots from the name before the
  // extension, so 'con .txt' still resolves the CON device: the base
  // check must trimEnd before comparing. Leading spaces are preserved
  // by Win32, so only the tail is trimmed.
  const base = seg.split('.')[0].trimEnd().toLowerCase();
  if (DEVICE_NAMES.has(base)) {
    throw err('INVALID_PATH',
      `path segment uses a reserved device name: ${original}`);
  }
}

// Accepts user input (also Windows-style separators), returns canonical
// project-relative POSIX path or throws. Rejects: NUL/control chars,
// colon (drives and ADS), <>|?* characters, POSIX and win32 absolutes,
// UNC, '..', '.', empty segments, trailing space/dot and device names.
// Unicode letters are preserved; only ASCII-restricted names are rejected.
// Joins a name under ctx.configDir. A root-level config file yields
// configDir '.', which toCanonicalRelative rejects as a path segment —
// collapse it so `${configDir}/x` call sites never produce './x'.
export function configRel(ctx, name) {
  return ctx.configDir === '.' ? name : `${ctx.configDir}/${name}`;
}

export function toCanonicalRelative(input, label = 'path') {
  if (typeof input !== 'string') {
    throw err('INVALID_PATH', `${label} must be a string`);
  }
  const normalized = input.replace(/\\/g, '/');
  if (normalized.length === 0) {
    throw err('INVALID_PATH', `${label} must not be empty`);
  }
  if (CONTROL_CHARS.test(normalized)) {
    throw err('INVALID_PATH', `${label} contains a control character`);
  }
  if (normalized.includes(':')) {
    throw err('INVALID_PATH', `${label} contains a colon (drives/ADS are not allowed): ${input}`);
  }
  if (FORBIDDEN_CHARS.test(normalized.replace(/:/g, ''))) {
    throw err('INVALID_PATH', `${label} contains a forbidden character: ${input}`);
  }
  if (normalized.startsWith('/')) {
    throw err('INVALID_PATH', `${label} must be relative, not absolute: ${input}`);
  }
  const segments = normalized.split('/');
  for (const seg of segments) validateSegment(seg, input);
  return segments.join('/');
}

// Reserved-prefix guard shared by assertDestination and isSameOrAncestor.
// The bounded `allowOpencode` opt-in admits ONLY the exact canonical
// lowercase first segment '.opencode' (the documented OpenCode host root)
// so an explicitly scoped task-gate edit can be authorized there. Every
// other reserved prefix (.git, node_modules, legacy) and every caller
// without the explicit opt-in stay fully closed.
function hitsReservedPrefix(rel, options = null) {
  const firstSegment = rel.split('/')[0];
  const first = portableKey(firstSegment);
  if (!RESERVED_PREFIXES.has(first)) return null;
  if (options?.allowOpencode === true && first === '.opencode'
      && firstSegment === '.opencode') return null;
  return first;
}

// Relative destination validation including reserved prefixes (compared
// case-insensitively). Used for config, the seven artifact paths, scope,
// and general writes; the default rejects every reserved prefix including
// '.opencode'. Task-scope fields and the path-aware task gate pass the
// explicit {allowOpencode:true} opt-in described above.
export function assertDestination(input, label = 'destination', options = null) {
  const rel = toCanonicalRelative(input, label);
  const first = hitsReservedPrefix(rel, options);
  if (first !== null) {
    throw err('RESERVED_PATH', `${label} may not target reserved prefix '${first}': ${input}`);
  }
  return rel;
}

// Case-insensitive ancestor relation on canonical POSIX relative paths.
// {caseSensitive:true} compares exact spelling — required for scope
// authorization where src must not authorize SRC on case-distinguishing
// filesystems. Default stays false for existing config-path consumers.
// {allowOpencode:true} forwards the bounded reserved-prefix opt-in to the
// canonical path checks; it is never enabled by default.
export function isSameOrAncestor(ancestor, child,
    { caseSensitive = false, allowOpencode = false } = {}) {
  if (caseSensitive) {
    const options = allowOpencode ? { allowOpencode: true } : null;
    const a = assertDestination(ancestor, 'ancestor', options);
    const c = assertDestination(child, 'child', options);
    return c === a || c.startsWith(a + '/');
  }
  // Canonicalize both sides before comparing: a direct call with
  // non-canonical input ('a\b' vs 'a/b/c') must not silently miss the
  // ancestor relation. Already-canonical inputs pass through unchanged.
  const a = portableKey(toCanonicalRelative(ancestor, 'ancestor'));
  const c = portableKey(toCanonicalRelative(child, 'child'));
  return c === a || c.startsWith(a + '/');
}

// Indices of paths that equal or contain another under the same
// portable-key rules as isSameOrAncestor. O(entries * depth) expected via
// a key map instead of an O(n^2) pairwise scan.
export function overlappingPathIndices(rels) {
  const groups = new Map();
  for (let i = 0; i < rels.length; i++) {
    const key = portableKey(toCanonicalRelative(rels[i], 'path'));
    const existing = groups.get(key);
    if (existing) existing.push(i);
    else groups.set(key, [i]);
  }
  const hit = new Set();
  for (const [key, indices] of groups) {
    if (indices.length > 1) for (const i of indices) hit.add(i);
    let pos = key.indexOf('/');
    while (pos !== -1) {
      const parent = groups.get(key.slice(0, pos));
      if (parent) {
        for (const i of indices) hit.add(i);
        for (const i of parent) hit.add(i);
      }
      pos = key.indexOf('/', pos + 1);
    }
  }
  return hit;
}

export function assertDistinctPaths(entries) {
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [aKey, a] = entries[i];
      const [bKey, b] = entries[j];
      if (isSameOrAncestor(a, b) || isSameOrAncestor(b, a)) {
        throw err('PATH_OVERLAP',
          `paths '${aKey}' (${a}) and '${bKey}' (${b}) overlap or are equal`);
      }
    }
  }
}

// Lexical containment: abs must resolve inside rootAbs (equal counts).
export function isInside(rootAbs, abs) {
  const rel = path.relative(rootAbs, abs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Reject links and non-directory ancestors in every existing segment between
// rootAbs (exclusive) and absPath. The leaf itself is checked by callers.
// With an explicit per-operation verifiedDirs Set (P-02b), directory
// prefixes already validated earlier in the SAME operation are not
// lstat'ed again; the leaf is always re-checked and the set never outlives
// the API call that created it.
export function assertNoSymlinkChain(rootAbs, absPath, verifiedDirs = null,
    leafStats = null) {
  // The root itself is a directory prefix of the same operation: once
  // validated as a real directory it joins the per-operation set, so a
  // multi-path operation (structure stat walk, catalog listing) checks it
  // once instead of running lstat on every resolve. A symlink/non-directory
  // root still throws on the first validation and is never cached.
  if (verifiedDirs === null || !verifiedDirs.has(rootAbs)) {
    const root = lstatOrNull(rootAbs);
    if (root?.isSymbolicLink()) {
      throw err('SYMLINK_REJECTED',
        `approved root was replaced with a symlink/junction: ${displayPath(rootAbs)}`);
    }
    if (root && !root.isDirectory()) {
      throw err('FILE_ANCESTOR',
        `approved root is not a directory: ${displayPath(rootAbs)}`);
    }
    if (root && root.isDirectory() && verifiedDirs !== null) {
      verifiedDirs.add(rootAbs);
    }
  }
  const rel = path.relative(rootAbs, absPath);
  if (rel === '') return;
  // Fast path (P-02b): a directory enters verifiedDirs only after its whole
  // ancestor chain was verified in this same operation, so when the leaf's
  // immediate parent is already verified, only the leaf itself still needs
  // its symlink check (the leaf is never cached). This keeps deep paths from
  // re-walking every cached ancestor segment on each resolved file.
  if (verifiedDirs !== null) {
    const parent = path.dirname(absPath);
    if (parent !== absPath && parent !== rootAbs
        && verifiedDirs.has(parent)) {
      const leaf = lstatOrNull(absPath);
      // Optional per-operation leaf-stat map: callers that need the leaf's
      // own stat right after resolving (byte compare, bounded read) reuse
      // this lstat instead of issuing a second one for the same path.
      if (leafStats !== null) leafStats.set(absPath, leaf);
      if (leaf && leaf.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `refusing path through symlink/junction ancestor: ${displayPath(absPath)}`);
      }
      return;
    }
  }
  const segments = rel.split(path.sep);
  let current = rootAbs;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    const last = i === segments.length - 1;
    if (!last && verifiedDirs !== null && verifiedDirs.has(current)) continue;
    const st = lstatOrNull(current);
    if (!st) {
      if (last && leafStats !== null) leafStats.set(absPath, null);
      break; // deeper segments cannot exist either
    }
    if (last && leafStats !== null) leafStats.set(absPath, st);
    if (st.isSymbolicLink()) {
      throw err('SYMLINK_REJECTED',
        `refusing path through symlink/junction ancestor: ${displayPath(current)}`);
    }
    if (!last && !st.isDirectory()) {
      throw err('FILE_ANCESTOR',
        `path crosses a non-directory ancestor: ${displayPath(current)}`);
    }
    if (!last && st.isDirectory() && verifiedDirs !== null) {
      verifiedDirs.add(current);
    }
  }
}

export function assertRealDirChain(rootAbs, dirAbs) {
  if (!isInside(rootAbs, dirAbs)) {
    throw err('OUTSIDE_ROOT',
      `dir escapes the project root: ${displayPath(dirAbs)}`);
  }
  assertNoSymlinkChain(rootAbs, dirAbs);
  const leaf = lstatOrNull(dirAbs);
  if (!leaf || !leaf.isDirectory()) {
    throw err('FILE_ANCESTOR',
      `path is not a real directory chain: ${displayPath(dirAbs)}`);
  }
}

// Segment-wise verified mkdir (SEC-03 TOCTOU): a recursive mkdir follows
// a symlink/junction planted between the caller's containment check
// (resolveInside/assertNoSymlinkChain) and creation, creating directories
// outside the root before the after-the-fact check ever runs. Verify
// every existing segment BEFORE creating anything, then create one level
// at a time with an lstat before each mkdir and again right after.
// Residual window, stated plainly: without openat2/O_NOFOLLOW a segment
// swapped between the lstat and its mkdir can still be traversed by
// that mkdir before the post-lstat detects it; the final full-chain
// verification then raises instead of reporting success.
export function mkdirpVerified(rootAbs, dirAbs) {
  if (!isInside(rootAbs, dirAbs)) {
    throw err('OUTSIDE_ROOT',
      `dir escapes the project root: ${displayPath(dirAbs)}`);
  }
  assertNoSymlinkChain(rootAbs, dirAbs);
  const rel = path.relative(rootAbs, dirAbs);
  if (rel === '') {
    if (!lstatOrNull(rootAbs)) fs.mkdirSync(rootAbs, { recursive: true });
    assertRealDirChain(rootAbs, dirAbs);
    return;
  }
  let current = rootAbs;
  for (const seg of rel.split(path.sep)) {
    current = path.join(current, seg);
    const before = lstatOrNull(current);
    if (before) {
      if (before.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `refusing to create through symlink/junction segment: ${displayPath(current)}`);
      }
      if (!before.isDirectory()) {
        throw err('FILE_ANCESTOR',
          `path crosses a non-directory ancestor: ${displayPath(current)}`);
      }
      continue;
    }
    // Re-verify the parent chain immediately before creating this
    // segment: a junction swapped in since the pre-check is caught here,
    // before mkdir can follow it.
    assertNoSymlinkChain(rootAbs, current);
    try {
      fs.mkdirSync(current);
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
      const raced = lstatOrNull(current);
      if (raced?.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `segment was replaced with a symlink/junction during directory creation: ${displayPath(current)}`);
      }
      if (!raced?.isDirectory()) {
        throw err('FILE_ANCESTOR',
          `path crosses a non-directory ancestor: ${displayPath(current)}`);
      }
      continue;
    }
    const after = lstatOrNull(current);
    if (!after || after.isSymbolicLink() || !after.isDirectory()) {
      throw err('SYMLINK_REJECTED',
        `directory segment changed during creation: ${displayPath(current)}`);
    }
  }
  assertRealDirChain(rootAbs, dirAbs);
}

// Publication rename with the destination chain re-verified immediately
// before the rename — and before every retry inside renameSyncWithRetry.
// A junction swapped into either chain after the caller's earlier
// containment check raises SYMLINK_REJECTED instead of publishing outside
// the root (SEC-03 TOCTOU).
export function renameInsideVerified(rootAbs, tmpAbs, destAbs) {
  if (!isInside(rootAbs, tmpAbs) || !isInside(rootAbs, destAbs)) {
    throw err('OUTSIDE_ROOT',
      `rename escapes the project root: ${displayPath(destAbs)}`);
  }
  const verify = () => {
    assertNoSymlinkChain(rootAbs, tmpAbs);
    assertNoSymlinkChain(rootAbs, destAbs);
  };
  verify();
  renameSyncWithRetry(tmpAbs, destAbs, 20, verify);
}

// Resolve a project-relative path to an absolute path that is verifiably
// contained: lexical containment plus real ancestors without links.
export function resolveInside(rootAbs, rel, label = 'path', options = null) {
  const canonical = toCanonicalRelative(rel, label);
  const abs = path.resolve(rootAbs, ...canonical.split('/'));
  if (!isInside(rootAbs, abs)) {
    throw err('OUTSIDE_ROOT', `${label} escapes the project root: ${rel}`);
  }
  const verifiedDirs = options !== null && options !== undefined
    && options.verifiedDirs instanceof Set ? options.verifiedDirs : null;
  const leafStats = options !== null && options !== undefined
    && options.leafStats instanceof Map ? options.leafStats : null;
  assertNoSymlinkChain(rootAbs, abs, verifiedDirs, leafStats);
  return abs;
}

// Upward project detection for the CLI default of --project: the first
// ancestor of startDir (itself included) holding a marker config file
// wins. Bounded by maxLevels ascents or the filesystem root; returns
// null when no marker exists. A found-but-unreadable or malformed
// config still counts as the marker — loadConfig reports the real
// problem instead of silently binding a higher ancestor.
export function detectProjectRoot(startDir, { maxLevels = 10 } = {}) {
  let dir = path.resolve(startDir ?? '.');
  for (let level = 0; level <= maxLevels; level += 1) {
    if (lstatOrNull(path.join(dir, '.scopegrain', 'config.json')) !== null) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

// ==== Global state home (task 293) ====
//
// SCOPEGRAIN_HOME names an optional machine-global state root (default
// ~/.local/share/scopegrain, or $XDG_DATA_HOME/scopegrain).
//
// Operational precedence (task 716 — the single declared rule, implemented
// by resolveOperationalState below): when SCOPEGRAIN_HOME is EXPLICITLY
// configured and this project is registered with a mirrored subtree, the
// operational state root is the global subtree (global-over-local). When
// there is no explicit home, no registration, no baseline or no mirror
// tree, resolution falls back to the local tree and the result DECLARES
// that fallback (reason field) — never silently. Without an explicit env
// var every consumer keeps resolving locally, byte-identical to the
// pre-716 behaviour. The global root carries a projects.json registry of
// known projects and an isolated per-project subtree (projects/<sha256>)
// that an explicit registration mirrors a COPY of the local state tree
// into — copy-and-keep: local bytes are never moved, rewritten or deleted
// by registration/mirroring. Sync updates are driven by a per-file
// sha256 baseline (mirror-baseline.json in the subtree, written under the
// same lock): a local-only change updates the mirror and refreshes the
// baseline, a local deletion deletes the mirror copy, and any global-side
// divergence from baseline is a declared conflict that aborts the whole
// plan with zero writes. Registry entries carry no authority over any
// workspace config (same posture as the user-config analytics registry).
// All registry/mirror writes run under the existing verified lock
// (projects.json.lock via locks.mjs): one writer per machine, no second
// locking system. The global root is the approved SECOND containment
// root: resolveInside applies unchanged with the global root as rootAbs.
const GLOBAL_REGISTRY_NAME = 'projects.json';
const GLOBAL_REGISTRY_MAX_BYTES = 1048576;
const GLOBAL_REGISTRY_MAX_PROJECTS = 1024;
const GLOBAL_REGISTRY_KEYS = ['schemaVersion', 'projects'];
const GLOBAL_PROJECT_KEYS = ['root', 'rel', 'registeredAt'];
const GLOBAL_BASELINE_NAME = 'mirror-baseline.json';
const GLOBAL_BASELINE_MAX_BYTES = 8 * 1024 * 1024;
const GLOBAL_BASELINE_MAX_FILES = 32768;
const GLOBAL_BASELINE_KEYS = ['schemaVersion', 'stateRel', 'syncedAt', 'files'];
const GLOBAL_HASH_RE = /^[0-9a-f]{64}$/;

// Precedence mirrors resolveUserConfigPath: explicit SCOPEGRAIN_HOME
// (''/'none' disables) > XDG_DATA_HOME > ~/.local/share. `explicit` is
// true only for the env branch: derived defaults never silently claim a
// global home, which is what keeps default behaviour byte-identical.
export function resolveGlobalStateRoot(env = process.env) {
  if (Object.prototype.hasOwnProperty.call(env, 'SCOPEGRAIN_HOME')) {
    const raw = String(env.SCOPEGRAIN_HOME ?? '').trim();
    if (raw === '' || raw.toLowerCase() === 'none') {
      return { path: null, source: 'disabled', explicit: false };
    }
    return { path: path.resolve(raw), source: 'env', explicit: true };
  }
  const xdg = env.XDG_DATA_HOME && String(env.XDG_DATA_HOME).trim();
  if (xdg) {
    return {
      path: path.join(path.resolve(xdg), 'scopegrain'),
      source: 'xdg-data', explicit: false,
    };
  }
  return {
    path: path.join(os.homedir(), '.local', 'share', 'scopegrain'),
    source: 'default', explicit: false,
  };
}

// Isolated subtree per project: deterministic from the portable key of
// the absolute root, so the same project (any casing) lands in the same
// subtree on every machine and no root bytes ever enter a stored path.
export function projectGlobalRel(projectRootAbs) {
  if (typeof projectRootAbs !== 'string' || !path.isAbsolute(projectRootAbs)) {
    throw err('INVALID_PATH',
      `project root must be an absolute path: ${projectRootAbs}`);
  }
  const hex = crypto.createHash('sha256')
    .update(portableKey(path.resolve(projectRootAbs)), 'utf8').digest('hex');
  return `projects/${hex}`;
}

// Second containment root resolution: same resolveInside discipline,
// global root as rootAbs. Purely lexical when the root does not exist
// yet (assertNoSymlinkChain tolerates missing segments).
export function resolveGlobalProjectState(globalRootAbs, projectRootAbs) {
  if (typeof globalRootAbs !== 'string' || !path.isAbsolute(globalRootAbs)) {
    throw err('INVALID_PATH',
      `global state root must be an absolute path: ${globalRootAbs}`);
  }
  return resolveInside(path.resolve(globalRootAbs),
    projectGlobalRel(projectRootAbs), 'global project state');
}

function globalRegistryAbs(rootAbs) {
  return path.join(rootAbs, GLOBAL_REGISTRY_NAME);
}

function isCanonicalGlobalTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function validateProjectsRegistry(value) {
  const code = 'GLOBAL_STATE_MALFORMED';
  const malformed = (msg) => err(code, `projects registry: ${msg}`);
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.getPrototypeOf(value) !== Object.prototype) {
    throw malformed('must be a plain object');
  }
  for (const key of Object.keys(value)) {
    if (!GLOBAL_REGISTRY_KEYS.includes(key)) {
      throw malformed(`unknown key '${key}'`);
    }
  }
  if (value.schemaVersion !== 1 || !Array.isArray(value.projects)
      || value.projects.length > GLOBAL_REGISTRY_MAX_PROJECTS) {
    throw malformed('has invalid fields');
  }
  const roots = new Set();
  for (const entry of value.projects) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)
        || Object.getPrototypeOf(entry) !== Object.prototype) {
      throw malformed('project entry must be a plain object');
    }
    for (const key of Object.keys(entry)) {
      if (!GLOBAL_PROJECT_KEYS.includes(key)) {
        throw malformed(`project entry contains unknown key '${key}'`);
      }
    }
    if (typeof entry.root !== 'string' || !path.isAbsolute(entry.root)
        || typeof entry.rel !== 'string'
        || entry.rel !== projectGlobalRel(entry.root)
        || !isCanonicalGlobalTime(entry.registeredAt)) {
      throw malformed('project entry has invalid fields');
    }
    const key = portableKey(entry.root);
    if (roots.has(key)) throw malformed(`duplicate project root '${entry.root}'`);
    roots.add(key);
  }
  return value;
}

// Absent registry reads as empty; a present-but-invalid one fails closed
// and is never repaired or overwritten silently.
export function readProjectsRegistry(globalRootAbs) {
  const abs = globalRegistryAbs(path.resolve(globalRootAbs));
  const st = lstatOrNull(abs);
  if (!st) return { schemaVersion: 1, projects: [] };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('GLOBAL_STATE_MALFORMED',
      `projects registry is not a regular file: ${displayPath(abs)}`);
  }
  const limited = readFileLimited(abs, GLOBAL_REGISTRY_MAX_BYTES);
  if (limited.exceeded) {
    throw err('GLOBAL_STATE_MALFORMED',
      `projects registry exceeds ${GLOBAL_REGISTRY_MAX_BYTES} bytes`);
  }
  const text = decodeUtf8Strict(limited.content, 'GLOBAL_STATE_MALFORMED',
    'projects registry');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw err('GLOBAL_STATE_MALFORMED', 'projects registry is not valid JSON');
  }
  return validateProjectsRegistry(value);
}

function ensureGlobalRoot(globalRootAbs) {
  const root = path.resolve(globalRootAbs);
  const st = lstatOrNull(root);
  if (st) {
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw err('GLOBAL_STATE_ROOT_INVALID',
        `global state root is not a real directory: ${displayPath(root)}`);
    }
    return root;
  }
  fs.mkdirSync(root, { recursive: true });
  const after = lstatOrNull(root);
  if (!after || after.isSymbolicLink() || !after.isDirectory()) {
    throw err('GLOBAL_STATE_ROOT_INVALID',
      `global state root is not a real directory: ${displayPath(root)}`);
  }
  return root;
}

function writeProjectsRegistry(rootAbs, registry) {
  const dest = globalRegistryAbs(rootAbs);
  const tmp = `${dest}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(registry, null, 2) + '\n',
      { flag: 'wx' });
    renameSyncWithRetry(tmp, dest);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
}

function upsertGlobalProjectLocked(rootAbs, projectRoot, rel, now) {
  const registry = readProjectsRegistry(rootAbs);
  const key = portableKey(projectRoot);
  const existing = registry.projects.find((p) => portableKey(p.root) === key);
  if (existing && existing.rel === rel) return existing;
  const entry = { root: projectRoot, rel, registeredAt: now };
  const projects = [...registry.projects.filter(
    (p) => portableKey(p.root) !== key), entry]
    .sort((a, b) => {
      const ka = portableKey(a.root);
      const kb = portableKey(b.root);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  writeProjectsRegistry(rootAbs, validateProjectsRegistry(
    { schemaVersion: 1, projects }));
  return entry;
}

function acquireGlobalRegistryLock(rootAbs) {
  return acquireVerifiedLock(
    path.join(rootAbs, `${GLOBAL_REGISTRY_NAME}.lock`),
    'GLOBAL_STATE_LOCKED',
    'global project registry is locked by another writer');
}

// Register a known project (idempotent: re-registering the same root is
// a no-op that returns the stored entry without rewriting the file).
export function registerGlobalProject(globalRootAbs, projectRootAbs,
    { now = new Date().toISOString() } = {}) {
  const root = ensureGlobalRoot(globalRootAbs);
  const projectRoot = resolveProjectRoot(projectRootAbs);
  const rel = projectGlobalRel(projectRoot);
  const lock = acquireGlobalRegistryLock(root);
  try {
    return upsertGlobalProjectLocked(root, projectRoot, rel, now);
  } finally {
    releaseVerifiedLock(lock);
  }
}

function collectMirrorFiles(dirAbs, out) {
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(dirAbs, entry.name);
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink()) continue;
    if (st.isDirectory()) collectMirrorFiles(abs, out);
    else if (st.isFile() && !entry.name.endsWith('.lock')) out.push(abs);
  }
}

function sha256HexOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// Map of inside-relative POSIX path -> sha256 for every regular file in a
// tree (symlinks and *.lock files excluded: locks are never mirrored).
// A missing tree hashes as empty; a present non-directory is malformed.
function hashMirrorTree(treeAbs, label) {
  const out = new Map();
  const st = lstatOrNull(treeAbs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('GLOBAL_STATE_MALFORMED',
      `${label} is not a real directory: ${displayPath(treeAbs)}`);
  }
  const files = [];
  collectMirrorFiles(treeAbs, files);
  for (const fileAbs of files) {
    const inside = path.relative(treeAbs, fileAbs).split(path.sep).join('/');
    out.set(inside, sha256HexOf(fs.readFileSync(fileAbs)));
  }
  return out;
}

function validateGlobalBaseline(value) {
  const malformed = (msg) => err('GLOBAL_STATE_MALFORMED',
    `mirror baseline: ${msg}`);
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || Object.getPrototypeOf(value) !== Object.prototype) {
    throw malformed('must be a plain object');
  }
  for (const key of Object.keys(value)) {
    if (!GLOBAL_BASELINE_KEYS.includes(key)) {
      throw malformed(`unknown key '${key}'`);
    }
  }
  if (value.schemaVersion !== 1
      || !isCanonicalGlobalTime(value.syncedAt)
      || value.files === null || typeof value.files !== 'object'
      || Array.isArray(value.files)
      || Object.getPrototypeOf(value.files) !== Object.prototype) {
    throw malformed('has invalid fields');
  }
  assertDestination(value.stateRel, 'paths.state');
  const names = Object.keys(value.files);
  if (names.length > GLOBAL_BASELINE_MAX_FILES) {
    throw malformed('exceeds the file entry bound');
  }
  for (const name of names) {
    let canonical;
    try {
      canonical = toCanonicalRelative(name, 'baseline file');
    } catch {
      throw malformed(`file key is not a canonical relative path: ${name}`);
    }
    if (canonical !== name || name.endsWith('.lock')
        || typeof value.files[name] !== 'string'
        || !GLOBAL_HASH_RE.test(value.files[name])) {
      throw malformed(`file entry is invalid: ${name}`);
    }
  }
  return value;
}

// The sync baseline lives at the subtree root, OUTSIDE the mirrored tree,
// so it can never collide with mirrored content. Absent reads as null
// (never synced); present-but-invalid fails closed like the registry.
function readGlobalBaseline(subtreeAbs) {
  const abs = path.join(subtreeAbs, GLOBAL_BASELINE_NAME);
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('GLOBAL_STATE_MALFORMED',
      `mirror baseline is not a regular file: ${displayPath(abs)}`);
  }
  const limited = readFileLimited(abs, GLOBAL_BASELINE_MAX_BYTES);
  if (limited.exceeded) {
    throw err('GLOBAL_STATE_MALFORMED',
      `mirror baseline exceeds ${GLOBAL_BASELINE_MAX_BYTES} bytes`);
  }
  const text = decodeUtf8Strict(limited.content, 'GLOBAL_STATE_MALFORMED',
    'mirror baseline');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw err('GLOBAL_STATE_MALFORMED', 'mirror baseline is not valid JSON');
  }
  return validateGlobalBaseline(value);
}

function writeGlobalBaseline(rootAbs, subtreeAbs, stateRel, syncedAt, files) {
  mkdirpVerified(rootAbs, subtreeAbs);
  const sorted = {};
  for (const name of Object.keys(files).sort()) sorted[name] = files[name];
  const dest = path.join(subtreeAbs, GLOBAL_BASELINE_NAME);
  const tmp = `${dest}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(
      { schemaVersion: 1, stateRel, syncedAt, files: sorted }, null, 2) + '\n',
    { flag: 'wx' });
    renameInsideVerified(rootAbs, tmp, dest);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
}

function baselineFilesEqual(a, b) {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every((k) => a[k] === b[k]);
}

function globalConflict(conflicts) {
  /** @type {any} */
  const e = err('GLOBAL_STATE_CONFLICT',
    `global mirror conflicts: ${conflicts.join(', ')}`);
  e.conflicts = [...conflicts];
  return e;
}

// Pure planning: hashes local, global and baseline, then classifies every
// path WITHOUT writing anything. Rule table per inside-relative path
// (L=local hash, G=global hash, B=baseline hash; absent = no entry):
//   no B: L-only -> copy; L+G equal -> adopt; L+G differ -> conflict;
//         G-only -> conflict (orphan global file)
//   B present, L absent: G==B or G absent -> delete; else conflict
//   B present, L present, G==B: L==B -> unchanged; else update
//   B present, L present, G!=B: L==G -> adopt (convergent); else conflict
// A baseline written for a different stateRel conflicts as a whole.
// Declared atomicity: callers abort on any conflict BEFORE applying, so a
// conflicted sync writes nothing at all (no partial mirror, no baseline
// refresh, no registry entry).
function computeMirrorPlan(rootAbs, projectRoot, stateRel) {
  const srcAbs = resolveInside(projectRoot, stateRel, 'paths.state');
  const subtreeAbs = resolveGlobalProjectState(rootAbs, projectRoot);
  const mirrorTreeAbs = path.join(subtreeAbs, ...stateRel.split('/'));
  const baseline = readGlobalBaseline(subtreeAbs);
  const plan = {
    copied: [], updated: [], deleted: [], adopted: [], unchanged: [],
    conflicts: [],
  };
  const local = hashMirrorTree(srcAbs, 'local state tree');
  const global = hashMirrorTree(mirrorTreeAbs, 'global mirror tree');
  let baseFiles = {};
  if (baseline) {
    if (baseline.stateRel !== stateRel) plan.conflicts.push(stateRel);
    else baseFiles = baseline.files;
  }
  if (plan.conflicts.length === 0) {
    const keys = [...new Set(
      [...local.keys(), ...global.keys(), ...Object.keys(baseFiles)])].sort();
    for (const inside of keys) {
      const pub = `${stateRel}/${inside}`;
      const L = local.get(inside);
      const G = global.get(inside);
      const B = baseFiles[inside];
      if (B === undefined) {
        if (L !== undefined && G === undefined) plan.copied.push(pub);
        else if (L !== undefined && G === L) plan.adopted.push(pub);
        else plan.conflicts.push(pub);
      } else if (L === undefined) {
        if (G === undefined || G === B) plan.deleted.push(pub);
        else plan.conflicts.push(pub);
      } else if (G === B) {
        if (L === B) plan.unchanged.push(pub);
        else plan.updated.push(pub);
      } else if (L === G) {
        plan.adopted.push(pub);
      } else {
        plan.conflicts.push(pub);
      }
    }
  }
  // Inside-relative lookup for the apply phase (pub paths re-derive it).
  return { plan, baseline, srcAbs, subtreeAbs, mirrorTreeAbs, local };
}

function putGlobalFile(rootAbs, destAbs, bytes) {
  mkdirpVerified(rootAbs, path.dirname(destAbs));
  if (!lstatOrNull(destAbs)) {
    writeFileExclusive(destAbs, bytes);
    return;
  }
  const tmp = `${destAbs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx' });
    renameInsideVerified(rootAbs, tmp, destAbs);
  } finally {
    try { if (lstatOrNull(tmp)) fs.unlinkSync(tmp); } catch { /* noop */ }
  }
}

function pruneMirrorEmptyDirs(mirrorTreeAbs, startDirAbs) {
  let dir = startDirAbs;
  while (dir !== mirrorTreeAbs && dir.startsWith(mirrorTreeAbs + path.sep)) {
    try {
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
}

// Apply a conflict-free plan. Snapshot semantics, declared: the baseline
// records the hash of the bytes actually read-and-copied at apply time.
// A local writer racing the sync therefore produces a baseline of the
// COPIED bytes; the next sync sees the newer local bytes as a local-side
// divergence from baseline and updates the mirror iff the global side is
// still at baseline — exactly the rule table above. Local files are only
// ever read here. The baseline file is rewritten only when the file map
// actually changes (an unchanged re-sync leaves its bytes identical).
function applyMirrorPlan(rootAbs, stateRel, computed, now) {
  const { plan, baseline, srcAbs, subtreeAbs, mirrorTreeAbs } = computed;
  const baseFiles = baseline && baseline.stateRel === stateRel
    ? baseline.files : {};
  const nextFiles = {};
  const insideOf = (pub) => pub.slice(stateRel.length + 1);
  for (const pub of plan.unchanged) nextFiles[insideOf(pub)] = baseFiles[insideOf(pub)];
  for (const pub of plan.adopted) {
    nextFiles[insideOf(pub)] = computed.local.get(insideOf(pub));
  }
  for (const pub of [...plan.copied, ...plan.updated]) {
    const inside = insideOf(pub);
    const srcFile = path.join(srcAbs, ...inside.split('/'));
    const destAbs = path.join(mirrorTreeAbs, ...inside.split('/'));
    const bytes = fs.readFileSync(srcFile);
    putGlobalFile(rootAbs, destAbs, bytes);
    nextFiles[inside] = sha256HexOf(bytes);
  }
  for (const pub of plan.deleted) {
    const inside = insideOf(pub);
    const destAbs = path.join(mirrorTreeAbs, ...inside.split('/'));
    if (lstatOrNull(destAbs)) fs.unlinkSync(destAbs);
    pruneMirrorEmptyDirs(mirrorTreeAbs, path.dirname(destAbs));
  }
  if (!baseline || baseline.stateRel !== stateRel
      || !baselineFilesEqual(nextFiles, baseFiles)) {
    writeGlobalBaseline(rootAbs, subtreeAbs, stateRel, now, nextFiles);
  }
  return {
    copied: [...plan.copied], updated: [...plan.updated],
    deleted: [...plan.deleted], adopted: [...plan.adopted],
    unchanged: [...plan.unchanged],
  };
}

// Read-only mirror plan (zero writes, no lock, no root creation): the
// preview surface for callers that must disclose the sync outcome before
// applying. The apply path recomputes the plan under the lock.
export function planGlobalMirror(globalRootAbs, projectRootAbs,
    { stateRel = '.scopegrain/state' } = {}) {
  const state = assertDestination(stateRel, 'paths.state');
  const root = path.resolve(globalRootAbs);
  const projectRoot = resolveProjectRoot(projectRootAbs);
  return computeMirrorPlan(root, projectRoot, state).plan;
}

// Register + mirror under one lock acquisition (single writer). The full
// plan is computed under the lock and any conflict aborts BEFORE the
// first write (registry included), then mirror applies and the registry
// entry is upserted last.
export function registerAndMirrorGlobalProject(globalRootAbs, projectRootAbs,
    { now = new Date().toISOString(), stateRel = '.scopegrain/state' } = {}) {
  const state = assertDestination(stateRel, 'paths.state');
  const root = ensureGlobalRoot(globalRootAbs);
  const projectRoot = resolveProjectRoot(projectRootAbs);
  const rel = projectGlobalRel(projectRoot);
  const lock = acquireGlobalRegistryLock(root);
  try {
    const computed = computeMirrorPlan(root, projectRoot, state);
    if (computed.plan.conflicts.length > 0) {
      throw globalConflict(computed.plan.conflicts);
    }
    const mirror = applyMirrorPlan(root, state, computed, now);
    const entry = upsertGlobalProjectLocked(root, projectRoot, rel, now);
    return { entry, mirror };
  } finally {
    releaseVerifiedLock(lock);
  }
}

// ==== Operational state-root resolution (task 716) ====
//
// The single precedence primitive every operational consumer should adopt
// instead of open-coding resolveInside(projectRoot, paths.state/...):
//
//   explicit SCOPEGRAIN_HOME + registered + baseline + mirror tree
//     -> the baseline arbitrates local-vs-global divergence per file
//        (L/G/B = local/global/baseline sha256, absent = no entry;
//        identical L and G always count as in-sync for that file):
//          neither side diverged          -> global,  reason 'in-sync'
//          only global diverged           -> global,  reason 'global-ahead'
//          only local diverged            -> LOCAL,   reason
//             'local-ahead-stale-mirror' (the mirror is stale; local wins
//             for reads AND writes until a copy-and-keep re-register
//             syncs it — local bytes are never rewritten by arbitration)
//          both sides diverged (the same       -> LOCAL for reads with
//             file differently, or disjoint    reason 'diverged-fallback-
//             files on each side)              local' and the per-file
//             lists in divergence (localDiverged / globalDiverged /
//             conflicts) declared; journal WRITES fail closed on this
//             reason (GLOBAL_STATE_DIVERGED in journal/index.mjs)
//             instead of silently picking a side. A mixed DISJOINT
//             divergence must never aggregate to either one-sided
//             verdict: serving the global root while local files also
//             diverged would hand callers a snapshot stitched from
//             two roots.
//   explicit home but not registered / no baseline / no mirror tree
//     -> LOCAL, reason declares which guard fired ('not-registered',
//        'no-mirror-baseline', 'no-mirror-tree').
//   malformed registry/baseline/tree under an explicit home
//     -> LOCAL, reason 'global-state-malformed' with errorCode (declared,
//        never repaired silently; journal writes fail closed too).
//   no explicit home (globalStateRoot null — the legacy context shape)
//     -> LOCAL, reason 'no-explicit-global', explicit false. This path
//        performs no registry/baseline/tree reads at all, which is what
//        keeps no-env behaviour byte-identical.
//
// The result is a frozen snapshot: {source, reason, explicit, registered,
// rootAbs, stateRel, stateAbs, localStateAbs, globalStateAbs, divergence:
// {status, localDiverged, globalDiverged, conflicts}} where every path in
// divergence lists is the public `<stateRel>/<inside>` form and rootAbs is
// the containment root to hand to resolveInside (the project root for
// local, the global subtree root for global — resolveInside then applies
// unchanged to `<stateRel>/...` rels under either root). Snapshot
// semantics: resolveContext captures one snapshot per context; callers
// that write (journal kernel, resolveWorkspaceState) recompute fresh so
// post-bind divergence is caught at write time. Cost note: a registered
// resolution hashes both trees (hashMirrorTree); unregistered/absent
// resolutions short-circuit before any hashing.
/**
 * @param {{projectRoot?: string, stateRel?: string, globalStateRoot?: string|null, globalProjectRel?: string|null}} [options]
 */
export function resolveOperationalState({
  projectRoot, stateRel = '.scopegrain/state',
  globalStateRoot = null, globalProjectRel = null,
} = {}) {
  const state = assertDestination(stateRel, 'paths.state');
  const localRootAbs = path.resolve(projectRoot);
  const localStateAbs = resolveInside(localRootAbs, state, 'paths.state');
  const emptyDivergence = (status) => Object.freeze({
    status, localDiverged: Object.freeze([]),
    globalDiverged: Object.freeze([]), conflicts: Object.freeze([]),
  });
  const localResult = (reason, extra = {}) => Object.freeze({
    source: 'local', reason, explicit: false, registered: false,
    rootAbs: localRootAbs, stateRel: state, stateAbs: localStateAbs,
    localStateAbs, globalStateAbs: null,
    divergence: emptyDivergence('not-applicable'), ...extra,
  });
  if (typeof globalStateRoot !== 'string' || globalStateRoot === '') {
    return localResult('no-explicit-global');
  }
  const globalRootAbs = path.resolve(globalStateRoot);
  let subtreeAbs;
  let globalStateAbs;
  try {
    // The deterministic subtree is authoritative: a caller-supplied
    // globalProjectRel that disagrees with projectGlobalRel(projectRoot)
    // is a stale/forged field — declared malformed below, never followed
    // to another project's subtree.
    if (typeof globalProjectRel === 'string' && globalProjectRel !== ''
        && globalProjectRel !== projectGlobalRel(localRootAbs)) {
      throw err('GLOBAL_STATE_MALFORMED',
        'global project rel does not match the deterministic subtree '
        + `for this project root: ${globalProjectRel}`);
    }
    subtreeAbs = resolveGlobalProjectState(globalRootAbs, localRootAbs);
    globalStateAbs = resolveInside(subtreeAbs, state, 'paths.state');
  } catch (e) {
    return localResult('global-state-malformed', {
      explicit: true, errorCode: e.code ?? 'GLOBAL_STATE_MALFORMED',
      globalStateAbs: null,
    });
  }
  let registered = false;
  let baseline = null;
  try {
    const registry = readProjectsRegistry(globalRootAbs);
    registered = registry.projects.some(
      (p) => portableKey(p.root) === portableKey(localRootAbs));
    if (!registered) {
      return localResult('not-registered', {
        explicit: true, globalStateAbs,
      });
    }
    baseline = readGlobalBaseline(subtreeAbs);
  } catch (e) {
    return localResult('global-state-malformed', {
      explicit: true, registered: true, errorCode: e.code ?? 'GLOBAL_STATE_MALFORMED',
      globalStateAbs,
      divergence: emptyDivergence('malformed'),
    });
  }
  if (!baseline) {
    return localResult('no-mirror-baseline', {
      explicit: true, registered: true, globalStateAbs,
    });
  }
  if (baseline.stateRel !== state) {
    return localResult('diverged-fallback-local', {
      explicit: true, registered: true, globalStateAbs,
      divergence: Object.freeze({
        status: 'state-rel-mismatch',
        localDiverged: Object.freeze([]), globalDiverged: Object.freeze([]),
        conflicts: Object.freeze([state]),
      }),
    });
  }
  if (!lstatOrNull(globalStateAbs)) {
    return localResult('no-mirror-tree', {
      explicit: true, registered: true, globalStateAbs,
      divergence: emptyDivergence('no-mirror-tree'),
    });
  }
  let localHashes;
  let globalHashes;
  try {
    localHashes = hashMirrorTree(localStateAbs, 'local state tree');
    globalHashes = hashMirrorTree(globalStateAbs, 'global mirror tree');
  } catch (e) {
    return localResult('global-state-malformed', {
      explicit: true, registered: true, errorCode: e.code ?? 'GLOBAL_STATE_MALFORMED',
      globalStateAbs, divergence: emptyDivergence('malformed'),
    });
  }
  const localDiverged = [];
  const globalDiverged = [];
  const conflicts = [];
  const insideKeys = [...new Set([
    ...localHashes.keys(), ...globalHashes.keys(),
    ...Object.keys(baseline.files),
  ])].sort();
  for (const inside of insideKeys) {
    const pub = `${state}/${inside}`;
    const L = localHashes.get(inside);
    const G = globalHashes.get(inside);
    const B = baseline.files[inside];
    if (L === G) continue; // in-sync (incl. convergent both-diverged)
    const localDiv = L !== B;
    const globalDiv = G !== B;
    if (localDiv && globalDiv) conflicts.push(pub);
    else if (localDiv) localDiverged.push(pub);
    else if (globalDiv) globalDiverged.push(pub);
  }
  // Both-sides divergence is fail-closed even when the diverged files
  // are DISJOINT (no per-file conflict): aggregating to local-ahead or
  // global-ahead would serve a snapshot mixing both roots.
  const mixedDivergence = localDiverged.length > 0
    && globalDiverged.length > 0;
  const status = conflicts.length > 0 || mixedDivergence ? 'diverged'
    : localDiverged.length > 0 ? 'local-ahead'
      : globalDiverged.length > 0 ? 'global-ahead' : 'in-sync';
  const divergence = Object.freeze({
    status,
    localDiverged: Object.freeze(localDiverged),
    globalDiverged: Object.freeze(globalDiverged),
    conflicts: Object.freeze(conflicts),
  });
  if (conflicts.length > 0 || mixedDivergence) {
    return localResult('diverged-fallback-local', {
      explicit: true, registered: true, globalStateAbs, divergence,
    });
  }
  if (localDiverged.length > 0) {
    return localResult('local-ahead-stale-mirror', {
      explicit: true, registered: true, globalStateAbs, divergence,
    });
  }
  return Object.freeze({
    source: 'global',
    reason: globalDiverged.length > 0 ? 'global-ahead' : 'in-sync',
    explicit: true, registered: true,
    rootAbs: subtreeAbs, stateRel: state, stateAbs: globalStateAbs,
    localStateAbs, globalStateAbs, divergence,
  });
}

// Divergence-only view of the same arbitration, for consumers that only
// need the baseline verdict (doctor-style reporting, previews).
export function assessMirrorDivergence(globalRootAbs, projectRootAbs,
    stateRel = '.scopegrain/state') {
  const op = resolveOperationalState({
    projectRoot: projectRootAbs, stateRel, globalStateRoot: globalRootAbs,
  });
  return Object.freeze({
    source: op.source, reason: op.reason, status: op.divergence.status,
    localDiverged: op.divergence.localDiverged,
    globalDiverged: op.divergence.globalDiverged,
    conflicts: op.divergence.conflicts,
  });
}

// ==== Context-shaped operational adoption (task 723) ====
//
// Shared adoption for the ctx-shaped consumers migrated in 723
// (gate-decisions, budgets, migrations, approval actor sessions, the CLI
// creation seam): the same arbitration resolveOperationalState applies
// for bound workspaces (journal kernel 716, checkpoints 718), for callers
// that hold a resolveContext ctx instead of a bound workspace. Fresh
// arbitration wins whenever the ctx carries explicit global fields (the
// resolveContext shape, or hand-built ctxs threading globalStateRoot /
// globalProjectRel like bindWorkspace does) so divergence appearing after
// context resolution is caught at use time; a frozen operationalState
// snapshot is the fallback for hand-built ctxs that carry only the
// snapshot; neither present resolves locally ('no-explicit-global') with
// zero registry/baseline reads — byte-identical to the pre-723 behaviour.
export function resolveOperationalForContext(ctx) {
  const stateRel = typeof ctx?.config?.paths?.state === 'string'
    ? ctx.config.paths.state : '.scopegrain/state';
  if (typeof ctx?.globalStateRoot === 'string'
      && ctx.globalStateRoot !== '') {
    return resolveOperationalState({
      projectRoot: ctx.projectRoot, stateRel,
      globalStateRoot: ctx.globalStateRoot,
      globalProjectRel: typeof ctx.globalProjectRel === 'string'
        ? ctx.globalProjectRel : null,
    });
  }
  const snap = ctx?.operationalState;
  if (snap !== null && typeof snap === 'object'
      && typeof snap.rootAbs === 'string'
      && (snap.stateRel === undefined || snap.stateRel === stateRel)) {
    return snap;
  }
  return resolveOperationalState({
    projectRoot: ctx.projectRoot, stateRel,
    globalStateRoot: null, globalProjectRel: null,
  });
}

// Write guard mirroring the journal kernel's assertOperationalWritable
// (716) and the checkpoint guard (718), shared by the 723 writers that
// persist under paths.state outside the journal: reads keep the declared
// local fallback under diverged/malformed arbitration, but a WRITE must
// never silently pick a side. Accepts either an operational snapshot
// ({reason, divergence, source}) or a resolveWorkspaceState projection
// ({operationalReason, divergence, operationalSource}). `surface` names
// the writer in the typed message ('gate-decision log', ...).
export function assertOperationalWritable(op, surface) {
  const reason = op?.reason ?? op?.operationalReason;
  const divergence = op?.divergence;
  if (reason === 'diverged-fallback-local') {
    const conflicts = divergence?.conflicts ?? [];
    // A mixed disjoint divergence has no per-file conflicts; name the
    // diverged files on both sides instead of the bare stateRel.
    const named = conflicts.length > 0 ? conflicts
      : [...(divergence?.localDiverged ?? []),
        ...(divergence?.globalDiverged ?? [])];
    throw err('GLOBAL_STATE_DIVERGED',
      'local and global operational state have diverged from the mirror '
      + `baseline (${named.join(', ') || 'stateRel'}); ${surface} writes `
      + 'are suspended until the divergence is reconciled (reads still '
      + 'resolve locally, declared in the context operationalState)');
  }
  if (reason === 'global-state-malformed') {
    throw err('GLOBAL_STATE_MALFORMED',
      'global operational state is malformed '
      + `(${op?.source ?? op?.operationalSource ?? 'unknown'}); ${surface} `
      + 'writes are suspended until the global home registry/baseline '
      + 'is repaired');
  }
  return op;
}

// The explicitly chosen project root must exist and be a real directory.
export function resolveProjectRoot(input) {
  if (typeof input !== 'string' || input.length === 0) {
    throw err('INVALID_PROJECT', 'a project root path is required');
  }
  const abs = path.resolve(input);
  const st = lstatOrNull(abs);
  if (!st) throw err('PROJECT_NOT_FOUND', `project root does not exist: ${abs}`);
  if (st.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED', `project root may not be a symlink/junction: ${abs}`);
  }
  if (!st.isDirectory()) {
    throw err('PROJECT_NOT_DIR', `project root is not a directory: ${abs}`);
  }
  return fs.realpathSync(abs);
}
