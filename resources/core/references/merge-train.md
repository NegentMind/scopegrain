# Merge Train

A plan's tasks land one at a time on a single integration branch. Each
landing is a small, supervised step — *merge, test, keep or roll back* —
adapted here from Mission Control's merge-train semantics (paraphrased
in original wording; no text or code is taken from that source). The
train never runs itself: a lead or the owner invokes each step
explicitly, reads the preview, and applies it. Copilot/supervisor
checkpoints are the norm; autopilot is prohibited for this surface.

## Position in the lifecycle

`plan merge-step` sits strictly **after** REVIEW and never substitutes
for it:

1. The task is implemented in its own branch/worktree (task 357,
   `worktree create --task <uuid>` records the association).
2. The task travels the recorded lifecycle. Only a stored review with
   the policy's approval verdict (`acceptance.reviewVerdict`) in state
   REVIEW, ACCEPT or CLOSE makes the task mergeable. The command
   re-reads state and review through the task core on every invocation
   — a caller's claim that "review passed" is not evidence.
3. The lead/owner previews the step, then applies it. The merge lands
   on the integration branch, the task's verification re-runs on the
   merged tree, and failure rolls the merge back with evidence.

A green post-merge test is **not** a review: it proves the merged tree
passes the declared checks, nothing about scope, correctness or
independence. Conversely, a rollback is not a changes-requested verdict
either; it only says the train rejected this landing. Review remains
the human/process gate before the train, the train remains the
mechanical gate after it.

## Integration branch

- One per plan, named `integration/<planKey>` unless
  `--integration-branch NAME` says otherwise.
- Created on first use from the merge-base of the canonical checkout's
  branch and the source branch — where the task diverged from the
  mainline it will eventually join. Later steps reuse the existing
  branch; its head before the step is the rollback point.
- The branch must be free (not checked out anywhere): the step creates
  a disposable worktree for it, merges there, tests there, and removes
  the worktree. The canonical checkout is never switched or dirtied by
  a merge-step.
- The source branch is explicit (`--branch NAME`) or resolved from the
  task's worktree association. A dirty source worktree is refused:
  uncommitted work is not on the branch and would be silently omitted.

## The step: merge -> test -> rollback

1. **Merge.** `merge --no-ff` the source branch into the integration
   branch inside the disposable worktree. A conflict aborts the merge
   (`merge --abort`), restores the pre-step state, and reports outcome
   `conflict` with the conflicting output as evidence — a human
   resolves conflicts; the train never auto-resolves.
2. **Test.** The verification command(s) run on the merged tree, in the
   disposable worktree:
   - first choice: the commands declared in the task record
     (`verification.checks`);
   - fallback: approved commands from the supervised verify store.
   If neither exists the step refuses **before** merging — untested
   work never enters the train.
   Commands are literal argv (the same no-shell contract as the verify
   store): shell syntax in a declared command is rejected, output and
   runtime are bounded, and only an allowlisted environment reaches
   the child.
3. **Keep or roll back.** All steps pass -> the merge commit stays and
   the outcome is `merged`. Any step fails (non-zero exit, spawn error
   or timeout) -> the integration worktree is reset hard to the exact
   pre-merge head, outcome `rolled-back`, exit code 1. If this step
   created the integration branch, the branch is deleted so the
   repository returns to its pre-step state. The discarded merge
   commit, both heads, and every verification result (command, cwd,
   status, exit code, bounded output) are recorded in the step result.

Re-running a landed step is safe: a source already contained in the
integration branch reports `already-up-to-date` without a new merge.

## Checkpoints, push and PR

- Preview is the default: without `--apply` the command reports the
  resolved plan, task, branches, heads and verification steps and
  writes nothing — no merge, no worktree, no lock, no network.
- `--apply` is the supervisor checkpoint where effects happen. There
  is no queue, loop or autopilot mode: one task per invocation, by
  explicit lead/owner action.
- merge-step **never pushes**. `--pr` alone does not change that: with
  the flag set, the command opens a PR via `gh` only when `gh` is
  available *and* the integration branch already exists on `origin`
  (pushed earlier by the supervisor). In every other case the local
  merge is the result and the report states the remaining checkpoint
  (e.g. the exact `git push -u origin <branch>` line) instead of
  performing it.

## Limits

- Literal argv only: verification commands needing pipes, redirects,
  substitutions or a shell are out of contract (record them in the
  verify store's terms instead, where approval governs execution).
- The merge-step lock serializes merge-steps against each other; it
  does not coordinate with external git activity in the same repo.
- Windows needs `git.exe` on PATH (the same degradation as the worktree
  surface); the disposable worktree lives under the OS temp dir.
