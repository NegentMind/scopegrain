// SPDX-License-Identifier: Apache-2.0
// Seed/sync de workspace al sandbox (task 416): operaciones host-side
// declarativas sobre el provider local — NO checkpoints de contenedor
// (pause/checkpoint/restore siguen no soportados en local, declarados
// en local-provider.mjs).
//
// Mechanism:
// - seed(handle, options): preflight walk of the declared source tree
//   (sorted, symlinks never followed) -> typed exclusions + declared
//   size/count limits checked BEFORE any byte is copied -> copy into a
//   sibling staging dir -> per-file size/sha256 verification -> commit
//   into the (empty) handle workspace -> SeedManifest returned and kept
//   in the provider registry. The manifest is the registered cold-start
//   metric (`coldStartMs` = whole seed wall time); no manifest file is
//   written into the workspace, so the snapshot stays byte-identical
//   to the source tree.
// - sync(handle, {direction:'from-sandbox', destination}): diff of the
//   current sandbox tree against the seed manifest (added / modified by
//   sha256 / deleted / unchanged) -> limits preflight -> staging copy
//   -> verified host commit with backup/rollback of overwritten files.
//   Deletions are reported in the diff and NEVER applied to the host.
//   A second sync re-reports the same diff (idempotent re-copy): the
//   baseline is the seed snapshot, not the last sync.
//
// Typed exclusions (never copied in either direction, always recorded
// in the manifest/diff `excluded` list with a stable reason):
// - `secret-file`: `.env` and `.env.*` except the `.env.example`
//   template — env files carry credentials by convention;
// - `credential-file`: `*.pem|*.key|*.p12|*.pfx`, `id_rsa*`,
//   `credentials*` basenames — git/cloud credentials never enter;
// - `vcs-dir`: any `.git` segment (its config can hold credential
//   helpers and remotes); `.git` files (worktree pointers) included;
// - `operational-state`: any `.scopegrain` segment — harness runtime
//   state is host-owned and never seeded;
// - `dependency-not-included`: `node_modules` dirs, unless seed is
//   declared with `includeDependencies: true` (sync-back never returns
//   them: they are derived, reproducible from the lockfile);
// - `caller-excluded`: extra relative prefixes declared in seed
//   `exclude`;
// - `symlink` / `special-file`: links (never followed: a link could
//   escape the declared tree) and non-regular files.
//
// Declared limits: DEFAULT_SEED_MAX_FILES / DEFAULT_SEED_MAX_BYTES
// bound both seed (files/bytes copied in) and sync (files/bytes copied
// back) unless the caller declares tighter bounds. Exceeding a bound
// rejects typed BEFORE any destination file is touched — preflight
// failures have no visible partial effects. Mid-copy failures clean
// their staging dir (seed) or roll back overwritten host files from
// backup (sync) and reject typed as well.
//
// Path resolution (declared): relative `source`/`destination` resolve
// against the handle workspace (lexically, via path.resolve), mirroring
// JobSpec.cwd. Source and destination trees must not overlap each
// other or the handle workspace; overlap rejects typed. The local
// provider shares the host filesystem, so this is snapshot isolation
// for relative workspace work — a job that deliberately addresses
// absolute host paths is outside what a local process sandbox can
// confine (same declared limitation as unenforced egress in 372).
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SANDBOX_ERROR_CODES, SandboxError } from './sandbox.mjs';

export const DEFAULT_SEED_MAX_FILES = 10000;
export const DEFAULT_SEED_MAX_BYTES = 256 * 1024 * 1024;
export const DEFAULT_SYNC_MAX_FILES = DEFAULT_SEED_MAX_FILES;
export const DEFAULT_SYNC_MAX_BYTES = DEFAULT_SEED_MAX_BYTES;

export const SEED_EXCLUSION_REASONS = Object.freeze({
  SECRET_FILE: 'secret-file',
  CREDENTIAL_FILE: 'credential-file',
  VCS_DIR: 'vcs-dir',
  OPERATIONAL_STATE: 'operational-state',
  DEPENDENCY_NOT_INCLUDED: 'dependency-not-included',
  CALLER_EXCLUDED: 'caller-excluded',
  SYMLINK: 'symlink',
  SPECIAL_FILE: 'special-file',
});

const CODES = SANDBOX_ERROR_CODES;
const SEED_OPTION_KEYS = new Set(['source', 'includeDependencies', 'exclude', 'maxFiles', 'maxBytes']);
const SYNC_OPTION_KEYS = new Set(['direction', 'destination', 'maxFiles', 'maxBytes']);

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidSeed(message) {
  return new SandboxError(CODES.SEED_INVALID_SPEC, message);
}

function invalidSync(message) {
  return new SandboxError(CODES.SYNC_INVALID_SPEC, message);
}

function positiveInt(value, fallback, makeError, label) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw makeError(`${label} must be a positive integer`);
  }
  return value;
}

function normalizeExcludeEntry(raw) {
  if (typeof raw !== 'string' || raw.trim() === '' || raw.includes('\0')) {
    throw invalidSeed('seed exclude entries must be non-empty relative paths');
  }
  const posix = raw.trim().replace(/\\/g, '/');
  const segments = posix.split('/');
  if (path.isAbsolute(raw) || posix.startsWith('/') || /^[A-Za-z]:\//.test(posix)
    || segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw invalidSeed(`seed exclude entry must be a clean relative path: ${raw}`);
  }
  return posix;
}

/**
 * Validate and normalize SeedOptions. Pure: no filesystem access.
 * @returns {{source: string, includeDependencies: boolean,
 *   exclude: string[], maxFiles: number, maxBytes: number}}
 */
export function validateSeedOptions(options) {
  if (!isPlainRecord(options)) {
    throw invalidSeed('seed options must be an object { source, ... }');
  }
  for (const key of Object.keys(options)) {
    if (!SEED_OPTION_KEYS.has(key)) {
      throw invalidSeed(`unknown seed option "${key}": only source, includeDependencies, exclude, maxFiles, maxBytes are declared`);
    }
  }
  if (typeof options.source !== 'string' || options.source.trim() === ''
    || options.source.includes('\0')) {
    throw invalidSeed('seed source must be a non-empty string');
  }
  if (options.includeDependencies !== undefined
    && typeof options.includeDependencies !== 'boolean') {
    throw invalidSeed('seed includeDependencies must be a boolean when declared');
  }
  let exclude = [];
  if (options.exclude !== undefined) {
    if (!Array.isArray(options.exclude)) {
      throw invalidSeed('seed exclude must be an array of relative paths');
    }
    exclude = [...new Set(options.exclude.map(normalizeExcludeEntry))];
  }
  return {
    source: options.source,
    includeDependencies: options.includeDependencies ?? false,
    exclude,
    maxFiles: positiveInt(options.maxFiles, DEFAULT_SEED_MAX_FILES, invalidSeed, 'seed maxFiles'),
    maxBytes: positiveInt(options.maxBytes, DEFAULT_SEED_MAX_BYTES, invalidSeed, 'seed maxBytes'),
  };
}

/**
 * Validate and normalize SyncOptions. Pure: no filesystem access.
 * @returns {{direction: 'from-sandbox', destination: string,
 *   maxFiles: number, maxBytes: number}}
 */
export function validateSyncOptions(options) {
  if (!isPlainRecord(options)) {
    throw invalidSync('sync options must be an object { direction, destination, ... }');
  }
  for (const key of Object.keys(options)) {
    if (!SYNC_OPTION_KEYS.has(key)) {
      throw invalidSync(`unknown sync option "${key}": only direction, destination, maxFiles, maxBytes are declared`);
    }
  }
  if (options.direction === 'to-sandbox') {
    throw new SandboxError(
      CODES.OPERATION_NOT_SUPPORTED,
      'sync to-sandbox is not an operation: seed(handle, options) is the '
      + 'declared host -> sandbox snapshot operation (task 416), and '
      + 'sync only returns the sandbox diff to the host');
  }
  if (options.direction !== 'from-sandbox') {
    throw invalidSync("sync direction must be declared as 'from-sandbox'");
  }
  if (typeof options.destination !== 'string' || options.destination.trim() === ''
    || options.destination.includes('\0')) {
    throw invalidSync('sync destination must be a non-empty string');
  }
  return {
    direction: 'from-sandbox',
    destination: options.destination,
    maxFiles: positiveInt(options.maxFiles, DEFAULT_SYNC_MAX_FILES, invalidSync, 'sync maxFiles'),
    maxBytes: positiveInt(options.maxBytes, DEFAULT_SYNC_MAX_BYTES, invalidSync, 'sync maxBytes'),
  };
}

/** True when `child` equals `parent` or lies inside it (lexical, resolved). */
export function isSameOrInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Resolve an existing directory or reject typed (mirrors create). */
export function resolveExistingDirectory(abs, declared, label) {
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      throw new SandboxError(CODES.WORKSPACE_NOT_FOUND, `${label} does not exist: ${declared}`);
    }
    throw new SandboxError(
      CODES.WORKSPACE_NOT_FOUND,
      `${label} is not accessible: ${declared} (${e.code || e.message})`);
  }
  if (!stat.isDirectory()) {
    throw new SandboxError(CODES.WORKSPACE_NOT_DIRECTORY, `${label} is not a directory: ${declared}`);
  }
  return abs;
}

function exclusionReason(relPosix, { includeDependencies, exclude }) {
  const segments = relPosix.split('/');
  const base = segments[segments.length - 1];
  if (segments.includes('.git')) return SEED_EXCLUSION_REASONS.VCS_DIR;
  if (segments.includes('.scopegrain')) return SEED_EXCLUSION_REASONS.OPERATIONAL_STATE;
  if (!includeDependencies && segments.includes('node_modules')) {
    return SEED_EXCLUSION_REASONS.DEPENDENCY_NOT_INCLUDED;
  }
  for (const prefix of exclude) {
    if (relPosix === prefix || relPosix.startsWith(`${prefix}/`)) {
      return SEED_EXCLUSION_REASONS.CALLER_EXCLUDED;
    }
  }
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
    return SEED_EXCLUSION_REASONS.SECRET_FILE;
  }
  if (/\.(pem|key|p12|pfx)$/.test(base) || base === 'id_rsa' || base.startsWith('id_rsa.')
    || base === 'credentials' || base.startsWith('credentials.')) {
    return SEED_EXCLUSION_REASONS.CREDENTIAL_FILE;
  }
  return null;
}

async function hashFile(abs) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolvePromise, rejectPromise) => {
    const stream = fs.createReadStream(abs);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', rejectPromise);
    stream.on('end', resolvePromise);
  });
  return hash.digest('hex');
}

function relPosixOf(rootAbs, abs) {
  return path.relative(rootAbs, abs).split(path.sep).join('/');
}

/**
 * Walk a tree applying typed exclusions. `onLimit(count, bytes)` is
 * invoked after each collected file so callers can fail preflight
 * before anything is copied. Symlinks are recorded, never followed.
 */
async function walkTree(rootAbs, { includeDependencies, exclude, onFile, onLimit }) {
  const excluded = [];
  const files = [];
  let totalBytes = 0;
  async function walk(dirAbs) {
    const entries = await fsp.readdir(dirAbs, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const abs = path.join(dirAbs, entry.name);
      const rel = relPosixOf(rootAbs, abs);
      if (entry.isSymbolicLink()) {
        excluded.push({ path: rel, reason: SEED_EXCLUSION_REASONS.SYMLINK });
        continue;
      }
      const reason = exclusionReason(rel, { includeDependencies, exclude });
      if (reason !== null) {
        excluded.push({ path: rel, reason });
        continue;
      }
      if (entry.isDirectory()) {
        await walk(abs);
      } else if (entry.isFile()) {
        const { size } = await fsp.stat(abs);
        const record = { path: rel, abs, size };
        files.push(record);
        totalBytes += size;
        onLimit?.(files.length, totalBytes);
        if (onFile) await onFile(record);
      } else {
        excluded.push({ path: rel, reason: SEED_EXCLUSION_REASONS.SPECIAL_FILE });
      }
    }
  }
  await walk(rootAbs);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  excluded.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, excluded, totalBytes };
}

function seedLimitError(maxFiles, maxBytes, count, bytes) {
  return new SandboxError(
    CODES.SEED_LIMIT_EXCEEDED,
    `seed exceeds declared limits (maxFiles=${maxFiles}, maxBytes=${maxBytes}; `
    + `found files>=${count}, bytes>=${bytes}); nothing was copied`);
}

/**
 * Preflight a seed: collect the copy plan for `sourceAbs` under the
 * normalized seed options. Throws SEED_LIMIT_EXCEEDED before any copy.
 */
export async function planSeed(sourceAbs, options) {
  const { files, excluded, totalBytes } = await walkTree(sourceAbs, {
    includeDependencies: options.includeDependencies,
    exclude: options.exclude,
    onLimit: (count, bytes) => {
      if (count > options.maxFiles || bytes > options.maxBytes) {
        throw seedLimitError(options.maxFiles, options.maxBytes, count, bytes);
      }
    },
  });
  return { files, excluded, totalBytes, fileCount: files.length };
}

async function stageCopy(planFiles, stagingAbs, makeError, label) {
  // Returns manifest entries [{path, size, sha256}] verified post-copy.
  const entries = [];
  for (const file of planFiles) {
    const stagedAbs = path.join(stagingAbs, ...file.path.split('/'));
    await fsp.mkdir(path.dirname(stagedAbs), { recursive: true });
    await fsp.copyFile(file.abs, stagedAbs);
    const [{ size }, sha256] = await Promise.all([fsp.stat(stagedAbs), hashFile(stagedAbs)]);
    if (size !== file.size || (file.sha256 !== undefined && sha256 !== file.sha256)) {
      throw makeError(`${label} verification failed for ${file.path} (source changed during copy?)`);
    }
    entries.push({ path: file.path, size, sha256 });
  }
  return entries;
}

function copyFailed(code, label, cause) {
  const detail = cause && cause.code ? cause.code : (cause && cause.message) || 'unknown';
  return new SandboxError(code, `${label} failed (${detail}); staging was cleaned up`);
}

/**
 * Apply a seed plan: stage next to the destination, verify, then move
 * top-level entries into the empty destination. On any failure the
 * staging tree and already-moved entries are removed.
 * @returns {Promise<Array<{path, size, sha256}>>} manifest file entries
 */
export async function applySeed(plan, destinationAbs) {
  const stagingAbs = `${destinationAbs}.sg-seed-staging-${crypto.randomUUID()}`;
  const moved = [];
  try {
    await fsp.mkdir(stagingAbs, { recursive: true });
    const entries = await stageCopy(plan.files, stagingAbs, (m) => new SandboxError(CODES.SEED_COPY_FAILED, m), 'seed copy');
    const topLevel = (await fsp.readdir(stagingAbs)).sort();
    for (const name of topLevel) {
      await fsp.rename(path.join(stagingAbs, name), path.join(destinationAbs, name));
      moved.push(name);
    }
    await fsp.rm(stagingAbs, { recursive: true, force: true });
    return entries;
  } catch (e) {
    for (const name of moved) {
      await fsp.rm(path.join(destinationAbs, name), { recursive: true, force: true }).catch(() => {});
    }
    await fsp.rm(stagingAbs, { recursive: true, force: true }).catch(() => {});
    throw e instanceof SandboxError ? e : copyFailed(CODES.SEED_COPY_FAILED, 'seed copy', e);
  }
}

/**
 * Diff the current sandbox tree against the seed file map. Dependencies
 * (node_modules) and every typed exclusion never return to the host.
 * Throws SYNC_LIMIT_EXCEEDED before any copy when the change set does
 * not fit the declared bounds.
 */
export async function planSync(sandboxAbs, seedFileMap, options) {
  const hashed = new Map();
  const { excluded } = await walkTree(sandboxAbs, {
    includeDependencies: false,
    exclude: [],
    onFile: async (record) => {
      hashed.set(record.path, { ...record, sha256: await hashFile(record.abs) });
    },
  });
  const added = [];
  const modified = [];
  let unchangedCount = 0;
  let copyCount = 0;
  let copyBytes = 0;
  for (const record of [...hashed.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const seeded = seedFileMap.get(record.path);
    if (!seeded) {
      added.push(record);
      copyCount += 1;
      copyBytes += record.size;
    } else if (seeded.size !== record.size || seeded.sha256 !== record.sha256) {
      modified.push(record);
      copyCount += 1;
      copyBytes += record.size;
    } else {
      unchangedCount += 1;
    }
  }
  // Seeded paths under a sync-excluded subtree (node_modules, secrets…)
  // are outside the scan by declaration: never reported as deleted.
  const deleted = [...seedFileMap.keys()]
    .filter((p) => !hashed.has(p)
      && exclusionReason(p, { includeDependencies: false, exclude: [] }) === null)
    .sort();
  if (copyCount > options.maxFiles || copyBytes > options.maxBytes) {
    throw new SandboxError(
      CODES.SYNC_LIMIT_EXCEEDED,
      `sync exceeds declared limits (maxFiles=${options.maxFiles}, maxBytes=${options.maxBytes}; `
      + `change set files=${copyCount}, bytes=${copyBytes}); host destination untouched`);
  }
  return {
    added, modified, deleted, unchangedCount, excluded,
    copyCount, copyBytes,
  };
}

/**
 * Apply a sync plan to an existing host destination: stage + verify,
 * back up files that will be overwritten, commit, and roll the backup
 * back on failure. Deletions are never applied (diff-only, declared).
 *
 * Rollback contract (review fix, task 416): each file is registered in
 * `committed` BEFORE its commit copy starts, so a mid-copy failure
 * (ENOSPC/EIO leaving partial bytes at the destination) is rolled back
 * like any committed file — prior host bytes restored from backup for
 * overwritten files, destination file removed for added ones — leaving
 * the host destination byte-identical to its pre-sync state; the
 * backup is deleted only after that restoration completes. A failed
 * restoration is never swallowed: the thrown SANDBOX_SYNC_COPY_FAILED
 * error carries `rollbackErrors` ([{path, code, message}]), retains
 * the backup at `rollbackBackupPath` for manual recovery, chains the
 * original failure as `cause`, and declares all of it in its message.
 *
 * @param {object} [hooks] - Declared test seam (not SyncOptions, not
 *   provider API; production callers never pass it):
 *   `hooks.copyFile(srcAbs, destAbs, file, phase)` substitutes the
 *   copies INTO the host destination (phase 'commit' | 'rollback'),
 *   letting tests inject a deterministic mid-copy failure.
 */
export async function applySync(plan, destinationAbs, hooks = {}) {
  const copyIntoDest = hooks?.copyFile ?? ((src, dest) => fsp.copyFile(src, dest));
  if (typeof copyIntoDest !== 'function') {
    throw invalidSync('applySync hooks.copyFile must be a function when declared');
  }
  const toCopy = [...plan.added, ...plan.modified].sort((a, b) => (a.path < b.path ? -1 : 1));
  if (toCopy.length === 0) return { copied: 0, bytes: 0 };
  const stagingAbs = `${destinationAbs}.sg-sync-staging-${crypto.randomUUID()}`;
  const backupAbs = `${destinationAbs}.sg-sync-backup-${crypto.randomUUID()}`;
  const overwritten = [];
  const committed = [];
  try {
    // A directory sitting where a file must land fails preflight-clean.
    for (const file of toCopy) {
      const destAbs = path.join(destinationAbs, ...file.path.split('/'));
      try {
        if ((await fsp.stat(destAbs)).isDirectory()) {
          throw new SandboxError(
            CODES.SYNC_COPY_FAILED,
            `sync preflight: host path is a directory where file ${file.path} must land; nothing was copied`);
        }
      } catch (e) {
        if (e instanceof SandboxError) throw e;
        if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      }
    }
    await fsp.mkdir(stagingAbs, { recursive: true });
    await stageCopy(toCopy, stagingAbs, (m) => new SandboxError(CODES.SYNC_COPY_FAILED, m), 'sync copy');
    await fsp.mkdir(backupAbs, { recursive: true });
    for (const file of toCopy) {
      const destAbs = path.join(destinationAbs, ...file.path.split('/'));
      try {
        const backupFileAbs = path.join(backupAbs, ...file.path.split('/'));
        await fsp.mkdir(path.dirname(backupFileAbs), { recursive: true });
        await fsp.copyFile(destAbs, backupFileAbs);
        overwritten.push(file.path);
      } catch (e) {
        if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      }
    }
    for (const file of toCopy) {
      const destAbs = path.join(destinationAbs, ...file.path.split('/'));
      // Register BEFORE touching the destination: if the copy below
      // fails halfway, partial bytes are already at destAbs and this
      // file must be rolled back exactly like a completed commit.
      committed.push(file.path);
      await fsp.mkdir(path.dirname(destAbs), { recursive: true });
      await copyIntoDest(path.join(stagingAbs, ...file.path.split('/')), destAbs, file, 'commit');
    }
    await fsp.rm(stagingAbs, { recursive: true, force: true });
    await fsp.rm(backupAbs, { recursive: true, force: true });
    return { copied: toCopy.length, bytes: toCopy.reduce((sum, f) => sum + f.size, 0) };
  } catch (e) {
    // Roll back every registered file — including the one whose commit
    // copy failed halfway (registered before the copy starts): restore
    // backups where the host file pre-existed, remove files this sync
    // newly created otherwise. Rollback errors are collected, never
    // swallowed; the backup is deleted only once restoration (and
    // staging cleanup) completed without errors.
    const backedUp = new Set(overwritten);
    const rollbackErrors = [];
    const describe = (failure) => ({
      code: (failure && failure.code) || 'UNKNOWN',
      message: (failure && failure.message) || String(failure),
    });
    for (const rel of committed) {
      const parts = rel.split('/');
      const destAbs = path.join(destinationAbs, ...parts);
      try {
        if (backedUp.has(rel)) {
          await copyIntoDest(path.join(backupAbs, ...parts), destAbs, { path: rel }, 'rollback');
        } else {
          await fsp.rm(destAbs, { force: true });
        }
      } catch (restoreErr) {
        rollbackErrors.push({ path: rel, ...describe(restoreErr) });
      }
    }
    try {
      await fsp.rm(stagingAbs, { recursive: true, force: true });
    } catch (cleanupErr) {
      rollbackErrors.push({ path: stagingAbs, ...describe(cleanupErr) });
    }
    if (rollbackErrors.length === 0) {
      try {
        await fsp.rm(backupAbs, { recursive: true, force: true });
      } catch (backupErr) {
        rollbackErrors.push({ path: backupAbs, ...describe(backupErr) });
      }
    }
    const failure = e instanceof SandboxError ? e : copyFailed(CODES.SYNC_COPY_FAILED, 'sync copy', e);
    if (failure !== e) failure.cause = e;
    if (rollbackErrors.length > 0) {
      failure.rollbackErrors = rollbackErrors;
      failure.rollbackBackupPath = backupAbs;
      failure.message += `; rollback incomplete for ${rollbackErrors.map((x) => x.path).join(', ')} `
        + `(see rollbackErrors); prior-content backup retained at ${backupAbs}`;
    }
    throw failure;
  }
}
