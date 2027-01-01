// SPDX-License-Identifier: Apache-2.0
// Task 130965b3: hot viewer endpoints reuse the scan cache with immediate
// invalidation (journal operations, journal pending, vantadb) and the core
// journal bulk read resolves/authorizes a batch once while preserving
// per-item errors and stale-binding semantics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiQueries } from '../src/api/queries.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { canonicalDigest } from '../src/core/digests.mjs';
import {
  ackJournalEvent, applyJournaledCreation, getJournalOperation,
  getJournalOperations,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

function change(areaIds, rel, content = 'content', recordId = 'record-1') {
  return { sourceKind: 'task', recordId, sourceRevision: 0, areaIds,
    file: { rel, content } };
}

function journalFixture() {
  const dir = makeTempDir('hot-endpoints');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  // Valid enrollment (outside the project root, no binary needed for a
  // status read): pending projections enqueue and /api/vantadb is cacheable.
  writeJson(dir, '.scopegrain/vantadb.json', {
    schemaVersion: 1, backendId: 'vantadb', version: '0.9.0',
    binaryPath: path.resolve(dir, '..', 'vantadb-server.exe'),
    storagePath: path.resolve(dir, '..', 'vantadb-storage'),
    binarySha256: 'a'.repeat(64),
  });
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    alpha: bindWorkspace(ctx, { areaIds: [a] }),
  };
}

test('journal bulk read matches per-operation reads and keeps per-id errors', () => {
  const f = journalFixture();
  try {
    const one = applyJournaledCreation(f.bound, [change([f.a], 'records/one')]);
    const two = applyJournaledCreation(f.bound, [change([f.a], 'records/two', 'x', 'record-2')]);
    const single = getJournalOperation(f.bound, one.operationId);
    const bulk = getJournalOperations(f.bound, [
      one.operationId, two.operationId, '00000000-0000-4000-8000-000000000000',
      'not-a-uuid',
    ]);
    assert.equal(bulk.get(one.operationId).loaded.intentDigest, single.intentDigest);
    assert.equal(bulk.get(two.operationId).loaded.state, 'committed');
    assert.equal(bulk.get('00000000-0000-4000-8000-000000000000').error.code,
      'JOURNAL_NOT_FOUND');
    assert.equal(bulk.get('not-a-uuid').error.code, 'INVALID_JOURNAL_INPUT');

    // An event outside the binding's area grant fails only its operation in
    // the bulk map, exactly as the per-operation authorize would.
    const both = applyJournaledCreation(f.bound,
      [change([f.a, f.b], 'records/shared', 's', 'record-3')]);
    const scoped = getJournalOperations(f.alpha, [both.operationId]);
    assert.equal(scoped.get(both.operationId).error.code, 'SCOPE_DENIED');
    assert.throws(() => getJournalOperation(f.alpha, both.operationId),
      (e) => e.code === 'SCOPE_DENIED');

    // Removing the workspace metadata makes the batch fail closed at the
    // batch boundary (one revalidation, same WORKSPACE_STALE as a read).
    fs.unlinkSync(path.join(f.dir, f.ctx.config.paths.state, 'workspace.json'));
    assert.throws(() => getJournalOperations(f.bound, [one.operationId]),
      (e) => e.code === 'WORKSPACE_STALE');
    assert.throws(() => getJournalOperation(f.bound, one.operationId),
      (e) => e.code === 'WORKSPACE_STALE');
  } finally { cleanup(f.dir); }
});

test('journal operations, pending and vantadb caches hit and invalidate', () => {
  const f = journalFixture();
  try {
    const q = createApiQueries(f.ctx, { cacheTtlMs: 60_000 });
    const readOps = () => q.journalOperations({
      limit: 5, offset: 0, order: 'desc', archived: null,
    });
    const readPending = () => q.journalPending({
      limit: 5, limitRaw: 5, afterSequence: 0,
    });

    // Empty caches: first read misses, repeat read hits with equal payload.
    for (const read of [readOps, readPending]) {
      const before = q.cacheStats();
      const first = read();
      const afterFirst = q.cacheStats();
      const second = read();
      const afterSecond = q.cacheStats();
      assert.equal(afterFirst.misses, before.misses + 1);
      assert.equal(afterSecond.hits, afterFirst.hits + 1);
      assert.equal(afterSecond.misses, afterFirst.misses);
      assert.deepEqual(second, first);
    }

    // A committed operation appears immediately in both listings.
    const op = applyJournaledCreation(f.bound, [change([f.a], 'records/hot')]);
    const opsAfter = readOps();
    assert.ok(opsAfter.operations.some((o) => o.operationId === op.operationId));
    const pendingAfter = readPending();
    assert.equal(pendingAfter.pending.length, 1);
    assert.equal(pendingAfter.pending[0].operationId, op.operationId);

    // Requesting the archived listing uses its own key/cache entry.
    const archivedBefore = q.cacheStats();
    q.journalOperations({ limit: 5, offset: 0, order: 'desc', archived: '1' });
    assert.equal(q.cacheStats().misses, archivedBefore.misses + 1);

    // Acknowledging the operation writes the ack dir/outbox/head: the
    // pending fingerprint changes immediately (no TTL wait).
    const loaded = getJournalOperation(f.bound, op.operationId);
    const event = loaded.intent.events[0];
    const evidence = {
      backendId: 'fixture-backend', remoteNamespace: 'fixture-ns',
      remoteKey: event.eventId, eventDigest: canonicalDigest(event),
      sourceHash: event.sourceHash, confirmedAt: '2026-11-09T12:00:00.000Z',
    };
    ackJournalEvent(f.bound, op.operationId, event.eventId, evidence);
    const pendingMissBefore = q.cacheStats().misses;
    const pendingAcked = readPending();
    assert.equal(q.cacheStats().misses, pendingMissBefore + 1,
      'ack change invalidates the pending scan');
    assert.equal(pendingAcked.pending.length, 0);

    // /api/vantadb combines config + pending: cached when unchanged, fresh
    // when a new committed operation changes the pending page.
    const v1 = q.vantadb();
    const vStats = q.cacheStats();
    const v2 = q.vantadb();
    assert.equal(q.cacheStats().hits, vStats.hits + 1);
    assert.deepEqual(v2, v1);
    applyJournaledCreation(f.bound, [change([f.a], 'records/again', 'y', 'record-2')]);
    const v3 = q.vantadb();
    assert.equal(q.cacheStats().misses, vStats.misses + 1);
    assert.equal(v3.vantadb.pendingCommittedEvents,
      v1.vantadb.pendingCommittedEvents + 1);
  } finally { cleanup(f.dir); }
});
