// SPDX-License-Identifier: Apache-2.0
// Derived in-memory index over the task registry directory.
//
// Every task surface used to open, decode, parse and structurally validate
// every JSON record on each listTasks call, and create-key checks repeated
// the whole scan. This module memoizes the validated outcome per file under
// its cheap stat signature (path, size, mtimeMs): unchanged stat means
// unchanged bytes, so the validated record is reused; any write replaces the
// file (tmp+rename or a direct rewrite) and changes the signature, forcing a
// fresh read. The index is purely derived - dropping it costs work, never
// correctness - and never outlives the process.
//
// Records handed out are shared and must be treated as immutable values:
// every writer builds a new record instead of patching a stored one. Failed
// reads are never cached, so a malformed file stays visible and a repaired
// one is re-read immediately.
//
// The signature covers bytes, not policy: a record validated under an earlier
// policy is reused while its file is unchanged. Tests that re-author policy
// and expect revalidation of the same files must call resetTaskIndex().
import path from 'node:path';

// Bound on retained records: the index is reconstructible, so oldest entries
// are evicted instead of letting a long-lived multi-project process grow
// without limit.
const MAX_ENTRIES = 20000;

const entries = new Map(); // absolute path -> { sig, record }
let hits = 0;
let misses = 0;

export function taskFileSignature(st) {
  return `${st.size}:${st.mtimeMs}`;
}

export function readTaskThroughIndex(file, sig, read) {
  const hit = entries.get(file);
  if (hit !== undefined && hit.sig === sig) {
    hits += 1;
    return hit.record;
  }
  misses += 1;
  const record = read(); // throws on malformed records: nothing cached
  entries.set(file, { sig, record });
  if (entries.size > MAX_ENTRIES) {
    for (const key of entries.keys()) {
      if (entries.size <= MAX_ENTRIES) break;
      entries.delete(key); // FIFO: oldest insertion first
    }
  }
  return record;
}

// Drops entries for files that no longer exist in `dir`. Not required for
// correctness (an entry is only reachable through a matching path and stat
// signature) but keeps a long-lived process honest about deleted records.
export function pruneTaskIndex(dir, livePaths) {
  for (const key of entries.keys()) {
    if (path.dirname(key) === dir && !livePaths.has(key)) entries.delete(key);
  }
}

// Diagnostic counters for tests: proves a warm listing reuses records instead
// of re-reading them, without timing assertions.
export function taskIndexStats() {
  return { entries: entries.size, hits, misses };
}

export function resetTaskIndex() {
  entries.clear();
  hits = 0;
  misses = 0;
}
