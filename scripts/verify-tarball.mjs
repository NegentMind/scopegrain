// SPDX-License-Identifier: Apache-2.0
// Shared tarball validation used by verify.yml and release.yml.
//
// The two workflows used to carry diverging inline node snippets for this
// check (release only asserted required paths, verify also asserted
// forbidden paths). Keeping the contract here makes both gates assert the
// same thing and gives the rules a normal test surface.
//
// CLI:
//   node scripts/verify-tarball.mjs --list <pack-list.txt> [--tag vX.Y.Z]
//   node scripts/verify-tarball.mjs --tag vX.Y.Z --check-tag-only
//
// The module exports the pure helpers so tests can call them directly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED_ENTRIES = Object.freeze([
  'bin/scopegrain.mjs',
  'server.json',
  'viewer/dist/index.html',
  'policy/workflow.json',
  'schemas/',
  'templates/',
  'resources/i18n/',
]);

export const FORBIDDEN_ENTRIES = Object.freeze([
  'provenance/',
  'legacy/',
  'tests/',
  'viewer/src/',
  '.github/',
  '.scopegrain/',
  'node_modules/',
]);

// The tarball listing from `tar -tzf` uses the `package/` prefix npm adds
// to every member. Normalizing here keeps both workflows independent of
// whether tar prints a leading `./` or the package prefix.
export function normalizeTarListing(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\.\//, '').replace(/^package\//, ''));
}

export function hasEntry(entries, want) {
  return want.endsWith('/')
    ? entries.some((entry) => entry.startsWith(want))
    : entries.includes(want);
}

export function validateEntries(entries, { shebang = null } = {}) {
  const missing = REQUIRED_ENTRIES.filter((want) => !hasEntry(entries, want));
  const leaked = FORBIDDEN_ENTRIES.filter((want) =>
    entries.some((entry) => entry.startsWith(want)));
  const problems = [];
  if (entries.length === 0) problems.push('empty tarball listing');
  if (shebang !== null && !shebang.startsWith('#!/usr/bin/env node')) {
    problems.push(`bin/scopegrain.mjs lost its shebang: ${JSON.stringify(shebang)}`);
  }
  if (missing.length > 0) {
    problems.push(`missing from the tarball: ${missing.join(', ')}`);
  }
  if (leaked.length > 0) {
    problems.push(`unexpected paths in the tarball: ${leaked.join(', ')}`);
  }
  return { ok: problems.length === 0, missing, leaked, problems, count: entries.length };
}

export function validateReleaseTag({ tag, pkg, server }) {
  const expected = String(tag ?? '').replace(/^v/, '');
  if (expected.length === 0) {
    return { ok: false, problems: ['no tag in GITHUB_REF_NAME'], expected: null };
  }
  const problems = [];
  if (!pkg || typeof pkg !== 'object' || pkg.version !== expected) {
    problems.push(`package.json version ${pkg?.version} != tag ${expected}`);
  }
  const declared = server && Array.isArray(server.packages)
    ? [server.version, ...server.packages.map((entry) => entry && entry.version)]
      .filter((value) => typeof value === 'string')
    : [server?.version].filter((value) => typeof value === 'string');
  for (const version of declared) {
    if (version !== expected) {
      problems.push(`server.json declares ${version} != tag ${expected}`);
    }
  }
  return { ok: problems.length === 0, problems, expected };
}

export function validateTarballFile({
  listPath,
  tag = null,
  root = process.cwd(),
  readFile = fs.readFileSync,
} = {}) {
  const listing = normalizeTarListing(readFile(listPath, 'utf8'));
  if (!Array.isArray(listing) || listing.length === 0) {
    return { ok: false, problems: ['empty tarball listing'], count: 0 };
  }
  const problems = [];
  const binPath = path.join(root, 'bin', 'scopegrain.mjs');
  let shebang = null;
  try {
    shebang = readFile(binPath, 'utf8').split(/\r?\n/)[0];
  } catch {
    problems.push(`cannot read ${binPath} for the shebang check`);
  }
  const entriesResult = validateEntries(listing, { shebang });
  problems.push(...entriesResult.problems);
  if (tag !== null) {
    let pkg = null;
    let server = null;
    try {
      pkg = JSON.parse(readFile(path.join(root, 'package.json'), 'utf8'));
      server = JSON.parse(readFile(path.join(root, 'server.json'), 'utf8'));
    } catch (e) {
      problems.push(`cannot read release metadata: ${e.message}`);
    }
    if (pkg && server) {
      const tagResult = validateReleaseTag({ tag, pkg, server });
      problems.push(...tagResult.problems);
    }
  }
  return {
    ok: problems.length === 0,
    count: listing.length,
    problems: [...new Set(problems)],
  };
}

function parseArgs(argv) {
  const args = {
    list: null, tag: null, root: process.cwd(), checkTagOnly: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--list') { args.list = argv[++i] ?? null; continue; }
    if (flag === '--tag') { args.tag = argv[++i] ?? null; continue; }
    if (flag === '--root') { args.root = argv[++i] ?? args.root; continue; }
    if (flag === '--check-tag-only') { args.checkTagOnly = true; continue; }
    throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (args.checkTagOnly) {
    let pkg;
    let server;
    try {
      pkg = JSON.parse(fs.readFileSync(
        path.join(args.root, 'package.json'), 'utf8'));
      server = JSON.parse(fs.readFileSync(
        path.join(args.root, 'server.json'), 'utf8'));
    } catch (e) {
      console.error(`cannot read release metadata: ${e.message}`);
      process.exit(1);
    }
    const result = validateReleaseTag({ tag: args.tag, pkg, server });
    if (!result.ok) {
      console.error(result.problems.join('\n'));
      process.exit(1);
    }
    console.log(`tag ${args.tag} matches package.json and server.json (${result.expected})`);
    return;
  }
  if (!args.list) {
    console.error('usage: node scripts/verify-tarball.mjs --list <file> [--tag vX.Y.Z]');
    process.exit(2);
  }
  let result;
  try {
    result = validateTarballFile({
      listPath: args.list, tag: args.tag, root: args.root,
    });
  } catch (e) {
    console.error(`tarball validation failed: ${e.message}`);
    process.exit(1);
  }
  if (!result.ok) {
    console.error(result.problems.join('\n'));
    process.exit(1);
  }
  console.log(`tarball ok: ${result.count} entries; required paths present, `
    + 'excluded paths absent');
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
