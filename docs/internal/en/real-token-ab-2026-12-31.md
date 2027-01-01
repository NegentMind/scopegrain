<!-- translated-from: docs/internal/real-token-ab-2026-12-31.md @ 2026-12-31 -->
# Real token and cost A/B with a paid model (2026-12-31)

Pre-registered design before running the sessions; results and limits at the
end. Tasks `3fde81a8-fe4d-4937-89e2-460e00a28c97` (reduce injected
material/context) and `9e465b01-fbd4-4ada-a081-4009a862b935`
(context budgets/compression). Branch/worktree `spike/real-token-ab` (develop
base `70293b9e`). The main checkout and VantaDB were not touched.

## Summary

- **Actual total spend: USD 0.0370** across 12 paid sessions (authorised cap
  ~USD 2.00; cost read from `step_finish` and from `session_v2` in the
  per-session isolated DB). Paid model used:
  `openrouter/deepseek/deepseek-v4.1-flash-1214` (same DeepSeek V4.1 Flash
  1214 lineage, 1,048,576 context).
- **`3fde81a8` (injected material): supports the reduction.** The curated
  projection (1 skill) versus the full projection (316 skills) lowers the
  first request from 75,390 to 45,351 prompt tokens on average (-30,039;
  **-39.85%**) and the total session prompt from 612,341 to 358,317 (-41.48%),
  with **3/3 success in both arms** and no file changes. Mean billed cost did
  not drop in this sample (USD 0.0016 vs 0.0063) because real cost varies with
  provider cache hits and n=3; tokens do drop consistently.
- **`9e465b01` (opt-in compression): supports the token improvement with a
  surface limit.** In the two clean 2-step repetitions, the compressed tail
  lowers total prompt from 104,411 to 95,968 tokens (-8.09%) and maximum
  context bytes from 247,846 to 213,859 (-13.71%); the third compressed
  repetition drifted to 5 steps/266,666 tokens (auto-rejected shell request),
  so the arm mean rises to 152,867 (+46.41%): **it does not generalise with
  n=3**. **3/3 success in both arms**. Compression could only be exercised
  with a fixture-local MCP server that calls the same
  `assembleContextPacket`; the public MCP/CLI does not expose `compress`.

## Pre-registered design

### Model and budget

- Host: `opencode v2.7.0` (`@opencode/cli`), Windows, Node v26.8.1.
- Initially planned paid model: `opencode-go/deepseek-v4.1-flash`. The first
  attempt returned `401 api_key_expired` ("This API key has expired") with no
  tokens and no cost. The detector was fixed to stop on 401/402/403/429 and,
  before collecting data, the cheapest verified paid provider in the local
  catalog (`models.json`) was selected:
  `openrouter/deepseek/deepseek-v4.1-flash-1214` (input USD 0.01/M, output
  USD 0.06/M, cache read USD 0.00/M, context 1,048,576). Each session's real
  cost was read from `step_finish` and `session_v2`, not from the catalog
  estimate.
- Hard spend cap: USD 2.00 cumulative. Before each session the script
  estimates USD 0.15 or `1.5x` the largest observed cost (whichever is larger)
  and refuses to start if `spent + estimate > 2.00`. After each session it
  updates real spend and stops on any credentials/402/429/quota error.
- `n = 3` repetitions per arm in each experiment (12 sessions maximum), fresh
  isolated sessions: empty `OPENCODE_CONFIG_DIR` and temporary `OPENCODE_DB`
  per session, disposable git fixture outside the repo, without touching the
  main checkout, VantaDB or the owner's global configuration. Each session
  sets `OPENCODE_DISABLE_AUTOUPDATE=true` and prints no secrets.

### Experiment 1 (`3fde81a8`): injected material

- Arms: `full` = `host activate --host opencode --apply` with no selection
  (projects all 316 catalog skills, 82 agents, 38 commands, plugin and MCP);
  `curated` = same activation with
  `--entry "agent/*,command*,hook-gate*,mcp-config,skill/organic-driven-development"`
  (1 projected skill, same catalog of 316 under `.scopegrain/skills`, same
  agents/commands/plugin/MCP). Separate fixtures identical except for the
  folder name (README.md and math.mjs).
- Identical prompt in both arms (Spanish, no mention of Scopegrain):
  "Necesito cambiar la API de math.mjs para aceptar decimales, pero no se si
  es un cambio pequeno o requiere especificacion formal. No modifiques
  archivos: dime como abordarlo segun la guia del proyecto que corresponda y
  cita el nombre exacto de la skill que seguiste."
- Success: the answer cites `organic-driven-development` (expected skill) and
  mentions `math.mjs`, and the fixture files remain unchanged.

### Experiment 2 (`9e465b01`): opt-in worklog compression

- Starting finding: `compress: true` exists in `assembleContextPacket` but is
  not exposed by the public MCP/CLI; only `scripts/context-cost.mjs
  --compress` and tests exercise it. To run a real host A/B, a fixture-local
  MCP server (`scripts/real-token-ab-context-server.mjs`) exposes only
  `scopegrain_context` and calls the same `assembleContextPacket`; both arms
  use the same server and schema, changing only `SCOPEGRAIN_AB_COMPRESS`.
- Shared fixture: curated activation + 60 `progress` and 60 `activity` entries
  (last one `progress-59` with pending action "rename mul to multiply in
  math.mjs"), with `SCOPEGRAIN_AB_DEFAULT_TAIL=60` in both arms so the long
  tail activates compression (opt-in, `maxEntries=6`).
- Arms: `plain` (`SCOPEGRAIN_AB_COMPRESS=0`) vs `compressed`
  (`SCOPEGRAIN_AB_COMPRESS=1`). Identical prompt: "Usa el contexto del
  proyecto para revisar el ultimo registro de progreso. Responde en una sola
  linea con el titulo exacto del ultimo registro y la accion de codigo
  pendiente que indica. No modifiques archivos."
- Success: the answer contains `progress-59` and `multiply`, and the fixture
  files remain unchanged.

### Metrics and analysis

- Per session: first-request prompt tokens (`input+cache.read+cache.write`
  from the first `step_finish`), total prompt, output/reasoning, cache, real
  cost (`cost` from events and DB), wall-clock duration, steps, tools/errors,
  context bytes from the opt-in log (`SCOPEGRAIN_OPENCODE_USAGE_LOG=1`, max
  and request count), success and file changes.
- Per-arm aggregate: n, mean, minimum and maximum (no significance tests with
  n=3; observed dispersion is reported).
- Reproduction: `node scripts/real-token-ab.mjs --live --workdir DIR
  --model openrouter/deepseek/deepseek-v4.1-flash-1214 --n 3 --max-usd 2
  --out FILE`.

## Results

### Spend and sessions

- Actual total spend: **USD 0.03699953** (12 sessions; 0 in the failed
  `opencode-go` attempt with an expired key). Cap: USD 2.00. `step_finish`
  and `session_v2` costs match in every session.
- Success: **12/12** (6/6 `3fde81a8`, 6/6 `9e465b01`); fixture files unchanged
  in all 12 sessions.

| Label | Session | Steps | Tools (err) | First prompt | Total prompt | Output/Reas | Cost USD | Time s | Success |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `exp1_full_r1` | `ses_d3122d3d9ffeEKVYFRrIWTsHn0` | 7 | 13 (0) | 75,390 | 628,996 | 1,357/1,577 | 0.0025 | 60.5 | yes |
| `exp1_full_r2` | `ses_d3121e608ffeHL6V6VPDtnB5i2` | 7 | 13 (0) | 75,390 | 627,082 | 1,396/1,453 | 0.0014 | 46.6 | yes |
| `exp1_full_r3` | `ses_d31212c36ffeIw6NZb8p40GL3g` | 7 | 9 (0) | 75,390 | 580,945 | 1,189/1,814 | 0.0009 | 53.4 | yes |
| `exp1_curated_r1` | `ses_d31205ff8ffeval2E0H7Sh9nmQ` | 7 | 11 (0) | 45,357 | 370,080 | 1,650/1,111 | 0.0100 | 48.6 | yes |
| `exp1_curated_r2` | `ses_d311f9f99ffecwXrordjQ7SZtv` | 7 | 13 (1) | 45,357 | 398,498 | 1,217/2,040 | 0.0079 | 44.6 | yes |
| `exp1_curated_r3` | `ses_d311eedb1ffee0a8inpVPT3xQR` | 6 | 9 (0) | 45,338 | 306,373 | 1,161/1,896 | 0.0009 | 43.4 | yes |
| `exp2_plain_r1` | `ses_d311e3c7bffej37sCi3JlrFzf2` | 2 | 1 (0) | 45,328 | 104,401 | 94/262 | 0.0013 | 13.7 | yes |
| `exp2_plain_r2` | `ses_d311e095dffeSIxupoYIY0utv5` | 2 | 1 (0) | 45,328 | 104,407 | 63/296 | 0.0004 | 9.9 | yes |
| `exp2_plain_r3` | `ses_d311de14effeG6UsbdgbPxdJq1` | 2 | 1 (0) | 45,347 | 104,426 | 85/210 | 0.0068 | 10.6 | yes |
| `exp2_compressed_r1` | `ses_d311db7a2ffe4dhbRU0t4TQes6` | 5 | 5 (1) | 45,328 | 266,666 | 334/496 | 0.0007 | 25.1 | yes |
| `exp2_compressed_r2` | `ses_d311d54d0ffep0XzmRHpMbaE9b` | 2 | 1 (0) | 45,347 | 95,979 | 96/274 | 0.0027 | 10.9 | yes |
| `exp2_compressed_r3` | `ses_d311d2a70ffeQUiwZeWZLoGI6Y` | 2 | 1 (0) | 45,347 | 95,956 | 65/228 | 0.0015 | 10.3 | yes |

### Per-arm aggregate (mean; min-max)

| Experiment:arm | n | Success | First prompt | Total prompt | Cost USD | Time s | Steps | Tools (err) | `contextBytesMax` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `exp1:full` | 3 | 3/3 | 75,390 | 612,341 (580,945-628,996) | 0.0016 (0.0009-0.0025) | 53.5 | 7.0 | 11.7 (0) | 443,178 |
| `exp1:curated` | 3 | 3/3 | 45,351 (45,338-45,357) | 358,317 (306,373-398,498) | 0.0063 (0.0009-0.0100) | 45.5 | 6.7 | 11.0 (0.3) | 281,088 |
| `exp2:plain` | 3 | 3/3 | 45,334 (45,328-45,347) | 104,411 (104,401-104,426) | 0.0028 (0.0004-0.0068) | 11.4 | 2.0 | 1.0 (0) | 247,846 |
| `exp2:compressed` | 3 | 3/3 | 45,341 (45,328-45,347) | 152,867 (95,956-266,666) | 0.0016 (0.0007-0.0027) | 15.4 | 3.0 | 2.3 (0.3) | 221,754 |

### Honest reading

- **First request (`3fde81a8`)**: the token saving is consistent and nearly
  deterministic (75,390 vs 45,338-45,357; -39.85%). It is the main signal for
  reducing injected material; total prompt also drops (-41.48% on average)
  with equivalent steps (7.0 vs 6.7) and no success loss (3/3 vs 3/3).
- **Cost (`3fde81a8`)**: contrary to what tokens alone suggest, observed mean
  billed cost was not lower for `curated` (0.0063 vs 0.0016 USD). Individual
  steps show real cost per request depends on provider cache hits
  (`cache.read` and `input` tokens are billed very differently) and execution
  order may have warmed the cache for `full`; with n=3 and total spend of a
  few cents, no monetary saving is concluded on this provider. If the catalog
  tariff holds, lower tokens do reduce theoretical cost.
- **Compression (`9e465b01`)**: the compressed packet removes ~33.9 KB /
  ~8.4k tokens per request in the two clean 2-step repetitions (total prompt
  104,411 -> 95,968; -8.09%), and the answer preserves `progress-59` and the
  `rename mul to multiply` action (3/3 vs 3/3). Repetition
  `exp2_compressed_r1` took 5 steps and one auto-rejected shell request
  (`Get-Content '.scopegrain\memory\progress.jsonl' -Tail 3`), raising its
  prompt to 266,666 tokens and the arm mean to 152,867 (+46.41%): with n=3
  model variance dominates the mean and **the arm mean must not be cited as
  an improvement**; the valid comparison is by equivalent session.
  `exp1_curated_r2` also had one tool error (auto-rejected shell).
- **Total cost**: USD 0.037; `opencode-go` credential errors cost 0 and
  produced no tokens.

## Conclusion on the tasks

- **`3fde81a8`**: real measurement supports the offline/curated projection
  improvement: less injected material strongly reduces real prompt tokens
  (-39.85% first request, -41.48% session) without degrading success (n=3).
  There is no monetary saving evidence on this provider due to cache variance
  (n=3); more n or cache-controlled cost measurement is needed. The A/B
  covers the curated skill projection; budget warnings and the
  `packetBudgetTokens=16000` ceiling remain offline-only validated (the host
  does not pass `tokenBudget` by default).
- **`9e465b01`**: real measurement supports opt-in compression (~8.4k
  tokens/request and ~33.9 KB context saved in the clean case, 3/3 success),
  but **it does not reduce the prompt if the model takes extra steps** and is
  not actionable from the host today: `compress: true` is not exposed by the
  public CLI/MCP. Closing the task contract still requires deciding the
  opt-in wiring (e.g. flag/env) and repeating the A/B with larger n; usable
  budgets (`reserve=2048`, `ratio=0.6`) still have deterministic offline
  evidence only.

## Limits

- n=3 per arm, one model (`deepseek-v4.1-flash-1214`), one provider
  (`openrouter`), one Windows machine; high variance in steps and provider
  cache. No significance tests are computed and nothing is generalised.
- Real cost per request varies with `cache.read`/`input` and is not
  proportional to total tokens alone; total spend (USD 0.037) is far below the
  USD 2.00 cap.
- Experiment 2 uses a fixture-local MCP server
  (`scripts/real-token-ab-context-server.mjs`) because the public server does
  not expose `compress`; it calls the same `assembleContextPacket` and only
  the flag differs between arms. It does not measure the full public MCP
  transport.
- The fixture enrols no workspace or VantaDB; VantaDB (frozen and optional)
  was not tested. Prompts do not use `--auto`; shell permission requests are
  auto-rejected (affected `exp1_curated_r2` and `exp2_compressed_r1`).
- The expired `opencode-go` key is documented as a provider operational limit;
  no credentials or costs were invented.
