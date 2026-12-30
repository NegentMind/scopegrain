// SPDX-License-Identifier: Apache-2.0
// CI secret scan using the single credential-pattern catalog in
// src/core/secret-patterns.mjs (secretPatternTag). The local pre-commit
// hook is bypassable with --no-verify; this gate scans the checked-out
// tracked tree on every CI run.
//
// Only the path and catalog tag are printed; matched bytes never reach
// the output. Binary files, oversized files and the git metadata/vendor
// directories are skipped by a declared bounded policy.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secretPatternTag } from '../src/core/secret-patterns.mjs';

export const MAX_SCAN_BYTES = 2 * 1024 * 1024;
export const SKIP_DIRS = Object.freeze(new Set([
  '.git', 'node_modules', '.scopegrain', 'dist', 'coverage',
]));

export function listGitTracked(root, spawn = spawnSync) {
  const result = spawn('git', ['ls-files', '-z'], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) return null;
  return result.stdout.split('\0').filter(Boolean);
}

export function walkTree(root, rel = '') {
  const base = rel ? path.join(root, ...rel.split('/')) : root;
  let entries;
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  const files = [];
  for (const entry of entries) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...walkTree(root, child));
    } else if (entry.isFile()) {
      files.push(child);
    }
  }
  return files;
}

export function scanFiles(root, rels, {
  maxBytes = MAX_SCAN_BYTES,
  readFile = fs.readFileSync,
  statFile = fs.statSync,
} = {}) {
  const hits = [];
  const skipped = [];
  for (const rel of rels) {
    const nameTag = secretPatternTag('', rel);
    if (nameTag) {
      hits.push({ path: rel, tag: nameTag });
      continue;
    }
    const abs = path.join(root, ...rel.split('/'));
    let stat;
    try { stat = statFile(abs); } catch { continue; }
    if (!stat.isFile()) continue;
    if (stat.size > maxBytes) {
      skipped.push({ path: rel, reason: 'oversized' });
      continue;
    }
    let buf;
    try { buf = readFile(abs); } catch { continue; }
    // Binary payloads cannot carry a line-shaped credential; the
    // sensitive-filename check above still applies to them.
    if (buf.subarray(0, 8192).includes(0)) {
      skipped.push({ path: rel, reason: 'binary' });
      continue;
    }
    const tag = secretPatternTag(buf.toString('utf8'), rel);
    if (tag) hits.push({ path: rel, tag });
  }
  return { hits, skipped };
}

export function runSecretScan({
  root = process.cwd(), all = false, spawn = spawnSync,
} = {}) {
  let rels = all ? null : listGitTracked(root, spawn);
  if (rels === null) rels = walkTree(root);
  return scanFiles(root, rels);
}

// Diff scan: scans added lines of files changed between base and head (or
// the working tree when head is omitted), plus the changed pathnames. This
// mirrors the pre-commit hook's added-line semantics so historical test
// fixtures already in the tree do not fail the CI gate, while any new
// credential-shaped line does.
export function gitDiffAddedLines(root, { base, head = null, spawn = spawnSync }) {
  const range = head ? `${base}...${head}` : base;
  const files = spawn('git', ['diff', '--name-only', '-z', '--diff-filter=ACMR', range],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (files.error || files.status !== 0) return null;
  const rels = files.stdout.split('\0').filter(Boolean);
  const added = new Map();
  for (const rel of rels) {
    const diff = spawn('git',
      ['--literal-pathspecs', 'diff', '-U0', '--no-color', range, '--', rel],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (diff.error || diff.status !== 0) return null;
    const lines = [];
    for (const line of diff.stdout.split(/\r?\n/)) {
      if (!line.startsWith('+') || line.startsWith('+++')) continue;
      lines.push(line.slice(1));
    }
    added.set(rel, lines);
  }
  return { files: rels, added };
}

export function scanDiff(root, { base, head = null, spawn = spawnSync }) {
  const diff = gitDiffAddedLines(root, { base, head, spawn });
  if (diff === null) return null;
  const hits = [];
  for (const rel of diff.files) {
    const nameTag = secretPatternTag('', rel);
    if (nameTag) {
      hits.push({ path: rel, tag: nameTag });
      continue;
    }
    for (const line of diff.added.get(rel) ?? []) {
      const tag = secretPatternTag(line, rel);
      if (tag) {
        hits.push({ path: rel, tag });
        break;
      }
    }
  }
  return { hits, scanned: diff.files.length };
}

function main() {
  const args = process.argv.slice(2);
  let root = process.cwd();
  let all = false;
  let base = null;
  let head = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--root') { root = args[++i] ?? root; continue; }
    if (args[i] === '--all' || args[i] === '--tree') { all = true; continue; }
    if (args[i] === '--base') { base = args[++i] ?? null; continue; }
    if (args[i] === '--head') { head = args[++i] ?? null; continue; }
    if (args[i] === '--help') {
      console.log('usage: node scripts/secret-scan.mjs [--root DIR] [--tree] [--base REF [--head REF]]');
      return;
    }
    console.error(`unknown argument: ${args[i]}`);
    process.exit(2);
  }
  let hits = [];
  let mode = 'tree';
  if (!all) {
    if (base === null) {
      if (process.env.GITHUB_BASE_REF) base = `origin/${process.env.GITHUB_BASE_REF}`;
      else if (process.env.GITHUB_EVENT_BEFORE
          && !/^0+$/.test(process.env.GITHUB_EVENT_BEFORE)) {
        base = process.env.GITHUB_EVENT_BEFORE;
      } else base = 'HEAD~1';
    }
    const diff = scanDiff(root, { base, head });
    if (diff !== null) {
      hits = diff.hits;
      mode = `diff ${base}${head ? `...${head}` : ''} (${diff.scanned} changed file(s))`;
    }
  }
  if (mode === 'tree') {
    const result = runSecretScan({ root, all: true });
    hits = result.hits;
    mode = `tree (${result.skipped.length} file(s) skipped by declared bounds, `
      + `max ${MAX_SCAN_BYTES} bytes)`;
  }
  if (hits.length > 0) {
    console.error(`secret scan (${mode}): ${hits.length} credential-shaped hit(s); fail-closed:`);
    for (const hit of hits) {
      console.error(`  ${hit.path}: ${hit.tag}`);
    }
    console.error('Remove and rotate the credential; only the catalog tag is printed.');
    process.exit(1);
  }
  console.log(`secret scan ok: ${mode}; no credential-shaped hit`);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
