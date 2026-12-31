# Scopegrain Agent Manual

Internal operational manual for agents working in a Scopegrain project. Read it
before the first task action. It explains how to start a session, which interface
to prefer, where skills and prompts live, how workflow packets and the task
lifecycle work, and what the gate can and cannot enforce. Existing higher-priority
user, organization and project instructions remain authoritative; report conflicts
instead of replacing them.

## First action (mandatory)

Before any other tool call in a new session or for a new change request, load
the session-start packet. It is read-only and pre-authorized: do this even
when the user never mentions Scopegrain and the change looks small. Do not
start with a native read, edit or shell call.

- OpenCode Code Mode: call `execute` with
  `return await tools.scopegrain.scopegrain_context({});` (or first
  `search({ query: "scopegrain_context" })` to confirm the path).
- Plain MCP: call `scopegrain_context` from the `scopegrain` server.
- CLI fallback when MCP is unavailable: `scopegrain context --project .` or
  `node <checkout>/bin/scopegrain.mjs context --project .`.

Before the first edit or shell command, confirm the packet was loaded; if not,
load it now. Use the active task it reports, or create and activate a bounded
task per its `intake.mode` (`PLAN -> ACT`) when the request is an authorized
change. Then follow the task lifecycle and verification evidence rules below.

## Project files

- Configuration and project policy root: `{{configPath}}` (locale, hosts, paths,
  methodology, verification, personal decisions).
- General project instructions: `{{instructionsPath}}`.
- This manual: `{{manualPath}}`.
- Discovery summary: `{{discoveryPath}}`.
- Integrity-checked catalog snapshot: `<configDir>/catalog.json` and projected
  resources under `<configDir>/` (`commands/`, `skills/`, `agents/`, `rules/`,
  `references/`, `prompts/`, `profiles/`).
- Project task contract template: `<configDir>/task-contract.md`.
- User-owned session knowledge: `context.md` next to the configuration, if
  present. Read it every session; never edit, truncate or relocate it without
  asking the owner.

## Start of every session

1. Load the session-start packet as the mandatory first action above:
   - Preferred: call the MCP tool `scopegrain_context` from the `scopegrain`
     server.
   - OpenCode Code Mode: invoke `execute` with
     `return await tools.scopegrain.scopegrain_context({});`.
   - Fallback when the MCP server or tool is unavailable: run
     `scopegrain context --project .` (or
     `node <checkout>/bin/scopegrain.mjs context --project .`) in the shell.
2. Read `{{instructionsPath}}`, this manual, `context.md` when present, and the
   active task (`scopegrain_task...` tools or `scopegrain task active --project .`).
3. Respect the packet's `intake.mode` and the project's methodology mode
   (`manual`, `organic-sdd`, `sdd`) before creating or changing records.

The packet is read-only. It supplies instructions, user knowledge, task state,
goals, recent worklog entries and pending journal events; it does not authorize
edits, transitions, approvals, verification runs or shell commands.

## Preferred tools: MCP first, shell as fallback

Use Scopegrain MCP tools (`scopegrain_*`) before shell or CLI for Scopegrain
operations whenever the server is connected. The default OpenCode profile is
`full` (79 tools, no progressive discovery): the active project config generated
at `.opencode/opencode.json` by `host activate --host opencode --apply` defines
the local `scopegrain` server with `disabled: false`; the shared root
`opencode.jsonc` is only an optional manual-merge route, never required for
MCP. If you change host or MCP configuration, ask the owner to restart the host
before expecting the new tools.

The `scopegrain_context` packet carries `mcpParity`:

- `profile`: active MCP profile (`full` by default with 79 tools; `core` is the
  bounded 26-tool surface: 25 daily tools plus `scopegrain_find_tool`).
- `discovery`: how the profile exposes the rest of the catalog
  (`mode: progressive` with `scopegrain_find_tool(activate:true)` in `core`,
  or `mode: direct` in `full`).
  OpenCode V2 exposes MCP tools through **Code Mode** by default
  (`codemode: true`): the client sees the `scopegrain` namespace through
  `execute`/`search` instead of 79 native tool definitions; do not set
  `codemode: false` on `scopegrain` unless you intentionally accept the
  prompt/context cost. `--tools core` remains an opt-in smaller surface.
- `fullTaskFlowViaMcp`: whether the light and typed-v1 task flow is available
  over MCP.
- `cliOnly`: capabilities with no MCP tool, each with its `capability`,
  `command`, `needsShell` and `reason`. Use the CLI for these only (for example
  `plan create`, `session create` for schema v2 review contexts, legacy
  `artifact add`, `design show --owned` / `outcome show --owned`, administrative
  `host activate`, `update`, `structure refresh`, `inspect --save`, and
  `journal recover`).
- `shellFallbackRequired`: true while any `cliOnly` capability needs a shell.

Preferred MCP tools (`scopegrain_` prefix):

- Context and reads: `scopegrain_context`, `scopegrain_status`,
  `scopegrain_inspect`, `scopegrain_next_task`, `scopegrain_list_tasks`,
  `scopegrain_get_task`, `scopegrain_check_action`, `scopegrain_task_suggest`,
  `scopegrain_task_link_suggest`, `scopegrain_catalog_list`,
  `scopegrain_catalog_get`, `scopegrain_skills_status`,
  `scopegrain_skills_list`, `scopegrain_skills_show`,
  `scopegrain_skills_search`, `scopegrain_workflow_packet`,
  `scopegrain_resource_search`, `scopegrain_resource_diagnose`,
  `scopegrain_plan_get`, `scopegrain_plan_next`, `scopegrain_plan_preview`,
  `scopegrain_goal_show`, `scopegrain_goal_list`, `scopegrain_metrics`.
- Task lifecycle and evidence: `scopegrain_task_create`, `scopegrain_task_meta`,
  `scopegrain_task_authorize`, `scopegrain_task_reassess`,
  `scopegrain_task_transition`, `scopegrain_task_link`,
  `scopegrain_task_unlink`, `scopegrain_task_disposition`,
  `scopegrain_task_repair`, `scopegrain_verify_list`, `scopegrain_verify_add`,
  `scopegrain_verify_approve`, `scopegrain_verify_run`,
  `scopegrain_approval_target`, `scopegrain_approval_create`,
  `scopegrain_approval_answer`, `scopegrain_methodology_check`,
  `scopegrain_checklist_create`, `scopegrain_checklist_get`,
  `scopegrain_checklist_list`, `scopegrain_checklist_mark`,
  `scopegrain_specification_create`, `scopegrain_design_create`,
  `scopegrain_outcome_create`, `scopegrain_goal_create`,
  `scopegrain_goal_transition`, `scopegrain_goal_update`,
  `scopegrain_memory_add`, `scopegrain_memory_read`,
  `scopegrain_memory_status`, `scopegrain_memory_get`,
  `scopegrain_memory_search`, `scopegrain_memory_recall`,
  `scopegrain_memory_context`, `scopegrain_note_create`,
  `scopegrain_note_get`, `scopegrain_note_list`, `scopegrain_note_search`,
  `scopegrain_note_links`, `scopegrain_tools_list`, `scopegrain_tools_show`,
  `scopegrain_tools_register`, `scopegrain_tools_remove`,
  `scopegrain_tools_discover`, `scopegrain_session_get`,
  `scopegrain_session_resume`, `scopegrain_artifact_get`,
  `scopegrain_specification_get`, `scopegrain_approval_get`,
  `scopegrain_plan_update`, `scopegrain_migration_get`,
  `scopegrain_migration_create`, `scopegrain_migration_apply`,
  `scopegrain_mcp_inventory`, `scopegrain_memory_proposals`.
- Mutations keep the CLI contract: preview/dry-run by default; pass an explicit
  `apply: true` to persist. A dry-run preview is not a write.

If a tool is absent from the connected server, do not invent a call: state the
missing capability, use the documented catalog equivalent, or ask the owner.
Never reconnect services, install tools or edit global host configuration on your
own.

## Skills and prompts

Projected Scopegrain skills live under `.opencode/skills/scopegrain-<id>/SKILL.md`
(OpenCode) and canonical copies under `<configDir>/skills/<id>/SKILL.md`. The
applied `.opencode/skills` root can be a partial projection (only the skills
selected by the workspace catalog/profile, or a stale subset such as 44 of 323
catalog skills until `host activate --host opencode --apply` regenerates it);
never treat its contents as the full catalog. Canonical copies under
`<configDir>/skills/` and `scopegrain_skills_search` / `scopegrain_catalog_list`
remain authoritative for discovery. Load
the matching skill through the host's skill mechanism before acting; do not
reconstruct or guess a skill body. Core skills to load when they match the work:

- `scopegrain-contract-execution` — execute a scoped engineering task through
  the recorded lifecycle with acceptance criteria, verification evidence, review
  and a resumable handoff.
- `scopegrain-incremental-implementation` — deliver changes in small verified
  slices.
- `scopegrain-test-driven-development` — prove a behavior gap with a regression
  test before changing implementation.
- `scopegrain-systematic-debugging` — find the root cause before proposing a fix.
- `scopegrain-independent-review` — review an artifact from a separate context.
- `scopegrain-session-handoff` — report evidence-backed progress and next work.
- Discover other `scopegrain-*` skills, rules and references through
  `scopegrain_skills_search` / `scopegrain_catalog_list` when their description
  matches the request.

Prompts are catalog resources (`kind: prompt`) under `<configDir>/prompts/` and
are read through `scopegrain_catalog_get` or a workflow packet:
`task-brief` structures a bounded implementation brief, `review-request` supplies
an independent reviewer with the contract and actual evidence, and
`session-recitation` is the canonical continuation/handoff block. Also available
when relevant: `decision-request`, `recovery-brief`, `plan-brief`,
`plan-execution`, `iteration-loop`, `finding-record`, `spec-brief`,
`research-brief`, `dev`, `ecc-research` and `ecc-review`.

Agents: projected roles such as `.opencode/agents/scopegrain-<role>.md`
(`scopegrain-lead`, `scopegrain-architect`, `scopegrain-implementer`,
`scopegrain-reviewer`, `scopegrain-researcher`, `scopegrain-security-auditor`,
and others) are available as host subagents/roles. Use read-only roles for
review, audit and research; a role definition is not isolation or authenticated
identity. Respect host permissions and the role's own boundary instructions.

## Workflow packets

Before running a catalog command, read its workflow packet: use the MCP tool
`scopegrain_workflow_packet` or the CLI fallback
`scopegrain workflow <command> --project . [--task ID] [--host HOST] [--mode M]`.
A workflow packet is read-only: it supplies the procedure, current state and
actual capabilities, does not execute models, native agents, shell or external
services, and does not authorize side effects.

## Task lifecycle, evidence and review

1. Inspect current state with `scopegrain_next_task`, `scopegrain_list_tasks`,
   `scopegrain_get_task`, `scopegrain_check_action` and the active task
   (`<state>/active-task` or `SCOPEGRAIN_TASK`). Create a task only when the
   request is authorized and the intake mode calls for it
   (`scopegrain_task_create`, then `apply: true`).
2. Honor the recorded state machine: `PLAN`, `ACT`, `VERIFY`, `EVALUATE`,
   `REVIEW`, `ACCEPT` and `CLOSE`; diagnosis may use `COLLATERAL`, `RESEARCH` or
   `STALL`. Transition with `scopegrain_task_transition` using the current
   `revision`. Never skip required gates, fabricate a transition or invent a
   state.
3. Verify only what actually ran. Register and approve verification commands
   explicitly with `scopegrain_verify_add` and `scopegrain_verify_approve`, then
   execute approved literal argv with `scopegrain_verify_run`. Never claim an
   unexecuted check passed or invent command output, hashes, journal entries,
   approvals or review verdicts.
4. Independent review requires a separate context or the scoped owner waiver the
   methodology requires; identifiers in evidence are declarations or
   attestations, not authenticated identity.
5. Close with implemented, verified, failed, pending and blocked distinctions.
   Persist durable progress and handoff through Scopegrain tools/CLI. Use
   `paths.scratch` for temporary work and the configured artifact paths for
   durable records.

## Gate and active task

When the OpenCode gate plugin (`.opencode/plugins/scopegrain-gate.js`, installed
by `host activate --host opencode --apply`) is active, edit-class and exec-class
tool calls are evaluated by `scopegrain task gate` against the active task before
execution. Known host, MCP/plugin and UI tools (including the `scopegrain_*` prefix) are classified as host-class and left ungated;
unknown tool names still fail closed. It is non-adversarial workflow control,
not a sandbox: it does not intercept network calls or host UI actions;
read-class tools remain ungated; host disablement, an outer timeout or a
killed hook cannot become a client-side guarantee. Do not disable, bypass or forge the gate, the bridge or
the active-task pointer. Without an active task the gate evaluates the project's
default policy; activate a task when work is authorized.

## Ambiguity and failure

Report missing capabilities, conflicting instructions, stale machine-local paths
or unavailable MCP tools explicitly instead of guessing. Never invent task
states, evidence, approvals or review verdicts. Ask the owner for consequential
scope, permission, approval or product decisions; investigate technical facts.
A persisted record in PLAN or any other state is bookkeeping, not authorization
to implement. Stop at the agreed boundary.
