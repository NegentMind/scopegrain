// SPDX-License-Identifier: Apache-2.0
// Diagnostics for a broken live Scopegrain checkout behind the native gate
// bridge: module-load failures must name the failing module safely, the
// generated bridge/host must surface that detail without opening the gate,
// and ordinary allow/deny decisions must stay unchanged.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import { renderGateArtifacts } from '../src/hosts/gate-proposal.mjs';
import { createTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import { setActiveTask } from '../src/core/active.mjs';
import {
  DEFAULT_ANSWERS, cleanup, makeTempDir, writeFile,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const SAFE_MSG = /module load failed: src\/core\/transition\.mjs \(SyntaxError: /;

function makeInstallCopy() {
  const root = makeTempDir('broken-install');
  for (const rel of ['bin', 'src', 'templates', 'policy']) {
    fs.cpSync(path.join(REPO_ROOT, rel), path.join(root, rel),
      { recursive: true });
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'),
    path.join(root, 'package.json'));
  return root;
}

function corruptTransition(root) {
  fs.appendFileSync(path.join(root, 'src', 'core', 'transition.mjs'),
    '\nexport const __sgBroken = 1;\nexport const __sgBroken = 2;\n');
}

function spawnCli(root, args, options = {}) {
  return spawnSync(process.execPath, [path.join(root, 'bin', 'scopegrain.mjs'),
    ...args], {
    encoding: 'utf8',
    env: { ...process.env, SCOPEGRAIN_TASK: '', ...options.env },
    ...options,
  });
}

function renderBrokenArtifacts(dir, installRoot) {
  const rendered = renderGateArtifacts({
    configRel: '.scopegrain/config.json',
    projectRoot: dir,
    installRoot,
    hosts: ['devin', 'opencode', 'antigravity'],
  });
  const content = (suffix) => {
    const file = rendered.files.find((f) => f.rel.endsWith(suffix));
    assert.ok(file, `rendered file ${suffix}`);
    return file.content;
  };
  writeFile(dir, '.devin/scopegrain-gate-bridge.mjs',
    content('native/devin/gate-bridge.mjs'));
  writeFile(dir, '.agents/scopegrain-gate-bridge.mjs',
    content('native/antigravity/gate-bridge.mjs'));
  writeFile(dir, '.opencode/scopegrain-gate-bridge.mjs',
    content('native/opencode/gate-bridge.mjs'));
  writeFile(dir, '.opencode/plugins/scopegrain-gate.js',
    content('native/opencode/.opencode/plugins/scopegrain-gate.js'));
}

test('CLI module-load and bootstrap failures return safe actionable diagnostics', () => {
  const install = makeInstallCopy();
  const fixture = bootstrappedMiniCtx({ ...DEFAULT_ANSWERS, hosts: ['devin'] });
  try {
    corruptTransition(install);
    const result = spawnCli(install, [
      'task', 'gate', '--project', fixture.dir,
      '--config', '.scopegrain/config.json', '-', 'edit',
    ]);
    assert.equal(result.status, 1, result.stderr);
    const payload = JSON.parse(result.stderr);
    assert.equal(payload.error.code, 'INTERNAL');
    assert.equal(payload.error.retryable, false);
    assert.equal(payload.error.detail, undefined);
    assert.match(payload.error.message, SAFE_MSG);
    assert.match(payload.error.message, /SyntaxError/);
    assert.match(payload.error.message, /Scopegrain CLI could not load/);
    assert.match(payload.error.message, /scopegrain doctor/);
    assert.match(payload.error.message, /restart the host/);
    assert.ok(!payload.error.message.includes(install),
      'absolute installation path must not leak into the envelope');
    assert.ok(!payload.error.message.includes(REPO_ROOT));
    assert.ok(!payload.error.message.includes('\n'));
    assert.ok(!/\bat\s+/.test(payload.error.message), 'no stack frames');

    // Bootstrap import failure (src/cli.mjs itself unparseable) follows the
    // same envelope from bin/scopegrain.mjs instead of a raw Node stack.
    fs.copyFileSync(
      path.join(REPO_ROOT, 'src', 'core', 'transition.mjs'),
      path.join(install, 'src', 'core', 'transition.mjs'));
    fs.appendFileSync(path.join(install, 'src', 'cli.mjs'),
      '\nexport const __sgBrokenBootstrap = 1;\n'
      + 'export const __sgBrokenBootstrap = 2;\n');
    const bootstrap = spawnCli(install, ['--version']);
    assert.equal(bootstrap.status, 1, bootstrap.stderr);
    const bootPayload = JSON.parse(bootstrap.stderr);
    assert.equal(bootPayload.error.code, 'INTERNAL');
    assert.match(bootPayload.error.message,
      /module load failed: src\/cli\.mjs \(SyntaxError: /);
    assert.match(bootPayload.error.message, /scopegrain doctor/);
    assert.ok(!bootPayload.error.message.includes(install));
    assert.ok(!/\bat\s+/.test(bootPayload.error.message));
  } finally {
    cleanup(fixture.dir);
    cleanup(install);
  }
});

test('broken CLI detail reaches bridge hosts and OpenCode fail-closed', async () => {
  const install = makeInstallCopy();
  const fixture = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['devin', 'opencode', 'antigravity'],
  });
  try {
    corruptTransition(install);
    const task = createTask(fixture.ctx, {
      title: 'broken gate', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    transitionTask(fixture.ctx, { id: task.id, to: 'ACT', expectedRevision: 0 });
    setActiveTask(fixture.ctx, task.id);
    renderBrokenArtifacts(fixture.dir, install);
    const editPayload = JSON.stringify({
      action: 'write', tool: 'write',
      resources: [path.join(fixture.dir, 'src', 'a.txt')],
    });
    const runBridge = (rel, host) => spawnSync(
      process.execPath, [path.join(fixture.dir, ...rel.split('/')), host, 'edit'],
      {
        encoding: 'utf8',
        env: { ...process.env, SCOPEGRAIN_TASK: '' },
        input: editPayload,
      });

    for (const [rel, host, expected] of [
      ['.devin/scopegrain-gate-bridge.mjs', 'devin', 'block'],
      ['.agents/scopegrain-gate-bridge.mjs', 'antigravity', 'deny'],
      ['.opencode/scopegrain-gate-bridge.mjs', 'opencode', 'deny'],
    ]) {
      const r = runBridge(rel, host);
      assert.equal(r.status, 0, `${host}: ${r.stderr}`);
      const out = JSON.parse(r.stdout);
      assert.equal(out.decision, expected, host);
      assert.match(out.reason, /scopegrain gate: gate exited 1: INTERNAL: module load failed: src\/core\/transition\.mjs/,
        host);
      assert.match(out.reason, /SyntaxError/, host);
      assert.match(out.reason, /scopegrain doctor/, host);
      assert.ok(!out.reason.includes(install), `${host} leaked abs path`);
      assert.ok(!out.reason.includes('decision=deny'),
        `${host} must be distinguishable from a normal denial`);
    }

    const pluginPath = path.join(
      fixture.dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?broken=diag`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    const event = {
      action: 'write', tool: 'write', effect: 'allow',
      resources: [path.join(fixture.dir, 'src', 'a.txt')],
    };
    await evaluate(event);
    assert.equal(event.effect, 'deny');
    assert.match(event.message,
      /scopegrain gate: gate exited 1: INTERNAL: module load failed: src\/core\/transition\.mjs/);
    assert.match(event.message, /SyntaxError/);
    assert.match(event.message, /scopegrain doctor/);
    assert.ok(!event.message.includes(install));
  } finally {
    cleanup(fixture.dir);
    cleanup(install);
  }
});

test('normal denials keep their existing decision and reason shape', async () => {
  const fixture = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['devin', 'opencode'],
  });
  try {
    const planned = createTask(fixture.ctx, {
      title: 'normal deny', contract: 'C', authorContext: 'a', scope: ['src'],
    });
    setActiveTask(fixture.ctx, planned.id);
    applyActivation(fixture.ctx, { host: 'devin' });
    applyActivation(fixture.ctx, { host: 'opencode' });
    const bridge = path.join(
      fixture.dir, '.devin', 'scopegrain-gate-bridge.mjs');
    const r = spawnSync(
      process.execPath, [bridge, 'devin', 'edit'],
      {
        encoding: 'utf8',
        env: { ...process.env, SCOPEGRAIN_TASK: '' },
        input: JSON.stringify({ tool_input: {
          file_path: path.join(fixture.dir, 'src', 'a.txt'),
        } }),
      });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /decision=deny/);
    assert.ok(!/gate exited|module load failed/.test(out.reason));

    const pluginPath = path.join(
      fixture.dir, '.opencode', 'plugins', 'scopegrain-gate.js');
    const plugin = (await import(
      `${pathToFileURL(pluginPath).href}?healthy=diag`)).default;
    let evaluate;
    await plugin.setup({
      permission: { hook: async (name, fn) => { evaluate = fn; } },
    });
    const event = {
      action: 'write', tool: 'write', effect: 'allow',
      resources: [path.join(fixture.dir, 'src', 'a.txt')],
    };
    await evaluate(event);
    assert.equal(event.effect, 'deny');
    assert.match(event.message, /decision=deny/);
    assert.ok(!/gate exited|module load failed/.test(event.message));
  } finally {
    cleanup(fixture.dir);
  }
});

test('bridge sanitizes and bounds unstructured CLI crash output', () => {
  const install = makeTempDir('bridge-stub-install');
  const project = makeTempDir('bridge-stub-project');
  try {
    fs.cpSync(path.join(REPO_ROOT, 'templates'),
      path.join(install, 'templates'), { recursive: true });
    const crash = 'Error: boom token=supersecret '
      + 'C:\\Users\\Private\\file.mjs\n'
      + '    at stackFrame (C:\\Users\\Private\\file.mjs:1:1)\n';
    writeFile(install, 'bin/scopegrain.mjs',
      `process.stderr.write(${JSON.stringify(crash)} + 'X'.repeat(4000));\n`
      + 'process.exit(1);\n');
    const rendered = renderGateArtifacts({
      configRel: '.scopegrain/config.json',
      projectRoot: project,
      installRoot: install,
      hosts: ['devin'],
    });
    const bridge = rendered.files.find(
      (f) => f.rel.endsWith('native/devin/gate-bridge.mjs')).content;
    const bridgePath = writeFile(project, 'bridge.mjs', bridge);
    const r = spawnSync(process.execPath, [bridgePath, 'devin', 'edit'], {
      encoding: 'utf8',
      env: { ...process.env, SCOPEGRAIN_TASK: '' },
      input: '',
    });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.decision, 'block');
    assert.match(out.reason, /gate exited 1: Error: boom token=<redacted>/);
    assert.match(out.reason, /file\.mjs/);
    assert.ok(!out.reason.includes('C:\\'), out.reason);
    assert.ok(!out.reason.includes('stackFrame'), out.reason);
    assert.ok(out.reason.length <= 520,
      `reason must stay bounded, got ${out.reason.length}`);
  } finally {
    cleanup(project);
    cleanup(install);
  }
});
