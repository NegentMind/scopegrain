// SPDX-License-Identifier: Apache-2.0
// ECC optional bundle split (task da5037ee): base catalog is dependency
// closed, ECC imported entries live in resources/bundles/ecc-integration.json,
// per-entry provenance metadata exists for every manifest entry, and the
// catalog loader can select base-only vs base+optional bundle.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogFiles, checkCatalog, loadCatalog, resolveCatalogEntry,
} from '../src/core/catalog.mjs';
import {
  loadProvenanceDoc, loadResourceBundles,
} from '../src/core/provenance.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readJson = (rel) => JSON.parse(
  fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));

test('real catalog: base-only is dependency closed and ECC bundle is optional', () => {
  const full = loadCatalog({});
  const base = loadCatalog({ bundles: [] });
  const withEcc = loadCatalog({ bundles: ['ecc-integration'] });
  assert.equal(full.entries.length, 507);
  assert.equal(base.entries.length, 168);
  assert.equal(withEcc.entries.length, 507);
  assert.equal(full.bundles.size, 1);
  assert.equal(base.entries.length + 339, full.entries.length);
  assert.equal(base.selectedBundles.length, 0);
  assert.deepEqual(withEcc.selectedBundles, ['ecc-integration']);

  const eccKeys = new Set();
  for (const e of full.entries) {
    const key = `${e.kind}/${e.id}`.toLowerCase();
    if (full.bundleByKey.get(key) === 'ecc-integration') eccKeys.add(key);
  }
  assert.equal(eccKeys.size, 339);
  for (const e of base.entries) {
    const key = `${e.kind}/${e.id}`.toLowerCase();
    assert.ok(!eccKeys.has(key), `base must not include ECC ${key}`);
    assert.equal(full.bundleByKey.get(key), undefined);
  }
  for (const e of withEcc.entries) {
    assert.ok(full.byKey.has(`${e.kind}/${e.id}`.toLowerCase()));
  }
  assert.equal(checkCatalog({ bundles: [] }).ok, true);
  assert.equal(checkCatalog({ bundles: ['ecc-integration'] }).ok, true);
  // Base catalog never references a removed ECC id.
  for (const e of base.entries) {
    for (const dk of ['agents', 'skills', 'rules', 'references', 'prompts', 'mcps']) {
      for (const dep of e[dk] ?? []) {
        const kind = { agents: 'agent', skills: 'skill', rules: 'rule',
          references: 'reference', prompts: 'prompt', mcps: 'mcp' }[dk];
        assert.ok(resolveCatalogEntry(base, kind, dep).entry,
          `${e.kind}/${e.id} dep ${kind}/${dep} must resolve in base`);
      }
    }
  }
});

test('real catalog: unknown bundle fails closed and duplicates/type errors fail', () => {
  assert.throws(() => loadCatalog({ bundles: ['missing'] }),
    (error) => error.code === 'CATALOG_UNKNOWN_BUNDLE');
  assert.throws(() => loadCatalog({ bundles: 'ecc-integration' }),
    (error) => error.code === 'INVALID_ARGS');
  assert.throws(() => loadCatalog({ bundles: ['ecc-integration', 'ecc-integration'] }),
    (error) => error.code === 'INVALID_ARGS');
});

test('per-entry provenance covers every manifest entry with owner/license/sha', () => {
  const manifest = readJson('resources/manifest.json');
  assert.equal(manifest.version, '0.2.3');
  const doc = loadProvenanceDoc({ installRoot: ROOT });
  assert.equal(doc.exists, true);
  assert.equal(doc.error, null);
  const byKey = new Map(doc.doc.entries.map(
    (e) => [`${e.kind}/${e.id}`, e]));
  assert.equal(byKey.size, 507);
  for (const e of manifest.entries) {
    const entry = byKey.get(`${e.kind}/${e.id}`);
    assert.ok(entry, `missing provenance for ${e.kind}/${e.id}`);
    assert.ok(typeof entry.owner === 'string' && entry.owner.length > 0);
    assert.ok(typeof entry.license === 'string' && entry.license.length > 0);
    assert.ok(typeof entry.origin === 'string' && entry.origin.length > 0);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(['base', 'ecc-integration'].includes(entry.bundle));
  }
  const thirdParty = byKey.get('skill/discernment-nudge');
  assert.equal(thirdParty.license, 'Apache-2.0');
  assert.equal(thirdParty.origin, 'third-party-adapted');
  const ecc = byKey.get('skill/accessibility');
  assert.equal(ecc.license, 'MIT-ECC-AFFAAN');
  assert.equal(ecc.bundle, 'ecc-integration');
  assert.equal(ecc.source.pinnedSha,
    '4adeee6732a12d1540f49a4d50a38ce8c97f9a53');
});

test('bundle manifest declares source pin, license and pinned entries', () => {
  const { bundles } = loadResourceBundles({ installRoot: ROOT });
  const bundle = bundles.get('ecc-integration');
  assert.ok(bundle);
  assert.equal(bundle.optional, true);
  assert.equal(bundle.license, 'MIT-ECC-AFFAAN');
  assert.equal(bundle.source.license, 'MIT-ECC-AFFAAN');
  assert.equal(bundle.source.repository, 'affaan-m/ECC');
  assert.equal(bundle.source.pinnedSha,
    '4adeee6732a12d1540f49a4d50a38ce8c97f9a53');
  assert.equal(bundle.entries.length, 339);
  assert.equal(bundle.counts.entries, 339);
  assert.equal(bundle.counts.supportFiles, 130);
  for (const entry of bundle.entries) {
    assert.ok(entry.path.startsWith('resources/advanced/'));
    assert.match(entry.sha256, /^[0-9a-f]{64}$/u);
    assert.ok(entry.sourcePath.length > 0);
    assert.match(entry.sourceSha256, /^[0-9a-f]{64}$/u);
  }
});

test('catalogFiles honors bundles filter for base-only projection', () => {
  const files = catalogFiles({ installRoot: ROOT, bundles: [] });
  assert.equal(files.length, 169, '168 base entries + catalog.json');
  const full = catalogFiles({ installRoot: ROOT });
  assert.equal(full.length, 508);
  const catalogFile = files.find((f) => f.rel === 'catalog.json');
  const projected = JSON.parse(catalogFile.content);
  assert.equal(projected.entries.length, 168);
  assert.ok(!projected.entries.some((e) => e.id === 'accessibility'));
});
