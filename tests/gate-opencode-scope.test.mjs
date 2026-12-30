// SPDX-License-Identifier: Apache-2.0
// Bounded `.opencode/**` editing through the task gate: a task that
// explicitly declares `.opencode` (or a subtree) in its scope authorizes
// edits under that root, while every other reserved prefix, uncovered
// path, missing active task and general (non-gate) destination check
// remains fail-closed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import {
  assertDestination, isSameOrAncestor, resolveInside,
} from '../src/core/paths.mjs';
import { readGateDecisions } from '../src/core/gate-decisions.mjs';
import { cleanup, fakeIO, trySymlink } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function actTask(ctx, scope) {
  const task = createTask(ctx, {
    title: 'gate opencode scope', contract: 'C', authorContext: 'a', scope,
  });
  transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  return task;
}

test('task scope .opencode authorizes edits under .opencode/**', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['.opencode']);
    const abs = path.join(dir, '.opencode', 'plugins', 'x.js');
    let io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', abs], io), 0);
    let out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.check.pathCheck.inScope, true);
    assert.equal(out.check.pathCheck.path, '.opencode/plugins/x.js');

    // Project-relative form resolves against the root the same way.
    io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', '.opencode/plugins/x.js'], io), 0);
    out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.check.pathCheck.path, '.opencode/plugins/x.js');
  } finally { cleanup(dir); }
});

test('scope .opencode/plugins authorizes only its own subtree', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['.opencode/plugins']);
    for (const rel of ['.opencode/plugins/x.js', '.opencode/plugins/sub/y.js']) {
      const io = fakeIO();
      assert.equal(await run(
        ['task', 'gate', '--project', dir, task.id, 'edit',
          '--path', path.join(dir, ...rel.split('/'))], io), 0, rel);
      assert.equal(lastJson(io).decision, 'allow', rel);
    }
    for (const rel of [
      '.opencode/other/x.js',
      '.opencode/skills/x.js',
      '.opencode',
    ]) {
      const io = fakeIO();
      assert.equal(await run(
        ['task', 'gate', '--project', dir, task.id, 'edit',
          '--path', path.join(dir, ...rel.split('/'))], io), 2, rel);
      const out = lastJson(io);
      assert.equal(out.decision, 'deny', rel);
      assert.equal(out.check.pathCheck.inScope, false, rel);
      assert.match(out.check.pathCheck.reason, /scope/, rel);
    }
  } finally { cleanup(dir); }
});

test('scope src does not authorize .opencode edits', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, '.opencode', 'plugins', 'x.js')], io), 2);
    const out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.check.pathCheck.inScope, false);
    assert.match(out.check.pathCheck.reason, /outside the task's declared scope/);
  } finally { cleanup(dir); }
});

test('empty scope denies .opencode edits', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, []);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, '.opencode', 'plugins', 'x.js')], io), 2);
    const out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.check.pathCheck.inScope, false);
    assert.match(out.check.pathCheck.reason, /no writable scope/);
  } finally { cleanup(dir); }
});

test('no active task denies .opencode edits', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // A stored task with the right scope is not enough: `-` requires the
    // active-task pointer/env, and its absence fails closed.
    actTask(ctx, ['.opencode']);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, '-', 'edit',
        '--path', path.join(dir, '.opencode', 'plugins', 'x.js')], io), 2);
    const read = readGateDecisions(ctx, { tail: 1 });
    assert.equal(read.entries.length, 1);
    const [entry] = read.entries;
    assert.equal(entry.decision, 'error');
    assert.match(entry.error.message, /no active task/);
  } finally { cleanup(dir); }
});

test('other reserved prefixes remain denied in scope and gate', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const scope of ['.git', '.git/config', 'node_modules',
      'node_modules/pkg', 'legacy', 'legacy/old']) {
      assert.throws(() => createTask(ctx, {
        title: 'reserved scope', contract: 'C', authorContext: 'a',
        scope: [scope],
      }), (e) => e.code === 'RESERVED_PATH', scope);
    }
    const task = actTask(ctx, ['.opencode']);
    for (const rel of ['.git/config', 'node_modules/pkg/index.js',
      'legacy/old.txt']) {
      const io = fakeIO();
      assert.equal(await run(
        ['task', 'gate', '--project', dir, task.id, 'edit',
          '--path', path.join(dir, ...rel.split('/'))], io), 2, rel);
      const out = lastJson(io);
      assert.equal(out.decision, 'deny', rel);
      assert.equal(out.check.pathCheck.inScope, false, rel);
    }
  } finally { cleanup(dir); }
});

test('traversal, absolute and UNC paths stay denied under .opencode scope', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['.opencode/plugins']);
    const escapes = [
      '.opencode/plugins/../x.js',
      path.join(dir, '.opencode', 'plugins', '..', 'x.js'),
      path.join(dir, '.opencode', 'plugins', '..', '..', 'src', 'a.txt'),
      path.join(path.parse(dir).root, 'outside.txt'),
      '\\\\server\\share\\x',
    ];
    for (const p of escapes) {
      const io = fakeIO();
      assert.equal(await run(
        ['task', 'gate', '--project', dir, task.id, 'edit',
          '--path', p], io), 2, p);
      const out = lastJson(io);
      assert.equal(out.decision, 'deny', p);
      assert.equal(out.check.pathCheck.inScope, false, p);
    }
  } finally { cleanup(dir); }
});

test('symlink/junction through .opencode is denied', async (t) => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const sentinel = path.join(dir, '..', `sentinel-opencode-${process.pid}`);
  fs.mkdirSync(sentinel, { recursive: true });
  try {
    const task = actTask(ctx, ['.opencode']);
    const link = path.join(dir, '.opencode');
    if (fs.existsSync(link)) {
      t.skip('fixture already has .opencode directory');
      return;
    }
    if (!trySymlink(sentinel, link, 'junction')) {
      t.skip('junction creation unavailable');
      return;
    }
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, '.opencode', 'plugins', 'x.js')], io), 2);
    const out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.check.pathCheck.inScope, false);
    assert.match(out.check.pathCheck.reason, /symlink|junction/i);
  } finally {
    cleanup(sentinel);
    cleanup(dir);
  }
});

test('general destinations still reject .opencode without gate opt-in', () => {
  for (const p of [
    '.opencode', '.opencode/plugins/x.js', '.opencode/opencode.json',
    '.OPENCODE/plugins/x.js', '.git/config', 'node_modules/pkg/index.js',
    'legacy/old.txt',
  ]) {
    assert.throws(() => assertDestination(p),
      (e) => e.code === 'RESERVED_PATH', p);
  }
  // The opt-in is explicit and admits only the canonical first segment.
  assert.equal(assertDestination('.opencode/plugins/x.js', 'probe',
    { allowOpencode: true }), '.opencode/plugins/x.js');
  assert.throws(() => assertDestination('.OPENCODE/plugins/x.js', 'probe',
    { allowOpencode: true }), (e) => e.code === 'RESERVED_PATH');
  assert.throws(() => assertDestination('.git/config', 'probe',
    { allowOpencode: true }), (e) => e.code === 'RESERVED_PATH');
  assert.throws(() => assertDestination('node_modules/pkg', 'probe',
    { allowOpencode: true }), (e) => e.code === 'RESERVED_PATH');
  // Default case-sensitive scope comparison still rejects .opencode.
  assert.throws(() => isSameOrAncestor('.opencode', '.opencode/plugins/x.js',
    { caseSensitive: true }), (e) => e.code === 'RESERVED_PATH');
  assert.equal(isSameOrAncestor('.opencode', '.opencode/plugins/x.js',
    { caseSensitive: true, allowOpencode: true }), true);
  assert.equal(isSameOrAncestor('src', '.opencode/plugins/x.js',
    { caseSensitive: true, allowOpencode: true }), false);
});

test('resolveInside still rejects a symlinked .opencode ancestor', (t) => {
  const { dir } = bootstrappedMiniCtx();
  const sentinel = path.join(dir, '..', `sentinel-resolve-${process.pid}`);
  fs.mkdirSync(sentinel, { recursive: true });
  try {
    const link = path.join(dir, '.opencode');
    if (fs.existsSync(link)) {
      t.skip('fixture already has .opencode directory');
      return;
    }
    if (!trySymlink(sentinel, link, 'junction')) {
      t.skip('junction creation unavailable');
      return;
    }
    assert.throws(() => resolveInside(dir, '.opencode/plugins/x.js', 'gate path'),
      (e) => e.code === 'SYMLINK_REJECTED');
  } finally {
    cleanup(sentinel);
    cleanup(dir);
  }
});
