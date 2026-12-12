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
import { err } from './errors.mjs';
import { displayPath, lstatOrNull, renameSyncWithRetry } from './fsx.mjs';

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

// Relative destination validation including reserved prefixes (compared
// case-insensitively). Used for config, the seven artifact paths and scope.
export function assertDestination(input, label = 'destination') {
  const rel = toCanonicalRelative(input, label);
  const first = portableKey(rel.split('/')[0]);
  if (RESERVED_PREFIXES.has(first)) {
    throw err('RESERVED_PATH', `${label} may not target reserved prefix '${first}': ${input}`);
  }
  return rel;
}

// Case-insensitive ancestor relation on canonical POSIX relative paths.
// {caseSensitive:true} compares exact spelling — required for scope
// authorization where src must not authorize SRC on case-distinguishing
// filesystems. Default stays false for existing config-path consumers.
export function isSameOrAncestor(ancestor, child,
    { caseSensitive = false } = {}) {
  if (caseSensitive) {
    const a = assertDestination(ancestor, 'ancestor');
    const c = assertDestination(child, 'child');
    return c === a || c.startsWith(a + '/');
  }
  // Canonicalize both sides before comparing: a direct call with
  // non-canonical input ('a\b' vs 'a/b/c') must not silently miss the
  // ancestor relation. Already-canonical inputs pass through unchanged.
  const a = portableKey(toCanonicalRelative(ancestor, 'ancestor'));
  const c = portableKey(toCanonicalRelative(child, 'child'));
  return c === a || c.startsWith(a + '/');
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
export function assertNoSymlinkChain(rootAbs, absPath) {
  const root = lstatOrNull(rootAbs);
  if (root?.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED',
      `approved root was replaced with a symlink/junction: ${displayPath(rootAbs)}`);
  }
  if (root && !root.isDirectory()) {
    throw err('FILE_ANCESTOR',
      `approved root is not a directory: ${displayPath(rootAbs)}`);
  }
  const rel = path.relative(rootAbs, absPath);
  if (rel === '') return;
  const segments = rel.split(path.sep);
  let current = rootAbs;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    const st = lstatOrNull(current);
    if (!st) break; // deeper segments cannot exist either
    if (st.isSymbolicLink()) {
      throw err('SYMLINK_REJECTED',
        `refusing path through symlink/junction ancestor: ${displayPath(current)}`);
    }
    if (i < segments.length - 1 && !st.isDirectory()) {
      throw err('FILE_ANCESTOR',
        `path crosses a non-directory ancestor: ${displayPath(current)}`);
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
export function resolveInside(rootAbs, rel, label = 'path') {
  const canonical = toCanonicalRelative(rel, label);
  const abs = path.resolve(rootAbs, ...canonical.split('/'));
  if (!isInside(rootAbs, abs)) {
    throw err('OUTSIDE_ROOT', `${label} escapes the project root: ${rel}`);
  }
  assertNoSymlinkChain(rootAbs, abs);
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
