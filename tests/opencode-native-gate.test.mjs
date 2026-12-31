// SPDX-License-Identifier: Apache-2.0
// Native OpenCode v2.7 gate validation (task 8cb049f5, spike/native-gate-shell).
//
// Real OpenCode v2.7 `permission.evaluate` events observed in a disposable
// fixture carry NO `tool`, `input` or `command` field:
//   shell: { sessionID, agent, action: "shell", resources: ["<command>"],
//            metadata, source, effect }
//   write: { sessionID, agent, action: "edit", resources: ["<path>"],
//            metadata: { files: [...] }, source, effect }
//   MCP:   { action: "scopegrain_scopegrain_context", resources: ["*"],
//            metadata: { input: {} }, effect }
// The generated OpenCode plugin forwards this real payload to the bridge, so
// shell scope extraction must read the command from `resources` when no
// explicit command field exists; read/test commands must stay unblocked, and
// `opencode_*` / `scopegrain_*` host tools must remain ungated. These tests
// feed those exact real shapes through the generated plugin and bridge with a
// real active task and real `task gate` decisions (no mocks, no network).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS } from './helpers.mjs';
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

// Real OpenCode v2.7 PermissionEvaluation shape: no tool/input/command keys.
function realPermissionEvent(action, resources, extra = {}) {
  return {
    sessionID: 'ses_native_gate_fixture',
    agent: 'build',
    action,
    resources,
    effect: 'allow',
    ...extra,
  };
}

async function setupPlugin({ state = 'ACT', scope = ['src'] } = {}) {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  const task = createTask(ctx, {
    title: 'native gate validation', contract: 'C', authorContext: 'a', scope,
  });
  if (state === 'ACT') {
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
  }
  setActiveTask(ctx, task.id);
  applyActivation(ctx, { host: 'opencode' });
  const pluginPath = path.join(
    dir, '.opencode', 'plugins', 'scopegrain-gate.js');
  const plugin = (await import(
    `${pathToFileURL(pluginPath).href}?native-gate=${task.id}`)).default;
  let evaluate;
  await plugin.setup({
    permission: { hook: async (name, fn) => { evaluate = fn; } },
  });
  assert.equal(typeof evaluate, 'function');
  return { dir, ctx, task, evaluate };
}

test('real OpenCode v2.7 shell events: write commands checked by scope on resources', async () => {
  const { dir, evaluate } = await setupPlugin({ state: 'ACT' });
  try {
    // In-scope PowerShell write: allowed, extracted path recorded, no verify
    // noise in ACT (edit allowed -> verify skipped).
    let before = decisionLines(dir).length;
    const inside = realPermissionEvent('shell',
      ['Set-Content src/native-shell-ok.txt hi']);
    assert.equal('command' in inside, false);
    assert.equal('tool' in inside, false);
    assert.equal('input' in inside, false);
    await evaluate(inside);
    assert.equal(inside.effect, 'allow');
    assert.equal(inside.message, undefined);
    let lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');
    assert.deepEqual(lines[0].paths, ['src/native-shell-ok.txt']);
    assert.ok(lines.every((line) => line.action !== 'verify'));

    // Out-of-scope Set-Content: denied, path recorded. Edit denies in ACT, so
    // verify is still evaluated (and denies) preserving the fail-closed path.
    before = decisionLines(dir).length;
    const outside = realPermissionEvent('shell',
      ['Set-Content outside-native-shell.txt bad']);
    await evaluate(outside);
    assert.equal(outside.effect, 'deny');
    assert.match(outside.message, /scopegrain gate/i);
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.deepEqual(lines[0].paths, ['outside-native-shell.txt']);
    assert.deepEqual(lines[1].paths, ['outside-native-shell.txt']);

    // Echo redirection inside -> allow; outside -> deny (both forms covered).
    before = decisionLines(dir).length;
    const redirectOk = realPermissionEvent('shell',
      ['echo hi > src/native-redirect-ok.txt']);
    await evaluate(redirectOk);
    assert.equal(redirectOk.effect, 'allow');
    lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.deepEqual(lines[0].paths, ['src/native-redirect-ok.txt']);

    before = decisionLines(dir).length;
    const redirectBad = realPermissionEvent('shell',
      ['echo hi >> outside-native-redirect.txt']);
    await evaluate(redirectBad);
    assert.equal(redirectBad.effect, 'deny');
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny'], ['verify', 'deny']]);
    assert.deepEqual(lines[0].paths, ['outside-native-redirect.txt']);
  } finally { cleanup(dir); }
});

test('real OpenCode v2.7 edit events: write paths inside/outside scope', async () => {
  const { dir, evaluate } = await setupPlugin({ state: 'ACT' });
  try {
    let before = decisionLines(dir).length;
    const inside = realPermissionEvent('edit', ['src/native-write-ok.txt'], {
      metadata: {
        files: [{
          file: 'src/native-write-ok.txt', status: 'added',
          patch: 'index...',
        }],
      },
    });
    await evaluate(inside);
    assert.equal(inside.effect, 'allow');
    assert.equal(inside.message, undefined);
    let lines = decisionLines(dir).slice(before);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].action, 'edit');
    assert.equal(lines[0].decision, 'allow');
    assert.deepEqual(lines[0].paths, ['src/native-write-ok.txt']);

    before = decisionLines(dir).length;
    const outside = realPermissionEvent('edit', ['outside-native-write.txt']);
    await evaluate(outside);
    assert.equal(outside.effect, 'deny');
    assert.match(outside.message, /scopegrain gate/i);
    lines = decisionLines(dir).slice(before);
    assert.deepEqual(lines.map((l) => [l.action, l.decision]),
      [['edit', 'deny']]);
    assert.deepEqual(lines[0].paths, ['outside-native-write.txt']);
  } finally { cleanup(dir); }
});

test('real OpenCode v2.7 read and common read/test shell commands are not blocked', async () => {
  const { dir, evaluate } = await setupPlugin({ state: 'ACT' });
  try {
    // Read-class permission event is ungated: no effect change, no decision.
    let before = decisionLines(dir).length;
    const readEvent = realPermissionEvent('read', ['src/seed.txt']);
    await evaluate(readEvent);
    assert.equal(readEvent.effect, 'allow');
    assert.equal(readEvent.message, undefined);
    assert.equal(decisionLines(dir).length, before);

    for (const command of [
      'node --test',
      'node --test tests/gate-path.test.mjs',
      'npm test',
      'git status --short',
      'git log --oneline -5',
      'rg "foo > bar" src',
      'Get-Content src/seed.txt',
      'ls -la src',
      'cat package.json 2>/dev/null',
      'node --version',
      'echo hi',
    ]) {
      before = decisionLines(dir).length;
      const event = realPermissionEvent('shell', [command]);
      await evaluate(event);
      assert.equal(event.effect, 'allow', command);
      assert.equal(event.message, undefined, command);
      const lines = decisionLines(dir).slice(before);
      assert.equal(lines.length, 1, command);
      assert.equal(lines[0].action, 'edit', command);
      assert.equal(lines[0].decision, 'allow', command);
      assert.deepEqual(lines[0].paths, [], command);
      assert.ok(lines.every((line) => line.action !== 'verify'), command);
    }
  } finally { cleanup(dir); }
});

test('real OpenCode v2.7 opencode_* and scopegrain_* host events stay ungated', async () => {
  // PLAN state: if the gate were consulted for these host tools it would deny,
  // so an unchanged allow effect proves they are ungated by classification.
  const { dir, evaluate } = await setupPlugin({ state: 'PLAN' });
  try {
    for (const [action, resources, metadata] of [
      ['scopegrain_scopegrain_context', ['*'], { input: {} }],
      ['scopegrain_task_list', ['*'], { input: { state: 'ACT' } }],
      ['opencode_session_create', ['*'], {}],
      ['opencode_list_mcp_events', ['*'], {}],
    ]) {
      const before = decisionLines(dir).length;
      const event = realPermissionEvent(action, resources, { metadata });
      await evaluate(event);
      assert.equal(event.effect, 'allow', action);
      assert.equal(event.message, undefined, action);
      assert.equal(decisionLines(dir).length, before, action);
    }

    // Fail-closed control: an arbitrary name is still denied without a gate
    // evaluation (bridge classifies it as unclassified 'other').
    const unknown = realPermissionEvent('custom_tool', ['*']);
    await evaluate(unknown);
    assert.equal(unknown.effect, 'deny');
    assert.match(unknown.message, /scopegrain gate/i);
  } finally { cleanup(dir); }
});

test('real OpenCode v2.7 shell write without static target fails closed', async () => {
  const { dir, evaluate } = await setupPlugin({ state: 'ACT' });
  try {
    for (const command of [
      'Set-Content $env:TEMP/native-probe.txt hi',
      'echo hi > $out',
      'Set-Content *.txt hi',
    ]) {
      const before = decisionLines(dir).length;
      const event = realPermissionEvent('shell', [command]);
      await evaluate(event);
      assert.equal(event.effect, 'deny', command);
      assert.match(event.message, /could not be resolved|failing closed/i,
        command);
      assert.equal(decisionLines(dir).length, before, command);
    }
  } finally { cleanup(dir); }
});

test('ES/EN internal docs document the real OpenCode v2.7 permission shape', () => {
  const read = (rel) => fs.readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const rel of [
    'docs/internal/opencode-native-gate-validation.md',
    'docs/internal/en/opencode-native-gate-validation.md',
  ]) {
    const text = read(rel);
    for (const expected of [
      'v2.7', 'permission.evaluate', 'action: "shell"',
      'action: "edit"', 'resources', 'scopegrain_', 'opencode_',
      'not a sandbox',
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
  }
});
