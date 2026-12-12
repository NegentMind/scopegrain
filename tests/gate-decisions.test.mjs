// SPDX-License-Identifier: Apache-2.0
// Gate-decision log (task 553): every `task gate` decision is appended to
// the dedicated log at <paths.state>/gate-decisions.jsonl — legible via
// `memory list --log gate-decisions`, verified (closed schema + hash
// chain) by doctor. Recording may fail without ever inverting the
// decision the gate already computed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { run } from '../src/cli.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { clearActiveTask, setActiveTask } from '../src/core/active.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  appendGateDecision, gateDecisionsPath, GATE_DECISIONS_GENESIS,
  readGateDecisions,
} from '../src/core/gate-decisions.mjs';
import { cleanup, DEFAULT_ANSWERS, fakeIO, writeFile } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function actTask(ctx, scope) {
  const task = createTask(ctx, {
    title: 'gate decisions', contract: 'C', authorContext: 'a', scope,
  });
  transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  return task;
}

test('task gate allow and deny are recorded with task, host, path and decision', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    let io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, 'src', 'a.txt'), '--host', 'devin'], io), 0);
    let out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.decisionLog.recorded, true);
    assert.equal(out.decisionLog.path, '.scopegrain/state/gate-decisions.jsonl');

    io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, 'other', 'a.txt'), '--host', 'devin'], io), 2);
    out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.decisionLog.recorded, true);

    assert.equal(fs.existsSync(gateDecisionsPath(ctx)), true);
    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.malformed.length, 0);
    assert.equal(read.chain.ok, true);
    assert.equal(read.entries.length, 2);
    const [allow, deny] = read.entries;
    assert.equal(allow.taskId, task.id);
    assert.equal(allow.taskSlug, task.slug);
    assert.equal(allow.host, 'devin');
    assert.equal(allow.action, 'edit');
    assert.deepEqual(allow.paths, ['src/a.txt']);
    assert.equal(allow.decision, 'allow');
    assert.equal(allow.error, null);
    assert.equal(deny.decision, 'deny');
    assert.deepEqual(deny.paths, ['other/a.txt']);
    assert.match(deny.reason, /outside/);
    assert.match(allow.hash, /^[0-9a-f]{64}$/);
    assert.equal(deny.prevHash, allow.hash);

    // The existing `memory list` surface reads the same log.
    io = fakeIO();
    assert.equal(await run(
      ['memory', 'list', '--project', dir, '--log', 'gate-decisions',
        '--tail', '10'], io), 0);
    const listed = lastJson(io);
    assert.equal(listed.entries.length, 2);
    assert.equal(listed.entries[1].decision, 'deny');
    assert.equal(listed.chain.ok, true);
  } finally { cleanup(dir); }
});

test('a gate error (no active task) is recorded as decision=error with task=null', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, '-', 'edit',
        '--path', path.join(dir, 'src', 'a.txt'), '--host', 'opencode'], io), 2);
    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.entries.length, 1);
    const [entry] = read.entries;
    assert.equal(entry.decision, 'error');
    assert.equal(entry.taskId, null);
    assert.equal(entry.taskSlug, null);
    assert.equal(entry.host, 'opencode');
    // Task 644(3): a contained absolute path is normalized to the same
    // root-relative form the ok path records (no raw absolute leak).
    assert.deepEqual(entry.paths, ['src/a.txt']);
    assert.equal(entry.error.code, 'INVALID_ARGS');
    assert.match(entry.error.message, /no active task/);
  } finally { cleanup(dir); }
});

test('a recording failure never inverts the gate decision', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    // Simulate an unwritable log: the path is a directory, not a file.
    fs.mkdirSync(gateDecisionsPath(ctx), { recursive: true });
    let io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, 'src', 'a.txt')], io), 0);
    let out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.decisionLog.recorded, false);
    assert.ok(out.decisionLog.error.code);

    io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, 'other', 'a.txt')], io), 2);
    out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.decisionLog.recorded, false);
  } finally { cleanup(dir); }
});

test('concurrent bridge appends do not corrupt lines or the hash chain', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const moduleUrl = pathToFileURL(
      fileURLToPath(new URL('../src/core/gate-decisions.mjs', import.meta.url))).href;
    const script = [
      `import { appendGateDecision } from ${JSON.stringify(moduleUrl)};`,
      `import { resolveContext } from ${JSON.stringify(moduleUrl.replace('gate-decisions.mjs', 'context.mjs'))};`,
      'const ctx = resolveContext({ project: process.argv[2] });',
      'appendGateDecision(ctx, { taskId: null, taskSlug: null, host: \'devin\',',
      '  action: \'edit\', paths: [process.argv[3]], decision: \'allow\',',
      '  reason: null, error: null });',
    ].join('\n');
    const scriptPath = path.join(dir, 'append-one.mjs');
    writeFile(dir, 'append-one.mjs', script);
    const jobs = [];
    for (let i = 0; i < 8; i += 1) {
      jobs.push(new Promise((resolve, reject) => {
        const child = spawn(process.execPath,
          [scriptPath, dir, `src/concurrent-${i}.txt`],
          { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, stderr }));
      }));
    }
    const results = await Promise.all(jobs);
    for (const r of results) assert.equal(r.code, 0, r.stderr);
    const read = readGateDecisions(ctx, { tail: 20 });
    assert.equal(read.malformed.length, 0);
    assert.equal(read.chain.ok, true);
    assert.equal(read.entries.length, 8);
    assert.deepEqual(
      new Set(read.entries.map((e) => e.paths[0])),
      new Set(Array.from({ length: 8 }, (_, i) => `src/concurrent-${i}.txt`)));
  } finally { cleanup(dir); }
});

test('rotation archives a full segment and the chain continues across segments', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    // Seed a full 1000-line segment with correctly chained records
    // (the reader below re-verifies every hash independently), then let
    // the next real append perform the rotation under lock.
    let prevHash = GATE_DECISIONS_GENESIS;
    const seeded = [];
    for (let i = 0; i < 1000; i += 1) {
      const base = {
        schemaVersion: 1, at: '2026-12-11T00:00:00.000Z', taskId: null,
        taskSlug: null, host: 'cli', action: 'edit',
        paths: [`src/rot-${i}.txt`], decision: 'allow', reason: null,
        error: null, prevHash,
      };
      const record = { ...base, hash: canonicalDigest(base) };
      prevHash = record.hash;
      seeded.push(JSON.stringify(record));
    }
    fs.mkdirSync(path.dirname(gateDecisionsPath(ctx)), { recursive: true });
    fs.writeFileSync(gateDecisionsPath(ctx), `${seeded.join('\n')}\n`);
    appendGateDecision(ctx, {
      taskId: null, taskSlug: null, host: 'cli', action: 'edit',
      paths: ['src/after-rotation.txt'], decision: 'deny', reason: null,
      error: null,
    });
    const archiveDir = path.join(
      dir, '.scopegrain', 'state', 'gate-decisions', 'archive');
    const segments = fs.readdirSync(archiveDir)
      .filter((name) => name.endsWith('.jsonl'));
    assert.equal(segments.length, 1);
    const archivedLines = fs.readFileSync(
      path.join(archiveDir, segments[0]), 'utf8').trim().split('\n');
    assert.equal(archivedLines.length, 1000);
    const read = readGateDecisions(ctx, { tail: 5, archives: true });
    assert.equal(read.chain.ok, true);
    assert.equal(read.entries.length, 5);
    assert.equal(read.entries.at(-1).decision, 'deny');
    assert.deepEqual(read.entries.at(-1).paths, ['src/after-rotation.txt']);
  } finally { cleanup(dir); }
});

test('task 644(3): an error entry keeps the raw path only when it escapes the root', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const outside = path.join(dir, '..', 'outside-gate.txt');
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, '-', 'edit',
        '--path', outside, '--host', 'opencode'], io), 2);
    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.entries.length, 1);
    assert.equal(read.entries[0].decision, 'error');
    // Not contained in the root: there is no root-relative form, so the
    // raw value is the evidence of the escape attempt and is kept.
    assert.deepEqual(read.entries[0].paths, [outside]);
  } finally { cleanup(dir); }
});

test('task 644(1): a crash after rotation does not break the chain on the next append', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const seed = (prevHash, p) => {
      const base = {
        schemaVersion: 1, at: '2026-12-11T00:00:00.000Z', taskId: null,
        taskSlug: null, host: 'cli', action: 'edit', paths: [p],
        decision: 'allow', reason: null, error: null, prevHash,
      };
      return { ...base, hash: canonicalDigest(base) };
    };
    const active = gateDecisionsPath(ctx);
    const archiveDir = path.join(
      dir, '.scopegrain', 'state', 'gate-decisions', 'archive');
    fs.mkdirSync(path.dirname(active), { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const first = seed(GATE_DECISIONS_GENESIS, 'src/before-crash-1.txt');
    const second = seed(first.hash, 'src/before-crash-2.txt');
    fs.writeFileSync(active, `${JSON.stringify(first)}\n${JSON.stringify(second)}\n`);
    // Simulate the crash window: the segment was rotated to the archive
    // but the process died before writing the first line of the new
    // segment — no active file exists.
    fs.renameSync(active, path.join(
      archiveDir, 'gate-decisions-2026-12-11T00-00-00-000Z-a1b2c3.jsonl'));
    appendGateDecision(ctx, {
      taskId: null, taskSlug: null, host: 'cli', action: 'edit',
      paths: ['src/after-crash.txt'], decision: 'deny', reason: null,
      error: null,
    });
    let read = readGateDecisions(ctx, { tail: 10, archives: true });
    assert.equal(read.chain.ok, true);
    assert.equal(read.entries.at(-1).prevHash, second.hash);
    assert.deepEqual(read.entries.at(-1).paths, ['src/after-crash.txt']);

    // Same window, variant: an empty active segment was created (open
    // 'a') before the crash. Rotate the post-crash line as segment 2,
    // leave an empty active file, and the next append must still chain
    // from that line's hash, not from genesis.
    const afterCrash = read.entries.at(-1);
    fs.renameSync(active, path.join(
      archiveDir, 'gate-decisions-2026-12-11T00-02-00-000Z-0a1b2c.jsonl'));
    fs.writeFileSync(active, ''); // crash after creating the empty segment
    appendGateDecision(ctx, {
      taskId: null, taskSlug: null, host: 'cli', action: 'edit',
      paths: ['src/after-empty.txt'], decision: 'allow', reason: null,
      error: null,
    });
    read = readGateDecisions(ctx, { tail: 10, archives: true });
    assert.equal(read.chain.ok, true);
    assert.equal(read.entries.at(-1).prevHash, afterCrash.hash);
    assert.deepEqual(read.entries.at(-1).paths, ['src/after-empty.txt']);
  } finally { cleanup(dir); }
});

test('doctor verifies the gate-decision log and flags a tampered chain', async () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit',
        '--path', path.join(dir, 'src', 'a.txt')], io), 0);
    const checkOf = (report) =>
      report.checks.find((c) => c.name === 'gate-decisions');
    let report = runDoctor(ctx, { installRoot });
    assert.equal(checkOf(report).ok, true, checkOf(report).detail);
    assert.match(checkOf(report).detail, /1 gate decision/);

    const file = gateDecisionsPath(ctx);
    const tampered = fs.readFileSync(file, 'utf8')
      .replace('"decision":"allow"', '"decision":"deny"');
    fs.writeFileSync(file, tampered);
    report = runDoctor(ctx, { installRoot });
    assert.equal(checkOf(report).ok, false);
    assert.equal(readGateDecisions(ctx).chain.ok, false);
  } finally { cleanup(dir); }
});

test('appendGateDecision rejects malformed fields', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    assert.throws(() => appendGateDecision(ctx, {
      taskId: null, taskSlug: null, host: 'devin', action: 'edit',
      paths: [], decision: 'maybe', reason: null, error: null,
    }), /decision/);
    assert.throws(() => appendGateDecision(ctx, {
      taskId: 'not-a-uuid', taskSlug: null, host: 'devin', action: 'edit',
      paths: [], decision: 'allow', reason: null, error: null,
    }), /taskId/);
  } finally { cleanup(dir); }
});

test('generated devin bridge decisions land in the log (spawnSync smoke)', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (payload) => spawnSync(
      process.execPath, [bridge, 'devin', 'edit'],
      { encoding: 'utf8', env, input: JSON.stringify(payload) });
    const payload = (p) => ({ tool_name: 'write', tool_input: { file_path: p } });

    const inScope = call(payload(path.join(dir, 'src', 'a.txt')));
    assert.equal(JSON.parse(inScope.stdout).decision, 'approve');
    const outScope = call(payload(path.join(dir, 'other', 'a.txt')));
    assert.equal(JSON.parse(outScope.stdout).decision, 'block');

    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.entries.length, 2);
    assert.deepEqual(
      read.entries.map((e) => [e.host, e.decision, e.paths[0], e.taskSlug]),
      [
        ['devin', 'allow', 'src/a.txt', task.slug],
        ['devin', 'deny', 'other/a.txt', task.slug],
      ]);
    clearActiveTask(ctx);
  } finally { cleanup(dir); }
});
