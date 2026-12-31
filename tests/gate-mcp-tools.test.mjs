// SPDX-License-Identifier: Apache-2.0
// Known MCP/plugin tools in the gate classifier: explicit prefixes/nombres
// classify as host (ungated by design) and pass through the generated
// OpenCode artifacts; unknown or arbitrary names remain fail-closed ('other').
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import {
  classifyHookTool, HOOK_GATE_ACTIONS,
} from '../src/core/hooks-policy.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import { cleanup, DEFAULT_ANSWERS } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const KNOWN_MCP_FIXTURES = [
  ['scopegrain_', 'scopegrain_task_list'],
  ['scopegrain_', 'scopegrain_skills_status'],
  ['codegraph_', 'codegraph_search_nodes'],
  ['playwright_', 'playwright_browser_navigate'],
  ['chrome_devtools_', 'chrome_devtools_take_screenshot'],
  ['vantadb_', 'vantadb_memory_search'],
  ['graphify_', 'graphify_query'],
  ['opencode_', 'opencode_session_create'],
];

test('mcp classifier: each known prefix and codesearch map to host', () => {
  for (const [, name] of KNOWN_MCP_FIXTURES) {
    assert.equal(classifyHookTool(name), 'host', name);
    assert.equal(classifyHookTool(name.toUpperCase()), 'host', name);
  }
  assert.equal(classifyHookTool('codesearch'), 'host');
  assert.equal(classifyHookTool('CodeSearch'), 'host');
  assert.deepEqual(HOOK_GATE_ACTIONS.host, [],
    'host tools are ungated by design (no gate action)');
});

test('mcp classifier: arbitrary unknown names stay fail-closed other', () => {
  for (const name of ['evil_write', 'custom_tool', 'foo_edit', 'mcp_anything',
    'my_mcp_tool', 'shell_thing', 'scopegrainx_task_list']) {
    assert.equal(classifyHookTool(name), 'other', name);
  }
  for (const bad of [null, undefined, '', '   ']) {
    assert.equal(classifyHookTool(bad), 'other', String(bad));
  }
});

test('mcp tools: generated OpenCode artifacts embed the classifier prefixes', () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    applyActivation(ctx, { host: 'opencode' });
    const plugin = fs.readFileSync(
      path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js'), 'utf8');
    const bridge = fs.readFileSync(
      path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs'), 'utf8');
    for (const content of [plugin, bridge]) {
      assert.match(content, /function classifyHookTool/);
      for (const prefix of ['scopegrain_', 'codegraph_', 'playwright_',
        'chrome_devtools_', 'vantadb_', 'graphify_', 'opencode_']) {
        assert.ok(content.includes(prefix),
          `generated artifact must carry prefix ${prefix}`);
      }
      assert.ok(content.includes("'codesearch'"),
        'generated artifact must carry codesearch');
    }
  } finally { cleanup(dir); }
});

test('mcp tools: scopegrain_* real payload passes ungated through generated plugin', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const planned = createTask(ctx, {
      title: 'mcp ungated plan', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    applyActivation(ctx, { host: 'opencode' });
    const pluginPath = path.join(
      dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?node-mcp=permission`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    assert.equal(typeof evaluate, 'function');

    const mcpNames = [...KNOWN_MCP_FIXTURES.map(([, name]) => name), 'codesearch'];
    for (const name of mcpNames) {
      const event = {
        action: name,
        tool: name,
        effect: 'allow',
        resources: [`mcp/${name}`],
        input: { query: 'status' },
        sessionID: 'sesmcp',
      };
      await evaluate(event);
      assert.equal(event.effect, 'allow', `${name} must remain ungated`);
      assert.equal(event.message, undefined, `${name} must not be denied`);
    }

    // Fail-closed control: an arbitrary name is still forwarded and denied in PLAN.
    const unknown = {
      action: 'custom_tool',
      tool: 'custom_tool',
      effect: 'allow',
      resources: [],
      input: {},
      sessionID: 'sesmcp',
    };
    await evaluate(unknown);
    assert.equal(unknown.effect, 'deny',
      'unclassified tools must still fail closed');
    assert.match(unknown.message, /scopegrain gate/i);
  } finally { cleanup(dir); }
});
