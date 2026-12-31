<!-- translated-from: docs/internal/legacy-task-system-equivalence.md @ 2026-12-21 -->
# Legacy task-system C0 in Scopegrain: equivalence and fields

The legacy `.opencode/task-system` defines the C0 machine, per-type templates, the task file, gates P/D/V/C, budgets, stagnation, memory rotation and the review gate. This document maps every element to Scopegrain's task record and methodology with status `covered`, `adapted` or `discarded` (with a reason), and pins which covered fields exist in the record.

## C0 states

| Legacy | Scopegrain | State | Note |
|---|---|---|---|
| `PLAN` | `PLAN` | adapted | Exits to `RESEARCH`, `STALL` and `ABANDON` are added; planning still has no `edit`. |
| `ACT` | `ACT` | adapted | The only state with `edit`; holds scope and methodology gates on entry; there is no native tool enforcement. |
| `VERIFY` | `VERIFY` | adapted | Retry returns to `ACT` (legacy returned to `PLAN`); verification is recorded as `pass`/`fail`/`error` checks and only `pass` accepts. |
| `COLLATERAL` | `COLLATERAL` | adapted | Adds `ACT`, `STALL` and `ABANDON`; keeps collateral error diagnosis. |
| `RESEARCH` | `RESEARCH` | adapted | Returns to `PLAN`, `ACT`, `STALL` or `ABANDON`; keeps research before implementation. |
| `EVALUATE` | `EVALUATE` | adapted | Failure returns to `ACT`; adds `STALL` and `ABANDON`; self-evaluation requires no edit. |
| `REVIEW` | `REVIEW` | adapted | Accepts fresh review with different contexts or owner waiver; rejection returns to `ACT` (not directly to `VERIFY`) and `REVIEW` to `REVIEW` attaches evidence. |
| `ACCEPT` | `ACCEPT` | covered | Requires verification with `pass` checks, `approve` review and a closed checklist; adds `ACT`, `STALL` and `ABANDON` exits. |
| `CLOSE` | `CLOSE` | covered | Terminal; archives the outcome in the progress log. |
| `STALL` | `STALL` | adapted | Two consecutive stalls trigger `STALL_GATE_BLOCKED`; `STALL` to `PLAN` requires `stallClearance`. |

`ABANDON` is a terminal state added by Scopegrain: an open task with `discarded` or `cancelled` disposition can only move to `ABANDON`; it requires no evidence or methodology gate and has no exit. Legacy had no separate abandonment state.

## Per-type templates

| Legacy | Scopegrain | State | Note |
|---|---|---|---|
| `bug-fix` | `type: bug` and `workflow-profiles` reference | adapted | Guide phases in `workflow-profiles`; debugging evidence fits `analysis.debugEvidence`; there is no per-phase allowed-tools enforcement. |
| `feature-add` | `type: feature` and `workflow-profiles` reference; formal SDD chain (`specId`/`designId`, `specLock`) | adapted | Phases are guidance; the formal spec is required only under SDD methodology or specLock; the light `organic-sdd` route classifies work without a fictitious spec. |
| `refactor` | `type: refactor` and `workflow-profiles` reference | adapted | audit/migrate/cleanup/verify phases are guidance; the host runs the per-slice check and the harness does not force it. |
| `research` | `type: research` and `workflow-profiles` reference | adapted | scoping/searching/extracting/synthesizing/verifying phases are guidance; the work uses the research commands and references. |
| `nine-second-saloon` | discarded as a dedicated type | discarded | VantaDB-specific incident workflow; it has no dedicated profile. `ops`/`mixed` plus approvals and workflow gates cover safe work; no new type is added. |

The current record types are `bug`, `feature`, `refactor`, `research`, `docs`, `ops` and `mixed`; `docs`, `ops` and `mixed` follow the generic loop without a per-type phase profile.

## Task file sections

| Legacy section | Current fields or mechanism | State | Note |
|---|---|---|---|
| `metadata` (Metadata) | `id`, `title`, `slug`, `state`, `revision`, `priority`, `type`, `effort`, `estimate`, `source`, `planKey`, `createdAt`, `updatedAt`, `tags`, `budget` | adapted | State and `last-synced` are replaced by `state`, `updatedAt` and `revision` CAS; `PENDING`/`IN PROGRESS`/`COMPLETED`/`FAILED` are expressed with workflow states. |
| `blast-radius` (Blast Radius) | `blastRadius` (`summary`, `affectedPaths`, `riskNote`), `scope` | adapted | `affectedPaths` requires canonical relative paths; non-path components belong in `summary` or `riskNote`. |
| `rule-0-impact` (Mapped impact) | `analysis.impact`, `analysis.blastRadius`, `blastRadius` | adapted | The impact map is kept as declarative text; there is no mechanical gate verifying prior file reads (that stays in the host). |
| `contract` (Contract) | `contract` | covered | Mandatory verifiable contract at creation; other fields complement it. |
| `spec` (SDD Spec) | `specId`, `designId`, `scenarioRefs`, `methodology` and `specification`/`design` artifacts | adapted | The formal chain exists for SDD; the light route requires no fictitious spec and methodological classification decides. |
| `domain-invariants` (Domain invariants) | `analysis.invariants`, `analysis.debt`, `verification.checks` | adapted | Invariants and debt are declarative text; verification commands are recorded as checks with `command`, `cwd` and `status`. |
| `recitation` (Recitation) | session packet (`scopegrain context`), `task doc`, `state` and `history` | adapted | The packet and readable record derive from the stored record; MCP `activeGoal`/`nextAction` fields and a stored recitation are not replicated. |
| `technical-debt` (Technical debt) | `analysis.debt` | adapted | Debt is declarative text; there is no debt ledger balance or automatic block. It is complemented by `notes` and `tags`. |
| `definition-of-done` (Definition of Done) | `verification` (checks and coverage), `review`, `expectedOutputs`, `analysis` | adapted | Task/ACCEPT/CLOSE levels are mechanized with checks, coverage, review and checklist; commit/release levels are host/CLI practices, not record gates. |
| `required-tools` (Required tools) | `allowedTools`, `requiredCapabilities`, `skills`, `agentRole`, `modelTier`, `executionType` | adapted | Declarative: the host routes and applies; Scopegrain neither intercepts native tools nor runs a router. |
| `investigation-notes` (Investigation Notes) | `notes`, `source`, `investigate` and `research` commands | adapted | Notes are append-only in `notes`; findings and sources live in the research record or report. |
| `unknowns-vs-pending` (Unknowns vs Pending) | `uncertainty` (`uphill`, `downhill`) | adapted | Declarative counters; closure requires evidence and review and does not automatically recompute `uphill` or `downhill`. |
| `debug-evidence` (Phase 1 Debugging Evidence) | `analysis.debugEvidence`, `type: bug`, `notes` | adapted | Debugging evidence is declarative text; the RED to GREEN rule and strict step order are not mechanically imposed. |
| `security-performance` (SECURITY and PERFORMANCE phases) | `analysis.security`, `analysis.performance`, `dataClassification`, `sideEffects`, `scope` | adapted | Declarative assessments and data classification; there is no automatic trigger by path type. |
| `steps` (Steps) | `steps` (`name`, `status`, `verify`, `files`, `action`) and `task step` command | covered | Each step stores name, status, verification and optional files or action; `task step` mutates one by index with CAS. |
| `dependencies` (Dependencies) | `dependsOn`, `relations`, plan DAG with `planKey` | covered | Dependencies by task UUID and by plan key; `plan next` and the ACT gate enforce them. |
| `review-gate` (Review) | fresh `review` or waiver, `reviewRubric`, `verification` | adapted | The gate requires an `approve` review in ACCEPT; fresh requires different contexts; identity is declared, not authenticated. |
| `notes` (Notes) | `notes` and `task note` command | covered | Append-only notes with CAS. |
| `references` (References) | catalog resources (`resources/manifest.json`), `skills` | adapted | References load from the catalog per consumer; the record stores exercised `skills`, not a per-task reference list. |
| `context-save-point` (Context Save Point) | `state`, `history`, `revision`, `notes`, journal and sessions; `task doc` | adapted | Context saving is split across history, revision, notes, journal and sessions; pending branch and CI are not record fields (use `notes` or `tags`). |

## Gates P/D/V/C

| Legacy gate | Current implementation | State | Note |
|---|---|---|---|
| `P` (Plan) | plan semantic layer: `triage`, `cynefin`, `riskRegister`, `premortem`, `stopConditions`, `acceptanceCriteria`, `closeContract`, `blocking` annotation | adapted | Plan triage is validated as a field (`do`, `defer`, `skip`, `blocked`) and pending `blocking` blocks ACT; the legacy markdown plan does not exist as such. |
| `D` (Discovery) | `methodology` (classification and assessment), `clarify-intent` and `resolve-ambiguity` skills, owner-decision `blocking` that blocks ACT | adapted | The human gate is kept as classification and explicit blocking; heuristic triggers (high blast radius, hot path, public API, missing spec) are discarded as automatic computation because there is no reliable estimator and the operator decides. |
| `V` (Verify x2) | `consecutiveStallThreshold: 2`, `STALL_GATE_BLOCKED`, `stallClearance`, `VERIFY` edges to `ACT` or `STALL` | adapted | The two-failure threshold is kept as two consecutive stalls; error equality (file, line, message) is not compared and no root cause is synthesized automatically. |
| `C` (Closure) | `ACCEPT` and `CLOSE` gates (verification, coverage, review, checklist, `closeContract`), `COLLATERAL` state, `relations` and `dependsOn` | adapted | Closure gates are evidence and CAS; commit, `git status` and collateral quarantine remain host-side; `COLLATERAL` keeps the diagnosis route. |

There is no `GATES_EVALUADOS` field: gate evaluation lives in methodology, history, notes and evidence; no parallel counter is invented.

## Budgets

| Legacy | Current field | Harness default | State | Note |
|---|---|---|---|---|
| `maxIterations` | `budgetDefaults.maxIterations` | `10` | adapted | Declarative budget with opt-in enrollment per task or plan; counts recorded iterations (transitions), not native turns. |
| `maxToolCalls` | `budgetDefaults.maxRecordedOperations` | `40` | adapted | Counts recorded operations, not native tool calls; there is no tool interception. |
| `maxSubAgents` | `budgetDefaults.maxSubAgentDispatches` | `40` | adapted | Counts recorded dispatches; `plan_member_dispatch` is explicit registration and there is no member execution primitive. |
| `maxConsecutiveFails` | `budgetDefaults.maxConsecutiveFails` | `5` | adapted | Keeps the consecutive-failure ceiling in the budget ledger. |
| `maxDurationMinutes` | `budgetDefaults.maxDurationMinutes` | `120` | adapted | Wall-clock budget; it also sets the inactivity TTL for episodic memory rotation. |

Values in `policy/operation-limits.json` are fallbacks for records enrolled with an explicit `budget`; they do not enroll legacy work by themselves. Raising limits from the task itself is rejected with `BUDGET_SELF_ELEVATION`.

## Stagnation

| Legacy | Current mechanism | Current value | State | Note |
|---|---|---|---|---|
| `stagnation` (Gate V: two verify failures with the same error) | `constraints.consecutiveStallThreshold`, `STALL_GATE_BLOCKED`, `stallClearance` and `consecutiveStalls` counter | `2` | adapted | Two consecutive stalls match the threshold; error equality is not compared and no root cause is synthesized; without an answer `ABANDON` or `stallClearance` on `STALL` to `PLAN` is available. |

## Memory rotation

| Legacy | Current mechanism | Current value | State | Note |
|---|---|---|---|---|
| `lessons-decisions` (`lessons.md` and `decisions.md` at 50 KB or 200 lines) | append-only JSONL logs under `paths.memory` with `memoryRotationThresholds` and immutable archive under `archive/` | `1048576 bytes / 1000 lines / 120 min` | adapted | Not markdown and not 50KB/200: thresholds derive from `operation-limits.maxDocumentBytes`, `MAX_TAIL` and the inactivity TTL of `maxDurationMinutes`; rotated files are evidence and are never deleted. |
| `sessions` (session files `ses_*.json` with 30-day TTL and cap 50 or 20) | runtime registered sessions and journal; no TTL file pruning | `(no equivalent)` | discarded | The runtime does not prune session files by TTL; it keeps registered sessions and retention depends on the store and its paths. Reason: the legacy session directory is not replicated. |
| `verify-log` (`verify-log.jsonl` at 50 KB or 200 lines) | verification evidence in `verify-run` and journal; no truncatable aggregate log | `(no equivalent)` | discarded | Verification evidence is never truncated or aggregated into a legacy log; it lives in journaled operations. |

## Fresh review gate

| Legacy | Current mechanism | State | Note |
|---|---|---|---|
| `review-gate` (different agent from the implementer) | fresh review: `authorContext` equals the task's, `reviewerContext` differs (`freshContextsMustDiffer`), v2 schema with registered and distinct context ids, explicit owner waiver, `approve` mandatory in ACCEPT | covered | Context separation is mechanically validated; identity is a declaration, not authentication. v1 schema only requires distinct strings; v2 also binds registered contexts. |

## Covered record fields

| Field | Type or shape | Use in the equivalence |
|---|---|---|
| `id` | UUID | Task identity and stable reference. |
| `title` | string | Record title. |
| `slug` | string | Readable `NNN-slug` identifier. |
| `contract` | string | Verifiable task contract. |
| `scope` | canonical relative path | Allowed write scope and impact boundary. |
| `authorContext` | string | Task author context. |
| `state` | workflow state | Current state in the state machine. |
| `revision` | int | Task CAS revision. |
| `verification` | object | Verification checks, coverage and evidence. |
| `review` | object | Fresh review or waiver and verdict. |
| `methodology` | object or null | Methodological assessment and authorization. |
| `specId` | UUID or null | Formal specification of the SDD chain. |
| `designId` | UUID or null | Formal design of the SDD chain. |
| `planKey` | string or null | Plan it comes from or belongs to. |
| `scenarioRefs` | UUID list | Assigned formal scenarios. |
| `createdAt` | ISO timestamp | Record creation. |
| `updatedAt` | ISO timestamp | Last write (replaces `last-synced`). |
| `history` | event list | Record history and context saving. |
| `backlog` | slug or null | Named task backlog. |
| `disposition` | object or null | Non-terminal or terminal disposition. |
| `priority` | enum p0, p1, p2, p3, backlog or null | Declared priority. |
| `severity` | enum critical, high, medium, low, info or null | Declared severity. |
| `type` | enum bug, feature, refactor, research, docs, ops, mixed or null | Work type and phase profile. |
| `effort` | enum hours, day, days, weeks or null | Declared effort. |
| `estimate` | `{turns, appetite}` or null | Estimated turns and Shape-Up appetite. |
| `source` | string or null | Task origin or source. |
| `dependsOn` | ID list or null | Declared dependencies. |
| `relations` | object of lists or null | Typed relations (see, supersedes, duplicateOf, blocks). |
| `goalIds` | UUID list or null | Goal links. |
| `tags` | string list or null | Free labels. |
| `blastRadius` | `{summary, affectedPaths, riskNote}` or null | Impact and affected paths. |
| `analysis` | object or null | `blastRadius`, `impact`, `invariants`, `debt`, `debugEvidence`, `security`, `performance`. |
| `steps` | step list or null | Atomic decomposition with status and verification. |
| `notes` | string list or null | Append-only notes. |
| `skills` | string list or null | Skills exercised by the task. |
| `uncertainty` | `{uphill, downhill}` or null | Open unknowns and pending work. |
| `allowedTools` | string list or null | Declarative list of permitted tools. |
| `requiredCapabilities` | string list or null | Capabilities required to route the executor. |
| `agentRole` | string or null | Declared agent profile. |
| `expectedOutputs` | output list or null | Expected artifacts with optional existence checks. |
| `sideEffects` | enum none, reversible, irreversible or null | Declarative effect classification. |
| `executionType` | enum atomic, delegated, hitl or null | Declarative execution pattern. |
| `outputContract` | string or null | Pointer to the output contract or template. |
| `reviewRubric` | string or null | Criteria for the fresh reviewer. |
| `fallback` | `{onFail, note}` or null | Preferred failure destination. |
| `contextInheritance` | enum isolated, summary, full or null | Context inheritance on resume. |
| `modelTier` | enum fast, standard, reasoning or null | Model profile for the host. |
| `directives` | string list or null | Instructions the host may inject. |
| `sharedContext` | `{string: string}` or null | Shared task variables. |
| `dataClassification` | enum public, internal, confidential, pii or null | Data sensitivity. |
| `budget` | `{turns, notes, limits}` or null | Task enrollment and operational ceilings. |

## Universality and customization

This document is a provenance and equivalence record, not a fixed product configuration. Scopegrain keeps the state machine, CAS, evidence and declarative field model as a universal core; VantaDB legacy behavior is not embedded as a mandatory workflow.

- Adjustable per project: `config.json` (`locale`, `hosts`, `paths`, `methodology`, `intake`, `catalog.selection`, `versioning`), catalog and profile selection, catalog resources and per-task or per-plan declarations (`type`, `priority`, `budget`, `methodology`, `triage`, `blocking`, `closeContract`, declarative fields).
- Defaults in `policy/workflow.json`, `policy/operation-limits.json` and `policy/methodology.json` are canonical installation policy; project copies are references, not overrides (see `docs/internal/architecture.md`). They are not presented as mandatory personal preferences.
- Exact legacy thresholds (50 KB/200 lines and 10/40/40/5/120) are not product mandates: current values derive from installed policy and can be declared per task or plan where the contract allows it (`budget`). Changing global defaults requires a product or policy decision, not editing a project JSON.
- All eight decisions are now effective personalization: the six configuration families are validated in `config.personal` and the two policy families (`memoryRotation`, `pipelineCheckpoints`) live in `.scopegrain/policy/personal.json`, with optional `limits.memoryRotation`, `limits.budgetDefaults` and `skillOverrides`. The `onboarding-personal.jsonl` record remains append-only provenance. Each choice changes real behavior in routing, scoring, memory, budgets, native agents, activation or telemetry export; `pipelineCheckpoints` is exposed in packets because CAS/journal evidence cannot be disabled.

## Limits

- The mapping declares functional coverage, not literal parity with the legacy task-system: state names and several edges change to close the loop with evidence and CAS.
- Declarative fields (`allowedTools`, `sideEffects`, `executionType`, `outputContract`, `reviewRubric`, `fallback`, `contextInheritance`, `modelTier`, `directives`, `sharedContext`) are intent for the host: Scopegrain neither intercepts native tools nor runs a model router.
- `tests/task-system-equivalence.test.mjs` pins this equivalence: it validates the state, section, gate, budget, stagnation, memory and review tables against `policy/` and the real record, and checks that the listed fields exist on a created task.
