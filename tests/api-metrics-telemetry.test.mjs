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
    assert.deepEqual(metrics.sessionConsumption.estimatedTokens,
      { prompt: 0, completion: 0, total: 0 });
    assert.equal(metrics.sessionConsumption.estimatedEvents, 0);
    assert.equal(metrics.sessionConsumption.unavailableEvents, 0);
    assert.equal(metrics.sessionConsumption.acu, null);
    assert.equal(metrics.sessionConsumption.sessionsTruncated, false);
  } finally { cleanup(dir); }
});

test('resumeContext and sessionConsumption separate estimated tokens', () => {
  const dir = makeTempDir('api-telemetry-mixed');
  try {
    writeJson(dir, '.scopegrain/config.json',
      createConfig(dir, VALID_ANSWERS, {}));
    const ctx = resolveContext({ project: dir });
    const task = createTask(ctx, {
      title: 'Mixed task', contract: 'C', authorContext: 'owner',
      scope: [],
    });
    const prepared = prepareSession(ctx, {
      taskId: task.id, limit: 10, tokenLimit: 10,
    });
    applyPlan(dir, preflightPlan(dir, [prepared.file]));
    const sid = prepared.session.id;
    recordSession(ctx, {
      id: sid, expectedRevision: 0, action: 'read', evidence: 'declared',
      tokens: { prompt: 2, completion: 3, total: 5 },
    });
    recordSession(ctx, {
      id: sid, expectedRevision: 1, action: 'read', evidence: 'estimated',
      tokens: { prompt: 50, completion: 50, total: 100 },
      tokenPosture: 'estimated',
    });
    recordSession(ctx, {
      id: sid, expectedRevision: 2, action: 'read', evidence: 'no tokens',
    });

    const queries = createApiQueries(ctx);
    // resumeContext: reported/remaining/percent track the declared budget
    // only; the estimate is broken out under its own posture.
    const { resumeContext } = queries.session(sid);
    assert.deepEqual(resumeContext.tokenUsage, {
      reported: 5,
      declared: { prompt: 2, completion: 3, total: 5, events: 1 },
      estimated: { prompt: 50, completion: 50, total: 100, events: 1 },
      unavailableEvents: 1,
      posture: 'mixed',
      limit: 10,
      remaining: 5,
      percent: 50,
      measures: 'self-reported-unverified',
    });

    // sessionConsumption: tokens/declaredEvents stay declared-only; its
    // posture follows that figure while the estimate rides separately.
    const { sessionConsumption } = queries.metrics();
    assert.equal(sessionConsumption.posture, 'declared');
    assert.deepEqual(sessionConsumption.tokens,
      { prompt: 2, completion: 3, total: 5 });
    assert.equal(sessionConsumption.declaredEvents, 1);
    assert.deepEqual(sessionConsumption.estimatedTokens,
      { prompt: 50, completion: 50, total: 100 });
    assert.equal(sessionConsumption.estimatedEvents, 1);
    assert.equal(sessionConsumption.unavailableEvents, 1);
  } finally { cleanup(dir); }
});
