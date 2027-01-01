// SPDX-License-Identifier: Apache-2.0
// Deterministic tests for the offline npm packaging preflight.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PREFLIGHT_CHECKLIST, runPreflight,
} from '../scripts/package-preflight.mjs';
import { cleanup, makeTempDir, readJson, writeJson, writeFile } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makePackageFixture(version = '1.2.3') {
  const dir = makeTempDir('package-preflight');
  writeJson(dir, 'package.json', {
    name: '@negent-mind/scopegrain',
    version,
    type: 'module',
    mcpName: 'io.github.negentmind/scopegrain',
    bin: { scopegrain: 'bin/scopegrain.mjs' },
    engines: { node: '>=22' },
    repository: { type: 'git', url: 'git+https://github.com/NegentMind/scopegrain.git' },
    scripts: { 'build:viewer': 'npm --prefix viewer run build', prepack: 'npm run build:viewer' },
    files: [
      'bin', 'src', 'resources', 'policy', 'templates', 'schemas', 'server.json',
      'docs/*.md', 'docs/en/*.md', 'viewer/dist', 'CHANGELOG.md', 'AUTHORS', 'NOTICE',
    ],
  });
  writeJson(dir, 'server.json', {
    name: 'io.github.negentmind/scopegrain',
    version,
    repository: { url: 'https://github.com/NegentMind/scopegrain', source: 'github' },
    packages: [{
      registryType: 'npm', identifier: '@negent-mind/scopegrain', version,
      transport: { type: 'stdio' }, runtimeArguments: ['mcp'],
    }],
  });
  writeJson(dir, 'package-lock.json', {
    name: '@negent-mind/scopegrain', version, lockfileVersion: 3,
    packages: { '': { name: '@negent-mind/scopegrain', version } },
  });
  writeJson(dir, 'viewer/package.json', { name: 'scopegrain-viewer', version, private: true });
  writeJson(dir, 'viewer/package-lock.json', { name: 'scopegrain-viewer', lockfileVersion: 3, packages: {} });
  writeFile(dir, 'bin/scopegrain.mjs', '#!/usr/bin/env node\nconsole.log("ok");\n');
  writeFile(dir, 'policy/workflow.json', '{}\n');
  writeFile(dir, 'schemas/a.json', '{}\n');
  writeFile(dir, 'templates/a.md', '# t\n');
  writeFile(dir, 'resources/manifest.json', '{"version":"0.2.6","entries":[]}\n');
  writeFile(dir, 'docs/index.md', '# Inicio\n');
  writeFile(dir, 'docs/en/index.md', '# Index\n');
  writeFile(dir, 'CHANGELOG.md', '# Changelog\n');
  writeFile(dir, 'AUTHORS', 'A\n');
  writeFile(dir, 'NOTICE', 'N\n');
  writeFile(dir, 'LICENSE', 'L\n');
  return dir;
}

test('current repository passes the offline packaging preflight', () => {
  const result = runPreflight({ root: ROOT });
  assert.equal(result.ok, true, result.problems.join('; '));
  assert.ok(result.checks.length >= 8);
  assert.ok(result.checks.every((check) => check.ok));
  assert.ok(PREFLIGHT_CHECKLIST.some((line) => line.includes('npm pack --dry-run')));
});

test('fixture preflight passes and reports mutations individually', () => {
  const dir = makePackageFixture();
  try {
    const baseline = runPreflight({ root: dir });
    assert.equal(baseline.ok, true, baseline.problems.join('; '));
    assert.equal(baseline.checks.find((c) => c.name === 'version alignment').ok, true);

    const pkg = readJson(dir, 'package.json');
    pkg.files = pkg.files.filter((entry) => entry !== 'server.json');
    writeJson(dir, 'package.json', pkg);
    const missingFile = runPreflight({ root: dir });
    assert.equal(missingFile.ok, false);
    assert.ok(missingFile.problems.some((p) => p.includes('files[] lacks server.json')));

    pkg.files.push('server.json', 'provenance');
    writeJson(dir, 'package.json', pkg);
    const leaked = runPreflight({ root: dir });
    assert.ok(leaked.problems.some((p) => p.includes('excluded path provenance')));

    pkg.files = pkg.files.filter((entry) => entry !== 'provenance');
    writeJson(dir, 'package.json', pkg);
    writeFile(dir, 'bin/scopegrain.mjs', '#!/usr/bin/env sh\n');
    const shebang = runPreflight({ root: dir });
    assert.equal(shebang.ok, false);
    assert.ok(shebang.problems.some((p) => p.includes('bin entry or shebang')));

    writeFile(dir, 'bin/scopegrain.mjs', '#!/usr/bin/env node\n');
    const viewer = readJson(dir, 'viewer/package.json');
    viewer.version = '0.0.1';
    writeJson(dir, 'viewer/package.json', viewer);
    const versionMismatch = runPreflight({ root: dir });
    assert.equal(versionMismatch.ok, false);
    assert.ok(versionMismatch.problems.some((p) => p.includes('version alignment')));
  } finally { cleanup(dir); }
});

test('server.json shape and engines checks fail closed', () => {
  const dir = makePackageFixture();
  try {
    const pkg = readJson(dir, 'package.json');
    pkg.engines = { node: '>=18' };
    writeJson(dir, 'package.json', pkg);
    const server = readJson(dir, 'server.json');
    server.packages[0].transport = { type: 'http' };
    writeJson(dir, 'server.json', server);
    const result = runPreflight({ root: dir });
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('engines.node')));
    assert.ok(result.problems.some((p) => p.includes('server.json registry metadata')));
  } finally { cleanup(dir); }
});

test('package preflight CLI exits 0 on the repo and is referenced by workflows', () => {
  const script = path.join(ROOT, 'scripts', 'package-preflight.mjs');
  const ok = spawnSync(process.execPath, [script, '--json'], { encoding: 'utf8', cwd: ROOT });
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.ok, true);
  const verify = fs.readFileSync(path.join(ROOT, '.github/workflows/verify.yml'), 'utf8');
  const release = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');
  assert.match(verify, /node scripts\/package-preflight\.mjs/);
  assert.match(release, /node scripts\/package-preflight\.mjs/);
  assert.match(verify, /node scripts\/check-release-versions\.mjs --check/);
  assert.match(release, /node scripts\/check-release-versions\.mjs --check --tag/);
});
