---
name: amend-spec
description: Amend a contract-locked specification only through a recorded impact analysis and a fresh digest-bound lock.
---
# Amend a Locked Specification

Invoke `spec-driven-development`, `outcome-driven-development` and
`documentation-and-adrs`. Roles: `requirements-analyst` drafts the impact
analysis, `architect` reviews boundaries, `lead` records the decision.
Governing rules: `rules/methodology`, `rules/api-contract`.

A specification is contract-locked when a formal task (`specId`+`designId`
pair) may enter ACT with it: every lock section populated (purpose,
scope, acceptance criteria, risks/dependencies, verification — see
`specify-change`) and the existing digest-bound approval approving the
current spec bytes. There is no stored `spec_locked` field and no second
state machine; the approval over the immutable artifact digest IS the
lock (`policy/workflow.json` `constraints.specLock*`, enforced in
`methodology.mjs` on PLAN -> ACT).

## Rule

Post-lock changes go through amend only. Never edit a locked spec
artifact in place, never reuse its old approval for changed bytes (the
digest differs, so the old approval is stale by construction), and never
start or continue ACT work against a spec whose changed sections have no
recorded impact analysis.

## Step 1 — Impact analysis (record before any new artifact)

Write the analysis into the configured plans/decisions path next to the
spec it amends. It must contain:

| Field | Content |
|---|---|
| `amends` | spec id being amended + its current digest |
| `reason` | what new evidence forces the change |
| `sectionsChanged` | per lock section (purpose / scope / acceptanceCriteria / risksDependencies / verification): old statement -> new statement, or `unchanged` |
| `tasksAffected` | every task bound to the spec (via `specId` or the plan's member `scenarioRefs`) with its current state; for each, which of its assigned scenarios change meaning |
| `reverificationRequired` | the exact scenarios/checks that must be re-run, and which tasks must re-enter ACT (voiding prior evidence) or re-collect outcome evidence before ACCEPT |
| `approvalsRequired` | new spec approval, new design approval bound to the new spec digest, and the task/plan approval — all fresh, over current digests |

Empty `sectionsChanged` rows are `unchanged`, stated explicitly — an
omitted section reads as "not assessed", not as "no impact".

## Step 2 — New locked revision

1. Create the amended specification as a NEW immutable spec artifact
   (existing `prepareSpecification` factory / `specification create`),
   linked to the old one with a subspec link of type `supersedes` when
   the surface supports it. The old artifact stays untouched as history.
2. Create a new design artifact bound to the NEW spec digest.
3. Populate every lock section in the structured data
   (`outcome.statement`, `scope[]`,
   `requirements[].scenarios[].then`, `constraints[]` or a dependency
   subspec link, `outcome.evidencePlan`) — `specify-change` Step 4.
4. Collect fresh approvals over the new spec, design and task/plan
   digests via the existing approval flow. This re-establishes the lock;
   until it exists, PLAN -> ACT stays blocked (`SPEC_LOCK_INCOMPLETE` /
   `APPROVAL_STALE` / `APPROVAL_NOT_APPROVED`).

## Step 3 — Re-bind affected tasks honestly

- Tasks still in PLAN bound to the old spec: re-bind them to the amended
  pair only through an existing gated mechanism (formal rebind/migration
  path or successor task records bound to the new pair). If the host
  surface offers no such path, stop and report the blocker — never
  hand-edit task or artifact store files, and never leave a task pointing
  at the superseded spec while claiming the amendment applies.
- Tasks already past PLAN: record in the analysis which re-enter ACT and
  which evidence is voided; re-entry follows the normal lifecycle edges.
- Update the plan traceability matrix (`prompts/plan-brief`) so every
  changed scenario still maps requirement -> task.

## Step 4 — Re-verify

Run exactly the `reverificationRequired` checks from Step 1 plus the
normal ACT-gate evaluation, and record the outcomes per affected task.
Unrun checks are reported as pending, never as passed.

## Output contract

```markdown
# Amend: spec <id> (<old digest prefix>)
## Reason
## Sections changed
| Section | Was | Now |
## Tasks affected
| Task | State | Scenarios affected | Re-verification required |
## New lock
- New spec: <id> (supersedes <id>) · New design: <id>
- Approvals: spec/design/task|plan digests approved <refs>
```

## Red flags

- Editing the locked artifact file or its rendered body in place.
- Reusing the pre-amend approval, or describing new bytes as "approved".
- Amending acceptance criteria without listing affected tasks/scenarios.
- Re-binding tasks by hand-editing store files instead of a gated path.

## Handoff

`specify-change` produces the next lockable revision; `plan-work`
re-plans affected tasks from the updated traceability matrix;
`implement-task` resumes only tasks whose Step 3 disposition is recorded.
