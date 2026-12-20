// SPDX-License-Identifier: Apache-2.0
// ECC lifecycle unification (task 599): ECC content already living in
// Scopegrain's own planes is detected through the existing bundle/mounted
// layers (no second registry), a preexisting ECC install-state is diagnosed
// read-only and never adopted, and project uninstall/backup treat the
// distribution plane with the same byte-identity authority.
//
// Fixtures are portable (path.join only, no hardcoded separators), so this
// suite runs unchanged on Windows and Linux.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyPlan, prepareInit,
} from '../src/core/bootstrap.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  installBundle, mountBundle, registerExtension,
} from '../src/core/distribution.mjs';
import {
  applyBackup, applyRestore, applyUninstall, applyUpdate, prepareAdopt,
  prepareBackup, prepareRestore, prepareUninstall, prepareUpdate,
} from '../src/core/lifecycle.mjs';
import { convertEccSnapshot } from '../src/core/ecc-converter.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import {
  ECC_BUNDLE_ID, ECC_INSTALL_STATE_FORMAT, detectGovernedEccContent,
  diagnoseEccInstallation,
} from '../src/hosts/ecc.mjs';
import {
  VALID_ANSWERS, cleanup, exists, makeTempDir, readJson, writeFile,
  writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, enroll, snapshot,
} from './helpers/lifecycle-fixture.mjs';
import { scratchDirRels } from '../src/core/scratch.mjs';

after(() => destroyLifecycleInstall());

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const CONFIG_REL = '.scopegrain/config.json';
const ECC_AGENT = '---\nname: ecc-agent\ndescription: ECC agent.\n---\n\n'
  + '# ecc-agent\n\nConverted ECC body.\n';

// Full installation fixture at the real install root: prepareInit is only
// meaningful against the installation that produced the tree.
function realInitProject(answers = VALID_ANSWERS) {
  const dir = makeTempDir('ecc-cycle');
  applyPlan(dir, prepareInit({ projectRoot: dir,
    configRel: CONFIG_REL, answers }).files);
  return { dir, ctx: resolveContext({ project: dir }) };
}

// Installs and mounts an ECC-shaped bundle entirely through the existing
// distribution layers. Sources live under .scopegrain/ (skipped by
// discovery), so the pinned discovery fingerprint never moves.
function installEccBundle(dir, ctx, { mount = true, id = ECC_BUNDLE_ID } = {}) {
  const sourceRel = '.scopegrain/ecc-pack/agents/ecc-agent.md';
  writeFile(dir, sourceRel, ECC_AGENT);
  const pin = sha256(Buffer.from(ECC_AGENT));
  writeJson(dir, '.scopegrain/ecc-cats/ecc.json', {
    entries: [{ id: 'ecc-agent', kind: 'agent',
      description: 'ECC agent.',
      source: { uri: `file://${sourceRel}` } }],
  });
  installBundle(ctx, {
    id, version: '0.1.0',
    requires: [{ id: 'ecc-agent', sha256: pin }],
    contributes: ['agent/ecc-agent'],
  }, [{ uri: 'file://.scopegrain/ecc-cats/ecc.json' }], { apply: true });
  if (mount) mountBundle(ctx, id);
  return {
    pin,
    fileRel: `.scopegrain/bundles/${id}/ecc-agent`,
    provRel: `.scopegrain/bundles/${id}/provenance.json`,
  };
}

// A preexisting ECC installation, written OUTSIDE Scopegrain: one operation
// inside the project (a .claude agent) and one in a home-like root outside
// it. Nothing here is ever created or read by Scopegrain outside the
// project root.
function writeForeignEccInstall(dir, { projectDestRel = '.claude/agents/ecc-agent.md' } = {}) {
  writeFile(dir, projectDestRel, ECC_AGENT);
  const outside = path.join(path.dirname(dir),
    `${path.basename(dir)}-ecc-home-artifact.md`);
  fs.writeFileSync(outside, 'outside artifact\n');
  const stateRel = '.ecc/install-state.json';
  const stateAbs = path.join(dir, ...stateRel.split('/'));
  const destAbs = path.join(dir, ...projectDestRel.split('/'));
  writeJson(dir, stateRel, {
    format: ECC_INSTALL_STATE_FORMAT,
    target: { id: 'ecc', kind: 'project', root: dir,
      installStatePath: stateAbs },
    source: { repoUrl: 'https://github.com/affaan-m/ECC',
      repoVersion: '2.2.3',
      repoCommit: '4adeee6732a12d1540f49a4d50a38ce8c97f9a53' },
    request: { profile: 'full', hookConsent: true, trust: 'full',
      consentMcp: true },
    operations: [
      { kind: 'copy', moduleId: 'agents', destinationPath: destAbs,
        ownership: 'managed',
        contentSha256: sha256(Buffer.from(ECC_AGENT)) },
      { kind: 'copy', moduleId: 'home', destinationPath: outside,
        ownership: 'managed' },
    ],
  });
  return { stateRel, projectDestRel, outside };
}

const byRel = (list, rel) => list.find((x) => x.rel === rel);
const byPath = (list, p) => list.find((x) => x.path === p);
// Declared derived cache under paths.state (catalog fingerprint): regenerable
// by design, so read-only lifecycle assertions compare the owned tree
// without it.
const DERIVED_CACHE = '.scopegrain/state/cache';
function stableSnapshot(dir) {
  const out = snapshot(dir);
  for (const key of Object.keys(out)) {
    if (key === DERIVED_CACHE || key.startsWith(`${DERIVED_CACHE}/`)) {
      delete out[key];
    }
  }
  return out;
}

// ---------- init ----------

test('init on a fresh project reports no ECC content', () => {
  const { dir } = realInitProject();
  try {
    const prepared = prepareInit({ projectRoot: dir, configRel: CONFIG_REL,
      answers: VALID_ANSWERS });
    assert.ok(prepared.files.every((f) => f.action === 'noop'));
    assert.equal(prepared.ecc.governed.status, 'absent');
    assert.equal(prepared.ecc.governed.installed, false);
    assert.equal(prepared.ecc.installation.states.length, 0);
    assert.equal(prepared.ecc.authority.adoption, 'never');
  } finally { cleanup(dir); }
});

test('init reports governed ECC bundle content without a second registry', () => {
  const { dir, ctx } = realInitProject();
  try {
    const ecc = installEccBundle(dir, ctx);
    const before = snapshot(dir);
    const prepared = prepareInit({ projectRoot: dir, configRel: CONFIG_REL,
      answers: VALID_ANSWERS });
    assert.deepEqual(snapshot(dir), before);
    assert.equal(prepared.ecc.governed.installed, true);
    assert.equal(prepared.ecc.governed.status, 'governed');
    assert.equal(prepared.ecc.governed.counts.owned, 1);
    assert.equal(prepared.ecc.governed.counts.mounted, 1);
    assert.equal(prepared.ecc.governed.counts.conflicts, 0);
    assert.ok(prepared.ecc.governed.provenance.rel === ecc.provRel);
    // The governed content is reported, never replanned: init keeps a single
    // registry and does not project the bundle again.
    assert.ok(prepared.files.every((f) => f.action === 'noop'));
    assert.ok(!prepared.files.some(
      (f) => f.rel.startsWith('.scopegrain/bundles/') || f.rel
        === '.scopegrain/mounted-catalog.json'));
    assert.ok(prepared.warnings.some(
      (w) => w.includes(`ECC content is governed by bundle '${ECC_BUNDLE_ID}'`)));
    // Idempotent detection: a second prepare sees the same state.
    const again = prepareInit({ projectRoot: dir, configRel: CONFIG_REL,
      answers: VALID_ANSWERS });
    assert.deepEqual(again.ecc.governed.counts, prepared.ecc.governed.counts);
    const applied = applyPlan(dir, prepared.files);
    assert.equal(applied.created, 0);
    assert.deepEqual(snapshot(dir), before);
  } finally { cleanup(dir); }
});

test('init diagnoses a preexisting ECC install-state read-only, never adopts it', () => {
  const { dir } = realInitProject();
  try {
    const foreign = writeForeignEccInstall(dir);
    const before = snapshot(dir);
    const prepared = prepareInit({ projectRoot: dir, configRel: CONFIG_REL,
      answers: VALID_ANSWERS });
    assert.deepEqual(snapshot(dir), before);
    assert.equal(prepared.ecc.installation.states.length, 1);
    const state = prepared.ecc.installation.states[0];
    assert.equal(state.format, ECC_INSTALL_STATE_FORMAT);
    assert.equal(state.stateRel, foreign.stateRel);
    assert.equal(state.adoption, 'never');
    assert.equal(state.authority, 'read-only');
    assert.equal(state.consents, 'not-read');
    assert.equal(state.marker, `format=${ECC_INSTALL_STATE_FORMAT}`);
    const inside = state.operations.find((o) => o.scope === 'project');
    const outside = state.operations.find(
      (o) => o.scope === 'outside-project');
    assert.equal(inside.status, 'identical');
    assert.equal(inside.destinationRel, foreign.projectDestRel);
    assert.equal(inside.eccDeclaredOwnership, 'managed');
    assert.ok(outside, 'home-like destination is reported');
    assert.equal(outside.actualSha256, null); // never read outside
    // ECC consents are not read and never become Scopegrain state.
    const text = JSON.stringify(prepared.ecc);
    for (const key of ['hookConsent', 'trust', 'consentMcp']) {
      assert.ok(!text.includes(key), `${key} must not be transcribed`);
    }
    // No planned destination is the foreign state or its destination.
    assert.ok(!prepared.files.some(
      (f) => f.rel === foreign.stateRel
        || f.rel === foreign.projectDestRel));
    // The home-like artifact outside the project is never read or touched.
    assert.equal(fs.readFileSync(foreign.outside, 'utf8'),
      'outside artifact\n');
    // The plan is still a noop: detection never changes init's write set.
    assert.ok(prepared.files.every((f) => f.action === 'noop'));
  } finally {
    fs.rmSync(path.join(path.dirname(dir),
      `${path.basename(dir)}-ecc-home-artifact.md`), { force: true });
    cleanup(dir);
  }
});

// ---------- update ----------

test('update classifies governed ECC content and never rewrites it', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    const before = snapshot(dir);
    const prepared = prepareUpdate(ctx, { installRoot });
    assert.deepEqual(snapshot(dir), before);
    assert.equal(prepared.ecc.governed.installed, true);
    assert.equal(prepared.ecc.governed.status, 'governed');
    assert.equal(prepared.ecc.governed.counts.owned, 1);
    const applied = applyUpdate(ctx, { installRoot });
    // The scratch subtree is ensured by apply; nothing else is written.
    assert.deepEqual(applied.directories.created,
      scratchDirRels(ctx.config.paths.scratch));
    const after = snapshot(dir);
    for (const rel of Object.keys(after)) {
      if (rel === ctx.config.paths.scratch
          || rel.startsWith(`${ctx.config.paths.scratch}/`)) delete after[rel];
    }
    assert.deepEqual(after, before);
    assert.equal(applied.ecc.governed.counts.owned, 1);
    assert.ok(fs.readFileSync(path.join(dir, ...ecc.fileRel.split('/')))
      .equals(Buffer.from(ECC_AGENT)));
  } finally { cleanup(dir); }
});

test('update reports a diverged ECC bundle file as CONFLICT, untouched', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    writeFile(dir, ecc.fileRel, 'user edited bundle file');
    const prepared = prepareUpdate(ctx, { installRoot });
    assert.equal(prepared.ecc.governed.status, 'conflict');
    assert.equal(prepared.ecc.governed.counts.diverged, 1);
    assert.ok(byPath(prepared.ecc.governed.conflicts, ecc.fileRel));
    assert.ok(prepared.warnings.some(
      (w) => w.includes(`ECC bundle conflict at ${ecc.fileRel}`)));
    const applied = applyUpdate(ctx, { installRoot });
    assert.equal(fs.readFileSync(path.join(dir, ...ecc.fileRel.split('/')),
      'utf8'), 'user edited bundle file');
    assert.equal(applied.ecc.governed.counts.diverged, 1);
  } finally { cleanup(dir); }
});

// ---------- preexisting ECC install-state ----------

test('every lifecycle verb leaves a preexisting ECC install-state untouched', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    enroll(ctx); // state tree exists, so only the derived cache is filtered
    const foreign = writeForeignEccInstall(dir);
    const stateAbs = path.join(dir, ...foreign.stateRel.split('/'));
    const stateBytes = fs.readFileSync(stateAbs);
    const destBytes = fs.readFileSync(
      path.join(dir, ...foreign.projectDestRel.split('/')));
    const before = stableSnapshot(dir);

    const updated = prepareUpdate(ctx, { installRoot });
    assert.deepEqual(stableSnapshot(dir), before);
    assert.equal(updated.ecc.installation.states.length, 1);
    assert.equal(updated.ecc.installation.states[0].adoption, 'never');
    assert.ok(updated.warnings.some(
      (w) => w.includes('preexisting ECC installation state detected')));

    const uninstalled = prepareUninstall(ctx, { installRoot });
    assert.deepEqual(stableSnapshot(dir), before);
    assert.equal(uninstalled.ecc.installation.states.length, 1);
    assert.ok(!uninstalled.candidates.some(
      (c) => c.rel.startsWith('.ecc/')
        || c.rel === foreign.projectDestRel));

    const adopted = prepareAdopt(dir);
    assert.deepEqual(stableSnapshot(dir), before);
    assert.equal(adopted.ecc.installation.states.length, 1);

    applyUninstall(ctx, { installRoot });
    // The foreign state and its project destination survive byte-identical.
    assert.ok(fs.readFileSync(stateAbs).equals(stateBytes));
    assert.ok(fs.readFileSync(
      path.join(dir, ...foreign.projectDestRel.split('/'))).equals(destBytes));
    assert.equal(fs.readFileSync(foreign.outside, 'utf8'),
      'outside artifact\n');
    assert.ok(!exists(dir, CONFIG_REL)); // ours was retired
  } finally {
    fs.rmSync(path.join(path.dirname(dir),
      `${path.basename(dir)}-ecc-home-artifact.md`), { force: true });
    cleanup(dir);
  }
});

test('install-state discovery is bounded, ignores non-ECC json and never follows links', () => {
  const dir = makeTempDir('ecc-state');
  try {
    writeJson(dir, '.ecc/install-state.json', {
      format: ECC_INSTALL_STATE_FORMAT,
      target: { id: 'ecc', kind: 'project', root: dir },
      operations: [],
    });
    writeJson(dir, 'other/install-state.json', { hello: 'not ecc' });
    writeFile(dir, 'deep/install-state.json', '{not json');
    const report = diagnoseEccInstallation(dir, { maxStates: 2 });
    assert.equal(report.states.length, 1);
    assert.equal(report.states[0].stateRel, '.ecc/install-state.json');
    assert.equal(report.adoption, 'never');
    assert.ok(report.ignored.some(
      (i) => i.rel === 'other/install-state.json'));
    assert.ok(report.ignored.some((i) => i.rel === 'deep/install-state.json'));
  } finally { cleanup(dir); }
});

// ---------- uninstall ----------

test('uninstall retires provenance-owned distribution bytes only', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    registerExtension(ctx, { id: 'demo-ext', version: '1.0.0' });
    writeFile(dir, `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`,
      'not ours');
    const preview = prepareUninstall(ctx, { installRoot });
    const rels = preview.candidates.map((c) => c.rel);
    assert.ok(rels.includes(ecc.fileRel));
    assert.ok(rels.includes(ecc.provRel));
    assert.ok(rels.includes('.scopegrain/mounted-catalog.json'));
    assert.ok(rels.includes('.scopegrain/extensions.json'));
    assert.ok(rels.includes('.scopegrain/dist-journal.jsonl'));
    assert.ok(byRel(preview.leftBehind,
      `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`));
    // The foreign file is never a candidate.
    assert.ok(!rels.includes(
      `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`));

    const applied = applyUninstall(ctx, { installRoot });
    assert.ok(applied.deleted.includes(ecc.fileRel));
    assert.ok(applied.deleted.includes(ecc.provRel));
    assert.ok(applied.deleted.includes('.scopegrain/mounted-catalog.json'));
    assert.ok(applied.deleted.includes('.scopegrain/extensions.json'));
    assert.ok(applied.deleted.includes('.scopegrain/dist-journal.jsonl'));
    assert.ok(exists(dir,
      `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`));
    assert.ok(!exists(dir, ecc.provRel));
    // Idempotent: a second run has nothing of ours left to delete.
    const again = applyUninstall(ctx, { installRoot });
    assert.ok(!again.deleted.includes(ecc.fileRel));
    assert.ok(exists(dir,
      `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`));
  } finally { cleanup(dir); }
});

test('uninstall keeps the ownership manifest when a bundle file diverged', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    writeFile(dir, ecc.fileRel, 'user edited bundle file');
    const preview = prepareUninstall(ctx, { installRoot });
    const rels = preview.candidates.map((c) => c.rel);
    assert.ok(!rels.includes(ecc.fileRel));
    assert.ok(!rels.includes(ecc.provRel));
    assert.ok(!rels.includes('.scopegrain/mounted-catalog.json'));
    assert.ok(!rels.includes('.scopegrain/dist-journal.jsonl'));
    assert.ok(byRel(preview.leftBehind, ecc.fileRel));
    assert.ok(byRel(preview.leftBehind, ecc.provRel));
    applyUninstall(ctx, { installRoot });
    assert.ok(exists(dir, ecc.fileRel));
    assert.ok(exists(dir, ecc.provRel));
    assert.ok(exists(dir, '.scopegrain/mounted-catalog.json'));
    assert.equal(fs.readFileSync(path.join(dir, ...ecc.fileRel.split('/')),
      'utf8'), 'user edited bundle file');
  } finally { cleanup(dir); }
});

test('uninstall retires dist registries only together with their journal', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    registerExtension(ctx, { id: 'demo-ext', version: '1.0.0' });
    const journalRel = '.scopegrain/dist-journal.jsonl';
    const extRel = '.scopegrain/extensions.json';
    // A broken per-file CAS chain keeps the trail in place (the trail is
    // never rewritten by uninstall): the bundle itself is still fully
    // retirable, so this preview is a MIXED retirement.
    fs.appendFileSync(path.join(dir, '.scopegrain', 'dist-journal.jsonl'),
      JSON.stringify({ revision: 9999, rel: extRel,
        previousSha256: 'f'.repeat(64), newSha256: 'e'.repeat(64) }) + '\n');
    const preview = prepareUninstall(ctx, { installRoot });
    const rels = preview.candidates.map((c) => c.rel);
    assert.ok(rels.includes(ecc.provRel), 'the bundle itself still retires');
    // Registries trail through the journal (per-rel CAS): retiring them
    // while the trail remains would make the next append start from null
    // and report the chain as broken.
    assert.ok(!rels.includes(extRel));
    assert.ok(!rels.includes(journalRel));
    assert.ok(byRel(preview.leftBehind, extRel));
    assert.ok(byRel(preview.leftBehind, journalRel));
    applyUninstall(ctx, { installRoot });
    assert.ok(exists(dir, extRel));
    assert.ok(exists(dir, journalRel));
    assert.ok(!exists(dir, ecc.provRel));
  } finally { cleanup(dir); }
});

test('uninstall never deletes a mounted catalog that keeps foreign entries', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    const mounted = readJson(dir, '.scopegrain/mounted-catalog.json');
    mounted.entries.push({ kind: 'reference', id: 'other-entry',
      path: 'bundles/other/entry.md', sha256: 'a'.repeat(64),
      bundle: 'other' });
    writeJson(dir, '.scopegrain/mounted-catalog.json', mounted);
    const preview = prepareUninstall(ctx, { installRoot });
    const rels = preview.candidates.map((c) => c.rel);
    assert.ok(!rels.includes(ecc.fileRel));
    assert.ok(!rels.includes(ecc.provRel));
    assert.ok(!rels.includes('.scopegrain/mounted-catalog.json'));
    assert.ok(byRel(preview.leftBehind, '.scopegrain/mounted-catalog.json'));
    applyUninstall(ctx, { installRoot });
    assert.ok(exists(dir, ecc.fileRel));
    assert.ok(exists(dir, ecc.provRel));
  } finally { cleanup(dir); }
});

// ---------- full cycle ----------

test('host activate materializes mounted ECC resources; unrecorded bridge stays', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    installEccBundle(dir, ctx);
    const act = applyActivation(ctx, { host: 'claude', installRoot });
    const bridge = act.files.find((f) => f.rel.includes('ecc-agent'));
    assert.ok(bridge, 'mounted ECC resource materializes a host bridge');
    assert.ok(exists(dir, bridge.rel));
    const preview = prepareUninstall(ctx, { installRoot });
    // The init activation record predates this explicit activation: no
    // recorded ownership proof exists for the bridge, so uninstall leaves it
    // behind (fail-closed: only byte-proven files are deleted).
    assert.ok(!preview.candidates.some((c) => c.rel === bridge.rel));
    applyUninstall(ctx, { installRoot });
    assert.ok(exists(dir, bridge.rel));
  } finally { cleanup(dir); }
});

// ---------- backup / restore ----------

test('backup carries the distribution plane and restore recreates it', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const target = makeTempDir('ecc-restore');
  try {
    const ecc = installEccBundle(dir, ctx);
    const backup = prepareBackup(ctx, { destination: 'backups/ecc' });
    const rels = backup.entries.map((e) => e.rel);
    assert.ok(rels.includes(ecc.fileRel));
    assert.ok(rels.includes(ecc.provRel));
    assert.ok(rels.includes('.scopegrain/mounted-catalog.json'));
    assert.ok(rels.includes('.scopegrain/dist-journal.jsonl'));
    applyBackup(ctx, { destination: 'backups/ecc' });

    fs.cpSync(path.join(dir, 'backups/ecc'),
      path.join(target, 'backups/ecc'), { recursive: true });
    const preview = prepareRestore(target, 'backups/ecc');
    assert.ok(preview.counts.create > 0);
    assert.equal(preview.counts.conflict, 0);
    const restored = applyRestore(target, 'backups/ecc');
    assert.ok(restored.restored.includes(ecc.fileRel));
    assert.ok(fs.readFileSync(path.join(target, ...ecc.fileRel.split('/')))
      .equals(Buffer.from(ECC_AGENT)));
    // The restored mounted catalog still pins the restored bundle bytes.
    const mounted = readJson(target, '.scopegrain/mounted-catalog.json');
    const entry = mounted.entries.find((e) => e.bundle === ECC_BUNDLE_ID);
    assert.ok(entry);
    assert.equal(entry.sha256, sha256(fs.readFileSync(
      path.join(target, ...ecc.fileRel.split('/')))));
    // Create-only: a second restore is all skips, nothing overwritten.
    const again = applyRestore(target, 'backups/ecc');
    assert.equal(again.restored.length, 0);
  } finally {
    cleanup(dir);
    cleanup(target);
  }
});

// ---------- identity ----------

test('the ECC bundle id is the converter fixed id (no drift)', () => {
  const src = makeTempDir('ecc-id');
  try {
    writeFile(src, 'agents/alpha.md',
      '---\nname: alpha\ndescription: Agent alpha.\n---\n\n# alpha\n');
    const plan = convertEccSnapshot({ sourceRoot: src,
      catalog: { entries: [], aliases: [] } });
    assert.equal(plan.bundle.id, ECC_BUNDLE_ID);
  } finally { cleanup(src); }
});

// Detection helper is also exercised directly (no ctx mutation).
test('detectGovernedEccContent reports foreign files without retiring them', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const ecc = installEccBundle(dir, ctx);
    writeFile(dir, `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`, 'x');
    const report = detectGovernedEccContent(ctx);
    assert.equal(report.status, 'governed');
    assert.equal(report.counts.foreign, 1);
    assert.ok(byRel(report.foreign,
      `.scopegrain/bundles/${ECC_BUNDLE_ID}/foreign.txt`));
    assert.ok(report.issues.some((i) => i.code === 'ECC_FOREIGN_FILE'));
    assert.equal(report.files[0].rel, ecc.fileRel);
  } finally { cleanup(dir); }
});
