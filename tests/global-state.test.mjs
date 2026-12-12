// SPDX-License-Identifier: Apache-2.0
// Task 293: global state home (SCOPEGRAIN_HOME + projects.json registry +
// isolated per-project subtree). Local .scopegrain stays authoritative:
// without SCOPEGRAIN_HOME nothing changes (byte-identical compat); with it,
// an explicit registration mirrors (copies, never moves/deletes) the local
// state tree into the global subtree under the existing verified lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../src/core/locks.mjs';
import {
  assertDestination, planGlobalMirror, projectGlobalRel, readProjectsRegistry,
  registerAndMirrorGlobalProject, registerGlobalProject,
  resolveGlobalProjectState, resolveGlobalStateRoot,
} from '../src/core/paths.mjs';
import {
  bindWorkspace, getWorkspace, prepareWorkspace, resolveGlobalWorkspaceState,
} from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, cleanup, fakeIO, makeTempDir, withEnv, writeFile, writeJson,
} from './helpers.mjs';

const NO_GLOBAL = { SCOPEGRAIN_HOME: null, XDG_DATA_HOME: null };

function fixture(name = 'global-state') {
  const dir = makeTempDir(name);
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  return dir;
}

function ctxFor(dir, env) {
  return withEnv(env, () => resolveContext({ project: dir, env }));
}

test('resolveGlobalStateRoot precedence: SCOPEGRAIN_HOME > XDG_DATA_HOME > ~/.local/share/scopegrain', () => {
  assert.deepEqual(resolveGlobalStateRoot({ SCOPEGRAIN_HOME: '/tmp/sg-home' }),
    { path: path.resolve('/tmp/sg-home'), source: 'env', explicit: true });
  assert.deepEqual(resolveGlobalStateRoot({ SCOPEGRAIN_HOME: 'none' }),
    { path: null, source: 'disabled', explicit: false });
  // Blank SCOPEGRAIN_HOME disables explicitly (user-config precedent):
  // it must NOT silently fall through to XDG.
  assert.deepEqual(resolveGlobalStateRoot({ SCOPEGRAIN_HOME: ' ', XDG_DATA_HOME: '/tmp/xdg-data' }),
    { path: null, source: 'disabled', explicit: false });
  assert.deepEqual(resolveGlobalStateRoot({ XDG_DATA_HOME: '/tmp/xdg-data' }),
    { path: path.join(path.resolve('/tmp/xdg-data'), 'scopegrain'), source: 'xdg-data', explicit: false });
  assert.deepEqual(resolveGlobalStateRoot({}),
    {
      path: path.join(os.homedir(), '.local', 'share', 'scopegrain'),
      source: 'default', explicit: false,
    });
});

test('compat: without SCOPEGRAIN_HOME the context carries no global root and local state is untouched', () => {
  const dir = fixture();
  try {
    const ctx = ctxFor(dir, NO_GLOBAL);
    assert.equal(ctx.globalStateRoot, null);
    assert.equal(ctx.globalProjectRel, null);
    assert.equal(ctx.globalStateAbs, null);
    assert.equal(ctx.config.paths.state, '.scopegrain/state');
    // workspace descriptor still resolves under the local state tree.
    const prepared = prepareWorkspace(ctx);
    assert.equal(prepared.file.rel, '.scopegrain/state/workspace.json');
    assert.equal(prepared.file.abs,
      path.join(dir, '.scopegrain', 'state', 'workspace.json'));
  } finally { cleanup(dir); }
});

test('with SCOPEGRAIN_HOME the context resolves an isolated global subtree (second containment root)', () => {
  const dirA = fixture('global-a');
  const dirB = fixture('global-b');
  const home = makeTempDir('sg-home');
  try {
    const homeAbs = fs.realpathSync(home);
    const ctxA = ctxFor(dirA, { SCOPEGRAIN_HOME: home });
    const ctxB = ctxFor(dirB, { SCOPEGRAIN_HOME: home });
    assert.equal(ctxA.globalStateRoot, homeAbs);
    assert.equal(ctxA.globalStateSource, 'env');
    // Local config still wins for operational state.
    assert.equal(ctxA.config.paths.state, '.scopegrain/state');
    // Isolated, deterministic subtrees.
    assert.notEqual(ctxA.globalProjectRel, ctxB.globalProjectRel);
    assert.equal(ctxA.globalProjectRel, projectGlobalRel(dirA));
    assert.equal(ctxA.globalProjectRel, projectGlobalRel(path.join(dirA, '.')));
    assert.equal(assertDestination(ctxA.globalProjectRel), ctxA.globalProjectRel);
    assert.equal(ctxA.globalStateAbs,
      path.join(homeAbs, ...ctxA.globalProjectRel.split('/')));
    assert.equal(ctxA.globalStateAbs,
      resolveGlobalProjectState(homeAbs, dirA));
    // Second root containment: escape is rejected by the same primitive.
    assert.throws(() => resolveGlobalProjectState(homeAbs, '../x'),
      (e) => e.code === 'INVALID_PATH' || e.code === 'OUTSIDE_ROOT' || e.code === 'INVALID_PROJECT');
  } finally { cleanup(dirA); cleanup(dirB); cleanup(home); }
});

test('registerGlobalProject writes projects.json idempotently; registry is sorted and deduped', () => {
  const dirA = fixture('reg-a');
  const dirB = fixture('reg-b');
  const home = makeTempDir('sg-reg');
  try {
    const homeAbs = fs.realpathSync(home);
    const before = readProjectsRegistry(homeAbs);
    assert.deepEqual(before, { schemaVersion: 1, projects: [] });
    const first = registerGlobalProject(homeAbs, dirA);
    assert.equal(first.root, fs.realpathSync(dirA));
    assert.equal(first.rel, projectGlobalRel(dirA));
    assert.equal(new Date(first.registeredAt).toISOString(), first.registeredAt);
    const bytes1 = fs.readFileSync(path.join(homeAbs, 'projects.json'), 'utf8');
    const again = registerGlobalProject(homeAbs, dirA);
    assert.deepEqual(again, first);
    assert.equal(fs.readFileSync(path.join(homeAbs, 'projects.json'), 'utf8'), bytes1);
    registerGlobalProject(homeAbs, dirB);
    const reg = readProjectsRegistry(homeAbs);
    assert.equal(reg.projects.length, 2);
    const keys = reg.projects.map((p) => p.root.toLowerCase());
    assert.deepEqual(keys, [...keys].sort());
    // Lock file is released after the write (existing lock discipline).
    assert.equal(fs.existsSync(path.join(homeAbs, 'projects.json.lock')), false);
  } finally { cleanup(dirA); cleanup(dirB); cleanup(home); }
});

test('one writer per machine: registration respects a held verified lock', () => {
  const dir = fixture('locked');
  const home = makeTempDir('sg-locked');
  try {
    const homeAbs = fs.realpathSync(home);
    const lockPath = path.join(homeAbs, 'projects.json.lock');
    const held = acquireVerifiedLock(lockPath, 'GLOBAL_STATE_LOCKED', 'held');
    try {
      assert.throws(() => registerGlobalProject(homeAbs, dir),
        (e) => e.code === 'GLOBAL_STATE_LOCKED');
    } finally {
      releaseVerifiedLock(held);
    }
    // After release the same registration succeeds.
    assert.equal(registerGlobalProject(homeAbs, dir).root, fs.realpathSync(dir));
  } finally { cleanup(dir); cleanup(home); }
});

test('mirror copies local state into the global subtree and conserves the local tree byte-identical', () => {
  const dir = fixture('mirror');
  const home = makeTempDir('sg-mirror');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    writeFile(dir, '.scopegrain/state/journal/events.jsonl', 'line1\n');
    writeFile(dir, '.scopegrain/state/journal/journal.lock', 'stale-lock-bytes');
    const localBefore = fs.readFileSync(
      path.join(dir, '.scopegrain', 'state', 'workspace.json'));
    const out = registerAndMirrorGlobalProject(homeAbs, dir);
    assert.equal(out.entry.root, fs.realpathSync(dir));
    const subtree = path.join(homeAbs, ...out.entry.rel.split('/'));
    assert.equal(fs.readFileSync(
      path.join(subtree, '.scopegrain', 'state', 'workspace.json'), 'utf8'),
      '{"ws":1}\n');
    assert.equal(fs.readFileSync(
      path.join(subtree, '.scopegrain', 'state', 'journal', 'events.jsonl'), 'utf8'),
      'line1\n');
    // Lock files are never mirrored: a stale local lock must not become
    // a global lock.
    assert.equal(fs.existsSync(
      path.join(subtree, '.scopegrain', 'state', 'journal', 'journal.lock')), false);
    assert.deepEqual(out.mirror.copied, [
      '.scopegrain/state/journal/events.jsonl',
      '.scopegrain/state/workspace.json',
    ]);
    // Copy-and-keep: local bytes unchanged, nothing deleted.
    assert.ok(fs.readFileSync(
      path.join(dir, '.scopegrain', 'state', 'workspace.json')).equals(localBefore));
    assert.equal(fs.readFileSync(
      path.join(dir, '.scopegrain', 'state', 'journal', 'journal.lock'), 'utf8'),
      'stale-lock-bytes');
    // Re-mirror is a no-op for identical bytes.
    const again = registerAndMirrorGlobalProject(homeAbs, dir);
    assert.deepEqual(again.mirror.copied, []);
    assert.deepEqual(again.mirror.updated, []);
    assert.deepEqual(again.mirror.deleted, []);
    // Global-only divergence (local still at baseline) is a declared
    // conflict carrying the route, and the global bytes are preserved.
    writeFile(subtree, '.scopegrain/state/workspace.json', '{"ws":2}\n');
    assert.throws(() => registerAndMirrorGlobalProject(homeAbs, dir),
      (e) => e.code === 'GLOBAL_STATE_CONFLICT'
        && (assert.deepEqual(e.conflicts,
          ['.scopegrain/state/workspace.json']), true));
    assert.equal(fs.readFileSync(
      path.join(subtree, '.scopegrain', 'state', 'workspace.json'), 'utf8'),
      '{"ws":2}\n');
  } finally { cleanup(dir); cleanup(home); }
});

test('malformed projects.json fails closed instead of being repaired silently', () => {
  const home = makeTempDir('sg-bad');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(homeAbs, 'projects.json', '{not json');
    assert.throws(() => readProjectsRegistry(homeAbs),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
    writeFile(homeAbs, 'projects.json',
      JSON.stringify({ schemaVersion: 1, projects: [], extra: true }));
    assert.throws(() => readProjectsRegistry(homeAbs),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
    writeFile(homeAbs, 'projects.json', JSON.stringify({
      schemaVersion: 1,
      projects: [{ root: '/somewhere', rel: 'projects/deadbeef', registeredAt: 'nope' }],
    }));
    assert.throws(() => readProjectsRegistry(homeAbs),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
  } finally { cleanup(home); }
});

test('bound workspace resolves the global location only when configured; local state resolution is unchanged', () => {
  const dir = fixture('bound-global');
  const home = makeTempDir('sg-bound');
  try {
    const homeAbs = fs.realpathSync(home);
    const ctxLocal = ctxFor(dir, NO_GLOBAL);
    const prepared = prepareWorkspace(ctxLocal);
    applyPlan(dir, [prepared.file]);
    const ws = getWorkspace(ctxLocal);
    const boundLocal = bindWorkspace(ctxLocal,
      { areaIds: ws.areas.map((a) => a.id) });
    assert.throws(() => resolveGlobalWorkspaceState(boundLocal),
      (e) => e.code === 'GLOBAL_STATE_NOT_CONFIGURED');
    const ctxGlobal = ctxFor(dir, { SCOPEGRAIN_HOME: home });
    const boundGlobal = bindWorkspace(ctxGlobal,
      { areaIds: ws.areas.map((a) => a.id) });
    const loc = resolveGlobalWorkspaceState(boundGlobal);
    assert.equal(loc.globalRootAbs, homeAbs);
    assert.equal(loc.globalRel, projectGlobalRel(dir));
    assert.equal(loc.globalAbs,
      path.join(homeAbs, ...projectGlobalRel(dir).split('/')));
    assert.equal(loc.projectRoot, fs.realpathSync(dir));
  } finally { cleanup(dir); cleanup(home); }
});

function snapshotTree(root) {
  const out = {};
  const walk = (abs, rel = '') => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(abs, entry.name), name);
      else out[name] = fs.readFileSync(path.join(abs, entry.name)).toString('hex');
    }
  };
  walk(root);
  return out;
}

function baselineOf(homeAbs, dir) {
  const rel = projectGlobalRel(dir);
  return JSON.parse(fs.readFileSync(
    path.join(homeAbs, ...rel.split('/'), 'mirror-baseline.json'), 'utf8'));
}

test('second sync updates mirror and baseline when only the local side changed', () => {
  const dir = fixture('mirror-update');
  const home = makeTempDir('sg-update');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    const first = registerAndMirrorGlobalProject(homeAbs, dir);
    assert.deepEqual(first.mirror.copied, ['.scopegrain/state/workspace.json']);
    assert.equal(baselineOf(homeAbs, dir).files['workspace.json'],
      crypto.createHash('sha256').update('{"ws":1}\n').digest('hex'));
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":2}\n');
    writeFile(dir, '.scopegrain/state/journal/events.jsonl', 'new\n');
    const second = registerAndMirrorGlobalProject(homeAbs, dir);
    assert.deepEqual(second.mirror.updated, ['.scopegrain/state/workspace.json']);
    assert.deepEqual(second.mirror.copied,
      ['.scopegrain/state/journal/events.jsonl']);
    const subtree = path.join(homeAbs, ...second.entry.rel.split('/'));
    assert.equal(fs.readFileSync(
      path.join(subtree, '.scopegrain/state/workspace.json'), 'utf8'),
      '{"ws":2}\n');
    assert.equal(baselineOf(homeAbs, dir).files['workspace.json'],
      crypto.createHash('sha256').update('{"ws":2}\n').digest('hex'));
    assert.equal(baselineOf(homeAbs, dir).files['journal/events.jsonl'],
      crypto.createHash('sha256').update('new\n').digest('hex'));
    // Local bytes were the source; nothing local was rewritten.
    assert.equal(fs.readFileSync(
      path.join(dir, '.scopegrain/state/workspace.json'), 'utf8'), '{"ws":2}\n');
  } finally { cleanup(dir); cleanup(home); }
});

test('local deletions propagate to mirror and baseline when global is at baseline', () => {
  const dir = fixture('mirror-delete');
  const home = makeTempDir('sg-delete');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    writeFile(dir, '.scopegrain/state/journal/events.jsonl', 'line1\n');
    const first = registerAndMirrorGlobalProject(homeAbs, dir);
    const subtree = path.join(homeAbs, ...first.entry.rel.split('/'));
    fs.rmSync(path.join(dir, '.scopegrain/state/journal/events.jsonl'));
    const out = registerAndMirrorGlobalProject(homeAbs, dir);
    assert.deepEqual(out.mirror.deleted,
      ['.scopegrain/state/journal/events.jsonl']);
    assert.equal(fs.existsSync(
      path.join(subtree, '.scopegrain/state/journal/events.jsonl')), false);
    assert.equal('journal/events.jsonl' in baselineOf(homeAbs, dir).files, false);
    assert.ok('workspace.json' in baselineOf(homeAbs, dir).files);
  } finally { cleanup(dir); cleanup(home); }
});

test('both-sides divergence conflicts with the full route list and zero writes', () => {
  const dir = fixture('mirror-conflict');
  const home = makeTempDir('sg-conflict');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    writeFile(dir, '.scopegrain/state/journal/events.jsonl', 'line1\n');
    const first = registerAndMirrorGlobalProject(homeAbs, dir);
    const subtree = path.join(homeAbs, ...first.entry.rel.split('/'));
    // Both sides move away from baseline in different directions.
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":"local"}\n');
    writeFile(subtree, '.scopegrain/state/workspace.json', '{"ws":"global"}\n');
    // A second path (local deleted, global diverged) joins the conflict.
    fs.rmSync(path.join(dir, '.scopegrain/state/journal/events.jsonl'));
    writeFile(subtree, '.scopegrain/state/journal/events.jsonl', 'global-only\n');
    const before = snapshotTree(homeAbs);
    assert.throws(() => registerAndMirrorGlobalProject(homeAbs, dir), (e) => {
      assert.equal(e.code, 'GLOBAL_STATE_CONFLICT');
      assert.deepEqual(e.conflicts, [
        '.scopegrain/state/journal/events.jsonl',
        '.scopegrain/state/workspace.json',
      ]);
      return true;
    });
    // Declared atomicity: the whole global tree (files, baseline,
    // registry) is byte-identical after the aborted attempt.
    assert.deepEqual(snapshotTree(homeAbs), before);
  } finally { cleanup(dir); cleanup(home); }
});

test('planGlobalMirror is read-only: it predicts actions without touching the global tree', () => {
  const dir = fixture('mirror-plan');
  const home = makeTempDir('sg-plan');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    registerAndMirrorGlobalProject(homeAbs, dir);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":2}\n');
    const before = snapshotTree(homeAbs);
    const plan = planGlobalMirror(homeAbs, dir);
    assert.deepEqual(plan.updated, ['.scopegrain/state/workspace.json']);
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(snapshotTree(homeAbs), before);
  } finally { cleanup(dir); cleanup(home); }
});

test('context with env truly absent (empty object, no key) carries no global root', () => {
  const dir = fixture('absent-env');
  try {
    assert.deepEqual(resolveGlobalStateRoot({}).explicit, false);
    const ctx = resolveContext({ project: dir, env: {} });
    assert.equal(ctx.globalStateRoot, null);
    assert.equal(ctx.globalStateSource, null);
    assert.equal(ctx.globalProjectRel, null);
    assert.equal(ctx.globalStateAbs, null);
    assert.equal(ctx.config.paths.state, '.scopegrain/state');
  } finally { cleanup(dir); }
});

test('CLI config path without SCOPEGRAIN_HOME discloses no configured root', async () => {
  await withEnv({ SCOPEGRAIN_HOME: null, XDG_DATA_HOME: null }, async () => {
    const io = fakeIO();
    const code = await run(['config', 'path'], io);
    assert.equal(code, 0);
    const body = JSON.parse(io.out.stdout.at(-1));
    assert.equal(body.globalStateRoot, null);
    assert.equal(body.globalExplicit, false);
    assert.equal(body.globalStateSource, 'default');
  });
});

test('CLI workspace register previews without writing and applies under SCOPEGRAIN_HOME', async () => {
  const dir = fixture('cli-register');
  const home = makeTempDir('sg-cli-register');
  try {
    const homeAbs = fs.realpathSync(home);
    writeFile(dir, '.scopegrain/state/workspace.json', '{"ws":1}\n');
    await withEnv({ SCOPEGRAIN_HOME: home }, async () => {
      const ioPreview = fakeIO();
      const previewCode = await run(
        ['workspace', 'register', '--project', dir], ioPreview);
      assert.equal(previewCode, 0);
      const preview = JSON.parse(ioPreview.out.stdout.at(-1));
      assert.equal(preview.mode, 'dry-run');
      assert.equal(preview.applied, false);
      assert.deepEqual(preview.mirror.copied,
        ['.scopegrain/state/workspace.json']);
      // Preview wrote nothing: no registry, no subtree, no baseline.
      assert.deepEqual(fs.readdirSync(homeAbs), []);
      const ioApply = fakeIO();
      const applyCode = await run(
        ['workspace', 'register', '--project', dir, '--apply'], ioApply);
      assert.equal(applyCode, 0);
      const applied = JSON.parse(ioApply.out.stdout.at(-1));
      assert.equal(applied.mode, 'applied');
      assert.equal(applied.applied, true);
      assert.equal(applied.entry.root, fs.realpathSync(dir));
      assert.deepEqual(applied.mirror.copied,
        ['.scopegrain/state/workspace.json']);
      const reg = readProjectsRegistry(homeAbs);
      assert.equal(reg.projects.length, 1);
      const subtree = path.join(homeAbs, ...applied.entry.rel.split('/'));
      assert.equal(fs.readFileSync(
        path.join(subtree, '.scopegrain/state/workspace.json'), 'utf8'),
        '{"ws":1}\n');
    });
  } finally { cleanup(dir); cleanup(home); }
});

test('CLI workspace register without SCOPEGRAIN_HOME fails GLOBAL_STATE_NOT_CONFIGURED', async () => {
  const dir = fixture('cli-register-noenv');
  try {
    await withEnv({ SCOPEGRAIN_HOME: null, XDG_DATA_HOME: null }, async () => {
      const io = fakeIO();
      const code = await run(['workspace', 'register', '--project', dir], io);
      assert.equal(code, 1);
      const body = JSON.parse(io.out.stderr.at(-1));
      assert.equal(body.error.code, 'GLOBAL_STATE_NOT_CONFIGURED');
    });
    assert.equal(fs.existsSync(path.join(dir, '.scopegrain/state')), false);
  } finally { cleanup(dir); }
});

test('CLI config path discloses the global home resolution additively', async () => {
  const home = makeTempDir('sg-cli');
  try {
    await withEnv({ SCOPEGRAIN_HOME: home }, async () => {
      const io = fakeIO();
      const code = await run(['config', 'path'], io);
      assert.equal(code, 0);
      const body = JSON.parse(io.out.stdout.at(-1));
      assert.equal(body.globalStateRoot, fs.realpathSync(home));
      assert.equal(body.globalStateSource, 'env');
      assert.equal(body.globalExplicit, true);
      assert.ok('path' in body && 'source' in body && 'exists' in body);
    });
  } finally { cleanup(home); }
});
