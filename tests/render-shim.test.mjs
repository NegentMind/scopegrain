// SPDX-License-Identifier: Apache-2.0
// Task 404: host fragments launch through the bare `scopegrain` PATH shim
// when the binary resolves for the same installed package (global mode:
// no absolute server path embedded, machineLocal:false), and keep the
// byte-identical dev launch ['node', serverPath] otherwise
// (machineLocal:true, INVALID_ADAPTER_INPUT for a relative serverPath).
// The resolver is injected via opts.resolveScopegrainShim so neither mode
// depends on the ambient PATH of the machine running the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  renderAdapters, resolveScopegrainShimOnPath,
} from '../src/hosts/render.mjs';
import { createConfig } from '../src/core/config.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile,
} from './helpers.mjs';

const ALL_HOSTS = [
  'claude', 'generic', 'codex', 'opencode', 'devin', 'antigravity',
  'hermes', 'copilot', 'cursor', 'cline', 'roo', 'kilo', 'gemini-cli',
  'windsurf',
];
// zed is deliberately absent: its fragment declares the absence of an MCP
// surface instead of a launch (task 590).
const CFG = '.scopegrain/config.json';

// Extract {command, args} in launch-token form from any fragment shape:
// JSON command/args hosts, the opencode/kilo command-array hosts, the
// hermes mcp_servers subtree, copilot's `servers` key, and codex TOML.
function launchOf(content) {
  const text = content.trim();
  if (text.startsWith('{')) {
    const doc = JSON.parse(text);
    const node = doc.mcpServers?.scopegrain
      ?? doc.servers?.scopegrain
      ?? doc.fragment?.mcp_servers?.scopegrain
      ?? doc.mcp?.servers?.scopegrain
      ?? doc.mcp?.scopegrain;
    assert.ok(node, 'fragment must carry a scopegrain server node');
    if (Array.isArray(node.command)) {
      return { command: node.command[0], args: node.command.slice(1) };
    }
    return { command: node.command, args: node.args };
  }
  const cmd = text.match(/^command\s*=\s*("(?:[^"\\]|\\.)*")\s*$/m);
  const args = text.match(/^args\s*=\s*(\[.*\])\s*$/m);
  assert.ok(cmd && args, 'TOML fragment must carry command and args');
  return { command: JSON.parse(cmd[1]), args: JSON.parse(args[1]) };
}

function setup(hosts = ALL_HOSTS) {
  const dir = makeTempDir('shim');
  const projectRoot = path.resolve(dir);
  const config = createConfig(dir, { ...VALID_ANSWERS, hosts }, {});
  const serverPath = path.join(projectRoot, 'tool dir', 'server.mjs');
  const base = {
    projectRoot,
    configPath: path.join(projectRoot, '.scopegrain', 'config.json'),
    instructionsPath: path.join(projectRoot, '.scopegrain', 'instructions.md'),
    serverPath,
  };
  return { dir, config, projectRoot, serverPath, base };
}

const GLOBAL_ARGS = (projectRoot) => ['mcp', '--project', projectRoot, '--config', CFG];
const DEV_ARGS = (serverPath, projectRoot) => [serverPath, '--project', projectRoot, '--config', CFG];

test('global mode: bare scopegrain shim, zero embedded server paths', () => {
  const { dir, config, projectRoot, serverPath, base } = setup();
  try {
    const out = renderAdapters(config, {
      ...base,
      resolveScopegrainShim: () => path.join(projectRoot, 'fake-bin', 'scopegrain.cmd'),
    });
    assert.equal(out.metadata.machineLocal, false);
    assert.equal(out.files.length, ALL_HOSTS.length);
    const absoluteTokens = new Set();
    for (const f of out.files) {
      assert.equal(f.machineLocal, false, f.host);
      assert.ok(!f.content.includes(serverPath),
        `${f.host} must not embed the absolute serverPath`);
      assert.ok(!f.content.includes('tool dir'),
        `${f.host} must not embed any install-root fragment`);
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'scopegrain', f.host);
      assert.deepEqual(args, GLOBAL_ARGS(projectRoot), f.host);
      for (const token of [command, ...args]) {
        if (path.isAbsolute(token)) absoluteTokens.add(token);
      }
    }
    // The only absolute token left is the --project value itself (kept by
    // design in both modes); no absolute server/install path survives.
    assert.deepEqual([...absoluteTokens], [projectRoot]);
    // Representative exact shapes: JSON command, command-array, TOML.
    const claude = JSON.parse(out.files.find((f) => f.host === 'claude').content);
    assert.equal(claude.mcpServers.scopegrain.command, 'scopegrain');
    assert.deepEqual(claude.mcpServers.scopegrain.args, GLOBAL_ARGS(projectRoot));
    const opencode = JSON.parse(
      out.files.find((f) => f.host === 'opencode').content);
    assert.deepEqual(opencode.mcp.servers.scopegrain.command,
      ['scopegrain', ...GLOBAL_ARGS(projectRoot)]);
    const kilo = JSON.parse(out.files.find((f) => f.host === 'kilo').content);
    assert.deepEqual(kilo.mcp.scopegrain.command,
      ['scopegrain', ...GLOBAL_ARGS(projectRoot)]);
    const codex = out.files.find((f) => f.host === 'codex').content;
    assert.ok(codex.includes('command = "scopegrain"'));
    assert.deepEqual(launchOf(codex).args, GLOBAL_ARGS(projectRoot));
  } finally { cleanup(dir); }
});

test('global mode: resolver returning true or [scopegrain] also launches the shim', () => {
  const { dir, config, projectRoot, base } = setup(['claude', 'opencode']);
  try {
    for (const resolveScopegrainShim of [() => true, () => ['scopegrain']]) {
      const out = renderAdapters(config, { ...base, resolveScopegrainShim });
      assert.equal(out.metadata.machineLocal, false);
      for (const f of out.files) {
        const { command, args } = launchOf(f.content);
        assert.equal(command, 'scopegrain', f.host);
        assert.deepEqual(args, GLOBAL_ARGS(projectRoot), f.host);
      }
    }
  } finally { cleanup(dir); }
});

test('global mode: serverPath may be omitted or relative (it is ignored)', () => {
  const { dir, config, projectRoot, base } = setup(['claude']);
  try {
    for (const serverPath of [undefined, 'rel/server.mjs']) {
      const out = renderAdapters(config, {
        ...base, serverPath, resolveScopegrainShim: () => true,
      });
      assert.equal(out.metadata.machineLocal, false);
      const { command, args } = launchOf(out.files[0].content);
      assert.equal(command, 'scopegrain');
      assert.deepEqual(args, GLOBAL_ARGS(projectRoot));
    }
  } finally { cleanup(dir); }
});

test('dev mode: golden byte-identical launch for JSON, array and TOML hosts', () => {
  const { dir, config, projectRoot, serverPath, base } = setup(ALL_HOSTS);
  try {
    const out = renderAdapters(config, {
      ...base, resolveScopegrainShim: () => null,
    });
    assert.equal(out.metadata.machineLocal, true);
    assert.equal(out.metadata.note,
      'proposal fragments only; review before merging into host config; '
      + 'regenerate after moving the installation or project');
    for (const f of out.files) {
      assert.equal(f.machineLocal, true, f.host);
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'node', f.host);
      assert.deepEqual(args, DEV_ARGS(serverPath, projectRoot), f.host);
    }
    // Exact pre-404 bytes for the three shape families.
    const expectedClaude = JSON.stringify({
      mcpServers: {
        scopegrain: {
          type: 'stdio', command: 'node',
          args: DEV_ARGS(serverPath, projectRoot),
        },
      },
    }, null, 2) + '\n';
    assert.equal(out.files.find((f) => f.host === 'claude').content, expectedClaude);
    const expectedOpencode = JSON.stringify({
      mcp: {
        servers: {
          scopegrain: {
            type: 'local',
            command: ['node', ...DEV_ARGS(serverPath, projectRoot)],
            disabled: true,
          },
        },
      },
    }, null, 2) + '\n';
    assert.equal(out.files.find((f) => f.host === 'opencode').content, expectedOpencode);
    const expectedCodex = [
      '# Proposed fragment for .codex/config.toml (review before merging)',
      '[mcp_servers.scopegrain]',
      'command = "node"',
      `args = [${DEV_ARGS(serverPath, projectRoot).map(JSON.stringify).join(', ')}]`,
      '',
    ].join('\n');
    assert.equal(out.files.find((f) => f.host === 'codex').content, expectedCodex);
  } finally { cleanup(dir); }
});

test('dev mode: relative or missing serverPath still throws INVALID_ADAPTER_INPUT', () => {
  const { dir, config, base } = setup(['claude']);
  try {
    for (const serverPath of ['rel/server.mjs', undefined, 42]) {
      assert.throws(() => renderAdapters(config, {
        ...base, serverPath, resolveScopegrainShim: () => null,
      }), (e) => e.code === 'INVALID_ADAPTER_INPUT'
        && /serverPath must be an absolute path string/.test(e.message),
      `serverPath=${String(serverPath)}`);
    }
    // projectRoot/configPath validation is unchanged in both modes.
    assert.throws(() => renderAdapters(config, {
      ...base, projectRoot: 'rel', resolveScopegrainShim: () => true,
    }), (e) => e.code === 'INVALID_ADAPTER_INPUT');
  } finally { cleanup(dir); }
});

// Fake npm-global prefix: <prefix>/scopegrain(.cmd) shim files next to an
// installed scoped <prefix>/node_modules/@negent-mind/scopegrain package.
// Both candidate names are created so the fixture works on win32 and POSIX.
function fakeGlobalPrefix() {
  const prefix = makeTempDir('shim-prefix');
  writeFile(prefix, 'scopegrain', '#!/bin/sh\n');
  writeFile(prefix, 'scopegrain.cmd', '@echo off\n');
  const serverPath = path.join(
    prefix, 'node_modules', '@negent-mind', 'scopegrain',
    'src', 'mcp', 'server.mjs');
  writeFile(prefix,
    'node_modules/@negent-mind/scopegrain/src/mcp/server.mjs', '// server\n');
  return { prefix, serverPath };
}

test('default PATH resolver: matches only the owning installed package', () => {
  const { prefix, serverPath: installedServer } = fakeGlobalPrefix();
  const checkoutServer = path.join(
    prefix, 'checkout', 'src', 'mcp', 'server.mjs');
  try {
    const env = { PATH: prefix };
    const hit = resolveScopegrainShimOnPath({ serverPath: installedServer, env });
    assert.ok(hit && hit.startsWith(prefix),
      `installed layout must resolve the shim, got ${hit}`);
    assert.equal(
      resolveScopegrainShimOnPath({ serverPath: checkoutServer, env }), null,
      'a dev checkout must not inherit an unrelated PATH shim');
    assert.equal(
      resolveScopegrainShimOnPath({ serverPath: installedServer, env: { PATH: '' } }),
      null);
    assert.equal(
      resolveScopegrainShimOnPath({ serverPath: 'rel/server.mjs', env }), null);
  } finally { cleanup(prefix); }
});

test('default PATH resolver finds the local .bin shim of the scoped package', () => {
  const root = makeTempDir('shim-local-bin');
  const binDir = path.join(root, 'node_modules', '.bin');
  const serverPath = path.join(
    root, 'node_modules', '@negent-mind', 'scopegrain',
    'src', 'mcp', 'server.mjs');
  try {
    writeFile(binDir, 'scopegrain', '#!/bin/sh\n');
    writeFile(binDir, 'scopegrain.cmd', '@echo off\n');
    writeFile(root,
      'node_modules/@negent-mind/scopegrain/src/mcp/server.mjs', '// server\n');
    const hit = resolveScopegrainShimOnPath({
      serverPath, env: { PATH: binDir },
    });
    assert.ok(hit, 'local .bin scoped shim must resolve');
    assert.equal(
      resolveScopegrainShimOnPath({
        serverPath: path.join(root, 'other', 'src', 'mcp', 'server.mjs'),
        env: { PATH: binDir },
      }), null, 'a foreign package must not inherit the local shim');
  } finally { cleanup(root); }
});

test('default renderAdapters: installed layout emits shim, checkout emits dev bytes', () => {
  const { prefix, serverPath: installedServer } = fakeGlobalPrefix();
  const { dir, config, projectRoot, base } = setup(['claude', 'codex', 'opencode']);
  try {
    const env = { PATH: prefix };
    const global = renderAdapters(config, { ...base, serverPath: installedServer, env });
    assert.equal(global.metadata.machineLocal, false);
    for (const f of global.files) {
      assert.equal(f.machineLocal, false, f.host);
      assert.ok(!f.content.includes(installedServer), f.host);
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'scopegrain', f.host);
      assert.deepEqual(args, GLOBAL_ARGS(projectRoot), f.host);
    }
    const checkoutServer = path.join(
      prefix, 'checkout', 'src', 'mcp', 'server.mjs');
    const dev = renderAdapters(config, { ...base, serverPath: checkoutServer, env });
    assert.equal(dev.metadata.machineLocal, true);
    for (const f of dev.files) {
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'node', f.host);
      assert.deepEqual(args, DEV_ARGS(checkoutServer, projectRoot), f.host);
    }
  } finally { cleanup(dir); cleanup(prefix); }
});

test('explicit launch override: [scopegrain] is global, node launch stays dev', () => {
  const { dir, config, projectRoot, serverPath, base } = setup(['claude']);
  try {
    const shim = renderAdapters(config, { ...base, launch: ['scopegrain'] });
    assert.equal(shim.metadata.machineLocal, false);
    assert.deepEqual(launchOf(shim.files[0].content).args, GLOBAL_ARGS(projectRoot));
    const dev = renderAdapters(config, {
      ...base, launch: ['node', serverPath],
    });
    assert.equal(dev.metadata.machineLocal, true);
    assert.deepEqual(launchOf(dev.files[0].content).args,
      DEV_ARGS(serverPath, projectRoot));
  } finally { cleanup(dir); }
});
