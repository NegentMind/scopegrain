// SPDX-License-Identifier: Apache-2.0
// Task 716: operational consumers (context/workspace resolution, journal,
// doctor) resolve the global per-project subtree when SCOPEGRAIN_HOME is
// explicitly configured and the project is registered + mirrored; without
// env everything stays local byte-identical. Divergence local-vs-global is
// arbitrated by the phase-1 mirror baseline (see paths.mjs): local-only
// divergence wins locally (stale mirror declared), global-only wins
// globally, both-sides divergence is declared and journal writes fail
// closed. All fixtures live in temp dirs; SCOPEGRAIN_HOME always points at
// a disposable fixture home, never real operator state.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  ackJournalEvent, applyJournaledCreation, getJournalEvent,
  getJournalLegalHold, getJournalOperation, placeJournalLegalHold,
  readJournalSnapshot, recoverJournalOperation, releaseJournalLegalHold,
} from '../src/core/journal.mjs';
import {
  projectGlobalRel, registerAndMirrorGlobalProject, resolveInside,
} from '../src/core/paths.mjs';
import {
  bindWorkspace, getWorkspace, prepareWorkspace, resolveWorkspaceState,
} from '../src/core/workspaces.mjs';
import { prepareAdopt } from '../src/core/lifecycle.mjs';
import {
  createVantaDBProjector, leaseLocation,
} from '../src/integrations/vantadb.mjs';
import {
  createJournalCheckpoint, journalSigningPublicKey,
  rotateJournalSigningKey, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import {
  buildJournalAnchor, prepareJournalAnchorExport, writeJournalAnchorExport,
} from '../src/core/journal/anchor.mjs';
import {
  buildJournalSiemExport, prepareJournalSiemExport, verifyJournalSiemExport,
  writeJournalSiemExport,
} from '../src/core/journal/siem.mjs';
import {
  buildPilotTelemetry, writePilotTelemetryExport,
} from '../src/core/journal/telemetry.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, trySymlink,
  writeFile, writeJson,
} from './helpers.mjs';

const LOCAL_ENV = { SCOPEGRAIN_HOME: '' };
const STATE_REL = '.scopegrain/state';

function setup(name) {
  const dir = makeTempDir(name);
  const home = makeTempDir('sg716-home');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir, '.scopegrain/config.json');
  const ctxLocal = resolveContext({ project: dir, env: LOCAL_ENV });
  const prepared = prepareWorkspace(ctxLocal, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const homeAbs = fs.realpathSync(home);
  const localWsBytes = fs.readFileSync(
    path.join(dir, ...STATE_REL.split('/'), 'workspace.json'));
  const mirrored = registerAndMirrorGlobalProject(homeAbs, dir,
    { stateRel: STATE_REL });
  const globalAbs = path.join(homeAbs, ...mirrored.entry.rel.split('/'));
  const ctxGlobal = () => resolveContext({
    project: dir, env: { SCOPEGRAIN_HOME: home } });
  return {
    dir, home, homeAbs, ctxLocal, ws: prepared.workspace, globalAbs,
    localWsBytes, ctxGlobal,
  };
}

function globalWsPath(f) {
  return path.join(f.globalAbs, ...STATE_REL.split('/'), 'workspace.json');
}

function mutateGlobalWorkspace(f, mutate) {
  const doc = JSON.parse(fs.readFileSync(globalWsPath(f), 'utf8'));
  mutate(doc);
  fs.writeFileSync(globalWsPath(f), JSON.stringify(doc, null, 2) + '\n');
  return doc;
}

function mutateLocalWorkspace(f, mutate) {
  const abs = path.join(f.dir, ...STATE_REL.split('/'), 'workspace.json');
  const doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
  mutate(doc);
  fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + '\n');
  return doc;
}

function doctorCheck(report, name) {
  return report.checks.find((c) => c.name === name);
}

// Fixture variant mirroring AFTER a caller hook ran locally (ops/files
// created pre-mirror land in the baseline and in both trees).
function mirroredFixture(name, beforeMirror = () => ({})) {
  const dir = makeTempDir(name);
  const home = makeTempDir('sg716-home');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir, '.scopegrain/config.json');
  const ctxLocal = resolveContext({ project: dir, env: LOCAL_ENV });
  const prepared = prepareWorkspace(ctxLocal, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const extra = beforeMirror({ dir, ctxLocal, prepared });
  const homeAbs = fs.realpathSync(home);
  const mirrored = registerAndMirrorGlobalProject(homeAbs, dir,
    { stateRel: STATE_REL });
  const globalAbs = path.join(homeAbs, ...mirrored.entry.rel.split('/'));
  const ctxGlobal = () => resolveContext({
    project: dir, env: { SCOPEGRAIN_HOME: home } });
  return {
    dir, home, homeAbs, ctxLocal, ws: prepared.workspace, globalAbs,
    ctxGlobal, ...extra,
  };
}

// Regular-file snapshot (rel -> sha256): directories and transient lock
// files aside, byte equality of both trees proves zero writes.
function treeHashes(rootAbs) {
  const out = {};
  const visit = (abs, rel = '') => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.endsWith('.lock')) continue;
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      const p = path.join(abs, entry.name);
      if (entry.isDirectory()) visit(p, name);
      else if (entry.isFile()) {
        out[name] = crypto.createHash('sha256')
          .update(fs.readFileSync(p)).digest('hex');
      }
    }
  };
  if (fs.existsSync(rootAbs)) visit(rootAbs);
  return out;
}

function ackEvidence(event) {
  return { backendId: '716fixture', remoteNamespace: '716fixture',
    remoteKey: event.eventId, eventDigest: canonicalDigest(event),
    sourceHash: event.sourceHash, confirmedAt: '2026-12-12T00:00:00.000Z' };
}

const HOLD_ACTOR = { owner: 'owner716', reference: 'case-716',
  reason: 'preservation 716' };

test('716 compat: without explicit SCOPEGRAIN_HOME context and workspace resolution stay local', () => {
  const f = setup('716-compat');
  try {
    assert.equal(f.ctxLocal.globalStateRoot, null);
    assert.equal(f.ctxLocal.operationalState, null);
    const prepared = prepareWorkspace(f.ctxLocal);
    assert.equal(prepared.file.abs,
      path.join(f.dir, ...STATE_REL.split('/'), 'workspace.json'));
    assert.deepEqual(getWorkspace(f.ctxLocal), f.ws);
    // The mirror was copy-and-keep: local bytes untouched by registration.
    assert.ok(fs.readFileSync(
      path.join(f.dir, ...STATE_REL.split('/'), 'workspace.json'))
      .equals(f.localWsBytes));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 precedence: registered+mirrored project resolves the global subtree (context + workspace read)', () => {
  const f = setup('716-global-read');
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    assert.equal(ctx.operationalState.reason, 'in-sync');
    assert.equal(ctx.operationalState.rootAbs, ctx.globalStateAbs);
    assert.equal(ctx.operationalState.stateAbs,
      path.join(ctx.globalStateAbs, ...STATE_REL.split('/')));
    // Global-side change (local still at baseline) is what reads return.
    mutateGlobalWorkspace(f, (doc) => { doc.areas[0].name = 'Global name'; });
    assert.equal(getWorkspace(ctx).areas[0].name, 'Global name');
    assert.equal(getWorkspace(f.ctxLocal).areas[0].name, 'Alpha');
    const fresh = f.ctxGlobal();
    assert.equal(fresh.operationalState.source, 'global');
    assert.equal(fresh.operationalState.reason, 'global-ahead');
    assert.deepEqual(fresh.operationalState.divergence.globalDiverged,
      [`${STATE_REL}/workspace.json`]);
    assert.deepEqual(fresh.operationalState.divergence.localDiverged, []);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 fallback: explicit home without registration resolves locally and declares it', () => {
  const dir = makeTempDir('716-unregistered');
  const home = makeTempDir('sg716-emptyhome');
  try {
    writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
    const ctxLocal = resolveContext({ project: dir, env: LOCAL_ENV });
    applyPlan(dir, [prepareWorkspace(ctxLocal).file]);
    const ctx = resolveContext({ project: dir, env: { SCOPEGRAIN_HOME: home } });
    assert.equal(ctx.operationalState.source, 'local');
    assert.equal(ctx.operationalState.reason, 'not-registered');
    assert.equal(ctx.operationalState.rootAbs, ctx.projectRoot);
    assert.deepEqual(getWorkspace(ctx), getWorkspace(ctxLocal));
  } finally { cleanup(dir); cleanup(home); }
});

test('716 journal: internals + state-record files write under the global root, project record files stay local', () => {
  const f = setup('716-journal-global');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const result = applyJournaledCreation(bound, [
      {
        sourceKind: 'task', recordId: 'outside-716', sourceRevision: 0,
        areaIds: [f.ws.areas[0].id],
        file: { rel: 'source716/outside.json', content: 'outside-bytes' },
      },
      {
        sourceKind: 'task', recordId: 'inside-716', sourceRevision: 0,
        areaIds: [f.ws.areas[0].id],
        file: {
          rel: `${STATE_REL}/extra716.json`, content: 'inside-bytes',
        },
      },
    ]);
    assert.equal(result.status, 'committed');
    // Journal internals (head) landed only in the global subtree.
    const globalHead = path.join(f.globalAbs, ...STATE_REL.split('/'),
      'journal', 'head.json');
    const localHead = path.join(f.dir, ...STATE_REL.split('/'),
      'journal', 'head.json');
    assert.equal(fs.existsSync(globalHead), true);
    assert.equal(fs.existsSync(localHead), false);
    // Snapshot bytes are read back through the journal (global blobs).
    const eventId = result.eventIds[0];
    assert.deepEqual(readJournalSnapshot(bound, result.operationId, eventId),
      Buffer.from('outside-bytes'));
    // Record file outside paths.state stays in the project tree...
    assert.equal(fs.readFileSync(
      path.join(f.dir, 'source716', 'outside.json'), 'utf8'),
      'outside-bytes');
    assert.equal(fs.existsSync(
      path.join(f.globalAbs, 'source716', 'outside.json')), false);
    // ...while a record file under paths.state follows the operational root.
    assert.equal(fs.readFileSync(
      path.join(f.globalAbs, ...STATE_REL.split('/'), 'extra716.json'),
      'utf8'), 'inside-bytes');
    assert.equal(fs.existsSync(
      path.join(f.dir, ...STATE_REL.split('/'), 'extra716.json')), false);
    // Copy-and-keep preserved: local workspace bytes never rewritten.
    assert.ok(fs.readFileSync(
      path.join(f.dir, ...STATE_REL.split('/'), 'workspace.json'))
      .equals(f.localWsBytes));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 doctor: reads the global subtree and declares source/divergence in a global-state check', () => {
  const f = setup('716-doctor-global');
  try {
    mutateGlobalWorkspace(f, (doc) => {
      doc.areas.push({
        id: crypto.randomUUID(), key: 'beta', name: 'Beta',
      });
    });
    writeFile(f.globalAbs, `${STATE_REL}/journal/head.json`,
      JSON.stringify({
        schemaVersion: 1, lastSequence: 0, activeOperation: null,
        pendingOperations: 0,
      }) + '\n');
    const report = runDoctor(f.ctxGlobal());
    const enrollment = doctorCheck(report, 'workspace-enrollment');
    assert.equal(enrollment.ok, true);
    assert.match(enrollment.detail, /\(2 areas\)/);
    const journal = doctorCheck(report, 'journal');
    assert.equal(journal.ok, true);
    assert.equal(journal.detail, 'journal idle');
    const globalCheck = doctorCheck(report, 'global-state');
    assert.ok(globalCheck, 'doctor declares a global-state check under explicit SCOPEGRAIN_HOME');
    assert.equal(globalCheck.ok, true);
    assert.equal(globalCheck.source, 'global');
    assert.equal(globalCheck.reason, 'global-ahead');
    // Local resolution still reports the pre-mirror world.
    const localReport = runDoctor(f.ctxLocal);
    assert.match(doctorCheck(localReport, 'workspace-enrollment').detail,
      /\(1 areas\)/);
    assert.equal(doctorCheck(localReport, 'global-state'), undefined);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 divergence: local-only divergence wins locally and is declared stale-mirror', () => {
  const f = setup('716-local-ahead');
  try {
    mutateLocalWorkspace(f, (doc) => { doc.areas[0].name = 'Local ahead'; });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'local');
    assert.equal(ctx.operationalState.reason, 'local-ahead-stale-mirror');
    assert.deepEqual(ctx.operationalState.divergence.localDiverged,
      [`${STATE_REL}/workspace.json`]);
    assert.deepEqual(ctx.operationalState.divergence.globalDiverged, []);
    assert.equal(getWorkspace(ctx).areas[0].name, 'Local ahead');
    const globalCheck = doctorCheck(runDoctor(ctx), 'global-state');
    assert.equal(globalCheck.ok, false);
    assert.equal(globalCheck.severity, 'warning');
    assert.equal(globalCheck.source, 'local');
    assert.equal(globalCheck.reason, 'local-ahead-stale-mirror');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 divergence: both-sides divergence is declared, reads fall back locally, journal writes fail closed', () => {
  const f = setup('716-diverged');
  try {
    mutateLocalWorkspace(f, (doc) => { doc.areas[0].name = 'Local side'; });
    mutateGlobalWorkspace(f, (doc) => { doc.areas[0].name = 'Global side'; });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'local');
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    assert.deepEqual(ctx.operationalState.divergence.conflicts,
      [`${STATE_REL}/workspace.json`]);
    assert.equal(getWorkspace(ctx).areas[0].name, 'Local side');
    const globalCheck = doctorCheck(runDoctor(ctx), 'global-state');
    assert.equal(globalCheck.ok, false);
    assert.equal(globalCheck.severity, undefined);
    assert.match(globalCheck.detail, /diverged/);
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    assert.throws(() => applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'blocked-716', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source716/blocked.json', content: 'blocked' },
    }]), (e) => e.code === 'GLOBAL_STATE_DIVERGED');
    // Fail-closed means zero journal internals written to either root.
    assert.equal(fs.existsSync(path.join(f.dir, ...STATE_REL.split('/'),
      'journal', 'head.json')), false);
    assert.equal(fs.existsSync(path.join(f.globalAbs, ...STATE_REL.split('/'),
      'journal', 'head.json')), false);
    assert.equal(fs.existsSync(
      path.join(f.dir, 'source716', 'blocked.json')), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 containment: resolveInside holds under both the local and the global operational roots', (t) => {
  const f = setup('716-containment');
  try {
    const localOp = f.ctxLocal.operationalState;
    // Without env operationalState is null on the context (legacy shape);
    // the local containment root is then the project root itself.
    const localRoot = localOp ? localOp.rootAbs : f.ctxLocal.projectRoot;
    assert.equal(
      resolveInside(localRoot, `${STATE_REL}/workspace.json`),
      path.join(f.dir, ...STATE_REL.split('/'), 'workspace.json'));
    const globalOp = f.ctxGlobal().operationalState;
    assert.equal(
      resolveInside(globalOp.rootAbs, `${STATE_REL}/workspace.json`),
      globalWsPath(f));
    for (const root of [localRoot, globalOp.rootAbs]) {
      assert.throws(() => resolveInside(root, '../escape.json'),
        (e) => e.code === 'INVALID_PATH' || e.code === 'OUTSIDE_ROOT');
      assert.throws(() => resolveInside(root, `${STATE_REL}/../../escape.json`),
        (e) => e.code === 'INVALID_PATH' || e.code === 'OUTSIDE_ROOT');
    }
    // A junction planted inside the global state tree is rejected too.
    const outside = makeTempDir('716-symlink-outside');
    try {
      const linkAbs = path.join(f.globalAbs, ...STATE_REL.split('/'), 'linked716');
      if (!trySymlink(fs.realpathSync(outside), linkAbs)) {
        t.skip('symlink/junction creation not available');
        return;
      }
      assert.throws(() => resolveInside(globalOp.rootAbs,
        `${STATE_REL}/linked716/escape.json`),
      (e) => e.code === 'SYMLINK_REJECTED');
      assert.equal(projectGlobalRel(f.dir),
        path.relative(f.homeAbs, f.globalAbs).split(path.sep).join('/'));
    } finally { cleanup(outside); }
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 divergence: disjoint local/global changes are both-sides divergence, fail-closed', () => {
  const f = mirroredFixture('716-disjoint', ({ dir }) => {
    writeFile(dir, `${STATE_REL}/a716.json`, 'a-base\n');
    writeFile(dir, `${STATE_REL}/b716.json`, 'b-base\n');
    return {};
  });
  try {
    // Baseline holds A and B; local modifies ONLY A, global ONLY B:
    // no per-file conflict, but BOTH sides diverged from baseline.
    writeFile(f.dir, `${STATE_REL}/a716.json`, 'a-local\n');
    writeFile(f.globalAbs, `${STATE_REL}/b716.json`, 'b-global\n');
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'local');
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    assert.equal(ctx.operationalState.divergence.status, 'diverged');
    assert.deepEqual(ctx.operationalState.divergence.localDiverged,
      [`${STATE_REL}/a716.json`]);
    assert.deepEqual(ctx.operationalState.divergence.globalDiverged,
      [`${STATE_REL}/b716.json`]);
    assert.deepEqual(ctx.operationalState.divergence.conflicts, []);
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    const beforeLocal = treeHashes(localState);
    const beforeGlobal = treeHashes(globalState);
    assert.throws(() => applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'blocked-716-disjoint',
      sourceRevision: 0, areaIds: [f.ws.areas[0].id],
      file: { rel: 'source716/blocked-disjoint.json', content: 'blocked' },
    }]), (e) => e.code === 'GLOBAL_STATE_DIVERGED');
    // Zero writes in either root.
    assert.deepEqual(treeHashes(localState), beforeLocal);
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
    assert.equal(fs.existsSync(path.join(localState, 'journal', 'head.json')), false);
    assert.equal(fs.existsSync(path.join(globalState, 'journal', 'head.json')), false);
    assert.equal(fs.existsSync(
      path.join(f.dir, 'source716', 'blocked-disjoint.json')), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 divergence: legal-hold place/release, ack and recover fail closed with zero writes', () => {
  const f = mirroredFixture('716-guards', ({ dir, ctxLocal, prepared }) => {
    const boundLocal = bindWorkspace(ctxLocal,
      { areaIds: prepared.workspace.areas.map((a) => a.id) });
    const mk = (label) => {
      const r = applyJournaledCreation(boundLocal, [{
        sourceKind: 'task', recordId: label, sourceRevision: 0,
        areaIds: [prepared.workspace.areas[0].id],
        file: { rel: `source716/${label}.json`, content: `${label}-bytes` },
      }]);
      assert.equal(r.status, 'committed');
      return r;
    };
    const opPlace = mk('place716');
    const opRelease = mk('release716');
    const opAck = mk('ack716');
    const opRecover = mk('recover716');
    // A hold placed pre-mirror exists in both trees at baseline.
    const held = placeJournalLegalHold(boundLocal, opRelease.operationId,
      HOLD_ACTOR);
    const ackEvent = getJournalEvent(boundLocal, opAck.operationId,
      opAck.eventIds[0]).event;
    const recoverDigest = getJournalOperation(boundLocal,
      opRecover.operationId).intentDigest;
    void dir;
    return { opPlace, opRelease, opAck, opRecover, held, ackEvent,
      recoverDigest };
  });
  try {
    const fake = { dir: f.dir, globalAbs: f.globalAbs };
    mutateLocalWorkspace(fake, (doc) => { doc.areas[0].name = 'Local side'; });
    mutateGlobalWorkspace(fake, (doc) => { doc.areas[0].name = 'Global side'; });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    const beforeLocal = treeHashes(localState);
    const beforeGlobal = treeHashes(globalState);
    const diverged = (e) => e.code === 'GLOBAL_STATE_DIVERGED';
    assert.throws(() => placeJournalLegalHold(bound, f.opPlace.operationId,
      HOLD_ACTOR), diverged);
    assert.throws(() => releaseJournalLegalHold(bound,
      f.opRelease.operationId, { owner: 'owner716', reference: 'case-716',
        reason: 'case closed 716', expectedHoldDigest: f.held.holdDigest }),
      diverged);
    assert.throws(() => ackJournalEvent(bound, f.opAck.operationId,
      f.ackEvent.eventId, ackEvidence(f.ackEvent)), diverged);
    assert.throws(() => recoverJournalOperation(bound,
      f.opRecover.operationId, { action: 'finalize-committed',
        expectedIntentDigest: f.recoverDigest, reason: '716 recovery' }),
      diverged);
    // Byte-identical trees in both roots after every blocked attempt.
    assert.deepEqual(treeHashes(localState), beforeLocal);
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 guards: without divergence legal-hold place/release, ack and recover work as before', () => {
  const f = setup('716-guards-ok');
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'in-sync');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const r = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'guard-ok-716', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source716/guard-ok.json', content: 'guard-ok-bytes' },
    }]);
    assert.equal(r.status, 'committed');
    const held = placeJournalLegalHold(bound, r.operationId, HOLD_ACTOR);
    assert.match(held.holdDigest, /^[0-9a-f]{64}$/);
    const released = releaseJournalLegalHold(bound, r.operationId, {
      owner: 'owner716', reference: 'case-716', reason: 'case closed 716',
      expectedHoldDigest: held.holdDigest });
    assert.equal(released.holdDigest, held.holdDigest);
    assert.equal(getJournalLegalHold(bound, r.operationId), null);
    const event = getJournalEvent(bound, r.operationId, r.eventIds[0]).event;
    ackJournalEvent(bound, r.operationId, event.eventId, ackEvidence(event));
    const digest = getJournalOperation(bound, r.operationId).intentDigest;
    const recovered = recoverJournalOperation(bound, r.operationId, {
      action: 'finalize-committed', expectedIntentDigest: digest,
      reason: '716 guard ok' });
    assert.equal(recovered.mode, 'applied');
    assert.equal(recovered.state, 'committed');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('716 doctor: malformed global-state fix prescribes restoration, not registration', () => {
  const f = setup('716-malformed-fix');
  try {
    fs.writeFileSync(path.join(f.globalAbs, 'mirror-baseline.json'),
      '{not json\n');
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'global-state-malformed');
    const check = doctorCheck(runDoctor(ctx), 'global-state');
    assert.ok(check);
    assert.equal(check.ok, false);
    assert.equal(check.severity, undefined);
    assert.equal(check.reason, 'global-state-malformed');
    assert.equal(check.errorCode, 'GLOBAL_STATE_MALFORMED');
    assert.match(check.fix, /restore|repair/i);
    assert.doesNotMatch(check.fix, /register/);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// Task 718: checkpoints.mjs (sealing/keys/rotation/verify) resolves under
// the operational root, not always under projectRoot. The logical rels
// stay identical; only the containment root switches with the env.
function statePaths(rootAbs) {
  const state = path.join(rootAbs, ...STATE_REL.split('/'));
  return {
    state,
    journal: path.join(state, 'journal'),
    checkpoints: path.join(state, 'journal', 'checkpoints.jsonl'),
    head: path.join(state, 'journal', 'head.json'),
    integrity: path.join(state, 'integrity'),
    key: path.join(state, 'integrity', 'journal-ed25519.key'),
    pub: path.join(state, 'integrity', 'journal-ed25519.pub'),
  };
}

test('718 checkpoints: with explicit home seal/keys/rotation/auto-seal write under the global root only', () => {
  const f = setup('718-checkpoint-global');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const created = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'sealed-718', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source718/sealed.json', content: 'sealed-bytes' },
    }]);
    assert.equal(created.status, 'committed');
    const global = statePaths(f.globalAbs);
    const local = statePaths(f.dir);
    const first = createJournalCheckpoint(bound,
      { at: '2026-12-12T00:00:00.000Z' });
    assert.equal(first.checkpointSeq, 0);
    assert.equal(fs.existsSync(global.checkpoints), true);
    assert.equal(fs.existsSync(global.key), true);
    assert.equal(fs.existsSync(global.pub), true);
    assert.equal(fs.existsSync(local.checkpoints), false);
    assert.equal(fs.existsSync(local.integrity), false);
    assert.equal(fs.existsSync(local.head), false);
    const verified = verifyJournalIntegrity(bound);
    assert.equal(verified.ok, true);
    assert.equal(verified.signed, true);
    assert.equal(verified.lastCheckpoint.digest, first.digest);
    const signing = journalSigningPublicKey(bound);
    assert.equal(signing.keyId, first.keyId);
    assert.equal(signing.rel, `${STATE_REL}/integrity/journal-ed25519.pub`);

    const rotation = rotateJournalSigningKey(bound,
      { at: '2026-12-12T01:00:00.000Z' });
    assert.equal(rotation.rotationPath,
      `${STATE_REL}/integrity/rotations/rotation-0000000000000000.json`);
    assert.equal(fs.existsSync(path.join(f.globalAbs,
      ...rotation.rotationPath.split('/'))), true);
    assert.equal(fs.existsSync(path.join(f.dir,
      ...rotation.rotationPath.split('/'))), false);
    assert.equal(fs.existsSync(path.join(global.integrity, 'keys',
      `${rotation.keyId}.key`)), true);
    assert.equal(fs.existsSync(path.join(local.integrity, 'keys',
      `${rotation.keyId}.key`)), false);
    assert.equal(verifyJournalIntegrity(bound).ok, true);
    const active = journalSigningPublicKey(bound);
    assert.equal(active.keyId, rotation.keyId);
    assert.equal(active.rel,
      `${STATE_REL}/integrity/keys/${rotation.keyId}.pub`);

    // Armed auto-seal: the next committed head seals under the global
    // root too (maybeEmitCheckpoint goes through the same resolution).
    const linesBefore = fs.readFileSync(global.checkpoints, 'utf8')
      .split('\n').filter(Boolean).length;
    const again = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'sealed-718-b', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source718/sealed-b.json', content: 'sealed-b' },
    }]);
    assert.equal(again.status, 'committed');
    const linesAfter = fs.readFileSync(global.checkpoints, 'utf8')
      .split('\n').filter(Boolean).length;
    assert.equal(linesAfter, linesBefore + 1);
    assert.equal(fs.existsSync(local.checkpoints), false);
    assert.equal(verifyJournalIntegrity(bound).ok, true);
    assert.equal(verifyJournalIntegrity(bound).signed, true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('718 checkpoints compat: without explicit home seal/keys stay local and the mirror is untouched', () => {
  const f = setup('718-checkpoint-compat');
  try {
    const bound = bindWorkspace(f.ctxLocal,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const globalBefore = treeHashes(f.globalAbs);
    const first = createJournalCheckpoint(bound,
      { at: '2026-12-12T00:00:00.000Z' });
    const local = statePaths(f.dir);
    const global = statePaths(f.globalAbs);
    assert.equal(fs.existsSync(local.checkpoints), true);
    assert.equal(fs.existsSync(local.key), true);
    assert.equal(fs.existsSync(local.pub), true);
    assert.equal(fs.existsSync(global.checkpoints), false);
    assert.equal(fs.existsSync(global.integrity), false);
    const verified = verifyJournalIntegrity(bound);
    assert.equal(verified.ok, true);
    assert.equal(verified.signed, true);
    assert.equal(verified.lastCheckpoint.digest, first.digest);
    assert.deepEqual(treeHashes(f.globalAbs), globalBefore);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('718 checkpoints divergence: both-sides divergence fails closed before any write, reads stay local', () => {
  const f = setup('718-checkpoint-diverged');
  try {
    mutateLocalWorkspace(f, (doc) => { doc.areas[0].name = 'Local side'; });
    mutateGlobalWorkspace(f, (doc) => { doc.areas[0].name = 'Global side'; });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    const beforeLocal = treeHashes(localState);
    const beforeGlobal = treeHashes(globalState);
    const diverged = (e) => e.code === 'GLOBAL_STATE_DIVERGED';
    assert.throws(() => createJournalCheckpoint(bound), diverged);
    assert.throws(() => rotateJournalSigningKey(bound), diverged);
    // Reads keep the declared local fallback (716): verify reports the
    // local (empty) checkpoint state instead of throwing.
    const verified = verifyJournalIntegrity(bound);
    assert.equal(verified.ok, false);
    assert.equal(verified.signed, false);
    assert.deepEqual(treeHashes(localState), beforeLocal);
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
    assert.equal(fs.existsSync(statePaths(f.dir).checkpoints), false);
    assert.equal(fs.existsSync(statePaths(f.globalAbs).checkpoints), false);
    assert.equal(fs.existsSync(statePaths(f.dir).integrity), false);
    assert.equal(fs.existsSync(statePaths(f.globalAbs).integrity), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('718 checkpoints malformed: malformed global home fails closed before writing', () => {
  const f = setup('718-checkpoint-malformed');
  try {
    fs.writeFileSync(path.join(f.globalAbs, 'mirror-baseline.json'),
      '{not json\n');
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'global-state-malformed');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    assert.throws(() => createJournalCheckpoint(bound),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
    assert.equal(fs.existsSync(statePaths(f.dir).checkpoints), false);
    assert.equal(fs.existsSync(statePaths(f.globalAbs).checkpoints), false);
    assert.equal(fs.existsSync(statePaths(f.dir).integrity), false);
    assert.equal(fs.existsSync(statePaths(f.globalAbs).integrity), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// Task 719: SIEM checkpoint scan, journal scan (telemetry/SIEM) and the
// create-only anchor/SIEM destinations resolve under the OPERATIONAL root
// (716 primitive), not always under projectRoot. The SIEM header declares
// the scanned root logically (source/reason/stateRel, never an absolute
// path) only under an explicit home, so no-env bytes stay identical.
// Telemetry destination stays pilot-export/ in the project by design.

function integrityFiles(rootAbs) {
  const dir = path.join(rootAbs, ...STATE_REL.split('/'), 'integrity');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.startsWith('siem-') || name.startsWith('anchor-'));
}

function checkpointLines(rootAbs) {
  const abs = statePaths(rootAbs).checkpoints;
  if (!fs.existsSync(abs)) return [];
  return fs.readFileSync(abs, 'utf8').split('\n').filter(Boolean)
    .map((line) => JSON.parse(line));
}

test('719 siem: global checkpoints are scanned (not stale local copy), header declares the root, destination is global-only', () => {
  const f = mirroredFixture('719-siem-global', ({ ctxLocal, prepared }) => {
    const boundLocal = bindWorkspace(ctxLocal,
      { areaIds: prepared.workspace.areas.map((a) => a.id) });
    applyJournaledCreation(boundLocal, [{
      sourceKind: 'task', recordId: 'siem-719', sourceRevision: 0,
      areaIds: [prepared.workspace.areas[0].id],
      file: { rel: 'source719/a.json', content: 'a-719' },
    }]);
    createJournalCheckpoint(boundLocal,
      { at: '2026-12-12T00:00:00.000Z' });
    return {};
  });
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    // Post-mirror global-only operation + checkpoint: a local-scan
    // export is stale (it would miss both the new event and seq 1).
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-719-global', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/g.json', content: 'g-719' },
    }]);
    // Armed key (mirrored pre-mirror) auto-seals this head globally
    // (718): seq 1 exists only in the global tree, at a new head.
    // Declared in 719 and fixed by 721: two checkpoints sealing the
    // same head (auto-seal on commit plus an explicit checkpoint at an
    // unchanged head) appended duplicate (sequence, type) checkpoint
    // records that verifyJournalSiemExport rejected (sequence-range);
    // appendCheckpointLocked now dedupes by sealing identity
    // (headSequence + chainHead) and returns the existing record — see
    // the 721 same-head tests below. This scenario still seals a new
    // head per checkpoint to isolate the 719 root behavior.
    const secondDigest = canonicalDigest(
      checkpointLines(f.globalAbs).at(-1).checkpoint);
    assert.equal(checkpointLines(f.dir).length, 1);
    assert.equal(checkpointLines(f.globalAbs).length, 2);

    const prepared = prepareJournalSiemExport(bound);
    const lines = prepared.text.trimEnd().split('\n')
      .map((line) => JSON.parse(line));
    const header = lines[0];
    assert.deepEqual(header.operational, {
      source: 'global', reason: 'global-ahead', stateRel: STATE_REL,
    });
    assert.equal(JSON.stringify(header).includes(f.globalAbs), false);
    assert.equal(verifyJournalSiemExport(prepared.text).ok, true);
    // Tampered declaration fails offline verification.
    const tampered = lines.map((line) => ({ ...line }));
    tampered[0] = { ...tampered[0],
      operational: { ...tampered[0].operational, source: 'elsewhere' } };
    const tamperedText = tampered.map((line) => JSON.stringify(line))
      .join('\n') + '\n';
    assert.equal(verifyJournalSiemExport(tamperedText).ok, false);
    const records = lines.filter((line) => line.recordType === 'checkpoint');
    assert.ok(records.some((r) => r.checkpointSequence === 1
      && r.checkpointDigest === secondDigest
      && r.result === 'verified'));
    assert.equal(header.anchor.checkpointDigest,
      buildJournalAnchor(bound).checkpointDigest);

    const model = buildJournalSiemExport(bound);
    assert.deepEqual(model.operational, header.operational);
    const written = writeJournalSiemExport(bound);
    assert.equal(written.created, true);
    assert.equal(written.path.startsWith(`${STATE_REL}/integrity/siem-`), true);
    assert.equal(fs.existsSync(
      path.join(f.globalAbs, ...written.path.split('/'))), true);
    assert.equal(fs.existsSync(
      path.join(f.dir, ...written.path.split('/'))), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// Task 721 reproducer (red before the fix): an armed journal auto-seals
// on commit (maybeEmitCheckpoint); an explicit createJournalCheckpoint
// at the unchanged head appended a duplicate (sequence, type) checkpoint
// record, and verifyJournalSiemExport rejected that self-produced
// export (sequence-range). Sealing the same head must be idempotent:
// no new record, the existing record is returned declared, a distinct
// head still appends, and the export verifies.
test('721 siem idempotency: auto-seal plus explicit checkpoint on the same head keeps one record and a verifiable export', () => {
  const f = setup('721-siem-same-head');
  try {
    const bound = bindWorkspace(f.ctxLocal,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-721', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source721/a.json', content: 'a-721' },
    }]);
    const first = createJournalCheckpoint(bound,
      { at: '2026-12-12T09:00:00.000Z' });
    assert.equal(first.checkpointSeq, 0);
    // Armed key: this commit auto-seals the new head (checkpointSeq 1).
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-721-b', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source721/b.json', content: 'b-721' },
    }]);
    let lines = checkpointLines(f.dir);
    assert.equal(lines.length, 2);
    assert.equal(lines[1].checkpoint.checkpointSeq, 1);
    const autoDigest = canonicalDigest(lines[1].checkpoint);
    // Explicit seal of the SAME head: idempotent, returns the existing
    // auto-sealed record without appending a duplicate.
    const again = createJournalCheckpoint(bound,
      { at: '2026-12-12T09:05:00.000Z' });
    assert.equal(again.checkpointSeq, 1);
    assert.equal(again.digest, autoDigest);
    lines = checkpointLines(f.dir);
    assert.equal(lines.length, 2);
    // A distinct head still appends normally (auto-seal on commit).
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-721-c', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source721/c.json', content: 'c-721' },
    }]);
    assert.equal(checkpointLines(f.dir).length, 3);
    const prepared = prepareJournalSiemExport(bound);
    const verified = verifyJournalSiemExport(prepared.text);
    assert.equal(verified.ok, true);
    assert.equal(
      verified.checks.find((c) => c.name === 'sequence-range')?.ok, true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('721 siem idempotency global: dedupe operates under the operational root like the append', () => {
  const f = setup('721-siem-global-same-head');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-721g', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source721/g.json', content: 'g-721' },
    }]);
    const first = createJournalCheckpoint(bound,
      { at: '2026-12-12T09:10:00.000Z' });
    assert.equal(first.checkpointSeq, 0);
    assert.equal(checkpointLines(f.globalAbs).length, 1);
    assert.equal(checkpointLines(f.dir).length, 0);
    // Armed: next commit auto-seals globally at a new head.
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-721g-b', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source721/g2.json', content: 'g2-721' },
    }]);
    let lines = checkpointLines(f.globalAbs);
    assert.equal(lines.length, 2);
    assert.equal(lines[1].checkpoint.checkpointSeq, 1);
    const autoDigest = canonicalDigest(lines[1].checkpoint);
    const again = createJournalCheckpoint(bound,
      { at: '2026-12-12T09:15:00.000Z' });
    assert.equal(again.checkpointSeq, 1);
    assert.equal(again.digest, autoDigest);
    assert.equal(checkpointLines(f.globalAbs).length, 2);
    assert.equal(checkpointLines(f.dir).length, 0);
    const prepared = prepareJournalSiemExport(bound);
    assert.equal(JSON.parse(prepared.text.trimEnd().split('\n')[0])
      .operational.source, 'global');
    assert.equal(verifyJournalSiemExport(prepared.text).ok, true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 siem tamper: coherent operational tampering, foreign stateRel and field removal all break verification', () => {
  const f = setup('719-siem-tamper');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-719t', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/t.json', content: 't-719' },
    }]);
    createJournalCheckpoint(bound, { at: '2026-12-12T07:00:00.000Z' });
    const prepared = prepareJournalSiemExport(bound);
    assert.equal(verifyJournalSiemExport(prepared.text).ok, true);
    const lines = prepared.text.trimEnd().split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines[0].operational.source, 'global');
    const render = (ls) => `${ls.map((l) => JSON.stringify(l)).join('\n')}\n`;
    const check = (result, name) => result.checks
      .find((c) => c.name === name)?.ok;
    // (1) Coherent but foreign (source, reason) pair: schema-valid,
    // so only the digest (which must bind operational) can reject it.
    const coherent = lines.map((l) => ({ ...l }));
    coherent[0] = { ...coherent[0], operational: {
      source: 'local', reason: 'local-ahead-stale-mirror',
      stateRel: STATE_REL,
    } };
    const coherentResult = verifyJournalSiemExport(render(coherent));
    assert.equal(check(coherentResult, 'header-schema'), true);
    assert.equal(check(coherentResult, 'content-digest'), false);
    assert.equal(coherentResult.ok, false);
    // (2) Another canonical stateRel under the emitter's own pair.
    const foreign = lines.map((l) => ({ ...l }));
    foreign[0] = { ...foreign[0], operational: {
      ...foreign[0].operational, stateRel: '.scopegrain/other-state',
    } };
    const foreignResult = verifyJournalSiemExport(render(foreign));
    assert.equal(check(foreignResult, 'header-schema'), true);
    assert.equal(check(foreignResult, 'content-digest'), false);
    assert.equal(foreignResult.ok, false);
    // (3) Removing the declaration the emitter included.
    const removed = lines.map((l) => ({ ...l }));
    delete removed[0].operational;
    const removedResult = verifyJournalSiemExport(render(removed));
    assert.equal(check(removedResult, 'header-schema'), true);
    assert.equal(check(removedResult, 'content-digest'), false);
    assert.equal(removedResult.ok, false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 siem compat: without explicit home the export stays byte-identical to the pre-719 digest, and adding operational breaks it', () => {
  const f = setup('719-siem-compat');
  try {
    const bound = bindWorkspace(f.ctxLocal,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-719c', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/c2.json', content: 'c2-719' },
    }]);
    createJournalCheckpoint(bound, { at: '2026-12-12T08:00:00.000Z' });
    const model = buildJournalSiemExport(bound);
    assert.equal(model.operational, undefined);
    // (5) Pre-719 formula and header shape, no re-recorded goldens:
    // digest over the old content and exactly the old header keys.
    assert.equal(model.contentDigest, canonicalDigest({
      schemaVersion: 1,
      artifactType: 'scopegrain-journal-siem',
      range: model.range,
      anchor: model.anchor,
      verification: model.verification,
      records: model.records,
    }));
    const prepared = prepareJournalSiemExport(bound);
    const rebuilt = prepareJournalSiemExport(bound);
    assert.equal(rebuilt.text, prepared.text);
    const lines = prepared.text.trimEnd().split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(Object.keys(lines[0]).sort(), [
      'anchor', 'anchorArtifact', 'artifactType', 'contentDigest',
      'exporter', 'format', 'range', 'recordType', 'schemaVersion',
      'verification',
    ].sort());
    assert.equal(verifyJournalSiemExport(prepared.text).ok, true);
    // (4) Adding a coherent declaration to a no-env export breaks it.
    const added = lines.map((l) => ({ ...l }));
    added[0] = { ...added[0], operational: {
      source: 'local', reason: 'local-ahead-stale-mirror',
      stateRel: STATE_REL,
    } };
    const addedText = `${added.map((l) => JSON.stringify(l)).join('\n')}\n`;
    const addedResult = verifyJournalSiemExport(addedText);
    assert.equal(addedResult.checks
      .find((c) => c.name === 'header-schema')?.ok, true);
    assert.equal(addedResult.checks
      .find((c) => c.name === 'content-digest')?.ok, false);
    assert.equal(addedResult.ok, false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 siem: with global-only journal state the scan does not die on a missing local checkpoints file', () => {
  const f = setup('719-siem-enoent');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'siem-719b', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/b.json', content: 'b-719' },
    }]);
    const cp = createJournalCheckpoint(bound,
      { at: '2026-12-12T02:00:00.000Z' });
    assert.equal(fs.existsSync(statePaths(f.dir).checkpoints), false);
    const prepared = prepareJournalSiemExport(bound);
    const lines = prepared.text.trimEnd().split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines.filter((l) => l.recordType === 'journal-event')
      .length, 1);
    assert.ok(lines.some((l) => l.recordType === 'checkpoint'
      && l.checkpointDigest === cp.digest));
    assert.equal(lines[0].operational.source, 'global');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 telemetry: journal scan reads the operational root while the pilot-export destination stays in the project', () => {
  const f = setup('719-telemetry-global');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'telemetry-719', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/c.json', content: 'c-719' },
    }]);
    const taskId = '22222222-2222-2222-2222-222222222222';
    writeJson(f.dir, `${f.ctxLocal.config.paths.tasks}/${taskId}.json`, {
      schemaVersion: 1, id: taskId, title: 't719', contract: 'c719',
      authorContext: 'a719', scope: [], state: 'CLOSE', revision: 1,
      createdAt: '2026-01-01T10:15:00.000Z',
      updatedAt: '2026-01-01T12:30:00.000Z',
      history: [
        { at: '2026-01-01T10:15:00.000Z', event: 'created',
          state: 'PLAN', revision: 0 },
        { at: '2026-01-01T12:30:00.000Z', event: 'transition',
          from: 'PLAN', to: 'CLOSE', revision: 1 },
      ],
    });
    const artifact = buildPilotTelemetry(ctx, bound);
    assert.equal(artifact.source.journalOperations, 1);
    assert.equal(artifact.totals.journal.events, 1);
    const written = writePilotTelemetryExport(ctx, bound);
    assert.equal(written.path.startsWith('pilot-export/telemetry-'), true);
    assert.equal(fs.existsSync(
      path.join(f.dir, ...written.path.split('/'))), true);
    assert.equal(fs.existsSync(path.join(f.globalAbs, 'pilot-export')), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 anchor: create-only destination resolves under the global root only', () => {
  const f = setup('719-anchor-global');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'anchor-719', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/d.json', content: 'd-719' },
    }]);
    createJournalCheckpoint(bound, { at: '2026-12-12T03:00:00.000Z' });
    const prepared = prepareJournalAnchorExport(bound);
    assert.equal(prepared.abs.startsWith(f.globalAbs + path.sep), true);
    const written = writeJournalAnchorExport(bound);
    assert.equal(written.created, true);
    assert.equal(fs.existsSync(
      path.join(f.globalAbs, ...written.path.split('/'))), true);
    assert.equal(fs.existsSync(statePaths(f.dir).integrity), false);
    assert.deepEqual(integrityFiles(f.dir), []);
    assert.equal(integrityFiles(f.globalAbs).length, 1);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 exports divergence: both-sides divergence fails closed typed and writes no partial export in either root', () => {
  const f = mirroredFixture('719-diverged', ({ ctxLocal, prepared }) => {
    const boundLocal = bindWorkspace(ctxLocal,
      { areaIds: prepared.workspace.areas.map((a) => a.id) });
    applyJournaledCreation(boundLocal, [{
      sourceKind: 'task', recordId: 'diverged-719', sourceRevision: 0,
      areaIds: [prepared.workspace.areas[0].id],
      file: { rel: 'source719/e.json', content: 'e-719' },
    }]);
    createJournalCheckpoint(boundLocal,
      { at: '2026-12-12T04:00:00.000Z' });
    return {};
  });
  try {
    const globalBound = bindWorkspace(f.ctxGlobal(),
      { areaIds: f.ws.areas.map((a) => a.id) });
    createJournalCheckpoint(globalBound,
      { at: '2026-12-12T05:00:00.000Z' });
    const fake = { dir: f.dir, globalAbs: f.globalAbs };
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    mutateLocalWorkspace(fake, (doc) => { doc.areas[0].name = 'Local side'; });
    mutateGlobalWorkspace(fake,
      (doc) => { doc.areas[0].name = 'Global side'; });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const beforeLocal = treeHashes(localState);
    const beforeGlobal = treeHashes(globalState);
    const diverged = (e) => e.code === 'GLOBAL_STATE_DIVERGED';
    assert.throws(() => buildJournalSiemExport(bound), diverged);
    assert.throws(() => writeJournalSiemExport(bound), diverged);
    assert.throws(() => writeJournalAnchorExport(bound), diverged);
    assert.throws(() => buildPilotTelemetry(ctx, bound), diverged);
    assert.deepEqual(treeHashes(localState), beforeLocal);
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
    assert.deepEqual(integrityFiles(f.dir), []);
    assert.deepEqual(integrityFiles(f.globalAbs), []);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('719 exports malformed: malformed global home fails closed typed (GLOBAL_STATE_MALFORMED) with no export written', () => {
  const f = setup('719-malformed');
  try {
    const ctx0 = f.ctxGlobal();
    const bound0 = bindWorkspace(ctx0,
      { areaIds: f.ws.areas.map((a) => a.id) });
    applyJournaledCreation(bound0, [{
      sourceKind: 'task', recordId: 'malformed-719', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'source719/f.json', content: 'f-719' },
    }]);
    createJournalCheckpoint(bound0, { at: '2026-12-12T06:00:00.000Z' });
    fs.writeFileSync(path.join(f.globalAbs, 'mirror-baseline.json'),
      '{not json\n');
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'global-state-malformed');
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const malformed = (e) => e.code === 'GLOBAL_STATE_MALFORMED';
    assert.throws(() => writeJournalSiemExport(bound), malformed);
    assert.throws(() => writeJournalAnchorExport(bound), malformed);
    assert.deepEqual(integrityFiles(f.dir), []);
    assert.deepEqual(integrityFiles(f.globalAbs), []);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- 720: VantaDB lease + lifecycle journalStatus under the operational root ---

function fakeBackend720() {
  const values = new Map();
  const calls = [];
  const absent = { isError: true, content: [{ type: 'text', text: JSON.stringify({
    code: -32004, message: 'not found',
    data: { code: 'VANTADB_NOT_FOUND', retriable: false },
  }) }] };
  const record = (namespace, name, payload) => {
    const value = { namespace, key: name, payload };
    return { structuredContent: value,
      content: [{ type: 'text', text: JSON.stringify(value) }] };
  };
  const invoke = async (request) => {
    calls.push(structuredClone(request));
    const { name, arguments: args } = request;
    const id = `${args.namespace}\0${args.key}`;
    if (name === 'memory_get') {
      return values.has(id) ? record(args.namespace, args.key, values.get(id)) : absent;
    }
    assert.equal(name, 'memory_put');
    values.set(id, args.payload);
    return record(args.namespace, args.key, args.payload);
  };
  return { values, calls, invoke };
}

function sameAbs720(a, b) {
  return fs.realpathSync(a) === fs.realpathSync(b);
}

function withHomeEnv720(home, fn) {
  const prev = process.env.SCOPEGRAIN_HOME;
  process.env.SCOPEGRAIN_HOME = home;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.SCOPEGRAIN_HOME;
    else process.env.SCOPEGRAIN_HOME = prev;
  }
}

test('720 journalStatus: explicit home global-ahead reflects the global journal, not a blind local adoptable', () => {
  const f = setup('720-journal-global');
  try {
    // Global-only divergent journal: an active head exists only under
    // the global subtree; the local journal is absent. The global
    // workspace also gains a second area so the probe root is
    // observable. Both are global-only divergence vs the baseline, so
    // the kernel (716 arbitration) reads global -- the preview must
    // say the same, never 'adoptable' off the absent local journal.
    writeJson(f.globalAbs, `${STATE_REL}/journal/head.json`, {
      schemaVersion: 1, lastSequence: 3,
      activeOperation: { operationId: '11111111-2222-3333-4444-555555555555',
        intentDigest: 'a'.repeat(64) },
    });
    mutateGlobalWorkspace(f, (doc) => {
      doc.areas.push({ id: crypto.randomUUID(), key: 'beta', name: 'Beta' });
    });
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    const beforeLocal = treeHashes(localState);
    const beforeGlobal = treeHashes(globalState);
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global'); // kernel arbitration sanity
    // CLI-default plumbing: prepareAdopt reads the explicit process env.
    const plain = withHomeEnv720(f.home, () => prepareAdopt(f.dir));
    assert.equal(plain.journalState, 'active');
    assert.equal(plain.status, 'attention');
    assert.equal(plain.workspace.areas, 2);
    assert.ok(plain.operationalState);
    assert.equal(plain.operationalState.source, 'global');
    assert.equal(plain.operationalState.reason, 'global-ahead');
    assert.ok(sameAbs720(plain.operationalState.rootAbs, f.globalAbs));
    // Explicit ctx and explicit env plumbing agree with the kernel root.
    for (const report of [
      prepareAdopt(f.dir, { ctx }),
      prepareAdopt(f.dir, { env: { SCOPEGRAIN_HOME: f.home } }),
    ]) {
      assert.equal(report.journalState, 'active');
      assert.equal(report.status, 'attention');
      assert.equal(report.workspace.areas, 2);
      assert.equal(report.operationalState.source, 'global');
      assert.ok(sameAbs720(report.operationalState.rootAbs, f.globalAbs));
    }
    // The preview stays read-only under both roots.
    assert.deepEqual(treeHashes(localState), beforeLocal);
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
    // Compat: without an explicit home the local preview is unchanged,
    // including the report shape (no additive operationalState field).
    const local = prepareAdopt(f.dir);
    assert.equal(local.journalState, 'absent');
    assert.equal(local.status, 'adoptable');
    assert.equal(local.workspace.areas, 1);
    assert.ok(!Object.hasOwn(local, 'operationalState'));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('720 journalStatus: both-sides divergence is declared and never adoptable blindly', () => {
  const f = setup('720-journal-diverged');
  try {
    mutateLocalWorkspace(f, (doc) => { doc.areas[0].name = 'Local side'; });
    mutateGlobalWorkspace(f, (doc) => { doc.areas[0].name = 'Global side'; });
    writeJson(f.globalAbs, `${STATE_REL}/journal/head.json`, {
      schemaVersion: 1, lastSequence: 1,
      activeOperation: { operationId: '11111111-2222-3333-4444-555555555555',
        intentDigest: 'a'.repeat(64) },
    });
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    const report = withHomeEnv720(f.home, () => prepareAdopt(f.dir));
    // Kernel reads resolve locally under the declared fallback, so the
    // reported journal is the local (absent) one -- but adopting must
    // not proceed blindly while writes are suspended by divergence.
    assert.equal(report.status, 'attention');
    assert.equal(report.journalState, 'absent');
    assert.ok(report.issues.some((i) => i.code === 'GLOBAL_STATE_DIVERGED'));
    assert.ok(report.operationalState);
    assert.equal(report.operationalState.reason, 'diverged-fallback-local');
    assert.ok(sameAbs720(report.operationalState.rootAbs, f.dir));
    assert.equal(prepareAdopt(f.dir,
      { env: { SCOPEGRAIN_HOME: f.home } }).status, 'attention');
    assert.equal(prepareAdopt(f.dir, { ctx }).status, 'attention');
    assert.throws(() => prepareAdopt(f.dir,
      { env: { SCOPEGRAIN_HOME: f.home }, ctx }),
      (e) => e.code === 'LIFECYCLE_INVALID_INPUT');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('720 lease: global-only drain succeeds with the lease at the shared home, never the local journal', async () => {
  const f = setup('720-lease-global-only');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const issued = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'lease-720', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'records/lease-720.json', content: 'lease-720' },
    }]);
    assert.equal(issued.status, 'committed');
    const localJournal = path.join(f.dir, ...STATE_REL.split('/'), 'journal');
    // Global-only journal: nothing was ever created locally. A lease
    // resolved under the project root would ENOENT here (no mkdir).
    assert.ok(!fs.existsSync(localJournal));
    const b = fakeBackend720();
    const original = b.invoke;
    let leaseAtHomeDuring = null;
    let leaseLocalDuring = null;
    b.invoke = async (request) => {
      leaseAtHomeDuring = fs.existsSync(
        path.join(f.homeAbs, '.vantadb-projection.lock'));
      leaseLocalDuring = fs.existsSync(
        path.join(localJournal, '.vantadb-projection.lock'));
      return original(request);
    };
    const report = await createVantaDBProjector(bound,
      { backendId: 'fixture720', invoke: b.invoke }).drain();
    assert.deepEqual(report.acknowledgedEventIds, issued.eventIds);
    assert.equal(report.failure, null);
    assert.equal(leaseAtHomeDuring, true);
    assert.equal(leaseLocalDuring, false);
    assert.ok(!fs.existsSync(path.join(f.homeAbs, '.vantadb-projection.lock')));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('720 lease: two distinct project roots sharing one home exclude each other', async () => {
  const home = makeTempDir('sg720-shared-home');
  const mk = (name, recordId) => {
    const dir = makeTempDir(name);
    writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
    enrollVantaDBFixture(dir, '.scopegrain/config.json');
    const ctxLocal = resolveContext({ project: dir, env: LOCAL_ENV });
    const prepared = prepareWorkspace(ctxLocal, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [prepared.file]);
    // Isolate contention from ENOENT (covered by the test above): the
    // local journal dirs exist (empty) before mirroring.
    fs.mkdirSync(path.join(dir, ...STATE_REL.split('/'), 'journal'),
      { recursive: true });
    registerAndMirrorGlobalProject(fs.realpathSync(home), dir,
      { stateRel: STATE_REL });
    const ctx = resolveContext({ project: dir, env: { SCOPEGRAIN_HOME: home } });
    const bound = bindWorkspace(ctx,
      { areaIds: prepared.workspace.areas.map((a) => a.id) });
    const issued = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId, sourceRevision: 0,
      areaIds: [prepared.workspace.areas[0].id],
      file: { rel: `records/${recordId}.json`, content: recordId },
    }]);
    assert.equal(issued.status, 'committed');
    return { dir, bound, issued };
  };
  const a = mk('720-lease-root-a', 'lease-a');
  const b = mk('720-lease-root-b', 'lease-b');
  const homeAbs = fs.realpathSync(home);
  let resume;
  let enteredResolve;
  const entered = new Promise((resolve) => { enteredResolve = resolve; });
  const released = new Promise((resolve) => { resume = resolve; });
  const backendA = fakeBackend720();
  const originalA = backendA.invoke;
  let first = true;
  let leaseHomeDuring = null;
  backendA.invoke = async (request) => {
    if (first) {
      first = false;
      leaseHomeDuring = fs.existsSync(
        path.join(homeAbs, '.vantadb-projection.lock'));
      enteredResolve();
      await released;
    }
    return originalA(request);
  };
  let draining;
  try {
    draining = createVantaDBProjector(a.bound,
      { backendId: 'fixture720', invoke: backendA.invoke }).drain();
    let timer;
    try {
      await Promise.race([entered, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('invoker A not reached')), 10000);
      })]);
    } finally { clearTimeout(timer); }
    assert.equal(leaseHomeDuring, true);
    const backendB = fakeBackend720();
    const projectorB = createVantaDBProjector(b.bound,
      { backendId: 'fixture720', invoke: backendB.invoke });
    await assert.rejects(projectorB.drain(),
      (e) => e.code === 'BRAIN_SYNC_LOCKED');
    assert.equal(backendB.calls.length, 0);
    resume();
    const reportA = await draining;
    assert.deepEqual(reportA.acknowledgedEventIds, a.issued.eventIds);
    assert.equal(reportA.failure, null);
    // Once A releases the shared lease, B drains its own global journal.
    const reportB = await projectorB.drain();
    assert.deepEqual(reportB.acknowledgedEventIds, b.issued.eventIds);
    assert.equal(reportB.failure, null);
  } finally {
    resume();
    if (draining) { try { await draining; } catch { /* already asserted above */ } }
    cleanup(a.dir); cleanup(b.dir); cleanup(home);
  }
});

// --- 722: lease location fails closed on incoherent globalStateAbs ---
// leaseLocation is exported for this regression test: the incoherence is
// unreachable via resolveWorkspaceState today (paths.mjs builds
// globalStateAbs deterministically from projectGlobalRel(projectRoot)),
// so the only honest forcing seam is the loc handed to the lease. The
// production path is acquireLease -> leaseLocation as its first step,
// before mkdirpVerified/open wx and before withLease runs any remote
// action, so a throw here proves zero lease created and zero remote
// calls -- while the pre-722 fallback silently returned the per-project
// lease path a future caller would have acquired and synced under.
test('722 lease incoherence: forged globalStateAbs fails closed typed with no lease and no remote call', async () => {
  const f = setup('722-lease-incoherent');
  try {
    const ctx = f.ctxGlobal();
    const bound = bindWorkspace(ctx,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const issued = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'lease-722', sourceRevision: 0,
      areaIds: [f.ws.areas[0].id],
      file: { rel: 'records/lease-722.json', content: 'lease-722' },
    }]);
    assert.equal(issued.status, 'committed');
    const b = fakeBackend720();
    // Constructing the projector resolves the workspace but must not
    // touch the backend or create any lease by itself.
    const projector = createVantaDBProjector(bound,
      { backendId: 'fixture722', invoke: b.invoke });
    assert.equal(typeof projector.drain, 'function');
    assert.equal(b.calls.length, 0);
    const loc = resolveWorkspaceState(bound);
    assert.equal(loc.operationalSource, 'global');
    // Coherent path unchanged (720): lease at the shared home root.
    const coherent = leaseLocation(loc);
    assert.ok(sameAbs720(coherent.rootAbs, f.homeAbs));
    assert.equal(path.basename(coherent.abs), '.vantadb-projection.lock');
    assert.ok(sameAbs720(path.dirname(coherent.abs), f.homeAbs));
    const homeLease = path.join(f.homeAbs, '.vantadb-projection.lock');
    const subtreeLease = path.join(f.globalAbs, ...STATE_REL.split('/'),
      'journal', '.vantadb-projection.lock');
    const localLease = path.join(f.dir, ...STATE_REL.split('/'),
      'journal', '.vantadb-projection.lock');
    const globalState = path.join(f.globalAbs, ...STATE_REL.split('/'));
    const localState = path.join(f.dir, ...STATE_REL.split('/'));
    const beforeGlobal = treeHashes(globalState);
    const beforeLocal = treeHashes(localState);
    // Forced incoherence: same depth, same 'projects' parent, but the
    // subtree hex belongs to a different project root, so
    // globalStateAbs does not match projectGlobalRel(projectRoot).
    const otherHex = projectGlobalRel(path.join(f.dir, 'other')).split('/').at(-1);
    const forgedAbs = path.join(path.dirname(f.globalAbs), otherHex,
      ...STATE_REL.split('/'));
    assert.throws(() => leaseLocation({ ...loc, globalStateAbs: forgedAbs }),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
    // A global source with no globalStateAbs at all is incoherent too.
    assert.throws(() => leaseLocation({ ...loc, globalStateAbs: null }),
      (e) => e.code === 'GLOBAL_STATE_MALFORMED');
    // Zero effects: no remote call, no lease at the home, subtree or
    // local fallback locations, and both state trees byte-identical.
    assert.equal(b.calls.length, 0);
    assert.ok(!fs.existsSync(homeLease));
    assert.ok(!fs.existsSync(subtreeLease));
    assert.ok(!fs.existsSync(localLease));
    assert.deepEqual(treeHashes(globalState), beforeGlobal);
    assert.deepEqual(treeHashes(localState), beforeLocal);
  } finally { cleanup(f.dir); cleanup(f.home); }
});
