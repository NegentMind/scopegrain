// SPDX-License-Identifier: Apache-2.0
// Follow-wave contract pins for the viewer/API slice (task be411e22):
// - TaskList.total is typed in the viewer client and served by /api/tasks;
// - GET /api/plans/:key/status and GET /api/goals/:id stay as documented
//   API-only routes (no dead viewer client methods).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES, createApiServer } from '../src/api/server.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONFIG_REL = '.scopegrain/config.json';
const apiClientSource = () => fs.readFileSync(
  path.join(ROOT, 'viewer', 'src', 'lib', 'api.ts'), 'utf8');

test('be411e22: TaskList.total is typed in the client and served by /api/tasks', async () => {
  const src = apiClientSource();
  const block = /export interface TaskList \{[\s\S]*?\n\}/.exec(src)?.[0] ?? '';
  assert.match(block, /\btotal\?:\s*number\b/,
    'TaskList must type the server total field as an optional number');
  for (const doc of ['docs/viewer.md', 'docs/en/viewer.md']) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
    const row = text.split(/\r?\n/).find((l) => l.includes('`GET /api/tasks?')) ?? '';
    assert.match(row, /\btotal\b/, `${doc} tasks row must document total`);
  }

  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = createApiServer({ project: dir, config: CONFIG_REL, port: 0 });
  const bound = await srv.listen();
  try {
    createTask(ctx, {
      title: 'Total task', contract: 'Pin TaskList.total', authorContext: 'wave',
      scope: ['src/a'],
    });
    const res = await fetch(`http://${srv.host}:${bound.port}/api/tasks`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(typeof body.total, 'number');
    assert.equal(body.total, body.tasks.length);
    assert.equal(body.total, 1);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('be411e22: plan status and goal rollup stay API-only and have no viewer client method', async () => {
  const src = apiClientSource();
  assert.ok(!/\bplanStatus\s*:/.test(src),
    'unused api.planStatus client method must not return');
  assert.ok(!/\n\s*goal:\s*\(/.test(src),
    'unused api.goal client method must not return');
  assert.ok(!src.includes('/api/plans/${encodeURIComponent(key)}/status'));
  assert.ok(!src.includes('/api/goals/${encodeURIComponent(id)}'));

  const routes = new Set(ROUTES.map((r) => r.pattern.join('/')));
  assert.ok(routes.has('api/plans/:key/status'));
  assert.ok(routes.has('api/goals/:id'));
  const docs = {
    es: fs.readFileSync(path.join(ROOT, 'docs/viewer.md'), 'utf8'),
    en: fs.readFileSync(path.join(ROOT, 'docs/en/viewer.md'), 'utf8'),
  };
  const statusRowEs = docs.es.split(/\r?\n/)
    .find((l) => l.includes('`GET /api/plans/:key/status`')) ?? '';
  const goalRowEs = docs.es.split(/\r?\n/)
    .find((l) => l.includes('`GET /api/goals/:id`')) ?? '';
  const statusRowEn = docs.en.split(/\r?\n/)
    .find((l) => l.includes('`GET /api/plans/:key/status`')) ?? '';
  const goalRowEn = docs.en.split(/\r?\n/)
    .find((l) => l.includes('`GET /api/goals/:id`')) ?? '';
  assert.match(statusRowEs, /solo-API/);
  assert.match(goalRowEs, /solo-API/);
  assert.match(statusRowEn, /API-only/);
  assert.match(goalRowEn, /API-only/);

  const { dir, ctx } = bootstrappedMiniCtx();
  createGoal(ctx, { title: 'Follow goal' });
  const goal = createGoal(ctx, { title: 'Rollup goal' });
  applyPlan(dir, preparePlan(ctx, {
    key: 'follow-plan', title: 'Follow plan', authorContext: 'wave',
    tasks: [{ key: 't1', title: 'Plan task one', contract: 'C1' }],
  }).files);
  const srv = createApiServer({ project: dir, config: CONFIG_REL, port: 0 });
  const bound = await srv.listen();
  const base = `http://${srv.host}:${bound.port}`;
  try {
    const goalRes = await fetch(`${base}/api/goals/${goal.id}`);
    assert.equal(goalRes.status, 200);
    const goalBody = await goalRes.json();
    assert.equal(goalBody.goal.id, goal.id);
    assert.equal(typeof goalBody.taskCount, 'number');

    const statusRes = await fetch(`${base}/api/plans/follow-plan/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.plan, 'follow-plan');
    assert.equal(typeof statusBody.status, 'string');
    assert.equal(typeof statusBody.counts, 'object');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
