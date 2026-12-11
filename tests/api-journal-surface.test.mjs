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
import { applyJournaledCreation } from '../src/core/journal.mjs';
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
