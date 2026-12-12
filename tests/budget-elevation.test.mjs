// SPDX-License-Identifier: Apache-2.0
// Task 259 (H-11): budgets cannot self-elevate, and task/plan precedence is
// resolved once in the loader (effectiveBudgetLimits), not per consumer.
//
// Rule fixed here:
// - Precedence per limit key: policy budgetDefaults are fallbacks only.
//   When a task and/or its plan declare a value, the EFFECTIVE ceiling is
//   the most restrictive declared value (numeric minimum; an explicit null
//   in one layer is unbounded for THAT layer only and never erases the
//   other layer's cap). Neither layer can widen the other.
// - A task's own meta update may tighten (or keep) its effective ceiling
//   but never raise any key above the current effective value; raising,
//   disabling (null) or de-enrolling a measure is a self-elevation and is
//   refused with BUDGET_SELF_ELEVATION and no effects. Legitimate elevation
//   flows through the layers above the task: the plan budget (applied by
//   the loader where the task declares no stricter cap) and the budget
//   declared at creation time.
// - Invalid budget configuration reaching the loader fails closed with
//   BUDGET_CONFIG_INVALID instead of being silently ignored (which would
//   read as "no cap").
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { effectiveBudgetLimits } from '../src/core/budgets.mjs';
import {
  transitionTask, updateTaskMeta, evaluateTaskMeta,
} from '../src/core/transition.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

// --- Loader precedence (pure) ----------------------------------------------

test('loader: a lax plan cannot widen a strict task limit', () => {
  const limits = effectiveBudgetLimits(
    { budget: { maxRecordedOperations: 4 } },
    { plan: { budget: { maxRecordedOperations: 100 } } });
  assert.equal(limits.maxRecordedOperations, 4);
});

test('loader: a strict plan still caps a lax task limit (most restrictive declared wins)', () => {
  const limits = effectiveBudgetLimits(
    { budget: { maxRecordedOperations: 100 } },
    { plan: { budget: { maxRecordedOperations: 4 } } });
  assert.equal(limits.maxRecordedOperations, 4);
});

test('loader: explicit null in one layer does not erase the other layer cap', () => {
  const planNull = effectiveBudgetLimits(
    { budget: { maxRecordedOperations: 5 } },
    { plan: { budget: { maxRecordedOperations: null } } });
  assert.equal(planNull.maxRecordedOperations, 5);
  const taskNull = effectiveBudgetLimits(
    { budget: { maxRecordedOperations: null } },
    { plan: { budget: { maxRecordedOperations: 5 } } });
  assert.equal(taskNull.maxRecordedOperations, 5);
});

test('loader: plan budget legitimately raises a task with no stricter explicit cap', () => {
  const limits = effectiveBudgetLimits(
    { budget: null },
    { plan: { budget: { maxRecordedOperations: 50 } } });
  assert.equal(limits.maxRecordedOperations, 50);
});

test('loader: defaults stay intact when neither task nor plan declares a budget', () => {
  const limits = effectiveBudgetLimits({ budget: null }, { plan: null });
  assert.equal(limits.maxRecordedOperations, 40);
  assert.equal(limits.maxIterations, 10);
  assert.equal(limits.maxConsecutiveFails, 5);
});

test('loader: single-layer explicit null still disables that measure', () => {
  const limits = effectiveBudgetLimits(
    { budget: { maxRecordedOperations: null } }, { plan: null });
  assert.equal(limits.maxRecordedOperations, null);
});

test('loader: invalid budget configuration fails closed with a typed error', () => {
  const invalid = (task, plan) => () => effectiveBudgetLimits(task, { plan });
  for (const fn of [
    invalid({ budget: { maxRecordedOperations: 0 } }, null),
    invalid({ budget: { maxRecordedOperations: 1.5 } }, null),
    invalid({ budget: { maxRecordedOperations: -3 } }, null),
    invalid({ budget: { maxRecordedOperations: '4' } }, null),
    invalid({ budget: { maxToolCalls: 5 } }, null),
    invalid({ budget: 'lax' }, null),
    invalid({ budget: null }, { budget: { maxIterations: 0 } }),
    invalid({ budget: null }, { budget: { nope: 1 } }),
  ]) {
    assert.throws(fn, (e) => e.code === 'BUDGET_CONFIG_INVALID');
  }
});

// --- Self-elevation through the task meta path (integration) ---------------

function fixture({ budget = { maxRecordedOperations: 2 } } = {}) {
  const dir = makeTempDir('budget-elevation');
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
    title: 'Budgeted task', contract: 'C', authorContext: 'fixture',
    scope: [],
    ...(budget === null ? {} : { budget }),
  });
  return { dir, ctx, bound, areaIds, task };
}

test('meta: raising the own task budget is refused without effects', () => {
  const f = fixture();
  try {
    assert.throws(() => updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: { maxRecordedOperations: 99 } },
    }), (e) => e.code === 'BUDGET_SELF_ELEVATION');
    const stored = getTask(f.ctx, f.task.id);
    assert.equal(stored.revision, 0);
    assert.equal(stored.budget.maxRecordedOperations, 2);
  } finally { cleanup(f.dir); }
});

test('meta: the pure preview path applies the same guard', () => {
  const f = fixture();
  try {
    const task = getTask(f.ctx, f.task.id);
    assert.throws(() => evaluateTaskMeta(f.ctx, task, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: { maxRecordedOperations: null } },
    }), (e) => e.code === 'BUDGET_SELF_ELEVATION');
  } finally { cleanup(f.dir); }
});

test('meta: tightening the own budget stays allowed', () => {
  const f = fixture();
  try {
    const next = updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: { maxRecordedOperations: 1 } },
    });
    assert.equal(next.revision, 1);
    assert.equal(next.budget.maxRecordedOperations, 1);
  } finally { cleanup(f.dir); }
});

test('meta: de-enrolling (budget null) cannot raise the effective ceiling', () => {
  const f = fixture();
  try {
    assert.throws(() => updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: null },
    }), (e) => e.code === 'BUDGET_SELF_ELEVATION');
    assert.equal(getTask(f.ctx, f.task.id).revision, 0);
  } finally { cleanup(f.dir); }
});

test('meta: raising one key while tightening another is refused as a whole', () => {
  const f = fixture();
  try {
    assert.throws(() => updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: { maxRecordedOperations: 1, maxIterations: 999 } },
    }), (e) => e.code === 'BUDGET_SELF_ELEVATION');
    const stored = getTask(f.ctx, f.task.id);
    assert.equal(stored.revision, 0);
    assert.equal(stored.budget.maxRecordedOperations, 2);
  } finally { cleanup(f.dir); }
});

test('meta: enrolling an unenrolled task with a cap at or below the defaults is allowed', () => {
  const f = fixture({ budget: null });
  try {
    const next = updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 0,
      set: { budget: { maxRecordedOperations: 3 } },
    });
    assert.equal(next.budget.maxRecordedOperations, 3);
  } finally { cleanup(f.dir); }
});

test('exhausted task cannot self-elevate out of BUDGET_EXHAUSTED', () => {
  const f = fixture({ budget: { maxRecordedOperations: 1 } });
  try {
    transitionTask(f.ctx, {
      id: f.task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'PLAN', expectedRevision: 1,
    }), (e) => e.code === 'BUDGET_EXHAUSTED');
    assert.throws(() => updateTaskMeta(f.ctx, {
      id: f.task.id, expectedRevision: 1,
      set: { budget: { maxRecordedOperations: 100 } },
    }), (e) => e.code === 'BUDGET_SELF_ELEVATION');
    assert.throws(() => transitionTask(f.ctx, {
      id: f.task.id, to: 'PLAN', expectedRevision: 1,
    }), (e) => e.code === 'BUDGET_EXHAUSTED');
    const stored = getTask(f.ctx, f.task.id);
    assert.equal(stored.state, 'STALL');
    assert.equal(stored.revision, 1);
  } finally { cleanup(f.dir); }
});
