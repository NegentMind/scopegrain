// SPDX-License-Identifier: Apache-2.0
// Task 429: paths with spaces (the checkout itself lives under
// "VantaDB Proyect") across the CLI gate, the generated MCP launch
// fragments, the PATH shim resolver and the shell hook wrappers.
// Fixtures place spaced segments explicitly so coverage does not depend
// on whether the checkout path itself contains a space.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  renderAdapters, resolveScopegrainShimOnPath,
} from '../src/hosts/render.mjs';
import {
  bridgeHookCommand, claudeGateCommand,
} from '../src/hosts/gate-proposal.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { run } from '../src/cli.mjs';
import {
  VALID_ANSWERS, bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir,
  writeFile,
} from './helpers.mjs';

const CFG = '.scopegrain/config.json';
const IS_WIN = process.platform === 'win32';

// Extract {command, args} from any fragment shape (mirrors the helper in
// render-shim.test.mjs): JSON command/args, command arrays, TOML.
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

function spacedProject() {
  const holder = makeTempDir('spaced429');
  const projectRoot = path.join(
    holder, 'VantaDB Proyect', 'with spaces', 'my proj');
  fs.mkdirSync(projectRoot, { recursive: true });
  const config = createConfig(projectRoot, {
    ...VALID_ANSWERS,
    hosts: ['claude', 'codex', 'opencode', 'devin', 'generic'],
  }, {});
  const serverPath = path.join(
    holder, 'install with spaces', 'src', 'mcp', 'server.mjs');
  return { holder, projectRoot, config, serverPath };
}

test('MCP fragments keep spaced project and server paths as single argv tokens (dev mode)', () => {
  const { holder, projectRoot, config, serverPath } = spacedProject();
  try {
    const out = renderAdapters(config, {
      projectRoot,
      configPath: path.join(projectRoot, '.scopegrain', 'config.json'),
      serverPath,
      resolveScopegrainShim: () => null,
    });
    assert.equal(out.files.length, config.hosts.length);
    for (const f of out.files) {
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'node', f.host);
      assert.deepEqual(args,
        [serverPath, '--project', projectRoot, '--config', CFG],
        `${f.host} must not split spaced paths on whitespace`);
    }
  } finally { cleanup(holder); }
});

test('MCP fragments keep a spaced project root as a single argv token (shim mode)', () => {
  const { holder, projectRoot, config } = spacedProject();
  try {
    const out = renderAdapters(config, {
      projectRoot,
      configPath: path.join(projectRoot, '.scopegrain', 'config.json'),
      useScopegrainShim: true,
    });
    for (const f of out.files) {
      const { command, args } = launchOf(f.content);
      assert.equal(command, 'scopegrain', f.host);
      assert.deepEqual(args, ['mcp', '--project', projectRoot, '--config', CFG],
        f.host);
    }
  } finally { cleanup(holder); }
});

test('PATH shim resolver finds a same-package shim under a spaced PATH dir', () => {
  const holder = makeTempDir('spaced429-shim');
  try {
    const prefix = path.join(holder, 'install prefix with spaces');
    writeFile(prefix, 'scopegrain.cmd', '@echo off\n');
    writeFile(prefix, 'scopegrain', '#!/bin/sh\n');
    const serverPath = path.join(
      prefix, 'node_modules', '@negent-mind', 'scopegrain',
      'src', 'mcp', 'server.mjs');
    writeFile(prefix,
      'node_modules/@negent-mind/scopegrain/src/mcp/server.mjs', '// server\n');
    const hit = resolveScopegrainShimOnPath({
      serverPath, env: { PATH: prefix }, platform: process.platform,
    });
    assert.ok(hit && hit.startsWith(prefix),
      `spaced PATH dir must resolve, got ${hit}`);
    assert.equal(resolveScopegrainShimOnPath({
      serverPath: path.join(holder, 'other', 'src', 'mcp', 'server.mjs'),
      env: { PATH: prefix }, platform: process.platform,
    }), null, 'a foreign package must never win the bare token');
  } finally { cleanup(holder); }
});

test('PATH shim resolver matches capitalised node_modules segments on win32', () => {
  const holder = makeTempDir('spaced429-case');
  try {
    // A shim inside the package itself: only the embedded
    // node_modules/@negent-mind/scopegrain root can prove ownership. On
    // win32 the segment comparison must be case-insensitive (the filesystem
    // is), so Node_Modules/@NeGent-Mind/Scopegrain spellings must still match.
    const pkg = path.join(
      holder, 'pre fix', 'Node_Modules', '@NeGent-Mind', 'Scopegrain');
    const shimDir = path.join(pkg, 'bin dir');
    writeFile(pkg, path.join('bin dir', 'scopegrain.cmd'), '@echo off\n');
    writeFile(pkg, path.join('bin dir', 'scopegrain'), '#!/bin/sh\n');
    const serverPath = path.join(pkg, 'src', 'mcp', 'server.mjs');
    const hit = resolveScopegrainShimOnPath({
      serverPath, env: { PATH: shimDir }, platform: 'win32',
    });
    assert.ok(hit,
      'capitalised Node_Modules/@NeGent-Mind/Scopegrain segments must match on win32');
  } finally { cleanup(holder); }
});

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

test('task gate --path handles spaces in the project root and edited path', async () => {
  const { dir } = bootstrappedMiniCtx();
  const spaced = path.join(dir, '..', `${path.basename(dir)} with spaces`);
  fs.renameSync(dir, spaced);
  try {
    const ctx = resolveContext({ project: spaced });
    const task = createTask(ctx, {
      title: 'spaced gate', contract: 'C', authorContext: 'a',
      scope: ['src/my dir'],
    });
    transitionTask(ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    const gate = async (p) => {
      const io = fakeIO();
      const code = await run(
        ['task', 'gate', '--project', spaced, task.id, 'edit', '--path', p],
        io);
      return { code, out: lastJson(io) };
    };
    const inScopeAbs = path.join(spaced, 'src', 'my dir', 'a file.txt');
    let r = await gate(inScopeAbs);
    assert.equal(r.code, 0);
    assert.equal(r.out.decision, 'allow');
    assert.equal(r.out.check.pathCheck.path, 'src/my dir/a file.txt');

    // Hosts also report forward-slash paths on win32.
    r = await gate(inScopeAbs.split(path.sep).join('/'));
    assert.equal(r.code, 0);
    assert.equal(r.out.decision, 'allow');

    r = await gate('src/my dir/a file.txt');
    assert.equal(r.code, 0);
    assert.equal(r.out.decision, 'allow');

    r = await gate(path.join(spaced, 'other dir', 'b.txt'));
    assert.equal(r.code, 2);
    assert.equal(r.out.decision, 'deny');

    // Segment-aware: a sibling sharing the spaced prefix is out of scope.
    r = await gate(path.join(spaced, 'src', 'my dir2', 'x.txt'));
    assert.equal(r.code, 2);
    assert.equal(r.out.decision, 'deny');
  } finally { cleanup(spaced); }
});

test('shell hook wrappers quote spaced paths for cmd and POSIX grammars', () => {
  const holder = makeTempDir('spaced429-shell');
  try {
    const root = path.join(holder, 'VantaDB Proyect', 'my proj');
    fs.mkdirSync(root, { recursive: true });
    const bridge = path.join(root, '.devin', 'scopegrain-gate-bridge.mjs');
    const cmd = bridgeHookCommand(bridge, 'devin', 'win32');
    assert.ok(cmd.includes(`"${bridge}"`),
      `cmd grammar must double-quote the spaced bridge path: ${cmd}`);
    const claudeCmd = claudeGateCommand(root, 'edit', 'win32', holder);
    assert.ok(claudeCmd.includes(`"${root}"`),
      `cmd grammar must double-quote the spaced project root: ${claudeCmd}`);
    const posix = bridgeHookCommand(bridge, 'devin', 'posix');
    assert.ok(posix.includes(`'${bridge}'`),
      `POSIX grammar must single-quote the spaced bridge path: ${posix}`);
  } finally { cleanup(holder); }
});

test('claude cmd wrapper executes through cmd.exe with spaced paths', (t) => {
  if (!IS_WIN) {
    t.skip('cmd.exe grammar only executes on win32');
    return;
  }
  const holder = makeTempDir('spaced429-exec');
  try {
    const installRoot = path.join(holder, 'install with spaces');
    const projectRoot = path.join(holder, 'proj with spaces');
    fs.mkdirSync(path.join(installRoot, 'bin'), { recursive: true });
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.writeFileSync(path.join(installRoot, 'bin', 'scopegrain.mjs'),
      'process.exit(Number(process.env.SCOPEGRAIN_STUB_EXIT || 0));\n');
    const command = claudeGateCommand(
      projectRoot, 'edit', 'win32', installRoot);
    for (const code of [0, 1, 3]) {
      const r = spawnSync(command, {
        shell: true, encoding: 'utf8',
        env: { ...process.env, SCOPEGRAIN_STUB_EXIT: String(code) },
      });
      assert.equal(r.status, code === 0 ? 0 : 2,
        `gate exit ${code} must map through spaced paths: ${r.stderr}`);
    }
  } finally { cleanup(holder); }
});
