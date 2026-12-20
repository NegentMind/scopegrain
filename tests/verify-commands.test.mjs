// SPDX-License-Identifier: Apache-2.0
// Supervised verification commands (debt B6): store contract, CLI
// preview/apply surface and the bounded, approval-gated executor.
// Nothing is auto-approved and nothing is auto-executed; `verify run`
// is the only executor and it refuses every unapproved record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { writeEvidenceCheck } from '../src/cli/verify.mjs';
import {
  applyAddCommand, applyApproveCommand, applyApproveDiscoveredCommands,
  applyImportCommands, parseCommandArgv,
  prepareApproveDiscoveredCommands, runVerifyCommand, verifyStoreRel,
} from '../src/core/verify-commands.mjs';
import { buildVersioningFiles } from '../src/core/versioning.mjs';
import { investigateProject } from '../src/discovery/semantic.mjs';
import {
  bootstrappedMiniCtx, cleanup, exists, fakeIO, readJson, writeFile,
  writeJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const lastErr = (io) => JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error;

// --- literal argv parsing --------------------------------------------------

test('parseCommandArgv accepts bare executable plus literal args', () => {
  assert.deepEqual(parseCommandArgv('npm test'), ['npm', 'test']);
  assert.deepEqual(parseCommandArgv('  node   scripts/check.mjs '),
    ['node', 'scripts/check.mjs']);
  assert.deepEqual(
    parseCommandArgv('node --test tests/verify-commands.test.mjs'),
    ['node', '--test', 'tests/verify-commands.test.mjs']);
});

test('parseCommandArgv rejects shell syntax and path escapes', () => {
  for (const bad of [
    '',
    'npm test && rm -rf .',
    'npm test > out.txt',
    'npm test | cat',
    'npm test; rm x',
    'echo $(whoami)',
    'echo `id`',
    'node -e "process.exit(1)"',
    "node -e 'x'",
    'node ../outside.js',
    'node a/../b.js',
    'node /abs/script.js',
    'node C:/tools/x.js',
    'C:\\tools\\x.exe run',
    './local-bin run',
    'npm.cmd test',
    'helper.bat run',
    'check.ps1',
    'npm test ~',
    'npm test *.js',
  ]) {
    assert.throws(() => parseCommandArgv(bad),
      (e) => e.code === 'INVALID_VERIFY_COMMAND', `expected reject: ${bad}`);
  }
});

// --- store + CLI surface ---------------------------------------------------

test('the generated config-dir .gitignore excludes the approved-command store', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const rel = verifyStoreRel(ctx);
    const configDir = ctx.configDir;
    const files = buildVersioningFiles({
      configDir,
      paths: ctx.config.paths,
      versioning: { ...ctx.config.versioning, state: true },
    });
    const gi = files.find((f) => f.rel === `${configDir}/.gitignore`);
    assert.ok(gi);
    // An approved:true record is an operator decision made on this
    // machine; a snapshot must never travel as trusted input elsewhere.
    assert.ok(gi.content.split('\n')
      .includes(`/${rel.slice(configDir.length + 1)}`));
  } finally { cleanup(dir); }
});

test('verify list is empty on a fresh project', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    assert.equal(await run(['verify', 'list', '--project', dir], io), 0);
    const out = lastJson(io);
    assert.equal(out.store, verifyStoreRel(ctx));
    assert.deepEqual(out.commands, []);
  } finally { cleanup(dir); }
});

test('verify add previews first; --apply writes an unapproved record', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    const io = fakeIO();
    assert.equal(await run(['verify', 'add', '--project', dir,
      '--command', 'node scripts/check.mjs'], io), 0);
    const dry = lastJson(io);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.applied, false);
    assert.equal(dry.record.source, 'declared');
    assert.equal(dry.record.approved, false);
    assert.equal(dry.record.approvedAt, null);
    assert.match(dry.record.id, /^vc[0-9a-f]{12}$/);
    assert.match(dry.record.fingerprint, /^[0-9a-f]{64}$/);
    assert.deepEqual(dry.record.argv, ['node', 'scripts/check.mjs']);
    assert.equal(dry.file.action, 'create');
    assert.ok(!exists(dir, rel), 'dry-run must not write the store');

    const io2 = fakeIO();
    assert.equal(await run(['verify', 'add', '--project', dir,
      '--command', 'node scripts/check.mjs', '--apply'], io2), 0);
    const applied = lastJson(io2);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.added, true);
    assert.ok(exists(dir, rel));
    const stored = readJson(dir, rel);
    assert.equal(stored.schemaVersion, 1);
    assert.equal(stored.commands.length, 1);
    assert.equal(stored.commands[0].approved, false);
  } finally { cleanup(dir); }
});

test('verify add is idempotent: the same command+cwd is not duplicated', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    for (const args of [
      ['verify', 'add', '--project', dir, '--command', 'npm test', '--apply'],
      ['verify', 'add', '--project', dir, '--command', 'npm  test', '--apply'],
    ]) {
      const io = fakeIO();
      assert.equal(await run(args, io), 0);
    }
    const io = fakeIO();
    await run(['verify', 'list', '--project', dir], io);
    assert.equal(lastJson(io).commands.length, 1);
  } finally { cleanup(dir); }
});

test('verify add rejects invalid commands and requires --command', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['verify', 'add', '--project', dir], io), 2);
    assert.equal(lastErr(io).code, 'INVALID_ARGS');
    const io2 = fakeIO();
    assert.equal(await run(['verify', 'add', '--project', dir,
      '--command', 'npm test && rm -rf .', '--apply'], io2), 1);
    assert.equal(lastErr(io2).code, 'INVALID_VERIFY_COMMAND');
    assert.ok(!exists(dir, '.scopegrain/state/verify-commands.json'));
  } finally { cleanup(dir); }
});

test('verify run refuses unapproved commands; approve is preview+apply', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    writeFile(dir, 'scripts/check.mjs',
      "console.log('vc-ok'); process.exitCode = 7;\n");
    const add = applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    const id = add.record.id;

    const ioRun = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, id], ioRun), 1);
    assert.equal(lastErr(ioRun).code, 'VERIFY_COMMAND_NOT_APPROVED');

    const ioDry = fakeIO();
    assert.equal(await run(['verify', 'approve', '--project', dir, id], ioDry), 0);
    const dry = lastJson(ioDry);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.record.approved, true);
    assert.equal(readJson(dir, rel).commands[0].approved, false,
      'approve dry-run must not persist');

    const ioApply = fakeIO();
    assert.equal(await run(
      ['verify', 'approve', '--project', dir, id, '--apply'], ioApply), 0);
    const applied = lastJson(ioApply);
    assert.equal(applied.mode, 'applied');
    assert.equal(applied.record.approved, true);
    assert.equal(typeof applied.record.approvedAt, 'string');
    assert.equal(readJson(dir, rel).commands[0].approved, true);

    const ioRun2 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, id], ioRun2), 0);
    const result = lastJson(ioRun2);
    assert.equal(result.status, 'exit');
    assert.equal(result.code, 7);
    assert.ok(result.stdout.includes('vc-ok'));
    assert.equal(result.truncated, false);
    assert.equal(typeof result.durationMs, 'number');
  } finally { cleanup(dir); }
});

test('verify run --evidence derives the strict v2 check from the journaled run', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { prepareWorkspace } = await import('../src/core/workspaces.mjs');
    const { applyPlan } = await import('../src/core/bootstrap.mjs');
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [prepared.file]);
    writeFile(dir, 'scripts/check.mjs', "console.log('vc-ok');\n");
    const add = applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    const id = add.record.id;
    const ioA = fakeIO();
    assert.equal(await run(
      ['verify', 'approve', '--project', dir, id, '--apply'], ioA), 0);
    const evidenceFile = path.join(dir, 'evidence.json');
    const io1 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, id,
      '--evidence', evidenceFile], io1), 0);
    const first = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
    assert.equal(first.verification.schemaVersion, 2);
    assert.equal(first.verification.checks.length, 1);
    const check = first.verification.checks[0];
    assert.equal(check.command, 'node scripts/check.mjs');
    assert.equal(check.cwd, '.');
    assert.equal(check.status, 'pass');
    assert.match(check.evidence, /^verify run [0-9a-f-]{36} \(exit 0\)/);
    assert.equal(check.verifyRun.commandId, id);
    assert.match(check.verifyRun.runId, /^[0-9a-f-]{36}$/);
    const firstRunResult = lastJson(io1);
    // A second run accumulates a distinct check instead of overwriting.
    const io2 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, id,
      '--evidence', evidenceFile], io2), 0);
    const second = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
    assert.equal(second.verification.checks.length, 2);
    assert.notEqual(second.verification.checks[1].verifyRun.runId,
      check.verifyRun.runId);
    // Same run rewritten: the dedupe branch keeps one check for that runId.
    writeEvidenceCheck(firstRunResult, evidenceFile);
    assert.equal(JSON.parse(fs.readFileSync(evidenceFile, 'utf8'))
      .verification.checks.length, 2);
    // A failing command records an honest fail status, not pass.
    writeFile(dir, 'scripts/fail.mjs', 'process.exitCode = 7;\n');
    const addFail = applyAddCommand(ctx, { command: 'node scripts/fail.mjs' });
    const ioF = fakeIO();
    assert.equal(await run(['verify', 'approve', '--project', dir,
      addFail.record.id, '--apply'], ioF), 0);
    const failEvidence = path.join(dir, 'fail-evidence.json');
    const ioF2 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir,
      addFail.record.id, '--evidence', failEvidence], ioF2), 0);
    assert.equal(JSON.parse(fs.readFileSync(failEvidence, 'utf8'))
      .verification.checks[0].status, 'fail');
    // An invalid existing document fails closed instead of being replaced.
    fs.writeFileSync(evidenceFile, '{"verification":{"schemaVersion":1}}');
    const io4 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, id,
      '--evidence', evidenceFile], io4), 1);
    assert.equal(lastErr(io4).code, 'INVALID_EVIDENCE_FILE');
  } finally { cleanup(dir); }
});

test('verify run/approve report unknown ids with structured errors', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['verify', 'run', '--project', dir, 'vc000000000000'], io), 1);
    assert.equal(lastErr(io).code, 'VERIFY_COMMAND_NOT_FOUND');
    const io2 = fakeIO();
    assert.equal(await run(
      ['verify', 'approve', '--project', dir, 'vc000000000000', '--apply'],
      io2), 1);
    assert.equal(lastErr(io2).code, 'VERIFY_COMMAND_NOT_FOUND');
    const io3 = fakeIO();
    assert.equal(await run(
      ['verify', 'run', '--project', dir, 'not-an-id'], io3), 1);
    assert.equal(lastErr(io3).code, 'INVALID_ID');
  } finally { cleanup(dir); }
});

test('stored bytes are tamper-evident: edits are reported, never honored', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    const add = applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
    writeJson(dir, rel, { schemaVersion: 1, commands: [{ bogus: 1 }] });
    const io = fakeIO();
    assert.equal(await run(['verify', 'list', '--project', dir], io), 1);
    assert.equal(lastErr(io).code, 'VERIFY_STORE_MALFORMED');

    // Flipping approved on disk without approve+approvedAt is incoherent.
    const doc = {
      schemaVersion: 1,
      commands: [{ ...add.record, approved: true }],
    };
    writeJson(dir, rel, doc);
    const io2 = fakeIO();
    assert.equal(await run(
      ['verify', 'run', '--project', dir, add.record.id], io2), 1);
    assert.equal(lastErr(io2).code, 'VERIFY_STORE_MALFORMED');
  } finally { cleanup(dir); }
});

test('verify discover stores inferred candidates, never approved', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    writeJson(dir, 'package.json', {
      name: 'fixture', packageManager: 'npm@10.0.0',
      scripts: { test: 'echo t', lint: 'echo l' },
    });
    const io = fakeIO();
    assert.equal(await run(['verify', 'discover', '--project', dir], io), 0);
    const dry = lastJson(io);
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.candidates.length, 2);
    for (const c of dry.candidates) {
      assert.equal(c.source, 'inferred');
      assert.equal(c.approved, false);
      assert.equal(c.evidence, 'package.json');
    }
    assert.ok(!exists(dir, rel));

    const io2 = fakeIO();
    assert.equal(await run(
      ['verify', 'discover', '--project', dir, '--apply'], io2), 0);
    const applied = lastJson(io2);
    assert.equal(applied.added.length, 2);
    const stored = readJson(dir, rel);
    assert.equal(stored.commands.length, 2);
    const inferred = stored.commands[0];
    assert.equal(inferred.source, 'inferred');
    assert.equal(inferred.approved, false);

    const ioRun = fakeIO();
    assert.equal(await run(
      ['verify', 'run', '--project', dir, inferred.id], ioRun), 1);
    assert.equal(lastErr(ioRun).code, 'VERIFY_COMMAND_NOT_APPROVED');

    // Second discovery is a no-op: nothing duplicated.
    const io3 = fakeIO();
    assert.equal(await run(
      ['verify', 'discover', '--project', dir, '--apply'], io3), 0);
    assert.equal(lastJson(io3).added.length, 0);
    assert.equal(lastJson(io3).existing.length, 2);
  } finally { cleanup(dir); }
});

test('ambiguous package managers produce skipped candidates, not commands', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    writeJson(dir, 'package.json', {
      name: 'fixture', scripts: { test: 'echo t' },
    });
    const io = fakeIO();
    assert.equal(await run(
      ['verify', 'discover', '--project', dir, '--apply'], io), 0);
    const out = lastJson(io);
    assert.equal(out.added.length, 0);
    assert.equal(out.skipped.length, 1);
    assert.equal(out.skipped[0].reason, 'unresolved-command');
    assert.equal(out.skipped[0].unresolved, 'PACKAGE_MANAGER_UNCONFIRMED');
    assert.match(out.skipped[0].hint, /verify add --command/);
    assert.match(out.skipped[0].hint, /packageManager field/);
  } finally { cleanup(dir); }
});

test('unresolved hints name the concrete fix per pm-signal failure', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    const runDiscover = (commands) => {
      const res = applyImportCommands(ctx, { commands });
      return res.skipped;
    };
    // No declared manager and no lockfile.
    let skipped = runDiscover([{
      command: null, script: 'test', cwd: '.', source: 'package.json',
      unresolved: 'PACKAGE_MANAGER_UNCONFIRMED',
    }]);
    assert.equal(skipped[0].unresolved, 'PACKAGE_MANAGER_UNCONFIRMED');
    assert.match(skipped[0].hint, /commit a lockfile/);

    // Conflicting lockfiles without a declared manager.
    skipped = runDiscover([{
      command: null, script: 'test', cwd: '.', source: 'package.json',
      unresolved: 'CONTRADICTORY_PM',
    }]);
    assert.equal(skipped[0].unresolved, 'CONTRADICTORY_PM');
    assert.match(skipped[0].hint, /multiple lockfiles|single lockfile/);

    // Declared manager outside the known set.
    skipped = runDiscover([{
      command: null, script: 'test', cwd: '.', source: 'package.json',
      unresolved: 'UNKNOWN_PACKAGE_MANAGER',
    }]);
    assert.equal(skipped[0].unresolved, 'UNKNOWN_PACKAGE_MANAGER');
    assert.match(skipped[0].hint, /npm, pnpm, yarn or bun/);

    // Candidates without a cause code still carry a generic hint.
    skipped = runDiscover([{ command: null, script: 'test' }]);
    assert.equal(skipped[0].unresolved, null);
    assert.match(skipped[0].hint, /verify add --command/);
    assert.ok(!exists(dir, rel), 'skipped candidates never write the store');
  } finally { cleanup(dir); }
});

test('approveDiscoveredCommands imports literal commands approved in one write', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    writeJson(dir, 'package.json', {
      name: 'fixture', packageManager: 'npm@10.0.0',
      scripts: { test: 'echo t', lint: 'echo l' },
    });
    const inv = investigateProject(dir, { config: ctx.config });

    const preview = prepareApproveDiscoveredCommands(
      ctx, { commands: inv.commands });
    assert.equal(preview.approved.length, 2);
    assert.equal(preview.added.length, 2);
    assert.equal(preview.file.action, 'create');
    assert.ok(!exists(dir, rel), 'dry-run must not write the store');

    const res = applyApproveDiscoveredCommands(
      ctx, { commands: inv.commands });
    assert.equal(res.added.length, 2);
    assert.equal(res.approved.length, 2);
    assert.equal(res.existing.length, 0);
    const stored = readJson(dir, rel);
    for (const rec of stored.commands) {
      assert.equal(rec.source, 'inferred');
      assert.equal(rec.approved, true);
      assert.equal(typeof rec.approvedAt, 'string');
    }

    // A second run over the same discovery is a no-op, not a rewrite.
    const res2 = applyApproveDiscoveredCommands(
      ctx, { commands: inv.commands });
    assert.equal(res2.added.length, 0);
    assert.equal(res2.existing.length, 2);
    assert.equal(res2.approved.length, 0);
    assert.equal(res2.alreadyApproved.length, 2);
  } finally { cleanup(dir); }
});

test('approveDiscoveredCommands without candidates approves stored inferred only', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    applyAddCommand(ctx, { command: 'node scripts/check.mjs' }); // declared
    applyImportCommands(ctx, { commands: [
      { command: 'npm test', script: 'test', cwd: '.', source: 'package.json' },
      { command: 'npm run lint', script: 'lint', cwd: '.', source: 'package.json' },
    ] });
    // Blind bulk approval requires the explicit all opt-in.
    assert.throws(
      () => applyApproveDiscoveredCommands(ctx),
      { code: 'VERIFY_BULK_REQUIRES_ALL' });
    const res = applyApproveDiscoveredCommands(ctx, { all: true });
    assert.equal(res.approved.length, 2);
    assert.ok(res.approved.every((r) => r.source === 'inferred'));
    const stored = readJson(dir, rel);
    assert.equal(stored.commands.find((c) => c.source === 'declared')
      .approved, false, 'declared records stay out of the discovered scope');
    assert.ok(stored.commands.filter((c) => c.source === 'inferred')
      .every((c) => c.approved));
  } finally { cleanup(dir); }
});

test('approveDiscoveredCommands skips unresolved candidates, never stores them', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const rel = verifyStoreRel(ctx);
  try {
    const res = applyApproveDiscoveredCommands(ctx, { commands: [
      { command: null, script: 'test', cwd: '.', source: 'package.json',
        unresolved: 'PACKAGE_MANAGER_UNCONFIRMED' },
      { command: 'npm run build', script: 'build', cwd: '.',
        source: 'package.json' },
    ] });
    assert.equal(res.skipped.length, 1);
    assert.equal(res.skipped[0].reason, 'unresolved-command');
    assert.match(res.skipped[0].hint, /verify add --command/);
    assert.equal(res.added.length, 1);
    const stored = readJson(dir, rel);
    assert.equal(stored.commands.length, 1);
    assert.equal(stored.commands[0].approved, true);
  } finally { cleanup(dir); }
});

// --- bounded executor ------------------------------------------------------

test('runVerifyCommand enforces the timeout budget', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/slow.mjs', 'setTimeout(() => {}, 30000);\n');
    const { record } = applyAddCommand(
      ctx, { command: 'node scripts/slow.mjs' });
    applyApproveCommand(ctx, record.id);
    const result = await runVerifyCommand(ctx, record.id, { timeoutMs: 300 });
    assert.equal(result.status, 'timeout');
  } finally { cleanup(dir); }
});

test('runVerifyCommand bounds captured output', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/loud.mjs',
      'process.stdout.write("x".repeat(65536));\n');
    const { record } = applyAddCommand(
      ctx, { command: 'node scripts/loud.mjs' });
    applyApproveCommand(ctx, record.id);
    const result = await runVerifyCommand(
      ctx, record.id, { maxOutputBytes: 1024 });
    assert.equal(result.status, 'exit');
    assert.equal(result.code, 0);
    assert.equal(result.truncated, true);
    assert.ok(result.stdout.length <= 1024);
  } finally { cleanup(dir); }
});

test('unresolvable executables fail with a structured error', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { record } = applyAddCommand(ctx,
      { command: 'scopegrain-definitely-missing-exe run' });
    applyApproveCommand(ctx, record.id);
    await assert.rejects(
      runVerifyCommand(ctx, record.id),
      (e) => e.code === 'VERIFY_EXEC_FAILED'
        || e.code === 'VERIFY_EXEC_REJECTED');
  } finally { cleanup(dir); }
});

test('approved commands with missing cwd are refused', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const { record } = applyAddCommand(ctx,
      { command: 'node check.mjs', cwd: 'scripts' });
    applyApproveCommand(ctx, record.id);
    await assert.rejects(runVerifyCommand(ctx, record.id),
      (e) => e.code === 'VERIFY_CWD_REJECTED');
  } finally { cleanup(dir); }
});

test('verify run --fail-on-error propagates non-clean exits; default stays 0', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/ok.mjs', "console.log('vc-ok');\n");
    writeFile(dir, 'scripts/fail.mjs', "process.exitCode = 7;\n");
    writeFile(dir, 'scripts/slow.mjs', 'setTimeout(() => {}, 30000);\n');
    const ids = {};
    for (const [key, command] of Object.entries({
      ok: 'node scripts/ok.mjs',
      fail: 'node scripts/fail.mjs',
      slow: 'node scripts/slow.mjs',
    })) {
      const { record } = applyAddCommand(ctx, { command });
      applyApproveCommand(ctx, record.id);
      ids[key] = record.id;
    }

    // Default contract unchanged: failing run prints JSON, exits 0.
    const ioDef = fakeIO();
    assert.equal(await run(
      ['verify', 'run', '--project', dir, ids.fail], ioDef), 0);
    assert.equal(lastJson(ioDef).code, 7);

    // Clean exit-0 stays 0 even with the flag.
    const ioOk = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, ids.ok,
      '--fail-on-error'], ioOk), 0);
    assert.equal(lastJson(ioOk).status, 'exit');

    // Non-zero child code propagates verbatim; result JSON still on stdout.
    const ioFail = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, ids.fail,
      '--fail-on-error'], ioFail), 7);
    const failJson = lastJson(ioFail);
    assert.equal(failJson.status, 'exit');
    assert.equal(failJson.code, 7);

    // Timeout has no reliable child code: maps to 1, status stays 'timeout'.
    const ioSlow = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, ids.slow,
      '--timeout', '300', '--fail-on-error'], ioSlow), 1);
    assert.equal(lastJson(ioSlow).status, 'timeout');

    // The flag belongs to verify run only.
    const ioBad = fakeIO();
    assert.equal(await run(['verify', 'list', '--project', dir,
      '--fail-on-error'], ioBad), 2);
    assert.equal(lastErr(ioBad).code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('verify run asserts are literal-substring evidence, never silent', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'scripts/check.mjs',
      "console.log('vc-ok'); console.error('vc-warn'); process.exitCode = 7;\n");
    const { record } = applyAddCommand(
      ctx, { command: 'node scripts/check.mjs' });
    applyApproveCommand(ctx, record.id);

    // Passing asserts: every check is recorded with its verdict.
    const pass = await runVerifyCommand(ctx, record.id, {
      asserts: { expectExit: 7, expectStdout: 'vc-ok',
        expectStderr: 'vc-warn' },
    });
    assert.equal(pass.asserts.passed, true);
    assert.equal(pass.asserts.checks.length, 3);
    assert.deepEqual(
      pass.asserts.checks.map((c) => c.kind), ['exit', 'stdout', 'stderr']);
    assert.ok(pass.asserts.checks.every((c) => c.matched));

    // Failing asserts stay recorded — the run itself still reports honest
    // status; only the assert verdict flips.
    const fail = await runVerifyCommand(ctx, record.id, {
      asserts: { expectExit: 0, expectStdout: 'never-emitted' },
    });
    assert.equal(fail.code, 7);
    assert.equal(fail.asserts.passed, false);
    assert.equal(fail.asserts.checks[0].matched, false);
    assert.equal(fail.asserts.checks[1].matched, false);

    // No asserts declared: no asserts key at all (absent, not null).
    const plain = await runVerifyCommand(ctx, record.id);
    assert.equal(Object.hasOwn(plain, 'asserts'), false);

    // Assert validation: closed key set, bounded values, literal patterns.
    await assert.rejects(
      runVerifyCommand(ctx, record.id, { asserts: { expectExit: 300 } }),
      (e) => e.code === 'INVALID_VALUE');
    await assert.rejects(
      runVerifyCommand(ctx, record.id, { asserts: { bogus: 'x' } }),
      (e) => e.code === 'INVALID_VERIFY_INPUT');
    await assert.rejects(
      runVerifyCommand(ctx, record.id, { asserts: { expectStdout: 42 } }),
      (e) => e.code === 'INVALID_VALUE');

    // --fail-on-error maps a failed assert to exit 1 even on child exit 0.
    writeFile(dir, 'scripts/ok.mjs', "console.log('vc-ok');\n");
    const okAdd = applyAddCommand(ctx, { command: 'node scripts/ok.mjs' });
    applyApproveCommand(ctx, okAdd.record.id);
    const io = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir,
      okAdd.record.id, '--expect-exit', '1', '--fail-on-error'], io), 1);
    const out = lastJson(io);
    assert.equal(out.code, 0);
    assert.equal(out.asserts.passed, false);
  } finally { cleanup(dir); }
});


test('Windows npm shim resolves through node.exe without shell or .cmd', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows-only shim layout');
    return;
  }
  const { dir, ctx } = bootstrappedMiniCtx();
  const oldPath = process.env.PATH;
  try {
    const shim = writeFile(dir, 'shimbin/npm', '#!/bin/sh\n# fake npm shim\n');
    const entry = writeFile(dir,
      'shimbin/node_modules/npm/bin/npm-cli.js',
      "console.log('npm-shim-ok:'+process.argv.slice(2).join(' '));\n");
    process.env.PATH = `${path.dirname(shim)}${path.delimiter}${oldPath}`;
    const { record } = applyAddCommand(ctx, { command: 'npm run test' });
    applyApproveCommand(ctx, record.id);

    const result = await runVerifyCommand(ctx, record.id);
    assert.equal(result.status, 'exit');
    assert.equal(result.code, 0);
    assert.ok(result.stdout.includes('npm-shim-ok:run test'));
    assert.equal(result.resolvedExe, process.execPath);
    assert.equal(result.pinnedExe, fs.realpathSync(shim));
    assert.equal(result.shimRewrite.shim, fs.realpathSync(shim));
    assert.equal(result.shimRewrite.entrypoint, fs.realpathSync(entry));
    assert.deepEqual(result.resolvedArgv,
      [fs.realpathSync(entry), 'run', 'test']);
  } finally {
    process.env.PATH = oldPath;
    cleanup(dir);
  }
});

test('Windows npm shim fails closed when the CLI entrypoint is absent', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows-only shim layout');
    return;
  }
  const { dir, ctx } = bootstrappedMiniCtx();
  const oldPath = process.env.PATH;
  try {
    const shim = writeFile(dir, 'shimbin/npm', '#!/bin/sh\n# fake npm shim\n');
    process.env.PATH = `${path.dirname(shim)}${path.delimiter}${oldPath}`;
    const { record } = applyAddCommand(ctx, { command: 'npm run test' });
    applyApproveCommand(ctx, record.id);
    await assert.rejects(
      runVerifyCommand(ctx, record.id),
      (e) => e.code === 'VERIFY_EXEC_REJECTED'
        && e.message.includes('cannot map approved npm shim safely'));
  } finally {
    process.env.PATH = oldPath;
    cleanup(dir);
  }
});

// --- CLI plumbing ----------------------------------------------------------

test('unknown verify subcommands, bad arity and stray flags fail', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    assert.equal(await run(['verify', 'frobnicate', '--project', dir], io), 2);
    assert.equal(lastErr(io).code, 'INVALID_ARGS');
    const io2 = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir], io2), 2);
    assert.equal(lastErr(io2).code, 'INVALID_ARGS');
    const io3 = fakeIO();
    assert.equal(await run(
      ['verify', 'list', '--project', dir, '--timeout', '5'], io3), 2);
    assert.equal(lastErr(io3).code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});
