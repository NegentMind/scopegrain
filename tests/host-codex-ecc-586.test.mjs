// SPDX-License-Identifier: Apache-2.0
// Codex ECC marketplace plugin (task 586): governed ECC content projects
// onto Codex through the native marketplace plugin (manifest + local
// marketplace index), with an explicit hook-trust boundary (606: Codex
// stays declarative, no hook wired), a read-only managed-cache check, a
// compatibility-only legacy sync declaration and an ownership-bound
// uninstall that never touches shared, diverged, foreign, host-cache or
// conversation files. Fixtures are disposable project trees; every home
// root (HOME/USERPROFILE/SCOPEGRAIN_HOME) points at a disposable
// directory so a leaked global write fails the test. Tier stays
// experimental: no real Codex session validated this projection.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODEX_CACHE_POLICY, CODEX_CONFIGURE_FLOW, CODEX_HOOK_TRUST,
  CODEX_LEGACY_SYNC, CODEX_MARKETPLACE_DESTINATION,
  CODEX_MARKETPLACE_PLUGIN_PATH, CODEX_PLUGIN_DESTINATIONS,
  CODEX_PLUGIN_MANIFEST_DESTINATION, CODEX_SUPPORT, checkCodexPluginCache,
  renderCodexPlugin, uninstallCodexPlugin,
} from '../src/hosts/codex.mjs';
import * as adaptersCodex from '../src/adapters/codex.mjs';
import {
  effectiveSupportTier, renderNativeAdapters,
} from '../src/hosts/native.mjs';
import { HOST_HOME_ROOTS, renderHostHome } from '../src/hosts/home.mjs';
import { runtimeHookSurface } from '../src/core/hooks-policy.mjs';
import {
  applyActivation, prepareActivation,
} from '../src/hosts/activation.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, makeTempDir, trySymlink, withEnv,
  writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

// ECC content mounted through the converter's fixed bundle id. Inert
// markdown only; mounted entries carry the verified sha256 the workspace
// catalog re-checks on load.
const ECC_FILES = [
  { kind: 'agent', id: 'ecc-a11y-architect', rel: 'agents/a11y-architect.md',
    description: 'ECC a11y architect', content: '# a11y architect\n' },
  { kind: 'skill', id: 'ecc-article-writing',
    rel: 'skills/article-writing/SKILL.md',
    description: 'ECC article writing', content: '# article writing\n' },
];

function mountEccBundle(dir) {
  const entries = ECC_FILES.map((f) => {
    writeFile(dir, `.scopegrain/bundles/ecc-integration/${f.rel}`, f.content);
    return {
      kind: f.kind, id: f.id,
      path: `bundles/ecc-integration/${f.rel}`,
      description: f.description, sha256: sha256(f.content),
      bundle: 'ecc-integration',
    };
  });
  writeJson(dir, '.scopegrain/mounted-catalog.json', { entries });
}

function fixture({ withEcc = true } = {}) {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx(
    { ...DEFAULT_ANSWERS, hosts: ['codex'] });
  if (withEcc) mountEccBundle(dir);
  return { dir, ctx, installRoot };
}

function render(ctx, installRoot) {
  const configDir = ctx.configDir ?? '.scopegrain';
  const catalog = loadWorkspaceCatalog({ ...ctx, configDir });
  return renderNativeAdapters(ctx.config, {
    configRel: CFG, projectRoot: ctx.projectRoot, installRoot, catalog,
  });
}

const PLUGIN_BASE = '.scopegrain/integrations/native/codex';

test('586 ECC mounted: marketplace plugin fragments project with ownership pins', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    const rels = files.map((f) => f.rel);
    const manifestRel = `${PLUGIN_BASE}/${CODEX_PLUGIN_MANIFEST_DESTINATION}`;
    const marketplaceRel = `${PLUGIN_BASE}/${CODEX_MARKETPLACE_DESTINATION}`;
    assert.ok(rels.includes(manifestRel), 'plugin manifest fragment');
    assert.ok(rels.includes(marketplaceRel), 'marketplace index fragment');
    assert.ok(rels.includes(`${PLUGIN_BASE}/codex-ownership.json`));
    assert.ok(rels.includes(`${PLUGIN_BASE}/instructions.md`));
    // Generic ECC projection still flows (namespaced agent/skill).
    assert.ok(rels.some((r) => r.includes(
      `.codex/agents/scopegrain-ecc-a11y-architect.toml`)));
    assert.ok(rels.some((r) => r.includes(
      `.agents/skills/scopegrain-ecc-article-writing/SKILL.md`)));

    const manifest = JSON.parse(files.find((f) => f.rel === manifestRel)
      .content.toString('utf8'));
    assert.equal(manifest.name, 'scopegrain');
    assert.match(manifest.version, /^\d+\.\d+\.\d+/);
    // No executable surface is declared: no hooks, skills or MCP wiring.
    assert.ok(!('hooks' in manifest));
    assert.ok(!('mcpServers' in manifest));
    assert.ok(!('skills' in manifest));

    const marketplace = JSON.parse(files.find((f) => f.rel === marketplaceRel)
      .content.toString('utf8'));
    assert.equal(marketplace.plugins.length, 1);
    assert.equal(marketplace.plugins[0].name, 'scopegrain');
    assert.deepEqual(marketplace.plugins[0].source, {
      source: 'local', path: CODEX_MARKETPLACE_PLUGIN_PATH,
    });
    assert.ok(!JSON.stringify(marketplace).includes('https://'),
      'the marketplace entry is local-only, no remote registry');

    // Ownership manifest pins both whole files by sha256 and classifies
    // the legacy project config as shared (never plugin-removable).
    const ownership = JSON.parse(files.find((f) =>
      f.rel === `${PLUGIN_BASE}/codex-ownership.json`)
      .content.toString('utf8'));
    assert.equal(ownership.format, 'codex-ownership.v1');
    assert.deepEqual(ownership.files.map((f) => f.destination),
      [...CODEX_PLUGIN_DESTINATIONS]);
    for (const row of ownership.files) {
      assert.equal(row.ownership, 'whole');
      const src = files.find((f) => f.rel.endsWith(`/${row.destination}`));
      assert.equal(row.sha256, sha256(src.content.toString('utf8')));
    }
    assert.deepEqual(ownership.files.map((f) => f.destination),
      ownership.files.map((f) => f.destination));
    assert.equal(ownership.sharedLegacy[0].destination, '.codex/config.toml');
    assert.equal(ownership.sharedLegacy[0].ownership, 'shared');
    assert.equal(ownership.hookTrust.scopegrainHooksInstalled, false);
    assert.equal(ownership.legacySync.mode, 'compatibility-only');

    // Activation entries: plugin files apply create-only; the rest manual.
    const byDest = new Map(activationPlan.entries
      .filter((e) => e.host === 'codex').map((e) => [e.destination, e]));
    assert.equal(byDest.get(CODEX_PLUGIN_MANIFEST_DESTINATION).kind,
      'plugin-manifest');
    assert.equal(byDest.get(CODEX_PLUGIN_MANIFEST_DESTINATION)
      .activationMode, 'apply');
    assert.equal(byDest.get(CODEX_MARKETPLACE_DESTINATION).kind, 'marketplace');
    assert.equal(byDest.get(CODEX_MARKETPLACE_DESTINATION).activationMode,
      'apply');

    // Honest tier: experimental everywhere, never supported (586).
    assert.equal(CODEX_SUPPORT.tier, 'experimental');
    assert.equal(effectiveSupportTier('codex'), 'experimental');
    assert.ok(activationPlan.entries
      .filter((e) => e.host === 'codex')
      .every((e) => e.supportTier === 'experimental'));
    for (const rel of [manifestRel, marketplaceRel]) {
      assert.ok(!files.find((f) => f.rel === rel).content.toString('utf8')
        .includes('yolo'), 'no yolo surface is ever projected');
    }
  } finally { cleanup(dir); }
});

test('586 declarations: hook trust explicit, legacy sync compat-only, configure flow is host-activate', () => {
  const surface = runtimeHookSurface('codex');
  assert.equal(surface.tier, 'experimental');
  assert.equal(surface.preToolUse.edit.wired, false);
  assert.match(surface.preToolUse.edit.reason, /never calls task gate/);
  assert.match(surface.delegation, /not consulted and decides nothing/);

  assert.equal(CODEX_HOOK_TRUST.scopegrainHooksInstalled, false);
  assert.equal(CODEX_HOOK_TRUST.eccHooksImported, false);
  assert.deepEqual([...CODEX_HOOK_TRUST.hookKeysInManifest], []);
  assert.equal(CODEX_HOOK_TRUST.hostTrust, 'owner-manual-only');
  assert.equal(CODEX_HOOK_TRUST.trustedHashWrittenByScopegrain, false);
  assert.equal(CODEX_HOOK_TRUST.userConfigWritten, false);
  assert.match(CODEX_HOOK_TRUST.gateDelegation, /task gate.*not consulted/);

  assert.equal(CODEX_LEGACY_SYNC.mode, 'compatibility-only');
  assert.equal(CODEX_LEGACY_SYNC.wholesaleSyncImplemented, false);
  assert.ok(CODEX_LEGACY_SYNC.neverCopied.some((n) => n.includes('yolo')));

  assert.equal(CODEX_CONFIGURE_FLOW.equivalent,
    'host activate --host codex --apply');
  assert.equal(CODEX_CONFIGURE_FLOW.harnessRunsCodexCli, false);
  assert.equal(CODEX_CONFIGURE_FLOW.harnessWritesUserConfig, false);
  assert.equal(CODEX_CONFIGURE_FLOW.harnessWritesCodexHome, false);

  assert.match(CODEX_CACHE_POLICY.hostPluginCache, /never read, written/);
  assert.equal(CODEX_CACHE_POLICY.conversations, 'never touched');

  // The rendered instructions carry every boundary literally.
  const rendered = renderCodexPlugin(
    { configPath: CFG }, { installRoot: REPO_ROOT });
  const instr = rendered.files.find((f) => f.rel.endsWith('instructions.md'))
    .content;
  for (const needle of [
    'experimental',
    'never writes',
    renderHostHome(`${HOST_HOME_ROOTS.codex}/config.toml`),
    'trusted hash',
    'compatibility only',
    'yolo',
    'CODEX_HOME',
    'checkCodexPluginCache',
    'uninstallCodexPlugin',
    'host activate --host codex --apply',
  ]) {
    assert.ok(instr.includes(needle), `instructions must declare: ${needle}`);
  }
  assert.equal(rendered.supportTier, 'experimental');
  assert.equal(adaptersCodex.renderCodexPlugin, renderCodexPlugin);
  assert.equal(adaptersCodex.CODEX_SUPPORT, CODEX_SUPPORT);
});

test('586 bare Codex project (no ECC) keeps the pre-586 projection', () => {
  const { dir, ctx, installRoot } = fixture({ withEcc: false });
  try {
    const { files, activationPlan } = render(ctx, installRoot);
    assert.ok(!files.some((f) => f.rel.includes('.codex-plugin')
      || f.rel.includes('marketplace') || f.rel.includes('codex-ownership')));
    assert.ok(!activationPlan.entries.some((e) =>
      e.kind === 'plugin-manifest' || e.kind === 'marketplace'
      || e.kind === 'ownership-manifest'));
  } finally { cleanup(dir); }
});

test('586 activation is create-only/idempotent, home untouched, divergent user marketplace conflicts', () => {
  const { dir, ctx, installRoot } = fixture();
  const home = makeTempDir('fake-home-586');
  const sgHome = makeTempDir('fake-sg-home-586');
  try {
    const restore = withEnv({
      HOME: home, USERPROFILE: home, SCOPEGRAIN_HOME: sgHome,
    });
    let first; let second;
    try {
      first = applyActivation(ctx, { host: 'codex', installRoot });
      second = applyActivation(ctx, { host: 'codex', installRoot });
    } finally { restore(); }
    assert.ok(first.applied > 0);
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));
    assert.ok(exists(dir, CODEX_PLUGIN_MANIFEST_DESTINATION));
    assert.ok(exists(dir, CODEX_MARKETPLACE_DESTINATION));
    assert.ok(exists(dir, '.codex/config.toml'),
      'legacy 537 synthesis still applies alongside the plugin');
    assert.ok(JSON.parse(fs.readFileSync(path.join(
      dir, ...CODEX_PLUGIN_MANIFEST_DESTINATION.split('/')), 'utf8')));
    assert.ok(!exists(dir, '.codex-plugin/plugin.json'.replace(
      'plugin.json', 'hooks.json')), 'no hook file is ever created');
    assert.deepEqual(fs.readdirSync(home), []);
    assert.deepEqual(fs.readdirSync(sgHome), []);
  } finally {
    cleanup(dir); cleanup(home); cleanup(sgHome);
  }

  // A divergent user marketplace index is a CONFLICT: whole apply blocks
  // and the user bytes survive byte-identical.
  const second2 = fixture();
  try {
    const userMarket = JSON.stringify({
      name: 'mine', plugins: [{ name: 'other-tool' }],
    }, null, 2) + '\n';
    writeFile(second2.dir, CODEX_MARKETPLACE_DESTINATION, userMarket);
    const preview = prepareActivation(second2.ctx,
      { host: 'codex', installRoot: second2.installRoot });
    assert.equal(preview.files.find((f) =>
      f.rel === CODEX_MARKETPLACE_DESTINATION)?.action, 'conflict');
    assert.throws(
      () => applyActivation(second2.ctx,
        { host: 'codex', installRoot: second2.installRoot }),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(fs.readFileSync(path.join(
      second2.dir, ...CODEX_MARKETPLACE_DESTINATION.split('/')), 'utf8'),
      userMarket);
    assert.ok(!exists(second2.dir, CODEX_PLUGIN_MANIFEST_DESTINATION),
      'the blocked apply wrote nothing, plugin manifest included');
  } finally { cleanup(second2.dir); }
});

test('586 cache check: verified, diverged, missing, foreign listed; outside-project refused unread', () => {
  const { dir, ctx, installRoot } = fixture();
  const outside = makeTempDir('codex-cache-outside-586');
  try {
    applyActivation(ctx, { host: 'codex', installRoot });
    // Managed cache fixture INSIDE the project: verbatim copies of the
    // two owned destinations under a declared managed root.
    const cacheRel = '.scopegrain/codex-managed-cache';
    for (const dest of CODEX_PLUGIN_DESTINATIONS) {
      const bytes = fs.readFileSync(path.join(dir, ...dest.split('/')));
      writeFile(dir, `${cacheRel}/${dest}`, bytes);
    }
    let report = checkCodexPluginCache(ctx,
      { cacheRoot: cacheRel, installRoot });
    assert.equal(report.ok, true);
    assert.equal(report.status, 'verified');
    assert.equal(report.counts.verified, 2);
    assert.equal(report.hostCacheTouched, false);
    assert.equal(report.conversationsTouched, false);
    assert.equal(report.writes, 'none');

    // Absolute path inside the project resolves to the same verdict.
    const absReport = checkCodexPluginCache(ctx,
      { cacheRoot: path.join(dir, ...cacheRel.split('/')), installRoot });
    assert.equal(absReport.ok, true);
    assert.equal(absReport.cacheRootRel,
      cacheRel);

    // Tamper one managed copy: diverged, pinned hash reported, bytes kept.
    const manifestAbs = path.join(
      dir, ...`${cacheRel}/${CODEX_PLUGIN_MANIFEST_DESTINATION}`.split('/'));
    const tampered = fs.readFileSync(manifestAbs, 'utf8') + '{"tampered":true}\n';
    fs.writeFileSync(manifestAbs, tampered);
    report = checkCodexPluginCache(ctx, { cacheRoot: cacheRel, installRoot });
    assert.equal(report.ok, false);
    assert.equal(report.entries.find((e) =>
      e.destination === CODEX_PLUGIN_MANIFEST_DESTINATION).status, 'diverged');
    assert.equal(fs.readFileSync(manifestAbs, 'utf8'), tampered,
      'verification never rewrites a diverged cache file');

    // Foreign file in the managed cache: listed, untouched, cache kept.
    writeFile(dir, `${cacheRel}/other-tool/plugin.json`, '{"other":true}\n');
    report = checkCodexPluginCache(ctx, { cacheRoot: cacheRel, installRoot });
    assert.ok(report.foreign.some((f) => f.rel === 'other-tool/plugin.json'));
    assert.ok(exists(dir, `${cacheRel}/other-tool/plugin.json`));

    // Missing managed cache: both entries missing, still read-only.
    report = checkCodexPluginCache(ctx,
      { cacheRoot: '.scopegrain/codex-cache-absent', installRoot });
    assert.equal(report.ok, false);
    assert.equal(report.counts.missing, 2);

    // Outside the project: refused WITHOUT reading the foreign directory.
    writeFile(outside, 'sentinel.txt', 'host cache - do not touch\n');
    const refused = checkCodexPluginCache(ctx,
      { cacheRoot: outside, installRoot });
    assert.equal(refused.ok, false);
    assert.equal(refused.status, 'outside-project');
    assert.equal(refused.hostCacheTouched, false);
    assert.equal(fs.readFileSync(path.join(outside, 'sentinel.txt'), 'utf8'),
      'host cache - do not touch\n');
  } finally { cleanup(dir); cleanup(outside); }
});

test('586 uninstall: dry-run removes nothing; apply removes only sha-verified whole files', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    applyActivation(ctx, { host: 'codex', installRoot });
    // Foreign neighbours that must survive: another tool file inside the
    // plugin dir, a conversation-shaped sentinel, and the shared legacy
    // project config synthesized by activation.
    writeFile(dir, '.codex-plugin/foreign-tool.txt', 'foreign\n');
    writeFile(dir, '.codex/sessions/conversation-sentinel.jsonl', 'conv\n');
    const legacyBefore = fs.readFileSync(
      path.join(dir, '.codex', 'config.toml'), 'utf8');
    // Owner edits the marketplace index after activation: diverged files
    // are never removed by the uninstall.
    const marketAbs = path.join(
      dir, ...CODEX_MARKETPLACE_DESTINATION.split('/'));
    const edited = fs.readFileSync(marketAbs, 'utf8') + '\n';
    fs.writeFileSync(marketAbs, edited);

    const dry = uninstallCodexPlugin(ctx, { installRoot });
    assert.equal(dry.mode, 'dry-run');
    assert.deepEqual(dry.removed, []);
    assert.deepEqual(dry.removable, [CODEX_PLUGIN_MANIFEST_DESTINATION]);
    assert.ok(exists(dir, CODEX_PLUGIN_MANIFEST_DESTINATION));

    const applied = uninstallCodexPlugin(ctx, { installRoot, apply: true });
    assert.equal(applied.mode, 'applied');
    assert.deepEqual(applied.removed, [CODEX_PLUGIN_MANIFEST_DESTINATION]);
    assert.ok(!exists(dir, CODEX_PLUGIN_MANIFEST_DESTINATION));
    // Diverged marketplace, foreign file, shared legacy config and the
    // conversation sentinel all survive byte-identical.
    assert.equal(fs.readFileSync(marketAbs, 'utf8'), edited);
    assert.equal(fs.readFileSync(path.join(
      dir, '.codex-plugin', 'foreign-tool.txt'), 'utf8'), 'foreign\n');
    assert.equal(fs.readFileSync(path.join(
      dir, '.codex', 'config.toml'), 'utf8'), legacyBefore);
    assert.equal(fs.readFileSync(path.join(dir, '.codex', 'sessions',
      'conversation-sentinel.jsonl'), 'utf8'), 'conv\n');
    assert.ok(applied.skipped.some((s) => s.rel === CODEX_MARKETPLACE_DESTINATION
      && /diverged/.test(s.reason)));
    assert.ok(applied.skipped.some((s) => s.rel === '.codex/config.toml'
      && /shared legacy/.test(s.reason)));
    assert.ok(applied.foreign.some((f) =>
      f.rel === '.codex-plugin/foreign-tool.txt'));
    assert.ok(!applied.prunedDirs.includes('.codex-plugin'),
      'a directory holding foreign files is never pruned');
    assert.equal(applied.hostCacheTouched, false);
    assert.equal(applied.conversationsTouched, false);
  } finally { cleanup(dir); }
});

test('586 uninstall clean apply prunes emptied plugin dirs only', () => {
  const { dir, ctx, installRoot } = fixture();
  try {
    applyActivation(ctx, { host: 'codex', installRoot });
    const applied = uninstallCodexPlugin(ctx, { installRoot, apply: true });
    assert.deepEqual([...applied.removed].sort(),
      [...CODEX_PLUGIN_DESTINATIONS].sort());
    assert.ok(!exists(dir, CODEX_PLUGIN_MANIFEST_DESTINATION));
    assert.ok(!exists(dir, CODEX_MARKETPLACE_DESTINATION));
    assert.ok(applied.prunedDirs.includes('.codex-plugin'));
    assert.ok(applied.prunedDirs.includes('.agents/plugins'));
    // The shared legacy config and generic projection are not the
    // plugin uninstall's business and remain.
    assert.ok(exists(dir, '.codex/config.toml'));
    assert.ok(exists(dir, '.codex/agents/scopegrain-ecc-a11y-architect.toml'));
  } finally { cleanup(dir); }
});

test('586 direct renderer: deterministic, typed refusals, adapter re-export', () => {
  const dir = makeTempDir('codex-direct-586');
  try {
    const ctx = { projectRoot: dir, configPath: CFG };
    const a = renderCodexPlugin(ctx, { installRoot: REPO_ROOT });
    const b = renderCodexPlugin(ctx, { installRoot: REPO_ROOT });
    assert.deepEqual(a.files, b.files, 'same inputs render identical bytes');
    assert.equal(a.ownership.format, 'codex-ownership.v1');
    assert.throws(
      () => renderCodexPlugin(ctx, { installRoot: REPO_ROOT, version: 'x' }),
      (e) => e.code === 'INVALID_ADAPTER_INPUT');
    assert.throws(
      () => renderCodexPlugin(
        { projectRoot: 'relative', configPath: CFG },
        { installRoot: REPO_ROOT }),
      (e) => e.code === 'INVALID_ADAPTER_INPUT');
    assert.throws(
      () => checkCodexPluginCache(ctx, { installRoot: REPO_ROOT }),
      (e) => e.code === 'INVALID_ADAPTER_INPUT');
    assert.throws(
      () => uninstallCodexPlugin(ctx, { installRoot: REPO_ROOT, apply: 'yes' }),
      (e) => e.code === 'INVALID_ARGS');
    assert.equal(adaptersCodex.uninstallCodexPlugin, uninstallCodexPlugin);
    assert.equal(adaptersCodex.checkCodexPluginCache, checkCodexPluginCache);
  } finally { cleanup(dir); }
});

// ---- 586 F1: cache verification must never read through a junction ----
// A planted intermediate junction inside a declared cache root must be
// classified link-or-non-file WITHOUT opening, reading or hashing the
// file it points at outside the root; an absolute cacheRoot whose own
// path crosses a junction must be refused unread. The sentinel carries
// plugin-shaped bytes plus a unique marker: proof of non-reading is
// that neither the marker nor the sentinel sha256 appears anywhere in
// the serialized report (a pre-fix traversal would have hashed it into
// actualSha256).
const F1_MARKER = 'SG586F1-SENTINEL-DO-NOT-READ-7c4d9a21e6';

function seedManagedCache(dir, cacheRel) {
  for (const dest of CODEX_PLUGIN_DESTINATIONS) {
    const bytes = fs.readFileSync(path.join(dir, ...dest.split('/')));
    writeFile(dir, `${cacheRel}/${dest}`, bytes);
  }
}

function makeJunction(target, linkAbs) {
  assert.equal(trySymlink(target, linkAbs, 'junction'), true,
    'junction creation must succeed for the F1 fixtures '
      + '(fs.symlinkSync with type junction needs no privilege)');
}

function assertSentinelNeverRead(report, sentinelBytes) {
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes(F1_MARKER),
    'sentinel marker must never appear in the report');
  assert.ok(!serialized.includes(sha256(sentinelBytes)),
    'sentinel bytes must never be hashed into the report');
}

function removeJunctionQuietly(linkAbs) {
  try { fs.unlinkSync(linkAbs); } catch { /* already gone */ }
}

test('586 F1 cache check: intermediate junction in declared root is link-or-non-file, sentinel never read (relative and absolute cacheRoot)', () => {
  for (const absolute of [false, true]) {
    const { dir, ctx, installRoot } = fixture();
    const outside = makeTempDir('codex-cache-sentinel-586f1');
    const cacheRel = '.scopegrain/codex-managed-cache';
    const linkAbs = path.join(dir, ...`${cacheRel}/.codex-plugin`.split('/'));
    try {
      applyActivation(ctx, { host: 'codex', installRoot });
      seedManagedCache(dir, cacheRel);
      // Positive control on the very same clean fixture shape: both
      // spellings of the root verify before the junction is planted.
      const cleanRoot = absolute
        ? path.join(dir, ...cacheRel.split('/')) : cacheRel;
      const clean = checkCodexPluginCache(ctx,
        { cacheRoot: cleanRoot, installRoot });
      assert.equal(clean.ok, true,
        `clean control must verify (absolute=${absolute})`);
      assert.equal(clean.counts.verified, 2);

      // External sentinel with plugin-shaped bytes + unique marker,
      // reached only through <cache>/.codex-plugin -> outside junction.
      const realManifest = fs.readFileSync(path.join(
        dir, ...CODEX_PLUGIN_MANIFEST_DESTINATION.split('/')));
      const sentinelBytes = Buffer.concat([
        realManifest, Buffer.from(`\n// ${F1_MARKER}\n`),
      ]);
      writeFile(outside, '.codex-plugin/plugin.json', sentinelBytes);
      fs.rmSync(path.join(
        dir, ...`${cacheRel}/${CODEX_PLUGIN_MANIFEST_DESTINATION}`.split('/')),
      { recursive: true, force: true });
      fs.rmdirSync(path.join(dir, ...`${cacheRel}/.codex-plugin`.split('/')));
      makeJunction(path.join(outside, '.codex-plugin'), linkAbs);

      const report = checkCodexPluginCache(ctx,
        { cacheRoot: cleanRoot, installRoot });
      assert.equal(report.ok, false);
      assert.equal(report.writes, 'none');
      assert.equal(report.hostCacheTouched, false);
      assert.equal(report.conversationsTouched, false);
      const entry = report.entries.find((e) =>
        e.destination === CODEX_PLUGIN_MANIFEST_DESTINATION);
      assert.equal(entry.status, 'link-or-non-file',
        `junction traversal must classify link-or-non-file (absolute=${absolute})`);
      assert.equal(entry.actualSha256, null,
        'no hash may be taken from behind the junction');
      assert.equal(entry.bytes, null);
      assert.equal(report.counts.linkOrNonFile, 1);
      assert.equal(report.counts.verified, 1,
        'the untouched clean marketplace copy still verifies');
      assertSentinelNeverRead(report, sentinelBytes);
      // Foreign enumeration lists the link itself and never follows it.
      assert.ok(report.foreign.some((f) => f.rel === '.codex-plugin'),
        'the junction is enumerated as a foreign link, not walked');
      assertSentinelNeverRead(report, sentinelBytes);
    } finally {
      removeJunctionQuietly(linkAbs);
      cleanup(dir); cleanup(outside);
    }
  }
});

test('586 F1 cache check: absolute cacheRoot whose own path crosses a junction is refused unread', () => {
  const { dir, ctx, installRoot } = fixture();
  const outside = makeTempDir('codex-cache-root-junction-586f1');
  const linkAbs = path.join(dir, 'codex-link');
  try {
    applyActivation(ctx, { host: 'codex', installRoot });
    // A fully plugin-shaped cache living entirely OUTSIDE the project,
    // reachable (lexically inside) only through a junction segment in
    // the declared absolute cacheRoot path itself.
    const sentinelBytesList = [];
    for (const dest of CODEX_PLUGIN_DESTINATIONS) {
      const bytes = fs.readFileSync(path.join(dir, ...dest.split('/')));
      const withMarker = dest === CODEX_PLUGIN_MANIFEST_DESTINATION
        ? Buffer.concat([bytes, Buffer.from(`\n// ${F1_MARKER}\n`)])
        : bytes;
      sentinelBytesList.push(withMarker);
      writeFile(outside, `cache/${dest}`, withMarker);
    }
    makeJunction(outside, linkAbs);
    const cacheRootAbs = path.join(linkAbs, 'cache');
    const report = checkCodexPluginCache(ctx,
      { cacheRoot: cacheRootAbs, installRoot });
    assert.equal(report.ok, false);
    assert.equal(report.status, 'outside-project',
      'a root crossing a junction is refused like an outside root');
    assert.deepEqual(report.entries, []);
    assert.equal(report.counts.expected, 0);
    assert.equal(report.hostCacheTouched, false);
    assert.equal(report.conversationsTouched, false);
    assert.equal(report.writes, 'none');
    for (const bytes of sentinelBytesList) {
      assertSentinelNeverRead(report, bytes);
    }
  } finally {
    removeJunctionQuietly(linkAbs);
    cleanup(dir); cleanup(outside);
  }
});

test('586 N1 generated wording: marketplace install step is owned by this fragment, not attributed to docs/native-hosts.md', () => {
  const rendered = renderCodexPlugin(
    { configPath: CFG }, { installRoot: REPO_ROOT });
  const instr = rendered.files.find((f) => f.rel.endsWith('instructions.md'))
    .content.replace(/\s+/g, ' ');
  assert.ok(instr.includes('described in this fragment'),
    'instructions name this fragment as the source of the manual step');
  assert.ok(instr.includes('does not cover the marketplace install'),
    'instructions must not claim the docs Codex section covers it');
  assert.ok(!instr.includes('see docs/native-hosts.md, Codex'),
    'the old false pointer to the docs Codex section is gone');
  const flow = CODEX_CONFIGURE_FLOW.ownerSteps.join('\n');
  assert.ok(flow.includes('described in this fragment'));
  assert.ok(flow.includes('does not cover the marketplace install'));
  assert.ok(!flow.includes('(documented in docs/native-hosts.md, Codex section)'),
    'the configure flow must not attribute the step to the docs section');
});
