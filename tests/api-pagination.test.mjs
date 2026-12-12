// SPDX-License-Identifier: Apache-2.0
// API pagination (BC-VI-007): plans and plan-docs accept opt-in limit/offset
// (no params keeps the legacy full-list behaviour).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApiServer } from '../src/api/server.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { createTask } from '../src/core/tasks.mjs';
import {
  bootstrappedMiniCtx, cleanup, readJson, writeJson,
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

test('plans paginate with limit/offset and keep legacy behaviour without params', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    createPlanFixture(dir, ctx, 'plan-a');
    createPlanFixture(dir, ctx, 'plan-b');
    createPlanFixture(dir, ctx, 'plan-c');

    const all = await srv.get('/api/plans');
    assert.equal(all.status, 200);
    assert.equal(all.body.plans.length, 3);
    assert.equal(all.body.total, 3);
    assert.equal(all.body.truncated, false);

    const page1 = await srv.get('/api/plans?limit=2&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.plans.length, 2);
    assert.equal(page1.body.total, 3);
    assert.equal(page1.body.truncated, true);

    const page2 = await srv.get('/api/plans?limit=2&offset=2');
    assert.equal(page2.status, 200);
    assert.equal(page2.body.plans.length, 1);
    assert.equal(page2.body.truncated, false);

    const keys = [...page1.body.plans, ...page2.body.plans]
      .map((p) => p.key).sort();
    assert.deepEqual(keys, ['plan-a', 'plan-b', 'plan-c']);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('plan-docs paginate with limit/offset and keep legacy behaviour without params', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const plansDir = path.join(dir, ctx.config.paths.plans);
    fs.mkdirSync(plansDir, { recursive: true });
    for (const name of ['alpha.md', 'beta.md', 'gamma.md']) {
      fs.writeFileSync(path.join(plansDir, name), '# Doc\n', 'utf8');
    }

    const all = await srv.get('/api/plan-docs');
    assert.equal(all.status, 200);
    assert.equal(all.body.docs.length, 3);
    assert.equal(all.body.total, 3);

    const page1 = await srv.get('/api/plan-docs?limit=2&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.docs.length, 2);
    assert.equal(page1.body.total, 3);
    assert.equal(page1.body.truncated, true);

    const page2 = await srv.get('/api/plan-docs?limit=2&offset=2');
    assert.equal(page2.status, 200);
    assert.equal(page2.body.docs.length, 1);
    assert.ok(!page2.body.truncated);

    const names = [...page1.body.docs, ...page2.body.docs]
      .map((d) => d.name).sort();
    assert.deepEqual(names, ['alpha.md', 'beta.md', 'gamma.md']);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('plan-docs: non-file entries do not consume a page (405 P8)', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const plansDir = path.join(dir, ctx.config.paths.plans);
    fs.mkdirSync(plansDir, { recursive: true });
    // Directories named *.md sort first and match the name regex, but are
    // not readable plan docs. They must not consume the first page:
    // filtering happens before pagination, so page 1 is full of real docs
    // instead of an empty page claiming truncated:true (which the client
    // hook would treat as exhausted, hiding every later doc).
    for (const name of ['adir-0.md', 'adir-1.md']) {
      fs.mkdirSync(path.join(plansDir, name));
    }
    for (const name of ['doc-a.md', 'doc-b.md', 'doc-c.md']) {
      fs.writeFileSync(path.join(plansDir, name), '# Doc\n', 'utf8');
    }

    const page1 = await srv.get('/api/plan-docs?limit=2&offset=0');
    assert.equal(page1.status, 200);
    assert.deepEqual(
      page1.body.docs.map((d) => d.name), ['doc-a.md', 'doc-b.md']);
    assert.equal(page1.body.truncated, true);
    assert.equal(page1.body.scanTruncated, false);
    // total keeps its name-count semantics (matching names, files or not).
    assert.equal(page1.body.total, 5);

    const page2 = await srv.get('/api/plan-docs?limit=2&offset=2');
    assert.equal(page2.status, 200);
    assert.deepEqual(page2.body.docs.map((d) => d.name), ['doc-c.md']);
    assert.equal(page2.body.truncated, false);

    const all = await srv.get('/api/plan-docs');
    assert.equal(all.status, 200);
    assert.deepEqual(
      all.body.docs.map((d) => d.name),
      ['doc-a.md', 'doc-b.md', 'doc-c.md']);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('plan-docs without params returns the full scanned list beyond the HTTP 200 default', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const plansDir = path.join(dir, ctx.config.paths.plans);
    fs.mkdirSync(plansDir, { recursive: true });
    for (let i = 0; i < 205; i += 1) {
      fs.writeFileSync(path.join(plansDir, `doc-${String(i).padStart(3, '0')}.md`),
        '# Doc\n', 'utf8');
    }
    const all = await srv.get('/api/plan-docs');
    assert.equal(all.status, 200);
    // Legacy opt-in contract: no limit/offset params => full scanned list,
    // not the paged default of 200 (review P1-2).
    assert.equal(all.body.docs.length, 205);
    assert.equal(all.body.total, 205);
    assert.equal(all.body.scanTruncated, false);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('tasks paginate the whole mixed json+md store beyond the old 501 scan cap', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    // One real record as clone template; every clone gets its own UUID,
    // title and a strictly increasing chronology (history follows, as in
    // api-list-order). A .md companion per task mirrors the real corpus
    // (.scopegrain/tasks carries json records plus rendered .md docs), so
    // the directory holds 2 * COUNT entries — well above dirScanCap (501).
    const template = createTask(ctx, {
      title: 'bulk-template', contract: 'c', authorContext: 'a', scope: [],
    });
    const tasksRel = ctx.config.paths.tasks;
    const base = readJson(dir, `${tasksRel}/${template.id}.json`);
    const COUNT = 530;
    const baseMs = Date.UTC(2027, 0, 1);
    const idsAsc = [];
    for (let i = 0; i < COUNT; i += 1) {
      const id = i === 0 ? template.id : randomUUID();
      const iso = new Date(baseMs + i * 60_000).toISOString();
      const rec = {
        ...base,
        id,
        title: `bulk-${i}`,
        createdAt: iso,
        updatedAt: iso,
        history: Array.isArray(base.history)
          ? base.history.map((h) => ({ ...h, at: iso })) : base.history,
      };
      writeJson(dir, `${tasksRel}/${id}.json`, rec);
      fs.writeFileSync(
        path.join(dir, ...tasksRel.split('/'), `${id}.md`), '# Doc\n', 'utf8');
      idsAsc.push(id);
    }

    // Legacy shape without params: the paged default (200) still applies,
    // now with the honest total and a reachable next page.
    const legacy = await srv.get('/api/tasks');
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.tasks.length, 200);
    assert.equal(legacy.body.total, COUNT);
    assert.equal(legacy.body.truncated, true);

    const page1 = await srv.get('/api/tasks?limit=500&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.tasks.length, 500);
    assert.equal(page1.body.total, COUNT);
    assert.equal(page1.body.truncated, true);
    assert.equal(page1.body.scanTruncated, false);
    assert.deepEqual(page1.body.malformed, []);

    const page2 = await srv.get('/api/tasks?limit=500&offset=500');
    assert.equal(page2.status, 200);
    assert.equal(page2.body.tasks.length, COUNT - 500);
    assert.equal(page2.body.total, COUNT);
    assert.equal(page2.body.truncated, false);
    assert.equal(page2.body.scanTruncated, false);

    // The two pages traverse the whole store: date-desc sequence with no
    // gaps and no overlaps (a duplicated id would break the deepEqual).
    const seen = [...page1.body.tasks, ...page2.body.tasks].map((t) => t.id);
    assert.deepEqual(seen, [...idsAsc].reverse());
    assert.equal(new Set(seen).size, COUNT);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});

test('plan-docs separates has-next-page from the scan cap', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const srv = await serve(dir);
  try {
    const plansDir = path.join(dir, ctx.config.paths.plans);
    fs.mkdirSync(plansDir, { recursive: true });
    for (let i = 0; i < 505; i += 1) {
      fs.writeFileSync(path.join(plansDir, `doc-${String(i).padStart(3, '0')}.md`),
        '# Doc\n', 'utf8');
    }
    const page1 = await srv.get('/api/plan-docs?limit=500&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.body.docs.length, 500);
    assert.equal(page1.body.total, 505);
    assert.equal(page1.body.truncated, true);
    assert.equal(page1.body.scanTruncated, true);

    const page2 = await srv.get('/api/plan-docs?limit=500&offset=500');
    assert.equal(page2.status, 200);
    assert.equal(page2.body.docs.length, 1);
    // Exhausted within the scanned window: truncated ends even though the
    // scan cap hid 4 more names (scanTruncated keeps saying so). A client
    // keying "load more" off truncated must stop here, not loop (P1-1).
    assert.equal(page2.body.truncated, false);
    assert.equal(page2.body.scanTruncated, true);
  } finally {
    await srv.close();
    cleanup(dir);
  }
});
