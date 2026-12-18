// SPDX-License-Identifier: Apache-2.0
// Claude ECC projection (task 585): the ecc@ecc plugin rendered as
// equivalent native Scopegrain fragments (skills/agents/commands via the
// generic loop, rules only via the separate ecc-rule pack), a declarative
// hook adapter that never duplicates the plugin hooks.json (606), and an
// honest experimental tier: no live Claude Code session validates this
// projection (no `claude` binary was available to the 585 runtime), so no
// pilot evidence is claimed or fabricated here. Fixtures are disposable
// project trees; every home root points at a disposable directory.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  effectiveSupportTier, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import {
  CLAUDE_ECC_CONFIGURE_STEPS, CLAUDE_ECC_PLUGIN_ID, CLAUDE_ECC_SUPPORT,
  CLAUDE_ECC_SURFACES, CLAUDE_MINIMUM, assertClaudeEccProjectionClean,
  buildClaudeEccProjection, claudeEccHookAdapter, claudeEccInstructions,
} from '../src/hosts/claude-ecc.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import {
  installBundle, loadMounted, mountBundle, packEccSnapshot,
} from '../src/core/distribution.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, withEnv, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// ECC content mounted through the converter's fixed bundle id, one piece
// per frontier kind. Inert markdown only; nothing is executed.
const ECC_FILES = [
  { kind: 'agent', id: 'ecc-architect', rel: 'agents/architect.md',
    description: 'ECC architect', content: '# architect\n' },
  { kind: 'skill', id: 'ecc-article-writing',
    rel: 'skills/article-writing/SKILL.md',
    description: 'ECC article writing', content: '# article writing\n' },
  { kind: 'command', id: 'ecc-plan', rel: 'commands/plan.md',
    description: 'ECC plan command', content: '# plan\n' },
  { kind: 'rule', id: 'ecc-common-agents', rel: 'rules/common-agents.md',
    description: 'ECC common agents rule', content: '# common agents\n' },
  { kind: 'rule', id: 'ecc-common-security', rel: 'rules/common-security.md',
    description: 'ECC common security rule', content: '# common security\n' },
];

function mountEccBundle(dir) {
  const entries = ECC_FILES.map((f) => {
    writeFile(dir, `.scopegrain/bundles/ecc-integration/${f.rel}`, f.content);
    return {
      kind: f.kind, id: f.id,
      path: `bundles/ecc-integration/${f.rel}`,
      description: f.description, sha256: sha256(f.content),
      bundle: 'ecc-integration',
      ...(f.kind === 'command' ? { modes: ['default'] } : {}),
    };
  });
  writeJson(dir, '.scopegrain/mounted-catalog.json', { entries });
}

function fixture({ withEcc = true } = {}) {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx(
    { ...DEFAULT_ANSWERS, hosts: ['claude'] });
  if (withEcc) mountEccBundle(dir);
  return { dir, ctx, installRoot };
}

// Real 568/569 pack route (R1): a synthetic ECC source tree is packed by
// packEccSnapshot into per-domain packs (`ecc-rule`, `ecc-skill`),
// installed with installBundle and mounted with mountBundle, exactly as
// production does; mountBundle records `bundle: <packId>` verbatim in
// the mounted catalog. Mounted ids are read back from the mounted layer
// (loadMounted), never guessed from converter internals. Callers clean
// up both `dir` and `srcDir`.
const PIN_585_PACK = '585' + 'a'.repeat(37);

function packMountedFixture({ mountRulePack }) {
  const { dir, ctx, installRoot } = fixture({ withEcc: false });
  const srcDir = makeTempDir('ecc585-src');
  try {
    writeFile(srcDir, 'rules/common/zz585-coding.md',
      '# ZZ585 Coding\n\nBe careful.\n');
    writeFile(srcDir, 'skills/zz585-skill/SKILL.md',
      '---\nname: zz585-skill\ndescription: ZZ585 skill.\n---\n\n'
      + '# ZZ585 Skill\n');
    const packed = packEccSnapshot(ctx,
      { sourceRoot: srcDir, pinnedSha: PIN_585_PACK, apply: true });
    const packIds = packed.packs.map((p) => p.id);
    assert.ok(packIds.includes('ecc-rule'),
      `expected an ecc-rule pack, got: ${packIds.join(', ')}`);
    assert.ok(packIds.includes('ecc-skill'),
      `expected an ecc-skill pack, got: ${packIds.join(', ')}`);
    for (const pack of packed.packs) {
      const bundleDoc = JSON.parse(fs.readFileSync(
        path.join(dir, pack.bundle), 'utf8'));
      installBundle(ctx, bundleDoc,
        [{ uri: `file://${pack.catalog}` }], { apply: true });
    }
    mountBundle(ctx, 'ecc-skill');
    if (mountRulePack) mountBundle(ctx, 'ecc-rule');
    const mounted = loadMounted(ctx).entries;
    return {
      dir, ctx, installRoot, srcDir,
      ruleIds: mounted.filter((e) => e.bundle === 'ecc-rule').map((e) => e.id),
      skillIds: mounted.filter((e) => e.bundle === 'ecc-skill').map((e) => e.id),
    };
  } catch (e) {
    cleanup(srcDir);
    throw e;
  }
}

function render(ctx, installRoot) {
  const configDir = ctx.configDir ?? '.scopegrain';
  const catalog = loadWorkspaceCatalog({ ...ctx, configDir });
  return renderNativeAdapters(ctx.config, {
    configRel: CFG, projectRoot: ctx.projectRoot, installRoot, catalog,
  });
}

const BASE = '.scopegrain/integrations/native/claude';

test('585 equivalence: plugin surfaces project as native fragments (skills/agents/commands/rules)', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const rels = files.map((f) => f.rel);
    // Generic-loop bridges carry the converter ecc- prefix under the
    // policy namespace, for skills, agents and skill-form commands.
    assert.ok(rels.includes(`${BASE}/.claude/skills/scopegrain-ecc-article-writing/SKILL.md`));
    assert.ok(rels.includes(`${BASE}/.claude/agents/scopegrain-ecc-architect.md`));
    assert.ok(rels.includes(`${BASE}/.claude/skills/scopegrain-ecc-plan/SKILL.md`));
    const cmdEntry = activationPlan.entries.find((e) =>
      e.host === 'claude' && e.kind === 'command' && e.id === 'ecc-plan');
    assert.equal(cmdEntry.destination, '.claude/skills/scopegrain-ecc-plan/SKILL.md');
    assert.equal(cmdEntry.activationMode, 'apply');

    // Rules: separate ecc-rule pack, projected as skill-form bridges with
    // entry kind 'rule' (never an always-on surface).
    const ruleDests = activationPlan.entries
      .filter((e) => e.host === 'claude' && e.kind === 'rule')
      .map((e) => e.destination).sort();
    assert.deepEqual(ruleDests, [
      '.claude/skills/scopegrain-ecc-common-agents/SKILL.md',
      '.claude/skills/scopegrain-ecc-common-security/SKILL.md',
    ]);
    const ruleFile = files.find((f) => f.rel === `${BASE}/.claude/skills/scopegrain-ecc-common-agents/SKILL.md`);
    const header = ruleFile.content.toString('utf8').split(/^---$/m)[1];
    assert.match(header, /name: "scopegrain-ecc-common-agents"/);
    assert.match(header, /description:/);
    assert.match(header, /source: "rule\/ecc-common-agents"/);

    // The mounted counts travel in the descriptor, rules separated.
    const descriptor = JSON.parse(files.find(
      (f) => f.rel === `${BASE}/claude-ecc-projection.json`).content.toString('utf8'));
    assert.equal(descriptor.format, 'claude-ecc-projection.v1');
    assert.equal(descriptor.pluginEquivalent, 'ecc@ecc');
    assert.equal(descriptor.pluginInstalled, false);
    assert.equal(descriptor.installPlugins, false);
    assert.deepEqual(descriptor.packs.mountedEccDerived,
      { skill: 1, agent: 1, command: 1, rule: 2 });
    assert.equal(descriptor.packs.rulePack, 'ecc-rule');
    assert.match(descriptor.packs.ruleSeparation, /zero ECC rules/);
    assert.equal(descriptor.surfaces.rules.pack, 'ecc-rule');
    assert.equal(descriptor.surfaces.hooks.installed, false);
    assert.equal(descriptor.surfaces.pluginManifest.installed, false);
    assert.equal(descriptor.hooks.events, 8);
    assert.equal(descriptor.hooks.commandHooks, 28);
    assert.equal(descriptor.hooks.installed, false);
  } finally { cleanup(dir); }
});

test('585 stacking prohibition: no plugin manifest path, no ECC hooks.json, guard fails closed', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const candidates = [
      ...files.map((f) => f.rel),
      ...activationPlan.entries
        .filter((e) => e.host === 'claude').map((e) => e.destination),
    ];
    assert.ok(!candidates.some((c) => String(c).split('/').includes('.claude-plugin')),
      'no .claude-plugin path is ever projected');
    assert.ok(!candidates.some((c) => String(c).endsWith('hooks.json')),
      'no ECC hooks.json copy is ever projected (606)');
    assert.ok(!candidates.some((c) => String(c) === '.claude/settings.json'),
      'settings.json is never a destination of this projection');

    // The guard itself: a fabricated plugin/stacked entry fails the render.
    assert.throws(() => assertClaudeEccProjectionClean({
      entries: [{ destination: '.claude-plugin/plugin.json' }],
    }), (e) => e.code === 'INVALID_ADAPTER_INPUT'
      && /stacked ecc@ecc install prohibited/.test(e.message));
    assert.throws(() => assertClaudeEccProjectionClean({
      files: [{ rel: '.scopegrain/integrations/native/claude/.claude/hooks.json' }],
    }), (e) => e.code === 'INVALID_ADAPTER_INPUT'
      && /never copy an ECC hooks\.json/.test(e.message));
    // O1: the projection never writes settings either (606 manual merge).
    assert.throws(() => assertClaudeEccProjectionClean({
      entries: [{ destination: '.claude/settings.json' }],
    }), (e) => e.code === 'INVALID_ADAPTER_INPUT'
      && /never write \.claude\/settings\.json/.test(e.message));
    assert.equal(assertClaudeEccProjectionClean({ files, entries: [] }), true);

    // Descriptor + instructions declare the prohibition for the operator.
    const descriptor = JSON.parse(files.find(
      (f) => f.rel === `${BASE}/claude-ecc-projection.json`).content.toString('utf8'));
    assert.equal(descriptor.stacking.pluginPlusFragments, 'prohibited');
    assert.equal(descriptor.stacking.pluginPlusManualFullInstall, 'prohibited');
    const instr = files.find((f) => f.rel === `${BASE}/instructions.md`)
      .content.toString('utf8');
    assert.match(instr, /Stacking is prohibited/);
    assert.match(instr, /Choose exactly ONE route/);
    assert.match(instr, /never edits user-global Claude/);
  } finally { cleanup(dir); }
});

test('585 declarative hook adapter: 604 matrix mapped, zero commands copied, 606 pointer only', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files } = render(ctx, installRoot);
    const adapter = JSON.parse(files.find(
      (f) => f.rel === `${BASE}/hooks-adapter.json`).content.toString('utf8'));
    assert.equal(adapter.format, 'claude-ecc-hook-adapter.v1');
    assert.equal(adapter.pluginEquivalent, 'ecc@ecc');
    assert.equal(adapter.installed, false);
    assert.equal(adapter.runtime, 'never');
    assert.equal(adapter.events.length, 8);
    assert.equal(
      adapter.events.reduce((n, e) => n + e.entries, 0), 28);
    assert.ok(adapter.events.every((e) => e.command === 'never-copied'));
    assert.deepEqual(adapter.gateEvents, ['PreToolUse']);
    assert.match(adapter.note, /never duplicated \(606\)/);
    assert.match(adapter.gateProposal, /host gate --host claude/);
    assert.match(adapter.gateProposal, /606 manual merge/);
    const policy = JSON.parse(fs.readFileSync(fileURLToPath(
      new URL('../policy/ecc-hook-profiles.json', import.meta.url)), 'utf8'));
    assert.equal(adapter.eccSource.ref, policy.source.ref);
    assert.equal(adapter.eccSource.execution, 'never');
    // Unit-level: the adapter builder never invents commands from input.
    const built = claudeEccHookAdapter(policy);
    assert.ok(built.events.every((e) => e.command === 'never-copied'));
  } finally { cleanup(dir); }
});

test('585 configure-ecc: guided host-activate steps, separate from the 606 gate flow', () => {
  const steps = CLAUDE_ECC_CONFIGURE_STEPS.join('\n');
  assert.match(steps, /host activate --host claude --apply/);
  assert.match(steps, /host activate --host claude` \(writes nothing\)|Preview \(writes nothing\)/);
  assert.match(steps, /separate ecc-rule pack/);
  assert.match(steps, /host gate --host claude/);
  // R2: step 2 points at the real read-only diagnosis verb. The
  // eccLifecycleReport (diagnoseEccInstallation) warnings are exposed
  // by the dry-run update/init/adopt plans, never by `doctor`.
  assert.match(steps, /scopegrain update --project <root>/);
  assert.match(steps, /eccLifecycleReport/);
  assert.match(steps, /preexisting ecc\.install\.v1 state read-only/);
  assert.doesNotMatch(steps, /scopegrain doctor/);
  assert.match(steps, /NOT part of configure-ecc/);
  assert.match(steps, /duplicating the ECC plugin hooks\.json is prohibited/i);
  const instr = claudeEccInstructions('.scopegrain/');
  assert.match(instr, /configure-ecc \(guided host-activate flow\)/);
  for (const step of CLAUDE_ECC_CONFIGURE_STEPS) {
    assert.ok(instr.includes(step), `instructions carry step: ${step.slice(0, 40)}`);
  }
  // The descriptor carries the same flow for machine consumers.
  const descriptor = buildClaudeEccProjection({ counts: { rule: 1 } });
  assert.deepEqual(descriptor.configureEcc, [...CLAUDE_ECC_CONFIGURE_STEPS]);
});

test('585 honest tier: claude stays experimental, capability floor declared, no numeric version fabricated', () => {
  assert.equal(effectiveSupportTier('claude'), 'experimental');
  assert.equal(CLAUDE_ECC_SUPPORT.tier, 'experimental');
  assert.equal(CLAUDE_ECC_SUPPORT.pilot, 'not-validated');
  assert.match(CLAUDE_ECC_SUPPORT.reason, /no `claude` binary on PATH/);
  assert.match(CLAUDE_ECC_SUPPORT.reason, /none is fabricated/);
  // Declared minimum: capability floor with an explicit null numeric
  // version (a pilot must record the literal version first).
  assert.equal(CLAUDE_MINIMUM.numericVersion, null);
  assert.equal(CLAUDE_MINIMUM.status, 'capability-floor-unverified');
  assert.ok(CLAUDE_MINIMUM.features.some((f) => f.includes('.claude/skills/')));
  assert.ok(CLAUDE_MINIMUM.features.some((f) => f.includes('.claude/agents/')));
  assert.ok(CLAUDE_MINIMUM.pilotRecordingRequired
    .some((r) => r.includes('claude --version')));
  const { dir, ctx, installRoot } = fixture();
  try {
    const { activationPlan } = render(ctx, installRoot);
    assert.ok(activationPlan.entries
      .filter((e) => e.host === 'claude')
      .every((e) => e.supportTier === 'experimental'));
    assert.equal(activationPlan.hosts.claude.supportTier, 'experimental');
    const descriptor = buildClaudeEccProjection({ counts: {} });
    assert.equal(descriptor.support.tier, 'experimental');
    assert.equal(descriptor.minimum.numericVersion, null);
  } finally { cleanup(dir); }
});

// R3 golden pin (byte-for-byte claim): the bare-Claude projection of
// the mini fixture with NO ECC mounted, captured from the actual bare
// output at the 585-fix base. Determinism was verified empirically:
// two separate processes produced byte-identical sorted rel+sha256
// lines and entry tuples, so the golden path (not a claim downgrade)
// is the honest fix. If an intentional change alters the bare
// projection, regenerate from the actual bare output and review the
// diff -- never relax this pin to silence a regression.
const BARE_CLAUDE_GOLDEN_FILES = [
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-architect.md fc83fa2edaae408cd07e5bc359508950a2a0ddb66422713ef0fdee483718b188',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-harness-maintainer.md be446c8bf7cb88595da34e75adeed64886c93f224ccc3e8d737b47db8adca607',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-release-engineer.md b67f27b62dad9defbb6d3bb3665d4f649e3db49b11a4133d0d39040c6d8917a3',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-requirements-analyst.md fbca419ab1fde17ae3b341078da490a904052bfc5b2fa2d8a77af4029acee7b4',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-researcher.md 00b0b0302165fc9ffbe46deea7934831d15843e89b7ccbccd6d0e4e4dea1c503',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-reviewer.md a3d3a35d576ccef93d20044574237fd955fe038e2db01025e336c113cd71f198',
  '.scopegrain/integrations/native/claude/.claude/agents/scopegrain-security-auditor.md 8bccb9d05323c1260557ac8115c35a3469a97eab3c5e4b27dcd6adfcabdeee54',
  '.scopegrain/integrations/native/claude/.claude/skills/scopegrain-mini-skill/SKILL.md 8dc6ee066ec8e09a253a0678e4d12777ca9bf0d0f3856ff76a1048472729e02d',
  '.scopegrain/integrations/native/claude/.claude/skills/scopegrain-pipeline/SKILL.md 90eb1f710c200f6f74201075b211797c3ada56a5be2d7f00219dd01e1c4dc6bb',
  '.scopegrain/integrations/native/claude/.claude/skills/scopegrain-plan-work/SKILL.md 8e8f3e07db4272a0bdc0ee5472f7ceeb9d15c1f512fb9f73dbfdb32eaf4bf5c5',
  '.scopegrain/integrations/native/claude/.claude/skills/scopegrain-planning-and-task-breakdown/SKILL.md f8dfdb17d0022dd4df586f202d60d0b5ba1dded7206495ddb2c2c54494a2e020',
  '.scopegrain/integrations/native/claude/.claude/skills/scopegrain-test-driven-development/SKILL.md 7cc074458be03da09616454064b970518f227914b0d2de1d86182ce4c765ead0',
];
const BARE_CLAUDE_GOLDEN_ENTRIES = [
  ['claude', 'command', 'plan-work', '.claude/skills/scopegrain-plan-work/SKILL.md'],
  ['claude', 'skill', 'mini-skill', '.claude/skills/scopegrain-mini-skill/SKILL.md'],
  ['claude', 'skill', 'planning-and-task-breakdown', '.claude/skills/scopegrain-planning-and-task-breakdown/SKILL.md'],
  ['claude', 'skill', 'test-driven-development', '.claude/skills/scopegrain-test-driven-development/SKILL.md'],
  ['claude', 'agent', 'reviewer', '.claude/agents/scopegrain-reviewer.md'],
  ['claude', 'agent', 'architect', '.claude/agents/scopegrain-architect.md'],
  ['claude', 'agent', 'security-auditor', '.claude/agents/scopegrain-security-auditor.md'],
  ['claude', 'agent', 'researcher', '.claude/agents/scopegrain-researcher.md'],
  ['claude', 'agent', 'harness-maintainer', '.claude/agents/scopegrain-harness-maintainer.md'],
  ['claude', 'agent', 'requirements-analyst', '.claude/agents/scopegrain-requirements-analyst.md'],
  ['claude', 'agent', 'release-engineer', '.claude/agents/scopegrain-release-engineer.md'],
  ['claude', 'command-alias', 'pipeline', '.claude/skills/scopegrain-pipeline/SKILL.md'],
  ['claude', 'mcp', 'scopegrain', '.mcp.json'],
];

test('585 bare Claude project (no ECC mounted) is byte-for-byte the pre-585 projection (golden pin)', () => {
  const { dir, ctx, installRoot } = fixture({ withEcc: false });
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const fileLines = files.map((f) => `${f.rel} ${sha256(f.content)}`).sort();
    assert.deepEqual(fileLines, BARE_CLAUDE_GOLDEN_FILES);
    assert.deepEqual(
      activationPlan.entries.map((e) => [e.host, e.kind, e.id, e.destination]),
      BARE_CLAUDE_GOLDEN_ENTRIES);
  } finally { cleanup(dir); }
});

test('585 R1 pack route: ecc-rule pack mounted via the real 568/569 packs projects rule bridges + descriptor + hook adapter', () => {
  const fx = packMountedFixture({ mountRulePack: true });
  try {
    const { dir, ctx, installRoot, ruleIds, skillIds } = fx;
    assert.ok(ruleIds.length >= 1,
      'the ecc-rule pack mounted at least one rule entry');
    assert.ok(skillIds.length >= 1,
      'the ecc-skill pack mounted at least one skill entry');
    const { files, activationPlan } = render(ctx, installRoot);
    const rels = files.map((f) => f.rel);
    // Rule bridges: one per mounted ecc-rule entry, skill-form under the
    // policy namespace -- the same shape the bundle-unique route emits.
    const ruleDests = activationPlan.entries
      .filter((e) => e.host === 'claude' && e.kind === 'rule')
      .map((e) => e.destination).sort();
    assert.deepEqual(ruleDests,
      ruleIds.map((id) => `.claude/skills/scopegrain-${id}/SKILL.md`).sort());
    for (const dest of ruleDests) {
      assert.ok(rels.includes(`${BASE}/${dest}`),
        `missing rule bridge file for ${dest}`);
    }
    // Descriptor + declarative hook adapter ride the same derivation.
    const descriptor = JSON.parse(files.find(
      (f) => f.rel === `${BASE}/claude-ecc-projection.json`).content.toString('utf8'));
    assert.equal(descriptor.packs.mountedEccDerived.rule, ruleIds.length);
    assert.equal(descriptor.packs.mountedEccDerived.skill, skillIds.length);
    assert.ok(rels.includes(`${BASE}/hooks-adapter.json`));
    assert.ok(activationPlan.entries.some((e) => e.host === 'claude'
      && e.kind === 'hook-adapter'));
    assert.ok(activationPlan.entries.some((e) => e.host === 'claude'
      && e.kind === 'projection'));
  } finally { cleanup(fx.dir); cleanup(fx.srcDir); }
});

test('585 R1 pack separation: ecc-rule pack omitted (ecc-skill mounted) -> zero rule bridges, descriptor + hook adapter present', () => {
  const fx = packMountedFixture({ mountRulePack: false });
  try {
    const { ctx, installRoot, ruleIds, skillIds } = fx;
    assert.deepEqual(ruleIds, [], 'no ecc-rule entry is mounted');
    assert.ok(skillIds.length >= 1,
      'the ecc-skill pack mounted at least one skill entry');
    const { files, activationPlan } = render(ctx, installRoot);
    const rels = files.map((f) => f.rel);
    // The separation is real, not a tautology: other ECC content is
    // mounted and projects, yet zero rule bridges appear.
    assert.ok(!activationPlan.entries.some((e) => e.host === 'claude'
      && e.kind === 'rule'),
      'zero rule bridges when the ecc-rule pack is not mounted');
    for (const id of skillIds) {
      assert.ok(rels.includes(
        `${BASE}/.claude/skills/scopegrain-${id}/SKILL.md`),
        `mounted ecc-skill ${id} still projects via the generic loop`);
    }
    const descriptor = JSON.parse(files.find(
      (f) => f.rel === `${BASE}/claude-ecc-projection.json`).content.toString('utf8'));
    assert.equal(descriptor.packs.mountedEccDerived.rule, 0);
    assert.equal(descriptor.packs.mountedEccDerived.skill, skillIds.length);
    assert.ok(rels.includes(`${BASE}/hooks-adapter.json`),
      'hook adapter is present even without the rule pack');
  } finally { cleanup(fx.dir); cleanup(fx.srcDir); }
});

test('585 activation: create-only apply is idempotent, settings/hooks never written, homes untouched', () => {
  const { dir, ctx, installRoot } = fixture();
  const home = makeTempDir('fake-home-585');
  const sgHome = makeTempDir('fake-sg-home-585');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let preview; let first; let second;
    try {
      preview = prepareActivation(ctx, { host: 'claude', installRoot });
      first = applyActivation(ctx, { host: 'claude', installRoot });
      second = applyActivation(ctx, { host: 'claude', installRoot });
    } finally { restore(); }
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    assert.equal(preview.supportTier, 'experimental');
    assert.ok(exists(dir, '.claude/skills/scopegrain-ecc-common-agents/SKILL.md'));
    assert.ok(exists(dir, '.claude/agents/scopegrain-ecc-architect.md'));
    // The ECC projection never writes plugin state, ECC hooks or settings:
    // the executable gate remains the separate manual 606 merge.
    assert.ok(!exists(dir, '.claude-plugin'));
    assert.ok(!exists(dir, '.claude/hooks.json'));
    assert.ok(!exists(dir, '.claude/settings.json'));
    assert.ok(!preview.files.some((f) => f.rel === '.claude/settings.json'));
    assert.ok(!preview.files.some((f) => f.rel.endsWith('hooks.json')));
    // MCP stays a disclosed manual merge, never applied.
    assert.ok(!exists(dir, '.mcp.json'));
    assert.ok(preview.skipped.some((s) => s.destination === '.mcp.json'
      && /manual merge/.test(s.reason)));
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }
});

test('585 divergent ECC rule destination is CONFLICT and blocks the whole apply', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const target = '.claude/skills/scopegrain-ecc-common-agents/SKILL.md';
    const userBytes = '# user-owned skill\n';
    writeFile(dir, target, userBytes);
    const preview = prepareActivation(ctx, { host: 'claude', installRoot });
    const file = preview.files.find((f) => f.rel === target);
    assert.equal(file.action, 'conflict');
    assert.throws(
      () => applyActivation(ctx, { host: 'claude', installRoot }),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(
      fs.readFileSync(path.join(dir, ...target.split('/')), 'utf8'), userBytes);
    assert.ok(!exists(dir, '.claude/agents/scopegrain-ecc-architect.md'));
  } finally { cleanup(dir); }
});

test('585 surfaces table: every plugin surface maps to a fragment or an explicit none', () => {
  assert.equal(CLAUDE_ECC_PLUGIN_ID, 'ecc@ecc');
  assert.equal(CLAUDE_ECC_SURFACES.skills.fragment,
    '.claude/skills/scopegrain-ecc-<raw>/SKILL.md');
  assert.equal(CLAUDE_ECC_SURFACES.agents.fragment,
    '.claude/agents/scopegrain-ecc-<raw>.md');
  assert.equal(CLAUDE_ECC_SURFACES.rules.pack, 'ecc-rule');
  assert.equal(CLAUDE_ECC_SURFACES.hooks.installed, false);
  assert.equal(CLAUDE_ECC_SURFACES.pluginManifest.installed, false);
});
