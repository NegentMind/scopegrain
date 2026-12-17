# Portable Backlog

A useful item states identity, goal, scope, acceptance, dependencies and
status. The owner's backlog may use a different representation.
Scopegrain plans use stable task keys mapped to UUID task records.
Readiness is derived from current dependencies; CLOSE is not inferred from
a prose summary. Priority and dependency readiness are distinct.

## Task semantic layer (schemaVersion 3)

Task records may carry an optional semantic layer. Any semantic field at
creation, or any `task meta`/`task disposition`/`task note`/`task step`
write, upgrades the stored record to `schemaVersion: 3`. V1/V2 records
remain valid forever; the layer is orthogonal to the lifecycle
(`PLAN -> ACT -> VERIFY -> REVIEW -> CLOSE`) and never changes `state`.

| Field | Type | Meaning |
|---|---|---|
| `backlog` | slug or null | Named backlog (`[a-z0-9][a-z0-9-]{0,63}`); `null` = `default`. A project may hold several named backlogs. |
| `disposition` | object or null | Non-lifecycle status: `{kind: deferred|icebox|future|discarded|cancelled, reason, at, by}`; `null` = active. Set via `task disposition` (or `active` to clear). |
| `priority` | `p0|p1|p2|p3|backlog` or null | Owner-declared priority. |
| `severity` | `critical|high|medium|low|info` or null | Impact grading. |
| `type` | `bug|feature|refactor|research|docs|ops|mixed` or null | Work kind. |
| `effort` | `hours|day|days|weeks` or null | Sized effort bucket. |
| `estimate` | `{turns: int>=0, appetite: <effort>}` or null | Estimated turns plus appetite bucket. |
| `source` | string or null | Provenance (finding id, audit, plan). |
| `dependsOn` | `[id]` or null | Other task records this one waits on. |
| `relations` | `{see?: [id], supersedes?: [id], duplicateOf?: [id], blocks?: [id]}` or null | Typed edges to other tasks or external refs. |
| `goalIds` | `[UUID]` or null | Links into the goals log (`goal *`). |
| `tags` | `[non-empty string]` or null | Free-form cross-cutting classification labels owned by the project taxonomy (not enum-constrained). At most 32 entries, each at most 64 UTF-8 bytes. Additive extension, same read/write rule as `allowedTools`. |
| `blastRadius` | `{summary, affectedPaths: [relative path], riskNote?}` or null | Structured failure/revert impact. `summary` is required (≤512 UTF-8 bytes); `affectedPaths` is explicit even when empty, holds at most 64 canonical project-relative paths; `riskNote` is optional (≤1024 UTF-8 bytes). Components/consumers that are not paths belong in the text fields. Additive extension, same read/write rule as `allowedTools`. |
| `analysis` | `{blastRadius?, impact?, invariants?, debt?, debugEvidence?, security?, performance?}` or null | Deep context, each a string. |
| `steps` | `[{name, status: pending|done|skipped, verify?, files?, action?}]` or null | Atomic decomposition; `task step` mutates one entry by index. |
| `notes` | `[string]` or null | Append-only narrative (`task note`). |
| `skills` | `[string]` or null | Capability names exercised. |
| `uncertainty` | `{uphill: int, downhill: int}` or null | Known-unknown vs settled work split. |
| `allowedTools` | `[string]` or null | Per-task least-privilege tool list. Declarative only: the record carries the intent, hosts and `preAction` hooks enforce it — the harness never executes or intercepts tools itself. Optional on stored V3 records (additive extension); always emitted on new writes. |
| `requiredCapabilities` | `[string]` or null | Capabilities the executor must have for dispatch. Distinct semantics: `skills` = capabilities exercised (historical record), `allowedTools` = permitted boundary, `requiredCapabilities` = required for routing — a declarative hint the host uses to pick an executor. Additive extension, same read/write rule as `allowedTools`. |
| `agentRole` | string or null | Declarative profile assigned to the task (e.g. a `agents/*` persona). Reference is not resolved at write time: stored records stay readable even if the profile later disappears. Additive extension, same read/write rule as `allowedTools`. |
| `expectedOutputs` | `[{path, mustExist?, mustBeNonEmpty?}]` or null | Artifacts the task must produce for its definition-of-done. `path` is a canonical relative path inside the project root (same rule as `scope`); existence is not required at write time. VERIFY/EVALUATE consumers may check the files as a deterministic check. Additive extension, same read/write rule as `allowedTools`. |
| `sideEffects` | `none|reversible|irreversible` or null | Declarative impact classification of the task's effects (e.g. `irreversible` for production deploys or external sends). Consumable by `preAction` hooks and hosts — the classification is data, not enforcement: the harness does not execute the effects. Additive extension, same read/write rule as `allowedTools`. |
| `executionType` | `atomic|delegated|hitl` or null | Declarative execution pattern for the host's routing. `consensus`/debate is deliberately excluded: personas do not invoke personas (`references/orchestration-patterns.md`). Additive extension, same read/write rule as `allowedTools`. |
| `outputContract` | string or null | Declarative pointer to the schema or template the deliverable must satisfy (e.g. `schemas/`, `templates/` or a doc). The field points; the harness does not run schema validation over the agent's output. Additive extension, same read/write rule as `allowedTools`. |
| `reviewRubric` | string or null | Scorable criteria the fresh reviewer applies. Guides the attestation without becoming an automatic LLM judge — the review stays a declared attestation (non-executing posture). Additive extension, same read/write rule as `allowedTools`. |
| `fallback` | `{onFail: stall|abandon|needs-human, note?}` or null | Preferred destination if the task fails; the task-level complement of plan `stopConditions`. The runtime does not force the transition — the policy guides the operator/host. Additive extension, same read/write rule as `allowedTools`. |
| `contextInheritance` | `isolated\|summary\|full` or null | How much prior context the executor receives when the task (or session) resumes. Declarative guidance for the host that assembles the packet — the harness does not pack context. Additive extension, same read/write rule as `allowedTools`. |
| `modelTier` | `fast\|standard\|reasoning` or null | Declared model profile the host should route to. The host owns routing and cost; the field only records intent. Additive extension, same read/write rule as `allowedTools`. |
| `directives` | `[non-empty string]` or null | Custom instructions the host should inject when executing this task (e.g. "always strict TS, answer in Spanish"). Declarative — the harness carries them, hosts apply them. Additive extension, same read/write rule as `allowedTools`. |
| `sharedContext` | `{string: string}` or null | Shared key-value variables visible to the task (`repo_url`, `brand_tone`…). Max 32 keys, values ≤1KiB. Declarative; hosts inject them. Additive extension, same read/write rule as `allowedTools`. |
| `dataClassification` | `public\|internal\|confidential\|pii` or null | Sensitivity level of the data the task handles. Consumable by `preAction` hooks via `when.dataClassificationIn` (e.g. `require-gate` on `pii`). Additive extension, same read/write rule as `allowedTools`. |
| `budget` | `{turns?: int>=0, notes?: string, <limit overrides>}` or null | Per-record operational budget and the explicit enrollment flag: a task is budgeted only when the task or its plan carries this object (even `{}`); `budgetDefaults` alone never enrolls legacy work. Limit override keys: `maxIterations`, `maxRecordedOperations`, `maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes` — each a positive int or null; an omitted limit falls back to `budgetDefaults` in `policy/operation-limits.json`, an explicit null disables that measure in its own layer. Task/plan precedence (loader `effectiveBudgetLimits`): the effective ceiling is the most restrictive value declared by task or plan; a lax layer never widens the stricter one, and invalid declared values fail closed with `BUDGET_CONFIG_INVALID`. A task meta update may only tighten its budget: raising any effective limit (including null-disable or de-enrollment) is refused with `BUDGET_SELF_ELEVATION`; elevation flows through the plan budget or the creation-time declaration. Values count *recorded* operations only (`budgetMeasures: explicitly-recorded-operations-only`), never native tool calls. Automatic consumption currently covers transitions and `verify run`; `check_action` is read-only, and `plan_member_dispatch` is available for explicit host registration because the harness has no first-class member-dispatch primitive. Additive extension, same read/write rule as `allowedTools`. |

`history[]` events carry an optional `runId` (UUID) correlating the
mutation with the operation that wrote it: for journaled (owned) writes
it IS the journal `operationId`; for legacy writes it is a fresh UUID per
call. Events written before the field existed stay valid — `runId` is
tolerated when present, never required on read. Transitions do not open
sessions, so a session cannot inherit a runId; session↔task correlation
stays on the session's own record.

`createKey` (non-empty string, create input only — not a V3 field and
never meta-settable) makes creation idempotent: `task create` fails
`TASK_CONFLICT` when a stored record already holds the key while still
active. Active means not `ABANDON` and not `cancelled`/`discarded`
disposition — a `CLOSE`d record still conflicts (the intent was
delivered; a new task needs a new key). An explicit conflict is returned
rather than silently returning the existing record, so retries cannot
hide a real collision.

## Trigger provenance packet (intake-born records)

When a request reaches intake from an automatic or delegated trigger
rather than a direct human prompt in the session — a loop command, a
delegation, a schedule, an event (project chat, issue, webhook), or a
record derived from another record — intake assembles a provenance
packet before any record is created. The packet is an intake-time
envelope, **not a new stored field or schema**: every element is
transcribed into mechanisms that already exist (the anchors in the
table below), and a record carrying a stored `provenancePacket` field
does not exist today. The packet converts the request into a normal
`PLAN` record under the same gates as any other task; no trigger,
however well-formed, creates work directly in `ACT`.

```json
{
  "packetVersion": 1,
  "originKind": "human|loop-command|delegation|scheduled|event|derived",
  "actor": "<who originated the request, non-empty label>",
  "actorSessionId": "<registered session UUID or null>",
  "context": "<authorContext string stored on the target record>",
  "channelRef": "<linkable issue/PR/message/schedule/parent ref, or null>",
  "occurredAt": "<canonical ISO timestamp of the trigger, declared>",
  "authorization": {
    "status": "authorized|missing|declined",
    "actor": "<declared authorizing actor, or null when missing>",
    "reference": "<decision/session/message reference, or null when missing>"
  },
  "target": {
    "kind": "task|plan",
    "id": null,
    "slugOrKey": null,
    "createKey": null,
    "state": "PLAN"
  }
}
```

`originKind` is a packet vocabulary, mapped onto the existing plan
`trigger.kind` enum (`manual|scheduled|event|derived`) when the target
is a plan: `human` maps to `manual`, `scheduled` to `scheduled`,
`event` to `event`, and `loop-command`, `delegation` and `derived` to
`derived` with `trigger.ref` naming the loop invocation, parent task,
or source record. On a task there is no stored trigger field today:
the origin survives only as transcribed text (see anchors), so at task
level the kind is declared, not machine-checked.

Each field anchors to a mechanism that exists today. "Verifiable"
means the value can be checked against the live record or journal at
read time; it never means the underlying identity or consent is
authenticated — contexts and references remain declarations.

| Packet field | Stored anchor today | Class |
|---|---|---|
| `originKind` | Plan: `trigger.kind` enum plus nullable `trigger.ref`, validated at `plan create`. Task: none — `source` and `methodology.request` text only. | Verifiable on plans; declared on tasks |
| `actor` | `methodology.authorization.actor` (non-empty text unless status is `missing`, where actor/reference must be null); plan `standingAuthorizations[].actor`. Distinct from `authorContext`, which is a context label, not an identity. | Shape and stored equality verifiable; truth declared |
| `actorSessionId` | Registered session record under the state sessions path; review schemaVersion 2 resolves author/reviewer context ids against registered sessions and binds the author session to the reviewed task. | Existence (and later task binding) verifiable; identity declared, never authenticated |
| `context` | Required stored `authorContext` on task and plan; fresh review evidence must match the stored task author exactly. | Equality verifiable |
| `channelRef` | Task: `source`, `methodology.request`, `authorization.reference` (free non-empty text). Plan: `trigger.ref` (string or null) and `standingAuthorizations[].reference`. Capture inbox: `provenance.origin` slug with `provenance.basis` `declared|inferred`. | Shape verifiable; existence and content of the external target declared — the harness never fetches it |
| `occurredAt` | Task `createdAt` / `history[0].at` are canonical ISO timestamps, but they stamp persistence at intake, not the trigger instant. | Declared (different instant from the verifiable `createdAt`) |
| `authorization` | `methodology.authorization`, a closed shape validated on write and settable via `task authorize`; plan `standingAuthorizations` carry `actor`/`reference` plus an optional sha256 `approvalId` digest link. Waived-review `owner`/`reference`/`reason` are a later review gate, not trigger authorization. | Shape and stored equality verifiable; consent truth declared |
| `target.id`, `target.slugOrKey`, `target.state` | Stored record identity: UUID `id`, `NNN-slug` slug or plan key, `state`, `revision`, returned by `task show`/`task list`/`plan show`. | Verifiable |
| `target.createKey` | Create-input-only idempotency key, stored when supplied (`task create`/`plan create`); a second create holding an active key fails (`TASK_CONFLICT`/`PLAN_CONFLICT`). Never meta-settable after creation. | Verifiable when present; `null` means not supplied, not a mismatch |
| Creation correlation | `history[0].runId`: for journaled (owned) writes it IS the journal `operationId`, resolvable via `journal show`; legacy writes carry a fresh UUID per call with no journal counterpart. | Verifiable for journaled writes; declared for legacy writes |

The `target` block is completed from the create result after
persistence: a packet that still claims `id: null` was never persisted,
and `target.state` must read `PLAN` at birth. Post-create, `context`
must equal the stored `authorContext`, `target.createKey` must equal
the stored `createKey` when one was supplied, and `occurredAt` must
not postdate the stored `createdAt`; any mismatch makes the packet
malformed (the stored record is truth — `createKey` cannot be repaired
in place, so the packet, not the record, is corrected or discarded).

A packet is **malformed** — and intake must refuse to convert it into
a task or plan — when any of these holds: `originKind` is missing or
outside the vocabulary above; `actor` or `context` is empty;
`authorization.status` is `missing` or `declined` for an automatic or
delegated trigger (unclear authorization is asked, never guessed —
see intake Step 1), or `authorized` with an empty actor or reference;
`channelRef` is empty, or `null` for a non-`human` origin (a schedule
names its schedule/job, a delegation its parent task or spawn session,
a loop command its invocation or parent record, an event its
issue/PR/message); `occurredAt` is missing or not a canonical ISO
timestamp; `actorSessionId` is non-null but not a UUID or not a
registered session; the packet requests creation directly in `ACT` or
any state other than `PLAN`; or the packet embeds secrets (refs and
requests are persisted, so they must be redacted first). A malformed
packet creates nothing — in `capture` mode it may be left as a
`capture create` inbox note (`basis: declared`) for a human to
complete, which is an inbox record, not a task.

Proposals, deliberately **not** current fields: (FP1) a stored
task-level trigger/provenance field with a validator, mirroring the
plan `trigger` shape, so `originKind` becomes machine-checked on
tasks; (FP2) a CLI intake-packet validator with tests feeding
fictional malformed triggers — implemented (task 655): the pure
validator in `src/core/trigger-provenance.mjs` runs inside task
creation when the create input carries an optional `provenancePacket`
key (CLI `task create --input` / MCP `input` document), rejects with
`PROVENANCE_PACKET_MALFORMED` naming the field, and creates nothing;
the packet stays create-input only and is transcribed into the anchors
above, never stored (`tests/trigger-provenance.test.mjs`);
(FP3) resolving `channelRef` against the external system. FP1 and
FP3 are not implemented by this document.

## Plan semantic layer (schemaVersion 3)

Plan records may carry the legacy plan-file semantics. Any semantic key
at `plan create` upgrades the stored plan to `schemaVersion: 3`;
`specId`/`designId` become present-but-nullable (both null or both
UUIDs). Every plan task entry may also carry `triage`
(`do|defer|skip|blocked`) + `triageReason`, and any task semantic field
except `dependsOn` (which inside a plan names plan keys, the DAG). On
materialization those key edges propagate into each generated V3 task
record as resolved UUID `dependsOn`, so task-level consumers (ordering,
viewers) see the same structure the ACT gate enforces.

| Field | Type | Meaning |
|---|---|---|
| `triage` | `{taskKey: {decision: do|defer|skip|blocked, reason?}}` or null | Per-item gate; keys must be plan task keys. |
| `appetite` | `hours|day|days|weeks` or null | Shape-Up time budget. |
| `cynefin` | `clear|complicated|complex|chaotic|confused` or null | Domain classification for approach selection. |
| `riskRegister` | `[{risk, likelihood?, impact?, mitigation?}]` or null | likelihood/impact: `low|medium|high`. |
| `premortem` | string or null | Recorded pre-mortem analysis. |
| `stopConditions` | `[string]` or null | Conditions that halt execution. |
| `budget` | `{turns?: int>=0, notes?: string, <limit overrides>}` or null | Same shape and override semantics as the task `budget` field: limit keys fall back to `budgetDefaults` in `policy/operation-limits.json`, and the effective ceiling is the most restrictive declaration across task and plan (see the task `budget` row). |

The V3 layer also tolerates additive extension fields on stored plans:
older V3 records missing them remain valid; whenever a plan is written
as V3 all extension keys are emitted (defaulting to null). Using any
semantic or extension key still requires the full required V3 set above.

| Field | Type | Meaning |
|---|---|---|
| `request` | non-empty string or null | The user's verbatim intent for the plan — the shared "north" every member task should remember. Declarative; hosts may inject it into member packets. |
| `planType` | `static|dynamic|hybrid` or null | How the plan was assembled: from a fixed template, generated at runtime, or template plus injected items. Declarative. |
| `trigger` | `{kind: manual|scheduled|event|derived, ref?: string}` or null | What originated the plan. The harness records provenance only — it never executes schedules or consumes webhooks. |
| `acceptanceCriteria` | `[non-empty string]` or null | Plan-level success conditions — distinct from `stopConditions` (abort) and per-task contracts. Declarative; hosts evaluate them. |
| `deliverables` | `[{path, mustExist?, mustBeNonEmpty?}]` or null | Files the plan promises to leave behind; same entry shape as task `expectedOutputs`, `path` canonicalized. |
| `synthesisStrategy` | `last-task|aggregate|summarizer|manual` or null | How the final user-facing answer should be assembled from member outputs. Declarative hint for the host. |
| `replanPolicy` | `strict-abort|insert-remediation|prune-branch|manual` or null | What the host may do when a member fails: kill the plan, inject remediation tasks, prune a branch, or ask a human. The harness stores the policy; hosts execute it. |
| `executiveSummary` | non-empty string or null | Human-readable one-paragraph summary of what the plan does, for fast approval review. |
| `autonomyPolicy` | `full-auto|approve-first|gate-on-critical` or null | Human-supervision level for the whole plan. Declarative; enforcement lives in hosts and `preAction` hooks. |
| `concurrencyPolicy` | `allow-parallel|queue|cancel-replace` or null | What a host should do if the same plan triggers while a prior run is active. |
| `ttlSeconds` | int >= 0 or null | Declared time-to-live; expiry itself is host-side. |
| `supersedes` | plan key or null | Points to the plan this one replaces — replanning creates `v+1` with `supersedes` naming the prior plan, preserving the chain. The referenced plan must exist (`PLAN_NOT_FOUND`). |
| `version` | int >= 1 (default `1`) | Human-meaningful revision of the planning chain, independent of the storage-layer `revision`. |
| `createKey` | non-empty string or null | Idempotent-creation key: a second `plan create` carrying a key already held by an existing plan fails with `PLAN_CONFLICT`. Plans have no terminal state, so the key stays reserved while the plan exists. |
| `waveOrder` | `[wave label]` or null | Declared execution-cohort ordering. Labels are unique, non-empty `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` strings; required whenever any member assigns `wave`. Declared cohorts coordinate humans/hosts but never replace dependency-DAG eligibility. |
| `aggregateRisk` | `{level, rationale, assessedAt?, assessedBy?}` or null | Planner/owner whole-plan risk judgement (`low|medium|high` plus non-empty rationale). Deliberately declared rather than derived from `riskRegister`; dates are `yyyy-mm-dd` or canonical ISO timestamps. |
| `closeContract` | `{appliesTo, verification?, review?, outcome?, requirements?, notes?}` or null | Uniform close posture for all members: verification/outcome `required|optional`, review `independent-required|owner-waiver-allowed`, optional requirement strings. Machine-checkable postures are enforced at close transitions (`verification=required` from EVALUATE onward; `outcome=required` and independent review at ACCEPT/CLOSE); requirement strings remain declarative host/reviewer guidance. |
| `standingAuthorizations` | `[{id, actor, reference, approvalId?, scope, issuedAt, expiresAt?, note?}]` or null | Plan-wide references to owner authorization evidence. `approvalId` is a sha256 digest link, `scope` is currently `plan`, ids are unique and expiry may not precede issue. These are audit declarations, not executable grants or authenticated identity. |

Individual `tasks[]` member entries on a V3 plan may also carry
annotations (optional on input, emitted as null defaults on V3 writes):

| Field | Type | Meaning |
|---|---|---|
| `rationale` | non-empty string or null | Why the planner picked this member — distinct from `triageReason`, which justifies the triage decision. |
| `parameterOverrides` | `{key: string|number|boolean}` or null | Scalar values overriding the member's defaults for this instance (e.g. timeout, input payload). Declarative; hosts resolve them. |
| `instructionPatches` | `[non-empty string]` or null | Extra instructions appended only to this instance of the member. |
| `wave` | wave label or null | Declared cohort label. It must exist in plan `waveOrder`, and every transitive dependency with a declared wave must sit in a strictly earlier cohort. Coordination metadata only; the DAG remains authoritative. |
| `lane` | lane label or null | Declared serial coordination channel within a wave (`serial-within-lane`). Distinct lanes may parallelize when scope/policy allow; the label uses the same grammar as wave labels. |
| `origin` | `{kind: original}` or `{kind: residual, cause, discoveredAt}` or null | Member provenance. `original` carries no cause/date; `residual` requires non-empty `cause` and a `yyyy-mm-dd`/canonical-ISO `discoveredAt`. `null` means undeclared, not implicitly original. |
| `blocking` | `{class: owner-decision, reason, since?, decisionRef?, status?, resolution?}` or null | Plan-level owner escalation annotation; it does not mutate task disposition. `status` is `pending` (default) or `resolved`; `resolution` is required when resolved and forbidden while pending. Pending entries surface in `plan preview` as `owner-decision` risks and hard-block member entry into ACT until resolved. |
| `premortem` | non-empty string or null | Member-level pre-mortem analysis. |
| `stopConditions` | `[non-empty string]` or null | Member-specific cancellation triggers. |
| `cynefin` | `clear\|complicated\|complex\|chaotic\|confused` or null | Member complexity classification. |
| `riskRegister` | `[{risk, likelihood?, impact?, mitigation?, trigger?}]` or null | Member risk register; likelihood/impact use `low\|medium\|high`, `trigger` names the condition that activates mitigation. The same optional `trigger` key is accepted in plan-level risk entries. |
| `gateJustification` | non-empty string or null | Why the reality-check evidence supports the gate decision. |
| `verifiedEvidence` | non-empty string or null | Step-0 evidence against current code/docs, preserved as text. |
| `isItNow` | non-empty string or null | Free-form answer to the three NOW questions (right problem, appetite/scope, urgency). The harness validates shape only and does not invent a boolean checklist. |

When a member declares both `effort` and `estimate.appetite`, `plan create`
rejects the input unless the appetite bucket is greater than or equal to the
effort bucket (`hours < day < days < weeks`). These brief fields remain on
the plan member entry; they are not copied into the generated task record.

Declarative data-flow wiring also lives on the V3 plan record:

| Field | Type | Meaning |
|---|---|---|
| `ioBindings` | `[{to, input, from, output}]` or null | `from.output` of one member feeds `input` of member `to`. `to`/`from` must be plan member keys, self-bindings and duplicate `(to,input)` pairs are rejected. The harness validates shape and references only — hosts resolve bindings at run time. |
| `directives` | `[non-empty string]` or null | Plan-wide custom instructions. Forwarded into every member task record that doesn't declare its own (members may override whole-field). Same semantics as the task field. |
| `sharedContext` | `{string: string}` or null | Plan-wide shared variables (≤32 keys, ≤1KiB values). On materialization the plan map merges under each member's own map (member keys win; an explicit member `null` clears the map for that member). |
| `dataClassification` | `public\|internal\|confidential\|pii` or null | Plan-wide sensitivity level; inherited by members that don't declare their own. Feeds `when.dataClassificationIn` in `preAction` hooks as the effective classification fallback. |

`plan next` is triage-aware: entries triaged `defer|skip|blocked` report
status `triaged` instead of `ready`/`blocked`. `plan next --waves` returns
the derived DAG schedule plus the declared-cohort overlay (`declared` is
`null` without `waveOrder`).

## Operational memory (`.scopegrain/memory/*.jsonl`)

Bounded append-only JSONL logs; `memory add --log X --input FILE`,
`memory list --log X [--tail N]`.

Episodic logs (`lessons`, `outcomes`, `progress`, `activity`) rotate the
active segment into `memory/archive/` when it exceeds the document byte cap,
reaches the maximum readable tail window (1000 lines), or starts a new append
after the configured session-duration inactivity boundary. Rotation is
best-effort and archives are immutable evidence. Readers keep the historical
active-only contract by default; consumers that need continuity (outcome
feedback, memory-rule proposals) opt into archive-aware bounded tails.
`goals` does not rotate on the episodic triggers because latest-entry-per-id
correctness depends on older goal records.

- `lessons.jsonl` — `{topic?, text, ref?, taskId?}` durable learnings.
- `outcomes.jsonl` — `{taskId, outcome: ok|fail, skills[]}`; feeds the
  `skillOutcomes` success rates in `metrics`.
- `progress.jsonl` — `{taskId, title, result, summary?, domain?, ref?}`
  written automatically when a task reaches `CLOSE`.
- `goals.jsonl` — meta/objectives; `goal create|list|transition|update`,
  latest entry per `id` wins; tasks link via `goalIds`.

## Derived metrics

`metrics --project P` aggregates the store on read: counts by state,
backlog, type, priority and disposition; verification pass/first-try
rates; close-time p50/p95/p99; per-skill outcome rates from the active plus
archived outcomes window, with explicit coverage counters.

## Markdown-table backlog schema (when the project keeps a table backlog)

If the owner keeps backlogs as markdown tables (one file or several named
backlogs), use a single canonical row schema for every task table. Ten
columns, in this order:

`| ID | Severity | Finding | File:line | Effort | Priority | Status | Description | Relations | Dependencies |`

| Column | Content | Vocabulary |
|---|---|---|
| **ID** | `` `PREFIX-NN` `` backticked in the first cell | Backticking lets tooling parse rows deterministically. Prefixes come from the project's registered taxonomy (e.g. `FIND-*` for derived findings); ad-hoc prefixes are prohibited — register them first |
| **Severity** | Impact if NOT resolved | `🔴 Critical` · `🟠 High` · `🟡 Medium` · `🟢 Low` · `ℹ️ Info` · `—` (n/a: features, decisions, minor debt) |
| **Finding** | Short bold title, one line | — |
| **File:line** | Exact location | `path:line`; several separated by ` · `; `—` if n/a |
| **Effort** | Work estimate | `🟢 1h` · `🟡 1d` · `🟠 2-3d` · `🔴 1-2wk` (or explicit ranges) |
| **Priority** | Order of attack | `🔴 High` · `🟠 Medium` · `🟡 Low` · `🟢 Nice-to-have` · `🔵 Future` · `⬜ Unprioritized` (or a `P0..P3` tier where used) |
| **Status** | Current situation | `🆕 Pending` (optional `(YYYY-MM-DD)`) · `⏳ In progress` · `⏸️ Blocked: <reason>` · `🧊 Icebox` · `🔮 Future: <trigger>` · `❌ Discarded: <reason>`. **`✅` does not exist in active tables**: a completed row is REMOVED (recorded in the progress log; removed-unresolved rows go to a history file) |
| **Description** | Context: problem → action → result; absorbs former extra columns as labeled fragments (`Type: … · Source: …`) | — |
| **Relations** | Traceability and links | `Origin: <plan#task · commit · report · audit>` · `Source: <research/report>` · `See: <IDs>` · `Supersedes: <ID>` · `Duplicate of: <ID>` · `Owner: <agent/human>` |
| **Dependencies** | Blocks / prerequisites | `Dep: <ID>` · `Requires: <condition>` · `—` |

### Row rules

1. One row = one task/finding, in ONE backlog only (no duplication across
   files; cross-reference with `See:`).
2. A column with no data → `—`, never an empty cell (deterministic render
   and parse).
3. Pipes inside cell content are escaped `\|`.
4. Summary tables (exec summaries, close-out notes, completed migration
   logs) are NOT task tables — outside this schema.

### Example rows

**Finding:**
``| `FIND-213` | 🟠 High | **Thread-local pool grows unbounded** | `src/index/search/pool.rs` | 🟡 1d | 🟠 Medium | 🆕 Pending | The pool grows without limit under many search threads; drop doesn't reclaim retained buffers. | Origin: audit 2026-09-30 | — |``

**Phase task:**
``| `SCH-09` | — | **Confidence: scheduled revalidation** | `src/sdk/…` | 🟠 2-3d | 🔴 High | 🆕 Pending | 🎯 OP: … · OS: … | Origin: external audit | Dep: SCH-04 |``

**Future row:**
``| `FUT-24` | — | **Deterministic seed in index build** | `src/index/ivf.rs` | 🟡 1d | 🔵 Future | 🔮 Future: use case | Randomized init without a fixed seed → non-reproducible indexes. | Origin: audit | — |``

**Business row (human):**
``| `BIZ-16` | — | **Sign binaries (code-signing cert)** | — | 🟠 2-3d + cost | 🟠 Medium | 🆕 Pending | Cert + signing step in release + checksums. | Owner: owner | Dep: certificate |``

<!-- Cross-references: → see definition-of-done.md, task-domain.md, research-modules.md -->
