#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Local, offline packaging preflight for the npm tarball.
//
// It does not publish and needs no network: it asserts the package metadata
// (version alignment, files[], bin shebang, server.json shape) and the
// presence of the source paths the tarball contract depends on. The heavier
// gates stay where they are: `npm pack --dry-run` builds the viewer and
// tests/verify-tarball.mjs asserts the real tarball listing.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVersions } from './check-release-versions.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REQUIRED_FILE_PATTERNS = Object.freeze([
  'bin', 'src', 'resources', 'policy', 'templates', 'schemas', 'server.json',
  'docs/*.md', 'docs/en/*.md', 'viewer/dist', 'CHANGELOG.md', 'AUTHORS',
  'NOTICE',
]);

const FORBIDDEN_FILE_PREFIXES = Object.freeze([
  'provenance', 'legacy', 'tests', 'viewer/src', '.github', '.scopegrain',
  'node_modules', 'docs/assets',
]);

const REQUIRED_SOURCES = Object.freeze([
  'bin/scopegrain.mjs', 'server.json', 'package-lock.json',
  'policy/workflow.json', 'schemas', 'templates', 'resources/manifest.json',
  'docs/index.md', 'docs/en/index.md', 'viewer/package.json',
  'viewer/package-lock.json', 'CHANGELOG.md', 'AUTHORS', 'NOTICE', 'LICENSE',
]);

export const PREFLIGHT_CHECKLIST = Object.freeze([
  'node scripts/check-release-versions.mjs --check',
  'node scripts/package-preflight.mjs',
  'npm run build:viewer',
  'npm pack --dry-run',
  'npm pack --ignore-scripts --pack-destination <tmpdir> && tar -tzf <tgz> && node scripts/verify-tarball.mjs --list <list.txt>',
]);

function readText(root, rel) {
  return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
}

function readJson(root, rel) {
  return JSON.parse(readText(root, rel));
}

function exists(root, rel) {
  return fs.existsSync(path.join(root, ...rel.split('/')));
}

export function runPreflight({ root = DEFAULT_ROOT } = {}) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok, detail });
  const problems = [];
  const fail = (message) => problems.push(message);

  let pkg = null;
  let server = null;
  try {
    pkg = readJson(root, 'package.json');
    server = readJson(root, 'server.json');
  } catch (error) {
    add('metadata readable', false, error.message);
    fail(`cannot read package metadata: ${error.message}`);
  }

  if (pkg && server) {
    add('metadata readable', true);

    const alignment = checkVersions({ root });
    add('version alignment', alignment.ok,
      alignment.ok ? `package/server/lock/viewer at ${alignment.versions.packageVersion}`
        : alignment.problems.join('; '));
    for (const problem of alignment.problems) fail(`version alignment: ${problem}`);

    const binOk = pkg.bin && typeof pkg.bin === 'object'
      && pkg.bin.scopegrain === 'bin/scopegrain.mjs'
      && exists(root, 'bin/scopegrain.mjs');
    let shebangOk = false;
    if (binOk) {
      const firstLine = readText(root, 'bin/scopegrain.mjs').split(/\r?\n/)[0];
      shebangOk = firstLine.startsWith('#!/usr/bin/env node');
    }
    add('bin entry and shebang', binOk && shebangOk,
      binOk ? (shebangOk ? 'bin/scopegrain.mjs' : 'bin/scopegrain.mjs lacks node shebang')
        : 'package.json bin.scopegrain must point at bin/scopegrain.mjs');
    if (!(binOk && shebangOk)) fail('bin entry or shebang is invalid');

    const files = Array.isArray(pkg.files) ? pkg.files : [];
    const missingPatterns = REQUIRED_FILE_PATTERNS.filter((pattern) => !files.includes(pattern));
    add('files[] covers tarball contract', missingPatterns.length === 0,
      missingPatterns.length === 0 ? `${files.length} patterns`
        : `missing: ${missingPatterns.join(', ')}`);
    for (const pattern of missingPatterns) fail(`package.json files[] lacks ${pattern}`);

    const leakedPatterns = files.filter((pattern) => FORBIDDEN_FILE_PREFIXES.some(
      (prefix) => pattern === prefix || pattern.startsWith(`${prefix}/`)));
    add('files[] excludes non-shipped paths', leakedPatterns.length === 0,
      leakedPatterns.length === 0 ? 'no excluded path in files[]'
        : `unexpected: ${leakedPatterns.join(', ')}`);
    for (const pattern of leakedPatterns) fail(`package.json files[] includes excluded path ${pattern}`);

    const missingSources = REQUIRED_SOURCES.filter((rel) => !exists(root, rel));
    add('required source paths present', missingSources.length === 0,
      missingSources.length === 0 ? `${REQUIRED_SOURCES.length} paths`
        : `missing: ${missingSources.join(', ')}`);
    for (const rel of missingSources) fail(`missing required path: ${rel}`);

    const enginesOk = typeof pkg.engines?.node === 'string' && pkg.engines.node.includes('>=22');
    add('engines.node >=22', enginesOk, pkg.engines?.node ?? 'missing');
    if (!enginesOk) fail('package.json engines.node must declare >=22');

    const scriptsOk = typeof pkg.scripts?.['build:viewer'] === 'string'
      && typeof pkg.scripts?.prepack === 'string'
      && pkg.scripts.prepack.includes('build:viewer');
    add('prepack builds the viewer', scriptsOk, pkg.scripts?.prepack ?? 'missing');
    if (!scriptsOk) fail('package.json prepack must run build:viewer');

    const serverOk = server.name === pkg.mcpName
      && server.version === pkg.version
      && Array.isArray(server.packages) && server.packages.length > 0
      && server.packages.every((entry) => entry.identifier === pkg.name
        && entry.version === pkg.version
        && entry.registryType === 'npm'
        && entry.transport?.type === 'stdio');
    add('server.json registry shape', serverOk,
      serverOk ? `${server.name} ${server.version}` : 'server.json name/version/package mismatch');
    if (!serverOk) fail('server.json registry metadata is inconsistent');

    const repoOk = typeof pkg.repository?.url === 'string'
      && pkg.repository.url.includes('NegentMind/scopegrain')
      && typeof server.repository?.url === 'string'
      && server.repository.url.includes('NegentMind/scopegrain');
    add('repository metadata', repoOk, pkg.repository?.url ?? 'missing');
    if (!repoOk) fail('repository URLs are missing or inconsistent');
  }

  return { ok: problems.length === 0, problems, checks };
}

function usage() {
  return 'usage: node scripts/package-preflight.mjs [--root DIR] [--json]';
}

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--json') { args.json = true; continue; }
    if (flag === '--help' || flag === '-h') { args.help = true; continue; }
    if (flag === '--root') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--root requires a value');
      args.root = path.resolve(value);
      i += 1;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }
  return args;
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
  const result = runPreflight({ root: args.root });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const check of result.checks) {
      process.stdout.write(`${check.ok ? 'ok' : 'FAIL'} ${check.name}`
        + `${check.detail ? ` - ${check.detail}` : ''}\n`);
    }
    if (!result.ok) {
      process.stderr.write(`package preflight failed:\n${result.problems.map((p) => `- ${p}`).join('\n')}\n`);
    } else {
      process.stdout.write('package preflight ok\n');
    }
  }
  if (!result.ok) process.exit(1);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
