// SPDX-License-Identifier: Apache-2.0
// Declarative ECC-compatible profile/capability selection over the catalog:
// preset ordering, context-package size, --with resolution, fail-closed
// unknown names, dependency closure and subset projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  catalogDestRel, catalogFiles, loadCatalog, loadWorkspaceCatalog,
  resolveEccSelection,
} from '../src/core/catalog.mjs';
import { run } from '../src/cli.mjs';
import {
  cleanup, fakeIO, makeCatalogFixture, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const key = (e) => `${e.kind}/${e.id}`;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const CATALOG_MJS = new URL('../src/core/catalog.mjs', import.meta.url).href;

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

// Minimal workspace snapshot: .scopegrain/catalog.json pins one profile body,
// exactly like a real projection (profile bodies are read during load).
function workspaceFixture(selection) {
  const dir = makeTempDir('catalog-selection-ws');
  const conf = path.join(dir, '.scopegrain');
  const body = profileDoc('core', selection);
  writeFile(conf, 'profiles/core.json', body);
  writeJson(conf, 'catalog.json', {
    schemaVersion: 2,
    entries: [{
      kind: 'profile', id: 'core', path: 'profiles/core.json',
      description: 'core profile', sha256: sha(body),
    }],
    aliases: [],
  });
  return { dir, conf, ctx: { projectRoot: dir, configDir: '.scopegrain' } };
}

test('workspace: a selection naming merged local/mounted entries fails closed', () => {
  // Decision (570 P3): selection references resolve against the signed
  // snapshot catalog BEFORE mergeMounted/overlay. The merged layers extend
  // the catalog, never the selection namespace, so a reference to one fails
  // closed at load instead of silently resolving differently per workspace.
  for (const target of ['rule/mine', 'skill/mounted']) {
    const { dir, conf, ctx } = workspaceFixture({
      capabilities: { 'capability:x': { resources: [target] } },
    });
    try {
      if (target === 'rule/mine') {
        writeFile(conf, 'rules/local/mine.md', '# mine\n');
      } else {
        const body = '# mounted\n';
        writeFile(conf, 'bundles/b/skills/mounted/SKILL.md', body);
        writeJson(conf, 'mounted-catalog.json', {
          entries: [{ kind: 'skill', id: 'mounted',
            path: 'bundles/b/skills/mounted/SKILL.md',
            sha256: sha(body), bundle: 'b' }],
        });
      }
      assert.throws(() => loadWorkspaceCatalog(ctx),
        (e) => e.code === 'CATALOG_MISSING_DEP'
          && e.message.includes(`'${target.split('/')[1]}'`),
        `${target} exists only after the merge and must not resolve`);
    } finally { cleanup(dir); }
  }
});

test('workspace: mounted profiles cannot extend the selection namespace', () => {
  const { dir, conf, ctx } = workspaceFixture({
    profiles: { full: { tiers: ['core', 'advanced', 'experimental'] } },
  });
  try {
    const body = profileDoc('extra', {
      profiles: { 'mounted-preset': { profiles: ['extra'] } },
    });
    writeFile(conf, 'bundles/b/profiles/extra.json', body);
    writeJson(conf, 'mounted-catalog.json', {
      entries: [{ kind: 'profile', id: 'extra',
        path: 'bundles/b/profiles/extra.json', sha256: sha(body),
        bundle: 'b', tier: 'advanced' }],
    });
    const cat = loadWorkspaceCatalog(ctx);
    assert.ok(cat.byKey.has('profile/extra'), 'mounted entry is merged');
    assert.equal(cat.selection.profiles.has('mounted-preset'), false,
      'a mounted profile body is never scanned into the selection map');
    assert.throws(() => resolveEccSelection(cat, { profile: 'mounted-preset' }),
      (e) => e.code === 'INVALID_ARGS' && /unknown profile preset/.test(e.message));
    // Tier expansion is catalog-scoped: `full` enumerates merged entries,
    // while the named preset/capability namespace stays snapshot-declared.
    const full = resolveEccSelection(cat, { profile: 'full' });
    assert.ok(full.entries.some((e) => key(e) === 'profile/extra'));
  } finally { cleanup(dir); }
});

test('workspace: the metadata-only fast path drops selection; requireSelection restores it', () => {
  const { dir, ctx } = workspaceFixture({
    profiles: { minimal: { profiles: ['core'] } },
  });
  try {
    loadWorkspaceCatalog(ctx); // full verify + persist the fingerprint
    // Fresh process, exactly like a one-shot CLI invocation.
    const probe = (opts) => {
      const script = `
import { loadWorkspaceCatalog } from ${JSON.stringify(CATALOG_MJS)};
const ctx = { projectRoot: ${JSON.stringify(dir)}, configDir: '.scopegrain' };
const cat = loadWorkspaceCatalog(ctx${opts});
console.log(JSON.stringify({ integrity: cat.integrity,
  presets: [...cat.selection.profiles.keys()] }));`;
      const r = spawnSync(process.execPath,
        ['--input-type=module', '-e', script], { encoding: 'utf8' });
      assert.equal(r.status, 0, `child failed: ${r.stderr}`);
      return JSON.parse(r.stdout.trim().split('\n').at(-1));
    };
    const fast = probe('');
    assert.equal(fast.integrity, 'hash-verified');
    assert.deepEqual(fast.presets, [],
      'the cached fast path is metadata-only: it never claims declarations');
    const verified = probe(', { requireSelection: true }');
    assert.deepEqual(verified.presets, ['minimal']);
  } finally { cleanup(dir); }
});

test('cli: catalog select exposes --profile/--with and fails closed', async () => {
  const io = fakeIO();
  assert.equal(await run(['catalog', 'select', '--profile', 'minimal',
    '--with', 'capability:database'], io), 0);
  const out = JSON.parse(io.out.stdout.at(-1));
  assert.equal(out.source, 'installation');
  assert.equal(out.profile, 'minimal');
  assert.deepEqual(out.capabilities, ['capability:database']);
  assert.ok(out.entries.some((e) => e.kind === 'profile' && e.id === 'database'));
  assert.equal(out.counts.total, out.entries.length);
  assert.ok(out.bytes > 0);
  const dflt = fakeIO();
  assert.equal(await run(['catalog', 'select'], dflt), 0);
  assert.equal(JSON.parse(dflt.out.stdout.at(-1)).profile, 'core');
  const bad = fakeIO();
  assert.equal(await run(['catalog', 'select', '--profile', 'nope'], bad), 2);
  assert.equal(JSON.parse(bad.out.stderr[0]).error.code, 'INVALID_ARGS');
  const badWith = fakeIO();
  assert.equal(await run(['catalog', 'select', '--with', 'a,,b'], badWith), 2);
  assert.equal(JSON.parse(badWith.out.stderr[0]).error.code, 'INVALID_ARGS');
});

// --- 612: selection as a bounded context package -------------------------
// The eager index (the projected catalog.json a mount writes) is the
// injected context cost; resource bodies are on-demand material reported
// separately (the available-vs-injected split of 744). budgetTokens is
// opt-in and bounds only the index.
test('612: package budget is opt-in and preserves the unbudgeted contract', () => {
  const catalog = loadCatalog({});
  const raw = resolveEccSelection(catalog, { profile: 'core' });
  assert.equal(raw.budget, null);
  assert.equal(raw.truncated.entries, false);
  assert.equal(raw.dropped, null);
  assert.deepEqual(raw.warnings, []);
  assert.equal(raw.counts.total, raw.totals.entries);
  assert.equal(raw.bytes, raw.totals.bytes);
  assert.deepEqual(raw.counts.byKind, raw.totals.byKind);
  assert.ok(raw.totals.index.estimatedTokens > 0);
  for (const [kind, s] of Object.entries(raw.summary.byKind)) {
    assert.equal(s.total, raw.totals.byKind[kind]);
    assert.equal(s.kept, raw.counts.byKind[kind]);
  }
  // A budget too large to bind changes nothing.
  const generous = resolveEccSelection(catalog,
    { profile: 'core', budgetTokens: 10_000_000 });
  assert.equal(generous.counts.total, raw.counts.total);
  assert.equal(generous.budget.withinBudget, true);
  assert.equal(generous.truncated.entries, false);
  // Malformed budgets fail closed; a string never coerces.
  for (const bad of [0, -1, 1.5, '16000', null]) {
    assert.throws(() => resolveEccSelection(catalog,
      { profile: 'core', budgetTokens: bad }),
    (e) => e.code === 'INVALID_ARGS',
    `budgetTokens ${JSON.stringify(bad)} must be rejected`);
  }
});

test('612: complete catalog fits minimal/core; full is bounded and declared', () => {
  const catalog = loadCatalog({});
  const minimal = resolveEccSelection(catalog,
    { profile: 'minimal', budgetTokens: 16000 });
  const core = resolveEccSelection(catalog,
    { profile: 'core', budgetTokens: 16000 });
  for (const sel of [minimal, core]) {
    assert.equal(sel.budget.withinBudget, true);
    assert.equal(sel.truncated.entries, false);
    assert.equal(sel.dropped, null);
    assert.deepEqual(sel.warnings, []);
    assert.equal(sel.counts.total, sel.totals.entries);
  }
  assert.ok(minimal.budget.estimatedTokens < core.budget.estimatedTokens);
  assert.equal(core.budget.basis, 'projected-catalog-index');
  assert.equal(core.budget.estimator, 'utf8-bytes/4');

  const full = resolveEccSelection(catalog,
    { profile: 'full', budgetTokens: 16000 });
  assert.equal(full.totals.entries, catalog.entries.length);
  assert.ok(full.counts.total < full.totals.entries);
  assert.equal(full.truncated.entries, true);
  assert.equal(full.budget.withinBudget, true);
  assert.ok(full.budget.estimatedTokens <= 16000);
  assert.equal(full.dropped.entries, full.totals.entries - full.counts.total);
  assert.ok(full.dropped.index.estimatedTokens > 0);
  assert.ok(full.warnings.some((w) => w.includes('budgetTokens=16000')
    && w.includes('available on demand')), 'the drop is declared, not silent');
  // Totals stay untrimmed: the summary still accounts for every entry.
  assert.equal(Object.values(full.summary.byKind)
    .reduce((a, s) => a + s.total, 0), catalog.entries.length);
  assert.equal(full.summary.byTier.core.kept, full.summary.byTier.core.total);
  // Priority preserved: every core-tier entry survives before advanced.
  const kept = new Set(full.entries.map(key));
  for (const e of catalog.entries.filter((x) => x.tier === 'core')) {
    assert.ok(kept.has(key(e)), `core-tier ${key(e)} must outrank advanced`);
  }
  // The minimal package is a subset of what full keeps.
  for (const e of minimal.entries) assert.ok(kept.has(key(e)), key(e));
  // A bounded selection mounts exactly what it kept.
  assert.equal(catalogFiles({ catalog, selection: full }).length,
    full.counts.total + 1);
});

test('612: the budget is monotonic — a tighter budget keeps a subset', () => {
  const catalog = loadCatalog({});
  const tight = resolveEccSelection(catalog,
    { profile: 'full', budgetTokens: 4000 });
  const loose = resolveEccSelection(catalog,
    { profile: 'full', budgetTokens: 16000 });
  assert.ok(tight.counts.total <= loose.counts.total);
  assert.ok(tight.counts.total < tight.totals.entries);
  assert.ok(tight.budget.estimatedTokens <= 4000);
  const looseKeys = new Set(loose.entries.map(key));
  for (const e of tight.entries) {
    assert.ok(looseKeys.has(key(e)),
      `${key(e)} kept under 4000 must stay kept under 16000`);
  }
});

// --- 570: domain/language/capability families and the declared subset ---
// The ECC axes (--profile preset, --with capability:* plus the language and
// domain modules behind it) map onto three declared families over THIS
// catalog: lang:* (rust, python), domain:* (web, database) and
// capability:* (database). A minimal project must mount exactly the subset
// the core profile body declares - never the whole catalog - and the
// context-package size is measured from the projected files, not asserted
// from a hand-written number.
test('570: domain/language/capability families select declared profiles only', () => {
  const catalog = loadCatalog({});
  const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
  const base = new Set(minimal.entries.map(key));

  const web = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['domain:web'] });
  assert.deepEqual(web.capabilities, ['domain:web']);
  assert.ok(web.entries.some((e) => key(e) === 'profile/web'));
  assert.ok(!web.entries.some((e) => key(e) === 'profile/rust'
    || key(e) === 'profile/python' || key(e) === 'profile/database'),
  'domain:web never leaks another domain profile');
  for (const k of base) assert.ok(web.entries.some((e) => key(e) === k), k);

  const domainStar = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['domain:*'] });
  assert.deepEqual(domainStar.capabilities,
    ['domain:database', 'domain:web'],
    'domain:* expands exactly the domain family');
  assert.ok(domainStar.entries.some((e) => key(e) === 'profile/web'));
  assert.ok(domainStar.entries.some((e) => key(e) === 'profile/database'));
  assert.ok(!domainStar.entries.some((e) => key(e) === 'profile/rust'
    || key(e) === 'profile/python'), 'domain:* never leaks a language');

  const langStar = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['lang:*'] });
  assert.deepEqual(langStar.capabilities, ['lang:python', 'lang:rust']);
  assert.ok(!langStar.entries.some((e) => key(e) === 'profile/web'
    || key(e) === 'profile/database'), 'lang:* never leaks a domain');

  const capStar = resolveEccSelection(catalog,
    { profile: 'minimal', with: ['capability:*'] });
  assert.deepEqual(capStar.capabilities, ['capability:database'],
    'capability:* still expands only the capability family');
});

test('570: every non-core profile is reachable through a declared capability', () => {
  const catalog = loadCatalog({});
  const reachable = new Set();
  for (const target of catalog.selection.capabilities.values()) {
    for (const pid of target.profiles ?? []) reachable.add(pid);
  }
  for (const e of catalog.entries) {
    if (e.kind !== 'profile' || e.tier === 'core') continue;
    assert.ok(reachable.has(e.id),
      `profile/${e.id} (${e.tier}) must be selectable via --with`);
  }
});

test('570: minimal mounts exactly the subset declared by the core profile', () => {
  const catalog = loadCatalog({});
  const byKeyMap = new Map(catalog.entries.map((e) => [key(e), e]));
  const bodyOf = (entry) => JSON.parse(fs.readFileSync(
    path.join(catalog.installRoot, entry.path), 'utf8'));
  const depKind = { agents: 'agent', skills: 'skill', rules: 'rule',
    references: 'reference', prompts: 'prompt', mcps: 'mcp' };
  // Independent closure: seed from the core profile body, then walk the
  // manifest dependency keys (and nested profile bodies) to a fixpoint.
  const expected = new Set(['profile/core']);
  const queue = ['profile/core'];
  while (queue.length > 0) {
    const entry = byKeyMap.get(queue.pop());
    assert.ok(entry, 'declared reference must exist in the catalog');
    const deps = [];
    for (const [dk, kind] of Object.entries(depKind)) {
      for (const dep of entry[dk] ?? []) deps.push(`${kind}/${dep}`);
    }
    if (entry.kind === 'profile') {
      const body = bodyOf(entry);
      for (const dk of ['skills', 'rules', 'references', 'mcps']) {
        for (const dep of body[dk] ?? []) deps.push(`${depKind[dk]}/${dep}`);
      }
    }
    for (const dk of deps) {
      if (!expected.has(dk)) { expected.add(dk); queue.push(dk); }
    }
  }
  const minimal = resolveEccSelection(catalog, { profile: 'minimal' });
  assert.deepEqual(minimal.entries.map(key).sort(), [...expected].sort(),
    'the minimal subset is exactly the declared core-profile closure');
  assert.ok(minimal.entries.every((e) => e.tier === 'core'),
    'no advanced/experimental entry rides along in a minimal project');
  assert.deepEqual(minimal.entries.filter((e) => e.kind === 'profile')
    .map((e) => e.id), ['core']);
});

test('570: context-package size per profile is measured from projected files', () => {
  const catalog = loadCatalog({});
  const measured = {};
  for (const profile of ['minimal', 'core', 'full']) {
    const sel = resolveEccSelection(catalog, { profile });
    const files = catalogFiles({ catalog, selection: sel });
    assert.equal(files.length, sel.counts.total + 1,
      `${profile}: one projected file per entry plus catalog.json`);
    const index = files.find((f) => f.rel === 'catalog.json');
    assert.ok(index, `${profile}: catalog.json is projected`);
    // Same deterministic estimator as every packet: utf8 bytes / 4.
    const estTok = Math.ceil(Buffer.byteLength(
      index.content.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') / 4);
    assert.equal(estTok, sel.totals.index.estimatedTokens,
      `${profile}: declared index size must equal the measured projection`);
    const bodyBytes = files.filter((f) => f.rel !== 'catalog.json')
      .reduce((a, f) => a + f.content.length, 0);
    assert.equal(bodyBytes, sel.bytes,
      `${profile}: declared body bytes must equal the measured files`);
    measured[profile] = { estTok, bodyBytes, total: sel.counts.total };
  }
  assert.ok(measured.minimal.estTok < measured.core.estTok
    && measured.core.estTok < measured.full.estTok,
    'eager index grows minimal < core < full');
  assert.ok(measured.minimal.bodyBytes < measured.core.bodyBytes
    && measured.core.bodyBytes < measured.full.bodyBytes,
    'body bytes grow minimal < core < full');
  assert.equal(measured.full.total, catalog.entries.length,
    'full is exactly the governed catalog, bounded by it');
});

test('570: a minimal mount projects no advanced-tier file', () => {
  const catalog = loadCatalog({});
  const sel = resolveEccSelection(catalog, { profile: 'minimal' });
  const rels = new Set(catalogFiles({ catalog, selection: sel })
    .map((f) => f.rel));
  for (const e of catalog.entries) {
    if (e.tier === 'advanced' || e.tier === 'experimental') {
      assert.ok(!rels.has(catalogDestRel(e)),
        `${key(e)} (${e.tier}) must not be mounted by a minimal project`);
    }
  }
});
