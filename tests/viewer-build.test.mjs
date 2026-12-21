// SPDX-License-Identifier: Apache-2.0
// `view` viewer-build staleness warning (task 546): when viewer/dist is
// missing or older than the viewer/src tree, startup must surface a
// warning carrying the exact build command (`npm run build:viewer`) in
// the stdout result — without ever blocking the API. A fresh build
// carries no warning. Fixtures control mtimes explicitly (dist index vs
// newest src file) under a temp install root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  VIEWER_BUILD_COMMAND, viewerBuildStatus,
} from '../src/api/viewer-build.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir, withEnv, writeFile,
} from './helpers.mjs';

const OLD = new Date('2026-12-05T00:00:00.000Z');
const NEW = new Date('2026-12-11T00:00:00.000Z');

function setMtime(abs, date) {
  fs.utimesSync(abs, date, date);
}

// Temp install root mirroring the real layout: viewer/src/... sources
// and (optionally) viewer/dist/index.html, each with a pinned mtime.
function installFixture({ dist = null, src = NEW } = {}) {
  const root = makeTempDir('viewer-build');
  if (src !== null) {
    const srcFile = writeFile(root, 'viewer/src/views/Fresh.ts', 'x');
    setMtime(srcFile, src);
  }
  if (dist !== null) {
    const distFile = writeFile(root, 'viewer/dist/index.html', '<html/>');
    setMtime(distFile, dist);
  }
  return root;
}

test('missing viewer/dist warns with the exact build command', () => {
  const root = installFixture({ dist: null });
  try {
    const status = viewerBuildStatus(root);
    assert.equal(status.status, 'missing');
    assert.equal(status.distIndexMtimeMs, null);
    assert.equal(status.buildCommand, 'npm run build:viewer');
    assert.match(status.warning, /npm run build:viewer/);
  } finally { cleanup(root); }
});

test('stale viewer/dist (src newer than dist index) warns', () => {
  const root = installFixture({ dist: OLD, src: NEW });
  try {
    const status = viewerBuildStatus(root);
    assert.equal(status.status, 'stale');
    assert.ok(status.newestSrcMtimeMs > status.distIndexMtimeMs);
    assert.equal(status.buildCommand, VIEWER_BUILD_COMMAND);
    assert.match(status.warning, /npm run build:viewer/);
  } finally { cleanup(root); }
});

test('fresh viewer/dist (index newer than every src file) does not warn', () => {
  const root = installFixture({ dist: NEW, src: OLD });
  try {
    const status = viewerBuildStatus(root);
    assert.equal(status.status, 'fresh');
    assert.equal(status.warning, null);
    assert.equal(status.buildCommand, null);
  } finally { cleanup(root); }
});

test('equal mtimes count as fresh (strictly-newer src is required)', () => {
  const root = installFixture({ dist: NEW, src: NEW });
  try {
    assert.equal(viewerBuildStatus(root).status, 'fresh');
  } finally { cleanup(root); }
});

test('packaged install without viewer/src and with dist is fresh', () => {
  const root = installFixture({ dist: OLD, src: null });
  try {
    const status = viewerBuildStatus(root);
    assert.equal(status.status, 'fresh');
    assert.equal(status.newestSrcMtimeMs, null);
    assert.equal(status.warning, null);
  } finally { cleanup(root); }
});

test('empty install root reports missing and never throws', () => {
  const root = makeTempDir('viewer-build-empty');
  try {
    const status = viewerBuildStatus(root);
    assert.equal(status.status, 'missing');
    assert.match(status.warning, /npm run build:viewer/);
  } finally { cleanup(root); }
});

test('view startup mirrors the build status on stdout and API stays up', async () => {
  const { dir } = bootstrappedMiniCtx();
  const io = fakeIO();
  try {
    const expected = viewerBuildStatus();
    assert.equal(await run(
      ['view', '--project', dir, '--port', '0', '--no-reload'], io), 0);
    const stdout = io.out.stdout.join('\n');
    const result = JSON.parse(io.out.stdout.at(-1));
    assert.equal(result.viewerBuild.status, expected.status);
    if (expected.status === 'fresh') {
      assert.ok(!('warning' in result),
        'fresh build must not carry a startup warning');
      assert.ok(!stdout.includes('npm run build:viewer'),
        'fresh build must not print the build command');
    } else {
      assert.match(result.warning, /npm run build:viewer/);
      assert.ok(stdout.includes('npm run build:viewer'));
    }
    // The warning never blocks the API: health answers regardless.
    const res = await fetch(`${result.url}api/health`);
    assert.equal(res.status, 200);
    await io.viewServer.close();
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
  }
});

// BAJA-1 startup channel: `view --allow-write` emits the per-startup
// write token in its stdout JSON, matching GET /api/write-token; a
// read-only start emits no token field at all.
test('view --allow-write emits writeToken on stdout matching the endpoint', async () => {
  const { dir } = bootstrappedMiniCtx();
  const io = fakeIO();
  try {
    assert.equal(await run(
      ['view', '--project', dir, '--port', '0', '--no-reload',
        '--allow-write'], io), 0);
    const result = JSON.parse(io.out.stdout.at(-1));
    assert.match(result.writeToken, /^[0-9a-f]{64}$/);
    const res = await fetch(`${result.url}api/write-token`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).writeToken, result.writeToken);
    await io.viewServer.close();
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
  }
});

// Same channel on the default supervised path: the token pinned by
// cmdView reaches the worker, so endpoint and stdout agree there too.
test('supervised view --allow-write emits the same writeToken', async () => {
  const { dir } = bootstrappedMiniCtx();
  const io = fakeIO();
  try {
    assert.equal(await run(
      ['view', '--project', dir, '--port', '0', '--allow-write'], io), 0);
    const result = JSON.parse(io.out.stdout.at(-1));
    assert.equal(result.reloadMode, 'supervised');
    assert.match(result.writeToken, /^[0-9a-f]{64}$/);
    const res = await fetch(`${result.url}api/write-token`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).writeToken, result.writeToken);
    await io.viewServer.close();
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
  }
});

// The config editor has its own opt-in: --allow-config-write alone mints
// the same per-startup token channel and exposes the config route.
test('view --allow-config-write emits writeToken and enables the config route', async () => {
  const { dir } = bootstrappedMiniCtx();
  const io = fakeIO();
  try {
    assert.equal(await run(
      ['view', '--project', dir, '--port', '0', '--no-reload',
        '--allow-config-write'], io), 0);
    const result = JSON.parse(io.out.stdout.at(-1));
    assert.match(result.writeToken, /^[0-9a-f]{64}$/);
    const tok = await fetch(`${result.url}api/write-token`);
    assert.equal(tok.status, 200);
    assert.equal((await tok.json()).writeToken, result.writeToken);
    const cfg = await fetch(`${result.url}api/config`);
    assert.equal(cfg.status, 200);
    assert.equal((await cfg.json()).config.writable, true);
    await io.viewServer.close();
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
  }
});

// The data editor opt-in is wired through the global CLI parser too:
// --allow-data-write alone mints the per-startup token, exposes GET /api/data
// as writable and enables its PUT preview route (regression for 4a9b2eb).
test('view --allow-data-write emits writeToken and enables the data route', async () => {
  const { dir } = bootstrappedMiniCtx();
  const io = fakeIO();
  try {
    assert.equal(await run(
      ['view', '--project', dir, '--port', '0', '--no-reload',
        '--allow-data-write'], io), 0);
    const result = JSON.parse(io.out.stdout.at(-1));
    assert.match(result.writeToken, /^[0-9a-f]{64}$/);
    const tok = await fetch(`${result.url}api/write-token`);
    assert.equal(tok.status, 200);
    assert.equal((await tok.json()).writeToken, result.writeToken);
    const data = await fetch(`${result.url}api/data`);
    assert.equal(data.status, 200);
    const view = await data.json();
    assert.equal(view.data.writable, true);
    assert.ok(view.data.fields.some((f) => f.id === 'context-md'));
    const put = await fetch(`${result.url}api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': result.writeToken,
      },
      body: JSON.stringify({ field: 'context-md', value: '# owner\n' }),
    });
    assert.equal(put.status, 200);
    const preview = await put.json();
    assert.equal(preview.mode, 'dry-run');
    assert.equal(preview.field, 'context-md');
    assert.equal(preview.proposed, '# owner\n');
    await io.viewServer.close();
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
  }
});

// The global user-config editor opt-in is wired through the global CLI
// parser and resolves the user-config path from the environment.
test('view --allow-global-config-write enables the global config route', async () => {
  const { dir } = bootstrappedMiniCtx();
  const userDir = makeTempDir('view-global-user');
  const userCfg = path.join(userDir, 'config.json');
  const io = fakeIO();
  try {
    await withEnv({ SCOPEGRAIN_USER_CONFIG: userCfg }, async () => {
      assert.equal(await run(
        ['view', '--project', dir, '--port', '0', '--no-reload',
          '--allow-global-config-write'], io), 0);
      const result = JSON.parse(io.out.stdout.at(-1));
      assert.match(result.writeToken, /^[0-9a-f]{64}$/);
      const tok = await fetch(`${result.url}api/write-token`);
      assert.equal(tok.status, 200);
      assert.equal((await tok.json()).writeToken, result.writeToken);
      const gc = await fetch(`${result.url}api/global-config`);
      assert.equal(gc.status, 200);
      const view = await gc.json();
      assert.equal(view.globalConfig.writable, true);
      assert.equal(view.globalConfig.available, true);
      assert.equal(view.globalConfig.path, userCfg);
      const put = await fetch(`${result.url}api/global-config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Scopegrain-Write-Token': result.writeToken,
        },
        body: JSON.stringify({ field: 'locale', value: 'es' }),
      });
      assert.equal(put.status, 200);
      const preview = await put.json();
      assert.equal(preview.mode, 'dry-run');
      assert.equal(preview.proposed, 'es');
      assert.equal(fs.existsSync(userCfg), false, 'preview wrote user config');
      await io.viewServer.close();
    });
  } finally {
    if (io.viewServer) await io.viewServer.close().catch(() => {});
    cleanup(dir);
    cleanup(userDir);
  }
});
