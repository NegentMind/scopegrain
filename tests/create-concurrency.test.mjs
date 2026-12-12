// SPDX-License-Identifier: Apache-2.0
// Task 261 (H-21): createKey idempotency and plan creation must hold a
// bounded verified lock across check+write, and a kill mid-apply of a
// plan create must never leave member tasks orphaned without their plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../src/core/locks.mjs';
import {
  createTask, getTask, listTasks, prepareTask,
} from '../src/core/tasks.mjs';
import { getPlan, preparePlan } from '../src/core/plans.mjs';
import { finishCreation } from '../src/cli/creation.mjs';
import { cmdPlan } from '../src/cli/plan.mjs';
import { createOwnedTaskStore } from '../src/core/transition.mjs';
import { createOwnedPlanStore } from '../src/core/plans.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, exists, makeTempDir, writeJson,
} from './helpers.mjs';

const PLAN_GOOD = {
  key: 'rel-261',
  title: 'Plan 261',
  authorContext: 'ctx-261',
  tasks: [
    { key: 'base', title: 'Base', contract: 'c', scope: [], dependsOn: [] },
    { key: 'api', title: 'API', contract: 'c', scope: [], dependsOn: ['base'] },
  ],
};

function ctxFixture(name = 'create-concurrency') {
  const dir = makeTempDir(name);
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  return { dir, ctx: resolveContext({ project: dir }) };
}

const tasksDir = (dir) => path.join(dir, 'docs', 'agent', 'tasks');
const plansDir = (dir) => path.join(dir, 'docs', 'agent', 'plans');
const taskLockPath = (dir) => path.join(tasksDir(dir), '.create.lock');
const planLockPath = (dir) => path.join(plansDir(dir), '.create.lock');
const holdersOf = (ctx, key) =>
  listTasks(ctx).tasks.filter((t) => t.createKey === key);

test('261: createTask refuses while a live creation lock is held, writes nothing, typed error preserved after', () => {
  const { dir, ctx } = ctxFixture();
  let holder;
  try {
    fs.mkdirSync(tasksDir(dir), { recursive: true });
    holder = acquireVerifiedLock(taskLockPath(dir), 'TASK_LOCKED', 'held');
    assert.throws(
      () => createTask(ctx, {
        title: 'K', contract: 'C', authorContext: 'a', createKey: 'k-live',
      }),
      (e) => e.code === 'TASK_LOCKED' || e.code === 'TASK_CONFLICT');
    assert.equal(listTasks(ctx).tasks.length, 0);
    releaseVerifiedLock(holder);
    holder = undefined;
    const winner = createTask(ctx, {
      title: 'K', contract: 'C', authorContext: 'a', createKey: 'k-live',
    });
    assert.equal(winner.createKey, 'k-live');
    // After the winner commits, the same key keeps its typed conflict.
    assert.throws(
      () => createTask(ctx, {
        title: 'K2', contract: 'C', authorContext: 'a', createKey: 'k-live',
      }),
      (e) => e.code === 'TASK_CONFLICT');
    assert.equal(holdersOf(ctx, 'k-live').length, 1);
  } finally {
    if (holder) { try { releaseVerifiedLock(holder); } catch { /* held */ } }
    cleanup(dir);
  }
});

test('261: CLI finishCreation rechecks createKey under the lock (prepare race cannot duplicate)', async () => {
  const { dir, ctx } = ctxFixture();
  try {
    // Both preparations pass the check: this is the race window.
    const p1 = prepareTask(ctx, {
      title: 'R1', contract: 'C', authorContext: 'a', createKey: 'k-race',
    });
    const p2 = prepareTask(ctx, {
      title: 'R2', contract: 'C', authorContext: 'a', createKey: 'k-race',
    });
    await finishCreation(ctx, 'task', p1.task, p1.file, { '--apply': true });
    await assert.rejects(
      finishCreation(ctx, 'task', p2.task, p2.file, { '--apply': true }),
      (e) => e.code === 'TASK_CONFLICT');
    assert.equal(holdersOf(ctx, 'k-race').length, 1);
    assert.equal(holdersOf(ctx, 'k-race')[0].id, p1.task.id);
  } finally { cleanup(dir); }
});

test('261: plan files are ordered plan+mirror before member tasks; kill after first write leaves no orphan tasks', () => {
  const { dir, ctx } = ctxFixture();
  try {
    const prepared = preparePlan(ctx, PLAN_GOOD);
    const rels = prepared.files.map((f) => f.rel);
    const planRel = `docs/agent/plans/${PLAN_GOOD.key}.json`;
    const mirrorRel = `docs/agent/plans/.members/${PLAN_GOOD.key}.json`;
    const planIdx = rels.indexOf(planRel);
    const mirrorIdx = rels.indexOf(mirrorRel);
    const taskIdxs = rels.flatMap((rel, i) =>
      rel.startsWith('docs/agent/tasks/') ? [i] : []);
    assert.ok(planIdx >= 0 && mirrorIdx >= 0 && taskIdxs.length === 2);
    assert.ok(planIdx < Math.min(...taskIdxs),
      `plan file must precede member tasks: ${rels.join(', ')}`);
    assert.ok(mirrorIdx < Math.min(...taskIdxs),
      `mirror must precede member tasks: ${rels.join(', ')}`);
    // Simulate a kill after the first applied file.
    applyPlan(dir, preflightPlan(dir, prepared.files.slice(0, 1)));
    const planExists = exists(dir, planRel);
    const orphans = listTasks(ctx).tasks.filter((t) =>
      t.planKey === PLAN_GOOD.key && !planExists);
    assert.equal(orphans.length, 0,
      'no member task may exist without its plan after a kill');
    // The remainder still applies cleanly (plan file is a noop).
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const plan = getPlan(ctx, PLAN_GOOD.key);
    for (const t of plan.tasks) assert.ok(getTask(ctx, t.id));
  } finally { cleanup(dir); }
});

test('261: legacy CLI plan create --apply respects the held plan creation lock; dry-run needs no lock', async () => {
  const { dir, ctx } = ctxFixture();
  const input = `${dir}-plan261.json`;
  let holder;
  try {
    fs.writeFileSync(input, JSON.stringify(PLAN_GOOD));
    fs.mkdirSync(plansDir(dir), { recursive: true });
    holder = acquireVerifiedLock(planLockPath(dir), 'PLAN_LOCKED', 'held');
    const dry = await cmdPlan('create', [], {
      '--project': dir, '--input': input,
    }, null);
    assert.equal(dry.mode, 'dry-run');
    await assert.rejects(
      cmdPlan('create', [], {
        '--project': dir, '--input': input, '--apply': true,
      }, null),
      (e) => e.code === 'PLAN_LOCKED' || e.code === 'PLAN_CONFLICT');
    assert.ok(!exists(dir, 'docs/agent/plans/rel-261.json'));
    assert.equal(listTasks(ctx).tasks.length, 0);
    releaseVerifiedLock(holder);
    holder = undefined;
    const applied = await cmdPlan('create', [], {
      '--project': dir, '--input': input, '--apply': true,
    }, null);
    assert.equal(applied.mode, 'applied');
    assert.ok(getPlan(ctx, PLAN_GOOD.key));
  } finally {
    if (holder) { try { releaseVerifiedLock(holder); } catch { /* held */ } }
    cleanup(dir);
    cleanup(input);
  }
});

function ownedFixture() {
  const dir = makeTempDir('create-concurrency-owned');
  writeJson(dir, '.scopegrain/config.json',
    createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir);
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return { dir, ctx, a, b };
}

test('261: owned task create refuses while the task creation lock is held', () => {
  const f = ownedFixture();
  let holder;
  try {
    const store = createOwnedTaskStore(f.ctx, { areaIds: [f.a, f.b] });
    fs.mkdirSync(tasksDir(f.dir), { recursive: true });
    holder = acquireVerifiedLock(taskLockPath(f.dir), 'TASK_LOCKED', 'held');
    assert.throws(
      () => store.create({
        areaIds: [f.a, f.b],
        task: {
          title: 'Owned', contract: 'deliver', authorContext: 'auth',
          scope: ['src/x'], createKey: 'k-owned',
        },
      }),
      (e) => e.code === 'TASK_LOCKED' || e.code === 'TASK_CONFLICT');
    assert.equal(listTasks(f.ctx).tasks.filter(
      (t) => t.createKey === 'k-owned').length, 0);
    releaseVerifiedLock(holder);
    holder = undefined;
    const created = store.create({
      areaIds: [f.a, f.b],
      task: {
        title: 'Owned', contract: 'deliver', authorContext: 'auth',
        scope: ['src/x'], createKey: 'k-owned',
      },
    });
    assert.equal(created.record.createKey, 'k-owned');
    assert.throws(
      () => store.create({
        areaIds: [f.a, f.b],
        task: {
          title: 'Owned 2', contract: 'deliver', authorContext: 'auth',
          scope: ['src/x'], createKey: 'k-owned',
        },
      }),
      (e) => e.code === 'TASK_CONFLICT');
  } finally {
    if (holder) { try { releaseVerifiedLock(holder); } catch { /* held */ } }
    cleanup(f.dir);
  }
});

test('261: owned plan create refuses while the plan creation lock is held', () => {
  const f = ownedFixture();
  let holder;
  try {
    const store = createOwnedPlanStore(f.ctx, { areaIds: [f.a, f.b] });
    fs.mkdirSync(plansDir(f.dir), { recursive: true });
    holder = acquireVerifiedLock(planLockPath(f.dir), 'PLAN_LOCKED', 'held');
    assert.throws(
      () => store.create({ areaIds: [f.a], plan: PLAN_GOOD }),
      (e) => e.code === 'PLAN_LOCKED' || e.code === 'PLAN_CONFLICT');
    assert.ok(!exists(f.dir, 'docs/agent/plans/rel-261.json'));
    releaseVerifiedLock(holder);
    holder = undefined;
    const created = store.create({ areaIds: [f.a], plan: PLAN_GOOD });
    assert.equal(created.record.key, PLAN_GOOD.key);
  } finally {
    if (holder) { try { releaseVerifiedLock(holder); } catch { /* held */ } }
    cleanup(f.dir);
  }
});
