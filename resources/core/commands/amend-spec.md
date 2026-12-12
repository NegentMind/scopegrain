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
| `delta` | requirement-level classification against the locked spec: `ADDED` ids only in the new revision, `MODIFIED` ids present in both with a changed statement/scenario, `REMOVED` ids only in the locked spec; unchanged ids accounted for explicitly (definition, validation and example below) |
| `tasksAffected` | every task bound to the spec (via `specId` or the plan's member `scenarioRefs`) with its current state; for each, which of its assigned scenarios change meaning |
| `reverificationRequired` | the exact scenarios/checks that must be re-run, and which tasks must re-enter ACT (voiding prior evidence) or re-collect outcome evidence before ACCEPT |
| `approvalsRequired` | new spec approval, new design approval bound to the new spec digest, and the task/plan approval — all fresh, over current digests |

Empty `sectionsChanged` rows are `unchanged`, stated explicitly — an
omitted section reads as "not assessed", not as "no impact".

### Delta: definition and validation against the locked spec

Classify by requirement id (case-insensitive, as runtime uniqueness and
task scenario bindings match) between the locked spec named in `amends`
and the proposed new revision; scenario ids classify likewise inside each
requirement. The delta is derived from `requirements[]` on both sides —
never stored in structured spec data and never a second requirements
list; the new artifact's `requirements[]` stays authoritative.

Validation — every rule must hold, re-checked in Step 2 against the
created artifact before any approval is collected:

1. Exact partition: every requirement/scenario id on either side is
   classified exactly once — `ADDED`, `MODIFIED`, `REMOVED`, or explicitly
   unchanged. An unaccounted difference invalidates the delta.
2. Referential: an `ADDED` id is absent from the locked spec;
   `MODIFIED`/`REMOVED` ids are present in it (scenario ids likewise
   within their requirement).
3. Real diff: `MODIFIED` names the differing fields (`statement`, or per
   scenario `given`/`when`/`then`, old -> new); identical content is
   unchanged, never modified. A renamed id is `REMOVED` + `ADDED`, never
   `MODIFIED` — identity is the id bound tasks reference.
4. Removal accounted: each `REMOVED` requirement/scenario states its
   reason and appears in `tasksAffected` with its disposition; anything
   bound to it is voided or re-bound only via Step 3.
5. Derived, not stored: if the recorded delta and either `requirements[]`
   disagree, stop and re-derive the delta — never treat the delta as a
   second list to maintain alongside the new spec's requirements.

Worked example (own text, complete). Locked spec `S1` carries
`REQ-1/SC-1` (then: "report shows total"), `REQ-2/SC-2` and
`REQ-3/SC-3`. The proposed revision `S2` carries `REQ-1/SC-1` (then:
"report shows total and tax"), `REQ-2/SC-2` identical, and new
`REQ-4/SC-4`; `REQ-3` is dropped:

| Class | Requirement | Scenario | Was (locked) | Now (new) |
|---|---|---|---|---|
| `MODIFIED` | `REQ-1` | `SC-1` | then: report shows total | then: report shows total and tax |
| `ADDED` | `REQ-4` | `SC-4` | — | full given/when/then in `S2` |
| `REMOVED` | `REQ-3` | `SC-3` | locked statement | — (reason + affected tasks recorded) |

Unchanged, accounted: `REQ-2/SC-2`. Partition check: `S1`
{`REQ-1`, `REQ-2`, `REQ-3`} and `S2` {`REQ-1`, `REQ-2`, `REQ-4`} are each
classified exactly once — delta valid.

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
4. Re-derive the Step 1 delta from the locked artifact's `requirements[]`
   and the NEW artifact's `requirements[]`, and compare it row by row
   against the recorded delta. Any mismatch stops the amend here: correct
   and re-derive the impact analysis, and collect no approvals over a
   delta that does not describe the new bytes.
5. Collect fresh approvals over the new spec, design and task/plan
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

## Step 5 — Archive the closed change

Archiving is record closure, not a new lifecycle state: affected tasks
still close through the normal ACCEPT -> CLOSE edges. Once their
re-verification evidence is recorded (Step 4), finish the impact-analysis
record as the archived change proposal: it references the locked spec
id+digest, the new spec id+digest, the new design id, the fresh approval
refs, the validated delta, and the per-task re-verification
outcomes/evidence refs. Keep it in the same configured plans/decisions
path (Step 1); the old artifact stays untouched history. A delta whose
evidence is still pending stays open and is reported pending — never
archived as closed.

## Output contract

```markdown
# Amend: spec <id> (<old digest prefix>)
## Reason
## Delta (validated against locked spec <id>)
| Class | Requirement | Scenario | Was | Now |
Unchanged, accounted: <requirement/scenario ids>
## Sections changed
| Section | Was | Now |
## Tasks affected
| Task | State | Scenarios affected | Re-verification required |
## New lock
- New spec: <id> (supersedes <id>) · New design: <id>
- Approvals: spec/design/task|plan digests approved <refs>
## Archived change
- Analysis record: <path> · locked <id>@<digest prefix> -> new <id>@<digest prefix> · design <id> · approvals <refs> · evidence <refs>
```

## Red flags

- Editing the locked artifact file or its rendered body in place.
- Reusing the pre-amend approval, or describing new bytes as "approved".
- Amending acceptance criteria without listing affected tasks/scenarios.
- Re-binding tasks by hand-editing store files instead of a gated path.
- A delta stored in structured spec data, or kept as a second requirements
  list that can drift from `requirements[]`.
- An `ADDED` id the locked spec already contains, a `MODIFIED`/`REMOVED`
  id it does not, a renamed id classified as `MODIFIED`, or any
  requirement/scenario difference left unaccounted.
- Archiving the change while re-verification evidence is still pending.

## Handoff

`specify-change` produces the next lockable revision; `plan-work`
re-plans affected tasks from the updated traceability matrix;
`implement-task` resumes only tasks whose Step 3 disposition is recorded.
