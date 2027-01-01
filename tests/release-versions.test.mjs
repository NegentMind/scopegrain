// SPDX-License-Identifier: Apache-2.0
// Deterministic tests for release version alignment (package.json as the
// single source; server.json, package-lock.json and viewer/package.json synced).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkVersions, collectVersions, syncVersions,
} from '../scripts/check-release-versions.mjs';
import { cleanup, makeTempDir, readJson, writeJson } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeFixture(version = '1.2.3') {
  const dir = makeTempDir('release-versions');
  writeJson(dir, 'package.json', {
    name: '@negent-mind/scopegrain',
    version,
    mcpName: 'io.github.negentmind/scopegrain',
  });
  writeJson(dir, 'server.json', {
    name: 'io.github.negentmind/scopegrain',
    version,
    packages: [{ registryType: 'npm', identifier: '@negent-mind/scopegrain', version }],
  });
  writeJson(dir, 'package-lock.json', {
    name: '@negent-mind/scopegrain',
    version,
    lockfileVersion: 3,
    packages: {
      '': { name: '@negent-mind/scopegrain', version },
    },
  });
  writeJson(dir, 'viewer/package.json', {
    name: 'scopegrain-viewer',
    version,
    private: true,
  });
  return dir;
}

test('current repository package/server/lock/viewer versions are aligned', () => {
  const result = checkVersions({ root: ROOT });
  assert.equal(result.ok, true, result.problems.join('; '));
  const versions = collectVersions(ROOT);
  assert.equal(versions.packageVersion, versions.serverVersion);
  assert.ok(versions.serverPackageVersions.every((v) => v === versions.packageVersion));
  assert.equal(versions.lockRootVersion, versions.packageVersion);
  assert.equal(versions.viewerVersion, versions.packageVersion);
  assert.equal(versions.serverName, versions.mcpName);
});

test('tag check requires package version equality', () => {
  const dir = makeFixture('1.2.3');
  try {
    assert.equal(checkVersions({ root: dir }).ok, true);
    assert.equal(checkVersions({ root: dir, tag: 'v1.2.3' }).ok, true);
    const bad = checkVersions({ root: dir, tag: 'v1.2.4' });
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.some((p) => p.includes('does not match package.json')));
  } finally { cleanup(dir); }
});

test('mismatches are reported per metadata file', () => {
  const dir = makeFixture('1.2.3');
  try {
    writeJson(dir, 'server.json', {
      name: 'io.github.negentmind/scopegrain',
      version: '1.2.2',
      packages: [{ registryType: 'npm', identifier: '@negent-mind/scopegrain', version: '1.2.2' }],
    });
    const lock = readJson(dir, 'package-lock.json');
    lock.version = '1.2.2';
    lock.packages[''].version = '1.2.2';
    writeJson(dir, 'package-lock.json', lock);
    writeJson(dir, 'viewer/package.json', { name: 'scopegrain-viewer', version: '1.2.1' });
    const result = checkVersions({ root: dir });
    assert.equal(result.ok, false);
    const text = result.problems.join('\n');
    assert.match(text, /server\.json version/);
    assert.match(text, /server\.json packages\[0\]\.version/);
    assert.match(text, /package-lock\.json version/);
    assert.match(text, /package-lock\.json packages\[""\]\.version/);
    assert.match(text, /viewer\/package\.json version/);
  } finally { cleanup(dir); }
});

test('server name, mcpName and package identifier are correlated', () => {
  const dir = makeFixture('1.2.3');
  try {
    writeJson(dir, 'server.json', {
      name: 'io.github.other/wrong',
      version: '1.2.3',
      packages: [{ registryType: 'npm', identifier: '@other/pkg', version: '1.2.3' }],
    });
    const result = checkVersions({ root: dir });
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('server.json name')));
    assert.ok(result.problems.some((p) => p.includes('identifier')));
    assert.ok(result.problems.some((p) => p.includes('no packages') === false));
  } finally { cleanup(dir); }
});

test('syncVersions updates mirrors and never touches package.json', () => {
  const dir = makeFixture('2.0.0');
  try {
    const pkgBefore = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
    writeJson(dir, 'server.json', {
      name: 'io.github.negentmind/scopegrain',
      version: '1.9.0',
      packages: [{ registryType: 'npm', identifier: '@negent-mind/scopegrain', version: '1.9.0' }],
    });
    const lock = readJson(dir, 'package-lock.json');
    lock.version = '1.9.0';
    lock.packages[''].version = '1.9.0';
    writeJson(dir, 'package-lock.json', lock);
    writeJson(dir, 'viewer/package.json', { name: 'scopegrain-viewer', version: '1.0.0' });
    assert.equal(checkVersions({ root: dir }).ok, false);

    const sync = syncVersions({ root: dir });
    assert.equal(sync.version, '2.0.0');
    assert.deepEqual(sync.changed, ['server.json', 'package-lock.json', 'viewer/package.json']);
    assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), pkgBefore);
    assert.equal(checkVersions({ root: dir }).ok, true);
    assert.deepEqual(syncVersions({ root: dir }).changed, []);
  } finally { cleanup(dir); }
});

test('CLI check, tag and write modes behave deterministically', () => {
  const dir = makeFixture('1.2.3');
  try {
    const script = path.join(ROOT, 'scripts', 'check-release-versions.mjs');
    const ok = spawnSync(process.execPath, [script, '--root', dir, '--check'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /aligned at 1\.2\.3/);
    const badTag = spawnSync(process.execPath,
      [script, '--root', dir, '--check', '--tag', 'v9.9.9'], { encoding: 'utf8' });
    assert.equal(badTag.status, 1);
    assert.match(badTag.stderr, /does not match package\.json/);
    writeJson(dir, 'viewer/package.json', { name: 'scopegrain-viewer', version: '0.0.1' });
    const bad = spawnSync(process.execPath, [script, '--root', dir, '--check'], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    const written = spawnSync(process.execPath, [script, '--root', dir, '--write'], { encoding: 'utf8' });
    assert.equal(written.status, 0, written.stderr);
    assert.match(written.stdout, /synced to 1\.2\.3/);
    const after = spawnSync(process.execPath, [script, '--root', dir, '--check', '--tag', 'v1.2.3'],
      { encoding: 'utf8' });
    assert.equal(after.status, 0, after.stderr);
  } finally { cleanup(dir); }
});
