<!-- translated-from: docs/internal/methodology.md @ 2026-12-31 -->
# Organic and SDD

> English translation. The canonical Spanish document is
> [`../methodology.md`](../methodology.md); the Spanish text prevails if they diverge.

ODD means **Organic Driven Development** in Scopegrain. Observable
outcomes are acceptance criteria, not another definition of ODD.
Observability-Driven Development is a different, optional capability.

The runtime classifies declared facts; it does not automatically deduce
that the agent understood the code or that an authentic owner authorized
the change. Manifest inspection does not demonstrate semantic
understanding either.

## Implementation status

Classification, V2 tasks/plans, configuration, approvals, evidence and
ACT/ACCEPT gates are implemented. The evidence and gate blocks have
scoped tests recorded in [verification](verification.md).
The local full foundation suite completed one test file at a time;
scope and separate runs are in [verification](verification.md). The
Devin Local native pilot was validated in a real session (self-run) on
2026-11-17, the Antigravity App/CLI pilot on 2026-11-19 and the OpenCode
V2 pilot on 2026-11-23. The other projected hosts and surfaces still lack
a native real-session pilot. This guide does not attest behavior inside a
host without that validation.

## Modes

| `methodology` config | Behavior |
| --- | --- |
| `manual` | V1 compatibility; does not impose a migration of old records |
| `organic-sdd` | Lightweight record or SDD chain according to the declared facts |
| `sdd` | Requires formal references for change work |

An old configuration without the field is normalized to `manual` in
memory, without rewriting its bytes. New interactive onboarding
proposes `organic-sdd` and asks for confirmation; it is not applied
silently.

A V2 record keeps its controls even if `manual` is selected. Switching
a project to a strict mode does not convert its V1 tasks to V2: they
remain queryable, but need appropriate metadata to pass the gates.
There is no implicit upgrade of history.

`intake.mode` is a separate configuration (`off` by default): it
controls whether the agent classifies each request into a record
(capture, task or plan) following the catalog's `intake` resource. It
changes neither the methodology nor any gate.

## Proportional classification

The evaluation uses intent, authorization, understanding, uncertainty,
risk and continuity need. It does not use the number of lines or files.

- A read-only question or proposal does not authorize ACT or ACCEPT.
- Missing/rejected authorization, insufficient understanding, pending
  uncertainty or unknown risk block the change.
- Named risks, continuity requiring a formal record or an explicit SDD
  choice require the formal route.
- Bounded, understood work can use the lightweight route: a task with
  original request, scope, classification, verifications and review.
  It does not need fictional formal documents.

MCP does not register or reclassify facts; `scopegrain_methodology_check`
queries gates on existing records and does not authorize tools.
The agent must investigate and present the real decisions; not invent
authorization nor reduce a risk to obtain a permitted result.
A request containing secrets must be redacted with approval before
being saved.

## Formal chain

1. Create a structured specification with request, outcome,
   requirements, scenarios, scope and open questions.
2. Create a design bound to that specification's current digest.
3. Create a task or plan with real references and assigned scenarios.
4. Obtain current approvals of specification, design and plan; without
   a plan, the task approval stands in as its mini-plan.
5. Check ACT, implement within scope and walk the workflow.
6. Record checks and coverage of the assigned scenarios.
7. At REVIEW, prepare a report with operator-supplied evidence,
   approve that report and supply independent review or explicit
   waiver.
8. Check ACCEPT and then CLOSE according to the canonical workflow.

Every formal task has at least one scenario, including preparatory
ones. If none is verifiable, a technical scenario must be agreed or the
work regrouped; the system does not invent requirements or accept an
empty list. The plan covers the complete union of the specification's
scenarios. Each task verifies only its assignments: it must not wait
for a successor's work to close its own contribution.

Transitive dependencies must be in CLOSE. Approving a plan does not
turn its tasks into executed ones nor start agents.

### Exceptional first-binding migration

A `migration` artifact only repairs a legacy V3 task that is still pristine:
`PLAN`, no lifecycle transition events, verification/review/disposition,
formal references or `scenarioRefs`, no plan membership and no owned-task
sidecar. The bookkeeping entries `created`, `meta-update`, `authorized` and
`reassessed` are not transitions; they are covered by the CAS snapshot. The
admitted operation is `bind-formal-task`; there is no general
rebinding and no plan migration.

`migration create` derives the snapshot, static digests and scenarioRefs
from real state. It validates the CAS revision, scope containment in the
spec, absence of open questions, current spec/design approvals and a final
methodology that classifies exactly as SDD. It is dry-run by default and the
write is create-only. `migration apply` is not a PLAN/ACT transition: it
requires an individually approved approval of the migration artifact and
writes the single journaled CAS update with a `formal-binding-migration`
history event.

After that write, the later methodology gates of ACT, ACCEPT and CLOSE
revalidate the lineage of any task carrying that event. The check requires
the current migration artifact and its digest, a live migration approval,
coherent `migrationKey` and revision, a live or archived committed journal
operation, the CAS preimage and the snapshot postimage with their before/after
static digests. Any inconsistency accumulates as `MIGRATION_LINEAGE_INVALID`
and blocks fail-closed. If the event was deleted but the formal task still
matches a migration artifact's post-binding digest, that absence is invalid
lineage as well. This check is additive: it does not replace the normal spec,
design or task approvals.

The migration does not approve the resulting task. Because the task digest
changes, the operator must then create/answer the task/mini-plan approval
required by the normal gates. A non-pristine, planned, closed, owned or
out-of-scope task follows the supersede-and-link path; neither manual JSON
editing nor `task meta` can replace that path.

## Gates and permissions

ACT revalidates references, digests, plan membership, scenarios, scope
containment, absence of open questions, current approvals and closure
of dependencies. ACCEPT repeats those checks and requires exact
coverage of this task, verification, a current approved report and
review/waiver.

Scope paths are compared with their exact canonical spelling and
segment boundaries, without confusing `src/a` with `src/ab` or `SRC/a`.
UUIDs are resolved case-insensitively. Links and junctions are rejected
in containment checks.

Revoking consent or changing records invalidates the next gate. A block
occurs before creating the transition temp or replacing the task; own
locks are cleaned without recovering foreign locks.

A methodology query is **only a methodological check**. It does not
replace the workflow edge, `checkAction`, native permissions or
authorization for network, installations, publication or destructive
effects. A V2 task with empty scope may enter ACT, but does not receive
`edit` in `checkAction` or in the workflow package.

### Approvals as decision checkpoints

Approvals are treated as decision checkpoints, not as a per-action form: each
checkpoint declares owner (the answering actor or the delegating owner),
evidence (digest-bound target: task, plan or artifact, with its scope) and
declared confidence in the question. The current record adds no schema field;
the UX/CLI/viewer proposal shows summary, evidence and confidence before
answering (in the CLI, a read-only summary over `approvalTelemetry`; in the
viewer, the Approvals view shows the checkpoint with target/digest and
aggregate latency, without per-person history). `approvalTelemetry`
(`src/core/approval-telemetry.mjs`) is local,
read-only and aggregate: it counts volume by status and target kind, and
first-response and pending latency; it copies no actors or comments and is not
surveillance. Its limits: no authenticated human signatures and no per-person
fatigue metric.

## Evidence and report

`verification` keeps `checks` and may include `coverage` and
`outcomeEvidenceId`. Each coverage contains `requirementId`,
`scenarioId` and a non-empty list of valid `checkIndexes`. Pairs cannot
repeat ignoring case. Indexes point to declared checks, not executed by
this validator.

The report is a V2 `report` artifact, not an additional type. Its
`data` has nine fields: `schemaVersion`, `taskId`, `taskRevision`,
`taskDigest`, `specId`, `specDigest`, `designDigest`, `planDigest`,
`verificationDigest`. The `data` version is 1; the artifact version is
2. Without a plan, `planDigest` is null.

The verification digest includes checks and coverage, excluding the
report's own identifier to avoid self-reference. The report binds the
REVIEW revision prior to the ACCEPT transition. A new implementation
round requires a current report, even if the textual checks match the
previous round's.

Returning to ACT clears verification and review. Attaching a new
verification invalidates the previous review unless another is supplied
explicitly in the same call. Including `outcomeEvidenceId` inside a new
verification at ACCEPT does not avoid this rule either.

### Review independence and defect escape

Independent review requires a context, session or model distinct from the
author; the `schemaVersion: 2` record resolves two distinct registered
sessions, and any `fresh` path with declared labels or `waived` is classified
as a declared attestation, not authenticated identity. Defect escape is
measured with the recorded `ACCEPT -> ACT` proxy (post-accept rework):
`defectEscapeReport` (`src/core/review-escape.mjs`) publishes accepted
population, escapes and rate per arm (`fresh-registered`, `fresh-declared`,
`waived`, `same-context`, `absent`, `invalid`). There are no semantic defect
labels in the record: the proxy is not a defect count, and evidence
identifiers remain declarations. High-risk work additionally requires an
explicit human signature in the review (not just a second agent or label) and
self-review is never the only gate; an owner waiver is a declared state, not
an approved review. Fixtures comparing with and without independent review
use `compareReviewArms` over labelled observations, never invented figures.

### Operational order for a formal ACCEPT

1. `REVIEW` (or `REVIEW -> REVIEW`): attach the complete
   `verification`{checks, coverage} plus a valid `review` in one call.
2. `outcome create`: the report binds the current REVIEW revision and
   `canonicalDigest({checks, coverage})` of the stored verification.
3. `approval create` + `approval answer` for the report artifact
   (content-bound to its digest).
4. `task transition ACCEPT --evidence` carrying
   `verification`{the same checks+coverage,
   `outcomeEvidenceId`: report id} and `review`{...}. The attestation is
   evaluated on the candidate at `previousRevision` — the revision the
   report bound — so the locator belongs to the ACCEPT evidence itself.

Pitfall: a `REVIEW -> REVIEW` attach performed *after* `outcome create`
bumps the revision; the report goes stale
(`OUTCOME_BINDING_MISMATCH`) and must be recreated with a fresh
approval. Never attach `outcomeEvidenceId` through a self-loop.

## Interface and continuity

The new interface distinguishes work procedures (`plan-work`,
`implement-task`) from data operations (`specification create`,
`design create`, `approval`, `outcome create`, `methodology check`).
Creating a PLAN record or previewing an approval does not authorize
product. JSON creations preview by default; `--apply` is explicit.
Preview identifiers are not reserved.

Approval responses use expected revision and digest under CAS; they are
not applied as a generic file substitution. Old task/plan examples
without formal references require `manual` mode. The generic V1 `spec`
artifact is not a formal specification.

The runtime context is bound when loading the configuration or
starting MCP. After changing configuration/paths it must be resolved
again or the process restarted; there is no watcher. Project snapshots
do not replace the installed runtime's policies nor update silently.
There is no re-evaluation operation for blocked drafts: records must
not be covertly edited to make them pass. It may be necessary to create
an explicit new record and keep the previous one as history.

### Context and memory budget

The session packet supports a budget derived from the usable window
(`usableTokenBudget`: declared window minus reserve, multiplied by a
fraction) and a default advisory ceiling (`packetBudgetTokens=16000`);
worklog-tail compression is opt-in (`compress: true`), deterministic and
declares entries read and kept. The catalog index uses the same default
ceiling and declares truncation or a warning when exceeded. VantaDB
rehydration and projections use namespaces derived from project identity;
namespace isolation is not an authenticated ACL, and VantaDB remains
optional and frozen outside the stable surface. Full limits in
[VantaDB as the memory backend](../../en/vantadb.md).

## Single planner, verification and subagents

By default there is **a single planner** and **explicit verification** of every
change:

- **Single planner.** The lead agent (or the operator) owns the plan and task
  list; every other participant receives a concrete task with a contract,
  scope and exit criterion. No second parallel plan is opened and scope
  decisions are not delegated.
- **Verification by default.** Every change closes with a recorded concrete
  check (command executed and its output); "it should work" is not evidence.
  If it could not be run, it is reported as unverified.
- **Justified subagents.** Delegation happens only when decomposition
  justifies it: independent work on disjoint files, bounded research that does
  not block, or separate verification. A subagent is not used for something
  the planner can do in one step nor to avoid owner decisions.
- **Multi-agent coordination failure types (MAST).** When more than one agent
  is used, known failure signals are recorded in the evidence or short report:
  repetition of steps already done, disobedience of the specification or
  subtask contract, and lack of termination (a subagent that returns no
  bounded result). They are data for fixing the decomposition, not labels for
  blaming an agent.

Applying this frame does not change ODD classification: if the scope touches a
public contract, security, data or verification, the matching formal route
applies. See also [workflows](workflows.md) for lanes and worktrees.

## Boundary, derived-state and clock tests

The [testing patterns reference](../../../resources/core/references/testing-patterns.md)
fixes three rules every requirement must follow when writing scenarios:

- **Boundary terms**: "up to", "at least", "at most", "minimum", "maximum" or a
  threshold require cases at -1, exact and +1 (e.g. 49.99 / 50.00 / 50.01) and
  a prose decision on whether the exact edge is included.
- **Derived state**: counters, pending items and aggregates require an
  assertion independent from the primary effect plus one line on why it matters.
- **Clock and late delivery**: declare the authoritative clock (event time,
  server receipt or local processing), decide whether the exact instant is
  included, and test late delivery, duplicates, reordering and bursts after
  reconnection. Scopegrain clock surfaces that must declare it: exception
  `until`, verification records (`verifyRun`) and session/budget windows.

## Trust limits

Hashes bind validated records and declared payloads, not the complete
worktree, mutable log bytes or the truth of an assertion. Author,
reviewer and approver are attributed identities, not authenticated.
A historic report can be queried even if it no longer allows accepting
work.

There is no serializable transaction across all files nor continuous
permission locking. Path checks are not an operating-system sandbox
against hostile concurrent filesystem substitutions. Scopegrain does
not intercept native tools nor turn a prompt chain into a guarantee of
security or universal absence of hallucinations.

Investigation escalation is a policy and a procedure: record the causal
hypothesis, review repeated failures and request network access when
needed. It is not a hidden executor of searches, models or agents.

Enforcement boundary: the runtime only mechanizes the reworks counter —
`revisitDesignAfterAttemptsWithoutProgress` (3 `VERIFY→ACT` rework cycles
without a `RESEARCH` visit block `→ACT`). The causal-similarity half
(`investigateAfterSimilarFailures`, 2 causally similar failures →
investigate) is declared and NOT mechanized: failure hypotheses are not
a record field and causal similarity is never inferred from counts —
judging it remains the agent's obligation per
`resources/core/rules/research-escalation.md`.
