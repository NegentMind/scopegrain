// SPDX-License-Identifier: Apache-2.0
// Path-aware gate (task 552): the bridge extracts the edited path from the
// host hook payload and `task gate --path` contrasts it against the active
// task's declared scope. Regression for smoke 541: an out-of-scope edit
// with an ACT task was approved because no path reached the gate.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { run } from '../src/cli.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { clearActiveTask, setActiveTask } from '../src/core/active.mjs';
import { DEFAULT_ANSWERS, cleanup, fakeIO } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function actTask(ctx, scope) {
  const task = createTask(ctx, {
    title: 'gate path', contract: 'C', authorContext: 'a', scope,
  });
  transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  return task;
}

test('task gate --path allows an in-scope edit and denies out-of-scope', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    const inScope = path.join(dir, 'src', 'a.txt');
    let io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit', '--path', inScope], io), 0);
    let out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.check.pathCheck.inScope, true);

    const outScope = path.join(dir, 'other', 'a.txt');
    io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit', '--path', outScope], io), 2);
    out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.check.pathCheck.inScope, false);
    assert.match(out.check.pathCheck.reason, /scope/);
  } finally { cleanup(dir); }
});

test('task gate --path denies escapes outside the project root', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    for (const p of [
      path.join(dir, '..', 'escape.txt'),
      '../escape.txt',
      path.join(path.parse(dir).root, 'outside.txt'),
    ]) {
      const io = fakeIO();
      assert.equal(await run(
        ['task', 'gate', '--project', dir, task.id, 'edit', '--path', p], io), 2,
      `path ${p} must be denied`);
      assert.equal(lastJson(io).decision, 'deny');
    }
    // Project-relative paths resolve against the root.
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit', '--path', 'src/a.txt'], io), 0);
  } finally { cleanup(dir); }
});

test('task gate --path denies when the task declares no scope', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, []);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit', '--path',
        path.join(dir, 'src', 'a.txt')], io), 2);
    assert.equal(lastJson(io).decision, 'deny');
  } finally { cleanup(dir); }
});

test('task gate without --path keeps the degraded action-only behaviour', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'gate', '--project', dir, task.id, 'edit'], io), 0);
    const out = lastJson(io);
    assert.equal(out.decision, 'allow');
    assert.equal(out.check.pathCheck, undefined);
  } finally { cleanup(dir); }
});

test('generated devin bridge contrasts the stdin payload path', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    // Real installation (not the mini fixture): the generated bridge
    // spawns the real bin/scopegrain.mjs, as in gate-channel.test.mjs.
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (host, payload) => spawnSync(
      process.execPath, [bridge, host, 'edit'],
      { encoding: 'utf8', env, input: JSON.stringify(payload) });
    const payload = (p) => ({ tool_name: 'write', tool_input: { file_path: p } });

    const inScope = call('devin', payload(path.join(dir, 'src', 'a.txt')));
    assert.equal(inScope.status, 0, inScope.stderr);
    assert.equal(JSON.parse(inScope.stdout).decision, 'approve');

    const outScope = call('devin', payload(path.join(dir, 'other', 'a.txt')));
    assert.equal(outScope.status, 0, outScope.stderr);
    assert.equal(JSON.parse(outScope.stdout).decision, 'block');

    // No path in the payload: declared degradation (action-only decision).
    const noPath = call('devin', { tool_name: 'write', tool_input: {} });
    assert.equal(JSON.parse(noPath.stdout).decision, 'approve');

    // Antigravity shares the bridge contract.
    const antiOut = call('antigravity', payload(path.join(dir, 'other', 'a.txt')));
    assert.equal(JSON.parse(antiOut.stdout).decision, 'deny');

    clearActiveTask(ctx);
    const noActive = call('devin', payload(path.join(dir, 'src', 'a.txt')));
    assert.equal(JSON.parse(noActive.stdout).decision, 'block');
  } finally { cleanup(dir); }
});

test('opencode plugin forwards evaluate resources and execute.before filePath', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(pathToFileURL(pluginPath).href)).default;
    let evaluate;
    await plugin.setup({
      permission: {
        hook: async (name, fn) => { evaluate = fn; },
      },
    });
    const inScope = {
      action: 'edit', effect: 'ask',
      resources: [path.join(dir, 'src', 'a.txt')],
    };
    await evaluate(inScope);
    assert.equal(inScope.effect, 'ask'); // allow does not weaken host ask

    const outScope = {
      action: 'edit', effect: 'ask',
      resources: [path.join(dir, 'other', 'a.txt')],
    };
    await evaluate(outScope);
    assert.equal(outScope.effect, 'deny');

    // execute.before fallback: registration rejects evaluate, tool hook
    // receives {tool, input:{filePath}}.
    let before;
    await plugin.setup({
      permission: { hook: async () => { throw new Error('evaluate unavailable'); } },
      tool: {
        hook: async (name, fn) => { before = fn; },
      },
    });
    assert.equal(typeof before, 'function');
    before({
      tool: 'write',
      input: { filePath: path.join(dir, 'src', 'a.txt') },
    }); // in-scope: must not throw
    assert.throws(() => before({
      tool: 'write',
      input: { filePath: path.join(dir, 'other', 'a.txt') },
    }), /scopegrain gate/);
  } finally { cleanup(dir); }
});
