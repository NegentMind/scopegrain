<!-- translated-from: docs/internal/verification.md @ 2026-12-29 -->
# Verification

> English translation. The canonical Spanish document is
> [`../verification.md`](../verification.md); the Spanish text prevails if they diverge.

## Current Status

The post-roadmap local operational evidence comes from files generated
under `.scopegrain/reports/` dated 2026-11-30.
`.scopegrain/` is Git-ignored: those files do not travel with a clone
and are not reproducible repository evidence. The table below copies
only the verified summary, without personal paths and without turning
that local evidence into a remote gate.

| Local check | Copied result | Honest limit |
| --- | --- | --- |
| Full Node suite (CI run 52262287716, 2026-12-28) | **Green** across Ubuntu/Windows x Node 22/24; Ubuntu Node 22: 3594 tests, 3586 pass, 0 fail, 8 skipped (platform-only skips); coverage gate 79 lines / 83 branches, eval parity, package tarball gate, viewer lane and moderate dependency audit all pass | Fresh complete executable matrix at `cae6bd36`; see release-candidate block below. Local `test:smoke` 313/313 and focused suites passed on the same tree; local full suite was not rerun to completion after the final narrow test fixes |
| Lint and typecheck | `npm run lint:core`: **0 errors, 0 warnings**; `npm run typecheck:core`: **0 errors**; viewer lint and typecheck: **0 errors** (2026-12-28) | Verified locally and in CI run 52262287716; the earlier 10 lint and 88 checkJs errors were resolved by tasks 805/809 |
| Local `doctor` | summary **52 ok / 0 warnings / 0 failures**, status `ready` (2026-12-28) | Local state after `init --repin --apply` and `update --reconcile --apply` (ignored `.scopegrain/` only; tracked tree clean). The two legacy evidence warnings are accepted only by the explicit exact-count baseline (167 verification / 94 review-independence) in `.scopegrain/state/doctor-baseline.json`; `rule-lint` and AgentShield findings were fixed at source, and discovery policy is 8/5000. `docs-cli-drift` is ok. This is one machine health, not portable certification |
| Scripted quickstart E2E | `elapsedMs` **8170** (**8.17 s**), init applied, Devin/OpenCode hook-gates installed (2 files per host) and final task in `CLOSE` revision 6 | Scripted measurement in a disposable fixture; neither human onboarding time nor external validation |
| Paired benchmark v1 | OpenCode executor (SubQ 1.4) executed on 2026-12-17: **60/60 runs (30 pairs), saturated 30/30 in both arms**; no published claim | Saturation cannot discriminate outcome quality. The Devin executors remain blocked (API credential absent, CLI without `--confirm-spend`). Raw record in `eval/benchmarks/v1/results.json` |
| Paired benchmark v2 | OpenCode executor (SubQ 1.4) executed on 2026-12-17: **60/60 runs (10 scenarios x 2 arms x 3 repetitions), saturated 30/30 per arm**; no published claim | Bootstrap CIs for tokens, iterations and duration cross zero: the harness is not claimed to cost more or less. Detail in `eval/benchmarks/v2/REPORT.md` |
| Minimal internal benchmark (432) | `node eval/benchmarks/mini/runner.mjs run --executor reference` exit 0: **12/12 runner-verified PASS** (6 pairs, `bothPass: 6`), 2026-12-12 | **Simulated deterministic** reference executor (`model: null`): it measures harness plumbing and literal per-arm figures (attempts/rework, available bytes with a declared `utf8-bytes/4` estimate, durations); it measures no real model's improvement. Detail and limits below |
| Evidence audit (B4) | `node eval/audit/evidence-audit.mjs --project .` over the real registry, 2026-12-18: **822 readable tasks (0 malformed)**, **1110 checks**, **20 carrying a verify-run reference (1.8%)**, **20/20 bound to committed evidence, 0 invalid**; reviews **417 registered / 215 legacy** (66.0%); **190 tasks without verification or review** | Read-only measurement of local state (`.scopegrain/` is git-ignored and does not travel with a clone); it is not a gate and does not prove a documented command reproduces from a clean clone |
| Context efficiency (B5) | `node eval/benchmarks/context/measure.mjs`: real catalog 507 entries/37 aliases; eager index **1421 (minimal) / 13741 (core) / 62967 (full) estTok** - full exceeds the declared 16000 ceiling and is trimmed to **15853 estTok (123/507 entries)** under budget. Session packet: **992 / 1038 / 1103 estTok** on an initialized fixture (under the 7000 ceiling), but **6821 / 6866 / 6933 estTok measured on THIS repository** (within the revised 7000 ceiling after the owner decision of 2026-12-21; previously 5000 and exceeded; the packet measures 509 mounted-catalog entries: 507 from the manifest + two project overlay rules). Versioned raw record in `eval/benchmarks/context/results.json` | `estimatedTokens` is the local `utf8-bytes/4` heuristic, not the provider tokenizer. The fixture-vs-real-repo difference is task, session and worklog content: under the 5000 ceiling the real repo exceeded it and declared so; the owner decision of 2026-12-21 revised it to 7000 and the current snapshot fits |
| Multi-session continuity (B2) | Real pilot 2026-12-18, 1 scenario x 2 arms x 3 segments (`c01-amounts`, OpenCode v2.3.2 / SubQ 1.4): **2/2 runs with runner-verified success**; tokens 167 697 (baseline) vs 268 381 (harness); iterations 22 vs 42; rework 13 vs 6; duration 252 s vs 282 s | Saturated with n=1 scenario: it does not discriminate and no claim is published. Rework is a lower bound extracted from tool events. In the harness arm the 480 `.scopegrain` files persisted across segments; the agent did not modify them in this pilot |
| External pilot | **inconclusive** | The documentation package exists, but there are no external participants, field metrics or validation/refutation report |

Do not sum scoped runs or historic results. The figures above are dated
outputs from one maintainer machine; a release requires fresh execution
of the gates declared in the runbook.

No product evaluation establishes that Scopegrain improves agent outputs.
The recorded evidence covers internal harness mechanics and scoped
verification checks; it does not measure output quality, productivity,
correctness or end-user outcomes.

On this page, `(self-run)` means executed by the project team; it is not
independent validation or an endorsement by the host vendor.

### Release candidate 0.2.0 (2026-12-28)

- **Fresh complete suite (CI):** GitHub Actions run `52262287716` at
  `cae6bd36` is green across Ubuntu/Windows x Node 22/24, the coverage
  gate (79% lines / 83% branches), eval parity, viewer lane, package
  tarball gate and moderate dependency audit. The Ubuntu Node 22 cell
  reported 3594 tests: 3586 pass, 0 fail, 8 platform skips.
- **Local checks on the release tree:** `lint:core` and
  `typecheck:core` exit 0; `generate-docs --check` exit 0; viewer
  lint/typecheck, **436/436 tests** and build pass; `test:smoke`
  **313/313**; focused suites for CLI, renderer/shim, win32 parity,
  discovery, doctor baseline and worktree pass; `npm pack
  --ignore-scripts` produces `negent-mind-scopegrain-0.2.0.tgz`.
- **Audits:** root `npm audit --audit-level=moderate` exit 0 (one low
  advisory below the gate); viewer audit found 0 vulnerabilities; the
  public-repository secret scan found only synthetic test fixtures in
  history/tree.
- **Doctor:** `ready` with 52 ok / 0 warnings / 0 failures using the
  explicit legacy baseline (167 verification / 94 review-independence)
  and discovery policy 8/5000.
- **Honest limit:** local full `npm test` was not rerun to completion on
  this final tree after the last two test-fixture fixes; the fresh
  complete matrix evidence is CI run `52262287716`, and the pre-push
  smoke plus focused suites ran locally. The signed release tag re-runs
  the full suite from the tagged tree.

### Local verification 2026-12-29 (post 0.2.1)

- **Full Node suite:** `npm test` (Windows, Node v26.8.1, `--test-concurrency=4`)
  ran 3603 tests: 3600 pass, 1 fail, 2 skipped, `duration_ms 1587854.28`
  (1588.7 s wall). The single failure was a fixture regression in
  `tests/resource-boundaries.test.mjs` (the fixture omitted the native
  projection doctor validates): fixed with `includeNative: true` and
  re-verified in isolation (13/13 pass). The previous recorded full run in the
  stabilization section took `1790812.52 ms` (1790.8 s) for 3589 tests, so the
  current suite is ~11% faster in wall time with 14 more tests.
- **Acceleration applied (tests only plus one fsync branch):** test fixtures
  set `SCOPEGRAIN_TEST_FAST_IO=1` to skip per-file fsync in
  `writeFileExclusive` (the dedicated durability test does not import helpers
  and still exercises real fsync), `tests/helpers.mjs` shares bootstrap
  templates across processes keyed by an input fingerprint, `bootstrappedCtx`
  omits native projections by default (opt-in `includeNative`) and tests that
  do not read the projected snapshot use
  `bootstrappedMiniCtx`/`bootstrappedMetaCtx`.
- **Focused checks:** `docs-cli-drift` (ES/EN, links and counts),
  `docs-cli-drift-surface`, `foundation`, `ecc-root-docs-resources`,
  `skills-manifest` and `structure` -> 89 pass, 0 fail; `resource-boundaries`
  after the fix -> 13 pass, 0 fail; `node scripts/generate-docs.mjs --check`
  -> `generated documentation is up to date`.
- **Real OpenCode v2.6.7 on VantaDB (self-run):** `opencode debug config`
  loaded the merged root + `.opencode/opencode.jsonc` config;
  `opencode debug agents` resolved 100 agents (builtins + `scopegrain-*` +
  `vanta-*`); `opencode mcp list` showed `scopegrain` connected alongside
  legacy MCPs; two real `opencode run` sessions (`scopegrain-reviewer` and
  `scopegrain-lead` agents, Code Mode) invoked `scopegrain_status`
  (`needs-attention`, 49 ok / 2 warnings / 0 failures, enrolled workspace) and
  `scopegrain_skills_status` (`indexState=fresh`, 1039 skills, 653 ok,
  386 shadowed, 0 invalid). Evidence in the VantaDB project
  `.scopegrain/evidence/opencode-validation-2026-12-29.md`.

### OpenCode host hardening (2026-12-31)

- **Live check on `opencode v2.7.0` (Windows, disposable fixtures, free model):**
  details and limits in
  [opencode-host-harden-validation.md](opencode-host-harden-validation.md).
  Observed: real `permission.evaluate` for edit/shell, `event.effect`/
  `event.message` mutation with effective denial, `tool.execute.before`,
  `session.hook("context")` with a mutable `system`; `--min-risk high` reached
  the installed bridge (`RISK_MIN_RISK = "high"`) and the real gate allowed a
  write inside `src` while denying one outside scope; the
  `scopegrain-reviewer` agent exposed 49 read-only MCP tools and 0 of the 30
  mutating ones with the prefixed `scopegrain_scopegrain_*` rules (the
  unprefixed rules matched nothing against the real
  `scopegrain_scopegrain_note_create` action); a `setup()` that throws leaves
  the plugin unloaded (`WARN failed to load plugin`) while the session
  continues (plugin-startup fail-open).
- **Deterministic tests:** `tests/security-wave-tool-risk.test.mjs` (CLI
  `--min-risk` -> installed bridge, precedence and `INVALID_ARGS`),
  `tests/security-wave-readonly-mcp.test.mjs` (prefixed actions against WRITE
  annotations, normal profile without denies),
  `tests/opencode-host-harden.test.mjs` (ES/EN claim guards and CLI surface)
  and the rest of the focused OpenCode host suite. `npm run lint:core`,
  `npm run typecheck:core`, `node scripts/generate-docs.mjs --check` and
  `node scripts/check-doc-claims.mjs` green.

### Context budget, compression and memory isolation (2026-12-31)

- **Offline portions of `3fde81a8` and `9e465b01` (VantaDB out of scope):**
  the usable-budget defaults (`reserve=2048`, `ratio=0.6`) and compression
  default (`maxEntries=6`) were exported; the default index ceiling reads
  `packetBudgetTokens` from policy (`16000`); the `packetBudgetTokens`
  warning is no longer suppressed by another warning, and an explicit or
  window-derived budget still exceeded after trim emits a visible warning.
  `scripts/context-cost.mjs` records the defaults and accepts
  `--reserve-tokens`, `--budget-ratio` and `--index-budget`.
- **New deterministic tests:** `tests/context-wave-budget.test.mjs`,
  `tests/context-wave-compression-tiering.test.mjs` and
  `tests/context-wave-memory-isolation.test.mjs` -> **14 pass, 0 fail**
  (`node --test` on the three files; Windows, Node v26.8.1). Reproducible
  packet fixture (12 entries x 3000 B): **10423 estTok before, 5637 after
  with `compress: true` (delta -4786, -45.92%)**; index fixture (40 advanced
  skills, ceiling 400): **3599 estTok unbounded, 400 bounded with 5/42
  entries and a ceiling warning (-88.89%)**; both assert before/after through
  `compareContextCost`. They also cover adaptive-trim tier order, the
  warning-coexistence regression, active/archive worklog tiers, local
  per-project log isolation and pure project-identity namespace derivation
  with no enrollment, binary or VantaDB spawn.
- **Focused suites (15 files: 3 new + 12 existing):** context,
  `packet-budget`, `context-explain`, `context-measure`,
  `context-workspace-degradation`, `cli-context-parity`, `worklog-rotation`,
  `memory-rules` and docs drift -> **135 pass, 0 fail**
  (`duration_ms 110763.88`). Additional run
  `core-perf-context-structure` + `taskdoc-planrun-context` + `cli-audit` ->
  **27 pass, 0 fail**; `feynman-wave-scorecard` -> **3 pass, 0 fail**.
- **Checks:** focused `eslint` on touched files -> exit 0;
  `npm run typecheck:core` -> exit 0; `node scripts/generate-docs.mjs --check`
  -> generated docs up to date; `node scripts/check-doc-claims.mjs` -> ok.
  `npm run lint:suite` -> 0 errors (2 pre-existing unrelated warnings);
  `npm run lint:core` -> 1 unrelated error in `src/core/doctor.mjs:20`
  (restricted import from another lane, untouched in this wave).
- **Honest limits (updated 2026-12-31):** the real paid-model A/B was later run
  in [real-token-ab-2026-12-31.md](real-token-ab-2026-12-31.md): 12 OpenCode
  v2.7.0 sessions with `openrouter/deepseek/deepseek-v4.1-flash-1214`, total
  spend USD 0.037, 3fde81a8 first request -39.85% and 9e465b01 compression
  -8.09% in clean 2-step sessions (with one 5-step outlier); compression was
  only exercised with a fixture-local MCP server because the public CLI/MCP
  does not expose `compress`, and budgets still have deterministic offline
  evidence. VantaDB stays frozen and optional: `memory_recall`
  and global pools were not tested against a real backend; namespace tests
  are pure functions and the docs keep stating that a namespace is not an
  ACL. `src/mcp/server.mjs` was untouched (no MCP schema change in this
  wave).

### Final technical stabilization (task 799, 2026-12-21)

- **Full suite:** `npm test` -> exit 0; literal reporter output:
  `tests 3589`, `pass 3587`, `fail 0`, `cancelled 0`, `skipped 2`
  (Windows, Node v26.8.1, `--test-concurrency=4`; the 2 skips are POSIX
  gate wrappers not executable on win32). Zero declared flakes. The
  `duration_ms` and raw log of the HEAD run are attached in
  `.scopegrain/evidence/f6-suite-doctor-literal-output-r2.md` and
  `.scopegrain/evidence/f6-suite-doctor-full-suite-r2.log`.
- **Stabilization applied (tests and docs only):**
  `tests/pbt-support.mjs` replaces `fast-check` with a local deterministic
  generator (fixed seeds and `numRuns`; fails when a predicate returns a
  non-boolean or a Promise); `tests/api-scan-cache.test.mjs` injects a
  clock instead of sleeping; `tests/gate-bridge-hardening.test.mjs` uses
  the documented `evaluateAll` seam with a wide deadline for its 9 real
  paths (the CLI extract+emit coverage for >8 paths is declared as a
  limit: covered via the module seam and via the CLI in subcases
  1/644(2)/3); `tests/task-registry-coherence.test.mjs` polls ctime until
  it advances with a bounded timeout before rewriting;
  `docs/internal/legacy-rules-mapping.md` (ES/EN) regenerates the lazy table from
  the real tree; `tests/foundation.test.mjs` mirrors
  `docs/ecc-agents-skills-inventory.json` in `package.json` and
  `tests/cli-modularization.test.mjs` counts content lines (excluding the
  trailing newline).
- **Declared environment limit:** the repo `node_modules` is empty; this
  run resolved the MCP runtime dependencies (`zod`,
  `@modelcontextprotocol/sdk`) from the machine's parent `node_modules`.
  PBT no longer requires `fast-check` or devDependencies, but a clean
  clone needs `npm ci` or those runtime dependencies installed for the
  MCP lane.
- **10k scale and retention:** `node --test
  tests/tasks-registry-scale.test.mjs tests/journal-retention.test.mjs
  tests/telemetry-retention.test.mjs tests/journal-derived-gc.test.mjs
  tests/worklog-rotation.test.mjs` -> exit 0: 43 tests, 43 pass, 0 fail,
  0 skipped; the 10k task registry and the plan registry pass with no
  warm re-reads (deterministic hits/misses; 10k/1k ratio below the cap of
  40). Literal duration and bound verify-run are in evidence r2.
- **Default retention reviewed:** `policy/operation-limits.json` keeps
  `journalRetention` and `derivedGc` TTLs at `null`: nothing is purged by
  default, the journal archives intact and never deletes evidence
  (`journal-retention.test.mjs`, `journal-derived-gc.test.mjs`); without
  an explicit policy `src/telemetry/retention.mjs` returns `null` and
  purges nothing (`telemetry-retention.test.mjs`); worklog rotation derives
  `maxActiveLines = 1000` (`worklog.MAX_TAIL`) and the session TTL from
  `budgetDefaults.maxDurationMinutes` (120 min)
  (`worklog-rotation.test.mjs`). No policy change: the reviewed defaults
  are the safe ones.
- **Doctor:** after `node bin/scopegrain.mjs update --project . --apply`
  and `node bin/scopegrain.mjs update --project . --reconcile --apply`
  (ignored local state only; 0 tracked changes),
  `node bin/scopegrain.mjs doctor --project .` -> `status:
  needs-attention`, summary `{ok:47, warnings:10, failures:0}`. The 10
  declared warnings are: `rule-lint` (27 advisories), `docs-cli-drift`
  (historical references/counts), `agentshield-diagnostic`
  (informational), `verification-evidence` (167 legacy),
  `review-independence` (94 legacy), `discovery:SCAN_TRUNCATED`,
  `discovery:SCAN_PARTIAL_DEPTH`, `manifest fingerprint changed since
  init` (suggested repair `init --project . --repin --apply`), `stale
  decision: discovery.fingerprint` and `stale decision:
  verification.commands`. In that historical run `update --reconcile` did
  not re-pin discovery (`changedDiscovery:true`,
  `discoveryDiff.stale:true`); since task 804 `update --reconcile` does
  execute the re-pin.
- **Outside `npm test`:** `npm --prefix viewer test` -> 41 files, 436
  tests pass; `node --test tests/eval/golden.test.mjs
  tests/eval/*.test.mjs` -> 40 pass; `node scripts/generate-docs.mjs
  --check` -> generated docs up to date. Bound verify-runs are in evidence
  r2.

### Minimal internal benchmark (task 432, 2026-12-12) - first real run, declared simulated executor

The v1 paired benchmark is still blocked (above). Task 432 defines and
already executes its minimal internal version in `eval/benchmarks/mini/`:
six frozen small tasks (3 `bugfix`, 3 `feature`), each in two separate
temporary workspaces — `baseline` (plain fixture) and `harness` (fixture
plus `scopegrain init --defaults --apply`). The runner, never the
executor, decides PASS (acceptance exit 0 plus protected files intact by
SHA-256) and also measures each fixture's pristine failure.

Exact repeat command:

```powershell
node eval/benchmarks/mini/runner.mjs run --executor reference --out eval/benchmarks/mini/results.json
node --test tests/eval/benchmark-mini.test.mjs   # 10 pass, 0 fail (44.4 s on the first run)
```

First real run (2026-12-12, window 02:55:49–02:56:14 UTC, Node v26.8.1,
Windows); the raw JSON is archived at `eval/benchmarks/mini/results.json`:

| Literal measurement (method) | `baseline` | `harness` |
| --- | --- | --- |
| Runner-verified PASS (acceptance + protected files) | 6/6 | 6/6 — paired `bothPass: 6` |
| Attempts / rework (`attempts`, `rework = attempts − 1` as reported by the executor) | 6 / 0 | 6 / 0 |
| Material available at executor start (prompt + bytes of every workspace file) | 446–651 B/task, 3370 B total | 1,979,059–1,979,280 B/task, 11,875,090 B total (dominated by the `init` snapshot) |
| Token estimate for that material (`ceil(bytes/4)`, declared, not measured) | 844 total | 2,968,775 total |
| Scopegrain `init` (wall clock, harness only) | — | 2,949–4,298 ms/task, 19,723 ms total |
| Real executor tokens | `null` / `unavailable` in all 12 runs | `null` / `unavailable` in all 12 runs |

Honest limits: the local executor is a **simulated deterministic
reference** (`deterministic-simulated`, `model: null`) that applies the
corpus-declared solutions — it substitutes a model and measures no
model's correctness, productivity or output quality, with or without
Scopegrain discipline; that step is the real-model v1 benchmark. The
token estimate measures **available** material, not material read or
consumed. Both arms' `rework: 0` is a construction property of the
reference (a single application), not a comparison. Six fixture tasks
on one machine; durations are a single pass. No network and no external
participants: the external pilot remains its own task. Full procedure
and limits in
[`eval/benchmarks/mini/README.md`](../../../eval/benchmarks/mini/README.md).

### Paired benchmark v1/v2 (2026-12-17) — real runs, saturated result

Last canonical run per command and date (raw records versioned under
`eval/benchmarks/`, never hand-edited):

```text
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v1/results.json   # 2026-12-17
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json   # 2026-12-17
node eval/benchmarks/v2/analyze.mjs --results eval/benchmarks/v2/results.json                                                                      # 2026-12-17
```

- **v1:** 30 scenarios x 2 arms = 60 runs; success **30/30 in `harness` and
  30/30 in `baseline`**. Saturation does not support a superiority
  judgement; only the paired token/iteration deltas are recorded.
- **v2:** 10 scenarios x 2 arms x 3 repetitions = 60 runs; the same
  saturated result (30/30 per arm), with bootstrap CIs for tokens,
  iterations and duration crossing zero.
- Model `subq/subq-savant-1.4` with OpenCode v2.3.2. The executor identity
  is attested in the executor header and the host environment; it is not
  embedded in `results.json`.
- **No improvement claim is published:** these are real, saturated runs for
  that model and corpus. Detail and limits in
  [`eval/benchmarks/v2/REPORT.md`](../../../eval/benchmarks/v2/REPORT.md).

The measurement standard (principles, instruments per dimension and the
"no claim" rule) lives in
[`eval/benchmarks/README.md`](../../../eval/benchmarks/README.md).

### Own benchmarks B2/B4/B5 (2026-12-18) — new instruments

Three own instruments complete the dimension -> instrument table of the
measurement program. All three have unit tests that never call a model; only
B2 needs a model for its real run.

- **B2 - multi-session continuity** (`eval/benchmarks/continuity/`): three
  interrupted sessions per run. Session 1 states a hidden requirement inside
  a long brief; sessions 2 and 3 must resume from disk and apply it. Arms
  `harness` (resumable `.scopegrain`) and `baseline` (files only); the runner
  decides success from final acceptance and protected files, and records a
  deterministic checkpoint of what persisted after every segment. Metrics:
  final success, tokens, iterations, duration and rework (repeated
  reads/rewrites, a declared lower bound). Real pilot on 2026-12-18 with 1
  scenario x 2 arms x 1 repetition: both runs succeeded (saturated, no
  claim); detail and limits in `eval/benchmarks/continuity/REPORT.md`.
- **B4 - evidence reproducibility** (`eval/audit/evidence-audit.mjs`):
  read-only audit of the real task registry. Deterministic JSON + markdown;
  never a gate (exit 0 except input errors). Figures on this machine on
  2026-12-18: 822 readable tasks, 1110 verification checks, 20 bound to an
  executed `verify-run` (1.8% of all checks, 100% of the 20 references
  resolved as committed, 0 invalid), 417 registered reviews vs 215 legacy
  (66.0%), and 190 tasks without `verification` or `review`. Limit: it
  measures the local registry, which does not travel with a clone, and does
  not prove documented commands reproduce.
- **B5 - context efficiency** (`eval/benchmarks/context/measure.mjs`):
  measures `estTok` of the eager index and the session packet per profile
  (`minimal`/`core`/`full`) and per section with the existing APIs
  (`resolveEccSelection`, `catalogFiles`, `assembleContextPacket`) and the
  local `utf8-bytes/4` estimator. Declared ceilings: 7000 intake (revised
  from 5000 by owner decision 2026-12-21) and 16000 index; exceeding one
  produces an explicit warning, never a silent truncation. Real catalog (507
  entries, 37 aliases): index 1421 / 13741 / 62967 estTok; `full` exceeds the
  ceiling and with a 16000 budget stays at 15853 estTok with 123/507 entries.
  Session packet on a fixture project: 992 / 1038 / 1103 estTok per profile;
  on THIS repository, 6821 / 6866 / 6933 estTok per profile, within the
  revised 7000 ceiling. Limit: it is a token heuristic, not the provider
  tokenizer.

### OpenCode V2 native pilot (2026-11-23) — validated in a real session (self-run)

Run against a real `opencode v2.3.2` (`@opencode/cli` distribution,
node v26.8.1, Windows 10.0.26200) in this project at commit `fd347dd`, plus
an isolated fixture `%TEMP%\opencode\sg-oc-cert` created and deleted in the
same session. The evidence comes from the installed binary, not from test
fixtures.

| Procedure step | Observed result |
| --- | --- |
| 1. Isolated setup | `host activate --host opencode --apply`: 89 `create` destinations, 0 conflict, 1 `skipped` (the `opencode.jsonc` manual merge). The isolated fixture with `hosts:["opencode"]` produced the same result and was used for steps 5 and 6 |
| 2. Discovery (skills and subagents) | 15/15 `scopegrain-*` subagents resolved by `opencode debug agents`; 74 visible `scopegrain-*` skill IDs — 44 from `.opencode/skills` and 30 that only exist as Antigravity command bridges under `.agents/skills` |
| 2. Discovery (commands) | `/scopegrain-status` run from the TUI composer expanded the alias bridge cleanly (`status` → `report-status`, snapshot `69e32254…33e2` verified against `catalog.json`, loader `scopegrain context` available). The `/` autocomplete is capped by the TUI (a list of ~10), so the 30 command files (observed 2026-11-23) were not enumerated on screen: what is verified is real dispatch |
| 3. Invocation | the `scopegrain-unified-review` skill loaded live — the `skill` tool reported the base directory `.../.opencode/skills/scopegrain-unified-review`, proving precedence; `scopegrain_status`, `scopegrain_catalog_list` and `scopegrain_list_tasks` invoked over MCP |
| 4. Denials | in `scopegrain-reviewer` the `edit` and `shell` tools do not exist in the child context (they do not ask for approval: they are absent) and `fs`/`child_process` imports were denied by the loader; all six Scopegrain local-write tools and the notion/todoist/tui/chrome-devtools/playwright/argus MCP writers stay reachable |
| 5. Interruption and resumption | in the fixture: task `6897a2f6…9e7d` (PLAN, revision 0) and session `adfc2adb…ff94` (limit 20). One operation was recorded (`used=1`, `revision=1`). A stale-revision append failed with `REVISION_MISMATCH` and an `edit` action in PLAN with `SESSION_ACTION_DENIED`; in both cases the session file stayed **byte-identical** (sha256 `91743f93…45a6`). Two consecutive `session resume` calls returned `used=1`, `remaining=19` without rewriting the file; `task show` kept PLAN/revision 0 with a single `created` history event |
| 6. Cleanup | `uninstall --project <fixture> --apply`: 235 files deleted, 103 directories removed, 0 issues, 2 divergent `leftBehind`. The sha256 of `~/.config/opencode/opencode.json` was **identical before and after** (`E8C00D62…428A`) and no `scopegrain`/`sg-oc-cert` artifact appeared in the global configuration tree; the fixture was deleted entirely (0 files left) |
| 7. Evidence | this record plus the tables in this section |

Literal counts observed (2026-11-23): `scopegrain_status` → `ok=30, warnings=4,
failures=438`; catalog → 132 entries and 32 aliases; tasks → 76 records and
0 malformed; `scopegrain_mcp_inventory` → 33 tools, 27 `read-only` and 6
`local-write` (`next_task`, `task_meta`, `task_disposition`, `memory_add`,
`goal_create`, `goal_transition`).

Step 6 finding: `uninstall` derives its deletion set from the **current**
configuration, not from the journal of what was generated. After narrowing
`hosts` to `["opencode"]` post-init, 532 native proposals of the removed
hosts, `CLAUDE.md` and the task record survived and needed a manual second
pass. That is not a defect on the normal path (init with the final host
set), but it is a limit to document before reusing a fixture across hosts.

Tests run alongside this pilot: `native-adapters`, `host-activation`,
`host-cli`, `doctor` and `docs-cli-drift` → 61 pass, 0 fail; `npm run
test:smoke` → 215 pass, 0 fail. `doctor` keeps 438 failures: 436
`generated` plus `upgrade` and `host-fragments`, all from the
`0.1.0 -> 0.1.1` drift in `.devin`/`.agents`; `opencode:v2` stands at
`89 ok, 0 pending, 0 divergent`.

| Block | Reference | Observed evidence (snapshot as of 2026-11-24) |
| --- | --- | --- |
| Evidence, formal relations and outcomes | `4a2f3e9` | 73 pass, 0 fail, 0 skipped |
| Gates, transitions, actions and sessions | `9109755` | 111 pass, 0 fail, 0 skipped |
| New CLI/MCP interface | Focused run | Exit 0: 31 pass, 0 fail, 0 skipped, 0 cancelled |
| Initial full suite | `npm test` | Exit 1: 520 pass, 1 fail, 0 skipped, 0 cancelled |
| Focused repair | `tests/review-corrections.test.mjs` | Exit 0: 12 pass, 0 fail, 0 skipped, 0 cancelled |
| Later full suite | `npm test` | Exit 0: 522 pass, 0 fail, 0 skipped, 0 cancelled |
| Manual focused foundation | 18 files | Exit 0: 163 pass, 0 fail, 0 skipped, 0 cancelled |
| Initial full foundation | `npm test` | Exit 1: 505 tests reported, 501 pass, 4 fail, 0 skipped, 0 cancelled |
| Foundation diagnosis | 4 files from the failed attempt | Exit 0: 126 pass, 0 fail, 0 skipped, 0 cancelled |
| Serial full foundation | `npm test`, one file at a time | Exit 0: 536 pass, 0 fail, 0 skipped, 0 cancelled |
| Initial workspace compatibility | 4 files, before final hardening | Exit 0: 47 pass, 0 fail, 0 skipped, 0 cancelled |
| Final focused workspace | `tests/workspaces.test.mjs` | Exit 0: 25 pass, 0 fail, 0 skipped, 0 cancelled |
| Initial journal compatibility | Journal, workspace and bootstrap | Exit 0: 66 pass, 0 fail, 0 skipped, 0 cancelled |
| Final focused journal | `tests/journal.test.mjs`, after review | Exit 0: 29 pass, 0 fail, 0 skipped, 0 cancelled |
| Internal MCP projection | Projection and in-memory MCP, 2026-11-16 | Exit 0: 28 pass, 0 fail, 0 skipped, 0 cancelled |
| Explicit journal recovery | 5 plan files, 2026-11-16 | Exit 0: 83 pass, 0 fail, 0 skipped, 0 cancelled |
| Strict journal seam (Task 1) | 3 plan files, 2026-11-16 | Exit 0: 74 pass, 0 fail, 0 skipped, 0 cancelled |
| Capture data contracts (Task 2) | 1 plan file, 2026-11-16 | Exit 0: 9 pass, 0 fail, 0 skipped, 0 cancelled |
| Typed capture store (Task 3) | 3 plan files, 2026-11-16 | Exit 0: 60 pass, 0 fail, 0 skipped, 0 cancelled |
| CLI capture create/show (Task 4) | Focused 8-file gate, 2026-11-16 | Exit 0: 121 pass, 0 fail, 0 skipped, 0 cancelled |
| Full CLI captures run | `npm test` serial, 2026-11-16 | Exit 0: 673 pass, 0 fail, 0 skipped, 0 cancelled |
| Post-review spec V2 ownership | Focused 3-file gate, 2026-11-16 | Exit 0: 35 pass, 0 fail, 0 skipped, 0 cancelled |
| Full ownership spec core | `npm test` serial, 2026-11-16 | Exit 0: 699 pass, 0 fail, 0 skipped, 0 cancelled |
| Owned spec CLI and UTF8 | Focused 4-file gate, 2026-11-16 | Exit 0: 97 pass, 0 fail, 0 skipped, 0 cancelled |
| Full CLI spec/UTF8 | `npm test` serial, 2026-11-16 | Exit 0: 770 pass, 0 fail, 0 skipped, 0 cancelled |
| Design/outcome ownership, initial gate | 10 files, 2026-11-17 | Exit 1: 195 tests, 191 pass, 4 fail, 0 skipped, 0 cancelled |
| Design/outcome ownership, fixed fixtures | 2 new files, 2026-11-17 | Exit 0: 43 pass, 0 fail, 0 skipped, 0 cancelled |
| Design/outcome ownership, snapshots after rollback | 1 file, after review | Exit 0: 20 pass, 0 fail, 0 skipped, 0 cancelled |
| Design/outcome ownership full run | `npm test` serial, 2026-11-18 | Exit 0: 813 pass, 0 fail, 0 skipped, 0 cancelled |
| Scopegrain expansion wave | Per-block focused gates, 2026-11-17 | Lifecycle 22; semantic 24; hosts 28+42; journal-update 131; producers 15; hardening 229+4todo (wave-3: 501); viewer API 9; owned plans/workspaces/tasks/sessions/approvals 19/53/60/19/32+135; CLI wave-2 152; minors-a 22; journal-wedge 178; utf8-wave3 501 |
| FMEA remediation F-01..F-07 | Antigravity wave + focused gates, 2026-11-18 | locks 6/6; plans 7/7; paths+digests 16/16; verify+methodology 152/152; journal 38/38; workspaces 27/27 |
| Prior full run | `npm test` serial, 2026-11-18 | Exit 0: 1152 pass, 0 fail, 0 skipped, 0 cancelled |
| Current full run (v0.1.0 prep) | `npm test` serial (`ca27e26`), 2026-11-22 | Exit 0: 1411 pass, 0 fail, 0 skipped, 0 cancelled (831.6 s); `npm run test:smoke` 215/215 pass (43.2 s) |
| Token full run (estimation + sessions v2) | `npm test` serial, 2026-11-23 | Exit 1: 1440 tests, 1435 pass, 5 fail (4 flakes that pass standalone; 1 pre-existing `host-variants` failure, reproducible on clean `HEAD`); focused gate 36/36; `cd viewer && npm run build` green |
| Suite count after audit | Read-only full-repo audit, 2026-11-24 | 1703 tests; full run recorded 2026-11-24 after the audit-remediation waves (0 failures), superseded by later post-roadmap evidence |
| Viewer (lint + typecheck + vitest + build + Chromium EN/ES) | `viewer/` + Playwright, 2026-11-22 | Exit 0: eslint 0, tsc 0, vitest 17/17 (5 files), build 816 ms; 30 EN/ES views with 0 errors and 0 overflow |
| Clean-project E2E + `npm pack --dry-run` | Global CLI `scopegrain@0.1.0`, 2026-11-22 | Exit 0: inspect/investigate/init/workspace/doctor/structure/context/dist selftest/light CLOSE/formal SDD plan+waves/backup; tarball 978.9 kB (341 files) |
| Isolated native MCP pilot | Windows, advertised server 0.9.0, 2026-11-16 | Exit 0: `passed-storage-only`; embeddings and hosts not certified |
| Native embedding control | Existing local model/runtime, 2026-11-16 | Exit 1: `blocked-native-embedding-safety`; positive phase passed, negative controls failed |
| Devin Local pilot (this repo) | Fresh Devin session, 2026-11-17 | 42 `scopegrain-*` skills + 15 subagents auto-loaded; `scopegrain` MCP active from `.devin/mcp_config.json`; `scopegrain_status` invoked: doctor with 16 checks and a 130-entry catalog verified by hash |
| Antigravity pilot (this repo) | Antigravity session, 2026-11-18 | `host activate --surface app-cli --apply` generated 86 `.agents/` files; the session consumed the projections and ran a multi-agent FMEA reporting 7 findings (F-01..F-07), all fixed |
| Native Antigravity App/CLI pilot (this repo) | Fresh Antigravity session, 2026-11-19 | 72 `scopegrain-*` skills and 15 subagents auto-discovered from `.agents/`; `scopegrain` MCP active from `.agents/mcp_config.json` with 18 read-only tools; `scopegrain_status` and `scopegrain_catalog_list` invoked live (doctor `needs-attention` only for the deliberately divergent `AGENTS.md`/`CLAUDE.md` plus `changedDiscovery`/`SCAN_PARTIAL_DEPTH` warnings; 130-entry catalog hash-verified); the `scopegrain-reviewer` subagent had no native write/shell tools yet kept `call_mcp_tool` reaching other global MCP servers |
| First CI run | GitHub Actions `verify.yml` manual, run 44391417084, 2026-11-18 | Exit 0: ~3.6 minutes per job, measured on the 2-job shape in force on that date; historic reference only, not the current shape's baseline. The current shape differs: `verify.yml` has 4 jobs (`test`, `audit`, `package`, `viewer`) and `release.yml` adds `publish`. For that shape there is a local proxy measured on 2026-12-12 (task 453) plus CI instrumentation to publish the first real GitHub run: see "CI times for the current 4-job shape" after the coverage gate. No GitHub run of the 4-job shape is cited as measured yet |
| VantaDB FIND-681..684 + model + env hardening verification | `vantadb-server 0.9.0` (sha256 `2d1d2e87…`), 2026-11-23 | Exit 0: `--probe` with `model_present:true`, `fallback:false`, `status:Ready`, `vector_search:true`, provider `ollama`, runtime `Performance`; `vantadb recall --scope agent` returned 3 real `l1/scopegrain` worklogs (keyword mode); VB-6 verified on the frozen gate (`passed-functional-embeddings`: strict `embed_texts` rejects -32603, `memory_put` persists `fallback:true`+`warning` with no vector); code audit confirmed published `dedup_policy` (-32602 on invalid values), `VANTADB_MCP_STRICT_PROFILE`/`VANTADB_MCP_ALLOW_TOOLS` allowlists (-32601 pre-effects) and fail-closed provider routing with 0 egress; pinned spawn env (8-tool `ALLOW_TOOLS`, `DEDUP_POLICY=off`, `STRICT_EMBEDDINGS=true`, `INJECT_NAMESPACES=l1/,l3/`) covered by `vantadb-runtime.test.mjs` (54/54) |
| OpenCode V2 native pilot (this repo + fixture) | Fresh `opencode v2.3.2` session, 2026-11-23 | 15 subagents and 44 skills from `.opencode/` (74 visible IDs after de-duplicating against `.agents/skills`, with `.opencode/skills` winning precedence); `/scopegrain-status` expanded in the TUI composer; `scopegrain` MCP with 33 tools (27 read-only, 6 local-write) and `scopegrain_status`/`catalog_list`/`list_tasks` invoked live; the read-only role blocked `edit`/`shell` by tool absence and left external MCP writers reachable; interruption/resumption repeated no effects and duplicated no counter (session file byte-identical); cleanup left no global traces (sha256 of `~/.config/opencode/opencode.json` unchanged) |
| Remaining host/surface pilots | Pending | No other surface in the support matrix has a native real-session pilot |

Local logs preserved under `.scopegrain/verification/organic-sdd/`:
`c2d1-green-final.log`, `c2d2-green-final.log`, their causal REDs and
complete diffs. They are Git-ignored; they do not automatically
accompany a clone. The full CLI/MCP run output is in
`.scopegrain/verification/publication-cli-mcp-1794188607.log`, also
ignored and not automatically included in a public clone.
The initial full run, the focused repair and the later full run are,
respectively, in `.scopegrain/verification/publication-full-suite-1794189732.log`,
`.scopegrain/verification/publication-review-corrections-1794190234.log` and
`.scopegrain/verification/publication-full-suite-recheck-1794190295.log`.
These logs also remain ignored and do not accompany a public clone.

The focused foundation run was executed manually by the owner; its
summary is in `.scopegrain/verification/scopegrain-foundation-owner-results.md`
and does not record Node/npm versions. The initial full run and the
four-file reproduction are in
`.scopegrain/verification/scopegrain-foundation-full-suite-1794250002.log` and
`.scopegrain/verification/scopegrain-foundation-four-file-repro-1794250596.log`.
The authorized serial full run is in
`.scopegrain/verification/scopegrain-foundation-serial-full-suite-1794255293.log`.
These files are local, ignored and do not accompany a public clone.

Workspace identity was verified separately from foundation. The initial
run covered workspace, CLI, foundation and config. The later review
added permanent invalidation of stale bindings and `dev`/`ino`
comparisons with BigInt. Its four regressions failed before the change;
the final focused run passed 25 tests. A C2-E help filter passed one
test in a separate run; it is not summed with the other runs.
The logs are `.scopegrain/verification/scopegrain-workspaces-green-final-1794257535.log`,
`scopegrain-workspaces-rework-red-1794258058.log`,
`scopegrain-workspaces-rework-green-final-1794258101.log` and
`scopegrain-workspaces-help-1794257497.log` under the same folder.
The foundation full run was not repeated and VantaDB was not validated
with this block.

The journal kernel was verified with snapshots, active reservation,
create-to-noop races, source/marker failures, idempotent ACK and all-of
scopes. Review found that an active reservation without an index could
look like an empty queue. Three read regressions failed before the fix;
the final focused run passed 29 tests. The earlier compatibility run
passed 66 tests and is not summed with the final one. Local logs are
`.scopegrain/verification/scopegrain-journal-green-complete-1794262437.log`,
`scopegrain-journal-listing-red-1794263030.log` and
`scopegrain-journal-listing-green-1794263051.log` under the same folder.
The initial RED for missing module is kept separately in
`scopegrain-journal-red-1794261393.log`; it does not prove behavior
failures. This kernel remains internal and create-only: it does not
activate public writers, automatic recovery, capture, CLI/MCP or
VantaDB. The incomplete reservation is kept until a future explicit
reconciliation. The full suite was not repeated and no native pilots
were run with this block.

The internal projection bridge of commit `d5a23a5` was reviewed and
verified separately via
`node --test --test-concurrency=1 tests/vantadb-projection.test.mjs tests/mcp.test.mjs`.
The run passed 28 tests with no failures, skips or cancellations, exit
0 and a duration of 19369.9938 ms. The local log is
`.scopegrain/verification/2026-11-16-vantadb-projection-green-1794801914.log`;
the initial RED for missing module remains in
`.scopegrain/verification/scopegrain-vantadb-projection-red-1794264898.log`.
These logs are ignored and do not automatically accompany a clone.
Verified: all-of scopes, snapshots and chunks, typed MCP responses,
conflicts, lost responses, readback, lease and recoverable local ACK.
The in-memory transport does not certify the VantaDB executable, its
embedding providers or a real database. No engine was started and the
full suite was not repeated. This block does not activate public
writers or capture.

Explicit journal recovery was verified separately on Node.js v26.8.1
via the plan's scoped gate:
`node --test --test-concurrency=1 tests/journal-recovery.test.mjs tests/cli-journal.test.mjs tests/journal.test.mjs tests/vantadb-projection.test.mjs tests/cli.test.mjs`.
The run passed 83 tests with no failures, skips or cancellations, exit
0 and a duration of 59222.3097 ms. The local log is
`.scopegrain/verification/2026-11-16-journal-recovery-rework-green-1794803352.log`.
The review RED reproduced four failures before the fix in
`.scopegrain/verification/2026-11-16-journal-recovery-rework-red-1794803301.log`
and the initial RED for missing exports is in
`2026-11-16-journal-recovery-red-1794802852.log`; the intermediate
79-test gate and these runs are not summed together or with other runs.
The review detected two defects fixed with regressions: a lock replaced
by another file with the same token (different `dev`/`ino` identity,
checked in addition to token before unlink) and an index restoration
that could exceed `maxPendingOperations` without a bounded count of
outbox names before any write.
The approved recovery preserves absent, partial, matching or foreign
sources without adopting or modifying them; it never creates a commit
marker from matching bytes. Limits: the lock remains cooperative and
the identity/token checks do not constitute an atomic OS unlink; with a
null active pointer the bounded listing does not detect missing
historic indexes, so an empty page does not prove global
synchronization. Neither the full suite nor any native process was run
with this block.

The strict internal seam `applyJournaledRecordCreation` (Task 1 of the
capture plan) was verified separately on Node.js v26.8.1 via
`node --test --test-concurrency=1 tests/journal.test.mjs tests/journal-recovery.test.mjs tests/vantadb-projection.test.mjs`.
The run passed 74 tests with no failures, skips or cancellations, exit
0 and a duration of 18901.9009 ms. The local log is
`.scopegrain/verification/2026-11-16-record-seam-green-1794804847.log`
and the RED for missing export is in
`2026-11-16-record-seam-red-1794804797.log`. The regressions cover the
shared frozen identity, invalid callbacks, initial noop and noop
injected before preflight under lock, with no sources or reservation.
It is not summed with the 83 gate or other runs; it remains an internal
seam with no activated capture.

The pure capture data contracts (`src/core/capture-data.mjs` and the
`capture`/`record-ownership` schemas, Task 2 of the plan) were verified
separately on Node.js v26.8.1 via
`node --test --test-concurrency=1 tests/capture-data.test.mjs`.
The run passed 9 tests with no failures, skips or cancellations, exit
0 and a duration of 140.4566 ms. The local log is
`.scopegrain/verification/2026-11-16-capture-data-green-1794805218.log`
and the RED for missing module is in
`2026-11-16-capture-data-red-1794805181.log`. They are pure validators:
they do not assert persistence, activated capture or proven ownership.
Not summed with the 74 gate or other runs.

The typed capture store (`src/core/captures.mjs`, Task 3 of the plan)
was verified separately on Node.js v26.8.1 via
`node --test --test-concurrency=1 tests/captures.test.mjs tests/capture-data.test.mjs tests/journal.test.mjs`.
The run passed 60 tests with no failures, skips or cancellations, exit
0 and a duration of 6693.1538 ms. The local log is
`.scopegrain/verification/2026-11-16-captures-rework-green-1794806444.log`
and the rework RED with 16 passing and exactly 2 regressions is in
`2026-11-16-captures-rework-red-1794806425.log`. Those regressions
reproduced two defects before the fix: `prepare` returned previews
without validating unsafe destinations (file ancestor or junction) and
`get` could read the current source with a binding already revoked
after the last snapshot read. The intermediate 55-test run is not
summed. The store creates the note and its sidecar in one recoverable
journal operation and `get` requires a committed two-event proof; at
that date there was no CLI, automatic capture, host collection or
resolution of active preference or current truth.

The `capture create|show` CLI surface (Task 4 of the plan) was verified
on Node.js v26.8.1 with the final 8-file focused gate:
`node --test --test-concurrency=1 tests/capture-data.test.mjs tests/captures.test.mjs tests/cli-captures.test.mjs tests/journal.test.mjs tests/journal-recovery.test.mjs tests/vantadb-projection.test.mjs tests/cli-journal.test.mjs tests/cli.test.mjs`.
The run passed 121 tests with no failures, skips or cancellations, exit
0 and a duration of 22355.7746 ms. The local log is
`.scopegrain/verification/2026-11-16-final8-green-1794807260.log` and
the previous RED (0 passing, 7 failures for unknown command) is in
`2026-11-16-cli-captures-red-1794807224.log`. The gate includes the
existing in-memory projection MCP tests; it does not certify native or
global conformance. `capture` is typed manual writing (preview by
default, explicit `--apply`, all-of workspace grants); automatic
producers, host collection and the native backend remain unconnected.
Counts of earlier runs (9, 60, 74, 83) are not summed with this gate or
each other.

After the focused gate, the authorized full suite was run once via
`npm test`, which invokes
`node --test --test-concurrency=1 tests/*.test.mjs` on Node.js v26.8.1
and npm 11.6.0. It passed 673 tests with no failures, skips or
cancellations, exit 0 and a duration of 322695.5689 ms; the full log is
in `.scopegrain/verification/2026-11-16-integral-npmtest-1794807643.log`.
It is the full-run reference of the CLI captures block, not a rerun of
the 121 gate or a certification of CI, native execution or host
conformance; earlier counts are not summed with it.

The V2 specification ownership block shares pure validators and the
creation proof with captures, without altering the legacy writers.
Review detected the loss of the `sourceHash` string-type guard: the RED
reproduced the undue acceptance of an array before restoring it. The
causal control is in
`.scopegrain/verification/2026-11-16-ownedspec-hashguard-red-1794812682.log`
(8 pass, 1 fail); the post-review run passed 35 tests with no failures,
skips or cancellations, exit 0 and 4441.2723 ms, via
`node --test --test-concurrency=1 tests/record-ownership-data.test.mjs tests/capture-data.test.mjs tests/owned-specifications.test.mjs`.
Its log is
`.scopegrain/verification/2026-11-16-ownedspec-rework-green-1794812910.log`.
The initial 79-test gate predates that fix; the sets are different and
their counts are not summed.

After the complete review, a single full run was executed with serial
`npm test`, Node.js v26.8.1 and npm 11.6.0: 699 pass, 0 fail, 0
skipped, 0 cancelled, exit 0 and 1354533.5285 ms. It is that core
block's reference. The full log, including versions and real output, is
in `.scopegrain/verification/2026-11-16-integral-npmtest-1794813511.log`.
Those are 26 new cases in the two ownership files, included in the 699
tests, not additional to them. The full run had no retries.
In that block the store was opt-in and core-only; there was no
ownership spec CLI, mutable protocol, automatic producer or native
activation. This full run does not replace the blocked native
embeddings gate.

The later CLI expansion adds `specification create|show --owned`
without changing the default legacy mode. A prior isolated repro
confirmed that `readInputFile` accepted a `0xff` byte inside
`originalRequest` and persisted U+FFFD in a legacy artifact. The common
reader was fixed: byte limit, exact UTF8 roundtrip and then parsing,
without banning valid U+FFFD or normalizing the text. The repro is in
`.scopegrain/verification/2026-11-16-cli-utf8-repro-1794815485.log`.
The initial RED is kept in
`.scopegrain/verification/2026-11-16-cli-owned-task1-red.log`: it
included a fixture failure for a reserved path, fixed before GREEN, in
addition to the then-missing mode failures and UTF8 loss. The error
expectation for an unknown UUID was reconciled with the core's
`OWNED_SPEC_NOT_FOUND`; the core was not changed to satisfy the plan's
erroneous shorthand.

The focused gate passed 97 tests, 0 failures, skips or cancellations,
exit 0 and 60057.2735 ms:
`node --test --test-concurrency=1 tests/cli-utf8.test.mjs tests/cli-owned-specifications.test.mjs tests/cli-captures.test.mjs tests/cli-methodology.test.mjs`.
Its full log is in
`.scopegrain/verification/2026-11-16-owned-spec-cli-green-1794816091.log`.

After reviewing all tests, source and documentation, and a second
review in a separate context with no findings requiring changes, the
code was frozen and a single serial `npm test` full run was executed:
770 pass, 0 fail, 0 skipped, 0 cancelled, exit 0 and 510701.96 ms,
Node.js v26.8.1 and npm 11.6.0. The raw log with versions, command,
outputs and real code is
`.scopegrain/verification/2026-11-16-owned-spec-cli-integral-1794816546.log`.
The whitespace check with `cr-at-eol` scoped to the process also ended
with exit 0, without writing Git config. There were no retries, filters
or suite omissions; the focused run is not summed with the total.
These logs are local and ignored, they do not automatically accompany a
clone. This block does not activate automatic producers, hooks, mutable
protocol or native VantaDB; it also does not repeat or replace the
embeddings control.

The ownership expansion to V2 designs and outcome reports adds two
typed stores and an opt-in CLI, without converting the legacy writers.
The design getter validates the spec binding from the proven bytes;
the outcome getter proves the present report, not its currency relative
to the mutable task or its eligibility for ACCEPT. The gates keep that
responsibility. The complete review was also performed in a separate
context, including the literal diff and the four new files.

The behavioral CLI RED finished with 23 tests, 4 pass and 19 fail, exit
1: `.scopegrain/verification/owned-formal-task1-cli-red-20261117-041450-4162.log`.
The core RED of
`.scopegrain/verification/owned-formal-task1-core-red-20261117-041534-2777.log`
includes rejection of the new kinds and load failure for missing
modules; that load failure does not demonstrate behavior of a store
that did not exist yet.

The first targeted ten-file run finished with 195 tests, 191 pass and
4 fail, no skips or cancellations, exit 1:
`.scopegrain/verification/2026-11-17-owned-formal-green-1794903811.log`.
The four fixture expectations assumed a present source after a
companion failure, but the existing rollback removed the files created
in that scenario. Correcting the presence expectation did not change
the kernel or weaken the ownership proof. A first rerun of the two new
files still had 41 pass and 2 fail from remaining structural
expectations:
`.scopegrain/verification/2026-11-17-owned-formal-rerun-1794904101.log`.
After fixing them, those two files passed 43 tests with no failures,
skips or cancellations, exit 0:
`.scopegrain/verification/2026-11-17-owned-formal-rerun2-1794904138.log`.
The other eight files did not change and were not repeated; the
combination of those runs is not presented as a single green 195-test
run.

The later review clarified that rollback is best-effort and that the
test does not depend on its success. The check of both snapshots and
their hashes was added after the fixture rollback. The only file with
new assertions was repeated: 20 pass, 0 fail, 0 skipped, 0 cancelled
and exit 0:
`.scopegrain/verification/2026-11-17-owned-formal-rework-1794904550.log`.

With source and tests frozen, the single final `npm test` full run
finished with 813 pass, 0 fail, 0 skipped and 0 cancelled, exit 0,
620603.4447 ms, Node.js v26.8.1 and npm 11.6.0:
`.scopegrain/verification/2026-11-17-owned-formal-integral-1794904701.log`.
The log preserves versions, command, stdout/stderr and
`NPM_TEST_EXIT=0`. The full run had no retries, filters or omissions;
earlier runs are not summed with its total. These logs and the private
diffs are Git-ignored and do not automatically accompany a clone. No
producers, hooks, hosts or native VantaDB were activated. The evidence
does not certify other operating systems or the declared minimum
Node.js 22. The manual workflow already completed its first remote run
successfully (2026-11-18, ~3.6 minutes per job on the 2-job shape in
force then). The current CI structure differs: `verify.yml` has 4 jobs —
`test` (Node 22/24 × ubuntu/windows matrix), `audit` (blocking since task 440),
`package` (tarball gate) and `viewer` (lint, typecheck, test and build) —
and `release.yml` adds a single `publish` job that runs only on a `v*`
tag. The figures in this section still come from the 2026-11-18 run
(2-job shape); per-job timing for the current 4-job shape is task
453, in "CI times for the current 4-job shape" after the coverage
gate (local proxy measured 2026-12-12 plus instrumentation for the
first real run, without presenting local times as GitHub times).

Before this ownership block, the private native MCP pilot recipe was
run once, with a fresh database and synthetic data. The installed
executable advertised `vantadb 0.9.0`; the result was
`passed-storage-only`, exit 0. Four immutable events and their
UTF8/BOM, binary and empty snapshots kept their bytes after restarting
the process. The proxy rejected credentialless requests with 401 in
both sessions. The observed records contain no vectors. The
missing-model path was deliberate: `StrictUnavailable` does not prove
models are absent on the machine nor certify semantic recovery.
The log is `.scopegrain/verification/2026-11-16-native-probe-1794808334.log`;
the raw responses are in
`.scopegrain/verification/2026-11-16-native-mcp-5a2e5113-1b51-41f7-a7b9-86a19526e666.json`.
The recipe, database and evidence are private and ignored; they do not
accompany a clone. No public integration was activated and VantaDB was
not modified; no real content was used either. This pilot is not summed
with the suite's 673 tests.

The later functional test used already-existing ONNX weights and
runtime, own copies and synthetic texts. With a valid DLL, generation
and persistence passed; the full gate failed with exit 1 because, with
the DLL deliberately absent and models present, `capabilities`
advertised `StrictUnavailable` but `embed_texts` by default and the
auto-embed of `memory_put` returned `fallback:false`, and a vector384
was persisted. The explicit-model call correctly rejected that absent
runtime. Automatic native activation remains blocked; no workaround was
applied and VantaDB was not modified. Private log:
`.scopegrain/verification/2026-11-16-embedding-probe-1794810035.log`;
responses:
`.scopegrain/verification/2026-11-16-native-embedding-46c95621-1f91-4eab-99bb-31839b70a884.json`.
This test is not a recovery benchmark and is not summed with the full
run.

The full foundation attempt reported `UNKNOWN` errors in I/O operations
and aborted test files. Diagnostics recorded a System 2004 low virtual
memory event during that attempt; it does not prove the concrete cause
of each error or a memory leak. The runner was bounded to one test file
at a time, without skipping cases or relaxing controls. The
[Node documentation](https://raw.githubusercontent.com/nodejs/node/v26.8.1/doc/api/cli.md)
describes `node --test`'s `--test-concurrency`, and the
[Microsoft documentation](https://learn.microsoft.com/en-us/troubleshoot/windows-server/performance/troubleshoot-application-service-memory-leaks)
describes event 2004 and its diagnostic limits.

The script's filtered regression failed before changing it, as recorded
in `.scopegrain/verification/scopegrain-foundation-concurrency-red-1794255277.log`;
that filter is not a complete suite. The suite's default script today is
`node --test --test-concurrency=4 tests/*.test.mjs` (`test:serial` keeps the
serial variant with `--test-concurrency=1`).

The serial full foundation run took approximately 19 minutes and 13
seconds. The `test` job of the manual workflow reserves 180 minutes after
observing ~112 minutes for the serial local suite; its first remote run
(2026-11-18) completed successfully in ~3.6 minutes per job. The other
jobs declare their own, shorter budgets — `audit` 15, `viewer` 30 and
`package` 90 minutes — and `release.yml`'s `publish` job reserves 90. A
budget is not a measurement: it is a ceiling. Per-job times for the
current shape, with method and limits, are in "CI times for the
current 4-job shape" (task 453); those ceilings have not been
measured on GitHub for the 4-job shape.

The previous block's initial full run failed because an obsolete test
expected `INVALID_ARGS` for `catalog list --project`, an option now
admitted; the config-less context returned `CONFIG_NOT_FOUND`. The test
was fixed and a project snapshot regression was added, without changing
the runtime. The focused run and the later full run are separate
executions.

Synthetic fixture checks and reviews test the mechanism, not a native
execution, authenticated identity or a real product result.

The following test/startup runs are proposed to the owner for manual
execution or explicit authorization. The documented executions above do
not automatically authorize repeating them.

## Historic Gates Environment

Verifications were executed with the owner's express authorization,
without installations, network, push or changes to the source project.
Observed environment: Windows, Node.js v26.8.1 and npm 11.6.0. The
declared minimum version (Node.js 22) and other operating systems have
not been tested yet.

## Historic Gate Of The Portable Expansion

Execution recorded on 2026-11-07 (UTC). Local evidence:
`.scopegrain/verification/final-gate/`.

| Check | Observed result |
| --- | --- |
| `npm test`, complete suite | Exit 0: 145 pass, 0 fail, 0 skipped, 0 cancelled |
| End-to-end CLI and MCP smoke | Exit 0: 41 checks correct, 0 failed |
| Dry initialization | 385-file plan; the workspace is not created |
| Applied initialization, four hosts | 385 files projected; no native roots activated |
| Doctor and re-initialization | `ready`; then created 0, config/discovery bytes preserved |
| DAG with two tasks | Successor blocked until its dependency reaches CLOSE |
| Fixture implementation and verification | `node --test sum.test.mjs` actually executed, exit 0 |
| Evidence and review | Verification with real log; synthetic declared review, only to test the schema |
| CAS and budget | Obsolete revision and exceeded operation rejected; resume with real state and usage |
| Seven artifact types | Under `.scopegrain/`, reviews in reports/reviews; no docs/ created |
| Catalog and projections | 111 resources and proposal sources existing on disk |
| Fixture Git preferences | Nested ignore per selection; root `.gitignore` intact |
| MCP with real stdio transport | 23 of 37 read-only tools; catalog, workflow, plan, artifact and session queries |

Evidence files:

- `npm-test-final-gate.log`: complete suite output.
- `smoke-report.json` and `smoke.log`: fixture checks.
- `smoke.mjs`: one-off verification script, not part of the runtime.
- `node-version.txt` and `npm-version.txt`: observed versions.
- `project/.scopegrain/reports/sum-test-runner.log`: output of the
  fixture's real test; the execution was explicitly authorized, not
  started by discovering the script in the manifest.

The smoke registers a review with synthetic identifiers. It validates
transitions and dependencies, it does **not** demonstrate automatic
independent review, authenticated identity or real delegation inside a
host. The in-memory transport is also checked in the suite; stdio is
additionally checked in the fixture.

The whitespace gate detected line-ending/trailing-space issues in
edited files. They were normalized with no behavior changes and are
checked separately; that adjustment is not presented as another suite
run.

The Devin Local, Antigravity App/CLI and OpenCode V2 pilots were validated
in real sessions (self-run); that validation covered skills + MCP +
read-only invocation. No real Claude Code, Codex, Antigravity IDE, Hermes
or other projected-surface sessions were run. The
197 archived original skills, external plugins, native isolation,
Node.js 22 and other operating systems are not certified. Logs,
fixtures and operational reviews remain private and ignored; they do
not automatically accompany a clone.

## First base history

The following table corresponds to the initial commits, not the current
count.

| Check | Observed result |
| --- | --- |
| First `npm test` run | Exit 1: 72 pass, 1 fail, 0 skipped |
| Failure cause | The flag-rejection test omitted passing `io` to `run`; the CLI controls were not changed |
| `node --test tests/cli.test.mjs` after fixing the call | Exit 0: 9 pass, 0 fail |
| Final gate `npm test` | Exit 0: 73 pass, 0 fail, 0 skipped |
| `--help` and `inspect --project .` | Exit 0; inspect reports unconfirmed manager without assuming npm |
| `init --answers` on empty fixture | Dry-run, no initializer writes |
| `init --answers --apply` | Exit 0; 13 new files |
| Fixture `doctor` | Exit 0, status ready, no warnings |
| Repeating init with the same answers | Exit 0; created 0 |
| Create, list, query and transition task | Exit 0; PLAN revision 0 moves to ACT revision 1 |
| Transitioning with old revision | Expected exit 1: REVISION_MISMATCH |

Local evidence preserved in `tests/.tmp/verification/`: baseline
`npm-test.tap.log`, fix `cli-tests-fixed.log`, gate `npm-test-final.log`
and `smoke-*.log` logs. The fixture is kept in
`tests/.tmp/smoke-proyecto/`. Both destinations are Git-ignored: local
evidence does not automatically accompany a clone.

In that first base the MCP tests did not connect a transport. The
expansion adds the in-memory and stdio checks indicated in the
described historic gate.

## Reproduction

The following commands allow repeating the checks manually or
authorizing their execution by an agent; authorization is not inferred
from the mere presence of this guide.

## Requirement

```powershell
node --version   # expected >= 22
```

The CLI requires no dependencies. The complete suite needs the declared
MCP dependencies: `@modelcontextprotocol/sdk` 1.32.2 and `zod` 4.6.7.
Without them, `mcp.test.mjs` may skip its optional cases with a
documented reason, but `mcp-methodology.test.mjs` requires those
dependencies; a complete `npm test` run without them is not promised.

## Complete suite

From the Scopegrain root:

```powershell
npm test
# serial equivalent:
node --test --test-concurrency=1 tests/*.test.mjs
# faster development variant (same glob, concurrency 2):
npm run test:fast
```

Serial `npm test` remains the release gate because `prepack` runs it;
`test:fast` is a development variant and must not be presented as the same
gate even though it covers the same file glob.

## Per-area verification (more scoped)

Reproducible Organic/SDD runs. The third corresponds to the focused
CLI/MCP execution indicated above; the others are per-block results,
not a new full suite:

```powershell
node --test tests/evidence.test.mjs tests/formal-bindings.test.mjs tests/outcomes.test.mjs tests/structured-boundaries.test.mjs
node --test tests/methodology-gates.test.mjs tests/transition-methodology.test.mjs tests/workflows.test.mjs tests/sessions.test.mjs
node --test tests/cli-methodology.test.mjs tests/mcp-methodology.test.mjs tests/mcp.test.mjs
```

```powershell
node --test tests/paths.test.mjs      # containment, traversal, symlinks
node --test tests/discovery.test.mjs  # stacks, limits, fingerprint
node --test tests/config.test.mjs     # config and answers contract
node --test tests/bootstrap.test.mjs  # plan, preflight, create-only
node --test tests/adapters.test.mjs   # per-host fragments
node --test tests/tasks.test.mjs      # transitions, CAS, evidence
node --test tests/cli.test.mjs        # CLI surface, JSON, exit codes
node --test tests/doctor.test.mjs     # doctor: content, templates, warnings
node --test tests/mcp.test.mjs        # optional; requires dependencies
node --test tests/catalog.test.mjs    # manifest, resources and dependencies
node --test tests/workflows.test.mjs  # packages, profiles and context
node --test tests/plans.test.mjs      # DAG and readiness
node --test tests/artifacts.test.mjs  # destinations and typed records
node --test tests/sessions.test.mjs   # CAS, policy and continuity
node --test tests/versioning.test.mjs # defaults and per-category ignores
node --test tests/native-adapters.test.mjs # proposed native bridges
node --test tests/cli-workflows.test.mjs # groups and catalog aliases
node --test tests/review-corrections.test.mjs # records and limits
node --test tests/final-review.test.mjs # temps, clock and catalog
```

Symlink tests are skipped with a message if Windows cannot create links
without privilege.

## tests/.tmp hygiene (accumulation control)

`tests/.tmp` (and `tests/eval/.tmp` for the opt-in eval lane) is ephemeral,
git-ignored scratch space: every test removes only what it creates. Residue
appears when a process dies before its cleanup (manual interruption, crash,
children killed in recovery tests, transient file locking on Windows). To
bound that accumulation there is a best-effort janitor in
`tests/tmp-sweep.mjs` with this contract:

- Provenance by shape: the only candidates are direct-child directories
  whose name ends in a dash plus exactly six `[0-9A-Za-z]` characters — the
  signature `fs.mkdtemp` appends to every fixture created through
  `makeTempDir` or `runScenario`. Non-conforming names (manual fixtures
  like `humo-proyecto`), stray files, symlinks and junctions are never
  touched.
- A 24-hour age gate over `max(mtime, birthtime)`: no active fixture lives
  24 hours, not even with overlapping parallel suites, so an aged directory
  is by construction a leak and never an active directory. Per-test cleanup
  remains the primary contract; the janitor only bounds leaks.
- Automatic integration when `tests/helpers.mjs` and
  `tests/eval/lib/driver.mjs` load, throttled to one pass per hour per host
  through the `.sweep-stamp` witness file, silent and never fatal (a
  janitor failure cannot break a test run). Kill switch: the
  `SCOPEGRAIN_TEST_TMP_SWEEP` environment variable set to `off`.
- Manual use, preview by default (no deletion) and explicit apply; the age
  gate is configurable:

```powershell
node scripts/sweep-tests-tmp.mjs
node scripts/sweep-tests-tmp.mjs --apply
node scripts/sweep-tests-tmp.mjs --apply --max-age-hours 1
```

Resulting bound: steady-state accumulation is limited to roughly one age
window of leaks instead of unlimited growth. Verified with
`node --test tests/tmp-sweep.test.mjs` (14 pass, 0 fail) and representative
lanes of helpers consumers (16 pass, 0 fail).

### ENOSPC of 2026-11-26: investigation status

Recorded facts (no causal inference): the first full suite run of the
2026-11-26 session failed with ENOSPC writes in bootstrap fixtures; the
later re-run passed 1894/1894 on the same tree with no prior cleanup, and
a focused lane over the failing areas (bootstrap/doctor/evidence, 33/33)
did not reproduce it either
(`.scopegrain/reports/enospc-repro-subset.log`). By the end of that
session `tests/.tmp` had accumulated 1542666714 bytes in 11606 files and
10387 directories, and the owner deleted it entirely (evidence:
`.scopegrain/reports/2026-11-26-tests-tmp-deletion.log`). After the
deletion the host disk reported about 11.1 GB free of 510.9 GB (~98%
used), i.e. chronic host disk pressure regardless of the suite.

Honest causal status: the ENOSPC root cause is NOT established. The later
green suite only demonstrates non-reproducibility on that re-run, not
confirmation of any hypothesis. Open hypotheses, none proven: transient
host pressure (a nearly full disk plus write bursts from the suite itself
or other processes), historical leak accumulation as an aggravating
factor, or exhaustion of another resource surfaced as ENOSPC. The
accumulation control documented above reduces one plausible aggravating
factor; it is not claimed to be the causal fix for the ENOSPC. Reproducing
the failure on demand would require deliberately filling the host disk, a
destructive action out of scope.

Regression coverage added (2026-12-01): `tests/enospc.test.mjs` injects the
failure in `fs.writeSync` (the syscall that returns ENOSPC) and pins the
journal's fail-closed behaviour across the four write windows (head
reservation, intent, source publication and commit marker). It does not
reproduce the host's real ENOSPC: it simulates the error code at the exact
failure point, without privileges. The root cause remains unestablished.

Operational ENOSPC runbook (summary; the full procedure is canonical in
[journal-recovery](../../en/journal-recovery.md)): on a real `ENOSPC` during a
journaled write, the journal fails closed in one of the four windows
pinned by `tests/enospc.test.mjs` —head reservation (nothing persists),
intent (readable head with a reserved active operation), source
publication (`unconfirmed`/`prepared` with no source) and commit marker
(source applied without `commit.json`)— and windows 2–4 block new writes
with `JOURNAL_RECOVERY_REQUIRED` until the operation is resolved via
`journal recover` (`abandon-prepared`; the consumed sequence never
rewinds and already-applied bytes are preserved). If the
`checkpoints.jsonl` append was left truncated, `journal verify` reports
it as a malformed `checkpoints-file` (`unterminated tail`) and the
corruption runbook applies. Exit sequence is always
`journal verify --fail-on-error` + `doctor` before declaring the journal
healthy (the coverage is injection at `fs.writeSync`, not a truly
exhausted filesystem: see `docs/known-limitations.md` no. 16).

## CLI startup latency

Method: `hyperfine` (or the minimum of N timed runs when unavailable)
over `node bin/scopegrain.mjs --version`, compared with the `node -e 0`
baseline on the same machine. Measured 2026-12-08 (Windows, Node 26.8.1,
machine under concurrent load): min 108 ms / median 139 ms against a
baseline min 63 ms / median 89 ms, i.e. ~45-50 ms of overhead over a cold
Node start (module and CLI parsing).

Startup loads command families on demand (`src/cli.mjs`), so a one-shot
verb only pays for the dispatched module. The figure is indicative and
machine-dependent: a regression is detected by comparing the minimum
against the baseline, not against an absolute number.

Budget: the overhead (CLI minimum minus the `node -e 0` baseline
minimum) must not exceed 100 ms on the reference machine; sustained
overhead above 200 ms or 2x the baseline counts as a regression to
investigate. This is a documented budget measurable with the method
above; enforcement as an automated test: `tests/startup-budget.test.mjs`
(task 403): the local reference budget is 100 ms, while shared GitHub
runners (`CI=true`) use an adaptive allowance of `max(180 ms, 2.5x baseline)`
to absorb runner variance (observed 118-188 ms) without weakening the local
contract. That budget measures individual CLI invocations and is
**not** the CI per-job timing of "CI times for the current 4-job
shape" (task 453): they are separate concepts and no time in that
table validates or violates this budget.

## Read-only smoke (writes nothing)

From the Scopegrain root:

```powershell
node .\bin\scopegrain.mjs --help
node .\bin\scopegrain.mjs inspect --project .
```

For the `init` dry-run plan use a pre-created empty fixture (on this
repo `init` would end in `PLAN_CONFLICT`, because the existing
`AGENTS.md`/`CLAUDE.md` deliberately differ from the generated
content):

```powershell
mkdir .\tests\.tmp\humo-vacio
node .\bin\scopegrain.mjs init --project .\tests\.tmp\humo-vacio --answers .\examples\answers.json
```

It prints the plan without writing anything.

## Writing smoke (mutating, disposable fixture only)

Create an empty project inside `tests/.tmp` and apply there, never on a
real project or on this repo:

```powershell
mkdir .\tests\.tmp\humo-proyecto
node .\bin\scopegrain.mjs init --project .\tests\.tmp\humo-proyecto --answers .\examples\answers.json --apply
node .\bin\scopegrain.mjs doctor --project .\tests\.tmp\humo-proyecto
node .\bin\scopegrain.mjs task list --project .\tests\.tmp\humo-proyecto
```

`examples/answers.json` selects `organic-sdd`. Do not use metadata-less
V1 creations as if they were valid in that mode. Create tasks with the
appropriate contract or explicitly choose `manual` in a new fixture's
answers; do not silently modify an existing configuration.

Interactive `init` can also be run on the fixture (in a real terminal):
it asks for name, language, hosts, config path and the fourteen paths
and eight versioning preferences; it shows the plan and only writes after
an explicit `yes`.

## MCP smoke (optional, with dependencies installed)

```powershell
node .\src\mcp\server.mjs --project .\tests\.tmp\humo-proyecto --config ".scopegrain/config.json"
```

It should remain waiting on stdio (MCP protocol); close with Ctrl+C.
The startup log goes to stderr.

## What to report

- Complete `npm test` output (or each scoped file's output).
- Any `FAIL`, `ERR` or unexpected skip.
- For the smoke: the JSON emitted on stdout and any error on stderr.

## Supervised verification commands (debt B6)

The `verify` surface persists closed records under
`<paths.state>/verify-commands.json`:

- `verify list` — read-only; an absent store is an empty list.
- `verify add --command CMD [--apply]` — declares a command; previews
  by default, `--apply` persists it with `approved:false`.
- `verify discover [--apply]` — turns semantic-discovery candidates
  into `source:'inferred'` records, never auto-approved. Unresolvable
  candidates are reported as `skipped` with
  `reason:'unresolved-command'`, the cause code (`unresolved`:
  `PACKAGE_MANAGER_UNCONFIRMED`, `CONTRADICTORY_PM` or
  `UNKNOWN_PACKAGE_MANAGER`) and a `hint` with the exact remediation:
  declare `packageManager` in that cwd's package.json, commit a single
  lockfile or declare the command literally with `verify add`.
- `verify approve ID [--apply]` — explicit per-record approval; the
  CLI path that turns a command (declared or inferred) into
  `approved:true`. Bulk paths: `verify discover --approve` imports
  literal candidates and approves them in one locked write
  (unresolved ones stay `skipped`, never stored);
  `verify approve-discovered [--apply]` approves the stored
  `inferred` records. Both preview by default.
- `verify run ID [--timeout MS] [--expect-exit N] [--expect-stdout PAT]
  [--expect-stderr PAT] [--fail-on-error]` — executes a single
  approved record. By default it prints the result JSON and exits 0;
  `--fail-on-error` propagates the command's exit code when it is not 0
  (or 1 on timeout/signal/assert failure) for CI use. Asserts are
  literal-substring comparisons (`--expect-exit` compares the integer
  code); every evaluated check is recorded as structured evidence in
  the result's `asserts.checks`, never silently.

Safety model: nothing is auto-approved or auto-executed; `verify run`
refuses unapproved records with `VERIFY_COMMAND_NOT_APPROVED`. Commands
are stored as literal argv (no quoting, no shell metacharacters, no
absolute paths or `..` segments); execution uses `spawn` with an args
array — never a shell string nor `shell:true` — with a timeout (120 s
default, 600 s cap), bounded captured output and a `cwd` contained in
the project. The declared `executesProjectCommands:false` capability still holds:
the harness never runs commands on its own initiative; `verify run` is
an explicit operator order.

Windows: `.cmd`/`.bat` wrappers remain forbidden. When the `npm`/`npx`
pin is Node's extensionless shim, the runner applies a closed rewrite to
the real `node_modules/npm/bin/*-cli.js` entrypoint through the current
Node runtime, without a shell. Evidence includes `pinnedExe`,
`resolvedExe`, `resolvedArgv` and `shimRewrite`; an absent, linked or
non-regular structure fails with `VERIFY_EXEC_REJECTED`. Verified with
`node --test tests/verify-commands.test.mjs tests/verify-path-pin.test.mjs`
(31 pass, 0 fail).

### Executed `verify run` evidence (verification schemaVersion 2)

In an enrolled workspace, `verify run` also attempts to journal an immutable
execution artifact at `<paths.state>/verify-runs/<runId>.json` as one
`verify-run` event. The result JSON includes `runEvidence`:

- `state:'journaled'` plus `reference` when the operation was confirmed;
- `state:'unconfirmed'` when a recoverable operation exists but is not yet
  confirmed;
- `state:'not-journaled'` with `code`/`detail` when enrollment is absent or
  the write failed. A reference is never fabricated.

`reference` is exactly `{runId, commandId, operationId, eventId,
sourceHash}`. A `schemaVersion:2` verification must carry that reference in
every check as `verifyRun`; no check may omit it and two checks may not reuse
the same `runId`. To avoid copying it by hand, `verify run ID --evidence FILE`
writes the assembled check from the confirmed run (and extends an existing
file, one check per `runId`); without a confirmed reference it fails with
`VERIFY_RUN_NOT_JOURNALED`:

```json
{
  "schemaVersion": 2,
  "checks": [{
    "command": "node scripts/ok.mjs",
    "cwd": ".",
    "status": "pass",
    "evidence": "verify-run journaled",
    "verifyRun": {
      "runId": "<uuid>",
      "commandId": "vc<12-hex>",
      "operationId": "<uuid>",
      "eventId": "<uuid>",
      "sourceHash": "<64-hex>"
    }
  }]
}
```

When evidence is attached, accepted and closed, the runtime resolves the
committed journal event, reads the snapshot by hash, validates the closed
artifact and requires exact agreement on `command`, `cwd`, `commandId` and
the executor-derived result. The derivation is closed: timeout/signal =>
`error`; with asserts, `pass` only when every assert passes; without asserts,
exit 0 => `pass` and any other code => `fail`. A missing, uncommitted,
adulterated or reused reference fails closed with `INVALID_EVIDENCE`. The
durable artifact stores stdout/stderr digests and byte counts, not their
contents.

Versioning and grandfathering: verification without `schemaVersion`, or with
`schemaVersion:1`, remains the historical attestation for the light and
manual routes. `doctor` reports it in `verification-evidence` as a warning
(`legacyUnbound`) instead of rewriting old records. Formal tasks (`specId` +
`designId`) are stricter: ACCEPT/CLOSE and the methodology ACCEPT gate refuse
legacy verification with `INVALID_EVIDENCE` and require `schemaVersion:2`
with `verifyRun` bindings. Invalid `schemaVersion:2` payloads are strict
failures. This evidence proves that the harness executed that approved argv
and journaled the bounded observation; it does not authenticate identity,
intent, semantic coverage or anything outside the supervised flow.

### Registered review independence (review schemaVersion 2)

The historical `fresh` review compares the declared `authorContext` and
`reviewerContext` strings. That is not enough to distinguish contexts: two
different strings can name the same operational session. A
`schemaVersion:2` review adds `authorContextId` and `reviewerContextId`
(UUIDs of sessions registered under `<paths.state>/sessions/`):

- both ids are required, distinct and must resolve to valid sessions;
- the `authorContextId` session must belong to the reviewed task;
- the reviewer session must exist as an independent registered record, but its
  `taskId` is not falsely treated as proof of the real host boundary;
- validation repeats when evidence is attached, accepted and closed.

`doctor` classifies posture in `review-independence`:
`separate-registered` for valid schemaVersion 2, a `legacy-declared` warning
for old label-only reviews, `waived` for an explicit waiver, and failure for
missing/invalid strict registrations. These identifiers remain declarations of
operational context, not cryptographic identity or proof that the host really
used separate reasoning contexts.

### "Green" by context: `ready` versus legacy `needs-attention`

`doctor` summarizes the outcome in `summary` (`ok`/`warnings`/`failures`) and
publishes `status: 'ready'` only when there are no warnings; any warning
publishes `status: 'needs-attention'`, but checks with
`severity: 'warning'` do not count as `failures`. What counts as "green"
depends on the context, and must be read as follows:

| Context | Expected state ("green") | Exact definition |
|---|---|---|
| Freshly initialized, no recorded evidence | Strict `ready` | `status: ready`, `warnings: 0`, `failures: 0`. `verification-evidence` passes with `no verification evidence recorded` (`legacyUnbound: 0`, `bound: 0`, `invalid: []`), and so does `review-independence`, because there are as yet no checks or reviews to classify. |
| Daily operation with declared evidence (`schemaVersion: 1` and/or label-only `fresh` review; tasks already closed in `CLOSE`) | Normal, non-blocking `needs-attention` | `status: needs-attention`, `failures: 0`, and every non-`ok` check is a legacy warning: `verification-evidence` with `legacyUnbound > 0` and `invalid: []`, and/or `review-independence` with `legacyUnregistered > 0` and `invalid: []`. Its own `detail` says so in the check itself ("expected in daily operation, non-blocking; failures remain 0"). This state does not block the lifecycle: `ACCEPT`/`CLOSE` already validated the attached evidence; `doctor` describes the grandfathered posture, it does not invalidate it. The documented happy path (quickstart with declared evidence) ends here, and that is success for daily operation, not a failure to chase by enrolling a workspace. |
| Release / strict posture | `ready` required | Before publishing, the operator explicitly requires `status: ready` (zero warnings and zero failures): that requires migrating evidence to enrolled `verify run`-bound `schemaVersion: 2` and reviews to registered (`schemaVersion: 2`) or explicitly `waived`, plus resolving any other warning. The harness does not publish or block a publication by itself: requiring `ready` is the release operator's explicit check. |

In no context is a legacy check with `failures > 0` or a non-empty `invalid`
expected: an invalid strict check (broken `schemaVersion: 2` binding or
malformed record) is a real failure at init, in daily operation and at
release.

### Actionable operational debt in `doctor`/`context` (task 85e6d370)

`context` and `doctor` turn operational debt into early non-blocking signals,
always read-only and never draining or mutating anything on their own:

- **Journal outbox:** default threshold `max(1, ceil(1% of
  maxPendingOperations))` (100 under the default 10000 policy) or oldest
  index age above 7 days (configurable `outboxMaxAgeDays`), with programmatic
  overrides (`outboxWarnThreshold`, `outboxMaxAgeDays`) in `doctor` and
  `context`. The warning names the count, the oldest index timestamp and the
  two explicit owner decisions: `scopegrain vantadb sync --project . --apply`
  (drain acknowledged projections) or `scopegrain journal compact --project .
  --retire-pending --reason TEXT --apply` (retire pending ones). A threshold,
  age or capacity warning never counts as a failure.
- **Stale structure index:** `doctor` emits the `structure-index` check as a
  warning when a stored index exists and its fingerprint differs from the
  live stat-only rescan, with `scopegrain structure refresh --project .
  --apply`; `context` announces it in `warnings` and
  `structure.recommendedCommand`. A missing index is optional cache and does
  not warn.
- **Derived task docs:** `doctor` emits `task-docs` as a warning when a
  derived task `.md` no longer matches the authoritative JSON
  (`snapshotState`/`sourceRevision` or another field); `context` emits the count and one
  sample id. Regeneration stays explicit with `scopegrain task doc --project
  . <id> --apply`.

### Formal-route `verify-run` binding and legacy backfill (task 0517d601)

`doctor` classifies verification evidence for formal tasks (`specId` +
`designId`) separately: `verification-evidence` exposes
`legacyUnboundFormal`, `formalLegacyTasks`, `checks`, `bound` and
`boundOfChecks`, and its detail names how many legacy attestations belong to
the formal route. The warning stays non-blocking for `doctor`, but the
formal gate itself now enforces the floor: `evaluateMethodology`/ACCEPT
(`src/core/methodology.mjs`), the ACCEPT/CLOSE transition gates
(`src/core/transition.mjs`) and the shared helper in `src/core/evidence.mjs`
refuse a formal task whose verification is not `schemaVersion: 2` with
`verifyRun` bindings, returning `INVALID_EVIDENCE`. The only safe backfill is
stated in the error and the doctor fix: re-execute the approved check with
`scopegrain verify run <id>` in an enrolled workspace and attach
`schemaVersion: 2` verification carrying the returned
`runEvidence.reference`. A `verifyRun` binding is never synthesized or
reconstructed from a legacy attestation; an invalid strict `schemaVersion: 2`
payload stays a strict failure. The recurring B4 audit (`node
eval/audit/evidence-audit.mjs --project .`) measures real binding coverage
and tasks without verification/review.

### Mutable owned stores: unified facade and CLI/MCP wiring (tasks 395cd2c2/4311e8ab)

`src/core/owned-flow.mjs` defines the unified model for the four mutable
owned domains (task, approval, session, workspace/areas):
`MUTABLE_OWNED_DOMAINS` declares store and methods,
`createOwnedFlowStores` builds all four stores under one validated `areaIds`
grant (the workspace store binds first and fails closed when the workspace is
not enrolled), `createOwnedFlowForWorkspace` builds the four stores from the
enrolled workspace areas and fails closed with `WORKSPACE_NOT_FOUND` when no
descriptor exists, `resolveOwnedFlowRoute` decides explicitly between
`legacy` (default, never adopting legacy records implicitly) and `owned`
(`owned: true`), and `ownedFlowAreas` exposes the enrolled areas or `null`.
The wiring is explicit opt-in only: CLI `task create|show|transition`,
`approval create|show|answer`, `session create|show|record|resume`,
`workspace show|init` accept `--owned`; MCP `task_create`, `task_transition`,
`get_task`, `approval_create`, `approval_answer`, `approval_get`,
`session_get`, `session_resume` accept `owned:true`. Session create/record and
workspace operations remain CLI-only (no MCP tool exists; the 79-tool profile
is unchanged). Without the flag the legacy path is unchanged; with it an
unenrolled workspace or an unknown/out-of-grant area fails closed and legacy
records are never adopted. `approval answer --owned` requires
`--apply`/`apply:true` (no owned preview; batch stays legacy) and `workspace
init --owned` updates areas of an enrolled descriptor. `tests/wave-owned-flow.test.mjs`
exercises the facade and `tests/owned-verify-wave-flow.test.mjs` covers CLI,
MCP, fail-closed and legacy-default parity.

### One-time discovery fingerprint migration (tasks 274/279, 2026-12-12)

`fingerprintParts` now includes the bounded hashed content of instruction
files (root `README.md`, every nested instruction and —since task 709—
also root `AGENTS.md`/`CLAUDE.md`, whose post-init projection shares the
same render init writes). In already-enrolled projects, the first
pass after updating shows `changedDiscovery` exactly once: that is the
expected migration, not real drift; it resolves by re-pinning with the
command the check itself indicates, and the next pass returns to the
previous state. No manual action on instruction files is required.

### Schedulable programmed monitoring (task 448): `doctor --programmed` and `journal verify --programmed`

No daemon of its own, no network, and nothing installed on the system:
the operator manually registers the invocation with their Task
Scheduler/cron (or runs it on demand) and the run returns stable
evidence for alerting. There is one combined invocation and its
standalone form:

```text
scopegrain doctor --project PATH [--config REL] --programmed
scopegrain journal verify --project PATH [--config REL] [--expect-digest HEX] [--skip-chain-scan] --programmed
```

`doctor --programmed` is the single continuous-monitoring invocation:
it runs the full `doctor` report (including the CLI
`backup-encryption` check) and, over the enrolled workspace, a full
journal integrity verify, and folds both into one JSON envelope on
stdout. `journal verify --programmed` is the same programmed form on
its own, with the classic `verify` options (`--expect-digest`,
`--skip-chain-scan`) honoured. Without `--programmed`, both surfaces
are unchanged: `doctor` stays read-only and `journal verify` keeps its
historic result and `--fail-on-error`.

Stable shape (the same object on stdout, in the last-run record, and
as one JSON line in the log):

| Field | Value |
|---|---|
| `schemaVersion` | `1` |
| `mode` / `verb` | `programmed` / `doctor` or `journal verify` |
| `level` | `info` (no findings), `warn` (warnings only) or `error` (attributable failures) |
| `verdict` | `ok` only with `level: info`; `needs-attention` otherwise |
| `exitCode` | `1` only with `level: error`; `0` on `info`/`warn` (usage errors still exit `2` on stderr) |
| `at` | ISO finish instant of the run, per the local clock |
| `doctor` (`doctor` verb only) | `status`, `summary` (`ok`/`warnings`/`failures`), and the name lists `failures`, `warnings`, `grandfatheredWarnings`, `informationalWarnings` (unique names in first-appearance order; exact counts live in `summary`) |
| `journal` | `ok`, `signed`, `checks` count, `failedChecks` list, and — when verification threw — `error: {code, message}` with `failedChecks: ["journal-verify-error"]` |
| `state` | project-relative `lastRun` and `log` paths of the written record |

What counts as a new failure versus an inherited warning is fixed by
the `classifyDoctorFindings` classifier in `src/core/doctor.mjs`, the
same partition as the "Green" section above:

- **Failure (`level: error`, exit 1):** every `doctor` check with
  `ok: false` and no `severity: 'warning'` (including a strict-invalid
  `verification-evidence` or `review-independence`, with non-empty
  `invalid`: never legacy), or any journal check in `failedChecks`.
- **Grandfathered inherited warning (only `level: warn`, exit 0):**
  `verification-evidence` with `severity: 'warning'`,
  `legacyUnbound > 0` and `invalid: []`, and/or
  `review-independence` with `severity: 'warning'`,
  `legacyUnregistered > 0` and `invalid: []`. These are the names in
  `doctor.grandfatheredWarnings`; in daily operation their presence is
  the normal state described above, not an alert.
- **Informational warning (only `level: warn`, exit 0):** `rule-lint`
  and `agentshield-diagnostic` are advisory by design and never raise
  the run level; they are also listed in
  `doctor.informationalWarnings`, together with the grandfathered
  legacy subset, separating informational signals from actionable
  failures without hiding them from `warnings`.
- **Non-grandfathered warning (only `level: warn`, exit 0):** the
  remaining `severity: 'warning'` checks; they appear in
  `doctor.warnings` so a human NOC can watch for new names, but they
  do not raise exit 1.

State record (only this mode writes; that is its explicit contract):

- `<paths.state>/programmed/doctor.json` and
  `<paths.state>/programmed/journal-verify.json`: the last run of each
  verb, atomically overwritten on every invocation.
- `<paths.state>/programmed/programmed.jsonl`: one JSON line per run
  (both verbs interleaved; filter by `verb`). The harness neither
  truncates nor rotates it: archiving/rotating it is the operator's
  job.

Cadence: the quarterly stack review of task 430 (anchors 2026-12-12,
2027-03-12, 2027-06-12, 2027-09-12; see [ecosystem.md](ecosystem.md))
is the declared moment to run `doctor --programmed` and read its
`doctor.json`; the operator may additionally schedule it as often as
they decide (daily, weekly) — that external cadence is neither imposed
nor installed by the harness. Honest limits: the programmed record is
local operational evidence, not a signed attestation (the signature
lives in the verified journal); the envelope does not replace reading
the full checks of an interactive `doctor`, and the journal half
requires the enrolled workspace just like `journal verify`.

### Declared compatibility (task 471): promise against evidence

The public compatibility policy now lives in the
[product contract](product-contract.md#public-compatibility-and-deprecation-policy).
This note pins what evidence backs it and what does not:

- **Node:** declared requirement `>=22` (`engines`); the executed local
  evidence is Node v26.8.1 on Windows (historic sections above) and
  this page itself warns that the 22 minimum and other operating
  systems have not been tested locally; the CI 22/24 × ubuntu/windows
  matrix is declared and task 453 (2026-12-12) publishes a local
  per-step proxy for its current 4-job shape, with declared method
  and limits (not GitHub times: no 4-job-shape run is cited as
  measured yet). So `>=22` is a requirement, not per-version
  validation.
- **Live pilots (self-run, already recorded above):** OpenCode
  `v2.3.2` (2026-11-23), Devin Local (2026-11-17) and Antigravity
  App/CLI (2026-11-19). The task-383 re-test (December) adds: Devin
  works on this machine (temp-fixture doctor with 15 `CFG005`
  warnings, 0 failures), Codex degraded under `codex-cli 0.125.0`
  (without trust it ignores the configuration), Claude with no CLI on
  the machine, and the Antigravity CLI absent (not re-validated; only
  temp-fixture projections). A generated projection is not a tested
  execution.
- **OpenCode `>=2.4.3` (task 390):** the upgrade was validated on
  2026-12-29 with `opencode v2.6.7` on VantaDB (self-run: merged config,
  agents, MCP and skills); intermediate versions `2.4.x`/`2.5.1` were not
  tested and no compatibility with them is claimed.
- **Coherence with task 548's "green":** the legacy reading the policy
  promises is the same one `doctor` classifies — `schemaVersion: 1`
  verification and label-only `fresh` reviews are read with a warning
  (`legacyUnbound`/`legacy-declared`), never rejected or rewritten;
  that remains normal, non-blocking `needs-attention` in daily
  operation, and only the strict release posture requires migrating.
  Nothing added by task 471 changes that state.
- **Literal task-471 checks (2026-12-12, counts re-verified on 2026-12-17):**
  manifest count by execution
  (`resources/manifest.json` version `0.1.31`, 168 entries, 36 aliases;
  tiers `core` 109 / `advanced` 55 / `experimental` 4); local links of
  the new section in both `product-contract.md` files, 22 reviewed and
  0 missing; `node scripts/generate-docs.mjs --check` green
  ("generated documentation is up to date"); and
  `node --test tests/docs-cli-drift.test.mjs tests/catalog.test.mjs`
  at 33 pass, 0 fail. Verification against release `0.2.0` is not
  claimed: that release does not exist yet (tags `v0.1.0`/`v0.1.1`).

### CI line-coverage gate for `src/core` (task 667): measured baseline

The `audit` job in `.github/workflows/verify.yml` has been blocking
since task 440 (`npm audit --audit-level=moderate` on the root and
`viewer/` trees); it is not informational. This note closes the
other half of the task-440 contract, which that slice left as
"reported, not gated": the coverage step of the `test` job no
longer only reports, it asserts a line floor.

- **Mechanism (already present, no network or new dependencies):**
  Node's native reporter, `node --test --experimental-test-coverage`,
  behind the `test:coverage` script. The reporter breaks coverage
  down by file; with `--test-coverage-include="src/core/**"` its
  aggregate `all files` row covers only the `src/core` files loaded
  during the run. Declared scope caveat: this is Node's default
  denominator (no `--test-coverage-include-all`), so a `src/core`
  file never loaded by the suite stays out of the calculation; the
  gate also asserts no branch or function thresholds.
- **Measured baseline:** 79.09% lines (the `line %` column of
  the `all files` row) on 2026-12-12, at HEAD `b64206907b9aa6e3ba5cc68273061c45ee14ecc4` (Windows,
  Node v26.8.1, npm 11.6.0), with the exact command:
  `node --test --experimental-test-coverage --test-coverage-include="src/core/**" --test-concurrency=1 tests/*.test.mjs`.
  It is the exact equivalent of the CI step without the threshold
  applied yet (`npm run test:coverage` runs that same command since
  this task). Method: literal reading of the aggregate the reporter
  itself computes over the included scope; no per-file percentages
  were averaged and no new harness was invented.
- **Threshold set:** the declared integer floor of the measurement,
  `--test-coverage-lines=79`, applied in the
  `Run complete test suite with coverage report (src/core line gate)`
  step of `verify.yml` (ubuntu/Node 24 cell), always at or below the
  locally measured figure: the gate is born to not regress, not to
  pretend an unreachable target. The task-440 `audit` job and every
  other step stay intact.
- **Exceptions:** `policy/exceptions.json` and `scripts/check-exceptions.mjs` run in the CI lint job (and `npm run exceptions:check`): an exception requires id, scope, approvedBy, until and reason, and expired ones fail. There are no active exceptions today. If one is ever needed, it must be
  documented in the workflow comment before merging, with its id,
  reason, expiry date and removal condition; lowering the floor
  without a recorded re-measurement is not an exception.
- **Local gate demonstration:** with the workflow's exact command
  (including `--test-coverage-lines=79`), the reporter printed
  `all files | 79.17` lines with no `does not meet threshold`
  error: the floor holds at the real measurement. The process exit
  was 1 only because of tests unrelated to the gate in that run
  (2571 tests, 2567 pass, 2 fail — the historic
  `owned-specifications:716` and a junction `EPERM` in
  `resource-boundaries:107` —, 2 skipped); neither is that exit
  presented as a green suite nor as a threshold failure, which was
  never emitted. The negative demonstration uses a disposable
  `%TEMP%` fixture with the same
  mechanism (without touching `src/`): the fixture reports 62.50%
  lines; with `--test-coverage-lines=50` the command exits 0 and
  with `--test-coverage-lines=100` it fails with exit 1 and the
  literal error `62.50% line coverage does not meet threshold of 100%.`
- **Honest limits:** the measurement is local (Windows/Node 26.8.1)
  against the ubuntu/Node 24 CI cell; the integer floor absorbs
  minor cross-platform variation but certifies no equality between
  platforms. Nothing runs on GitHub from this task: the gate's first
  remote execution is the workflow's after it merges. This coverage
  run measures coverage; it is not presented as a green complete
  suite (an unrelated red inside the run, e.g. the historic
  `owned-specifications:716`, is neither changed by this gate nor
  made green by this measurement).

### CI times for the current 4-job shape (task 453): measured local proxy and instrumentation for the first real run

The only previous remote figure, ~3.6 minutes per job from run
44391417084 (2026-11-18), belongs to the 2-job shape then in force
and is **not** the current shape's baseline. This section publishes
what task 453 measured locally on 2026-12-12 and the minor
instrumentation added to `verify.yml` so the first real GitHub run
publishes its per-job times. No local time in this table is a GitHub
time: nothing was executed on GitHub from this machine and no run of
the 4-job shape is cited as measured.

- **Local measurement environment:** Windows, Node v26.8.1, npm
  11.6.0, HEAD `389f7f948e30d33a078f8894fd5ea638fb067e2b`, dedicated
  `sg/453` worktree with `node_modules` junctions (root and
  `viewer/`) to the main checkout: dependencies already existed, so
  CI's `npm ci` steps are outside every local figure. Date:
  2026-12-12 (UTC).
- **Method:** one timed run per command (`[Diagnostics.Stopwatch]`
  in PowerShell around `cmd /c <literal command>`); `hyperfine` is
  not installed on this machine (checked), so there is no minimum or
  median of N: each row is a single pass, and where Node's reporter
  publishes it, its `duration_ms` is also cited. No network:
  `npm audit` and `npm ci` were not run locally.
- **CI instrumentation added (no gate touched):** in each of the 4
  jobs, a first step records `SG_JOB_START_EPOCH` via `$GITHUB_ENV`
  and a final `if: always()` step publishes to `$GITHUB_STEP_SUMMARY`
  a table with job (plus Node/OS matrix on `test`), runner OS, run
  ID, commit and seconds elapsed since the timing step. Per-step
  times remain those of the run's step list in the GitHub UI;
  nothing is re-executed to measure it, and the suite commands,
  coverage 79, moderate audit and `timeout-minutes` values are
  untouched. The published elapsed excludes runner queueing and
  provisioning (it starts before checkout and ends at the summary
  step). After merge, the first real run is the authoritative
  source: this table must then be updated with that run's ID, date
  and elapsed/step-list times.
- **Startup budget (task 403):** the `<= 100 ms` overhead budget over
  `node -e 0` (`tests/startup-budget.test.mjs`, see "CLI startup
  latency") measures individual CLI invocations; it does not apply
  to this table's per-job times and is neither validated nor
  violated by them. It is linked only to keep both concepts apart.

| Job | Locally measured step (literal command) | Local wall time (1 run) | Result of that run | Honest scope |
| --- | --- | --- | --- | --- |
| `test` (non-coverage cells) | `npm test` (= `node --test --test-concurrency=4 tests/*.test.mjs`) | **565.9 s** (9.43 min); reporter `duration_ms 565150.7` | exit 1: 2596 tests, 2593 pass, 1 fail, 2 skipped; sole failure the historic `owned-specifications:716` (assertion at :716), a known baseline unrelated to this task | Windows/Node 26 proxy against CI Node 22/24 × ubuntu/windows cells; not a GitHub time |
| `test` (ubuntu/24 cell) | `node --test --experimental-test-coverage --test-coverage-include="src/core/**" --test-coverage-lines=79 --test-concurrency=1 tests/*.test.mjs` | **1292.4 s** (21.54 min); reporter `duration_ms 1290049.7` | exit 1 only through `owned-specifications:716` (same counts: 2596/2593/1/2); `all files` 79.23% lines with no `does not meet threshold` error: the 79 gate holds in this run | Serial + coverage against concurrency 4 without coverage: the 2.28x ratio confounds both differences and is not attributed to coverage alone |
| `test` (pre-suite gates) | `npm run lint:core`; `node scripts/generate-docs.mjs --check`; `npm run typecheck:core` | 3.17 s; 0.40 s; 1.03 s (sum of separate runs: 4.60 s) | lint exit 1 (5 `no-control-regex` errors); docs-check exit 0; typecheck exit 1 (5 TS errors) at this HEAD | Times of failing runs: on real CI those steps stop the job before the suite while they stay red |
| `test` (eval) | `node --test tests/eval/scenarios.test.mjs` | **21.33 s**; reporter `duration_ms 21194.6` | exit 0: 2 pass, 0 fail | Post-suite step on every cell |
| `test` (rest) | checkout, setup-node, `npm ci`, manifest guard (PR only), CLI smoke (ubuntu only) | not measured | — | Exist only on a real runner; they will fall inside the step-summary elapsed and the first run's step list |
| `audit` | `npm audit --audit-level=moderate` (root) and `npm --prefix viewer audit --audit-level=moderate` | not measured | — | Needs the npm registry (network): not run locally; the blocking moderate gate (task 440) is unchanged |
| `package` | Declared PowerShell equivalent of the syntax check (`node --check` over 169 `*.mjs` in `bin`+`src`); `npm pack --ignore-scripts --pack-destination <tmp>` | 10.24 s; 3.07 s (659 entries, 2.7 MB) | syntax exit 0 (0 failures); pack exit 0 | Declared equivalents, not CI's literal steps: the real "Pack dry-run" step runs `prepack` (viewer build + `npm test`, measured in their rows: 13.96 s and 565.9 s separately) and was not re-run complete here; summing separately measured components gives ~593 s, which is **not** a measured job time. Root+viewer `npm ci` excluded (network/install) |
| `viewer` | `npm run lint` (13.29 s); `npm run typecheck` (18.30 s); `npm run test` (31.31 s, vitest 268 tests); `npm run build` (13.96 s), in `viewer/` | Sum of separate runs: **76.86 s** | All four exit 0 | Proxy of the measurable steps; viewer `npm ci` on CI (network/install) still missing. The sum is not a job run |

Honest reading of the table: the only timed rows are concrete local
steps on one Windows machine with Node 26; CI jobs run on Node 22/24
× ubuntu/windows matrices (or ubuntu for `audit`/`package`/`viewer`)
after checkout and `npm ci`, so real per-job times will only be
published by the first post-merge run, via each job's step-summary
elapsed and the run's step list. The declared `timeout-minutes`
(`test` 180, `audit` 15, `package` 90, `viewer` 30) remain ceilings,
not measurements. The historic `owned-specifications:716` red
appears in both suite runs of this table and is declared as their
sole failure; this measurement neither hides it nor introduces it.

### Performance P-02/P-05: per-process memoization, signatures and skills cache (tasks c358c131/d9456274, 2026-12-31)

- **Catalog (`src/core/catalog.mjs`)**: installation document content is
  memoized per process keyed by `abs` plus the
  `size:mtimeMs:ctimeMs:maxDocumentBytes` signature (bounded LRU of 1024
  entries). Snapshot `getResource` still re-reads and re-hashes every
  delivery (an edit preserving mtime still moves `ctime`, invalidates the
  signature and fails closed as before); only one `verifiedDirs` set is
  shared per logical operation (P-02b) so directory prefixes are checked
  once while the leaf is still re-checked. `loadCatalog`, `catalogFiles`
  and `resolveEccSelection` share that set; `renderNativeAdapters` shares
  its own and reuses the canonical description already read per entry
  (previously skill/command files were read twice). `doctor` keeps the
  validated installation catalog and reuses it in `upgrade` and
  `docs-cli-drift`, shares `verifiedDirs` in its `generated` comparison,
  passes the persisted structure index (`structureIndexFor`) to
  `inspectProject` instead of re-walking source bodies, and
  `bytesEqualOnDisk` uses a size precheck + one bounded read.
- **Skills (`src/core/skills-manifest.mjs`)**: new root signature
  (`rootSignature`: sha256 over validated roots docs, descriptors, limits,
  root status/realpath and per-skill name/type plus `SKILL.md`
  `size:mtimeMs:ctimeMs`; exotic trees with symlinks or unreadable entries
  return `null` and force a live scan). The persisted index stores that
  signature; `buildSkillsManifest`, `listSkills`, `searchSkills`,
  `showSkill` and `skillsStatus` reuse the index only when the signature
  matches and the recomputed manifest fingerprint is valid, backed by an
  in-process cache bounded to 8 manifests. Queries still never write the
  index; a corrupt index or changed signature falls back to the live scan.
- **New tests:** `tests/perf-wave-doctor-catalog.test.mjs` (memo and stat
  invalidation, fresh snapshot delivery, single resource read in
  `renderNativeAdapters`, doctor with persisted structure index) and
  `tests/perf-wave-skills-manifest.test.mjs` (persisted reuse without
  opening `SKILL.md` in a child process, invalidation on content/size/ctime,
  add/remove and symlink branch without cache).

Reproducible measurement (Windows 11, 12 vCPU, Node v26.8.1, 2026-12-31,
same machine; `doctor`/`context` from the current tree and baseline
extracted with `git archive HEAD | tar -x -C <tmp>/sg-baseline-head`, both
against this repo's `.scopegrain`, interleaved runs):

```powershell
$base = Join-Path $env:TEMP 'sg-baseline-head'  # git archive HEAD | tar -x -C $base
node "$base/bin/scopegrain.mjs" doctor --project .
node bin/scopegrain.mjs doctor --project .
node "$base/bin/scopegrain.mjs" context --project .
node bin/scopegrain.mjs context --project .
```

| Measurement | Before | After | Honest limit |
| --- | --- | --- | --- |
| `doctor` CLI (full repo, 2 interleaved runs) | **6169 / 5324 ms** | **2520 / 2525 ms** | `<5000 ms` target met on this machine; concurrent host load varied across sessions (in another, heavier interleaved pair: baseline 8191/8322 ms, current 3598/3749 ms). Not portable certification |
| `context` CLI (2 interleaved runs) | 5493 / 5144 ms | 5037 / 4989 ms | No change attributable to this wave: residual cost sits in `context-packet`/readiness/archive (outside the modified files); the `<1000 ms` target remains pending |
| `listSkills` with 1000 synthetic skills (same process, after the first call) | 568-571 ms (typical; one 906.9 ms run) | **18.5-21.3 ms** | Measures warm calls with the in-process cache; first call with signature + full scan takes ~575 ms (the original scan work) |
| `listSkills` in a fresh process with the persisted index applied | 542.9 ms (baseline, ignores the index) | **17.6-31.7 ms** | The index is published once with `refreshSkillsIndex(...{apply:true})` (~559 ms); queries only stat roots and validate the fingerprint |

Reproducible skills fixture: temp directory with `config.json` generated by
`createConfig` (`hosts:['opencode']`), isolated
`HOME`/`SCOPEGRAIN_USER_CONFIG`, and 1000
`.opencode/skills/skill-<i>/SKILL.md` files with frontmatter
(`description: Synthetic skill <i> ...`, categories/tags) and ~1.1 KB of
body; `listSkills(ctx,{ env })` is called three times with the current
module and with `src/core/skills-manifest.mjs` extracted from `HEAD`, and
after `refreshSkillsIndex(ctx,{ env, apply: true })` in a fresh child
process. Permanent regression test: `tests/perf-wave-skills-manifest.test.mjs`.

Focused suites run on 2026-12-31 (Windows, Node v26.8.1):
`node --test tests/perf-wave-doctor-catalog.test.mjs
tests/perf-wave-skills-manifest.test.mjs` -> 7 pass, 0 fail;
`tests/doctor.test.mjs tests/native-adapters.test.mjs
tests/core-perf-context-structure.test.mjs tests/wave-doctor-debt.test.mjs
tests/agent-routing-model-presets.test.mjs` -> 75 pass, 0 fail;
`tests/skills-manifest.test.mjs tests/skills-manifest-hosts.test.mjs` ->
11 pass, 0 fail; `tests/catalog.test.mjs
tests/catalog-structure-perf.test.mjs tests/resource-snapshots.test.mjs
tests/catalog-overlay.test.mjs` -> 39 pass, 0 fail.

## External journal anchor

`journal export-anchor --project PATH [--config REL] [--apply]` builds a
self-contained JSON artifact from the latest signed checkpoint. The default
preview prints the artifact without writing; `--apply` creates it, without
overwriting divergent content, at
`<paths.state>/integrity/anchor-<checkpointSeq>-<timestamp>.json`. The artifact
carries `checkpointDigest`, `chainHead`, the complete signed checkpoint, the
Ed25519 signature, the SPKI/PEM public key and the closed offline-verification
instructions. The operator must copy that file outside the project tree: the
in-project copy is only the initial export, not media separation.

Offline verification:

```text
scopegrain journal verify-anchor FILE [--project PATH] [--config REL] [--fail-on-error]
```

Reads `FILE` under a size bound, writes
nothing and requires no project context. It validates the closed shape,
`sha256(canonicalJSON(checkpoint))`, the public-key `keyId` fingerprint and the
signature over the canonical checkpoint bytes. When `--project` is passed, it
adds the `external-anchor` prefix cross-check against the bound local
journal: the local line carrying the anchor's `checkpointSeq` must keep the
anchored `checkpointDigest`, `chainHead`, `headSequence` and `keyId`
(legitimate advancement after the anchor does not break the cross-check;
history rewrite does). It does not prove the
copy's provenance or that the key is authentic; that trust comes from
preserving the exported copy outside the attacker's reach or from
authenticating the key through an independent channel.

`checkpointDigest` is the external reference. If the journal was not supposed
to advance, compare it with `journal verify --expect-digest HEX`. When later
legitimate checkpoints exist, that flag is not a prefix comparison:
`journal verify-anchor --project` already performs the `external-anchor`
prefix cross-check against the anchor's `checkpointSeq` line, and
`journal verify` validates the complete chain.

## Pilot telemetry artifact

```text
scopegrain journal export-telemetry --project PATH [--config REL] [--apply]
scopegrain journal verify-telemetry FILE [--fail-on-error]
```

`journal export-telemetry` is an opt-in, offline, create-only pilot exporter.
The dry run prints the complete artifact without writing; `--apply` creates
`pilot-export/telemetry-<window>-<digest>.json` in the project root, outside
`.scopegrain/`. Content is limited to hashed pseudonyms, states, counts,
sequences, hour buckets and journal aggregates. It includes no titles, paths,
prompts, snapshots, free text or raw UUIDs; even so, pseudonymization does not
guarantee anonymity in small samples and the artifact must be reviewed before
sharing.

`journal verify-telemetry` validates the closed shape, embedded anonymization
contract and `contentDigest` over
`canonicalJSON({source,window,tasks,totals})` offline. It detects file editing
or corruption; it does not authenticate the participant or prove that the
aggregated source state was honest. `--fail-on-error` returns exit 1 when
verification is not `ok`. The operational allowlist and consent/submission
procedure are in [pilots/telemetry-export](pilots/telemetry-export.md).

## Stale structure compaction and opt-in MCP usage signal (2026-12-31)

Session packet: when `structure.stale: true`, the `structure` section no
longer dumps the outdated index row slice; it keeps `fingerprint`, `summary`,
`liveFiles`, `recommendedCommand` and, with an active scoped task,
`relevant.matched`/`relevant.total` with `files: []`, `filesOmitted: true`
and `filesOmittedReason: "structure-index-stale"`. A fresh index keeps the
bounded 200-row slice and `--no-structure` (stored view, `stale:null`) keeps
the previous shape. Measured on a reproducible fixture (400 files in scope,
active workspace/task, `structureDebounceMs:0`, Node v26.8.1, Windows):

| Measurement (400-file fixture) | Before | After | Honest limit |
| --- | --- | --- | --- |
| Stale `structure` section | **20,061 B / 5,016 estTok** (200 rows) | **727 B / 182 estTok** (`files: []`) | Fixture reproduces the order of magnitude observed on VantaDB (~23 KB / 5,833 tok); VantaDB state was not touched |
| Stale total packet | **23,719 B / 5,930 estTok** | **4,380 B / 1,095 estTok** | `estTok` is `utf8-bytes/4`, not a real tokenizer |
| Fresh packet (control) | 23,593 B / 5,899 estTok | 23,593 B / 5,899 estTok | Unchanged: compaction applies to stale only |

The stat-only freshness probe is unchanged: the observed VantaDB duration
(48 -> 955 ms when stale) is the live rescan, not payload size, and remains
pending if speed is desired.

`metrics --usage` now declares the attribution limit in
`reader.mcpUsageLog` (`status` absent/ok/unavailable, `signal`, `entries`,
`malformed`, `truncated`, `maxEntries`, `maxBytes`, `optInEnv`, `hint`) and
in `limits`. The only MCP origin signal is opt-in: with
`SCOPEGRAIN_MCP_USAGE_LOG=1` in the MCP server process (stdio or HTTP), the
`createMCPServer` wrapper records one payload-free line
(`{schemaVersion:1, at, tool}`) per handled call in
`<paths.state>/cache/mcp-usage.jsonl`, capped at 2000 lines / 256 KiB
(oldest trimmed), best-effort and without counting direct `createMCPTools`
probes. New tests:
`tests/context-stale-metrics-wave-structure.test.mjs` and
`tests/context-stale-metrics-wave-mcp-usage.test.mjs`. LLM token consumption
per task is neither measured nor invented: the host does not expose it and
the report declares so.

`node --test tests/context-stale-metrics-wave-structure.test.mjs
tests/context-stale-metrics-wave-mcp-usage.test.mjs
tests/surface-usage.test.mjs tests/api-surface-usage.test.mjs
tests/context-structure-slice.test.mjs` -> 26 pass, 0 fail.

## Release 0.3.3 (2027-01-02)

- **Fresh full suite (local):** `npm run test:fast` on the fully integrated
  tree (merge of the owner-selected 11-task wave): **4129 tests,
  4127 pass, 0 fail, 2 skipped**. Two previous full runs each left a single
  failure, fixed and focally re-verified before the final green run: docs
  drift from the imported ECC verbs (documented in
  `docs/cli-reference.md`) and a live OpenCode smoke flake under
  concurrency 6 (`mcp list` on the fixture; retry budget widened in
  `scripts/opencode-smoke.mjs`).
- **Gates:** `npm run lint` 0 errors (2 pre-existing test warnings),
  `typecheck:core` 0 regressions over the baseline, `generate-docs --check`,
  `check-doc-claims`, `check-requirements` and `build-docs-site --check`
  (219 pages / 4231 links) green on the integrated tree.
- **Store closure:** 3 of the 11 tasks closed with evidence
  (`81c7c725`, `3f88fc6d`, `b1ea69ee`); `66e857e0` stays open (no scorecard
  dimension reaches 9/10) and the other 7 remain in PLAN with an evidence
  note: their closure is blocked by the methodology gate (sdd route /
  unresolved uncertainty), checked by dry-run. Integrated work is not
  conflated with administrative closure.

## Release 0.3.4 (2027-01-02)

- **Fixes:** (1) `src/hosts/render.mjs` now emits `["scopegrain", "mcp",
  "--project", ..., "--config", ...]` in global shim mode (previously the
  `mcp` subcommand was omitted and the shim printed brief help instead of
  starting the stdio MCP server); verified against OpenCode v2.7 on Windows
  (`sg-bare connected`). (2) `src/core/error-signature.mjs` skips
  approved/`ok` progress entries without an explicit `error` field,
  eliminating the `signature repeated x56: approve` false positive observed
  in `doctor`.
- **Focused verification:** `render-shim`, `native-shim-parity`,
  `win32-spaces-paths`, `win32-parity-677`, `error-signature`, `adapters`,
  `host-activation`, `opencode-follow-wave-docs`, `doctor` → **111/111
  pass**; `lint:core`, `typecheck:core` (0 regressions),
  `generate-docs --check`, `check-doc-claims`, `check-requirements` and
  `build-docs-site --check` (219 pages / 4231 links) green. Full suite and
  coverage gate run in `release.yml` before OIDC publish.
