<!-- translated-from: docs/internal/tui-smoke-interactive-2027-01-01.md @ 2027-01-01 -->
# Real interactive TUI smoke with plugins (2027-01-01)

Date: 2027-01-01. Worktree `spike/tui-smoke` (base `1abf21c2`, Windows, Node
v26.8.1, OpenCode v2.7.0). It follows the headless
[2026-12-31](ux-smoke-viewer-tui-2026-12-31.md) smoke, which only verified
startup and render with redirected stdio. This run drove a real pseudo
terminal session (ConPTY) with the 6 installed plugins active and state
isolated from the main checkout. The main checkout and VantaDB were not
written to, nothing was installed in the repo, and no smoke process was left
running.

## Method

- **Real PTY:** Python 3.14.7 with `pywinpty` 3.1.2 (ConPTY) and `pyte` 0.8.2
  to rebuild the screen from ANSI. Installed in a temporary directory outside
  the repo. Terminal size 160x48. `node-pty` was not used because its native
  build failed against the Node v26.8.1 ABI.
- **Launch:** `opencode --standalone` (private server, without touching the
  owner's managed service on port 28894) inside the worktree.
- **Isolation without losing credentials or plugins:**
  - Temporary `USERPROFILE` and `HOME`: they capture `ensemble.db`, sessions,
    logs and the Ensemble plugin cache, which resolves `~/.config/opencode`
    through `os.homedir()`.
  - Temporary `OPENCODE_CONFIG_DIR`: copy of `opencode.json` (`mcp` removed so
    foreign MCP servers are not spawned; `model`, `provider`, `permissions`
    and `plugins` kept), `commands/`, `opencode-quota/` (settings) and local
    `plugins/` (`crit`, `opencode-loop.ts`, `subagent-reporter.ts`).
  - Temporary `OPENCODE_DB` (the owner's `opencode.db` is 3.16 GB).
  - `auth.json` and `mcp-auth.json` copied to the temporary home; they were
    never printed or included in evidence.
  - `~/.cache/opencode/npm` (717.6 MB) junctioned for read-only use to the
    existing cache; the `@hueyexe/opencode-ensemble@0.21.5` and
    `@slkiser/opencode-quota@latest` packages load from there.
  - Temporary `LOCALAPPDATA` in later runs: the `opencode-telemetry` plugin
    ignores `HOME` and writes `%LOCALAPPDATA%\opencode-telemetry\data.db`.
  - `OPENCODE_DISABLE_AUTOUPDATE=true`, `TERM=xterm-256color`; inherited
    `OPENCODE_*` variables from the parent session were removed.
- **Real input:** ANSI keys through the PTY (`ctrl+p` = `\x10`, `esc`,
  `tab`, arrows, `shift+tab` = `\x1b[Z`, text and `enter`). Text screen
  snapshots and unedited ANSI transcripts were saved.

A first attempt with `opencode plugin list`/`debug config` without
`--standalone` clashed with the owner's service port 28894 and produced 3
`level=ERROR` lines in the temporary home log; they are not part of the PTY
sessions and did not recur after switching to `--standalone`.

## Loaded plugins

The isolated log (`home/.local/share/opencode/log/opencode.log`) recorded all
6 loads on every server start:

| Plugin | Loaded source |
| --- | --- |
| `@slkiser/opencode-quota` 6.2.1 | npm cache `@slkiser/opencode-quota/dist/index.js` |
| `@hueyexe/opencode-ensemble` 0.21.5 | npm cache `.../src/index.ts` |
| `opencode-telemetry` | `AppData/Roaming/npm/node_modules/opencode-telemetry/src/index.ts` |
| `crit` (local) | `cfg/plugins/crit/index.ts` |
| `opencode-loop` (local) | `cfg/plugins/opencode-loop.ts` |
| `subagent-reporter` (local) | `cfg/plugins/subagent-reporter.ts` |

Isolation caveat: local plugin and markdown command auto-discovery uses the
configuration directory (`OPENCODE_CONFIG_DIR`); copying them only into
`HOME/.config/opencode` does not load them (verified). After correcting that,
`/loop-*`, `/scopegrain-*` and `/telemetry-*` appear in the `/` autocomplete.

## Interactive checklist (real PTY)

- **Startup and render:** the `Ask anything` prompt appears after 3.4 s
  (12,733 ANSI bytes); by 6 s the screen is stable (17,349 bytes). It shows
  `Build · DeepSeek V4.1 Flash 1214 Free`, the worktree path,
  `shift+tab agents`, `ctrl+p commands` and `2.7.0`.
- **`ctrl+p` palette:** opens `Search commands`. Filtering `quota` lists 4
  actions (`Quota limits`, `Quota: settings`, `Quota status report`,
  `Quota usage: tokens and API cost`). `help` lists `Help`; `sidebar` lists
  `Sidebar` (Settings › Session), `Layout`, `Ask a side question`. `loop`,
  `telemetry`, `scopegrain`, `crit`, `reporter` and `subagent` return no
  results in the palette: markdown commands and `opencode-loop` commands are
  only indexed in the `/` autocomplete.
- **`/` autocomplete:** shows `/loop`, `/loop-ask`, `/loop-cmd`, `/loop-now`,
  `/loop-dev`, `/loop-help`, `/loop-goal`, `/loop-stop`, `/loop-init`,
  `/loop-logs`; `/scopegrain-*` (project aliases and commands);
  `/telemetry-report` and `/telemetry-inspect` (written by the telemetry
  plugin into `.opencode/commands/`).
- **Sidebar setting:** in Settings › Session, `Sidebar = auto` ("Whether the
  sidebar shows when there is room"). A new session with no messages draws no
  sidebar. After sending the first message it appears automatically.
- **Normal session:** `Responde exactamente con una sola palabra: OK` was
  sent with the default model. Reply `OK` in 6.4 s at 195.7 tok/s (362 output
  tokens); header `46,667 tokens · 23% used · 3% cached`; chip
  `Build · DeepSeek V4.1 Flash 1214 Free · 6.4s · 195.7 tok/s`. No visible
  `pageerror` and no corrupted regions on screen.
- **Sidebar after the session:** `Context 46,667 tokens / 23% used / 3%
  cached`; `Quota left: OpenCode Go not checked yet, Ollama Cloud not checked
  yet`; `Session 44.8K (1.54K) in · 362 out`; Ensemble widget:
  `Ensemble: no active team`; bottom status line `46.7K (23%) · 3% cache`.
  After opening the quota window the status line shows `OpenRouter $0.04 +2`.
- **`/quota` window:** before a session exists it answers `Open a session
  first: the quota window opens above its message box.` In a continued
  session (`--continue`) it opens `OpenCode Quota v6.2.1` with tabs `Usage`,
  `Limits`, `Plugin`, `Settings`, `Layout`, `Colors`, `Providers`; `tab`
  cycles tabs and `esc` closes. Observed data: OpenRouter `This month $0.04`,
  OpenCode Go `Sign in again`, Ollama Cloud `Purchased $0.00 left`
  (credential state of the isolated home; not verified against the owner's
  real session).
- **Quota toast:** in Settings › Toast (`Show quota toasts` on, `After each
  reply: only when getting low`, `After a question: off`, `After compaction:
  on`, `When every provider fails: on`, `When a limit resets: off`, `Stays on
  screen: 9 s`) the page triggers an automatic preview. The top-right toast
  was captured with `OpenRouter 30d $0.04`, `OpenCode Go Sign in again`,
  `Ollama Cloud Purchased $0.00 left` and `Session 44.8K (1.54K) in · 362
  out`. No spontaneous toast appeared after the reply because the default is
  `only when getting low` and no provider was under the threshold.
- **Ensemble dashboard:** default port 4747 was already held by the owner's
  pre-existing service (PID 27028); the plugin treats it as a singleton and
  skips it silently. With a temporary `.opencode/ensemble.json`
  (`dashboardPort: 4750`) in the worktree, the isolated instance served:
  `GET /` 200 `text/html` with `<title>Ensemble</title>`; `GET /api/health`
  200 `{"ensemble":true,"pid":17488}`; `GET /api/state` 200
  `{"version":1,"projects":[],"teams":[]}`. After closing the TUI port 4750
  was free and the temporary file was removed.
- **Reporter:** the 79 ANSI transcripts from all runs contain no reporter
  markers (`FINISHED]`, `Thinking:`, `Agent N:` prefix). In V2 the plugin
  stays silent unless `SUBAGENT_REPORTER_ENABLED=1` (guard in
  `subagent-reporter.ts`), which was not set; its server-side load was
  recorded. The TUI was not corrupted in any snapshot.
- **Telemetry:** besides loading and writing
  `.opencode/commands/telemetry-{inspect,report}.md` into the worktree
  (gitignored; reproduced and cleaned), it exposes no UI/toast hooks in its
  code. In the first session with the real `LOCALAPPDATA` it wrote into the
  owner's `data.db` (side effect outside the repo); in later runs with a
  temporary `LOCALAPPDATA` the `data.db` was created inside the temporary
  directory.

## Log evidence

- 6 plugins loaded per start; no `level=ERROR` during the PTY runs.
- Repeated per-start warnings (no observed functional impact):
  - `WARN ... ignored unsupported agent fields ["metadata"]` for 7 of the 15
    agents in `.opencode/agents` (`scopegrain-architect`,
    `-harness-maintainer`, `-release-engineer`, `-requirements-analyst`,
    `-researcher`, `-reviewer`, `-security-auditor`), exactly the 7 long
    agents combining `permissions` and the `metadata:` block. The generator
    emits that block at `src/hosts/native.mjs:918`; the 8 short agents with
    leading `metadata:` produced no warning in this smoke.
  - `WARN ... legacy Electron .cjs GUI bundle is no longer supported;
    migrate to Psychoscript plugin.toml` for
    `@slkiser/opencode-quota.server` (`dist/gui-experimental.cjs`), twice per
    plugin load.

## Findings and defects

Proposed severity for triage; none was fixed in `src/` because this task only
owned `docs/**`, `tests/**` and `scripts/**`.

1. **Low - Agent metadata ignored with noise on every start (repo).**
   `src/hosts/native.mjs:918` writes `metadata: generated-by /
   scopegrain-version / source` into agent frontmatter; OpenCode v2.7.0
   rejects the field on 7 agents and logs `WARN` on every start. Proposal:
   child task to emit provenance as an HTML comment on OpenCode V2 (as already
   done for Devin at `native.mjs:1201-1203`) or accept and document the
   warning, with a generated-frontmatter test.
2. **Low - `@slkiser/opencode-quota` 6.2.1 compatibility warning with OpenCode
   v2.7.0 (external plugin).** Startup logs the `legacy Electron .cjs GUI
   bundle` `WARN` for `dist/gui-experimental.cjs`; functionally the TUI, the
   `/quota` window, the sidebar, the status line and the toast work. Evidence
   for a task to the plugin: pluginID `@slkiser/opencode-quota.server`, path
   `node_modules/@slkiser/opencode-quota/dist/gui-experimental.cjs`.
3. **Low - First-session friction in `/quota` (external plugin).** Without an
   open session the window shows `Open a session first` instead of data; it
   disappears once the session exists. The sidebar is also `auto` and is not
   drawn until the first message, so the Ensemble widget and quota panel are
   not visible on the initial screen.
4. **Informational - Project plugins reproduce known defect 701fc008.**
   `opencode-telemetry` writes `.opencode/commands/telemetry-{inspect,report}.md`
   again (gitignored) with absolute paths; they were removed after the smoke.
5. **Informational - Plugin isolation.** `ensemble` resolves
   `~/.config/opencode` from the process home (ignores `OPENCODE_CONFIG_DIR`)
   and `opencode-telemetry` uses `LOCALAPPDATA` on Windows (ignores `HOME`
   and `OPENCODE_DB`). Isolating real state requires redirecting
   `USERPROFILE`/`HOME` and `LOCALAPPDATA` in addition to
   `OPENCODE_CONFIG_DIR` and `OPENCODE_DB`.

## Limits

- One real session with a short reply (`OK`) on the default model
  `opencode/deepseek-v4.1-flash-free`; tools, real subagents, Ensemble
  spawn/merge and approvals in the TUI were not exercised.
- The Ensemble dashboard was tested on port 4750 with a temporary
  `.opencode/ensemble.json`; multi-instance behaviour on 4747 was observed as
  silent skipping (singleton), without measuring user warnings.
- The quota toast was verified through the Settings › Toast preview; no
  spontaneous toast was triggered by a low threshold or a limit reset.
- Quota credential state (OpenCode Go `Sign in again`) comes from the
  isolated home copy; it was not checked against the owner's session.
- `subagent-reporter` was not exercised with `SUBAGENT_REPORTER_ENABLED=1` or
  real subagents; the evidence is code plus the absence of markers in 79 real
  TUI transcripts.
- The automation is Windows/ConPTY with Python dependencies in a temporary
  directory; no script was added to the repo because it is not portable to CI.
- During the first session, while `LOCALAPPDATA` was still unredirected, the
  owner's `%LOCALAPPDATA%\opencode-telemetry\data.db` received that test
  session's events; that file was not reverted.

## Reproduction

```text
python -m pip install --target <tmp>/pylib pywinpty pyte
# Prepare <tmp>/home (auth.json, models.json, .config/opencode/plugins)
# and <tmp>/cfg (opencode.json without mcp, commands, opencode-quota, plugins)
# with USERPROFILE=<tmp>/home, OPENCODE_CONFIG_DIR=<tmp>/cfg,
# OPENCODE_DB=<tmp>/opencode.db, OPENCODE_DISABLE_AUTOUPDATE=true
opencode --standalone            # launched from ConPTY with pywinpty
# Send ctrl+p, "/", "/loop", "/", "/quota", tab, esc, text + enter
# Probe the dashboard with GET /api/health on the configured port
```

See also [Real UX smoke: viewer and TUI 2026-12-31](ux-smoke-viewer-tui-2026-12-31.md).
