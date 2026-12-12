// SPDX-License-Identifier: Apache-2.0
// Local sandbox provider (task 372): a real OS-process adapter on the
// lifecycle semantics verified on win32 by spike 367 — spawn, wait on
// 'close' (stdio flushed), on timeout kill the process TREE
// (taskkill /PID <pid> /T /F on win32; SIGKILL off it), then poll pid
// death before resolving. No POSIX signal names are assumed on win32:
// a killed child surfaces code 1, signal null, verbatim.
//
// Environment: jobs inherit only an allowlist of the parent environment
// (the same class of variables verify-commands shares with spawned
// helpers: PATH/temp/shell resolution), plus env declared on the
// sandbox spec and the job. Parent credential-bearing variables and
// GIT_* redirection vars never reach a job — git credentials stay on
// the host, per the task 372 contract.
//
// Declared limitations of this provider (no silent emulation):
// - egress declared on the spec is recorded on the handle but NOT
//   enforced: a local process cannot have its network restricted here.
// - pause/checkpoint/restore/sync reject SANDBOX_OPERATION_NOT_SUPPORTED:
//   a run-to-completion process workspace has no container lifecycle to
//   freeze or snapshot in this slice.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  SANDBOX_ERROR_CODES, SandboxError, validateJobSpec, validateSandboxSpec,
} from './sandbox.mjs';

const IS_WIN = process.platform === 'win32';
const DEATH_POLL_MS = 50;
const DEATH_BUDGET_MS = 3000;

// Parent variables a job may inherit: executable/temp/shell resolution
// only. Everything else (tokens, keys, cloud credentials, GIT_*) stays
// on the host unless the caller declares it explicitly per job.
const JOB_ENV_ALLOWLIST = [
  'PATH', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERPROFILE',
  'USER', 'LOGNAME', 'SystemRoot', 'SystemDrive', 'OS', 'ComSpec',
  'windir',
  'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'SHELL', 'TERM', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR',
];

function jobEnv(specEnv, jobEnvOverrides) {
  const env = {};
  for (const name of JOB_ENV_ALLOWLIST) {
    const value = process.env[name];
    if (typeof value === 'string') env[name] = value;
  }
  for (const layer of [specEnv, jobEnvOverrides]) {
    for (const [name, value] of Object.entries(layer)) {
      if (value === null) delete env[name];
      else env[name] = value;
    }
  }
  return env;
}

function resolveWorkspace(declared) {
  const abs = path.resolve(declared);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
      throw new SandboxError(
        SANDBOX_ERROR_CODES.WORKSPACE_NOT_FOUND,
        `sandbox workspace does not exist: ${declared}`);
    }
    throw new SandboxError(
      SANDBOX_ERROR_CODES.WORKSPACE_NOT_FOUND,
      `sandbox workspace is not accessible: ${declared} (${e.code || e.message})`);
  }
  if (!stat.isDirectory()) {
    throw new SandboxError(
      SANDBOX_ERROR_CODES.WORKSPACE_NOT_DIRECTORY,
      `sandbox workspace is not a directory: ${declared}`);
  }
  return abs;
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function pollPidDead(pid, budgetMs = DEATH_BUDGET_MS) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return true;
    await new Promise((r) => setTimeout(() => r(undefined), DEATH_POLL_MS));
  }
  return !pidAlive(pid);
}

// Kill the whole tree. On win32, child.kill() alone would orphan
// grandchildren (spike 367, tree-kill case); taskkill /T /F walks the
// tree. Off win32 there is no tree primitive here beyond SIGKILL.
function killTree(child) {
  return new Promise((resolve) => {
    const pid = child.pid;
    if (!Number.isInteger(pid) || pid <= 0) {
      resolve(undefined);
      return;
    }
    if (IS_WIN) {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore', shell: false,
      });
      killer.on('error', () => resolve(undefined));
      killer.on('close', () => resolve(undefined));
      return;
    }
    try { process.kill(-pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    resolve(undefined);
  });
}

function unsupported(op) {
  return new SandboxError(
    SANDBOX_ERROR_CODES.OPERATION_NOT_SUPPORTED,
    `local sandbox provider does not support ${op} in this slice; `
    + 'container/remote providers own lifecycle snapshots');
}

/**
 * Create the local OS-process sandbox provider.
 * @returns {object} Provider implementing the sandbox.mjs contract.
 */
export function createLocalSandboxProvider() {
  // Live handles only: id -> { handle, specEnv }. destroy() removes the
  // entry; exec() on a removed or foreign id rejects HANDLE_NOT_FOUND.
  const registry = new Map();

  function lookup(handle) {
    const id = handle && typeof handle === 'object' ? handle.id : undefined;
    const entry = typeof id === 'string' ? registry.get(id) : undefined;
    if (!entry) {
      throw new SandboxError(
        SANDBOX_ERROR_CODES.HANDLE_NOT_FOUND,
        `unknown sandbox handle: ${String(id)}`);
    }
    return entry;
  }

  async function create(spec) {
    const normalized = validateSandboxSpec(spec);
    const declared = normalized.worktree ?? normalized.cwd;
    const cwd = resolveWorkspace(declared);
    const id = normalized.id ?? crypto.randomUUID();
    if (registry.has(id)) {
      throw new SandboxError(
        SANDBOX_ERROR_CODES.HANDLE_EXISTS,
        `sandbox handle already exists: ${id}`);
    }
    const handle = {
      id,
      provider: 'local',
      cwd,
      worktree: cwd,
      egress: normalized.egress,
      createdAt: new Date().toISOString(),
    };
    registry.set(id, { handle, specEnv: normalized.env });
    return { ...handle };
  }

  async function exec(handle, job) {
    const entry = lookup(handle);
    const spec = validateJobSpec(job);
    const jobCwd = spec.cwd === undefined
      ? entry.handle.cwd
      : resolveWorkspace(path.resolve(entry.handle.cwd, spec.cwd));
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(spec.command, spec.args, {
          cwd: jobCwd,
          env: jobEnv(entry.specEnv, spec.env),
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        resolve({
          status: 'spawn-error', code: null, signal: null,
          stdout: '', stderr: '', truncated: false, timedOut: false,
          errorCode: (e && e.code) || 'SPAWN_ERROR', pid: null,
          startedAt, finishedAt: new Date().toISOString(),
          durationMs: Date.now() - started,
        });
        return;
      }
      const outChunks = [];
      const errChunks = [];
      let outLen = 0;
      let errLen = 0;
      let truncated = false;
      const push = (chunks, len, chunk) => {
        const room = spec.maxOutputBytes - len;
        if (room <= 0) {
          truncated = true;
          return len;
        }
        if (chunk.length > room) {
          truncated = true;
          chunks.push(chunk.subarray(0, room));
          return len + room;
        }
        chunks.push(chunk);
        return len + chunk.length;
      };
      child.stdout?.on('data', (c) => { outLen = push(outChunks, outLen, c); });
      child.stderr?.on('data', (c) => { errLen = push(errChunks, errLen, c); });

      let settled = false;
      let timedOut = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ...result,
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
          truncated,
          timedOut,
          startedAt,
          pid: Number.isInteger(child.pid) ? child.pid : null,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - started,
        });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        void killTree(child);
      }, spec.timeoutMs);
      timer.unref?.();

      child.once('error', (e) => {
        finish({
          status: 'spawn-error', code: null, signal: null,
          errorCode: (e && e.code) || 'SPAWN_ERROR',
        });
      });
      child.once('close', (code, signal) => {
        const base = {
          status: timedOut ? 'timeout' : 'exited',
          code: code ?? null,
          signal: signal ?? null,
          errorCode: null,
        };
        if (timedOut) {
          // Resolve only after death is confirmed (or the poll budget
          // is exhausted): a timeout result must never leave a live,
          // unaccounted process behind.
          void pollPidDead(child.pid).then(() => finish(base));
          return;
        }
        finish(base);
      });
    });
  }

  async function pause() {
    throw unsupported('pause');
  }

  async function checkpoint() {
    throw unsupported('checkpoint');
  }

  async function restore() {
    throw unsupported('restore');
  }

  async function sync() {
    throw unsupported('sync');
  }

  async function destroy(handle) {
    const entry = lookup(handle);
    registry.delete(entry.handle.id);
    return { id: entry.handle.id, destroyed: true };
  }

  return {
    name: 'local',
    create,
    exec,
    pause,
    checkpoint,
    restore,
    sync,
    destroy,
  };
}
