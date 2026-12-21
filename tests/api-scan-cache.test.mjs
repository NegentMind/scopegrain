// SPDX-License-Identifier: Apache-2.0
// Scan-cache behaviour for the read-only API facade (task 549): repeated
// calls within the TTL are served from one coalesced scan, creating a
// record invalidates by directory fingerprint immediately, an in-place
// edit (invisible to the directory fingerprint) surfaces when the TTL
// expires, and callers cannot poison the cache by mutating a returned
// payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiQueries } from '../src/api/queries.mjs';
import { createScanCache } from '../src/api/scan-cache.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeJson,
} from './helpers.mjs';

// Clock-driven tests: no wall-clock sleeps, so load cannot shorten a TTL
// window between reads.

function makeTask(ctx, title) {
  return createTask(ctx, {
    title, contract: 'c', authorContext: 'cache-test', scope: [],
  });
}

test('scan cache coalesces repeated computations and re-runs on fingerprint change or TTL expiry', () => {
  let clock = 1000;
  const cache = createScanCache({ ttlMs: 40, now: () => clock });
  let runs = 0;
  const compute = () => { runs += 1; return { runs }; };

  const first = cache.getOrCompute('k', 'fp-a', compute);
  const second = cache.getOrCompute('k', 'fp-a', compute);
  assert.equal(runs, 1);
  assert.deepEqual(second, first);

  // Caller mutation must not poison the stored payload.
  second.runs = 999;
  assert.equal(cache.getOrCompute('k', 'fp-a', compute).runs, 1);
  assert.equal(runs, 1);

  // Fingerprint change invalidates inside the TTL window.
  cache.getOrCompute('k', 'fp-b', compute);
  assert.equal(runs, 2);

  // TTL expiry re-runs even with an unchanged fingerprint.
  clock += 60;
  cache.getOrCompute('k', 'fp-b', compute);
  assert.equal(runs, 3);

  // A throwing computation is never cached: the next call retries.
  let attempts = 0;
  const flaky = () => {
    attempts += 1;
    if (attempts === 1) throw new Error('boom');
    return { attempts };
  };
  assert.throws(() => cache.getOrCompute('bad', 'fp', flaky), /boom/);
  assert.deepEqual(cache.getOrCompute('bad', 'fp', flaky), { attempts: 2 });
  assert.deepEqual(cache.getOrCompute('bad', 'fp', flaky), { attempts: 2 });
});

test('api tasks cache: warm calls reuse one scan and creates invalidate without waiting for the TTL', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const a = makeTask(ctx, 'Alpha');
    const b = makeTask(ctx, 'Betaa');
    const q = createApiQueries(ctx, { cacheTtlMs: 60_000 });

    const page1 = q.tasks({ limit: 1, offset: 0, order: 'desc' });
    assert.equal(page1.total, 2);
    assert.equal(page1.tasks.length, 1);

    // The second page comes from the same coalesced scan.
    const page2 = q.tasks({ limit: 1, offset: 1, order: 'desc' });
    assert.equal(page2.total, 2);
    assert.notEqual(page2.tasks[0].id, page1.tasks[0].id);
    assert.equal(page2.truncated, false);

    // Mutating a returned summary does not leak into later reads.
    page1.tasks[0].title = 'HACKED';
    const again = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.ok(!again.tasks.some((t) => t.title === 'HACKED'));

    // A new task file changes the fingerprint: visible at once despite
    // the (deliberately long) TTL.
    const c = makeTask(ctx, 'Gamma');
    const after = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.equal(after.total, 3);
    assert.ok(after.tasks.some((t) => t.id === c.id));

    // An in-place edit does not touch the directory fingerprint, so
    // inside this deliberately long TTL the cached title is still
    // served; the TTL test below proves the edit surfaces on expiry.
    // (Creating a task file above invalidated at once because the
    // directory mtime + name list changed.)
    const tasksRel = ctx.config.paths.tasks;
    const rec = readJson(dir, `${tasksRel}/${a.id}.json`);
    rec.title = 'AlphaEdited';
    writeJson(dir, `${tasksRel}/${a.id}.json`, rec);
    const edited = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.ok(edited.tasks.some((t) => t.id === a.id && t.title === 'Alpha'));
    assert.ok(!edited.tasks.some((t) => t.title === 'AlphaEdited'));
  } finally { cleanup(dir); }
});

test('api workspace and metrics caches invalidate when the task store changes', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    makeTask(ctx, 'One');
    const q = createApiQueries(ctx, { cacheTtlMs: 60_000 });

    const ws1 = q.workspace();
    assert.equal(ws1.counts.tasks, 1);
    const m1 = q.metrics();
    assert.equal(m1.tasks.total, 1);

    // Warm repeats return identical shapes (served from the scan cache).
    assert.deepEqual(q.workspace(), ws1);
    assert.deepEqual(q.metrics(), m1);

    makeTask(ctx, 'Two');
    assert.equal(q.workspace().counts.tasks, 2);
    assert.equal(q.metrics().tasks.total, 2);
  } finally { cleanup(dir); }
});

test('api scan cache respects the TTL when a same-size same-mtime rewrite hides from the fingerprint', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  // The cache captures Date.now at creation (createApiQueries -> createScanCache),
  // so pin a controllable clock before constructing each query facade: no
  // wall-clock sleeps and no load-sensitive early expiry between reads.
  const realNow = Date.now;
  let clock = 1_800_000_000_000;
  Date.now = () => clock;
  try {
    const t = makeTask(ctx, 'Delta');
    const q = createApiQueries(ctx, { cacheTtlMs: 40 });
    const tasksRel = ctx.config.paths.tasks;
    const fileAbs = path.join(dir, ...tasksRel.split('/'), `${t.id}.json`);

    // Pin the mtime to a whole-second instant first: restoring it
    // exactly after the rewrite keeps size+mtime (the fingerprint)
    // bit-identical, which sub-millisecond stat fractions would not.
    const pinned = new Date('2030-01-01T00:00:00.000Z');
    fs.utimesSync(fileAbs, pinned, pinned);

    const first = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.equal(first.tasks[0].title, 'Delta');

    // Same-length title rewrite, then restore the exact pinned mtime:
    // the size+mtime fingerprint is unchanged, so only the TTL can
    // surface the edit (the cached entry still matches).
    const rec = readJson(dir, `${tasksRel}/${t.id}.json`);
    rec.title = 'DeltX';
    writeJson(dir, `${tasksRel}/${t.id}.json`, rec);
    fs.utimesSync(fileAbs, pinned, pinned);

    const stale = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.equal(stale.tasks[0].title, 'Delta');

    clock += 41;
    const fresh = q.tasks({ limit: 500, offset: 0, order: 'desc' });
    assert.equal(fresh.tasks[0].title, 'DeltX');

    // cacheTtlMs: 0 disables the cache entirely: even a hidden rewrite
    // is visible on the very next read.
    const noCache = createApiQueries(ctx, { cacheTtlMs: 0 });
    const rec2 = readJson(dir, `${tasksRel}/${t.id}.json`);
    rec2.title = 'DeltY';
    writeJson(dir, `${tasksRel}/${t.id}.json`, rec2);
    fs.utimesSync(fileAbs, pinned, pinned);
    assert.equal(noCache.tasks({ limit: 500, offset: 0, order: 'desc' }).tasks[0].title, 'DeltY');
  } finally {
    Date.now = realNow;
    cleanup(dir);
  }
});
