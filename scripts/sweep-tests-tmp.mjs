// SPDX-License-Identifier: Apache-2.0
// Manual sweep of the test fixture roots (tests/.tmp, tests/eval/.tmp).
//
//   node scripts/sweep-tests-tmp.mjs [--apply] [--max-age-hours N]
//
// Dry-run by default: reports which mkdtemp-shaped directories are older
// than the age gate without deleting anything. `--apply` performs the
// deletion. The automatic throttled janitor wired into tests/helpers.mjs
// and tests/eval/lib/driver.mjs already applies the same logic at module
// load; this script exists for operator inspection and manual intervention
// (e.g. shortening the age gate after a crash-heavy session).
//
// Safety contract (see tests/tmp-sweep.mjs): only direct-child directories
// matching the mkdtemp signature `<name>-XXXXXX` (six [0-9A-Za-z] chars)
// whose last activity exceeds the age gate are candidates; symlinks,
// junctions, plain files and non-conforming names are never touched.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MAX_AGE_MS, sweepTmpRoot,
} from '../tests/tmp-sweep.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const ROOTS = [
  path.join(REPO_ROOT, 'tests', '.tmp'),
  path.join(REPO_ROOT, 'tests', 'eval', '.tmp'),
];

function parseArgs(argv) {
  const opts = { apply: false, maxAgeMs: DEFAULT_MAX_AGE_MS };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') { opts.apply = true; continue; }
    if (arg === '--max-age-hours') {
      const raw = Number(argv[i + 1]);
      if (!Number.isFinite(raw) || raw < 0) {
        throw new Error(`--max-age-hours needs a non-negative number, got: ${argv[i + 1]}`);
      }
      opts.maxAgeMs = raw * 60 * 60 * 1000;
      i += 1;
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const roots = ROOTS.map((root) => sweepTmpRoot(root, {
  maxAgeMs: opts.maxAgeMs, apply: opts.apply,
}));
const totals = roots.reduce((acc, r) => ({
  scanned: acc.scanned + r.scanned,
  candidates: acc.candidates + r.candidates.length,
  deleted: acc.deleted + r.deleted.length,
  errors: acc.errors + r.errors.length,
}), { scanned: 0, candidates: 0, deleted: 0, errors: 0 });
process.stdout.write(`${JSON.stringify({
  mode: opts.apply ? 'applied' : 'dry-run',
  maxAgeHours: opts.maxAgeMs / (60 * 60 * 1000),
  totals,
  roots: roots.map((r) => ({
    root: path.relative(REPO_ROOT, r.root),
    scanned: r.scanned,
    young: r.young,
    candidates: r.candidates,
    deleted: r.deleted,
    errors: r.errors,
  })),
}, null, 2)}\n`);
