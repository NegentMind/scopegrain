// SPDX-License-Identifier: Apache-2.0
// CLI surface cases: JSON to stdout, errors to stderr, exit codes,
// no implicit writes without --apply or an interactive 'yes'.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { createConfig, KNOWN_HOSTS } from '../src/core/config.mjs';
import {
  VALID_ANSWERS, cleanup, exists, fakeIO, makeTempDir, readJson, withEnv,
  writeJson,
} from './helpers.mjs';

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function writeAnswers(dir) {
  const f = `${dir}-answers.json`;
  fs.writeFileSync(f, JSON.stringify(VALID_ANSWERS, null, 2));
  return f;
}

test('inspect prints JSON to stdout and writes nothing', async () => {
  const dir = makeTempDir('cli-inspect');
  try {
    writeJson(dir, 'package.json', { name: 'x', scripts: { test: 't' } });
    const io = fakeIO();
    assert.equal(await run(['inspect', '--project', dir], io), 0);
    const out = lastJson(io);
    assert.equal(out.schemaVersion, 1);
    assert.equal(out.stacks[0].name, 'node');
    assert.deepEqual(io.out.stderr, []);
  } finally { cleanup(dir); }
});

test('--version / -v / -V returns package version and -h returns help', async () => {
  for (const flag of ['--version', '-v', '-V']) {
    const io = fakeIO();
    assert.equal(await run([flag], io), 0);
    const out = lastJson(io);
    assert.equal(out.name, '@negent-mind/scopegrain');
    assert.match(out.version, /^\d+\.\d+\.\d+/);
    assert.equal(out.node, process.version);
  }
  const ioH = fakeIO();
  assert.equal(await run(['-h'], ioH), 0);
  assert.equal(lastJson(ioH).mode, 'brief');
  assert.ok(lastJson(ioH).families.length >= 8);
  const ioFull = fakeIO();
  assert.equal(await run(['-h', '--full'], ioFull), 0);
  assert.ok(lastJson(ioFull).commands.length >= 8);
});

test('--help lists commands; unknown commands and flags fail', async () => {
  const io = fakeIO();
  assert.equal(await run(['--help', '--full'], io), 0);
  const help = lastJson(io);
  assert.ok(help.commands.length >= 8);
  const io2 = fakeIO();
  assert.equal(await run(['frobnicate'], io2), 2);
  assert.equal(JSON.parse(io2.out.stderr[0]).error.code, 'INVALID_ARGS');
  const io3 = fakeIO();
  // Missing --project still fails when no ancestor .scopegrain/config.json
  // exists (autodetection runs from cwd; os tmp is outside the repo).
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-noproj-'));
  const cwd0 = process.cwd();
  process.chdir(outside);
  try {
    assert.equal(await run(['task', 'list'], io3), 2);
  } finally {
    process.chdir(cwd0);
    fs.rmSync(outside, { recursive: true, force: true });
  }
  assert.equal(JSON.parse(io3.out.stderr[0]).error.code, 'INVALID_ARGS');
  const io4 = fakeIO();
  // Flag that does not belong to the command is rejected.
  assert.equal(await run(['inspect', '--project', 'x', '--apply'], io4), 2);
  const io5 = fakeIO();
  // A flag value must not silently consume the next flag.
  assert.equal(await run(['inspect', '--project', '--config'], io5), 2);
});

test('extra positionals are rejected before any write', async () => {
  const dir = makeTempDir('cli-pos');
  const answersFile = writeAnswers(dir);
  try {
    const io = fakeIO();
    const code = await run(
      ['init', '--project', dir, '--answers', answersFile, 'typo', '--apply'], io);
    assert.equal(code, 2);
    assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INVALID_ARGS');
    assert.ok(!exists(dir, '.scopegrain/config.json'));
    assert.ok(!exists(dir, 'AGENTS.md'));
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('init --answers without --apply is a dry-run and writes nothing', async () => {
  const dir = makeTempDir('cli-init-dry');
  const answersFile = writeAnswers(dir);
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile], io), 0);
    assert.equal(lastJson(io).mode, 'dry-run');
    assert.ok(!exists(dir, '.scopegrain/config.json'));
    assert.ok(!exists(dir, 'AGENTS.md'));
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('init --answers --apply creates the plan once', async () => {
  const dir = makeTempDir('cli-init-apply');
  const answersFile = writeAnswers(dir);
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile, '--apply'], io), 0);
    const first = lastJson(io);
    assert.equal(first.mode, 'applied');
    assert.equal(first.applied, true);
    assert.ok(exists(dir, '.scopegrain/config.json'));
    assert.ok(exists(dir, 'CLAUDE.md'));
    // A truthful re-init: applied reflects that nothing was written,
    // files lists only writes and counts mirror the update shape.
    const io2 = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile, '--apply'], io2), 0);
    const second = lastJson(io2);
    assert.equal(second.mode, 'applied');
    assert.equal(second.applied, false);
    assert.equal(second.created, 0);
    assert.deepEqual(second.files, []);
    assert.equal(second.counts.create, 0);
    assert.ok(second.counts.noop > 0);
    assert.equal(second.counts.conflict, 0);
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('init --profile/--with persist the catalog preset and mount the subset', async () => {
  const dir = makeTempDir('cli-init-preset');
  const answersFile = `${dir}-answers.json`;
  fs.writeFileSync(answersFile,
    JSON.stringify({ ...VALID_ANSWERS, hosts: [] }, null, 2));
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile,
        '--profile', 'minimal', '--with', 'capability:database', '--apply'], io), 0);
    const config = readJson(dir, '.scopegrain/config.json');
    assert.deepEqual(config.catalog, {
      selection: { profile: 'minimal', with: ['capability:database'] },
    });
    const snapshot = readJson(dir, '.scopegrain/catalog.json');
    assert.ok(snapshot.entries.length > 0);
    // --with may pull an advanced profile; experimental is never implied.
    assert.ok(!snapshot.entries.some((e) => e.tier === 'experimental'));
    // --with capability:database pulled exactly that profile in.
    assert.ok(snapshot.entries.some(
      (e) => e.kind === 'profile' && e.id === 'database'));
    // --defaults replays the persisted preset: the re-init stays a no-op
    // instead of widening back to the full catalog.
    const reinit = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--defaults', '--apply'], reinit), 0);
    assert.equal(lastJson(reinit).applied, false);
    assert.deepEqual(readJson(dir, '.scopegrain/config.json').catalog,
      config.catalog);
    assert.deepEqual(readJson(dir, '.scopegrain/catalog.json'), snapshot);
    // Same with an explicit answers file that omits catalog: the stored
    // preset is preserved, never silently dropped/widened.
    const plainAnswers = `${dir}-plain-answers.json`;
    fs.writeFileSync(plainAnswers,
      JSON.stringify({ ...VALID_ANSWERS, hosts: [] }, null, 2));
    try {
      const reinitAnswers = fakeIO();
      assert.equal(await run(
        ['init', '--project', dir, '--answers', plainAnswers, '--apply'],
        reinitAnswers), 0);
      assert.equal(lastJson(reinitAnswers).applied, false);
      assert.deepEqual(readJson(dir, '.scopegrain/config.json').catalog,
        config.catalog);
    } finally { cleanup(plainAnswers); }
    // --repin re-derives nothing: a preset flag is malformed argv, not a
    // silently ignored modifier.
    for (const argv of [
      ['init', '--project', dir, '--repin', '--profile', 'minimal'],
      ['init', '--project', dir, '--repin', '--with', 'capability:database'],
    ]) {
      const bad = fakeIO();
      assert.equal(await run(argv, bad), 2, JSON.stringify(argv));
      assert.equal(JSON.parse(bad.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
    }
    // An unknown preset fails closed before any write.
    const badDir = makeTempDir('cli-init-preset-bad');
    try {
      const bad = fakeIO();
      assert.equal(await run(
        ['init', '--project', badDir, '--answers', answersFile,
          '--profile', 'nope'], bad), 2);
      assert.equal(JSON.parse(bad.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
      assert.ok(!exists(badDir, '.scopegrain/config.json'));
    } finally { cleanup(badDir); }
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('init --with alone resolves the core preset', async () => {
  const dir = makeTempDir('cli-init-with');
  const answersFile = `${dir}-answers.json`;
  fs.writeFileSync(answersFile,
    JSON.stringify({ ...VALID_ANSWERS, hosts: [] }, null, 2));
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile,
        '--with', 'capability:database', '--apply'], io), 0);
    assert.deepEqual(readJson(dir, '.scopegrain/config.json').catalog,
      { selection: { profile: 'core', with: ['capability:database'] } });
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('init --defaults applies investigation suggestions non-interactively', async () => {
  const dir = makeTempDir('cli-init-defaults');
  try {
    writeJson(dir, 'package.json', { name: 'defaults-probe' });
    fs.mkdirSync(path.join(dir, '.claude'));
    const io = fakeIO(); // no TTY: --defaults short-circuits the prompt loop
    assert.equal(await run(
      ['init', '--project', dir, '--defaults'], io), 0);
    const dry = lastJson(io);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.answers.name, 'defaults-probe');
    assert.deepEqual(dry.answers.hosts, ['claude']); // detected signal
    assert.equal(dry.answers.methodology, 'organic-sdd');
    assert.equal(dry.answers.paths.state, '.scopegrain/state');
    assert.equal(dry.answers.versioning.plans, false);
    assert.ok(!exists(dir, '.scopegrain/config.json')); // preview writes nothing

    const io2 = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--defaults', '--apply'], io2), 0);
    const applied = lastJson(io2);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.applied, true);
    assert.ok(applied.created > 0);
    const config = readJson(dir, '.scopegrain/config.json');
    assert.equal(config.project.name, 'defaults-probe');
    assert.deepEqual(config.hosts, ['claude']);
    assert.ok(exists(dir, 'CLAUDE.md'));

    // Re-init on the configured project is the normal noop: the existing
    // config is replayed, never clashing with fresh suggestions.
    const io3 = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--defaults', '--apply'], io3), 0);
    const again = lastJson(io3);
    assert.equal(again.applied, false);
    assert.equal(again.created, 0);
    assert.equal(again.answers.name, 'defaults-probe');
  } finally { cleanup(dir); }
});

// Bounded environment for host-CLI detection (task 540): PATH points at a
// fake bin dir and every home-ish variable at empty dirs, so detection is
// deterministic on any machine. `binFiles` names the stub CLIs to plant.
function boundedHostEnv(binDir, homeDir) {
  return {
    PATH: binDir,
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: homeDir,
    LOCALAPPDATA: homeDir,
    SCOPEGRAIN_USER_CONFIG: 'none',
  };
}

function plantStubClis(binDir, names) {
  for (const name of names) {
    fs.writeFileSync(path.join(binDir, name), '@echo off\n');
    fs.writeFileSync(path.join(binDir, `${name}.cmd`), '@echo off\r\n');
  }
}

function countFiles(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countFiles(path.join(dir, e.name));
    else if (e.isFile()) n += 1;
  }
  return n;
}

test('init --defaults with no signals and no CLIs seeds only the minimal declared host', async () => {
  const dir = makeTempDir('cli-init-defaults-empty');
  const binDir = makeTempDir('cli-init-fakebin');
  const homeDir = makeTempDir('cli-init-fakehome');
  const answersFile = writeAnswers(dir);
  try {
    await withEnv(boundedHostEnv(binDir, homeDir), async () => {
      const io = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--defaults'], io), 0);
      const dry = lastJson(io);
      // No repo signals, no user global, no CLIs on PATH: the declared
      // minimum is `generic` alone (task 540), never the full host list.
      assert.deepEqual(dry.answers.hosts, ['generic']);
      assert.ok(dry.files.some((f) => f.path === 'AGENTS.md'));
      assert.ok(!dry.files.some((f) => f.path === 'CLAUDE.md'));
      // Drastically below the pre-540 all-hosts plan (1471 files). Baseline
      // with the 339 advanced ECC agent/skill imports is 958 files; the
      // guard stays tight around that measured baseline.
      assert.ok(dry.files.length < 1000,
        `minimal plan should stay small, got ${dry.files.length}`);

      const both = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--defaults',
        '--answers', answersFile], both), 2);
      // SEC-04/533: the outside --answers warning precedes the error.
      assert.equal(JSON.parse(both.out.stderr[0]).warning.code,
        'INPUT_OUTSIDE_PROJECT');
      assert.equal(JSON.parse(both.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
      assert.ok(!exists(dir, '.scopegrain/config.json'));
    });
  } finally { cleanup(dir); cleanup(binDir); cleanup(homeDir); cleanup(answersFile); }
});

test('init --defaults seeds only CLI-detected hosts; doctor stays ready', async () => {
  const dir = makeTempDir('cli-init-detected');
  const binDir = makeTempDir('cli-init-fakebin2');
  const homeDir = makeTempDir('cli-init-fakehome2');
  try {
    plantStubClis(binDir, ['opencode']);
    await withEnv(boundedHostEnv(binDir, homeDir), async () => {
      const io = fakeIO();
      assert.equal(await run(
        ['init', '--project', dir, '--defaults', '--apply'], io), 0);
      const applied = lastJson(io);
      assert.equal(applied.mode, 'applied');
      assert.deepEqual(applied.answers.hosts, ['opencode']);
      // Applied tree: the narrow plan plus the seeded structure index -
      // hundreds of files below the 1478 of the all-hosts baseline (961
      // with the 339 advanced ECC agent/skill imports; 387 before them).
      const total = countFiles(dir);
      assert.ok(total < 1000, `detected-only seed should stay small, got ${total}`);
      const nativeRoot = path.join(dir, '.scopegrain', 'integrations', 'native');
      assert.deepEqual(fs.readdirSync(nativeRoot).sort(),
        ['activation-plan.json', 'opencode']);
      const config = readJson(dir, '.scopegrain/config.json');
      assert.deepEqual(config.hosts, ['opencode']);

      const ioDoc = fakeIO();
      assert.equal(await run(['doctor', '--project', dir], ioDoc), 0);
      const doctor = lastJson(ioDoc);
      assert.equal(doctor.status, 'ready');
      assert.equal(doctor.summary.failures, 0);
    });
  } finally { cleanup(dir); cleanup(binDir); cleanup(homeDir); }
});

test('init --defaults --all-hosts restores the broad opt-in seed', async () => {
  const dir = makeTempDir('cli-init-all-hosts');
  const binDir = makeTempDir('cli-init-fakebin3');
  const homeDir = makeTempDir('cli-init-fakehome3');
  try {
    await withEnv(boundedHostEnv(binDir, homeDir), async () => {
      const io = fakeIO();
      assert.equal(await run(
        ['init', '--project', dir, '--defaults', '--all-hosts'], io), 0);
      const dry = lastJson(io);
      assert.deepEqual(dry.answers.hosts, [...KNOWN_HOSTS]);
      assert.ok(dry.files.length > 1000,
        `all-hosts opt-in should restore the broad plan, got ${dry.files.length}`);
      assert.ok(dry.files.some((f) => f.path === 'CLAUDE.md'));

      // --all-hosts is a --defaults modifier, never a standalone mode.
      for (const argv of [
        ['init', '--project', dir, '--all-hosts'],
        ['init', '--project', dir, '--defaults', '--all-hosts', '--repin'],
      ]) {
        const bad = fakeIO();
        assert.equal(await run(argv, bad), 2);
        assert.equal(JSON.parse(bad.out.stderr[0]).error.code, 'INVALID_ARGS');
      }
      const answersFile = writeAnswers(dir);
      try {
        const bad2 = fakeIO();
        assert.equal(await run(['init', '--project', dir, '--all-hosts',
          '--answers', answersFile], bad2), 2);
        // SEC-04/533: the outside --answers warning precedes the error.
        assert.equal(JSON.parse(bad2.out.stderr[0]).warning.code,
          'INPUT_OUTSIDE_PROJECT');
        assert.equal(JSON.parse(bad2.out.stderr.at(-1)).error.code, 'INVALID_ARGS');
      } finally { cleanup(answersFile); }
      assert.ok(!exists(dir, '.scopegrain/config.json'));
    });
  } finally { cleanup(dir); cleanup(binDir); cleanup(homeDir); }
});

test('init --defaults --all-hosts conflicts with a narrower existing config', async () => {
  const dir = makeTempDir('cli-init-all-hosts-conflict');
  const binDir = makeTempDir('cli-init-fakebin4');
  const homeDir = makeTempDir('cli-init-fakehome4');
  try {
    plantStubClis(binDir, ['opencode']);
    await withEnv(boundedHostEnv(binDir, homeDir), async () => {
      const io = fakeIO();
      assert.equal(await run(
        ['init', '--project', dir, '--defaults', '--apply'], io), 0);
      assert.deepEqual(lastJson(io).answers.hosts, ['opencode']);
      const io2 = fakeIO();
      assert.equal(await run(
        ['init', '--project', dir, '--defaults', '--all-hosts'], io2), 1);
      assert.equal(JSON.parse(io2.out.stderr[0]).error.code, 'INIT_CONFLICT');
    });
  } finally { cleanup(dir); cleanup(binDir); cleanup(homeDir); }
});

test('init without --answers refuses non-interactive sessions', async () => {
  const dir = makeTempDir('cli-init-notty');
  try {
    const io = fakeIO({ tty: false });
    assert.equal(await run(['init', '--project', dir], io), 1);
    assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INTERACTIVE_REQUIRED');
    assert.ok(!exists(dir, '.scopegrain/config.json'));
  } finally { cleanup(dir); }
});

test('--yes and --force are rejected explicitly', async () => {
  const dir = makeTempDir('cli-flags');
  try {
    for (const flag of ['--yes', '--force']) {
      const io = fakeIO({ tty: true });
      assert.equal(await run(['init', '--project', dir, flag], io), 2);
      assert.equal(JSON.parse(io.out.stderr[0]).error.code, 'INVALID_ARGS');
    }
  } finally { cleanup(dir); }
});

test('task lifecycle through the CLI', async () => {
  const dir = makeTempDir('cli-task');
  const answersFile = writeAnswers(dir);
  const evidenceFile = `${dir}-evidence.json`;
  try {
    fs.writeFileSync(evidenceFile, JSON.stringify({
      verification: {
        checks: [{ command: 'npm test', cwd: '.', status: 'pass', evidence: 'x' }],
      },
      review: {
        mode: 'fresh', reviewer: 'r', authorContext: 'ctx-a',
        reviewerContext: 'ctx-b', verdict: 'approve',
      },
    }));
    const io = fakeIO();
    await run(['init', '--project', dir, '--answers', answersFile, '--apply'], io);
    const ioC = fakeIO();
    await run(['task', 'create', '--project', dir, '--title', 'T',
      '--contract', 'C', '--author', 'ctx-a', '--scope', 'src/x',
      '--apply'], ioC);
    const created = lastJson(ioC);
    const task = created.task ?? created;
    assert.equal(task.state, 'PLAN');
    const ioL = fakeIO();
    await run(['task', 'list', '--project', dir], ioL);
    assert.equal(lastJson(ioL).tasks.length, 1);
    const ioS = fakeIO();
    await run(['task', 'show', '--project', dir, task.id], ioS);
    assert.equal(lastJson(ioS).id, task.id);
    const ioT = fakeIO();
    await run(['task', 'transition', '--project', dir, task.id, 'ACT',
      '--revision', '0', '--apply'], ioT);
    const transitioned = lastJson(ioT);
    assert.equal((transitioned.task ?? transitioned).state, 'ACT');
    const ioBad = fakeIO();
    const code = await run(['task', 'transition', '--project', dir, task.id,
      'ACCEPT', '--revision', '1'], ioBad);
    assert.equal(code, 1);
    assert.equal(JSON.parse(ioBad.out.stderr[0]).error.code, 'INVALID_TRANSITION');
    const ioE = fakeIO();
    assert.equal(await run(['task', 'transition', '--project', dir, task.id,
      'VERIFY', '--revision', '1', '--evidence', evidenceFile,
      '--apply'], ioE), 0);
    const verified = lastJson(ioE);
    assert.equal((verified.task ?? verified).state, 'VERIFY');
    const ioCE = fakeIO();
    const badEvidence = `${dir}-bad.json`;
    fs.writeFileSync(badEvidence, JSON.stringify({ verification: {}, unknown: 1 }));
    await run(['task', 'transition', '--project', dir, task.id, 'EVALUATE',
      '--revision', '2', '--evidence', badEvidence], ioCE);
    // SEC-04/533: the outside --evidence warning precedes the error.
    assert.equal(JSON.parse(ioCE.out.stderr[0]).warning.code,
      'INPUT_OUTSIDE_PROJECT');
    assert.equal(JSON.parse(ioCE.out.stderr.at(-1)).error.code, 'INVALID_EVIDENCE');
    cleanup(badEvidence);
  } finally { cleanup(dir); cleanup(answersFile); cleanup(evidenceFile); }
});

test('task repair through the CLI: preview writes nothing, --apply persists', async () => {
  const dir = makeTempDir('cli-task-repair');
  const answersFile = writeAnswers(dir);
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile, '--apply'], io), 0);
    const ioC = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir, '--title', 'T',
      '--contract', 'C', '--author', 'ctx-a', '--scope', 'src/x',
      '--apply'], ioC), 0);
    const created = lastJson(ioC);
    const task = created.task ?? created;
    const file = path.join(dir, 'docs', 'agent', 'tasks', `${task.id}.json`);
    const corrupt = (f) => {
      const stored = JSON.parse(fs.readFileSync(f, 'utf8'));
      stored.verification = { bogus: true };
      fs.writeFileSync(f, JSON.stringify(stored, null, 2) + '\n');
    };
    corrupt(file);
    const corruptBytes = fs.readFileSync(file);
    const repairArgv = (extra) => ['task', 'repair', '--project', dir, task.id,
      '--revision', '0', '--clear', 'verification', '--reason',
      'corrupt evidence', '--actor', 'owner', ...extra];
    // Preview (no --apply): exact record shown, zero bytes written.
    const ioDry = fakeIO();
    assert.equal(await run(repairArgv([]), ioDry), 0);
    const preview = lastJson(ioDry);
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.applied, false);
    assert.equal(preview.task.verification, null);
    assert.equal(preview.task.revision, 1);
    assert.equal(preview.task.history.at(-1).event, 'evidence-repair');
    assert.deepEqual(preview.task.history.at(-1).fields, ['verification']);
    assert.ok(fs.readFileSync(file).equals(corruptBytes));
    // A stale revision previews as the same typed refusal --apply gives.
    const ioStale = fakeIO();
    const staleArgv = repairArgv([]);
    staleArgv[staleArgv.indexOf('0')] = '99';
    assert.equal(await run(staleArgv, ioStale), 1);
    assert.equal(JSON.parse(ioStale.out.stderr[0]).error.code,
      'REVISION_MISMATCH');
    assert.ok(fs.readFileSync(file).equals(corruptBytes));
    // --apply persists through the core writer and the record reads again.
    const ioApply = fakeIO();
    assert.equal(await run(repairArgv(['--apply']), ioApply), 0);
    const repaired = lastJson(ioApply);
    assert.equal(repaired.mode, 'applied');
    assert.equal(repaired.applied, true);
    assert.equal(repaired.task.verification, null);
    assert.equal(repaired.task.revision, 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).verification, null);
    const ioShow = fakeIO();
    assert.equal(await run(['task', 'show', '--project', dir, task.id],
      ioShow), 0);
    assert.equal(lastJson(ioShow).revision, 1);
    // Owned-store records fail closed on preview AND apply, byte-identical.
    const ioC2 = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--title', 'O', '--contract', 'C', '--author', 'ctx-a', '--scope',
      'src/x', '--apply'], ioC2), 0);
    const owned = lastJson(ioC2).task ?? lastJson(ioC2);
    const ownedFile =
      path.join(dir, 'docs', 'agent', 'tasks', `${owned.id}.json`);
    corrupt(ownedFile);
    const sidecarRel =
      `.scopegrain/state/record-ownership/task/${owned.id}.json`;
    writeJson(dir, sidecarRel, { marker: 'ownership metadata exists' });
    const ownedBefore = fs.readFileSync(ownedFile);
    for (const extra of [[], ['--apply']]) {
      const ioOwned = fakeIO();
      assert.equal(await run(['task', 'repair', '--project', dir, owned.id,
        '--revision', '0', '--clear', 'verification', '--reason',
        'corrupt evidence', '--actor', 'owner', ...extra], ioOwned), 1);
      assert.equal(JSON.parse(ioOwned.out.stderr[0]).error.code,
        'OWNED_TASK_REPAIR_UNSUPPORTED');
      assert.ok(fs.readFileSync(ownedFile).equals(ownedBefore));
    }
  } finally { cleanup(dir); cleanup(answersFile); }
});

test('doctor reports needs-attention before bootstrap files exist', async () => {
  const dir = makeTempDir('cli-doctor');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, { fingerprint: 'x', stacks: [], evidence: [] }));
    const io = fakeIO();
    assert.equal(await run(['doctor', '--project', dir], io), 0);
    const out = lastJson(io);
    assert.equal(out.status, 'needs-attention');
    assert.equal(out.changedDiscovery, true);
  } finally { cleanup(dir); }
});

test('INTERNAL envelopes never leak the raw exception message', async () => {
  const { err, toErrorPayload } = await import('../src/core/errors.mjs');
  const raw = new Error('EACCES: C:\\secret\\.scopegrain\\config.json');
  // Absent by default: an ambient SCOPEGRAIN_DEBUG cannot widen the envelope.
  withEnv({ SCOPEGRAIN_DEBUG: null }, () => {
    const payload = toErrorPayload(raw);
    assert.equal(payload.code, 'INTERNAL');
    assert.equal(payload.message, 'internal error');
    assert.equal(payload.retryable, false);
    assert.ok(!JSON.stringify(payload).includes('secret'));
  });
  // Typed errors keep their authored message: it is the CLI contract.
  const typed = toErrorPayload(err('NOT_FOUND', 'task x'));
  assert.deepEqual(typed,
    { code: 'NOT_FOUND', message: 'task x', retryable: false });
  // SCOPEGRAIN_DEBUG=1 opts into the raw text in a separate field; the
  // stable message and the envelope shape never change.
  withEnv({ SCOPEGRAIN_DEBUG: '1' }, () => {
    const dbg = toErrorPayload(raw);
    assert.equal(dbg.message, 'internal error');
    assert.match(dbg.detail, /secret/);
  });
  withEnv({ SCOPEGRAIN_DEBUG: '0' }, () => {
    assert.equal(toErrorPayload(raw).detail, undefined);
  });
});

test('task create and CLOSE emit the readable task document', async () => {
  const dir = makeTempDir('cli-task-doc');
  const answersFile = writeAnswers(dir);
  const evidenceFile = `${dir}-evidence.json`;
  try {
    fs.writeFileSync(evidenceFile, JSON.stringify({
      verification: {
        checks: [{ command: 'npm test', cwd: '.', status: 'pass', evidence: 'x' }],
      },
      review: {
        mode: 'fresh', reviewer: 'r', authorContext: 'ctx-a',
        reviewerContext: 'ctx-b', verdict: 'approve',
      },
    }));
    const io = fakeIO();
    await run(['init', '--project', dir, '--answers', answersFile, '--apply'], io);
    const ioC = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir, '--title', 'T',
      '--contract', 'C', '--author', 'ctx-a', '--scope', 'src/x',
      '--apply'], ioC), 0);
    const created = lastJson(ioC);
    const task = created.task ?? created;
    assert.equal(created.document.changed, true);
    assert.ok(fs.existsSync(created.document.path));
    assert.match(fs.readFileSync(created.document.path, 'utf8'), /snapshotState: PLAN/);
    // Dry-run transitions never touch the derived document.
    const ioDry = fakeIO();
    await run(['task', 'transition', '--project', dir, task.id, 'ACT',
      '--revision', '0'], ioDry);
    assert.match(fs.readFileSync(created.document.path, 'utf8'), /snapshotState: PLAN/);
    for (const [to, rev, extra] of [
      ['ACT', 0, []],
      ['VERIFY', 1, ['--evidence', evidenceFile]],
      ['EVALUATE', 2, []],
      ['REVIEW', 3, []],
      ['ACCEPT', 4, []],
    ]) {
      const io = fakeIO();
      assert.equal(await run(['task', 'transition', '--project', dir,
        task.id, to, '--revision', String(rev), ...extra, '--apply'], io), 0);
    }
    const ioClose = fakeIO();
    assert.equal(await run(['task', 'transition', '--project', dir,
      task.id, 'CLOSE', '--revision', '5', '--apply'], ioClose), 0);
    const closed = lastJson(ioClose);
    assert.equal(closed.mode, 'applied');
    assert.equal(closed.task.state, 'CLOSE');
    // Every applied transition refreshed the existing snapshot already, so
    // the CLOSE-time explicit regeneration is an idempotent no-op.
    assert.equal(closed.document.changed, false);
    assert.match(fs.readFileSync(closed.document.path, 'utf8'), /snapshotState: CLOSE/);
    // The CLOSE archive carries the minimum measurement frame: one outcome
    // plus the verify-run ids backing it (none for legacy v1 evidence).
    const progress = fs.readFileSync(
      path.join(dir, '.scopegrain', 'memory', 'progress.jsonl'), 'utf8')
      .trim().split('\n').map((line) => JSON.parse(line));
    const archived = progress.at(-1);
    assert.equal(archived.taskId, task.id);
    assert.equal(archived.result, 'approve');
    assert.equal(archived.outcome, 'ok');
    assert.deepEqual(archived.verifyRuns, []);
    assert.equal(archived.summary, 'C');
  } finally { cleanup(dir); cleanup(answersFile); cleanup(evidenceFile); }
});
