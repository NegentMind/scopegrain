// SPDX-License-Identifier: Apache-2.0
// OpenCode compact skills/prompts discovery index (worktree spike:
// spike/skills-discovery, plan opencode-native-experiments / member
// skills-discovery).
//
// Verifies the bounded, ids-only index rendered into the project-local
// OpenCode plugin:
//   - only real Scopegrain tool/CLI names (never invented) and ids, never
//     descriptions; strict UTF-8 byte/token budget with deterministic tail
//     trimming and a hint-only fallback when no catalog can be read;
//   - workspace catalog first, installation catalog fallback, never throws;
//   - the plugin injects the index only with SCOPEGRAIN_SKILLS_INDEX opt-in,
//     idempotently, on the same `session.hook("context")` used by the
//     bootstrap, and never weakens bootstrap, telemetry or the gate.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  OPENCODE_SKILLS_INDEX_ENV, OPENCODE_SKILLS_INDEX_MARKER,
  OPENCODE_SKILLS_INDEX_MAX_BYTES, OPENCODE_SKILLS_INDEX_MAX_TOKENS,
  OPENCODE_SKILLS_INDEX_MIN_BYTES, isOpenCodeSkillsIndexEnabled,
  loadOpenCodeSkillsIndexEntries, renderOpenCodeSkillsIndex,
  renderOpenCodeSkillsIndexForProject,
} from '../src/hosts/opencode-skills-index.mjs';
import {
  OPENCODE_BOOTSTRAP_MARKER, opencodeBootstrapInstruction,
} from '../src/hosts/opencode-bootstrap.mjs';
import { INSTALL_ROOT, loadCatalog } from '../src/core/catalog.mjs';
import { SKILL_CATEGORIES } from '../src/core/skills-manifest.mjs';
import { renderGateArtifacts } from '../src/hosts/gate-proposal.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir, withEnv,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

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
      hook: async (name, fn) => { registered[name] = fn; },
    },
    session: {
      hook: async (name, fn) => {
        registered[`session:${name}`] = fn;
      },
    },
  };
  return { ctx, registered };
}

test('index is bounded, ids-only, deterministic and names only real Scopegrain surfaces', () => {
  const catalog = loadCatalog({
    installRoot: INSTALL_ROOT, verifyResources: false,
  });
  const entries = catalog.entries.map((e) => ({
    kind: e.kind, id: e.id, tier: e.tier,
    description: `SECRET-DESCRIPTION-${e.id}`,
  }));
  const first = renderOpenCodeSkillsIndex({ entries });
  const second = renderOpenCodeSkillsIndex({ entries });
  assert.deepEqual(first, second, 'render is deterministic');

  assert.ok(first.text.startsWith(OPENCODE_SKILLS_INDEX_MARKER));
  assert.equal(first.bytes, Buffer.byteLength(first.text, 'utf8'));
  assert.ok(first.bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES,
    `bytes ${first.bytes} exceeds budget ${OPENCODE_SKILLS_INDEX_MAX_BYTES}`);
  assert.equal(first.estimatedTokens, Math.ceil(first.bytes / 4));
  assert.ok(first.estimatedTokens <= OPENCODE_SKILLS_INDEX_MAX_TOKENS);
  assert.equal(first.maxBytes, OPENCODE_SKILLS_INDEX_MAX_BYTES);

  // No descriptions or paths leak: ids only.
  assert.equal(first.text.includes('SECRET-DESCRIPTION'), false);
  assert.equal(first.text.includes('resources/'), false);

  // The real MCP tool names cited in the index exist in the server source;
  // none is invented.
  const serverSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'mcp', 'server.mjs'), 'utf8');
  const cited = [...new Set(first.text.match(/scopegrain_[a-z_]+/g) ?? [])];
  assert.ok(cited.length > 0);
  for (const tool of cited) {
    assert.ok(serverSource.includes(`name: '${tool}'`),
      `index cites a tool absent from the MCP server: ${tool}`);
  }
  assert.ok(cited.includes('scopegrain_resource_search'));
  assert.ok(cited.includes('scopegrain_catalog_get'));
  assert.ok(cited.includes('scopegrain_skills_search'));
  assert.ok(first.text.includes('scopegrain resource search skill'));
  assert.ok(first.text.includes('tools.scopegrain.*'));
  for (const category of SKILL_CATEGORIES) {
    assert.ok(first.text.includes(category), `category omitted: ${category}`);
  }
  assert.ok(first.text.includes('systematic-debugging'));
  assert.ok(first.text.includes('test-driven-development'));
  assert.ok(first.text.includes('task-brief'));
  // Advanced skills stay out of the shortlist but are counted as omitted.
  assert.equal(first.included.skills.some((id) =>
    id === 'api-and-interface-design'), false);
  assert.equal(first.counts.skills, 316);
  assert.equal(first.counts.prompts, 14);
  assert.equal(first.included.skills.length, 29);
  assert.equal(first.included.prompts.length, 14);
  assert.equal(first.omitted.skills, 287);
  assert.equal(first.truncated, true);
});

test('byte budget trims tails deterministically and keeps a valid hint-only fallback', () => {
  const huge = {
    entries: Array.from({ length: 500 }, (_, i) => ({
      kind: 'skill',
      id: `long-skill-name-${String(i).padStart(3, '0')}-${'x'.repeat(24)}`,
      tier: 'core',
      description: `SECRET-${i}`,
    })),
  };
  const full = renderOpenCodeSkillsIndex({ entries: huge.entries });
  assert.ok(full.bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES);
  assert.equal(full.estimatedTokens, Math.ceil(full.bytes / 4));
  assert.ok(full.included.skills.length < 500, 'budget must trim entries');
  assert.equal(full.omitted.skills,
    500 - full.included.skills.length);
  assert.equal(full.truncated, true);
  assert.match(full.text, /\(\+\d+ more\)/u);
  assert.equal(full.text.includes('SECRET-'), false);
  const repeat = renderOpenCodeSkillsIndex({ entries: huge.entries });
  assert.deepEqual(full, repeat);

  for (const maxBytes of [OPENCODE_SKILLS_INDEX_MIN_BYTES, 700, 1024]) {
    const trimmed = renderOpenCodeSkillsIndex({
      entries: huge.entries, maxBytes,
    });
    assert.ok(trimmed.bytes <= maxBytes,
      `bytes ${trimmed.bytes} exceeds custom budget ${maxBytes}`);
    assert.ok(trimmed.text.startsWith(OPENCODE_SKILLS_INDEX_MARKER));
    assert.ok(trimmed.estimatedTokens <= Math.ceil(maxBytes / 4));
  }
  for (const bad of [0, 10, OPENCODE_SKILLS_INDEX_MAX_BYTES + 1, 1.5, '1']) {
    assert.throws(() => renderOpenCodeSkillsIndex({
      entries: huge.entries, maxBytes: bad,
    }), (e) => e.code === 'INVALID_ARGS');
  }

  // Empty catalog still renders the bounded search hint (fallback), with no
  // list lines and nothing marked truncated.
  const fallback = renderOpenCodeSkillsIndex({ entries: [] });
  assert.ok(fallback.bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES);
  assert.ok(fallback.text.startsWith(OPENCODE_SKILLS_INDEX_MARKER));
  assert.ok(fallback.text.includes('scopegrain_resource_search'));
  assert.equal(fallback.text.includes('Core skills:'), false);
  assert.equal(fallback.text.includes('Prompts:'), false);
  assert.deepEqual(fallback.included, { skills: [], prompts: [] });
  assert.equal(fallback.truncated, false);

  // Unsafe/oversized ids and duplicate ids never enter the index.
  const dirty = renderOpenCodeSkillsIndex({
    entries: [
      { kind: 'skill', id: '..\\evil path\n', tier: 'core' },
      { kind: 'skill', id: 'ok-skill', tier: 'core' },
      { kind: 'skill', id: 'OK-SKILL', tier: 'core' },
      { kind: 'skill', id: 'y'.repeat(200), tier: 'core' },
      { kind: 'skill', id: 'ok-skill', tier: 'advanced' },
      { kind: 'prompt', id: 'ok-prompt' },
    ],
  });
  assert.deepEqual(dirty.included, {
    skills: ['ok-skill'], prompts: ['ok-prompt'],
  });
  assert.equal(dirty.text.includes('evil'), false);
});

test('opt-in env is strict, default off, with explicit disable values', () => {
  for (const env of [
    null, {}, { [OPENCODE_SKILLS_INDEX_ENV]: '' },
    { [OPENCODE_SKILLS_INDEX_ENV]: '0' },
    { [OPENCODE_SKILLS_INDEX_ENV]: 'off' },
    { [OPENCODE_SKILLS_INDEX_ENV]: 'false' },
    { [OPENCODE_SKILLS_INDEX_ENV]: 'disabled' },
    { [OPENCODE_SKILLS_INDEX_ENV]: 'no' },
  ]) {
    assert.equal(isOpenCodeSkillsIndexEnabled(env), false,
      JSON.stringify(env));
  }
  for (const value of ['1', 'true', 'TRUE', 'on', 'ON', 'yes', ' yes ']) {
    assert.equal(isOpenCodeSkillsIndexEnabled({
      [OPENCODE_SKILLS_INDEX_ENV]: value,
    }), true, value);
  }
});

test('loader uses workspace catalog, falls back to install, then to none', () => {
  // Workspace catalog present after init: metadata only (no descriptions).
  const { dir } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const ws = loadOpenCodeSkillsIndexEntries({
      projectRoot: dir, configRel: CFG, installRoot: REPO_ROOT,
    });
    assert.equal(ws.source, 'workspace');
    const ids = ws.entries.filter((e) => e.kind === 'skill').map((e) => e.id);
    assert.ok(ids.includes('mini-skill'));
    assert.ok(ids.includes('test-driven-development'));
    for (const entry of ws.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['id', 'kind', 'tier']);
    }
    const rendered = renderOpenCodeSkillsIndexForProject({
      projectRoot: dir, configRel: CFG, installRoot: REPO_ROOT,
    });
    assert.equal(rendered.source, 'workspace');
    assert.ok(rendered.text.includes('mini-skill'));
    assert.equal(rendered.text.includes('Mini skill (lifecycle fixture)'), false);

    // Malformed workspace catalog degrades to the installation catalog.
    fs.writeFileSync(path.join(dir, '.scopegrain', 'catalog.json'),
      '{ not json');
    const fallback = loadOpenCodeSkillsIndexEntries({
      projectRoot: dir, configRel: CFG, installRoot: REPO_ROOT,
    });
    assert.equal(fallback.source, 'install');
    assert.ok(fallback.entries.some((e) =>
      e.kind === 'skill' && e.id === 'systematic-debugging'));
  } finally {
    cleanup(dir);
  }

  // Project without a workspace catalog falls back to the install catalog.
  const emptyProject = makeTempDir('skills-index-nocatalog');
  const emptyInstall = makeTempDir('skills-index-noinstall');
  try {
    const installFallback = renderOpenCodeSkillsIndexForProject({
      projectRoot: emptyProject, configRel: CFG, installRoot: REPO_ROOT,
    });
    assert.equal(installFallback.source, 'install');
    assert.ok(installFallback.text.includes('systematic-debugging'));
    // A configRel escaping the project root never reads outside it.
    const escaped = loadOpenCodeSkillsIndexEntries({
      projectRoot: emptyProject,
      configRel: '../outside/config.json',
      installRoot: REPO_ROOT,
    });
    assert.equal(escaped.source, 'install');
    // Neither catalog readable: bounded hint-only fallback, never throws.
    const none = renderOpenCodeSkillsIndexForProject({
      projectRoot: emptyProject, configRel: CFG, installRoot: emptyInstall,
    });
    assert.equal(none.source, 'none');
    assert.ok(none.bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES);
    assert.ok(none.text.startsWith(OPENCODE_SKILLS_INDEX_MARKER));
    assert.ok(none.text.includes('scopegrain_resource_search'));
    assert.equal(none.text.includes('Core skills:'), false);
  } finally {
    cleanup(emptyProject);
    cleanup(emptyInstall);
  }
});

test('generated plugin embeds the bounded index and injects it only on opt-in', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const expected = renderOpenCodeSkillsIndexForProject({
      projectRoot: dir, configRel: CFG, installRoot,
    });
    assert.ok(expected.bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES);
    assert.ok(expected.text.includes('planning-and-task-breakdown'));

    const { pluginPath, content } = renderOpenCodePlugin(dir, installRoot);
    assert.ok(content.includes(OPENCODE_SKILLS_INDEX_MARKER));
    assert.ok(content.includes(OPENCODE_SKILLS_INDEX_ENV));
    assert.ok(content.includes(`const SKILLS_INDEX_MAX_BYTES = ${OPENCODE_SKILLS_INDEX_MAX_BYTES};`));
    assert.ok(content.includes(
      JSON.stringify(expected.text).slice(1, -1)),
      'plugin embeds the exact rendered index text');
    // Existing gate and bootstrap wiring stay intact.
    assert.match(content, /permission\?\.hook/);
    assert.match(content, /execute\.before/);
    assert.ok(content.includes(OPENCODE_BOOTSTRAP_MARKER));

    const plugin = await loadPlugin(pluginPath, 'skills-index');
    const { ctx, registered } = hookContext();
    await plugin.setup(ctx);
    assert.equal(typeof registered.evaluate, 'function');
    assert.equal(typeof registered['session:context'], 'function');
    const contextCb = registered['session:context'];

    // Default (unset) and explicit disable values: bootstrap only, exactly
    // as before this prototype (two system parts, no index marker).
    for (const value of [null, '', '0', 'off', 'false', 'disabled']) {
      await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: value }, async () => {
        const existing = { type: 'text', text: 'user system part' };
        const event = { system: [existing] };
        contextCb(event);
        assert.equal(event.system.length, 2, String(value));
        assert.equal(event.system[0], existing);
        assert.equal(event.system[1].text, opencodeBootstrapInstruction());
        assert.equal(
          event.system.some((p) => p.text.includes(OPENCODE_SKILLS_INDEX_MARKER)),
          false);
      });
    }

    // Opt-in values inject a second bounded part after the bootstrap.
    for (const value of ['1', 'true', 'ON', 'yes']) {
      await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: value }, async () => {
        const existing = { type: 'text', text: 'user system part' };
        const event = { system: [existing] };
        contextCb(event);
        assert.equal(event.system.length, 3, value);
        assert.equal(event.system[0], existing);
        assert.equal(event.system[1].text, opencodeBootstrapInstruction());
        assert.equal(event.system[2].type, 'text');
        assert.equal(event.system[2].text, expected.text);
        const bytes = Buffer.byteLength(event.system[2].text, 'utf8');
        assert.ok(bytes <= OPENCODE_SKILLS_INDEX_MAX_BYTES);
        assert.ok(event.system[2].text.includes('mini-skill'));
        assert.equal(event.system[2].text.includes('Mini skill (lifecycle fixture)'), false);
        // Idempotent on every model request.
        contextCb(event);
        assert.equal(event.system.length, 3);
        // Preloaded index marker alone is not duplicated.
        const preloaded = {
          system: [{ type: 'text', text: `${OPENCODE_SKILLS_INDEX_MARKER} already` }],
        };
        contextCb(preloaded);
        assert.equal(preloaded.system.length, 2);
        assert.equal(preloaded.system[0].text, `${OPENCODE_SKILLS_INDEX_MARKER} already`);
        assert.ok(preloaded.system[1].text.includes(OPENCODE_BOOTSTRAP_MARKER));
      });
    }

    // Odd events never throw.
    await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: '1' }, async () => {
      await contextCb(null);
      await contextCb({});
      await contextCb({ system: 'not-an-array' });
    });

    // Gate posture is unchanged while the index is enabled.
    await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: '1' }, async () => {
      const deniedTask = { action: 'edit', effect: 'allow',
        resources: ['src/x.mjs'] };
      await registered.evaluate(deniedTask);
      assert.notEqual(deniedTask.effect, 'allow');
    });
  } finally {
    cleanup(dir);
  }
});

test('SCOPEGRAIN_BOOTSTRAP=off still disables the index and keeps the gate', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'bootstrap-off');
    const { ctx, registered } = hookContext();
    await withEnv({
      SCOPEGRAIN_BOOTSTRAP: 'off',
      [OPENCODE_SKILLS_INDEX_ENV]: '1',
    }, async () => { await plugin.setup(ctx); });
    assert.equal(registered['session:context'], undefined);
    assert.equal(typeof registered.evaluate, 'function');
  } finally {
    cleanup(dir);
  }
});

test('fallback agent.transform appends bootstrap and opt-in index once', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const expected = renderOpenCodeSkillsIndexForProject({
      projectRoot: dir, configRel: CFG, installRoot,
    });
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'index-fallback');
    let transform;
    const registered = {};
    await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: '1' }, async () => {
      await plugin.setup({
        permission: {
          hook: async (name, fn) => { registered[name] = fn; },
        },
        agent: { transform: async (cb) => { transform = cb; } },
      });
      assert.equal(typeof registered.evaluate, 'function');
      const build = { id: 'build', mode: 'primary', hidden: false,
        system: 'Base prompt.' };
      const sub = { id: 'helper', mode: 'subagent', hidden: false,
        system: 'Sub.' };
      const editor = { list: () => [build, sub], get: () => undefined };
      transform(editor);
      assert.match(build.system, /^Base prompt\./);
      const bootstrapAt = build.system.indexOf(OPENCODE_BOOTSTRAP_MARKER);
      const indexAt = build.system.indexOf(OPENCODE_SKILLS_INDEX_MARKER);
      assert.ok(bootstrapAt > 0);
      assert.ok(indexAt > bootstrapAt);
      assert.ok(build.system.includes(expected.text));
      assert.equal(sub.system, 'Sub.');
      const first = build.system;
      transform(editor);
      assert.equal(build.system, first, 'append is idempotent');
      // With index opt-out the fallback stays bootstrap-only.
      await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: 'off' }, async () => {
        const build2 = { id: 'build', mode: 'primary', hidden: false };
        transform({ list: () => [build2], get: () => undefined });
        assert.ok(build2.system.includes(OPENCODE_BOOTSTRAP_MARKER));
        assert.equal(build2.system.includes(OPENCODE_SKILLS_INDEX_MARKER), false);
      });
    });
  } finally {
    cleanup(dir);
  }
});

test('session hook registration failure still keeps the gate and never breaks setup', async () => {
  const { dir, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const { pluginPath } = renderOpenCodePlugin(dir, installRoot);
    const plugin = await loadPlugin(pluginPath, 'index-safe');
    const registered = {};
    await withEnv({ [OPENCODE_SKILLS_INDEX_ENV]: '1' }, async () => {
      await plugin.setup({
        permission: {
          hook: async (name, fn) => { registered[name] = fn; },
        },
        session: {
          hook: async () => { throw new Error('context hook unavailable'); },
        },
      });
    });
    assert.equal(typeof registered.evaluate, 'function');
    await assert.rejects(() => plugin.setup({}), /hook surface unavailable/);
  } finally {
    cleanup(dir);
  }
});

test('host activation installs the single plugin carrying the discovery index', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  try {
    const preview = prepareActivation(ctx, { host: 'opencode', installRoot });
    const entries = preview.files.filter((f) =>
      f.rel === '.opencode/plugins/scopegrain-gate.js');
    assert.equal(entries.length, 1);
    assert.equal(preview.files.filter((f) =>
      f.rel.startsWith('.opencode/plugins/')).length, 1,
    'no extra plugin file is introduced');
    const applied = applyActivation(ctx, { host: 'opencode', installRoot });
    assert.ok(applied.applied > 0);
    const pluginText = fs.readFileSync(
      path.join(dir, '.opencode', 'plugins', 'scopegrain-gate.js'), 'utf8');
    assert.ok(pluginText.includes(OPENCODE_SKILLS_INDEX_MARKER));
    assert.ok(pluginText.includes(OPENCODE_SKILLS_INDEX_ENV));
    assert.ok(pluginText.includes('mini-skill'));
    assert.ok(pluginText.includes(OPENCODE_BOOTSTRAP_MARKER));
    const config = JSON.parse(fs.readFileSync(
      path.join(dir, '.opencode', 'opencode.json'), 'utf8'));
    assert.equal(config.agent, undefined);
    assert.equal(config.instructions, undefined);
  } finally {
    cleanup(dir);
  }
});

test('ES/EN docs document the discovery index, opt-in, budget and limits', () => {
  const read = (rel) => fs.readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8');
  for (const rel of [
    'docs/internal/opencode-adoption-diagnosis.md',
    'docs/internal/en/opencode-adoption-diagnosis.md',
  ]) {
    const text = read(rel);
    for (const expected of [
      OPENCODE_SKILLS_INDEX_ENV, OPENCODE_SKILLS_INDEX_MARKER,
      'scopegrain_resource_search', 'scopegrain_skills_search',
      'scopegrain_catalog_get', '.opencode/skills',
      String(OPENCODE_SKILLS_INDEX_MAX_BYTES),
      String(OPENCODE_SKILLS_INDEX_MAX_TOKENS),
      'ids', 'opt-in',
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
  }
  assert.match(read('docs/internal/opencode-adoption-diagnosis.md'),
    /no es un sandbox/iu);
  assert.match(read('docs/internal/en/opencode-adoption-diagnosis.md'),
    /not a sandbox/iu);
  for (const rel of [
    'docs/opencode-quickstart.md', 'docs/en/opencode-quickstart.md',
  ]) {
    const text = read(rel);
    for (const expected of [
      OPENCODE_SKILLS_INDEX_ENV, 'scopegrain_resource_search',
      'scopegrain_skills_search', '.opencode/skills',
      String(OPENCODE_SKILLS_INDEX_MAX_BYTES),
    ]) {
      assert.ok(text.includes(expected), `${rel} omits ${expected}`);
    }
  }
});
