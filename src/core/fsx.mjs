// SPDX-License-Identifier: Apache-2.0
// Small synchronous filesystem helpers shared by core modules.
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';

let displayRoot = null;

export function setPathDisplayRoot(rootAbs) {
  displayRoot = typeof rootAbs === 'string' && rootAbs.length > 0
    ? path.resolve(rootAbs) : null;
}

export function displayPath(p) {
  try {
    const abs = path.resolve(p);
    if (displayRoot) {
      const rel = path.relative(displayRoot, abs);
      if (rel === '') return '.';
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel.split(path.sep).join('/');
      }
    }
    return path.basename(abs);
  } catch {
    return String(p);
  }
}

export function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

// Bounded read via descriptor + fstat; never buffers more than maxBytes.
export function readFileLimited(p, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw err('INVALID_VALUE', 'maxBytes must be a non-negative safe integer');
  }
  const fd = fs.openSync(p, 'r');
  try {
    const st = fs.fstatSync(fd);
    if (st.size > maxBytes) {
      return { exceeded: true, size: st.size, content: null };
    }
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = fs.readSync(fd, buf, off, st.size - off, off);
      if (n <= 0) {
        throw err('READ_FAILED',
          `read made no progress on ${displayPath(p)} (${off}/${st.size})`);
      }
      off += n;
    }
    const st2 = fs.fstatSync(fd);
    if (st2.size > maxBytes) {
      return { exceeded: true, size: st2.size, content: null };
    }
    if (st2.size !== st.size) {
      throw err('READ_FAILED',
        `${displayPath(p)} changed size during read (${st.size} -> ${st2.size})`);
    }
    return { exceeded: false, size: st.size, content: buf };
  } finally {
    fs.closeSync(fd);
  }
}

// Strict UTF-8 decode: toString('utf8') rewrites invalid byte sequences to
// U+FFFD, so a byte-exact roundtrip is the only reliable corruption check.
// Valid literal U+FFFD bytes (EF BF BD) roundtrip and still decode.
// `code` is the caller's domain code for stored malformed data.
export function decodeUtf8Strict(bytes, code, label) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw err(code, `${label} is not roundtrippable UTF-8`);
  }
  return text;
}

export function readJsonFile(p, label, maxBytes = 1048576) {
  let limited;
  try {
    limited = readFileLimited(p, maxBytes);
  } catch (e) {
    if (e && e.code === 'READ_FAILED') throw e;
    throw err('READ_FAILED', `cannot read ${label}: ${displayPath(p)}`);
  }
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `${label} exceeds ${maxBytes} bytes: ${displayPath(p)}`);
  }
  // Non-roundtrippable bytes are malformed input: the file cannot decode
  // to faithful JSON text, so it shares the MALFORMED_JSON domain code a
  // syntactically broken document already produces.
  const text = decodeUtf8Strict(
    limited.content, 'MALFORMED_JSON', `${label}: ${displayPath(p)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw err('MALFORMED_JSON',
      `malformed JSON in ${label}: ${displayPath(p)}`);
  }
}

// Bounded directory listing via opendir: collects at most max entries and
// closes the iterator in all cases. Exactly-max directories are NOT
// truncated: a single extra peek decides whether more entries exist.
export function readDirBounded(dirAbs, max) {
  const dir = fs.opendirSync(dirAbs);
  const entries = [];
  let truncated = false;
  try {
    while (entries.length < max) {
      const dirent = dir.readSync();
      if (dirent === null) return { entries, truncated };
      entries.push(dirent);
    }
    truncated = dir.readSync() !== null; // one peek, never processed
  } finally {
    dir.closeSync();
  }
  return { entries, truncated };
}

// Exclusive write with ownership semantics: the fd is opened OUTSIDE the
// try, so a failed 'wx' open (EEXIST/EACCES) never triggers cleanup of a
// file we do not own. After a successful open the file is ours — write
// loops until complete, and any write/close failure removes only it.
export function writeFileExclusive(file, content) {
  const fd = fs.openSync(file, 'wx');
  try {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    let off = 0;
    while (off < buf.length) {
      const n = fs.writeSync(fd, buf, off, buf.length - off);
      if (n <= 0) {
        throw err('WRITE_FAILED',
          `write made no progress on ${displayPath(file)}`);
      }
      off += n;
    }
    // The journal marks creations `committed` durably; the source file
    // must reach stable storage before close, or a crash leaves a
    // committed operation whose source never existed. The test runner may
    // opt out of the per-file fsync cost on slow filesystems (Windows); the
    // default and production posture stay durable.
    if (process.env.SCOPEGRAIN_TEST_FAST_IO !== '1') fs.fsyncSync(fd);
    fs.closeSync(fd);
  } catch (e) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    removeIfExists(file); // ours: created by the successful open above
    throw e;
  }
}

// Segment-wise mkdir (SEC-03 TOCTOU): a recursive mkdir follows a
// symlink/junction planted between an earlier containment check and the
// creation call. Create one level at a time below the deepest existing
// ancestor instead: lstat every segment before mkdir, and again right
// after. Residual window: without openat2/O_NOFOLLOW a segment swapped
// between lstat and mkdir can still be traversed by that mkdir before
// the post-check rejects it. This helper has no project root,
// so pre-existing ancestors above the deepest existing one stay the
// caller's responsibility — rooted callers must use mkdirpVerified,
// which verifies the whole chain below the root.
export function mkdirpSync(dir) {
  const abs = path.resolve(dir);
  let anchor = abs;
  const missing = [];
  for (;;) {
    const st = lstatOrNull(anchor);
    if (st) {
      if (st.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `mkdir target crosses a symlink/junction segment: ${displayPath(anchor)}`);
      }
      if (!st.isDirectory()) {
        throw err('FILE_ANCESTOR',
          `mkdir target is not a real directory: ${displayPath(anchor)}`);
      }
      break;
    }
    missing.unshift(path.basename(anchor));
    const parent = path.dirname(anchor);
    if (parent === anchor) {
      throw err('FILE_ANCESTOR',
        `mkdir target has no existing ancestor: ${displayPath(abs)}`);
    }
    anchor = parent;
  }
  let current = anchor;
  for (const seg of missing) {
    current = path.join(current, seg);
    const before = lstatOrNull(current);
    if (before) {
      if (before.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `mkdir segment changed to a symlink/junction before creation: ${displayPath(current)}`);
      }
      if (!before.isDirectory()) {
        throw err('FILE_ANCESTOR',
          `mkdir segment is not a directory: ${displayPath(current)}`);
      }
      continue;
    }
    try {
      fs.mkdirSync(current);
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
      // Lost a creation race: accept only a real directory; a planted
      // junction at this segment is rejected, never traversed.
      const raced = lstatOrNull(current);
      if (raced?.isSymbolicLink()) {
        throw err('SYMLINK_REJECTED',
          `mkdir segment was replaced with a symlink/junction during creation: ${displayPath(current)}`);
      }
      if (!raced?.isDirectory()) {
        throw err('FILE_ANCESTOR',
          `mkdir segment is not a directory: ${displayPath(current)}`);
      }
      continue;
    }
    const after = lstatOrNull(current);
    if (!after || after.isSymbolicLink() || !after.isDirectory()) {
      throw err('SYMLINK_REJECTED',
        `mkdir segment changed during creation: ${displayPath(current)}`);
    }
  }
}

export function removeIfExists(p) {
  try {
    fs.rmSync(p, { force: true });
  } catch {
    // best-effort cleanup of our own artifacts only
  }
}

// Windows can transiently refuse to rename over an existing file while a
// scanner, indexer or backup agent holds the destination open (EPERM/EBUSY/
// EACCES). The tmp is ours and the destination is replaced atomically, so a
// short bounded retry is safe; every other error propagates unchanged.
// The optional beforeRename hook runs immediately before EVERY attempt
// (retries included): rooted publishers pass a verifier that re-checks
// the destination chain (SEC-03 TOCTOU), and a throw there aborts the
// rename before anything is published. Default null keeps every existing
// caller unchanged.
const TRANSIENT_RENAME = new Set(['EPERM', 'EBUSY', 'EACCES']);

// Process-local rename retry counters (P-11): Windows transient lock/AV
// refusals are retried; exposing the count lets callers/tests see the
// retry pressure without changing the retry policy itself.
let renameAttempts = 0;
let renameRetries = 0;

export function renameRetryStats() {
  return { attempts: renameAttempts, retries: renameRetries };
}

export function resetRenameRetryStats() {
  renameAttempts = 0;
  renameRetries = 0;
}

export function renameSyncWithRetry(tmp, dest, attempts = 20, beforeRename = null) {
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt += 1) {
    renameAttempts += 1;
    if (beforeRename) beforeRename(tmp, dest);
    try {
      fs.renameSync(tmp, dest);
      return;
    } catch (e) {
      if (!TRANSIENT_RENAME.has(e.code) || attempt >= attempts - 1) throw e;
      renameRetries += 1;
      Atomics.wait(sleeper, 0, 0, 5 + attempt * 5);
    }
  }
}
