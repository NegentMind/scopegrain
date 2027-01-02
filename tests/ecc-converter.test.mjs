// SPDX-License-Identifier: Apache-2.0
// ECC converter (566): per-kind conversion, fail-closed gates, multi-root
// dedup with sha evidence, 558/560/565 boundaries and the classified
// non-convertibles report. Fixtures are synthetic; no ECC content is copied
// and nothing from the source tree is ever executed.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadCatalog, loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { renderPlaceholders } from '../src/core/placeholders.mjs';
import { parseRuleMeta, ruleMatchesStack } from '../src/core/rule-meta.mjs';
import { opencodeEccAdapter } from '../src/hosts/opencode-ecc.mjs';
import {
  ECC_CONDITIONED_PATHS, ECC_EXCLUDED_PATHS, ECC_NON_CONVERTIBLE_CATEGORIES,
  ECC_PARAM_DEFAULTS, ECC_TARGET_KINDS, catalogIdSets, classifyEccNature,
  classifyEccPath, compareEccStrings, convertEccSnapshot, eccLicenseState,
  eccNamespaceId, eccNoticeGroup, findEccPlaceholder, parseEccFrontmatter,
} from '../src/core/ecc-converter.mjs';
import { run } from '../src/cli.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir, trySymlink, writeFile,
} from './helpers.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) cleanup(d); });

function eccTree(files) {
  const dir = makeTempDir('ecc');
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) writeFile(dir, rel, content);
  return dir;
}

const EMPTY_CATALOG = { entries: [], aliases: [] };
const catalog = (entries = [], aliases = []) => ({ entries, aliases });

function convert(root, opts = {}) {
  return convertEccSnapshot({
    sourceRoot: root,
    catalog: opts.catalog ?? EMPTY_CATALOG,
    ...opts,
  });
}

const agentMd = (name, extra = '') =>
  `---\nname: ${name}\ndescription: Agent ${name}.\n${extra}---\n\n# ${name}\n\nBody of ${name}.\n`;
const skillMd = (name, desc = `Skill ${name}.`) =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\nBody of ${name}.\n`;
const commandMd = (desc = 'A command.') =>
  `---\ndescription: ${desc}\n---\n\n# Command\n\nRun it.\n`;
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

test('converts an agent to a Scopegrain agent entry', () => {
  const root = eccTree({ 'agents/alpha.md': agentMd('alpha', 'tools: Read\nmodel: opus\n') });
  const plan = convert(root);
  assert.equal(plan.entries.length, 1);
  const entry = plan.entries[0];
  assert.equal(entry.kind, 'agent');
  assert.equal(entry.id, 'alpha');
  assert.equal(entry.path, 'resources/advanced/agents/alpha.md');
  assert.equal(entry.tier, 'advanced');
  assert.equal(entry.description, 'Agent alpha.');
  assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  const file = plan.files[0];
  assert.equal(file.rel, entry.path);
  assert.equal(file.sourcePath, 'agents/alpha.md');
  assert.match(file.content, /^---\nname: alpha\ndescription: Agent alpha\.\n---\n/);
  assert.doesNotMatch(file.content, /^tools:/m);
  assert.match(file.content, /Body of alpha\./);
});

test('converts a skill with declarative support files and excludes embedded executables', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/references/note.md': '# Note\n',
    'skills/beta/scripts/run.py': 'print(1)\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries.length, 1);
  const row = plan.rows[0];
  assert.equal(row.entry.path, 'resources/advanced/skills/beta/SKILL.md');
  assert.deepEqual(row.supportFiles.map((s) => [s.sourcePath, s.rel]), [[
    'skills/beta/references/note.md',
    'resources/advanced/skills/beta/references/note.md',
  ]]);
  const held = plan.nonConvertibles.find((n) => n.path === 'skills/beta/scripts/run.py');
  assert.equal(held.category, 'skill-embedded-executable');
});

test('converts commands and legacy shims, and reports id-bearing READMEs', () => {
  const root = eccTree({
    'commands/plan.md': commandMd(),
    'legacy-command-shims/commands/verify.md': commandMd('Legacy verify.'),
    'legacy-command-shims/README.md': '# Shims\n',
    'rules/README.md': '# Rules\n',
  });
  const plan = convert(root);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'command/plan', 'command/verify',
  ]);
  assert.deepEqual(plan.report.sections.noIds, [
    'legacy-command-shims/README.md', 'rules/README.md',
  ]);
});

test('converts rules with the composite id and rule-meta frontmatter', () => {
  const root = eckTreeRules();
  const plan = convert(root);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'rule/common-coding-style', 'rule/react-hooks',
  ]);
  for (const file of plan.files) {
    assert.doesNotMatch(file.content, /^---\nname:/);
  }
  const hooks = plan.files.find((f) => f.rel.endsWith('react-hooks.md'));
  assert.equal(
    hooks.content,
    '---\nstatus: active\norigin.source: imported\ncategory: other\nactivation.stacks: react\n---\n# React Hooks\n\nUse hooks well.\n',
  );
});

function eckTreeRules() {
  return eccTree({
    'rules/common/coding-style.md': '# Coding Style\n\nBe immutable.\n',
    'rules/react/hooks.md': '# React Hooks\n\nUse hooks well.\n',
    'rules/README.md': '# Rules\n',
  });
}

test('maps a rule paths frontmatter onto rule-meta activation.globs', () => {
  const root = eccTree({
    'rules/common/scoped.md': '---\npaths:\n  - "**/*.ts"\n  - "src/**"\n---\n# Scoped\n\nText.\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries[0].id, 'common-scoped');
  assert.match(plan.files[0].content,
    /^---\nstatus: active\norigin\.source: imported\ncategory: other\nactivation\.globs: \*\*\/\*\.ts, src\/\*\*\n---\n/);
});

test('converts contexts as prompts and JSON contexts as validated profiles', () => {
  const profile = {
    schemaVersion: 1, id: 'ignored-source-id', description: 'Composition context.',
    skills: ['x'], rules: [], references: [], activation: 'explicit',
    externalServices: [],
  };
  const root = eccTree({
    'contexts/dev.md': '# Development Context\n\nWrite code.\n',
    'contexts/composition.json': JSON.stringify(profile),
  });
  const plan = convert(root, {
    catalog: catalog([{ kind: 'skill', id: 'x', path: 'resources/core/skills/x/SKILL.md', description: 'x', tier: 'core' }]),
  });
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'profile/composition', 'prompt/dev',
  ]);
  const prof = plan.files.find((f) => f.rel.endsWith('composition.json'));
  const doc = JSON.parse(prof.content);
  assert.equal(doc.id, 'composition');
  assert.deepEqual(doc.skills, ['x']);
  assert.equal(doc.description, 'Composition context.');
});

test('fails closed on a JSON context that is not a profile document', () => {
  const root = eccTree({ 'contexts/config.json': '{"mode":"fast"}\n' });
  const plan = convert(root);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].reason, 'render-invalid');
  assert.equal(plan.rows[0].error.code, 'PROFILE_MALFORMED');
});

test('converts the workflow README as a reference and reports the workflow script', () => {
  const root = eccTree({
    'workflows/README.md': '# ECC native workflows (pilot)\n\nDocs.\n',
    'workflows/orch-review.workflow.js': 'export const meta = {};\n',
  });
  const plan = convert(root);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'reference/workflows-readme',
  ]);
  assert.equal(plan.files[0].content, '# ECC native workflows (pilot)\n\nDocs.\n');
  assert.ok(plan.nonConvertibles.some((n) =>
    n.path === 'workflows/orch-review.workflow.js'
    && n.category === 'workflow-executable'));
});

test('fails closed on malformed or unclosed frontmatter', () => {
  const root = eccTree({
    'agents/bad.md': '---\nname: bad\nnot a key value\n---\n\n# Bad\n',
    'agents/unclosed.md': '---\nname: unclosed\ndescription: d\n\n# Unclosed\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries.length, 0);
  assert.deepEqual(plan.rows.map((r) => r.error.code), [
    'ECC_FRONTMATTER_MALFORMED', 'ECC_FRONTMATTER_MALFORMED',
  ]);
});

test('fails closed on unresolved {{ placeholders in frontmatter and body', () => {
  const root = eccTree({
    'agents/p1.md': agentMd('p1'),
    'agents/p2.md': '---\nname: p2\ndescription: {{ desc }}\n---\n\n# P2\n',
    'agents/p3.md': `${agentMd('p3')}\nUse {{ args }}.\n`,
    'agents/p4.md': `${agentMd('p4')}\nUnclosed {{ marker.\n`,
  });
  const plan = convert(root);
  assert.deepEqual(plan.entries.map((e) => e.id), ['p1']);
  const held = plan.rows.filter((r) => r.reason === 'placeholder');
  assert.equal(held.length, 3);
  for (const r of held) assert.equal(r.error.code, 'ECC_PLACEHOLDER_UNRESOLVED');
  assert.match(held[0].error.message, /'{{ desc }}'/);
});

test('fails closed when no description can be derived', () => {
  const root = eccTree({ 'agents/nod.md': '---\nname: nod\n---\n' });
  const plan = convert(root);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].error.code, 'ECC_DESCRIPTION_MISSING');
});

test('derives a description from the first heading when frontmatter has none', () => {
  const root = eccTree({ 'rules/common/style.md': '# Style Rules\n\nText.\n' });
  const plan = convert(root);
  assert.equal(plan.entries[0].description, 'Style Rules');
});

test('parses block-scalar descriptions as valid frontmatter', () => {
  const root = eccTree({
    'skills/blk/SKILL.md': '---\nname: blk\ndescription: >-\n  Folded line one\n  and line two.\n---\n\n# Blk\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries[0].description, 'Folded line one and line two.');
});

test('namespaces an exact canonical collision (SG keeps the bare id)', () => {
  const cat = catalog([
    { kind: 'agent', id: 'architect', path: 'resources/core/agents/architect.md', description: 'd', tier: 'core' },
  ]);
  const root = eccTree({ 'agents/architect.md': agentMd('architect') });
  const plan = convert(root, { catalog: cat });
  assert.equal(plan.rows[0].class, 'EXACT-CANONICAL');
  assert.equal(plan.entries[0].id, 'ecc-architect');
  assert.equal(plan.report.counts.renamed, 1);
});

test('namespaces cross-kind collisions only under the any-kind scope', () => {
  const cat = catalog([], [
    { kind: 'command', id: 'research', target: 'investigate' },
  ]);
  cat.entries.push({
    kind: 'rule', id: 'review', path: 'resources/core/rules/review.md',
    description: 'd', tier: 'core',
  });
  const root = eccTree({
    'contexts/research.md': '# Research Context\n\nRead.\n',
    'contexts/review.md': '# Review Context\n\nCheck.\n',
  });
  const anyKind = convert(root, { catalog: cat });
  assert.deepEqual(anyKind.rows.map((r) => r.class), ['CROSS-KIND', 'CROSS-KIND']);
  assert.deepEqual(anyKind.entries.map((e) => e.id), ['ecc-research', 'ecc-review']);
  const sameKindOnly = convert(root, {
    catalog: cat, params: { P2_NAMESPACE_SCOPE: 'SOLO_EXACTO_MISMO_KIND' },
  });
  assert.deepEqual(sameKindOnly.entries.map((e) => e.id), ['research', 'review']);
});

test('prefix is idempotent and compared case-insensitively', () => {
  assert.equal(eccNamespaceId('guide'), 'ecc-guide');
  assert.equal(eccNamespaceId('ecc-guide'), 'ecc-guide');
  assert.equal(eccNamespaceId('ECC-Guide'), 'ECC-Guide');
  const root = eccTree({ 'skills/ecc-guide/SKILL.md': skillMd('ecc-guide') });
  const plan = convert(root, { params: { P2_NAMESPACE_SCOPE: 'SIEMPRE_IDEMPOTENTE' } });
  assert.equal(plan.entries[0].id, 'ecc-guide');
});

test('deduplicates byte-identical multi-root copies to one entry', () => {
  const content = skillMd('beta');
  const root = eccTree({
    'skills/beta/SKILL.md': content,
    '.agents/skills/beta/SKILL.md': content,
  });
  const plan = convert(root);
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.rows[0].sourcePath, 'skills/beta/SKILL.md');
  assert.deepEqual(plan.rows[0].discarded.map((d) => [d.path, d.sha256]),
    [['.agents/skills/beta/SKILL.md', sha(content)]]);
  assert.equal(plan.report.counts.identicalMultiRootIds, 1);
  assert.equal(plan.report.counts.divergentIds, 0);
});

test('canonical root wins on divergent copies and discards are reported with sha', () => {
  const canonical = skillMd('beta', 'Canonical copy.');
  const hidden = skillMd('beta', 'Hidden copy.');
  const root = eccTree({
    'skills/beta/SKILL.md': canonical,
    '.agents/skills/beta/SKILL.md': hidden,
  });
  const plan = convert(root);
  assert.equal(plan.rows[0].sourcePath, 'skills/beta/SKILL.md');
  assert.equal(plan.rows[0].sourceSha256, sha(canonical));
  assert.equal(plan.report.sections.divergences.length, 1);
  assert.deepEqual(plan.report.sections.divergences[0].discarded,
    [{ path: '.agents/skills/beta/SKILL.md', sha256: sha(hidden) }]);
});

test('P3 alternatives: alphabetical promotion and hold-until-597', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta', 'Canonical copy.'),
    '.agents/skills/beta/SKILL.md': skillMd('beta', 'Hidden copy.'),
    'docs/ja-JP/skills/beta/SKILL.md': skillMd('beta', 'Translated copy.'),
  });
  const alphabetical = convert(root, { params: { P3_ROOT_DIVERGENT: 'ALFABETICA_PRIMERA' } });
  assert.equal(alphabetical.rows[0].sourcePath, '.agents/skills/beta/SKILL.md');
  const held = convert(root, { params: { P3_ROOT_DIVERGENT: 'NINGUNA_HASTA_597' } });
  assert.equal(held.entries.length, 0);
  assert.equal(held.rows[0].reason, 'divergent-root-held');
});

test('translations never compete for the primary id', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta', 'English.'),
    'docs/ja-JP/skills/beta/SKILL.md': skillMd('beta', 'Japanese.'),
  });
  const plan = convert(root);
  assert.equal(plan.rows[0].sourcePath, 'skills/beta/SKILL.md');
  assert.deepEqual(plan.rows[0].translations,
    [{ path: 'docs/ja-JP/skills/beta/SKILL.md', locale: 'ja-JP' }]);
  assert.equal(plan.report.sections.divergences.length, 0);
});

test('retains conditioned pieces until their NOTICE row exists; excludes 558', () => {
  const root = eccTree({
    'skills/postgres-patterns/SKILL.md': skillMd('postgres-patterns'),
    'skills/osint-investigation/SKILL.md': skillMd('osint-investigation'),
    'skills/osint-investigation/LICENSE.txt': 'CC BY-SA\n',
  });
  const blocked = convert(root);
  assert.equal(blocked.entries.length, 0);
  assert.equal(blocked.rows.find((r) => r.raw === 'postgres-patterns').reason,
    'conditioned-NOTICE');
  assert.equal(blocked.rows.find((r) => r.raw === 'osint-investigation').reason,
    'excluded-558');
  assert.equal(blocked.report.sections.excluded.length, 2);
  const unblocked = convert(root, { noticeGroups: ['supabase'] });
  assert.deepEqual(unblocked.entries.map((e) => e.id), ['postgres-patterns']);
});

test('558 closed lists keep their literal shape and groups', () => {
  assert.equal(ECC_EXCLUDED_PATHS.length, 15);
  assert.equal(ECC_CONDITIONED_PATHS.length, 56);
  assert.equal(new Set(ECC_EXCLUDED_PATHS).size, 15);
  assert.equal(new Set(ECC_CONDITIONED_PATHS).size, 56);
  assert.equal(eccLicenseState('skills/osint-investigation/SKILL.md'), 'excluida');
  assert.equal(eccLicenseState('skills/postgres-patterns/SKILL.md'),
    'incluida-condicionada-NOTICE');
  assert.equal(eccLicenseState('skills/api-design/SKILL.md'), 'incluida');
  assert.equal(eccNoticeGroup('skills/postgres-patterns/SKILL.md'), 'supabase');
  assert.equal(eccNoticeGroup('skills/react-performance/SKILL.md'), 'vercel');
  assert.equal(eccNoticeGroup('skills/context-and-decisions/SKILL.md'), 'matt-pocock');
  assert.equal(eccNoticeGroup('scripts/hooks/insaits-security-monitor.py'), 'insaits');
  assert.equal(eccNoticeGroup('skills/energy-procurement/SKILL.md'), 'evos');
});

test('never emits a kind outside the seven declarative destinations', () => {
  const root = eccTree({
    'mcp-configs/mcp-servers.json': '{"mcpServers":{}}\n',
    '.mcp.json': '{"mcpServers":{}}\n',
    'hooks/hooks.json': '{"hooks":{}}\n',
    'hooks/hermes/notify.py': 'print(1)\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries.length, 0);
  for (const entry of plan.entries) assert.ok(ECC_TARGET_KINDS.includes(entry.kind));
  const categories = plan.nonConvertibles.map((n) => n.category).sort();
  assert.deepEqual(categories, ['hook-profile', 'hook-runtime', 'mcp-config', 'mcp-config']);
  for (const n of plan.nonConvertibles) {
    assert.ok(ECC_NON_CONVERTIBLE_CATEGORIES.includes(n.category));
  }
});

test('post-transform duplicate ids are reported, never emitted', () => {
  const root = eccTree({
    'skills/guide/SKILL.md': skillMd('guide'),
    'skills/ecc-guide/SKILL.md': skillMd('ecc-guide'),
  });
  const plan = convert(root, { params: { P2_NAMESPACE_SCOPE: 'SIEMPRE_IDEMPOTENTE' } });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.report.counts.postTransformDuplicates, 2);
  for (const row of plan.rows) {
    assert.equal(row.error.code, 'ECC_POST_TRANSFORM_DUPLICATE');
  }
});

test('an id that would shadow a same-kind alias fails closed', () => {
  const cat = catalog([], [
    { kind: 'skill', id: 'ecc-progress', target: 'progress' },
  ]);
  const root = eccTree({ 'skills/ecc-progress/SKILL.md': skillMd('ecc-progress') });
  const plan = convert(root, { catalog: cat });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].error.code, 'ECC_ALIAS_SHADOW');
});

test('an invalid final id is reported, never truncated', () => {
  const root = eccTree({ 'skills/Bad_Id/SKILL.md': skillMd('Bad_Id') });
  const plan = convert(root);
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].error.code, 'ECC_ID_INVALID');
});

test('P4 excludes the architect piece when the owner chose exclusion', () => {
  const cat = catalog([
    { kind: 'agent', id: 'architect', path: 'resources/core/agents/architect.md', description: 'd', tier: 'core' },
  ]);
  const root = eccTree({ 'agents/architect.md': agentMd('architect') });
  const plan = convert(root, {
    catalog: cat, params: { P4_PIEZA_ARCHITECT_ECC: 'EXCLUIR_PIEZA' },
  });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].reason, 'excluded-by-P4');
});

test('P1 alternatives stop at the piece instead of improvising', () => {
  const cat = catalog([
    { kind: 'agent', id: 'architect', path: 'resources/core/agents/architect.md', description: 'd', tier: 'core' },
  ]);
  const root = eccTree({ 'agents/architect.md': agentMd('architect') });
  const eccWins = convert(root, {
    catalog: cat, params: { P1_PRECEDENCE: 'ECC_GANA_BUNDLE' },
  });
  assert.equal(eccWins.entries.length, 0);
  assert.equal(eccWins.rows[0].error.code, 'ECC_PRECEDENCE_REQUIRES_CHANGE');
  const fusion = convert(root, {
    catalog: cat, params: { P1_PRECEDENCE: 'FUSION_CASO_A_CASO' },
  });
  assert.equal(fusion.entries.length, 0);
  assert.equal(fusion.rows[0].error.code, 'ECC_FUSION_REQUIRES_VERDICT');
});

test('resolves declared dependency references or fails closed', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta'),
    'agents/alpha.md': agentMd('alpha', 'skills:\n  - beta\n'),
    'agents/gamma.md': agentMd('gamma', 'skills:\n  - missing\n'),
  });
  const plan = convert(root);
  assert.ok(plan.entries.some((e) => e.id === 'alpha'));
  assert.ok(!plan.entries.some((e) => e.id === 'gamma'));
  const gamma = plan.rows.find((r) => r.raw === 'gamma');
  assert.equal(gamma.error.code, 'ECC_REFERENCE_UNRESOLVED');
});

test('path-derived id wins over a mismatching frontmatter name (reported)', () => {
  const root = eccTree({ 'agents/beta.md': agentMd('architect') });
  const plan = convert(root);
  assert.equal(plan.entries[0].id, 'beta');
  assert.equal(plan.rows[0].nameMismatch, true);
});

test('tier assignment is converter-declared, never content-declared', () => {
  const root = eccTree({
    'skills/beta/SKILL.md': skillMd('beta'),
    'agents/alpha.md': agentMd('alpha', 'tier: core\n'),
  });
  const byKind = convert(root, { tierByKind: { skill: 'core' }, tierDefault: 'experimental' });
  assert.equal(byKind.entries.find((e) => e.kind === 'skill').tier, 'core');
  assert.equal(byKind.entries.find((e) => e.kind === 'agent').tier, 'experimental');
  assert.throws(() => convert(root, { tierDefault: 'bogus' }), /tierDefault/);
});

test('rejects unknown parameters and limits', () => {
  const root = eccTree({ 'agents/alpha.md': agentMd('alpha') });
  assert.throws(() => convert(root, { params: { P9: 'x' } }), /P9/);
  assert.throws(() => convert(root, { params: { P1_PRECEDENCE: 'NOPE' } }), /P1_PRECEDENCE/);
  assert.throws(() => convert(root, { limits: { maxWhatever: 1 } }), /maxWhatever/);
});

test('bounded reads fail closed instead of truncating', () => {
  const root = eccTree({ 'agents/big.md': `---\nname: big\ndescription: Big.\n---\n${'x'.repeat(4096)}\n` });
  const plan = convert(root, { limits: { maxFileBytes: 512 } });
  assert.equal(plan.entries.length, 0);
  assert.equal(plan.rows[0].error.code, 'ECC_FILE_TOO_LARGE');
});

test('rejects a source root that is not a real directory', () => {
  assert.throws(() => convertEccSnapshot({
    sourceRoot: path.join(makeTempDir('ecc-missing'), 'nope'),
  }), /sourceRoot/);
});

test('converts deterministically: identical plans and sorted outputs', () => {
  const root = eccTree({
    'agents/zeta.md': agentMd('zeta'),
    'agents/alpha.md': agentMd('alpha'),
    'skills/beta/SKILL.md': skillMd('beta'),
    'commands/plan.md': commandMd(),
  });
  const a = convert(root);
  const b = convert(root);
  assert.deepEqual(a, b);
  const keys = a.entries.map((e) => `${e.kind}/${e.id}`);
  assert.deepEqual(keys, [...keys].sort());
  const paths = a.nonConvertibles.map((n) => n.path);
  assert.deepEqual(paths, [...paths].sort());
});

test('catalogIdSets measures the live manifest documents', () => {
  const sets = catalogIdSets(catalog(
    [{ kind: 'agent', id: 'Architect' }],
    [{ kind: 'command', id: 'research', target: 'Architect' }],
  ));
  assert.ok(sets.canon.has('agent/architect'));
  assert.ok(sets.alias.has('command/research'));
  assert.deepEqual([...sets.anyIds.get('architect')], ['agent']);
  assert.deepEqual([...sets.anyIds.get('research')], ['command']);
});

test('classifies snapshot paths with the 556 vocabulary', () => {
  assert.equal(classifyEccPath('agents/x.md').type, 'agent');
  assert.equal(classifyEccPath('skills/x/SKILL.md').root, 'canonical');
  assert.equal(classifyEccPath('docs/ja-JP/skills/x/SKILL.md').locale, 'ja-JP');
  assert.equal(classifyEccPath('src/llm/core.py').type, 'src-llm');
  assert.equal(classifyEccPath('pi/core/skills/x/SKILL.md').root, 'pi-core');
  assert.equal(classifyEccPath('.claude/agents/x.md').root, 'host-hidden');
  assert.equal(classifyEccNature('scripts/x.sh'), 'ejecutable');
  assert.equal(classifyEccNature('assets/logo.png'), 'binario');
  assert.equal(classifyEccNature('docs/readme.md'), 'declarativo');
  assert.equal(classifyEccNature('scripts/pre-push', '#!/bin/sh\n'), 'ejecutable');
});

test('frontmatter parser keeps nested maps, lists and inline lists', () => {
  const parsed = parseEccFrontmatter(
    '---\nname: x\npaths:\n  - "a/**"\n  - b\ntags: [one, "two"]\nmetadata:\n  origin: ECC\n---\nBody\n');
  assert.equal(parsed.data.name, 'x');
  assert.deepEqual(parsed.data.paths, ['a/**', 'b']);
  assert.deepEqual(parsed.data.tags, ['one', 'two']);
  assert.equal(parsed.data.metadata.origin, 'ECC');
  assert.equal(parsed.body, 'Body\n');
  assert.deepEqual(findEccPlaceholder('ok {{ x }}'), { index: 3, snippet: '{{ x }}' });
});

test('default parameters are the registered owner answers P1-P4 = a/a/a/a', () => {
  assert.deepEqual(ECC_PARAM_DEFAULTS, {
    P1_PRECEDENCE: 'SG_GANA_NAMESPACIA',
    P2_NAMESPACE_SCOPE: 'SOLO_COLISION_CUALQUIER_KIND',
    P3_ROOT_DIVERGENT: 'CANONICA_CON_INFORME',
    P4_PIEZA_ARCHITECT_ECC: 'CONVERTIR_NAMESPACE',
  });
});

test('entry documents carry only manifest keys and a locale is resolved', () => {
  const root = eccTree({ 'agents/alpha.md': agentMd('alpha', 'locale: es\n') });
  const plan = convert(root);
  assert.deepEqual(Object.keys(plan.entries[0]).sort(),
    ['description', 'id', 'kind', 'path', 'sha256', 'tier']);
  assert.equal(plan.rows[0].locale, 'es');
  const invalid = convert(eccTree({ 'agents/beta.md': agentMd('beta', 'locale: not a locale!\n') }));
  assert.equal(invalid.rows[0].locale, 'en');
});

test('converted entries load through the existing Scopegrain catalog', () => {
  const root = eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'skills/beta/SKILL.md': skillMd('beta'),
    'rules/common/style.md': '# Style\n\nRules.\n',
    'contexts/dev.md': '# Development Context\n\nWrite code.\n',
  });
  const plan = convert(root);
  assert.equal(plan.entries.length, 4);
  const install = makeTempDir('ecc-install');
  dirs.push(install);
  writeFile(install, 'resources/manifest.json', `${JSON.stringify({
    schemaVersion: 1, version: '0.0.1', entries: plan.entries, aliases: [],
  }, null, 2)}\n`);
  for (const f of plan.files) writeFile(install, f.rel, f.content);
  const loaded = loadCatalog({ installRoot: install, verifyResources: true });
  assert.equal(loaded.entries.length, 4);
  assert.deepEqual(loaded.entries.map((e) => `${e.kind}/${e.id}`), [
    'agent/alpha', 'prompt/dev', 'rule/common-style', 'skill/beta',
  ]);
  assert.equal(loaded.integrity, 'installation');
});

// ---- task 736: declared gaps from the 566 review ------------------------

test('symlinks in the snapshot are counted, never followed', () => {
  const outside = eccTree({ 'skills/outside/SKILL.md': skillMd('outside') });
  const root = eccTree({ 'agents/alpha.md': agentMd('alpha') });
  const linked = trySymlink(outside, path.join(root, 'skills'));
  if (!linked) return; // filesystem without junction support
  const plan = convert(root);
  assert.equal(plan.report.counts.symlinks, 1);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'agent/alpha',
  ]);
  // Nothing under the link was read: the outside skill is not a candidate.
  assert.ok(!plan.rows.some((r) => r.raw === 'outside'));
  // The source root itself must resolve to a real directory, never a link.
  assert.throws(
    () => convertEccSnapshot({ sourceRoot: path.join(root, 'skills') }),
    (e) => e.code === 'ECC_SOURCE_INVALID');
});

test('the bounded walk fails closed at every limit', () => {
  const root = eccTree({
    'agents/a.md': agentMd('a'),
    'agents/b.md': agentMd('b'),
    'skills/deep/x/SKILL.md': skillMd('deep'),
  });
  const isCode = (code) => (e) => e && e.code === code;
  assert.throws(() => convert(root, { limits: { maxFiles: 2 } }),
    isCode('ECC_SNAPSHOT_TOO_LARGE'));
  assert.throws(() => convert(root, { limits: { maxDepth: 1 } }),
    (e) => e.code === 'ECC_SNAPSHOT_TOO_LARGE' && /max depth/.test(e.message));
  assert.throws(() => convert(root, { limits: { maxDirEntries: 1 } }),
    (e) => e.code === 'ECC_SNAPSHOT_TOO_LARGE' && /entries/.test(e.message));
  for (const bad of [0, -1, 1.5, 'x']) {
    assert.throws(() => convert(root, { limits: { maxFiles: bad } }),
      isCode('INVALID_VALUE'), `limit ${bad}`);
  }
  const plan = convert(root, {
    limits: { maxFiles: 10, maxDepth: 5, maxDirEntries: 10 },
  });
  assert.equal(plan.report.counts.walkedFiles, 3);
});

test('P3 governs ids that exist only in non-canonical roots', () => {
  const hidden = skillMd('gamma', 'Hidden copy.');
  const translated = skillMd('gamma', 'Translated copy.');
  const root = eccTree({
    '.agents/skills/gamma/SKILL.md': hidden,
    'docs/ja-JP/skills/gamma/SKILL.md': translated,
  });
  const held = convert(root);
  assert.equal(held.entries.length, 0);
  assert.deepEqual(held.report.sections.onlyNonCanonical, [{
    kind: 'skill', raw: 'gamma',
    copies: [
      { path: '.agents/skills/gamma/SKILL.md', root: 'host-hidden',
        locale: null, sha256: sha(hidden) },
      { path: 'docs/ja-JP/skills/gamma/SKILL.md', root: 'docs',
        locale: 'ja-JP', sha256: sha(translated) },
    ],
  }]);
  // The hold-all variant keeps the same posture.
  const holdAll = convert(root, { params: { P3_ROOT_DIVERGENT: 'NINGUNA_HASTA_597' } });
  assert.equal(holdAll.entries.length, 0);
  assert.equal(holdAll.report.sections.onlyNonCanonical.length, 1);
  // The alphabetical variant is the only one that promotes a copy, and the
  // group stays reported either way.
  const promoted = convert(root,
    { params: { P3_ROOT_DIVERGENT: 'ALFABETICA_PRIMERA' } });
  assert.deepEqual(promoted.entries.map((e) => e.id), ['gamma']);
  assert.equal(promoted.rows[0].sourcePath, '.agents/skills/gamma/SKILL.md');
  assert.equal(promoted.report.sections.onlyNonCanonical.length, 1);
});

test('skill support files pass the same gates as the primary', () => {
  const outside = eccTree({ 'payload.md': '# Outside\n' });
  const root = eccTree({
    'skills/gated/SKILL.md': skillMd('gated'),
    'skills/gated/references/ok.md': '# Ok\n',
    'skills/gated/references/template.md': 'Use {{ args }}.\n',
    'skills/gated/scripts/run.sh': 'echo hi\n',
  });
  const linked = trySymlink(outside,
    path.join(root, 'skills', 'gated', 'references', 'linked'));
  const plan = convert(root);
  const row = plan.rows.find((r) => r.raw === 'gated');
  assert.deepEqual(row.supportFiles.map((s) => s.sourcePath),
    ['skills/gated/references/ok.md']);
  // A support file carrying an unresolved marker never travels silently.
  assert.deepEqual(row.supportSkipped, [{
    sourcePath: 'skills/gated/references/template.md', reason: 'placeholder',
  }]);
  assert.equal(plan.report.counts.supportFilesSkipped, 1);
  // An executable support file is payload, already reported as such.
  assert.ok(plan.nonConvertibles.some((n) =>
    n.path === 'skills/gated/scripts/run.sh'
    && n.category === 'skill-embedded-executable'));
  // A linked support directory is never descended (when links are allowed).
  if (linked) {
    assert.ok(!row.supportFiles.some((s) => s.sourcePath.includes('linked')));
    assert.ok(!row.supportSkipped.some((s) => s.sourcePath.includes('linked')));
  }
});

test('an unreadable support file fails the skill closed, not the whole conversion', () => {
  const root = eccTree({
    'agents/fine.md': agentMd('fine'),
    'skills/bounded/SKILL.md': skillMd('bounded'),
    'skills/bounded/references/big.md': `# Big\n\n${'x'.repeat(4096)}\n`,
  });
  const plan = convert(root, { limits: { maxFileBytes: 1024 } });
  assert.deepEqual(plan.entries.map((e) => e.id), ['fine']);
  const row = plan.rows.find((r) => r.raw === 'bounded');
  assert.equal(row.entry, null);
  assert.equal(row.reason, 'support-invalid');
  assert.equal(row.error.code, 'ECC_FILE_TOO_LARGE');
  assert.ok(plan.errors.some((e) => e.code === 'ECC_FILE_TOO_LARGE'));
});

test('ordering is exact code-unit order, not ICU collation', () => {
  // ICU collation puts 'alpha' before 'Zeta'; code-unit order puts the
  // uppercase 'Z' (90) before the lowercase 'a' (97).
  assert.equal(compareEccStrings('Zeta', 'alpha'), -1);
  assert.equal(compareEccStrings('alpha', 'Zeta'), 1);
  assert.equal(compareEccStrings('a', 'a'), 0);
  const root = eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'agents/Zeta.md': agentMd('Zeta'),
    'agents/beta.md': agentMd('beta'),
  });
  const plan = convert(root);
  // Literal expectation over the id sort (case preserved).
  assert.deepEqual(plan.entries.map((e) => e.id), ['Zeta', 'alpha', 'beta']);
  // Structural guard: no locale-dependent comparison may creep back in.
  const source = fs.readFileSync(
    new URL('../src/core/ecc-converter.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.localeCompare\(/);
});

test('resource ecc-convert previews the classified report and writes the plan with --apply', async () => {
  const { dir } = bootstrappedMiniCtx();
  dirs.push(dir);
  // One workspace-snapshot entry so the command binds the live catalog.
  writeFile(dir, '.scopegrain/resources/skills/base-skill/SKILL.md', '# Base\n');
  writeFile(dir, '.scopegrain/catalog.json', `${JSON.stringify({
    schemaVersion: 2,
    entries: [{
      kind: 'skill', id: 'base-skill', description: 'Base skill.',
      path: 'resources/skills/base-skill/SKILL.md', sha256: sha('# Base\n'),
    }],
    aliases: [],
  }, null, 2)}\n`);
  const ecc = eccTree({
    'agents/probe-736.md': agentMd('probe-736'),
    'commands/probe-736-cmd.md': commandMd('A probe command.'),
    'scripts/run.js': 'export default 1;\n',
  });
  const io = fakeIO();
  assert.equal(await run(
    ['resource', 'ecc-convert', '--project', dir, '--source', ecc], io), 0);
  const preview = JSON.parse(io.out.stdout.at(-1));
  assert.equal(preview.mode, 'dry-run');
  assert.equal(preview.applied, false);
  assert.equal(preview.source.root, path.resolve(ecc));
  assert.equal(preview.summary.emitted, 2);
  assert.equal(preview.report.counts.walkedFiles, 3);
  assert.equal(preview.params.P1_PRECEDENCE, 'SG_GANA_NAMESPACIA');
  assert.deepEqual(preview.errors, []);

  const outRel = '.scopegrain/reports/ecc-plan-736.json';
  const outAbs = path.join(dir, ...outRel.split('/'));
  const io2 = fakeIO();
  assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
    '--source', ecc, '--out', outRel], io2), 0);
  const planned = JSON.parse(io2.out.stdout.at(-1));
  assert.equal(planned.out, outRel);
  assert.ok(planned.bytes > 0);
  assert.match(planned.sha256, /^[0-9a-f]{64}$/);
  assert.equal(fs.existsSync(outAbs), false); // preview never writes

  const io3 = fakeIO();
  assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
    '--source', ecc, '--out', outRel, '--apply'], io3), 0);
  const applied = JSON.parse(io3.out.stdout.at(-1));
  assert.equal(applied.mode, 'applied');
  assert.equal(applied.applied, true);
  assert.equal(applied.sha256, planned.sha256);
  const plan = JSON.parse(fs.readFileSync(outAbs, 'utf8'));
  assert.equal(plan.schemaVersion, 1);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'agent/probe-736', 'command/probe-736-cmd',
  ]);
  assert.equal(plan.files.length, 2);
  assert.ok(Array.isArray(plan.rows));
  assert.ok(Array.isArray(plan.report.sections.excluded));

  // Create-only: a second apply never overwrites the existing plan.
  const io4 = fakeIO();
  assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
    '--source', ecc, '--out', outRel, '--apply'], io4), 1);
  assert.equal(JSON.parse(io4.out.stderr.at(-1)).error.code, 'CONFLICT');

  // The plan destination stays inside the project root.
  const io5 = fakeIO();
  assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
    '--source', ecc, '--out', '../escape.json', '--apply'], io5), 1);
  assert.equal(JSON.parse(io5.out.stderr.at(-1)).error.code, 'INVALID_PATH');

  // --apply without --out is a usage error (nothing to write).
  const io6 = fakeIO();
  assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
    '--source', ecc, '--apply'], io6), 2);
});

test('resource ecc-convert refuses an --out directory swapped for a junction after validation', async (t) => {
  const { dir } = bootstrappedMiniCtx();
  dirs.push(dir);
  const outside = makeTempDir('ecc-out-escape');
  dirs.push(outside);
  writeFile(dir, '.scopegrain/resources/skills/base-skill/SKILL.md', '# Base\n');
  writeFile(dir, '.scopegrain/catalog.json', `${JSON.stringify({
    schemaVersion: 2,
    entries: [{
      kind: 'skill', id: 'base-skill', description: 'Base skill.',
      path: 'resources/skills/base-skill/SKILL.md', sha256: sha('# Base\n'),
    }],
    aliases: [],
  }, null, 2)}\n`);
  const ecc = eccTree({ 'agents/probe-740.md': agentMd('probe-740') });
  const configDir = path.join(dir, '.scopegrain');
  // The --out directory does not exist yet: the handler must create it.
  const segmentAbs = path.join(configDir, 'reports-740');
  const outRel = '.scopegrain/reports-740/plan.json';
  const escaped = path.join(outside, 'reports-740', 'plan.json');
  const probe = path.join(dir, 'probe-link');
  if (!trySymlink(outside, probe)) {
    t.skip('symlink creation unavailable');
    return;
  }
  fs.rmSync(probe, { recursive: true, force: true });
  // Race simulation: the mkdir of the segment swaps its parent
  // (.scopegrain) for a junction to an outside directory. This is exactly
  // the TOCTOU window between resolveInside and the recursive mkdir:
  // resolveInside already accepted the real chain, and only a helper that
  // re-verifies the chain below the root before/after creating can refuse.
  const parked = path.join(dir, '.scopegrain-parked');
  const original = fs.mkdirSync;
  let swapped = false;
  t.mock.method(fs, 'mkdirSync', function mocked(p, ...rest) {
    if (!swapped && path.resolve(String(p)) === segmentAbs) {
      swapped = true;
      fs.renameSync(configDir, parked);
      fs.symlinkSync(outside, configDir, 'junction');
    }
    return original.call(fs, p, ...rest);
  });
  try {
    const io = fakeIO();
    assert.equal(await run(['resource', 'ecc-convert', '--project', dir,
      '--source', ecc, '--out', outRel, '--apply'], io), 1);
    assert.equal(swapped, true, 'fixture must reach the mkdir of --out');
    assert.equal(JSON.parse(io.out.stderr.at(-1)).error.code,
      'SYMLINK_REJECTED');
    // Fail-closed: nothing is ever written through the swapped chain.
    assert.equal(fs.existsSync(escaped), false);
  } finally {
    t.mock.restoreAll();
    if (swapped) {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.renameSync(parked, configDir);
    }
  }
});

// ---- 4f5a6e13 & 3640160f: commands, placeholders, rules, stacks, overlay -

test('4f5a6e13: findEccPlaceholder ignores {{ inside fenced code and inline code spans', () => {
  assert.equal(findEccPlaceholder('Use `{{ value }}` in Vue templates.\n'), null);
  assert.equal(
    findEccPlaceholder('Example:\n```tsx\n<div dangerouslySetInnerHTML={{ __html: safe }} />\n```\n'),
    null,
  );
  assert.equal(
    findEccPlaceholder('````text\n```tsx\n<div x={{ a: 1 }} />\n```\n````\n'),
    null,
  );
  const hit = findEccPlaceholder('Prose {{ unresolved }} here.\n');
  assert.ok(hit !== null && hit.snippet.includes('{{ unresolved }}'));
});

test('4f5a6e13: commands fail closed on {SCRIPT} without script: and resolve $ARGUMENTS and handoffs', () => {
  const root = eccTree({
    'commands/bad-script.md': '---\ndescription: Needs script.\n---\nRun {SCRIPT}\n',
    'commands/good-script.md': '---\ndescription: Has script.\nscript: scripts/run.sh\n---\nRun {SCRIPT} with $ARGUMENTS and __X_COMMAND_PLAN__\n',
  });
  const plan = convert(root);
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), ['command/good-script']);
  assert.deepEqual(plan.entries[0].modes, ['default']);
  const bad = plan.rows.find((r) => r.raw === 'bad-script');
  assert.equal(bad.reason, 'placeholder');
  assert.equal(bad.error.code, 'ECC_PLACEHOLDER_UNRESOLVED');
  const rendered = renderPlaceholders(plan.files[0].content, {
    arguments: '--dry-run',
    handoffMap: { plan: '/plan-work' },
  });
  assert.match(rendered, /Run scripts\/run\.sh with --dry-run and \/plan-work/);
});

test('4f5a6e13: command collisions with native aliases and cross-kind ecc-* ids never duplicate', () => {
  const cat = catalog(
    [{ kind: 'skill', id: 'ecc-guide', path: 'resources/advanced/skills/ecc-guide/SKILL.md', description: 'g', tier: 'advanced' }],
    [{ kind: 'command', id: 'pipeline', mode: 'plan', default: true, target: 'plan-work', targetMode: 'default' }],
  );
  const root = eccTree({
    'commands/pipeline.md': commandMd('ECC pipeline.'),
    'commands/ecc-guide.md': commandMd('ECC guide command.'),
    'commands/plan.md': commandMd('ECC plan.'),
  });
  const plan = convert(root, { catalog: cat });
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'command/ecc-guide-command',
    'command/ecc-pipeline',
    'command/plan',
  ]);
});

test('3640160f: rule lifecycle headers, stack/language activation and local overlay with collisions', () => {
  const cat = catalog([
    { kind: 'skill', id: 'react-patterns', path: 'resources/advanced/skills/react-patterns/SKILL.md', description: 'rp', tier: 'advanced' },
  ]);
  const root = eccTree({
    'rules/common/coding-style.md': '> **Status:** Draft\n\n# Common Coding Style\n\nBe clean.\n',
    'rules/rust/security.md': '> **Status:** Deprecated - replaced by common-security\n\n# Rust Security\n\nCheck.\n',
    'rules/react/patterns.md': '---\npaths:\n  - "src/**/*.tsx"\n---\n> **Status:** In review\n\n# React Patterns\n\nUse hooks.\n',
  });
  const plan = convert(root, { catalog: cat });
  assert.deepEqual(plan.entries.map((e) => `${e.kind}/${e.id}`), [
    'rule/common-coding-style',
    'rule/ecc-react-patterns',
    'rule/rust-security',
  ]);
  const commonMeta = parseRuleMeta(plan.files.find((f) => f.rel.endsWith('common-coding-style.md')).content, 'common');
  const rustMeta = parseRuleMeta(plan.files.find((f) => f.rel.endsWith('rust-security.md')).content, 'rust');
  const reactMeta = parseRuleMeta(plan.files.find((f) => f.rel.endsWith('ecc-react-patterns.md')).content, 'react');

  assert.equal(commonMeta.status, 'proposed');
  assert.equal(commonMeta.category, 'code-style');
  assert.equal(commonMeta.origin.source, 'imported');
  assert.equal(rustMeta.status, 'archived');
  assert.equal(rustMeta.category, 'security');
  assert.deepEqual(rustMeta.activation.languages, ['rust']);
  assert.equal(reactMeta.status, 'proposed');
  assert.equal(reactMeta.category, 'architecture');
  assert.deepEqual(reactMeta.activation.stacks, ['react']);
  assert.deepEqual(reactMeta.activation.globs, ['src/**/*.tsx']);

  // Opt-in stack/language filtering: transversal matches always; scoped fails closed on empty.
  assert.equal(ruleMatchesStack(commonMeta, {}), true);
  assert.equal(ruleMatchesStack(rustMeta, {}), false);
  assert.equal(ruleMatchesStack(rustMeta, { languages: ['rust'] }), true);
  assert.equal(ruleMatchesStack(rustMeta, { languages: ['python'] }), false);
  assert.equal(ruleMatchesStack(reactMeta, { stacks: ['react'] }), true);

  // Local overlay rules/local loads alongside imported rules without copying rules to opencode plugin.
  const project = makeTempDir('ecc-rule-overlay');
  dirs.push(project);
  writeFile(project, '.scopegrain/config.json', `${JSON.stringify({
    schemaVersion: 1, methodology: 'organic-sdd', locale: 'en', hosts: ['opencode'],
  }, null, 2)}\n`);
  const snapEntries = plan.entries.map((e) => ({
    ...e,
    path: `resources/rules/${e.id}.md`,
  }));
  writeFile(project, '.scopegrain/catalog.json', `${JSON.stringify({
    schemaVersion: 2, entries: snapEntries, aliases: [],
  }, null, 2)}\n`);
  for (const f of plan.files) {
    const id = path.posix.basename(f.rel);
    writeFile(project, `.scopegrain/resources/rules/${id}`, f.content);
  }
  writeFile(project, '.scopegrain/rules/local/project-local.md',
    '---\nstatus: active\nactivation.stacks: react\n---\n# Local\n\nLocal rule.\n');

  const loaded = loadWorkspaceCatalog(
    { projectRoot: project, configDir: '.scopegrain' },
    { verifyResources: true },
  );
  assert.ok(loaded.entries.some((e) => e.id === 'project-local' && e.overlay === 'local'));
  assert.ok(loaded.entries.some((e) => e.id === 'ecc-react-patterns'));

  // Local rule colliding with an imported rule fails closed.
  writeFile(project, '.scopegrain/rules/local/rust-security.md',
    '---\nstatus: active\n---\n# Collide\n');
  assert.throws(
    () => loadWorkspaceCatalog(
      { projectRoot: project, configDir: '.scopegrain' },
      { verifyResources: true },
    ),
    (e) => e.code === 'CATALOG_DUPLICATE',
  );

  // OpenCode ECC adapter keeps rules in notProjected (never copied to plugin/host).
  const adapter = opencodeEccAdapter(
    plan.entries.map((e) => ({ kind: e.kind, id: e.id, destination: null })),
  );
  assert.equal(adapter.projected.length, 0);
  assert.equal(adapter.notProjected.length, 3);
  assert.ok(adapter.notProjected.every((n) => n.kind === 'rule' && n.projected === false));
});
