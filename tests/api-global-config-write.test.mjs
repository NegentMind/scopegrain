// SPDX-License-Identifier: Apache-2.0
// GET/PUT /api/global-config (f3-global-settings): the opt-in governed
// editor of the GLOBAL user configuration (onboarding defaults only).
// Covers the route gate without the opt-in, the closed request body, the
// preview/CAS apply flow, typed rejections, disabled/malformed user
// configs, and the invariant that workspace configs are never overwritten.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createConfig } from '../src/core/config.mjs';
import { createApiServer } from '../src/api/server.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const SHA256_EMPTY = crypto.createHash('sha256')
  .update(Buffer.alloc(0)).digest('hex');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function fixture(initialUser = null) {
  const dir = makeTempDir('api-global-config');
  writeJson(dir, CONFIG_REL, createConfig(dir, VALID_ANSWERS, {}));
  const configAbs = path.join(dir, ...CONFIG_REL.split('/'));
  const userCfgAbs = path.join(dir, 'user-home', 'scopegrain', 'config.json');
  if (initialUser !== null) {
    fs.mkdirSync(path.dirname(userCfgAbs), { recursive: true });
    fs.writeFileSync(userCfgAbs, `${JSON.stringify(initialUser, null, 2)}\n`);
  }
  return {
    dir,
    configAbs,
    userCfgAbs,
    env: { SCOPEGRAIN_USER_CONFIG: userCfgAbs },
    projectBytes: () => fs.readFileSync(configAbs),
    readUser: () => (fs.existsSync(userCfgAbs)
      ? fs.readFileSync(userCfgAbs) : null),
    userJson: () => JSON.parse(fs.readFileSync(userCfgAbs, 'utf8')),
  };
}

async function serve(f, options = {}) {
  const api = createApiServer({
    project: f.dir, config: CONFIG_REL, port: 0, env: f.env, ...options,
  });
  const bound = await api.listen();
  const base = `http://${api.host}:${bound.port}`;
  return {
    base,
    startupToken: api.writeToken,
    get: async (rel) => {
      const res = await fetch(`${base}${rel}`);
      return { status: res.status, body: await res.json() };
    },
    put: async (rel, payload, headers = {}) => {
      const res = await fetch(`${base}${rel}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      });
      return { status: res.status, body: await res.json() };
    },
    writeToken: async () => {
      const res = await fetch(`${base}/api/write-token`);
      return { status: res.status, body: await res.json() };
    },
    close: () => api.close(),
  };
}

test('GET /api/global-config is read-only and PUT stays disabled without its opt-in', async () => {
  const f = fixture({ schemaVersion: 1, locale: 'es', hosts: ['devin'] });
  const beforeProject = f.projectBytes();
  const beforeUser = f.readUser();
  const srv = await serve(f);
  try {
    const res = await srv.get('/api/global-config');
    assert.equal(res.status, 200);
    assert.equal(res.body.globalConfig.path, f.userCfgAbs);
    assert.equal(res.body.globalConfig.source, 'env');
    assert.equal(res.body.globalConfig.available, true);
    assert.equal(res.body.globalConfig.exists, true);
    assert.equal(res.body.globalConfig.writable, false);
    assert.equal(res.body.globalConfig.digest, sha256(beforeUser));
    assert.deepEqual(
      res.body.globalConfig.fields.map((x) => x.id),
      ['locale', 'hosts', 'methodology', 'preferences.style',
        'preferences.model']);
    assert.equal(res.body.globalConfig.fields
      .find((x) => x.id === 'locale').value, 'es');
    assert.deepEqual(res.body.globalConfig.fields
      .find((x) => x.id === 'hosts').value, ['devin']);
    assert.ok(res.body.globalConfig.excluded
      .some((x) => x.id === 'analytics.projects'));
    // No free-form JSON value type on the wire beyond the closed catalog.
    for (const field of res.body.globalConfig.fields) {
      assert.ok(['enum', 'list', 'text'].includes(field.kind));
    }

    const put = await srv.put('/api/global-config',
      { field: 'locale', value: 'en' });
    assert.equal(put.status, 403);
    assert.equal(put.body.error.code, 'WRITE_DISABLED');
    assert.match(put.body.error.message, /--allow-global-config-write/);
    const token = await srv.get('/api/write-token');
    assert.equal(token.status, 403);
    const del = await fetch(`${srv.base}/api/global-config`,
      { method: 'DELETE' });
    assert.equal(del.status, 405);
    await del.text();
    assert.deepEqual(f.readUser(), beforeUser);
    assert.deepEqual(f.projectBytes(), beforeProject);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('with --allow-global-config-write: preview writes nothing, CAS apply does', async () => {
  const f = fixture({
    schemaVersion: 1, locale: 'es', hosts: ['devin'],
    preferences: { style: 'concise' },
  });
  const beforeProject = f.projectBytes();
  const beforeUser = f.readUser();
  const srv = await serve(f, { allowGlobalConfigWrite: true });
  try {
    const tok = await srv.writeToken();
    assert.equal(tok.status, 200);
    assert.equal(tok.body.writeToken, srv.startupToken);
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };

    const preview = await srv.put('/api/global-config',
      { field: 'locale', value: 'en' }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.equal(preview.body.current, 'es');
    assert.equal(preview.body.proposed, 'en');
    assert.equal(preview.body.changed, true);
    assert.equal(preview.body.digest, sha256(beforeUser));
    assert.deepEqual(f.readUser(), beforeUser);

    // Stale digest conflicts and writes nothing.
    const stale = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: '0'.repeat(64),
    }, auth);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'WRITE_CONFLICT');
    assert.deepEqual(f.readUser(), beforeUser);

    // The PUT requires the per-startup token on top of the opt-in.
    const noTok = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    });
    assert.equal(noTok.status, 403);
    assert.equal(noTok.body.error.code, 'WRITE_TOKEN_REQUIRED');
    const badTok = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    }, { 'X-Scopegrain-Write-Token': '0'.repeat(64) });
    assert.equal(badTok.status, 403);
    assert.equal(badTok.body.error.code, 'WRITE_TOKEN_INVALID');
    assert.deepEqual(f.readUser(), beforeUser);

    const applied = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.changed, true);
    assert.equal(applied.body.previous, 'es');
    assert.equal(applied.body.current, 'en');
    assert.equal(applied.body.digest, sha256(f.readUser()));
    assert.equal(f.userJson().locale, 'en');
    // Other keys are preserved.
    assert.deepEqual(f.userJson().hosts, ['devin']);
    assert.deepEqual(f.userJson().preferences, { style: 'concise' });
    // The previous bytes were backed up under the project state dir.
    assert.ok(typeof applied.body.backup === 'string');
    assert.ok(fs.existsSync(
      path.join(f.dir, ...applied.body.backup.split('/'))));
    // Workspace config is byte-identical.
    assert.deepEqual(f.projectBytes(), beforeProject);

    const after = await srv.get('/api/global-config');
    assert.equal(after.body.globalConfig.fields
      .find((x) => x.id === 'locale').value, 'en');
    assert.equal(after.body.globalConfig.digest, applied.body.digest);

    // This opt-in does not enable the catalog or project-config channels.
    assert.equal((await srv.put('/api/config',
      { field: 'locale', value: 'en' })).status, 403);
    assert.equal((await srv.put('/api/catalog/prompt/x',
      { content: 'x', expectedSha256: '0'.repeat(64) }, auth)).status, 403);
    assert.equal((await srv.put('/api/data',
      { field: 'context-md', value: '# owner\n' }, auth)).status, 403);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('closed body: unknown keys, missing parts and invalid values are 400', async () => {
  const f = fixture({ schemaVersion: 1, locale: 'es', hosts: ['devin'] });
  const srv = await serve(f, { allowGlobalConfigWrite: true });
  try {
    const tok = await srv.writeToken();
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };
    const beforeUser = f.readUser();
    const cases = [
      [{ field: 'locale', value: 'en', hack: true }, 'INVALID_BODY'],
      [{ field: 'locale' }, 'INVALID_BODY'],
      [{ value: 'en' }, 'INVALID_BODY'],
      [{ field: 'versioning', value: 'x' }, 'INVALID_FIELD'],
      [{ field: 'analytics.projects', value: [] }, 'INVALID_FIELD'],
      [{ field: 'locale', value: 'fr' }, 'INVALID_VALUE'],
      [{ field: 'hosts', value: [] }, 'INVALID_VALUE'],
      [{ field: 'hosts', value: ['ghost'] }, 'INVALID_VALUE'],
      [{ field: 'preferences.style', value: '' }, 'INVALID_VALUE'],
      [{ field: 'methodology', value: 'bogus' }, 'INVALID_METHODOLOGY_MODE'],
      [{ field: 'locale', value: 'en', expectedDigest: 'not-a-digest' },
        'INVALID_VALUE'],
      [{ field: 'locale', value: 'en', expectedDigest: 7 }, 'INVALID_BODY'],
    ];
    for (const [payload, code] of cases) {
      const res = await srv.put('/api/global-config', payload, auth);
      assert.equal(res.status, 400, JSON.stringify(payload));
      assert.equal(res.body.error.code, code, JSON.stringify(payload));
    }
    const notJson = await srv.put('/api/global-config', '{nope', auth);
    assert.equal(notJson.status, 400);
    assert.equal(notJson.body.error.code, 'INVALID_BODY');
    const wrongType = await srv.put('/api/global-config',
      { field: 'locale', value: 'en' },
      { ...auth, 'Content-Type': 'text/plain' });
    assert.equal(wrongType.status, 400);
    const query = await srv.get('/api/global-config?x=1');
    assert.equal(query.status, 400);
    assert.equal(query.body.error.code, 'INVALID_QUERY');
    assert.deepEqual(f.readUser(), beforeUser);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('malformed user config on disk is 422 and is never rewritten', async () => {
  const f = fixture({ schemaVersion: 1, locale: 'es' });
  const srv = await serve(f, { allowGlobalConfigWrite: true });
  try {
    fs.writeFileSync(f.userCfgAbs, '{broken');
    const get = await srv.get('/api/global-config');
    assert.equal(get.status, 422);
    assert.equal(get.body.error.code, 'USER_CONFIG_MALFORMED');
    const tok = await srv.writeToken();
    const put = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: sha256('{broken'),
    }, { 'X-Scopegrain-Write-Token': tok.body.writeToken });
    assert.equal(put.status, 422);
    assert.equal(put.body.error.code, 'USER_CONFIG_MALFORMED');
    assert.equal(fs.readFileSync(f.userCfgAbs, 'utf8'), '{broken');
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

test('a disabled global config reports available:false and refuses writes', async () => {
  const f = fixture();
  const srv = await serve(f, {
    allowGlobalConfigWrite: true,
    env: { SCOPEGRAIN_USER_CONFIG: 'none' },
  });
  try {
    const get = await srv.get('/api/global-config');
    assert.equal(get.status, 200);
    assert.equal(get.body.globalConfig.available, false);
    assert.equal(get.body.globalConfig.path, null);
    assert.equal(get.body.globalConfig.digest, null);
    assert.equal(get.body.globalConfig.source, 'disabled');
    const tok = await srv.writeToken();
    const put = await srv.put('/api/global-config',
      { field: 'locale', value: 'en' },
      { 'X-Scopegrain-Write-Token': tok.body.writeToken });
    assert.equal(put.status, 403);
    assert.equal(put.body.error.code, 'USER_CONFIG_DISABLED');
    assert.equal(f.readUser(), null);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});

// E2E-equivalent: exact wire sequence the viewer performs against the real
// server, starting from a missing global config.
test('viewer request sequence creates and updates the global config without touching workspaces', async () => {
  const f = fixture();
  const beforeProject = f.projectBytes();
  const srv = await serve(f, { allowGlobalConfigWrite: true });
  try {
    const loaded = await srv.get('/api/global-config');
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.globalConfig.exists, false);
    assert.equal(loaded.body.globalConfig.digest, SHA256_EMPTY);
    const tok = await srv.writeToken();
    const auth = { 'X-Scopegrain-Write-Token': tok.body.writeToken };
    const preview = await srv.put('/api/global-config',
      { field: 'locale', value: 'es' }, auth);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'dry-run');
    assert.equal(preview.body.current, null);
    assert.equal(preview.body.proposed, 'es');
    assert.equal(f.readUser(), null, 'preview wrote the global config');
    const applied = await srv.put('/api/global-config', {
      field: 'locale', value: 'es', expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.mode, 'applied');
    assert.equal(applied.body.backup, null);
    assert.deepEqual(f.userJson(), { schemaVersion: 1, locale: 'es' });
    // Hosts list update re-reads the new digest and preserves locale.
    const reload = await srv.get('/api/global-config');
    const digest = reload.body.globalConfig.digest;
    const hostsPreview = await srv.put('/api/global-config',
      { field: 'hosts', value: ['devin', 'opencode'] }, auth);
    assert.equal(hostsPreview.body.digest, digest);
    const hostsApplied = await srv.put('/api/global-config', {
      field: 'hosts', value: ['devin', 'opencode'],
      expectedDigest: hostsPreview.body.digest,
    }, auth);
    assert.equal(hostsApplied.status, 200);
    assert.deepEqual(f.userJson(), {
      schemaVersion: 1, locale: 'es', hosts: ['devin', 'opencode'],
    });
    const replay = await srv.put('/api/global-config', {
      field: 'locale', value: 'en', expectedDigest: preview.body.digest,
    }, auth);
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'WRITE_CONFLICT');
    assert.deepEqual(f.projectBytes(), beforeProject);
  } finally {
    await srv.close();
    cleanup(f.dir);
  }
});
