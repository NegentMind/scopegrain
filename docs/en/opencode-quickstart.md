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
2026-11-23.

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
only projects proposals and `doctor` reports the gate as pending.

## 3. Activate the local projections

```powershell
scopegrain host activate --project . --host opencode
scopegrain host activate --project . --host opencode --apply
```

Without `--apply` it is a preview. With `--apply` the project-local roots are
created (only if absent and new or identical):
`.opencode/skills/scopegrain-*/SKILL.md`, `.opencode/agents/*.md` and
`.opencode/commands/*.md`. Divergent existing files are `conflict` and are
never overwritten.

**Important:** `host activate --apply` does **not** merge the MCP fragment
into the OpenCode configuration. The `opencode.jsonc` destination is listed in
`skipped`; the merge is manual in step 4.

## 4. Merge the MCP by hand and remove `disabled`

Review `.scopegrain/integrations/opencode-mcp.json`. It has this shape
(machine-local absolute paths from your machine):

```json
{
  "mcp": {
    "servers": {
      "scopegrain": {
        "type": "local",
        "command": [
          "node",
          "C:\\path\\to\\scopegrain\\src\\mcp\\server.mjs",
          "--project",
          "C:\\path\\to\\my-project",
          "--config",
          ".scopegrain/config.json"
        ],
        "disabled": true
      }
    }
  }
}
```

Merge the `mcp.servers.scopegrain` block into the project's `opencode.jsonc`
(or `opencode.json` if the project uses that name) and change
`"disabled": true` to `"disabled": false`. The fragment is emitted disabled:
a literal merge leaves the MCP server disconnected (`disabled: false` is
required for it to connect). Keep the rest of your configuration.

If `opencode.jsonc` already has an `mcp.servers.scopegrain` root, replace only
that block. No Scopegrain command writes `opencode.jsonc`: it is shared host
configuration and stays outside activation.

### Recommended tools profile (`core`)

Without `--tools`, the server uses the `full` profile: 79 tools, including
write and verification-run tools. For a smaller daily surface, add
`--tools core` to the merged block's `command` array:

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

With `core`, 20 tools are advertised (the daily subset plus
`scopegrain_find_tool`, the progressive discovery tool). The fragment generated
by `host activate`/`init` does not emit `--tools core` yet; the addition is
manual after the merge.

### Relocation

Fragment paths are absolute. If you move the project or the installation,
regenerate with `host activate --host opencode --apply`, merge the fragment
again and repeat the `disabled` removal (the regenerated fragment is emitted
`disabled: true` again).

## 5. Restart OpenCode and verify

Restart OpenCode (or reload the session) so it reads the merged configuration.
Configuration is resolved at startup; there is no watcher.

```powershell
scopegrain doctor --project .
scopegrain task list --project .
```

Expected checks:

- `doctor` ends with `"status": "ready"` and `"failures": 0` on a clean
  destination. After operating, it may drop to `needs-attention` with
  `failures: 0` due to legacy warnings; that is non-blocking.
- The `mcp-deps` check says `@modelcontextprotocol/sdk` and `zod` are
  installed.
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

## 7. First task

Create a task with a contract and scope, walk it with evidence and close it.
The minimum `task.json` and `evidence.json` shape is in the
[quickstart](quickstart.md) —not duplicated here.

```powershell
scopegrain task create --project . --input task.json --apply
scopegrain task list --project .
```

With the task created, an OpenCode session can read it through `context` and
the MCP tools (`scopegrain_task_show`, `scopegrain_task_transition`) or the
CLI. Close the task with the `ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT ->
CLOSE` cycle from the quickstart, attaching `--evidence`.

## What OpenCode does and does not do in this flow

- **Does:** discover `.opencode/skills/`, `.opencode/agents/`,
  `.opencode/commands/` and the MCP server declared in `opencode.jsonc`; the
  gate installed with `--install-hooks` evaluates edit and execution tools
  against the active task (`task gate`).
- **Does not:** `host activate` does not write `opencode.jsonc`; it installs
  no global configuration; it activates no external MCPs; it isolates neither
  network, third-party MCP nor host UI. The read-only role denies `edit`,
  `shell` and `subagent`, but it is not a sandbox over network or MCP
  ([OpenCode V2 surface limits](native-hosts.md#limites-de-superficie-de-opencode-v2)).

## If something fails

- `host activate` reports the MCP fragment in `skipped`: expected; merge by
  hand and remove `disabled`.
- The MCP server does not appear in OpenCode: check that `opencode.jsonc` is
  at the project root, that `disabled` is `false`, that the absolute paths
  exist and that `@modelcontextprotocol/sdk`/`zod` are installed in the origin.
- `doctor` reports `PLAN_CONFLICT`: a divergent existing file is present; do
  not re-run `--apply` without reviewing the destination.
- Run `scopegrain doctor --project .`: every failure carries a `fix` field.
  There is no `--force` or `--yes`.
