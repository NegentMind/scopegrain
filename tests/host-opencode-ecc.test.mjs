// SPDX-License-Identifier: Apache-2.0
// OpenCode ECC adapter (task 588): mounted ECC content projects onto the
// supported OpenCode V2 surfaces (skills/commands/agents under the
// scopegrain- namespace, ecc- only where the converter namespaced a
// collision - 565) with .opencode/skills precedence over .agents/skills,
// distinct subagent names (SG `architect` vs ECC `ecc-architect`), and a
// declarative map for the kinds with no OpenCode surface. The 606 gate
// plugin wiring and the `supported` tier must survive untouched.
// Fixtures are disposable project trees; HOME roots point at disposable
// dirs so a leaked global write fails the test instead of touching the user.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  effectiveSupportTier, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import {
  OPENCODE_ECC_NOT_PROJECTED_REASONS, OPENCODE_SKILL_ROOT_PRECEDENCE,
  opencodeEccAdapter, opencodeEccForbiddenDestination,
} from '../src/hosts/opencode-ecc.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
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
const ADAPTER_REL = '.scopegrain/integrations/native/opencode/ecc-adapter.json';
const INSTR_REL = '.scopegrain/integrations/native/opencode/instructions.md';

// Converter-shaped mounted entries (inert markdown, sha256-verified by the
// workspace catalog): a colliding agent (`ecc-architect`, 565 P4), a
// colliding reviewer, a bare agent (`planner`), a bare skill
// (`article-writing`), a cross-kind bare skill (`architect` - same bare id
// as the SG agent, different kind), a command (modes required) and the
// kinds with no OpenCode surface (rule, prompt, reference).
const ECC_FILES = [
  { kind: 'agent', id: 'ecc-architect', rel: 'agents/architect.md',
    description: 'ECC architect', content: '# ecc architect\n' },
  { kind: 'agent', id: 'ecc-reviewer', rel: 'agents/reviewer.md',
    description: 'ECC reviewer', content: '# ecc reviewer\n' },
  { kind: 'agent', id: 'planner', rel: 'agents/planner.md',
    description: 'ECC planner (bare id)', content: '# ecc planner\n' },
  { kind: 'skill', id: 'article-writing',
    rel: 'skills/article-writing/SKILL.md',
    description: 'ECC article writing (bare id)', content: '# article writing\n' },
  { kind: 'skill', id: 'architect', rel: 'skills/architect/SKILL.md',
    description: 'ECC architect skill (cross-kind bare id)',
    content: '# architect skill\n' },
  { kind: 'command', id: 'ecc-plan', rel: 'commands/plan.md',
    description: 'ECC plan', content: '# ecc plan\n', modes: ['default'] },
  { kind: 'rule', id: 'ecc-common-agents', rel: 'rules/common-agents.md',
    description: 'ECC common agents rule', content: '# common agents\n' },
  { kind: 'prompt', id: 'ecc-brief', rel: 'prompts/brief.md',
    description: 'ECC brief prompt', content: '# brief\n' },
  { kind: 'reference', id: 'ecc-ref', rel: 'references/ref.md',
    description: 'ECC reference', content: '# ref\n' },
];

function mountEccBundle(dir) {
  const entries = ECC_FILES.map((f) => {
    writeFile(dir, `.scopegrain/bundles/ecc-integration/${f.rel}`, f.content);
    return {
      kind: f.kind, id: f.id,
      path: `bundles/ecc-integration/${f.rel}`,
      description: f.description, sha256: sha256(f.content),
      bundle: 'ecc-integration',
      ...(f.modes ? { modes: f.modes } : {}),
    };
  });
  writeJson(dir, '.scopegrain/mounted-catalog.json', { entries });
}

function fixture({ hosts = ['opencode'], withEcc = true } = {}) {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx(
    { ...DEFAULT_ANSWERS, hosts });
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

const fileByRel = (files, rel) => files.find((f) => f.rel === rel);
const frontmatterName = (text) =>
  text.split(/^---$/m)[1].match(/^name:\s*(.+)$/m)?.[1].trim()
    .replace(/^"|"$/g, '');

test('ECC content projects onto OpenCode surfaces; descriptor declares projected vs not', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const base = '.scopegrain/integrations/native/opencode/v2/';
    // Projected surfaces with the one native naming rule.
    for (const rel of [
      `${base}.opencode/agents/scopegrain-ecc-architect.md`,
      `${base}.opencode/agents/scopegrain-ecc-reviewer.md`,
      `${base}.opencode/agents/scopegrain-planner.md`,
      `${base}.opencode/skills/scopegrain-article-writing/SKILL.md`,
      `${base}.opencode/skills/scopegrain-architect/SKILL.md`,
      `${base}.opencode/commands/scopegrain-ecc-plan.md`,
    ]) {
      assert.ok(fileByRel(files, rel), `missing projected file ${rel}`);
    }
    // Subagent collision resolution: SG `architect` and ECC
    // `ecc-architect` are distinct subagents; the bare ECC agent keeps its
    // id under the namespace. Native names are pairwise distinct and no
    // OpenCode destination is duplicated.
    const agentDests = activationPlan.entries
      .filter((e) => e.host === 'opencode' && e.kind === 'agent')
      .map((e) => e.destination);
    assert.equal(new Set(agentDests).size, agentDests.length,
      'duplicate OpenCode agent destination');
    assert.ok(agentDests.includes('.opencode/agents/scopegrain-architect.md'));
    assert.ok(agentDests.includes('.opencode/agents/scopegrain-ecc-architect.md'));
    assert.ok(agentDests.includes('.opencode/agents/scopegrain-planner.md'));
    const eccArch = fileByRel(files,
      `${base}.opencode/agents/scopegrain-ecc-architect.md`)
      .content.toString('utf8');
    assert.equal(frontmatterName(eccArch), 'scopegrain-ecc-architect');
    assert.ok(eccArch.split(/^---$/m)[1].includes('mode: subagent'));
    const sgArch = fileByRel(files,
      `${base}.opencode/agents/scopegrain-architect.md`).content.toString('utf8');
    assert.equal(frontmatterName(sgArch), 'scopegrain-architect');
    // Cross-kind bare id: ECC skill `architect` lands in the skills root,
    // never colliding with the SG agent file in the agents root.
    const eccSkillArch = activationPlan.entries.find((e) =>
      e.host === 'opencode' && e.kind === 'skill' && e.id === 'architect');
    assert.equal(eccSkillArch.destination,
      '.opencode/skills/scopegrain-architect/SKILL.md');
    // Read-only denials follow policy agent ids, not name similarity: SG
    // `reviewer` carries the deny frontmatter, ECC `ecc-reviewer` does not.
    const sgReviewer = fileByRel(files,
      `${base}.opencode/agents/scopegrain-reviewer.md`).content.toString('utf8');
    assert.ok(sgReviewer.includes('effect: deny'));
    const eccReviewer = fileByRel(files,
      `${base}.opencode/agents/scopegrain-ecc-reviewer.md`).content.toString('utf8');
    assert.ok(!eccReviewer.includes('effect: deny'));

    // Declarative map: projected entries carry destinations; rule/prompt/
    // reference are declared not-projected with reasons (never silent).
    const adapter = JSON.parse(fileByRel(files, ADAPTER_REL)
      .content.toString('utf8'));
    assert.equal(adapter.format, 'opencode-ecc-adapter.v1');
    assert.equal(adapter.host, 'opencode');
    assert.equal(adapter.installed, false);
    assert.equal(adapter.eccSource.bundle, 'ecc-integration');
    assert.equal(adapter.eccSource.execution, 'never');
    assert.deepEqual(adapter.skillRootPrecedence,
      ['.opencode/skills', '.agents/skills', '.claude/skills']);
    assert.equal(adapter.gatePlugin.destination,
      '.opencode/plugins/scopegrain-gate.js');
    assert.equal(adapter.gatePlugin.eccPlugins, 'never-copied');
    const projectedKeys = adapter.projected.map((p) => `${p.kind}/${p.id}`);
    assert.ok(projectedKeys.includes('agent/ecc-architect'));
    assert.ok(projectedKeys.includes('skill/article-writing'));
    assert.ok(projectedKeys.includes('command/ecc-plan'));
    assert.ok(adapter.projected.every((p) => p.projected === true
      && typeof p.destination === 'string'
      && !opencodeEccForbiddenDestination(p.destination)));
    const notProjected = new Map(adapter.notProjected
      .map((p) => [`${p.kind}/${p.id}`, p]));
    for (const key of ['rule/ecc-common-agents', 'prompt/ecc-brief',
      'reference/ecc-ref']) {
      assert.ok(notProjected.has(key), `missing not-projected ${key}`);
      assert.equal(notProjected.get(key).projected, false);
      assert.ok(notProjected.get(key).reason.length > 0);
    }
    assert.ok(!adapter.projected.some((p) => p.kind === 'rule'));

    // Adapter + instructions are manual proposals in the plan.
    const adapterEntry = activationPlan.entries.find((e) =>
      e.host === 'opencode' && e.kind === 'ecc-adapter');
    assert.equal(adapterEntry.activationMode, 'manual');
    assert.equal(adapterEntry.destination, ADAPTER_REL);
    const instr = fileByRel(files, INSTR_REL).content.toString('utf8');
    for (const line of OPENCODE_SKILL_ROOT_PRECEDENCE) {
      assert.ok(instr.includes(line), `instructions missing ${line}`);
    }
    assert.ok(instr.includes('scopegrain-ecc-architect'));
    assert.ok(instr.includes('.opencode/plugins/scopegrain-gate.js'));
    assert.ok(instr.includes('never'));
    // No ECC-derived entry targets a plugin/tool surface.
    assert.ok(!activationPlan.entries.some((e) =>
      e.host === 'opencode' && e.id.startsWith('ecc-')
      && opencodeEccForbiddenDestination(String(e.destination))));
    // Tier: OpenCode stays supported, ECC layer included.
    assert.equal(effectiveSupportTier('opencode'), 'supported');
    assert.ok(activationPlan.entries
      .filter((e) => e.host === 'opencode')
      .every((e) => e.supportTier === 'supported'));
  } finally { cleanup(dir); }
});

test('skill-root precedence: same native name in .opencode/skills and .agents/skills, opencode copy wins by name', () => {
  const { dir, ctx, installRoot } = fixture({ hosts: ['opencode', 'antigravity'] });
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const oc = files.find((f) => f.rel.endsWith(
      '/opencode/v2/.opencode/skills/scopegrain-article-writing/SKILL.md'));
    assert.ok(oc, 'opencode ECC skill bridge');
    const ag = files.find((f) => f.rel.endsWith(
      '/.agents/skills/scopegrain-article-writing/SKILL.md')
      && f.rel.includes('/antigravity/'));
    assert.ok(ag, 'antigravity ECC skill bridge (shared .agents root)');
    // Identical native name across roots: OpenCode dedupes by name with
    // .opencode/skills first (measured precedence), so the projected
    // .opencode copy is the loaded one and no second id appears.
    assert.equal(frontmatterName(oc.content.toString('utf8')),
      'scopegrain-article-writing');
    assert.equal(frontmatterName(ag.content.toString('utf8')),
      frontmatterName(oc.content.toString('utf8')));
    const ocEntry = activationPlan.entries.find((e) =>
      e.host === 'opencode' && e.kind === 'skill' && e.id === 'article-writing');
    assert.equal(ocEntry.destination,
      '.opencode/skills/scopegrain-article-writing/SKILL.md');
    const adapter = JSON.parse(fileByRel(files, ADAPTER_REL)
      .content.toString('utf8'));
    assert.deepEqual(adapter.skillRootPrecedence,
      [...OPENCODE_SKILL_ROOT_PRECEDENCE]);
    assert.equal(adapter.skillRootPrecedence[0], '.opencode/skills');
  } finally { cleanup(dir); }
});

test('activation applies ECC bridges + 606 gate plugin, idempotent, nothing global, rule never written', () => {
  const { dir, ctx, installRoot } = fixture();
  const home = makeTempDir('fake-home');
  const sgHome = makeTempDir('fake-sg-home');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let preview; let first; let second;
    try {
      preview = prepareActivation(ctx, { host: 'opencode', installRoot });
      first = applyActivation(ctx, { host: 'opencode', installRoot });
      second = applyActivation(ctx, { host: 'opencode', installRoot });
    } finally { restore(); }
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    assert.ok(exists(dir, '.opencode/agents/scopegrain-ecc-architect.md'));
    assert.ok(exists(dir, '.opencode/skills/scopegrain-article-writing/SKILL.md'));
    assert.ok(exists(dir, '.opencode/commands/scopegrain-ecc-plan.md'));
    // 606 wiring intact: the Scopegrain gate plugin is applied by the
    // same activation and no ECC plugin/tool file appears.
    assert.ok(exists(dir, '.opencode/plugins/scopegrain-gate.js'));
    assert.ok(!fs.existsSync(path.join(dir, '.opencode', 'tools')));
    assert.ok(!fs.readdirSync(path.join(dir, '.opencode', 'plugins'))
      .some((f) => f.toLowerCase().includes('ecc')));
    // ECC rule/prompt/reference never become host files.
    assert.ok(!fs.existsSync(path.join(dir, '.opencode'))
      || !fs.readdirSync(path.join(dir, '.opencode'), { recursive: true })
        .some((f) => String(f).includes('ecc-common-agents')));
    // A-11: the instructions must state MCP activation via the project-local
    // `.opencode/opencode.json` written by host activate; the shared root
    // `opencode.jsonc` stays only an optional manual merge. The ECC adapter
    // map and instructions are written only as reviewable proposals inside
    // the config dir (destination == source), never as host surfaces.
    const instructions = fs.readFileSync(path.join(dir,
      '.scopegrain/integrations/native/opencode/instructions.md'), 'utf8');
    assert.match(instructions, /\.opencode\/opencode\.json/);
    assert.match(instructions, /host activate --host opencode/);
    assert.match(instructions, /never auto-applied and never required for MCP/);
    assert.ok(!/MCP stays a manual merge/.test(instructions));
    assert.ok(preview.skipped.some((s) => s.destination === 'opencode.jsonc'));
    assert.ok(!preview.skipped.some((s) => s.destination === ADAPTER_REL));
    assert.ok(preview.files.some((f) => f.rel === ADAPTER_REL
      && ['create', 'noop'].includes(f.action)));
    assert.ok(exists(dir, ADAPTER_REL));
    assert.ok(!exists(dir, 'opencode.jsonc'));
    // Tier in activation responses stays supported (pilot regression).
    assert.equal(preview.supportTier, 'supported');
    assert.equal(first.supportTier, 'supported');
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }
});

test('an OpenCode project without ECC content keeps the pre-588 projection', () => {
  const { dir, ctx, installRoot } = fixture({ withEcc: false });
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    assert.ok(!files.some((f) => f.rel === ADAPTER_REL || f.rel === INSTR_REL));
    assert.ok(!activationPlan.entries.some((e) => e.kind === 'ecc-adapter'));
    assert.equal(effectiveSupportTier('opencode'), 'supported');
  } finally { cleanup(dir); }
});

test('a divergent ECC agent destination is CONFLICT and blocks the whole apply', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const target = '.opencode/agents/scopegrain-ecc-architect.md';
    const userBytes = '---\nname: user agent\n---\n\n# user\n';
    writeFile(dir, target, userBytes);
    const preview = prepareActivation(ctx, { host: 'opencode', installRoot });
    const file = preview.files.find((f) => f.rel === target);
    assert.equal(file.action, 'conflict');
    assert.throws(
      () => applyActivation(ctx, { host: 'opencode', installRoot }),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(
      fs.readFileSync(path.join(dir, ...target.split('/')), 'utf8'), userBytes);
    assert.ok(!exists(dir, '.opencode/skills/scopegrain-article-writing/SKILL.md'));
    assert.ok(!exists(dir, '.opencode/plugins/scopegrain-gate.js'));
  } finally { cleanup(dir); }
});

test('opencodeEccAdapter builder: duplicates and forbidden destinations fail closed', () => {
  assert.throws(() => opencodeEccAdapter([
    { kind: 'agent', id: 'ecc-x', destination: '.opencode/agents/a.md' },
    { kind: 'agent', id: 'ECC-X', destination: '.opencode/agents/b.md' },
  ]), (e) => e.code === 'INVALID_ADAPTER_INPUT' && /duplicate/.test(e.message));
  for (const dest of ['.opencode/plugins/ecc-hooks.ts',
    '.opencode/tools/run-tests.ts']) {
    assert.throws(() => opencodeEccAdapter([
      { kind: 'skill', id: 'ecc-x', destination: dest },
    ]), (e) => e.code === 'INVALID_ADAPTER_INPUT'
      && /forbidden/.test(e.message));
    assert.equal(opencodeEccForbiddenDestination(dest), true);
  }
  assert.equal(opencodeEccForbiddenDestination(
    '.opencode/agents/scopegrain-ecc-architect.md'), false);
  assert.throws(() => opencodeEccAdapter('nope'),
    (e) => e.code === 'INVALID_ADAPTER_INPUT');
  assert.throws(() => opencodeEccAdapter([{ kind: 'skill' }]),
    (e) => e.code === 'INVALID_ADAPTER_INPUT');
  const mapped = opencodeEccAdapter([
    { kind: 'rule', id: 'ecc-r', destination: null },
    { kind: 'agent', id: 'ecc-a', destination: '.opencode/agents/x.md' },
    { kind: 'profile', id: 'ecc-p', destination: null },
  ]);
  assert.deepEqual(mapped.projected.map((p) => p.id), ['ecc-a']);
  assert.deepEqual(mapped.notProjected.map((p) => p.id), ['ecc-p', 'ecc-r']);
  assert.equal(mapped.notProjected[0].reason,
    OPENCODE_ECC_NOT_PROJECTED_REASONS.profile);
  assert.equal(mapped.eccSource.execution, 'never');
});
