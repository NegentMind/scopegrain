<!-- translated-from: docs/task-workflow.md @ 2026-12-29 -->
# Task workflow and evidence

> English translation. The canonical Spanish document is
> [`../task-workflow.md`](../task-workflow.md); the Spanish text prevails if they diverge.

Factual description of the task commands, the review progression and
the evidence format per `policy/workflow.json` and
`docs/internal/implementation.md`. The examples are synthetic: they are not
execution results.

## Compatibility and methodology

The historical examples on this page use V1 tasks in `manual` mode.
Under `organic-sdd` or `sdd`, a creation without the required
metadata does not represent an authorized task. The
[Organic and SDD](../internal/en/methodology.md) guide describes lightweight
records, V2 specifications/designs, approvals, scenarios and linked
reports.

ACT and ACCEPT keep the workflow edges and add the mode/record
gates. An allowed methodology query does not by itself authorize a
transition or native tools. Revoking consent may remove `edit` from
a task that was already in ACT.

### Migration outside the state machine

`migration apply` is neither a state transition nor a CAS exception. It is
the exceptional first-formal-binding repair for a pristine legacy V3 task in
PLAN: it writes `specId`, `designId`, `scenarioRefs` and, when declared by
the artifact, the approved methodology replacement; it increments `revision`
by one and appends a `formal-binding-migration` history event without
changing `state`. The operation requires approval of the migration artifact
and one journaled `task-migration` operation. Retrying the same committed
lineage is idempotent, but matching bytes without lineage are not adopted.

There is no general rebinding. If the task has any transition,
verification/review, disposition, formal reference, plan membership or
owned-task sidecar, migration fails closed and supersede-and-link is the
correct path. Input and dry-run details are in
[CLI reference](cli-reference.md#migration-create).

## States and transitions

The canonical state machine is in `policy/workflow.json`:

```text
PLAN -> ACT | RESEARCH | STALL | ABANDON
ACT -> VERIFY | STALL | ABANDON
VERIFY -> COLLATERAL | EVALUATE | ACT | STALL | ABANDON
COLLATERAL -> RESEARCH | ACT | EVALUATE | STALL | ABANDON
RESEARCH -> PLAN | ACT | STALL | ABANDON
EVALUATE -> REVIEW | ACT | STALL | ABANDON
REVIEW -> ACCEPT | ACT | STALL | ABANDON
ACCEPT -> CLOSE | ACT | STALL | ABANDON
STALL -> PLAN | ABANDON
CLOSE -> (terminal)
ABANDON -> (terminal)
```

`ABANDON` is the terminal abandonment state: it requires neither
evidence nor the methodology gate and has no outgoing transitions. A
still-open task whose `disposition` is `discarded`/`cancelled` may only
transition to `ABANDON` (the disposition is effective, not decorative);
resuming that work before abandoning it requires clearing the
disposition first. Once in `ABANDON`, clearing the disposition does not
resume it: the state is terminal and the work continues in a new task
(linkable via `supersedes`). Verification checks admit `status`
`pass`/`fail`/`error` as honest records; acceptance still requires
`pass`. Review verdicts admit `approve`/`reject`/`changes-requested`;
acceptance still requires `approve`.

The policy `constraints` block pins the content guards that edges
cannot express; the runtime reads and pins them (`transition.mjs`,
divergence = `POLICY_INVALID`): `terminalDispositions` =
`discarded`/`cancelled` with `terminalDispositionTarget` = `ABANDON`,
and `methodologyRevalidatedTargets` = `ACT`/`ACCEPT`/`CLOSE` (the
targets requiring a revalidated methodology gate), plus
`consecutiveStallThreshold` = `2`.

The runtime `consecutiveStalls` counter counts entries into `STALL` since
the latest downstream progress (`VERIFY`, `COLLATERAL`, `EVALUATE`,
`REVIEW`, `ACCEPT` or `CLOSE`). `STALL -> PLAN` does not reset it
silently: at the threshold, non-progress transitions fail with
`STALL_GATE_BLOCKED`; only real progress, `ABANDON`, or an audited
`stallClearance` `{by, reason}` on `STALL -> PLAN` may continue. Terminal
`discarded`/`cancelled` dispositions require a non-empty `reason` both at
write time and in stored data.

There is one exception that is not a policy edge: `REVIEW -> REVIEW`
is admitted in code exclusively as an evidence attachment. It allows
accumulating `verification` and/or `review` while the task is parked
in REVIEW, without the detour via ACT that would empty the stored
evidence. The state stays in REVIEW and the review advances as in
every CAS transition. A `REVIEW -> REVIEW` without evidence is
rejected (`INVALID_TRANSITION`): an empty self-transition would only
add noise to the history. Self-loops of any other state remain
invalid.

Allowed actions per state (also in the policy): `read` in all;
`research` in PLAN/COLLATERAL/RESEARCH; `propose` in PLAN/ACT/VERIFY/
COLLATERAL/RESEARCH; `edit` only in ACT; `verify` in VERIFY;
`evaluate` in EVALUATE; `review` in REVIEW.

## Active-task pointer and recovery

The persisted pointer lives at `<configDir>/active-task` (default
`.scopegrain/active-task`) and resolves after `SCOPEGRAIN_TASK`; a tampered
pointer fails closed. `task activate ID|SLUG [--apply]`, `task active` and
`task deactivate [--apply]` read or change it, previewing by default
(`--apply` writes or removes it). `task gate` and the native edit/exec hooks
resolve `-` against this pointer.

Automatic alignment on transitions (CLI `task transition` and MCP
`scopegrain_task_transition` for legacy and owned records, plus direct
legacy `transitionTask`):

- entering `ACT` arms the pointer with the task id;
- entering a state whose policy permits neither `edit` nor `verify`
  (`REVIEW`, `ACCEPT`, `CLOSE`, `ABANDON`, and also `PLAN`, `RESEARCH`,
  `COLLATERAL`, `EVALUATE`, `STALL`) releases the persisted pointer only
  when it still names that task; the transition envelope reports
  `activeTask: null` when it was released;
- if the pointer names another task (active task switch), it is untouched;
- `VERIFY` keeps the pointer because it authorizes `verify` and preserves
  the default `verify run` association; returning to `ACT` re-arms it;
- `SCOPEGRAIN_TASK` belongs to the caller's environment and a transition
  never unsets it.

Release is best-effort after commit: a session-metadata failure never rolls
back the transition, and a corrupt pointer is never silently deleted. If a
session got trapped with `active-task` pointing at a task in
`REVIEW`/`ACCEPT`/`CLOSE` (legacy state or manual `task activate`), the
native gate keeps failing closed (`action 'edit' is not permitted in state
...`). Explicit recovery is to release or switch the pointer with
`task deactivate --apply` / `task activate <other> --apply` from a shell
outside the blocked host, or from an ungated host surface. In an MCP-only
session there is no `task_activate`/`task_deactivate` tool (listed in
`mcpParity.cliOnly`): the shell-free alternative is
`scopegrain_task_transition` to `ACT`, which re-arms the pointer at the cost
of voiding stored evidence. Never hand-edit the file or relax the gate.

## CLI commands

```powershell
# Create (PLAN state, revision 0, own UUID): via --input JSON with
# preview by default; --apply persists
node .\bin\scopegrain.mjs task create --project P --input task.json [--apply]
```

`task.json` carries `{title, contract, authorContext, scope}` plus
the mode metadata: a `methodology` assessment under `organic-sdd`
(`schemas/organic-assessment.schema.json`) or the `specId`+`designId`
pair. The flags form `--title/--contract/--author [--scope] [--spec
--design --plan]` remains available only in projects with
`methodology: "manual"`, where it creates the V1 task directly;
under `organic-sdd` or `sdd` without the formal pair it fails with
`METHODOLOGY_REQUIRED` pointing to `--input`.

```powershell
# List / show
node .\bin\scopegrain.mjs task list --project P
node .\bin\scopegrain.mjs task list --project P --limit 50 --cursor 50
node .\bin\scopegrain.mjs task show --project P <UUID>

# Transition (mandatory CAS with --revision N)
node .\bin\scopegrain.mjs task transition --project P <UUID> ACT --revision 0
node .\bin\scopegrain.mjs task transition --project P <UUID> VERIFY --revision 1 [--evidence evidence.json]

# Check an action in the current state
node .\bin\scopegrain.mjs task check-action --project P <UUID> edit
```

`task list` pages only on request: without `--limit`/`--cursor` it
returns the full listing as before; with either it returns
`{tasks, malformed, total, returned, nextCursor}` over the same stable
order (`nextCursor` is the next page offset, `total` the unpaginated
count). The `scopegrain_list_tasks` MCP tool pages with the same
semantics (default 100).

`--config` points to an alternative config in any of them.
`--evidence` only accepts the `verification` and/or `review` keys.

## Native archiving of terminal tasks

Terminal tasks (`CLOSE` and `ABANDON`) are archived through native
commands without deleting data: the `.json`/`.md` pair moves from
`paths.tasks` to `<archive>/tasks/` (default `.scopegrain/archive/tasks/`,
derived as the sibling directory of `paths.tasks`), with an
`<archive>/manifest.json` manifest recording state, source, size and
`sha256` for every file, plus a verified per-run backup under
`<archive>/backups/<runId>/` with `backup-manifest.json`. Source bytes are
unlinked only after destination, manifest and backup verification.

```powershell
# Preview (default, writes nothing) and migration of terminal tasks
node .\bin\scopegrain.mjs task archive --project P
node .\bin\scopegrain.mjs task archive --project P --apply
node .\bin\scopegrain.mjs task archive --project P --id <UUID>[,<UUID>] --apply

# Safe restore (verifies hashes and collisions; fails closed)
node .\bin\scopegrain.mjs task restore --project P <UUID>
node .\bin\scopegrain.mjs task restore --project P <UUID> --apply
node .\bin\scopegrain.mjs task restore --project P --all --apply
```

`task archive` accepts terminal states only (default `CLOSE,ABANDON`;
`--state` with another state fails with `INVALID_ARGS`; a non-terminal
`--id` fails with `INVALID_STATE`). An existing archive destination with
different content fails with `ARCHIVE_CONFLICT`; an idempotent re-run
creates no second backup and leaves live tasks alone. `task restore`
checks the manifest hash (`ARCHIVE_INTEGRITY` if it differs or is
missing), rejects a conflicting live record (`RESTORE_CONFLICT`) and fails
closed on a corrupt manifest (`ARCHIVE_MALFORMED`). Archived `NNN-` slugs
stay reserved so a restore cannot collide with newer tasks.

Default readers exclude archived records because they only read
`paths.tasks`: `listTasks`, `scopegrain context`, `doctor`, base metrics
(`scopegrain metrics`), viewer API listings and `scopegrain_list_tasks`.
For audit and history:

```powershell
node .\bin\scopegrain.mjs task list --project P --include-archived --summary
node .\bin\scopegrain.mjs metrics --project P --include-archived
```

`task show` (by id or slug), `GET /api/tasks/:id` and
`/api/tasks/:id/doc` still read an archived task; `listTerminalTaskOutcomes`
and `outcomeMetrics` accept `{includeArchived:true}` and
`deriveTaskOutcome(ctx, id)` resolves the archived task. The programmatic
layer returns `archived:true` with `archivedAt` on those single-task
reads. References between active tasks stay intact: archived records are
never rewritten or read as live by writers.

## Semantic layer (schemaVersion 3)

Task records may carry an optional semantic layer — named backlog,
disposition, priority, severity, type, effort, estimate, source,
`dependsOn`, typed `relations`, `goalIds`, deep `analysis`, `steps`,
`notes`, exercised `skills` and `uncertainty` (uphill/downhill). It is
orthogonal to the lifecycle: it never changes `state` or touches evidence.
Any semantic field at creation, or any `meta` write, upgrades the record
to `schemaVersion: 3` (V2 records keep their methodology bundle; V1
records null it out). Full field table:
`resources/core/references/backlog-format.md`.

`budget` (task and plan records) declares per-record operational
ceilings — `maxIterations`, `maxRecordedOperations`,
`maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes`
plus `turns`/`notes`. Enrollment is strictly opt-in: a task enters the
regime only when the task itself or its plan carries an explicit
`budget` object (even `{}`). `budgetDefaults` in
`policy/operation-limits.json` are measure fallbacks for records already
enrolled, not global enrollment; an explicit `null` disables that
measure. Projects and tasks without the field create no ledger and see
no behavior change. Because the ledger is journaled, automatic consumption
also requires an enrolled workspace; without one the operation keeps the
unmeasured legacy path rather than pretending to account for it.

Task/plan precedence (resolved once in the loader,
`effectiveBudgetLimits`, not per consumer): `budgetDefaults` are
fallbacks only. When the task and/or its plan declare a limit, the
effective ceiling is the MOST RESTRICTIVE declaration across both
layers (the numeric minimum; an explicit `null` is unbounded for its
own layer only and never erases the other layer's cap). A lax plan
cannot widen a strict task, nor a lax task override a strict plan.
Invalid declared configuration in any layer fails closed with
`BUDGET_CONFIG_INVALID` at the loader, never silently ignored. No path
of the executing task itself can raise its ceiling: a task `meta`
update may tighten (or keep) its budget, but raising a limit,
disabling a measure with `null`, or de-enrolling (`budget: null`)
raises the effective ceiling and is refused with
`BUDGET_SELF_ELEVATION`, with no effects. Legitimate elevation flows
through the layers above the task: the plan `budget` (honored by the
loader where the task declares no stricter cap) and the budget
declared at task creation.

`dataClassification` is an ordered, monotonic ladder
(`public` < `internal` < `confidential` < `pii`, declared once in
`src/core/classification.mjs`). `task meta` may raise or keep it freely,
but LOWERING it is refused with `CLASSIFICATION_DOWNGRADE` and no effects:
that includes clearing it (`null`) when that reduces the effective value
and shadowing with a lower value the classification inherited from the
plan. The only exception is presenting
`approvalRef` in the `task meta` input: the sha256 digest of an `approved`
approval in the approvals ledger (`approval target/create/answer`) whose
target is this task and its current static projection. The approved
downgrade is recorded in task history with `approvalRef` and
`downgrade {field,from,to}`; each approval authorizes exactly one
downgrade (the same reference cannot be replayed). Declared limit: the
ledger records consent to the task content, not to one specific mutation,
and the approval actor is a declared label, not authenticated identity.
`sideEffects` and `blastRadius` are not guarded: their schemas declare no
order to compare.

Counts cover recorded operations only — never native tool calls
(`budgetMeasures: explicitly-recorded-operations-only`). Automatic
consumption currently exists in two real operation paths:

- `transitionTask` (and owned-task-store transitions): after the
  transition gates pass, the ledger decrement and task mutation are
  written in ONE journaled multi-event CAS operation. The first use may
  create a zero-event enrollment ledger beforehand; that enrollment is
  not consumption. Inside the composed operation the `budget-ledger`
  event is applied first: a crash may over-count an attempt but can
  never apply a transition without its debit.
- `verify run`: the core API accepts `taskId`; when omitted the
  canonical active task (`SCOPEGRAIN_TASK` or the `active-task` pointer)
  is used, and embedded callers may pass `taskId: null` to disable
  association. After command, pin, cwd and assert validation, a
  `verify_run` reservation is debited with the pessimistic result
  `error` BEFORE spawn. When the child closes, the same ledger event is
  corrected to `pass` or `fail` without adding a second consumption; on
  crash or spawn failure it remains `error` (the safe direction). Ledger
  `revision` counts ledger mutations; `events.length` counts consumed
  operations.

`check_action` remains a read-only evaluation and is not consumed
automatically. `plan_member_dispatch` exists as an event type for hosts
that explicitly record a real dispatch through the consumption API, but
the harness currently has NO first-class primitive that executes or
launches plan members (`plan run` only computes/persists the wave
checkpoint); therefore there is no honest automatic consumption for
that type until such a primitive exists.

Consumption is persisted in a journaled per-task ledger
(`<state>/budgets/tasks/`) with auditable pre/post-images; the
`preAction` evaluator exposes `when.budgetExhausted`, and a `preAction`
rule can gate or block actions once a measure reaches its ceiling. The
event that exactly reaches the limit is recorded; the next operation
fails with `BUDGET_EXHAUSTED` pending an owner decision. A crash during
apply leaves a `prepared` journal receipt that blocks later writes until
explicit recovery; nothing is silently retried or debited twice. The
residual window is that multiple files cannot be renamed as one atom:
if the crash happens between renames, or after bytes are applied but
before the commit marker, recovery preserves sources and may leave the
system fail-closed or a consumption without its mutation (over-count),
never a committed mutation without its debit.

Two deliberately distinct dependency layers: a plan's DAG
(`tasks[].dependsOn` by keys) is the hard constraint for plan
scheduling and readiness (`plan next` reports ready/blocked), and the
ACT gate enforces it transitively for members that carry methodology
metadata (light or formal route). Under `manual` with a V1 record the
gate has no methodology layer: only the owner-decision annotation and
the stall gate apply, so the DAG is enforced by `plan next` and the
readiness surfaces, not by ACT itself. At materialization the DAG also
propagates into each V3 task record as UUID `dependsOn`, so task-level
consumers (the MCP selector, the session packet, the viewer) see the
same structure. Record-level `dependsOn`/`relations` outside a plan is
declarative for the ACT gate but not ignored by selection: an
unfinished direct dependency makes a task not-ready in `next_task` and
the packet. Declare it when sequencing work (`see`, `supersedes`,
`duplicateOf`, `blocks` under `relations`).

```powershell
# Metadata patch (CAS with --revision N): {set:{...}, disposition?,
# addNote?, stepStatus?} in the --input file
node .\bin\scopegrain.mjs task meta --project P <UUID> --revision 2 --input meta.json

# Disposition shortcut: deferred|icebox|future|discarded|cancelled;
# 'active' clears the disposition
node .\bin\scopegrain.mjs task disposition --project P <UUID> deferred --revision 2 --reason "waiting on owner" --by agent

# Note and step status
node .\bin\scopegrain.mjs task note --project P <UUID> --revision 3 --text "root cause confirmed"
node .\bin\scopegrain.mjs task step --project P <UUID> --revision 4 --index 0 --status done

# Task links (meta shortcut): union/diff of dependsOn and typed
# relations without a JSON file. Without --kind edits dependsOn (the
# target must be a real task); with --kind edits relations[REL]
# (external refs allowed). CAS with --revision N
node .\bin\scopegrain.mjs task link --project P <UUID> <TARGET> --revision 1 --apply
node .\bin\scopegrain.mjs task link --project P <UUID> ext:doc-42 --kind see --revision 2 --apply
node .\bin\scopegrain.mjs task unlink --project P <UUID> <TARGET> --revision 3 --apply

# Suggest candidate links (read-only; never writes). Detects plan-DAG
# edges missing from the record and similar titles between an open task
# and an ABANDON one (supersedes) or between two open ones (see).
# Apply each with task link --apply
node .\bin\scopegrain.mjs task link-suggest --project P

# Post-creation authorization (the only legal path for a methodology
# 'missing' authorization; CAS with --revision N)
node .\bin\scopegrain.mjs task authorize --project P <UUID> --revision 1 --actor owner --reference "decision D-7" --apply

# Re-assess the stored methodology (light records; formal spec/design
# bindings are immutable). --input carries the assessment object;
# CAS with --revision N
node .\bin\scopegrain.mjs task reassess --project P <UUID> --revision 1 --input assessment.json --apply

# List a named backlog (no filter = all)
node .\bin\scopegrain.mjs task list --project P --backlog future

# Human-readable task document (Markdown rendered from the record)
# Preview by default; --apply to write the file
node .\bin\scopegrain.mjs task doc --project P <UUID> [--apply]
```

`task doc` writes, with `--apply`, `.scopegrain/tasks/<uuid>.md` (or the
destination configured under `paths.tasks`): front matter with id,
`generatedAt`, `sourceRevision`, `snapshotState` and `snapshotRevision` (the
values observed when generating the snapshot, never live state), plus
sections for contract, scope, methodology, dependencies, steps,
verification, review, notes and history. The `.md` is a snapshot derived
from the authoritative JSON: it is regenerated best-effort on create,
transition and meta updates when the file already exists (mutations never
fail because of a render failure), and a stale copy is detectable by
comparing `sourceRevision`/`snapshotState` with the JSON. Explicit `task doc`
stays available and idempotent — a second run with no changes reports
`changed: false` and preserves `generatedAt`. Document headings and labels
follow `config.locale` (the document IS an operational artifact, not a
canonical instruction — see the language policy in
[product-contract](../internal/en/product-contract.md)).

The `task create|show|transition`, `approval create|show|answer`, `session
create|show|record|resume` and `workspace show|init` commands accept an
explicit boolean `--owned` (and their MCP tools `owned:true` where a tool
exists) that routes mutations/reads through `createOwnedFlowStores` from
`src/core/owned-flow.mjs`: explicit area grants in the envelope
(`{areaIds, task|target|workspace}` or the record's proven scope), journal
CAS and ownership proof. Without `--owned` the legacy path stays the default
and never adopts legacy records; with `--owned` an unenrolled workspace fails
closed (`WORKSPACE_NOT_FOUND`) and an area outside the grant fails
`SCOPE_DENIED`. `approval answer --owned` requires `--apply`/`apply:true`
(the store has no answer preview and batch stays on the legacy path);
`workspace init --owned` updates areas on an already enrolled workspace (it
neither creates nor adopts the descriptor).

## Session context

```powershell
# Session-start packet (read-only)
node .\bin\scopegrain.mjs context --project P [--tail N] [--no-vantadb] [--no-structure]
```

`context` returns a bounded JSON packet (`schemaVersion: 1`) with the
instructions and config paths, `locale` (the user's preferred language:
generated operational artifacts and interactive surfaces follow it), the
user knowledge file `.scopegrain/context.md` (when present; read, never
written — content capped at 32 KiB), a task summary (totals, open by
state and the `ready` list: PLAN tasks with no disposition), open goals,
the latest `progress` entries, up to 3 resumable sessions and the pending
journal event count. Hosts invoke it at session start per the generated
instruction in AGENTS.md/CLAUDE.md, `.scopegrain/instructions.md` and the
internal manual `.scopegrain/agent-manual.md`; it never executes commands or
mutates state. `--no-structure` serves the
persisted structure index without rescanning (the `structureDebounceMs`
option exists at API level for a time-window cache); the equivalent MCP
argument is `noStructure`.

The packet also carries `tokenEstimate`: a local heuristic estimate
`utf8-bytes/4` (UTF-8 bytes after CRLF normalization, divided by four,
rounded up) — never the host tokenizer count, which the harness cannot
observe. `tokenEstimate.sections` reports `{estimatedTokens, estimator,
bytes}` per assembled section; for `userContext` the measurement covers
only the returned `content` (post 32 KiB cap) and
`coversTruncatedContent` says so. `tokenEstimate.total` estimates the
whole packet without the `tokenEstimate` key itself
(`excludesSelf: true`); `tokenEstimate.wire` is the honest self-inclusive
figure — the serialized packet including the block, iterated to a fixed
point. When `wire` exceeds the advisory `packetBudgetTokens` budget
(16000, `policy/operation-limits.json`), the packet declares it in
`warnings[]`. Advisory and degradable: on failure it is `null` instead
of aborting the packet.

Estimator precision: `utf8-bytes/4` is exact for ASCII/English text (~4
bytes per token) and tends to **underestimate** Spanish, code and
punctuation-dense JSON, where the real tokenizer yields more tokens per
byte (~2-3). It does not replace the host's measurement: for a strict
budget, use `--token-budget` as a conservative ceiling and verify with
the target model's tokenizer. The estimator is deterministic and has no
plug-in: the figure is comparable across runs, not absolute.

Workflow packets use a distinct route-aware surface: `packetBudgetByRoute`
(`trivial` 2000, `light` 8000, `sdd` 16000) selects the advisory ceiling
from `methodology.taskCheck.route`; everything other than `light`/`sdd`
shares the conservative `trivial` ceiling. When the key is absent in a
legacy policy, `packetBudgetTokens` is the fallback; when present it must
be exact and valid or policy loading fails closed. The warning names the
applied field and, for route-aware policies, the budget route.

## Operational memory, goals and metrics

Bounded append-only JSONL logs under `paths.memory`
(`.scopegrain/memory/`):
`lessons` (durable learnings), `outcomes`
(ok/fail per skills used), `progress` (advance archive — written
automatically when a task reaches CLOSE), `goals` (meta-level objectives;
tasks link via `goalIds`, latest entry per `id` wins).

```powershell
node .\bin\scopegrain.mjs memory add --project P --log lessons --input lesson.json
node .\bin\scopegrain.mjs memory list --project P --log outcomes [--tail 20]
node .\bin\scopegrain.mjs goal create --project P --input goal.json
node .\bin\scopegrain.mjs goal list --project P
node .\bin\scopegrain.mjs goal transition --project P <UUID> --to achieved
node .\bin\scopegrain.mjs metrics --project P
```

`metrics` aggregates the store on read: counts by state/backlog/type/
priority/disposition, verification and first-try rates, close-time
p50/p95/p99 and per-skill outcome rates.

## Typical progression

1. `create` -> PLAN, revision 0.
2. `transition ... ACT --revision 0` -> ACT, revision 1.
3. `VERIFY --revision 1` -> revision 2.
4. `EVALUATE --revision 2` -> revision 3.
5. `REVIEW --revision 3` -> revision 4.
6. `ACCEPT --revision 4 --evidence e.json` -> revision 5, requires evidence.
7. `CLOSE --revision 5` -> revision 6, terminal.

If the expected revision does not match the stored one:
`REVISION_MISMATCH`. A transition forbidden by the policy:
`INVALID_TRANSITION`. An existing lock (`<id>.json.lock`):
`TASK_LOCKED`, never recovered automatically.

## Evidence format (declared attestations)

`verification` requires non-empty checks; each check requires
`command`, `cwd`, `status:"pass"` (the only one accepted by the
policy) and non-empty `evidence`. `review` admits two modes, both
with `verdict:"approve"`:

```json
{
  "verification": {
    "checks": [
      {"command": "npm test", "cwd": ".", "status": "pass", "evidence": "output.log"}
    ]
  },
  "review": {
    "mode": "fresh", "reviewer": "agent-b",
    "authorContext": "ctx-a", "reviewerContext": "ctx-b",
    "verdict": "approve"
  }
}
```

`waived` alternative: `{"mode":"waived","owner":"...","reference":"...",
"reason":"...","verdict":"approve"}`. In `fresh` mode, `authorContext`
must match the stored author and `reviewerContext` must be non-empty
and different. These are recorded declarations, not authenticated
identity.

Strict contract: `verification.schemaVersion:2` turns every check into a
`verifyRun` reference to journaled `verify run` evidence; run ids cannot be
reused and command/cwd/result must match the artifact.
`review.schemaVersion:2` adds distinct registered-session
`authorContextId` and `reviewerContextId`; the author session must belong to
the task. Both contracts are validated on attach, ACCEPT and CLOSE. On the
formal route (`specId` + `designId`) the ACCEPT/CLOSE gate and `methodology
check --to ACCEPT` require `verification.schemaVersion: 2` with `verifyRun`
bindings; legacy verification (no schemaVersion or version 1) is refused with
`INVALID_EVIDENCE`. Legacy payloads stay valid only on the light/manual route
as grandfathered attestations; `doctor` marks them as warnings and never
migrates them. The only safe backfill for a legacy formal task is executing
the approved check again with `verify run` in an enrolled workspace and
submitting `schemaVersion: 2` evidence carrying the returned reference; a
`verifyRun` binding is never synthesized or reconstructed. Full contract in
[verification.md](../internal/en/verification.md).

## Invalidation

- Returning to `ACT` clears the stored `verification` and `review`;
  approval cannot be carried over from a previous implementation.
- Attaching a new `verification` without `review` in the same call
  invalidates the previous review. This also applies to the
  `REVIEW -> REVIEW` attachment: to keep the review it must be
  resent or attached in a later self-transition.
- A transition rejected by validation or by the policy leaves the
  file, the state and the revision intact. This does not promise
  recovery from hardware failures or a power cut mid-write.

## Scope and reads

`scope` is a list of normalized relative paths. Creation validates
destinations and the V2 gates revalidate their current containment;
a historical reader is not a continuous check of permissions or
foreign references. `..` and reserved prefixes are not accepted.
`list` returns `{tasks, malformed}`; corrupted or non-UUID-named
files are reported, never silently discarded.
