// SPDX-License-Identifier: Apache-2.0
// Versioned pre-commit secret scan (task 441).
//
// Reuses the SINGLE pattern catalog in src/core/secret-patterns.mjs
// (secretPatternTag) — no regex is copied here, so this hook and the
// journal/vantadb ingest screens cannot diverge. A hit reports only
// the staged path and the catalog tag (secret-pattern-<i> /
// secret-filename); the matched value never reaches the output.
//
// Scans, for every staged (added/copied/modified/renamed) file:
//   - the pathname via secretPatternTag('', path), and
//   - each ADDED line of the staged diff (git diff --cached -U0).
// Binary file contents are not content-scanned (their diff carries no
// added lines); the sensitive-filename check still applies.
//
// Fail-closed and visible: any git failure, unreadable diff or
// oversized diff exits 1 with a message on stderr. There is no
// environment-variable skip; the only bypass is git's own one-off
// `git commit --no-verify` (see CONTRIBUTING.md), which bypasses all
// hooks and must never be used to commit a detected secret.
import { spawnSync } from 'node:child_process';
import { secretPatternTag } from '../src/core/secret-patterns.mjs';

const MAX_DIFF_BYTES = 32 * 1024 * 1024;

function failClosed(message) {
  console.error(`pre-commit: ${message} (fail-closed: commit blocked)`);
  process.exit(1);
}

function git(args, cwd) {
  const r = spawnSync('git', args, {
    cwd, shell: false, encoding: 'utf8', maxBuffer: MAX_DIFF_BYTES,
  });
  if (r.error) failClosed(`could not run git: ${r.error.message}`);
  if (r.status !== 0) {
    const detail = (r.stderr || '').trim() || `exit ${r.status}`;
    failClosed(`git ${args.filter((a) => !a.startsWith('-')).join(' ')} failed: ${detail}`);
  }
  return r.stdout;
}

const root = git(['rev-parse', '--show-toplevel'], undefined).trim();
const namesRaw = git(
  ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'],
  root,
);
const files = namesRaw.split('\0').filter(Boolean);

const hits = [];
for (const file of files) {
  const nameTag = secretPatternTag('', file);
  if (nameTag) {
    hits.push(`${file}: ${nameTag}`);
    continue;
  }
  // --literal-pathspecs: a staged pathname must never be parsed as
  // pathspec magic (e.g. a leading ':(').
  const patch = git(
    ['--literal-pathspecs', 'diff', '--cached', '-U0', '--no-color',
      '--diff-filter=ACMR', '--', file],
    root,
  );
  for (const line of patch.split('\n')) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const tag = secretPatternTag(line.slice(1), file);
    if (tag) {
      hits.push(`${file}: ${tag}`);
      break;
    }
  }
}

if (hits.length > 0) {
  console.error('pre-commit: secret material detected in staged changes; commit blocked:');
  for (const hit of hits) console.error(`  ${hit}`);
  console.error('Remove and rotate the credential; only the pattern tag is shown, never the matched value.');
  process.exit(1);
}
