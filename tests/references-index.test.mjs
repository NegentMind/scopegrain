// SPDX-License-Identifier: Apache-2.0
// Legacy references index (f4-references): every reference in the legacy tree
// resolves to a current resource -- same id or a manifest alias -- and both
// documented tables (mapping and selection by task/action) are pinned against
// the tracked inventory and manifest so the index cannot drift silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const inventory = JSON.parse(read('provenance', 'legacy-inventory.json'));
const sourceManifest = JSON.parse(read('provenance', 'legacy-source-manifest.json'));
const manifest = JSON.parse(read('resources', 'manifest.json'));
// legacy/opencode/ is gitignored (local provenance only), so a clean checkout
// has no on-disk references tree. The tracked inventory stays the portable
// source of truth; the filesystem cross-check runs only when that tree exists.
const legacyDir = path.join(ROOT, 'legacy', 'opencode', 'references');
const legacyFiles = fs.existsSync(legacyDir)
  ? fs.readdirSync(legacyDir)
    .filter((n) => n.endsWith('.md'))
    .map((n) => n.slice(0, -3))
  : null;
const legacyReferences = inventory.entries.filter((e) => e.kind === 'reference');
const currentReferences = manifest.entries.filter((e) => e.kind === 'reference');
const aliasOf = (id) => manifest.aliases
  .find((a) => a.kind === 'reference' && a.id === id);
const DOCS = [
  {
    file: ['docs', 'internal', 'legacy-references-mapping.md'],
    mapping: '## Tabla de mapeo',
    selection: '## Selección por tipo de tarea o acción',
    discarded: '## Candidatas descartadas',
    direct: 'directa',
    none: '(sin consumidor declarado)',
  },
  {
    file: ['docs', 'internal', 'en', 'legacy-references-mapping.md'],
    mapping: '## Mapping table',
    selection: '## Selection by task or action',
    discarded: '## Discarded candidates',
    direct: 'direct',
    none: '(no declared consumer)',
  },
];

function section(text, heading) {
  const i = text.indexOf(heading);
  assert.notEqual(i, -1, `missing section ${heading}`);
  const rest = text.slice(i + heading.length);
  const j = rest.indexOf('\n## ');
  return j === -1 ? rest : rest.slice(0, j);
}

const lines = (block) => block.split(/\r?\n/);

function mappingRows(block) {
  const rows = new Map();
  for (const line of lines(block)) {
    const m = /^\| `([^`]+)` \| `([^`]+)` \| (.+) \|$/.exec(line.trim());
    if (m) rows.set(m[1], { path: m[2], state: m[3].trim() });
  }
  return rows;
}

function selectionRows(block) {
  const rows = new Map();
  for (const line of lines(block)) {
    const m = /^\| `([^`]+)` \| (.+) \| (.+) \|$/.exec(line.trim());
    if (m) rows.set(m[1], { when: m[2].trim(), consumers: m[3].trim() });
  }
  return rows;
}

// A consumer is any non-reference manifest entry that declares the reference
// in its `references` dependency list -- the same derivation the selection
// guide states.
function consumersOf(referenceId) {
  return manifest.entries
    .filter((e) => e.kind !== 'reference'
      && Array.isArray(e.references) && e.references.includes(referenceId))
    .map((e) => e.id)
    .sort();
}

test('the legacy reference inventory is complete and portable', () => {
  assert.equal(legacyReferences.length, 24);
  const ids = legacyReferences.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'inventory reference ids are unique');
  for (const entry of legacyReferences) {
    assert.equal(entry.source, `legacy/opencode/references/${entry.id}.md`);
  }
});

test('every legacy reference file on disk matches the inventory when present', (t) => {
  if (legacyFiles === null) {
    t.skip('legacy/opencode/references is local-only and absent in a clean checkout');
    return;
  }
  assert.equal(legacyFiles.length, 24);
  assert.deepEqual([...legacyFiles].sort(),
    legacyReferences.map((e) => e.id).sort());
});

test('every legacy reference resolves to a current reference resource', () => {
  for (const entry of legacyReferences) {
    const target = aliasOf(entry.id)?.target ?? entry.id;
    const current = currentReferences.find((e) => e.id === target);
    assert.ok(current, `legacy reference '${entry.id}' has no current resource`);
    assert.ok(fs.existsSync(path.join(ROOT, current.path)),
      `current resource for '${entry.id}' is missing: ${current.path}`);
  }
});

test('renamed references keep their legacy id as an alias, not a copy', () => {
  const expected = {
    'REFERENCE-SYNTHESIS': 'reference-maintenance',
    'floor-guard': 'quality-floor',
    'understand-anything': 'graph-investigation',
    'task-system': 'task-domain',
  };
  for (const [id, target] of Object.entries(expected)) {
    assert.deepEqual(aliasOf(id), { kind: 'reference', id, target });
    assert.equal(currentReferences.some((e) => e.id === id), false,
      `legacy id '${id}' must be an alias, not a canonical copy`);
  }
});

test('the mapping table lists every legacy reference with its real target and state', () => {
  for (const doc of DOCS) {
    const rows = mappingRows(section(read(...doc.file), doc.mapping));
    assert.equal(rows.size, legacyReferences.length,
      `${doc.file.join('/')} must list all ${legacyReferences.length} legacy references`);
    for (const entry of legacyReferences) {
      const target = aliasOf(entry.id)?.target ?? entry.id;
      const current = currentReferences.find((e) => e.id === target);
      const row = rows.get(entry.id);
      assert.notEqual(row, undefined,
        `${doc.file.join('/')} misses ${entry.id}`);
      assert.equal(row.path, current.path,
        `${doc.file.join('/')} ${entry.id} -> ${row.path} != ${current.path}`);
      if (aliasOf(entry.id) !== undefined) {
        assert.match(row.state, /aliases/,
          `${doc.file.join('/')} ${entry.id} must mark the alias in Estado`);
      } else {
        assert.equal(row.state, doc.direct,
          `${doc.file.join('/')} ${entry.id} state '${row.state}'`);
      }
    }
  }
});

test('the selection guide covers every current reference and its real consumers', () => {
  for (const doc of DOCS) {
    const rows = selectionRows(section(read(...doc.file), doc.selection));
    assert.equal(rows.size, currentReferences.length,
      `${doc.file.join('/')} must list all ${currentReferences.length} current references`);
    for (const ref of currentReferences) {
      const row = rows.get(ref.id);
      assert.notEqual(row, undefined, `${doc.file.join('/')} misses ${ref.id}`);
      assert.ok(row.when.length > 0, `${doc.file.join('/')} ${ref.id} has no selection guidance`);
      assert.doesNotMatch(row.when, /TODO/, `${doc.file.join('/')} ${ref.id} has a TODO`);
      const actual = consumersOf(ref.id);
      const expected = actual.length === 0 ? doc.none : actual.join(', ');
      assert.equal(row.consumers, expected,
        `${doc.file.join('/')} ${ref.id}: documented '${row.consumers}' != real '${expected}'`);
    }
  }
});

test('agent-skills-selection is recorded as discarded with its reason', () => {
  const legacyInventoryIds = inventory.entries.map((e) => e.id);
  const legacySourceIds = sourceManifest.entries.map((e) => e.id);
  assert.equal(legacyInventoryIds.includes('agent-skills-selection'), false);
  assert.equal(legacySourceIds.includes('agent-skills-selection'), false);
  assert.equal(currentReferences.some((e) => e.id === 'agent-skills-selection'), false);
  for (const doc of DOCS) {
    const block = section(read(...doc.file), doc.discarded);
    assert.match(block, /agent-skills-selection/);
    assert.match(block, /skills-engineering/);
  }
});
