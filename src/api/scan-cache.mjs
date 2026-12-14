// SPDX-License-Identifier: Apache-2.0
// In-process scan cache for the read-only viewer API (task 549).
//
// Every query route used to re-scan and re-read its whole store on each
// request: the viewer polls the same endpoints every few seconds, so a
// warm call cost the same as a cold one (tasks ~250 ms cold and warm,
// metrics ~1 s, workspace ~0.5 s in the 386 smoke). This module coalesces
// repeated scans inside one server process:
//
// - An entry is keyed by a cheap fingerprint of the store directories
//   it derives from: each directory's mtime plus its (filtered) entry
//   names — the same fingerprint-and-window idea as the
//   structure-status debounce cache in src/discovery/structure.mjs,
//   which keys its cached status on the stored index fingerprint.
//   Per-file stats were measured and rejected: statting ~600 task
//   records costs 137–214 ms on the reference machine, which would
//   eat most of the saving. Creating, deleting or renaming a record
//   changes the directory mtime and/or the name list, so the next
//   read rescans immediately — inside the TTL window too.
// - The TTL is the backstop for changes a directory fingerprint
//   cannot see (an in-place edit of an existing file does not touch
//   the directory mtime) and simply bounds staleness: edits surface
//   at most one TTL after they land, creates/deletes at once.
// - All API scans are synchronous, so "coalescing" is serving the one
//   stored scan to repeated calls; there is no in-flight promise to join.
// - Payloads are cloned on the way in and out so a caller mutating a
//   returned object can never poison later reads.
// - Errors are never cached: a throwing computation is retried next call.
//
// The cache is process-local derived data only — nothing is written to
// disk, and a restart starts cold (which is exactly the pre-cache cost).
import fs from 'node:fs';
import path from 'node:path';
import { lstatOrNull } from '../core/fsx.mjs';

// 743: the viewer polls its fast-moving endpoints every 10 s
// (viewer/src/components/viz.tsx, usePoll default). A TTL at or below that
// never serves the next poll - the 549 default of 2 s made every burst a
// full rescan - so the default sits just above one poll with margin for a
// slow burst. The fingerprint is the freshness mechanism for real store
// changes (records are replaced atomically, logs appended); the TTL is only
// the backstop for edits the fingerprint cannot see, and stays near one
// poll so such an edit cannot hide for long.
export const DEFAULT_SCAN_CACHE_TTL_MS = 12000;
const DEFAULT_MAX_ENTRIES = 64;

// Directory fingerprint over a list of specs. Each spec is either
// `{ dir, exts?, namePrefix?, depth? }` (depth 0 = the directory's own
// entries; depth 1 also folds in subdirectories' entries — journal
// operations) or `{ file }` for a single record (the workspace
// descriptor, statted directly — one stat). A directory contributes
// its mtimeMs plus the names of its entries passing the ext/prefix
// filter; file contents and per-file stats are never touched.
// Missing/non-directory/symlink paths fingerprint as a stable token
// instead of throwing: a store that does not exist yet must still be
// cacheable (and must change fingerprint when it appears).
export function fingerprintPaths(specs) {
  const parts = [];
  for (const [index, spec] of specs.entries()) {
    const root = spec.file ?? spec.dir;
    const label = spec.label ?? `#${index}`;
    if (spec.file) {
      const st = lstatOrNull(root);
      parts.push(st && st.isFile() && !st.isSymbolicLink()
        ? `${label}:${st.size}:${st.mtimeMs}` : `${label}=missing`);
      continue;
    }
    walkDir(root, label, spec, spec.depth ?? 0, parts);
  }
  return parts.join('\n');
}

function matchesFile(name, spec) {
  if (spec.namePrefix && !name.startsWith(spec.namePrefix)) return false;
  if (spec.exts && !spec.exts.some((ext) => name.endsWith(ext))) return false;
  return true;
}

function walkDir(dirAbs, rel, spec, depth, parts) {
  const st = lstatOrNull(dirAbs);
  if (!st) { parts.push(`${rel}=missing`); return; }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    parts.push(`${rel}=notdir`);
    return;
  }
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    parts.push(`${rel}=unreadable`);
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  parts.push(`${rel}/:${st.mtimeMs}`);
  for (const entry of entries) {
    const childRel = `${rel}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      parts.push(`${childRel}=link`);
      continue;
    }
    if (entry.isDirectory()) {
      if (spec.namePrefix && !entry.name.startsWith(spec.namePrefix)) {
        continue;
      }
      if (depth > 0) {
        // The recursive call stats the directory itself (its mtime
        // token) and folds in its entry names.
        walkDir(path.join(dirAbs, entry.name), childRel, spec,
          depth - 1, parts);
      } else {
        parts.push(`${childRel}/`);
      }
      continue;
    }
    if (!entry.isFile() || !matchesFile(entry.name, spec)) continue;
    // Name only: the parent directory mtime above is what changes on
    // create/delete/rename; an in-place edit is left to the TTL.
    parts.push(childRel);
  }
}

function clonePayload(value) {
  try {
    return structuredClone(value);
  } catch {
    // Query payloads are plain JSON-shaped data; an uncloneable value
    // degrades to sharing the reference rather than failing the read.
    return value;
  }
}

// Bounded in-memory cache: `getOrCompute(key, fingerprint, compute)`
// returns the stored payload (cloned) when fingerprint matches and the
// entry is younger than ttlMs, otherwise runs `compute`, stores a clone
// keyed on the fingerprint, and returns the fresh payload. ttlMs: 0
// disables caching entirely (every call computes).
export function createScanCache(options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs >= 0
    ? options.ttlMs : DEFAULT_SCAN_CACHE_TTL_MS;
  const maxEntries = Number.isFinite(options.maxEntries)
    && options.maxEntries > 0 ? Math.floor(options.maxEntries)
    : DEFAULT_MAX_ENTRIES;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const entries = new Map();
  // Hit/miss counters are diagnostics only (743 tests assert that a repeated
  // poll read is served from the cache and a store change is not).
  let hits = 0;
  let misses = 0;

  function getOrCompute(key, fingerprint, compute) {
    if (ttlMs > 0) {
      const hit = entries.get(key);
      if (hit && hit.fingerprint === fingerprint
          && now() - hit.at < ttlMs) {
        hits += 1;
        // Refresh recency so hot keys survive eviction.
        entries.delete(key);
        entries.set(key, hit);
        return clonePayload(hit.value);
      }
    }
    misses += 1;
    const value = compute();
    if (ttlMs > 0) {
      entries.delete(key);
      entries.set(key, {
        fingerprint, at: now(), value: clonePayload(value),
      });
      while (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value);
      }
    }
    return value;
  }

  return Object.freeze({
    getOrCompute,
    clear: () => entries.clear(),
    get size() { return entries.size; },
    get hits() { return hits; },
    get misses() { return misses; },
  });
}
