<!-- translated-from: docs/capability-map.md @ 2027-01-01 -->
# Scopegrain — Complete capability map

<!-- GENERATED:reference-state -->
Detailed catalog of surfaces, subsystems, commands and guarantees of the harness. Reference
state: `develop` branch, `scopegrain@0.3.2`, catalog `508` entries (`manifest.json`
v`0.2.8`, physically organized into the `core`, `advanced` and `experimental` tiers); the
current test-suite figure is recorded in [verification](../internal/en/verification.md) (it
changes with every run).
<!-- /GENERATED:reference-state -->

> English translation. The canonical Spanish document is
> [`../capability-map.md`](../capability-map.md); the Spanish text prevails if they diverge.

> Conventions: *(write)* = mutates state; *(preview/apply)* = dry-run by
> default, `--apply` confirms; everything else is read-only.
> `--yes`/`--force` do not exist: every confirmation is explicit. Output
> is always JSON (results on stdout, errors on stderr).

---

## 1. Entry surfaces

<!-- GENERATED:entry-surface-rows -->
| Surface | Inventory | Access |
|---|---|---|
| CLI `bin/scopegrain.mjs` | 213 registered subcommands across 50 dispatcher families, lazy per-command imports | Human and agent |
| MCP `src/mcp/server.mjs` | 79 `scopegrain_*` tools: 43 `READ_ONLY` + 6 `READ_BACKEND` (`openWorldHint`, spawns the enrolled VantaDB binary) + 30 writers (28 `WRITE_LOCAL` + 2 `WRITE_DISCARD`) | MCP hosts (stdio by default; opt-in loopback mcp --http) |
| Local API `src/api/server.mjs` | 46 routes `/api/*` served over GET | Loopback-only; read-only by default — 4 endpoints admit PUT only with the `--allow-write`, `--allow-config-write`, `--allow-data-write` or `--allow-global-config-write` opt-in |
| Viewer `viewer/` (`scopegrain view`) | 18 views, React 19 + TS + Vite + Tailwind | Read-only by default; opt-in config (project/global) and data editors, human |
| Catalog `resources/manifest.json` | 508 entries + 37 aliases | Projectable into the project |
<!-- /GENERATED:entry-surface-rows -->

---

## 2. CLI — catalog by domain

### 2.1 Discovery and onboarding

| Command | What it does |
|---|---|
| `inspect` | Bounded manifest snapshot (7 `MANIFEST_STACK` stacks: node, rust, python, go, java, php, ruby — plus dotnet by extension, lockfiles by presence, package.json test/lint/build scripts, AGENTS/CLAUDE/README, sha256 fingerprint). Stores `discovery.json` with the added `projectSummary` (languages with ONE main by LOC, goal with source, modules with role); `--save [--apply]` re-pins it |
| `investigate [--save] [--diff]` | Semantic analysis: + dart/flutter/swift/gradle, monorepo topology, platforms, test frameworks, CI, hosts, i18n, layout. Suggests init answers with confidence+evidence. `--save` persists a research record. `--diff` compares current evidence against `discovery.json`+config: fingerprint, added/removed/retained manifests and lockfiles, changed content, added/dropped stacks and commands, new host signals, stale decisions, notes |
| `assess --input DIFF` | Evidence-only risk classification over a unified diff (paths, modes, added content): `passive|medium|high` tier, reasons, `review_due`. Fail-closed, read-only, no git/child_process; `--assessment` reports discrepancy vs declared risk |
| `init` | Onboarding: investigates, asks name/locale/hosts/methodology, **13 paths** (`plans tasks reports research decisions memory state reviews strategy avance specs wiki references`), **8 versioning flags**, proposes a bounded `.gitignore` and seeds the structural index. `--defaults`/`--answers` for non-interactive |
| `adopt` | Deterministic: reports config, enrollment and journal of a project with prior remains; `--apply` only creates the enrollment when `adoptable` |
| `doctor` | In a healthy enrolled project, ~45 check rows: 31 named families + 13 `paths.*` + conditional `journal-internals`; `upgrade` adds one row on snapshot divergence. Discovery truncation warnings are global warnings, not checks; installation + operational health |
| `structure scan/status/show` | Bounded structural index of the project tree: inventory, LOC/bytes per language, imports, internal/external edges, fan-in/fan-out, heuristic complexity, deterministic fingerprint. `scan --apply` persists at `<state>/cache/structure-index.json`; `status` reports freshness without rescanning; `context` exposes it to the agent |
| `update [--reconcile]` | Re-projects generated files from the current installation; `--reconcile` rewrites only divergent files under harness roots and provably-generated applyable host destinations (merge targets and hand-maintained files stay `conflict`); the `managed` action refreshes only `SCOPEGRAIN:BEGIN..END` regions in place; reports `hostBridges` |
| `uninstall` | Deletes only what the harness provably created; divergent files stay `leftBehind` |

### 2.2 Context and workflow

| Command | What it does |
|---|---|
| `context [--tail N] [--no-vantadb] [--no-structure]` | Session-start packet: instructions, user's `context.md`, `locale`, workspace, ready tasks, goals, pending journal, recent worklog and the journal-verified structured savepoint (degradable, never aborts). `--no-structure` serves the persisted index without rescanning (`structureDebounceMs` exists at API level); `tokenEstimate` declares `excludesSelf:true` plus the self-inclusive `wire` figure; `warnings[]` flags the wire exceeding the advisory `packetBudgetTokens` budget (16000, `policy/operation-limits.json`) |
| `workflow COMMAND` | Packet for an installed command: resources + modes + host + profile + interaction |
| `task check-action` | Gate: may ACTION run against the task now? (abstract actions read/edit/propose/…; `interceptsNativeTools:false` in core/policy — installed hook-gates (edit and, where wired, exec) are a separate explicit channel) |
| `task gate` | Decision endpoint for host hooks: same check plus exit contract 0/2/3/1 (fail-closed) |
| `host gate` | Read-only gate-channel proposal; Devin/OpenCode/Antigravity project artifacts installable through `host activate --apply` for edit-class and —where wired— exec-class tools, while the rest stays manual or `documented-only` |
| `task suggest` | Suggestive task-type → capability heuristic: ranked candidates with declared `reasons`, protective risk pins and a bounded historical-outcome adjustment; never injects into the packet. `--record --skills` persists an explicit selection to `task.skills` + an auditable `SKILLS_CARGADAS[phase]` note |
| `methodology check` | Task readiness toward `ACT`/`ACCEPT` per methodological mode; `--outcome-evidence` simulates the report |
| `savepoint save/show` | Structured continuity savepoint (active session/task, hypotheses, pending decisions, `nextStep`): full-snapshot create/supersede in one journaled CAS operation; reads verify the tip against the journal and degrade fail-closed |

### 2.3 Tasks, plans, sessions

| Command | What it does |
|---|---|
| `task create/list/show` | V3 records with dependencies, scope, methodology; additive `tags` extension (≤32 bounded free-form labels) and structured `blastRadius` (`summary`, canonical `affectedPaths`, `riskNote`) |
| `task meta` | Updates fields (controlled patch, revision bump), including CAS set/clear of `tags` and `blastRadius`; lowering `dataClassification` requires `approvalRef` of a registered approval |
| `task disposition` | `deferred\|icebox\|future\|discarded\|cancelled`; discarded/cancelled block everything except ABANDON |
| `task note` / `task step` | Notes and per-step state (pending/done/skipped) |
| `task transition` | CAS + evidence + methodological/terminal gates + plan owner-decision and closeContract enforcement |
| `task doc` | Renders the task's contract document |
| `plan create/list/show/next` | Plans with tasks and dependencies; V3 accepts `waveOrder`, member `wave`/`lane`, residual `origin` and owner-decision `blocking` (pending entries hard-block ACT), plus `aggregateRisk`/`closeContract`/`standingAuthorizations` governance (machine-checkable closeContract postures enforced; requirements/risk/authorizations declarative); `plan next --waves` exposes declared cohorts + the derived DAG schedule |
| `plan run` | Wave scheduling honoring the dependency DAG; declared lanes surface as serial coordination channels without replacing the DAG |
| `plan continue` | Deterministic between-turn driver: resumes from the run-state checkpoint, returns the next iteration and stops on `hooks halt`, terminal state, Gate V/approval wait, budgets or no-progress; the host repeats the tick |
| `session create/show/record/resume` | Sessions with explicit operation budget (`maxSessionEvents` limit), CAS, own lock, ACT events; optional self-reported token budget (`tokenLimit`, `self-reported-unverified`) |

### 2.4 Journal (transactional integrity)

| Command | What it does |
|---|---|
| `journal list/show` | Operations and events; resolves `operations/` + `archive/operations/` |
| `journal recover` | Finalizes or abandons an interrupted operation (crash recovery, never replay) |
| `journal compact` | Archives terminal ops to `archive/operations/` (atomic rename, idempotent, provenance intact); `--retire-pending --reason TEXT` also retires committed-but-unprojected ops with a receipt in `archive/retirements/` |
| `journal legal-hold place/list/release` | Per-operation preservation mark over the core API (blocks archive/retire/deindex in compact); `release` requires the expected digest plus owner/reference/reason and leaves an audited receipt |

### 2.5 Owned records (cryptographic ownership chain)

Each kind is a hash chain: genesis + chained updates, scope binding
(UUIDs), verifiable snapshot, ownership sidecar under
`<state>/record-ownership/`. Built on `owned-store.mjs` (factory) +
`owned-chain.mjs` (primitives).

| Domain | Commands |
|---|---|
| Specifications | `specification create/show [--owned]` |
| Designs | `design create/show --owned` (bound to spec by digest) |
| Outcomes | `outcome create/show --owned` (V2 report with 9 computed fields) |
| Captures | `capture create/show`, `capture proposals` (from journal + lessons), `capture review` (HITL; `rule` also writes an overlay draft) |
| Notes | `note create/show/list/links/search` (owned free text under `<memory>/notes`, links to proven notes; MCP `note_create/get/list/search/links`) |
| Artifacts | `artifact add/list/show KIND` |
| Approvals | `approval target/create/show/answer` (pending/answered/revoked) |

### 2.6 Memory, goals, metrics, activity

| Command | What it does |
|---|---|
| `memory add/list --log lessons\|outcomes\|progress` | JSONL worklogs; best-effort rotation to `memory/archive/` by size, maximum line window or episodic-log inactivity TTL; bounded tail-window reads with archive-aware continuation where the consumer opts in |
| `goal create/list/show/transition/update` | Goals linked to tasks, aggregate progress and CAS updates of measurement metrics |
| `metrics` | Store aggregates + per-skill outcome rates derived from active and archived logs, with explicit coverage |
| `outcome create/show --owned` | Canonical report: V2 report bound to a formal task or to a light task under `closeContract.outcome: "required"` (formal fields `null`) |
| `report save/list` | Deprecated legacy alias: doctor snapshots (canonical: `outcome create`) |
| `activity record` | Activity linking task + progress |

### 2.7 Catalog, resources, hosts, hooks

| Command | What it does |
|---|---|
| `catalog list/show/check/select` | Canonical manifest, SHA-pinned snapshots, drift |
| `catalog legacy/legacy-show` | Frozen provenance of legacy resources (metadata only) |
| `resource search/diagnose` | Installed resources vs snapshot; tamper-evidence |
| `resource restore-plan/restore` | CAS restore with TOCTOU re-verification |
| `host activate` | <!-- GENERATED:host-surface -->Native fragments per host+surface; 17 known hosts: claude, codex, opencode, devin, antigravity, copilot, cursor, hermes, generic, cline, roo, kilo, gemini-cli, windsurf, zed, codebuddy and joycode. Every destination declares `activationMode: apply\|merge\|manual` (the legacy `manualMerge` field is retained, deprecated); merge targets (`.mcp.json`, `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`, `.agents/mcp_config.json`, `.devin/mcp_config.json`) are machine-local, gitignored and audited by `doctor`'s `host-merge-targets` check. Proposing ≠ activating; project-local destinations only. Host-level support tiers: 1 hosts are `supported` (`opencode`); the rest are `experimental`. Surface overrides: `antigravity:ide=experimental`. 3 hosts (`devin`, `opencode` and `antigravity`) can also install explicit hook-gate artifacts for edit-class and —where wired— exec-class tools (OpenCode edit+exec; Devin/Antigravity edit only)<!-- /GENERATED:host-surface --> |
| `hooks install/uninstall` | Managed block in `post-commit`, idempotent, never touches user hooks |
| `helper install/list` | Project-local helper scripts with a declarative manifest (the harness never runs them) |
| `specification clarify` | Dated clarification sessions, create-only, over the spec |
| `constitution show/set` | Semver-versioned constitution + complexity tracking |

### 2.7b Declarative distribution (`dist` family)

| Command | What it does |
|---|---|
| `dist run` | Declarative workflow runner: only whitelisted harness primitives (`task.transition`, `methodology.check`, `converge.*`, `analyze.task`, `checklist.*`, `noop`), closed per-op args — `task.transition` accepts `verification`/`review` (`evidence` as alias, both together rejected); atomic checkpoints under `<state>/workflow-runs/`, resume without re-execution |
| `dist stack` | Merges `file://` catalogs by priority; remote URIs = `REMOTE_CATALOG_UNSUPPORTED` (never downloads) |
| `dist compose` | Layered `replace/prepend/append/wrap` resource composition |
| `dist validate` / `dist bundle-validate` | Submission validation: slug id, semver, `source.uri`, mandatory sha256 on remote sources; bundles with pins + missing detection |
| `dist bundle-install` | Copies required `file://` sources under `<configDir>/bundles/<id>/` (256 files / 16 MiB max, create-only, idempotent, content-addressed provenance); dry-run by default, `--apply` writes |
| `dist bundle-mount/unmount` | Mounts/unmounts an installed bundle into the workspace catalog |
| `dist bundle-uninstall` | Removes an installed bundle; `--keep-files` keeps the copied files |
| `dist mounted-list` | Lists the active mounted entries |
| `dist extension-register/list/activate/deactivate` | Create-only registry + `registered→active⇄disabled` lifecycle; activate validates `contributes` against the workspace catalog |
| `dist extension-remove` | Removes a registered extension (must be `disabled` first) |
| `dist preset-register/list` | Create-only preset registry; `overrides` with `target` (`*`, `kind/*`, `kind/id`) are consumed in `buildWorkflowPacket` with a trace on `packet.presets.applied` |
| `dist preset-remove` | Removes a registered preset |
| `dist selftest` | Self-check of the dist subsystem |
| `dist journal` | Reads the CAS mutation trail (`--tail`, `--registry`, `--op`, `--id`) |
| `dist pack` | Packs a directory into a deterministic bundle (`--source DIR --out FILE`) |

### 2.8 Bounded verification

| Command | What it does |
|---|---|
| `verify discover` | Infers candidates from real manifests (never invented; ambiguous pm → skipped) |
| `verify add/approve/approve-discovered` | Explicit whitelist, tamper-evident, preview+apply |
| `verify run ID` | Executes only approved commands as literal argv (never shell): bounded timeout, capped output, optional `--fail-on-error`, literal output asserts (`--expect-exit/-stdout/-stderr`); in an enrolled workspace it journals `verify-run` evidence and returns `runEvidence.reference` for verification `schemaVersion:2` |

### 2.9 Installation lifecycle

| Command | What it does |
|---|---|
| `backup --to REL` | Self-describing bundle with per-entry hash; streaming, create-only |
| `restore --from REL` | Restore with TOCTOU re-verification and rollback via `createdAbs` |
| `view` | Serves the loopback API (read-only by default; 4 bounded opt-in PUTs) + static viewer |

### 2.10 VantaDB integration (optional, never authoritative)

`vantadb setup/status/sync/get/search/list/reinforce/recall/context/distill/sync-memory`
— L1 projection of the journal/worklogs into the external memory engine;
`binarySha256` mandatory in `vantadb.json` (verified before every spawn),
spawn with an env allowlist (no `process.env` inheritance), `secretEgressCheck`
blocks secret filenames/patterns from projection; drains only
committed+acked events.

### 2.11 Other

| Command | What it does |
|---|---|
| `mcp` | Starts the MCP server (stdio) |
| `workspace show/init` | Enrollment with opaque binding |

### 2.12 Preview/apply and mutation

The tables above list verbs, not their write contract. How to read them
(`src/cli/surface.mjs`, [cli-reference](cli-reference.md)):

- **Preview by default, writes with `--apply`** (seven verbs):
  `helper install`, `report save`, `task activate`, `task deactivate`,
  `task doc`, `journal checkpoint` and `savepoint save`. Without the flag they return
  `mode: 'dry-run'`, `applied: false` and a `plan` with the exact effect;
  every other mutating CLI verb follows the same convention.
- **Documented exception — `dist` local registry**: `extension-register`,
  `extension-activate`, `extension-deactivate`, `bundle-mount`,
  `bundle-unmount` and `preset-register` mutate the registry immediately,
  without preview or `--apply`: bounded, non-destructive appends/flips
  (duplicates conflict with `CONFLICT`), not file-tree mutations. The
  family's destructive verbs (`bundle-uninstall`, `extension-remove`,
  `preset-remove`) do preview. Full contract in
  [cli-reference](cli-reference.md).
- **How to tell a mutating verb apart**: the canonical `COMMAND_SPECS`
  table in `src/cli/surface.mjs` declares `flags` and `usage` per verb; it
  is mutating if its `usage` includes `--apply` or if it belongs to the
  `dist` registry exception. That same table's notes summarize the
  convention for the whole CLI.

---

## 3. MCP — <!-- GENERATED:mcp-total-heading -->79<!-- /GENERATED:mcp-total-heading --> `scopegrain_*` tools

### Local read-only (<!-- GENERATED:mcp-readonly-count -->43<!-- /GENERATED:mcp-readonly-count -->) — `readOnlyHint`, `openWorldHint:false`

<!-- GENERATED:mcp-readonly-list -->
`approval_get`, `approval_target`, `artifact_get`, `catalog_get`, `catalog_list`,
`check_action`, `checklist_get`, `checklist_list`, `get_task`, `goal_list`, `goal_show`,
`inspect`, `list_tasks`, `mcp_inventory`, `memory_proposals`, `memory_read`,
`memory_status`, `methodology_check`, `metrics`, `migration_get`, `note_get`, `note_links`,
`note_list`, `note_search`, `plan_get`, `plan_next`, `plan_preview`, `resource_diagnose`,
`resource_search`, `session_get`, `skills_list`, `skills_search`, `skills_show`,
`skills_status`, `specification_get`, `status`, `task_link_suggest`, `task_suggest`,
`tools_discover`, `tools_list`, `tools_show`, `verify_list`, `workflow_packet`
<!-- /GENERATED:mcp-readonly-list -->

### Backend read-only (<!-- GENERATED:mcp-backend-count -->6<!-- /GENERATED:mcp-backend-count -->) — `readOnlyHint` + `openWorldHint:true`

Read semantics, but the handler spawns the enrolled `vantadb-server`
binary and sends data to the configured memory backend:

<!-- GENERATED:mcp-backend-list -->
`context`, `memory_context`, `memory_get`, `memory_recall`, `memory_search`,
`session_resume`
<!-- /GENERATED:mcp-backend-list -->

### Local write (<!-- GENERATED:mcp-write-count -->30<!-- /GENERATED:mcp-write-count -->)

| Tool | Mutation | Annotation |
|---|---|---|
| `scopegrain_next_task` | Claims the next task when `claimBy` is passed (read when omitted) | `WRITE_LOCAL` |
| `scopegrain_task_meta` | Applies a controlled metadata patch with revision CAS | `WRITE_LOCAL` |
| `scopegrain_memory_add` | Appends to a `lessons\|outcomes\|progress` worklog | `WRITE_LOCAL` |
| `scopegrain_goal_create` | Creates a goal | `WRITE_LOCAL` |
| `scopegrain_note_create` | Creates an owned free-text note under the project memory paths (dry-run by default; `apply: true` writes) | `WRITE_LOCAL` |
| `scopegrain_goal_update` | Updates `metrics`/`successMetrics`/`guardrails` of an existing goal with revision CAS; id, title and status never change | `WRITE_LOCAL` |
| `scopegrain_task_transition` | Task FSM transition with `--apply` (dry-run when omitted) | `WRITE_LOCAL` |
| `scopegrain_task_repair` | Repairs invalid stored evidence (`verification`/`review`) on a wedged task, with the same CAS semantics as `task repair` (dry-run by default; `apply: true` persists; owned records fail closed with `OWNED_TASK_REPAIR_UNSUPPORTED`) | `WRITE_LOCAL` |
| `scopegrain_task_create` | Creates a task (input record or flat fields) | `WRITE_LOCAL` |
| `scopegrain_task_disposition` | Sets/clears a task disposition | `WRITE_DISCARD` (`destructiveHint`: discard semantics) |
| `scopegrain_goal_transition` | Goal transition; accepts the 9 V2 states (`open`, `achieved`, `dropped`, `proposed`, `active`, `at-risk`, `verifying`, `stalled`, `abandoned`) | `WRITE_DISCARD` (`destructiveHint`: `dropped`/`abandoned` discard the goal) |
| `scopegrain_migration_create` | Prepares a governed formal-binding migration artifact for a pristine legacy task (dry-run by default; `apply: true` writes the create-only artifact) | `WRITE_LOCAL` |
| `scopegrain_migration_apply` | Applies the prepared formal-binding migration | `WRITE_LOCAL` |
| `scopegrain_plan_update` | Governance patch on a proven owned plan: resolves or declares owner-decision blockings and/or sets the `closeContract` (dry-run by default; `apply: true` commits with CAS) | `WRITE_LOCAL` |
| `scopegrain_tools_register` | Registers a project tool: the `sha256` is derived from the real entry file (dry-run by default; `apply: true` writes the atomic registry) | `WRITE_LOCAL` |
| `scopegrain_tools_remove` | Removes a registered tool by id or name (dry-run by default; `apply: true` writes the atomic registry) | `WRITE_LOCAL` |
| `scopegrain_verify_add` | Registers a literal-argv verification command (no shell syntax; project-relative cwd; dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_verify_approve` | Explicitly approves a stored command and pins the resolved executable (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_verify_run` | Executes one approved command via literal argv spawn with timeout and output assertions (no shell) | `WRITE_LOCAL` |
| `scopegrain_approval_create` | Creates a pending content-bound approval for a described target (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_approval_answer` | Answers one approval or a batch covered by `policy/auto-approve.json` (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_specification_create` | Creates a typed V2 specification or, with `owned: true`, an owned record with proven ownership | `WRITE_LOCAL` |
| `scopegrain_design_create` | Creates a V2 design bound to a spec or, with `owned: true`, an owned record | `WRITE_LOCAL` |
| `scopegrain_outcome_create` | Creates outcome evidence for a formal REVIEW task or, with `owned: true`, an owned record | `WRITE_LOCAL` |
| `scopegrain_task_authorize` | Authorizes a `missing` methodology assessment with CAS (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_task_reassess` | Replaces a light task's methodology assessment with CAS (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_task_link` | Adds a dependency or typed relation edge to a task, rejecting self-links (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_task_unlink` | Removes a dependency or typed relation edge from a task (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_checklist_create` | Creates a reviewer checklist bound to a task (dry-run by default) | `WRITE_LOCAL` |
| `scopegrain_checklist_mark` | Sets one checklist item verdict with CAS by revision (dry-run by default) | `WRITE_LOCAL` |

See `resources/advanced/references/mcp-tools.md` for the canonical per-tool
classification.

Rules: bounded arguments and strict schemas; importing `server.mjs`
never starts transport nor requires extra deps; core errors pass through
untranslated.

---

## 4. Local API — <!-- GENERATED:api-route-count -->46<!-- /GENERATED:api-route-count --> GET routes (<!-- GENERATED:api-write-note -->4 endpoints admit opt-in PUT<!-- /GENERATED:api-write-note -->)

<!-- GENERATED:api-route-list -->
`/api/health` · `config` · `data` · `global-config` · `workspace` · `tasks` ·
`tasks/link-suggest` · `tasks/:id` · `tasks/:id/doc` · `plans` · `plan-docs` ·
`plan-docs/:name` · `plans/:key` · `plans/:key/status` · `artifact-docs` ·
`artifact-docs/:kind/:name` · `artifacts` · `artifacts/:kind/:id` · `journal/operations` ·
`journal/operations/:id` · `journal/operations/:id/events/:eventId/snapshot` ·
`journal/pending` · `captures` · `notes` · `memory` · `checklists` · `constitution` ·
`active-task` · `goals` · `goals/:id` · `metrics` · `reports` · `reports/:name` ·
`sessions` · `sessions/:id` · `approvals` · `approvals/:id` · `catalog` ·
`catalog/:kind/:id` · `write-token` · `verify` · `vantadb` · `workflow` · `repo` ·
`graph/files` · `rules`
<!-- /GENERATED:api-route-list -->

Security: loopback only, anti-DNS-rebinding (Host/Origin),
`Cache-Control: no-store`, `nosniff`, `no-referrer`. Read-only by
default: every non-GET method receives 405. Write access is opt-in —
`PUT /api/catalog/:kind/:id` (a bounded catalog document edit
with CAS verification and bounded JSON body) exists only when the API is
started with `--allow-write` (`view --allow-write`); without that opt-in
PUT receives 403 `WRITE_DISABLED` instead of 405, so callers can tell a
disabled capability apart from a nonexistent method. The viewer static
surface stays GET-only in every mode.

## 5. Viewer — <!-- GENERATED:viewer-count -->18<!-- /GENERATED:viewer-count --> views

<!-- GENERATED:viewer-list -->
Summary · Domains · Tasks · Board · Plans · Goals · Governance · Sessions · Approvals ·
Journal · Artifacts · Proposals · Memory · Reports · Map · Metrics · Catalog · System
<!-- /GENERATED:viewer-list -->
(Map = dependency DAG + lifecycle funnel).

The experimental **GitHub/Repo** view (19th) is hidden from default navigation
and enabled only with `experimental.viewer.repo: true` in
`.scopegrain/config.json`; `/api/repo` remains read-only available.

Product: rendered Markdown (react-markdown+GFM), EN/ES i18n, per-tab
`ErrorBoundary` with retry and collapsible details, a11y (keyboard rows,
`aria-*`, labeled SVGs), full toolchain (vitest+RTL, eslint flat,
typecheck, CI lane). The System view opens with an "owner essentials"
card summarizing the few verbs a human operator needs.

---

## 6. State machine (`policy/workflow.json`)

States (11): `PLAN → ACT → VERIFY → [COLLATERAL] → EVALUATE → REVIEW → ACCEPT → CLOSE`,
plus `RESEARCH`, `STALL`, `ABANDON` (terminal). Rules:

- Mandatory CAS (`expectedRevision`); evidence forbidden on `→ACT` (voids it).
- `REVIEW→REVIEW` only to attach verification/review evidence.
- Universal ACCEPT gate: all checks `pass` + review `approve`
  (`fresh`: reviewerContext ≠ authorContext; `waived`: owner+reference+reason).
  Opt-in strict contracts: verification `schemaVersion:2` requires every
  check bound to a unique matching journaled `verify run`; fresh review
  `schemaVersion:2` requires distinct session-registered
  `authorContextId`/`reviewerContextId`. Both are revalidated on
  attach/ACCEPT/CLOSE; legacy payloads are grandfathered and `doctor` marks
  them as warnings.
- Methodological gate re-evaluated on `→ACT`, `→ACCEPT` and `→CLOSE`.
- `discarded`/`cancelled` dispositions → only `→ABANDON`.
- The canonical contract's `constraints` block declares these runtime
  gates the edges cannot express — `terminalDispositions`
  (`discarded`/`cancelled` → `ABANDON`) and `methodologyRevalidatedTargets`
  (`ACT`, `ACCEPT`, `CLOSE`) — and `transition.mjs` pins them: divergence
  between policy and runtime fails `POLICY_INVALID`.
- C0 legacy origin: faithful spine; deliberate divergences — COLLATERAL
  optional (direct `VERIFY→EVALUATE`), `VERIFY→ACT`/`REVIEW→ACT` rework,
  recoverable STALL, new ABANDON, quantitative legacy guards
  (Gate V, budgets, WIP) declared but unenforced.

## 7. Methodologies (`policy/methodology.json`)

| Mode | ACT requires | ACCEPT additionally |
|---|---|---|
| `manual` | Nothing (V1 without gates) | Universal gate |
| `organic-sdd` `light` route | Valid assessment classified `light` + scope | + verification/review shapes |
| `organic-sdd` `sdd` route / `sdd` | `specId`+`designId` pair, healthy bindings, spec without open questions, live approvals, deps in CLOSE, ≥1 scenario | + exact `scenarioRefs` coverage + `OUTCOME_REQUIRED` (approved V2 report) |

- **ODD = Organic-Driven Development** (`oddDefinition:"organic-driven"`, enforced).
- "Outcome-Driven" is NOT a mode: outcome records are acceptance evidence.
- Internal routes: `manual`, `read-only`, `blocked`, `light`, `sdd`.
- `researchEscalation`: half enforced — `revisitDesignAfterAttemptsWithoutProgress` (3 `VERIFY→ACT` reworks without a `RESEARCH` visit block `→ACT`); `investigateAfterSimilarFailures` (2 causally similar failures → investigate) is declared and NOT mechanized — judging causal similarity is the agent's obligation (`causalGrouping: explicitly-recorded-hypothesis-not-inferred-from-counts`), see `rules/research-escalation.md`.

## 8. Structural guarantees

- **Fail-closed**: malformed/tampered/stale binding/insufficient scope → typed error before writing.
- **Create-only + CAS**: foreign bytes are never overwritten; foreign files always preserved.
- **Transactional journal**: committed + ACK; receipt-based recovery; `{t,pid,at}` locks (dead pid reclaimable, live never, legacy by TTL, dev/ino anti-race).
- **Symlinks/junctions rejected** in journal, scopes, restore, metadata.
- **Determinism**: same input → same bytes; caller-provided timestamps.
- **Bounded**: size/depth budgets on every untrusted-state read.
- **No implicit effects**: MCP import does not start a server; lazy CLI; execution `manual`, network `ask`, push `ask`.
- **Bounded native hooks**: when explicitly installed, the Devin/OpenCode/Antigravity hook-gates consult `task gate` before edit-class tools and —where wired (OpenCode; Claude as an experimental manual proposal)— exec-class tools; Devin and Antigravity wire edit only. They are non-adversarial workflow control, not a sandbox: read-class tools are ungated by design and network, MCP or host UI actions are not intercepted.
- **Privacy**: secret-adjacent material is never read or listed in discovery; `.env`-style files are excluded from the structural index entirely.

## 9. Canonical resources (projectable)

<!-- GENERATED:canonical-resources -->
The manifest's canonical entries are physically organized by tier: `core/` = 109,
`advanced/` = 394 and `experimental/` = 5 catalog resources; `resources/i18n/` holds
translations outside that count. Inventory by kind: 316 skills · 26 rules · 21 commands · 82
agents · 43 references · 14 prompts · 5 profiles · 1 mcp = **508 entries** + 37 aliases.
`manifest.json` v`0.2.8` is the catalog with SHA snapshots (`catalog check` verifies drift;
byte-deterministic, no `generatedAt`); installation via `init`/`update`, opt-in versioning
per category. Required profile keys are `skills`/`rules`/`references`; `mcps` is optional
(per-profile MCP descriptor gating — `core` declares `mcp/scopegrain`, supplementing every
packet).
<!-- /GENERATED:canonical-resources -->

The advanced `rollback-release` command completes the `assess-release` →
`plan-recovery` cycle: it executes only an approved rollback plan, freezes
pre-state evidence, treats commit/push/deploy/publish/migration/notification/
deletion as distinct gates, and closes with explicit verification and
communication.

## 10. State and paths

| Key | Default | Contents |
|---|---|---|
| `state` | `.scopegrain/state/` | journal, sessions, workspace, verify-commands, record-ownership, init-session, `savepoint.json` (mutable tip verified against the journal), `cache/structure-index.json`, `cache/catalog-fingerprint.json` (verify-then-pin catalog fingerprint cache; per-resource re-hash still enforced at serve time) |
| `plans` | `.scopegrain/plans/` | plans + `specs/` |
| `tasks` | `.scopegrain/tasks/` | task records |
| `reports` | `.scopegrain/reports/` | reports + `reviews/` (fixed) |
| `research` | `.scopegrain/research/` | research records |
| `decisions` | `.scopegrain/decisions/` | `approvals/` |
| `memory` | `.scopegrain/memory/` | JSONL worklogs, `archive/`, `captures/`, goals |
| `reviews` | `.scopegrain/reviews/` | loose-document reviews workspace; formal review artifacts stay under `reports/reviews/` |
| `strategy` | `.scopegrain/strategy/` | strategy documents |
| `avance` | `.scopegrain/avance/` | progress documents |
| `specs` | `.scopegrain/specs/` | loose-document specs workspace; formal spec artifacts stay under `plans/specs/` |
| `wiki` | `.scopegrain/wiki/` | wiki documents |
| `references` | `.scopegrain/library/references/` | reference documents (`.scopegrain/references/` is the catalog component tree and cannot be declared) |
| `scratch` | `.scopegrain/workspace/` | ephemeral project work area with fixed `tmp/`, `logs/` and `scripts/` subdirectories; always gitignored and never backed up (cleanup convention in [lifecycle](lifecycle.md)) |
| config dir | `.scopegrain/` | config.json, instructions.md, agent-manual.md, discovery.json, catalog.json, installed resources, policy, context.md |

The six f2-folders keys and scratch are optional on read: a config
written before them loads with these defaults, without rewriting the file
or moving anything on disk. `init` asks for and persists all fourteen
explicitly.

## 11. Known debt and gaps (audit 2026-11-20, updated 2026-12-01)

1. **Discovery / Structural index**: actionable items resolved — `structure scan|status|show|refresh` implemented (2026-11-21..22); `context` stays strictly read-only reporting `refreshPolicy: "explicit"`. Out of core by design: real AST/symbols (delegated to host), Deno/Makefile/Docker/devcontainer and CI workflow contents.
2. ~~**Agentic research legacy**~~: resolved (2026-11-22) — `resources/core/commands/investigate.md` formalizes the 6-phase structured research workflow, all 5 legacy workflows in `provenance/legacy-inventory.json` map to portable canonical commands (`manifest.json` v`0.1.1`), and `examples/preset-yagni.json` provides the host-agnostic equivalent of legacy `ponytail` mode.
3. ~~**`diffInvestigation`**~~: resolved — exposed as `investigate --diff` (2026-11-21) and embedded in `doctor`'s fingerprint warning.
4. ~~**Doctor**~~: resolved (2026-11-22; inventory updated 2026-12-20) — in a healthy enrolled project, ~45 rows: 30 named families + 14 `paths.*` + conditional `journal-internals`, including `mcp-deps`, `viewer-build`, `user-artifacts`, `user-config`, `stale-locks`, `host-fragments`, `host-merge-targets` (machine-local merge targets: `.mcp.json`, `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`), `host-cli`, `domain-packages` and `docs-cli-drift`; `upgrade` also appears on snapshot divergence. The final local evidence reported 38 `ok` checks, 2 summarized warnings and 0 failures; it is not a reproducible guarantee outside that machine.
5. **Quantitative legacy guards**: partially resolved — `researchEscalation` enforced 2026-11-21 (3 `VERIFY→ACT` reworks without a `RESEARCH` visit block `→ACT`). Still open: iteration/duration budgets, WIP, and the "similar failures" half of escalation (requires hypotheses as a record field).
6. ~~**Tests**~~: resolved (2026-11-22) — added `bootstrappedMiniCtx`, `test:smoke` and `test:fast` (node `--test-concurrency=2`), migrated unit suites and `methodology-fixtures.mjs`, and added parameterized `assertOwnedStoreContract` with zero adversarial coverage removed.
7. **Init and global config**: resolved (2026-11-22) — global user config (`~/.config/scopegrain/config.json`, `config path|show|set`) for onboarding defaults only with strict workspace precedence; internal store layouts remain fixed by design.
8. ~~**Context rehydration & VantaDB L3**~~: resolved (2026-11-21..22) — `context` injects a bounded `memory_search` over the per-project `l1/sg-<projectHash>` namespace, `session resume` + MCP inject per-record `memory_context`, and `vantadb sync-persona` projects proved `preference`/`decision` captures into `l3/sg-persona-<projectHash>`.
9. ~~**Plan wave persistence & viewer**~~: resolved (2026-11-22) — `plan run --apply` persists atomic checkpoints under `<state>/plan-runs/<key>.json`, surfaced in `/api/plans/:key` and `PlansView`; `/api/sessions/:id` and `SessionsView` surface `resumeContext`.
10. **External product validation**: still open — the paired benchmark v1 has
    **30 scenarios (60 runs)** across three classes, with a pre-registered
    protocol in `docs/internal/pilots/validation-criteria.md` (falsifiable hypothesis,
    thresholds and analysis plan fixed before seeing data), but its real
    execution stays blocked with no results (missing API credential and
    unconfirmed CLI spend); the external pilot package exists under
    `docs/internal/pilots/`, but there are no external participants or field metrics.
    There is no evidence that Scopegrain improves outputs, productivity or
    outcomes.

## 12. Requirement traceability

Stable matrix of requirements (`R##` in [product contract](../internal/en/product-contract.md),
`MVP-##` in [mvp](mvp.md)) and capabilities (`CAP-##`). `scripts/check-requirements.mjs`
fails if a document cites an unknown ID, if a requirement is orphaned (no
EN/ES pair or no row) or if a capability declared `present` has no associated
test or verifier. IDs are stable: they are appended, never renumbered.

| ID | Requirement or capability | Status | Test or verifier |
| --- | --- | --- | --- |
| R01 | Modifications only inside Scopegrain | present | `tests/bootstrap.test.mjs` |
| R02 | Do not impose the VantaDB domain | present | `tests/core-boundary-eslint.test.mjs` |
| R03 | Discovery of any project | present | `tests/discovery.test.mjs` |
| R04 | Investigate before implementing | present | `tests/semantic-discovery.test.mjs` |
| R05 | Ask for artifact paths | present | `tests/config.test.mjs` |
| R06 | Confirm before configuring | present | `tests/bootstrap.test.mjs` |
| R07 | Do not destroy foreign configuration | present | `tests/config-edit.test.mjs` |
| R08 | Claude, Codex, OpenCode and Devin | present | `tests/host-activation.test.mjs` |
| R09 | Verifiable contracts and state | present | `tests/tasks.test.mjs` |
| R10 | Continuity and customization | present | `tests/discovery.test.mjs` |
| R11 | Do not execute code because it was discovered | present | `tests/semantic-discovery.test.mjs` |
| R12 | Honest standardization | present | `tests/policy-audit.test.mjs` |
| R13 | Preserve the source material | present | `tests/task-system-equivalence.test.mjs` |
| R14 | Manual verification except express authorization | present | `tests/verify-commands.test.mjs` |
| MVP-01 | Tasks | present | `tests/tasks.test.mjs` |
| MVP-02 | Plans | present | `tests/plans.test.mjs` |
| MVP-03 | Evidence and review | present | `tests/evidence.test.mjs` |
| MVP-04 | Context and continuity | present | `tests/sessions.test.mjs` |
| MVP-05 | Record and memory | present | `tests/captures.test.mjs` |
| MVP-06 | Catalog | present | `tests/catalog.test.mjs` |
| MVP-07 | Supported hosts | present | `tests/host-activation.test.mjs` |
| MVP-08 | MCP | present | `tests/mcp.test.mjs` |
| MVP-09 | Local viewer | present | `tests/api-viewer-contract.test.mjs`, `tests/viewer-build.test.mjs` |
| MVP-10 | Verifications | present | `tests/verify-commands.test.mjs`, `scripts/check-exceptions.mjs` |
| CAP-01 | CLI | present | `tests/cli.test.mjs` |
| CAP-02 | MCP server | present | `tests/mcp.test.mjs` |
| CAP-03 | Local API | present | `tests/api-server.test.mjs` |
| CAP-04 | Viewer | present | `tests/api-viewer-contract.test.mjs`, `tests/viewer-build.test.mjs` |
| CAP-05 | Journal | present | `tests/journal.test.mjs` |
| CAP-06 | Tasks, plans and sessions | present | `tests/tasks.test.mjs`, `tests/plans.test.mjs`, `tests/sessions.test.mjs` |
| CAP-07 | Owned records | present | `tests/owned-chain.test.mjs` |
| CAP-08 | Memory, goals and metrics | present | `tests/outcome-telemetry.test.mjs` |
| CAP-09 | Catalog, resources, hosts and hooks | present | `tests/catalog.test.mjs`, `tests/host-activation.test.mjs` |
| CAP-10 | Declarative distribution | present | `tests/workflow-runner.test.mjs`, `tests/ecc-bundle-packs.test.mjs` |
| CAP-11 | Bounded verification | present | `tests/verify-commands.test.mjs` |
| CAP-12 | Installation lifecycle | present | `tests/lifecycle.test.mjs` |
| CAP-13 | VantaDB integration | present | `tests/vantadb-runtime.test.mjs` |
| CAP-14 | State and methodology contract | present | `tests/methodology-gates.test.mjs` |
| CAP-15 | Structural guarantees | present | `tests/core-hardening.test.mjs` |
| CAP-16 | Documentation and drift | present | `tests/docs-cli-drift.test.mjs` |
