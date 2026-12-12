// SPDX-License-Identifier: Apache-2.0
// List ordering (BC-VI-012): store lists order by date (newest first by
// default) instead of UUID filename, with ?order=asc|desc validated and
// applied before pagination.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiServer } from '../src/api/server.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createCaptureStore } from '../src/core/captures.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, readJson,
  writeFile, writeJson,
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

test('tasks order by updatedAt desc by default and asc on request', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const mk = (title) => createTask(ctx, {
      title, contract: 'c', authorContext: 'a', scope: [],
    });
    const old = mk('oldest');
    const mid = mk('middle');
    const newest = mk('newest');
    // Rewrite the whole chronology (createdAt/updatedAt/history bounds
    // must agree) so date order differs from filename/UUID order.
    const p = ctx.config.paths.tasks;
    const setUpdated = (task, iso) => {
      const rel = `${p}/${task.id}.json`;
      const rec = readJson(dir, rel);
      rec.createdAt = iso;
      rec.updatedAt = iso;
      rec.history = rec.history.map((h) => ({ ...h, at: iso }));
      writeJson(dir, rel, rec);
    };
    setUpdated(old, '2027-01-01T00:00:00.000Z');
    setUpdated(mid, '2027-02-01T00:00:00.000Z');
    setUpdated(newest, '2027-03-01T00:00:00.000Z');

    const desc = await srv.get('/api/tasks');
    assert.equal(desc.status, 200);
    assert.deepEqual(
      desc.body.tasks.map((t) => t.title),
      ['newest', 'middle', 'oldest']);

    const asc = await srv.get('/api/tasks?order=asc');
    assert.equal(asc.status, 200);
    assert.deepEqual(
      asc.body.tasks.map((t) => t.title),
      ['oldest', 'middle', 'newest']);

    // Order applies before pagination: page 1 (limit=1) is the newest.
    const page1 = await srv.get('/api/tasks?limit=1&offset=0');
    assert.equal(page1.status, 200);
    assert.deepEqual(page1.body.tasks.map((t) => t.title), ['newest']);
    assert.equal(page1.body.truncated, true);

    const bad = await srv.get('/api/tasks?order=sideways');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'INVALID_QUERY');
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('reports order by stamp desc by default and asc on request', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const p = ctx.config.paths.reports;
    // Only the exact `report save` stamp (canonical ISO instant with
    // ':'/'.' replaced by '-') is a snapshot: fixed-width fields make
    // name order chronological by construction (504). A non-date stamp
    // (zzz) or an impossible calendar date is malformed, never ordered
    // — before 504 zzz-status.json sorted first under desc.
    writeFile(dir, `${p}/2026-01-01T00-00-00-000Z-status.json`, '{"ok":true}\n');
    writeFile(dir, `${p}/2026-03-01T00-00-00-000Z-status.json`, '{"ok":true}\n');
    writeFile(dir, `${p}/2026-02-01T00-00-00-000Z-status.json`, '{"ok":true}\n');
    writeFile(dir, `${p}/zzz-status.json`, '{"ok":true}\n');
    writeFile(dir, `${p}/2026-02-31T00-00-00-000Z-status.json`, '{"ok":true}\n');

    const desc = await srv.get('/api/reports');
    assert.equal(desc.status, 200);
    assert.deepEqual(desc.body.reports, [
      '2026-03-01T00-00-00-000Z-status.json',
      '2026-02-01T00-00-00-000Z-status.json',
      '2026-01-01T00-00-00-000Z-status.json',
    ]);
    assert.deepEqual(
      desc.body.malformed.map((m) => m.file).sort(),
      ['2026-02-31T00-00-00-000Z-status.json', 'zzz-status.json']);
    assert.ok(desc.body.malformed.every(
      (m) => m.error.code === 'MALFORMED_NAME'));

    const asc = await srv.get('/api/reports?order=asc');
    assert.equal(asc.status, 200);
    assert.deepEqual(asc.body.reports, [
      '2026-01-01T00-00-00-000Z-status.json',
      '2026-02-01T00-00-00-000Z-status.json',
      '2026-03-01T00-00-00-000Z-status.json',
    ]);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

// Journal listUuidDirs path + captures (BC-VI-012 review P2-1): three real
// committed operations/captures created sequentially; assert ordering
// properties (desc non-increasing, asc non-decreasing, same extremes)
// rather than fixed ids, since UUID filename order is unrelated.
test('journal operations and captures order by created date', async () => {
  const dir = makeTempDir('api-order-journal');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const srv = await serve(dir);
  try {
    const prepared = prepareWorkspace(ctx, {
      areas: [{ key: 'alpha', name: 'Alpha' }],
    });
    applyPlan(dir, [prepared.file]);
    const [areaId] = prepared.workspace.areas.map((area) => area.id);
    const store = createCaptureStore(ctx, {
      areaIds: [areaId], origin: 'local-cli',
    });
    const created = [];
    for (const title of ['first', 'second', 'third']) {
      created.push(store.create({
        category: 'decision', title, summary: 'S', areaIds: [areaId],
      }));
    }
    // Corrupt the middle capture's source file: the reader surfaces it
    // with record:null and no capturedAt — it must sort LAST in both
    // directions (BC-VI-012 review P3-R1).
    writeFile(
      dir,
      `${ctx.config.paths.memory}/captures/${created[1].record.id}.json`,
      'not json\n');

    const desc = await srv.get('/api/journal/operations');
    assert.equal(desc.status, 200);
    assert.equal(desc.body.operations.length, 3);
    const descDates = desc.body.operations.map((o) => o.createdAt);
    assert.deepEqual(descDates, [...descDates].sort().reverse());
    assert.equal(desc.body.truncated, false);

    const asc = await srv.get('/api/journal/operations?order=asc');
    assert.equal(asc.status, 200);
    const ascDates = asc.body.operations.map((o) => o.createdAt);
    assert.deepEqual(ascDates, [...ascDates].sort());
    assert.equal(ascDates[ascDates.length - 1], descDates[0]);
    assert.equal(ascDates[0], descDates[descDates.length - 1]);

    const page1 = await srv.get('/api/journal/operations?limit=1&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.operations.length, 1);
    assert.equal(page1.body.operations[0].createdAt, descDates[0]);
    assert.equal(page1.body.truncated, true);

    const capsDesc = await srv.get('/api/captures');
    assert.equal(capsDesc.status, 200);
    assert.equal(capsDesc.body.captures.length, 3);
    // Undated (corrupted) capture last in desc...
    assert.equal(capsDesc.body.captures[2].record, null);
    const capDates = capsDesc.body.captures.slice(0, 2)
      .map((c) => c.record.capturedAt);
    assert.deepEqual(capDates, [...capDates].sort().reverse());

    const capsAsc = await srv.get('/api/captures?order=asc');
    assert.equal(capsAsc.status, 200);
    // ...and still last in asc, despite '' comparing lowest.
    assert.equal(capsAsc.body.captures[2].record, null);
    const capAscDates = capsAsc.body.captures.slice(0, 2)
      .map((c) => c.record.capturedAt);
    assert.deepEqual(capAscDates, [...capAscDates].sort());
    assert.equal(capAscDates[capAscDates.length - 1], capDates[0]);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
