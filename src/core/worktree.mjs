// SPDX-License-Identifier: Apache-2.0
// Pure-git worktree management (task 357): create/list/remove/sync over
// `git worktree`, with NO host-session creation. Mutations preview by
// default (the CLI layer adds --apply) and re-plan under a verified
// lock file in the git common dir, so concurrent Scopegrain worktree
// operations serialize across checkouts of the same repository.
//
// Protections (Mission Control-style cleanup guards, adapted to our
// records): removal refuses a dirty worktree (uncommitted or untracked
// entries, excluding the .opencode artifact this surface injected) and
// a worktree associated with non-terminal task/plan work. Association
// is an explicit registry entry (see readRegistry): `create --task` /
// `--plan` record it; task/plan state is re-read from the operational
// stores at removal time, never cached as a snapshot verdict.
//
// .opencode inheritance: a linked worktree starts from a fresh branch
// checkout, which lacks untracked canonical config. When the canonical
// checkout carries an untracked `.opencode`, create mirrors it in:
// symlink on POSIX, recursive copy on Windows (symlinks/junctions need
// privilege there; the copy is the documented degradation). A tracked
// `.opencode` already arrives with the checkout and is never touched.
// `sync` refreshes that mirror from the canonical checkout.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  renameSyncWithRetry, writeFileExclusive,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import {
  assertNoSymlinkChain, assertOperationalWritable, resolveInside,
  resolveOperationalForContext,
} from './paths.mjs';
import { terminalStates } from './policy.mjs';
import { listPlans } from './plans.mjs';
import { listTasks } from './tasks.mjs';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GIT_TIMEOUT_MS = 30000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const SYNC_MAX_FILES = 5000;
const SYNC_MAX_BYTES = 64 * 1024 * 1024;
const LOCK_NAME = 'scopegrain-worktree.lock';
const INHERITED_MODES = new Set(['copy', 'symlink', 'copy-fallback']);

// --- git invocation ---------------------------------------------------
// argv-array spawn with shell:false (no shell ever interprets paths or
// branch names) and a bounded timeout/output. GIT_* environment is
// stripped so an inherited GIT_DIR/GIT_WORK_TREE cannot redirect the
// repository. On Windows `git` resolves to git.exe on PATH; when only a
// .cmd shim is present spawn fails and we degrade with GIT_NOT_FOUND.

function gitEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('GIT_')) env[k] = v;
  }
  return env;
}

function summarize(text) {
  return String(text || '').split('\n').map((s) => s.trim())
    .filter(Boolean).slice(0, 3).join(' | ').slice(0, 300);
}

export function runGitTry(cwd, args, timeoutMs = GIT_TIMEOUT_MS) {
  let r;
  try {
    r = spawnSync('git', args, {
      cwd, shell: false, windowsHide: true, encoding: 'utf8',
      timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, env: gitEnv(),
    });
  } catch (e) {
    throw err('GIT_FAILED',
      `could not run git ${args[0] || ''}: ${e.code || e.message}`);
  }
  if (r.error) {
    if (r.error.code === 'ENOENT' || r.error.code === 'EINVAL') {
      throw err('GIT_NOT_FOUND',
        'git executable not found on PATH (or only available as a shell '
        + 'shim); worktree commands are unavailable until Git for '
        + 'Windows provides git.exe — no shell fallback is attempted');
    }
    if (r.error.code === 'ETIMEDOUT') {
      throw err('GIT_TIMEOUT',
        `git ${args[0] || ''} timed out after ${timeoutMs}ms`);
    }
    throw err('GIT_FAILED',
      `could not run git ${args[0] || ''}: ${r.error.code}`);
  }
  return {
    status: r.status ?? -1,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
  };
}

function runGit(cwd, args, timeoutMs) {
  const r = runGitTry(cwd, args, timeoutMs);
  if (r.status !== 0) {
    throw err('GIT_FAILED',
      `git ${args.join(' ')} failed (exit ${r.status}): `
      + `${summarize(r.stderr || r.stdout) || 'no output'}`);
  }
  return r.stdout.trim();
}

function assertGitRepo(ctx) {
  const probe = runGitTry(ctx.projectRoot, ['--version']);
  if (probe.status !== 0) {
    throw err('GIT_NOT_FOUND',
      'git --version failed; worktree commands are unavailable');
  }
  const inside = runGitTry(ctx.projectRoot,
    ['rev-parse', '--is-inside-work-tree']);
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
    throw err('NOT_A_GIT_REPO',
      'project is not inside a git work tree; initialize git in the '
      + 'project (git init) before using worktree commands');
  }
}

// `git worktree list --porcelain`: blank-line separated blocks; the
// first block is always the main (canonical) worktree.
function parseWorktreeList(text) {
  const entries = [];
  let current = null;
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      if (current) entries.push(current);
      current = null;
      continue;
    }
    if (!current) current = { path: null, head: null, branch: null,
      locked: false, prunable: false };
    const sp = line.indexOf(' ');
    const key = sp === -1 ? line : line.slice(0, sp);
    const value = sp === -1 ? '' : line.slice(sp + 1);
    // git prints forward slashes even on Windows; normalize once here
    // so every downstream path comparison sees platform separators.
    if (key === 'worktree') current.path = path.resolve(value);
    else if (key === 'HEAD') current.head = value;
    else if (key === 'branch') {
      current.branch = value.startsWith('refs/heads/')
        ? value.slice('refs/heads/'.length) : value;
    } else if (key === 'detached') current.branch = null;
    else if (key === 'locked') current.locked = true;
    else if (key === 'prunable') current.prunable = true;
  }
  if (current) entries.push(current);
  return entries.filter((e) => e.path);
}

function repoInfo(ctx) {
  assertGitRepo(ctx);
  const entries = parseWorktreeList(
    runGit(ctx.projectRoot, ['worktree', 'list', '--porcelain']));
  if (entries.length === 0) {
    throw err('NOT_A_GIT_REPO', 'git reports no worktrees for this repo');
  }
  const commonRaw = runGit(ctx.projectRoot,
    ['rev-parse', '--git-common-dir']);
  const commonDir = path.isAbsolute(commonRaw)
    ? commonRaw : path.resolve(ctx.projectRoot, commonRaw);
  return {
    entries,
    canonicalRoot: entries[0].path,
    commonDir,
    lockAbs: path.join(commonDir, LOCK_NAME),
  };
}

function withWorktreeLock(info, fn) {
  const lock = acquireVerifiedLock(info.lockAbs, 'WORKTREE_LOCKED',
    'another worktree operation holds the git worktree lock '
    + `(${LOCK_NAME}); retry when it finishes`);
  let result;
  let failure;
  let failed = false;
  try {
    result = fn();
  } catch (e) {
    failed = true;
    failure = e;
  }
  try {
    releaseVerifiedLock(lock);
  } catch {
    // A replaced/removed lock while we held it is surfaced by the next
    // acquirer; never mask the operation result with a release error.
  }
  if (failed) throw failure;
  return result;
}

// --- registry (name/path/branch + associations + inheritance) ---------

function registryAbs(ctx) {
  // Operational root (724): the registry lives under paths.state.
  return resolveInside(resolveOperationalForContext(ctx).rootAbs,
    `${ctx.config.paths.state}/worktrees.json`, 'paths.state');
}

function readRegistry(ctx) {
  const abs = registryAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) return { schemaVersion: 1, worktrees: [] };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('WORKTREE_REGISTRY_MALFORMED',
      'worktree registry is not a regular file');
  }
  const limited = readFileLimited(abs, 1024 * 1024);
  if (limited.exceeded) {
    throw err('WORKTREE_REGISTRY_MALFORMED',
      'worktree registry exceeds 1MiB');
  }
  let doc;
  try {
    doc = JSON.parse(decodeUtf8Strict(
      limited.content, 'WORKTREE_REGISTRY_MALFORMED', 'worktree registry'));
  } catch (e) {
    if (e && e.code === 'WORKTREE_REGISTRY_MALFORMED') throw e;
    throw err('WORKTREE_REGISTRY_MALFORMED',
      'worktree registry contains malformed JSON');
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)
      || doc.schemaVersion !== 1 || !Array.isArray(doc.worktrees)
      || !doc.worktrees.every((w) => w !== null && typeof w === 'object'
        && typeof w.name === 'string' && typeof w.path === 'string'
        && typeof w.branch === 'string')) {
    throw err('WORKTREE_REGISTRY_MALFORMED',
      'worktree registry has an unexpected shape');
  }
  return doc;
}

function writeRegistry(ctx, doc) {
  assertOperationalWritable(resolveOperationalForContext(ctx),
    'worktree registry');
  const abs = registryAbs(ctx);
  mkdirpSync(path.dirname(abs));
  const tmp = `${abs}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  writeFileExclusive(tmp, JSON.stringify(doc, null, 2) + '\n');
  renameSyncWithRetry(tmp, abs);
}

function samePath(a, b) {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32'
    ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function registryByPath(doc, p) {
  return doc.worktrees.find((w) => samePath(w.path, p)) ?? null;
}

function upsertRegistry(ctx, entry) {
  const doc = readRegistry(ctx);
  doc.worktrees = doc.worktrees.filter((w) => !samePath(w.path, entry.path));
  doc.worktrees.push(entry);
  writeRegistry(ctx, doc);
}

function removeFromRegistry(ctx, p) {
  const doc = readRegistry(ctx);
  const next = doc.worktrees.filter((w) => !samePath(w.path, p));
  if (next.length !== doc.worktrees.length) {
    doc.worktrees = next;
    writeRegistry(ctx, doc);
  }
}

// --- validation helpers ----------------------------------------------

function validateName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)
      || name.includes('..') || name.endsWith('.') || name.length > 64) {
    throw err('INVALID_ARGS',
      `worktree name must be 1-64 chars of [A-Za-z0-9._-] starting with `
      + `alphanumeric and contain no '..': ${String(name)}`);
  }
  return name;
}

function validateBranchName(branch) {
  const r = runGitTry(process.cwd(),
    ['check-ref-format', '--branch', branch]);
  if (r.status !== 0) {
    throw err('INVALID_ARGS',
      `invalid git branch name: ${branch} (${summarize(r.stderr)})`);
  }
  return branch;
}

function branchExists(cwd, branch) {
  const r = runGitTry(cwd,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
  return r.status === 0;
}

// Resolve the create destination: default is a sibling of the canonical
// checkout (`<canonical>-<name>`), never inside the repository tree.
function resolveCreatePath(ctx, info, name, pathOpt) {
  let dest;
  if (pathOpt !== undefined) {
    if (typeof pathOpt !== 'string' || pathOpt.trim() === '') {
      throw err('INVALID_ARGS', '--path must be a non-empty path');
    }
    dest = path.resolve(pathOpt);
  } else {
    dest = `${info.canonicalRoot}-${name}`;
  }
  // Windows path hygiene: no trailing dot/space segment, no ADS colon
  // in the final segment (drive colon is fine — path.resolve kept it).
  const last = path.basename(dest);
  if (last !== last.trim() || last.endsWith('.') || last.includes(':')) {
    throw err('INVALID_PATH',
      `worktree path segment is not valid on this platform: ${dest}`);
  }
  const rel = path.relative(path.resolve(info.canonicalRoot), dest);
  if (rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..'
      && !path.isAbsolute(rel))) {
    throw err('INVALID_PATH',
      `worktree path must be outside the canonical checkout: ${dest}; `
      + 'nested worktrees inside the repo tree are refused');
  }
  const parent = path.dirname(dest);
  const pst = lstatOrNull(parent);
  if (!pst || !pst.isDirectory()) {
    throw err('INVALID_PATH',
      `parent directory of the worktree path does not exist: ${parent}`);
  }
  if (lstatOrNull(dest)) {
    throw err('WORKTREE_EXISTS',
      `destination already exists: ${dest}`);
  }
  return dest;
}

function resolveBase(cwd, baseOpt, canonicalRoot) {
  if (baseOpt !== undefined) {
    if (typeof baseOpt !== 'string' || baseOpt.trim() === '') {
      throw err('INVALID_ARGS', '--base must be a non-empty ref');
    }
    return baseOpt;
  }
  const r = runGitTry(canonicalRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name && name !== 'HEAD' ? name : 'HEAD';
}

// --- .opencode inheritance -------------------------------------------

function opencodeState(canonicalRoot, wtPath) {
  const source = path.join(canonicalRoot, '.opencode');
  const hasSource = (() => {
    const st = lstatOrNull(source);
    return !!st && st.isDirectory();
  })();
  if (!hasSource) return { mode: 'absent', source: null };
  if (wtPath) {
    const dest = path.join(wtPath, '.opencode');
    const st = lstatOrNull(dest);
    if (st) {
      if (st.isSymbolicLink()) return { mode: 'symlink', source };
      // Tracked content arrives with the checkout; an untracked dir in
      // a not-yet-registered worktree is reported as checkout too —
      // sync never overwrites existing destination content blindly.
      return { mode: 'checkout', source };
    }
  }
  return { mode: process.platform === 'win32' ? 'copy' : 'symlink',
    source };
}

function applyInheritance(source, wtPath) {
  const dest = path.join(wtPath, '.opencode');
  if (lstatOrNull(dest)) return 'checkout';
  if (process.platform === 'win32') {
    fs.cpSync(source, dest, { recursive: true });
    return 'copy';
  }
  try {
    fs.symlinkSync(source, dest, 'dir');
    return 'symlink';
  } catch {
    fs.cpSync(source, dest, { recursive: true });
    return 'copy-fallback';
  }
}

function trackedOpencode(wtPath) {
  const r = runGitTry(wtPath, ['ls-files', '--', '.opencode']);
  return r.status === 0 && r.stdout.trim() !== '';
}

// Bounded recursive content hash for copy-staleness checks.
function dirHash(dirAbs) {
  const hash = crypto.createHash('sha256');
  let files = 0;
  let bytes = 0;
  const walk = (rel) => {
    const abs = rel ? path.join(dirAbs, rel) : dirAbs;
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) {
      hash.update(`link:${rel}:${fs.readlinkSync(abs)}\n`);
      return;
    }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) {
        walk(rel ? `${rel}/${name}` : name);
      }
      return;
    }
    if (!st.isFile()) return;
    files += 1;
    bytes += st.size;
    if (files > SYNC_MAX_FILES || bytes > SYNC_MAX_BYTES) {
      throw err('WORKTREE_TOO_LARGE',
        `.opencode exceeds the sync inspection bound `
        + `(${SYNC_MAX_FILES} files / ${SYNC_MAX_BYTES} bytes); `
        + 'sync refuses to guess its staleness');
    }
    hash.update(`file:${rel}\n`);
    hash.update(fs.readFileSync(abs));
    hash.update('\n');
  };
  walk('');
  return hash.digest('hex');
}

// SEC-05 (task 534): remove ONLY the injected .opencode mirror, never
// following a symlink/junction substituted at the mirror path. The
// guarantee is made here with lstat instead of relying on rmSync's
// link handling, which varies across runtimes. Reuses the 532
// containment primitive (assertNoSymlinkChain) — no duplicated chain
// logic. Behavior by leaf type, chosen by recoverability:
// - leaf is a symlink/junction: unlink ONLY the link (unlink removes
//   the reparse point, never its target) and report the mirror
//   dropped. The flow is recoverable afterwards — remove proceeds to
//   `git worktree remove`, sync recreates the mirror — so no error.
// - leaf is a real directory: full-chain lstat re-verification, then
//   the historical recursive rm.
// - leaf is any other non-directory (e.g. a planted regular file):
//   non-recursive rm (unlink equivalent; cannot escape the root).
// - any INTERMEDIATE segment (the worktree root included) is a link:
//   assertNoSymlinkChain raises SYMLINK_REJECTED and nothing is
//   deleted — the root is git's directory, never ours to unlink.
// Residual TOCTOU, same caveat as 532's mkdirpVerified: without
// openat2/O_NOFOLLOW a segment swapped between the final lstat and
// the rm can still race the operation; the check narrows the window
// to the operation itself and makes the planted substitution fail
// closed (or unlink-only) instead of recursing through the link.
function removeInheritedMirror(wtPath, dest) {
  const st = lstatOrNull(dest);
  if (!st) return false;
  const root = path.resolve(wtPath);
  // Chain ABOVE the leaf must be link-free (root included). The leaf
  // itself is handled by the unlink-only branch below, so verify the
  // parent chain here; assertNoSymlinkChain(root, dest) would also
  // reject the leaf.
  assertNoSymlinkChain(root, path.dirname(path.resolve(dest)));
  if (st.isSymbolicLink()) {
    fs.unlinkSync(dest);
    return true;
  }
  if (!st.isDirectory()) {
    fs.rmSync(dest, { force: true });
    return true;
  }
  assertNoSymlinkChain(root, dest);
  fs.rmSync(dest, { recursive: true, force: true });
  return true;
}

// Remove ONLY our injected .opencode artifact (never tracked content)
// so `git worktree remove` does not refuse on our own mirror.
function dropInjectedOpencode(wtPath, mode) {
  if (!INHERITED_MODES.has(mode)) return false;
  if (trackedOpencode(wtPath)) return false;
  const dest = path.join(wtPath, '.opencode');
  const st = lstatOrNull(dest);
  if (!st) return false;
  // Containment: the resolved target stays inside the worktree root.
  const root = path.resolve(wtPath);
  const resolved = path.resolve(dest);
  if (resolved !== path.join(root, '.opencode')) return false;
  return removeInheritedMirror(wtPath, dest);
}

// --- status / blockers -------------------------------------------------

function dirtyEntries(wtPath, { filterInherited }) {
  const r = runGitTry(wtPath,
    ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (r.status !== 0) {
    throw err('GIT_FAILED',
      `git status failed in ${wtPath}: ${summarize(r.stderr)}`);
  }
  const entries = [];
  for (const rec of r.stdout.split('\0')) {
    if (!rec) continue;
    const p = rec.slice(3);
    if (filterInherited
        && (p === '.opencode' || p.startsWith('.opencode/'))) continue;
    entries.push(p);
  }
  return entries;
}

function associationBlockers(ctx, entry) {
  const blocked = [];
  const notes = [];
  const terminal = new Set(terminalStates());
  let tasks = null;
  const taskState = (id) => {
    tasks ??= listTasks(ctx).tasks;
    const t = tasks.find((c) => c.id.toLowerCase() === String(id).toLowerCase());
    return t ? { state: t.state, slug: t.slug ?? null } : null;
  };
  if (entry.taskId) {
    const found = taskState(entry.taskId);
    if (!found) {
      notes.push({ kind: 'association-unresolved', taskId: entry.taskId });
    } else if (!terminal.has(found.state)) {
      blocked.push({ kind: 'active-task', taskId: entry.taskId,
        slug: found.slug, state: found.state });
    }
  }
  if (entry.planKey) {
    const plan = listPlans(ctx).plans
      .find((p) => p.key === entry.planKey) ?? null;
    if (!plan) {
      notes.push({ kind: 'association-unresolved', planKey: entry.planKey });
    } else {
      const activeMembers = [];
      for (const m of plan.tasks ?? []) {
        if (!m || typeof m.id !== 'string') continue;
        const found = taskState(m.id);
        if (found && !terminal.has(found.state)) {
          activeMembers.push({ taskId: m.id, key: m.key ?? null,
            state: found.state });
        }
      }
      if (activeMembers.length > 0) {
        blocked.push({ kind: 'active-plan', planKey: entry.planKey,
          activeMembers });
      }
    }
  }
  return { blocked, notes };
}

function blockerSummary(blocked) {
  return blocked.map((b) => {
    if (b.kind === 'dirty') {
      return `dirty worktree (${b.entries.length} uncommitted `
        + `entr${b.entries.length === 1 ? 'y' : 'ies'}: `
        + `${b.entries.slice(0, 3).join(', ')})`;
    }
    if (b.kind === 'active-task') {
      return `active-task ${b.taskId} (state ${b.state})`;
    }
    if (b.kind === 'active-plan') {
      return `active-plan ${b.planKey} (${b.activeMembers.length} `
        + `non-terminal member(s))`;
    }
    return b.kind;
  }).join('; ');
}

// --- target resolution ---------------------------------------------------

function resolveTarget(ctx, info, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') {
    throw err('INVALID_ARGS', 'worktree reference must be a non-empty name or path');
  }
  let doc = null;
  try { doc = readRegistry(ctx); } catch { doc = null; }
  const byName = doc?.worktrees.find((w) => w.name === ref) ?? null;
  const resolvedRef = path.resolve(ref);
  const gitEntry = info.entries.find((e) => samePath(e.path, resolvedRef))
    ?? info.entries.find((e) => path.basename(e.path) === ref)
    ?? null;
  const regPath = byName?.path ?? gitEntry?.path ?? null;
  const registry = regPath ? registryByPath(doc ?? { worktrees: [] }, regPath) : null;
  const targetPath = gitEntry?.path ?? registry?.path ?? null;
  if (!targetPath) {
    throw err('NOT_FOUND',
      `no worktree matches '${ref}' (valid: `
      + `${info.entries.map((e) => path.basename(e.path)).join(', ')})`);
  }
  const isMain = samePath(targetPath, info.canonicalRoot);
  return {
    path: targetPath,
    isMain,
    gitEntry,
    registry,
    name: registry?.name ?? path.basename(targetPath),
  };
}

// --- create --------------------------------------------------------------

export function planWorktreeCreate(ctx, opts) {
  const name = validateName(opts.name);
  const info = repoInfo(ctx);
  validateBranchName(opts.branch ?? name);
  if (opts.taskId !== undefined
      && (typeof opts.taskId !== 'string' || !UUID_RE.test(opts.taskId))) {
    throw err('INVALID_ARGS', `--task must be a UUID: ${String(opts.taskId)}`);
  }
  if (opts.planKey !== undefined
      && (typeof opts.planKey !== 'string' || !NAME_RE.test(opts.planKey))) {
    throw err('INVALID_ARGS', `--plan must be a plan key: ${String(opts.planKey)}`);
  }
  const dest = resolveCreatePath(ctx, info, name, opts.path);
  const baseRef = resolveBase(ctx.projectRoot, opts.base, info.canonicalRoot);
  const branch = opts.branch ?? name;
  const exists = branchExists(info.canonicalRoot, branch);
  const inheritance = opencodeState(info.canonicalRoot, null);
  const argv = exists
    ? ['git', 'worktree', 'add', dest, branch]
    : ['git', 'worktree', 'add', '-b', branch, dest, baseRef];
  return {
    name,
    path: dest,
    branch,
    branchExists: exists,
    baseRef,
    taskId: opts.taskId ?? null,
    planKey: opts.planKey ?? null,
    inheritance: { source: inheritance.source, plannedMode: inheritance.mode,
      platform: process.platform },
    command: argv,
  };
}

export function applyWorktreeCreate(ctx, opts) {
  const plan = planWorktreeCreate(ctx, opts);
  return withWorktreeLock(repoInfo(ctx), () => {
    if (lstatOrNull(plan.path)) {
      throw err('WORKTREE_EXISTS',
        `destination appeared before creation: ${plan.path}`);
    }
    const info = repoInfo(ctx);
    const args = plan.branchExists
      ? ['worktree', 'add', plan.path, plan.branch]
      : ['worktree', 'add', '-b', plan.branch, plan.path, plan.baseRef];
    runGit(info.canonicalRoot, args);
    let mode = 'absent';
    let source = null;
    const st = opencodeState(info.canonicalRoot, plan.path);
    source = st.source;
    if (st.mode === 'copy' || st.mode === 'symlink') {
      mode = applyInheritance(st.source, plan.path);
    } else {
      mode = st.mode;
    }
    const head = runGit(plan.path, ['rev-parse', 'HEAD']);
    upsertRegistry(ctx, {
      name: plan.name,
      path: plan.path,
      branch: plan.branch,
      baseRef: plan.baseRef,
      taskId: plan.taskId,
      planKey: plan.planKey,
      inheritance: { mode, source },
      createdAt: new Date().toISOString(),
    });
    return {
      name: plan.name,
      path: plan.path,
      branch: plan.branch,
      baseRef: plan.baseRef,
      taskId: plan.taskId,
      planKey: plan.planKey,
      inheritance: { mode, source },
      head,
    };
  });
}

// --- list ------------------------------------------------------------------

export function listWorktrees(ctx) {
  const info = repoInfo(ctx);
  let doc = { worktrees: [] };
  let registryError = null;
  try {
    doc = readRegistry(ctx);
  } catch (e) {
    registryError = { code: e.code || 'WORKTREE_REGISTRY_MALFORMED',
      message: e.message };
  }
  const worktrees = info.entries.map((e, idx) => {
    const reg = registryByPath(doc, e.path);
    const filterInherited = !!reg
      && INHERITED_MODES.has(reg.inheritance?.mode);
    let dirty = false;
    try {
      dirty = dirtyEntries(e.path, { filterInherited }).length > 0;
    } catch {
      dirty = false; // prunable/missing dirs report via flags below
    }
    return {
      name: reg?.name ?? path.basename(e.path),
      path: e.path,
      branch: e.branch,
      head: e.head,
      isMain: idx === 0,
      locked: e.locked,
      prunable: e.prunable,
      dirty,
      association: reg
        ? { taskId: reg.taskId ?? null, planKey: reg.planKey ?? null }
        : null,
      inheritance: reg?.inheritance?.mode ?? null,
    };
  });
  return {
    canonicalRoot: info.canonicalRoot,
    worktrees,
    ...(registryError ? { registryError } : {}),
  };
}

// --- remove ------------------------------------------------------------------

function planRemove(ctx, ref) {
  const info = repoInfo(ctx);
  const target = resolveTarget(ctx, info, ref);
  if (target.isMain) {
    throw err('WORKTREE_MAIN',
      `refusing to remove the main worktree: ${target.path}; `
      + 'remove a linked worktree by name or path instead');
  }
  const filterInherited = !!target.registry
    && INHERITED_MODES.has(target.registry.inheritance?.mode);
  const dirty = filterInherited || target.registry
    ? dirtyEntries(target.path, { filterInherited })
    : dirtyEntries(target.path, { filterInherited: false });
  const blocked = [];
  if (dirty.length > 0) blocked.push({ kind: 'dirty', entries: dirty });
  let notes = [];
  if (target.registry) {
    const assoc = associationBlockers(ctx, target.registry);
    blocked.push(...assoc.blocked);
    notes = assoc.notes;
  }
  return {
    name: target.name,
    path: target.path,
    branch: target.gitEntry?.branch ?? target.registry?.branch ?? null,
    dirty,
    blocked,
    notes,
    association: target.registry
      ? { taskId: target.registry.taskId ?? null,
          planKey: target.registry.planKey ?? null }
      : null,
    inheritanceMode: target.registry?.inheritance?.mode ?? null,
  };
}

export function planWorktreeRemove(ctx, ref) {
  return planRemove(ctx, ref);
}

export function applyWorktreeRemove(ctx, ref) {
  planRemove(ctx, ref); // fail fast (unknown/main) before taking the lock
  return withWorktreeLock(repoInfo(ctx), () => {
    // Re-plan under the lock: state may have changed since the preview.
    const plan = planRemove(ctx, ref);
    if (plan.blocked.length > 0) {
      throw err('WORKTREE_BLOCKED',
        `removal of worktree '${plan.name}' refused: `
        + blockerSummary(plan.blocked));
    }
    const droppedInheritance = dropInjectedOpencode(
      plan.path, plan.inheritanceMode);
    const info = repoInfo(ctx);
    runGit(info.canonicalRoot, ['worktree', 'remove', plan.path]);
    try { removeFromRegistry(ctx, plan.path); } catch { /* git truth wins */ }
    return {
      name: plan.name,
      path: plan.path,
      branch: plan.branch,
      removed: true,
      droppedInheritance,
    };
  });
}

// --- sync ----------------------------------------------------------------------

function syncCounts(wtPath, baseRef) {
  if (!baseRef) return { ahead: null, behind: null };
  const verify = runGitTry(wtPath,
    ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`]);
  if (verify.status !== 0) return { ahead: null, behind: null };
  const r = runGitTry(wtPath,
    ['rev-list', '--left-right', '--count', `${baseRef}...HEAD`]);
  if (r.status !== 0) return { ahead: null, behind: null };
  const [behind, ahead] = r.stdout.trim().split(/\s+/).map(Number);
  return { ahead: ahead ?? null, behind: behind ?? null };
}

function buildSyncPlan(ctx, ref) {
  const info = repoInfo(ctx);
  const target = resolveTarget(ctx, info, ref);
  const source = path.join(info.canonicalRoot, '.opencode');
  const sourceSt = lstatOrNull(source);
  const hasSource = !!sourceSt && sourceSt.isDirectory();
  let mode;
  let stale = false;
  let skipped = null;
  if (target.isMain) {
    mode = 'checkout';
    skipped = 'main-worktree';
  } else if (!target.registry) {
    mode = opencodeState(info.canonicalRoot, target.path).mode;
    skipped = 'unmanaged';
  } else {
    mode = target.registry.inheritance?.mode
      ?? opencodeState(info.canonicalRoot, target.path).mode;
    const dest = path.join(target.path, '.opencode');
    if (mode === 'copy' || mode === 'copy-fallback') {
      stale = hasSource && lstatOrNull(dest)
        ? dirHash(source) !== dirHash(dest) : hasSource;
    } else if (mode === 'symlink') {
      const st = lstatOrNull(dest);
      stale = !st || !st.isSymbolicLink()
        || !samePath(path.resolve(target.path, fs.readlinkSync(dest)), source);
    } else if (mode === 'absent') {
      stale = hasSource;
    }
  }
  const filterInherited = !!target.registry
    && INHERITED_MODES.has(target.registry.inheritance?.mode);
  const counts = target.gitEntry
    ? syncCounts(target.path, target.registry?.baseRef ?? null)
    : { ahead: null, behind: null };
  return {
    name: target.name,
    path: target.path,
    branch: target.gitEntry?.branch ?? target.registry?.branch ?? null,
    baseRef: target.registry?.baseRef ?? null,
    head: target.gitEntry?.head ?? null,
    ahead: counts.ahead,
    behind: counts.behind,
    dirtyEntries: dirtyEntries(target.path, { filterInherited }),
    inheritance: { mode, source: hasSource ? source : null, stale },
    ...(skipped ? { skipped } : {}),
    registryManaged: !!target.registry,
  };
}

export function planWorktreeSync(ctx, ref) {
  return buildSyncPlan(ctx, ref);
}

export function applyWorktreeSync(ctx, ref) {
  return withWorktreeLock(repoInfo(ctx), () => {
    const info = repoInfo(ctx);
    const plan = buildSyncPlan(ctx, ref);
    let refreshed = false;
    let mode = plan.inheritance.mode;
    const source = plan.inheritance.source;
    const dest = path.join(plan.path, '.opencode');
    if (plan.skipped) {
      return { ...plan, refreshed: false };
    }
    const target = resolveTarget(ctx, info, ref);
    if (source && (mode === 'copy' || mode === 'copy-fallback')) {
      if (trackedOpencode(plan.path)) {
        mode = 'checkout';
      } else {
        // SEC-05: a junction substituted for the copy mirror must be
        // unlink-only, never recursed through (534 guard).
        removeInheritedMirror(plan.path, dest);
        fs.cpSync(source, dest, { recursive: true });
        refreshed = true;
      }
    } else if (source && mode === 'symlink') {
      // SEC-05: dropping the old link is unlink-only by construction
      // (534 guard) — a junction swapped in for the legitimate link
      // pointing at the canonical source must not be recursed through.
      removeInheritedMirror(plan.path, dest);
      try {
        fs.symlinkSync(source, dest, 'dir');
        mode = 'symlink';
      } catch {
        fs.cpSync(source, dest, { recursive: true });
        mode = 'copy-fallback';
      }
      refreshed = true;
    } else if (source && mode === 'absent') {
      mode = applyInheritance(source, plan.path);
      refreshed = mode !== 'checkout';
    }
    if (refreshed && target.registry) {
      upsertRegistry(ctx, { ...target.registry,
        inheritance: { mode, source } });
    }
    return {
      ...plan,
      inheritance: { mode, source, stale: false },
      refreshed,
    };
  });
}
