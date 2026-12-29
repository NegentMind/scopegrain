// SPDX-License-Identifier: Apache-2.0
// Gate bridge hardening (task 643), derived from the non-blocking
// optionals of the 552/554 review:
//  1. A non-empty stdin that is not valid JSON must fail closed
//     instead of degrading to an action-only decision. Empty (or
//     whitespace-only / TTY) stdin stays "no payload": the declared
//     552 degradation. Claude's manual proposal never invokes this
//     bridge (its shell wrapper calls `task gate` directly and does
//     not parse stdin), and the OpenCode plugin always sends
//     JSON.stringify output, so no legitimate caller is affected.
//  2. More than 8 extracted paths get an explicit decision: every
//     path is evaluated inside one shared bridge deadline; running
//     out of budget denies fail-closed. No path past the 8th is ever
//     silently ignored.
//  3. OpenCode plugin + real generated bridge with an evaluate event
//     that carries no resources (or an execute.before input without
//     paths): the declared degradation is an action/active-task-only
//     decision, still journaled by 553 with host=opencode.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { clearActiveTask, setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function actTask(ctx, scope) {
  const task = createTask(ctx, {
    title: 'gate bridge hardening', contract: 'C', authorContext: 'a', scope,
  });
  transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  return task;
}

function decisionLines(dir) {
  const file = path.join(dir, '.scopegrain', 'state', 'gate-decisions.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l));
}

test('subcase 1: non-empty illegible stdin blocks fail-closed on every bridge host', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const call = (host, raw) => spawnSync(
      process.execPath, [bridge, host, 'edit'],
      { encoding: 'utf8', env, input: raw });

    // ACT + in-scope action would approve action-only; illegible stdin
    // must NOT reach that degraded decision.
    const before = decisionLines(dir).length;
    const devin = call('devin', 'this is not json {');
    assert.equal(devin.status, 0, devin.stderr);
    const devinOut = JSON.parse(devin.stdout);
    assert.equal(devinOut.decision, 'block');
    assert.match(devinOut.reason, /not valid JSON|stdin/i);
    assert.equal(JSON.parse(call('antigravity', 'not json').stdout).decision, 'deny');
    assert.equal(JSON.parse(call('opencode', 'not json').stdout).decision, 'deny');
    // No gate evaluation happened, so 553 writes no line for it.
    assert.equal(decisionLines(dir).length, before);

    // Empty / whitespace stdin is still "no payload": declared
    // action-only degradation (ACT allows edit).
    assert.equal(JSON.parse(call('devin', '').stdout).decision, 'approve');
    assert.equal(JSON.parse(call('devin', '  \n ').stdout).decision, 'approve');
    assert.equal(
      JSON.parse(call('devin', JSON.stringify({ tool_input: {} })).stdout).decision,
      'approve');
  } finally { cleanup(dir); }
});

test('subcase 2: paths past the 8th are evaluated too, never silently ignored', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    // Use the bridge's documented test seam (injected deadline) so nine real
    // gate spawns are not pressed against the production 8 s budget under a
    // loaded machine; the decision logic and child processes are the same.
    // Declared boundary of this subcase: >8 paths are exercised through
    // evaluateAll (real child gates) rather than through the CLI process's
    // extractPaths/emit wrapper; CLI extract+emit remains covered by
    // subcase 1, 644(2) and subcase 3. Production still uses the 8 s shared
    // budget and fails closed when it expires mid-list.
    const bridgeModule = await import(pathToFileURL(bridge).href);
    const evaluateResources = (resources) => bridgeModule.evaluateAll(
      'edit', resources, 'devin', 120_000);
    const inScope = (n) => path.join(dir, 'src', `f${n}.txt`);
    const outScope = path.join(dir, 'other', 'escape.txt');

    // 8 in-scope + 1 out-of-scope as the 9th: strictest wins.
    const nine = [
      ...Array.from({ length: 8 }, (_, i) => inScope(i)), outScope,
    ];
    const blocked = evaluateResources(nine);
    assert.notEqual(blocked.kind, 'allow',
      `out-of-scope 9th path must not be ignored: ${blocked.reason}`);

    // 9 in-scope paths: evaluated, all approve.
    const nineOk = Array.from({ length: 9 }, (_, i) => inScope(i));
    const allowed = evaluateResources(nineOk);
    assert.equal(allowed.kind, 'allow', allowed.reason);

    // Exactly 8 with the 8th out-of-scope still blocks (552 semantics).
    const eight = [
      ...Array.from({ length: 7 }, (_, i) => inScope(i)), outScope,
    ];
    const blockedEight = evaluateResources(eight);
    assert.notEqual(blockedEight.kind, 'allow', blockedEight.reason);
  } finally { cleanup(dir); }
});

test('task 644(2): recorded:false is surfaced in the bridge reason without inverting the decision', () => {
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
    // Recording failure: the log path is a directory (same simulation
    // as gate-decisions.test.mjs). The decision must stand AND the
    // host-visible reason must say it was not recorded.
    fs.mkdirSync(
      path.join(dir, '.scopegrain', 'state', 'gate-decisions.jsonl'),
      { recursive: true });
    const payload = (p) => ({ tool_input: { file_path: p } });

    const allowed = call(payload(path.join(dir, 'src', 'a.txt')));
    assert.equal(allowed.status, 0, allowed.stderr);
    const allowedOut = JSON.parse(allowed.stdout);
    assert.equal(allowedOut.decision, 'approve');
    assert.match(allowedOut.reason, /not recorded/);

    const denied = call(payload(path.join(dir, 'other', 'a.txt')));
    assert.equal(denied.status, 0, denied.stderr);
    const deniedOut = JSON.parse(denied.stdout);
    assert.equal(deniedOut.decision, 'block');
    assert.match(deniedOut.reason, /not recorded/);
  } finally { cleanup(dir); }
});

test('task 644(4): remainingMs<=0 mid-list denies fail-closed (injected clock, no 8s wait)', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['devin'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const task = actTask(ctx, ['src']);
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const bridgeModule = await import(pathToFileURL(bridge).href);
    assert.equal(typeof bridgeModule.evaluateAll, 'function');
    const before = decisionLines(dir).length;
    const t0 = 1000000;
    let calls = 0;
    // startedAt + first iteration still inside the budget (first path
    // is really evaluated and allowed); the second iteration's clock
    // jumps past the deadline -> remainingMs <= 0 -> deny, and the
    // second gate spawn never happens.
    const fakeNow = () => {
      calls += 1;
      return calls <= 2 ? t0 : t0 + 9000;
    };
    const result = bridgeModule.evaluateAll(
      'edit',
      [path.join(dir, 'src', 'a.txt'), path.join(dir, 'src', 'b.txt')],
      'devin', 8000, fakeNow);
    assert.equal(result.kind, 'error');
    assert.match(result.reason, /deadline exceeded/);
    assert.equal(decisionLines(dir).length, before + 1);
  } finally { cleanup(dir); }
});

test('subcase 3: real OpenCode plugin + bridge without resources/input degrades to action-only and journals it', async () => {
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
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });

    // permission.evaluate event WITHOUT resources: plugin sends
    // resources: [] to the real bridge -> action-only allow; a gate
    // allow never weakens the host's pre-existing ask posture.
    const noResources = { action: 'edit', effect: 'ask' };
    await evaluate(noResources);
    assert.equal(noResources.effect, 'ask');
    let lines = decisionLines(dir);
    const allowed = lines.at(-1);
    assert.equal(allowed.host, 'opencode');
    assert.deepEqual(allowed.paths, []);
    assert.equal(allowed.decision, 'allow');

    // Same payload shape against a PLAN task: action-only deny.
    const planned = createTask(ctx, {
      title: 'planned gate', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    const denied = { action: 'edit', effect: 'ask' };
    await evaluate(denied);
    assert.equal(denied.effect, 'deny');
    lines = decisionLines(dir);
    const deniedLine = lines.at(-1);
    assert.equal(deniedLine.host, 'opencode');
    assert.deepEqual(deniedLine.paths, []);
    assert.equal(deniedLine.decision, 'deny');

    // No active task is a bootstrap state, not a permanent deadlock: on the
    // permission.evaluate surface the bridge returns ask so the operator can
    // approve the activating CLI call (audit C-1/BUG-1).
    clearActiveTask(ctx);
    const bootstrap = { action: 'shell', tool: 'bash', effect: 'allow' };
    await evaluate(bootstrap);
    assert.equal(bootstrap.effect, 'ask');

    // execute.before fallback with an input that carries no path:
    // ACT allows (no throw), PLAN denies (throw).
    let before;
    await plugin.setup({
      permission: { hook: async () => { throw new Error('evaluate unavailable'); } },
      tool: { hook: async (name, fn) => { before = fn; } },
    });
    setActiveTask(ctx, task.id);
    before({ tool: 'write', input: {} }); // must not throw
    setActiveTask(ctx, planned.id);
    assert.throws(() => before({ tool: 'write', input: {} }), /scopegrain gate/);
  } finally { cleanup(dir); }
});
