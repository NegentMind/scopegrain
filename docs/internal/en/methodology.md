<!-- translated-from: docs/internal/methodology.md @ 2027-01-01 -->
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

The offline ODD pilot (task 3f88fc6d, G16) audits this classification and
measures the formal-route overhead over the light route: 26/26 agreement
with honest declarations, 12/12 escapes with a single understated trigger,
0/4 with a double trigger and 12/12 false positives when over-declaring; the
formal route costs +18 CLI steps, +8.5 evidence records and +665.84 ms of
in-process harness per scenario (bootstrap CI 631.88-702.32). The offline
result does not authorise v3 or rigor automations and keeps the current
classification; design, pre-registration and limits in
[odd-pilot-2027-01-01.md](odd-pilot-2027-01-01.md).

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
declared confidence in the question. The current record adds no schema field
and invents no confidence: `approvalCheckpointSummary`
(`src/core/approvals.mjs`) derives the declared owner (the last answering
actor or `unassigned`), the evidence (target/digest/scope) and returns
`confidence: { recorded: false, level: null }` because the record has no
confidence field. `approval show DIGEST` includes that `checkpoint`;
`approval show summary` returns the read-only aggregate summary;
`scopegrain_approval_get` exposes the same checkpoint and accepts
`telemetry: true`; the Approvals view and `/api/approvals` show the checkpoint
with target/digest and aggregate telemetry, without per-person history.
`approvalTelemetry` (`src/core/approval-telemetry.mjs`) is local,
read-only and aggregate: it counts volume by status and target kind,
first-response and pending latency, and aggregate fatigue indicators (pending
backlog, re-answer ratio, observed window, decisions per day and peak day). It
copies no actors, comments or target content, writes no new telemetry and is
not surveillance or an individual fatigue score. Its limits: no authenticated
human signatures and no individual fatigue metric.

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

### Light Outcome V2 under closeContract

A `closeContract` with `outcome: "required"` applies to every member,
including light ones. Since the owner decision of 2027-01-01 the gate
requires Outcome V2 evidence for them: at ACCEPT and at CLOSE revalidation,
`verification.outcomeEvidenceId` must resolve to a typed, approved V2 report
bound to the task; a missing locator yields
`CLOSE_CONTRACT_OUTCOME_REQUIRED`, an unresolved or unbound one yields
`CLOSE_CONTRACT_OUTCOME_INVALID`.

The `outcome create` factory accepts a light task (V2/V3 with neither
`specId` nor `designId`) only when some plan it belongs to declares
`closeContract.outcome: "required"`; otherwise it fails with
`OUTCOME_INVALID` ("not a formal ..."). `data` keeps the nine fields with
`specId`, `specDigest`, `designDigest` and `planDigest` set to `null`, and
binds `taskId`, `taskRevision` (the REVIEW revision), `taskDigest` and
`verificationDigest`; references include the task and the plan JSON that
imposes the contract. A light report carrying non-null formal fields is
rejected (`OUTCOME_BINDING_MISMATCH`), and `validateOutcomeData` requires
`specId`/`specDigest`/`designDigest` to be either all `null` or all typed
(`OUTCOME_DATA_MALFORMED`).

Declared limits: the closeContract gate does not compare real
spec/design/plan digests or scenario coverage (they do not exist for light
tasks) and still publishes `outcomeEnforced: "typed-task-binding"` with
`outcomeNotEnforced` (`specDigest`, `designDigest`, `planDigest`,
`scenarioCoverage`) both in `evaluateCloseContract` and in the
`evaluateMethodology` result when applicable contracts exist. Light tasks
without a closeContract requiring outcome keep the previous behaviour: no
outcome evidence is required and, if a locator is supplied at ACCEPT, it is
validated with the same task-bound subset and `null` formal fields. The
report body remains operator-declared and approval is content-bound, not
truth authentication.

### Review independence and defect escape

Independent review requires a context, session or model distinct from the
author; the `schemaVersion: 2` record resolves two distinct registered
sessions, and any `fresh` path with declared labels or `waived` is classified
as a declared attestation, not authenticated identity. Defect escape is
measured with the recorded `ACCEPT -> ACT` proxy (post-accept rework):
`defectEscapeReport` (`src/core/review-escape.mjs`) publishes accepted
population, escapes and rate per arm (`fresh-registered`, `fresh-declared`,
`waived`, `same-context`, `absent`, `invalid`), and `reviewEscapeReport(ctx)`
wraps the store read with an explicit error marker. There are no semantic
defect labels in the record: the proxy is not a defect count, and evidence
identifiers remain declarations. High-risk work additionally requires an
explicit human signature in the review (not just a second agent or label) and
self-review is never the only gate; the record has no separate enforced
human-signature field, so this stays a declared protocol obligation. An owner
waiver is a declared state, not an approved review. Fixtures comparing with
and without independent review use `compareReviewArms` over labelled
observations, never invented figures. The offline fixture
`tests/fixtures/approvals-review-wave-review-escape.json` is synthetic and
the comparison reproduces with
`node --test tests/approvals-review-wave-review-escape.test.mjs`; no real
runs with distinct models were executed because they require network and
model spend with explicit authorization, so this offline evidence claims no
measured efficacy. `REVIEW_ESCAPE_PROTOCOL` publishes the protocol and limits.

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
fraction). Documented defaults exported beside the helpers are
`USABLE_BUDGET_DEFAULT_RESERVE_TOKENS=2048`,
`USABLE_BUDGET_DEFAULT_RATIO=0.6` and
`COMPRESS_LOG_DEFAULT_MAX_ENTRIES=6`; an explicit `tokenBudget` always wins
over the derived figure. Adaptive trim remains opt-in (without `tokenBudget`
there is no `budget` block and no trimming), and the default advisory ceiling
is `packetBudgetTokens=16000` (`policy/operation-limits.json`). The catalog
index uses the same policy value as its default ceiling
(`scripts/context-cost.mjs` reads it from operation limits instead of
duplicating a number) and declares truncation or a warning when exceeded.

Warnings are visible in `warnings[]`: the packet warns when the `wire`
figure exceeds `packetBudgetTokens` even when other warnings already exist
(outbox debt, stale index, stale derived docs), warns when an explicit or
window-derived budget remains exceeded after trimming (irreducible sections),
and the catalog summary declares truncation or overage in
`catalogBudget.warnings`. `tokenEstimate.wire` is the honest self-inclusive
figure and includes the warnings' own bytes.

Worklog-tail compression is opt-in (`compress: true`), deterministic
(evenly spaced head/tail sampling, 6 entries by default), does not mutate
the input and declares `compressed` with entries read and kept. Adaptive trim
follows a declared tier order: VantaDB rehydration, catalog summary (`byKind`
then the section), `activity`/`progress` tails (keeping at least one entry)
and sessions; `tasks` and workspace identity are never dropped and every
trim is declared (`droppedForBudget`, `summary`, `byKindDroppedForBudget`,
`sessionsDroppedForBudget`).

When the fingerprint check proves the structure index stale
(`structure.stale: true`), the packet's `structure` section is compacted:
it keeps `indexed`, `fingerprint` (stored/actual), `summary`, `liveFiles`,
`recommendedCommand` (`scopegrain structure refresh --project . --apply`)
and, with an active scoped task, only the `relevant.matched`/`relevant.total`
counts with `files: []`, `filesOmitted: true` and
`filesOmittedReason: "structure-index-stale"`; it does not dump rows from an
outdated index. With a fresh index the bounded 200-row relevant slice stays,
and with `--no-structure` (stored unchecked view, `stale: null`) the previous
shape is unchanged. The freshness probe remains a read-only stat-only
rescan: compaction reduces packet bytes, not that probe's duration.

The `metrics --usage` report still derives from local operational state and
never invents LLM token consumption per task (the host does not expose it; it
lives in host logs/sessions). The only MCP origin signal is an opt-in,
bounded invocation log: with `SCOPEGRAIN_MCP_USAGE_LOG=1` in the MCP server
process, every server-handled tool call appends one payload-free line
(`{schemaVersion:1, at, tool}`, no arguments or results) to
`<paths.state>/cache/mcp-usage.jsonl`, capped at 2000 lines / 256 KiB with the
oldest trimmed; it is best-effort (a write failure never affects the tool
result) and direct `createMCPTools` handler probes are not counted. Without
that log or opt-in, MCP rows stay zero; the report declares this in
`reader.mcpUsageLog` (`status`, `entries`, `malformed`, `hint`) and in
`limits`, and zeroes mean "no attributed signal", never proven non-use.
The opt-in OpenCode plugin signal (`SCOPEGRAIN_OPENCODE_USAGE_LOG=1`) adds
`opencode-usage.jsonl` under `<paths.state>/cache/` (2000 lines / 262144
bytes) with `kind` tool|context, mcp|cli|native surface, tool, active task,
`durationMs` and `contextBytes` (UTF-8 bytes, not tokens), no prompts or
secrets; `metrics --usage` adds it in the `opencode` section and in
recognized cli/mcp rows. Host LLM token consumption remains in
`opencode.db`/OpenCode sessions and is not read or invented.

Local operational memory lives under `paths.memory` resolved inside each
project root (records isolated per project; closed log-name namespace with no
path escape) and separates the active JSONL segment from immutable archive
segments (`archives: true` reads across them). VantaDB rehydration and
projections derive pure namespaces from project identity
(`l1/sg-<projectHash>` per project, without area fragmentation;
`sg-formal-v1-<scopeHash>` area-sensitive; derived `l1`/`l3`); namespace
isolation is not an authenticated ACL, the global `memory_recall` pool
remains a documented hazard and VantaDB stays optional and frozen outside the
stable surface. Offline validation is deterministic (packet/index fixture
and pure namespace functions); there is no backend spawn in these tests. The
real paid-model A/B of curated projection (3fde81a8) and compression
(9e465b01) was recorded afterwards in
[real-token-ab-2026-12-31.md](real-token-ab-2026-12-31.md) (12 sessions,
USD 0.037, compression only through a fixture MCP; variance and limits in the
report). Full limits in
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
