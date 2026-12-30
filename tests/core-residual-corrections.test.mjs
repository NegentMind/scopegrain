// SPDX-License-Identifier: Apache-2.0
// Residual core correctness fixes (task 0262bf1b, R-03..R-08):
// hook byte bound before write, plan-run timestamp/shape validation,
// worklog tail validation and budgeted transition single-snapshot CAS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { installHooks, planHooks } from '../src/core/hooks.mjs';
import { readWorklog } from '../src/core/worklog.mjs';
import { getPlan, planRunState, preparePlan, recordPlanRun }
  from '../src/core/plans.mjs';
import { createTask, getTask, taskFilePath }
  from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const MAX_HOOK_BYTES = 65536;

function hookFixture() {
  const dir = makeTempDir('hooks-bound');
  const git = path.join(dir, '.git');
  fs.mkdirSync(path.join(git, 'hooks'), { recursive: true });
  return { dir, ctx: { projectRoot: dir } };
}

test('R-05: planHooks/installHooks reject output that would exceed the hook byte bound', () => {
  const { dir, ctx } = hookFixture();
  try {
    const hook = path.join(dir, '.git', 'hooks', 'post-commit');
    const base = `#!/bin/sh\n#${'x'.repeat(MAX_HOOK_BYTES - 80)}\n`;
    assert.ok(Buffer.byteLength(base, 'utf8') <= MAX_HOOK_BYTES);
    fs.writeFileSync(hook, base);
    assert.throws(() => planHooks(ctx, { binAbs: '/x/scopegrain.mjs' }),
      (e) => e.code === 'DOCUMENT_TOO_LARGE');
    assert.throws(() => installHooks(ctx, { binAbs: '/x/scopegrain.mjs' }),
      (e) => e.code === 'DOCUMENT_TOO_LARGE');
    assert.equal(fs.readFileSync(hook, 'utf8'), base);
  } finally { cleanup(dir); }
});

test('R-06: plan-run rejects non-canonical now and malformed persisted shapes', () => {
  const dir = makeTempDir('plan-run-shape');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [ws.file]);
    const prepared = preparePlan(ctx, {
      key: 'rq', title: 'Run shape', authorContext: 'ctx', tasks: [
        { key: 'a', title: 'A', contract: 'c', scope: [] },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));

    for (const badNow of ['not-a-date', '2026-12-29', 12, null]) {
      assert.throws(() => recordPlanRun(ctx, 'rq', { now: badNow }),
        (e) => e.code === 'INVALID_VALUE', String(badNow));
    }
    const first = recordPlanRun(ctx, 'rq', {
      apply: true, now: '2026-12-29T00:00:00.000Z',
    });
    assert.equal(first.run.createdAt, '2026-12-29T00:00:00.000Z');
    const abs = path.join(dir, ...first.path.split('/'));
    const original = JSON.parse(fs.readFileSync(abs, 'utf8'));

    const cases = [
      (d) => { d.unknownKey = 1; },
      (d) => { delete d.latest; },
      (d) => { d.latest = { ...d.latest, at: 'not-a-date' }; },
      (d) => { d.latest = { ...d.latest, unknown: 1 }; },
      (d) => { d.checkpoints[0].unknown = 1; },
      (d) => { d.checkpoints[0].waves[0].tasks[0].key = 1; },
      (d) => { d.latest.percent = 101; },
      (d) => { d.checkpoints[0].at = 'yesterday'; },
    ];
    for (const mutate of cases) {
      const doc = structuredClone(original);
      mutate(doc);
      fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + '\n');
      assert.throws(() => planRunState(ctx, 'rq'),
        (e) => e.code === 'PLAN_RUN_MALFORMED');
    }
    fs.writeFileSync(abs, JSON.stringify(original, null, 2) + '\n');
    assert.equal(planRunState(ctx, 'rq').persisted, true);

    const taskId = getPlan(ctx, 'rq').tasks[0].id;
    assert.equal(getTask(ctx, taskId).state, 'PLAN');
  } finally { cleanup(dir); }
});

test('R-07: readWorklog rejects invalid tail values instead of bypassing bounds', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    for (const bad of [NaN, '5', -1, 1.5, null, undefined]) {
      if (bad === undefined) continue; // omitted uses the default tail
      assert.throws(() => readWorklog(ctx, 'progress', { tail: bad }),
        (e) => e.code === 'INVALID_VALUE', String(bad));
    }
    const none = readWorklog(ctx, 'progress', { tail: 0 });
    assert.equal(none.tail, 0);
    assert.deepEqual(none.entries, []);
    const inf = readWorklog(ctx, 'progress', { tail: Infinity });
    assert.equal(inf.tail, Infinity);
  } finally { cleanup(dir); }
});

test('R-08: budgeted transition keeps a non-cooperative concurrent edit', () => {
  const dir = makeTempDir('budget-cas');
  const open = fs.openSync;
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'project', name: 'Fixture' }],
    });
    applyPlan(dir, [prepared.file]);
    const task = createTask(ctx, {
      title: 'Budgeted task', contract: 'C', authorContext: 'fixture',
      scope: [], budget: { maxRecordedOperations: 4 },
    });
    const file = taskFilePath(ctx, task.id);

    // Simulate a non-cooperative writer landing between the initial read
    // (evaluation/enrollment) and the CAS pre-image read: the file gains a
    // marker while keeping the same revision/state.
    let taskOpens = 0;
    let wrote = false;
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.notes = ['external-note'];
    const modified = JSON.stringify(doc, null, 2) + '\n';
    const wrapper = function (target, flags, ...args) {
      if (String(target) === file && flags === 'r') {
        taskOpens += 1;
        if (taskOpens === 3 && !wrote) {
          wrote = true;
          fs.openSync = open;
          fs.writeFileSync(file, modified);
          fs.openSync = wrapper;
        }
      }
      return open.call(this, target, flags, ...args);
    };
    fs.openSync = wrapper;
    const next = transitionTask(ctx, {
      id: task.id, to: 'STALL', expectedRevision: 0,
    });
    assert.equal(wrote, true);
    assert.equal(next.state, 'STALL');
    const stored = getTask(ctx, task.id);
    assert.equal(stored.state, 'STALL');
    assert.deepEqual(stored.notes, ['external-note'],
      'post-image must derive from the same bytes as the CAS pre-image');
  } finally { fs.openSync = open; cleanup(dir); }
});
