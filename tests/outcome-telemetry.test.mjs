// SPDX-License-Identifier: Apache-2.0
// f3-task-telemetry: deriveTaskOutcome / listTerminalTaskOutcomes in
// outcomes.mjs and outcomeMetrics in metrics.mjs. Derivations read task
// history plus committed journal operations (live + archive, deduped by
// operationId, snapshots hash-verified) and never copy record text.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  createOwnedTaskStore, transitionTask as legacyTransition,
} from '../src/core/transition.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  deriveTaskOutcome, listTerminalTaskOutcomes,
} from '../src/core/outcomes.mjs';
import { getJournalOperation } from '../src/core/journal.mjs';
import {
  createGoal, listGoals, transitionGoal,
} from '../src/core/worklog.mjs';
import { loadLimits } from '../src/core/policy.mjs';
import {
  multiProjectOutcomeMetrics, outcomeMetrics,
} from '../src/core/metrics.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('telemetry');
  const answers = { ...VALID_ANSWERS };
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, answers, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    store: () => createOwnedTaskStore(ctx, { areaIds: [a, b] }),
    journal: path.join(dir, '.scopegrain/state/journal'),
  };
}

const TASK_INPUT = (f, overrides = {}) => ({
  areaIds: [f.a, f.b],
  task: {
    title: 'SENSITIVE-TITLE-XYZ', contract: 'SENSITIVE-CONTRACT-XYZ',
    authorContext: 'SENSITIVE-AUTHOR-XYZ', scope: ['src/x'],
    ...overrides,
  },
});

const T = (f, id, to, rev) => ({
  areaIds: [f.a, f.b], transition: { id, to, expectedRevision: rev },
});

// Owned task driven to ABANDON with one rework: PLAN -> ACT -> VERIFY ->
// ACT -> VERIFY -> ABANDON.
function terminalOwned(f) {
  const store = f.store();
  const created = store.create(TASK_INPUT(f));
  const id = created.record.id;
  store.transition(T(f, id, 'ACT', 0));
  store.transition(T(f, id, 'VERIFY', 1));
  store.transition(T(f, id, 'ACT', 2));
  store.transition(T(f, id, 'VERIFY', 3));
  const last = store.transition(T(f, id, 'ABANDON', 4));
  return { id, ops: [created.journal.operationId, last.journal.operationId] };
}

test('terminal task with full journal: counts, rework, duration, coverage', () => {
  const f = fixture();
  try {
    const { id } = terminalOwned(f);
    const o = deriveTaskOutcome(f.ctx, id);
    assert.equal(o.taskId, id);
    assert.equal(o.terminalState, 'ABANDON');
    assert.equal(o.coverage, 'full');
    // Six committed ops: create + five transitions, one 'task' event
    // each.
    assert.equal(o.journal.operations, 6);
    assert.equal(o.journal.events, 6);
    assert.ok(o.journal.firstSequence < o.journal.lastSequence);
    assert.deepEqual(o.packetsServidos,
      { value: 6, basis: 'journal-operations' });
    assert.equal(o.estTok.estimator, 'utf8-bytes/4');
    assert.equal(o.estTok.basis, 'latest-snapshot-bytes');
    assert.ok(o.estTok.estimatedTokens > 0);
    assert.equal(o.transiciones.total, 5);
    assert.equal(o.transiciones.porPar['ACT->VERIFY'], 2);
    assert.equal(o.transiciones.porPar['VERIFY->ACT'], 1);
    assert.equal(o.reworks.total, 1);
    assert.deepEqual(o.reworks.porOrigen, { VERIFY: 1 });
    assert.equal(o.duracion.basis, 'created-to-terminal');
    assert.ok(o.duracion.ms >= 0);
    assert.equal(o.intervenciones.total,
      o.intervenciones.sessionEvents
        + o.intervenciones.approvals
        + o.intervenciones.metaUpdates);
    assert.equal(o.tokens.real, null);
    assert.deepEqual(o.issues, []);
  } finally { cleanup(f.dir); }
});

test('legacy terminal task without journal: partial, never invented', () => {
  const f = fixture();
  try {
    const task = createTask(f.ctx, {
      title: 'legacy', contract: 'c', authorContext: 'a', scope: ['src/x'],
    });
    legacyTransition(f.ctx, {
      id: task.id, to: 'ABANDON', expectedRevision: 0,
    });
    const o = deriveTaskOutcome(f.ctx, task.id);
    assert.equal(o.coverage, 'partial');
    assert.equal(o.journal, null);
    assert.equal(o.packetsServidos, null);
    assert.equal(o.estTok, null);
    assert.equal(o.tokens.real, null);
    assert.equal(o.transiciones.total, 1);
    assert.ok(o.issues.some((i) => i.code === 'OUTCOME_NO_JOURNAL'));
    assert.equal(o.terminalState, 'ABANDON');
  } finally { cleanup(f.dir); }
});

test('operations are deduped across operations/ and archive/operations/', () => {
  const f = fixture();
  try {
    const { id, ops } = terminalOwned(f);
    // Copy the create operation into the archive while leaving the live
    // copy: same operationId in both directories counts once.
    const [opId] = ops;
    fs.mkdirSync(path.join(f.journal, 'archive/operations'),
      { recursive: true });
    fs.cpSync(path.join(f.journal, 'operations', opId),
      path.join(f.journal, 'archive/operations', opId),
      { recursive: true });
    const o = deriveTaskOutcome(f.ctx, id);
    assert.equal(o.journal.operations, 6);
    assert.equal(o.packetsServidos.value, 6);
    assert.equal(o.journal.events, 6);
  } finally { cleanup(f.dir); }
});

test('tokenProvider is validated and never triggers IO here', () => {
  const f = fixture();
  try {
    const { id } = terminalOwned(f);
    const provider = (taskId) => {
      assert.equal(taskId, id);
      return { prompt: 10, completion: 5, total: 15,
        source: 'fake-host', reportedAt: new Date().toISOString() };
    };
    const o = deriveTaskOutcome(f.ctx, id, { tokenProvider: provider });
    assert.equal(o.tokens.real.total, 15);
    assert.equal(o.tokens.real.source, 'fake-host');
    for (const bad of [{ prompt: 'x' }, { total: -1 }, 42,
      { prompt: 1, completion: 1, total: 2, source: '',
        reportedAt: 'now' }]) {
      assert.throws(() => deriveTaskOutcome(f.ctx, id,
        { tokenProvider: () => bad }),
        (e) => e.code === 'OUTCOME_INVALID');
    }
    // Absent provider and null returns both yield tokens.real null.
    assert.equal(deriveTaskOutcome(f.ctx, id).tokens.real, null);
    assert.equal(deriveTaskOutcome(f.ctx, id,
      { tokenProvider: () => null }).tokens.real, null);
  } finally { cleanup(f.dir); }
});

test('outcome output carries no record text (title/contract/context)', () => {
  const f = fixture();
  try {
    const { id } = terminalOwned(f);
    const serialized = JSON.stringify(deriveTaskOutcome(f.ctx, id));
    for (const needle of ['SENSITIVE-TITLE-XYZ', 'SENSITIVE-CONTRACT-XYZ',
      'SENSITIVE-AUTHOR-XYZ']) {
      assert.equal(serialized.includes(needle), false, needle);
    }
  } finally { cleanup(f.dir); }
});

test('non-terminal task is rejected with OUTCOME_INVALID', () => {
  const f = fixture();
  try {
    const created = f.store().create(TASK_INPUT(f));
    assert.throws(() => deriveTaskOutcome(f.ctx, created.record.id),
      (e) => e.code === 'OUTCOME_INVALID');
  } finally { cleanup(f.dir); }
});

test('snapshot tampering propagates, never degrades silently', () => {
  const f = fixture();
  try {
    const { id } = terminalOwned(f);
    const o = deriveTaskOutcome(f.ctx, id);
    // Corrupt the tip snapshot blob: the hash check must fire.
    const snaps = fs.readdirSync(path.join(f.journal, 'snapshots'))
      .filter((n) => n.endsWith('.blob'));
    assert.ok(snaps.length > 0);
    // Find the blob named by the last task event's sourceHash: corrupt
    // every blob; at least the tip one must mismatch.
    for (const n of snaps) {
      fs.writeFileSync(path.join(f.journal, 'snapshots', n), 'tampered');
    }
    assert.throws(() => deriveTaskOutcome(f.ctx, id),
      (e) => e.code === 'JOURNAL_SNAPSHOT_MISMATCH'
        || e.code === 'JOURNAL_SNAPSHOT_MISSING');
    assert.ok(o.coverage === 'full'); // pre-tamper derivation was clean
  } finally { cleanup(f.dir); }
});

test('listTerminalTaskOutcomes covers journal-served and legacy tasks', () => {
  const f = fixture();
  try {
    const { id } = terminalOwned(f);
    const legacy = createTask(f.ctx, {
      title: 'legacy2', contract: 'c', authorContext: 'a', scope: ['src/x'],
    });
    legacyTransition(f.ctx, {
      id: legacy.id, to: 'ABANDON', expectedRevision: 0,
    });
    // A non-terminal owned task must not appear.
    f.store().create(TASK_INPUT(f));
    const list = listTerminalTaskOutcomes(f.ctx);
    assert.equal(list.length, 2);
    const byId = new Map(list.map((o) => [o.taskId, o]));
    assert.equal(byId.get(id).coverage, 'full');
    assert.equal(byId.get(legacy.id).coverage, 'partial');
  } finally { cleanup(f.dir); }
});

test('outcomeMetrics is deterministic and aggregates the population', () => {
  const f = fixture();
  try {
    terminalOwned(f);
    const legacy = createTask(f.ctx, {
      title: 'legacy3', contract: 'c', authorContext: 'a', scope: ['src/x'],
    });
    legacyTransition(f.ctx, {
      id: legacy.id, to: 'ABANDON', expectedRevision: 0,
    });
    const provider = (taskId) => (taskId === legacy.id ? null : {
      prompt: 1, completion: 1, total: 2, source: 'fake',
      reportedAt: new Date().toISOString() });
    const m1 = outcomeMetrics(f.ctx, { tokenProvider: provider });
    const m2 = outcomeMetrics(f.ctx, { tokenProvider: provider });
    assert.deepEqual(m1, m2);
    assert.equal(m1.count, 2);
    assert.deepEqual(m1.byTerminalState, { ABANDON: 2 });
    assert.deepEqual(m1.coverage, { full: 1, partial: 1, unavailable: 0 });
    assert.equal(m1.transiciones.total, 6);
    assert.equal(m1.transiciones.media, 3);
    assert.equal(m1.reworks.total, 1);
    assert.equal(m1.reworks.tasa, 0.5);
    assert.ok(m1.duracionMs.p50 !== null);
    assert.ok(m1.estTok.total > 0);
    assert.ok(m1.estTok.p50 > 0);
    assert.equal(m1.tokens.realTotal, 2);
    assert.equal(m1.tokens.realCoverage, 0.5);
    // Empty population: nulls, not zeros pretending to be data.
    const g = fixture();
    try {
      const empty = outcomeMetrics(g.ctx);
      assert.equal(empty.count, 0);
      assert.equal(empty.duracionMs.p50, null);
      assert.equal(empty.reworks.tasa, null);
      assert.equal(empty.tokens.realTotal, null);
      assert.equal(empty.tokens.realCoverage, null);
    } finally { cleanup(g.dir); }
  } finally { cleanup(f.dir); }
});

test('multiProjectOutcomeMetrics compares projects without manual export (284)', () => {
  const f = fixture();
  const g = fixture();
  try {
    terminalOwned(f);
    const legacy = createTask(g.ctx, {
      title: 'legacy-g', contract: 'c', authorContext: 'a', scope: ['src/x'],
    });
    legacyTransition(g.ctx, {
      id: legacy.id, to: 'ABANDON', expectedRevision: 0,
    });

    const cmp = multiProjectOutcomeMetrics([
      { label: 'alpha', ctx: f.ctx },
      { label: 'beta', ctx: g.ctx },
    ]);
    assert.deepEqual(cmp.projects.map((p) => p.label), ['alpha', 'beta']);
    assert.equal(cmp.projects[0].methodology, f.ctx.config.methodology);
    assert.equal(cmp.projects[0].metrics.count, 1);
    assert.equal(cmp.projects[1].metrics.count, 1);
    // Totals pool the population: counts, rates and coverage add up.
    assert.equal(cmp.totals.count, 2);
    assert.equal(cmp.totals.reworks.total, 1);
    assert.equal(cmp.totals.reworks.tasa, 0.5);
    assert.equal(
      cmp.totals.transiciones.total,
      cmp.projects[0].metrics.transiciones.total
        + cmp.projects[1].metrics.transiciones.total);
    assert.equal(cmp.totals.coverage.full + cmp.totals.coverage.partial, 2);
    assert.deepEqual(cmp.totals.byTerminalState, { ABANDON: 2 });

    // Bare ctx entries are accepted, labelled from the project config.
    const bare = multiProjectOutcomeMetrics([f.ctx]);
    assert.equal(bare.projects[0].label, 'fixture-project');
    assert.equal(bare.totals.count, 1);

    // Empty comparison: same null discipline as a single empty project.
    const empty = multiProjectOutcomeMetrics([]);
    assert.deepEqual(empty.projects, []);
    assert.equal(empty.totals.count, 0);
    assert.equal(empty.totals.duracionMs.p50, null);
    assert.equal(empty.totals.reworks.tasa, null);

    assert.throws(() => multiProjectOutcomeMetrics('nope'), { code: 'INVALID_ARGS' });
    assert.throws(() => multiProjectOutcomeMetrics([{ label: 'x' }]), { code: 'INVALID_ARGS' });
    assert.throws(() => multiProjectOutcomeMetrics([null]), { code: 'INVALID_ARGS' });
  } finally { cleanup(f.dir); cleanup(g.dir); }
});

test('estTok covers each document once: N commits never inflate it N times', () => {
  const f = fixture();
  try {
    const { id, ops } = terminalOwned(f); // 6 ops, one task record
    const o = deriveTaskOutcome(f.ctx, id);
    assert.equal(o.journal.events, 6);
    assert.equal(o.estTok.documents, 1);
    assert.equal(o.estTok.supersededSnapshots, 5);
    // The estimate is the newest verified snapshot of the document, once.
    const tipOp = getJournalOperation(f.bound, ops[1]);
    const tipEvent = tipOp.intent.events.find((e) => e.sourceKind === 'task');
    const tipBytes = fs.statSync(path.join(
      f.journal, 'snapshots', `${tipEvent.sourceHash}.blob`)).size;
    assert.equal(o.estTok.estimatedTokens, Math.ceil(tipBytes / 4));
    // Summing every snapshot (the previous behaviour) was several times
    // larger for the very same document.
    const allBytes = fs.readdirSync(path.join(f.journal, 'snapshots'))
      .filter((n) => n.endsWith('.blob'))
      .reduce((sum, n) =>
        sum + fs.statSync(path.join(f.journal, 'snapshots', n)).size, 0);
    assert.ok(allBytes > tipBytes * 2, `${allBytes} vs ${tipBytes}`);
  } finally { cleanup(f.dir); }
});

test('goals: a truncated goals window fails closed, never INVALID_ID', () => {
  const f = fixture();
  try {
    const goal = createGoal(f.ctx, { title: 'Buried goal' });
    assert.equal(transitionGoal(f.ctx, goal.id, 'active').status, 'active');
    assert.equal(listGoals(f.ctx).truncated, false);
    // Goals are latest-per-id: neither the 1000-line tail (BC-CORE-005) nor
    // a normally-rotated archive segment (BC-CORE-004) amputates them; only
    // a foreign file larger than cap + one maximum line truncates.
    const log = path.join(f.dir,
      ...f.ctx.config.paths.memory.split('/'), 'goals.jsonl');
    const padLine = JSON.stringify({ at: new Date().toISOString(),
      id: crypto.randomUUID(), title: 'pad', description: null,
      status: 'open', horizon: null, metrics: null });
    const pad = [];
    const cap = loadLimits().maxDocumentBytes + 16 * 1024;
    for (let i = 0; i < Math.ceil(cap / padLine.length) + 5; i += 1) {
      pad.push(padLine);
    }
    fs.appendFileSync(log, pad.join('\n') + '\n', 'utf8');
    const listed = listGoals(f.ctx);
    assert.equal(listed.truncated, true);
    // Task 326: the whole-log read echoes its effective window (Infinity),
    // never the legacy finite count a residual message could announce.
    assert.equal(listed.tail, Infinity);
    assert.equal(listed.goals.some((g) => g.id === goal.id), false);
    // An invisible goal must not be reported as non-existent.
    assert.throws(() => transitionGoal(f.ctx, goal.id, 'achieved'),
      (e) => e.code === 'GOAL_LOG_TRUNCATED'
        && !/\d/.test(e.message),
      'the truncated-goals message announces no finite entry count (326)');
    // Nor may a dangling parentGoalId slip through an incomplete window.
    assert.throws(
      () => createGoal(f.ctx, { title: 'Child', parentGoalId: goal.id }),
      (e) => e.code === 'GOAL_LOG_TRUNCATED');
  } finally { cleanup(f.dir); }
});

test('goals: 1000+ lines still resolve and transition (no line cap)', () => {
  const f = fixture();
  try {
    const goal = createGoal(f.ctx, { title: 'Long-lived goal' });
    const log = path.join(f.dir,
      ...f.ctx.config.paths.memory.split('/'), 'goals.jsonl');
    const pad = [];
    for (let i = 0; i < 1000; i += 1) {
      pad.push(JSON.stringify({ at: new Date().toISOString(),
        id: crypto.randomUUID(), title: `pad ${i}`, description: null,
        status: 'open', horizon: null, metrics: null }));
    }
    fs.appendFileSync(log, pad.join('\n') + '\n', 'utf8');
    const listed = listGoals(f.ctx);
    // The old reader cut at 1000 lines and reported truncated.
    assert.equal(listed.truncated, false);
    assert.equal(listed.tail, Infinity);
    assert.ok(listed.goals.some((g) => g.id === goal.id));
    assert.equal(transitionGoal(f.ctx, goal.id, 'active').status, 'active');
  } finally { cleanup(f.dir); }
});
