// SPDX-License-Identifier: Apache-2.0
// 872 (W-08): the two list endpoints the viewer polls every 10 s
// (sessions, approvals) share the 549 scan cache like tasks/plans/graph,
// and metrics() reuses the cached session scan instead of reading every
// session file a second time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { prepareApproval, describeApprovalTarget } from '../src/core/approvals.mjs';
import { createApiQueries } from '../src/api/queries.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { prepareSession, recordSession } from '../src/core/sessions.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

function newSession(ctx, dir, taskId, action = 'read') {
  const prepared = prepareSession(ctx, { taskId, limit: 5 });
  applyPlan(dir, preflightPlan(dir, [prepared.file]));
  recordSession(ctx, {
    id: prepared.session.id, expectedRevision: 0, action,
    evidence: 'cache test', tokens: { prompt: 1, completion: 1, total: 2 },
  });
  return prepared.session;
}

function newApproval(ctx, dir, taskId) {
  const { target } = describeApprovalTarget(ctx, { kind: 'task', id: taskId });
  const prepared = prepareApproval(ctx, { target });
  applyPlan(dir, [prepared.file]);
  return prepared.approval;
}

test('872: sessions list is cache-coalesced, paginates from one scan, and invalidates on a new record', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'Session task', contract: 'C', authorContext: 'cache-test',
      scope: [],
    });
    const s1 = newSession(ctx, dir, task.id);
    const s2 = newSession(ctx, dir, task.id);
    const q = createApiQueries(ctx, { cacheTtlMs: 60_000 });

    const before = q.cacheStats();
    const page1 = q.sessions({ limit: 1, offset: 0, order: 'desc' });
    const afterFirst = q.cacheStats();
    assert.equal(page1.sessions.length, 1);
    assert.equal(afterFirst.misses, before.misses + 1);
    // Internal cached entry keeps the full record; the API payload does not.
    assert.equal('record' in page1.sessions[0], false);
    assert.equal('events' in page1.sessions[0], true);

    const page2 = q.sessions({ limit: 1, offset: 1, order: 'desc' });
    const afterSecond = q.cacheStats();
    assert.equal(page2.sessions.length, 1);
    assert.notEqual(page2.sessions[0].id, page1.sessions[0].id);
    assert.equal(afterSecond.misses, afterFirst.misses);
    assert.equal(afterSecond.hits, afterFirst.hits + 1);
    assert.ok([s1.id, s2.id].includes(page1.sessions[0].id));
    assert.equal(page2.truncated, false);

    // A new session record changes the directory fingerprint: visible at once.
    const s3 = newSession(ctx, dir, task.id);
    const all = q.sessions({ limit: 50, offset: 0, order: 'desc' });
    assert.equal(all.sessions.length, 3);
    assert.ok(all.sessions.some((s) => s.id === s3.id));
  } finally {
    cleanup(dir);
  }
});

test('872: approvals list is cache-coalesced and invalidates on a new record', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'Approval task', contract: 'C', authorContext: 'cache-test',
      scope: [],
    });
    const first = newApproval(ctx, dir, task.id);
    const q = createApiQueries(ctx, { cacheTtlMs: 60_000 });

    const before = q.cacheStats();
    const page1 = q.approvals({ limit: 50, offset: 0 });
    const afterFirst = q.cacheStats();
    assert.equal(page1.approvals.length, 1);
    assert.equal(page1.approvals[0].id, first.id);
    assert.equal(afterFirst.misses, before.misses + 1);

    const again = q.approvals({ limit: 50, offset: 0 });
    const afterSecond = q.cacheStats();
    // Cached scan reuses the list; latency telemetry is measured per request
    // and can therefore differ by a few milliseconds between calls.
    assert.deepEqual(again.approvals, page1.approvals);
    assert.deepEqual(again.malformed, page1.malformed);
    assert.equal(again.truncated, page1.truncated);
    assert.equal(again.scanTruncated, page1.scanTruncated);
    assert.equal(afterSecond.misses, afterFirst.misses);
    assert.equal(afterSecond.hits, afterFirst.hits + 1);

    const task2 = createTask(ctx, {
      title: 'Approval task 2', contract: 'C', authorContext: 'cache-test',
      scope: [],
    });
    const second = newApproval(ctx, dir, task2.id);
    const all = q.approvals({ limit: 50, offset: 0 });
    assert.equal(all.approvals.length, 2);
    assert.ok(all.approvals.some((a) => a.id === second.id));
  } finally {
    cleanup(dir);
  }
});

test('872: metrics reuses the cached session scan instead of re-reading every session file', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, {
      title: 'Metrics task', contract: 'C', authorContext: 'cache-test',
      scope: [],
    });
    newSession(ctx, dir, task.id);
    const q = createApiQueries(ctx, { cacheTtlMs: 60_000 });

    const before = q.cacheStats();
    const metrics = q.metrics();
    const afterMetrics = q.cacheStats();
    assert.equal(metrics.sessionConsumption.sessions, 1);
    // One miss for metrics + one for the session store scan it populates.
    assert.equal(afterMetrics.misses, before.misses + 2);

    const list = q.sessions({ limit: 200, offset: 0 });
    const afterList = q.cacheStats();
    assert.equal(list.sessions.length, 1);
    // sessions() is served from the scan metrics already built.
    assert.equal(afterList.misses, afterMetrics.misses);
    assert.equal(afterList.hits, afterMetrics.hits + 1);

    q.metrics();
    assert.equal(q.cacheStats().misses, afterList.misses);
  } finally {
    cleanup(dir);
  }
});
