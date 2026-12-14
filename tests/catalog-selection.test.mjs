// SPDX-License-Identifier: Apache-2.0
// Declarative ECC-compatible profile/capability selection over the catalog:
// preset ordering, context-package size, --with resolution, fail-closed
// unknown names, dependency closure and subset projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  catalogDestRel, catalogFiles, loadCatalog, resolveEccSelection,
} from '../src/core/catalog.mjs';
import {
  cleanup, makeCatalogFixture, makeTempDir, writeFile,
} from './helpers.mjs';

const key = (e) => `${e.kind}/${e.id}`;

function fixture(entries, files) {
  const dir = makeTempDir('catalog-selection');
  makeCatalogFixture(dir, { entries, files });
  return dir;
}

function profileDoc(id, selection, extra = {}) {
  return JSON.stringify({
    schemaVersion: 1, id, description: `profile ${id}`,
    skills: [], rules: [], references: [],
    activation: 'explicit', externalServices: [],
    ...(selection === undefined ? {} : { selection }),
    ...extra,
  });
}

const ENTRIES = [
  { kind: 'command', id: 'demo', path: 'commands/demo.md',
    description: 'd', modes: ['default'] },
  { kind: 'agent', id: 'lead', path: 'agents/lead.md', description: 'd' },
  { kind: 'skill', id: 's1', path: 'skills/s1/SKILL.md', description: 'd',
    agents: ['lead'] },
  { kind: 'skill', id: 's2', path: 'skills/s2/SKILL.md', description: 'd',
    tier: 'advanced' },
  { kind: 'rule', id: 'safety', path: 'rules/safety.md', description: 'd' },
  { kind: 'reference', id: 'ref-a', path: 'references/ref-a.md',
    description: 'd' },
  { kind: 'profile', id: 'core', path: 'profiles/core.json', description: 'd' },
  { kind: 'profile', id: 'extra', path: 'profiles/extra.json',
    description: 'd', tier: 'advanced' },
];

function fixtureFiles({ coreSelection, extraSelection } = {}) {
  return {
    'commands/demo.md': '# demo\n',
    'agents/lead.md': '# lead\n',
    'skills/s1/SKILL.md': '# s1\n',
    'skills/s2/SKILL.md': '# s2\n',
    'rules/safety.md': '# safety\n',
    'references/ref-a.md': '# ref\n',
    'profiles/core.json': profileDoc('core', coreSelection ?? {
      profiles: {
        minimal: { profiles: ['core'] },
        core: { profiles: ['core'] },
        full: { tiers: ['core', 'advanced'] },
      },
      capabilities: {
        'capability:demo': { resources: ['skill/s2'] },
      },
    }, { skills: ['s1'], rules: ['safety'] }),
    'profiles/extra.json': profileDoc('extra', extraSelection ?? {
      capabilities: {
        'lang:demo': { profiles: ['extra'] },
      },
    }),
  };
}

test('real catalog: minimal < core < full in entries and context bytes', () => {
  const catalog = loadCatalog({});
  const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
  const core = resolveEccSelection(catalog, { profile: 'core' });
  const full = resolveEccSelection(catalog, { profile: 'full' });
  assert.ok(minimal.counts.total > 0);
  assert.ok(minimal.counts.total < core.counts.total,
    `minimal ${minimal.counts.total} must be smaller than core ${core.counts.total}`);
  assert.ok(core.counts.total < full.counts.total,
    `core ${core.counts.total} must be smaller than full ${full.counts.total}`);
  assert.ok(minimal.bytes > 0);
  assert.ok(minimal.bytes < core.bytes && core.bytes < full.bytes,
    `context bytes must grow: ${minimal.bytes} < ${core.bytes} < ${full.bytes}`);
  assert.equal(full.counts.total, catalog.entries.length,
    'full is exactly the governed catalog');
  for (const s of [minimal, core, full]) {
    for (const e of s.entries) {
      assert.ok(catalog.byKey.has(key(e).toLowerCase()),
        `${key(e)} must come from this catalog, never foreign content`);
    }
  }
});

test('real catalog: default is core and never mounts every skill', () => {
  const catalog = loadCatalog({});
  const dflt = resolveEccSelection(catalog);
  assert.equal(dflt.profile, 'core');
  assert.deepEqual(dflt.capabilities, []);
  const allSkills = catalog.entries.filter((e) => e.kind === 'skill').length;
  assert.ok((dflt.counts.byKind.skill ?? 0) < allSkills,
    'the default subset must not mount every skill');
  const full = resolveEccSelection(catalog, { profile: 'full' });
  assert.equal(full.counts.byKind.skill, allSkills,
    'full is bounded by the governed catalog, never the upstream ECC skill count');
});

test('real catalog: --with capability adds exactly that capability', () => {
  const catalog = loadCatalog({});
  const base = resolveEccSelection(catalog, { profile: 'minimal' });
  const db = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['capability:database'] });
  assert.deepEqual(db.capabilities, ['capability:database']);
  assert.ok(db.counts.total > base.counts.total);
  assert.ok(db.entries.some((e) => key(e) === 'profile/database'));
  assert.ok(!db.entries.some((e) => key(e) === 'profile/rust'),
    'unrequested capabilities never leak in');
  const star = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['capability:*'] });
  assert.deepEqual(star.capabilities, ['capability:database'],
    'capability:* expands only the capability family');
  assert.deepEqual(star.entries.map(key), db.entries.map(key));
  const rust = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['lang:rust'] });
  assert.ok(rust.entries.some((e) => key(e) === 'profile/rust'));
});

test('real catalog: unknown preset/capability/with shape fails closed', () => {
  const catalog = loadCatalog({});
  assert.throws(() => resolveEccSelection(catalog, { profile: 'nope' }),
    (e) => e.code === 'INVALID_ARGS' && /unknown profile preset/.test(e.message));
  assert.throws(() => resolveEccSelection(catalog,
    { with: ['capability:nope'] }),
  (e) => e.code === 'INVALID_ARGS' && /unknown capability/.test(e.message));
  assert.throws(() => resolveEccSelection(catalog, { with: ['capability'] }),
    (e) => e.code === 'INVALID_ARGS');
  assert.throws(() => resolveEccSelection(catalog, { with: ['nope:*'] }),
    (e) => e.code === 'INVALID_ARGS');
  assert.throws(() => resolveEccSelection(catalog,
    { with: 'capability:database' }),
  (e) => e.code === 'INVALID_ARGS');
});

test('real catalog: a minimal project mounts only the declared subset', () => {
  const catalog = loadCatalog({});
  const selection = resolveEccSelection(catalog, { profile: 'minimal' });
  const files = catalogFiles({ catalog, selection });
  const projected = JSON.parse(
    files.find((f) => f.rel === 'catalog.json').content.toString('utf8'));
  assert.equal(projected.entries.length, selection.counts.total);
  assert.equal(files.length, selection.counts.total + 1,
    'every projected file is a selected entry plus catalog.json');
  const dests = new Set(files.map((f) => f.rel));
  for (const e of selection.entries) {
    assert.ok(dests.has(catalogDestRel(e)), `${key(e)} must be mounted`);
  }
  assert.ok(!dests.has('profiles/web.json'),
    'unselected advanced profiles stay out of a minimal mount');
});

test('fixture: preset resolution is dependency-closed', () => {
  const dir = fixture(ENTRIES, fixtureFiles());
  try {
    const catalog = loadCatalog({ installRoot: dir });
    const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
    // core profile + its declared s1/safety + s1's agent dependency.
    assert.deepEqual(minimal.entries.map(key),
      ['agent/lead', 'skill/s1', 'rule/safety', 'profile/core']);
    const full = resolveEccSelection(catalog, { profile: 'full' });
    assert.equal(full.counts.total, ENTRIES.length);
  } finally { cleanup(dir); }
});

test('fixture: --with resolves declared components and wildcards', () => {
  const dir = fixture(ENTRIES, fixtureFiles());
  try {
    const catalog = loadCatalog({ installRoot: dir });
    const cap = resolveEccSelection(catalog, { with: ['capability:demo'] });
    assert.ok(cap.entries.some((e) => key(e) === 'skill/s2'));
    const lang = resolveEccSelection(catalog, { with: ['lang:*'] });
    assert.deepEqual(lang.capabilities, ['lang:demo']);
    assert.ok(lang.entries.some((e) => key(e) === 'profile/extra'));
    assert.throws(() => resolveEccSelection(catalog, { with: ['lang:nope'] }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('fixture: selection references resolve at load, duplicates rejected', () => {
  const missing = fixture(ENTRIES, fixtureFiles({
    coreSelection: { capabilities: { 'capability:x': { resources: ['skill/ghost'] } } },
  }));
  try {
    assert.throws(() => loadCatalog({ installRoot: missing }),
      (e) => e.code === 'CATALOG_MISSING_DEP');
  } finally { cleanup(missing); }
  const dup = fixture(ENTRIES, fixtureFiles({
    coreSelection: { capabilities: { 'capability:x': { resources: ['skill/s1'] } } },
    extraSelection: { capabilities: { 'capability:x': { resources: ['skill/s2'] } } },
  }));
  try {
    assert.throws(() => loadCatalog({ installRoot: dup }),
      (e) => e.code === 'CATALOG_DUPLICATE');
  } finally { cleanup(dup); }
});

test('fixture: malformed selection shapes fail closed', () => {
  const cases = [
    { profiles: { minimal: { tiers: ['beta'] } } },
    { profiles: { minimal: { tiers: [] } } },
    { profiles: { minimal: { tiers: ['core', 'core'] } } },
    { profiles: { minimal: {} } },
    { profiles: { minimal: { unknown: ['core'] } } },
    { capabilities: { 'Capability_X': { resources: ['skill/s1'] } } },
    { capabilities: { 'capability:x': { resources: ['skill'] } } },
    { unknownSection: {} },
  ];
  for (const selection of cases) {
    const dir = fixture(ENTRIES, fixtureFiles({ coreSelection: selection }));
    try {
      assert.throws(() => loadCatalog({ installRoot: dir }),
        (e) => e.code === 'PROFILE_MALFORMED',
        `expected PROFILE_MALFORMED for ${JSON.stringify(selection)}`);
    } finally { cleanup(dir); }
  }
});

test('fixture: projected aliases follow the selection', () => {
  const dir = fixture(ENTRIES, fixtureFiles());
  try {
    const manifestAbs = path.join(dir, 'catalog', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
    manifest.aliases = [
      { kind: 'command', id: 'demo-alias', target: 'demo', mode: 'default', default: true },
    ];
    writeFile(dir, 'catalog/manifest.json', JSON.stringify(manifest, null, 2));
    const catalog = loadCatalog({ installRoot: dir });
    const all = catalogFiles({ catalog });
    assert.equal(JSON.parse(all.find((f) => f.rel === 'catalog.json')
      .content.toString('utf8')).aliases.length, 1);
    const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
    const projected = JSON.parse(catalogFiles({ catalog, selection: minimal })
      .find((f) => f.rel === 'catalog.json').content.toString('utf8'));
    assert.equal(projected.aliases.length, 0,
      'an alias whose target is not mounted is not projected');
    assert.throws(() => catalogFiles({
      catalog, selection: { entries: [{ kind: 'skill', id: 'ghost' }] },
    }), (e) => e.code === 'CATALOG_UNKNOWN_ID',
    'a selection from another catalog fails closed');
  } finally { cleanup(dir); }
});
