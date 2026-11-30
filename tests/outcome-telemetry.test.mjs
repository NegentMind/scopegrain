// SPDX-License-Identifier: Apache-2.0
// f3-task-telemetry: deriveTaskOutcome / listTerminalTaskOutcomes in
// outcomes.mjs and outcomeMetrics in metrics.mjs. Derivations read task
// history plus committed journal operations (live + archive, deduped by
// operationId, snapshots hash-verified) and never copy record text.
import test from 'node:test';
import assert from 'node:assert/strict';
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
import { outcomeMetrics } from '../src/core/metrics.mjs';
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
    assert.equal(o.estTok.basis, 'snapshot-bytes');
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
