// SPDX-License-Identifier: Apache-2.0
// Task 410: per-task backend routing (local/ssh/cloud) over the task-372
// sandbox interface. The choice travels in the task/plan record (never a
// global config) and the runner respects it without silent downgrade:
// an unavailable or not-implemented backend blocks with a typed routing
// error; nothing is relocated to local and nothing executes unresolved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BackendRoutingError,
  SandboxError,
  createSandboxForTask,
  extractBackendRule,
  normalizeBackendRule,
  resolveBackendForTask,
  runJobForTask,
} from '../src/runner/index.mjs';

const NODE = process.execPath;

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg-routing410-'));
}

function routingError(code) {
  return (e) => e instanceof BackendRoutingError && e.code === code;
}

// Spy provider implementing the sandbox shape; records every call so a
// test can prove a blocked path touched no provider at all.
function spyProvider(name) {
  const calls = { create: 0, exec: 0, destroy: 0 };
  return {
    name,
    calls,
    async create() {
      calls.create += 1;
      return { id: `${name}-handle`, provider: name };
    },
    async exec() {
      calls.exec += 1;
      return {
        status: 'exited', code: 0, signal: null, stdout: `${name}-ran`,
        stderr: '', truncated: false, timedOut: false, errorCode: null,
        pid: null, startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(), durationMs: 1,
      };
    },
    async destroy() {
      calls.destroy += 1;
      return { id: `${name}-handle`, destroyed: true };
    },
  };
}

test('routing410: undeclared task backend resolves to local by default (real provider runs)', async () => {
  const dir = tmpDir();
  try {
    const resolved = resolveBackendForTask({ task: { title: 'no backend declared' } });
    assert.equal(resolved.backend, 'local');
    assert.equal(resolved.providerName, 'local');
    assert.equal(resolved.endpoint, null);

    const out = await runJobForTask({
      task: { title: 'no backend declared' },
      spec: { cwd: dir },
      job: { command: NODE, args: ['-e', "process.stdout.write('on-local')"] },
    });
    assert.equal(out.backend, 'local');
    assert.equal(out.result.status, 'exited');
    assert.equal(out.result.stdout, 'on-local');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('routing410: explicit local declaration and remote alias normalize', () => {
  assert.deepEqual(normalizeBackendRule({ backend: ' LOCAL ' }), { backend: 'local', endpoint: null });
  assert.deepEqual(
    normalizeBackendRule({ backend: 'remote', endpoint: 'ssh://host.invalid' }),
    { backend: 'ssh', endpoint: 'ssh://host.invalid' },
  );
  assert.deepEqual(normalizeBackendRule(undefined), { backend: 'local', endpoint: null });
  assert.equal(extractBackendRule({}), null);
  assert.deepEqual(
    extractBackendRule({ routing: { backend: 'cloud', endpoint: 'acct-1' } }),
    { backend: 'cloud', endpoint: 'acct-1' },
  );
});

test('routing410: task declaration beats project default; project default fills an undeclared task', async () => {
  const local = spyProvider('local');
  const cloud = spyProvider('cloud');
  const providers = { local, cloud };

  const fromProject = await runJobForTask({
    task: {},
    project: { backend: 'cloud', endpoint: 'acct-1' },
    providers,
    spec: { cwd: '.' },
    job: { command: NODE },
  });
  assert.equal(fromProject.backend, 'cloud');
  assert.equal(fromProject.result.stdout, 'cloud-ran');
  assert.equal(cloud.calls.exec, 1);
  assert.equal(local.calls.create, 0);

  const fromTask = resolveBackendForTask({
    task: { backend: 'local' },
    project: { backend: 'cloud', endpoint: 'acct-1' },
    providers,
  });
  assert.equal(fromTask.backend, 'local');
  assert.equal(fromTask.provider, local);
});

test('routing410: ssh declared -> stub NOT_IMPLEMENTED surfaces as typed routing error, local never touched', async () => {
  const local = spyProvider('local');
  const dir = tmpDir();
  try {
    await assert.rejects(
      createSandboxForTask({
        task: { backend: 'ssh', endpoint: 'ssh://example.invalid' },
        providers: { local },
        spec: { cwd: dir },
      }),
      (e) => e instanceof BackendRoutingError
        && e.code === 'BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED'
        && e.requestedBackend === 'ssh'
        && e.providerName === 'remote'
        && e.causeCode === 'SANDBOX_PROVIDER_NOT_IMPLEMENTED',
    );
    assert.equal(local.calls.create, 0, 'blocked ssh must never fall back to local create');
    assert.equal(local.calls.exec, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('routing410: cloud declared with no provider wired -> typed unavailable error, nothing executes', async () => {
  const local = spyProvider('local');
  const ssh = spyProvider('remote');
  assert.throws(
    () => resolveBackendForTask({
      task: { backend: 'cloud' },
      providers: { local, ssh },
    }),
    routingError('BACKEND_ROUTING_BACKEND_UNAVAILABLE'),
  );
  await assert.rejects(
    runJobForTask({
      task: { backend: 'cloud', endpoint: 'acct-9' },
      providers: { local, ssh },
      spec: { cwd: '.' },
      job: { command: NODE },
    }),
    routingError('BACKEND_ROUTING_BACKEND_UNAVAILABLE'),
  );
  assert.equal(local.calls.create, 0);
  assert.equal(local.calls.exec, 0);
  assert.equal(ssh.calls.create, 0);
  assert.equal(ssh.calls.exec, 0);
});

test('routing410: when a cloud provider is registered, the same declaration routes to it (availability-driven)', async () => {
  const cloud = spyProvider('cloud');
  const out = await runJobForTask({
    task: { backend: 'cloud', endpoint: 'acct-1' },
    providers: { cloud },
    spec: { cwd: '.' },
    job: { command: NODE },
  });
  assert.equal(out.backend, 'cloud');
  assert.equal(out.result.stdout, 'cloud-ran');
});

test('routing410: invalid rules reject typed as configuration errors', () => {
  const invalid = [
    { backend: 'docker' },
    { backend: '' },
    { backend: 42 },
    { backend: 'ssh' }, // ssh requires a declared endpoint host
    { backend: 'ssh', endpoint: '  ' },
    { backend: 'local', endpoint: 'nowhere' }, // local accepts no endpoint
    { backend: 'ssh', endpoint: 'ssh://h.invalid', fallback: 'local' }, // no downgrade keys
    { endpoint: 'ssh://h.invalid' }, // rule object without backend
  ];
  for (const rule of invalid) {
    assert.throws(
      () => normalizeBackendRule(rule),
      routingError('BACKEND_ROUTING_INVALID_RULE'),
      `rule should be invalid: ${JSON.stringify(rule)}`,
    );
  }
  // Ambiguous double declaration in one record is a configuration error.
  assert.throws(
    () => extractBackendRule({ backend: 'local', routing: { backend: 'ssh', endpoint: 'ssh://h.invalid' } }),
    routingError('BACKEND_ROUTING_INVALID_RULE'),
  );
  // Non-object records are invalid when a declaration is attempted via routing.
  assert.throws(
    () => extractBackendRule({ routing: 7 }),
    routingError('BACKEND_ROUTING_INVALID_RULE'),
  );
});

test('routing410: invalid rule executes nothing on any provider', async () => {
  const local = spyProvider('local');
  const ssh = spyProvider('remote');
  const cloud = spyProvider('cloud');
  const providers = { local, ssh, cloud };
  await assert.rejects(
    runJobForTask({
      task: { backend: 'carrier-pigeon' },
      providers,
      spec: { cwd: '.' },
      job: { command: NODE },
    }),
    routingError('BACKEND_ROUTING_INVALID_RULE'),
  );
  for (const provider of [local, ssh, cloud]) {
    assert.equal(provider.calls.create, 0);
    assert.equal(provider.calls.exec, 0);
  }
});

test('routing410: no path executes when provider create rejects not-implemented (exec never reached)', async () => {
  const ssh = spyProvider('remote');
  ssh.create = async () => {
    ssh.calls.create += 1;
    throw new SandboxError(
      'SANDBOX_PROVIDER_NOT_IMPLEMENTED',
      'remote sandbox provider is a declared stub: create is not implemented in this slice',
    );
  };
  await assert.rejects(
    runJobForTask({
      task: { backend: 'ssh', endpoint: 'ssh://h.invalid' },
      providers: { ssh },
      spec: { cwd: '.' },
      job: { command: NODE },
    }),
    routingError('BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED'),
  );
  assert.equal(ssh.calls.create, 1);
  assert.equal(ssh.calls.exec, 0, 'exec must never run without a resolved backend sandbox');
});

test('routing410: non-not-implemented provider failures propagate unwrapped (not masked as routing)', async () => {
  const local = spyProvider('local');
  local.create = async () => {
    throw new SandboxError('SANDBOX_WORKSPACE_NOT_FOUND', 'sandbox workspace does not exist: /nope');
  };
  await assert.rejects(
    createSandboxForTask({
      task: { backend: 'local' },
      providers: { local },
      spec: { cwd: os.tmpdir() },
    }),
    (e) => e instanceof SandboxError && e.code === 'SANDBOX_WORKSPACE_NOT_FOUND',
  );
});
