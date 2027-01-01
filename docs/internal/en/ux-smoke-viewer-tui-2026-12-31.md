<!-- translated-from: docs/internal/ux-smoke-viewer-tui-2026-12-31.md @ 2026-12-31 -->
# Real UX smoke: viewer and TUI (2026-12-31)

Date: 2026-12-31. Worktree `spike/quality-rescore-smoke` (base `70293b9e`,
Windows, Node v26.8.1, OpenCode v2.7.0). The smoke ran on the worktree with a
local read-only copy of the real `.scopegrain/` state from the main checkout
(48 active tasks, 20 plans, 139 journal operations, 137 outbox projections,
2 `*-status.json` reports, 219 foreign JSON files in `reports/` and 2,760
archived files). The main checkout was not written to and no smoke server or
process was left running.

## Reproduction

Viewer (no network or installs: the already-installed `viewer/node_modules`
was copied read-only from the main checkout and the worktree dist was built):

```text
npm --prefix viewer run build
node bin/scopegrain.mjs view --project . --host 127.0.0.1 --port 7822 --no-reload
# local HTTP probes with fetch against /api/* and assets; Playwright MCP on http://127.0.0.1:7822/
```

`npm --prefix viewer run build` exited 0 in ~15 s (tsc + vite build in
1.86 s). The server served `viewer/dist` with status `fresh`, stderr 0 bytes,
and was closed verifying port 7822 was no longer listening.

TUI:

```text
opencode --version
opencode plugin list
cmd /c "opencode --standalone"   # 8 s timeout start and process-tree kill
```

## Viewer result (HTTP)

All main routes returned 200 except the expected negative probes. Timings
were measured with local fetch (first call, no cache):

| Route | Result | Size | Time |
| --- | --- | --- | --- |
| `/api/health` | 200 `{status: ok, reloadMode: manual, stale: false}` | 0.3 KB | <10 ms |
| `/api/workspace` | 200; counts: tasks 48, plans 20, journalOperations 139, malformedTasks 0 | 1.7 KB | 370 ms |
| `/api/metrics` | 200; malformed 0 | 62 KB | 3,390 ms |
| `/api/goals` | 200; truncated false, malformed 0 | 15 KB | 108 ms |
| `/api/tasks` | 200; total 48, truncated false, scanTruncated false, malformed 0 | 83 KB | 86 ms |
| `/api/tasks?limit=5&offset=0/5` | 200; disjoint pages (total 48) | ~9-10 KB | 4-20 ms |
| `/api/tasks?limit=500` | 200; 48 items | 83 KB | 15 ms |
| `/api/tasks/:id` | 200 | 5.3 KB | 16 ms |
| `/api/plans` | 200; 20 plans, 0 malformed | 224 KB | 197 ms |
| `/api/plans/:key` | 200; 65 members with `error: TASK_NOT_FOUND` | 37 KB | 22 ms |
| `/api/plans/:key/status` | 200; `status: draft`, `derivedStatus: draft`, `counts.unreadable: 65`, 0% | 12 KB | 31 ms |
| `/api/journal/operations?limit=5` | 200; truncated true | 2.3 KB | 944 ms |
| `/api/journal/pending?limit=5` | 200; nextAfterSequence 8 | 2.0 KB | 624 ms |
| `/api/reports?limit=5` | 200; reportsLen 2, malformed 0, foreignCount 219 | 0.2 KB | 13 ms |
| `/api/plan-docs?limit=5` | 200; total 29, truncated true | 1.6 KB | 23 ms |
| `/api/graph/files?limit=5` | 200; tasks 5/48, plans 20, malformed 0 | 60 KB | 59 ms |
| `/api/tasks/link-suggest` | 200; 4 suggestions, tasksTotal 48 | 2.2 KB | 39 ms |
| `/api/sessions`, `/api/approvals` | 200; malformed 0 | 6 KB / 29 KB | 94 ms / 115 ms |
| `/api/catalog`, `/api/rules`, `/api/verify` | 200; 199 KB / 8 KB / 34 KB | - | 60 ms / 103 ms / 18 ms |
| `/api/vantadb`, `/api/workflow`, `/api/memory?log=progress` | 200 | 0.5 KB / 3 KB / 11 KB | 779 ms / 13 ms / 16 ms |
| `/api/captures`, `/api/checklists` | 200; 2 captures / empty list, malformed 0 | 2.3 KB / 0.1 KB | 88 ms / 9 ms |
| `/api/unknown-api` | 404 `NOT_FOUND` | 0.1 KB | 14 ms |
| `GET /api/tasks?limit=abc`, `?bogus=1` | 400 `INVALID_QUERY` | - | - |
| `POST /api/tasks` | 405 `METHOD_NOT_ALLOWED` | - | - |

Static: `/` returns 1623 bytes `text/html` titled `Scopegrain Viewer`; all 3
referenced assets return 200 (294,577 + 208,259 + 84,551 bytes); `/tasks`
and `/no-existe-xyz` SPA-fallback 200; `/assets/no-existe.js` and
`/assets/%2e%2e%2fpackage.json` return 404.

## Viewer result (Playwright)

All 18 views were visited in the Spanish locale. Every view rendered content
with no `role=alert`, no `pageerror` and no new console errors during
navigation; the only console error is the CSP one on initial page load (see
defects). Observations per view:

- Summary: 35 open tasks (33 PLAN, 2 STALL), 0 pending approvals, health
  98.1% (51/52 verification checks passed), recent activity and project
  identity with 48 tasks / 20 plans / 59 artifacts / 2 captures / 139
  operations.
- Tasks: 48/48 tasks, status/backlog/priority/type/disposition filters,
  visible pagination; no breakage.
- Plans: 17 Draft, 2 Partial and 1 Completed. Cards show
  `preparation unavailable: TASK_NOT_FOUND` and `0/65 - 0%` (see defect 1).
- Journal: operations and `Pending confirmations 50+`, no errors.
- Artifacts: 15 specs and per-type tabs; no errors.
- Captures/Proposals: 2 verified captures; no errors.
- Memory: lessons/outcomes/progress/activity/goals tabs; no errors.
- Reports: 2 `*-status.json` reports selectable; the 219 foreign JSON files
  are separated into `foreignCount` and do not appear as malformed; the view
  does not display the foreign counter.
- Metrics: 48 tasks, state/disposition/backlog/type distribution.
- Catalog: 21 commands, 82 agents, 316 skills, 14 prompts, 27 rules,
  42 references, 5 profiles, 1 MCP.
- System, Approvals, Sessions, Governance: correct content (52 approvals, 0
  pending; no active task or constitution in the corpus).
- Graph: `253 of 48 linked tasks - 18 plan DAGs - 369 edges`, `13 edges ...
  point outside the loaded page`, and 19 DAGs with preparation unavailable
  due to `TASK_NOT_FOUND` (see defect 4).
- Domains, Board, Goals: render (48 tasks, 13 goals, 20 plans). The number of
  simultaneous GETs from Domains was not measured in this smoke.

## TUI result (OpenCode v2.7.0)

- `opencode --version` -> `2.7.0`.
- `opencode plugin list` lists 6 plugins: `@slkiser/opencode-quota.server`
  6.2.1, `crit` local, `ensemble` 0.21.5, `opencode-loop` local,
  `opencode-telemetry` local and `subagent-reporter` local. The first cold
  read returned only `crit`; two later reads showed all 6 consistently.
- Non-blocking start: `opencode --standalone` in the worktree with an 8 s
  timeout; the process was still alive, stdout 10,623 bytes of ANSI, stderr 0
  bytes. Rendered text shows the chat shell: `OpenCode 2.7.0`, `Ask
  anything...`, cwd `.../Temp/opencode/sg-wt-quality-smoke`, chip
  `Build - DeepSeek V4.1 Flash 1214 Free`, `OpenCode - max`, `shift+tab
  agents`, `ctrl+p commands`. The process tree was killed with `taskkill /T
  /F`; no smoke ports were left listening.
- Observed side effect: on TUI start the `opencode-telemetry` plugin wrote two
  ignored files in the worktree, `.opencode/commands/telemetry-inspect.md`
  and `telemetry-report.md`, containing absolute personal paths
  (`C:\Users\Eros\AppData\Roaming\npm\node_modules\opencode-telemetry\...`).
  With them present, `doctor` reported a `host-roots` warning for 2 files
  with a personal path and 2 extra non-generated files; both files were
  removed after documenting the finding.

Not tested (not simulated): real interactive TUI navigation (keyboard,
opening settings, changing agent/model), Ensemble sidebar/dashboard inside
the TUI, quota and telemetry toasts, reporter behavior during `opencode run`
with subagents, and the authenticated OpenCode server/API. Startup here used
redirected stdio (no interactive TTY), so it only proves startup and initial
render, not interaction.

## Observed defects

Proposed severity for triage; the orchestrator decides child tasks.

1. **High - Plan status does not resolve archived tasks.** 19 of 20 plans
   have members in `.scopegrain/archive/` that `scanPlanMembers` reads only
   with active `getTask`: 17 plans stay at `Draft 0%` with
   `counts.unreadable` equal to their total (`audit-remediation-2026-11-24`
   65/65, `daily-flow-2026-12` 36/36, etc.), `ecc-integration-2026-12` 5/88
   6% and `scopegrain-prepublication-2026-12` 2/15 13%; only
   `opencode-native-experiments` is 6/6 completed. Evidence:
   `GET /api/plans/audit-remediation-2026-11-24/status` ->
   `status: draft, derivedStatus: draft, counts: {unreadable: 65}`;
   `GET /api/plans/audit-remediation-2026-11-24` first member
   `ce940cf7-ba34-4653-8f74-76eef80b8817` with `error: TASK_NOT_FOUND`,
   missing from `.scopegrain/tasks/` and present in `.scopegrain/archive/`;
   code `src/core/plans/status.mjs:59-87` (`scanPlanMembers` uses `getTask`)
   and `src/api/queries/index.mjs:1139-1180` (`planTaskBreakdown`). The Plans
   UI shows `preparation unavailable: TASK_NOT_FOUND` and 0%; Graph repeats
   19 unavailable DAGs. Impact: wrong plan progress and DAGs on the real
   corpus.
2. **Medium - CSP blocks the viewer inline theme script.** On every load the
   console logs: `Executing inline script violates ... 'script-src 'self'' ...
   has been blocked` at `/` line 7. Source: `viewer/index.html:7-32` (theme
   boot script) vs `src/api/server.mjs:151-154`
   (`Content-Security-Policy: ... script-src 'self'`). Impact: permanent
   console error and saved theme not applied before first paint (possible
   flash). Likely fix: externalize the script or add its hash to CSP, with a
   console/`dark` attribute test.
3. **Medium - Slow endpoints for the UI.** `/api/metrics` 3,390 ms (62 KB),
   `/api/journal/operations?limit=5` 944 ms, `/api/journal/pending?limit=5`
   624 ms, `/api/vantadb` 779 ms, `/api/workspace` 370 ms locally. Impact:
   opening Metrics/Journal/Workspace views has noticeable wait; aligns with
   performance gap c358c131.
4. **Low/Medium - Graph label with an impossible ratio.** The Graph view
   shows `253 of 48 linked tasks - 18 plan DAGs - 369 edges`:
   `viewer/src/views/GraphView.tsx:231-289` counts `linkedIds` including
   archived plan nodes (253) while the denominator is
   `tasksData.tasks.length` (48 active). Impact: confusing metric; it also
   exposes the 19 DAGs with `TASK_NOT_FOUND` from defect 1.
5. **Low - Telemetry plugin host-roots side effect.** Starting the TUI with
   `opencode-telemetry` writes ignored
   `.opencode/commands/telemetry-{inspect,report}.md` with absolute user
   paths; `doctor` detects it as a `host-roots` warning (2 files with a
   personal path, 2 extra non-generated files). Impact: doctor noise and local
   files outside the host-roots contract; review whether the plugin should
   write only user-global or portable paths.
   Resolution (task 701fc008): `doctor` recognizes the plugin's two exact
   templates as known artifacts without warning (`knownPluginArtifacts`);
   edited, renamed copies or files with another personal path still warn.
   Contract and limits in `docs/en/native-hosts.md`.
6. **Informational - Previous defects verified as fixed in the smoke.** The
   task-cap defect (543) no longer reproduces: `/api/tasks` returns `total`,
   `scanTruncated: false` and 48/48. The reports noise (544) no longer appears
   as `malformed` (0) but as `foreignCount: 219`. Plan cards use the derived
   state (`Draft`/`Partial`) consistent with `/status`; the remaining problem
   is defect 1, not card rendering.

## Smoke limits

- The corpus is the real state copied on that date; the historical archive
  reduces active tasks to 48, so plan and DAG counts reflect that state, not
  the 2026-12-11 review state.
- The viewer ran on loopback without `--allow-write`; editors and writes were
  not tested.
- Playwright ran with the local MCP browser; full manual accessibility and
  mobile viewport were not tested.
- The TUI was not exercised with real interactive input; sidebar/toasts/
  reporter remain pending a human session or external pilot.
- The full coverage suite and viewer tests were not run; the checks executed
  for this task are listed in the scorecard and in the spike branch commit.
