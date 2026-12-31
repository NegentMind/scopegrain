// SPDX-License-Identifier: Apache-2.0
// OpenCode native session bootstrap prototype (worktree spike/opencode-native,
// task 968c82bb-788f-411f-b6b2-376729516a78).
//
// Verifies against the real OpenCode v2.7 plugin API observed in
// @opencode/plugin 2.0.15:
//   - the only prompt-injection surface for a new session is
//     `ctx.session.hook("context", cb)` mutating `event.system` (there is no
//     session.start plugin hook); `agent.transform` is the fallback;
//   - the generated `.opencode/plugins/scopegrain-gate.js` embeds the compact
//     bootstrap instruction and registers the hook best-effort without
//     weakening the existing permission.evaluate gate wiring or failing when
//     the session surface is absent;
//   - injection is idempotent, opt-out via SCOPEGRAIN_BOOTSTRAP=off, and leaves
//     owner configuration files untouched.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  OPENCODE_BOOTSTRAP_MARKER, OPENCODE_PLUGIN_API_V2_7,
  opencodeBootstrapInstruction,
} from '../src/hosts/opencode-bootstrap.mjs';
import { renderGateArtifacts } from '../src/hosts/gate-proposal.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, withEnv,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';

function renderOpenCodePlugin(dir, installRoot) {
  const { files } = renderGateArtifacts({
    configRel: CFG, projectRoot: dir, installRoot, hosts: ['opencode'],
  });
  const pluginFile = files.find((f) =>
    f.rel.endsWith('scopegrain-gate.js'));
  assert.ok(pluginFile, 'opencode plugin artifact rendered');
  const pluginPath = path.join(
    dir, '.opencode', 'plugins', 'scopegrain-gate.js');
  fs.mkdirSync(path.dirname(pluginPath), { recursive: true });
  fs.writeFileSync(pluginPath, pluginFile.content);
  return { pluginPath, content: pluginFile.content };
}

async function loadPlugin(pluginPath, tag) {
  const url = `${pathToFileURL(pluginPath).href}?t=${tag}`;
  return (await import(url)).default;
}

function hookContext() {
  const registered = {};
  const ctx = {
    permission: {
      hook: async (name, fn) => {
        registered[name] = fn;
      },
    },
    session: {
      hook: async (name, fn) => {
        registered[`session:${name}`] = fn;
      },
    },
  };
  return { ctx, registered };
}

test('bootstrap instruction is compact, imperative, Code Mode concrete and ordered first', () => {
  const text = opencodeBootstrapInstruction();
  assert.ok(text.startsWith(OPENCODE_BOOTSTRAP_MARKER));
  assert.ok(text.length < 1400,
    `bootstrap instruction must stay compact, got ${text.length} chars`);
  assert.match(text, /Before your first tool call/);
  assert.match(text, /before any read, search, edit or shell/);
  assert.match(text, /Do not wait for the user to mention Scopegrain/);
  assert.match(text, /tools\.scopegrain\.scopegrain_context\(\{\}\)/);
  assert.match(text, /execute/);
  assert.match(text, /search\(\{ query: "scopegrain_context" \}\)/);
  assert.match(text, /scopegrain context --project \./);
  assert.match(text, /active task/);
  assert.match(text, /PLAN -> ACT/);
  assert.match(text, /Prefer MCP tools over shell/);
  assert.match(text, /scopegrain-\* skills\/prompts/);
  assert.match(text, /never invent/);
});

test('declared OpenCode v2.7 plugin API names only observed hooks and states absence', () => {
  assert.equal(OPENCODE_PLUGIN_API_V2_7.opencodeVersion, '2.7.0');
  assert.equal(OPENCODE_PLUGIN_API_V2_7.pluginPackage, '@opencode/plugin');
  for (const hook of [
    'sessionContext', 'sessionPrompt', 'agentTransform',
    'permissionEvaluate', 'toolBefore', 'toolAfter',
  ]) {
    assert.equal(typeof OPENCODE_PLUGIN_API_V2_7.hooks[hook], 'string', hook);
  }
  assert.match(OPENCODE_PLUGIN_API_V2_7.hooks.sessionContext,
    /session\.hook\("context"/);
  assert.match(OPENCODE_PLUGIN_API_V2_7.hooks.agentTransform,
    /agent\.transform/);
  assert.match(OPENCODE_PLUGIN_API_V2_7.hooks.permissionEvaluate,
    /permission\.hook\("evaluate"/);
  for (const name of ['context', 'prompt', 'model.request', 'retry']) {
    assert.ok(OPENCODE_PLUGIN_API_V2_7.sessionHookNames.includes(name), name);
  }
  assert.deepEqual(OPENCODE_PLUGIN_API_V2_7.permissionHookNames, ['evaluate']);
  assert.deepEqual(OPENCODE_PLUGIN_API_V2_7.toolHookNames,
    ['execute.before', 'execute.after']);
  assert.ok(OPENCODE_PLUGIN_API_V2_7.absent.some((line) =>
    /no session\.start/.test(line)));
});

test('generated plugin registers session context hook and injects once without touching gate', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath, content } = renderOpenCodePlugin(dir, installRoot);
    assert.ok(content.includes(OPENCODE_BOOTSTRAP_MARKER));
    assert.match(content, /sessionHook\.call\(ctx\.session, 'context'/);
    assert.match(content, /ctx\.session\.hook\("context", cb\)/);
    assert.match(content, /event\.system\.push\(\{ type: 'text', text: BOOTSTRAP_INSTRUCTION \}\)/);
    // Existing gate wiring is intact.
    assert.match(content, /permission\?\.hook/);
    assert.match(content, /execute\.before/);
    const plugin = await loadPlugin(pluginPath, 'context');
    const { ctx, registered } = hookContext();
    await plugin.setup(ctx);
    assert.equal(typeof registered.evaluate, 'function');
    assert.equal(typeof registered['session:context'], 'function');

    const existing = { type: 'text', text: 'user system part' };
    const event = { system: [existing] };
    registered['session:context'](event);
    assert.equal(event.system.length, 2);
    assert.equal(event.system[0], existing);
    assert.equal(event.system[1].type, 'text');
    assert.equal(event.system[1].text, opencodeBootstrapInstruction());

    // Idempotent when the marker is already present in the system prompt.
    registered['session:context'](event);
    assert.equal(event.system.length, 2);
    const preloaded = {
      system: [{ type: 'text', text: `${OPENCODE_BOOTSTRAP_MARKER} already` }],
    };
    registered['session:context'](preloaded);
    assert.equal(preloaded.system.length, 1);

    // Missing/odd event shapes are ignored, never thrown.
    await registered['session:context'](null);
    await registered['session:context']({});
    await registered['session:context']({ system: 'not-an-array' });

    // Host ask posture still handled by permission.evaluate.
    const deniedTask = { action: 'edit', effect: 'allow', resources: ['src/x'] };
    await registered.evaluate(deniedTask);
    assert.notEqual(deniedTask.effect, 'allow');
  } finally {
    cleanup(dir);
  }
});

test('bootstrap hook registration failure never blocks the gate', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'safe');
    const registered = {};
    await plugin.setup({
      permission: {
        hook: async (name, fn) => { registered[name] = fn; },
      },
      session: {
        hook: async () => { throw new Error('context hook unavailable'); },
      },
    });
    assert.equal(typeof registered.evaluate, 'function');
    // A host with neither session nor permission hook still rejects as before.
    await assert.rejects(() => plugin.setup({}), /hook surface unavailable/);
  } finally {
    cleanup(dir);
  }
});

test('SCOPEGRAIN_BOOTSTRAP=off disables injection but keeps the gate hook', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'off');
    const { ctx, registered } = hookContext();
    await withEnv({ SCOPEGRAIN_BOOTSTRAP: 'off' }, async () => {
      await plugin.setup(ctx);
    });
    assert.equal(registered['session:context'], undefined);
    assert.equal(typeof registered.evaluate, 'function');
  } finally {
    cleanup(dir);
  }
});

test('fallback appends bootstrap to primary agent system in memory without duplicates', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'fallback');
    const registered = {};
    let transform;
    await plugin.setup({
      permission: {
        hook: async (name, fn) => { registered[name] = fn; },
      },
      agent: {
        transform: async (cb) => { transform = cb; },
      },
    });
    assert.equal(typeof registered.evaluate, 'function');
    assert.equal(typeof transform, 'function');
    const build = { id: 'build', mode: 'primary', hidden: false, system: 'Base prompt.' };
    const sub = { id: 'helper', mode: 'subagent', hidden: false, system: 'Sub.' };
    const empty = { id: 'empty', mode: 'primary', hidden: false };
    const editor = { list: () => [build, sub, empty], get: () => undefined };
    transform(editor);
    assert.match(build.system, /Base prompt\./);
    assert.ok(build.system.includes(OPENCODE_BOOTSTRAP_MARKER));
    assert.ok(empty.system.startsWith(OPENCODE_BOOTSTRAP_MARKER));
    assert.equal(sub.system, 'Sub.');
    const first = build.system;
    transform(editor);
    assert.equal(build.system, first, 'fallback append is idempotent');

    // Editor without list() falls back to get('build').
    const legacy = { id: 'build', mode: 'primary', hidden: false };
    let legacyTransform;
    const plugin2 = await loadPlugin(pluginPath, 'fallback2');
    await plugin2.setup({
      permission: { hook: async () => {} },
      agent: { transform: async (cb) => { legacyTransform = cb; } },
    });
    legacyTransform({ get: (id) => (id === 'build' ? legacy : undefined) });
    assert.ok(legacy.system.startsWith(OPENCODE_BOOTSTRAP_MARKER));
  } finally {
    cleanup(dir);
  }
});

test('host activation installs the bootstrap-plugin artifact without owner config overrides', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const preview = prepareActivation(ctx, { host: 'opencode', installRoot });
    const entry = preview.files.find((f) =>
      f.rel === '.opencode/plugins/scopegrain-gate.js');
    assert.ok(entry, 'preview includes the single OpenCode plugin');
    assert.equal(preview.files.filter((f) =>
      f.rel.startsWith('.opencode/plugins/')).length, 1,
    'no extra plugin file is introduced');
    const applied = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(applied.applied > 0);
    const pluginText = fs.readFileSync(
      path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js'), 'utf8');
    assert.ok(pluginText.includes(OPENCODE_BOOTSTRAP_MARKER));
    assert.ok(pluginText.includes('scopegrain_context'));
    assert.ok(exists(dir, '.opencode/plugins/scopegrain-gate.js'));
    const config = JSON.parse(fs.readFileSync(
      path.join(dir, '.opencode', 'opencode.json'), 'utf8'));
    assert.equal(config.agent, undefined);
    assert.equal(config.instructions, undefined);
  } finally {
    cleanup(dir);
  }
});

test('ES/EN docs document the real hook API, the bootstrap prototype and its limits', () => {
  const read = (rel) => fs.readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const [rel, needle, offline, sandbox] of [
    ['docs/internal/opencode-adoption-diagnosis.md', 'Prototipo',
      /offline|sin red/, /no (es un )?sandbox|not a sandbox/],
    ['docs/internal/en/opencode-adoption-diagnosis.md', 'Prototype',
      /offline/, /not a sandbox/],
  ]) {
    const text = read(rel);
    for (const expected of [
      'v2.7', 'session.hook("context"', 'event.system', 'agent.transform',
      'session.start', 'SCOPEGRAIN_BOOTSTRAP',
      '.opencode/plugins/scopegrain-gate.js', 'permission.evaluate',
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
    assert.match(text, offline, `${rel} must state offline evidence`);
    assert.match(text, sandbox, `${rel} must state the sandbox limit`);
    assert.ok(text.includes(needle), `${rel} omits ${needle}`);
  }
  for (const rel of [
    'docs/opencode-quickstart.md', 'docs/en/opencode-quickstart.md',
  ]) {
    const text = read(rel);
    for (const expected of [
      'session.hook("context"', 'SCOPEGRAIN_BOOTSTRAP',
      'scopegrain_context', '.opencode/plugins/scopegrain-gate.js',
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
  }
});
