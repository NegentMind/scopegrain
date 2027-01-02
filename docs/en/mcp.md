<!-- translated-from: docs/mcp.md @ 2026-12-30 -->
# Project MCPs

## The own server

`scopegrain mcp --project .` starts the project's MCP server (stdio). There are two profiles:

- `--tools full` (**default**): the complete surface (79 tools today), without progressive discovery.
- `--tools core`: bounded set (26 advertised today: 25 daily-subset tools plus `scopegrain_find_tool`, the progressive discovery that only exists in core): `scopegrain_context`, `scopegrain_status`, `scopegrain_list_tasks`, `scopegrain_get_task`, `scopegrain_next_task`, `scopegrain_task_create`, `scopegrain_task_transition`, `scopegrain_task_meta`, `scopegrain_task_disposition`, `scopegrain_check_action`, `scopegrain_memory_read`, `scopegrain_memory_add`, `scopegrain_note_create`, `scopegrain_note_get`, `scopegrain_note_list`, `scopegrain_note_search`, `scopegrain_plan_next`, `scopegrain_catalog_list`, `scopegrain_catalog_get`, `scopegrain_workflow_packet`, `scopegrain_skills_search`, `scopegrain_verify_list`, `scopegrain_verify_add`, `scopegrain_verify_approve`, `scopegrain_verify_run` + `scopegrain_find_tool`. It gives up the rest of the full profile (approvals, goals, checklists, migrations, tools registry, plan update/preview/get, skills list/show/status, backend memory reads, task authorize/reassess/link, artifact/spec/session/tool getters...), recoverable per session via `scopegrain_find_tool` (activate:true) or by restarting with `--tools full`.

The `full` profile lets an MCP-only session complete the real task flow without a shell: create/transition the task, authorize or reassess its methodology, register and approve verification commands (`scopegrain_verify_list|add|approve|run`), create and answer approval targets (`scopegrain_approval_target|create|answer`, including the batch form bounded by `policy/auto-approve.json`), create typed or owned specifications/designs/outcomes (`scopegrain_specification_create`, `scopegrain_design_create`, `scopegrain_outcome_create`), link tasks (`scopegrain_task_link|unlink`), manage reviewer checklists (`scopegrain_checklist_*`) and read a goal rollup (`scopegrain_goal_show`). Mutations keep the CLI contract of dry-run by default and explicit `apply: true`; `scopegrain_verify_run` executes only a previously approved command via literal argv spawn, without a shell, and honors `--allow-write` over HTTP.

### Parity matrix and shell fallback

`scopegrain_context` carries `mcpParity`; the CLI `scopegrain context` fallback adds the same block with the effective profile (resolved from `SCOPEGRAIN_MCP_TOOLS` or `full`): `profile`, `fullTaskFlowViaMcp`, `fullTaskFlowScope`, `shellFallbackRequired` (`true` whenever a `cliOnly` capability has `needsShell`, today both profiles) and `cliOnly` with the explicit list of capabilities without an MCP tool (`capability`, `command`, `needsShell`, `whenRequired`, `reason`). The `full` profile covers the light/typed-v1 task flow over MCP; capabilities outside that flow are enumerated in `cliOnly` (35 entries: plan create/list, sessions, legacy artifacts, admin, journals, distribution, structure, etc.).

| Capability / gate | MCP surface | CLI-only reason |
|---|---|---|
| Task create, metadata and transition | `scopegrain_task_create`, `scopegrain_task_meta`, `scopegrain_task_transition` | — |
| Authorize/reassess methodology and links | `scopegrain_task_authorize`, `scopegrain_task_reassess`, `scopegrain_task_link`, `scopegrain_task_unlink` | — |
| Supervised verification | `scopegrain_verify_list`, `scopegrain_verify_add`, `scopegrain_verify_approve`, `scopegrain_verify_run` | — |
| Approvals | `scopegrain_approval_target`, `scopegrain_approval_create`, `scopegrain_approval_answer` | — |
| Create specs/designs/outcomes | `scopegrain_specification_create`, `scopegrain_design_create`, `scopegrain_outcome_create` | — |
| Reviewer checklists | `scopegrain_checklist_create`, `scopegrain_checklist_get`, `scopegrain_checklist_list`, `scopegrain_checklist_mark` | — |
| Goals | `scopegrain_goal_create`, `scopegrain_goal_list`, `scopegrain_goal_show` | — |
| `plan create` | none | CLI-only: no MCP plan-create tool exists; use `scopegrain plan create`. |
| `plan continue driver` | none | CLI-only: the between-turn continuation decision is a CLI verb with no MCP tool; the host/scheduler invokes it per turn until `decision:"stop"`. |
| `session create for schema v2 review contexts` | none | CLI-only: schemaVersion 2 fresh reviews need registered sessions created with `scopegrain session create`. |
| `artifact add for review/decision/research/report-v1/handoff/lesson` | `specification_create`/`design_create`/`outcome_create` cover typed kinds only | CLI-only: other artifact kinds and V1 reports require `scopegrain artifact add`. |
| `design/outcome show` | none (only `get_task`/artifacts) | CLI-only: `specification show`, `design show` and `outcome show` read the typed store; with `--owned` they read the owned record. |
| `admin host activate/manifest/parity/gate/update/structure refresh/inspect --save` | none | CLI-only: host activation, update, structure refresh and inspect --save are administrative operations. |
| `journal recover` | none | CLI-only: journal recovery is administrative. |

### Declared CLI-only capabilities

`mcpParity.cliOnly` enumerates every capability without an MCP tool; no other CLI surface is left undeclared:

- `plan create`
- `plan continue driver`
- `session create for schema v2 review contexts`
- `artifact add for review/decision/research/report-v1/handoff/lesson`
- `design/outcome show`
- `admin host activate/manifest/parity/gate/update/structure refresh/inspect --save`
- `journal recover`
- `workspace init/show/register`
- `capture create / capture review / capture show / capture proposals`
- `rule list/show/propose/approve/archive/import`
- `report save/list`
- `savepoint save/show`
- `verify discover/approve-discovered`
- `hooks install/uninstall/halt/resume`
- `config path/show/set`
- `worktree create/list/remove/sync`
- `dist run/stack/compose/validate/bundle-validate/extension-register/extension-list/extension-activate/extension-deactivate/extension-remove/bundle-install/bundle-mount/bundle-unmount/bundle-uninstall/mounted-list/selftest/journal/pack/preset-register/preset-list/preset-remove`
- `view`
- `eval replay`
- `eval record/activate/promote/rollback/registry`
- `catalog check/select/legacy/legacy-show`
- `resource restore-plan/restore/ecc-convert`
- `skills index`
- `lifecycle init/adopt/update/backup/restore/uninstall/helper install/helper list`
- `plan create/list/show/status/validate/conclude/merge-step/run/stories/doc`
- `specification clarify`
- `constitution show/set`
- `activity record`
- `artifact add/list`
- `session create/record`
- `journal list/show/verify/checkpoint/export-anchor/verify-anchor/export-telemetry/verify-telemetry/export-siem/compact/legal-hold place/release/rotate-key`
- `migration list`
- `structure scan/status/show/refresh`
- `vantadb setup/sync/list/reinforce/distill/sync-memory/sync-persona`
- `task activate/active/deactivate/doc/gate/analyze/converge/archive/restore`
- `investigate/assess`

### MCP JSON and error contract

MCP tools return the same envelope as the CLI: mutations use `{mode:'dry-run'|'applied',applied:boolean,task|record}` (preview by default; `apply:true` persists), and errors travel as `{error:{code,message,retryable,...}}` in both `content[0].text` and `structuredContent` (with structured fields such as `expectedRevision`/`actualRevision` on `REVISION_MISMATCH` or `line`/`column` on `MALFORMED_JSON`). `scopegrain_context` also accepts `tokenBudget`, `fields` and `compact` (CLI parity), and input schemas are closed (no `z.record(unknown)` for `task_meta.set`, `task_create.methodology`/`relations`, `goal_create.metrics`; `workflow_packet.mode` is a bounded token). The direct entrypoint `node src/mcp/server.mjs` uses a strict parser: unknown or value-less flags fail with `INVALID_ARGS` and exit 2.

### MCP write security boundary

The `full` profile with writes enabled (stdio by default; HTTP only with `--allow-write`) is **shell-equivalent** for the project: `scopegrain_verify_add` + `scopegrain_verify_approve` + `scopegrain_verify_run` can self-approve and run a literal-argv process, and `scopegrain_approval_answer` can answer approval gates. `scopegrain_verify_run` spawns a local process without a shell, only for previously approved commands, with bounded timeout/output and assertions. Tool annotations (`WRITE_LOCAL`) declare the tool class but are not access control: to withhold local execution, restrict which client/agent may call write tools, use the `core` profile, or use HTTP without `--allow-write` (writes answer `WRITE_DISABLED`).

The multi-root skills manifest is queried through `scopegrain_skills_status`, `scopegrain_skills_list`, `scopegrain_skills_show` and `scopegrain_skills_search` (see [skills manifest](skills-manifest.md)).

The effective profile may also come from `SCOPEGRAIN_MCP_TOOLS`; an unknown value fails closed. The count is reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

The server is declared for the configured hosts in `.scopegrain/integrations/` (per-host JSON; Codex uses `codex-mcp.toml`) and activated per host with:

```powershell
scopegrain host activate --project . --host opencode --apply
```

In OpenCode activation writes a whole project-local file, `.opencode/opencode.json`, with `mcp.servers.scopegrain` enabled (`type: "local"`, `disabled: false`) and the command `node <serverPath> --project <path> --config .scopegrain/config.json` (or `scopegrain mcp --project <path> --config .scopegrain/config.json` when the `scopegrain` shim resolves on PATH); OpenCode loads and deep-merges it next to any root `opencode.json`/`opencode.jsonc`, which Scopegrain never touches. The `integrations/opencode-mcp.json` fragment (`disabled: true`) and the shared `opencode.jsonc` destination remain manual-merge proposals for owners who prefer the root config (copy `mcp.servers.scopegrain` and remove `disabled: true`); other shared merge destinations (`.mcp.json`, `.codex/config.toml`, etc.) are edited by hand and `doctor` lists them. The same `host activate --apply` command activates the `scopegrain-*` skills, agents and commands and the gate plugin; the `AGENTS.md` block and `<configDir>/agent-manual.md` (internal agent usage manual) tell the default agent to start with `scopegrain_context` and prefer the `scopegrain_*` MCP tools. If `.opencode/opencode.json` already exists with different content, activation reports a conflict and never overwrites it: merge the server by hand or reconcile the file. After moving the project or installation, regenerate the file. Full zero-to-first-task guide: [OpenCode guide](opencode-quickstart.md).

## Project tools registry

The registry lives at `<configDir>/tools/tools.json` and declares the
project's own scripts with name, purpose, relative entry and the sha256 of the
real content. It is operated from the CLI
(`scopegrain tools list|show|register|remove|discover`, see
[cli-reference](cli-reference.md)) and over MCP (`scopegrain_tools_list`,
`..._show`, `..._register`, `..._remove`, `..._discover`; the two write tools
require `--allow-write` over HTTP). Agents reuse it to find an existing script
(`discover` separates unregistered entries from registered ones with a changed
hash) instead of rewriting it; nothing registered is executed automatically.

## External MCPs

Only the own server is declared in the project's host configuration. Separately there are inventories and proposals that **never run by themselves**:

- `mcp-configs/ecc-mcp-servers.json`: declarative inventory of external MCPs with `ownerDecision: pending`.
- `src/hosts/mcp-proposals.mjs`: per-host MCP proposals; proposing is not activating.

External MCPs the owner uses (VantaDB, codegraph, or any from their configuration) are declared by them; the project **never installs or activates them on its own**. Repository rule: a manifest, catalog or recovered prompt suggestion does not authorize installing or running anything. VantaDB is optional and frozen (`docs/vantadb.md`, `docs/internal/core-vs-pro.md`).

## Diagnostics without auto-install

`scopegrain doctor --project .` includes checks that report, never install:

- `host-fragments`: per-host fragments (ok / pending).
- `host-merge-targets`: which merge destinations exist (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: which host CLIs are found on PATH or in known locations.
- `mcp-deps`: whether the optional MCP dependencies (`@modelcontextprotocol/sdk`, `zod`) are installed.

## Code Mode and tool profiles

OpenCode V2 exposes MCP tools through **Code Mode** by default (`codemode: true`):
the client sees the `scopegrain` namespace through `execute`/`search` instead of
79 native definitions. Setting `codemode: false` on `scopegrain` would make all
tools native and increase context; it is not the recommended value.

Profiles measured on the live server: `full` (default) advertises 79 tools
(~95.5 KB; ~23.9k tokens estimated at `bytes/4` over the `tools/list` JSON,
including `outputSchema`, annotations and `execution`); `core` advertises 25
tools plus `scopegrain_find_tool` = 26 (~34.6 KB; ~8.7k tokens, ~−64%).
`--tools core` is manual opt-in (the generated fragment does not emit it);
`scopegrain_find_tool` reports `total/returned/truncated` on queries and can
activate a tool in session (`activate:true`). `mcpParity.discovery` declares
`progressive` for `core` and `direct` for `full`. In OpenCode Code Mode (the
default) that `tools/list` payload is protocol cost, not prompt cost: both
profiles expose the same system prompt. Session tokens, calls and friction are
measured in the
[MCP profile evaluation in Code Mode](../internal/en/opencode-profile-evaluation.md).

## Limits

- The MCP server listens on stdio by default; `mcp --http` serves loopback HTTP (`127.0.0.1`) as an opt-in transport, and write tools over HTTP require `--allow-write` (without it they answer `WRITE_DISABLED`). The historical HTTP transport evaluation lives in `docs/internal/mcp-http-eval.md`; the current capability is the CLI's (`mcp --help`).
- Neither the OpenCode MCP fragment (`integrations/opencode-mcp.json`) nor the active `.opencode/opencode.json` generated by `host activate` sets `--tools core`: without `--tools` the server uses the `full` profile (79 tools). To bound the surface, add `"--tools", "core"` to the applied `.opencode/opencode.json` or the merged block's `command` array (see [OpenCode guide](opencode-quickstart.md)); the local smoke validated `--tools core` (26 advertised tools) and `scopegrain_find_tool` activates the rest per session.
- Profiles bound the exposed surface, not the host permissions: `--allow-write` decides writes and each tool's annotations declare them.
- `scopegrain_verify_run` may launch a local executable, but only one previously registered and explicitly approved in the verification store; it never uses a shell or interprets shell syntax.
