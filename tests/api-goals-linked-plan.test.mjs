// SPDX-License-Identifier: Apache-2.0
// Goals list payload (BC-VI-020): linked tasks carry planKey so the
// viewer can chip the plan a linked task belongs to — from the task
// record when present, else derived from plan membership (planner task
// records do not persist planKey).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { applyPlan as applyFiles } from '../src/core/bootstrap.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

const METHODOLOGY = {
  schemaVersion: 1,
  request: 'link a task to a goal',
  intent: 'change',
  authorization: { status: 'authorized', actor: 'operator', reference: 'REQ-1' },
  understanding: 'sufficient',
  uncertainty: 'resolved',
  risk: 'contained',
  riskCategories: [],
  continuity: 'diff-sufficient',
  evidence: ['test fixture'],
  preferredRoute: 'auto',
};

async function serve(dir) {
  const api = createApiServer({
    project: dir, config: CONFIG_REL, port: 0,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('goals list linked tasks carry planKey from the record', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const { prepareSpecification, prepareDesign } = await import(
      '../src/core/specifications.mjs'
    );
    const specPrep = prepareSpecification(ctx, {
      originalRequest: 'verbatim request for goals linked plan test',
      title: 'Spec',
      outcome: { statement: 'o', evidencePlan: 'e' },
      requirements: [{ id: 'R1', statement: 's',
        scenarios: [{ id: 'S1', given: 'g', when: 'w', then: 't' }] }],
      scope: ['src/x'], openQuestions: [],
    });
    applyFiles(dir, [specPrep.file]);
    const designPrep = prepareDesign(ctx, {
      specId: specPrep.artifact.id,
      title: 'Design',
      body: 'design body',
      references: [],
    });
    applyFiles(dir, [designPrep.file]);

    const goal = createGoal(ctx, { title: 'Objective' });
    const task = createTask(ctx, {
      title: 'Only task',
      contract: 'c',
      authorContext: 'test',
      scope: [],
      goalIds: [goal.id],
      planKey: 'plan-a',
      specId: specPrep.artifact.id,
      designId: designPrep.artifact.id,
      methodology: METHODOLOGY,
    });

    const res = await srv.get('/api/goals');
    assert.equal(res.status, 200);
    const found = res.body.goals.find((g) => g.id === goal.id);
    assert.ok(found, 'goal must be listed');
    assert.equal(found.tasks.length, 1);
    assert.equal(found.tasks[0].id, task.id);
    assert.equal(found.tasks[0].planKey, 'plan-a');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('goals list derives planKey from plan membership', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    // Real plan on disk (its planner task is a V1 record we swap out).
    const prepared = preparePlan(ctx, {
      key: 'plan-b',
      title: 'Plan B',
      authorContext: 'test',
      tasks: [
        { key: 'only', title: 'Only task', contract: 'c', scope: [], dependsOn: [] },
      ],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));

    const goal = createGoal(ctx, { title: 'Objective 2' });
    const task = createTask(ctx, {
      title: 'Member task',
      contract: 'c',
      authorContext: 'test',
      scope: [],
      goalIds: [goal.id],
      methodology: METHODOLOGY,
    });

    // Point the plan membership at our methodology task: goals() must
    // derive planKey from listPlans membership, since the task record
    // carries none.
    const plansDir = path.join(dir, ctx.config.paths.plans);
    const [planFile] = fs.readdirSync(plansDir).filter((n) => n.endsWith('.json'));
    assert.ok(planFile, 'expected one plan file');
    const rel = `${ctx.config.paths.plans}/${planFile}`;
    const planRec = readJson(dir, rel);
    assert.equal(planRec.tasks.length, 1);
    planRec.tasks[0].id = task.id;
    writeJson(dir, rel, planRec);

    const res = await srv.get('/api/goals');
    assert.equal(res.status, 200);
    const found = res.body.goals.find((g) => g.id === goal.id);
    assert.ok(found, 'goal must be listed');
    assert.equal(found.tasks.length, 1);
    assert.equal(found.tasks[0].id, task.id);
    assert.equal(found.tasks[0].planKey, 'plan-b');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
