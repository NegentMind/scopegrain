---
name: rollback-release
description: Execute an approved post-release rollback with evidence and communication.
---
# Rollback Release

Execution counterpart of `plan-recovery` for a failed or partially applied
release. Load `shipping-and-launch` and `debugging-and-error-recovery` with
`references/ship-runbook`; run as `release-engineer`. A wide or uncertain
effect surface may be delegated read-only to `resilience-tester` by the
orchestrating command or user context — personas never invoke personas.
Governing rules:
`rules/release-ci`, `rules/durability`, `rules/human-decisions`,
`rules/evidence`.

This command acts only inside the exact owner-approved authority envelope.
Invoking it is not authorization. If no executable approved plan exists,
stop and hand off to `plan-recovery`. A ship GO, a rollback plan or a local
commit never authorizes push, deploy, publish, migration, notification,
deletion, unpublish or history surgery. Use `prompts/decision-request` for
each action class and renew consent when the reviewed inputs or effects
change.

## Required inputs

- The ship report and last-ship state produced by `assess-release` (fallback:
  git history plus release receipts, explicitly marked as weaker evidence).
- The executable rollback plan: the exact plan recorded for that ship, or a
  `plan-recovery` report approved for execution. The ship-specific plan
  overrides the generic procedure here.
- The incident trigger, desired safe state, target revision/artifact and the
  owner-approved action envelope with excluded actions named.
- Current evidence access: monitoring/health signals, deployment or registry
  state, migration state and backup/rollback receipts. Missing access is an
  evidence gap, not a successful check.

## Step 1 — Freeze pre-state evidence

Before the first mutation, capture the observed starting state without
exposing secret values:

- Source state: branch, HEAD, working-tree status, relevant tags and the
  shipped/previous SHAs.
- Runtime state: deployed artifact/version, feature-flag or rollout state,
  configuration keys (names and non-emptiness only), migration version and
  health/error/latency signals.
- External state: registry/package version visibility, deployment receipts,
  caches or integrations affected, backups available and their scope.
- Uncertainty: completed, pending and unknown effects. Never infer external
  state from local progress or from a successful source revert.

Persist raw evidence or artifact paths in the rollback execution report.
When execution is owner-manual, hand over the exact commands and record the
returned output; a proposed command is not evidence.

## Step 2 — Confirm the revert strategy

Select or confirm the least-invasive strategy that matches the recorded
effects. This selection is a decision point when the approved plan did not
already fix it.

| Strategy | Use when | Limit / abort condition |
|---|---|---|
| Disable flag or revert rollout/config | The release is controlled by a flag, percentage or reversible config | Code/schema incompatibility remains active after the flag change |
| Redeploy previous known-good artifact | A prior artifact exists and the deployment mechanism is reversible | Registry data, migrated data or external integrations remain changed |
| Source revert + rebuild/redeploy | Consumers receive artifacts built from source and the target is an ancestor of HEAD | Already-published immutable artifacts, data or notifications are not undone |
| Reverse migration or restore backup | A tested reverse path or backup exists and its data-loss boundary is explicit | Destructive, partial or untested data recovery — stop for explicit owner decision |
| Registry correction / patch re-publication | The published artifact cannot be withdrawn or must be superseded | Does not roll back already-running deployments or mutated data by itself |

Prefer `git revert` over history surgery on shared branches. A roll-forward
fix is not a rollback: label it as such and send it through a separate
release assessment and authorization path.

## Step 3 — Execute the approved sequence

1. Confirm preconditions: clean or explicitly preserved working tree,
   backups for anything overwritten, target revision/artifact identity and
   every permission class approved. Conflicts, destructive migrations or
   unclear ownership abort the affected step.
2. Execute only the approved steps, in the recorded safe order. Contain
   first (flag/rollout/runtime), then follow dependency order: runtime
   restoration before source cleanup, source reversal before any patch
   re-publication, and data recovery only after its backup or reverse path
   is verified — the ship-specific plan takes precedence.
3. After every step record: step id, exact action, target, approval
   reference, tool/command and working directory, exit/result, evidence
   artifact and the verification still pending.
4. Stop at the first failed, conflicting or unexpectedly divergent step.
   Report done/pending/unknown and preserve the partial state; never
   improvise past the failure or retry destructive operations because they
   are convenient.
5. Treat commit, push, deploy, publish, migration, notification, deletion,
   unpublish and history surgery as distinct gates. Passing or approving one
   never implies the next.

## Step 4 — Verify restoration

- Run the project's recorded verification commands where authorized; when
  execution is reserved for the owner, hand over exact commands and await
  complete output.
- Verify both sides of the rollback: the bad version/flag/state is absent
  or disabled, and the previous known-good version/state is present and
  serving.
- Re-run the post-launch checks from `shipping-and-launch`: health, error
  rate, latency, critical flow and logs. Compare them with the rollback
  triggers and baseline, inside the observation window the plan declares.
- Reconcile external effects explicitly: deployment receipt, registry
  visibility, migration version, cache/flag state and integration state.
  Mark unavailable observations as `not-run` or `unknown`.
- If verification fails, stop. A second rollback, data repair or
  roll-forward is a new owner decision, not an automatic continuation.

## Step 5 — Communicate

Prepare communication as evidence-backed facts: impact, current state,
completed mitigation, remaining risk and next update time. Do not speculate
and do not expose secrets, personal data or internal implementation detail.

- Internal stakeholders: notify at rollback start, containment,
  verification and resolution/abort when those channels are approved.
- User-facing communication: a separate external side effect requiring
  explicit approval of audience, channel and exact text.
- If sending is not authorized, include the drafts in the report and mark
  them `not sent`; never treat a drafted message as a sent one.

## Step 6 — Close the execution record

Write the execution report as
`<reports path>/rollback-execution-<YYYYMMDD>-<HHMMSS>.md` plus an index row.
Use this structure:

```markdown
# Rollback execution — <release/revision> — <date>
## Verdict: RESTORED | PARTIAL | BLOCKED | FAILED | UNVERIFIED
## Trigger and pre-state evidence
## Authority envelope (approved actions / excluded actions)
## Strategy selected and rejected alternatives
## Step log: id · action · approval · result · evidence · pending verification
## External effects reconciled
## Verification: command/result/artifact/not-run
## Communications: sent/draft/not sent
## Remaining risk, lessons and follow-up findings
```

Persist a machine-readable last-rollback record in the configured state
path: `{timestamp, ship_revision, strategy, verdict, completed_actions,
pending_actions, report_file}`. Record continuation state per
`prompts/session-recitation`; newly confirmed defects or risks register per
`prompts/finding-record` instead of being silently absorbed.

## Authority and verification

Execution is bounded by the exact approved plan and permission classes.
Read-only inspection may happen before approval; mutation may not. Never
force-push, rewrite shared history, delete data, restore over existing
content, unpublish an artifact or notify external parties without that
specific action and consequences approved. Evidence cites observed commands,
artifacts and receipts; unverified effects stay explicit.

## Red flags

- A rollback plan or ship GO treated as execution authority.
- A source revert treated as proof that registry, deployment, data or cache
  effects were reversed.
- Continued mutation after a failed/conflicting step.
- `reset --hard`, deletion, unpublish, data restore or history surgery used
  to make a step pass without exact approval.
- Verification claimed from intent, a stale pre-release pass or local state
  alone.
- Communication sent because a draft exists, or secrets/personal data copied
  into evidence.

## Handoff

- `RESTORED`: close with `report-status`; follow-up defects go through
  `implement-task` after triage.
- `PARTIAL`, `BLOCKED`, `FAILED` or `UNVERIFIED`: preserve evidence, return
  the decision to the owner and use `plan-recovery` for a revised plan.
- Any re-release or roll-forward requires a fresh `assess-release` cycle.
