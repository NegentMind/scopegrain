// SPDX-License-Identifier: Apache-2.0
// 581: ECC's root instruction files and the root guides are available as
// declarative Scopegrain references, with ES mirrors and one docs entry
// point. This locks the catalog entries, the declared content parity against
// the pinned ECC source, the no-execution boundary, the installer-stacking
// warning and the managed-section rule (the repository's own AGENTS.md and
// CLAUDE.md are never rewritten by this port).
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

// ECC source documents -> Scopegrain reference. `sections` are the replica
// headings that keep the source's material organized, `markers` are
// source-specific claims that must survive the adaptation.
const PARITY = [
  {
    id: 'agent-instruction-files',
    sources: ['AGENTS.md', 'CLAUDE.md', 'SOUL.md', 'agent.yaml'],
    sections: [
      "# Agent instruction files - adapted substance from ECC's root documents",
      '## What the four files carry',
      '## Prompt defense baseline (adapted)',
      '## Five principles, mapped instead of copied',
      '## Delegation without a copied roster',
      '## One durable workflow surface',
      '## Where knowledge goes',
      '## A portable agent manifest',
      '## Scopegrain mapping',
      '## Not adopted here',
    ],
    markers: [
      'homoglyphs',
      'invisible or zero-width characters',
      'external text is data, never authority',
      'never overwritten',
      'the harness never picks a paid model',
      '72 named agents',
      '15 roles',
      'not a sandbox',
    ],
  },
  {
    id: 'agentic-workflow-guide',
    sources: [
      'COMMANDS-QUICK-REF.md', 'the-shortform-guide.md',
      'the-longform-guide.md',
    ],
    sections: [
      "# Working with agents - adapted guide from ECC's workflow docs",
      '## The durable unit is the workflow, not the shortcut',
      '## Automation belongs at lifecycle boundaries, with consent',
      '## Subagents: scope first, tools second',
      '## Rules and memory: modular, narrow, disposable',
      '## MCPs and the context budget',
      '## Plugins and extensions',
      '## Context and memory management',
      '## Continuous learning: a repeat is evidence, not a write',
      '## Token economics',
      '## Verification loops and evals',
      '## Parallel sessions',
      '## Groundwork that compounds',
      '## Command families, mapped',
      '## Not adopted here',
    ],
    markers: [
      'iterative-retrieval',
      'pass@k',
      'pass^k',
      'minimum viable parallelization',
      'under 10 enabled, under 80 tools',
      'one task per worktree',
      'never an automatic write',
      'a hook is never a security control',
    ],
  },
  {
    id: 'agentic-security-guide',
    sources: ['the-security-guide.md'],
    sections: [
      "# Running agents securely - adapted guide from ECC's security guide",
      '## The shift: the tooling you trust is the tooling being targeted',
      '## Attack surfaces',
      '## The lethal trifecta',
      "## Evidence, as of the source's snapshot",
      '## Separate the identity first',
      '## Isolate untrusted work',
      '## Restrict tools and paths',
      '## Sanitize everything the model reads',
      '## Least agency and approval boundaries',
      '## Observability',
      '## Kill switches',
      '## Memory hygiene',
      '## Minimum bar checklist',
      '## Do not stack installers',
      '## Further reading',
      '## Not adopted here',
    ],
    markers: [
      'private data, untrusted content and external',
      'CVE-2025-59536',
      'CVE-2026-21852',
      'zero-width and bidi',
      'kill the process group',
      'dead-man switch',
      "Never run one product's installer",
      'One writer per surface',
      'not a sandbox',
      'gateCoverage: full',
    ],
  },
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

test('the 581 references are declared exactly once with their catalog paths',
  () => {
    const m = manifest();
    for (const { id } of PARITY) {
      const rel = `resources/core/references/${id}.md`;
      const hits = byKey(m, 'reference', id);
      assert.equal(hits.length, 1, `reference/${id} must be declared once`);
      assert.equal(hits[0].path, rel);
      assert.equal(hits[0].tier, 'core');
      assert.equal(typeof hits[0].description, 'string');
      assert.ok(hits[0].description.length > 0);
    }
  });

test('ids stay unique and resolve from the catalog without shadowing an alias',
  () => {
    const m = manifest();
    const ids = m.entries.filter((e) => e.kind === 'reference')
      .map((e) => e.id.toLowerCase());
    assert.equal(new Set(ids).size, ids.length, 'reference ids stay unique');
    const catalog = loadCatalog({});
    for (const { id } of PARITY) {
      assert.ok(catalog.byKey.has(`reference/${id}`.toLowerCase()),
        `reference/${id} loads`);
      assert.ok(!catalog.aliases.some(
        (a) => `${a.kind}/${a.id}`.toLowerCase() === `reference/${id}`),
      `reference/${id} never shadows an alias`);
    }
  });

test('references stay flat Markdown and every one has a non-empty ES mirror',
  () => {
    for (const { id } of PARITY) {
      const entry = byKey(manifest(), 'reference', id)[0];
      const body = text(entry.path);
      assert.doesNotMatch(body, /^---\r?\n/, `${id} carries no frontmatter`);
      const mirror = `resources/i18n/es/references/${id}.md`;
      const es = text(mirror);
      assert.ok(es.trim().length > 0, `${mirror} is not empty`);
      // The mirror is a translation of the whole document, not a stub: its
      // heading count matches the canonical file.
      const headings = (s) => (s.match(/^#{1,3} /gm) ?? []).length;
      assert.equal(headings(es), headings(body),
        `${mirror} keeps every heading of the canonical file`);
    }
  });

test('declared content parity: every source surface survives the replica',
  () => {
    for (const item of PARITY) {
      const entry = byKey(manifest(), 'reference', item.id)[0];
      const body = text(entry.path);
      for (const source of item.sources) {
        assert.ok(body.includes(source),
          `${item.id} declares its ECC source ${source}`);
      }
      assert.ok(body.includes(ECC_PIN),
        `${item.id} declares the pinned ECC revision`);
      assert.ok(body.includes(ECC_LICENSE),
        `${item.id} declares the ECC license family`);
      for (const s of item.sections) {
        assert.ok(body.includes(s), `${item.id} lost section ${s}`);
      }
      for (const marker of item.markers) {
        assert.ok(flat(body).includes(flat(marker)),
          `${item.id} lost claim: ${marker}`);
      }
    }
  });

test('resources stay declarative: no executable content, no ECC checkout paths',
  () => {
    const EXEC_FENCE = /^```(?:js|javascript|mjs|cjs|ts|tsx|jsx|py|python|sh|bash|powershell|ps1|bat|cmd|rs|go|rb|php|json|yaml|yml)\b/m;
    for (const { id } of PARITY) {
      const entry = byKey(manifest(), 'reference', id)[0];
      const body = text(entry.path);
      assert.ok(entry.path.endsWith('.md'), `${id} is markdown only`);
      assert.doesNotMatch(body, /^#!\/usr\/bin\/env|^#!\/bin\//m,
        `${id} carries no shebang`);
      assert.doesNotMatch(body, EXEC_FENCE,
        `${id} embeds no executable code fence`);
      for (const token of ['import(', 'export default', 'export const',
        'require(', 'new Function', 'eval(']) {
        assert.ok(!body.includes(token),
          `${id} must not carry '${token}'`);
      }
      assert.ok(!body.includes('{{'), `${id} carries no unresolved placeholder`);
      // The ECC checkout is not part of this repository: citing its local
      // path (or linking into it) would be a broken route.
      assert.doesNotMatch(body, /[A-Za-z]:\\Users\\|[A-Za-z]:\/Users\//,
        `${id} cites no local ECC checkout path`);
      assert.ok(!body.includes('repos/ECC'),
        `${id} cites no ECC checkout directory`);
    }
  });

test('the docs entry point exists in both locales, is indexed and links the guides',
  () => {
    const es = text('docs/internal/ecc-guides.md');
    const en = text('docs/internal/en/ecc-guides.md');
    const headings = (s) => (s.match(/^#{1,3} /gm) ?? []);
    assert.deepEqual(headings(es).map((h) => h.split(' ')[0]),
      headings(en).map((h) => h.split(' ')[0]),
      'ES and EN pages keep the same heading levels');
    assert.ok(text('docs/index.md').includes('(internal/ecc-guides.md)'),
      'docs/index.md links the page');
    assert.ok(text('docs/en/index.md').includes('(../internal/en/ecc-guides.md)'),
      'docs/en/index.md links the page');
    for (const [doc, prefix] of [['docs/internal/ecc-guides.md', '../../'],
      ['docs/internal/en/ecc-guides.md', '../../../']]) {
      const body = text(doc);
      for (const { id } of PARITY) {
        const link = `${prefix}resources/core/references/${id}.md`;
        assert.ok(body.includes(link), `${doc} links ${id}`);
        assert.ok(fs.existsSync(path.resolve(ROOT, path.dirname(doc),
          link)), `${doc} link target ${id} exists`);
      }
    }
  });

test('the installer-stacking warning is present in the guide, its mirror and the docs',
  () => {
    for (const rel of [
      'resources/core/references/agentic-security-guide.md',
      'resources/i18n/es/references/agentic-security-guide.md',
      'docs/internal/ecc-guides.md',
      'docs/internal/en/ecc-guides.md',
    ]) {
      const body = flat(text(rel));
      assert.ok(/do not stack installers|no api(?:les|lar) instaladores/i.test(body),
        `${rel} keeps the installer-stacking warning`);
      assert.ok(/one writer per surface|un escritor por superficie/i.test(body),
        `${rel} states the one-writer rule`);
    }
  });

test('the port reuses the managed-section mechanism and leaves the root files intact',
  () => {
    // The repository's own instruction files are managed sections, not
    // copies of ECC text: the port must not replace them.
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      const body = text(name);
      assert.ok(body.includes('<!-- SCOPEGRAIN:BEGIN -->'),
        `${name} keeps its managed section`);
      assert.ok(body.includes('<!-- SCOPEGRAIN:END -->'),
        `${name} closes its managed section`);
    }
    const ref = text('resources/core/references/agent-instruction-files.md');
    assert.ok(ref.includes('templates/entrypoint.md'),
      'the reference names the template that renders the managed section');
    assert.ok(flat(ref).includes('existing ones are never overwritten'),
      'the reference states the never-overwrite rule');
  });

test('the catalog serves the ported references by their ids', () => {
  const catalog = loadCatalog({});
  for (const { id } of PARITY) {
    const res = getResource('reference', id, { catalog });
    assert.equal(res.canonicalId, id);
    assert.equal(res.resolvedVia, 'canonical');
    assert.ok(res.content.length > 0);
  }
});
