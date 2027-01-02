// SPDX-License-Identifier: Apache-2.0
// f5-personalize: every imported/excluded ECC agent and skill has a recorded
// decision. The neutral Scopegrain adaptation block v1 is applied uniformly
// to all 339 imported resources (67 agents + 272 skills) so roles/rules
// precedence, tool semantics, consent/no-execution boundary, authority and
// evidence tone govern every piece; 61 excluded pieces keep their import
// exclusion decision. The registry reconciles 1:1 with the import inventory.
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
  ['upstream-layout', /rules\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*|\bskills\/[a-z0-9-]+\/|\bagents\/[a-z0-9-]+\.md\b|\bcommands\/[a-z0-9-]+/i],
  ['slash-command', /(?:^|[\s(\[`"'])\/[a-z][a-z0-9-]{2,}(?=[\s,.!?:;)\]`"']|$)/],
  ['subagent-orchestration', /\bTask tool\b|\bsub-?agent\b|\bslash command\b/i],
  ['auto-execution', /AUTOMATICALLY execute|WITHOUT asking for (?:user |the user )?confirmation|DO NOT ask for (?:user |the user )?confirmation|without (?:asking for )?(?:user |the user )?confirmation|without (?:asking|prompting)|never ask (?:the )?user|no confirmation gate|execute immediately|auto-?execute|do not ask/i],
  ['install-network', /\b(?:pip3?|pipx|npm|yarn|pnpm|brew|apt-get|apt|choco|winget|cargo|gem|bun|composer|dotnet|poetry|conda|mamba)\s+(?:install|add|i|ci)\b|\bnpx\s+[A-Za-z0-9@._/-]+|\buv\s+(?:pip\s+)?install\b|\buv\s+run\b|\buvx\b|\bgo\s+(?:get|install|mod\s+download)\b|\b(?:curl|wget)\b|\brm\s+-rf\b|\bgit\s+push\s+--force\b/i],
  ['operational-command', /\b(?:gh|kubectl|helm|terraform|ssh|scp|rsync|docker|podman|aws|gcloud|paramiko|netmiko)\b/i],
];
const TRIGGER_IDS = TRIGGERS.map(([id]) => id);

function triggersOf(text) {
  return TRIGGERS.filter(([, re]) => re.test(text)).map(([id]) => id);
}

function stripBlock(text) {
  const m = /> \*\*Scopegrain adaptation v1 \(neutral\)\.\*\*[^\n]*\n\n/.exec(text);
  return m ? text.slice(0, m.index) + text.slice(m.index + m[0].length) : text;
}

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
      assert.equal(d.decision, 'adapted',
        `imported ${d.kind}/${d.sourceId} must be adapted (uniform contract block)`);
      assert.equal(d.finalId, inv.finalId);
      assert.equal(d.catalogId, inv.finalId);
      assert.equal(d.manifestPath, inv.manifestPath);
    }
  }

  assert.equal(adapted.length, 339);
  assert.equal(verbatim.length, 0);
  assert.equal(excluded.length, 61);
  assert.deepEqual(registry.totals.agents,
    { adapted: 67, verbatim: 0, excluded: 5 });
  assert.deepEqual(registry.totals.skills,
    { adapted: 272, verbatim: 0, excluded: 56 });
  assert.deepEqual(registry.totals.combined,
    { adapted: 339, verbatim: 0, excluded: 61, total: 400 });
  const byTrigger = {};
  for (const e of adapted) {
    for (const t of e.triggers) byTrigger[t] = (byTrigger[t] ?? 0) + 1;
  }
  assert.deepEqual(registry.totals.byTrigger, byTrigger);
});

test('every imported resource carries the neutral Scopegrain contract block and valid catalog hashes', () => {
  const inventoryByKey = new Map(
    inventory.entries.map((e) => [`${e.kind}/${e.sourceId}`, e]));
  for (const d of adapted) {
    assert.equal(d.adaptationId, 'scopegrain-adaptation-v1');
    assert.ok(d.triggers.every((t) => TRIGGER_IDS.includes(t)));
    assert.ok(typeof d.rationale === 'string' && d.rationale.length > 0);
    if (d.triggers.length > 0) {
      assert.ok(d.rationale.startsWith(`Triggered by ${d.triggers.join(', ')};`));
    } else {
      assert.ok(d.rationale.includes('No upstream trigger in the declared taxonomy matched'));
    }
    const abs = path.join(ROOT, ...d.manifestPath.split('/'));
    const text = fs.readFileSync(abs, 'utf8');
    assert.ok(text.startsWith('---\n'), `${d.manifestPath} must keep frontmatter first`);
    assert.ok(text.includes(MARKER), `${d.manifestPath} lacks adaptation block`);
    const body = stripBlock(text);
    assert.deepEqual(triggersOf(body), d.triggers,
      `${d.manifestPath}: recorded triggers must match the unadapted content`);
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

test('catalog validates the personalized resources and keeps the 731-entry contract', () => {
  const catalog = loadCatalog({});
  assert.equal(catalog.entries.length, 731);
  const adaptedAgent = adapted.find((e) => e.kind === 'agent');
  const adaptedSkill = adapted.find((e) => e.kind === 'skill');
  for (const d of [adaptedAgent, adaptedSkill]) {
    const r = getResource(d.kind, d.catalogId, { catalog });
    const text = r.content.toString('utf8');
    assert.ok(text.includes(`name: ${d.catalogId}`));
    assert.ok(text.includes(MARKER));
  }
});

test('R1/R2 regressions: auto-execution, installers, commands and upstream refs are adapted', () => {
  const byId = new Map(registry.entries.map(
    (e) => [`${e.kind}/${e.sourceId}`, e]));
  const expected = [
    ['skill', 'visa-doc-translate', ['auto-execution', 'install-network']],
    ['skill', 'react-patterns', ['upstream-layout', 'slash-command']],
    ['skill', 'react-testing', ['upstream-layout', 'slash-command']],
    ['skill', 'continuous-agent-loop', ['slash-command']],
    ['skill', 'orch-build-mvp', ['slash-command']],
    ['skill', 'intent-driven-development', ['slash-command']],
    ['skill', 'leanrea', ['install-network']],
    ['skill', 'agent-runtime-gateway-smoke-test', ['install-network']],
    ['agent', 'go-build-resolver', ['install-network']],
  ];
  for (const [kind, id, triggers] of expected) {
    const row = byId.get(`${kind}/${id}`);
    assert.ok(row, `${kind}/${id} missing from registry`);
    assert.equal(row.decision, 'adapted');
    for (const t of triggers) {
      assert.ok(row.triggers.includes(t),
        `${kind}/${id} misses trigger ${t}`);
    }
  }
  for (const [kind, id] of [
    ['agent', 'django-build-resolver'], ['agent', 'e2e-runner'],
    ['agent', 'swift-reviewer'], ['agent', 'django-reviewer'],
    ['agent', 'fastapi-reviewer'], ['skill', 'bengali-nlp'],
    ['skill', 'defi-amm-security'], ['skill', 'django-celery'],
    ['skill', 'python-patterns'], ['skill', 'rust-testing'],
    ['skill', 'scientific-pkg-gget'], ['skill', 'taste-application'],
    ['skill', 'taste-distillation'], ['skill', 'kubernetes-patterns'],
    ['skill', 'netmiko-ssh-automation'],
  ]) {
    const row = byId.get(`${kind}/${id}`);
    assert.ok(row, `${kind}/${id} missing from registry`);
    assert.equal(row.decision, 'adapted', `${kind}/${id} must be adapted`);
  }
  assert.equal(verbatim.length, 0,
    'no imported resource may remain verbatim while the uniform block applies');
});
