// SPDX-License-Identifier: Apache-2.0
// Provider-neutral sandbox job interface (task 372).
//
// A *provider* runs declared jobs inside a declared workspace (cwd or git
// worktree) and reports a typed terminal result. The interface is
// deliberately free of any host coupling: no HTTP clients, no OpenCode
// imports, no agent-session concepts — a provider is an adapter between
// this contract and an execution substrate (OS processes locally;
// containers or remote hosts behind the same shape later).
//
// Provider contract — every method is async and NEVER throws
// synchronously: validation failures reject with a SandboxError carrying
// a stable `code`. Methods:
//
//   create(spec)            -> SandboxHandle   (register a workspace)
//   seed(handle, options)   -> SeedManifest    (task 416, additive:
//                                host-side snapshot of a declared source
//                                tree into the handle workspace)
//   exec(handle, job)       -> JobResult       (run one declared job)
//   pause(handle)           -> void            (freeze a live sandbox)
//   checkpoint(handle)      -> CheckpointRef   (durable snapshot ref)
//   restore(handle, ref)    -> SandboxHandle   (resume from a ref)
//   sync(handle, options)   -> SyncResult      (task 416: controlled
//                                unidirectional sandbox -> host sync of
//                                the diff against the seed manifest;
//                                providers without host-side file access
//                                still reject it typed)
//   destroy(handle)         -> { id, destroyed: true }
//
// JobResult is a *terminal* outcome, not an exception: spawn failures
// (ENOENT) and timeouts resolve with their declared status so callers
// branch on data. Only contract violations (bad spec, unknown handle,
// unsupported operation) reject.
//
// Terminal semantics are the ones verified on win32 by spike 367
// (resources/experimental/references/opencode-backend-executor.md):
// spawn -> wait 'close' (stdio fully flushed) -> on timeout kill the
// process TREE (taskkill /PID <pid> /T /F on win32) -> poll pid death.
// A killed child on win32 reports code 1 and signal null; providers must
// surface the code verbatim and never invent POSIX signal names there.

// --- errors ------------------------------------------------------------

export class SandboxError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export const SANDBOX_ERROR_CODES = Object.freeze({
  INVALID_SPEC: 'SANDBOX_INVALID_SPEC',
  INVALID_JOB: 'SANDBOX_INVALID_JOB',
  WORKSPACE_NOT_FOUND: 'SANDBOX_WORKSPACE_NOT_FOUND',
  WORKSPACE_NOT_DIRECTORY: 'SANDBOX_WORKSPACE_NOT_DIRECTORY',
  HANDLE_NOT_FOUND: 'SANDBOX_HANDLE_NOT_FOUND',
  HANDLE_EXISTS: 'SANDBOX_HANDLE_EXISTS',
  PROVIDER_NOT_IMPLEMENTED: 'SANDBOX_PROVIDER_NOT_IMPLEMENTED',
  OPERATION_NOT_SUPPORTED: 'SANDBOX_OPERATION_NOT_SUPPORTED',
  // Task 416 (additive): seed/sync of a workspace into/out of a sandbox.
  SEED_INVALID_SPEC: 'SANDBOX_SEED_INVALID_SPEC',
  SEED_LIMIT_EXCEEDED: 'SANDBOX_SEED_LIMIT_EXCEEDED',
  SEED_DESTINATION_NOT_EMPTY: 'SANDBOX_SEED_DESTINATION_NOT_EMPTY',
  SEED_REQUIRED: 'SANDBOX_SEED_REQUIRED',
  SEED_COPY_FAILED: 'SANDBOX_SEED_COPY_FAILED',
  SYNC_INVALID_SPEC: 'SANDBOX_SYNC_INVALID_SPEC',
  SYNC_LIMIT_EXCEEDED: 'SANDBOX_SYNC_LIMIT_EXCEEDED',
  SYNC_COPY_FAILED: 'SANDBOX_SYNC_COPY_FAILED',
});

// --- declared shapes (JSDoc typedefs; this layer is plain ESM) ---------

/**
 * @typedef {object} SandboxSpec
 * @property {string} [id] - Caller-chosen handle id; generated when absent.
 * @property {string} [cwd] - Declared workspace directory (absolute or
 *   relative to the caller's cwd). Exactly one of cwd/worktree is required.
 * @property {string} [worktree] - Declared git worktree; alias of cwd and
 *   takes precedence when both are present.
 * @property {Object<string, string|null>} [env] - Environment defaults for
 *   every job in this sandbox. A null value deletes the variable.
 * @property {string[]} [egress] - Declared network egress allowlist
 *   (hostnames/patterns). Recorded on the handle; enforcement belongs to
 *   providers that can restrict egress (containers/remote). The local
 *   process provider declares plainly that it does NOT enforce this.
 */

/**
 * @typedef {object} JobSpec
 * @property {string} command - Executable name or path. Passed to spawn
 *   verbatim with argv; never interpreted by a shell.
 * @property {string[]} [args] - Literal argv entries.
 * @property {string} [cwd] - Job working directory; resolved against the
 *   handle workspace when relative. Defaults to the handle workspace.
 * @property {Object<string, string|null>} [env] - Per-job environment
 *   overrides over the sandbox defaults (null deletes a variable).
 * @property {number} [timeoutMs] - Wall-clock limit. On expiry the whole
 *   process tree is killed and pid death is polled before resolving.
 *   Defaults to DEFAULT_JOB_TIMEOUT_MS.
 * @property {number} [maxOutputBytes] - Per-stream (stdout/stderr)
 *   capture bound; excess is dropped and `truncated` is set. Defaults to
 *   DEFAULT_MAX_OUTPUT_BYTES.
 */

/**
 * @typedef {object} JobResult
 * @property {'exited'|'timeout'|'spawn-error'} status - Terminal state.
 * @property {number|null} code - Exit code verbatim from 'close' (1 for a
 *   tree-killed child on win32); null when the process never spawned.
 * @property {string|null} signal - Signal verbatim from 'close'; always
 *   null on win32.
 * @property {string} stdout - Captured stdout (bounded, utf8).
 * @property {string} stderr - Captured stderr (bounded, utf8).
 * @property {boolean} truncated - True when capture hit maxOutputBytes.
 * @property {boolean} timedOut - True when the timeout fired.
 * @property {string|null} errorCode - Spawn failure code (e.g. 'ENOENT').
 * @property {number|null} pid - Child pid when spawned.
 * @property {string} startedAt - ISO start timestamp.
 * @property {string} finishedAt - ISO finish timestamp.
 * @property {number} durationMs - Wall-clock duration.
 */

/**
 * @typedef {object} SeedOptions
 * @property {string} source - Declared source tree (repo) to snapshot;
 *   relative paths resolve against the handle workspace.
 * @property {boolean} [includeDependencies] - Copy dependency dirs
 *   (node_modules) into the snapshot. Default false: they are excluded
 *   with a typed reason in the manifest.
 * @property {string[]} [exclude] - Extra relative POSIX path prefixes to
 *   exclude (typed `caller-excluded` in the manifest).
 * @property {number} [maxFiles] - Declared file-count bound for the
 *   snapshot; exceeding it rejects before anything is copied.
 * @property {number} [maxBytes] - Declared total-bytes bound, same rule.
 */

/**
 * @typedef {object} SeedManifest
 * @property {number} version
 * @property {string} provider
 * @property {string} handleId
 * @property {string} source
 * @property {string} destination
 * @property {string} seededAt
 * @property {number} coldStartMs - Registered cold-start metric: wall
 *   time of the whole seed (preflight + copy + commit).
 * @property {number} durationMs - Same measurement, named as duration.
 * @property {number} fileCount
 * @property {number} totalBytes
 * @property {Array<{path: string, size: number, sha256: string}>} files
 * @property {Array<{path: string, reason: string}>} excluded
 * @property {{maxFiles: number, maxBytes: number, includeDependencies: boolean}} limits
 */

/**
 * @typedef {object} SyncOptions
 * @property {'from-sandbox'} direction - Only supported direction: the
 *   diff against the seed manifest returns to a declared host directory.
 *   `to-sandbox` rejects OPERATION_NOT_SUPPORTED (seed owns that way).
 * @property {string} destination - Existing host directory receiving
 *   added/modified files; relative paths resolve against the handle
 *   workspace. Deletions are reported in the diff, never applied.
 * @property {number} [maxFiles] - Bound on files to copy back.
 * @property {number} [maxBytes] - Bound on bytes to copy back.
 */

/**
 * @typedef {object} SandboxHandle
 * @property {string} id
 * @property {string} provider - Provider name ('local', 'docker', 'remote').
 * @property {string} cwd - Absolute resolved workspace.
 * @property {string} worktree - Alias of cwd for worktree-based callers.
 * @property {string[]} egress - Declared egress allowlist (may be empty).
 * @property {string} createdAt - ISO creation timestamp.
 */

export const DEFAULT_JOB_TIMEOUT_MS = 300000;
export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalidSpec(message) {
  return new SandboxError(SANDBOX_ERROR_CODES.INVALID_SPEC, message);
}

function invalidJob(message) {
  return new SandboxError(SANDBOX_ERROR_CODES.INVALID_JOB, message);
}

function validateEnvRecord(env, makeError, label) {
  if (env === undefined) return {};
  if (!isPlainRecord(env)) {
    throw makeError(`${label} env must be an object of string values`);
  }
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (!ENV_NAME_RE.test(name)) {
      throw makeError(`${label} env name is not a valid identifier: ${name}`);
    }
    if (value !== null && value !== undefined && typeof value !== 'string') {
      throw makeError(`${label} env ${name} must be a string or null`);
    }
    out[name] = value ?? null;
  }
  return out;
}

function validatePositiveInt(value, fallback, makeError, label) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw makeError(`${label} must be a positive integer`);
  }
  return value;
}

/**
 * Validate and normalize a SandboxSpec. Pure: performs no filesystem
 * access (workspace existence is the provider's create-time check).
 * @param {SandboxSpec} spec
 * @returns {{ id?: string, cwd?: string, worktree?: string,
 *   env: Object<string, string|null>, egress: string[] }}
 */
export function validateSandboxSpec(spec) {
  if (!isPlainRecord(spec)) {
    throw invalidSpec('sandbox spec must be an object');
  }
  const workspace = spec.worktree ?? spec.cwd;
  if (typeof workspace !== 'string' || workspace.trim() === '') {
    throw invalidSpec('sandbox spec requires a non-empty cwd or worktree');
  }
  if (workspace.includes('\0')) {
    throw invalidSpec('sandbox workspace must not contain NUL');
  }
  if (spec.id !== undefined
    && (typeof spec.id !== 'string' || spec.id.trim() === '')) {
    throw invalidSpec('sandbox id must be a non-empty string when declared');
  }
  let egress = [];
  if (spec.egress !== undefined) {
    if (!Array.isArray(spec.egress)
      || spec.egress.some((e) => typeof e !== 'string' || e.trim() === '')) {
      throw invalidSpec('sandbox egress must be an array of non-empty strings');
    }
    egress = [...spec.egress];
  }
  return {
    id: spec.id,
    cwd: spec.cwd,
    worktree: spec.worktree,
    env: validateEnvRecord(spec.env, invalidSpec, 'sandbox spec'),
    egress,
  };
}

/**
 * Validate and normalize a JobSpec against the declared defaults. Pure.
 * @param {JobSpec} job
 * @returns {{ command: string, args: string[], cwd?: string,
 *   env: Object<string, string|null>, timeoutMs: number,
 *   maxOutputBytes: number }}
 */
export function validateJobSpec(job) {
  if (!isPlainRecord(job)) {
    throw invalidJob('job spec must be an object');
  }
  if (typeof job.command !== 'string' || job.command.trim() === ''
    || job.command.includes('\0')) {
    throw invalidJob('job command must be a non-empty string');
  }
  let args = [];
  if (job.args !== undefined) {
    if (!Array.isArray(job.args)
      || job.args.some((a) => typeof a !== 'string' || a.includes('\0'))) {
      throw invalidJob('job args must be an array of strings');
    }
    args = [...job.args];
  }
  if (job.cwd !== undefined
    && (typeof job.cwd !== 'string' || job.cwd.trim() === ''
      || job.cwd.includes('\0'))) {
    throw invalidJob('job cwd must be a non-empty string when declared');
  }
  return {
    command: job.command,
    args,
    cwd: job.cwd,
    env: validateEnvRecord(job.env, invalidJob, 'job'),
    timeoutMs: validatePositiveInt(
      job.timeoutMs, DEFAULT_JOB_TIMEOUT_MS, invalidJob, 'job timeoutMs'),
    maxOutputBytes: validatePositiveInt(
      job.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES, invalidJob,
      'job maxOutputBytes'),
  };
}
