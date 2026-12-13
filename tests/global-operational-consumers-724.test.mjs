// SPDX-License-Identifier: Apache-2.0
// Task 724: second batch of paths.state consumers adopts the operational
// root (716 primitive). With SCOPEGRAIN_HOME in a disposable fixture home
// and the project registered+mirrored, risk holds, structure/catalog
// caches, API queries, programmed records, sessions (legacy + owned + CLI
// seam), plan conclusions/runs, rules trail, savepoints, the worktree
// registry, verify store, review/task session reads and owned-store
// prepare containment resolve under the global subtree; writers fail
// closed typed under both-sides divergence. Lifecycle uninstall walks
// stay checkout-local BY DESIGN (declared pin at the end). Without
// explicit env every path stays local (existing suites pin that).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { registerAndMirrorGlobalProject } from '../src/core/paths.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { concludePlan } from '../src/core/plans/conclude.mjs';
import { recordPlanRun } from '../src/core/plans/plan-run.mjs';
import { createOwnedPlanStore } from '../src/core/plans/owned-store.mjs';
import {
  appendRiskHold, listRiskHolds, releaseRiskHold,
} from '../src/hosts/gate-proposal.mjs';
import {
  readStructureIndex, refreshStructureIndex, structureStatus,
  writeStructureIndex,
} from '../src/discovery/structure.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { createApiQueries } from '../src/api/queries/index.mjs';
import { writeProgrammedRecord } from '../src/cli/programmed.mjs';
import {
  createOwnedSessionStore, getSession, prepareSession, recordSession,
  sessionsDirAbs,
} from '../src/core/sessions.mjs';
import { applyRuleProposalDraft } from '../src/core/rules.mjs';
import {
  readVerifiedSavepoint, saveSavepoint,
} from '../src/core/savepoints.mjs';
import {
  applyWorktreeCreate, listWorktrees,
} from '../src/core/worktree.mjs';
import { journalVerifyRun } from '../src/core/verify-runs.mjs';
import {
  applyAddCommand, listVerifyCommands,
} from '../src/core/verify-commands.mjs';
import { inspectReviewIndependence } from '../src/core/review-independence.mjs';
import {
  createOwnedTaskStore, evaluateTaskRepair,
} from '../src/core/transition.mjs';
import {
  deriveTaskOutcome, listTerminalTaskOutcomes,
} from '../src/core/outcomes.mjs';
import { createOwnedSpecificationStore } from '../src/core/owned-specifications.mjs';
import { prepareUninstall } from '../src/core/lifecycle.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { cmdSession } from '../src/cli/session.mjs';
import { cmdAdopt } from '../src/cli/lifecycle.mjs';
import { seedState } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, bootstrappedCtx, cleanup, enrollVantaDBFixture,
  makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const LOCAL_ENV = { SCOPEGRAIN_HOME: '' };
const STATE_REL = '.scopegrain/state';
const diverged = (e) => e.code === 'GLOBAL_STATE_DIVERGED';

function mirroredFixture(name, beforeMirror = () => ({})) {
  const dir = makeTempDir(name);
  const home = makeTempDir('sg724-home');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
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

function stateAbs(rootAbs, rel) {
  return path.join(rootAbs, ...rel.split('/'));
}

function divergeBothSides(f) {
  for (const rootAbs of [f.dir, f.globalAbs]) {
    const abs = stateAbs(rootAbs, `${STATE_REL}/workspace.json`);
    const doc = JSON.parse(fs.readFileSync(abs, 'utf8'));
    doc.areas[0].name = rootAbs === f.dir ? 'Local side' : 'Global side';
    fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + '\n');
  }
}

const binding = (ctx, ws) => bindWorkspace(ctx,
  { areaIds: ws.areas.map((a) => a.id) });
const areaIds = (f) => f.ws.areas.map((a) => a.id);

function anchorTask(f) {
  return createTask(f.ctxLocal, {
    title: '724 anchor', contract: 'C724', authorContext: 'a724',
    scope: [],
  });
}

function seedSessionGlobal(f, taskId) {
  const p = prepareSession(f.ctxLocal, { taskId, limit: 5 });
  writeFile(f.globalAbs,
    `${STATE_REL}/sessions/${p.session.id}.json`, p.file.content);
  return p;
}

function plantJunction(f, name, segments) {
  const target = path.join(f.dir, '.shadow724', name);
  fs.mkdirSync(target, { recursive: true });
  const link = stateAbs(f.dir, `${STATE_REL}/${segments}`);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, 'junction');
  return link;
}

function removeJunction(link) {
  try { fs.rmdirSync(link); } catch { fs.unlinkSync(link); }
}

async function withHomeEnv(home, fn) {
  const prev = process.env.SCOPEGRAIN_HOME;
  process.env.SCOPEGRAIN_HOME = home;
  try { return await fn(); } finally {
    if (prev === undefined) delete process.env.SCOPEGRAIN_HOME;
    else process.env.SCOPEGRAIN_HOME = prev;
  }
}

// --- gate-proposal risk holds -------------------------------------------

test('724 risk holds: append/list/release resolve under the global root', () => {
  const f = mirroredFixture('724-holds-global');
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    const held = appendRiskHold(ctx, {
      actor: 'host:opencode', host: 'opencode', tool: 'edit',
      level: 'high', reasons: ['probe724'], paths: ['src/a.txt'],
      holdToken: 'tok724x',
    });
    const rel = `${STATE_REL}/gate-holds.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const listed = listRiskHolds(ctx);
    assert.equal(listed.count, 1);
    assert.equal(listed.entries[0].id, held.id);
    const released = releaseRiskHold(ctx, {
      id: held.id, actor: 'desk:opencode', credential: 'other724',
      now: Date.now(),
    });
    assert.equal(released.status, 'released');
    assert.equal(listRiskHolds(ctx).entries[0].status, 'released');
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 risk holds divergence: append fails closed typed with zero writes', () => {
  const f = mirroredFixture('724-holds-diverged');
  try {
    divergeBothSides(f);
    const ctx = f.ctxGlobal();
    assert.throws(() => appendRiskHold(ctx, {
      actor: 'host:opencode', level: 'high', holdToken: 'tok724x',
    }), diverged);
    const rel = `${STATE_REL}/gate-holds.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- structure index / status cache --------------------------------------

test('724 structure: index and debounced status cache resolve under the global root', () => {
  const f = mirroredFixture('724-structure-global');
  try {
    const ctx = f.ctxGlobal();
    const refreshed = refreshStructureIndex(ctx, { apply: true });
    assert.equal(refreshed.mode, 'applied');
    const indexRel = `${STATE_REL}/cache/structure-index.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, indexRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, indexRel)), false);
    assert.notEqual(readStructureIndex(ctx), null);
    assert.equal(readStructureIndex(f.ctxLocal), null);
    structureStatus(ctx, { debounceMs: 60000 });
    const statusRel = `${STATE_REL}/cache/structure-status.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, statusRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, statusRel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 structure divergence: explicit index write fails closed typed', () => {
  const f = mirroredFixture('724-structure-diverged');
  try {
    divergeBothSides(f);
    assert.throws(
      () => writeStructureIndex(f.ctxGlobal(), { schemaVersion: 1 }),
      diverged);
    const rel = `${STATE_REL}/cache/structure-index.json`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- catalog fingerprint cache -------------------------------------------

function writeCatalogSnapshot(dir) {
  const sha = (s) => crypto.createHash('sha256')
    .update(s, 'utf8').digest('hex');
  const canonBody = '# Canonical rule\n> **Status:** Active\n';
  const cmdBody = '---\nname: cmd\n---\n# cmd\n';
  writeFile(dir, '.scopegrain/rules/canon.md', canonBody);
  writeFile(dir, '.scopegrain/commands/cmd.md', cmdBody);
  writeJson(dir, '.scopegrain/catalog.json', {
    schemaVersion: 2,
    entries: [
      { kind: 'rule', id: 'canon', path: 'rules/canon.md',
        description: 'canonical', sha256: sha(canonBody) },
      { kind: 'command', id: 'cmd', path: 'commands/cmd.md',
        description: 'cmd', modes: ['default'], rules: ['canon'],
        sha256: sha(cmdBody) },
    ],
    aliases: [],
  });
}

function catalogFixture(name, beforeMirror) {
  return mirroredFixture(name, (f) => {
    writeCatalogSnapshot(f.dir);
    return beforeMirror ? beforeMirror(f) : {};
  });
}

test('724 catalog: persisted fingerprint writes only under the global root', () => {
  const f = catalogFixture('724-catalog-global');
  try {
    const ctx = f.ctxGlobal();
    const cat = loadWorkspaceCatalog(ctx);
    assert.equal(cat.entries.length, 2);
    const rel = `${STATE_REL}/cache/catalog-fingerprint.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const doc = JSON.parse(fs.readFileSync(
      stateAbs(f.globalAbs, rel), 'utf8'));
    assert.equal(doc.schemaVersion, 1);
    assert.equal(typeof doc.fingerprint, 'string');
    assert.ok(doc.fingerprint.length > 0);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 catalog divergence: load still verifies and persists nothing on either side', () => {
  const f = catalogFixture('724-catalog-diverged');
  try {
    divergeBothSides(f);
    const cat = loadWorkspaceCatalog(f.ctxGlobal());
    assert.equal(cat.entries.length, 2);
    const rel = `${STATE_REL}/cache/catalog-fingerprint.json`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- API queries ----------------------------------------------------------

test('724 queries: sessions list, journal count and verify store read the global root', () => {
  const f = mirroredFixture('724-queries-global', ({ ctxLocal }) => {
    const task = anchorTask({ ctxLocal });
    return { task };
  });
  try {
    const ctx = f.ctxGlobal();
    const seeded = seedSessionGlobal(f, f.task.id);
    // Two journal operation dirs exist ONLY in the global tree.
    for (const n of [1, 2]) {
      fs.mkdirSync(stateAbs(f.globalAbs,
        `${STATE_REL}/journal/operations/${crypto.randomUUID()}`),
      { recursive: true });
      void n;
    }
    const queries = createApiQueries(ctx);
    const sessions = queries.sessions({ limit: 10, offset: 0, order: 'desc' });
    assert.deepEqual(sessions.sessions.map((s) => s.id), [seeded.session.id]);
    const ws = queries.workspace();
    assert.equal(ws.counts.journalOperations, 2);
    applyAddCommand(ctx, { command: 'node --version' });
    const storeRel = `${STATE_REL}/verify-commands.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, storeRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, storeRel)), false);
    const vc = queries.verifyCommands({ limit: 10, offset: 0 });
    assert.equal(vc.commands.length, 1);
    assert.equal(vc.commands[0].command, 'node --version');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- programmed records ---------------------------------------------------

test('724 programmed: record writes under the global root, envelope rels unchanged', () => {
  const f = mirroredFixture('724-programmed-global');
  try {
    const ctx = f.ctxGlobal();
    const envelope = { verb: 'doctor', ok: true };
    const out = writeProgrammedRecord(ctx, envelope);
    assert.equal(out.state.lastRun, `${STATE_REL}/programmed/doctor.json`);
    assert.equal(fs.existsSync(
      stateAbs(f.globalAbs, `${STATE_REL}/programmed/doctor.json`)), true);
    assert.equal(fs.existsSync(
      stateAbs(f.globalAbs, `${STATE_REL}/programmed/programmed.jsonl`)), true);
    assert.equal(fs.existsSync(
      stateAbs(f.dir, `${STATE_REL}/programmed/doctor.json`)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 programmed divergence: write fails closed typed before writing', () => {
  const f = mirroredFixture('724-programmed-diverged');
  try {
    divergeBothSides(f);
    assert.throws(
      () => writeProgrammedRecord(f.ctxGlobal(), { verb: 'doctor' }),
      diverged);
    assert.equal(fs.existsSync(
      stateAbs(f.dir, `${STATE_REL}/programmed/doctor.json`)), false);
    assert.equal(fs.existsSync(
      stateAbs(f.globalAbs, `${STATE_REL}/programmed/doctor.json`)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- sessions: legacy + owned + CLI seam ----------------------------------

test('724 sessions legacy: dir/file resolution and record writes follow the global root', () => {
  const f = mirroredFixture('724-sessions-global', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const ctx = f.ctxGlobal();
    assert.equal(sessionsDirAbs(ctx),
      stateAbs(f.globalAbs, `${STATE_REL}/sessions`));
    assert.equal(sessionsDirAbs(f.ctxLocal),
      stateAbs(f.dir, `${STATE_REL}/sessions`));
    const seeded = seedSessionGlobal(f, f.task.id);
    assert.equal(getSession(ctx, seeded.session.id).id, seeded.session.id);
    const next = recordSession(ctx, {
      id: seeded.session.id, expectedRevision: 0, action: 'read',
      evidence: '724 evidence',
    });
    assert.equal(next.revision, 1);
    const rel = `${STATE_REL}/sessions/${seeded.session.id}.json`;
    const globalDoc = JSON.parse(fs.readFileSync(
      stateAbs(f.globalAbs, rel), 'utf8'));
    assert.equal(globalDoc.revision, 1);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 sessions legacy divergence: record fails closed typed, bytes untouched', () => {
  const f = mirroredFixture('724-sessions-diverged', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const seeded = seedSessionGlobal(f, f.task.id);
    const rel = `${STATE_REL}/sessions/${seeded.session.id}.json`;
    writeFile(f.dir, rel, seeded.file.content);
    divergeBothSides(f);
    assert.throws(() => recordSession(f.ctxGlobal(), {
      id: seeded.session.id, expectedRevision: 0, action: 'read',
      evidence: '724 evidence',
    }), diverged);
    for (const rootAbs of [f.dir, f.globalAbs]) {
      const doc = JSON.parse(fs.readFileSync(stateAbs(rootAbs, rel), 'utf8'));
      assert.equal(doc.revision, 0);
    }
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 sessions CLI seam: session create writes the global root', async () => {
  const f = mirroredFixture('724-sessions-cli', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const result = await withHomeEnv(f.home, () => cmdSession('create', [], {
      '--task': f.task.id, '--limit': '5', '--project': f.dir,
      '--apply': true,
    }));
    assert.equal(result.mode, 'applied');
    const rel = `${STATE_REL}/sessions/${result.session.id}.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 sessions owned: prepare containment ignores a local planted junction; create writes global', () => {
  const f = mirroredFixture('724-sessions-owned', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const ctx = f.ctxGlobal();
    const ids = areaIds(f);
    const store = createOwnedSessionStore(ctx, { areaIds: ids });
    const link = plantJunction(f, 'sessions', 'sessions');
    try {
      const prepared = store.prepare({
        areaIds: ids, session: { taskId: f.task.id, limit: 3 },
      });
      assert.equal(prepared.mode, 'dry-run');
    } finally { removeJunction(link); }
    const created = store.create({
      areaIds: ids, session: { taskId: f.task.id, limit: 3 },
    });
    assert.equal(created.mode, 'applied');
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, created.sourceRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, created.ownershipRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, created.sourceRel)), false);
    assert.equal(fs.existsSync(stateAbs(f.dir, created.ownershipRel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- plans: conclude + plan-run -------------------------------------------

const PLAN_V3 = { triage: null, appetite: null, cynefin: 'clear',
  riskRegister: null, premortem: null, stopConditions: null, budget: null };

function planFixture(name, key) {
  return mirroredFixture(name, ({ dir, ctxLocal }) => {
    const plan = preparePlan(ctxLocal, {
      key, title: 'P724', authorContext: 'fixture-author', ...PLAN_V3,
      tasks: [{ key: 'a', title: 'A', contract: 'C', scope: ['src/a'],
        dependsOn: [] }],
    });
    applyPlan(dir, plan.files);
    const taskId = plan.plan.tasks[0].id;
    seedState({ dir, ctx: ctxLocal }, getTask(ctxLocal, taskId), 'CLOSE', null);
    return { taskId };
  });
}

test('724 plan conclude: conclusion record writes under the global root', () => {
  const f = planFixture('724-conclude-global', 'c724');
  try {
    const result = concludePlan(f.ctxGlobal(), 'c724', { apply: true });
    assert.equal(result.mode, 'applied');
    const rel = `${STATE_REL}/plan-conclusions/c724.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 plan conclude divergence: apply fails closed typed, no record either side', () => {
  const f = planFixture('724-conclude-diverged', 'cd724');
  try {
    divergeBothSides(f);
    assert.throws(
      () => concludePlan(f.ctxGlobal(), 'cd724', { apply: true }),
      diverged);
    const rel = `${STATE_REL}/plan-conclusions/cd724.json`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 plan-run: checkpoint record writes under the global root; divergence fails closed', () => {
  const f = planFixture('724-planrun-global', 'r724');
  try {
    const result = recordPlanRun(f.ctxGlobal(), 'r724', { apply: true });
    assert.equal(result.mode, 'applied');
    const rel = `${STATE_REL}/plan-runs/r724.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
  const g = planFixture('724-planrun-diverged', 'rd724');
  try {
    divergeBothSides(g);
    assert.throws(
      () => recordPlanRun(g.ctxGlobal(), 'rd724', { apply: true }),
      diverged);
    const rel = `${STATE_REL}/plan-runs/rd724.json`;
    assert.equal(fs.existsSync(stateAbs(g.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(g.globalAbs, rel)), false);
  } finally { cleanup(g.dir); cleanup(g.home); }
});

// --- rules trail ------------------------------------------------------------

test('724 rules: proposal trail appends under the global root (rule file stays local)', () => {
  const f = mirroredFixture('724-rules-global', ({ dir }) => {
    writeCatalogSnapshot(dir);
    return {};
  });
  try {
    const result = applyRuleProposalDraft(f.ctxGlobal(), {
      id: 'r724', content: '# R724\n\nBody.\n',
    });
    assert.equal(result.id, 'r724');
    const trailRel = `${STATE_REL}/rules-journal.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, trailRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, trailRel)), false);
    // The rule document itself is project-tree content (config dir).
    assert.equal(fs.existsSync(stateAbs(f.dir, result.rel)), true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 rules divergence: proposal fails closed typed and appends no trail', () => {
  const f = mirroredFixture('724-rules-diverged', ({ dir }) => {
    writeCatalogSnapshot(dir);
    return {};
  });
  try {
    divergeBothSides(f);
    assert.throws(() => applyRuleProposalDraft(f.ctxGlobal(), {
      id: 'rd724', content: '# RD724\n\nBody.\n',
    }), diverged);
    const trailRel = `${STATE_REL}/rules-journal.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.dir, trailRel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, trailRel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- savepoints -------------------------------------------------------------

test('724 savepoints: save and verified read resolve under the global root', () => {
  const f = mirroredFixture('724-savepoint-global');
  try {
    const ctx = f.ctxGlobal();
    const saved = saveSavepoint(ctx, { nextStep: '724 next step' });
    assert.equal(saved.savepoint.nextStep, '724 next step');
    const rel = `${STATE_REL}/savepoint.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const bound = binding(ctx, f.ws);
    const current = readVerifiedSavepoint(ctx, bound);
    assert.notEqual(current, null);
    assert.equal(current.savepoint.nextStep, '724 next step');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- worktree registry -------------------------------------------------------

function gitInit(dir) {
  const run = (args) =>
    spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(run(['init', '-b', 'main']).status, 0);
  run(['config', 'user.email', '724@fixture.local']);
  run(['config', 'user.name', 'Fixture 724']);
  writeFile(dir, 'README.md', '# fixture724\n');
  assert.equal(run(['add', '-A']).status, 0);
  assert.equal(run(['commit', '-m', 'fixture724']).status, 0);
}

test('724 worktree registry: list reads and create writes the global registry', () => {
  const f = mirroredFixture('724-worktree-global', ({ dir }) => {
    gitInit(dir);
    return {};
  });
  let createdPath = null;
  try {
    const ctx = f.ctxGlobal();
    const before = listWorktrees(ctx);
    const mainPath = before.worktrees[0].path;
    const regRel = `${STATE_REL}/worktrees.json`;
    writeJson(f.globalAbs, regRel, {
      schemaVersion: 1,
      worktrees: [{ name: 'canon724', path: mainPath, branch: 'main' }],
    });
    const listed = listWorktrees(ctx);
    assert.equal(listed.worktrees[0].name, 'canon724');
    const created = applyWorktreeCreate(ctx, { name: 'wt724' });
    createdPath = created.path;
    const doc = JSON.parse(fs.readFileSync(
      stateAbs(f.globalAbs, regRel), 'utf8'));
    assert.ok(doc.worktrees.some((w) => w.name === 'wt724'));
    assert.equal(fs.existsSync(stateAbs(f.dir, regRel)), false);
  } finally {
    if (createdPath) fs.rmSync(createdPath, { recursive: true, force: true });
    cleanup(f.dir); cleanup(f.home);
  }
});

// --- verify runs (journal kernel surface) ------------------------------------

const VERIFY_RUN = {
  id: 'vc0123456789ab', command: 'node --version',
  argv: ['node', '--version'], cwd: '.',
  fingerprint: '0'.repeat(64), status: 'exit', code: 0,
  stdout: 'v724\n', stderr: '', durationMs: 1, truncated: false,
  resolvedExe: 'node', resolvedArgv: ['node', '--version'],
  pinnedExe: null, shimRewrite: null, asserts: null,
};
const RUN_STAMPS = {
  startedAt: '2026-12-13T00:00:00.000Z',
  finishedAt: '2026-12-13T00:00:01.000Z',
};

test('724 verify-runs: journaled artifact lands under the global root (kernel surface)', () => {
  const f = mirroredFixture('724-verifyruns-global');
  try {
    const result = journalVerifyRun(f.ctxGlobal(), VERIFY_RUN, RUN_STAMPS);
    assert.equal(result.state, 'journaled');
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, result.sourceRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, result.sourceRel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 verify-runs divergence: journaling reports not-journaled diverged, writes nothing', () => {
  const f = mirroredFixture('724-verifyruns-diverged');
  try {
    divergeBothSides(f);
    const result = journalVerifyRun(f.ctxGlobal(), VERIFY_RUN, RUN_STAMPS);
    assert.equal(result.state, 'not-journaled');
    assert.equal(result.code, 'GLOBAL_STATE_DIVERGED');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- verify commands store ----------------------------------------------------

test('724 verify-commands: store writes and reads resolve under the global root', () => {
  const f = mirroredFixture('724-vcmd-global');
  try {
    const ctx = f.ctxGlobal();
    const added = applyAddCommand(ctx, { command: 'node --version' });
    assert.equal(added.added, true);
    const rel = `${STATE_REL}/verify-commands.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const list = listVerifyCommands(ctx);
    assert.equal(list.commands.length, 1);
    assert.equal(listVerifyCommands(f.ctxLocal).commands.length, 0);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 verify-commands divergence: apply fails closed typed, no store either side', () => {
  const f = mirroredFixture('724-vcmd-diverged');
  try {
    divergeBothSides(f);
    assert.throws(
      () => applyAddCommand(f.ctxGlobal(), { command: 'node --version' }),
      diverged);
    const rel = `${STATE_REL}/verify-commands.json`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- review independence + task session registration --------------------------

test('724 review independence: registered sessions resolve under the global root', () => {
  const f = mirroredFixture('724-review-global', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const author = seedSessionGlobal(f, f.task.id);
    const reviewer = seedSessionGlobal(f, f.task.id);
    const verdict = inspectReviewIndependence(f.ctxGlobal(), f.task, {
      mode: 'fresh', schemaVersion: 2,
      authorContext: f.task.authorContext,
      reviewerContext: 'reviewer-label',
      authorContextId: author.session.id,
      reviewerContextId: reviewer.session.id,
    });
    assert.equal(verdict.state, 'separate-registered');
    assert.equal(verdict.ok, true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('724 tasks provenance: session registration reads the global root', () => {
  const f = mirroredFixture('724-taskspro-global', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const seeded = seedSessionGlobal(f, f.task.id);
    const task = createTask(f.ctxGlobal(), {
      title: '724 triggered', contract: 'C724',
      authorContext: 'trigger-ctx', scope: ['src/x'],
      provenancePacket: {
        packetVersion: 1, originKind: 'event', actor: 'issue-bot',
        actorSessionId: seeded.session.id, context: 'trigger-ctx',
        channelRef: 'issue#42', occurredAt: '2026-12-11T10:00:00.000Z',
        authorization: { status: 'authorized', actor: 'owner',
          reference: 'owner-session-ref' },
        target: { kind: 'task', id: null, slugOrKey: null,
          createKey: null, state: 'PLAN' },
      },
    });
    assert.equal(task.state, 'PLAN');
    assert.equal(task.source, 'issue#42');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- transition legacy-repair sidecar check -----------------------------------

test('724 transition repair: owned sidecar existing only globally blocks legacy repair', () => {
  const f = mirroredFixture('724-transition-global', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    writeFile(f.globalAbs,
      `${STATE_REL}/record-ownership/task/${f.task.id}.json`, '{}\n');
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    assert.throws(() => evaluateTaskRepair(ctx, f.task, {
      id: f.task.id, expectedRevision: f.task.revision, to: 'ACT',
    }), (e) => e.code === 'OWNED_TASK_REPAIR_UNSUPPORTED');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- generic owned store (specifications) prepare containment -----------------

const SPEC_INPUT = {
  originalRequest: '724 ownership fixture request, verbatim.',
  title: '724 spec',
  outcome: { statement: 'index follows the operational root',
    evidencePlan: 'global index exists, local absent' },
  requirements: [{
    id: 'REQ-1', statement: 'index resolves operationally',
    scenarios: [{ id: 'SC-1', given: 'mirrored sidecars',
      when: 'rebuild runs globally', then: 'index lands globally' }],
  }],
  scope: ['src/x'], constraints: [], nonGoals: [], openQuestions: [],
  references: [],
};

test('724 owned specifications: prepare containment ignores a local planted junction; create writes global sidecar', () => {
  const f = mirroredFixture('724-owned-spec-global');
  try {
    const ctx = f.ctxGlobal();
    const ids = areaIds(f);
    const store = createOwnedSpecificationStore(ctx, { areaIds: ids });
    const link = plantJunction(f, 'record-ownership', 'record-ownership');
    try {
      const prepared = store.prepare({ areaIds: ids, specification: SPEC_INPUT });
      assert.equal(prepared.mode, 'dry-run');
    } finally { removeJunction(link); }
    const created = store.create({ areaIds: ids, specification: SPEC_INPUT });
    assert.equal(created.mode, 'applied');
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, created.ownershipRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, created.ownershipRel)), false);
    // The specification source is project-tree content.
    assert.equal(fs.existsSync(stateAbs(f.dir, created.sourceRel)), true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- owned plans prepare containment ------------------------------------------

test('724 owned plans: prepare containment ignores a local planted junction; create writes global sidecar, plan stays local', () => {
  const f = mirroredFixture('724-owned-plan-global', ({ dir }) => {
    enrollVantaDBFixture(dir);
    return {};
  });
  try {
    const ctx = f.ctxGlobal();
    const ids = areaIds(f);
    const store = createOwnedPlanStore(ctx, { areaIds: ids });
    const plan = {
      key: 'rel-724', title: 'Release 724', authorContext: 'ctx-a',
      tasks: [{ key: 'base', title: 'Base', contract: 'c', scope: [],
        dependsOn: [] }],
    };
    const link = plantJunction(f, 'plan-ownership', 'plan-ownership');
    try {
      const prepared = store.prepare({ areaIds: ids, plan });
      assert.equal(prepared.mode, 'dry-run');
      const ownershipFile = prepared.files.find(
        (x) => x.path === `${STATE_REL}/plan-ownership/rel-724.json`);
      assert.equal(ownershipFile.action, 'create');
    } finally { removeJunction(link); }
    const created = store.create({ areaIds: ids, plan });
    assert.equal(created.mode, 'applied');
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, created.ownershipRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, created.ownershipRel)), false);
    assert.equal(fs.existsSync(stateAbs(f.dir, created.sourceRel)), true);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- context packet (sessions listing flows through migrated readers)----------

test('724 context packet: session listing resolves under the global root', async () => {
  const f = mirroredFixture('724-packet-global', ({ ctxLocal }) => ({
    task: anchorTask({ ctxLocal }),
  }));
  try {
    const seeded = seedSessionGlobal(f, f.task.id);
    const packet = await assembleContextPacket(f.ctxGlobal(), {
      noVantadb: true,
    });
    assert.ok(packet.sessions.some((s) => s.id === seeded.session.id));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- CLI adopt enrollment seam -------------------------------------------------

test('724 adopt CLI seam: workspace enrollment writes the global root', async () => {
  const { dir, ctx: _ctxLocal } = bootstrappedCtx();
  const home = makeTempDir('sg724-adopt-home');
  try {
    writeFile(dir, `${STATE_REL}/bootstrap-marker.txt`, 'marker724\n');
    const homeAbs = fs.realpathSync(home);
    const mirrored = registerAndMirrorGlobalProject(homeAbs, dir,
      { stateRel: STATE_REL });
    const globalAbs = path.join(homeAbs, ...mirrored.entry.rel.split('/'));
    assert.equal(fs.existsSync(
      stateAbs(globalAbs, `${STATE_REL}/bootstrap-marker.txt`)), true);
    const result = await withHomeEnv(home, () => cmdAdopt({
      '--project': dir, '--apply': true,
    }));
    assert.equal(result.mode, 'applied');
    assert.ok(result.actions.some(
      (a) => a.action === 'workspace-enrollment'));
    assert.equal(fs.existsSync(
      stateAbs(globalAbs, `${STATE_REL}/workspace.json`)), true);
    assert.equal(fs.existsSync(
      stateAbs(dir, `${STATE_REL}/workspace.json`)), false);
  } finally { cleanup(dir); cleanup(home); }
});

// --- outcomes journal scan (task 725 follow-up) --------------------------------
// The outcome rollup scans journal operations/ + archive/operations/ and
// loads each by id through the journal kernel. The scan must enumerate
// under the same arbitrated operational root the kernel loads from
// (716): with SCOPEGRAIN_HOME the kernel writes new operations only
// under the global subtree, so a projectRoot scan would silently serve
// the stale local copy. Reads keep the arbitration's declared local
// fallback under both-sides divergence (kernel parity); without env
// the root is the project root, byte-identical (existing suites).

function ownedTaskFixture725(name) {
  return mirroredFixture(name, ({ ctxLocal, prepared }) => {
    const ids = prepared.workspace.areas.map((a) => a.id);
    const store = createOwnedTaskStore(ctxLocal, { areaIds: ids });
    const created = store.create({
      areaIds: ids,
      task: {
        title: '725 outcome', contract: 'C725', authorContext: 'a725',
        scope: ['src/x'],
      },
    });
    const taskId = created.record.id;
    const step = (to, expectedRevision) => store.transition({
      areaIds: ids, transition: { id: taskId, to, expectedRevision },
    });
    step('ACT', 0);
    step('VERIFY', 1);
    // Three committed operations exist locally BEFORE the mirror, so
    // the global subtree starts as an exact copy (in-sync).
    return { taskId, ids };
  });
}

function driveGlobal725(f) {
  const ctx = f.ctxGlobal();
  const store = createOwnedTaskStore(ctx, { areaIds: f.ids });
  const step = (to, expectedRevision) => store.transition({
    areaIds: f.ids, transition: { id: f.taskId, to, expectedRevision },
  });
  step('ACT', 2);
  step('VERIFY', 3);
  step('ABANDON', 4);
  return ctx;
}

function journalOperationIds725(rootAbs) {
  const dir = stateAbs(rootAbs, `${STATE_REL}/journal/operations`);
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

test('725 outcomes: journal scan aggregates global operations, not the local copy', () => {
  const f = ownedTaskFixture725('725-outcomes-global');
  try {
    assert.equal(journalOperationIds725(f.dir).length, 3);
    const ctx = driveGlobal725(f);
    // The kernel wrote three more committed operations ONLY under the
    // global subtree; the local journal copy stays at three.
    assert.equal(journalOperationIds725(f.dir).length, 3);
    assert.equal(journalOperationIds725(f.globalAbs).length, 6);
    const o = deriveTaskOutcome(ctx, f.taskId);
    assert.equal(o.coverage, 'full');
    assert.equal(o.journal.operations, 6);
    assert.equal(o.journal.events, 6);
    assert.deepEqual(o.packetsServidos,
      { value: 6, basis: 'journal-operations' });
    const listed = listTerminalTaskOutcomes(ctx)
      .find((entry) => entry.taskId === f.taskId);
    assert.equal(listed.journal.operations, 6);
    assert.equal(listed.journal.events, 6);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('725 outcomes divergence: scan follows the declared local fallback', () => {
  const f = ownedTaskFixture725('725-outcomes-diverged');
  try {
    driveGlobal725(f);
    divergeBothSides(f);
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    // Declared read fallback — the same root the journal kernel loads
    // from under this arbitration — so the rollup serves the three
    // local operations instead of mixing roots or failing closed.
    const o = deriveTaskOutcome(ctx, f.taskId);
    assert.equal(o.journal.operations, 3);
    assert.equal(o.journal.events, 3);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

// --- lifecycle uninstall: DECLARED checkout-local by design (pin) -------------

test('724 lifecycle DECLARED pin: uninstall preview enumerates the local checkout tree only', () => {
  const f = mirroredFixture('724-lifecycle-pin');
  try {
    writeFile(f.dir, `${STATE_REL}/local-only-724.txt`, 'local\n');
    writeFile(f.globalAbs, `${STATE_REL}/global-only-724.txt`, 'global\n');
    const preview = prepareUninstall(f.ctxGlobal());
    const rels = preview.candidates.map((c) => c.rel);
    assert.ok(rels.includes(`${STATE_REL}/local-only-724.txt`));
    assert.ok(!rels.includes(`${STATE_REL}/global-only-724.txt`));
  } finally { cleanup(f.dir); cleanup(f.home); }
});
