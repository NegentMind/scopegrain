// SPDX-License-Identifier: Apache-2.0
// Task 743: the four endpoints GraphView polls every 10 s (/api/tasks,
// /api/plans, /api/graph/files, /api/tasks/link-suggest) must share the 549
// scan cache: a repeated read with an unchanged store is a cache hit, and a
// real store change (atomic record write, appended worklog, rewritten
// structure index) is served fresh on the next read - never waiting for the
// TTL. The TTL is aligned just above the poll interval so consecutive polls
// reuse one scan, and stays bounded as the backstop for edits the
// fingerprint cannot see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiQueries } from '../src/api/queries.mjs';
import {
  DEFAULT_SCAN_CACHE_TTL_MS, createScanCache,
} from '../src/api/scan-cache.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { getPlan, preparePlan } from '../src/core/plans.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { updateTaskMeta } from '../src/core/transition.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';
import { writeStructureIndex } from '../src/discovery/structure.mjs';
import { bootstrappedMiniCtx, cleanup } from './helpers.mjs';

// viewer/src/components/viz.tsx: usePoll(fn, ms = 10000).
const VIEWER_POLL_MS = 10_000;

function makeTask(ctx, title) {
  return createTask(ctx, {
    title, contract: 'c', authorContext: 'poll-cache-test', scope: [],
  });
}

function makePlan(ctx, dir, key = 'poll-cache-743') {
  const prepared = preparePlan(ctx, {
    key, title: 'poll cache plan', authorContext: 'fixture-author',
    tasks: [{
      key: 'one', title: 'one', contract: 'C', scope: ['src/one'],
      dependsOn: [],
    }],
  });
  applyPlan(dir, preflightPlan(dir, prepared.files));
  return getPlan(ctx, key);
}

const POLL_READS = (q) => [
  ['/api/tasks?limit=500', () => q.tasks({ limit: 500, offset: 0, order: 'desc' })],
  ['/api/plans', () => q.plans()],
  ['/api/graph/files?limit=500', () => q.graphFiles({ limit: 500, offset: 0 })],
  ['/api/tasks/link-suggest', () => q.linkSuggestions()],
];

test('743: the default TTL is aligned just above the 10 s viewer poll', () => {
  // A TTL at or below the poll interval never serves the next poll; a few
  // seconds of margin keeps one poll cycle cached even on a slow burst.
  assert.ok(DEFAULT_SCAN_CACHE_TTL_MS > VIEWER_POLL_MS,
    `TTL ${DEFAULT_SCAN_CACHE_TTL_MS} must exceed the ${VIEWER_POLL_MS} ms poll`);
  assert.ok(DEFAULT_SCAN_CACHE_TTL_MS <= 2 * VIEWER_POLL_MS,
    'TTL stays bounded near one poll as the fingerprint-blind backstop');
});

test('743: the TTL serves the next poll and still expires as a backstop', () => {
  let now = 0;
  const cache = createScanCache({ ttlMs: DEFAULT_SCAN_CACHE_TTL_MS, now: () => now });
  let runs = 0;
  const compute = () => ({ runs: (runs += 1) });
  cache.getOrCompute('k', 'fp', compute); // filled at t=0
  now = VIEWER_POLL_MS; // the next poll
  assert.deepEqual(cache.getOrCompute('k', 'fp', compute), { runs: 1 },
    'next poll is served from the same scan');
  now = DEFAULT_SCAN_CACHE_TTL_MS; // backstop reached
  assert.deepEqual(cache.getOrCompute('k', 'fp', compute), { runs: 2 },
    'TTL expiry re-runs the scan');
});

test('743: the four poll endpoints are cache hits while the store is unchanged', () => {
  const f = bootstrappedMiniCtx();
  try {
    makePlan(f.ctx, f.dir);
    makeTask(f.ctx, 'Alpha');
    const q = createApiQueries(f.ctx, { cacheTtlMs: 60_000 });
    for (const [name, read] of POLL_READS(q)) {
      const before = q.cacheStats();
      const first = read();
      const afterFirst = q.cacheStats();
      const second = read();
      const afterSecond = q.cacheStats();
      assert.equal(afterFirst.misses, before.misses + 1,
        `${name}: first read is a miss`);
      assert.equal(afterSecond.hits, afterFirst.hits + 1,
        `${name}: second read is a hit`);
      assert.equal(afterSecond.misses, afterFirst.misses,
        `${name}: no extra scan`);
      assert.deepEqual(second, first,
        `${name}: the cached payload equals the fresh one`);
    }
  } finally { cleanup(f.dir); }
});

test('743: a real store change invalidates every poll endpoint at once', () => {
  const f = bootstrappedMiniCtx();
  try {
    const plan = makePlan(f.ctx, f.dir);
    const memberId = getPlan(f.ctx, plan.key).tasks[0].id;
    makeTask(f.ctx, 'Alpha');
    const q = createApiQueries(f.ctx, { cacheTtlMs: 60_000 });
    // Warm all four endpoints first.
    for (const [, read] of POLL_READS(q)) read();
    assert.equal(q.plans().plans.find((p) => p.key === plan.key).done, 0);

    // A real store write: updateTaskMeta persists the record by atomic
    // rename, which changes the directory fingerprint even inside the
    // (deliberately long) TTL.
    updateTaskMeta(f.ctx, {
      id: memberId, expectedRevision: getTask(f.ctx, memberId).revision,
      disposition: { kind: 'discarded', reason: 'descoped by owner' },
    });
    assert.equal(q.plans().plans.find((p) => p.key === plan.key).done, 1);

    // A new record changes the same fingerprint for the other readers.
    // Store now: one plan member + Alpha + Beta.
    const beta = makeTask(f.ctx, 'Beta');
    assert.equal(q.tasks({ limit: 500, offset: 0, order: 'desc' }).total, 3);
    const graph = q.graphFiles({ limit: 500, offset: 0 });
    assert.equal(graph.tasksTotal, 3);
    assert.ok(graph.tasks.some((n) => n.id === beta.id));
    assert.equal(q.linkSuggestions().tasksTotal, 3);
  } finally { cleanup(f.dir); }
});

test('743: an appended worklog and a rewritten structure index invalidate graph/files', () => {
  const f = bootstrappedMiniCtx();
  try {
    const task = makeTask(f.ctx, 'Alpha');
    writeStructureIndex(f.ctx, {
      schemaVersion: 1, generatedAt: '2026-01-01T00:00:00.000Z',
      files: [['src/a.mjs', 'javascript', 10, 1]], totals: { files: 1 },
    });
    const q = createApiQueries(f.ctx, { cacheTtlMs: 60_000 });
    const first = q.graphFiles({ limit: 500, offset: 0 });
    assert.equal(first.index.present, true);

    // Append-only worklog: dir mtime/name list do not change, the file
    // stat does - the fingerprint must see the append.
    appendWorklog(f.ctx, 'progress', {
      taskId: task.id, title: 'worked', files: ['src/appended.mjs'],
    });
    const afterAppend = q.graphFiles({ limit: 500, offset: 0 });
    const node = afterAppend.tasks.find((n) => n.id === task.id);
    assert.ok(node.files.some((x) => x.path === 'src/appended.mjs'));

    // The structure index is a single file: a rewrite changes its stat.
    writeStructureIndex(f.ctx, {
      schemaVersion: 1, generatedAt: '2026-01-02T00:00:00.000Z',
      files: [['src/a.mjs', 'javascript', 10, 1]], totals: { files: 1 },
    });
    assert.equal(q.graphFiles({ limit: 500, offset: 0 }).index.generatedAt,
      '2026-01-02T00:00:00.000Z');
  } finally { cleanup(f.dir); }
});
