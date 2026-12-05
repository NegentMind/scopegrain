// SPDX-License-Identifier: Apache-2.0
// Structured context save points: journaled versioned-mutable chain.
// Covers creation, verified reads, supersession semantics, input and
// stored-shape validation, tamper evidence and journal consistency —
// every superseded state stays recoverable as a journal pre-image.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  getJournalOperation, readJournalSnapshot, readJournalUpdatePreimage,
} from '../src/core/journal.mjs';
import {
  prepareSavepointSave, readVerifiedSavepoint, savepointRel,
  saveSavepoint, validateSavepointInput, validateSavepointShape,
} from '../src/core/savepoints.mjs';
import { ensureSessionsDir, prepareSession } from '../src/core/sessions.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function fixture() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const areaIds = ws.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds });
  const task = createTask(ctx, {
    title: 'Savepointed task', contract: 'C', authorContext: 'fixture',
    scope: [],
  });
  return { dir, ctx, bound, task };
}

function withSession(f) {
  const prepared = prepareSession(f.ctx, { taskId: f.task.id, limit: 5 });
  ensureSessionsDir(f.ctx);
  applyPlan(f.dir, [prepared.file]);
  return prepared.session;
}

const INPUT = {
  hypotheses: ['el indice de estructura quedo obsoleto'],
  pendingDecisions: ['versionado mutable vs create-only'],
  nextStep: 'cablear el verbo savepoint save en el CLI',
};

test('create: first save is one committed journaled creation at revision 1', () => {
  const f = fixture();
  try {
    const result = saveSavepoint(f.ctx, { ...INPUT, activeTask: f.task.id });
    assert.equal(result.mode, 'applied');
    assert.equal(result.journal.status, 'committed');
    const sp = result.savepoint;
    assert.equal(sp.revision, 1);
    assert.equal(sp.activeTask, f.task.id);
    assert.equal(sp.sessionId, null);
    assert.deepEqual(sp.hypotheses, INPUT.hypotheses);
    assert.deepEqual(sp.pendingDecisions, INPUT.pendingDecisions);
    assert.equal(sp.nextStep, INPUT.nextStep);
    assert.equal(sp.createdAt, sp.updatedAt);

    // On-disk bytes are exactly the journaled post-image.
    const rel = savepointRel(f.ctx);
    assert.ok(rel.endsWith('savepoint.json'));
    const bytes = fs.readFileSync(
      path.join(f.dir, ...rel.split('/')));
    const op = getJournalOperation(f.bound, result.journal.operationId);
    assert.equal(op.state, 'committed');
    assert.equal(op.intent.events.length, 1);
    const event = op.intent.events[0];
    assert.equal(event.sourceKind, 'savepoint');
    assert.equal(event.recordId, sp.id);
    assert.equal(event.operation, 'create');
    const snapshot = readJournalSnapshot(
      f.bound, result.journal.operationId, event.eventId);
    assert.ok(snapshot.equals(bytes));

    // The verified read round-trips the same record.
    const read = readVerifiedSavepoint(f.ctx, f.bound);
    assert.deepEqual(read.savepoint, sp);
  } finally { cleanup(f.dir); }
});

test('supersede: second save bumps revision, preserves id/createdAt and chains the journal', () => {
  const f = fixture();
  try {
    const first = saveSavepoint(f.ctx, INPUT);
    const second = saveSavepoint(f.ctx, {
      ...INPUT, nextStep: 'continuar con los tests de integracion',
      hypotheses: [],
    });
    assert.equal(second.mode, 'applied');
    const sp = second.savepoint;
    assert.equal(sp.revision, 2);
    assert.equal(sp.id, first.savepoint.id);
    assert.equal(sp.createdAt, first.savepoint.createdAt);
    assert.ok(Date.parse(sp.updatedAt) >= Date.parse(sp.createdAt));
    assert.deepEqual(sp.hypotheses, []);
    assert.equal(sp.nextStep, 'continuar con los tests de integracion');

    // The update event chains on the first tip: sourceRevision and
    // previousHash prove exactly which bytes were superseded.
    const op = getJournalOperation(f.bound, second.journal.operationId);
    const event = op.intent.events[0];
    assert.equal(event.operation, 'update');
    assert.equal(event.sourceRevision, 1);
    const preimage = readJournalUpdatePreimage(
      f.bound, second.journal.operationId, event.eventId);
    const firstBytes = Buffer.from(
      JSON.stringify(first.savepoint, null, 2) + '\n', 'utf8');
    assert.ok(preimage.equals(firstBytes),
      'journal keeps the superseded save point as pre-image');

    // The verified read sees only the new tip.
    const read = readVerifiedSavepoint(f.ctx, f.bound);
    assert.equal(read.savepoint.revision, 2);
    assert.equal(read.savepoint.tipOperationId, second.journal.operationId);
  } finally { cleanup(f.dir); }
});

test('references: sessionId and activeTask must exist at write time', () => {
  const f = fixture();
  try {
    const session = withSession(f);
    const ok = saveSavepoint(f.ctx, {
      ...INPUT, sessionId: session.id, activeTask: f.task.id,
    });
    assert.equal(ok.savepoint.sessionId, session.id);

    assert.throws(() => saveSavepoint(f.ctx, {
      ...INPUT,
      sessionId: '123e4567-e89b-42d3-a456-426614174000',
    }), (e) => e.code === 'SESSION_NOT_FOUND');
    assert.throws(() => saveSavepoint(f.ctx, {
      ...INPUT,
      activeTask: '123e4567-e89b-42d3-a456-426614174000',
    }), (e) => e && typeof e.code === 'string' && e.code !== 'INTERNAL');
  } finally { cleanup(f.dir); }
});

test('input validation: closed keys, required nextStep, bounded lists', () => {
  assert.throws(() => validateSavepointInput(null),
    (e) => e.code === 'INVALID_SAVEPOINT_INPUT');
  assert.throws(() => validateSavepointInput({ ...INPUT, bogus: 1 }),
    (e) => e.code === 'UNKNOWN_KEY');
  assert.throws(() => validateSavepointInput({ hypotheses: [] }),
    (e) => e.code === 'INVALID_VALUE'); // nextStep missing
  assert.throws(() => validateSavepointInput({ ...INPUT, nextStep: '  ' }),
    (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => validateSavepointInput({ ...INPUT, hypotheses: [''] }),
    (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => validateSavepointInput({
    ...INPUT, hypotheses: Array(101).fill('h'),
  }), (e) => e.code === 'INVALID_VALUE');
  assert.throws(() => validateSavepointInput({
    ...INPUT, activeTask: 'not-a-uuid',
  }), (e) => e.code === 'INVALID_VALUE');
  // Null ties and empty lists are explicit, valid states.
  validateSavepointInput({
    sessionId: null, activeTask: null,
    hypotheses: [], pendingDecisions: [], nextStep: 'x',
  });
});

test('stored shape: closed keys, revision >= 1, canonical chronology', () => {
  const valid = {
    schemaVersion: 1,
    id: '123e4567-e89b-42d3-a456-426614174000',
    revision: 1,
    tipOperationId: '123e4567-e89b-42d3-a456-426614174001',
    sessionId: null, activeTask: null,
    hypotheses: [], pendingDecisions: [], nextStep: 'x',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  validateSavepointShape(valid);
  assert.throws(() => validateSavepointShape({ ...valid, extra: 1 }),
    (e) => e.code === 'SAVEPOINT_MALFORMED');
  assert.throws(() => validateSavepointShape({ ...valid, revision: 0 }),
    (e) => e.code === 'SAVEPOINT_MALFORMED');
  assert.throws(() => validateSavepointShape({
    ...valid, updatedAt: '2025-12-31T23:59:59.000Z',
  }), (e) => e.code === 'SAVEPOINT_MALFORMED');
});

test('tamper evidence: manual edits fail closed, absence reads as null', () => {
  const f = fixture();
  try {
    // No save point at all: verified read is null, never an error.
    assert.equal(readVerifiedSavepoint(f.ctx, f.bound), null);

    const saved = saveSavepoint(f.ctx, INPUT);
    assert.equal(saved.mode, 'applied');

    // A manual edit diverges the file from its journaled post-image.
    const rel = savepointRel(f.ctx);
    const abs = path.join(f.dir, ...rel.split('/'));
    fs.writeFileSync(abs, JSON.stringify({
      ...saved.savepoint, nextStep: 'injected by hand',
    }, null, 2) + '\n');
    assert.throws(() => readVerifiedSavepoint(f.ctx, f.bound),
      (e) => e.code === 'SAVEPOINT_MALFORMED'
        && e.message.includes('journal tip'));

    // Malformed stored JSON fails closed as well.
    fs.writeFileSync(abs, '{ not json');
    assert.throws(() => readVerifiedSavepoint(f.ctx, f.bound),
      (e) => e.code === 'SAVEPOINT_MALFORMED');
  } finally { cleanup(f.dir); }
});

test('prepare is read-only: dry-run validation writes nothing', () => {
  const f = fixture();
  try {
    const prepared = prepareSavepointSave(f.ctx,
      { ...INPUT, activeTask: f.task.id });
    assert.equal(prepared.mode, 'create');
    assert.equal(prepared.current, null);
    assert.equal(prepared.prospective.revision, 1);
    assert.equal(prepared.prospective.activeTask, f.task.id);
    const rel = savepointRel(f.ctx);
    assert.equal(fs.existsSync(path.join(f.dir, ...rel.split('/'))), false);

    saveSavepoint(f.ctx, INPUT);
    const second = prepareSavepointSave(f.ctx, INPUT);
    assert.equal(second.mode, 'supersede');
    assert.equal(second.current.revision, 1);
    assert.equal(second.prospective.revision, 2);
    assert.equal(second.prospective.id, second.current.id);
  } finally { cleanup(f.dir); }
});

test('unconfirmed apply-phase crash preserves the previous tip', () => {
  const f = fixture();
  const open = fs.openSync;
  try {
    const first = saveSavepoint(f.ctx, INPUT);
    assert.equal(first.journal.status, 'committed');
    fs.openSync = function (file, flags, ...args) {
      if (String(file).includes('.upd-') && flags === 'wx') {
        const error = new Error('fixture savepoint temp failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    const crashed = saveSavepoint(f.ctx,
      { ...INPUT, nextStep: 'never applied' });
    fs.openSync = open;
    assert.equal(crashed.mode, 'unconfirmed');
    assert.equal(crashed.savepoint, null);
    // The visible tip is still the committed first save — no phantom state.
    const read = readVerifiedSavepoint(f.ctx, f.bound);
    assert.equal(read.savepoint.revision, 1);
    assert.equal(read.savepoint.nextStep, INPUT.nextStep);
  } finally {
    fs.openSync = open;
    cleanup(f.dir);
  }
});

test('write requires a journaled workspace and fails closed without one', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    assert.throws(() => saveSavepoint(ctx, INPUT),
      (e) => e && typeof e.code === 'string');
  } finally { cleanup(dir); }
});
