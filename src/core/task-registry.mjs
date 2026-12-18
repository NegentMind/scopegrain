// SPDX-License-Identifier: Apache-2.0
// Derived in-memory index over the task registry directory.
//
// Every task surface used to open, decode, parse and structurally validate
// every JSON record on each listTasks call, and create-key checks repeated
// the whole scan. This module memoizes the validated outcome per file under
// its cheap stat signature (path, size, mtimeMs, ctimeMs, ino): an unchanged
// signature means unchanged bytes, so the validated record is reused.
//
// The signature alone is not the whole guarantee: filesystems may stamp
// mtime coarsely (FAT 2 s, NTFS clock ticks), so a same-size rewrite could in
// principle land inside one tick. Writers therefore call forgetTaskFile()
// after committing a record, and the signature additionally carries ctime
// and the inode (an atomic replace changes both on POSIX; Node exposes the
// change time on Windows too). Residual, declared: an external, in-place,
// same-size rewrite that forces mtime AND ctime back to their old values
// while keeping the inode is indistinguishable from no write without reading
// the bytes - the index is a cache, not a tamper detector, and every
// Scopegrain writer invalidates explicitly.
//
// The index is purely derived - dropping it costs work, never correctness -
// and never outlives the process. Records handed out are shared and must be
// treated as immutable values: every writer builds a new record instead of
// patching a stored one. Failed reads are never cached, so a malformed file
// stays visible and a repaired one is re-read immediately.
//
// Bounds: at most MAX_ENTRIES records are retained, evicted FIFO. A process
// that cycles through more than that many live records re-reads the evicted
// ones (thrash) - correctness is unaffected, only the cache win is partial.
// Entries belonging to projects that are no longer touched stay until they
// age out through that eviction or pruneTaskIndex runs for their directory.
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
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
}

// Explicit invalidation for write paths: called after a record is committed
// so a same-tick rewrite can never be answered from the index, regardless of
// the filesystem's timestamp granularity.
export function forgetTaskFile(file) {
  entries.delete(file);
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
