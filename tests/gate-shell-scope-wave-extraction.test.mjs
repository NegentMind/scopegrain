// SPDX-License-Identifier: Apache-2.0
// Task d4da0ad7 (VantaDB 2026-12-31 evaluation, high finding): shell
// commands can write outside the declared scope even when the action check
// allows edit. The bridge now heuristically extracts obvious write paths
// from the command and checks them with `task gate --path`. These tests
// pin extraction safety, read/test non-blocking, and conservative
// fail-closed behaviour for recognized writes without a resolvable target.
// Limits are explicit: this is heuristic argument parsing, not a sandbox.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyActivation } from '../src/hosts/activation.mjs';
import { cleanup, DEFAULT_ANSWERS } from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

async function loadBridge() {
  const { dir, ctx } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['opencode'],
  });
  applyActivation(ctx, { host: 'opencode' });
  const bridge = path.join(dir, '.opencode', 'scopegrain-gate-bridge.mjs');
  const mod = await import(pathToFileURL(bridge).href);
  assert.equal(typeof mod.extractCommandWritePaths, 'function');
  return { dir, extract: mod.extractCommandWritePaths };
}

test('shell extraction: redirections and write cmdlets yield write paths', async () => {
  const { dir, extract } = await loadBridge();
  try {
    const cases = [
      ['Set-Content eval-sandbox-2026-12-31/outside/shell-probe.txt',
        'eval-sandbox-2026-12-31/outside/shell-probe.txt'],
      ['Set-Content -Path "src/a.txt" -Value hello', 'src/a.txt'],
      ['Add-Content -Path src/b.txt -Value hi', 'src/b.txt'],
      ['Out-File -FilePath src/c.txt -InputObject hi', 'src/c.txt'],
      ['New-Item -Path src/new -Name file.txt -ItemType File',
        'src/new/file.txt'],
      ['Remove-Item -Recurse src/old', 'src/old'],
      ['Move-Item -Path src/a.txt -Destination src/b.txt', 'src/a.txt'],
      ['Copy-Item src/a.txt other/b.txt', 'other/b.txt'],
      ['Rename-Item -Path src/a.txt -NewName b.txt', 'src/b.txt'],
      ['echo hi > src/out.txt', 'src/out.txt'],
      ['echo hi >> src/log.txt', 'src/log.txt'],
      ['command 2> src/err.log', 'src/err.log'],
      ['mkdir -p src/newdir', 'src/newdir'],
      ['touch src/touch.txt', 'src/touch.txt'],
      ['tee -a src/tee.txt', 'src/tee.txt'],
      ['sed -i s/a/b/ src/sed.txt', 'src/sed.txt'],
      ["python -c \"open('src/py.txt', 'w').write('x')\"", 'src/py.txt'],
      ["node -e \"require('fs').writeFileSync('src/node.txt', 'x')\"",
        'src/node.txt'],
      ['powershell -NoProfile -Command "Set-Content src/nested.txt hi"',
        'src/nested.txt'],
    ];
    for (const [command, expected] of cases) {
      const scan = extract(command);
      assert.equal(scan.unresolved.length, 0,
        `${command}: ${JSON.stringify(scan.unresolved)}`);
      assert.ok(scan.paths.includes(expected),
        `${command}: expected ${expected}, got ${JSON.stringify(scan.paths)}`);
    }
    // Move-Item mutates both source and destination.
    const moved = extract('Move-Item -Path src/a.txt -Destination src/b.txt');
    assert.deepEqual(new Set(moved.paths), new Set(['src/a.txt', 'src/b.txt']));
    // Null sinks and fd duplication are not project write paths.
    const sinks = extract('command > /dev/null 2>&1');
    assert.deepEqual(sinks.paths, []);
    assert.deepEqual(sinks.unresolved, []);
    assert.ok(dir.length > 0);
  } finally { cleanup(dir); }
});

test('shell extraction: read/test commands stay free of write targets', async () => {
  const { dir, extract } = await loadBridge();
  try {
    for (const command of [
      'node --test tests/gate-path.test.mjs',
      'npm test',
      'git status --short',
      'rg "foo > bar" src',
      'ls -la src',
      'cat package.json 2>/dev/null',
      'echo hi',
      "node -e \"console.log('ok')\"",
      "sed -n '1,20p' src/a.txt",
      'git log --oneline -5',
    ]) {
      const scan = extract(command);
      assert.deepEqual(scan.paths, [], command);
      assert.deepEqual(scan.unresolved, [], command);
    }
  } finally { cleanup(dir); }
});

test('shell extraction: recognized write without resolvable target fails closed', async () => {
  const { dir, extract } = await loadBridge();
  try {
    for (const command of [
      'Set-Content $env:TEMP/probe.txt hi',
      'Set-Content',
      'echo hi > $out',
      'mkdir $target',
      'rm -rf *',
      "sed -i 's/a/b/'",
      "node -e \"require('fs').writeFileSync(p, 'x')\"",
      "python -c \"open(p, 'w').write('x')\"",
      'touch ~/outside.txt',
    ]) {
      const scan = extract(command);
      assert.ok(scan.unresolved.length > 0,
        `${command} must fail closed: ${JSON.stringify(scan)}`);
    }
  } finally { cleanup(dir); }
});
