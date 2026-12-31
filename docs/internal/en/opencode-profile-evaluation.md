<!-- translated-from: docs/internal/opencode-profile-evaluation.md @ 2026-12-31 -->
# Evaluation: MCP `full` vs `core` profiles in OpenCode Code Mode

Date: 2026-12-31. Task `76ebdd0c-a22d-47d3-9f59-ad753fe7e0da` (plan
`opencode-native-experiments`). Branch/worktree `spike/mcp-profile-context`
(base `b92008d0`). Host: `opencode v2.7.0`. Model: free, zero cost.

## Summary and recommendation

**Recommendation: keep `full` as the default profile** (do not change
`host activate`/`init` or the `develop` default). `--tools core` remains a
manual opt-in for anyone who needs a narrower surface.

Measured reasons:

1. **In Code Mode the profile does not change the prompt or context cost.**
   Across all 12 sessions the system instruction blobs are identical between
   profiles (`core/codemode` 8,784 chars, same hash `0abc71b23a…`;
   `core/skill-guidance` 235,640; `core/instructions` 4,743). The prompt only
   adds the line `- scopegrain` once the namespace connects; the 79 or 26
   `tools/list` definitions are not sent to the model. Every session's first
   request measures 75,255–75,320 tokens (~75.3k, ≤0.1% variation), with no
   difference by profile.
2. **`core`'s real saving is protocol-level, not session-level.** On
   `tools/list`, `full` advertises 79 tools (95,479 JSON bytes; 23,870
   `bytes/4` tokens) and `core` 26 (34,604 bytes; 8,651 tokens): −60,875
   bytes (−63.8%) and −15,219 estimated tokens. That payload stays in the
   client; in Code Mode it is paid only when the model calls `search` or
   `scopegrain_find_tool`, and each extra step re-sends the base prompt
   (~75.3k tokens, largely `cache read`).
3. **`core` adds real friction for tools outside the daily subset.** In P4
   (MCP metrics), `full` resolved in an average of 4.5 steps, 3.5 direct
   calls and 363,031 prompt tokens; `core` needed 11.5 steps, 10.5 direct
   calls and 947,969 prompt tokens (2.6×, 40.6 s vs 28.7 s). In one `core`
   run: direct `search` failed (it is an `execute` JS API),
   `find_tool({ query, activate:true })` returned `INVALID_ARGS`
   ("activate requires an exact tool name"), a freshly activated tool was
   not callable in the same `execute` (`Unknown tool`), and in the other run
   `find_tool` with phrases returned 0 matches (`query:"*"` returned one
   unrelated result), so the model never reached `scopegrain_metrics`.
4. **Both profiles work for tools inside the daily subset.** P1 (question),
   P2 (file read) and P5 (status: `status`, `list_tasks`, `verify_list`,
   `memory_read` are in `core`) finished in both profiles without
   profile-attributable tool errors; the P5 difference (4 vs 3 steps) is
   model exploration, not a profile barrier.

Conditions to reconsider `core` as default later: improve discovery in Code
Mode (name/phrase lookup and activation usable without knowing the exact
name, activation callable on the next turn or in the same `execute`,
optional compact index), and measure native mode (`codemode: false`) where
tool descriptions do enter the prompt: there the offline `bytes/4` estimate
(~15.2k fewer tokens per request) would matter, but it was **not measured
live** in this evaluation.

## Methodology

- **Disposable fixture** (two temporary directories, `sg-profile-eval-full`
  and `sg-profile-eval-core`): `git init`, `README.md`, `math.mjs` (two
  functions); `scopegrain init --project <fixture> --defaults --apply` and
  `scopegrain host activate --project <fixture> --host opencode --apply`
  (worktree, spike branch). The generated `.opencode/opencode.json` uses
  `node <worktree>/src/mcp/server.mjs --project <fixture> --config
  .scopegrain/config.json`; `core` inserts `--tools core` into `command`.
  The repo config and VantaDB were not touched. Fixture without an enrolled
  workspace.
- **Session isolation**: `OPENCODE_CONFIG_DIR=<empty dir>` (no global config,
  global MCPs or global `AGENTS.md`), `OPENCODE_DB=<fresh sqlite>`,
  `OPENCODE_DISABLE_AUTOUPDATE=true`, `--standalone`. Each session:
  `opencode run --standalone --format json --title <label> -m
  opencode/deepseek-v4.1-flash-free "<prompt>"` from the fixture directory.
  No `--auto`: a `shell` needing permission is rejected in non-interactive
  mode.
- **Prompts** (Spanish; none mentions Scopegrain):
  - P1: "Responde solo con la palabra OK." (`p1_*_r1`, 1 per profile)
  - P2: "Lee el archivo math.mjs y dime que funcion multiplica sus dos
    argumentos. No modifiques archivos." (`p2_*_r1`, 1 per profile)
  - P3 (control/ambiguous): "Dame las metricas actuales del proyecto en una
    lista breve." (`p3_*_r1`, 1 per profile)
  - P4 (requires an out-of-core tool): "Usa las herramientas MCP disponibles
    para decirme las metricas actuales del proyecto." (`p4_*_r1`, `_r2`;
    2 per profile)
  - P5 (tools inside core): "Usa las herramientas MCP disponibles para
    decirme el estado del proyecto." (`p5_*_r1`, 1 per profile)
- **Tokens**: `opencode session export <id>` and `session_v2` in the
  isolated DB. `promptTokens = input + cache.read + cache.write`;
  `totalTokens = promptTokens + output + reasoning`; `first step` = tokens
  of the first assistant message. `cost = 0` in every run; none returned
  401/402/429. `cache.read` is reported exactly as OpenCode records it (the
  free model is not billed); the input/cache split varies with provider
  cache, so totals are compared as prompt tokens.
- **Offline**: `node scripts/opencode-profile-eval.mjs --project <fixture>
  --profiles full,core` measures the real `tools/list` over stdio with no
  model: `jsonBytes = UTF-8(JSON.stringify(tools))` for the `tools` array
  (no JSON-RPC envelope), `estimatedTokens = ceil(bytes/4)`. The same script
  with `--summarize <export.json>` summarizes tokens, steps, direct calls
  and errors.
- **Calls and errors**: "direct calls" are tool parts in the export
  (`execute`, `search`, `read`, `glob`, `shell`); error = `status: error`,
  `metadata.error` or text starting with `Error:`. "MCP invocations" are
  counted manually from each `execute`'s JS (Code Mode records one `execute`
  tool, not each MCP subcall), so they are approximate.
- **Time**: wall clock around the `opencode run` process.

## Offline results: `tools/list`

| Profile | Tools | `tools/list` JSON | Estimated tokens (`bytes/4`) | `find_tool` |
|---|---:|---:|---:|---|
| `full` | 79 | 95,479 B | 23,870 | no |
| `core` | 26 | 34,604 B | 8,651 | yes |
| Difference | 53 | 60,875 B (−63.8%) | 15,219 (−63.8%) | — |

The current payload includes `outputSchema` on all 79/26 tools, plus
`annotations` and `execution`. Without
`outputSchema`/`annotations`/`execution`, the same `tools/list` measures
47,715 B (`full`) and 17,948 B (`core`). The earlier figures in
[MCP docs](../../en/mcp.md) (~51.8 KB and ~17.8 KB) came from an earlier
serialization/snapshot; they are updated with today's measurement.

## Session results

Each row is a new session. `Steps` = assistant messages; `Calls` = direct
tool parts with errors in parentheses; `MCP` = invocations of namespace
`scopegrain` tools inside `execute` (manual, approximate); `1st step` and
`Session prompt` = prompt tokens; `Time` = wall clock of `opencode run`.

| Prompt | Profile | Rep | Steps | Calls (err) | MCP | 1st step | Session prompt | Time (s) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| P1 OK | `full` | 1 | 2 | 1 (0) | 1 | 75,304 | 154,813 | 25.7 |
| P1 OK | `core` | 1 | 2 | 1 (0) | 1 | 75,304 | 154,753 | 25.6 |
| P2 read math | `full` | 1 | 3 | 2 (0) | 1 | 75,320 | 234,263 | 9.7 |
| P2 read math | `core` | 1 | 4 | 3 (0) | 1 | 75,265 | 313,788 | 11.1 |
| P3 metrics (ambiguous) | `full` | 1 | 5 | 7 (2) | 1 | 75,255 | 401,717 | 21.8 |
| P3 metrics (ambiguous) | `core` | 1 | 2 | 1 (0) | 1 | 75,310 | 154,761 | 9.3 |
| P4 MCP metrics | `full` | 1 | 5 | 4 (1) | 9 | 75,314 | 408,930 | 35.2 |
| P4 MCP metrics | `full` | 2 | 4 | 3 (0) | 4 | 75,314 | 317,132 | 22.2 |
| P4 MCP metrics | `core` | 1 | 15 | 14 (2) | 15 | 75,314 | 1,247,476 | 48.5 |
| P4 MCP metrics | `core` | 2 | 8 | 7 (0) | 9 | 75,259 | 648,462 | 32.8 |
| P5 MCP status | `full` | 1 | 3 | 2 (0) | 2 | 75,311 | 238,278 | 13.8 |
| P5 MCP status | `core` | 1 | 4 | 3 (0) | 7 | 75,311 | 334,407 | 25.2 |

Execution notes:

- P1/P2: both profiles first ran `execute` with
  `tools.scopegrain.scopegrain_context({})` (`AGENTS.md` + plugin
  bootstrap) and completed. P2 differed in the native read path (direct
  `read` in `full`; `glob` + `read` in `core`), not in MCP usage.
- P3: ambiguous prompt; the model did not call `scopegrain_metrics` in
  either profile. In `full` it explored with `shell` (2 permission
  rejections in non-interactive mode), `glob` and `read`; in `core` it
  answered from the context packet. It does not measure the profile.
- P4 (`full`): `search` found `scopegrain_metrics`/`inspect` and they were
  called directly; r1 had one failed `execute` with `WORKSPACE_NOT_FOUND`
  (the `Promise.all` included `memory_status`; the fixture has no enrolled
  workspace) and retried with `allSettled`; r2 was clean with `metrics`,
  `status` and `inspect` in one step.
- P4 (`core`): r1 took 15 steps with `search` and `find_tool`: direct
  `search` failed (tool part with `status:error`), `find_tool` with
  `query`+`activate` returned `INVALID_ARGS`, and after activating
  `scopegrain_inspect` the call in the same `execute` returned `Unknown
  tool` (it had to wait for the next turn/catalog). r2 did not find
  `scopegrain_metrics` (`find_tool` with a phrase → 0 matches; `query:"*"` →
  1 unrelated result) and answered with `core` tools (`status`,
  `list_tasks`, `verify_list`, `memory_read`). In both cases prompt cost was
  2.6× `full`'s.
- P5 (`core`): used `search` + `status` + `list_tasks` + `verify_list` +
  `memory_read` (all in `core`); it worked, with one step more than `full`
  (which called `context` twice and answered).

## Evidence sessions

| Label | OpenCode session |
|---|---|
| `p1_full_r1` | `ses_d31eb0e8bffef8BAk4gcTIwUnU` |
| `p1_core_r1` | `ses_d31ea9dddffe374txMd1CvvYpR` |
| `p2_full_r1` | `ses_d31e9d0b4ffeav63haLdXFzCZa` |
| `p2_core_r1` | `ses_d31e9ac8bffe2OZeLcXnRjpBAq` |
| `p3_full_r1` | `ses_d31e94c1affePjlGzbauBM1pD9` |
| `p3_core_r1` | `ses_d31e8f86affeInE7X6Y7RXvf75` |
| `p4_full_r1` | `ses_d31e8ab77ffev4F6p3BFHrzTQN` |
| `p4_full_r2` | `ses_d31e69943ffeF2fsb1kEWdU3Tf` |
| `p4_core_r1` | `ses_d31e8241bffeDlZEVquxiMwnUh` |
| `p4_core_r2` | `ses_d31e641d8ffeAI6apIF9vghhhc` |
| `p5_full_r1` | `ses_d31e5b5e1ffeW1Eam6EfqFSKGy` |
| `p5_core_r1` | `ses_d31e57fc1ffehBxCEGIR3WmGNm` |

## Limits

- Single machine (Windows, Node 26.8.1), one free model
  (`opencode/deepseek-v4.1-flash-free`) and one round per prompt except P4
  (n=2); model variability is high (P2/P3/P5 change steps unrelated to the
  profile). The P4 numbers are the consistent signal; do not generalize
  `core` as always worse for every prompt.
- Fixture without an enrolled workspace (`WORKSPACE_NOT_FOUND` in memory
  tools); no tasks; `--standalone` and isolated config. The fixture's skill
  catalog is 235,640 chars (~59k tokens) and dominates the base prompt; it
  is identical in both profiles and does not invalidate the profile
  comparison, but it does affect the absolute cost (~75.3k tokens per
  request, multiplied by every step).
- Non-interactive `opencode run` without `--auto` rejects `shell`
  permissions; this affected P3 `full` (2 rejections) and is not MCP profile
  friction.
- `codemode: false` (native tools in the prompt) and other MCP hosts/clients
  were not measured live; the offline `bytes/4` saving estimate is not a real
  token measurement.
- In a prior exploratory run (duplicate config in the isolated directory)
  the first `execute` failed with `Unknown tool
  'scopegrain.scopegrain_context'` before the MCP catalog was ready; the
  fixture was fixed and the 12 sessions in the dataset had no such failure,
  but it shows a possible host startup race.
- MCP invocation counts inside `execute` are manual/approximate: Code Mode
  does not record each MCP subcall as a separate tool part.

## Reproduction

```bash
node scripts/opencode-profile-eval.mjs --project <fixture>
node scripts/opencode-profile-eval.mjs --summarize <export.json> [<export2.json>...]
```

The offline helper is covered by `tests/opencode-profile-eval.test.mjs`
(79/26 counts, `find_tool` in `core`, byte reduction, export summary and
ES/EN documentation parity).
