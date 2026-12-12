// SPDX-License-Identifier: Apache-2.0
// Task 372: provider-neutral sandbox job interface. The local provider is
// a real OS-process adapter built on the semantics verified by spike 367
// (tests/runner-backend-spike.test.mjs): spawn -> wait 'close' -> timeout
// tree-kill (taskkill /T on win32) -> poll pid death; verbatim exit codes
// (on win32 a killed child reports code 1, signal null — never a POSIX
// signal name). Remote/docker providers are DECLARED stubs: every method
// rejects with a typed not-implemented error, never a simulated success.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createLocalSandboxProvider,
  createRemoteSandboxProvider,
  createDockerSandboxProvider,
  SandboxError,
} from '../src/runner/index.mjs';

const NODE = process.execPath;
const IS_WIN = process.platform === 'win32';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg-sandbox372-'));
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
  assert.fail(`${label} pid ${pid} still alive`);
}

function hasCode(code) {
  return (e) => e instanceof SandboxError && e.code === code;
}

test('sandbox372: create+exec propagates exit code and stdout/stderr verbatim', async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    assert.equal(handle.provider, 'local');
    assert.equal(handle.cwd, fs.realpathSync(dir));
    const r = await provider.exec(handle, {
      command: NODE,
      args: ['-e', "process.stdout.write('out-line\\n'); process.stderr.write('err-line'); process.exit(7)"],
    });
    assert.equal(r.status, 'exited');
    assert.equal(r.code, 7);
    assert.equal(r.signal, null);
    assert.equal(r.stdout, 'out-line\n');
    assert.equal(r.stderr, 'err-line');
    assert.equal(r.timedOut, false);
    assert.equal(r.truncated, false);
    assert.ok(r.durationMs >= 0 && r.finishedAt >= r.startedAt);
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: declared env reaches the job; parent secrets do not', async () => {
  const dir = tmpDir();
  process.env.SG372_PARENT_SECRET = 'leak-me-not';
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    const script = "process.stdout.write(String(process.env.SG372_PARENT_SECRET ?? 'absent')"
      + " + '|' + String(process.env.SG372_DECLARED ?? 'absent'))";
    const r = await provider.exec(handle, {
      command: NODE,
      args: ['-e', script],
      env: { SG372_DECLARED: 'declared-value' },
    });
    assert.equal(r.status, 'exited');
    assert.equal(r.stdout, 'absent|declared-value');
    await provider.destroy(handle);
  } finally {
    delete process.env.SG372_PARENT_SECRET;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: timeout kills the process tree and resolves, never hangs', { timeout: 20000 }, async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    const pidFile = path.join(dir, 'grandchild.pid');
    const script = `
      const { spawn } = require('child_process');
      const fs = require('fs');
      const g = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore' });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
      process.stdout.write('partial-ready\\n');
      setTimeout(()=>{},30000);
    `;
    const started = Date.now();
    const r = await provider.exec(handle, {
      command: NODE,
      args: ['-e', script],
      timeoutMs: 400,
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 8000, `exec took ${elapsed}ms (hang?)`);
    assert.equal(r.status, 'timeout');
    assert.equal(r.timedOut, true);
    assert.equal(r.stdout, 'partial-ready\n');
    if (IS_WIN) {
      // win32 kill surfaces as exit 1 with no signal (spike 367).
      assert.equal(r.code, 1);
      assert.equal(r.signal, null);
    }
    assert.ok(Number.isInteger(r.pid) && r.pid > 0);
    await assertPidDead(r.pid, 'timed-out job');
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(Number.isInteger(grandchild) && grandchild > 0);
    await assertPidDead(grandchild, 'grandchild (tree kill)');
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: missing binary resolves spawn-error terminally, no hang', { timeout: 10000 }, async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    const started = Date.now();
    const r = await provider.exec(handle, { command: 'sg-sandbox372-no-such-binary-xyz' });
    assert.ok(Date.now() - started < 5000, 'ENOENT must surface immediately');
    assert.equal(r.status, 'spawn-error');
    assert.equal(r.errorCode, 'ENOENT');
    assert.equal(r.code, null);
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: create with nonexistent cwd/worktree rejects typed', async () => {
  const provider = createLocalSandboxProvider();
  const missing = path.join(os.tmpdir(), 'sg-sandbox372-does-not-exist-xyz');
  await assert.rejects(
    provider.create({ cwd: missing }),
    hasCode('SANDBOX_WORKSPACE_NOT_FOUND'),
  );
  await assert.rejects(
    provider.create({ worktree: missing }),
    hasCode('SANDBOX_WORKSPACE_NOT_FOUND'),
  );
});

test('sandbox372: create with a file as cwd rejects typed', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a-file.txt');
    fs.writeFileSync(file, 'x');
    const provider = createLocalSandboxProvider();
    await assert.rejects(
      provider.create({ cwd: file }),
      hasCode('SANDBOX_WORKSPACE_NOT_DIRECTORY'),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: exec/destroy on unknown or destroyed handle rejects typed', async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    await provider.destroy(handle);
    await assert.rejects(
      provider.exec(handle, { command: NODE, args: ['-e', ''] }),
      hasCode('SANDBOX_HANDLE_NOT_FOUND'),
    );
    await assert.rejects(provider.destroy(handle), hasCode('SANDBOX_HANDLE_NOT_FOUND'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: invalid job specs reject typed', async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    await assert.rejects(
      provider.exec(handle, { command: '' }),
      hasCode('SANDBOX_INVALID_JOB'),
    );
    await assert.rejects(
      provider.exec(handle, { command: NODE, timeoutMs: -5 }),
      hasCode('SANDBOX_INVALID_JOB'),
    );
    await assert.rejects(
      provider.exec(handle, { command: NODE, args: 'not-an-array' }),
      hasCode('SANDBOX_INVALID_JOB'),
    );
    await assert.rejects(
      provider.create({}),
      hasCode('SANDBOX_INVALID_SPEC'),
    );
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: output is bounded and truncation is declared', async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    const r = await provider.exec(handle, {
      command: NODE,
      args: ['-e', "process.stdout.write('x'.repeat(1000))"],
      maxOutputBytes: 16,
    });
    assert.equal(r.status, 'exited');
    assert.ok(r.stdout.length <= 16, `stdout length ${r.stdout.length} exceeds bound`);
    assert.equal(r.truncated, true);
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: local lifecycle ops without container semantics reject typed unsupported', async () => {
  const dir = tmpDir();
  try {
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: dir });
    await assert.rejects(provider.pause(handle), hasCode('SANDBOX_OPERATION_NOT_SUPPORTED'));
    await assert.rejects(provider.checkpoint(handle), hasCode('SANDBOX_OPERATION_NOT_SUPPORTED'));
    await assert.rejects(provider.restore(handle, 'cp-1'), hasCode('SANDBOX_OPERATION_NOT_SUPPORTED'));
    // Task 416: sync is now the declared host-side sandbox->host diff
    // operation; an undeclared call (no direction/destination) rejects
    // typed invalid-spec instead of unsupported. pause/checkpoint/
    // restore above keep their 372 unsupported semantics untouched.
    await assert.rejects(provider.sync(handle, {}), hasCode('SANDBOX_SYNC_INVALID_SPEC'));
    await provider.destroy(handle);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandbox372: remote provider is a declared stub — every op rejects typed not-implemented', async () => {
  const provider = createRemoteSandboxProvider({ endpoint: 'ssh://example.invalid' });
  assert.equal(provider.name, 'remote');
  const fakeHandle = { id: 'h-1', provider: 'remote' };
  await assert.rejects(provider.create({ cwd: os.tmpdir() }), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
  await assert.rejects(
    provider.exec(fakeHandle, { command: NODE }),
    hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'),
  );
  await assert.rejects(provider.pause(fakeHandle), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
  await assert.rejects(provider.checkpoint(fakeHandle), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
  await assert.rejects(provider.restore(fakeHandle, 'cp-1'), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
  await assert.rejects(provider.sync(fakeHandle, {}), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
  await assert.rejects(provider.destroy(fakeHandle), hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'));
});

test('sandbox372: docker provider is a declared stub when Docker is not wired (skip-style)', async () => {
  const provider = createDockerSandboxProvider();
  assert.equal(provider.name, 'docker');
  await assert.rejects(
    provider.create({ cwd: os.tmpdir() }),
    hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'),
  );
  await assert.rejects(
    provider.exec({ id: 'h-1', provider: 'docker' }, { command: NODE }),
    hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'),
  );
});
