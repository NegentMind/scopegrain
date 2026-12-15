// SPDX-License-Identifier: Apache-2.0
// ECC pack mounting in the workspace catalog (task 569): packs cut by
// the 568 packer install and mount/unmount through the governed
// distribution layers with the source pin recorded in install
// provenance, the mounted layer and the dist journal; duplicate ids
// fail closed (CATALOG_DUPLICATE) with deterministic precedence;
// doctor audits the mounted layer against the journal without ever
// upgrading a host tier. Includes the 616-R1 closure: mountBundle
// re-hashes AND re-screens every installed file (mains and supports)
// before persisting anything. Synthetic ECC-shaped trees only; the
// real converter/packer/install/mount path runs end to end.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  installBundle, loadCatalogStack, loadMounted, mountBundle,
  packEccSnapshot, readDistJournal, unmountBundle,
} from '../src/core/distribution.mjs';
import { getResource, loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const PIN_A = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';
const PIN_B = '0123456789abcdef0123456789abcdef01234567';
const dirs = [];
test.after(() => { for (const d of dirs) cleanup(d); });

const shaOf = (content) => crypto
  .createHash('sha256').update(content).digest('hex');
const agentMd = (name) =>
  `---\nname: ${name}\ndescription: Agent ${name}.\n---\n\n# ${name}\n\nBody.\n`;
const skillMd = (name, body = '') =>
  `---\nname: ${name}\ndescription: Skill ${name}.\n---\n\n# ${name}\n\n${body}\n`;
const commandMd = () =>
  '---\ndescription: A command.\n---\n\n# Command\n\nRun it.\n';

function eccTree(files) {
  const dir = makeTempDir('eccmount');
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    writeFile(dir, rel, content);
  }
  return dir;
}

// Cross-kind bare id `beta` exists as agent, command AND skill: the
// 32-pair shape declared for real ECC packs in miniature.
function baseTree() {
  return eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'agents/beta.md': agentMd('beta'),
    'commands/alpha-cmd.md': commandMd(),
    'commands/beta.md': commandMd(),
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/references/note.md': '# Note\n',
  });
}

function plainTree() {
  return eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'commands/alpha-cmd.md': commandMd(),
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/references/note.md': '# Note\n',
  });
}

function packInstall(ctx, dir, root, pinnedSha) {
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha, apply: true });
  for (const pack of done.packs) {
    const bundleDoc = JSON.parse(fs.readFileSync(
      path.join(dir, pack.bundle), 'utf8'));
    installBundle(ctx, bundleDoc,
      [{ uri: `file://${pack.catalog}` }], { apply: true });
  }
  return done;
}

function packInstallMount(ctx, dir, root, pinnedSha) {
  const done = packInstall(ctx, dir, root, pinnedSha);
  const mounts = {};
  for (const pack of done.packs) {
    mounts[pack.id] = mountBundle(ctx, pack.id);
  }
  return { done, mounts };
}

test('ECC packs mount/unmount in a workspace fixture; cross-domain bare-id collisions fail closed', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  dirs.push(dir);
  const root = baseTree();
  const done = packInstall(ctx, dir, root, PIN_A);
  assert.deepEqual(done.packs.map((p) => p.id),
    ['ecc-agent', 'ecc-command', 'ecc-skill']);

  // First mount wins the bare id: agent/beta mounts, then the command
  // and skill packs are refused atomically on the same bare id — host
  // projection flattens kinds, so letting both mount would collide
  // downstream (commands project as skills on several hosts).
  const mAgent = mountBundle(ctx, 'ecc-agent');
  assert.deepEqual(mAgent.mounted, ['agent/alpha', 'agent/beta']);
  assert.equal(mAgent.filesScanned, 2);
  for (const packId of ['ecc-command', 'ecc-skill']) {
    assert.throws(() => mountBundle(ctx, packId), (e) => {
      assert.equal(e.code, 'CATALOG_DUPLICATE');
      assert.match(e.message, /bare id 'beta' already exists as agent\/beta/);
      return true;
    });
  }
  assert.deepEqual(loadMounted(ctx).entries.map((e) => `${e.kind}/${e.id}`),
    ['agent/alpha', 'agent/beta'],
    'a refused mount persists nothing from the refused pack');
  const mountOps1 = readDistJournal(ctx).entries
    .filter((e) => e.op === 'bundle-mount').map((e) => e.id);
  assert.deepEqual(mountOps1, ['ecc-agent']);
  let cat = loadWorkspaceCatalog(ctx);
  assert.equal(cat.mounted, 2);
  assert.equal(cat.byKey.get('agent/beta').sourcePin, PIN_A);
  assert.ok(getResource('agent', 'beta', { catalog: cat }).content.length > 0);
  assert.ok(!cat.byKey.has('command/beta'));

  // Precedence is by mount order and journaled: unmounting the holder
  // frees the bare id for the next domain, which then holds it.
  assert.equal(unmountBundle(ctx, 'ecc-agent').unmounted, 2);
  const mCmd = mountBundle(ctx, 'ecc-command');
  assert.deepEqual(mCmd.mounted, ['command/alpha-cmd', 'command/beta']);
  assert.throws(() => mountBundle(ctx, 'ecc-skill'),
    (e) => e.code === 'CATALOG_DUPLICATE'
      && /already exists as command\/beta/.test(e.message));
  cat = loadWorkspaceCatalog(ctx);
  assert.equal(cat.mounted, 2);
  const cmd = cat.byKey.get('command/beta');
  assert.deepEqual(cmd.modes, ['default']);
  assert.equal(cmd.description, 'A command.');
  assert.equal(cmd.sourcePin, PIN_A);
  assert.ok(getResource('command', 'alpha-cmd', { catalog: cat })
    .content.length > 0);
  unmountBundle(ctx, 'ecc-command');
  const mSkill = mountBundle(ctx, 'ecc-skill');
  assert.deepEqual(mSkill.mounted, ['skill/beta']);
  assert.equal(mSkill.filesScanned, 2);
  cat = loadWorkspaceCatalog(ctx);
  assert.equal(cat.mounted, 1);
  const skill = cat.byKey.get('skill/beta');
  assert.equal(skill.description, 'Skill beta.');
  assert.equal(skill.sourcePin, PIN_A);
  assert.equal(skill.tier, 'advanced');
  assert.ok(getResource('skill', 'beta', { catalog: cat }).content.length > 0);

  // Install provenance carries the source pin; the dist journal binds
  // every install/mount to sha256 snapshot anchors and a valid chain.
  const prov = JSON.parse(fs.readFileSync(path.join(dir,
    '.scopegrain/bundles/ecc-skill/provenance.json'), 'utf8'));
  assert.equal(prov.source.pinnedSha, PIN_A);
  assert.equal(prov.source.uri,
    'file://.scopegrain/ecc-packs/ecc-skill/catalog.json');
  const journal = readDistJournal(ctx);
  assert.equal(journal.chain, 'valid');
  for (const e of journal.entries) {
    if (e.op === 'bundle-install' || e.op === 'bundle-mount') {
      assert.equal(e.sourcePin, PIN_A, `journal ${e.op} carries the pin`);
    }
    if (e.op !== 'bundle-install') continue;
    const bytes = fs.readFileSync(path.join(dir, e.rel));
    assert.equal(shaOf(bytes), e.newSha256,
      `journal install ${e.id} newSha256 matches provenance bytes`);
  }
  const mountOps = journal.entries
    .filter((e) => e.op === 'bundle-mount').map((e) => e.id);
  assert.deepEqual(mountOps, ['ecc-agent', 'ecc-command', 'ecc-skill']);
  const latest = journal.entries.at(-1);
  assert.equal(latest.op, 'bundle-mount');
  const mountedBytes = fs.readFileSync(path.join(dir,
    '.scopegrain/mounted-catalog.json'));
  assert.equal(shaOf(mountedBytes), latest.newSha256,
    'latest mount journal entry anchors the mounted-catalog bytes');

  // Re-mount refreshes in place (own-bundle precedence), no duplicate.
  mountBundle(ctx, 'ecc-skill');
  assert.equal(loadMounted(ctx).entries
    .filter((e) => e.bundle === 'ecc-skill').length, 1);
  // Unmount everything: catalog loads clean with zero mounted.
  unmountBundle(ctx, 'ecc-skill');
  const clean = loadWorkspaceCatalog(ctx);
  assert.equal(clean.mounted, 0);
});

test('616-R1: mount re-scans every installed file; tampered support fails closed, prior state intact', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  dirs.push(dir);
  const root = eccTree({
    'agents/alpha.md': agentMd('alpha'),
    'skills/beta/SKILL.md': skillMd('beta'),
    'skills/beta/references/note.md': '# Note\n',
  });
  const done = packEccSnapshot(ctx,
    { sourceRoot: root, pinnedSha: PIN_A, apply: true });
  const installPack = (packId) => {
    const pack = done.packs.find((p) => p.id === packId);
    const bundleDoc = JSON.parse(fs.readFileSync(
      path.join(dir, pack.bundle), 'utf8'));
    installBundle(ctx, bundleDoc,
      [{ uri: `file://${pack.catalog}` }], { apply: true });
  };
  installPack('ecc-agent');
  installPack('ecc-skill');
  mountBundle(ctx, 'ecc-agent');
  const priorMounted = loadMounted(ctx).entries;
  assert.equal(priorMounted.length, 1);

  const supportRel = '.scopegrain/bundles/ecc-skill/beta/references/note.md';
  const supportAbs = path.join(dir, supportRel);
  const provRel = '.scopegrain/bundles/ecc-skill/provenance.json';
  const cleanSupport = fs.readFileSync(supportAbs, 'utf8');
  const cleanProv = fs.readFileSync(path.join(dir, provRel), 'utf8');
  // Positive control: the clean pack mounts (then unmounts, restoring
  // the prior mounted state the tamper attempts must not disturb).
  const ok = mountBundle(ctx, 'ecc-skill');
  assert.deepEqual(ok.mounted, ['skill/beta']);
  assert.equal(ok.filesScanned, 2);
  unmountBundle(ctx, 'ecc-skill');
  assert.deepEqual(loadMounted(ctx).entries, priorMounted);
  const journalBefore = readDistJournal(ctx).entries.length;

  // Credential-shaped support material built at runtime (no complete
  // secret shape ever lands in this file).
  const tampered = ['api', '_key'].join('')
    + ' = "' + 'x'.repeat(24) + '"\n';
  fs.writeFileSync(supportAbs, tampered);
  // (a) Bytes-only tamper: the provenance sha no longer matches.
  assert.throws(() => mountBundle(ctx, 'ecc-skill'),
    (e) => e.code === 'HASH_MISMATCH' && /note\.md/.test(e.message));
  assert.deepEqual(loadMounted(ctx).entries, priorMounted);
  // (b) Provenance edited to bless the tampered bytes: hash now
  // passes, so only the mount-time secret re-scan can stop it —
  // tag + path only, no value echo, no waiver on this path.
  const prov = JSON.parse(cleanProv);
  const rec = prov.files.find((f) => f.rel.endsWith('references/note.md'));
  assert.ok(rec);
  rec.sha256 = shaOf(tampered);
  writeJson(dir, provRel, prov);
  assert.throws(() => mountBundle(ctx, 'ecc-skill'), (e) => {
    assert.equal(e.code, 'SECRET_INGEST_BLOCKED');
    assert.match(e.message, /secret-pattern-\d+/);
    assert.match(e.message, /note\.md/);
    assert.match(e.message, /registers no waiver/);
    assert.ok(!e.message.includes('xxxx'),
      'the matched bytes must not leak into the error');
    return true;
  });
  assert.deepEqual(loadMounted(ctx).entries, priorMounted);
  assert.equal(readDistJournal(ctx).entries.length, journalBefore,
    'a refused mount appends nothing to the dist journal');
  assert.ok(loadWorkspaceCatalog(ctx).byKey.has('agent/alpha'));

  // Restoring bytes + provenance mounts cleanly again.
  fs.writeFileSync(supportAbs, cleanSupport);
  fs.writeFileSync(path.join(dir, provRel), cleanProv);
  mountBundle(ctx, 'ecc-skill');
  assert.equal(loadMounted(ctx).entries.length, 2);

  // (c) A provenance without its files manifest fails closed too.
  const noFiles = JSON.parse(cleanProv);
  delete noFiles.files;
  writeJson(dir, provRel, noFiles);
  const mountedNow = loadMounted(ctx).entries;
  assert.throws(() => mountBundle(ctx, 'ecc-skill'),
    (e) => e.code === 'MALFORMED' && /files manifest/.test(e.message));
  assert.deepEqual(loadMounted(ctx).entries, mountedNow);
});

function genericInstall(ctx, dir, { bundleId, entryId, kind, modes, body }) {
  const sourceRel = `pack/${bundleId}.md`;
  writeFile(dir, sourceRel, body);
  writeJson(dir, `cats/${bundleId}.json`, {
    entries: [{ id: entryId, kind,
      ...(modes ? { modes } : {}),
      description: 'generic fixture entry',
      source: { uri: `file://${sourceRel}` } }],
  });
  const sha = shaOf(body);
  installBundle(ctx, {
    id: bundleId, version: '1.0.0',
    requires: [{ id: entryId, kind, sha256: sha }],
  }, [{ uri: `file://cats/${bundleId}.json` }], { apply: true });
  return sha;
}

test('duplicates fail closed with deterministic precedence (snapshot > bundle, kind-qualified stack)', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  dirs.push(dir);
  // Snapshot collision: mini fixture carries agent/reviewer.
  genericInstall(ctx, dir, { bundleId: 'pkg-rev', entryId: 'reviewer',
    kind: 'agent', body: '# reviewer\n' });
  assert.throws(() => mountBundle(ctx, 'pkg-rev'), (e) => {
    assert.equal(e.code, 'CATALOG_DUPLICATE');
    assert.match(e.message, /collides with catalog/);
    return true;
  });
  assert.deepEqual(loadMounted(ctx).entries, []);
  assert.ok(loadWorkspaceCatalog(ctx).byKey.has('agent/reviewer'));
  // Alias shadow: mini fixture alias command/pipeline -> plan-work.
  genericInstall(ctx, dir, { bundleId: 'pkg-pipe', entryId: 'pipeline',
    kind: 'command', modes: ['default'], body: '# pipeline\n' });
  assert.throws(() => mountBundle(ctx, 'pkg-pipe'), (e) => {
    assert.equal(e.code, 'CATALOG_DUPLICATE');
    assert.match(e.message, /shadows a catalog alias/);
    return true;
  });
  assert.deepEqual(loadMounted(ctx).entries, []);
  // Loadable-mounted invariant (the ECC command-pack regression):
  // a command without modes is refused at mount, never persisted.
  genericInstall(ctx, dir, { bundleId: 'pkg-nomodes',
    entryId: 'no-modes-cmd', kind: 'command', body: '# no modes\n' });
  assert.throws(() => mountBundle(ctx, 'pkg-nomodes'),
    (e) => e.code === 'MALFORMED' && /modes/.test(e.message));
  assert.deepEqual(loadMounted(ctx).entries, []);
  assert.ok(loadWorkspaceCatalog(ctx));

  // Cross-domain stack: bare id `beta` in two kinds stays two entries
  // (no silent priority collapse); a bare require against it is
  // ambiguous and fails closed; kind-qualified requires bind exactly.
  writeFile(dir, 'pack/beta-skill/SKILL.md', skillMd('beta'));
  writeFile(dir, 'pack/beta-cmd.md', commandMd());
  writeJson(dir, 'cats/beta-skill.json', {
    entries: [{ id: 'beta', kind: 'skill',
      source: { uri: 'file://pack/beta-skill' } }] });
  writeJson(dir, 'cats/beta-cmd.json', {
    entries: [{ id: 'beta', kind: 'command', modes: ['default'],
      source: { uri: 'file://pack/beta-cmd.md' } }] });
  const sources = [
    { uri: 'file://cats/beta-skill.json', priority: 1 },
    { uri: 'file://cats/beta-cmd.json', priority: 2 },
  ];
  const stack = loadCatalogStack(ctx, sources);
  assert.equal(stack.entries.length, 2);
  assert.throws(() => installBundle(ctx, {
    id: 'pkg-bare-beta', version: '1.0.0', requires: [{ id: 'beta' }],
  }, sources), (e) => e.code === 'CATALOG_DUPLICATE'
    && /ambiguous across kinds/.test(e.message));
  const cmdSha = shaOf(commandMd());
  installBundle(ctx, {
    id: 'pkg-cmd-beta', version: '1.0.0',
    requires: [{ id: 'beta', kind: 'command', sha256: cmdSha }],
  }, sources, { apply: true });
  const cmdProv = JSON.parse(fs.readFileSync(path.join(dir,
    '.scopegrain/bundles/pkg-cmd-beta/provenance.json'), 'utf8'));
  assert.equal(cmdProv.entries[0].kind, 'command');
  assert.equal(cmdProv.entries[0].sha256, cmdSha);

  // Same kind/id precedence: highest priority layer wins the stack.
  writeFile(dir, 'pack/beta-low/SKILL.md', skillMd('beta', 'low'));
  writeFile(dir, 'pack/beta-high/SKILL.md', skillMd('beta', 'high'));
  writeJson(dir, 'cats/beta-low.json', {
    entries: [{ id: 'beta', kind: 'skill',
      source: { uri: 'file://pack/beta-low' } }] });
  writeJson(dir, 'cats/beta-high.json', {
    entries: [{ id: 'beta', kind: 'skill',
      source: { uri: 'file://pack/beta-high' } }] });
  const layered = [
    { uri: 'file://cats/beta-low.json', priority: 1 },
    { uri: 'file://cats/beta-high.json', priority: 5 },
  ];
  const winner = loadCatalogStack(ctx, layered).entries[0];
  assert.equal(winner.source.uri, 'file://pack/beta-high');
  const highSha = shaOf(skillMd('beta', 'high'));
  installBundle(ctx, {
    id: 'pkg-beta-high', version: '1.0.0',
    requires: [{ id: 'beta', kind: 'skill', sha256: highSha }],
  }, layered, { apply: true });
  assert.throws(() => installBundle(ctx, {
    id: 'pkg-beta-low-pin', version: '1.0.0',
    requires: [{ id: 'beta', kind: 'skill',
      sha256: shaOf(skillMd('beta', 'low')) }],
  }, layered), (e) => e.code === 'HASH_MISMATCH');
});

test('packEccSnapshot namespaces against the live workspace catalog so packs actually mount (565 precedence)', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  dirs.push(dir);
  // Mini fixture catalog: exact agent/architect, command alias
  // pipeline -> plan-work. A self-converted pack must namespace both
  // (ecc-architect, ecc-pipeline) instead of staging raw ids that
  // mountBundle would refuse whole; a free id (skill beta) stays raw.
  const root = eccTree({
    'agents/architect.md': agentMd('architect'),
    'commands/pipeline.md': commandMd(),
    'skills/beta/SKILL.md': skillMd('beta'),
  });
  const { done } = packInstallMount(ctx, dir, root, PIN_A);
  const requiresOf = (packId) => JSON.parse(fs.readFileSync(
    path.join(dir, done.packs.find((p) => p.id === packId).bundle),
    'utf8')).requires;
  assert.deepEqual(requiresOf('ecc-agent').map((r) => r.id),
    ['ecc-architect']);
  assert.deepEqual(requiresOf('ecc-command').map((r) => r.id),
    ['ecc-pipeline']);
  assert.deepEqual(requiresOf('ecc-skill').map((r) => r.id), ['beta']);
  const cat = loadWorkspaceCatalog(ctx);
  const native = cat.byKey.get('agent/architect');
  assert.equal(native.bundle, undefined,
    'the native Scopegrain architect keeps its bare id');
  const mounted = cat.byKey.get('agent/ecc-architect');
  assert.ok(mounted, 'namespaced ECC architect mounted alongside');
  assert.equal(mounted.bundle, 'ecc-agent');
  assert.equal(mounted.sourcePin, PIN_A);
  assert.ok(getResource('agent', 'ecc-architect', { catalog: cat })
    .content.length > 0);
  const cmdCat = loadWorkspaceCatalog(ctx);
  assert.deepEqual(cmdCat.byKey.get('command/ecc-pipeline').modes,
    ['default']);
});

test('doctor audits mounted ECC bundles in the dist journal, signals pin upgrades, never inflates tiers', () => {
  const { dir, ctx } = bootstrappedMiniCtx(VALID_ANSWERS);
  dirs.push(dir);
  // No cross-domain bare-id pairs here: every domain mounts at once,
  // which is the shape doctor's host-fragment rendering must survive.
  const root = plainTree();
  packInstallMount(ctx, dir, root, PIN_A);
  const doctor = () => runDoctor(ctx, { installRoot: lifecycleInstallRoot() });
  const before = doctor();
  const checkBefore = before.checks.find((c) => c.name === 'mounted-bundles');
  assert.ok(checkBefore, 'mounted-bundles check exists');
  assert.equal(checkBefore.ok, true, checkBefore.detail);
  assert.equal(checkBefore.journalChain, 'valid');
  assert.deepEqual(checkBefore.bundles.map((b) => b.id),
    ['ecc-agent', 'ecc-command', 'ecc-skill']);
  assert.ok(checkBefore.bundles.every((b) => b.sourcePin === PIN_A));
  assert.equal(before.eccPinUpgradeAvailable, false);
  // No false supported: mounting ECC content (and any CLI presence)
  // never upgrades a tier; only the native pilot classification does.
  const tiers = before.checks.find((c) => c.name === 'host-fragments');
  assert.equal(tiers.supportTiers.claude, 'experimental');
  assert.equal(tiers.supportTiers.codex, 'experimental');
  assert.equal(tiers.supportTiers.devin, 'supported');
  assert.equal(tiers.supportTiers['opencode:v2'], 'supported');

  // Re-stage the packs at a new pin (fresh staging, as an owner
  // re-pin would): doctor must signal the upgrade without touching
  // the snapshot upgrade signal or any host tier.
  fs.rmSync(path.join(dir, ctx.configDir, 'ecc-packs'),
    { recursive: true, force: true });
  writeFile(root, 'skills/beta/SKILL.md', skillMd('beta', 'v2 body'));
  packEccSnapshot(ctx, { sourceRoot: root, pinnedSha: PIN_B, apply: true });
  const after = doctor();
  const checkAfter = after.checks.find((c) => c.name === 'mounted-bundles');
  assert.equal(checkAfter.ok, false);
  assert.equal(checkAfter.severity, 'warning',
    'a newer staged pin is an upgrade signal, not a failure');
  assert.equal(after.eccPinUpgradeAvailable, true);
  assert.match(checkAfter.detail, new RegExp(PIN_A));
  assert.match(checkAfter.detail, new RegExp(PIN_B));
  assert.equal(checkAfter.stagedPin, PIN_B);
  assert.ok(checkAfter.bundles.every((b) => b.sourcePin === PIN_A),
    'mounted pins stay until reinstall + remount');
  assert.equal(after.upgradeAvailable, before.upgradeAvailable,
    'mounted layer / pin change never flips the snapshot signal');
  assert.equal(after.summary.failures, before.summary.failures,
    'the pin-upgrade warning does not count as a doctor failure');
  const tiersAfter = after.checks.find((c) => c.name === 'host-fragments');
  assert.equal(tiersAfter.supportTiers.claude, 'experimental');
  assert.equal(tiersAfter.supportTiers.codex, 'experimental');

  // Hand-tampered mounted-catalog bytes diverge from the journal
  // anchor: the audit fails closed.
  const mountedAbs = path.join(dir, '.scopegrain/mounted-catalog.json');
  fs.appendFileSync(mountedAbs, ' ');
  const tampered = doctor();
  const checkTampered = tampered.checks.find(
    (c) => c.name === 'mounted-bundles');
  assert.equal(checkTampered.ok, false);
  assert.match(checkTampered.detail, /diverges from/);
});
