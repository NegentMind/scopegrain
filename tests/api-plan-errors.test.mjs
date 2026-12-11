// SPDX-License-Identifier: Apache-2.0
// Derived-data errors surface per section (BC-VI-019): a broken member
// record must not fail the whole plan detail, and a corrupt run record
// must read as runStateError, never as silently "not persisted".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { bootstrappedMiniCtx, cleanup, writeFile } from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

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

function createPlanFixture(dir, ctx, key) {
  const prepared = preparePlan(ctx, {
    key,
    title: `Plan ${key}`,
    authorContext: 'test',
    tasks: [
      { key: 'only', title: 'Only task', contract: 'c', scope: [], dependsOn: [] },
    ],
  });
  applyPlan(dir, preflightPlan(dir, prepared.files));
}

test('broken member record surfaces readinessError and keeps the detail open', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createPlanFixture(dir, ctx, 'plan-a');
    // Corrupt the single member task record: readiness derivation reads
    // task records and must fail soft, not fail the whole detail.
    const tasksDir = path.join(dir, ctx.config.paths.tasks);
    const [memberFile] = fs.readdirSync(tasksDir)
      .filter((n) => n.endsWith('.json'));
    assert.ok(memberFile, 'expected one member task file');
    writeFile(dir, `${ctx.config.paths.tasks}/${memberFile}`, 'not json\n');

    const res = await srv.get('/api/plans/plan-a');
    assert.equal(res.status, 200);
    assert.equal(res.body.plan.key, 'plan-a');
    assert.ok(Array.isArray(res.body.tasks));
    assert.equal(res.body.tasks.length, 1);
    assert.deepEqual(res.body.readiness, []);
    assert.ok(res.body.readinessError, 'readinessError must be present');
    assert.equal(typeof res.body.readinessError.code, 'string');
    assert.ok(res.body.readinessError.code.length > 0);
    // The corrupt member also breaks wave derivation, and runState
    // derives through waves first: all three errors carry the same root
    // cause payload (BC-VI-019 dedupe decision, pinned here).
    assert.ok(res.body.wavesError, 'wavesError must be present');
    assert.equal(res.body.wavesError.code, res.body.readinessError.code);
    assert.equal(res.body.runStateError.code, res.body.wavesError.code);
    assert.equal(
      res.body.runStateError.message, res.body.wavesError.message);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('corrupt run record surfaces runStateError, not silent absence', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createPlanFixture(dir, ctx, 'plan-b');
    writeFile(
      dir,
      `${ctx.config.paths.state}/plan-runs/plan-b.json`,
      'not json\n',
    );

    const res = await srv.get('/api/plans/plan-b');
    assert.equal(res.status, 200);
    assert.equal(res.body.runState, null);
    assert.ok(res.body.runStateError, 'runStateError must be present');
    assert.equal(typeof res.body.runStateError.code, 'string');
    assert.ok(res.body.runStateError.code.length > 0);
    // Readiness untouched by the run-record failure.
    assert.equal(res.body.readinessError, null);
    assert.equal(res.body.wavesError, null);

    // The same honesty reaches the derived-status endpoint.
    const status = await srv.get('/api/plans/plan-b/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.runState, null);
    assert.ok(status.body.runStateError, 'status runStateError must be present');
    assert.equal(
      status.body.runStateError.code, res.body.runStateError.code);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
