// SPDX-License-Identifier: Apache-2.0
// Cursor ECC adapter (task 589): ECC-derived content projects onto Cursor's
// project-local surfaces (agents ecc-*, rules, declarative hook adapter)
// without ever installing the root AGENTS.md inside .cursor. Fixtures are
// disposable project trees under the test temp dir; every home root
// (HOME/USERPROFILE/SCOPEGRAIN_HOME) points at a disposable directory so a
// leaked global write fails the test instead of touching the user.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURSOR_ECC_NEVER_DESTINATIONS, CURSOR_LOADING_VARIABILITY,
  effectiveSupportTier, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// ECC content mounted through the converter's fixed bundle id. The files are
// inert markdown (never ECC executables) and the mounted entries carry the
// verified sha256 the workspace catalog re-checks on load.
const ECC_FILES = [
  { kind: 'agent', id: 'ecc-a11y-architect', rel: 'agents/a11y-architect.md',
    description: 'ECC a11y architect', content: '# a11y architect\n' },
  { kind: 'rule', id: 'ecc-common-agents', rel: 'rules/common-agents.md',
    description: 'ECC common agents rule', content: '# common agents\n' },
  { kind: 'rule', id: 'ecc-common-security', rel: 'rules/common-security.md',
    description: 'ECC common security rule', content: '# common security\n' },
  { kind: 'skill', id: 'ecc-article-writing',
    rel: 'skills/article-writing/SKILL.md',
    description: 'ECC article writing', content: '# article writing\n' },
];

function mountEccBundle(dir) {
  const entries = ECC_FILES.map((f) => {
    writeFile(dir, `.scopegrain/bundles/ecc-integration/${f.rel}`, f.content);
    return {
      kind: f.kind, id: f.id,
      path: `bundles/ecc-integration/${f.rel}`,
      description: f.description, sha256: sha256(f.content),
      bundle: 'ecc-integration',
    };
  });
  writeJson(dir, '.scopegrain/mounted-catalog.json', { entries });
}

// One disposable Cursor project per test. An owner-authored local rule is
// always present: only ECC-derived rules may reach .cursor/rules.
function fixture({ withEcc = true } = {}) {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx(
    { ...DEFAULT_ANSWERS, hosts: ['cursor'] });
  writeFile(dir, '.scopegrain/rules/local/owner-note.md', '# owner note\n');
  if (withEcc) mountEccBundle(dir);
  return { dir, ctx, installRoot };
}

function render(ctx, installRoot) {
  const configDir = ctx.configDir ?? '.scopegrain';
  const catalog = loadWorkspaceCatalog({ ...ctx, configDir });
  return renderNativeAdapters(ctx.config, {
    configRel: CFG, projectRoot: ctx.projectRoot, installRoot, catalog,
  });
}

test('ECC content projects onto Cursor surfaces: agents ecc-*, rules, hook adapter', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const rels = files.map((f) => f.rel);
    // Agents and skills flow through the generic native loop; their id
    // carries the converter's ecc- prefix under the policy namespace.
    assert.ok(rels.includes('.scopegrain/integrations/native/cursor/'
      + '.cursor/agents/scopegrain-ecc-a11y-architect.md'));
    assert.ok(rels.includes('.scopegrain/integrations/native/cursor/'
      + '.cursor/skills/scopegrain-ecc-article-writing/SKILL.md'));
    // ECC rules get their own .mdc bridges - agent-requested, never
    // alwaysApply, so an imported rule cannot silently attach to every
    // request.
    const rule = files.find((f) => f.rel.endsWith(
      '/.cursor/rules/scopegrain-ecc-common-agents.mdc'));
    assert.ok(rule, 'ECC rule bridge');
    const text = rule.content.toString('utf8');
    const header = text.split(/^---$/m)[1];
    assert.ok(header.includes('alwaysApply: false'));
    assert.ok(header.includes('description:'));
    assert.ok(!header.includes('alwaysApply: true'));
    const ruleEntry = activationPlan.entries.find((e) =>
      e.destination === '.cursor/rules/scopegrain-ecc-common-agents.mdc');
    assert.equal(ruleEntry.host, 'cursor');
    assert.equal(ruleEntry.kind, 'rule');
    assert.equal(ruleEntry.activationMode, 'apply');
    // Exactly the ECC rules project: the entrypoint rule + 2 ECC rules,
    // and the owner-authored local rule never becomes a Cursor rule.
    const ruleDests = activationPlan.entries
      .filter((e) => e.host === 'cursor'
        && String(e.destination).startsWith('.cursor/rules/'))
      .map((e) => e.destination)
      .sort((a, b) => (a < b ? -1 : 1));
    assert.deepEqual(ruleDests, [
      '.cursor/rules/scopegrain.mdc',
      '.cursor/rules/scopegrain-ecc-common-agents.mdc',
      '.cursor/rules/scopegrain-ecc-common-security.mdc',
    ].sort((a, b) => (a < b ? -1 : 1)));

    // Hook adapter: declarative mapping of the 604 matrix, never a hook.
    const adapterRel = '.scopegrain/integrations/native/cursor/'
      + 'hooks-adapter.json';
    const adapter = JSON.parse(files.find((f) => f.rel === adapterRel)
      .content.toString('utf8'));
    assert.equal(adapter.format, 'cursor-hook-adapter.v1');
    assert.equal(adapter.eventsFile, '.cursor/hooks.json');
    assert.equal(adapter.installed, false);
    assert.equal(adapter.runtime, 'never');
    assert.equal(adapter.preEditEvent, 'not-exposed-by-cursor');
    assert.equal(adapter.events.length, 15);
    assert.deepEqual(adapter.gateEvents, []);
    assert.ok(adapter.events.every((e) => e.command === 'never-copied'));
    assert.ok(adapter.events.every(
      (e) => e.class === 'declarative-record' || e.class === 'out-of-scope'));
    const policy = JSON.parse(fs.readFileSync(fileURLToPath(
      new URL('../policy/ecc-hook-profiles.json', import.meta.url)), 'utf8'));
    assert.equal(adapter.eccSource.ref, policy.source.ref);
    assert.equal(adapter.eccSource.execution, 'never');

    // Build-variable loading behavior is declared, not assumed verified.
    const instr = files.find((f) => f.rel.endsWith(
      '/cursor/instructions.md')).content.toString('utf8');
    assert.equal(CURSOR_LOADING_VARIABILITY.length, 3);
    assert.ok(instr.includes('varies by Cursor build'));
    for (const line of CURSOR_LOADING_VARIABILITY) {
      assert.ok(instr.includes(line));
    }
    assert.ok(instr.includes('.cursor/AGENTS.md'));
    assert.ok(instr.includes('never written'));

    // Root AGENTS.md is never duplicated into .cursor.
    assert.deepEqual([...CURSOR_ECC_NEVER_DESTINATIONS], ['.cursor/AGENTS.md']);
    assert.ok(!rels.some((r) => {
      const lc = r.toLowerCase();
      return lc.endsWith('.cursor/agents.md');
    }));
    assert.ok(!activationPlan.entries.some((e) =>
      e.host === 'cursor'
      && CURSOR_ECC_NEVER_DESTINATIONS.includes(String(e.destination))));
    // Tier stays experimental: no native Cursor pilot backs this adapter.
    assert.equal(effectiveSupportTier('cursor'), 'experimental');
    assert.ok(activationPlan.entries
      .filter((e) => e.host === 'cursor')
      .every((e) => e.supportTier === 'experimental'));
  } finally { cleanup(dir); }
});

test('a Cursor project without ECC content keeps the pre-589 projection', () => {
  const { dir, ctx, installRoot } = fixture({ withEcc: false });
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    assert.ok(!files.some((f) => f.rel.includes('hooks-adapter')
      || f.rel.endsWith('/cursor/instructions.md')));
    assert.ok(!activationPlan.entries.some((e) => e.kind === 'hook-adapter'));
    const ruleDests = activationPlan.entries
      .filter((e) => e.host === 'cursor'
        && String(e.destination).startsWith('.cursor/rules/'))
      .map((e) => e.destination);
    assert.deepEqual(ruleDests, ['.cursor/rules/scopegrain.mdc']);
  } finally { cleanup(dir); }
});

test('activation is create-only and idempotent; nothing is written under any home', () => {
  const { dir, ctx, installRoot } = fixture();
  const home = makeTempDir('fake-home');
  const sgHome = makeTempDir('fake-sg-home');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let preview; let first; let second; let manifest;
    try {
      preview = prepareActivation(ctx, { host: 'cursor', installRoot });
      first = applyActivation(ctx, { host: 'cursor', installRoot });
      second = applyActivation(ctx, { host: 'cursor', installRoot });
      manifest = hostManifest(ctx, { host: 'cursor', installRoot });
    } finally { restore(); }
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    assert.ok(exists(dir, '.cursor/rules/scopegrain-ecc-common-agents.mdc'));
    assert.ok(exists(dir, '.cursor/agents/scopegrain-ecc-a11y-architect.md'));
    // The host hooks file is never a destination and never appears; the
    // MCP fragment stays a disclosed manual merge.
    assert.ok(!preview.files.some((f) => f.rel === '.cursor/hooks.json'));
    assert.ok(!exists(dir, '.cursor/hooks.json'));
    assert.ok(!exists(dir, '.cursor/AGENTS.md'));
    assert.ok(!exists(dir, '.cursor/mcp.json'));
    assert.ok(preview.skipped.some((s) => s.destination === '.cursor/mcp.json'
      && /manual merge/.test(s.reason)));
    assert.ok(manifest.shared.some((s) => s.destination === '.cursor/mcp.json'));
    assert.ok(!manifest.generated.some((g) => String(g.rel).startsWith('~')));
    // No home root received a single entry.
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }
});

test('a divergent ECC rule destination is CONFLICT and blocks the whole apply', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const target = '.cursor/rules/scopegrain-ecc-common-agents.mdc';
    const userBytes = '---\ndescription: user rule\nalwaysApply: true\n---\n\n# user\n';
    writeFile(dir, target, userBytes);
    const preview = prepareActivation(ctx, { host: 'cursor', installRoot });
    const file = preview.files.find((f) => f.rel === target);
    assert.equal(file.action, 'conflict');
    assert.throws(
      () => applyActivation(ctx, { host: 'cursor', installRoot }),
      (e) => e.code === 'PLAN_CONFLICT');
    // The user file survives byte-identical and nothing else was created.
    assert.equal(
      fs.readFileSync(path.join(dir, ...target.split('/')), 'utf8'), userBytes);
    assert.ok(!exists(dir, '.cursor/agents/scopegrain-ecc-a11y-architect.md'));
    assert.ok(!exists(dir, '.cursor/rules/scopegrain-ecc-common-security.mdc'));
  } finally { cleanup(dir); }
});
