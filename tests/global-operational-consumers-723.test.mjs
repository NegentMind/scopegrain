// SPDX-License-Identifier: Apache-2.0
// Task 723: remaining paths.state consumers (718 map) adopt the
// operational root (716 primitive). With SCOPEGRAIN_HOME in a disposable
// fixture home and the project registered+mirrored, gate-decisions,
// capture-proposal decisions, the record-ownership index, budget ledgers,
// owned approvals, migration sidecar/lock resolution and the CLI
// creation seam resolve under the global subtree; both-sides divergence
// fails writes closed typed and reads keep the declared local fallback.
// Without explicit env every path stays local (existing suites pin the
// byte-identical behaviour; spot checks here guard the new helper path).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { registerAndMirrorGlobalProject } from '../src/core/paths.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { finishCreation } from '../src/cli/creation.mjs';
import {
  appendGateDecision, gateDecisionsPath, readGateDecisions,
} from '../src/core/gate-decisions.mjs';
import {
  listProposalDecisions, persistProposalDecision, proposeFromInitAnswers,
} from '../src/core/capture-proposals.mjs';
import {
  readRecordOwnershipIndex, rebuildRecordOwnershipIndex,
} from '../src/core/record-ownership.mjs';
import { createOwnedSpecificationStore }
  from '../src/core/owned-specifications.mjs';
import {
  budgetLedgerAbs, budgetStatus, consumeBudgetOperation,
} from '../src/core/budgets.mjs';
import {
  createOwnedApprovalStore, describeApprovalTarget,
} from '../src/core/approvals.mjs';
import { prepareSpecification } from '../src/core/specifications.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { prepareMigrationCreate } from '../src/core/migrations.mjs';
import { assessment } from './methodology-fixtures.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const LOCAL_ENV = { SCOPEGRAIN_HOME: '' };
const STATE_REL = '.scopegrain/state';

function mirroredFixture(name, beforeMirror = () => ({})) {
  const dir = makeTempDir(name);
  const home = makeTempDir('sg723-home');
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
const diverged = (e) => e.code === 'GLOBAL_STATE_DIVERGED';

const GATE_FIELDS = {
  taskId: null, taskSlug: null, host: 'opencode', action: 'edit',
  paths: ['src/a.txt'], decision: 'allow', reason: null, error: null,
};

test('723 gate-decisions: append and read resolve under the global root; no-env stays local', () => {
  const f = mirroredFixture('723-gate-global');
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    const record = appendGateDecision(ctx, GATE_FIELDS);
    assert.match(record.hash, /^[0-9a-f]{64}$/);
    const rel = `${STATE_REL}/gate-decisions.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(gateDecisionsPath(ctx), stateAbs(f.globalAbs, rel));
    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.count, 1);
    assert.equal(read.entries[0].hash, record.hash);
    assert.equal(read.chain.ok, true);
    // No-env resolution is the legacy local path.
    assert.equal(gateDecisionsPath(f.ctxLocal), stateAbs(f.dir, rel));
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 gate-decisions divergence: append fails closed typed with zero writes, reads fall back locally', () => {
  const f = mirroredFixture('723-gate-diverged');
  try {
    divergeBothSides(f);
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.reason, 'diverged-fallback-local');
    assert.throws(() => appendGateDecision(ctx, GATE_FIELDS), diverged);
    const rel = `${STATE_REL}/gate-decisions.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
    // Reads keep the declared local fallback (no local log -> empty, no throw).
    const read = readGateDecisions(ctx, { tail: 10 });
    assert.equal(read.count, 0);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 capture decisions: persist and list resolve under the global root', () => {
  const f = mirroredFixture('723-capture-global');
  try {
    const ctx = f.ctxGlobal();
    const bound = binding(ctx, f.ws);
    const [p] = proposeFromInitAnswers(VALID_ANSWERS,
      { areaIds: f.ws.areas.map((a) => a.id) });
    const persisted = persistProposalDecision(bound, p,
      { action: 'reject', reason: 'noise723' });
    assert.equal(persisted.decision.proposalId, p.proposalId);
    const rel = `${STATE_REL}/capture-proposal-decisions.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const { decisions, malformed } = listProposalDecisions(bound);
    assert.equal(malformed.length, 0);
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].proposalId, p.proposalId);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 capture decisions divergence: persist fails closed typed and writes nothing', () => {
  const f = mirroredFixture('723-capture-diverged');
  try {
    divergeBothSides(f);
    const bound = binding(f.ctxGlobal(), f.ws);
    const [p] = proposeFromInitAnswers(VALID_ANSWERS,
      { areaIds: f.ws.areas.map((a) => a.id) });
    assert.throws(() => persistProposalDecision(bound, p,
      { action: 'reject', reason: 'noise723' }), diverged);
    const rel = `${STATE_REL}/capture-proposal-decisions.jsonl`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

const SPEC_INPUT = {
  originalRequest: '723 ownership index fixture request, verbatim.',
  title: '723 spec',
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

function specFixture(name) {
  return mirroredFixture(name, ({ ctxLocal, prepared }) => {
    const areaIds = prepared.workspace.areas.map((a) => a.id);
    const store = createOwnedSpecificationStore(ctxLocal, { areaIds });
    const created = store.create({ areaIds, specification: SPEC_INPUT });
    return { areaIds, specId: created.record.id };
  });
}

test('723 record-ownership index: rebuild and verified read resolve under the global root', () => {
  const f = specFixture('723-ownidx-global');
  try {
    const bound = binding(f.ctxGlobal(), f.ws);
    const rebuilt = rebuildRecordOwnershipIndex(bound);
    assert.equal(rebuilt.members.length, 1);
    assert.equal(rebuilt.members[0].recordId, f.specId);
    const rel = `${STATE_REL}/record-ownership/.index.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    const read = readRecordOwnershipIndex(bound);
    assert.equal(read.indexHash, rebuilt.indexHash);
    assert.equal(read.members[0].recordId, f.specId);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 record-ownership index divergence: rebuild fails closed typed and writes no index', () => {
  const f = specFixture('723-ownidx-diverged');
  try {
    divergeBothSides(f);
    const bound = binding(f.ctxGlobal(), f.ws);
    assert.throws(() => rebuildRecordOwnershipIndex(bound), diverged);
    const rel = `${STATE_REL}/record-ownership/.index.json`;
    assert.equal(fs.existsSync(stateAbs(f.dir, rel)), false);
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, rel)), false);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 budgets: ledger resolution and verified reads follow the global root', () => {
  const f = mirroredFixture('723-budget-global', ({ dir, ctxLocal }) => {
    const task = createTask(ctxLocal, {
      title: '723 budgeted task', contract: 'C', authorContext: 'fixture723',
      scope: [], budget: { maxRecordedOperations: 5 },
    });
    const first = consumeBudgetOperation(ctxLocal,
      { taskId: task.id, operation: 'check_action' });
    assert.equal(first.ledger.revision, 1);
    void dir;
    return { task };
  });
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    const rel = `${STATE_REL}/budgets/tasks/${f.task.id}.json`;
    assert.equal(budgetLedgerAbs(ctx, f.task.id),
      stateAbs(f.globalAbs, rel));
    assert.equal(budgetLedgerAbs(f.ctxLocal, f.task.id),
      stateAbs(f.dir, rel));
    const second = consumeBudgetOperation(ctx,
      { taskId: f.task.id, operation: 'task_transition' });
    assert.equal(second.ledger.revision, 2);
    // The second consumption was verified against the GLOBAL ledger tip:
    // status through the global ctx sees revision 2, the local ledger
    // bytes are the untouched mirrored revision 1 (copy-and-keep).
    assert.equal(budgetStatus(ctx, f.task.id).revision, 2);
    const globalLedger = JSON.parse(fs.readFileSync(
      stateAbs(f.globalAbs, rel), 'utf8'));
    assert.equal(globalLedger.revision, 2);
    const localLedger = JSON.parse(fs.readFileSync(
      stateAbs(f.dir, rel), 'utf8'));
    assert.equal(localLedger.revision, 1);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 owned approvals: sidecar writes/reads global, approval source stays in the project decisions tree', () => {
  const f = mirroredFixture('723-approval-global', ({ dir, ctxLocal }) => {
    const prepared = prepareSpecification(ctxLocal, SPEC_INPUT);
    applyPlan(dir, [prepared.file]);
    return { specArtifactId: prepared.artifact.id };
  });
  try {
    const ctx = f.ctxGlobal();
    const target = describeApprovalTarget(ctx, {
      kind: 'artifact', artifactKind: 'spec', id: f.specArtifactId,
    }).target;
    const areaIds = f.ws.areas.map((a) => a.id);
    const store = createOwnedApprovalStore(ctx, { areaIds });
    const created = store.create({ areaIds, target });
    assert.equal(created.mode, 'applied');
    const sidecarRel =
      `${STATE_REL}/record-ownership/approval/${created.record.id}.json`;
    assert.equal(fs.existsSync(stateAbs(f.globalAbs, sidecarRel)), true);
    assert.equal(fs.existsSync(stateAbs(f.dir, sidecarRel)), false);
    // The approval document itself lives under paths.decisions (project
    // tree, not paths.state): local before and after the migration.
    assert.equal(fs.existsSync(
      stateAbs(f.dir, created.sourceRel)), true);
    // Verified read proves sidecar + journal chain under the global root.
    const got = store.get(created.record.id);
    assert.equal(got.record.id, created.record.id);
    assert.equal(got.record.target.digest, target.digest);
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 migrations: owned-task sidecar check reads the operational (global) tree', () => {
  const f = mirroredFixture('723-migration-global', ({ ctxLocal }) => {
    const task = createTask(ctxLocal, {
      title: '723 legacy task', contract: 'bind spec/design',
      authorContext: 'fixture723', scope: ['src/x'], priority: null,
      methodology: assessment({ uncertainty: 'unresolved',
        preferredRoute: 'sdd' }),
    });
    return { task };
  });
  try {
    const ctx = f.ctxGlobal();
    assert.equal(ctx.operationalState.source, 'global');
    const bound = binding(ctx, f.ws);
    // Sidecar exists ONLY in the global tree (a global-only divergence:
    // arbitration reads global, reason global-ahead).
    writeFile(f.globalAbs,
      `${STATE_REL}/record-ownership/task/${f.task.id}.json`, '{}\n');
    assert.throws(() => prepareMigrationCreate(ctx, bound, {
      taskId: f.task.id,
      expectedTaskRevision: f.task.revision,
      specId: crypto.randomUUID(),
      designId: crypto.randomUUID(),
      scenarioRefs: [{ requirementId: 'REQ-1', scenarioId: 'SC-1' }],
      areaIds: f.ws.areas.map((a) => a.id),
      reason: '723 sidecar check fixture',
      references: ['src/x'],
    }), (e) => e.code === 'MIGRATION_OWNED_TASK_UNSUPPORTED');
  } finally { cleanup(f.dir); cleanup(f.home); }
});

test('723 creation seam: finishCreation writes the workspace file under the operational root', async () => {
  const dir = makeTempDir('723-seam');
  const home = makeTempDir('sg723-seam-home');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    // One mirrored state file so the mirror tree exists (global
    // arbitration), but no workspace.json on either side yet.
    writeFile(dir, `${STATE_REL}/bootstrap-marker.txt`, 'marker723\n');
    const homeAbs = fs.realpathSync(home);
    const mirrored = registerAndMirrorGlobalProject(homeAbs, dir,
      { stateRel: STATE_REL });
    const globalAbs = path.join(homeAbs, ...mirrored.entry.rel.split('/'));
    assert.equal(fs.existsSync(
      stateAbs(globalAbs, `${STATE_REL}/bootstrap-marker.txt`)), true);
    const ctx = resolveContext({
      project: dir, env: { SCOPEGRAIN_HOME: home } });
    assert.equal(ctx.operationalState.source, 'global');
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    assert.equal(prepared.file.abs,
      stateAbs(globalAbs, `${STATE_REL}/workspace.json`));
    const result = await finishCreation(ctx, 'workspace',
      prepared.workspace, prepared.file, { '--apply': true });
    assert.equal(result.mode, 'applied');
    assert.equal(fs.existsSync(
      stateAbs(globalAbs, `${STATE_REL}/workspace.json`)), true);
    assert.equal(fs.existsSync(
      stateAbs(dir, `${STATE_REL}/workspace.json`)), false);
  } finally { cleanup(dir); cleanup(home); }
});
