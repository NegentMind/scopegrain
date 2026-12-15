// SPDX-License-Identifier: Apache-2.0
// GitHub Copilot adapter (task 591): reusable prompt files under
// .github/prompts plus the chat.promptFiles settings merge (disclosed, never
// written), the single shared .agents skill root kept authoritative, and
// activation semantics (create-only, idempotent, CONFLICT, no write outside
// the fixture project or into any home root).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadNativePolicy, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv, writeFile,
} from './helpers.mjs';

const CFG = '.scopegrain/config.json';
// The reusable prompts the 591 contract names. They are fixtures here: the
// ECC content itself is imported as governed catalog resources by the
// converter chain, never copied into a host root by this adapter.
const CONTRACT_PROMPTS = [
  'plan', 'tdd', 'security-review', 'build-fix', 'refactor',
];

function fixture(hosts = ['copilot']) {
  const dir = makeTempDir('copilot');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

// Synthetic install catalog: the five contract prompts plus every agent the
// real policy marks read-only (rendering validates that declaration).
function promptCatalog() {
  const root = makeTempDir('copilot-cat');
  const policy = loadNativePolicy();
  const entries = [];
  const add = (kind, id, description) => {
    const base = kind === 'prompt' ? 'prompts' : 'agents';
    const rel = `resources/${base}/${id}.md`;
    writeFile(root, rel,
      `---\nname: ${id}\ndescription: ${description}\n---\n# ${id}\n`);
    entries.push({ kind, id, path: rel, description, tier: 'core' });
  };
  for (const id of CONTRACT_PROMPTS) {
    add('prompt', id, `Reusable ${id} prompt`);
  }
  for (const id of policy.readOnlyAgentIds) add('agent', id, `${id} agent`);
  return {
    root,
    installRoot: root,
    contentRoot: root,
    containmentRoot: root,
    entries,
    aliases: [],
    byKey: new Map(entries.map(
      (e) => [`${e.kind}/${e.id}`.toLowerCase(), e])),
  };
}

test('the five contract prompts project as namespaced prompt files, not ECC content', () => {
  const { dir, ctx } = fixture();
  const catalog = promptCatalog();
  try {
    const { files, activationPlan } = renderNativeAdapters(ctx.config,
      { configRel: CFG, projectRoot: dir, catalog });
    for (const id of CONTRACT_PROMPTS) {
      const rel = '.scopegrain/integrations/native/copilot/'
        + `.github/prompts/scopegrain-${id}.prompt.md`;
      const file = files.find((f) => f.rel === rel);
      assert.ok(file, `prompt file proposal for ${id}`);
      const text = file.content.toString('utf8');
      assert.ok(text.startsWith('---\n'),
        'prompt frontmatter is inside the fence');
      assert.ok(text.includes(`"prompt/${id}"`), 'provenance names the source');
      assert.ok(text.includes(`Reusable ${id} prompt`), 'manifest description');
      assert.ok(text.includes('`.scopegrain/instructions.md`'),
        'bridge points at the project instructions');
      assert.ok(text.includes(`.scopegrain/prompts/${id}.md`),
        'bridge points at the projected resource');
      // A bridge, not an import: no ECC prompt body travels through the host.
      assert.ok(!/TDD Workflow|Implementation Planner|RED .* GREEN/
        .test(text), 'no ECC prompt text is copied');
      const entry = activationPlan.entries.find(
        (e) => e.host === 'copilot' && e.kind === 'prompt' && e.id === id);
      assert.equal(entry.destination,
        `.github/prompts/scopegrain-${id}.prompt.md`);
      assert.equal(entry.activationMode, 'apply');
    }
    // Only Copilot has a prompt-file surface: no other host projects prompts.
    const cursor = renderNativeAdapters(
      { ...ctx.config, hosts: ['cursor'] },
      { configRel: CFG, projectRoot: dir, catalog });
    assert.ok(!cursor.files.some((f) => f.rel.includes('/.github/prompts/')));
    assert.ok(!cursor.activationPlan.entries.some((e) => e.kind === 'prompt'));
  } finally { cleanup(dir); cleanup(catalog.root); }
});

test('chat.promptFiles is a disclosed settings merge; .github/skills is documented-only', () => {
  const { dir, ctx } = fixture();
  try {
    const { files, activationPlan } = renderNativeAdapters(ctx.config,
      { configRel: CFG, projectRoot: dir });
    const settingsRel = '.scopegrain/integrations/native/copilot/'
      + '.vscode/settings.json';
    const settings = files.find((f) => f.rel === settingsRel);
    assert.ok(settings, 'settings merge fragment');
    assert.deepEqual(JSON.parse(settings.content.toString('utf8')),
      { 'chat.promptFiles': true });
    const entry = activationPlan.entries.find(
      (e) => e.host === 'copilot' && e.kind === 'settings');
    assert.equal(entry.destination, '.vscode/settings.json');
    assert.equal(entry.activationMode, 'merge');
    assert.equal(entry.manualMerge, true);
    assert.ok(!entry.machineLocal,
      'no absolute paths: never enters the gitignore proposal');
    // The shared .agents skill root is the only skill root written; the
    // Copilot-native .github/skills root is documented inside the managed
    // entrypoint instead of duplicating the same ids into a second root.
    assert.ok(!activationPlan.entries.some(
      (e) => String(e.destination).startsWith('.github/skills')));
    const entrypoint = files.find(
      (f) => f.rel === '.scopegrain/integrations/native/copilot/'
        + '.github/copilot-instructions.md');
    const text = entrypoint.content.toString('utf8');
    assert.ok(text.includes('.github/skills'),
      'the alternative root is disclosed, not silently dropped');
    assert.ok(text.includes('.agents/skills'),
      'the shared written root is disclosed');
    assert.ok(text.includes('chat.promptFiles'),
      'the enabling setting is named');
    // Every declared destination is project-relative: no home/global path.
    for (const e of activationPlan.entries.filter(
      (x) => x.host === 'copilot')) {
      const d = String(e.destination);
      assert.ok(!d.startsWith('~') && !path.isAbsolute(d), d);
    }
  } finally { cleanup(dir); }
});

test('activation is create-only and idempotent; settings is never written', () => {
  const { dir, ctx } = fixture();
  const home = makeTempDir('fake-home');
  const sgHome = makeTempDir('fake-sg-home');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let preview; let first; let second; let manifest;
    try {
      preview = prepareActivation(ctx, { host: 'copilot' });
      first = applyActivation(ctx, { host: 'copilot' });
      second = applyActivation(ctx, { host: 'copilot' });
      manifest = hostManifest(ctx, { host: 'copilot' });
    } finally { restore(); }
    // Create-only: the dry-run plans the prompt files, the first apply
    // creates them, the second is all noop.
    assert.ok(preview.files.some((f) =>
      /^\.github\/prompts\/scopegrain-[^/]+\.prompt\.md$/.test(f.rel)
        && f.action === 'create'));
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    assert.ok(exists(dir, '.github/prompts/scopegrain-plan-brief.prompt.md'));
    // Shared editor settings are disclosed as manual, never created.
    assert.ok(preview.skipped.some(
      (s) => s.destination === '.vscode/settings.json'
        && /manual merge/.test(s.reason)));
    assert.ok(!exists(dir, '.vscode/settings.json'));
    const shared = manifest.shared.find(
      (s) => s.destination === '.vscode/settings.json');
    assert.equal(shared.ownership, 'shared');
    // The prompt file is a whole harness-owned file, not a managed section.
    const own = manifest.generated.find(
      (g) => g.rel === '.github/prompts/scopegrain-plan-brief.prompt.md');
    assert.equal(own.ownership, 'whole');
    // No home root received a single entry.
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }
});

test('a divergent prompt file is CONFLICT and blocks the whole apply', () => {
  const { dir, ctx } = fixture();
  try {
    const target = '.github/prompts/scopegrain-plan-brief.prompt.md';
    const userBytes = '# my own plan prompt\n';
    writeFile(dir, target, userBytes);
    const preview = prepareActivation(ctx, { host: 'copilot' });
    assert.equal(preview.files.find((f) => f.rel === target).action,
      'conflict');
    assert.throws(() => applyActivation(ctx, { host: 'copilot' }),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(fs.readFileSync(
      path.join(dir, ...target.split('/')), 'utf8'), userBytes);
    // Nothing was left behind by the aborted apply.
    assert.ok(!exists(dir, '.github/copilot-instructions.md'));
  } finally { cleanup(dir); }
});

test('an existing .vscode/settings.json never blocks and is never rewritten', () => {
  const { dir, ctx } = fixture();
  try {
    const userSettings = '{\n  "editor.tabSize": 4\n}\n';
    writeFile(dir, '.vscode/settings.json', userSettings);
    const res = applyActivation(ctx, { host: 'copilot' });
    assert.ok(res.applied > 0, 'the merge target does not abort the apply');
    assert.equal(fs.readFileSync(
      path.join(dir, '.vscode', 'settings.json'), 'utf8'), userSettings);
  } finally { cleanup(dir); }
});
