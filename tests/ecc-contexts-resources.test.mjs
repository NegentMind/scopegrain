// SPDX-License-Identifier: Apache-2.0
// 580: ECC's dev/research/review contexts and the orch-review workflow are
// available as declarative Scopegrain resources. This locks the catalog
// entries, the final ids fixed by the 565 precedence answers, the declared
// content parity against the pinned ECC source, and the no-execution
// boundary (the ECC workflow JS is never imported or run).
//
// Parity is DECLARED, not diffed: the ECC checkout is not part of this
// repository, so the table below records the source surface each replica
// must keep. Removing a section or a behavioral claim from a replica fails
// here; proving semantic equivalence with ECC would be a separate verdict.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, getResource } from '../src/core/catalog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST = path.join(ROOT, 'resources', 'manifest.json');
const ECC_PIN = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const ECC_LICENSE = 'MIT-ECC-AFFAAN';

// ECC source -> Scopegrain resource. `sections` are the source headings
// the replica keeps (adapted titles allowed, but declared), `markers` are
// source-specific claims that must survive the adaptation.
const PARITY = [
  {
    source: 'contexts/dev.md', kind: 'prompt', id: 'dev',
    sections: ['# Development Context', '## Behavior', '## Priorities',
      '## Tools to favor'],
    markers: [
      'Write code first, explain after',
      'Prefer a working solution over a perfect one',
      'Run tests after changes',
      'Keep commits atomic',
      'Get it working', 'Get it right', 'Get it clean',
    ],
  },
  {
    source: 'contexts/research.md', kind: 'prompt', id: 'ecc-research',
    sections: ['# Research Context', '## Behavior', '## Research Process',
      '## Tools to favor', '## Output'],
    markers: [
      'Read widely before concluding',
      'Ask clarifying questions',
      'Document findings as you go',
      "Don't write code until understanding is clear",
      'Understand the question',
      'Explore relevant code/docs',
      'Form hypothesis',
      'Verify with evidence',
      'Summarize findings',
      'Findings first, recommendations second',
    ],
  },
  {
    source: 'contexts/review.md', kind: 'prompt', id: 'ecc-review',
    sections: ['# Code Review Context', '## Behavior',
      '## Review Checklist', '## Output Format'],
    markers: [
      'Read thoroughly before commenting',
      'Prioritize issues by severity (critical > high > medium > low)',
      "Suggest fixes, don't just point out problems",
      'Check for security vulnerabilities',
      'Logic errors', 'Edge cases', 'Error handling',
      'Security (injection, auth, secrets)', 'Performance', 'Readability',
      'Test coverage',
      'Group findings by file, severity first',
    ],
  },
  {
    source: 'workflows/README.md', kind: 'reference', id: 'workflows-readme',
    sections: ['# ECC native workflows (pilot) - declarative replica',
      '## `orch-review.workflow.js`', '### Invocation contract (ECC)',
      '### Returns (ECC)', '## Scopegrain mapping (this replica)',
      '## Not adopted here'],
    markers: [
      'Review', 'Dedup', 'Verify',
      'ecc:code-reviewer', 'ecc:security-reviewer',
      '11 raw findings collapsing to 4 unique',
      'fails closed', 'CHANGES_REQUESTED', 'Gate 2',
    ],
  },
  {
    source: 'workflows/orch-review.workflow.js', kind: 'command',
    id: 'orch-review',
    sections: ['# Orchestrated Review (declarative)', '## Boundary',
      '## Inputs', 'Phase 1 - Review', 'Phase 2 - Dedup',
      'Phase 3 - Verify', '## Gate 2 output contract',
      '## Parity map (ECC workflow element -> this packet)', '## Handoff'],
    markers: [
      'Fail closed on invalid input',
      'more than 80%',
      'confidence >= 0.8',
      'uncertainty must never clear a blocker',
      'APPROVE only when every dimension ran',
      'CHANGES_REQUESTED',
      'never imported, evaluated or executed',
      'no JSON workflow document is shipped',
    ],
  },
];

// Elements of the ECC workflow the command's parity map must cover.
const WORKFLOW_ELEMENTS = [
  'fail-closed input validation',
  'parallel dimension reviews',
  'findings schema and reviewer brief',
  'evidence-keyed dedup, strictest severity',
  'adversarial verify, uncertainty not refuted',
  'blocking/advisory split',
  'fail-closed verdict and incomplete flag',
  'stats counters',
];

const byKey = (m, kind, id) =>
  m.entries.filter((e) => e.kind === kind && e.id === id);

function manifest() {
  return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
}

function text(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// Claims are matched on the reading text, not on the source line wrap.
const flat = (s) => s.replace(/\s+/g, ' ');

function frontmatter(body) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
  return m ? m[1] : null;
}

const flatScalar = (head, key) => {
  const m = new RegExp(`^${key}:[ \\t]*(\\S.*)$`, 'm').exec(head);
  return m ? m[1].trim() : null;
};

test('the 580 resources are declared exactly once with their catalog paths',
  () => {
    const m = manifest();
    const expected = [
      ['prompt', 'dev', 'resources/core/prompts/dev.md'],
      ['prompt', 'ecc-research', 'resources/core/prompts/ecc-research.md'],
      ['prompt', 'ecc-review', 'resources/core/prompts/ecc-review.md'],
      ['reference', 'workflows-readme',
        'resources/core/references/workflows-readme.md'],
      ['command', 'orch-review', 'resources/core/commands/orch-review.md'],
    ];
    for (const [kind, id, rel] of expected) {
      const hits = byKey(m, kind, id);
      assert.equal(hits.length, 1, `${kind}/${id} must be declared once`);
      assert.equal(hits[0].path, rel);
      assert.equal(hits[0].tier, 'core');
      assert.equal(typeof hits[0].description, 'string');
      assert.ok(hits[0].description.length > 0);
    }
    // The command packet resolves its replicated workflow documentation.
    const cmd = byKey(m, 'command', 'orch-review')[0];
    assert.ok(cmd.references.includes('workflows-readme'));
    assert.deepEqual(cmd.modes, ['default']);
  });

test('final ids follow the 565 precedence answers; no catalog collision', () => {
  const m = manifest();
  const catalog = loadCatalog({});
  // Dev is a HUECO: it keeps its raw id. research/review are CROSS-KIND
  // against an SG alias and an SG canonical, so the ECC piece is namespaced
  // and the bare ids keep resolving to their existing owners.
  assert.equal(byKey(m, 'prompt', 'dev').length, 1);
  assert.equal(byKey(m, 'prompt', 'research').length, 0);
  assert.equal(byKey(m, 'prompt', 'review').length, 0);
  assert.equal(byKey(m, 'prompt', 'ecc-research').length, 1);
  assert.equal(byKey(m, 'prompt', 'ecc-review').length, 1);
  assert.equal(byKey(m, 'rule', 'review').length, 1,
    'the Scopegrain rule review keeps its id');
  assert.ok(m.aliases.some((a) => a.kind === 'command'
    && a.id === 'research' && a.target === 'investigate'),
  'the Scopegrain command alias research keeps its id');
  for (const kind of ['prompt', 'reference', 'command']) {
    const ids = m.entries.filter((e) => e.kind === kind)
      .map((e) => e.id.toLowerCase());
    assert.equal(new Set(ids).size, ids.length, `${kind} ids stay unique`);
  }
  for (const { kind, id } of PARITY) {
    const key = `${kind}/${id}`.toLowerCase();
    assert.ok(catalog.byKey.has(key), `${key} loads`);
    assert.ok(!catalog.aliases.some(
      (a) => `${a.kind}/${a.id}`.toLowerCase() === key),
    `${key} never shadows an alias`);
  }
});

test('frontmatter mirrors the manifest for fenced kinds; references stay flat',
  () => {
    const m = manifest();
    for (const { kind, id } of PARITY) {
      const entry = byKey(m, kind, id)[0];
      const body = text(entry.path);
      const head = frontmatter(body);
      if (kind === 'reference') {
        assert.equal(head, null, `${kind}/${id} stays flat markdown`);
        continue;
      }
      assert.ok(head, `${kind}/${id} needs frontmatter`);
      assert.equal(flatScalar(head, 'name'), id);
      assert.equal(flatScalar(head, 'description'), entry.description,
        `${kind}/${id} manifest description must mirror the frontmatter`);
    }
  });

test('declared content parity: every source surface survives the replica', () => {
  for (const item of PARITY) {
    const entry = byKey(manifest(), item.kind, item.id)[0];
    const body = text(entry.path);
    assert.ok(body.includes(item.source),
      `${item.kind}/${item.id} declares its ECC source ${item.source}`);
    assert.ok(body.includes(ECC_PIN),
      `${item.kind}/${item.id} declares the pinned ECC revision`);
    assert.ok(body.includes(ECC_LICENSE),
      `${item.kind}/${item.id} declares the ECC license family`);
    for (const s of item.sections) {
      assert.ok(body.includes(s), `${item.kind}/${item.id} lost section ${s}`);
    }
    for (const marker of item.markers) {
      assert.ok(flat(body).includes(flat(marker)),
        `${item.kind}/${item.id} lost claim: ${marker}`);
    }
  }
});

test('the orch-review parity map covers every ECC workflow element', () => {
  const body = text(byKey(manifest(), 'command', 'orch-review')[0].path);
  const map = flat(body.slice(body.indexOf('## Parity map')));
  for (const element of WORKFLOW_ELEMENTS) {
    assert.ok(map.includes(element), `parity map misses ${element}`);
  }
});

test('resources stay declarative: no executable content, no placeholders', () => {
  const EXEC_FENCE = /^```(?:js|javascript|mjs|cjs|ts|tsx|jsx|py|python|sh|bash|powershell|ps1|bat|cmd|rs|go|rb|php)\b/m;
  for (const { kind, id } of PARITY) {
    const entry = byKey(manifest(), kind, id)[0];
    assert.ok(entry.path.endsWith('.md'), `${kind}/${id} is markdown only`);
    const body = text(entry.path);
    assert.doesNotMatch(body, /^#!\/usr\/bin\/env|^#!\/bin\//m,
      `${kind}/${id} carries no shebang`);
    assert.doesNotMatch(body, EXEC_FENCE,
      `${kind}/${id} embeds no executable code fence`);
    for (const token of ['import(', 'export default', 'export const',
      'require(', 'new Function', 'eval(']) {
      assert.ok(!body.includes(token),
        `${kind}/${id} must not carry '${token}'`);
    }
    assert.ok(!body.includes('{{'),
      `${kind}/${id} carries no unresolved placeholder`);
  }
  // No workflow document or script is shipped by this task.
  const shipped = manifest().entries
    .filter((e) => ['workflows-readme', 'orch-review'].includes(e.id))
    .map((e) => e.path);
  for (const rel of shipped) assert.ok(rel.endsWith('.md'), rel);
});

test('the dist run whitelist has no op this review packet would need',
  () => {
    const src = text('src/core/workflow-runner.mjs');
    const start = src.indexOf('const OPS = {');
    const end = src.indexOf('\n};', start);
    assert.ok(start >= 0 && end > start, 'OPS whitelist is readable');
    const ops = [...src.slice(start, end)
      .matchAll(/^ {2}'?([a-z][a-z.]*)'?: \(/gm)].map((m) => m[1]);
    assert.deepEqual(ops, ['task.transition', 'methodology.check',
      'converge.evaluate', 'converge.record', 'analyze.task',
      'checklist.mark', 'checklist.findings', 'noop']);
    for (const op of ops) {
      assert.doesNotMatch(op, /agent|review|spawn|parallel|verif|dedup|subagent/,
        `op ${op} would change the orch-review boundary: revisit the command`);
    }
    const body = text(byKey(manifest(), 'command', 'orch-review')[0].path);
    assert.ok(flat(body).includes('no JSON workflow document is shipped'));
  });

test('the catalog serves the replicated resources by their final ids', () => {
  const catalog = loadCatalog({});
  for (const { kind, id } of PARITY) {
    const res = getResource(kind, id, { catalog });
    assert.equal(res.canonicalId, id);
    assert.equal(res.resolvedVia, 'canonical');
    assert.ok(res.content.length > 0);
  }
});
