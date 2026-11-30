// SPDX-License-Identifier: Apache-2.0
// API metrics wiring for f3 telemetry: terminal outcome aggregate plus
// caller-declared session tokens, without inventing observed values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import {
  prepareSession, recordSession,
} from '../src/core/sessions.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

test('api metrics exposes outcome aggregate and declared session tokens', () => {
  const dir = makeTempDir('api-telemetry');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const task = createTask(ctx, {
      title: 'Telemetry task', contract: 'C', authorContext: 'owner',
      scope: [],
    });
    const prepared = prepareSession(ctx, {
      taskId: task.id, limit: 3, tokenLimit: 10,
    });
    applyPlan(dir, preflightPlan(dir, [prepared.file]));
    recordSession(ctx, {
      id: prepared.session.id, expectedRevision: 0, action: 'read',
      evidence: 'declared usage', tokens: { prompt: 1, completion: 2, total: 3 },
    });

    const metrics = createApiQueries(ctx).metrics();
    assert.equal(metrics.schemaVersion, 1);
    assert.equal(metrics.outcomes.count, 0);
    assert.equal(metrics.outcomes.coverage.full, 0);
    assert.equal(metrics.sessionConsumption.posture, 'declared');
    assert.equal(metrics.sessionConsumption.sessions, 1);
    assert.deepEqual(metrics.sessionConsumption.tokens,
      { prompt: 1, completion: 2, total: 3 });
    assert.equal(metrics.sessionConsumption.declaredEvents, 1);
    assert.equal(metrics.sessionConsumption.acu, null);
    assert.equal(metrics.sessionConsumption.sessionsTruncated, false);
  } finally { cleanup(dir); }
});
