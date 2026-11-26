// SPDX-License-Identifier: Apache-2.0
// Accumulation control for test fixture roots (tests/.tmp, tests/eval/.tmp).
//
// Contract:
// - Fixture directories are created exclusively through fs.mkdtempSync with a
//   `<name>-` prefix, so every test-created direct child carries the mkdtemp
//   signature: a trailing `-` plus exactly six [0-9A-Za-z] random characters.
//   That shape is the ownership test — the sweep never touches anything else
//   (manual smoke fixtures like `humo-proyecto`, stamp files, nested content
//   of other directories, developer scratch with non-conforming names).
// - A candidate is deleted only when its last-activity timestamp — the
//   conservative max(mtime, birthtime) — is older than DEFAULT_MAX_AGE_MS
//   (24h). No test fixture lives anywhere near that long, so an aged
//   directory is definitionally a leak from an interrupted/crashed run,
//   never an active fixture — even with overlapping parallel suites.
// - Only real directories are candidates. Symlinks/junctions (dirent
//   isDirectory() === false) and plain files are never removed.
// - The sweep is a best-effort janitor: per-entry failures are collected
//   into the report, never thrown; a missing root is not an error.
// - The automatic sweep is throttled host-wide through a stamp file inside
//   the tmp root and can be disabled with SCOPEGRAIN_TEST_TMP_SWEEP=off.
//
// Bound, not prevention: tests keep their per-test cleanup contract. This
// bounds steady-state accumulation to roughly one max-age window of leaks
// instead of unlimited growth. It does not reconstruct or fix the ENOSPC
// root cause (see docs/verification.md, section "Higiene de tests/.tmp").
import fs from 'node:fs';
import path from 'node:path';

// mkdtemp signature: at least one name character, then `-` plus exactly six
// random [0-9A-Za-z] characters at the very end (verified against Node 22+;
// the six-character alphabet is uppercase+lowercase letters and digits).
export const TMP_SHAPE = /^.{1,}-[0-9A-Za-z]{6}$/;
export const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_THROTTLE_MS = 60 * 60 * 1000;
export const SWEEP_STAMP_NAME = '.sweep-stamp';
export const DISABLE_ENV = 'SCOPEGRAIN_TEST_TMP_SWEEP';

export function isTmpFixtureName(name) {
  return typeof name === 'string' && TMP_SHAPE.test(name);
}

// Scans the direct children of `root` and removes every mkdtemp-shaped
// directory whose last activity is older than maxAgeMs. With apply:false
// the deletion is only reported (dry-run). `now` is injectable so tests can
// simulate the passage of time without manipulating birthtime (which the
// filesystem does not allow).
export function sweepTmpRoot(root, {
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  now = Date.now(),
  apply = true,
} = {}) {
  const report = {
    root, apply, scanned: 0, young: 0, candidates: [], deleted: [],
    errors: [],
  };
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return report; // absent or unreadable root: nothing to sweep
  }
  for (const entry of entries) {
    // Symlinks and junctions report isDirectory() === false: never followed,
    // never removed. Plain files are not fixtures either.
    if (!entry.isDirectory()) continue;
    if (!isTmpFixtureName(entry.name)) continue;
    report.scanned += 1;
    let st;
    try {
      st = fs.statSync(path.join(root, entry.name));
    } catch {
      continue; // vanished mid-scan or unreadable: leave it alone
    }
    const stamps = [st.mtimeMs, st.birthtimeMs].filter(Number.isFinite);
    const lastActivityMs = Math.max(...stamps);
    if (!(now - lastActivityMs >= maxAgeMs)) {
      report.young += 1;
      continue;
    }
    report.candidates.push(entry.name);
    if (!apply) continue;
    try {
      fs.rmSync(path.join(root, entry.name), {
        recursive: true, force: true, maxRetries: 2, retryDelay: 100,
      });
      report.deleted.push(entry.name);
    } catch (e) {
      report.errors.push({ name: entry.name, error: String(e) });
    }
  }
  return report;
}

// Throttled best-effort sweep for module-load integration. At most one real
// sweep per root per throttle window (the stamp file mtime is the shared
// host-wide signal); concurrent processes may overlap a sweep harmlessly
// because every target is already older than maxAgeMs and rmSync is
// force-tolerant. NEVER throws: the janitor must not break a test run.
export function autoSweepTmpRoot(root, {
  throttleMs = DEFAULT_THROTTLE_MS,
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
} = {}) {
  try {
    if (process.env[DISABLE_ENV] === 'off') {
      return { swept: false, reason: 'disabled-env' };
    }
    let rootStat;
    try {
      rootStat = fs.statSync(root);
    } catch {
      return { swept: false, reason: 'absent-root' };
    }
    if (!rootStat.isDirectory()) return { swept: false, reason: 'not-a-dir' };
    const stampPath = path.join(root, SWEEP_STAMP_NAME);
    try {
      const stamp = fs.statSync(stampPath);
      if (Number.isFinite(stamp.mtimeMs) && now - stamp.mtimeMs < throttleMs) {
        return { swept: false, reason: 'throttled' };
      }
    } catch { /* no stamp yet: a sweep is due */ }
    const report = sweepTmpRoot(root, { maxAgeMs, now, apply: true });
    try {
      fs.writeFileSync(stampPath, `${JSON.stringify({
        at: new Date(now).toISOString(),
        scanned: report.scanned,
        deleted: report.deleted.length,
        errors: report.errors.length,
      })}\n`);
    } catch { /* stamp is a hint, not a requirement */ }
    return { swept: true, report };
  } catch (e) {
    return { swept: false, reason: 'error', error: String(e) };
  }
}
