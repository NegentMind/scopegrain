// SPDX-License-Identifier: Apache-2.0
// `plan merge-step` (task 362): merge a REVIEW-approved task branch into
// the plan integration branch, re-run the declared verification on the
// merged tree, and roll back on failure. Real temporary git repo; the
// source branch comes from the task 357 worktree association. Coverage:
// merge ok + green test, rollback on red test, rejection without an
// approved review, rejection without any verification command, and the
// verify-store fallback when the task declares no command.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from '../src/cli.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { preparePlan } from '../src/core/plans.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import {
  applyAddCommand, applyApproveCommand,
} from '../src/core/verify-commands.mjs';
import {
  DEFAULT_ANSWERS, cleanup, fakeIO, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';

const gitProbe = spawnSync('git', ['--version'], {
  shell: false, windowsHide: true, encoding: 'utf8',
});
const GIT_MISSING = gitProbe.error || gitProbe.status !== 0;
const SKIP = GIT_MISSING ? 'git executable not available on PATH' : false;

function git(cwd, args) {
  const r = spawnSync('git', args, {
    cwd, shell: false, windowsHide: true, encoding: 'utf8',
  });
  assert.equal(r.status, 0,
    `git ${args.join(' ')} failed: ${r.stderr || r.error}`);
  return (r.stdout || '').trim();
}

function branchExists(dir, branch) {
  const r = spawnSync('git', ['branch', '--list', branch], {
    cwd: dir, shell: false, windowsHide: true, encoding: 'utf8',
  });
  return r.status === 0 && r.stdout.trim() !== '';
}

function makeRepo() {
  const parent = makeTempDir('merge-step');
  const dir = path.join(parent, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  const answers = { ...DEFAULT_ANSWERS, hosts: ['claude'] };
  const config = createConfig(dir, answers, {});
  writeJson(dir, '.scopegrain/config.json', config);
  for (const rel of Object.values(config.paths)) {
    fs.mkdirSync(path.join(dir, ...rel.split('/')), { recursive: true });
  }
  git(dir, ['init', '--initial-branch=main']);
  git(dir, ['config', 'user.email', 'merge@example.invalid']);
  git(dir, ['config', 'user.name', 'Merge Step Test']);
  writeFile(dir, 'README.md', '# fixture\n');
  writeFile(dir, 'check.mjs', 'process.exit(0);\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  const ctx = resolveContext({ project: dir });
  return {
    parent, dir, ctx, mainHead: git(dir, ['rev-parse', 'HEAD']),
  };
}

async function call(argv) {
  const io = fakeIO();
  const code = await run(argv, io);
  let output = null;
  let error = null;
  try { output = JSON.parse(io.out.stdout.join('\n') || 'null'); }
  catch { /* error path prints only to stderr */ }
  try { error = JSON.parse(io.out.stderr.join('\n') || 'null')?.error; }
  catch { /* keep null */ }
  return { code, output, error };
}

function move(ctx, id, to, extra = {}) {
  return transitionTask(ctx, {
    id, to, expectedRevision: getTask(ctx, id).revision, ...extra,
  });
}

function makePlanTask(f) {
  const prepared = preparePlan(f.ctx, {
    key: 'merge-plan', title: 'Merge train fixture',
    authorContext: 'merge-step-tests',
    tasks: [{
      key: 'member', title: 'Member task', contract: 'C', scope: [],
    }],
  });
  applyPlan(f.dir, preflightPlan(f.dir, prepared.files));
  return prepared.plan.tasks[0].id;
}

function declaredVerification() {
  return {
    checks: [{
      command: 'node check.mjs', cwd: '.', status: 'pass',
      evidence: 'fixture attestation of the declared check',
    }],
  };
}

function freshReview(task) {
  return {
    mode: 'fresh', reviewer: 'fixture-reviewer',
    authorContext: task.authorContext,
    reviewerContext: 'fixture-independent-context', verdict: 'approve',
  };
}

// Full lifecycle with stored passing verification + approve verdict.
function approveTask(f, taskId) {
  move(f.ctx, taskId, 'ACT');
  move(f.ctx, taskId, 'VERIFY');
  move(f.ctx, taskId, 'EVALUATE', { verification: declaredVerification() });
  move(f.ctx, taskId, 'REVIEW');
  return move(f.ctx, taskId, 'ACCEPT', {
    review: freshReview(getTask(f.ctx, taskId)),
  });
}

// REVIEW state with the approve verdict stored, but NO verification
// declared on the record (the verify-store fallback / no-command path).
function approveTaskWithoutVerification(f, taskId) {
  move(f.ctx, taskId, 'ACT');
  move(f.ctx, taskId, 'VERIFY');
  move(f.ctx, taskId, 'EVALUATE');
  return move(f.ctx, taskId, 'REVIEW', {
    review: freshReview(getTask(f.ctx, taskId)),
  });
}

async function makeTaskWorktree(f, taskId, name, checkBody) {
  const created = await call(['worktree', 'create', name,
    '--project', f.dir, '--task', taskId, '--apply']);
  assert.equal(created.code, 0, JSON.stringify(created));
  const wt = created.output.path;
  writeFile(wt, 'check.mjs', checkBody);
  writeFile(wt, 'feature.txt', 'feature work\n');
  git(wt, ['add', '-A']);
  git(wt, ['commit', '-m', 'task work']);
  return { wt, branch: created.output.branch,
    head: git(wt, ['rev-parse', 'HEAD']) };
}

test('merge-step: preview writes nothing; merge ok lands with green test',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      approveTask(f, taskId);
      const src = await makeTaskWorktree(f, taskId, 'feat-ok',
        "console.log('ok');\nprocess.exit(0);\n");

      const preview = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir]);
      assert.equal(preview.code, 0, JSON.stringify(preview));
      assert.equal(preview.output.mode, 'dry-run');
      assert.equal(preview.output.applied, false);
      assert.equal(preview.output.source.branch, 'feat-ok');
      assert.equal(preview.output.source.head, src.head);
      assert.equal(preview.output.source.via, 'worktree-association');
      assert.equal(preview.output.integration.branch,
        'integration/merge-plan');
      assert.equal(preview.output.integration.exists, false);
      assert.equal(preview.output.verificationSteps[0].command,
        'node check.mjs');
      assert.equal(preview.output.verificationSteps[0].source, 'task');
      assert.equal(branchExists(f.dir, 'integration/merge-plan'), false,
        'preview must not create the integration branch');

      const applied = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir, '--apply']);
      assert.equal(applied.code, 0, JSON.stringify(applied));
      assert.equal(applied.output.mode, 'applied');
      assert.equal(applied.output.outcome, 'merged');
      assert.equal(applied.output.merged, true);
      assert.equal(applied.output.rolledBack, false);
      assert.equal(applied.output.createdIntegrationBranch, true);
      assert.equal(applied.output.verification[0].status, 'pass');
      assert.equal(applied.output.pr.created, false);
      assert.equal(applied.output.pr.requested, false);
      // The feature landed on the integration branch...
      assert.equal(
        git(f.dir, ['show', 'integration/merge-plan:feature.txt']),
        'feature work');
      // ...and the canonical checkout was never disturbed.
      assert.equal(git(f.dir, ['rev-parse', 'HEAD']), f.mainHead);
      assert.equal(
        fs.existsSync(path.join(f.dir, 'feature.txt')), false);
      // Re-running is an idempotent no-op, not a second merge.
      const again = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir, '--apply']);
      assert.equal(again.code, 0, JSON.stringify(again));
      assert.equal(again.output.outcome, 'already-up-to-date');
    } finally { cleanup(f.parent); }
  });

test('merge-step: red verification rolls back to the exact prior state',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      approveTask(f, taskId);
      await makeTaskWorktree(f, taskId, 'feat-red',
        "console.error('boom');\nprocess.exit(1);\n");

      const applied = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir, '--apply']);
      assert.equal(applied.code, 1, JSON.stringify(applied));
      assert.equal(applied.output.outcome, 'rolled-back');
      assert.equal(applied.output.merged, false);
      assert.equal(applied.output.rolledBack, true);
      assert.ok(applied.output.mergeCommit,
        'the discarded merge commit stays in the evidence');
      assert.equal(applied.output.verification[0].status, 'fail');
      assert.equal(applied.output.verification[0].exitCode, 1);
      assert.match(applied.output.verification[0].stderr, /boom/);
      // The step created the branch, so rollback deleted it: prior
      // state (no integration branch) is restored exactly.
      assert.equal(branchExists(f.dir, 'integration/merge-plan'), false);
      assert.equal(applied.output.integration.head, null);
      assert.equal(git(f.dir, ['rev-parse', 'HEAD']), f.mainHead);
    } finally { cleanup(f.parent); }
  });

test('merge-step: rejects without a recorded REVIEW approval',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      move(f.ctx, taskId, 'ACT'); // implemented, never reviewed
      await makeTaskWorktree(f, taskId, 'feat-unreviewed',
        'process.exit(0);\n');

      for (const extra of [[], ['--apply']]) {
        const r = await call(['plan', 'merge-step', 'merge-plan',
          '--task', taskId, '--project', f.dir, ...extra]);
        assert.notEqual(r.code, 0, JSON.stringify(r));
        assert.equal(r.error.code, 'MERGE_STEP_REQUIRES_REVIEW_APPROVED');
        assert.match(r.error.message, /ACT/);
      }
      assert.equal(branchExists(f.dir, 'integration/merge-plan'), false,
        'a refused step must not create the integration branch');
      assert.equal(git(f.dir, ['rev-parse', 'HEAD']), f.mainHead);
    } finally { cleanup(f.parent); }
  });

test('merge-step: rejects when no verification command exists anywhere',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      const reviewed = approveTaskWithoutVerification(f, taskId);
      assert.equal(reviewed.state, 'REVIEW');
      assert.equal(reviewed.verification, null);
      await makeTaskWorktree(f, taskId, 'feat-nocheck',
        'process.exit(0);\n');

      for (const extra of [[], ['--apply']]) {
        const r = await call(['plan', 'merge-step', 'merge-plan',
          '--task', taskId, '--project', f.dir, ...extra]);
        assert.notEqual(r.code, 0, JSON.stringify(r));
        assert.equal(r.error.code, 'MERGE_STEP_NO_VERIFY_COMMAND');
      }
      assert.equal(branchExists(f.dir, 'integration/merge-plan'), false,
        'no-command refusal happens before any merge');
    } finally { cleanup(f.parent); }
  });

test('merge-step: falls back to an approved verify-store command',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      approveTaskWithoutVerification(f, taskId);
      const added = applyAddCommand(f.ctx, { command: 'node check.mjs' });
      applyApproveCommand(f.ctx, added.record.id);
      await makeTaskWorktree(f, taskId, 'feat-store',
        'process.exit(0);\n');

      const preview = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir]);
      assert.equal(preview.code, 0, JSON.stringify(preview));
      assert.equal(preview.output.verificationSteps[0].source,
        'verify-store');
      assert.equal(preview.output.verificationSteps[0].id,
        added.record.id);

      const applied = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir, '--apply']);
      assert.equal(applied.code, 0, JSON.stringify(applied));
      assert.equal(applied.output.outcome, 'merged');
      assert.equal(applied.output.verification[0].source, 'verify-store');
      assert.equal(applied.output.verification[0].status, 'pass');
      assert.equal(
        git(f.dir, ['show', 'integration/merge-plan:feature.txt']),
        'feature work');
    } finally { cleanup(f.parent); }
  });

test('merge-step: task changed after preview is revalidated and rejected at apply',
  { skip: SKIP }, async () => {
    const f = makeRepo();
    try {
      const taskId = makePlanTask(f);
      approveTask(f, taskId);
      await makeTaskWorktree(f, taskId, 'feat-stale',
        'process.exit(0);\n');
      const preview = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir]);
      assert.equal(preview.code, 0, JSON.stringify(preview));
      // Move the reviewed task out of the reviewed states after the
      // preview: apply must revalidate under its lock, not trust preview.
      const rev = getTask(f.ctx, taskId).revision;
      transitionTask(f.ctx, {
        id: taskId, to: 'STALL', expectedRevision: rev });
      const applied = await call(['plan', 'merge-step', 'merge-plan',
        '--task', taskId, '--project', f.dir, '--apply']);
      assert.notEqual(applied.code, 0);
      assert.equal(applied.error?.code,
        'MERGE_STEP_REQUIRES_REVIEW_APPROVED');
      assert.equal(branchExists(f.dir, 'integration/merge-plan'), false);
      assert.equal(getTask(f.ctx, taskId).state, 'STALL');
    } finally { cleanup(f.parent); }
  });
