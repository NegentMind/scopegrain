// SPDX-License-Identifier: Apache-2.0
// Task 529: whole-file MCP descriptors (Devin .devin/mcp_config.json,
// Antigravity .agents/mcp_config.json) share the 404 launch derivation
// with render.mjs fragments — dev mode stays byte-identical (node +
// absolute serverPath, machineLocal:true, INVALID_ADAPTER_INPUT without
// an absolute serverPath), global mode emits the bare `scopegrain` shim
// token (machineLocal:false, no absolute server path embedded) when the
// default PATH resolver confirms the same installed package owns
// serverPath or an injected resolver finds the shim. Also covers the
// installedLayout shortcut hardening in resolveScopegrainShimOnPath: a
// foreign PATH shim must not satisfy an installed-layout serverPath.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import {
  renderAdapters, resolveScopegrainShimOnPath,
} from '../src/hosts/render.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir, writeFile,
} from './helpers.mjs';

const CFG = '.scopegrain/config.json';
const VERSION = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function cfg(hosts) {
  return createConfig(makeTempDir('parity'),
    { ...DEFAULT_ANSWERS, hosts }, {});
}

function wholeFileOf(files, suffix) {
  const f = files.find((x) => x.rel.endsWith(suffix));
  assert.ok(f, `missing proposal ${suffix}`);
  return f;
}

function expectedDev(serverPath, projectRoot) {
  return JSON.stringify({
    'x-scopegrain-version': VERSION,
    mcpServers: {
      scopegrain: {
        command: 'node',
        args: [serverPath, '--project', projectRoot, '--config', CFG],
      },
    },
  }, null, 2) + '\n';
}

const DEVIN_SUFFIX = '/devin/.devin/mcp_config.json';
const ANTIGRAVITY_SUFFIX = '/antigravity/.agents/mcp_config.json';

test('dev mode: golden byte-identical devin/antigravity whole files', () => {
  const projectRoot = makeTempDir('parity-proj');
  const serverPath = path.join(projectRoot, 'tool dir', 'server.mjs');
  try {
    const { files, activationPlan } = renderNativeAdapters(
      cfg(['devin', 'antigravity']), {
        configRel: CFG, projectRoot, serverPath,
        resolveScopegrainShim: () => null,
      });
    const expected = expectedDev(serverPath, projectRoot);
    assert.equal(wholeFileOf(files, DEVIN_SUFFIX).content, expected);
    assert.equal(wholeFileOf(files, ANTIGRAVITY_SUFFIX).content, expected);
    // Legacy Devin fragment carries the same bytes as the dedicated file.
    assert.equal(
      wholeFileOf(files, '/devin/.devin/config.json').content, expected);
    for (const destination of ['.devin/mcp_config.json', '.agents/mcp_config.json']) {
      const entry = activationPlan.entries.find(
        (e) => e.destination === destination);
      assert.equal(entry.machineLocal, true, destination);
      assert.match(entry.note, /machine-local absolute paths; regenerate per machine/);
    }
  } finally { cleanup(projectRoot); }
});

test('dev mode: omitted serverPath keeps the install-root default launch', () => {
  const projectRoot = makeTempDir('parity-proj');
  try {
    const { files } = renderNativeAdapters(cfg(['devin']), {
      configRel: CFG, projectRoot, resolveScopegrainShim: () => null,
    });
    const srv = JSON.parse(
      wholeFileOf(files, DEVIN_SUFFIX).content.toString('utf8'))
      .mcpServers.scopegrain;
    assert.equal(srv.command, 'node');
    assert.ok(path.isAbsolute(srv.args[0]), srv.args[0]);
    assert.ok(srv.args[0].endsWith(path.join('src', 'mcp', 'server.mjs')));
    assert.deepEqual(srv.args.slice(1),
      ['--project', projectRoot, '--config', CFG]);
  } finally { cleanup(projectRoot); }
});

test('dev mode: non-absolute serverPath throws INVALID_ADAPTER_INPUT', () => {
  const projectRoot = makeTempDir('parity-proj');
  try {
    for (const serverPath of ['rel/server.mjs', 42, null]) {
      assert.throws(() => renderNativeAdapters(cfg(['devin']), {
        configRel: CFG, projectRoot, serverPath,
        resolveScopegrainShim: () => null,
      }), (e) => e.code === 'INVALID_ADAPTER_INPUT'
        && /serverPath/.test(e.message), `serverPath=${String(serverPath)}`);
    }
  } finally { cleanup(projectRoot); }
});

test('global mode (injected resolver): bare shim, no server path embedded', () => {
  const projectRoot = makeTempDir('parity-proj');
  const serverPath = path.join(projectRoot, 'tool dir', 'server.mjs');
  try {
    for (const extra of [
      { serverPath },
      { serverPath: undefined },
      { serverPath: 'rel/server.mjs' },
    ]) {
      const { files, activationPlan } = renderNativeAdapters(
        cfg(['devin', 'antigravity']), {
          configRel: CFG, projectRoot,
          resolveScopegrainShim: () => true, ...extra,
        });
      for (const suffix of [DEVIN_SUFFIX, ANTIGRAVITY_SUFFIX]) {
        const content = wholeFileOf(files, suffix).content.toString('utf8');
        const srv = JSON.parse(content).mcpServers.scopegrain;
        assert.equal(srv.command, 'scopegrain', suffix);
        assert.deepEqual(srv.args,
          ['mcp', '--project', projectRoot, '--config', CFG], suffix);
        assert.ok(!content.includes('server.mjs'), suffix);
        assert.ok(!content.includes('tool dir'), suffix);
      }
      // Legacy Devin fragment launches the same way.
      const legacy = JSON.parse(
        wholeFileOf(files, '/devin/.devin/config.json').content.toString('utf8'));
      assert.equal(legacy.mcpServers.scopegrain.command, 'scopegrain');
      for (const destination of [
        '.devin/mcp_config.json', '.devin/config.json', '.agents/mcp_config.json',
      ]) {
        const entry = activationPlan.entries.find(
          (e) => e.destination === destination);
        assert.equal(entry.machineLocal, false, destination);
      }
      assert.match(
        activationPlan.entries.find(
          (e) => e.destination === '.devin/mcp_config.json').note,
        /bare `scopegrain` shim/);
    }
  } finally { cleanup(projectRoot); }
});

// Fake npm-global prefix (same fixture shape as tests/render-shim.test.mjs):
// shim files next to an installed scoped
// <prefix>/node_modules/@negent-mind/scopegrain package.
function fakePrefix({ withPackage }) {
  const prefix = makeTempDir('parity-prefix');
  writeFile(prefix, 'scopegrain', '#!/bin/sh\n');
  writeFile(prefix, 'scopegrain.cmd', '@echo off\n');
  const serverPath = path.join(
    prefix, 'node_modules', '@negent-mind', 'scopegrain',
    'src', 'mcp', 'server.mjs');
  if (withPackage) {
    writeFile(prefix,
      'node_modules/@negent-mind/scopegrain/src/mcp/server.mjs', '// server\n');
  }
  return { prefix, serverPath };
}

test('global mode (default PATH resolver via env): same-package owner only', () => {
  const projectRoot = makeTempDir('parity-proj');
  const { prefix, serverPath: installedServer } = fakePrefix({ withPackage: true });
  try {
    const env = { PATH: prefix };
    const global = renderNativeAdapters(cfg(['devin', 'antigravity']), {
      configRel: CFG, projectRoot, serverPath: installedServer, env,
    });
    for (const suffix of [DEVIN_SUFFIX, ANTIGRAVITY_SUFFIX]) {
      const content = wholeFileOf(global.files, suffix).content.toString('utf8');
      const srv = JSON.parse(content).mcpServers.scopegrain;
      assert.equal(srv.command, 'scopegrain', suffix);
      assert.ok(!content.includes(installedServer), suffix);
    }
    assert.equal(global.activationPlan.entries.find(
      (e) => e.destination === '.devin/mcp_config.json').machineLocal, false);
    const checkoutServer = path.join(
      prefix, 'checkout', 'src', 'mcp', 'server.mjs');
    const dev = renderNativeAdapters(cfg(['devin', 'antigravity']), {
      configRel: CFG, projectRoot, serverPath: checkoutServer, env,
    });
    const expected = expectedDev(checkoutServer, projectRoot);
    assert.equal(wholeFileOf(dev.files, DEVIN_SUFFIX).content, expected);
    assert.equal(wholeFileOf(dev.files, ANTIGRAVITY_SUFFIX).content, expected);
  } finally { cleanup(projectRoot); cleanup(prefix); }
});

test('installedLayout shortcut: a foreign PATH shim must not satisfy it', () => {
  const foreign = fakePrefix({ withPackage: false });
  const owner = fakePrefix({ withPackage: true });
  try {
    // serverPath lives in the owner's installed layout, but PATH only
    // carries the foreign prefix's shim: no same-package match -> null.
    assert.equal(resolveScopegrainShimOnPath({
      serverPath: owner.serverPath, env: { PATH: foreign.prefix },
    }), null);
    // The owning prefix's own shim still resolves.
    const hit = resolveScopegrainShimOnPath({
      serverPath: owner.serverPath, env: { PATH: owner.prefix },
    });
    assert.ok(hit && hit.startsWith(owner.prefix), `owner shim: ${hit}`);
    // Foreign first, owner second: the matching candidate wins, not
    // found[0]. platform:'win32' makes the scan cover every PATH entry
    // on any host (POSIX stops at the first hit by design).
    const second = resolveScopegrainShimOnPath({
      serverPath: owner.serverPath,
      env: { PATH: `${foreign.prefix};${owner.prefix}` },
      platform: 'win32',
    });
    assert.ok(second && second.startsWith(owner.prefix),
      `matching candidate must win over found[0]: ${second}`);
  } finally { cleanup(foreign.prefix); cleanup(owner.prefix); }
});

test('installedLayout shortcut: renderAdapters falls back to dev for a foreign shim', () => {
  const projectRoot = makeTempDir('parity-proj');
  const foreign = fakePrefix({ withPackage: false });
  const owner = fakePrefix({ withPackage: true });
  try {
    const config = createConfig(projectRoot,
      { ...DEFAULT_ANSWERS, hosts: ['claude'] }, {});
    const out = renderAdapters(config, {
      projectRoot,
      configPath: path.join(projectRoot, '.scopegrain', 'config.json'),
      serverPath: owner.serverPath,
      env: { PATH: foreign.prefix },
    });
    assert.equal(out.metadata.machineLocal, true);
    const srv = JSON.parse(out.files[0].content).mcpServers.scopegrain;
    assert.equal(srv.command, 'node');
    assert.deepEqual(srv.args,
      [owner.serverPath, '--project', projectRoot, '--config', CFG]);
  } finally {
    cleanup(projectRoot); cleanup(foreign.prefix); cleanup(owner.prefix);
  }
});
