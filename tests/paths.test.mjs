// SPDX-License-Identifier: Apache-2.0
// Path safety cases (implementation contract case 6 plus Windows aliases).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
  assertDestination, assertDistinctPaths, assertNoSymlinkChain,
  detectProjectRoot, isSameOrAncestor, mkdirpVerified, overlappingPathIndices,
  portableKey, renameInsideVerified, resolveInside, resolveProjectRoot,
  toCanonicalRelative,
} from '../src/core/paths.mjs';
import { mkdirpSync } from '../src/core/fsx.mjs';
import { cleanup, makeTempDir, trySymlink, writeFile } from './helpers.mjs';

const REJECTED = [
  '../escape', '..', './x', 'x/./y', '/abs/posix', 'C:/win', 'c:\\win',
  '\\\\server\\share', 'a:b', 'x:y/z', '', 'a//b', 'a/', '/',
  '.git', '.git/config', '.GIT/x', 'Node_Modules/pkg', 'LEGACY/old',
  '.opencode/x', 'node_modules/pkg', 'legacy/x',
  'a<b', 'a>b', 'a|b', 'a?b', 'a*b', 'a"b',
  'trail /x', 'trail./x', 'NUL', 'NUL.txt', 'con/x', 'COM1', 'lpt9.md',
  'aux/file',
];

test('unsafe, reserved and Windows-hostile paths are rejected', () => {
  for (const p of REJECTED) {
    assert.throws(() => assertDestination(p), (e) =>
      e.code === 'INVALID_PATH' || e.code === 'RESERVED_PATH',
    `expected rejection for ${JSON.stringify(p)}`);
  }
});

test('canonical relative paths accepted; Unicode and backslashes kept', () => {
  assert.equal(assertDestination('docs/agent/plans'), 'docs/agent/plans');
  assert.equal(assertDestination('docs\\agent\\plans'), 'docs/agent/plans');
  assert.equal(assertDestination('.scopegrain/memory'), '.scopegrain/memory');
  assert.equal(assertDestination('docs/españa/planes'), 'docs/españa/planes');
  assert.equal(assertDestination('日本語/ファイル'), '日本語/ファイル');
});

test('overlappingPathIndices matches pairwise same-or-ancestor semantics', () => {
  const rels = [
    'a', 'a/b', 'A/B/c', 'a/bb', 'ab', 'z', 'z/y', 'a\\b\\c',
    'docs/plan.md', 'docs/plan.md/child',
  ];
  const expected = new Set();
  for (let i = 0; i < rels.length; i++) {
    for (let j = i + 1; j < rels.length; j++) {
      if (isSameOrAncestor(rels[i], rels[j])
          || isSameOrAncestor(rels[j], rels[i])) {
        expected.add(i);
        expected.add(j);
      }
    }
  }
  assert.deepEqual([...overlappingPathIndices(rels)].sort((x, y) => x - y),
    [...expected].sort((x, y) => x - y));
  assert.deepEqual([...overlappingPathIndices(['x/y', 'x/z'])], []);
  assert.deepEqual([...overlappingPathIndices(['x', 'x', 'x/y'])].sort(),
    [0, 1, 2]);
});

test('overlap detection is case-insensitive on all platforms', () => {
  assert.throws(
    () => assertDistinctPaths([['a', 'Docs/Tasks'], ['b', 'docs/tasks/x']]),
    (e) => e.code === 'PATH_OVERLAP');
  assert.throws(
    () => assertDistinctPaths([['a', 'X/Y'], ['b', 'x/y']]),
    (e) => e.code === 'PATH_OVERLAP');
  assertDistinctPaths([['a', 'x'], ['b', 'y']]);
});

test('isSameOrAncestor uses the portable comparison key', () => {
  assert.ok(isSameOrAncestor('A', 'a/b'));
  assert.ok(!isSameOrAncestor('a', 'ab'));
});

test('resolveInside enforces real containment and real ancestors', () => {
  const dir = makeTempDir('root');
  try {
    const root = resolveProjectRoot(dir);
    assert.equal(
      resolveInside(root, 'docs/x'), path.join(root, 'docs', 'x'));
    assert.throws(() => resolveInside(root, '../x'),
      (e) => e.code === 'INVALID_PATH' || e.code === 'OUTSIDE_ROOT');
    // A pre-existing regular FILE as ancestor is rejected.
    writeFile(dir, 'blocked', 'x');
    assert.throws(() => resolveInside(root, 'blocked/inner.txt'),
      (e) => e.code === 'FILE_ANCESTOR');
  } finally { cleanup(dir); }
});

test('symlink ancestors are rejected', (t) => {
  const dir = makeTempDir('root-link');
  try {
    const root = resolveProjectRoot(dir);
    writeFile(dir, 'real/inner.txt', 'x');
    const linked = path.join(dir, 'linked');
    let made = false;
    try {
      fs.symlinkSync(path.join(dir, 'real'), linked, 'junction');
      made = true;
    } catch (e) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
        t.skip(`symlink creation unavailable: ${e.code}`);
        return;
      }
      throw e;
    }
    if (made) {
      assert.throws(() => resolveInside(root, 'linked/inner.txt'),
        (e) => e.code === 'SYMLINK_REJECTED');
      assert.throws(
        () => assertNoSymlinkChain(root, path.join(linked, 'inner.txt')),
        (e) => e.code === 'SYMLINK_REJECTED');
    }
  } finally { cleanup(dir); }
});

// SEC-03 TOCTOU: a junction planted between a caller's containment check
// and directory creation must be refused BEFORE mkdir follows it outside
// the root — the sentinel outside the tree stays byte-identical and no
// directory is created through the link.
test('mkdirpVerified blocks a junction planted before creation', (t) => {
  const dir = makeTempDir('root-toctou');
  const sentinel = makeTempDir('sentinel-toctou');
  try {
    const root = resolveProjectRoot(dir);
    writeFile(sentinel, 'marker.txt', 'sentinel');
    const linked = path.join(dir, 'linked');
    let made = false;
    try {
      fs.symlinkSync(sentinel, linked, 'junction');
      made = true;
    } catch (e) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
        t.skip(`junction creation unavailable: ${e.code}`);
        return;
      }
      throw e;
    }
    if (made) {
      assert.throws(() => mkdirpVerified(root, path.join(root, 'linked', 'sub')),
        (e) => e.code === 'SYMLINK_REJECTED');
      assert.equal(fs.existsSync(path.join(sentinel, 'sub')), false);
      assert.equal(fs.readFileSync(path.join(sentinel, 'marker.txt'), 'utf8'),
        'sentinel');
    }
  } finally { cleanup(dir); cleanup(sentinel); }
});

test('mkdirpSync blocks a planted junction segment before creating', (t) => {
  const dir = makeTempDir('mkdirp-toctou');
  const sentinel = makeTempDir('sentinel-mkdirp');
  try {
    writeFile(sentinel, 'marker.txt', 'sentinel');
    fs.mkdirSync(path.join(dir, 'real'));
    const linked = path.join(dir, 'real', 'link');
    let made = false;
    try {
      fs.symlinkSync(sentinel, linked, 'junction');
      made = true;
    } catch (e) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
        t.skip(`junction creation unavailable: ${e.code}`);
        return;
      }
      throw e;
    }
    if (made) {
      assert.throws(() => mkdirpSync(path.join(dir, 'real', 'link', 'sub')),
        (e) => e.code === 'SYMLINK_REJECTED');
      assert.equal(fs.existsSync(path.join(sentinel, 'sub')), false);
      assert.equal(fs.readFileSync(path.join(sentinel, 'marker.txt'), 'utf8'),
        'sentinel');
    }
  } finally { cleanup(dir); cleanup(sentinel); }
});

// SEC-03 pre-rename: a junction in the destination chain planted after
// the caller's check must block publication before the rename runs.
test('renameInsideVerified refuses to publish through a planted junction', (t) => {
  const dir = makeTempDir('root-rename');
  const sentinel = makeTempDir('sentinel-rename');
  try {
    const root = resolveProjectRoot(dir);
    writeFile(sentinel, 'marker.txt', 'sentinel');
    const linked = path.join(dir, 'linked');
    let made = false;
    try {
      fs.symlinkSync(sentinel, linked, 'junction');
      made = true;
    } catch (e) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
        t.skip(`junction creation unavailable: ${e.code}`);
        return;
      }
      throw e;
    }
    if (made) {
      const tmp = path.join(root, 'stage.tmp');
      fs.writeFileSync(tmp, 'payload');
      assert.throws(
        () => renameInsideVerified(root, tmp, path.join(root, 'linked', 'file.json')),
        (e) => e.code === 'SYMLINK_REJECTED');
      assert.equal(fs.existsSync(path.join(sentinel, 'file.json')), false);
      assert.equal(fs.readFileSync(path.join(sentinel, 'marker.txt'), 'utf8'),
        'sentinel');
      assert.equal(fs.readFileSync(tmp, 'utf8'), 'payload');
    }
  } finally { cleanup(dir); cleanup(sentinel); }
});

test('renameInsideVerified publishes inside the root normally', () => {
  const dir = makeTempDir('root-rename-ok');
  try {
    const root = resolveProjectRoot(dir);
    const tmp = path.join(root, 'stage.tmp');
    const dest = path.join(root, 'docs', 'file.json');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(tmp, 'payload');
    renameInsideVerified(root, tmp, dest);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'payload');
    assert.equal(fs.existsSync(tmp), false);
  } finally { cleanup(dir); }
});

test('project root must exist and be a real directory', () => {
  const dir = makeTempDir('root-ok');
  try {
    assert.equal(resolveProjectRoot(dir), path.resolve(dir));
    assert.throws(() => resolveProjectRoot(path.join(dir, 'missing')),
      (e) => e.code === 'PROJECT_NOT_FOUND');
    const file = writeFile(dir, 'file.txt', 'x');
    assert.throws(() => resolveProjectRoot(file),
      (e) => e.code === 'PROJECT_NOT_DIR' || e.code === 'SYMLINK_REJECTED');
  } finally { cleanup(dir); }
});

test('detectProjectRoot ascends to the nearest .scopegrain/config.json marker', () => {
  const dir = makeTempDir('detect');
  try {
    const marker = path.join(dir, '.scopegrain', 'config.json');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, '{malformed'); // still counts: loadConfig owns the error
    const nested = path.join(dir, 'a', 'b', 'c');
    fs.mkdirSync(nested, { recursive: true });
    assert.equal(detectProjectRoot(nested), path.resolve(dir));
    assert.equal(detectProjectRoot(dir), path.resolve(dir));
    // The start dir itself is checked: a marker one level below the start
    // is not an ancestor marker. os tmp sits outside any project tree.
    const orphan = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-detect-orphan-'));
    try {
      fs.mkdirSync(path.join(orphan, 'child', '.scopegrain'), { recursive: true });
      assert.equal(detectProjectRoot(orphan), null);
    } finally { cleanup(orphan); }
    // maxLevels bounds the ascent: a marker 2 levels up is missed with 1.
    const deep = path.join(dir, 'a', 'b');
    assert.equal(detectProjectRoot(deep, { maxLevels: 1 }), null);
    assert.equal(detectProjectRoot(deep, { maxLevels: 2 }), path.resolve(dir));
  } finally { cleanup(dir); }
});

test('toCanonicalRelative rejects non-strings and control characters', () => {
  assert.throws(() => toCanonicalRelative(42), (e) => e.code === 'INVALID_PATH');
  assert.throws(
    () => toCanonicalRelative(['a', 'b'].join(String.fromCharCode(0))),
    (e) => e.code === 'INVALID_PATH');
  assert.throws(() => toCanonicalRelative(['a','b'].join(String.fromCharCode(31))), (e) => e.code === 'INVALID_PATH');
});

// 282 (F20): single declared canonicalization. Stored paths stay strict
// (toCanonicalRelative rejects ':'/forbidden chars/device names on every
// platform — maintained conservative posture, see paths.mjs header), but
// the comparison key must not let two surfaces compare the same path
// differently: portableKey normalizes separators, resolves '.'/'..'
// lexically and lowercases, for relative, absolute, drive and UNC inputs.
test('portableKey is the single comparison canonicalization', () => {
  assert.equal(portableKey('Docs\\Tasks\\A.TXT'),
    portableKey('docs/tasks/a.txt'));
  assert.equal(portableKey('a/b/../c'), portableKey('a/c'));
  assert.equal(portableKey('a/./b'), 'a/b');
  assert.equal(portableKey('a//b'), 'a/b');
  assert.equal(portableKey('a/b/'), 'a/b');
  // Spaces inside segments are preserved, never a separator.
  assert.equal(portableKey('My Docs\\Sub Dir\\A B.txt'),
    'my docs/sub dir/a b.txt');
  // Absolute / drive / UNC comparison keys (workspaces sameRoot consumer).
  assert.equal(portableKey('C:\\Users\\Eros\\Proj'),
    portableKey('c:/users/eros/proj'));
  assert.equal(portableKey('\\\\server\\share\\File.txt'),
    '//server/share/file.txt');
  assert.equal(portableKey('C:relative\\x'), 'c:relative/x');
  // Leading '..' of a relative path is preserved; at a root it is dropped.
  assert.equal(portableKey('../a'), '../a');
  assert.equal(portableKey('a/../../b'), '../b');
  assert.equal(portableKey('/a/../b'), '/b');
  assert.equal(portableKey('C:/a/../../b'), 'c:/b');
  // A '..' escape must not read as inside its lexical prefix.
  assert.equal(portableKey('.scopegrain/../secret.txt'), 'secret.txt');
  assert.ok(!portableKey('.scopegrain/../secret.txt')
    .startsWith(`${portableKey('.scopegrain')}/`));
  // Already-canonical stored paths are untouched (idempotent).
  assert.equal(portableKey('docs/españa/planes'), 'docs/españa/planes');
  assert.equal(portableKey(''), '');
});

test('282 F20 posture maintained: POSIX-only names stay rejected', () => {
  for (const p of ['a:b.txt', 'x:y/z', 'a?b', 'a*b', 'a<b', 'a>b', 'a|b',
    'a"b', 'NUL.txt', 'dir/CON/child']) {
    assert.throws(() => toCanonicalRelative(p),
      (e) => e.code === 'INVALID_PATH',
      `expected rejection for ${JSON.stringify(p)}`);
  }
});

test('isSameOrAncestor caseSensitive: src does not authorize SRC', () => {
  assert.equal(isSameOrAncestor('src/app', 'src/app/child'), true);
  assert.equal(isSameOrAncestor('src/app', 'src/app2'), false);
  assert.equal(isSameOrAncestor('src/app', 'SRC/app',
    { caseSensitive: true }), false);
  assert.equal(isSameOrAncestor('src/app', 'SRC/app'), true); // default
  assert.equal(isSameOrAncestor('src/app', 'src/app/child',
    { caseSensitive: true }), true);
});
