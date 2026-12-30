# Harness Tool Boundary

MCP queries are bound to the selected project. The server registers 79
`scopegrain_*` tools in four annotation classes:

- **Read-only local (43)** - `readOnlyHint:true, openWorldHint:false`:
  `approval_get`, `approval_target`, `artifact_get`, `catalog_get`,
  `catalog_list`, `check_action`, `checklist_get`, `checklist_list`,
  `get_task`, `goal_list`, `goal_show`, `inspect`, `list_tasks`,
  `mcp_inventory`, `memory_proposals`, `memory_read`, `memory_status`,
  `methodology_check`, `migration_get`,
  `metrics`, `note_get`, `note_list`, `note_search`, `note_links`,
  `plan_get`, `plan_next`, `plan_preview`, `resource_diagnose`,
  `resource_search`, `session_get`, `skills_list`, `skills_search`,
  `skills_show`, `skills_status`, `specification_get`, `status`,
  `task_link_suggest`, `task_suggest`, `tools_discover`, `tools_list`,
  `tools_show`, `verify_list`, `workflow_packet`.
- **Read-only with backend (6)** — `readOnlyHint:true` BUT
  `openWorldHint:true`: `context`, `session_resume`, `memory_get`,
  `memory_search`, `memory_recall`, `memory_context`. Read semantics, yet
  the handler spawns the enrolled `vantadb-server` binary and sends data
  (queries, keys, record IDs) to the configured memory backend — the
  annotation honestly advertises the external world they reach.
  `memory_recall` defaults to a project-scoped `memory_search` over
  `l1/sg-<projectHash>` (this project's records only); passing an
  explicit `scope` (`session`/`agent`/`team`) deliberately opts into the
  engine's `memory_recall` pool, which is machine-global at `agent`/`team`
  and can surface other projects' memories — a documented opt-in, not a
  leak.
- **Local write (28)** - `WRITE_LOCAL`: `next_task` (writes only when
  `claimBy` is set - otherwise it is a read), `task_meta` (CAS metadata
  patch), `task_transition` (task FSM CAS transition), `task_repair`
  (CAS repair of invalid stored evidence), `task_create`
  (task record creation), `task_authorize`, `task_reassess`,
  `task_link`, `task_unlink`, `memory_add`, `note_create` (owned note under
  the project memory paths; dry-run unless `apply:true`),
  `migration_create`,
  `migration_apply`, `goal_create`, `goal_update` (CAS patch of a goal's
  measurement fields, same core as `goal update`), `plan_update`
  (governance patch on a proven owned plan), `tools_register`
  (project tool registration; the sha256 is derived from the real entry
  file, dry-run unless `apply:true`), `tools_remove` (dry-run unless
  `apply:true`), `verify_add`, `verify_approve`, `verify_run` (executes
  one explicitly approved literal-argv command, no shell),
  `approval_create`, `approval_answer`, `specification_create`,
  `design_create`, `outcome_create` (typed or `owned:true`),
  `checklist_create` and `checklist_mark`. All bounded journaled or
  create-only mutations; dry-run by default where the CLI previews.
- **Discard write (2)** — `WRITE_DISCARD`, `destructiveHint:true`:
  `task_disposition`, `goal_transition`. Discard semantics — a
  `discarded`/`cancelled` disposition or a `dropped` goal shelves work —
  even though the write itself is a bounded CAS patch.

Task creation and lifecycle transitions are now available over MCP —
earlier revisions deliberately kept them CLI-only so a shell-less agent
could not drive the FSM end-to-end; the decision was reversed for
MCP-only agents. Both keep the CLI discipline: `task_transition` and
`task_create` preview by default (`mode:"dry-run"`, the exact record the
write would store, methodology gates included) and only `apply:true`
commits; an applied `CLOSE` archives the outcome to the progress log
(best-effort), same as `task transition --apply`. `task_create` accepts
either the full `input` document (`task create --input` keys) or the
flat field form; the two are mutually exclusive. Migration tools follow
the same discipline: `migration_create` and `migration_apply` preview by
default and only `apply:true` writes. The real-flow parity tools cover the
rest of the CLI gates over MCP: verification (`verify_list`, `verify_add`,
`verify_approve`, `verify_run`), approvals (`approval_target`,
`approval_create`, `approval_answer` including the policy-bounded batch
form), typed/owned artifact creation (`specification_create`,
`design_create`, `outcome_create`), task authorization/reassessment and
links, reviewer checklists and `goal_show`. `verify_run` executes only an
explicitly approved stored command via literal argv spawn, never a shell.

Every tool result carries `structuredContent` beside the JSON text block
(non-object payloads are enveloped as `{result: ...}`), and every tool
advertises an `outputSchema`: a typed shallow object schema on the
high-traffic tools (`context`, `task_*`, `next_task`, `memory_*`,
`catalog_*`, `goal_*`, `metrics`, `check_action`, `plan_next`) and a
permissive `additionalProperties` object elsewhere.

Read-only catalog readers (`catalog_list`, `catalog_get`,
`workflow_packet`, `resource_search`, `resource_diagnose`) still perform
one deliberate write: `loadWorkspaceCatalog` persists a fingerprint-only
record under `<paths.state>/cache/` so a verified catalog is not
re-hashed on every call. The record stores no catalog content and the
write is best-effort — an unwritable state dir never fails the read.
`readOnlyHint` is honest about the domain semantics, not about this
derived-cache bookkeeping.

Tool annotations do not create access control or authorize native actions.
Stdout belongs to protocol messages; diagnostic logging uses stderr.
Installed-SDK tests and live-host interoperability are separate evidence.

## Per-tool dispositions

Class key: `read-only` = `READ_ONLY`, `backend` = `READ_BACKEND`,
`write` = `WRITE_LOCAL`, `discard` = `WRITE_DISCARD`. Descriptions are the
advertised `description` fields; `scopegrain_mcp_inventory` returns the
same set derived from the live descriptors.

| Tool | Class | Description |
|---|---|---|
| `approval_get` | read-only | Read a stored content-bound approval by SHA-256 ID |
| `artifact_get` | read-only | Get one stored artifact by kind and UUID |
| `catalog_get` | read-only | Get one catalog resource with verbatim content |
| `catalog_list` | read-only | List catalog entries, optionally filtered by kind |
| `check_action` | read-only | Check whether policy allows an action in the task state |
| `get_task` | read-only | Get one task by UUID |
| `goal_list` | read-only | List goals; latest entry per id wins |
| `inspect` | read-only | Read-only manifest discovery for the bound project |
| `list_tasks` | read-only | List stored tasks and malformed entries |
| `mcp_inventory` | read-only | Formal MCP tool inventory derived from the live descriptors |
| `memory_proposals` | read-only | Recurrent or duplicated lessons mapped to rule promotion/merge proposals; suggestive only |
| `memory_read` | read-only | Read tail entries from an operational memory log |
| `memory_status` | read-only | VantaDB enrollment, binary/storage presence and pending committed journal events |
| `methodology_check` | read-only | Check declared methodology gates for ACT or ACCEPT without writing |
| `migration_get` | read-only | Inspect one migration artifact and its current application state without writing |
| `metrics` | read-only | Derived task metrics: state/backlog/priority/disposition counts, verification and first-try rates, close-time percentiles, per-skill outcomes |
| `note_get` | read-only | Read one proven owned note by UUID |
| `note_list` | read-only | List proven owned notes, newest first; unproven files surface as malformed, never adopted |
| `note_search` | read-only | Case-insensitive substring search over proven note titles, bodies and tags (local text search; semantic search stays with the memory backend sync) |
| `note_links` | read-only | Resolved outbound links and inbound references for one proven note |
| `plan_get` | read-only | Get one stored plan by key |
| `plan_next` | read-only | Dependency readiness of a plan from actual task state |
| `plan_preview` | read-only | Pre-execution x-ray: readiness, waves, ordering risks and aggregate token estimate |
| `resource_diagnose` | read-only | Diagnose one snapshot resource vs its pinned hash |
| `resource_search` | read-only | Search workspace snapshot resource metadata |
| `session_get` | read-only | Get one stored session by UUID |
| `skills_list` | read-only | List skills from project, global and declared custom roots with filters; live read-only scan, never writes or executes skills |
| `skills_search` | read-only | Rank skills by a query over id, name, description, tags, triggers and categories; read-only, deterministic |
| `skills_show` | read-only | Show one skill entry, its root and any shadowed entries with the same id |
| `skills_status` | read-only | Multi-root skills manifest status: roots, categories, shadows, counts and stored-index drift |
| `specification_get` | read-only | Read a structured specification by UUID for the bound project |
| `status` | read-only | Read-only doctor report for the bound project |
| `task_link_suggest` | read-only | Candidate edges between task records (plan-DAG gaps, similar titles); applying a hint stays an explicit `task link` write |
| `task_suggest` | read-only | Suggest capabilities from task metadata (type/title/contract/scope); never mutates task.skills |
| `tools_discover` | read-only | Scan scripts/ and the scratch scripts dir for executable candidates: unregistered entries and registered entries whose hash changed (read-only) |
| `tools_list` | read-only | List the project tools registry (name, purpose, entry, pinned sha256) |
| `tools_show` | read-only | Show one registered project tool by id or name with its live entry hash status |
| `approval_target` | read-only | Read-only target description (canonical digest and derived scope) for a task, plan or artifact |
| `checklist_get` | read-only | Read one reviewer checklist by UUID |
| `checklist_list` | read-only | List reviewer checklists and malformed entries, optionally filtered by task UUID |
| `goal_show` | read-only | Derived rollup for one goal: linked tasks, counts, percent, plans and health |
| `verify_list` | read-only | List stored verification commands (approved and unapproved) |
| `workflow_packet` | read-only | Workflow packet for a catalog command |
| `context` | backend | Session-start packet: instructions pointer, workspace identity, task distribution, ready work, recent progress, open goals, pending journal events, active task and memory rehydration |
| `memory_context` | backend | Rehydrate one record: searches every projected `sg-formal-v1-*` namespace for journal events mentioning the record ID |
| `memory_get` | backend | Read one record from the enrolled VantaDB backend by namespace and key |
| `memory_recall` | backend | L1 recall over the enrolled VantaDB backend; an explicit scope opts into the machine-global `agent`/`team` pool |
| `memory_search` | backend | Hybrid search over one namespace of the enrolled VantaDB backend |
| `session_resume` | backend | Restore operational session state (usage, task state, guidance, record-level rehydration) — not conversation history |
| `goal_create` | write | Create a goal/objective record tasks can link to via goalIds, Goals V2 fields included |
| `goal_update` | write | Update metrics, successMetrics or guardrails of an existing goal (CAS by revision; id, title and status never change) |
| `memory_add` | write | Append an entry to an operational memory log (lessons\|outcomes\|progress\|activity) |
| `migration_apply` | write | Apply an approved migration artifact through the journaled CAS path; dry-run unless `apply:true` |
| `migration_create` | write | Create a governed first-time formal-binding migration artifact; dry-run unless `apply:true` |
| `next_task` | write | Select the next task the ACT gate would admit (PLAN + active + unclaimed + deps and gates clear), optionally claiming it with a note |
| `note_create` | write | Create an owned free-text note under the project memory paths (journaled two-event creation with ownership sidecar); previews by default, only apply:true writes |
| `plan_update` | write | Targeted governance patch on a proven owned plan: resolve or declare owner-decision blockings and/or set the closeContract; dry-run unless `apply:true` |
| `task_create` | write | Create a task record in the initial workflow state; dry-run unless `apply:true` |
| `task_meta` | write | CAS metadata patch on a task: set semantic fields, append a note or update a step status |
| `task_transition` | write | Drive the task FSM with the same CAS transition the CLI runs; dry-run unless `apply:true` |
| `task_repair` | write | Clear invalid stored verification/review evidence with the same CAS repair the CLI `task repair` runs; dry-run unless `apply:true`; owned-store records fail closed (`OWNED_TASK_REPAIR_UNSUPPORTED`) |
| `tools_register` | write | Register a project tool by entry file; the sha256 is derived from the real file. Dry-run unless `apply:true` |
| `tools_remove` | write | Remove one registered project tool by id or name. Dry-run unless `apply:true` |
| `approval_answer` | write | Answer one pending approval or a policy-bounded batch (dry-run by default) |
| `approval_create` | write | Create a pending content-bound approval from a described target (dry-run by default) |
| `checklist_create` | write | Create a reviewer checklist bound to a task (dry-run by default) |
| `checklist_mark` | write | Set one checklist item verdict with CAS by revision (dry-run by default) |
| `design_create` | write | Create a typed V2 design or an owned design record (dry-run by default) |
| `outcome_create` | write | Create typed outcome evidence or an owned outcome record (dry-run by default) |
| `specification_create` | write | Create a typed V2 specification or an owned specification record (dry-run by default) |
| `task_authorize` | write | Authorize a missing methodology assessment with CAS (dry-run by default) |
| `task_link` | write | Add a dependency or typed relation edge to a task, rejecting self-links (dry-run by default) |
| `task_reassess` | write | Replace a light task's methodology assessment with CAS (dry-run by default) |
| `task_unlink` | write | Remove a dependency or typed relation edge from a task (dry-run by default) |
| `verify_add` | write | Register a literal-argv verification command (no shell syntax; dry-run by default) |
| `verify_approve` | write | Approve a stored verification command and pin its resolved executable (dry-run by default) |
| `verify_run` | write | Execute one explicitly approved verification command via literal argv spawn with timeout/asserts (no shell) |
| `task_disposition` | discard | Set or clear a task disposition (deferred\|icebox\|future\|discarded\|cancelled; active clears) |
| `goal_transition` | discard | Change a goal status across the Goals V2 lifecycle (`proposed`, `active`, `at-risk`, `verifying`, `stalled`, `abandoned` beside the legacy `open`, `achieved`, `dropped`) |

## Keeping a tool inventory (any harness)

Where a host exposes MCP or plugin tools, keep a canonical inventory file
and treat it as a maintained artifact:

- **Source of truth:** the host's config files (project-level + global) and
  the live `list` command — not this document. Verify status with real
  calls, not config declarations alone.
- **Access modes:** record how each server is reached. Some hosts expose
  tools natively in the agent's toolset; others only through an indirect
  execute/sandbox call. Native exposure costs prompt context — spend it on
  the few high-value tools. Rule of thumb: if a tool appears in your
  toolset, call it directly; if not, it lives behind the indirect call.
- **Update in the same commit** that changes the server config. Regenerate
  the list from the live tool rather than editing by hand.
- **Disabled-by-default:** record which servers are deliberately off and
  why (context cost, missing key, degraded provider). A disabled server is
  a decision, not an accident.
- **Providers behind aggregators:** do not activate a provider as a loose
  server when an aggregator already wraps it with budget tracking and
  fusion; enable it in the aggregator's own config.

## Code-search order (when graph tools exist)

If the host offers a code-graph / semantic-index tool, use it before
text search:

| # | Capability | Use for |
|---|---|---|
| 1 | Explore (symbol → source + call paths + blast radius in one call) | First option; trust the result, don't re-verify with grep |
| 2 | Graph search (BM25/semantic over the whole repo) | Vocabulary bridge to find symbols |
| 3 | Trace path (transitive callers/callees, data flow) | Impact analysis |
| 4 | Get snippet (exact source of a symbol) | After search, precise read |
| 5 | Query graph (multi-hop, complexity, hot paths, cycles) | Structural questions |
| 6 | Architecture view (clusters, hotspots, boundaries) | Orientation |
| 7 | Detect changes (blast radius of a diff vs. a base) | Pre-commit / PR review |
| 8 | Augmented text search (grep ranked by structure) | Textual patterns |
| 9 | Index status / coverage | Before trusting the graph |
| 10 | `grep` / `read` | Fallback only: configs, docs, unindexed files, confirming a detail |

If the graph reports a pending-sync warning, read the file directly; if no
index exists, normal tools are the answer.

## When to use which group

| Need | First reach |
|---|---|
| Repository code structure/symbols | Code-graph tools above |
| Web research | The project's documented search cascade (keyless first, then multi-engine, then deep extraction) |
| Task/workflow state | The bound harness's task tools |
| Browser/visual verification | A real-browser tool (screenshots, audits, network) |
| Shared team docs | The project's docs integration |
| Session/model management | The host's own session tools |

A server marked "don't use" for a given role is a context-saving decision:
the tool exists but its cost exceeds its value for that role.

<!-- Cross-references: → see graph-investigation.md, task-domain.md, skills-engineering.md -->
