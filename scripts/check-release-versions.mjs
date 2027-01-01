#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Release version alignment across the package metadata files.
//
// package.json "version" is the single source of truth (docs/internal/
// versioning.md section 1). This script checks (and, with --write, syncs)
// the mirrors declared there: server.json (version + packages[].version),
// package-lock.json (version + packages[""].version) and viewer/package.json.
// resources/manifest.json is versioned independently and is never touched.
//
// CLI:
//   node scripts/check-release-versions.mjs [--check] [--tag vX.Y.Z] [--root DIR]
//   node scripts/check-release-versions.mjs --write [--root DIR]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function readJson(root, rel) {
  return JSON.parse(fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'));
}

function writeJson(root, rel, data) {
  const abs = path.join(root, ...rel.split('/'));
  fs.writeFileSync(abs, `${JSON.stringify(data, null, 2)}\n`);
}

export function collectVersions(root = DEFAULT_ROOT) {
  const pkg = readJson(root, 'package.json');
  const server = readJson(root, 'server.json');
  const lock = readJson(root, 'package-lock.json');
  const viewer = readJson(root, 'viewer/package.json');
  return {
    packageName: pkg.name,
    packageVersion: pkg.version,
    mcpName: pkg.mcpName,
    serverName: server.name,
    serverVersion: server.version,
    serverPackageIdentifiers: Array.isArray(server.packages)
      ? server.packages.map((entry) => entry?.identifier) : [],
    serverPackageVersions: Array.isArray(server.packages)
      ? server.packages.map((entry) => entry?.version) : [],
    lockName: lock.name,
    lockVersion: lock.version,
    lockRootName: lock.packages?.['']?.name,
    lockRootVersion: lock.packages?.['']?.version,
    viewerVersion: viewer.version,
  };
}

export function checkVersions({ root = DEFAULT_ROOT, tag = null } = {}) {
  const versions = collectVersions(root);
  const problems = [];
  const expect = (actual, expected, label) => {
    if (actual !== expected) {
      problems.push(`${label} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    }
  };
  if (typeof versions.packageVersion !== 'string'
    || !SEMVER_RE.test(versions.packageVersion)) {
    problems.push(`package.json version is not semver: ${JSON.stringify(versions.packageVersion)}`);
  }
  expect(versions.serverVersion, versions.packageVersion,
    'server.json version');
  if (versions.serverPackageVersions.length === 0) {
    problems.push('server.json declares no packages[] entries');
  } else {
    versions.serverPackageVersions.forEach((version, index) => {
      expect(version, versions.packageVersion,
        `server.json packages[${index}].version`);
    });
  }
  const pkgId = versions.packageName;
  if (!versions.serverPackageIdentifiers.includes(pkgId)) {
    problems.push(`server.json packages[].identifier does not include ${JSON.stringify(pkgId)}`);
  }
  expect(versions.serverName, versions.mcpName, 'server.json name vs package.json mcpName');
  expect(versions.lockName, versions.packageName, 'package-lock.json name');
  expect(versions.lockVersion, versions.packageVersion, 'package-lock.json version');
  expect(versions.lockRootVersion, versions.packageVersion,
    'package-lock.json packages[""].version');
  expect(versions.viewerVersion, versions.packageVersion, 'viewer/package.json version');
  if (tag !== null) {
    const expected = String(tag).replace(/^v/, '');
    if (expected !== versions.packageVersion) {
      problems.push(`tag ${JSON.stringify(tag)} does not match package.json ${versions.packageVersion}`);
    }
  }
  return { ok: problems.length === 0, problems, versions };
}

// Sync mirrors from package.json without touching package.json itself.
export function syncVersions({ root = DEFAULT_ROOT } = {}) {
  const pkg = readJson(root, 'package.json');
  const version = pkg.version;
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    throw new Error(`package.json version is not semver: ${JSON.stringify(version)}`);
  }
  const changed = [];

  const serverRel = 'server.json';
  const server = readJson(root, serverRel);
  const serverBefore = JSON.stringify(server);
  server.version = version;
  for (const entry of server.packages ?? []) {
    if (entry && typeof entry === 'object') entry.version = version;
  }
  if (JSON.stringify(server) !== serverBefore) {
    writeJson(root, serverRel, server);
    changed.push(serverRel);
  }

  const lockRel = 'package-lock.json';
  const lock = readJson(root, lockRel);
  const lockBefore = JSON.stringify(lock);
  lock.version = version;
  if (lock.packages && typeof lock.packages === 'object') {
    if (!lock.packages[''] || typeof lock.packages[''] !== 'object') {
      lock.packages[''] = {};
    }
    lock.packages[''].version = version;
  }
  if (JSON.stringify(lock) !== lockBefore) {
    writeJson(root, lockRel, lock);
    changed.push(lockRel);
  }

  const viewerRel = 'viewer/package.json';
  const viewer = readJson(root, viewerRel);
  const viewerBefore = JSON.stringify(viewer);
  viewer.version = version;
  if (JSON.stringify(viewer) !== viewerBefore) {
    writeJson(root, viewerRel, viewer);
    changed.push(viewerRel);
  }
  return { ok: true, version, changed };
}

export function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, write: false, tag: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--check') { args.write = false; continue; }
    if (flag === '--write') { args.write = true; continue; }
    if (flag === '--help' || flag === '-h') { args.help = true; continue; }
    if (flag === '--root' || flag === '--tag') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
      }
      if (flag === '--root') args.root = path.resolve(value);
      else args.tag = value;
      i += 1;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

function usage() {
  return [
    'usage: node scripts/check-release-versions.mjs [--check] [--tag vX.Y.Z] [--root DIR]',
    '       node scripts/check-release-versions.mjs --write [--root DIR]',
  ].join('\n');
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}\n`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (args.write) {
    try {
      const result = syncVersions({ root: args.root });
      process.stdout.write(result.changed.length === 0
        ? `release versions already aligned at ${result.version}\n`
        : `release versions synced to ${result.version}: ${result.changed.join(', ')}\n`);
    } catch (error) {
      process.stderr.write(`version sync failed: ${error.message}\n`);
      process.exit(1);
    }
    return;
  }
  let result;
  try {
    result = checkVersions({ root: args.root, tag: args.tag });
  } catch (error) {
    process.stderr.write(`version check failed: ${error.message}\n`);
    process.exit(1);
  }
  if (!result.ok) {
    process.stderr.write('release version mismatches:\n'
      + result.problems.map((problem) => `- ${problem}`).join('\n') + '\n');
    process.exit(1);
  }
  const tagNote = args.tag ? ` (tag ${args.tag})` : '';
  process.stdout.write(`release versions aligned at ${result.versions.packageVersion}${tagNote}\n`);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
