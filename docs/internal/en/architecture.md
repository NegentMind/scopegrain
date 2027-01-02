<!-- translated-from: docs/internal/architecture.md @ 2026-12-31 -->
# Architecture

> English translation. The canonical Spanish document is
> [`../architecture.md`](../architecture.md); the Spanish text prevails if they diverge.

Scopegrain is an Apache-2.0 Node.js ESM package (Node >=22). The storage/control
core is synchronous, with no external dependencies and no sockets; it does
not spawn processes on its own initiative. The bounded exceptions are explicit:
`verify run` executes one previously approved command as a literal argv
(no shell; `src/core/verify-commands.mjs:1003`), the VantaDB integration spawns
the enrolled binary per operation (extracting it with `tar` during `setup`;
`src/integrations/vantadb-runtime.mjs:373,478`), the installed `post-commit`
hook runs `git` after each commit (`src/core/hooks.mjs:78-85`),
`plan merge-step` runs `git`
(`src/core/merge-step.mjs:52`, over `runGitTry` in `src/core/worktree.mjs:74`),
the task's approved verification commands as literal argv
(`src/core/merge-step.mjs:293`) and, only with `--pr` and `gh` available, `gh`
(`src/core/merge-step.mjs:326`, `src/core/merge-step.mjs:365`), `worktree
create|list|remove|sync` runs `git` (`src/core/worktree.mjs:74`) and the
journal ACL verification invokes `icacls` on win32
(`src/core/integrity/checkpoints.mjs:715`, calls at `:863` and `:918`) and
`whoami /user` (`:749`, calls at `:858` and `:909`).
Writes stay limited to the explicitly indicated project (other than
optional user onboarding defaults at `~/.config/scopegrain/config.json` via
`config set --apply`, which never override a workspace). The MCP
server is optional and loads its dependencies
(`@modelcontextprotocol/sdk`, `zod`) lazily at startup. The viewer's
local HTTP API is opt-in: pure `node:http`, bound exclusively to
loopback and read-only by default (every route is served over GET; the
only writes are four bounded opt-in PUTs: a catalog document with
`--allow-write`, safe project-config fields with `--allow-config-write`,
governed project data with `--allow-data-write` and global user-config
onboarding defaults with `--allow-global-config-write`, which never
touches a workspace); `viewer/` is a separate package with its own
toolchain.

## Modules

```text
bin/scopegrain.mjs        Binary entry point; delegates to src/cli.mjs
src/cli.mjs               Thin dispatcher: version/help, flag parsing/validation, exact routing, injectable IO, JSON output and exit codes; keeps the literal COMMANDS shim for docs-cli-drift
src/cli/surface.mjs       Canonical CLI spec table (verbs, flags, positional counts, usage and descriptions) consumed by the dispatcher
src/cli/args.mjs          Shared helpers for required flags, autodetected --project, bounded JSON inputs and decimal integers
src/cli/*.mjs             cohesive cmd* handler modules (init, task, lifecycle, artifact, capture, hosts, view, etc.); modules never import cli.mjs
src/core/errors.mjs       Errors {code, message} (TaskError)
src/core/fsx.mjs          Synchronous filesystem helpers
src/core/paths.mjs        Safe relative paths, containment, anti-symlink
src/core/config.mjs       config.json contract, answers and collisions
src/core/user-config.mjs  Optional global onboarding defaults (~/.config/scopegrain/config.json); strict workspace precedence
src/core/context.mjs      Binds explicit project root + loaded config
src/core/workspaces.mjs   Per-project identity, areas, internal scope authorization and mutable owned descriptor
src/core/journal/index.mjs Internal create/update journal with CAS under lock and bounded outbox (shim: journal.mjs)
src/core/journal/telemetry.mjs Read-only pilot exporter for aggregated/anonymized telemetry (re-exported through journal.mjs)
src/core/record-history.mjs Pure validators for update changes and create/update chain coherence
src/core/capture-data.mjs Pure capture note/ownership contracts
src/core/captures.mjs     Typed capture store with journal proof
src/core/capture-proposals.mjs Deterministic capture proposals from journal, init answers and lessons (memory-rules)
src/core/record-ownership-data.mjs Pure sidecar primitives (capture/spec/design/report rev0)
src/core/record-ownership.mjs Shared proof of committed two-event creation
src/core/owned-specifications.mjs Typed store of V2 specs with proven ownership
src/core/owned-designs.mjs Typed store of V2 designs with ownership and spec binding
src/core/owned-outcomes.mjs Typed store of V2 outcomes/reports with proven ownership
src/integrations/vantadb.mjs  Internal MCP projection of confirmed events
src/core/policy.mjs       Loads the installed runtime's canonical policies
src/core/tasks.mjs        Task documents, createTask, getTask, listTasks
src/core/catalog.mjs      Validated active catalog and resource projection
src/core/resource-recovery.mjs Search, diagnosis and hash-based restoration
src/core/workflows.mjs    Procedure/context packages, no LLM execution
src/core/plans/index.mjs  DAG plans, readiness from current tasks and mutable owned store (shim: plans.mjs)
src/core/artifacts.mjs    Immutable operational artifacts by UUID
src/core/migration-data.mjs Pure typed migration artifact contract, rendering and digests
src/core/migrations.mjs   Create-only migration creation, inspection and journaled apply
src/core/specification-data.mjs Specification/design shape and types
src/core/outcome-data.mjs  Linked outcome report shape
src/core/specifications.mjs Structured specifications and linked design
src/core/approvals.mjs    Content-bound approvals, CAS question/answer and mutable owned store
src/core/digests.mjs      Canonical JSON and static projections
src/core/methodology-data.mjs Pure classification and scenario references
src/core/formal-bindings.mjs Independent reads and relationship digests
src/core/outcomes.mjs     Outcome evidence + terminal-task telemetry derived from journal/history
src/core/eval-promotion.mjs Local content-addressed eval candidate registry, paired-seed promotion gates, rollback with evidence and verified audit (inert, no runtimes)
src/core/metrics.mjs      Pure aggregate over terminal outcomes (coverage, reworks, duration, tokens)
src/core/methodology.mjs  ACT/ACCEPT gates and shared effective actions
src/core/sessions.mjs     Registered operations, CAS, budget, resume and mutable owned store
src/core/versioning.mjs   Own ignore and external proposals by category
src/core/evidence.mjs     Verification/review validation (attestations)
src/core/transition.mjs   CAS transitions with per-task lock, checkAction and mutable owned store
src/core/bootstrap.mjs    Init plan, preflight, apply with rollback
src/core/doctor.mjs       Read-only health check
src/core/docs-cli-drift.mjs docs<->CLI drift: documented verbs, flags, counts, ES/EN parity and internal links vs the real surface
src/core/lifecycle.mjs    adopt/update/backup/restore/uninstall: create-only previews and applies
src/discovery/inspect.mjs Bounded manifest scan
src/discovery/semantic.mjs Bounded read-only semantic investigation
src/hosts/render.mjs      Per-host integration fragments
src/hosts/native.mjs      Versioned native proposals for seventeen hosts (generic = scaffold); OpenCode-only support + optional generic (ADR 0013), rest legacy
src/hosts/gate-proposal.mjs Edit+exec (where wired) hook-gate proposals/artifacts for Devin, OpenCode, Antigravity and Claude
src/hosts/activation.mjs  Opt-in create-only activation of project-local proposals
src/hosts/host-manifest.mjs Per-host manifest: sha256 + ownership (whole/partial/shared)
src/hosts/home.mjs        Per-host HOME roots: single table, global tokens and per-platform form (win32/POSIX)
src/hosts/host-text.mjs   Host text reads: strict UTF-8, leading BOM and CRLF without changing byte identity
src/core/managed-section.mjs SCOPEGRAIN:BEGIN/END sections in AGENTS.md/CLAUDE.md
src/core/host-cli.mjs     Host CLI detection by filesystem (no child_process)
src/core/mcp-inventory.mjs Self-describing MCP inventory derived from descriptors
src/core/operations.mjs   Shared operation descriptors (CLI/MCP parity)
src/core/active.mjs       Active-task pointer: SCOPEGRAIN_TASK env over state
src/core/activity.mjs     Retroactive activity registration: worklog, never unclosable tasks
src/core/worklog.mjs      Bounded JSONL logs (lessons/outcomes/progress/goals/activity) with rotation
src/telemetry/sessions.mjs Local session-consumption aggregate (declared/estimated/unavailable postures), no network
src/core/converge.mjs     Typed findings spec/plan/tasks vs code + verdict
src/core/checklists.mjs   Reviewer-owned CHK### checklists with CAS
src/core/analyze.mjs      Cross-artifact coverage and drift analysis
src/core/clarify.mjs      Dated create-only clarification sessions
src/core/constitution.mjs Constitution semver + bump rules + history
src/core/story-tasks.mjs  tasks.md render per user-story (T###, [P], USn phases)
src/core/placeholders.mjs {SCRIPT}/$ARGUMENTS/handoff tokens fail-closed in commands
src/core/hooks-policy.mjs Declarative policy/hooks.json loading (before|after phases per command)
src/core/jsonc.mjs        JSONC comment stripping + recursive deep merge
src/core/distribution.mjs file:// catalog stack, composition, bundles, extensions, presets, mounted layer
src/core/workflow-runner.mjs Declarative runner: whitelisted ops, atomic checkpoints, resume
src/core/identifiers.mjs  Unified id validator (slugs + Windows reserved names)
src/core/locks.mjs        Token-verified locks (acquire/release with {dev,ino})
src/core/helpers.mjs      Helper script install: JSON-stdio, bounded copy, tamper check
src/adapters/             Compatible entries towards src/hosts
src/mcp/server.mjs        MCP server (stdio by default, opt-in loopback HTTP): reads + bounded journaled mutations
src/api/server.mjs        Read-only-by-default local JSON API: single loopback; 4 routes admit opt-in PUT (--allow-write / --allow-config-write / --allow-data-write / --allow-global-config-write)
src/api/queries/index.mjs Query facade with hard caps for the local API (shim: queries.mjs)
src/core/config-edit.mjs  Governed config editing: closed catalog, CAS by digest, backup and atomic write
src/core/global-config-edit.mjs Governed global user-config editing (onboarding defaults): closed catalog, CAS, backup and atomic write without touching workspaces
viewer/                   Local viewer (Vite/React/TS/Tailwind/shadcn), separate package; opt-in config/data editors (the API keeps all four PUTs)
assets/                   Project SVG graphic resources
```

## Data flow

```text
CLI (--project) -> resolveProjectRoot -> inspectProject -> answers
  -> createConfig -> buildInitPlan -> preflightPlan -> applyPlan
CLI task/doctor/mcp -> resolveContext -> loadConfig -> operations
```

- Every project path comes from `--project` or from the loaded
  configuration; nothing is derived by ascending from the installation.
- Without `--config`, selection uses `.scopegrain/config.json`. An
  explicit missing or invalid selection does not fall back.
- A descriptor at `paths.state/workspace.json` identifies a single
  `projectRoot`, project, logical repository and areas. It is created
  only through explicit enrollment, independent of bootstrap and V1
  config. An internal binding keeps per-area grants and requires all
  IDs of a scope; it revalidates the root and the digest before
  authorizing or resolving the repository.
  Missing metadata produces `WORKSPACE_NOT_FOUND`; if it disappears or
  changes on revalidation, that binding is permanently invalidated with
  `WORKSPACE_STALE`; a new explicit binding is required.
- Areas are optional (owner decision 2026-12-31; ADR 0010): enrollment
  neither requires nor invents areas, `areas: []` is valid and a zero-area
  workspace binds an empty area scope (`areaIds: []`) that the journal accepts
  only for that scope. Declared areas remain logical scopes, not
  operating-system ACLs or a sandbox; stores that require explicit areas
  (captures, notes, owned) keep their non-empty contract. The workspace layer
  does not connect VantaDB nor implement synchronization or MCP authorization;
  it does not authenticate identities nor isolate actors with access to the
  same filesystem. Sharing evidence is an opt-in read-only export (ADR 0011,
  `docs/en/evidence-export.md`), not multi-user synchronization.
- The internal journal stores snapshots, intent and outbox before
  mutating sources; only a complete application allows the committed
  marker, both in creates (exclusive `wx`) and in CAS updates (two
  phases: temps fsynced next to the destination, `previousHash`
  re-check and rename). An uncertain result keeps the reservation
  active and blocks new writes until a future explicit
  reconciliation. A failure to clean the reservation after the marker
  also blocks writes, without repeating the operation. Outbox
  pagination is not a synchronization boundary.
- The internal seam `applyJournaledRecordCreation` is for trusted typed
  adapters: the kernel generates operationId/createdAt once, hands a
  frozen copy to the synchronous callback and validates the result like
  any other change. All proposed sources must be new creations; a noop
  is a conflict, never adoption. It is not a JSON API, CLI or activated
  capture.
- The mutable seam `applyJournaledRecordUpdate` is the strict twin:
  each change declares `previousHash` and the expected
  `sourceRevision`; the byte CAS is checked before the lock, under the
  lock before reserving sequences and once more after temp staging.
  Pre-images remain as content-addressed audit snapshots with no
  automatic restore; there are no mixed create/update operations.
  `record-history.mjs` provides the pure chain validators
  (`validateUpdateChange`, `resultingSourceRevision`,
  `validateRecordTransition`); the journal does not index per record
  and coherence is a read-model check.
- `createCaptureStore(ctx, options)` binds an authentic binding and a
  private copy of config; it only creates the capture form under
  `paths.memory` and the ownership one under `paths.state`, both in a
  single strict two-event journal operation. `get` requires canonical
  sidecar, authorized scope, a committed operation of exactly two
  events, snapshots matching the current bytes and current source equal
  to the snapshot; it does not adopt plausible files nor return history
  as current. A note is a contributed assertion, not authenticated
  identity, active truth or authorization. No listings, generic writer
  or automatic capture; the `capture create|show` CLI only applies this
  contract.
- The creation ownership proof is shared across typed stores:
  `record-ownership.mjs` requires canonical sidecar, authorized scope,
  a committed operation of exactly two create events, snapshots equal
  to the current bytes and current source equal to the snapshot;
  `record-ownership-data.mjs` closes the sidecar shape for `capture`,
  `spec`, `design` and `report`, all revision0. The static JSON Schema
  `schemas/record-ownership.schema.json` remains exclusive to capture:
  it does not validate spec, design or report sidecars.
- `createOwnedSpecificationStore(ctx, { areaIds })`,
  `createOwnedDesignStore(ctx, { areaIds })` and
  `createOwnedOutcomeStore(ctx, { areaIds })` are opt-in frozen stores
  with exactly `prepare`, `create` and `get`. Their closed inputs are
  `{ areaIds, specification }`, `{ areaIds, design }` and
  `{ areaIds, outcome }`. They copy config/grants and clone the nested
  DTO to flat JSON; they authorize the explicit all-of areas before
  preparing. The logical grant areas live in the sidecar/events, they
  are not derived from the paths declared in `spec.data.scope`.
- Each store uses its typed preparer inside the strict seam:
  `prepareSpecification`, `prepareDesign` or `prepareOutcomeEvidence`.
  Sources go to `<paths.plans>/specs/<uuid>.json`,
  `<paths.plans>/designs/<uuid>.json` or `<paths.reports>/<uuid>.json`;
  sidecars to `<paths.state>/record-ownership/<sourceKind>/<uuid>.json`.
  Two create/revision0 events, exact byte hash and complete receipts
  are preserved, even uncertain ones. `prepare` does not write nor
  reserve IDs: the preview ID is not reused when creating. `get`
  validates the proven snapshot bytes, it does not re-read the source
  through the legacy getter.
- The design requires a structured V2 spec whose digest matches, even
  if the parent has no ownership. `validateArtifactBindings` keeps that
  check both at preparation and in the owned getter, without re-reading
  the design via `getArtifact`. An outcome is prepared from the real
  formal task in REVIEW, its verification and healthy bindings; its
  digests are derived, never supplied by the caller. The report's owned
  getter proves present bytes and provenance, without re-reading the
  task or re-evaluating its current bindings. The methodology gates
  keep judging validity and eligibility for ACCEPT.
- Five opt-in mutable owned stores reuse both seams:
  `createOwnedTaskStore` (transition.mjs), `createOwnedApprovalStore`
  (approvals.mjs), `createOwnedSessionStore` (sessions.mjs),
  `createOwnedPlanStore` (plans.mjs) and `createOwnedWorkspaceStore`
  (workspaces.mjs). Each defines its mutable sidecar: task and
  approval carry a dense `chain` under `record-ownership/`; session
  and plan use per-domain chain heads; the workspace uses a pointer
  with lazy journal enrollment. `get` is fail-closed and re-proves
  the committed chain back to the create; there is no adoption,
  listings or `prepareAnswer`; domain gates run inside the kernel
  callback. `src/core/owned-flow.mjs` exposes the unified facade
  (`createOwnedFlowStores`, `createOwnedFlowForWorkspace`) and CLI/MCP
  wiring is explicit opt-in (`--owned` / `owned:true`): task
  create/show/transition, approval create/show/answer, session
  create/show/record/resume and workspace show/init in the CLI; the
  existing task/approval/session tools in MCP. Without the flag the legacy
  path stays default and never adopts records; with it an unenrolled
  workspace or out-of-grant area fails closed, and operations without an
  MCP tool (session create/record, workspace) remain CLI-only.
  Full contract in the
  [ownership guide](record-ownership.md#mutable-ownership-with-journal-history).
- A plan's governance (DAG, owner-decision, closeContract) lives in its
  JSON under `<paths.plans>/`. Applying a plan (`applyPlan`) also writes a
  membership mirror at `<paths.plans>/.members/<key>.json` (a subdirectory,
  invisible to listings). If the source plan disappears or is renamed,
  `planMembershipsForTask` fails closed with `PLAN_GOVERNANCE_MISSING` for
  the tasks the mirror lists; a task with a dangling `planKey` blocks the
  same way. The mirror is retired by hand, deliberately, when a plan is
  decommissioned (closing its members first). In the owned store, a
  confirmed update refreshes the mirror from the confirmed document — a
  member added later stays protected — and an uncertain create receipt
  (`ownershipConfirmed:false`) retires it: the mirror is bound to the
  confirmed state, so an `abandon-prepared` never strands an orphan mirror
  blocking its members (if recovery later finalizes the operation, the
  plan has no mirror until the next confirmed update). A failed retire or
  refresh is declared (`mirrorCleanupFailed`/`mirrorRefreshFailed` plus a
  journal warning) instead of being swallowed. Reads validate strictly:
  `members` non-empty and every `id` a UUID; a symlink/non-regular,
  malformed, or unlistable-`.members` mirror is
  `PLAN_GOVERNANCE_UNREADABLE`. Because
  `.scopegrain/` may be git-ignored, explicit backup or versioning of
  `<paths.plans>/` is recommended; plans written by hand or restored
  without a mirror do not get this protection.
- The `specification create|show --owned` CLI adapts the store without
  changing the default legacy mode or its help note. `design create`
  and `outcome create` accept optional `--owned`; the new `design show`
  and `outcome show` require it and fail with `INVALID_ARGS` before
  accessing the context if it is missing. `artifact show design UUID`
  and `artifact show report UUID` keep the structural read without
  asserting ownership. The local CLI uses grants for all enrolled
  areas, but each input still asks for its explicit all-of areas. No
  wrapper auto-detection, implicit enrollment/adoption, automatic
  producers or hooks; native activation only exists as an explicit
  command (`host activate`) and VantaDB's only through the explicit
  `vantadb setup` enrollment.
  Result, error and boundary contract in the
  [ownership guide](record-ownership.md#cli).
- `migration` artifacts are immutable V2 exceptions: they cover only
  `bind-formal-task` for a pristine standalone legacy V3 task without an
  owned-task sidecar. `migration create` derives the snapshot, digests and
  typed data from current state (never accepting them from the caller),
  requires authorized workspace scope, currently approved spec/design,
  canonical scenarios, scope coverage and a final SDD methodology; dry-run is
  byte-clean and create `--apply` takes a creation lock for a create-only
  write. Repeating a semantically and deterministically identical creation
  reuses the existing
  artifact as a no-op; divergent bytes are never repaired or overwritten.
  `migration apply` requires the artifact's own approved approval, revalidates
  state through the CAS path and emits exactly one `task-migration` journal
  event; it is neither a workflow edge nor a generic rebinding mechanism. The
  HTTP API and viewer expose migrations read-only.
- A local ack is an adapter declaration, not proof of remote execution.
  Before exposing the journal to untrusted tools, typed adapters and
  record ownership are needed. The lock is cooperative; it does not
  guarantee OS transactions or detect all manipulation of head or
  history without a separate full audit.
- Explicit recovery validates the operation and its scopes under the
  lock, keeps an immutable receipt and never adopts or modifies the
  sources. Only an existing marker allows finishing as committed;
  abandonment keeps an unconfirmed result. With no active reservation
  the listing does not detect missing historic indexes; an empty page
  does not prove synchronization.
- The VantaDB projection is an internal, injected bridge with no native
  process: it sends only confirmed historic events and snapshots
  verified by `memory_get`/`memory_put`, with immutable keys and
  readback. It allows reconciliation on explicit retry, without
  promising CAS or a single physical write. The local ack declares what
  the adapter verified, it does not authenticate the backend. Delivering
  current state requires ownership and later hash checks; there is no
  activation of writers, automatic capture, gateway or engine. A
  cooperative lease bounds the worker without holding the journal lock
  during remote calls; the timeout is a client contract, not a guarantee
  for arbitrary callbacks. The concrete client lives in
  `src/integrations/vantadb-runtime.mjs`: it downloads the sha256-verified
  official binary only inside `vantadb setup --apply`, spawns
  `vantadb-server --mcp` per operation with `VANTADB_STORAGE_PATH` over a
  machine-shared instance, and closes the process when done. See
  [vantadb.md](../../en/vantadb.md).
- `policy/workflow.json` defines states, edges, actions, constraints and base
  acceptance with machine-only fields (tokens; no prose or internal IDs).
  The operational narrative for those rules lives in ADRs 0004/0008/0009 and
  this document; `loadPolicy()` fails with `POLICY_INVALID` if prose returns.
  `policy/methodology.json` defines the methodology contract.
  The gates add controls; they do not create another state machine.
- Templates in `templates/` are rendered with placeholder substitution;
  after rendering, no `{{` may remain.
- Discovered commands are proposals (`approved:false`), never executed
  by the harness.
- `resources/manifest.json` indexes the canonical sources and their
  aliases. Canonical manifest resources physically live by tier under
  `resources/core/`, `resources/advanced/` and `resources/experimental/`;
  `resources/i18n/` holds translations outside the manifest count. The tier
  guides selective loading, not permissions. The generated catalog fixes the
  project snapshot and hashes; packages do not silently substitute their bytes
  for another installation's.
- Procedures are interpreted by the host. Scopegrain does not create
  LLM clients or execute subagents because a role definition exists.
  The only executions of the harness itself are the bounded, already
  approved ones of this architecture: `verify run` (approved argv), the
  enrolled VantaDB binary, `dist run` (declarative primitives of the
  harness itself, no models), `plan merge-step` and `worktree` over
  `git`/`gh`, and the journal's `icacls` probe (see the header). The
  route-2 external runner lives outside the core and consumes the
  external runner contract; it does not alter this boundary (see
  [product contract](product-contract.md)).
- The onboarding policy proposes all artifacts inside `.scopegrain/`;
  the eight versioning preferences do not authorize modifying the
  project's Git or publishing private data.

## Relevant decisions

- **Real containment:** lexical containment plus symlink/junction
  rejection at every existing ancestor; the chosen root must exist and
  be a real directory. `project.root` is fixed to `"."` to keep the
  config relocatable; the real root is always passed at runtime.
- **Writes:** only after full preflight, with exclusive `wx` flag. An
  identical destination is a no-op; a different one, a link or a
  directory blocks the whole plan before writing anything. Rollback
  removes only the files created by that operation; it does not delete
  directories.
- **Re-init:** if the config exists and matches the answers, and the
  discovery fingerprint has not changed, the complete config object and
  the original bytes of `config.json` and `discovery.json` are
  preserved (format, order, approved verification commands, original
  evidence); re-running is a no-op when the other generated contents
  also match. An old OpenCode V1/V2 snapshot can produce
  `PLAN_CONFLICT` with the V2 generator, without modifying the previous
  files. If `discovery.json` was deleted, it is re-proposed as a new
  file with the current serialization. If the fingerprint changed, the
  contents differ and preflight blocks with an explicit conflict
  (manual reconciliation).
- **Tasks:** per-file lock `<id>.json.lock` opened with `wx`; an
  existing lock is a conflict and is never recovered automatically.
  Atomic write via exclusive temp + rename; `finally` only cleans the
  own lock and temp.
- **Evidence:** verification and review are declared attestations valid only
  on the light/manual route; `ACT` invalidates them and a new verification
  invalidates the previous review. `schemaVersion: 2` binds every check to
  a committed journal `verify-run` event (matching command/cwd/result, no
  reuse) and fresh review binds both contexts to distinct registered
  sessions; both are revalidated on attach, ACCEPT and CLOSE. On the formal
  route (`specId` + `designId`) the ACCEPT/CLOSE gate and `methodology
  check --to ACCEPT` require `verification.schemaVersion: 2` with `verifyRun`
  bindings and refuse legacy verification with `INVALID_EVIDENCE`; the only
  safe backfill is a new `verify run` plus v2 evidence, never a synthesized
  binding. Machine evidence authenticates neither identity nor intent.
- **Derived task docs:** the task `.md` is an explicit snapshot of the JSON
  (front matter `generatedAt`, `sourceRevision`, `snapshotState`,
  `snapshotRevision`), never a second source of truth. It is regenerated
  best-effort on create/transition/meta when the file already exists, leaves
  stale snapshots detectable by `sourceRevision`, and doctor/context audit
  them without rewriting.
- **Sessions:** the writer emits `schemaVersion: 2` and the reader
  accepts 1 and 2; an append promotes a stored v1 record to v2.
  `tokenLimit` and the per-event `tokens` field
  (`{prompt, completion, total}`) are caller self-reported values, never
  observed by the harness: the declared measure is
  `self-reported-unverified` and the budget blocks the next append once
  the stored sum reaches the limit, or an event that would push it
  above.
- **Methodology:** the pure classifier does not import storage or
  gates. Getters validate the shape of historic records; gates resolve
  their current references without turning someone else's loss into a
  TypeError. Outcome preparation uses the real REVIEW, not
  caller-supplied hashes.
- **Local consistency:** the transition revalidates its candidate under
  lock and checks methodology before temp/rename. `checkAction` and
  packages use the same action evaluation, avoiding a parallel `edit`
  without a gate. This is not a serializable transaction across all
  files.
- **Bound configuration:** the context keeps the configuration loaded
  when resolving it or starting MCP; changes require a new resolution
  or restart. Policy copies in the project are references, not overrides
  of the installed runtime's policies; opt-in personalization lives in
  `config.personal` and `policy/personal.json` (closed-validated) and only
  adjusts the personal families and their declared limits, never the state
  machine or CAS/journal evidence.
- **Lifecycle:** adopt/update/backup/restore/uninstall re-run their
  preview inside the apply before mutating (create-only: nothing
  existing is overwritten or merged); uninstall deletes only files
  still byte-identical to the preview.
- **Discovery:** depth <=8, <=5000 entries (shipped policy; historical
  fallback 4/1000), manifests <=128 KiB from an allowlist; no link following; specific folders excluded (`.git`,
  `node_modules`, `vendor`, `.venv`, `venv`, `target`, `dist`, `build`,
  `coverage`, `legacy`, `.scopegrain`, `.scopegrain`, and every
  dot-prefixed name except `.github`).
- **Fingerprint:** sha256 over the sorted array of
  `JSON.stringify([path, size, content])` per admitted manifest, plus
  `JSON.stringify([path, 'lockfile'])` per recognized lockfile
  (presence only; its content is never read). It does not include date
  or absolute path; manifests skipped for size contribute `null` as
  content but keep path and size. Adding or removing a lockfile changes
  the fingerprint, because it changes the command proposals.

## Published schemas

`schemas/` is the machine-readable contract surface: each JSON Schema
(draft 2020-12) describes one closed shape the runtime produces, persists
or accepts. They are descriptive contracts, not validators: effective
validation always happens in the runtime validators, the code is
authoritative, and a schema that drifts is fixed to describe reality —
never the reverse. Limits JSON Schema cannot express (chronology,
cross-field coherence, CAS) are noted in each schema's `description`.

| Schema | Contract |
|---|---|
| `answers.schema.json` | Interactive init answers; byte-fingerprinted by init sessions |
| `capture.schema.json` | Selective capture note |
| `record-ownership.schema.json` | Ownership sidecar (capture only) |
| `specification-data.schema.json` | `data` of a structured V2 spec |
| `design-data.schema.json` | `data` of a V2 design bound to a spec |
| `migration-data.schema.json` | `data` of a V2 `bind-formal-task` migration |
| `outcome-data.schema.json` | `data` of a V2 report (outcome) |
| `workspace.schema.json` | Workspace identity descriptor (`paths.state/workspace.json`) |
| `journal-intent.schema.json` | Journal intent (homogeneous create/update events) |
| `journal-commit.schema.json` | Operation commit marker |
| `journal-recovery.schema.json` | Recovery receipt (`finalize-committed`/`abandon-prepared`) |
| `journal-checkpoint.schema.json` | Ed25519-signed head-chain checkpoint (`checkpoints.jsonl`) |
| `approval.schema.json` | Content-bound approval record with history |
| `organic-assessment.schema.json` | Methodology assessment persisted in V2 tasks |
| `bundle-provenance.schema.json` | Installed bundle provenance (`bundles/<id>/provenance.json`) |
| `mounted-catalog.schema.json` | Mounted catalog layer (`mounted-catalog.json`) |
| `profile.schema.json` | Resource selection profile |
| `resource-manifest.schema.json` | Canonical catalog `resources/manifest.json` |
| `hooks-policy.schema.json` | Declarative policy `policy/hooks.json` |
| `ecc-install-state-diagnosis.schema.json` | Read-only ECC install-state diagnosis projection |
| `agentshield-diagnostic.schema.json` | Read-only AgentShield diagnostic projection |
| `config.schema.json` | Project configuration `.scopegrain/config.json` |
| `workflow.schema.json` | Canonical policy `policy/workflow.json` |
| `task.schema.json` | Persisted task record `schemaVersion: 3` |
| `plan.schema.json` | Persisted plan record `schemaVersion: 3` |

Conformance is a real gate: `tests/schemas.test.mjs` persists or derives
records through the real APIs (workspace, create/update intents, commit,
both recovery receipts, pending/answered/revoked approvals, migration typed
data, normalized assessments, a generated config, `policy/workflow.json`,
a V3 task and a V3 plan) and requires each one to satisfy its schema with a bounded
draft-2020-12 subset checker - no ajv dependency. A shape change that
breaks the contract fails the test; a schema edited with keywords outside
the subset fails loudly, and this section's table is compared against
`schemas/` so it cannot drift.

The bounded evaluator lives in `src/core/schema-subset.mjs` (pure, no
dependencies or I/O) and `src/core/schema-contracts.mjs` exposes lazy loading
of `schemas/` for explicit consumers. No CLI/MCP/API startup imports those
modules: current boundaries (config, tasks, plans, evidence, API and MCP)
keep validating with their hand-written validators, which are the authority.
Schema validation at runtime is available only to untrusted boundaries that
import it explicitly; it is not a substitute for methodology gates and does
not promise full coverage. `task` and `plan` describe the written V3 shape
(legacy V1/V2 records are read by the runtime validators) and cross-field
rules or limits outside the subset are noted in each schema's `description`;
`tests/contracts-wave-schema-parity.test.mjs` compares schema and runtime
validator with valid and invalid fixtures.

## Structural limits

- Stack detection is based on manifests, not on `src/`; a stack without
  a recognized manifest remains unknown.
- `src/discovery/semantic.mjs` adds a bounded read-only semantic layer
  (fixed probes, manifest allowlist, signals with evidence and
  confidence, investigation records); still, the scan does not
  understand the project: real investigation remains the agent's job,
  required by the generated instructions.
- MCP proposals are machine-local fragments; they are not merged with
  the host's active configuration nor registered automatically.
  `src/hosts/activation.mjs` applies opt-in only full-file proposals
  with a destination inside the project (create-only, same bootstrap
  rules); merges into shared config and global (`~/`) paths are
  always manual. Activation consumes the workspace catalog: mounted
  resources (`<configDir>/bundles/<id>/`, sha256-verified on every
  load via `mounted-catalog.json`) materialize as native bridges
  through the same pipeline as snapshot resources — the mounted
  layer is an overlay, never altering the projected manifest nor
  triggering `upgradeAvailable` in `doctor`.
- A second overlay layer is the owner's local rules in
  `<configDir>/rules/local/*.md`: `kind=rule` entries un-pinned from
  the snapshot (`overlay: 'local'`), sha256 stamped at merge time —
  re-hashed at serve, so an edit between load and delivery fails
  closed. Lifecycle is governed by frontmatter `status` or, without
  one, the file's `> **Status:**` header (`Active | In review |
  Draft | Deprecated` map to `active | proposed | proposed |
  archived`). A local id colliding with a canonical or mounted
  entry — or shadowing an alias — is `CATALOG_DUPLICATE`, never
  silent shadowing. `doctor` reports the count as `rule-overlay`;
  the verified-cache fingerprint covers the files, so any edit
  invalidates the cache. The full rule format contract lives in
  `resources/core/references/rules-format.md`.
- A third overlay layer is local resource overrides under
  `<configDir>/overrides/`: the tree mirrors the resource's projected
  destination path (`prompts/task-brief.md`, `references/architecture.md`,
  ...) for non-rule resources. A matching file replaces the bytes served
  by `getResource` for that entry (and therefore for workflow packets,
  `catalog show`, MCP `catalog_get` and the API viewer) without touching
  the pinned snapshot or mutating the manifest entry: `doctor` still
  compares the original manifest for `upgradeAvailable` and reports the
  count under `workspace-catalog`. Native host bridges point at the
  override path when one exists. The served entry exposes `overridePath`,
  `overriddenFrom`, its own `sha256` and `overlay: 'override'`; override
  bytes are re-hashed at serve time (a later edit fails closed as
  `RESOURCE_INTEGRITY_MISMATCH`). Rule overrides are ignored with a
  warning because owner rules use `rules/local/`. An override with no
  target resource only emits a warning and never breaks the load;
  symlinks, depth > 8 and more than 512 files fail closed.
  `verifyFingerprint` includes the overrides tree, so any change
  invalidates the verified cache.
- Distribution mutations (extension/preset registries,
  `mounted-catalog.json`, bundle install/uninstall) leave a trail in
  `<configDir>/dist-journal.jsonl` under `dist.lock`: each entry carries
  chained `previousSha256`/`newSha256` (byte-level CAS) and a monotonic
  `revision`. When the project has an enrolled workspace, the registry
  write is also routed through the shared journal kernel
  (`journaled: true`, events to the outbox); without enrollment the
  write stays local and the dist journal is the only trail
  (`journaled: false`).
- The local API (`src/api/`) is a read-only convenience with no auth
  beyond the loopback bind: it is not a production host and the port
  must not be exposed.
- The native projection uses permission formats documented per host and does
  not install them on its own initiative. Devin, OpenCode and Antigravity
  have installable hook-gate artifacts only through explicit consent
  (`host activate --gate-only --apply` or `init --install-hooks --apply`). Once installed
  they evaluate edit-class tools and —where wired (OpenCode; Claude as an
  experimental manual proposal)— exec-class tools through `task gate`
  before execution; Devin and Antigravity wire edit only. They are
  non-adversarial workflow control, not a sandbox. Read-class tools are
  ungated by design and network, MCP or host UI actions are not
  intercepted; host disablement or timeout exhaustion is not a client-side
  guarantee.
- Outside that explicit edit/exec channel, state is controlled only for
  operations that go through Scopegrain; other native tools are not
  intercepted.
- Containment checks reject links at validation points, but do not
  constitute operating-system isolation against hostile concurrent
  substitution of filesystem ancestors.
- Digests bind records/payloads, not the worktree or the bytes of a
  cited file. Identities, risk and results are declarations.
  See [Organic and SDD](methodology.md) for the contracts and limits.
- Journaled updates declare `previousHash` and `sourceRevision` as
  CAS provenance: the kernel rechecks bytes under lock but does not
  verify the revision against previous operations (there is no
  per-record index). Writers outside the journal can interleave and
  the owned proof fails closed on drift, without preventing or
  reverting it.
- Remote catalogs: permanent non-goal. All distribution machinery
  (`distribution.mjs`: stack, bundles, extensions, presets, mounted
  layer) operates on `file://` URIs only; http(s) URIs validate their
  shape but `loadCatalogStack`/`installBundle` refuse them with
  `REMOTE_CATALOG_UNSUPPORTED`. There is no download layer, no trust
  anchors and no inert "future remote" metadata: the decision closes
  the boundary rather than deferring it. A remote resource is brought
  in by downloading it manually and referencing it via `file://`
  with its pinned sha256.
- Declared TOCTOU limits: `lstat`/`readFileLimited` checks and
  `temp+rename` writes are separated by a window in which a
  concurrent process with directory access can substitute the
  destination. The design shrinks the window (apply-time re-preflight,
  exclusive `wx` create) but does not eliminate it: the guarantee is
  detection (conflict/drift), not mutual exclusion with actors outside
  the lock. On Windows, path identity comparison follows the
  filesystem's case-insensitive semantics; an attacker able to alternate
  the case of a component inside the window stays outside the model.
- Verified catalog reuse: `loadWorkspaceCatalog` re-runs the full
  sha256 pass only when a fingerprint changes (manifest and
  mounted-catalog hashes plus size+mtimeMs tuples for every covered
  entry). A size- and mtime-preserving edit escapes only eager
  detection; `getResource` re-hashes served bytes, so delivery still
  fails closed. Same limit family as the TOCTOU window, made
  explicit.
- Artifact persistence model: flow-forward. Formal artifacts (specs,
  designs, outcomes, checklists, clarifications, convergence records)
  are immutable once created: a new iteration produces a new chained
  record (or a new create-only file), never an in-place rewrite of
  history. Deliberately mutable state stays confined to explicit
  pointers (`active-task`, journal `head`) and derived indexes,
  always under CAS.

## File-store scale, translations and operational limits

Translation: [Español](../architecture.md). Generated error codes:
[error-codes](../../en/error-codes.md).

### File-store scale envelope (do not migrate yet)

Operational state (tasks, journal, worklog, structure, catalog) lives in
JSON/JSONL/Markdown files: readable, diffable and agent-repairable, with a
per-record lock. Envelope observed in this repo (2026-12-31): ~905 task
records under `.scopegrain/tasks`, 139 journal operations, a structure index
with ~1989 files / ~49 MB / ~555k lines and a ~9.4k-token context packet with
declared list truncation (ready 25 / blocked 20, with `readyTotal`/
`blockedTotal` and `readyTruncated`/`blockedTruncated`). Declared envelope
without migration: on the order of up to ~5,000 task records and ~5,000
journal operations, thousands of indexed files and packets within the
configured budget.

Read-only signals for reevaluation: `listTasks`/journal counts per
directory, `task list`/`context` latency, packet size and `tokenEstimate`,
truncation flags and capacity warnings, structure index size. Reevaluation
criterion: if p95 list/context latency exceeds ~1 s on the reference machine,
if the context packet repeatedly truncates lists despite `--token-budget`/
`--fields`, or if records exceed ~5,000, evaluate a derived cache or index
invalidated by fingerprint; zero-dependency alternative: `node:sqlite`
(available in Node >=22) only if evidence justifies it. Files remain the
source of truth; the store is not migrated now.

### Per-process signature caches (performance)

- **Catalog content:** `src/core/catalog.mjs` memoizes installation
  document content per process keyed by `abs` and the
  `size:mtimeMs:ctimeMs:maxDocumentBytes` signature (LRU 1024). Snapshot
  resource delivery never reuses bytes: `getResource` re-reads and
  re-hashes on every call and fails closed on an edit incompatible with the
  pinned hash. Multi-resource operations (`loadCatalog`, `catalogFiles`,
  `resolveEccSelection`, `renderNativeAdapters`, doctor's `generated`
  comparison) share one `verifiedDirs` set per operation (P-02b): directory
  prefixes are validated once while the leaf is always re-checked. The
  cache is a performance layer, not authority: any stat change invalidates
  the entry and snapshot catalogs stay covered by the verified fingerprint.
- **Skills:** `src/core/skills-manifest.mjs` derives a root signature
  (`rootSignature`) from validated roots, descriptors, limits, each root's
  state and every `SKILL.md` `size:mtimeMs:ctimeMs`. The persisted index
  stores that signature; read-only queries reuse the manifest only when the
  signature and the recomputed fingerprint match, backed by a bounded
  in-process cache (8 manifests). Trees with symlinks or unreadable entries
  disable the signature and run the live scan; queries never write the
  index.
- **Doctor:** reuses one validated installation catalog, uses the persisted
  structure index (`structureIndexFor`) for `inspectProject` and shares
  `verifiedDirs` across the generated-files comparison; reproducible
  measurements live in [verification](verification.md).

### i18n translation provenance (anchors and stale detection)

Every translation under `resources/i18n/es` is anchored in
`src/i18n/anchors/es.json` (outside the locale tree so it is never counted as
a translation) to the `sourcePath` and `sourceSha256` of the canonical EN
resource it mirrored when translated. `src/core/i18n-anchors.mjs` exposes
`checkI18nAnchors` (stale/unanchored/orphan lists), `resolveI18nTranslation`
(fallback policy: a stale or unanchored translation returns the canonical EN
resource with a warning, never stale text silently) and `buildI18nAnchors`
(workflow: update the translation, regenerate the anchor from the current
canonical hash and review the diff). The canonical text stays English and
installed resource resolution is unchanged: stale detection is an audit gate,
not a mass retranslation. Translation: [Español](../architecture.md).

La frontera del core se impone además por lint (`no-restricted-imports` en `eslint.config.mjs` sobre `src/core/**`, con allowlists explícitas) y el test `tests/core-boundary-eslint.test.mjs`.

### Type checking (checkJs)

`npm run typecheck:core` runs `tsc -p tsconfig.core.json` over **all**
`src/**/*.mjs` with `allowJs` + `checkJs` (no migration to TypeScript) and
then the progressive gate `scripts/typecheck-strict-gate.mjs`. The base
project keeps the safe strict-family flags enabled globally
(`strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`,
`alwaysStrict`, `noImplicitReturns`, `noFallthroughCasesInSwitch`); `strict`,
`noImplicitAny`, `strictNullChecks` and `useUnknownInCatchVariables` remain
disabled globally because legacy JS code does not satisfy them yet.

The strict phase starts with the critical modules (journal, integrity, locks,
transition, tasks, evidence) in `tsconfig.core-strict.json` (`strict: true` +
`noImplicitAny` + `strictNullChecks` + `strictPropertyInitialization` +
`useUnknownInCatchVariables`). TypeScript has no per-file `strict` switch, so
the strict project loads the dependency graph and
`scripts/typecheck-strict-gate.mjs` filters diagnostics to the scoped files.
Current strict debt is explicitly inventoried per file and TS error code in
`scripts/typecheck-strict-baseline.json`; the gate fails when a new critical
file is missing from the baseline or any count increases, and only lets counts
go down (regenerate with `--update` after reducing debt or intentionally
adding a critical module). `npm run typecheck:strict` runs this gate alone.
`tests/typecheck-coverage.test.mjs` pins that `tsconfig.core.json` covers every
`.mjs` under `src` with no exclusions, that the strict scope includes the
critical modules and that the baseline covers the whole scope. Type errors are
fixed with real JSDoc/types, without mass `@ts-ignore` or broad `any`.