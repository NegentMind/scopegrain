// SPDX-License-Identifier: Apache-2.0
// SPIKE 367 (disposable experiment, NOT runner code): real-process evidence
// for the executor backend's wait()/lifecycle substrate on win32 — spawn,
// wait with timeout, termination, exit codes, cross-process interrupt and
// tree cleanup (taskkill /T). The OpenCode HTTP semantics (session create,
// prompt queue, experimental wait, permission reply, cost probe) are NOT
// exercised here: no service was started and no @opencode/client was
// installed. See resources/experimental/references/opencode-backend-executor.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const NODE = process.execPath;
const IS_WIN = process.platform === 'win32';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg-spike367-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

// Attach collectors; resolve on 'close' (stdio fully flushed) with the
// code/signal pair exactly as Node reports them on this platform.
function observe(child) {
  const started = Date.now();
  const out = { stdout: '', stderr: '' };
  child.stdout?.on('data', (d) => { out.stdout += d; });
  child.stderr?.on('data', (d) => { out.stderr += d; });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({
      code, signal, elapsedMs: Date.now() - started, ...out,
    }));
  });
  return { done, started };
}

function killTree(pid) {
  if (IS_WIN) {
    return spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });
  }
  try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
  return { status: 0, stdout: '', stderr: '' };
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function assertPidDead(pid, label) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${label} pid ${pid} still alive after tree kill`);
}

const SLEEPER = 'setTimeout(()=>{},30000)';
// Parent that spawns a grandchild sleeper, records both pids, then idles.
const TREE_PARENT = `
const { spawn } = require('child_process');
const fs = require('fs');
const g = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore' });
fs.writeFileSync(process.argv[1], JSON.stringify({ parent: process.pid, grandchild: g.pid }));
setTimeout(()=>{},30000);
`;

test('spike367: spawn+wait propagates exit 0 and stdout', async () => {
  const child = spawn(NODE, ['-e', "process.stdout.write('spike-ok')"], { stdio: ['ignore', 'pipe', 'pipe'] });
  const { done } = observe(child);
  const r = await done;
  assert.equal(r.code, 0);
  assert.equal(r.signal, null);
  assert.equal(r.stdout, 'spike-ok');
  assert.ok(r.elapsedMs < 5000, `elapsed ${r.elapsedMs}ms`);
});

test('spike367: non-zero exit code and stderr propagate', async () => {
  const child = spawn(NODE, ['-e', "process.stderr.write('boom'); process.exit(7)"], { stdio: ['ignore', 'pipe', 'pipe'] });
  const { done } = observe(child);
  const r = await done;
  assert.equal(r.code, 7);
  assert.equal(r.signal, null);
  assert.equal(r.stderr, 'boom');
});

test('spike367: spawn of a missing binary surfaces ENOENT, no hang', async () => {
  const child = spawn('sg-spike367-no-such-binary-xyz', [], { stdio: ['ignore', 'pipe', 'pipe'] });
  const { done } = observe(child);
  await assert.rejects(done, (e) => e.code === 'ENOENT');
});

test('spike367: wait with timeout terminates the sleeper (no orphan)', async (t) => {
  const child = spawn(NODE, ['-e', `process.stdout.write('partial-ready\\n'); ${SLEEPER}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const { done } = observe(child);
  const pid = child.pid;
  assert.ok(Number.isInteger(pid) && pid > 0);
  const killTimer = setTimeout(() => { killTree(pid); }, 400);
  const r = await done;
  clearTimeout(killTimer);
  assert.ok(r.elapsedMs >= 300 && r.elapsedMs < 5000, `elapsed ${r.elapsedMs}ms`);
  // win32 taskkill /F: Node reports exit code 1, signal null (no SIGTERM semantics).
  if (IS_WIN) assert.equal(r.signal, null);
  assert.equal(r.stdout, 'partial-ready\n');
  t.diagnostic(`timeout-kill observed: ${JSON.stringify({ code: r.code, signal: r.signal, elapsedMs: r.elapsedMs, platform: process.platform })}`);
  await assertPidDead(pid, 'sleeper');
});

test('spike367: interrupt from another process resolves the wait', async (t) => {
  const dir = tmpDir();
  try {
    const pidFile = path.join(dir, 'pid.txt');
    const script = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${SLEEPER}`;
    const child = spawn(NODE, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    const { done } = observe(child);
    // Wait until the child itself reports readiness (cross-process signal).
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(fs.existsSync(pidFile), 'child never wrote its pid file');
    const victim = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.equal(victim, child.pid);
    const killer = spawnSync(IS_WIN ? 'taskkill' : 'kill',
      IS_WIN ? ['/PID', String(victim), '/F'] : ['-9', String(victim)], { encoding: 'utf8' });
    assert.equal(killer.status, 0, `killer failed: ${killer.stderr}`);
    const r = await done;
    t.diagnostic(`cross-process-kill observed: ${JSON.stringify({ code: r.code, signal: r.signal, elapsedMs: r.elapsedMs, platform: process.platform })}`);
    assert.ok(r.elapsedMs < 5000, `elapsed ${r.elapsedMs}ms`);
    await assertPidDead(victim, 'cross-process victim');
  } finally { cleanup(dir); }
});

test('spike367: taskkill /T kills the whole tree (parent + grandchild)', { skip: !IS_WIN }, async (t) => {
  const dir = tmpDir();
  try {
    const pidFile = path.join(dir, 'pids.json');
    const child = spawn(NODE, ['-e', TREE_PARENT, pidFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    const { done } = observe(child);
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(pidFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(fs.existsSync(pidFile), 'tree parent never wrote pids');
    const { parent, grandchild } = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
    assert.equal(parent, child.pid);
    assert.ok(pidAlive(grandchild), 'grandchild should be alive before kill');
    const tk = killTree(parent);
    assert.equal(tk.status, 0, `taskkill failed: ${tk.stderr}`);
    const r = await done;
    t.diagnostic(`tree-kill observed: ${JSON.stringify({ code: r.code, signal: r.signal, elapsedMs: r.elapsedMs, platform: process.platform })}`);
    assert.ok(r.elapsedMs < 5000, `elapsed ${r.elapsedMs}ms`);
    await assertPidDead(parent, 'tree parent');
    await assertPidDead(grandchild, 'tree grandchild');
  } finally { cleanup(dir); }
});
