// SPDX-License-Identifier: Apache-2.0
// Task bea94fc5 (G19/G20): documented gate-bypass probes against the shared
// hook classifier and the generated OpenCode plugin/bridge. These tests pin
// the fail-closed boundary and its declared gaps (gates are not a sandbox;
// reads/host tools/unknown prefixes are explicit policy, not isolation).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  classifyHookTool, HOOK_GATE_ACTIONS,
} from '../src/core/hooks-policy.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

test('classifier probes: canonical classes, fail-closed lookalikes, empty prefix', () => {
  assert.equal(classifyHookTool('  BaSh \n'), 'exec');
  assert.equal(classifyHookTool('MultiEdit'), 'edit');
  assert.equal(classifyHookTool('SCOPEGRAIN_STATUS'), 'host');
  assert.deepEqual(HOOK_GATE_ACTIONS, {
    edit: ['edit'], exec: ['edit', 'verify'], read: [], host: [],
  });
  for (const probe of [
    '', '   ', null, undefined,
    'mcp_bash', 'bash_tool', 'shell_execution_evil', 'scopegrainx_task_list',
    'mcp_scopegrain_status', 'mcp_anything', 'my_mcp_tool', 'custom_tool',
    'scopegrain_', 'playwright_', 'chrome_devtools_', 'codegraph_',
    'write; rm -rf /', 'b\u0430sh', // Cyrillic a is not the ASCII exec name
  ]) {
    assert.equal(classifyHookTool(probe), 'other', String(probe));
  }
  // Explicit known allowlist remains ungated by design.
  for (const name of ['scopegrain_status', 'scopegrain_memory_add',
    'playwright_browser_navigate', 'vantadb_memory_search']) {
    assert.equal(classifyHookTool(name), 'host', name);
  }
});

test('opencode plugin probes: action/tool variants cannot skip a gated name', async () => {
  const { dir, ctx } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const planned = createTask(ctx, {
      title: 'bypass probes plan', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(
      dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?wave-bypass=permission`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    assert.equal(typeof evaluate, 'function');

    const probes = [
      { action: 'write', tool: 'read', effect: 'allow' },
      { action: '  ', tool: 'bash', effect: 'allow' },
      { tool: 'Bash', effect: 'allow' }, // missing action -> tool name
      { tool: 'apply_patch', effect: 'allow' },
      { action: 'execute', tool: 'execute', effect: 'allow' },
      { action: 'write; rm -rf /', tool: 'write; rm -rf /', effect: 'allow' },
      { action: 'unknown_mcp_tool', tool: 'unknown_mcp_tool', effect: 'allow' },
    ];
    for (const event of probes) {
      await evaluate(event);
      assert.equal(event.effect, 'deny',
        `probe must be denied: ${JSON.stringify(event)}`);
      assert.match(event.message, /scopegrain gate/i,
        JSON.stringify(event));
    }
    // Reads/known host tools stay untouched; this is declared, not a bypass.
    for (const action of ['read', 'question', 'subagent', 'todowrite',
      'skill', 'webfetch', 'websearch']) {
      const event = { action, tool: action, effect: 'ask' };
      await evaluate(event);
      assert.equal(event.effect, 'ask', action);
      assert.equal(event.message, undefined, action);
    }
  } finally { cleanup(dir); }
});

test('opencode fallback probes: extra tool vocabulary is forwarded and denied', async () => {
  const { dir, ctx } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const planned = createTask(ctx, {
      title: 'bypass probes fallback', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(
      dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?wave-bypass=fallback`)).default;
    let before;
    await plugin.setup({
      permission: { hook: async () => { throw new Error('no evaluate'); } },
      tool: { hook: async (name, fn) => { before = fn; } },
    });
    assert.equal(typeof before, 'function');
    for (const tool of ['apply_patch', 'multi_edit', 'execute', 'run_command',
      'shell_execution', 'Write', 'Bash', 'frobnicate', 'write; rm -rf /']) {
      assert.throws(
        () => before({ tool, input: { filePath: 'src/a.txt' } }),
        /scopegrain gate/,
        tool);
    }
    // Read and known host tools are never forwarded.
    for (const tool of ['read', 'question', 'subagent', 'todowrite', 'skill',
      'webfetch', 'websearch']) {
      assert.doesNotThrow(() => before({ tool, input: {} }), tool);
    }
  } finally { cleanup(dir); }
});

test('bridge probes: malformed stdin and forged path fail closed', () => {
  const { dir, ctx } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['devin'],
  });
  try {
    const task = createTask(ctx, {
      title: 'bridge bypass probes', contract: 'C', authorContext: 'a',
      scope: ['src'],
    });
    setActiveTask(ctx, task.id);
    applyActivation(ctx, { host: 'devin' });
    const bridge = path.join(dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const env = { ...process.env, SCOPEGRAIN_TASK: '' };
    const raw = (text) => spawnSync(
      process.execPath, [bridge, 'devin', 'edit'],
      { encoding: 'utf8', env, input: text });

    const malformed = raw('{"tool_input": {"file_path": "src/a.txt"}');
    assert.equal(malformed.status, 0, malformed.stderr);
    assert.equal(JSON.parse(malformed.stdout).decision, 'block');

    const forged = raw(JSON.stringify({
      tool_name: 'write',
      tool_input: { file_path: path.join(dir, '..', 'escape.txt') },
    }));
    assert.equal(forged.status, 0, forged.stderr);
    assert.equal(JSON.parse(forged.stdout).decision, 'block');

    const unknownTool = raw(JSON.stringify({
      tool_name: 'frobnicate',
      tool_input: { file_path: path.join(dir, 'src', 'a.txt') },
    }));
    assert.equal(unknownTool.status, 0, unknownTool.stderr);
    assert.equal(JSON.parse(unknownTool.stdout).decision, 'block');
  } finally { cleanup(dir); }
});
