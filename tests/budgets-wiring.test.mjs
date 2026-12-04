// SPDX-License-Identifier: Apache-2.0
// Automatic budget wiring: enrolled transitions compose ledger decrement and
// task mutation in one journaled CAS operation, verify runs reserve then
// correct their outcome, and unenrolled projects stay outside the measured
// set. Crash recovery is asserted by counting ledger events, not intentions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { getJournalOperation, recoverJournalOperation }
  from '../src/core/journal.mjs';
import {
  createOwnedTaskStore, transitionTask,
} from '../src/core/transition.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  budgetLedgerRel, budgetStatus, prepareComposedBudgetConsumption,
} from '../src/core/budgets.mjs';
import {
  applyAddCommand, applyApproveCommand, runVerifyCommand,
} from '../src/core/verify-commands.mjs';
import {
  VALID_ANSWERS, cleanup, exists, makeTempDir, readJson, writeFile,
  writeJson,
} from './helpers.mjs';

function fixture({ budget = { maxRecordedOperations: 4 } } = {}) {
  const dir = makeTempDir('budgets-wiring');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'project', name: 'Fixture' }],
  });
  applyPlan(dir, [prepared.file]);
  const areaIds = prepared.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds });
  const input = {
    title: 'Budgeted task', contract: 'C', authorContext: 'fixture', scope: [],
    ...(budget === null ? {} : { budget }),
  };
  const task = createTask(ctx, input);
  return { dir, ctx, bound, areaIds, task };
}

function ledger(f, taskId = f.task.id) {
  return readJson(f.dir, budgetLedgerRel(f.ctx, taskId));
}

test('enrolled legacy transition composes budget decrement and task update in one operation', () => {
  const f = fixture();
  try {
    assert.equal(exists(f.dir, budgetLedgerRel(f.ctx, f.task.id)), false);
    const next = transitionTask(f.ctx, {
      id: f.task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.equal(next.state, 'STALL');
    assert.equal(next.revision, 1);

    const current = ledger(f);
    assert.equal(current.revision, 1);
    assert.equal(current.events.length, 1);
    assert.equal(current.events[0].operation, 'task_transition');
    const op = getJournalOperation(f.bound, current.tipOperationId);
    assert.equal(op.state, 'committed');
    assert.equal(op.intent.events.length, 2);
    assert.equal(op.intent.events[0].sourceKind, 'budget-ledger');
    assert.equal(op.intent.events[1].sourceKind, 'task');
    assert.equal(current.events[0].journalOperationId, op.intent.operationId);
    assert.equal(budgetStatus(f.ctx, f.task.id).usage.maxRecordedOperations, 1);
  } finally { cleanup(f.dir); }
});

test('rejected or unenrolled transitions create no ledger and no consumption', () => {
  const rejected = fixture();
  try {
    assert.throws(() => transitionTask(rejected.ctx, {
      id: rejected.task.id, to: 'VERIFY', expectedRevision: 0,
    }), (e) => e.code === 'INVALID_TRANSITION');
    assert.equal(exists(
      rejected.dir, budgetLedgerRel(rejected.ctx, rejected.task.id)), false);
    assert.equal(getTask(rejected.ctx, rejected.task.id).revision, 0);
  } finally { cleanup(rejected.dir); }

  const plain = fixture({ budget: null });
  try {
    const next = transitionTask(plain.ctx, {
      id: plain.task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.equal(next.state, 'STALL');
    assert.equal(exists(
      plain.dir, budgetLedgerRel(plain.ctx, plain.task.id)), false);
  } finally { cleanup(plain.dir); }
});

test('exhaustion blocks before the mutation and does not add consumption', () => {
  const f = fixture({ budget: { maxRecordedOperations: 1 } });
  try {
    const first = transitionTask(f.ctx, {
      id: f.task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.equal(first.state, 'STALL');
    assert.equal(ledger(f).events.length, 1);
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'PLAN', expectedRevision: 1,
    }), (e) => e.code === 'BUDGET_EXHAUSTED'
      && e.message.includes('maxRecordedOperations'));
    assert.equal(getTask(f.ctx, f.task.id).state, 'STALL');
    assert.equal(getTask(f.ctx, f.task.id).revision, 1);
    assert.equal(ledger(f).events.length, 1);
  } finally { cleanup(f.dir); }
});

test('crash inside composed transition recovery permits exactly one later decrement', () => {
  const f = fixture();
  const open = fs.openSync;
  try {
    // Enroll before fault injection: the zero-event ledger creation is not
    // the operation under test. The crash below hits staging inside the
    // composed ledger+task update, before either rename can happen.
    const prepared = prepareComposedBudgetConsumption(f.ctx, {
      taskId: f.task.id, operation: 'task_transition',
    });
    assert.ok(prepared !== null);
    assert.equal(ledger(f).events.length, 0);

    fs.openSync = function (file, flags, ...args) {
      if (String(file).includes('.upd-') && flags === 'wx') {
        const error = new Error('fixture composed apply failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    let crashed = null;
    try {
      transitionTask(f.ctx, {
        id: f.task.id, to: 'STALL', expectedRevision: 0,
      });
    } catch (e) { crashed = e; }
    fs.openSync = open;
    assert.equal(crashed?.code, 'JOURNAL_SOURCE_UNCONFIRMED');
    assert.equal(getTask(f.ctx, f.task.id).revision, 0);
    assert.equal(ledger(f).events.length, 0);

    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'STALL', expectedRevision: 0,
    }), (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');
    const operationId = crashed.journal.operationId;
    const loaded = getJournalOperation(f.bound, operationId);
    const recovered = recoverJournalOperation(f.bound, operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: loaded.intentDigest,
      reason: 'fixture recovery after composed apply crash',
    });
    assert.equal(recovered.state, 'abandoned');

    const next = transitionTask(f.ctx, {
      id: f.task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.equal(next.state, 'STALL');
    assert.equal(ledger(f).events.length, 1);
    assert.equal(ledger(f).events[0].operation, 'task_transition');
  } finally { fs.openSync = open; cleanup(f.dir); }
});

test('owned task transition admits the composed ledger event and still proves the chain', () => {
  const f = fixture();
  try {
    const store = createOwnedTaskStore(f.ctx, { areaIds: f.areaIds });
    const created = store.create({
      areaIds: f.areaIds,
      task: {
        title: 'Owned budgeted task', contract: 'C',
        authorContext: 'fixture', scope: [],
        budget: { maxRecordedOperations: 3 },
      },
    });
    const transitioned = store.transition({
      areaIds: f.areaIds,
      transition: {
        id: created.record.id, to: 'STALL', expectedRevision: 0,
      },
    });
    assert.equal(transitioned.updateConfirmed, true);
    assert.equal(transitioned.record.state, 'STALL');
    const current = ledger(f, created.record.id);
    assert.equal(current.events.length, 1);
    const op = getJournalOperation(f.bound, current.tipOperationId);
    assert.equal(op.intent.events.length, 3);
    assert.deepEqual(op.intent.events.map((event) => event.sourceKind), [
      'budget-ledger', 'task', 'record-ownership',
    ]);
    assert.equal(store.get(created.record.id).record.state, 'STALL');
  } finally { cleanup(f.dir); }
});

test('verify run reserves once before spawn and corrects the pessimistic result after close', async () => {
  const f = fixture();
  try {
    writeFile(f.dir, 'scripts/ok.mjs', 'console.log("budget-verify-ok");\n');
    const { record } = applyAddCommand(
      f.ctx, { command: 'node scripts/ok.mjs' });
    applyApproveCommand(f.ctx, record.id);
    const result = await runVerifyCommand(f.ctx, record.id, {
      taskId: f.task.id,
      asserts: { expectExit: 0, expectStdout: 'budget-verify-ok' },
    });
    assert.equal(result.status, 'exit');
    assert.equal(result.budget.operation, 'verify_run');
    assert.equal(result.budget.initialResult, 'error');
    assert.equal(result.budget.result, 'pass');
    assert.equal(result.budget.resultCorrection.mode, 'applied');

    const current = ledger(f);
    assert.equal(current.events.length, 1);
    assert.equal(current.events[0].operation, 'verify_run');
    assert.equal(current.events[0].result, 'pass');
    assert.equal(current.events[0].journalOperationId,
      result.budget.consumptionOperationId);
    assert.equal(current.revision, 2); // consumption + result correction
    const status = budgetStatus(f.ctx, f.task.id);
    assert.equal(status.usage.maxRecordedOperations, 1);
    assert.equal(status.usage.maxConsecutiveFails, 0);
  } finally { cleanup(f.dir); }
});

test('unenrolled verify run keeps the legacy result shape', async () => {
  const f = fixture({ budget: null });
  try {
    writeFile(f.dir, 'scripts/plain.mjs', 'console.log("plain-ok");\n');
    const { record } = applyAddCommand(
      f.ctx, { command: 'node scripts/plain.mjs' });
    applyApproveCommand(f.ctx, record.id);
    const result = await runVerifyCommand(f.ctx, record.id, { taskId: null });
    assert.equal(result.status, 'exit');
    assert.equal(Object.hasOwn(result, 'budget'), false);
    assert.equal(exists(f.dir, budgetLedgerRel(f.ctx, f.task.id)), false);
  } finally { cleanup(f.dir); }
});
