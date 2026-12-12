// SPDX-License-Identifier: Apache-2.0
// Journal/memory API surface (BC-VI-027): pending outbox, commit
// confirmedAt, archived operations listing and memory archives.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApiServer } from '../src/api/server.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createCaptureStore } from '../src/core/captures.mjs';
import {
  applyJournaledCreation, getJournalOperation, readJournalSnapshot,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { createGoal } from '../src/core/worklog.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, writeFile,
  writeJson,
} from './helpers.mjs';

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

function enrolledFixture() {
  const dir = makeTempDir('api-journal-surface');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  // Without VantaDB enrollment the projection seam stays local-only
  // and journal writes never enter the outbox — pending would be
  // vacuous (verified against journal.test.mjs's fixture).
  enrollVantaDBFixture(dir, CONFIG_REL);
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [areaId] = prepared.workspace.areas.map((a) => a.id);
  const store = createCaptureStore(ctx, {
    areaIds: [areaId], origin: 'local-cli',
  });
  const created = store.create({
    category: 'decision', title: 'Surface note', summary: 'S',
    areaIds: [areaId],
  });
  return { dir, ctx, areaId, operationId: created.journal.operationId };
}

test('journal pending endpoint serves the unacked outbox page', async () => {
  const f = enrolledFixture();
  // The capture store acks its own operation immediately (empty
  // outbox), so seed a genuinely unacked operation through the core
  // journaled-creation path — the same state journal.test.mjs uses
  // to prove core pending pagination.
  const pendingOp = applyJournaledCreation(
    bindWorkspace(f.ctx, { areaIds: [f.areaId] }),
    [{
      sourceKind: 'task', recordId: 'pending-item', sourceRevision: 0,
      areaIds: [f.areaId],
      file: { rel: 'records/pending-item', content: 'pending-content' },
    }, {
      sourceKind: 'task', recordId: 'pending-item-2', sourceRevision: 0,
      areaIds: [f.areaId],
      file: { rel: 'records/pending-item-2', content: 'pending-content-2' },
    }],
  );
  const srv = await serve(f.dir);
  try {
    // Review P1 regression: a bare GET (no limit) must use the core
    // defaultPageSize, not the generic list default (200 > journal
    // policy maxPageSize 100), and an explicit limit over the journal
    // cap fails as INVALID_QUERY at the facade.
    const bare = await srv.get('/api/journal/pending');
    assert.equal(bare.status, 200);
    assert.ok(Array.isArray(bare.body.pending));
    const overCap = await srv.get('/api/journal/pending?limit=101');
    assert.equal(overCap.status, 400);
    assert.equal(overCap.body.error.code, 'INVALID_QUERY');

    const res = await srv.get('/api/journal/pending?limit=10&afterSequence=0');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.pending));
    assert.ok(res.body.pending.length > 0);
    for (const item of res.body.pending) {
      assert.equal(typeof item.operationId, 'string');
      assert.equal(typeof item.eventId, 'string');
      assert.equal(typeof item.journalSequence, 'number');
      assert.equal(typeof item.intentDigest, 'string');
    }
    assert.ok(
      res.body.nextAfterSequence === null
        || Number.isSafeInteger(res.body.nextAfterSequence),
    );

    // Bounded page + cursor: limit=1 returns at most one item and
    // its sequence is the cursor handed to the next page.
    const one = await srv.get('/api/journal/pending?limit=1&afterSequence=0');
    assert.equal(one.status, 200);
    assert.ok(one.body.pending.length <= 1);
    if (one.body.nextAfterSequence !== null) {
      assert.equal(one.body.pending.length, 1);
      assert.equal(
        one.body.nextAfterSequence, one.body.pending[0].journalSequence);
    }

    // Walk the cursor: sequences strictly increase across pages with
    // no event repeated, and the fixture operation is actually in
    // the outbox (not a vacuous type loop over a possibly-empty page).
    const seen = new Set();
    let after = 0;
    let lastSeq = 0;
    let foundFixture = false;
    for (let page = 0; page < 10; page++) {
      const r = await srv.get(
        `/api/journal/pending?limit=2&afterSequence=${after}`);
      assert.equal(r.status, 200);
      for (const item of r.body.pending) {
        assert.ok(item.journalSequence > lastSeq,
          'sequences must strictly increase across cursor pages');
        lastSeq = item.journalSequence;
        assert.ok(!seen.has(item.eventId), 'event repeated across pages');
        seen.add(item.eventId);
        if (item.operationId === pendingOp.operationId) foundFixture = true;
      }
      if (r.body.nextAfterSequence === null) break;
      after = r.body.nextAfterSequence;
    }
    assert.ok(foundFixture, 'fixture operation must appear in pending');

    const bad = await srv.get('/api/journal/pending?afterSequence=-1');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'INVALID_QUERY');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('operation detail carries commitConfirmedAt; archived listing is separate', async () => {
  const f = enrolledFixture();
  const srv = await serve(f.dir);
  try {
    const detail = await srv.get(`/api/journal/operations/${f.operationId}`);
    assert.equal(detail.status, 200);
    assert.equal(typeof detail.body.commitConfirmedAt, 'string');
    assert.ok(detail.body.commitConfirmedAt.length > 0);
    const confirmedAtBefore = detail.body.commitConfirmedAt;

    const active = await srv.get('/api/journal/operations');
    assert.ok(
      active.body.operations.some((o) => o.operationId === f.operationId),
    );

    // Archive the operation: default listing drops it, archived=1 finds it.
    const stateRel = f.ctx.config.paths.state;
    const src = path.join(f.dir, stateRel, 'journal/operations', f.operationId);
    const dst = path.join(
      f.dir, stateRel, 'journal/archive/operations', f.operationId,
    );
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);

    const afterActive = await srv.get('/api/journal/operations');
    assert.ok(
      !afterActive.body.operations.some((o) => o.operationId === f.operationId),
    );
    const archived = await srv.get('/api/journal/operations?archived=1');
    assert.equal(archived.status, 200);
    assert.ok(
      archived.body.operations.some((o) => o.operationId === f.operationId),
    );

    // Review P2: with the live directory gone, the detail must still
    // resolve commitConfirmedAt through the archive fallback — the
    // same value read while the operation was live.
    const archivedDetail = await srv.get(
      `/api/journal/operations/${f.operationId}`);
    assert.equal(archivedDetail.status, 200);
    assert.equal(
      archivedDetail.body.commitConfirmedAt, confirmedAtBefore);

    const bad = await srv.get('/api/journal/operations?archived=2');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'INVALID_QUERY');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('memory archives flag includes archived segments only when asked', async () => {
  const f = enrolledFixture();
  const srv = await serve(f.dir);
  try {
    const goal = createGoal(f.ctx, { title: 'Archived goal candidate' });
    assert.ok(goal.id);
    const activeLine = fs.readFileSync(
      path.join(f.dir, f.ctx.config.paths.memory, 'goals.jsonl'), 'utf8',
    ).trim().split('\n').at(-1);
    writeFile(
      f.dir,
      `${f.ctx.config.paths.memory}/archive/goals-2025.jsonl`,
      `${activeLine}\n`,
    );

    const plain = await srv.get('/api/memory?log=goals&tail=1000');
    assert.equal(plain.status, 200);
    const withArchives = await srv.get('/api/memory?log=goals&tail=1000&archives=1');
    assert.equal(withArchives.status, 200);
    assert.ok(
      withArchives.body.entries.length > plain.body.entries.length,
      'archives=1 must include the archived segment',
    );

    const bad = await srv.get('/api/memory?log=goals&archives=yes');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'INVALID_QUERY');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

// --- 527: bounded journal snapshot content ---------------------------------
// The core reads hash-verified snapshot blobs (readJournalSnapshot) but the
// API never exposed their content — Diario only showed snapshotRef. The
// endpoint resolves ONLY (operationId, eventId) inside the journal (never
// a caller-supplied path/ref), declares its byte cap in every response,
// truncates explicitly past it, and declares the honest content-type of
// the served bytes (`application/json` for JSON documents,
// `text/plain` for other UTF-8, `application/octet-stream` + base64 for
// binary). Refs outside the journal — malformed ids, traversal segments,
// an event of another operation, a tampered blob — are typed errors.

test('snapshot endpoint serves hash-verified JSON content with declared bounds', async () => {
  const f = enrolledFixture();
  const bound = bindWorkspace(f.ctx, { areaIds: [f.areaId] });
  const loaded = getJournalOperation(bound, f.operationId);
  const event = loaded.intent.events[0];
  const expected = readJournalSnapshot(bound, f.operationId, event.eventId);
  const srv = await serve(f.dir);
  try {
    const res = await srv.get(
      `/api/journal/operations/${f.operationId}/events/${event.eventId}/snapshot`);
    assert.equal(res.status, 200);
    assert.equal(res.body.operationId, f.operationId);
    assert.equal(res.body.eventId, event.eventId);
    assert.equal(res.body.snapshotRef, event.snapshotRef);
    assert.equal(res.body.sourceHash, event.sourceHash);
    assert.equal(res.body.contentType, 'application/json; charset=utf-8');
    assert.equal(res.body.encoding, 'utf8');
    assert.equal(res.body.truncated, false);
    assert.equal(res.body.bytes, expected.length);
    assert.equal(res.body.servedBytes, expected.length);
    assert.equal(res.body.maxBytes, 262144);
    assert.equal(res.body.content, expected.toString('utf8'));
    assert.deepEqual(JSON.parse(res.body.content),
      JSON.parse(expected.toString('utf8')));

    // A second fixture operation: cross-operation event ids must not
    // resolve here — addressing is (operation, event) inside the journal.
    const other = applyJournaledCreation(bound, [{
      sourceKind: 'task', recordId: 'other-item', sourceRevision: 0,
      areaIds: [f.areaId],
      file: { rel: 'records/other-item', content: 'other-content' },
    }]);
    const cross = await srv.get(
      `/api/journal/operations/${f.operationId}/events/${other.eventIds[0]}/snapshot`);
    assert.equal(cross.status, 404);
    assert.equal(cross.body.error.code, 'JOURNAL_NOT_FOUND');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('snapshot endpoint truncates past the declared cap and serves binary as base64', async () => {
  const f = enrolledFixture();
  const bound = bindWorkspace(f.ctx, { areaIds: [f.areaId] });
  const bigContent = 'x'.repeat(400000);
  const big = applyJournaledCreation(bound, [{
    sourceKind: 'task', recordId: 'big-item', sourceRevision: 0,
    areaIds: [f.areaId],
    file: { rel: 'records/big-item', content: bigContent },
  }]);
  const binBytes = Buffer.from([0x00, 0xff, 0xfe, 0x41, 0x80]);
  const bin = applyJournaledCreation(bound, [{
    sourceKind: 'task', recordId: 'bin-item', sourceRevision: 0,
    areaIds: [f.areaId],
    file: { rel: 'records/bin-item', content: binBytes },
  }]);
  const srv = await serve(f.dir);
  try {
    const bigRes = await srv.get(
      `/api/journal/operations/${big.operationId}/events/${big.eventIds[0]}/snapshot`);
    assert.equal(bigRes.status, 200);
    assert.equal(bigRes.body.truncated, true);
    assert.equal(bigRes.body.bytes, 400000);
    assert.equal(bigRes.body.maxBytes, 262144);
    assert.equal(bigRes.body.servedBytes, 262144);
    assert.equal(bigRes.body.content.length, 262144);
    assert.equal(bigRes.body.contentType, 'text/plain; charset=utf-8');
    assert.equal(bigRes.body.encoding, 'utf8');

    const binRes = await srv.get(
      `/api/journal/operations/${bin.operationId}/events/${bin.eventIds[0]}/snapshot`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.body.contentType, 'application/octet-stream');
    assert.equal(binRes.body.encoding, 'base64');
    assert.equal(binRes.body.truncated, false);
    assert.deepEqual(Buffer.from(binRes.body.content, 'base64'), binBytes);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('snapshot endpoint degrades truncated JSON to text/plain, never application/json', async () => {
  const f = enrolledFixture();
  const bound = bindWorkspace(f.ctx, { areaIds: [f.areaId] });
  // JSON document well past the cap: the served prefix is cut mid-string,
  // so it is not parseable JSON and must never be served as application/json.
  const bigJson = JSON.stringify({ data: 'x'.repeat(400000) });
  const bigJsonOp = applyJournaledCreation(bound, [{
    sourceKind: 'task', recordId: 'big-json-item', sourceRevision: 0,
    areaIds: [f.areaId],
    file: { rel: 'records/big-json-item', content: bigJson },
  }]);
  // Binary past the cap stays base64 octet-stream, decoding to exactly
  // servedBytes bytes.
  const binBig = Buffer.alloc(400000, 0xff);
  const binBigOp = applyJournaledCreation(bound, [{
    sourceKind: 'task', recordId: 'bin-big-item', sourceRevision: 0,
    areaIds: [f.areaId],
    file: { rel: 'records/bin-big-item', content: binBig },
  }]);
  const srv = await serve(f.dir);
  try {
    const res = await srv.get(
      `/api/journal/operations/${bigJsonOp.operationId}/events/${bigJsonOp.eventIds[0]}/snapshot`);
    assert.equal(res.status, 200);
    assert.equal(res.body.truncated, true);
    assert.equal(res.body.bytes, Buffer.byteLength(bigJson));
    assert.equal(res.body.maxBytes, 262144);
    assert.equal(res.body.servedBytes, 262144);
    assert.equal(res.body.contentType, 'text/plain; charset=utf-8');
    assert.equal(res.body.encoding, 'utf8');
    assert.equal(res.body.content.length, 262144);
    assert.ok(res.body.content.startsWith('{"data":"'));
    assert.throws(() => JSON.parse(res.body.content));

    const binRes = await srv.get(
      `/api/journal/operations/${binBigOp.operationId}/events/${binBigOp.eventIds[0]}/snapshot`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.body.contentType, 'application/octet-stream');
    assert.equal(binRes.body.encoding, 'base64');
    assert.equal(binRes.body.truncated, true);
    assert.equal(binRes.body.servedBytes, 262144);
    const decoded = Buffer.from(binRes.body.content, 'base64');
    assert.equal(decoded.length, binRes.body.servedBytes);
    assert.deepEqual(decoded, binBig.subarray(0, 262144));

    // Untruncated JSON still serves as application/json.
    const event = getJournalOperation(bound, f.operationId).intent.events[0];
    const okRes = await srv.get(
      `/api/journal/operations/${f.operationId}/events/${event.eventId}/snapshot`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.truncated, false);
    assert.equal(okRes.body.contentType, 'application/json; charset=utf-8');
    assert.equal(okRes.body.encoding, 'utf8');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('snapshot endpoint rejects malformed/outside refs and tampered blobs with typed errors', async () => {
  const f = enrolledFixture();
  const bound = bindWorkspace(f.ctx, { areaIds: [f.areaId] });
  const event = getJournalOperation(bound, f.operationId).intent.events[0];
  const srv = await serve(f.dir);
  try {
    // Malformed (non-UUID) ids never reach the filesystem.
    const badEvent = await srv.get(
      `/api/journal/operations/${f.operationId}/events/not-a-uuid/snapshot`);
    assert.equal(badEvent.status, 400);
    assert.equal(badEvent.body.error.code, 'INVALID_ID');

    // Traversal-shaped segment decodes to one segment, still not a UUID.
    const traversal = await srv.get(
      `/api/journal/operations/${f.operationId}/events/..%2F..%2Fsecret/snapshot`);
    assert.equal(traversal.status, 400);
    assert.equal(traversal.body.error.code, 'INVALID_ID');

    // Unknown event inside a real operation.
    const unknownEvent = await srv.get(
      `/api/journal/operations/${f.operationId}/events/00000000-0000-4000-8000-000000000000/snapshot`);
    assert.equal(unknownEvent.status, 404);
    assert.equal(unknownEvent.body.error.code, 'JOURNAL_NOT_FOUND');

    // Unknown operation.
    const unknownOp = await srv.get(
      `/api/journal/operations/00000000-0000-4000-8000-000000000000/events/${event.eventId}/snapshot`);
    assert.equal(unknownOp.status, 404);
    assert.ok(unknownOp.body.error.code.endsWith('_NOT_FOUND'),
      `expected a typed NOT_FOUND, got ${unknownOp.body.error.code}`);

    // Tampered blob: hash verification inside the journal fails closed.
    const blobAbs = path.join(f.dir, ...event.snapshotRef.split('/'));
    fs.writeFileSync(blobAbs, 'tampered-content');
    const tampered = await srv.get(
      `/api/journal/operations/${f.operationId}/events/${event.eventId}/snapshot`);
    assert.equal(tampered.status, 422);
    assert.equal(tampered.body.error.code, 'JOURNAL_SNAPSHOT_MISMATCH');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
