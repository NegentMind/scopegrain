// SPDX-License-Identifier: Apache-2.0
// Native adapter proposals: projection shape, no host writes, policy-exact
// frontmatter, codex TOML, V2 opencode fragment, activation plan.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { renderNativeAdapters, loadNativePolicy } from '../src/adapters/native.mjs';
import { buildActivation } from '../src/hosts/activation.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  catalogDestRel, loadCatalog, loadWorkspaceCatalog,
} from '../src/core/catalog.mjs';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import {
  DEFAULT_ANSWERS, VALID_ANSWERS, cleanup, exists, makeTempDir, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

const CFG_REL = '.scopegrain/config.json';

after(() => destroyLifecycleInstall());

function cfg(hosts = ['claude', 'codex', 'opencode', 'devin']) {
  return createConfig(makeTempDir('x'), { ...DEFAULT_ANSWERS, hosts }, {});
}

test('selected hosts project native files; absent hosts generate none', () => {
  const all = renderNativeAdapters(cfg(),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const claudeOnly = renderNativeAdapters(
    cfg(['claude']), { configRel: CFG_REL });
  assert.ok(claudeOnly.files.every((f) =>
    f.rel.startsWith('.scopegrain/integrations/native/claude/')));
  assert.ok(!claudeOnly.files.some((f) => f.rel.includes('/codex/')));
  // Every catalog skill+command+agent produces a bridge for each host.
  const claudeSkills = all.files.filter((f) =>
    f.rel.includes('/claude/.claude/skills/'));
  assert.ok(claudeSkills.length >= 24 + 13, 'skills + command-as-skill');
  for (const f of all.files) {
    assert.ok(f.rel.startsWith('.scopegrain/integrations/native/'));
    // Inlined canonical bodies may legitimately contain template-like text
    // (e.g. skill/unified-review documents `{{NAME}}`); only unresolved
    // projection placeholders are forbidden.
    const text = f.content.toString('utf8');
    assert.ok(!/\{\{(?:kind|id|source|version|sha256|kindLabel|resourcePath|instructionsPath|configPath|manualPath|catalogPath|bridgeNote|modesList|workflowCommand|fallbackList)\}\}/.test(text),
      `unexpanded var in ${f.rel}`);
    assert.ok(!text.includes('!`'));
  }
});

test('frontmatter: permission lines land INSIDE the YAML fence', () => {
  const { files } = renderNativeAdapters(cfg(),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const pipeline = files.find((f) =>
    f.rel.endsWith('/claude/.claude/skills/scopegrain-pipeline/SKILL.md'));
  const text = pipeline.content.toString('utf8');
  const header = text.split(/^---$/m)[1];
  assert.ok(header.includes('disable-model-invocation: true'),
    'command frontmatter must be inside the header');
  const body = text.split(/^---$/m)[2];
  assert.ok(!body.includes('disable-model-invocation: true'),
    'must not leak into body');
  const reviewer = files.find((f) =>
    f.rel.endsWith('/claude/.claude/agents/scopegrain-reviewer.md'));
  const rh = reviewer.content.toString('utf8').split(/^---$/m)[1];
  assert.ok(rh.includes('- Read'), 'readonly tools inside header');
  // Scalars are JSON-quoted so colons/newlines cannot break the fence.
  assert.ok(header.includes('name: "scopegrain-pipeline"'));
  const rtext = reviewer.content.toString('utf8');
  const rhdr = rtext.split(/^---$/m)[1];
  assert.ok(rhdr.includes('tools:\n  - Read\n  - Grep\n  - Glob'));
  const lead = files.find((f) =>
    f.rel.endsWith('/claude/.claude/agents/scopegrain-lead.md'));
  assert.ok(!lead.content.toString('utf8').split(/^---$/m)[1]
    .includes('tools:\n  - Read'));
  // Devin trigger frontmatter lands inside the fence too.
  const devinCmd = files.find((f) =>
    f.rel.endsWith('/devin/.devin/skills/scopegrain-ship/SKILL.md'));
  const dh = devinCmd.content.toString('utf8').split(/^---$/m)[1];
  assert.ok(dh.includes('triggers:\n  - user'));
  // OpenCode commands land in command root, not skill root.
  // OpenCode emits the V2 variant with its permission frontmatter.
  const ocCmd = files.find((f) =>
    f.rel.endsWith('/opencode/v2/.opencode/commands/scopegrain-assess-release.md'));
  assert.ok(ocCmd);
  assert.ok(ocCmd.content.toString('utf8').startsWith('---\ndescription:'));
  const ocAgentV2 = files.find((f) =>
    f.rel.endsWith('/opencode/v2/.opencode/agents/scopegrain-reviewer.md'));
  assert.ok(ocAgentV2);
  assert.ok(!files.some((f) => f.rel.includes('/opencode/v1/')));
  assert.ok(ocAgentV2.content.toString('utf8')
    .split(/^---$/m)[1].includes('effect: deny'));
});

test('skill/command bridges prefer the canonical file description', () => {
  const { files } = renderNativeAdapters(
    cfg(['devin']), { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const catalog = loadCatalog();
  const canonicalOf = (rel) => fs.readFileSync(rel, 'utf8')
    .match(/^description:[ \t]*(.+)$/m)[1].trim();
  // Precondition (task 258): the manifest text mirrors the canonical
  // file text for these entries — drift now aborts projection with
  // CATALOG_DESCRIPTION_MISMATCH (covered by the drift tests below).
  const skillDesc = canonicalOf(
    'resources/core/skills/test-driven-development/SKILL.md');
  assert.equal(skillDesc, catalog.entries.find(
    (e) => e.kind === 'skill' && e.id === 'test-driven-development')
    .description);
  const skill = files.find((f) => f.rel.endsWith(
    '/devin/.devin/skills/scopegrain-test-driven-development/SKILL.md'));
  assert.ok(skill.content.toString('utf8')
    .includes(`description: ${JSON.stringify(skillDesc)}`));
  const cmdDesc = canonicalOf('resources/core/commands/plan-work.md');
  assert.equal(cmdDesc, catalog.entries.find(
    (e) => e.kind === 'command' && e.id === 'plan-work').description);
  const cmd = files.find((f) => f.rel.endsWith(
    '/devin/.devin/skills/scopegrain-plan-work/SKILL.md'));
  assert.ok(cmd.content.toString('utf8')
    .includes(`description: ${JSON.stringify(cmdDesc)}`));
  // Kinds without a frontmatter contract keep the manifest text.
  const agentEntry = catalog.entries.find(
    (e) => e.kind === 'agent' && e.id === 'reviewer');
  const agent = files.find((f) => f.rel.endsWith(
    '/devin/.devin/agents/scopegrain-reviewer.md'));
  assert.ok(agent.content.toString('utf8')
    .includes(`description: ${JSON.stringify(agentEntry.description)}`));
});

test('devin agents carry provenance in the body, not metadata frontmatter (CFG005)', () => {
  // Live evidence (383, rechecked in 538): `devin doctor` loads the 15
  // .devin/agents profiles but warns CFG005 "unsupported frontmatter
  // key(s) ignored: metadata" for each. The subagent loader has no
  // provenance field, so generation, version and source move to an HTML
  // comment in the body instead of being dropped; other hosts (and Devin
  // skills, whose loader accepts `metadata`) keep the frontmatter block.
  const projectRoot = makeTempDir('x');
  try {
    const { files } = renderNativeAdapters(cfg(['devin', 'claude']),
      { configRel: CFG_REL, projectRoot });
    const devinAgent = files.find((f) => f.rel.endsWith(
      '/devin/.devin/agents/scopegrain-reviewer.md'));
    const dtext = devinAgent.content.toString('utf8');
    const dHeader = dtext.split(/^---$/m)[1];
    const dBody = dtext.split(/^---$/m).slice(2).join('---');
    assert.ok(!/^metadata:/m.test(dHeader),
      'devin agent frontmatter must not carry the unsupported metadata key');
    assert.ok(dHeader.includes('allowed-tools:\n  - read'),
      'readonly allowlist stays in the header');
    assert.match(dBody,
      /<!-- generated-by: scopegrain v[^;]+; source: "agent\/reviewer" -->/,
      'provenance survives as a body comment');
    const claudeAgent = files.find((f) => f.rel.endsWith(
      '/claude/.claude/agents/scopegrain-reviewer.md'));
    const cHeader = claudeAgent.content.toString('utf8').split(/^---$/m)[1];
    assert.ok(cHeader.includes('metadata:\n  generated-by: "scopegrain"'),
      'non-devin hosts keep the metadata frontmatter');
    const devinSkill = files.find((f) => f.rel.endsWith(
      '/devin/.devin/skills/scopegrain-plan-work/SKILL.md'));
    const sHeader = devinSkill.content.toString('utf8').split(/^---$/m)[1];
    assert.ok(sHeader.includes('metadata:\n  generated-by: "scopegrain"'),
      'devin skills keep metadata: their loader accepts it (no CFG005)');
  } finally { cleanup(projectRoot); }
});

test('opencode agents carry provenance in the body, not metadata frontmatter', () => {
  // Live TUI smoke 2027-01-01: OpenCode v2.7 warns
  // `ignored unsupported agent fields ["metadata"]` for generated agents;
  // the same body-comment provenance used for Devin agents applies here.
  const projectRoot = makeTempDir('x');
  try {
    const { files } = renderNativeAdapters(cfg(['opencode']), {
      configRel: CFG_REL, projectRoot,
    });
    const agent = files.find((f) => f.rel.endsWith(
      '/opencode/v2/.opencode/agents/scopegrain-reviewer.md'));
    const text = agent.content.toString('utf8');
    const header = text.split(/^---$/m)[1];
    const body = text.split(/^---$/m).slice(2).join('---');
    assert.ok(!/^metadata:/m.test(header),
      'opencode agent frontmatter must not carry the unsupported metadata key');
    assert.match(body,
      /<!-- generated-by: scopegrain v[^;]+; source: "agent\/reviewer" -->/,
      'provenance survives as a body comment');
  } finally { cleanup(projectRoot); }
});

test('description drift between manifest and frontmatter aborts with a typed error (258)', () => {
  // Canonical source is the file frontmatter; the manifest must mirror
  // it. A drifted entry must fail closed, never silently prefer either
  // text (the pre-258 behaviour for skill/command bridges).
  const catalog = loadCatalog();
  const entry = catalog.entries.find(
    (e) => e.kind === 'skill' && e.id === 'test-driven-development');
  entry.description = 'Drifted manifest text (258 fixture)';
  assert.throws(() => renderNativeAdapters(cfg(['claude']),
    { configRel: CFG_REL, catalog }),
  (e) => e.code === 'CATALOG_DESCRIPTION_MISMATCH'
    && e.message.includes('skill/test-driven-development'));
});

test('description drift is also rejected for kinds the bridges do not re-read (258)', () => {
  // Agents are emitted from the manifest text and prompts are not
  // emitted by the native adapters at all, so the projection-time gate
  // must validate their frontmatter too — otherwise their manifest
  // descriptions could drift silently again.
  for (const [kind, id] of [['prompt', 'task-brief'], ['agent', 'reviewer']]) {
    const catalog = loadCatalog();
    catalog.entries.find((e) => e.kind === kind && e.id === id)
      .description = 'Drifted manifest text (258 fixture)';
    assert.throws(() => renderNativeAdapters(cfg(['claude']),
      { configRel: CFG_REL, catalog }),
    (e) => e.code === 'CATALOG_DESCRIPTION_MISMATCH'
      && e.message.includes(`${kind}/${id}`), `${kind}/${id}`);
  }
});

test('a resource without frontmatter falls back to the manifest text', () => {
  const installRoot = lifecycleInstallRoot(); // fixture files carry none
  const { files } = renderNativeAdapters(
    cfg(['claude']), { configRel: CFG_REL, installRoot });
  const skill = files.find((f) => f.rel.includes('scopegrain-mini-skill'));
  assert.ok(skill.content.toString('utf8')
    .includes('description: "Mini skill (lifecycle fixture)"'));
  const cmd = files.find((f) =>
    f.rel.includes('/skills/scopegrain-plan-work/'));
  assert.ok(cmd.content.toString('utf8')
    .includes('description: "Plan work (lifecycle fixture)"'));
});

test('codex TOML roles use JSON-quoted strings + declaration fragments', () => {
  const { files } = renderNativeAdapters(cfg(),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const role = files.find((f) =>
    f.rel.endsWith('/codex/.codex/agents/scopegrain-reviewer.toml'));
  assert.ok(role);
  const text = role.content.toString('utf8');
  // Provenance stamp leads the file; `name` is the first declared key.
  assert.ok(text.startsWith('# generated-by: scopegrain v'));
  assert.ok(text.includes('name = "scopegrain-reviewer"'));
  assert.ok(text.includes('description = "'));
  assert.ok(text.includes('developer_instructions = "'));
  assert.ok(text.includes('sandbox_mode = "read-only"'));
  // ONE fragment outside .codex/agents with all 11 declarations.
  const frag = files.find((f) =>
    f.rel.endsWith('/codex/agents-fragment.toml'));
  assert.ok(frag);
  const ftext = frag.content.toString('utf8');
  assert.ok(ftext.includes('[agents."scopegrain-reviewer"]'));
  assert.ok(ftext.includes('config_file = "agents/scopegrain-reviewer.toml"'));
  const nAgents = files.filter((f) =>
    f.rel.includes('/codex/.codex/agents/')).length;
  assert.equal((ftext.match(/\[agents\./g) || []).length, nAgents);
  assert.ok(!files.some((f) => f.rel.includes('.decl.toml')));
  assert.ok(!files.some((f) =>
    f.rel.includes('/codex/.codex/agents/')
      && f.rel.includes('fragment')));
});

test('activation metadata: codex fragment targets .codex/config.toml', () => {
  const { activationPlan } = renderNativeAdapters(cfg(),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const decl = activationPlan.entries.find(
    (e) => e.kind === 'agent-declaration');
  assert.equal(decl.destination, '.codex/config.toml');
  assert.equal(decl.manualMerge, true);
  assert.ok(decl.source.endsWith('agents-fragment.toml'));
});

test('devin emits the v3000.3 mcp_config file plus the legacy merge fragment', () => {
  const projectRoot = makeTempDir('x');
  const { files, activationPlan } = renderNativeAdapters(
    cfg(['devin']), { configRel: CFG_REL, projectRoot });
  // Dedicated whole file: create-only applyable, real absolute paths.
  const mcp = files.find((f) =>
    f.rel.endsWith('/devin/.devin/mcp_config.json'));
  assert.ok(mcp, 'dedicated .devin/mcp_config.json proposal must exist');
  const mcpJson = JSON.parse(mcp.content.toString('utf8'));
  const srv = mcpJson.mcpServers.scopegrain;
  assert.equal(srv.command, 'node');
  assert.ok(srv.args[0].endsWith('server.mjs'));
  assert.ok(!('disabled' in srv), 'certified file carries no disabled flag');
  assert.deepEqual(srv.args.slice(1),
    ['--project', projectRoot, '--config', CFG_REL]);
  // Legacy fragment: same mcpServers block, manual merge only.
  const legacy = files.find((f) =>
    f.rel.endsWith('/devin/.devin/config.json'));
  assert.ok(legacy, 'legacy .devin/config.json fragment must exist');
  assert.deepEqual(JSON.parse(legacy.content.toString('utf8')), mcpJson);
  const applyable = activationPlan.entries.find(
    (e) => e.destination === '.devin/mcp_config.json');
  assert.equal(applyable.kind, 'mcp-config');
  assert.equal(applyable.machineLocal, true);
  assert.match(applyable.note, /regenerate per machine/);
  const merge = activationPlan.entries.find(
    (e) => e.destination === '.devin/config.json');
  assert.equal(merge.kind, 'mcp');
  assert.equal(merge.manualMerge, true);
  // Real paths are mandatory for devin — never placeholders.
  assert.throws(() => renderNativeAdapters(
    cfg(['devin']), { configRel: CFG_REL }),
    (e) => e.code === 'INVALID_ADAPTER_INPUT');
  assert.throws(() => renderNativeAdapters(
    cfg(['devin']), { configRel: CFG_REL, projectRoot,
      serverPath: 'rel/server.mjs' }),
    (e) => e.code === 'INVALID_ADAPTER_INPUT');
  cleanup(projectRoot);
});

test('activation plan is metadata only until explicit host activation', () => {
  const { files, activationPlan } = renderNativeAdapters(
    cfg(), { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  assert.equal(activationPlan.activation, 'manual-review-only');
  assert.equal(activationPlan.hooksInstalled, false);
  assert.equal(activationPlan.nativeHostTested, false);
  assert.equal(activationPlan.writeHostRoots, false);
  // Every projected file carries exactly one manual-merge entry. Entries
  // whose source is the bootstrap-emitted MCP fragment (opencode) are
  // extra, so the mapping is asserted per projected file instead of by
  // count.
  const bySource = new Map(activationPlan.entries.map((e) => [e.source, e]));
  assert.equal(bySource.size, activationPlan.entries.length,
    'entry sources are unique');
  for (const f of files) {
    const e = bySource.get(f.rel);
    assert.ok(e, `projected file ${f.rel} needs an activation entry`);
    assert.equal(e.manualMerge, true);
  }
  const hookEntries = activationPlan.entries.filter(
    (e) => e.kind === 'hook-gate');
  assert.deepEqual(hookEntries.map((e) => `${e.host}:${e.destination}`).sort(), [
    'devin:.devin/hooks.v1.json',
    'opencode:.opencode/plugins/scopegrain-gate.js',
  ]);
  assert.equal(activationPlan.entries.filter(
    (e) => e.kind === 'hook-gate-bridge').length, 2);
  assert.ok(hookEntries.every((e) => e.activationMode === 'apply'
    && e.machineLocal === true && e.manualMerge === true));
  for (const h of ['claude', 'codex', 'opencode', 'devin']) {
    assert.ok(Array.isArray(activationPlan.hosts[h].sources));
    assert.equal(typeof activationPlan.hosts[h].permissionScope, 'string');
  }
});

test('opencode MCP fragment is a declared manual-merge target', () => {
  // OpenCode pilot D1: the fragment is emitted by render.mjs, so it has no
  // whole-file destination. Its merge target must still be declared, or the
  // manual review stays invisible: `host manifest` would report shared: 0,
  // `host activate` would not disclose it in `skipped`, and the absolute
  // machine-local paths embedded in the fragment would never reach the
  // gitignore proposal.
  const { files, activationPlan } = renderNativeAdapters(
    cfg(['opencode']), { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const entry = activationPlan.entries.find(
    (e) => e.host === 'opencode' && e.kind === 'mcp');
  assert.ok(entry, 'opencode declares an mcp merge entry');
  assert.equal(entry.id, 'scopegrain');
  assert.equal(entry.destination, 'opencode.jsonc');
  assert.equal(entry.manualMerge, true);
  assert.equal(entry.machineLocal, true);
  assert.ok(entry.source.endsWith('/integrations/opencode-mcp.json'));
  assert.match(entry.note, /regenerate per machine/);
  assert.match(entry.note, /opencode\.json\b/,
    'the alternative project config name is disclosed');
  // The fragment is a bootstrap artifact: no projected native file claims it.
  assert.ok(!files.some((f) => f.rel === entry.source));
  // Claude/codex share the same asymmetry and now declare it too: each
  // carries exactly its own disclosed mcp merge target, nothing more.
  const { activationPlan: others } = renderNativeAdapters(
    cfg(['claude', 'codex']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  assert.deepEqual(
    others.entries.filter((e) => e.kind === 'mcp')
      .map((e) => `${e.host}:${e.destination}`).sort(),
    ['claude:.mcp.json', 'codex:.codex/config.toml']);
});

test('opencode emits only the V2 proposal in bootstrap', () => {
  const dir = makeTempDir('native-boot');
  try {
    const plan = prepareInit({ projectRoot: dir, configRel: CFG_REL,
      answers: DEFAULT_ANSWERS });
    const rels = plan.files.map((f) => f.rel);
    assert.ok(rels.includes('.scopegrain/integrations/opencode-mcp.json'));
    assert.ok(!rels.includes('.scopegrain/integrations/opencode-v1-mcp.json'));
    assert.ok(rels.includes(
      '.scopegrain/integrations/native/activation-plan.json'));
    applyPlan(dir, plan.files);
    const v2 = JSON.parse(fs.readFileSync(
      `${dir}/.scopegrain/integrations/opencode-mcp.json`, 'utf8'));
    assert.equal(v2.mcp.servers.scopegrain.type, 'local');
    assert.equal(v2.mcp.servers.scopegrain.disabled, true);
    assert.ok(!exists(dir, '.scopegrain/integrations/opencode-v1-mcp.json'));
    const ap = JSON.parse(fs.readFileSync(
      `${dir}/.scopegrain/integrations/native/activation-plan.json`, 'utf8'));
    assert.equal(ap.activation, 'manual-review-only');
    // No host roots written anywhere outside .scopegrain.
    assert.ok(!exists(dir, '.claude'));
    assert.ok(!exists(dir, '.codex'));
    assert.ok(!exists(dir, '.opencode'));
    assert.ok(!exists(dir, '.devin'));
  } finally { cleanup(dir); }
});

test('custom config dir and namespaced ids survive', () => {
  const { files } = renderNativeAdapters(cfg(['claude']),
    { configRel: 'cfg space/config.json' });
  assert.ok(files.every((f) =>
    f.rel.startsWith('cfg space/integrations/native/claude/')));
  const skill = files.find((f) => f.rel.includes('/skills/scopegrain-'));
  assert.ok(skill.content.toString('utf8')
    .includes('`cfg space/instructions.md`'));
  assert.equal(loadNativePolicy({}).namespace, 'scopegrain-');
});

test('host-interpolated literals abort before any write', () => {
  for (const marker of ['cfg !`whoami`', 'cfg $ARGUMENTS', 'cfg $1 dir']) {
    assert.throws(() => renderNativeAdapters(cfg(['claude']),
      { configRel: `${marker}/config.json` }),
      (e) => e.code === 'NATIVE_UNSAFE_LITERAL', marker);
  }
  // prepareInit also rejects before any file is planned.
  const dir = makeTempDir('unsafe-cfg');
  try {
    assert.throws(() => renderNativeAdapters(cfg(['claude']),
      { configRel: 'x !`rm -rf /`/config.json' }),
      (e) => e.code === 'NATIVE_UNSAFE_LITERAL');
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { cleanup(dir); }
  // Safe spaces and quotes still generate.
  const ok = renderNativeAdapters(cfg(['claude']),
    { configRel: "cfg 'quoted' dir/config.json" });
  assert.ok(ok.files.length > 0);
});

// Task 301 (audit F4): the manifest promised 36 command surfaces while
// only 31 bridges were installed under the host .opencode/ tree
// (rollback-release, start, work, finish and handoff missing). The
// installed tree is host state — its last activation predates those
// aliases/canonical entries — so the harness-side contract pinned here
// is the projection: every promised surface (canonical command ids plus
// unique alias ids from the catalog) must be projected by the native
// adapters, one representative per commandFormat branch (opencode =
// markdown, claude = skill, gemini-cli = toml). A future catalog entry
// that the projection drops fails this test instead of silently
// drifting from the manifest again.
test('every manifest-promised command surface is projected (301/F4)', () => {
  const catalog = loadCatalog();
  const promised = new Set([
    ...catalog.entries.filter((e) => e.kind === 'command')
      .map((e) => e.id.toLowerCase()),
    ...catalog.aliases.filter((a) => a.kind === 'command')
      .map((a) => a.id.toLowerCase()),
  ]);
  assert.ok(promised.size > 0, 'catalog promises command surfaces');
  for (const id of ['rollback-release', 'start', 'work', 'finish',
    'handoff']) {
    assert.ok(promised.has(id), `F4 surface '${id}' promised by catalog`);
  }
  for (const host of ['opencode', 'claude', 'gemini-cli']) {
    const { activationPlan } = renderNativeAdapters(cfg([host]),
      { configRel: CFG_REL, projectRoot: makeTempDir('x') });
    const projected = new Set(activationPlan.entries
      .filter((e) => e.host === host
        && (e.kind === 'command' || e.kind === 'command-alias'))
      .map((e) => e.id.toLowerCase()));
    const missing = [...promised].filter((id) => !projected.has(id));
    assert.deepEqual(missing, [],
      `${host} must project every promised command surface`);
  }
  // The five F4 surfaces land on the documented OpenCode destinations.
  const { activationPlan } = renderNativeAdapters(cfg(['opencode']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  for (const id of ['rollback-release', 'start', 'work', 'finish',
    'handoff']) {
    const entry = activationPlan.entries.find(
      (e) => e.host === 'opencode' && e.id.toLowerCase() === id
        && (e.kind === 'command' || e.kind === 'command-alias'));
    assert.ok(entry, `opencode projects '${id}'`);
    assert.equal(entry.destination,
      `.opencode/commands/scopegrain-${id}.md`);
  }
});

test('command alias bridges point at their target projected command', () => {
  const catalog = loadCatalog();
  const alias = catalog.aliases.find((a) => a.kind === 'command'
    && a.default === true);
  assert.ok(alias, 'catalog declares a command alias');
  const target = catalog.byKey.get(`command/${alias.target.toLowerCase()}`);
  assert.ok(target, 'alias target resolves in catalog');
  const { files } = renderNativeAdapters(cfg(['opencode']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const aliasFile = files.find((f) => f.rel.endsWith(
    `/.opencode/commands/scopegrain-${alias.id}.md`));
  assert.ok(aliasFile, `alias bridge for ${alias.id} projected`);
  const expected = `.scopegrain/${catalogDestRel(target)}`;
  assert.ok(aliasFile.content.includes(
    `Projected resource path: \`${expected}\``),
  `alias bridge points at ${expected}, got:\n${aliasFile.content}`);
  assert.ok(!aliasFile.content.includes(
    'Projected resource path: `.scopegrain/catalog.json`'));
});

test('policy files project verbatim under cfgDir/policy', () => {
  const dir = makeTempDir('pol-proj');
  try {
    const plan = prepareInit({ projectRoot: dir, configRel: CFG_REL,
      answers: DEFAULT_ANSWERS });
    const wf = plan.files.find(
      (f) => f.rel === '.scopegrain/policy/workflow.json');
    const lim = plan.files.find(
      (f) => f.rel === '.scopegrain/policy/operation-limits.json');
    assert.ok(wf && lim);
    assert.equal(wf.content.toString('utf8'),
      fs.readFileSync('policy/workflow.json', 'utf8'));
    assert.equal(lim.content.toString('utf8'),
      fs.readFileSync('policy/operation-limits.json', 'utf8'));
  } finally { cleanup(dir); }
});

// --- Hybrid projection contract (task 9dd442a8) ---------------------------

const sha256OfFile = (rel) => createHash('sha256')
  .update(fs.readFileSync(rel)).digest('hex');
const canonicalBody = (rel) => {
  const text = fs.readFileSync(rel, 'utf8').replace(/^\uFEFF/, '');
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
};

test('hybrid: skills, agents and single-mode commands inline the canonical body with provenance sha256', () => {
  const { files } = renderNativeAdapters(cfg(['claude']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const cases = [
    ['resources/core/skills/test-driven-development/SKILL.md',
      '/claude/.claude/skills/scopegrain-test-driven-development/SKILL.md',
      'skill/test-driven-development'],
    ['resources/core/agents/reviewer.md',
      '/claude/.claude/agents/scopegrain-reviewer.md',
      'agent/reviewer'],
    ['resources/core/commands/plan-work.md',
      '/claude/.claude/skills/scopegrain-plan-work/SKILL.md',
      'command/plan-work'],
  ];
  for (const [sourceRel, suffix, source] of cases) {
    const file = files.find((f) => f.rel.endsWith(suffix));
    assert.ok(file, `projected ${suffix}`);
    const text = file.content.toString('utf8');
    const sha = sha256OfFile(sourceRel);
    const body = canonicalBody(sourceRel);
    assert.ok(text.includes(`source: ${JSON.stringify(source)}`),
      `${suffix}: provenance source`);
    assert.ok(text.includes(`  sha256: ${JSON.stringify(sha)}`),
      `${suffix}: provenance sha256`);
    assert.ok(text.includes(`sha256 \`${sha}\``),
      `${suffix}: brief header sha256`);
    assert.ok(text.includes('scopegrain v'),
      `${suffix}: brief header version`);
    // The canonical body is inlined verbatim (after the brief header).
    assert.ok(text.includes(body), `${suffix}: canonical body inlined`);
    assert.ok(!text.includes('Scopegrain Resource Bridge'),
      `${suffix}: must not keep the redirect bridge`);
  }
});

test('hybrid: inline reads the workspace snapshot and verifies its hash', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const catalog = loadWorkspaceCatalog(ctx);
    const { files } = renderNativeAdapters(ctx.config, {
      configRel: '.scopegrain/config.json',
      projectRoot: dir, installRoot, catalog,
    });
    const file = files.find((f) => f.rel.endsWith(
      '/claude/.claude/skills/scopegrain-mini-skill/SKILL.md'));
    assert.ok(file, 'mini skill bridge projected');
    const text = file.content.toString('utf8');
    const snapshot = '.scopegrain/skills/mini-skill/SKILL.md';
    const abs = `${dir}/${snapshot}`;
    const sha = createHash('sha256')
      .update(fs.readFileSync(abs)).digest('hex');
    assert.ok(text.includes(`.scopegrain/skills/mini-skill/SKILL.md`));
    assert.ok(text.includes(`sha256: ${JSON.stringify(sha)}`));
    assert.ok(text.includes('# mini-skill\n'), 'snapshot body inlined');
  } finally { cleanup(dir); }
});

test('hybrid: single-mode command alias inlines its target body', () => {
  const { files } = renderNativeAdapters(cfg(['opencode']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const alias = files.find((f) => f.rel.endsWith(
    '/opencode/v2/.opencode/commands/scopegrain-start.md'));
  assert.ok(alias, 'start alias bridge projected');
  const text = alias.content.toString('utf8');
  const sha = sha256OfFile('resources/core/commands/plan-work.md');
  assert.ok(text.includes('source: "command/start"'));
  assert.ok(text.includes(`sha256: ${JSON.stringify(sha)}`));
  assert.ok(text.includes(canonicalBody('resources/core/commands/plan-work.md')));
  assert.ok(!text.includes('Scopegrain Resource Bridge'));
});

test('hybrid: dynamic multi-mode commands keep a smart bridge with modes and exact snapshot fallback', () => {
  const { files } = renderNativeAdapters(cfg(['opencode']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const commandFile = (id) => {
    const f = files.find((x) => x.rel.endsWith(
      `/opencode/v2/.opencode/commands/scopegrain-${id}.md`));
    assert.ok(f, `bridge for ${id}`);
    return f.content.toString('utf8');
  };
  const pipeline = commandFile('pipeline');
  for (const mode of ['plan', 'task', 'run', 'interactive']) {
    assert.ok(pipeline.includes(`\`${mode}\``), `pipeline mode ${mode}`);
  }
  assert.ok(pipeline.includes('scopegrain_workflow_packet'));
  assert.ok(pipeline.includes('"command": "pipeline"'));
  assert.ok(pipeline.includes('.scopegrain/commands/plan-work.md'));
  assert.ok(pipeline.includes('.scopegrain/commands/implement-task.md'));
  assert.ok(pipeline.includes('.scopegrain/commands/coordinate-plan.md'));
  assert.ok(pipeline.includes('.scopegrain/commands/report-status.md'));
  assert.ok(!pipeline.includes('catalog.json'));
  assert.ok(!pipeline.includes(canonicalBody('resources/core/commands/implement-task.md')));

  const audit = commandFile('audit');
  for (const mode of ['quick', 'certify', 'review', 'full']) {
    assert.ok(audit.includes(`\`${mode}\``), `audit mode ${mode}`);
  }
  assert.ok(audit.includes('scopegrain_workflow_packet'));
  assert.ok(audit.includes('.scopegrain/commands/verify-work.md'));
  assert.ok(audit.includes('.scopegrain/commands/review-change.md'));
  assert.ok(audit.includes('.scopegrain/commands/audit-project.md'));
  assert.ok(!audit.includes('catalog.json'));

  const implement = commandFile('implement-task');
  assert.ok(implement.includes('scopegrain_workflow_packet'));
  assert.ok(implement.includes('"command": "implement-task"'));
  assert.ok(implement.includes('.scopegrain/commands/implement-task.md'));
  assert.ok(!implement.includes('catalog.json'));
  assert.ok(!implement.includes('# Implement One Task'));

  const coordinate = commandFile('coordinate-plan');
  assert.ok(coordinate.includes('scopegrain_workflow_packet'));
  assert.ok(coordinate.includes('.scopegrain/commands/coordinate-plan.md'));
  assert.ok(!coordinate.includes('catalog.json'));
  assert.ok(!coordinate.includes('# Coordinate a Plan'));

  // Manifest multi-mode commands are detected too (modes: quick, certify).
  const verify = commandFile('verify-work');
  assert.ok(verify.includes('`quick`, `certify`'));
  assert.ok(verify.includes('.scopegrain/commands/verify-work.md'));
  assert.ok(!verify.includes('catalog.json'));
});

test('hybrid: canonical bodies with host-interpolated sequences keep the safe bridge and no output carries them', () => {
  const { files } = renderNativeAdapters(
    cfg(['claude', 'opencode', 'codex']),
    { configRel: CFG_REL, projectRoot: makeTempDir('x') });
  const unsafe = files.find((f) => f.rel.endsWith(
    '/claude/.claude/skills/scopegrain-security-and-hardening/SKILL.md'));
  assert.ok(unsafe, 'security-and-hardening bridge projected');
  const utext = unsafe.content.toString('utf8');
  assert.ok(utext.includes('Scopegrain Resource Bridge'));
  assert.ok(utext.includes('Canonical body not inlined'));
  assert.ok(utext.includes(
    'Projected resource path: `.scopegrain/skills/security-and-hardening/SKILL.md`'));
  assert.ok(!utext.includes('# Security and Hardening'));
  for (const f of files) {
    const text = f.content.toString('utf8');
    assert.ok(!text.includes('!`'), `${f.rel} must not carry a host shell block`);
    assert.ok(!/\$ARGUMENTS/.test(text), `${f.rel} must not carry \$ARGUMENTS`);
  }
});

test('hybrid: a tampered snapshot resource fails closed before inlining', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    // Rewrite the snapshot body without updating catalog.json's pinned hash.
    fs.writeFileSync(`${dir}/.scopegrain/skills/mini-skill/SKILL.md`,
      '# mini-skill tampered\n');
    assert.throws(
      () => buildActivation(ctx, { host: 'claude', installRoot }),
      (e) => e.code === 'RESOURCE_INTEGRITY_MISMATCH');
  } finally { cleanup(dir); }
});
