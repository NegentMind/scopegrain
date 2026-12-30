// SPDX-License-Identifier: Apache-2.0
// Plan merge-step (task 362): merge one reviewed task's branch into the
// plan integration branch, re-run the task's declared verification on the
// merged tree, and roll the merge back on failure. Semantics adapted
// from Mission Control's merge train (merge -> test -> rollback), under
// Scopegrain governance: this verb runs ONLY after a recorded REVIEW
// approval, is invoked explicitly by lead/owner (preview by default,
// --apply to act; autopilot is prohibited), never pushes, and creates a
// PR only under the explicit --pr flag when gh is available and the
// integration branch already exists on the remote (see
// references/merge-train).
//
// Git work happens in a disposable temp worktree created for the step
// and removed afterwards, so the canonical checkout is never disturbed.
// The source branch is usually the task worktree association recorded
// by `worktree create --task` (task 357): this module CONSUMES
// listWorktrees/runGitTry from core/worktree.mjs instead of duplicating
// git plumbing. Task state and review are re-read through the task core
// (getTask) on every invocation — never taken from the caller's word.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { err } from './errors.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { getPlan } from './plans.mjs';
import { resolveInside } from './paths.mjs';
import { loadPolicy } from './policy.mjs';
import { getTask } from './tasks.mjs';
import {
  controlledSpawnEnv, listVerifyCommands, parseCommandArgv,
} from './verify-commands.mjs';
import { listWorktrees, runGitTry } from './worktree.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GIT_TIMEOUT_MS = 30000;
const VERIFY_TIMEOUT_MS = 120000;
const VERIFY_MAX_OUTPUT = 1024 * 1024;
const OUTPUT_KEEP_CHARS = 2000;
const LOCK_NAME = 'scopegrain-merge-step.lock';
// States in which a recorded approve verdict is governable evidence for
// integration: the review happened and the record still carries it.
const REVIEWED_STATES = new Set(['REVIEW', 'ACCEPT', 'CLOSE']);

function summarize(text) {
  return String(text || '').split('\n').map((s) => s.trim())
    .filter(Boolean).slice(0, 3).join(' | ').slice(0, 300);
}

function git(cwd, args) {
  return runGitTry(cwd, args, GIT_TIMEOUT_MS);
}

function gitOut(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) {
    throw err('GIT_FAILED',
      `git ${args.join(' ')} failed (exit ${r.status}): `
      + `${summarize(r.stderr || r.stdout) || 'no output'}`);
  }
  return r.stdout.trim();
}

function validateBranchName(branch, label) {
  if (typeof branch !== 'string' || branch.trim() === '') {
    throw err('INVALID_ARGS', `${label} must be a non-empty branch name`);
  }
  const r = git(process.cwd(), ['check-ref-format', '--branch', branch]);
  if (r.status !== 0) {
    throw err('MERGE_STEP_INVALID_BRANCH',
      `invalid git branch name for ${label}: ${branch} `
      + `(${summarize(r.stderr)})`);
  }
  return branch;
}

function branchHead(cwd, branch) {
  const r = git(cwd,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
  return r.status === 0 ? r.stdout.trim() : null;
}

function isAncestor(cwd, ancestor, descendant) {
  const r = git(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]);
  return r.status === 0;
}

// --- gates ---------------------------------------------------------------

function requireReviewedTask(ctx, task) {
  const verdict = loadPolicy().acceptance.reviewVerdict;
  const recorded = task.review?.verdict ?? null;
  if (!REVIEWED_STATES.has(task.state) || recorded !== verdict) {
    throw err('MERGE_STEP_REQUIRES_REVIEW_APPROVED',
      `plan merge-step requires a recorded REVIEW approval (verdict `
      + `'${verdict}' in state REVIEW/ACCEPT/CLOSE) for task ${task.id}; `
      + `recorded state is ${task.state} with verdict `
      + `${recorded === null ? 'none' : `'${recorded}'`}. `
      + 'Drive the task through REVIEW with stored evidence first; '
      + 'merge-step never substitutes for review');
  }
}

// Verification steps, in resolution order: (1) the commands declared in
// the task record (verification.checks), (2) approved commands from the
// supervised verify store. Declared commands must satisfy the same
// literal-argv contract as the store (parseCommandArgv: no shell syntax
// is ever interpreted). Neither source present -> refuse BEFORE merging.
function resolveVerificationSteps(ctx, task) {
  const declared = task.verification?.checks ?? [];
  if (declared.length > 0) {
    return declared.map((check) => {
      let argv;
      try {
        argv = parseCommandArgv(check.command);
      } catch (e) {
        throw err('MERGE_STEP_INVALID_VERIFY_COMMAND',
          `task ${task.id} declared verification check `
          + `'${check.command}' is not a literal-argv command: ${e.message}`);
      }
      return {
        source: 'task', command: check.command, argv,
        cwd: check.cwd === '.' ? '.' : check.cwd,
      };
    });
  }
  const approved = listVerifyCommands(ctx).commands
    .filter((c) => c.approved === true);
  if (approved.length > 0) {
    return approved.map((rec) => ({
      source: 'verify-store', id: rec.id, command: rec.command,
      argv: [...rec.argv], cwd: rec.cwd,
    }));
  }
  throw err('MERGE_STEP_NO_VERIFY_COMMAND',
    `task ${task.id} declares no verification command and the verify `
    + 'store holds no approved command; refusing to merge untested. '
    + 'Record verification checks on the task or approve a verify '
    + 'command (verify add / verify approve) first');
}

// --- planning (read-only) --------------------------------------------------

function buildPlan(ctx, opts) {
  if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) {
    throw err('INVALID_ARGS', 'merge-step options must be an object');
  }
  const { planKey, taskId } = opts;
  if (typeof planKey !== 'string' || planKey.trim() === '') {
    throw err('INVALID_ARGS', 'plan merge-step requires a plan KEY');
  }
  if (typeof taskId !== 'string' || !UUID_RE.test(taskId)) {
    throw err('INVALID_ARGS',
      `plan merge-step --task must be a task UUID: ${String(taskId)}`);
  }
  const plan = getPlan(ctx, planKey);
  const task = getTask(ctx, taskId);
  const member = plan.tasks.find(
    (m) => m.id.toLowerCase() === task.id.toLowerCase()) ?? null;
  if (!member && task.planKey !== planKey) {
    throw err('MERGE_STEP_TASK_NOT_IN_PLAN',
      `task ${task.id} is not a member of plan '${planKey}' `
      + '(neither in plan.tasks nor task.planKey); refusing to merge '
      + 'work that does not belong to the plan integration branch');
  }
  requireReviewedTask(ctx, task);
  const verificationSteps = resolveVerificationSteps(ctx, task);

  const listed = listWorktrees(ctx);
  const canonicalRoot = listed.canonicalRoot;

  // Source branch: explicit --branch wins; otherwise the worktree
  // association task 357 recorded for this task.
  let sourceBranch = null;
  let sourceVia = null;
  let sourceWorktree = null;
  if (opts.branch !== undefined) {
    sourceBranch = validateBranchName(opts.branch, '--branch');
    sourceVia = '--branch';
    sourceWorktree = listed.worktrees.find(
      (w) => w.branch === sourceBranch) ?? null;
  } else {
    const assoc = listed.worktrees.find(
      (w) => w.association?.taskId?.toLowerCase()
        === task.id.toLowerCase() && w.branch) ?? null;
    if (assoc) {
      sourceBranch = assoc.branch;
      sourceVia = 'worktree-association';
      sourceWorktree = assoc;
    }
  }
  if (!sourceBranch) {
    throw err('MERGE_STEP_NO_SOURCE_BRANCH',
      `no source branch for task ${task.id}: pass --branch NAME or `
      + 'create its worktree with `worktree create NAME --task <uuid>` '
      + '(task 357) so the association resolves the branch');
  }
  const sourceHead = branchHead(canonicalRoot, sourceBranch);
  if (!sourceHead) {
    throw err('MERGE_STEP_SOURCE_BRANCH_NOT_FOUND',
      `source branch '${sourceBranch}' does not exist in this repo`);
  }
  if (sourceWorktree?.dirty) {
    throw err('MERGE_STEP_SOURCE_DIRTY',
      `worktree ${sourceWorktree.path} (branch '${sourceBranch}') has `
      + 'uncommitted changes; the branch ref does not include them. '
      + 'Commit or stash the work there before merge-step');
  }

  const integrationBranch = validateBranchName(
    opts.integrationBranch ?? `integration/${planKey}`,
    '--integration-branch');
  if (integrationBranch === sourceBranch) {
    throw err('MERGE_STEP_INVALID_BRANCH',
      'integration branch must differ from the source branch: '
      + sourceBranch);
  }
  const checkedOut = listed.worktrees.find(
    (w) => w.branch === integrationBranch) ?? null;
  if (checkedOut) {
    throw err('MERGE_STEP_INTEGRATION_CHECKED_OUT',
      `integration branch '${integrationBranch}' is already checked out `
      + `at ${checkedOut.path}; merge-step needs it free for its `
      + 'disposable integration worktree. Close that checkout or pass '
      + '--integration-branch');
  }
  const preHead = branchHead(canonicalRoot, integrationBranch);
  const mainEntry = listed.worktrees.find((w) => w.isMain) ?? null;
  let baseRef = null;
  if (!preHead) {
    // Create from the merge-base of the canonical branch and the
    // source: the integration branch starts where the task diverged
    // from the mainline it will be merged back towards.
    const canonicalRef = mainEntry?.branch ?? 'HEAD';
    const mb = git(canonicalRoot, ['merge-base', canonicalRef, sourceBranch]);
    baseRef = mb.status === 0 && mb.stdout.trim()
      ? mb.stdout.trim()
      : gitOut(canonicalRoot, ['rev-parse', 'HEAD']);
  }
  const alreadyMerged = preHead
    ? isAncestor(canonicalRoot, sourceHead, preHead)
    : baseRef === sourceHead;

  return {
    planKey,
    task: {
      id: task.id, slug: task.slug ?? null, state: task.state,
      reviewVerdict: task.review?.verdict ?? null,
    },
    memberKey: member?.key ?? null,
    source: {
      branch: sourceBranch, head: sourceHead, via: sourceVia,
      worktreePath: sourceWorktree?.path ?? null,
    },
    integration: {
      branch: integrationBranch,
      exists: preHead !== null,
      head: preHead,
      baseRef,
    },
    alreadyMerged,
    verificationSteps: verificationSteps.map((s) => ({
      source: s.source, command: s.command, cwd: s.cwd,
      ...(s.id ? { id: s.id } : {}),
    })),
    prRequested: opts.pr === true,
    // Internal fields consumed by apply; stripped from the plan result.
    _canonicalRoot: canonicalRoot,
    _mainBranch: mainEntry?.branch ?? null,
    _steps: verificationSteps,
  };
}

function publicPlan(plan) {
  const { _canonicalRoot, _mainBranch, _steps, ...rest } = plan;
  return rest;
}

export function planMergeStep(ctx, opts) {
  return publicPlan(buildPlan(ctx, opts));
}

// --- verification execution ------------------------------------------------

function runStep(step, worktreeRoot) {
  const started = Date.now();
  let result;
  try {
    const cwdAbs = step.cwd === '.'
      ? worktreeRoot
      : resolveInside(worktreeRoot, step.cwd, 'verification cwd');
    result = spawnSync(step.argv[0], step.argv.slice(1), {
      cwd: cwdAbs,
      env: controlledSpawnEnv(),
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: VERIFY_TIMEOUT_MS,
      maxBuffer: VERIFY_MAX_OUTPUT,
    });
  } catch (e) {
    return {
      source: step.source, command: step.command, cwd: step.cwd,
      status: 'error', exitCode: null, durationMs: Date.now() - started,
      stdout: '', stderr: summarize(e.message),
    };
  }
  const timedOut = result.error?.code === 'ETIMEDOUT';
  const status = timedOut ? 'error'
    : result.error ? 'error'
      : result.status === 0 ? 'pass' : 'fail';
  return {
    source: step.source, command: step.command, cwd: step.cwd,
    status,
    exitCode: result.status ?? null,
    durationMs: Date.now() - started,
    stdout: String(result.stdout || '').slice(0, OUTPUT_KEEP_CHARS),
    stderr: String(result.stderr || '').slice(0, OUTPUT_KEEP_CHARS),
  };
}

// --- PR reporting (never pushes) -------------------------------------------

export function ghAvailable(spawnImpl = spawnSync) {
  const r = spawnImpl('gh', ['--version'], {
    shell: false, windowsHide: true, encoding: 'utf8', timeout: 15000,
    // Child inherits only the allowlisted environment so a gh resolved
    // from PATH (local hijack) never receives tokens/secrets (S-05).
    env: controlledSpawnEnv(),
  });
  return !r || (!r.error && r.status === 0);
}

// merge-step NEVER pushes. With --pr it may open a PR only when gh is
// available AND the integration branch already exists on origin (pushed
// earlier by the supervisor); otherwise the local merge is the result
// and the report says exactly what remains for a human checkpoint.
function prReport(plan, finalHead) {
  if (!plan.prRequested) return { requested: false, created: false };
  const base = { requested: true, created: false };
  const branch = plan.integration.branch;
  const remote = git(plan._canonicalRoot, ['remote', 'get-url', 'origin']);
  if (remote.status !== 0) {
    return {
      ...base, reason: 'no-origin-remote',
      detail: 'merge-step never pushes; the local merge is the result',
    };
  }
  const onRemote = git(plan._canonicalRoot,
    ['ls-remote', '--heads', 'origin', branch]);
  if (onRemote.status !== 0 || !onRemote.stdout.trim()) {
    return {
      ...base, reason: 'integration-branch-not-on-remote',
      detail: `merge-step never pushes. Push when ready: `
        + `git push -u origin ${branch}`,
      suggested: `git push -u origin ${branch}`,
    };
  }
  if (!ghAvailable()) {
    return { ...base, reason: 'gh-not-available' };
  }
  if (!plan._mainBranch) {
    return { ...base, reason: 'base-branch-unknown' };
  }
  const title = `merge-step: ${plan.task.slug ?? plan.task.id} `
    + `into ${branch}`;
  const r = spawnSync('gh', [
    'pr', 'create', '--base', plan._mainBranch, '--head', branch,
    '--title', title,
    '--body', `Scopegrain plan merge-step (${plan.planKey}): reviewed `
      + `task merged locally at ${finalHead}; verification passed. `
      + 'Created without push by merge-step --pr.',
  ], {
    cwd: plan._canonicalRoot, shell: false, windowsHide: true,
    encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS,
    maxBuffer: VERIFY_MAX_OUTPUT, env: controlledSpawnEnv(),
  });
  if (r.error || r.status !== 0) {
    return {
      ...base, reason: 'gh-pr-create-failed',
      detail: summarize(r.stderr || r.stdout || r.error?.message),
    };
  }
  return {
    requested: true, created: true,
    url: String(r.stdout || '').trim().split('\n')[0] ?? null,
  };
}

// --- apply -------------------------------------------------------------------

export function applyMergeStep(ctx, opts) {
  // Pre-lock plan only locates the repository/common dir for the lock.
  // The authoritative plan is rebuilt under the lock below so review,
  // task state, branch heads and the integration branch are revalidated
  // after the lock is held (R-03 TOCTOU).
  const prePlan = buildPlan(ctx, opts);
  const canonicalRoot = prePlan._canonicalRoot;
  const commonRaw = gitOut(canonicalRoot, ['rev-parse', '--git-common-dir']);
  const commonDir = path.isAbsolute(commonRaw)
    ? commonRaw : path.resolve(canonicalRoot, commonRaw);
  const lock = acquireVerifiedLock(
    path.join(commonDir, LOCK_NAME), 'MERGE_STEP_LOCKED',
    'another plan merge-step is running; retry when it finishes');

  let plan = prePlan;
  let tmpParent = null;
  let tmpWorktree = null;
  let worktreeAlive = false;
  let failure = null;
  let result = null;
  try {
    plan = buildPlan(ctx, opts);
    tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-merge-step-'));
    tmpWorktree = path.join(tmpParent, 'wt');
    const ib = plan.integration.branch;
    if (plan.integration.exists) {
      gitOut(canonicalRoot, ['worktree', 'add', tmpWorktree, ib]);
    } else {
      gitOut(canonicalRoot,
        ['worktree', 'add', '-b', ib, tmpWorktree, plan.integration.baseRef]);
    }
    worktreeAlive = true;
    const preHead = gitOut(tmpWorktree, ['rev-parse', 'HEAD']);
    const base = {
      plan: plan.planKey,
      task: plan.task,
      memberKey: plan.memberKey,
      source: plan.source,
      createdIntegrationBranch: !plan.integration.exists,
    };

    if (plan.alreadyMerged) {
      result = {
        ...base, outcome: 'already-up-to-date', merged: false,
        rolledBack: false,
        integration: { branch: ib, preHead, head: preHead },
        verification: [],
        pr: { requested: plan.prRequested, created: false },
      };
    } else {
      const message = `scopegrain plan merge-step: ${plan.task.slug ?? plan.task.id} `
        + `-> ${ib}`;
      const merged = git(tmpWorktree,
        ['merge', '--no-ff', '--no-edit', '-m', message, plan.source.branch]);
      if (merged.status !== 0) {
        git(tmpWorktree, ['merge', '--abort']);
        result = {
          ...base, outcome: 'conflict', merged: false, rolledBack: true,
          integration: { branch: ib, preHead, head: preHead },
          conflict: {
            output: summarize(merged.stderr || merged.stdout),
          },
          verification: [],
          pr: { requested: plan.prRequested, created: false },
        };
      } else {
        const mergeCommit = gitOut(tmpWorktree, ['rev-parse', 'HEAD']);
        const verification = plan._steps
          .map((step) => runStep(step, tmpWorktree));
        const passed = verification.every((v) => v.status === 'pass');
        if (passed) {
          result = {
            ...base, outcome: 'merged', merged: true, rolledBack: false,
            mergeCommit,
            integration: { branch: ib, preHead, head: mergeCommit },
            verification,
            pr: null, // filled after the worktree is removed below
          };
        } else {
          // Rollback: reset OUR disposable integration worktree to the
          // exact pre-merge head. The branch ref moves back; the merge
          // commit survives only in the reflog and in this evidence.
          gitOut(tmpWorktree, ['reset', '--hard', preHead]);
          result = {
            ...base, outcome: 'rolled-back', merged: false,
            rolledBack: true, mergeCommit,
            integration: { branch: ib, preHead, head: preHead },
            verification,
            pr: { requested: plan.prRequested, created: false },
          };
        }
      }
    }
  } catch (e) {
    failure = e;
  } finally {
    if (worktreeAlive && tmpWorktree) {
      git(canonicalRoot, ['worktree', 'remove', '--force', tmpWorktree]);
      worktreeAlive = false;
    }
    // A branch this step created exists only to carry the merge; when
    // the merge did not land (conflict/rollback), delete it so the
    // pre-step repository state is restored exactly.
    if (result && !plan.integration.exists
        && (result.outcome === 'conflict'
          || result.outcome === 'rolled-back')) {
      git(canonicalRoot, ['branch', '-D', plan.integration.branch]);
      result.integration.head = null;
    }
    if (tmpParent) {
      try { fs.rmSync(tmpParent, { recursive: true, force: true }); }
      catch { /* temp leftovers are the OS temp janitor's problem */ }
    }
    try { releaseVerifiedLock(lock); } catch { /* never mask the result */ }
  }
  if (failure) throw failure;
  if (result.outcome === 'merged') {
    result.pr = prReport(plan, result.mergeCommit);
  }
  return result;
}
