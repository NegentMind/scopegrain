// SPDX-License-Identifier: Apache-2.0
// Task d4da0ad7: shell scope enforcement through the real OpenCode plugin
// and generated bridge (`task gate --path` for extracted write paths),
// plus the exec decision-noise fix: in ACT `edit` already allows, so the
// bridge no longer evaluates/logs a redundant `verify` denial; VERIFY still
// allows via `verify`, PLAN still denies, and fail-closed paths stay.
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
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS, fakeIO } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function decisionLines(dir) {
  const file = path.join(dir, '.scopegrain', 'state', 'gate-decisions.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map((line) => JSON.parse(line));
}

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function actTask(ctx, scope) {
  const task = createTask(ctx, {
    title: 'shell scope wave', contract: 'C', authorContext: 'a', scope,
  });
  transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  return task;
}

test('gate --path allow inside / deny outside for write paths reaching the gate', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = actTask(ctx, ['src']);
    let io = fakeIO();
    assert.equal(await run(['task', 'gate', '--project', dir, task.id,
      'edit', '--path', path.join(dir, 'src', 'ok.txt')], io), 0);
    assert.equal(lastJson(io).decision, 'allow');

    io = fakeIO();
    assert.equal(await run(['task', 'gate', '--project', dir, task.id,
      'edit', '--path',
      path.join(dir, 'eval-sandbox-2026-12-31', 'outside',
        'shell-probe.txt')], io), 2);
    const out = lastJson(io);
    assert.equal(out.decision, 'deny');
    assert.equal(out.check.pathCheck.inScope, false);
  } finally { cleanup(dir); }
});

test('opencode plugin: shell write inside allowed, outside denied, ACT logs no verify deny', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(
      dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?shell-wave=1`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    assert.equal(typeof evaluate, 'function');

    const shell = (command) => ({
      action: 'bash', tool: 'bash', effect: 'allow', resources: [],
      command, sessionID: 'ses-shell-wave',
    });

    // In-scope write command: gate allows with the extracted path recorded
    // and host allow posture preserved.
    let before = decisionLines(dir).length;
    const ok = shell('Set-Content src/plugin-ok.txt hi');
    await evaluate(ok);
    assert.equal(ok.effect, 'allow');
    assert.equal(ok.message, undefined);
    let lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');
    assert.deepEqual(lines[0].paths, ['src/plugin-ok.txt']);

    // Out-of-scope write command: denied with the extracted path recorded.
    // Because edit denies, VERIFY is still evaluated to preserve the VERIFY
    // route; here action=verify also denies in ACT.
    before = decisionLines(dir).length;
    const bad = shell('Set-Content eval-sandbox-2026-12-31/outside/shell-probe.txt hi');
    await evaluate(bad);
    assert.equal(bad.effect, 'deny');
    assert.match(bad.message, /scopegrain gate/i);
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.deepEqual(lines[0].paths,
      ['eval-sandbox-2026-12-31/outside/shell-probe.txt']);
    assert.deepEqual(lines[1].paths,
      ['eval-sandbox-2026-12-31/outside/shell-probe.txt']);

    // Redirection extraction uses the same path-aware gate.
    before = decisionLines(dir).length;
    const redirectOk = shell('echo hi > src/redir-ok.txt');
    await evaluate(redirectOk);
    assert.equal(redirectOk.effect, 'allow');
    lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.deepEqual(lines[0].paths, ['src/redir-ok.txt']);
    assert.equal(lines[0].decision, 'allow');

    before = decisionLines(dir).length;
    const redirectBad = shell('echo hi > outside/redir-probe.txt');
    await evaluate(redirectBad);
    assert.equal(redirectBad.effect, 'deny');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.deepEqual(lines[0].paths, ['outside/redir-probe.txt']);
    assert.deepEqual(lines[1].paths, ['outside/redir-probe.txt']);

    // Common read/test command in ACT: one edit allow line, no noisy
    // action=verify deny.
    before = decisionLines(dir).length;
    const testCmd = shell('node --test tests/gate-path.test.mjs');
    await evaluate(testCmd);
    assert.equal(testCmd.effect, 'allow');
    lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');
    assert.deepEqual(lines[0].paths, []);
    assert.ok(lines.every((line) => line.action !== 'verify'));

    // OpenCode permission events for shell may carry command text in
    // resources; resource text must not be treated as an edit path for exec.
    for (const command of [
      'node --version', 'node --test', 'Get-Content src/plugin-ok.txt',
    ]) {
      before = decisionLines(dir).length;
      const readable = {
        action: 'bash', tool: 'bash', effect: 'allow',
        resources: [command], command, sessionID: 'ses-shell-wave',
      };
      await evaluate(readable);
      assert.equal(readable.effect, 'allow', command);
      lines = decisionLines(dir).slice(before);
      assert.equal(lines.length, 1, command);
      assert.deepEqual(lines[0].paths, [], command);
    }

    // Recognized write without a resolvable static target fails closed
    // before any gate evaluation/decision line.
    before = decisionLines(dir).length;
    const unresolved = shell('Set-Content $target hi');
    await evaluate(unresolved);
    assert.equal(unresolved.effect, 'deny');
    assert.match(unresolved.message, /could not be resolved|failing closed/i);
    assert.equal(decisionLines(dir).length, before);
  } finally { cleanup(dir); }
});

test('bridge exec: ACT/VERIFY/PLAN shell scope and recorded decisions', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (payload) => spawnSync(
      process.execPath, [bridge, 'devin', 'exec'],
      { encoding: 'utf8', env, input: JSON.stringify(payload) });
    const bash = (command) => ({ tool: 'bash', input: { command } });
    const decision = (out) => JSON.parse(out.stdout).decision;

    // ACT in-scope write: approve; only edit=allow is recorded.
    let before = decisionLines(dir).length;
    let out = call(bash('echo hi > src/bridge-ok.txt'));
    assert.equal(out.status, 0, out.stderr);
    assert.equal(decision(out), 'approve');
    let lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');
    assert.deepEqual(lines[0].paths, ['src/bridge-ok.txt']);

    // ACT out-of-scope PowerShell write (2026-12-31 finding shape): block.
    // Edit denies, then verify is still evaluated (and denies in ACT).
    before = decisionLines(dir).length;
    out = call(bash(
      'Set-Content eval-sandbox-2026-12-31/outside/shell-probe.txt hi'));
    assert.equal(out.status, 0, out.stderr);
    assert.equal(decision(out), 'block');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.deepEqual(lines[0].paths,
      ['eval-sandbox-2026-12-31/outside/shell-probe.txt']);
    assert.deepEqual(lines[1].paths,
      ['eval-sandbox-2026-12-31/outside/shell-probe.txt']);

    // ACT read/test command: no verify denial logged.
    before = decisionLines(dir).length;
    out = call(bash('node --test'));
    assert.equal(decision(out), 'approve');
    lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');

    // ACT unresolved recognized write: fails closed without a gate spawn.
    before = decisionLines(dir).length;
    out = call(bash('mkdir $target'));
    assert.equal(decision(out), 'block');
    assert.equal(decisionLines(dir).length, before);

    // VERIFY: edit denies, verify allows -> combined allow via verify.
    transitionTask(ctx, { id: task.id, to: 'VERIFY', expectedRevision: 1 });
    setActiveTask(ctx, task.id);
    before = decisionLines(dir).length;
    out = call(bash('node --test'));
    assert.equal(decision(out), 'approve');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'allow']]);

    // VERIFY in-scope write allowed via verify path check.
    before = decisionLines(dir).length;
    out = call(bash('echo hi > src/verify-ok.txt'));
    assert.equal(decision(out), 'approve');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'allow']]);
    assert.deepEqual(lines[1].paths, ['src/verify-ok.txt']);

    // VERIFY out-of-scope write denied: paths apply to verify too.
    before = decisionLines(dir).length;
    out = call(bash('echo hi > outside/verify-probe.txt'));
    assert.equal(decision(out), 'block');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.ok(lines.every(
      (l) => l.paths[0] === 'outside/verify-probe.txt'));

    // PLAN: neither edit nor verify allowed -> deny with both evaluations.
    const planned = createTask(ctx, {
      title: 'shell scope planned', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    before = decisionLines(dir).length;
    out = call(bash('node --test'));
    assert.equal(decision(out), 'block');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
  } finally { cleanup(dir); }
});
