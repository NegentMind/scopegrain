// SPDX-License-Identifier: Apache-2.0
// Scale guard for the task/plan registries (audit R-3): repeated listings
// must reuse the stat-keyed index instead of re-reading every record, and
// per-task plan membership queries must not re-read every plan.
//
// Timing bounds are deliberately coarse and declared with their rationale
// instead of pinning machine-specific numbers:
//   - warm listTasks is O(files) directory/stat work, so 10k files should
//     cost about 10x the 1k cost; a quadratic regression would be ~100x.
//     MAX_LINEAR_FACTOR 40 leaves a 4x margin over linear and stays 2.5x
//     below quadratic - enough to absorb scheduler/AV noise, tight enough
//     to fail a real quadratic regression.
//   - the deterministic counters (index misses/hits, plan file opens) are
//     the primary assertions; timing only backs them up.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import {
  buildPlanRegistry, getPlan, planMembershipsForTask, plansDirAbs, preparePlan,
} from '../src/core/plans.mjs';
import {
  createTask, listTasks, taskFilePath,
} from '../src/core/tasks.mjs';
import {
  resetTaskIndex, taskIndexStats,
} from '../src/core/task-registry.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const MAX_LINEAR_FACTOR = 40; // documented above
const TIME_FLOOR_MS = 5; // never divide by a sub-millisecond measurement

function elapsedMs(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test('10k task registry: warm listings reuse the index (no re-reads, no quadratic growth)', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const template = createTask(ctx, {
      title: 'Scale fixture', contract: 'C', authorContext: 'a',
      scope: ['src/x'],
    });
    // Direct record writes are the packet-budget precedent: createTask per
    // record is far too slow to reach 10k. Each clone keeps the template's
    // valid shape with a fresh id.
    const writeFrom = (from, to) => {
      for (let i = from; i < to; i++) {
        const record = { ...template, id: crypto.randomUUID() };
        fs.writeFileSync(taskFilePath(ctx, record.id),
          JSON.stringify(record, null, 2) + '\n');
      }
    };
    writeFrom(0, 999); // 999 clones + the template = 1000 records
    resetTaskIndex();
    elapsedMs(() => listTasks(ctx)); // cold: validates the first 1k
    const warm1k = Math.min(...[0, 0, 0].map(
      () => elapsedMs(() => listTasks(ctx))));

    writeFrom(999, 9999); // 9000 more = 10k records
    let total = 0;
    const cold10k = elapsedMs(() => {
      total = listTasks(ctx).tasks.length; // reads only the 9k new records
    });
    assert.equal(total, 10000);
    const before = taskIndexStats();
    const warm10k = Math.min(...[0, 0, 0].map(
      () => elapsedMs(() => listTasks(ctx))));
    const after = taskIndexStats();

    // Deterministic: a warm listing performs no content reads at all.
    assert.equal(after.misses, before.misses,
      'warm listings must not re-read records');
    assert.equal(after.hits - before.hits, 3 * total);

    const ratio = warm10k / Math.max(warm1k, TIME_FLOOR_MS);
    assert.ok(ratio < MAX_LINEAR_FACTOR,
      `warm 10k/1k ratio ${ratio.toFixed(1)} must stay below `
      + `${MAX_LINEAR_FACTOR} (linear ~10, quadratic ~100); `
      + `warm1k=${warm1k.toFixed(1)}ms warm10k=${warm10k.toFixed(1)}ms `
      + `cold10k=${cold10k.toFixed(1)}ms`);
  } finally { cleanup(dir); }
});

test('plan registry: one plan pass per operation, not one per task', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const memberIds = [];
    const planCount = 4;
    for (let p = 0; p < planCount; p++) {
      const prepared = preparePlan(ctx, {
        key: `scale-${p}`, title: `Scale ${p}`, authorContext: 'scale',
        tasks: Array.from({ length: 10 }, (_, i) => ({
          key: `m${i}`, title: `Member ${i}`, contract: 'C', scope: [],
        })),
      });
      applyPlan(dir, preflightPlan(dir, prepared.files));
      memberIds.push(...prepared.plan.tasks.map((t) => t.id));
    }
    const plansDir = plansDirAbs(ctx);
    const mirrorDir = path.join(plansDir, '.members');
    // Count only top-level plan documents: mirrors under .members are read
    // through the same registry but are not plan scans.
    const isPlanDoc = (file) => String(file).startsWith(plansDir)
      && !String(file).startsWith(mirrorDir);
    const realOpen = fs.openSync;
    let opens = 0;
    fs.openSync = function countedOpen(file, ...rest) {
      if (isPlanDoc(file)) opens += 1;
      return realOpen.call(this, file, ...rest);
    };
    let perTask;
    try {
      perTask = memberIds.map(
        (id) => planMembershipsForTask(ctx, id).map((m) => m.plan.key));
    } finally { fs.openSync = realOpen; }
    const withoutRegistry = opens;
    assert.equal(withoutRegistry, memberIds.length * planCount,
      'without a registry every task re-reads every plan');

    opens = 0;
    fs.openSync = function countedOpen(file, ...rest) {
      if (isPlanDoc(file)) opens += 1;
      return realOpen.call(this, file, ...rest);
    };
    let shared;
    try {
      const registry = buildPlanRegistry(ctx);
      const readOnce = opens; // exactly one pass to build
      opens = 0;
      shared = memberIds.map(
        (id) => planMembershipsForTask(ctx, id, { registry })
          .map((m) => m.plan.key));
      assert.equal(opens, 0,
        'registry lookups must not open plan files again');
      assert.equal(readOnce, planCount,
        'building the registry reads each plan exactly once');
    } finally { fs.openSync = realOpen; }
    assert.deepEqual(shared, perTask,
      'the registry must answer exactly what the per-task scan answered');
    // Sanity: the plans are still readable through the ordinary getter.
    assert.equal(getPlan(ctx, 'scale-0').tasks.length, 10);
  } finally { cleanup(dir); }
});
