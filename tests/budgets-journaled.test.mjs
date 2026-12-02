// SPDX-License-Identifier: Apache-2.0
// Journaled operational budgets: consumption is itself a committed journal
// record, exhaustion is surfaced through the declarative preAction path,
// and an apply-phase crash leaves an explicit recoverable receipt instead
// of a silently lost or doubled decrement.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { getJournalOperation, recoverJournalOperation }
  from '../src/core/journal.mjs';
import { evaluateTaskActions } from '../src/core/methodology.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  budgetLedgerRel, budgetStatus, consumeBudgetOperation,
} from '../src/core/budgets.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

function fixture() {
  const dir = makeTempDir('budgets');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'project', name: 'Fixture' }],
  });
  applyPlan(dir, [prepared.file]);
  const areaIds = prepared.workspace.areas.map((area) => area.id);
  const bound = bindWorkspace(ctx, { areaIds });
  const task = createTask(ctx, {
    title: 'Budgeted task', contract: 'C', authorContext: 'fixture', scope: [],
    budget: { maxRecordedOperations: 2 },
  });
  return { dir, ctx, bound, task };
}

test('consumption is journaled, cumulative, and exhaustion reaches preAction gates', () => {
  const f = fixture();
  try {
    const first = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'check_action',
    });
    assert.equal(first.mode, 'applied');
    assert.equal(first.journal.status, 'committed');
    assert.equal(first.ledger.revision, 1);
    assert.equal(first.ledger.events[0].operation, 'check_action');

    const second = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'task_transition',
    });
    assert.equal(second.ledger.revision, 2);
    assert.equal(second.status.usage.maxRecordedOperations, 2);
    assert.deepEqual(second.status.exhausted, ['maxRecordedOperations']);

    const op = getJournalOperation(f.bound, second.journal.operationId);
    assert.equal(op.state, 'committed');
    assert.equal(op.intent.events.length, 1);
    assert.equal(op.intent.events[0].sourceKind, 'budget-ledger');
    assert.equal(op.intent.events[0].operation, 'update');
    assert.ok(budgetLedgerRel(f.ctx, f.task.id).endsWith(`${f.task.id}.json`));

    const status = budgetStatus(f.ctx, f.task.id);
    assert.equal(status.journaled, true);
    assert.equal(status.revision, 2);
    assert.deepEqual(status.exhausted, ['maxRecordedOperations']);

    writeJson(f.dir, 'hooked/policy/hooks.json', {
      schemaVersion: 1,
      hooks: {},
      preAction: [{
        id: 'budget-exhausted',
        when: { action: '*', budgetExhausted: true },
        then: 'require-gate',
        reason: 'fixture budget gate',
      }],
    });
    const installRoot = f.dir.replace(/\\/g, '/') + '/hooked';
    const evaluated = evaluateTaskActions(f.ctx,
      { ...f.task, state: 'PLAN' }, { installRoot });
    assert.ok(evaluated.permitted.includes('read'));
    assert.ok(evaluated.actionHooks.gated.some((g) =>
      g.action === 'read' && g.hook === 'budget-exhausted'));
    assert.deepEqual(evaluated.budget.exhausted, ['maxRecordedOperations']);

    assert.throws(() => consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'verify_run',
    }), (e) => e.code === 'BUDGET_EXHAUSTED'
      && e.message.includes('maxRecordedOperations'));
  } finally { cleanup(f.dir); }
});

test('apply-phase crash preserves old bytes and recovery allows exactly one later decrement', () => {
  const f = fixture();
  const open = fs.openSync;
  try {
    const first = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'check_action',
    });
    assert.equal(first.journal.status, 'committed');
    fs.openSync = function (file, flags, ...args) {
      if (String(file).includes('.upd-') && flags === 'wx') {
        const error = new Error('fixture budget temp failure');
        error.code = 'EIO';
        throw error;
      }
      return open.call(this, file, flags, ...args);
    };
    const crashed = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'task_transition',
    });
    fs.openSync = open;
    assert.equal(crashed.mode, 'unconfirmed');
    assert.equal(crashed.journal.status, 'unconfirmed');

    // The prepared receipt blocks new writes until explicit recovery; the
    // visible ledger is still the last committed revision (no phantom spend).
    assert.equal(budgetStatus(f.ctx, f.task.id).revision, 1);
    assert.throws(() => consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'verify_run',
    }), (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');

    const loaded = getJournalOperation(f.bound, crashed.journal.operationId);
    const recovered = recoverJournalOperation(f.bound, crashed.journal.operationId, {
      action: 'abandon-prepared',
      expectedIntentDigest: loaded.intentDigest,
      reason: 'fixture recovery after simulated crash',
    });
    assert.equal(recovered.state, 'abandoned');
    assert.equal(budgetStatus(f.ctx, f.task.id).revision, 1);

    const second = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'task_transition',
    });
    assert.equal(second.mode, 'applied');
    assert.equal(second.ledger.revision, 2);
    assert.deepEqual(second.status.exhausted, ['maxRecordedOperations']);
  } finally { fs.openSync = open; cleanup(f.dir); }
});

test('fail results form the consecutive-fail measure', () => {
  const f = fixture();
  try {
    consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'verify_run', result: 'fail',
    });
    const failed = consumeBudgetOperation(f.ctx, {
      taskId: f.task.id, operation: 'verify_run', result: 'fail',
    });
    assert.equal(failed.status.usage.maxConsecutiveFails, 2);
    assert.equal(failed.status.usage.maxRecordedOperations, 2);
  } finally { cleanup(f.dir); }
});
