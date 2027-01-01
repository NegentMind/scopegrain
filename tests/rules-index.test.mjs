// SPDX-License-Identifier: Apache-2.0
// Legacy rules index (f4-rules): every rule in the legacy tree has a current
// resource -- same id, moved tier or a manifest alias -- and both documented
// tables (mapping and lazy loading) are pinned against the real tree so the
// index cannot drift silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const inventory = JSON.parse(read('provenance', 'legacy-inventory.json'));
const manifest = JSON.parse(read('resources', 'manifest.json'));
// legacy/opencode/ is gitignored (local provenance only), so a clean checkout
// has no on-disk rules tree. The tracked inventory stays the portable source
// of truth; the filesystem cross-check runs only when that tree is present.
const legacyDir = path.join(ROOT, 'legacy', 'opencode', 'rules');
const legacyFiles = fs.existsSync(legacyDir)
  ? fs.readdirSync(legacyDir)
    .filter((n) => n.endsWith('.md') && n !== 'README.md')
    .map((n) => n.slice(0, -3))
  : null;
const legacyRules = inventory.entries.filter((e) => e.kind === 'rule');
const currentRules = manifest.entries.filter((e) => e.kind === 'rule');
const aliasOf = (id) => manifest.aliases
  .find((a) => a.kind === 'rule' && a.id === id);
const DOCS = [
  {
    file: ['docs', 'internal', 'legacy-rules-mapping.md'],
    mapping: '## Tabla de mapeo',
    lazy: '## Carga lazy por consumidor',
    none: '(sin referencia directa)',
  },
  {
    file: ['docs', 'internal', 'en', 'legacy-rules-mapping.md'],
    mapping: '## Mapping table',
    lazy: '## Lazy loading per consumer',
    none: '(no direct reference)',
  },
];

function walk(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, name.name);
    if (name.isDirectory()) out.push(...walk(abs));
    else if (name.name.endsWith('.md')) out.push(abs);
  }
  return out;
}

// A consumer is any non-rule, non-translation resource whose body mentions
// rules/<id> -- the same derivation the documented table states.
function consumersOf(ruleId) {
  const re = new RegExp(`rules/${ruleId}(?![A-Za-z0-9_-])`);
  const names = new Set();
  for (const tier of ['core', 'advanced', 'experimental']) {
    const base = path.join(ROOT, 'resources', tier);
    if (!fs.existsSync(base)) continue;
    for (const abs of walk(base)) {
      const rel = path.relative(base, abs).split(path.sep).join('/');
      if (rel.startsWith('rules/') || rel.includes('i18n/')) continue;
      if (re.test(fs.readFileSync(abs, 'utf8'))) {
        names.add(path.basename(abs, '.md'));
      }
    }
  }
  return [...names].sort();
}

function section(text, heading) {
  const i = text.indexOf(heading);
  assert.notEqual(i, -1, `missing section ${heading}`);
  const rest = text.slice(i + heading.length);
  const j = rest.indexOf('\n## ');
  return j === -1 ? rest : rest.slice(0, j);
}

const lazyRows = (block) => new Map(
  [...block.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)]
    .map((m) => [m[1], m[2].trim()]));

test('the legacy rule inventory is complete and portable', () => {
  assert.equal(legacyRules.length, 14);
  const ids = legacyRules.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'inventory rule ids are unique');
  for (const entry of legacyRules) {
    assert.equal(entry.source, `legacy/opencode/rules/${entry.id}.md`);
  }
});

test('every legacy rule file on disk matches the inventory when present', (t) => {
  if (legacyFiles === null) {
    t.skip('legacy/opencode/rules is local-only and absent in a clean checkout');
    return;
  }
  assert.equal(legacyFiles.length, 14);
  assert.deepEqual([...legacyFiles].sort(),
    legacyRules.map((e) => e.id).sort());
});

test('every legacy rule resolves to a current rule resource', () => {
  for (const entry of legacyRules) {
    const target = aliasOf(entry.id)?.target ?? entry.id;
    const current = currentRules.find((e) => e.id === target);
    assert.ok(current, `legacy rule '${entry.id}' has no current resource`);
    assert.ok(fs.existsSync(path.join(ROOT, current.path)),
      `current resource for '${entry.id}' is missing: ${current.path}`);
  }
});

test('the renamed rule keeps its legacy id as an alias, not a copy', () => {
  assert.deepEqual(aliasOf('open-core-licensing'), {
    kind: 'rule', id: 'open-core-licensing', target: 'licensing-and-provenance',
  });
  assert.equal(currentRules.some((e) => e.id === 'open-core-licensing'), false);
});

test('the mapping table lists every legacy rule with its real target', () => {
  for (const doc of DOCS) {
    const block = section(read(...doc.file), doc.mapping);
    for (const entry of legacyRules) {
      const target = aliasOf(entry.id)?.target ?? entry.id;
      const current = currentRules.find((e) => e.id === target);
      const row = `| \`${entry.id}\` | \`${current.path}\` |`;
      assert.ok(block.includes(row),
        `${doc.file.join('/')} misses ${entry.id} -> ${current.path}`);
    }
  }
});

test('the lazy table matches the real references row by row', () => {
  for (const doc of DOCS) {
    const block = section(read(...doc.file), doc.lazy);
    const rows = lazyRows(block);
    assert.equal(rows.size, currentRules.length,
      `${doc.file.join('/')} must list all ${currentRules.length} current rules`);
    for (const rule of currentRules) {
      const actual = consumersOf(rule.id);
      const documented = rows.get(rule.id);
      assert.notEqual(documented, undefined,
        `${doc.file.join('/')} misses ${rule.id}`);
      const expected = actual.length === 0 ? doc.none : actual.join(', ');
      assert.equal(documented, expected,
        `${doc.file.join('/')} ${rule.id}: documented '${documented}' != real '${expected}'`);
    }
  }
});
