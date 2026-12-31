<!-- translated-from: docs/opencode-quickstart.md @ 2026-12-30 -->
# OpenCode extension: from zero to first task

Practical guide for a new operator using **OpenCode V2** as host. Goal: install
Scopegrain, initialize the project, connect the MCP server and reach a first
closed task. Only facts verified in this repository are claimed; commands are
run manually.

OpenCode V2 is the primary supported host (tier `supported`). The recorded
live validation is from 2026-12-29 against `opencode v2.6.7` in a real project
(VantaDB): merged configuration, resolved `scopegrain-*` agents, connected
`scopegrain` MCP and a live `scopegrain_status` call with the
`scopegrain-reviewer` agent. The earlier pilot ran with `opencode v2.3.2` on
2026-11-23. The 2026-12-31 local smoke with `opencode v2.7.0` (no network or
model, `node scripts/opencode-smoke.mjs --project .`) validated the
`.opencode/opencode.json` + `opencode.jsonc` merge, the 7 read-only agents
with the 30 `readOnlyMcpDeny` actions as `deny`, the connected `scopegrain`
MCP and `scopegrain_find_tool` with `notifications/tools/list_changed`. On
2026-12-31 a live check with `opencode v2.7.0` and a free model in disposable
fixtures (Windows) was also recorded: real `permission.evaluate` with
`event.effect` mutation, `tool.execute.before`, `session.hook("context")`
with mutable `system`, effective denial of the 30 mutating MCP tools in the
read-only agent with the prefixed `scopegrain_scopegrain_*` rules, and that a
`setup()` that throws leaves the plugin unloaded without blocking the
session; see
[docs/internal/en/opencode-host-harden-validation.md](../internal/en/opencode-host-harden-validation.md).
`v2.6.7` hooks and off-Windows remain pending.

## 1. Install the CLI

Requirement: Node.js 22 or later. The MCP server needs the dependencies
declared in `package.json` (`npm install` in the origin).

From npm (published release `0.2.1`):

```powershell
npm install -g @negent-mind/scopegrain@0.2.1
scopegrain --version
```

```bash
npm install -g @negent-mind/scopegrain@0.2.1
scopegrain --version
```

From a local clone (ORIGIN directory, never the destination project):

```powershell
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version   # expected: 0.2.1
```

Without `npm link`, use `node .\bin\scopegrain.mjs` (Windows) or
`node ./bin/scopegrain.mjs` (bash) instead of `scopegrain`.

## 2. Initialize the project with the OpenCode host

In the DESTINATION directory (your project):

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
```

```bash
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
```

If the project is not greenfield or you want the interactive wizard, use
`--answers answers.json` (see [onboarding](onboarding.md)). Check that
`.scopegrain/config.json` includes `"opencode"` in `hosts` and that the
fragment `.scopegrain/integrations/opencode-mcp.json` exists.

`--install-hooks` is explicit consent only for the gate artifacts
(`.opencode/plugins/scopegrain-gate.js` and its bridge); without it, `init`
only projects proposals. The `opencode-gate` doctor check exposes the state:
`installed: true` when plugin and bridge exist, `partial` (non-blocking
warning) when one is missing, or an informational `not-installed`
(`ok: true`) with `scopegrain host activate --project . --host opencode
--gate-only --apply` to install it later; `scopegrain context` mirrors it at
`hostGates.opencode`. Doctor and context only report: they never install or
repair the gate.

## 3. Activate the local projections and the MCP

```powershell
scopegrain host activate --project . --host opencode
scopegrain host activate --project . --host opencode --apply
```

Without `--apply` it is a preview. With `--apply` the project-local roots are
created (only if absent and new or identical):
`.opencode/skills/scopegrain-*/SKILL.md`, `.opencode/agents/*.md`,
`.opencode/commands/*.md`, the gate plugin (`.opencode/plugins/`) and the
project-local `.opencode/opencode.json` file with `mcp.servers.scopegrain`
active (`type: "local"`, `disabled: false`). Divergent existing files are
`conflict` and are never overwritten: if `.opencode/opencode.json` already
exists with different content, merge the server by hand or reconcile the
file.

OpenCode loads and deep-merges `.opencode/opencode.json` with the root
`opencode.json` or `opencode.jsonc`. Scopegrain never touches those root
files; the `.scopegrain/integrations/opencode-mcp.json` fragment
(`disabled: true`) remains only a manual-merge proposal for owners who prefer
the root config.

For a curated projection (without regenerating hundreds of entries), bound
activation with `--entry`: for example `scopegrain host activate --project .
--host opencode --entry workflow-status --entry "agent/*"` creates only the
selected entries and lists the rest in `omitted`. An `.opencode` root can be a
partial subset; `doctor` (`opencode-readonly-agents`, `opencode-gate`) and
`context.hostGates.opencode` report freshness and gate state for what is
actually applied.

## 4. Recommended tools profile (`core`)

Without `--tools`, the server uses the `full` profile: 79 tools, including
every write tool and backend memory read. For a smaller daily surface, add
`--tools core` to the `command` array in `.opencode/opencode.json` (or in
the merged root block):

```json
"command": [
  "node",
  "C:\\path\\to\\scopegrain\\src\\mcp\\server.mjs",
  "--tools", "core",
  "--project",
  "C:\\path\\to\\my-project",
  "--config", ".scopegrain/config.json"
]
```

With `core`, 26 tools are advertised: the daily subset (context, status,
task lifecycle and create/meta/transitions, memory read/add, notes, plan
next, catalog list/get, workflow packet, skills search, verify
list/add/approve/run) plus `scopegrain_find_tool`, the progressive discovery
tool that activates any non-core tool per session. You lose from the initial
listing the rest of the full profile (approvals, goals, checklists,
migrations, tools registry, plan update/preview/get, skills list/show/status,
backend memory reads, task authorize/reassess/link, artifact/spec/session/tool
getters...). The `.opencode/opencode.json` generated by
`host activate`/`init` does not emit `--tools core` yet; the addition is
manual after activation.

2026-12-31 measurement in OpenCode Code Mode: `full` and `core` expose the
same system prompt (the `tools/list` payload does not reach the model), so
`core` saves no session tokens and adds discovery steps
(`scopegrain_find_tool`) for tools outside the daily subset. The measured
recommendation is to keep `full` as the default profile and use `core` only
as a narrowed-surface opt-in; details in the
[MCP profile evaluation in Code Mode](../internal/en/opencode-profile-evaluation.md).

### Relocation

The server paths are absolute. If you move the project or the installation,
regenerate with `host activate --host opencode --apply`; if the previous
`.opencode/opencode.json` diverged, reconcile it by hand (activation reports
a conflict and never overwrites it).

## 5. Restart OpenCode and verify

Restart OpenCode (or reload the session) so it reads the configuration.
Configuration is resolved at startup; there is no watcher.

```powershell
scopegrain doctor --project .
scopegrain task list --project .
opencode debug config
opencode debug agents
opencode mcp list
node scripts/opencode-smoke.mjs --project .
```

Expected checks:

- `doctor` ends with `"status": "ready"` and `"failures": 0` on a clean
  destination. After operating, it may drop to `needs-attention` with
  `failures: 0` due to legacy warnings; that is non-blocking.
- The `mcp-deps` check says `@modelcontextprotocol/sdk` and `zod` are
  installed.
- `opencode debug config` lists the project sources (`.opencode` and, when
  present, root `opencode.jsonc`/`opencode.json`) and the merged
  configuration's `mcp.servers` includes `scopegrain` (`disabled: false`);
  with an additional root `opencode.jsonc` both servers merge.
- `opencode debug agents` resolves the `scopegrain-*` agents: the 7 read-only
  roles carry `mode: subagent` and the 30 `readOnlyMcpDeny` actions plus
  `edit`/`shell`/`subagent` as `deny`. The `opencode-readonly-agents` doctor
  check counts the same without running the host.
- `opencode mcp list` shows `✓ scopegrain connected` (local stdio, no
  network).
- `node scripts/opencode-smoke.mjs --project .` prints JSON with `ok: true`
  (merged config, connected MCP, read-only agents, `scopegrain_find_tool`
  with `notifications/tools/list_changed`) without network or model; live
  hook firing and live denial were recorded separately with a free model in
  [docs/internal/en/opencode-host-harden-validation.md](../internal/en/opencode-host-harden-validation.md).
- Inside OpenCode, the `scopegrain` MCP server shows as connected and the
  `scopegrain_*` tools are available (you can ask a session of the
  `scopegrain-reviewer` agent to invoke `scopegrain_status`).

## 6. Load the session packet

```powershell
scopegrain context --project .
```

`context` is read-only and delivers the session-start packet (instructions,
ready tasks, open goals and recent progress). In OpenCode, the generated
instructions in `AGENTS.md` invoke this command at session start.
`workspace init --apply` is optional for the light flow and required before
owned records, savepoints or journal:

```powershell
scopegrain workspace init --project . --apply
```

## 6.1 Automatic adoption without mentioning Scopegrain

OpenCode automatically loads the project-root `AGENTS.md` (plus
`~/.config/opencode/AGENTS.md`) into every session; verified on 2026-12-31
against `opencode v2.7.0` in the session instruction state
(`core/instructions`). `.opencode/AGENTS.md` is not loaded at session start:
do not rely on it.

The generated `AGENTS.md` opens with `First action (mandatory)` and requires
loading `scopegrain_context` before any other tool, without waiting for the
user to mention Scopegrain. In OpenCode V2 Code Mode the concrete call is
`execute` with `return await tools.scopegrain.scopegrain_context({});`
(or `search({ query: "scopegrain_context" })` first); the CLI fallback is
`scopegrain context --project .`. The agent then uses the active task from the
packet and, when required, creates or activates a task before editing.

This is a text instruction, not a sandbox: the gate does not force it. The
generated `.opencode/opencode.json` declares only the MCP server and does not
write `agent.build.prompt` or `instructions`, so it does not overwrite owner
configuration; if stronger system-level reinforcement is needed, add it by
hand in the root configuration. The diagnosis and limits are in
[docs/internal/en/opencode-adoption-diagnosis.md](../internal/en/opencode-adoption-diagnosis.md).

The project-local plugin `.opencode/plugins/scopegrain-gate.js` (the single
plugin, installed by `host activate --apply` or `init --install-hooks
--apply`) also registers `ctx.session.hook("context")` best-effort: on every
model request it appends a compact instruction with the same Code Mode
`scopegrain_context` call to the system prompt (`event.system.push({ type:
"text", text })`), idempotent by the `[SCOPEGRAIN_BOOTSTRAP_V1]` marker.
There is no `session.start` hook in OpenCode v2.7; if `session.hook` is
absent it falls back to the in-memory `agent.transform` on primary agents.
Set `SCOPEGRAIN_BOOTSTRAP=off` to disable it. It remains guidance, not
enforcement, and never modifies owner configuration files. In a local
`opencode run` probe (free model, 1 session, prompt that never mentioned
Scopegrain) the first tool was `execute` with
`tools.scopegrain.scopegrain_context`.

### Compact skills/prompts discovery (`SCOPEGRAIN_SKILLS_INDEX`)

`.opencode/skills` can be a curated subset of the catalog (the projected
entries vs 316 catalog skills). The same plugin can inject, only
with opt-in `SCOPEGRAIN_SKILLS_INDEX=1`, a compact ids-only index (no
descriptions) with the core skills, prompts, taxonomy and the real search
surfaces (`scopegrain_resource_search`, `scopegrain_catalog_get`,
`scopegrain_skills_search`; CLI fallback `scopegrain resource search skill
--project . --query <topic>`). The index is computed when the plugin is
rendered from the workspace catalog (installation catalog fallback) and is
bounded to 1600 UTF-8 bytes (~400 estimated tokens); it is off by default,
`SCOPEGRAIN_BOOTSTRAP=off` disables it too, and an injection failure never
affects the bootstrap or the gate. Free-model measurement with a curated
fixture: the curated projection saves ~30k tokens on the first request vs
projecting all 316 skills; the index adds ~390 tokens and did not change load
correctness in 1 session (limits and sessions in
[docs/internal/en/opencode-adoption-diagnosis.md](../internal/en/opencode-adoption-diagnosis.md)).

## Optional local plugin telemetry (`metrics --usage`)

With `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` in the OpenCode process, the same
plugin registers bounded local telemetry on real v2.7 hooks
(`tool.execute.before`, `tool.execute.after`, `session.hook("context")`) and
writes at most 2000 lines / 262144 bytes to
`<paths.state>/cache/opencode-usage.jsonl` (default
`.scopegrain/state/cache/opencode-usage.jsonl`). Each event stores only
bounded facts: timestamp, `kind` (`tool`|`context`), `mcp|cli|native`
surface, tool name, active task UUID or `null`, `durationMs` and
`contextBytes` (UTF-8 bytes of system+messages+tools, not tokens); never
prompts, inputs, commands or secrets. `scopegrain metrics --usage`
attributes them in the `opencode` section and in `cli`/`mcp` rows when the
name matches the catalog. It is best-effort (never breaks the gate or tools)
and off by default; without opt-in no telemetry hook is registered. Host
token consumption stays in the OpenCode session store (`opencode.db`); the
report neither reads nor invents it.

## Opt-in auto-task on first edit without an active task (prototype)

With `SCOPEGRAIN_AUTO_TASK`, the project-local plugin tightens the answer when
an edit/write arrives without an active task (default `off`, legacy behavior):
`suggest` keeps `ask` and attaches a scope bounded to the edited path (plus a
`session.hook("context")` instruction), `block` answers `deny`, and `draft`
also writes a reviewable JSON under
`<paths.state>/auto-task-drafts/<hash>.json` without registering any task or
touching the backlog. No mode allows a silent edit, no mode blocks reads, and
unsetting the variable reverts the behavior. Scope is the exact relative path;
outside-project or reserved paths fail closed. Details and limits (not a
sandbox; only `permission.evaluate` + `execute.before` fallback for edit-class)
are in
[docs/internal/en/opencode-native-auto-task-prototype.md](../internal/en/opencode-native-auto-task-prototype.md).

## 7. First task

Create a task with a contract and scope, walk it with evidence and close it.
The minimum `task.json` and `evidence.json` shape is in the
[quickstart](quickstart.md) —not duplicated here.

```powershell
scopegrain task create --project . --input task.json --apply
scopegrain task list --project .
```

With the task created, an OpenCode session can read it through `context` and
the MCP tools (`scopegrain_get_task`, `scopegrain_task_transition`) or the
CLI. Close the task with the `ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT ->
CLOSE` cycle from the quickstart, attaching `--evidence`.

## What OpenCode does and does not do in this flow

- **Does:** discover `.opencode/skills/`, `.opencode/agents/`,
  `.opencode/commands/` and the MCP server declared in `.opencode/opencode.json` (merged with root config); the
  gate installed with `init --install-hooks --apply`, `host activate --apply`
  or `host activate --gate-only --apply` evaluates edit and execution tools
  against the active task (`task gate`).
- **Does not:** `host activate` does not write the root `opencode.json`/`opencode.jsonc`; it installs
  no global configuration; it activates no external MCPs; it isolates neither
  network, third-party MCP nor host UI. The read-only role denies `edit`,
  `shell`, `subagent` and the 30 mutating Scopegrain MCP tools (prefixed
  `scopegrain_scopegrain_*` actions), but it is not a sandbox over network or
  MCP ([OpenCode V2 surface
  limits](native-hosts.md#limites-de-superficie-de-opencode-v2)).

## If something fails

- `host activate` writes `.opencode/opencode.json`; if it already existed with
  different content it reports `conflict`: reconcile it by hand.
- The MCP server does not appear in OpenCode: check `.opencode/opencode.json`,
  that `disabled` is `false`, that the absolute paths
  exist and that `@modelcontextprotocol/sdk`/`zod` are installed in the origin.
- `doctor` reports `PLAN_CONFLICT`: a divergent existing file is present; do
  not re-run `--apply` without reviewing the destination.
- `doctor` reports `opencode-readonly-agents` stale: regenerate the read-only
  agents with `host activate --project . --host opencode --entry "agent/*"
  --apply` after reviewing the conflict, or reconcile; `opencode-gate`
  `partial` means plugin or bridge is missing.
- Run `scopegrain doctor --project .`: every failure carries a `fix` field.
  There is no `--force` or `--yes`.
