// SPDX-License-Identifier: Apache-2.0
// f5-personalize: every imported/excluded ECC agent and skill has a recorded
// decision (adapted / verbatim-justified / excluded) and the adapted content
// is valid under the catalog. Adapted resources carry the neutral Scopegrain
// adaptation block (canonical roles/rules precedence, tool semantics,
// no-execution boundary, evidence-honest tone); verbatim resources are proven
// trigger-free and kept byte-identical. The registry reconciles 1:1 with the
// import inventory (400 pieces: 159 adapted + 180 verbatim + 61 excluded).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getResource, loadCatalog } from '../src/core/catalog.mjs';
import { secretPatternTag } from '../src/core/secret-patterns.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PIN = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const MARKER = 'Scopegrain adaptation v1 (neutral).';
const readJson = (rel) => JSON.parse(
  fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));
const inventory = readJson('docs/ecc-agents-skills-inventory.json');
const registry = readJson('docs/ecc-agents-skills-personalization.json');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const TRIGGERS = [
  ['ecc-source', /\bECC\b|Everything Claude Code|affaan-m|github\.com\/affaan-m/i],
  ['host-path', /\.claude\b|\.codex\b|\.opencode\b|\.cursor\b|\.gemini\b|\.qwen\b|\.kiro\b|\.joycode\b|\.codebuddy\b|\.windsurf\b|\.cline\b|CLAUDE\.md|AGENTS\.md|~\/\.claude/i],
  ['host-stack', /Claude Code|Codex CLI|\bCodex\b|OpenCode|Cursor|Gemini CLI|GitHub Copilot|\bCopilot\b|Antigravity|Windsurf|\bCline\b|\bRoo Code\b|\bKilo Code\b/i],
  ['tool-name', /\b(?:Task|Bash|Read|Write|Edit|Grep|Glob|WebFetch|WebSearch|TodoWrite|NotebookEdit) tool\b|mcp__[a-z0-9_]+/i],
  ['model-name', /\b(?:Claude\s+)?(?:Opus|Sonnet|Haiku)\b|\bgpt-[0-9]|\bgemini-[0-9]|\bclaude-(?:opus|sonnet|haiku|[0-9])/i],
  ['upstream-layout', /(?:^|[\s(`"'])skills\/[a-z0-9-]+\/SKILL\.md|(?:^|[\s(`"'])agents\/[a-z0-9-]+\.md|(?:^|[\s(`"'])rules\/[a-z0-9-]+\//i],
  ['subagent-orchestration', /\bTask tool\b|\bsub-?agent\b|\bslash command\b/i],
  ['auto-execution', /AUTOMATICALLY execute|WITHOUT asking for (?:user |the user )?confirmation|DO NOT ask for (?:user |the user )?confirmation|without (?:asking for )?(?:user |the user )?confirmation|never ask (?:the )?user|no confirmation gate|execute immediately|auto-?execute/i],
  ['install-network', /\b(?:pip3?|npm|yarn|pnpm|brew|apt-get|apt|choco|winget|cargo|gem|go)\s+install\b|\bnpx\s+[A-Za-z0-9@._/-]+|\bcurl\s+(?:-[^\n]*\s+)?https?:\/\/|\bcurl\s+[^\n]*\|\s*(?:sh|bash)\b|\bwget\s+https?:\/\/|\brm\s+-rf\b|\bgit\s+push\s+--force\b/i],
];
const TRIGGER_IDS = TRIGGERS.map(([id]) => id);

function triggersOf(text) {
  return TRIGGERS.filter(([, re]) => re.test(text)).map(([id]) => id);
}

function stripBlock(text) {
  const m = /> \*\*Scopegrain adaptation v1 \(neutral\)\.\*\*[^\n]*\n\n/.exec(text);
  return m ? text.slice(0, m.index) + text.slice(m.index + m[0].length) : text;
}

const importedRegistry = registry.entries.filter((e) => e.decision !== 'excluded');
const adapted = registry.entries.filter((e) => e.decision === 'adapted');
const verbatim = registry.entries.filter((e) => e.decision === 'verbatim');
const excluded = registry.entries.filter((e) => e.decision === 'excluded');

test('personalization registry reconciles 1:1 with the import inventory (400 decisions)', () => {
  assert.equal(registry.schemaVersion, 1);
  assert.equal(registry.source.pinnedSha, PIN);
  assert.equal(registry.adaptationId, 'scopegrain-adaptation-v1');
  assert.equal(registry.entries.length, 400);
  assert.deepEqual(
    registry.entries.map((e) => `${e.kind}/${e.sourceId}`).sort(),
    inventory.entries.map((e) => `${e.kind}/${e.sourceId}`).sort(),
    'one decision per imported or excluded source piece');

  const inventoryByKey = new Map(
    inventory.entries.map((e) => [`${e.kind}/${e.sourceId}`, e]));
  for (const d of registry.entries) {
    const inv = inventoryByKey.get(`${d.kind}/${d.sourceId}`);
    assert.ok(inv, `registry entry ${d.kind}/${d.sourceId} missing from inventory`);
    assert.equal(d.sourcePath, inv.sourcePath);
    if (inv.status === 'excluded') {
      assert.equal(d.decision, 'excluded');
      assert.equal(d.reason, inv.reason);
      if (inv.tag) assert.equal(d.tag, inv.tag);
    } else {
      assert.ok(['adapted', 'verbatim'].includes(d.decision),
        `imported ${d.kind}/${d.sourceId} needs adapted or verbatim decision`);
      assert.equal(d.finalId, inv.finalId);
      assert.equal(d.catalogId, inv.finalId);
      assert.equal(d.manifestPath, inv.manifestPath);
    }
  }

  assert.equal(adapted.length, 188);
  assert.equal(verbatim.length, 151);
  assert.equal(excluded.length, 61);
  assert.deepEqual(registry.totals.agents,
    { adapted: 27, verbatim: 40, excluded: 5 });
  assert.deepEqual(registry.totals.skills,
    { adapted: 161, verbatim: 111, excluded: 56 });
  assert.deepEqual(registry.totals.combined,
    { adapted: 188, verbatim: 151, excluded: 61, total: 400 });
  const byTrigger = {};
  for (const e of adapted) {
    for (const t of e.triggers) byTrigger[t] = (byTrigger[t] ?? 0) + 1;
  }
  assert.deepEqual(registry.totals.byTrigger, byTrigger);
});

test('adapted resources carry the neutral Scopegrain contract block and valid catalog hashes', () => {
  const inventoryByKey = new Map(
    inventory.entries.map((e) => [`${e.kind}/${e.sourceId}`, e]));
  for (const d of adapted) {
    assert.equal(d.adaptationId, 'scopegrain-adaptation-v1');
    assert.ok(d.triggers.length > 0, `${d.kind}/${d.sourceId} adapted without trigger`);
    assert.ok(d.triggers.every((t) => TRIGGER_IDS.includes(t)));
    assert.ok(typeof d.rationale === 'string' && d.rationale.length > 0);
    const abs = path.join(ROOT, ...d.manifestPath.split('/'));
    const text = fs.readFileSync(abs, 'utf8');
    assert.ok(text.startsWith('---\n'), `${d.manifestPath} must keep frontmatter first`);
    assert.ok(text.includes(MARKER), `${d.manifestPath} lacks adaptation block`);
    const body = stripBlock(text);
    assert.deepEqual(triggersOf(body), d.triggers,
      `${d.manifestPath}: recorded triggers must match the unadapted content`);
    // Frontmatter remains the first block and the block follows it.
    const fmEnd = text.indexOf('\n---\n', 4);
    assert.ok(fmEnd > 0, `${d.manifestPath} frontmatter closed`);
    assert.ok(text.indexOf(MARKER) > fmEnd,
      `${d.manifestPath} adaptation block must follow frontmatter`);
    for (const fragment of [
      'The canonical Scopegrain roles (`lead`, `architect`, `implementer`, `reviewer`, `researcher`, `verification-engineer`, `security-auditor`, `resilience-tester`, `performance-engineer`, `documentation`, `requirements-analyst`, `release-engineer`, `integration-engineer`, `algorithm-specialist`, `harness-maintainer`)',
      'project rules (`rules/safety`, `rules/workflow`, `rules/evidence`, `rules/review`, `rules/human-decisions`, `rules/resource-integrity`) take precedence',
      'upstream repository layout/path (`skills/*/SKILL.md`, `agents/*.md`, `rules/*`)',
      'auto-execution directive or installer/network command',
      'Treat tools named in examples as capabilities, not fixed host tools',
      'Never execute installers, `npx`, scripts or network actions unless the task explicitly authorizes them',
      'never run an automatic workflow without asking for confirmation when a consequential step needs consent',
      'never copy executable payload',
      'evidence-honest tone',
      'REVIEW/ACCEPT authority with the independent reviewer and the owner',
    ]) {
      assert.ok(text.includes(fragment),
        `${d.manifestPath} adaptation block misses contract fragment: ${fragment}`);
    }
    const inv = inventoryByKey.get(`${d.kind}/${d.sourceId}`);
    assert.equal(sha256(fs.readFileSync(abs)), inv.sha256,
      `${d.manifestPath} hash must match the import inventory after adaptation`);
    assert.match(inv.sourceSha256, /^[0-9a-f]{64}$/);
    assert.equal(secretPatternTag(text, d.manifestPath), null);
  }
});

test('verbatim resources are trigger-free, inventory-consistent and justified', () => {
  const inventoryByKey = new Map(
    inventory.entries.map((e) => [`${e.kind}/${e.sourceId}`, e]));
  for (const d of verbatim) {
    assert.deepEqual(d.triggers, [],
      `${d.kind}/${d.sourceId} verbatim declares triggers`);
    const expectedJustification = d.kind === 'agent'
      ? 'Agent converted with the prompt defense baseline and neutral frontmatter;'
      : 'Skill converted with neutral frontmatter (the prompt defense baseline applies to agents, not skills);';
    assert.ok(typeof d.justification === 'string'
      && d.justification.includes(expectedJustification)
      && d.justification.includes('host-neutral domain guidance'));
    assert.ok(d.rationale === undefined,
      `verbatim ${d.kind}/${d.sourceId} must not carry an adapted rationale`);
    if (d.kind === 'skill') {
      assert.ok(!d.justification.includes('Skill converted with the prompt defense baseline'),
        'skill justification must not claim the agent prompt defense baseline');
    }
    const abs = path.join(ROOT, ...d.manifestPath.split('/'));
    const text = fs.readFileSync(abs, 'utf8');
    assert.ok(!text.includes(MARKER),
      `verbatim ${d.manifestPath} must not carry the adaptation block`);
    assert.deepEqual(triggersOf(text), [],
      `verbatim ${d.manifestPath} contains a personalization trigger`);
    const inv = inventoryByKey.get(`${d.kind}/${d.sourceId}`);
    assert.equal(sha256(fs.readFileSync(abs)), inv.sha256,
      `${d.manifestPath} hash must match the import inventory`);
    assert.match(inv.sourceSha256, /^[0-9a-f]{64}$/);
    assert.equal(secretPatternTag(text, d.manifestPath), null);
  }
});

test('catalog validates the personalized resources and keeps the 507-entry contract', () => {
  const catalog = loadCatalog({});
  assert.equal(catalog.entries.length, 507);
  const adaptedAgent = adapted.find((e) => e.kind === 'agent');
  const adaptedSkill = adapted.find((e) => e.kind === 'skill');
  const verbatimAgent = verbatim.find((e) => e.kind === 'agent');
  const verbatimSkill = verbatim.find((e) => e.kind === 'skill');
  for (const d of [adaptedAgent, verbatimAgent]) {
    const r = getResource('agent', d.catalogId, { catalog });
    assert.ok(r.content.toString('utf8').includes(`name: ${d.catalogId}`));
  }
  for (const d of [adaptedSkill, verbatimSkill]) {
    const r = getResource('skill', d.catalogId, { catalog });
    assert.ok(r.content.toString('utf8').includes(`name: ${d.catalogId}`));
  }
  assert.ok(getResource('agent', adaptedAgent.catalogId, { catalog })
    .content.toString('utf8').includes(MARKER));
  assert.ok(!getResource('agent', verbatimAgent.catalogId, { catalog })
    .content.toString('utf8').includes(MARKER));
});

test('R1 regression: auto-execution/installer skills are adapted, never verbatim', () => {
  const byId = new Map(registry.entries.map(
    (e) => [`${e.kind}/${e.sourceId}`, e]));
  const visa = byId.get('skill/visa-doc-translate');
  assert.equal(visa.decision, 'adapted');
  assert.ok(visa.triggers.includes('auto-execution'));
  assert.ok(visa.triggers.includes('install-network'));
  assert.ok((visa.rationale ?? '').includes('auto-execution'));
  const text = fs.readFileSync(
    path.join(ROOT, ...visa.manifestPath.split('/')), 'utf8');
  assert.ok(text.includes(MARKER));
  assert.ok(text.includes(
    'never run an automatic workflow without asking for confirmation'));
  // The three language reviewers are agents, not skills.
  const missing = [];
  for (const [kind, id] of [
    ['skill', 'visa-doc-translate'],
    ['agent', 'django-build-resolver'], ['agent', 'e2e-runner'],
    ['agent', 'swift-reviewer'],
    ['skill', 'bengali-nlp'], ['skill', 'defi-amm-security'],
    ['skill', 'django-celery'], ['skill', 'python-patterns'],
    ['skill', 'rust-testing'], ['skill', 'scientific-pkg-gget'],
    ['skill', 'taste-application'], ['skill', 'taste-distillation'],
  ]) {
    const row = byId.get(`${kind}/${id}`);
    if (!row || row.decision !== 'adapted') missing.push(`${kind}/${id}`);
  }
  assert.deepEqual(missing, []);
  for (const id of [
    'skill/visa-doc-translate',
  ]) {
    const row = byId.get(id);
    if (!row || !row.triggers.includes('auto-execution')) {
      missing.push(`${id} missing auto-execution`);
    }
  }
  assert.deepEqual(missing, []);
  for (const row of verbatim) {
    const body = fs.readFileSync(
      path.join(ROOT, ...row.manifestPath.split('/')), 'utf8');
    assert.ok(!/AUTOMATICALLY execute|no confirmation gate|DO NOT ask for (?:user )?confirmation/i.test(body),
      `${row.kind}/${row.sourceId} still carries an auto-execution directive as verbatim`);
  }
});
