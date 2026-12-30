// SPDX-License-Identifier: Apache-2.0
// Task 1fdebdcd (S-01/H-01) + 5f3c88fa: the generated OpenCode gate plugin
// keeps no short allow-lists. It forwards every event/tool that is neither
// read-class nor a known host tool to the bridge; the shared classifier
// decides edit/exec and unknown names fail closed. Reads and known host
// tools (question, subagent, todo, skill, webfetch...) keep the host
// posture untouched.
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

async function loadOpenCodePlugin(dir, query) {
  const pluginPath = path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js');
  const plugin = (await import(`${pathToFileURL(pluginPath).href}?${query}`)).default;
  return plugin;
}

test('1fdebdcd permission.evaluate: write/patch/unclassified are forwarded; reads untouched', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const planned = createTask(ctx, {
      title: 'oc bypass plan', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    const active = createTask(ctx, {
      title: 'oc bypass act', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(ctx, { id: active.id, to: 'ACT', expectedRevision: 0 });
    applyActivation(ctx, { host: 'opencode' });
    const plugin = await loadOpenCodePlugin(dir, 'node1fdebdcd=permission');
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    assert.equal(typeof evaluate, 'function');

    // PLAN active task: every non-read action reaches the bridge and is denied.
    setActiveTask(ctx, planned.id);
    const write = {
      action: 'write', tool: 'write', effect: 'allow',
      resources: ['src/a.txt'], sessionID: 'ses1fde',
    };
    await evaluate(write);
    assert.equal(write.effect, 'deny', 'action write must not bypass the gate');
    assert.match(write.message, /scopegrain gate/i);

    const patch = {
      action: 'patch', tool: 'patch', effect: 'allow',
      resources: ['src/a.txt'], sessionID: 'ses1fde',
    };
    await evaluate(patch);
    assert.equal(patch.effect, 'deny', 'action patch must not bypass the gate');
    assert.match(patch.message, /scopegrain gate/i);

    const unknown = {
      action: 'frobnicate', tool: 'frobnicate', effect: 'allow',
      resources: [], sessionID: 'ses1fde',
    };
    await evaluate(unknown);
    assert.equal(unknown.effect, 'deny', 'unclassified actions fail closed');
    assert.match(unknown.message, /scopegrain gate/i);

    // Reads stay ungated by design: host posture untouched, no message.
    const read = { action: 'read', tool: 'read', effect: 'ask', resources: ['x'] };
    await evaluate(read);
    assert.equal(read.effect, 'ask');
    assert.equal(read.message, undefined);

    // Known host tools outside edit+exec coverage (task question/subagent)
    // are ungated too: the gate never blocks the operator's own workflow.
    const question = { action: 'question', tool: 'question', effect: 'ask' };
    await evaluate(question);
    assert.equal(question.effect, 'ask');
    assert.equal(question.message, undefined);
    const subagent = { action: 'subagent', tool: 'subagent', effect: 'allow' };
    await evaluate(subagent);
    assert.equal(subagent.effect, 'allow');
    assert.equal(subagent.message, undefined);
    for (const tool of ['todowrite', 'todoread', 'skill', 'webfetch',
      'websearch']) {
      const host = { action: tool, tool, effect: 'ask' };
      await evaluate(host);
      assert.equal(host.effect, 'ask', tool);
      assert.equal(host.message, undefined, tool);
    }
    // A host action with a subtype/label in `tool` stays ungated too.
    const target = { action: 'subagent', tool: 'explore', effect: 'allow' };
    await evaluate(target);
    assert.equal(target.effect, 'allow');
    assert.equal(target.message, undefined);

    // ACT active task: the same forwarded write is now allowed by the gate;
    // host allow is preserved and decisions were recorded for the forwards.
    setActiveTask(ctx, active.id);
    const allowed = {
      action: 'write', tool: 'write', effect: 'allow',
      resources: ['src/a.txt'], sessionID: 'ses1fde',
    };
    await evaluate(allowed);
    assert.equal(allowed.effect, 'allow');
    assert.equal(allowed.message, undefined);

    const lines = decisionLines(dir);
    // write/patch plan denials + the ACT allow: 3 gate evaluations recorded.
    // An unclassified tool fails closed inside the bridge without a gate call.
    assert.ok(lines.length >= 3,
      `write/patch forwards leave gate-decisions records (got ${lines.length})`);
  } finally { cleanup(dir); }
});

test('1fdebdcd execute.before fallback forwards apply_patch/multi_edit/powershell/execute', async () => {
  const answers = { ...DEFAULT_ANSWERS, hosts: ['opencode'] };
  const { dir, ctx } = bootstrappedMiniCtx(answers);
  try {
    const planned = createTask(ctx, {
      title: 'oc fallback plan', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(ctx, planned.id);
    applyActivation(ctx, { host: 'opencode' });
    const plugin = await loadOpenCodePlugin(dir, 'node1fdebdcd=fallback');
    let toolHook;
    await plugin.setup({
      tool: { hook: async (name, fn) => { toolHook = fn; } },
    });
    assert.equal(typeof toolHook, 'function');

    for (const tool of ['apply_patch', 'multi_edit', 'powershell', 'execute']) {
      assert.throws(
        () => toolHook({ tool, input: { file_path: 'src/a.txt', command: 'echo hi' } }),
        /scopegrain gate/,
        `${tool} must be classified and denied in PLAN, not skipped`);
    }

    // Unclassified tools also fail closed instead of bypassing silently.
    assert.throws(
      () => toolHook({ tool: 'frobnicate', input: {} }),
      /scopegrain gate/);

    // Read and known host tools are never forwarded and stay untouched.
    const before = decisionLines(dir).length;
    await toolHook({ tool: 'read', input: { file_path: 'src/a.txt' } });
    for (const tool of ['question', 'subagent', 'todowrite', 'todoread',
      'skill', 'webfetch', 'websearch']) {
      await toolHook({ tool, input: {} });
    }
    assert.equal(decisionLines(dir).length, before,
      'read/host tools do not reach the bridge');
  } finally { cleanup(dir); }
});
