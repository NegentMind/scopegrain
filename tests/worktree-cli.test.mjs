// SPDX-License-Identifier: Apache-2.0
// worktree CLI (task 357): pure-git worktree management over a REAL
// temporary git repository — create -> list -> sync -> remove happy
// path, dirty refusal, active-task refusal, git mutex and main-worktree
// protection. No host sessions are ever created by this surface.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from '../src/cli.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  DEFAULT_ANSWERS, cleanup, fakeIO, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const gitProbe = spawnSync('git', ['--version'], {
  shell: false, windowsHide: true, encoding: 'utf8',
});
const GIT_MISSING = gitProbe.error
  || gitProbe.status !== 0;
const SKIP = GIT_MISSING ? 'git executable not available on PATH' : false;

function git(cwd, args) {
  const r = spawnSync('git', args, {
    cwd, shell: false, windowsHide: true, encoding: 'utf8',
  });
  assert.equal(r.status, 0,
    `git ${args.join(' ')} failed: ${r.stderr || r.error}`);
  return (r.stdout || '').trim();
}

// Real git repo (canonical checkout) + minimal Scopegrain project,
// nested in a private parent so the default sibling worktree path and
// its cleanup stay inside the fixture directory.
function makeRepo() {
  const parent = makeTempDir('wt-repo');
  const dir = path.join(parent, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  const answers = { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const config = createConfig(dir, answers, {});
  writeJson(dir, '.scopegrain/config.json', config);
  for (const rel of Object.values(config.paths)) {
    fs.mkdirSync(path.join(dir, ...rel.split('/')), { recursive: true });
  }
  git(dir, ['init', '--initial-branch=main']);
  git(dir, ['config', 'user.email', 'wt@example.invalid']);
  git(dir, ['config', 'user.name', 'Worktree Test']);
  writeFile(dir, 'README.md', '# fixture\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  // Untracked canonical .opencode config: worktrees must inherit it.
  writeFile(dir, '.opencode/marker.txt', 'v1\n');
  const ctx = resolveContext({ project: dir });
  return { parent, dir, ctx };
}

async function call(argv) {
  const io = fakeIO();
  const code = await run(argv, io);
  let output = null;
  let error = null;
  try { output = JSON.parse(io.out.stdout.join('\n') || 'null'); }
  catch { /* error path prints only to stderr */ }
  try { error = JSON.parse(io.out.stderr.join('\n') || 'null')?.error; }
  catch { /* keep null */ }
  return { code, output, error };
}

test('worktree create preview -> apply -> list -> sync -> remove',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const expectedPath = path.join(f.parent, 'repo-feat');

      const dry = await call(['worktree', 'create', 'feat',
        '--project', f.dir]);
      assert.equal(dry.code, 0, JSON.stringify(dry));
      assert.equal(dry.output.mode, 'dry-run');
      assert.equal(dry.output.applied, false);
      assert.equal(dry.output.path, expectedPath);
      assert.equal(dry.output.branch, 'feat');
      assert.equal(fs.existsSync(expectedPath), false,
        'preview must not create the worktree');

      const applied = await call(['worktree', 'create', 'feat',
        '--project', f.dir, '--apply']);
      assert.equal(applied.code, 0, JSON.stringify(applied));
      assert.equal(applied.output.mode, 'applied');
      assert.equal(applied.output.path, expectedPath);
      assert.equal(applied.output.branch, 'feat');
      // .opencode inheritance: copied on Windows, symlink elsewhere.
      assert.ok(['copy', 'symlink'].includes(applied.output.inheritance.mode),
        JSON.stringify(applied.output.inheritance));
      assert.equal(
        fs.readFileSync(path.join(expectedPath, '.opencode', 'marker.txt'),
          'utf8'),
        'v1\n');
      assert.equal(git(expectedPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
        'feat');

      const listed = await call(['worktree', 'list', '--project', f.dir]);
      assert.equal(listed.code, 0, JSON.stringify(listed));
      assert.equal(listed.output.worktrees.length, 2);
      const feat = listed.output.worktrees
        .find((w) => w.path === expectedPath);
      assert.ok(feat, 'created worktree appears in list');
      assert.equal(feat.branch, 'feat');
      assert.equal(feat.isMain, false);
      assert.equal(feat.dirty, false,
        'inherited .opencode must not count as dirt');

      // sync refreshes the inherited .opencode from the canonical checkout.
      writeFile(f.dir, '.opencode/marker.txt', 'v2\n');
      const syncDry = await call(['worktree', 'sync', 'feat',
        '--project', f.dir]);
      assert.equal(syncDry.code, 0, JSON.stringify(syncDry));
      assert.equal(syncDry.output.mode, 'dry-run');
      // A symlinked .opencode mirror (POSIX) is live by construction: a
      // source write is visible through the link before sync runs. Only the
      // copied mirror (Windows) can prove preview isolation by reading the
      // destination before --apply.
      if (applied.output.inheritance.mode === 'copy') {
        assert.equal(
          fs.readFileSync(path.join(expectedPath, '.opencode', 'marker.txt'),
            'utf8'),
          'v1\n', 'sync preview must not write');
      }
      const synced = await call(['worktree', 'sync', 'feat',
        '--project', f.dir, '--apply']);
      assert.equal(synced.code, 0, JSON.stringify(synced));
      assert.equal(synced.output.inheritance.mode,
        applied.output.inheritance.mode);
      assert.equal(
        fs.readFileSync(path.join(expectedPath, '.opencode', 'marker.txt'),
          'utf8'),
        'v2\n');

      const rmDry = await call(['worktree', 'remove', 'feat',
        '--project', f.dir]);
      assert.equal(rmDry.code, 0, JSON.stringify(rmDry));
      assert.equal(rmDry.output.mode, 'dry-run');
      assert.deepEqual(rmDry.output.blocked, []);
      assert.equal(fs.existsSync(expectedPath), true,
        'remove preview must not delete');

      const removed = await call(['worktree', 'remove', 'feat',
        '--project', f.dir, '--apply']);
      assert.equal(removed.code, 0, JSON.stringify(removed));
      assert.equal(removed.output.mode, 'applied');
      assert.equal(fs.existsSync(expectedPath), false);

      const after = await call(['worktree', 'list', '--project', f.dir]);
      assert.equal(after.output.worktrees.length, 1);
      assert.equal(after.output.worktrees[0].isMain, true);
    } finally {
      cleanup(f.parent);
    }
  });

test('worktree remove refuses uncommitted changes (dirty worktree)',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const created = await call(['worktree', 'create', 'dirty-wt',
        '--project', f.dir, '--apply']);
      assert.equal(created.code, 0, JSON.stringify(created));
      const wtPath = created.output.path;
      writeFile(wtPath, 'scratch.txt', 'uncommitted\n');

      const dry = await call(['worktree', 'remove', 'dirty-wt',
        '--project', f.dir]);
      assert.equal(dry.code, 0, JSON.stringify(dry));
      assert.ok(dry.output.blocked.length > 0,
        'preview reports the dirty block');
      assert.match(JSON.stringify(dry.output.blocked), /dirty/);

      const refused = await call(['worktree', 'remove', 'dirty-wt',
        '--project', f.dir, '--apply']);
      assert.notEqual(refused.code, 0);
      assert.equal(refused.error.code, 'WORKTREE_BLOCKED');
      assert.match(refused.error.message, /dirty/);
      assert.equal(fs.existsSync(wtPath), true,
        'refused remove must keep the worktree');

      fs.rmSync(path.join(wtPath, 'scratch.txt'));
      const removed = await call(['worktree', 'remove', 'dirty-wt',
        '--project', f.dir, '--apply']);
      assert.equal(removed.code, 0, JSON.stringify(removed));
      assert.equal(fs.existsSync(wtPath), false);
    } finally {
      cleanup(f.parent);
    }
  });

test('worktree remove refuses while the associated task is active',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const task = createTask(f.ctx, {
        title: 'associated work', contract: 'c', authorContext: 'a',
        scope: [],
      });
      const created = await call(['worktree', 'create', 'task-wt',
        '--project', f.dir, '--task', task.id, '--apply']);
      assert.equal(created.code, 0, JSON.stringify(created));
      assert.equal(created.output.taskId, task.id);

      const refused = await call(['worktree', 'remove', 'task-wt',
        '--project', f.dir, '--apply']);
      assert.notEqual(refused.code, 0);
      assert.equal(refused.error.code, 'WORKTREE_BLOCKED');
      assert.match(refused.error.message, /active-task/);
      assert.match(refused.error.message, new RegExp(task.id));

      // Terminal state (ABANDON) releases the protection.
      const moved = await call(['task', 'transition', '--project', f.dir,
        task.id, 'ABANDON', '--revision', String(task.revision), '--apply']);
      assert.equal(moved.code, 0, JSON.stringify(moved));

      const removed = await call(['worktree', 'remove', 'task-wt',
        '--project', f.dir, '--apply']);
      assert.equal(removed.code, 0, JSON.stringify(removed));
      assert.equal(fs.existsSync(created.output.path), false);
    } finally {
      cleanup(f.parent);
    }
  });

test('worktree apply honors the git mutex (live lock blocks)',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const commonDir = path.resolve(f.dir,
        git(f.dir, ['rev-parse', '--git-common-dir']));
      const lockPath = path.join(commonDir, 'scopegrain-worktree.lock');
      fs.writeFileSync(lockPath, JSON.stringify({
        t: 'held-by-test', pid: process.pid, at: Date.now(),
      }) + '\n');

      const blocked = await call(['worktree', 'create', 'locked-wt',
        '--project', f.dir, '--apply']);
      assert.notEqual(blocked.code, 0);
      assert.equal(blocked.error.code, 'WORKTREE_LOCKED');
      assert.equal(fs.existsSync(path.join(f.parent, 'repo-locked-wt')),
        false);
    } finally {
      cleanup(f.parent);
    }
  });

test('worktree rejects invalid names, main-worktree removal and unknowns',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const bad = await call(['worktree', 'create', '../evil',
        '--project', f.dir, '--apply']);
      assert.notEqual(bad.code, 0);
      assert.equal(fs.existsSync(path.join(f.parent, 'evil')), false);

      const main = await call(['worktree', 'remove', 'repo',
        '--project', f.dir, '--apply']);
      assert.notEqual(main.code, 0);
      assert.equal(main.error.code, 'WORKTREE_MAIN');
      assert.equal(fs.existsSync(f.dir), true);

      const unknown = await call(['worktree', 'remove', 'nope',
        '--project', f.dir, '--apply']);
      assert.notEqual(unknown.code, 0);
      assert.equal(unknown.error.code, 'NOT_FOUND');
    } finally {
      cleanup(f.parent);
    }
  });

// SEC-05 / task 534: the .opencode mirror this surface injected is
// dropped before `git worktree remove` (and refreshed by sync) with a
// recursive delete. If the mirror was substituted by a symlink/
// junction to a directory OUTSIDE the worktree (sentinel), the drop
// must unlink ONLY the link — never recurse through it — so the
// sentinel and its content stay intact.
function makeSentinel(parent) {
  const sentinel = path.join(parent, 'sentinel');
  fs.mkdirSync(path.join(sentinel, 'sub'), { recursive: true });
  writeFile(sentinel, 'keep.txt', 'KEEP\n');
  writeFile(sentinel, 'sub/deep.txt', 'DEEP\n');
  return sentinel;
}

function assertSentinelIntact(sentinel) {
  assert.equal(fs.readFileSync(path.join(sentinel, 'keep.txt'), 'utf8'),
    'KEEP\n', 'sentinel file must survive mirror cleanup');
  assert.equal(
    fs.readFileSync(path.join(sentinel, 'sub', 'deep.txt'), 'utf8'),
    'DEEP\n', 'sentinel nested file must survive mirror cleanup');
}

function substituteMirrorWithJunction(wtPath, sentinel) {
  // Setup only: at this point the mirror is still the artifact the
  // create step injected (real copy dir on Windows, live link to the
  // canonical .opencode on POSIX); replacing it is the attack.
  fs.rmSync(path.join(wtPath, '.opencode'),
    { recursive: true, force: true });
  fs.symlinkSync(sentinel, path.join(wtPath, '.opencode'), 'junction');
  assert.ok(
    fs.lstatSync(path.join(wtPath, '.opencode')).isSymbolicLink(),
    'substituted mirror must be a symlink/junction');
}

test('worktree remove unlinks a junction substituted for the .opencode mirror without touching its target (SEC-05)',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const created = await call(['worktree', 'create', 'guard-wt',
        '--project', f.dir, '--apply']);
      assert.equal(created.code, 0, JSON.stringify(created));
      const wtPath = created.output.path;
      const sentinel = makeSentinel(f.parent);
      substituteMirrorWithJunction(wtPath, sentinel);

      const removed = await call(['worktree', 'remove', 'guard-wt',
        '--project', f.dir, '--apply']);
      assert.equal(removed.code, 0, JSON.stringify(removed));
      assert.equal(removed.output.droppedInheritance, true,
        'junction mirror is dropped link-only, so remove proceeds');
      assert.equal(fs.existsSync(wtPath), false,
        'worktree itself is removed');
      assertSentinelIntact(sentinel);
    } finally {
      cleanup(f.parent);
    }
  });

test('worktree sync unlinks a junction substituted for the .opencode mirror without touching its target (SEC-05)',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const created = await call(['worktree', 'create', 'guard-sync-wt',
        '--project', f.dir, '--apply']);
      assert.equal(created.code, 0, JSON.stringify(created));
      const wtPath = created.output.path;
      writeFile(f.dir, '.opencode/marker.txt', 'v2\n');
      const sentinel = makeSentinel(f.parent);
      substituteMirrorWithJunction(wtPath, sentinel);

      const synced = await call(['worktree', 'sync', 'guard-sync-wt',
        '--project', f.dir, '--apply']);
      assert.equal(synced.code, 0, JSON.stringify(synced));
      assert.equal(synced.output.refreshed, true,
        'sync recreates a fresh mirror after unlinking the junction');
      assert.equal(
        fs.readFileSync(path.join(wtPath, '.opencode', 'marker.txt'),
          'utf8'),
        'v2\n', 'recreated mirror serves the canonical content');
      const mirrorSt = fs.lstatSync(path.join(wtPath, '.opencode'));
      if (mirrorSt.isSymbolicLink()) {
        const target = path.resolve(wtPath,
          fs.readlinkSync(path.join(wtPath, '.opencode')));
        assert.notEqual(path.resolve(target), path.resolve(sentinel),
          'recreated mirror must not point at the sentinel');
      }
      assertSentinelIntact(sentinel);
    } finally {
      cleanup(f.parent);
    }
  });
