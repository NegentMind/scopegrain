// SPDX-License-Identifier: Apache-2.0
// PUT /api/data (f3-project-data-edit): the opt-in governed project-data
// editor. Covers the route gate without the opt-in, the closed request body,
// the preview/CAS apply flow for context.md, notes and task fields, the
// declared exclusions and the exact viewer request sequence against the real
// server (the repo has no browser E2E harness; together with the component
// test this covers UI -> client -> server -> disk).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { createNoteStore } from '../src/core/notes.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { createApiServer } from '../src/api/server.mjs';
import {
  VALID_ANSWERS, cleanup, enrollVantaDBFixture, makeTempDir, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const CONTEXT_REL = '.scopegrain/context.md';

function fixture() {
  const dir = makeTempDir('api-data');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  enrollVantaDBFixture(dir, CONFIG_REL);
  const ctx = resolveContext({ project: dir });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const areaIds = prepared.workspace.areas.map((area) => area.id);
  bindWorkspace(ctx, { areaIds });
  const contextAbs = path.join(dir, ...CONTEXT_REL.split('/'));
  return { dir, ctx, areaIds, contextAbs };
}

async function serve(f, options = {}) {
  const api = createApiServer({
    project: f.dir, config: CONFIG_REL, port: 0, ...options,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    base,
    startupToken: api.writeToken,
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, headers: res.headers, body: await res.json() };
    },
    put: async (rel, payload, headers = {}) => {
      const res = await fetch(`${base}${rel}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      });
      return { status: res.status, headers: res.headers, body: await res.json() };
    },
    writeToken: async () => {
      const res = await fetch(`${base}/api/write-token`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const authOf = (token) => ({ 'X-Scopegrain-Write-Token': token });

function writeContext(f, text) {
  fs.mkdirSync(path.dirname(f.contextAbs), { recursive: true });
  fs.writeFileSync(f.contextAbs, text, 'utf8');
}

test('GET /api/data is read-only and PUT stays disabled without its opt-in', async () => {
  const f = fixture();
  const srv = await serve(f);
  try {
    writeContext(f, '# owner\n');
    const res = await srv.get('/api/data');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.writable, false);
    const byId = new Map(res.body.data.fields.map((x) => [x.id, x]));
    assert.equal(byId.get('context-md').current.content, '# owner\n');
    assert.equal(byId.get('context-md').current.digest,
      sha256(fs.readFileSync(f.contextAbs)));
    assert.deepEqual([...byId.keys()], [
      'context-md', 'note', 'task-disposition', 'task-priority',
      'task-backlog', 'task-meta',
    ]);
    // Dangerous surfaces are declared, not silently missing.
    const excluded = res.body.data.excluded.map((x) => x.id);
    for (const id of ['task-state', 'task-verification', 'task-review',
      'journal', 'workspace', 'delete']) {
      assert.ok(excluded.includes(id), id);
    }

    const put = await srv.put('/api/data',
      { field: 'context-md', value: 'x' });
    assert.equal(put.status, 403);
    assert.equal(put.body.error.code, 'WRITE_DISABLED');
    assert.match(put.body.error.message, /--allow-data-write/);
    const tok = await srv.get('/api/write-token');
    assert.equal(tok.status, 403);
    const del = await fetch(`${srv.base}/api/data`, { method: 'DELETE' });
    assert.equal(del.status, 405);
    assert.equal((await del.json()).error.code, 'METHOD_NOT_ALLOWED');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('with --allow-data-write: context.md previews, then CAS applies', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    writeContext(f, '# old\n');
    const before = fs.readFileSync(f.contextAbs);
    const tok = await srv.writeToken();
    assert.equal(tok.status, 200);
    assert.equal(tok.body.writeToken, srv.startupToken);
    const auth = authOf(tok.body.writeToken);

    // The write channel requires the token even for the dry run.
    const noTok = await srv.put('/api/data',
      { field: 'context-md', value: '# new\n' });
    assert.equal(noTok.status, 403);
    assert.equal(noTok.body.error.code, 'WRITE_TOKEN_REQUIRED');
    const badTok = await srv.put('/api/data',
      { field: 'context-md', value: '# new\n' },
      authOf('0'.repeat(64)));
    assert.equal(badTok.status, 403);
    assert.equal(badTok.body.error.code, 'WRITE_TOKEN_INVALID');

    const preview = await srv.put('/api/data',
      { field: 'context-md', value: '# new\n' }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.equal(preview.body.changed, true);
    assert.equal(preview.body.digest, sha256(before));
    assert.deepEqual(fs.readFileSync(f.contextAbs), before,
      'preview wrote context.md');

    // Stale digest: declared conflict, nothing written.
    const stale = await srv.put('/api/data', {
      field: 'context-md', value: '# new\n', expectedDigest: '0'.repeat(64),
    }, auth);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'WRITE_CONFLICT');
    assert.deepEqual(fs.readFileSync(f.contextAbs), before);

    const applied = await srv.put('/api/data', {
      field: 'context-md', value: '# new\n',
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.changed, true);
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# new\n');
    assert.ok(fs.existsSync(path.join(f.dir,
      ...applied.body.backup.split('/'))));
    // Replaying the same digest is a conflict, never a second write.
    const replay = await srv.put('/api/data', {
      field: 'context-md', value: '# again\n',
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(replay.status, 409);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('closed body: unknown keys, missing parts and wrong tokens are 400', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    writeContext(f, '# x\n');
    const tok = await srv.writeToken();
    const auth = authOf(tok.body.writeToken);
    const before = fs.readFileSync(f.contextAbs);
    const cases = [
      [{ field: 'context-md', value: 'y', hack: true }, 'INVALID_BODY'],
      [{ field: 'context-md' }, 'INVALID_BODY'],
      [{ value: 'y' }, 'INVALID_BODY'],
      [{ field: 'context-md', value: 'y', expectedDigest: '0'.repeat(64),
        expectedRevision: 0 }, 'INVALID_BODY'],
      [{ field: 'nope', value: 'y' }, 'INVALID_FIELD'],
      [{ field: 'task-state', value: 'ACT' }, 'INVALID_FIELD'],
      [{ field: 'context-md', value: 42 }, 'INVALID_VALUE'],
      [{ field: 'context-md', target: 'x', value: 'y' }, 'INVALID_VALUE'],
      [{ field: 'context-md', value: 'y', expectedDigest: 'not-a-digest' },
        'INVALID_VALUE'],
      // A revision field refuses a digest token and vice versa.
      [{ field: 'context-md', value: 'y', expectedRevision: 0 },
        'INVALID_VALUE'],
    ];
    for (const [payload, code] of cases) {
      const res = await srv.put('/api/data', payload, auth);
      assert.equal(res.status, 400, JSON.stringify(payload));
      assert.equal(res.body.error.code, code, JSON.stringify(payload));
    }
    const notJson = await srv.put('/api/data', '{nope', auth);
    assert.equal(notJson.status, 400);
    const wrongType = await srv.put('/api/data',
      { field: 'context-md', value: 'y' },
      { ...auth, 'Content-Type': 'text/plain' });
    assert.equal(wrongType.status, 400);
    assert.deepEqual(fs.readFileSync(f.contextAbs), before);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('task fields apply with revision CAS; a stale revision is 409', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    const task = createTask(f.ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const tok = await srv.writeToken();
    const auth = authOf(tok.body.writeToken);
    const preview = await srv.put('/api/data', {
      field: 'task-priority', target: task.id, value: 'p2',
    }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mechanism, 'revision');
    assert.equal(preview.body.revision, task.revision);
    assert.equal(preview.body.proposed.priority, 'p2');
    const applied = await srv.put('/api/data', {
      field: 'task-priority', target: task.id, value: 'p2',
      expectedRevision: preview.body.revision,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.current.priority, 'p2');
    const stale = await srv.put('/api/data', {
      field: 'task-disposition', target: task.id,
      value: { kind: 'deferred' },
      expectedRevision: preview.body.revision,
    }, auth);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'REVISION_MISMATCH');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('note corrections create a superseding note over the API', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    const store = createNoteStore(f.ctx,
      { areaIds: f.areaIds, origin: 'test' });
    const original = store.create({
      title: 'Original', body: 'v1', tags: ['ops'], areaIds: f.areaIds,
    });
    const tok = await srv.writeToken();
    const auth = authOf(tok.body.writeToken);
    const value = { title: 'Corrected', body: 'v2' };
    const preview = await srv.put('/api/data', {
      field: 'note', target: original.record.id, value,
    }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.deepEqual(preview.body.proposed.tags, ['ops']);
    assert.equal(store.list().notes.length, 1);
    const applied = await srv.put('/api/data', {
      field: 'note', target: original.record.id, value,
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.supersedes, original.record.id);
    assert.equal(store.list().notes.length, 2);
    // Unknown target is a declared 404.
    const missing = await srv.put('/api/data', {
      field: 'note', target: crypto.randomUUID(), value,
    }, auth);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOTE_NOT_FOUND');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('backlog freeze, malformed or non-regular context.md map to declared statuses', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    const task = createTask(f.ctx, {
      title: 'T', contract: 'C', authorContext: 'a', scope: [],
    });
    const tok = await srv.writeToken();
    const auth = authOf(tok.body.writeToken);
    const frozen = await srv.put('/api/data', {
      field: 'task-backlog', target: task.id, value: 'named',
    }, auth);
    assert.equal(frozen.status, 409);
    assert.equal(frozen.body.error.code, 'BACKLOG_CREATION_FROZEN');

    // Non-string disposition reason/by types are rejected at the API edge.
    for (const value of [
      { kind: 'deferred', reason: { x: 1 } },
      { kind: 'deferred', by: 42 },
    ]) {
      const bad = await srv.put('/api/data', {
        field: 'task-disposition', target: task.id, value,
      }, auth);
      assert.equal(bad.status, 400);
      assert.equal(bad.body.error.code, 'INVALID_VALUE');
    }
    assert.equal(getTask(f.ctx, task.id).disposition ?? null, null);

    // A malformed owner file degrades only the context-md field on GET
    // (878/W-04): notes/task fields stay listed and usable, the field
    // carries its read error, and no write is attempted.
    fs.mkdirSync(path.dirname(f.contextAbs), { recursive: true });
    fs.writeFileSync(f.contextAbs, Buffer.from([0xff, 0xfe, 0x00]));
    const malformed = await srv.get('/api/data');
    assert.equal(malformed.status, 200);
    const degradedContext = malformed.body.data.fields
      .find((f) => f.id === 'context-md');
    assert.equal(degradedContext.current.error.code, 'MALFORMED_UTF8');
    assert.ok(malformed.body.data.fields.some((f) => f.id === 'note'));
    assert.ok(malformed.body.data.fields.some((f) => f.id === 'task-priority'));
    const put = await srv.put('/api/data',
      { field: 'context-md', value: 'x' }, auth);
    assert.equal(put.status, 422);
    assert.equal(put.body.error.code, 'MALFORMED_UTF8');
    assert.deepEqual(fs.readFileSync(f.contextAbs),
      Buffer.from([0xff, 0xfe, 0x00]));

    // A context.md path that is not a regular file degrades the same way
    // (422 stays on the write path, not on the whole catalog).
    fs.rmSync(f.contextAbs, { force: true });
    fs.mkdirSync(f.contextAbs, { recursive: true });
    const notFile = await srv.get('/api/data');
    assert.equal(notFile.status, 200);
    const degradedNotFile = notFile.body.data.fields
      .find((f) => f.id === 'context-md');
    assert.equal(degradedNotFile.current.error.code, 'DATA_NOT_FILE');
    const putDir = await srv.put('/api/data',
      { field: 'context-md', value: 'x' }, auth);
    assert.equal(putDir.status, 422);
    assert.equal(putDir.body.error.code, 'DATA_NOT_FILE');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('the data opt-in is independent from the other write opt-ins', async () => {
  const f = fixture();
  const configOnly = await serve(f, { allowConfigWrite: true });
  try {
    const res = await configOnly.put('/api/data',
      { field: 'context-md', value: 'x' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'WRITE_DISABLED');
    assert.match(res.body.error.message, /--allow-data-write/);
  } finally {
    await configOnly.close();
  }
  const dataOnly = await serve(f, { allowDataWrite: true });
  try {
    const cfg = await dataOnly.put('/api/config',
      { field: 'locale', value: 'en' });
    assert.equal(cfg.status, 403);
    const post = await fetch(`${dataOnly.base}/api/data`, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, PUT');
    await post.text();
  } finally {
    await dataOnly.close();
    cleanup(f.dir);
  }
});

// E2E-equivalent: the viewer's exact wire sequence against the REAL server:
// load the catalog, preview, fetch the same-origin token, apply, reload.
test('E2E-equivalent: the viewer request sequence applies a real edit', async () => {
  const f = fixture();
  const srv = await serve(f, { allowDataWrite: true });
  try {
    writeContext(f, '# owner notes\n');
    // 1. The section loads its catalog.
    const catalog = await srv.get('/api/data');
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.data.writable, true);
    const field = catalog.body.data.fields.find((x) => x.id === 'context-md');
    assert.equal(field.current.content, '# owner notes\n');
    // 2. The SPA fetches the token same-origin and previews.
    const tok = await srv.writeToken();
    const auth = authOf(tok.body.writeToken);
    const preview = await srv.put('/api/data', {
      field: 'context-md', value: '# owner notes\n\n- keep the API closed\n',
    }, auth);
    assert.equal(preview.status, 200);
    assert.ok(preview.body.diff.some((d) => d.op === 'add'));
    assert.equal(fs.readFileSync(f.contextAbs, 'utf8'), '# owner notes\n');
    // 3. The user confirms; the previewed digest is applied.
    const applied = await srv.put('/api/data', {
      field: 'context-md', value: '# owner notes\n\n- keep the API closed\n',
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    // 4. The section reloads and sees the new content.
    const reload = await srv.get('/api/data');
    assert.equal(reload.body.data.fields
      .find((x) => x.id === 'context-md').current.content,
    '# owner notes\n\n- keep the API closed\n');
    // 5. A second apply with the same (now stale) digest conflicts.
    const replay = await srv.put('/api/data', {
      field: 'context-md', value: 'other\n',
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'WRITE_CONFLICT');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
