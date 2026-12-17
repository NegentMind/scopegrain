// SPDX-License-Identifier: Apache-2.0
// Air-gap / closed-VPC mode (task 455): the local core must never attempt
// an outbound connection, and the only network-capable paths in src/ are
// explicit, named verbs/helpers. Process-level method: global fetch and
// the http/https client entry points are replaced by counting stubs that
// throw; representative local verbs must still succeed with zero calls.
// No host network change (no iptables/firewall) is involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { loadCatalogStack } from '../src/core/distribution.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  DEFAULT_VANTADB_VERSION, ensureVantaDBBinary, releaseAsset,
  resolveDownloadTarget,
} from '../src/integrations/vantadb-runtime.mjs';
import { getSessionConsumption } from '../src/telemetry/devin.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = path.join(ROOT, 'src');

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function srcFiles(dir = SRC, base = SRC) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...srcFiles(abs, base));
    else if (entry.name.endsWith('.mjs')) {
      out.push(path.relative(base, abs).split(path.sep).join('/'));
    }
  }
  return out.sort();
}

// Install counting blockers on every outbound entry point a module could
// plausibly use. Loopback servers (listen) are inbound and untouched.
function blockOutbound() {
  const calls = [];
  const blocked = (kind) => (...args) => {
    calls.push({ kind, target: String(args[0]?.url ?? args[0] ?? '') });
    throw new Error(`AIRGAP_BLOCKED ${kind}`);
  };
  const prior = {
    fetch: globalThis.fetch,
    'https.get': https.get,
    'https.request': https.request,
    'http.get': http.get,
    'http.request': http.request,
  };
  globalThis.fetch = blocked('fetch');
  https.get = blocked('https.get');
  https.request = blocked('https.request');
  http.get = blocked('http.get');
  http.request = blocked('http.request');
  return {
    calls,
    restore() {
      globalThis.fetch = prior.fetch;
      https.get = prior['https.get'];
      https.request = prior['https.request'];
      http.get = prior['http.get'];
      http.request = prior['http.request'];
    },
  };
}

test('static inventory: exactly two outbound call sites exist in src/', () => {
  const outbound = /(?:^|[^\w.])fetch\s*\(|fetchImpl\s*\(|https\.get\s*\(|https\.request\s*\(|http\.request\s*\(|net\.connect\s*\(|new WebSocket\s*\(|dns\.(?:lookup|resolve)\s*\(/;
  const hits = srcFiles().filter((rel) => {
    const text = fs.readFileSync(path.join(SRC, rel), 'utf8');
    return outbound.test(text);
  });
  // (b) explicit paths only: the VantaDB release downloader (used solely
  // by `vantadb setup --apply` on a cache miss) and the opt-in Devin
  // library helper (no CLI/MCP/view caller). Everything else in the core
  // is category (a): no outbound attempt by construction.
  assert.deepEqual(hits, [
    'integrations/vantadb-runtime.mjs',
    'telemetry/devin.mjs',
  ]);
});

test('static inventory: the only servers bind literal loopback', () => {
  const withServer = srcFiles().filter((rel) => {
    const text = fs.readFileSync(path.join(SRC, rel), 'utf8');
    return /createServer\s*\(/.test(text);
  });
  assert.deepEqual(withServer, ['api/server.mjs', 'mcp/server.mjs']);
  const view = fs.readFileSync(path.join(SRC, 'api/server.mjs'), 'utf8');
  assert.match(view, /LOOPBACK_HOSTS = new Set\(\['127\.0\.0\.1', '::1'\]\)/);
  assert.match(view, /server\.listen\(port, host,/);
  const mcp = fs.readFileSync(path.join(SRC, 'mcp/server.mjs'), 'utf8');
  assert.match(mcp, /httpServer\.listen\(port, '127\.0\.0\.1',/);
});

test('policy declares network: ask (workflow policy, not a sandbox)', () => {
  const workflow = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'policy/workflow.json'), 'utf8'));
  assert.equal(workflow.execution.network, 'ask');
  const methodology = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'policy/methodology.json'), 'utf8'));
  assert.equal(methodology.researchEscalation.network, 'ask');
});

test('representative local verbs succeed with every outbound stubbed shut', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  // A workspace record is what journal verify folds over; without it that
  // command fails with a local WORKSPACE_NOT_FOUND (also zero-network, but
  // the green path is the representative one).
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const net = blockOutbound();
  try {
    const ioDoctor = fakeIO();
    assert.equal(await run(['doctor', '--project', dir], ioDoctor), 0);
    assert.equal(typeof lastJson(ioDoctor).status, 'string');

    const ioList = fakeIO();
    assert.equal(await run(['task', 'list', '--project', dir], ioList), 0);
    assert.ok(Array.isArray(lastJson(ioList).tasks));

    const ioCtx = fakeIO();
    assert.equal(await run(
      ['context', '--project', dir, '--no-vantadb', '--no-structure'], ioCtx), 0);
    assert.equal(typeof lastJson(ioCtx), 'object');

    // The journal verifier is a pure offline fold over local files. On
    // this fresh workspace its result is exit 0 with ok:false (no
    // checkpoints yet) — the air-gap assertion is that it completes
    // without any outbound attempt.
    const ioJournal = fakeIO();
    assert.equal(await run(
      ['journal', 'verify', '--project', dir], ioJournal), 0);
    assert.equal(typeof lastJson(ioJournal).ok, 'boolean');

    assert.deepEqual(net.calls, []);
  } finally {
    net.restore();
    cleanup(dir);
  }
});

test('remote catalog sources degrade with a clear error, never a fetch', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  const net = blockOutbound();
  try {
    assert.throws(
      () => loadCatalogStack(ctx, [{ uri: 'https://example.invalid/cat.json' }]),
      (e) => e.code === 'REMOTE_CATALOG_UNSUPPORTED');
    assert.deepEqual(net.calls, []);
  } finally {
    net.restore();
    cleanup(dir);
  }
});

test('vantadb setup cache hit and redirect guard need no network', async () => {
  const installRoot = makeTempDir('airgap-vantadb');
  try {
    const asset = releaseAsset(DEFAULT_VANTADB_VERSION);
    const binAbs = path.join(installRoot, DEFAULT_VANTADB_VERSION, asset.binaryRel);
    fs.mkdirSync(path.dirname(binAbs), { recursive: true });
    fs.writeFileSync(binAbs, 'pre-provisioned');
    let fetchCalls = 0;
    const ensured = await ensureVantaDBBinary({
      version: DEFAULT_VANTADB_VERSION,
      installRoot,
      fetchImpl: async () => { fetchCalls += 1; throw new Error('must not fetch'); },
    });
    assert.equal(ensured.downloaded, false);
    assert.equal(fetchCalls, 0);

    // The downloader itself refuses non-https and non-release hosts
    // before any byte is requested.
    assert.throws(
      () => resolveDownloadTarget('https://github.com/x/y', 'http://github.com/x'),
      (e) => e.code === 'VANTADB_DOWNLOAD_FAILED');
    assert.throws(
      () => resolveDownloadTarget('https://github.com/x/y', 'https://evil.example/x'),
      (e) => e.code === 'VANTADB_DOWNLOAD_FAILED');
  } finally {
    cleanup(installRoot);
  }
});

test('devin library helper stays silent without credentials', async () => {
  const net = blockOutbound();
  try {
    const r = await getSessionConsumption({ sessionId: 's1', env: {} });
    assert.equal(r.posture, 'unavailable');
    assert.equal(r.reason, 'no_credentials');
    assert.deepEqual(net.calls, []);
  } finally {
    net.restore();
  }
});

test('security.md ES/EN publish the air-gap matrix and offline install', () => {
  const es = fs.readFileSync(path.join(ROOT, 'docs/security.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'docs/en/security.md'), 'utf8');
  for (const [label, text, heading] of [
    ['ES', es, '## Modo air-gap / VPC cerrada'],
    ['EN', en, '## Air-gap / closed-VPC mode'],
  ]) {
    assert.ok(text.includes(heading), `${label}: missing air-gap section`);
    for (const needle of [
      'journal verify', 'doctor',
      'vantadb setup', 'api.devin.ai', 'REMOTE_CATALOG_UNSUPPORTED',
      '127.0.0.1', 'network: ask', 'tarball',
    ]) {
      assert.ok(text.includes(needle), `${label}: matrix/doc missing ${needle}`);
    }
  }
});
