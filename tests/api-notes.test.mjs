// SPDX-License-Identifier: Apache-2.0
// API notes surface (f1-inbox-notes): GET /api/notes is the read-only half
// of the proven note store (createNoteStore, the same reader the CLI uses)
// with optional ?q= text search and a bounded ?limit=. No write route
// exists: notes are created through the CLI/MCP only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { createNoteStore } from '../src/core/notes.mjs';
import { createApiServer } from '../src/api/server.mjs';
import { LIMITS } from '../src/api/queries/index.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, makeTempDir, writeFile,
  writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const NOTE_KEYS = [
  'body', 'bodyTruncated', 'createdAt', 'id', 'scope', 'tags', 'title',
];

function fixture() {
  const dir = makeTempDir('api-notes');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [areaId] = prepared.workspace.areas.map((area) => area.id);
  const store = createNoteStore(ctx,
    { areaIds: [areaId], origin: 'local-cli' });
  const make = (overrides = {}) => store.create({
    title: 'Release notes', body: 'Shipped the thing.',
    areaIds: [areaId], ...overrides,
  }).record;
  return { dir, ctx, areaId, memory: VALID_ANSWERS.paths.memory, make };
}

async function serve(dir) {
  const api = createApiServer({ project: dir, config: CONFIG_REL, port: 0 });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    send: async (method, rel) => {
      const res = await fetch(`${base}${rel}`, { method });
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('notes lists the proven store with a bounded shape and ownership scope', async () => {
  const f = fixture();
  try {
    const one = f.make({ title: 'Alpha deploy', tags: ['ops'] });
    const two = f.make({ title: 'Beta retro', body: 'deploy lessons' });
    const srv = await serve(f.dir);
    try {
      const res = await srv.get('/api/notes');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.notes.map((n) => n.id).sort(),
        [one.id, two.id].sort());
      for (const note of res.body.notes) {
        assert.deepEqual(Object.keys(note).sort(), NOTE_KEYS);
        assert.equal(note.bodyTruncated, false);
        assert.deepEqual(note.scope.areaIds, [f.areaId]);
        assert.equal(typeof note.title, 'string');
        assert.equal(typeof note.createdAt, 'string');
        assert.ok(Array.isArray(note.tags));
      }
      assert.deepEqual(res.body.malformed, []);
      assert.equal(res.body.truncated, false);
      const tagged = res.body.notes.find((n) => n.id === one.id);
      assert.deepEqual(tagged.tags, ['ops']);
      // Newest first: the store's createdAt-desc order is preserved.
      const dates = res.body.notes.map((n) => n.createdAt);
      assert.deepEqual(dates, [...dates].sort().reverse());
    } finally { await srv.close(); }
  } finally { cleanup(f.dir); }
});

test('q filters title/body/tags case-insensitively; blank or unknown params are 400', async () => {
  const f = fixture();
  try {
    const alpha = f.make({
      title: 'Alpha deploy', body: 'rolled out', tags: ['ops'],
    });
    const beta = f.make({
      title: 'Beta retro', body: 'deploy lessons', tags: ['ops', 'retro'],
    });
    const srv = await serve(f.dir);
    try {
      const deploy = await srv.get('/api/notes?q=deploy');
      assert.equal(deploy.status, 200);
      assert.deepEqual(deploy.body.notes.map((n) => n.id).sort(),
        [alpha.id, beta.id].sort());
      const upper = await srv.get('/api/notes?q=ALPHA');
      assert.deepEqual(upper.body.notes.map((n) => n.id), [alpha.id]);
      const tag = await srv.get('/api/notes?q=retro');
      assert.deepEqual(tag.body.notes.map((n) => n.id), [beta.id]);
      const none = await srv.get('/api/notes?q=zzz-no-match');
      assert.deepEqual(none.body.notes, []);
      for (const rel of ['/api/notes?q=', '/api/notes?q=%20%20',
        '/api/notes?bogus=1']) {
        const bad = await srv.get(rel);
        assert.equal(bad.status, 400, rel);
        assert.equal(bad.body.error.code, 'INVALID_QUERY', rel);
      }
    } finally { await srv.close(); }
  } finally { cleanup(f.dir); }
});

test('limit bounds the page, truncated declares the cut and bad limits are 400', async () => {
  const f = fixture();
  try {
    for (const title of ['One', 'Two', 'Three']) f.make({ title });
    const srv = await serve(f.dir);
    try {
      const page = await srv.get('/api/notes?limit=2');
      assert.equal(page.status, 200);
      assert.equal(page.body.notes.length, 2);
      assert.equal(page.body.truncated, true);
      const all = await srv.get('/api/notes?limit=500');
      assert.equal(all.body.notes.length, 3);
      assert.equal(all.body.truncated, false);
      for (const limit of ['0', '501', 'abc', '-1']) {
        const bad = await srv.get(`/api/notes?limit=${limit}`);
        assert.equal(bad.status, 400, limit);
        assert.equal(bad.body.error.code, 'INVALID_QUERY', limit);
      }
    } finally { await srv.close(); }
  } finally { cleanup(f.dir); }
});

test('malformed note files are surfaced and long bodies are capped with a flag', async () => {
  const f = fixture();
  try {
    const max = LIMITS.maxBodyChars;
    const long = f.make({ title: 'Long', body: 'x'.repeat(max + 10) });
    const forged = crypto.randomUUID();
    writeFile(f.dir, `${f.memory}/notes/${forged}.json`,
      JSON.stringify({ schemaVersion: 1, kind: 'scopegrain.note', id: forged }));
    writeFile(f.dir, `${f.memory}/notes/not-a-uuid.json`, '{}\n');
    const srv = await serve(f.dir);
    try {
      const res = await srv.get('/api/notes');
      assert.equal(res.status, 200);
      const note = res.body.notes.find((n) => n.id === long.id);
      assert.ok(note, 'valid note is still served beside malformed ones');
      assert.equal(note.bodyTruncated, true);
      assert.equal(note.body, 'x'.repeat(max) + '\n[truncated by api]');
      assert.equal(res.body.malformed.length, 2);
      const files = res.body.malformed.map((m) => m.file).sort();
      assert.deepEqual(files, [`${forged}.json`, 'not-a-uuid.json'].sort());
      for (const m of res.body.malformed) {
        assert.equal(typeof m.error.code, 'string');
      }
    } finally { await srv.close(); }
  } finally { cleanup(f.dir); }
});

test('the notes surface is read-only: GET mutates nothing and write methods are 405', async () => {
  const f = fixture();
  try {
    f.make({ title: 'Keep me' });
    const snapshot = () => {
      const out = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.join(dir, entry.name);
          if (entry.isDirectory()) { walk(abs); continue; }
          out.push(`${path.relative(f.dir, abs)}:${fs.statSync(abs).size}`);
        }
      };
      walk(f.dir);
      return out.sort();
    };
    const before = snapshot();
    const srv = await serve(f.dir);
    try {
      assert.equal((await srv.get('/api/notes')).status, 200);
      assert.equal((await srv.get('/api/notes?q=keep')).status, 200);
      for (const method of ['PUT', 'POST', 'DELETE']) {
        const res = await srv.send(method, '/api/notes');
        assert.equal(res.status, 405, method);
      }
    } finally { await srv.close(); }
    assert.deepEqual(snapshot(), before);
  } finally { cleanup(f.dir); }
});

test('notes is workspace-scoped: an unenrolled project answers 404', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const srv = await serve(dir);
    try {
      const res = await srv.get('/api/notes');
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'WORKSPACE_NOT_FOUND');
    } finally { await srv.close(); }
  } finally { cleanup(dir); }
});
