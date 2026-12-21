// SPDX-License-Identifier: Apache-2.0
// Legacy rules index (f4-rules): every rule in the legacy tree has a current
// resource -- same id, moved tier or a manifest alias -- and the documented
// mapping lists all of them. No legacy rule may be orphaned.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const inventory = JSON.parse(read('provenance', 'legacy-inventory.json'));
const manifest = JSON.parse(read('resources', 'manifest.json'));
const legacyFiles = fs.readdirSync(path.join(ROOT, 'legacy', 'opencode', 'rules'))
  .filter((n) => n.endsWith('.md') && n !== 'README.md')
  .map((n) => n.slice(0, -3));
const legacyRules = inventory.entries.filter((e) => e.kind === 'rule');
const currentRules = manifest.entries.filter((e) => e.kind === 'rule');
const aliasOf = (id) => manifest.aliases
  .find((a) => a.kind === 'rule' && a.id === id);

test('every legacy rule file is in the inventory', () => {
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

test('the documented mapping lists all 14 legacy rules', () => {
  const es = read('docs', 'legacy-rules-mapping.md');
  const en = read('docs', 'en', 'legacy-rules-mapping.md');
  for (const entry of legacyRules) {
    const row = new RegExp(`\\|\\s*\`${entry.id}\``);
    assert.match(es, row, `ES table misses ${entry.id}`);
    assert.match(en, row, `EN table misses ${entry.id}`);
  }
});
