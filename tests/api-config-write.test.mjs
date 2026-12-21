// SPDX-License-Identifier: Apache-2.0
// PUT /api/config (f3-project-settings): the opt-in governed config editor.
// Covers the route gate without the opt-in, the closed request body, the
// preview/CAS apply flow, typed rejections for dangerous fields and stale
// digests, and the exact request sequence the viewer performs (the repo has
// no browser E2E harness; that sequence against the real server is the
// E2E-equivalent proof, declared in the last test).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { createApiServer } from '../src/api/server.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';

function fixture() {
  const dir = makeTempDir('api-config');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const configAbs = path.join(dir, ...CONFIG_REL.split('/'));
  return {
    dir,
    configAbs,
    read: () => fs.readFileSync(configAbs),
    json: () => JSON.parse(fs.readFileSync(configAbs, 'utf8')),
  };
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

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test('GET /api/config is read-only and PUT stays disabled without its opt-in', async () => {
  const f = fixture();
  const srv = await serve(f);
  try {
    const res = await srv.get('/api/config');
    assert.equal(res.status, 200);
    assert.equal(res.body.config.path, CONFIG_REL);
    assert.equal(res.body.config.writable, false);
    assert.equal(res.body.config.digest, sha256(f.read()));
    assert.ok(res.body.config.fields.some((x) => x.id === 'locale'));
    assert.ok(res.body.config.excluded.some((x) => x.id === 'hosts'));
    // No textarea of JSON: the closed catalog carries ids, kinds, values.
    for (const field of res.body.config.fields) {
      assert.equal(typeof field.id, 'string');
      assert.ok(['enum', 'path'].includes(field.kind));
      assert.equal(typeof field.value, 'string');
    }

    const put = await srv.put('/api/config', { field: 'locale', value: 'en' });
    assert.equal(put.status, 403);
    assert.equal(put.body.error.code, 'WRITE_DISABLED');
    // No opt-in at all: neither write channel nor the token handout exists.
    const otherOptIn = await srv.get('/api/write-token');
    assert.equal(otherOptIn.status, 403);
    const del = await fetch(`${srv.base}/api/config`, { method: 'DELETE' });
    assert.equal(del.status, 405);
    assert.equal((await del.json()).error.code, 'METHOD_NOT_ALLOWED');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('with --allow-config-write: preview writes nothing, CAS apply does', async () => {
  const f = fixture();
  const srv = await serve(f, { allowConfigWrite: true });
  try {
    const before = f.read();
    // The write channel requires the per-startup token even for the dry run:
    // the gate runs before the body is parsed (BAJA-1 order).
    const tok = await srv.writeToken();
    assert.equal(tok.status, 200);
    assert.equal(tok.body.writeToken, srv.startupToken);
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };
    const preview = await srv.put('/api/config',
      { field: 'locale', value: 'en' }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.equal(preview.body.current, 'es');
    assert.equal(preview.body.proposed, 'en');
    assert.equal(preview.body.digest, sha256(before));
    assert.deepEqual(f.read(), before);

    // Stale digest conflicts and writes nothing.
    const stale = await srv.put('/api/config', {
      field: 'locale', value: 'en', expectedDigest: '0'.repeat(64),
    }, auth);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'WRITE_CONFLICT');
    assert.deepEqual(f.read(), before);

    // The PUT requires the token on top of the opt-in.
    const noTok = await srv.put('/api/config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    });
    assert.equal(noTok.status, 403);
    assert.equal(noTok.body.error.code, 'WRITE_TOKEN_REQUIRED');
    const badTok = await srv.put('/api/config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    }, { 'X-Scopegrain-Write-Token': '0'.repeat(64) });
    assert.equal(badTok.status, 403);
    assert.equal(badTok.body.error.code, 'WRITE_TOKEN_INVALID');
    assert.deepEqual(f.read(), before);

    const applied = await srv.put('/api/config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.changed, true);
    assert.equal(applied.body.previous, 'es');
    assert.equal(applied.body.current, 'en');
    assert.equal(applied.body.digest, sha256(f.read()));
    assert.equal(f.json().locale, 'en');
    assert.ok(fs.existsSync(path.join(f.dir, ...applied.body.backup.split('/'))));
    const after = await srv.get('/api/config');
    assert.equal(after.body.config.fields.find((x) => x.id === 'locale').value, 'en');
    // The catalog channel stays closed under the config-only opt-in.
    const catalog = await srv.put('/api/catalog/prompt/x',
      { content: 'x', expectedSha256: '0'.repeat(64) },
      { 'X-Scopegrain-Write-Token': tok.body.writeToken });
    assert.equal(catalog.status, 403);
    assert.equal(catalog.body.error.code, 'WRITE_DISABLED');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('the two write opt-ins are independent; non-PUT methods stay 405', async () => {
  const f = fixture();
  const catalogOnly = await serve(f, { allowWrite: true });
  try {
    const res = await catalogOnly.put('/api/config',
      { field: 'locale', value: 'en' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'WRITE_DISABLED');
    assert.match(res.body.error.message, /--allow-config-write/);
  } finally {
    await catalogOnly.close();
  }
  const configOnly = await serve(f, { allowConfigWrite: true });
  try {
    const post = await fetch(`${configOnly.base}/api/config`, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, PUT');
    await post.text();
  } finally {
    await configOnly.close();
    cleanup(f.dir);
  }
});

test('closed body: unknown keys, missing parts and invalid values are 400', async () => {
  const f = fixture();
  const srv = await serve(f, { allowConfigWrite: true });
  try {
    const tok = await srv.writeToken();
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };
    const before = f.read();
    const cases = [
      [{ field: 'locale', value: 'en', hack: true }, 'INVALID_BODY'],
      [{ field: 'locale' }, 'INVALID_BODY'],
      [{ value: 'en' }, 'INVALID_BODY'],
      [{ field: 'hosts', value: 'claude' }, 'INVALID_FIELD'],
      [{ field: 'versioning', value: 'x' }, 'INVALID_FIELD'],
      [{ field: 'catalog.selection', value: 'core' }, 'INVALID_FIELD'],
      [{ field: 'locale', value: 'fr' }, 'INVALID_LOCALE'],
      [{ field: 'intake.mode', value: 'always' }, 'INVALID_VALUE'],
      [{ field: 'paths.tasks', value: '/abs' }, 'INVALID_PATH'],
      [{ field: 'paths.tasks', value: 'docs/agent/plans' }, 'PATH_OVERLAP'],
      [{ field: 'locale', value: 'en', expectedDigest: 'not-a-digest' },
        'INVALID_VALUE'],
    ];
    for (const [payload, code] of cases) {
      const res = await srv.put('/api/config', payload, auth);
      assert.equal(res.status, 400, JSON.stringify(payload));
      assert.equal(res.body.error.code, code, JSON.stringify(payload));
    }
    const notJson = await srv.put('/api/config', '{nope', auth);
    assert.equal(notJson.status, 400);
    const wrongType = await srv.put('/api/config', { field: 'locale', value: 'en' },
      { ...auth, 'Content-Type': 'text/plain' });
    assert.equal(wrongType.status, 400);
    assert.deepEqual(f.read(), before);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('a malformed config on disk is 422 and is never rewritten', async () => {
  const f = fixture();
  const srv = await serve(f, { allowConfigWrite: true });
  try {
    // The server started against a valid config; the file is corrupted
    // afterwards, as a hand edit would.
    writeFile(f.dir, CONFIG_REL, '{broken');
    const tok = await srv.writeToken();
    const get = await srv.get('/api/config');
    assert.equal(get.status, 422);
    assert.equal(get.body.error.code, 'MALFORMED_JSON');
    const put = await srv.put('/api/config',
      { field: 'locale', value: 'en', expectedDigest: sha256('{broken') },
      { 'X-Scopegrain-Write-Token': tok.body.writeToken });
    assert.equal(put.status, 422);
    assert.equal(put.body.error.code, 'MALFORMED_JSON');
    assert.equal(fs.readFileSync(f.configAbs, 'utf8'), '{broken');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

// E2E-equivalent: this repository has no browser E2E harness, so the proof
// is the viewer's exact wire sequence against the REAL server: load the
// catalog, preview, fetch the same-origin token, apply, reload. The viewer
// component test mocks the client; together they cover UI -> client ->
// server -> disk.
test('E2E-equivalent: the viewer request sequence applies a real edit', async () => {
  const f = fixture();
  const srv = await serve(f, { allowConfigWrite: true });
  try {
    // 1. The section loads its catalog.
    const catalog = await srv.get('/api/config');
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.config.writable, true);
    const intake = catalog.body.config.fields.find((x) => x.id === 'intake.mode');
    assert.deepEqual(intake.options, ['off', 'capture', 'suggest', 'auto']);
    // 2. The SPA fetches the per-startup token same-origin (needed by every
    //    PUT on the write channel, preview included) and previews the edit.
    const tok = await srv.writeToken();
    assert.equal(tok.status, 200);
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };
    const preview = await srv.put('/api/config',
      { field: 'intake.mode', value: 'suggest' }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.equal(preview.body.current, 'off');
    assert.equal(preview.body.proposed, 'suggest');
    assert.equal(f.json().intake, undefined, 'preview wrote to disk');
    // 3. The user confirms and the previewed digest is applied.
    const applied = await srv.put('/api/config', {
      field: 'intake.mode', value: 'suggest',
      expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    // 5. The section reloads and sees the new value; the file is valid for
    //    the normal loader (the API context would fail to start otherwise).
    const reload = await srv.get('/api/config');
    assert.equal(reload.body.config.fields
      .find((x) => x.id === 'intake.mode').value, 'suggest');
    assert.deepEqual(f.json().intake, { mode: 'suggest' });
    // A second apply with the same (now stale) digest is a declared conflict.
    const replay = await srv.put('/api/config', {
      field: 'intake.mode', value: 'auto',
      expectedDigest: preview.body.digest,
    }, { 'X-Scopegrain-Write-Token': tok.body.writeToken });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'WRITE_CONFLICT');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
