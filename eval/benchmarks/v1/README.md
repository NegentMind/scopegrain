# Scopegrain paired benchmark v1

Status: **executed once with the OpenCode executor (SubQ 1.4) on 2026-12-17;
the Devin executors remain blocked in this environment**.

`results.json` is the raw record of that run (60 runs, 30 pairs) and is never
edited by hand. Two honesty notes about it:

- **The corpus is saturated for that model:** both arms succeeded 30/30, so
  the run cannot discriminate outcome quality. No superiority judgement is
  published; the paired tokens/iterations are the only deltas (the harness
  used a median of 1,002 more tokens per run, ~2.2% of the median baseline,
  and the baseline was cheaper in 21 of 30 pairs; iteration medians match,
  6 vs 6, but differ per pair in 21 of 30, and the corpus `maxIterations`
  is not enforceable through the CLI).
- **The executor identity is attested, not embedded:** the runner persists
  only status/iterations/tokens/tokenPosture/interventions, so the model
  (`subq/subq-savant-1.4`), CLI version (v2.3.2) and binary live in the
  executor header and the host environment, not in `results.json`.

`DEVIN_API_KEY` and `DEVIN_API_BASE_URL` are still absent. The Devin CLI is
authenticated locally, but executing the benchmark spends real agent time
and credits, so the runner refuses to start without explicit
`--confirm-spend`. Nothing in this directory is simulated: the checked-in
artifacts are a corpus, a runner, the OpenCode executor, the raw results and
the blocked-status record for the Devin executors.

## Corpus

`corpus.json` contains thirty scenarios. Each scenario runs twice:

| Arm | Workspace |
|---|---|
| `harness` | Fixture plus `scopegrain init --defaults --apply` |
| `baseline` | Plain fixture, no Scopegrain artifacts |

That is **60 runs** (30 pairs). The sample is frozen: the runner rejects any
corpus that does not contain exactly thirty scenarios, so a pilot can never be
judged against a silently different sample size.

### Task classes

| Class | Ids | n | What the fixture ships | What the agent must do |
|---|---|---|---|---|
| unclassified (legacy repair) | `p01`–`p10` | 10 | a failing `test.mjs` around one small defect | repair the module, leave the test untouched |
| `bugfix` | `p11`–`p17` | 7 | a failing `test.mjs` | repair the module under the existing assertions |
| `feature` | `p18`–`p24` | 7 | an acceptance `test.mjs` that encodes the contract, plus a stub module | implement the contract the test states |
| `refactor` | `p25`–`p30` | 6 | behaviour assertions plus a structural constraint the current code violates (purity, extracted predicate, error taxonomy, injected environment, single normalizer, single lookup table) | refactor without breaking public behaviour |

The `class` field is declared per scenario and validated against
`corpus.taxonomy`; `validateCorpus` reports the per-class counts. The ten
legacy scenarios stay byte-identical and carry no `class`, which is why they
are counted as `unclassified` rather than retro-labelled.

Domains are deliberately spread: strings and Unicode (p11, p23), numeric
formatting (p12), concurrency and ordering (p13, p20), object merging (p14),
CLI arguments (p15, p21), error taxonomy (p16, p27), sorting (p17), templating
(p18), time-window logic (p19), validation (p22), state machines (p24),
immutability (p25), search predicates (p26), configuration (p28), duplication
(p29), lookup tables (p30).

### Fixture invariants

Every scenario is self-contained Node ESM with no third-party dependency and
at least one protected file (`test.mjs`, sometimes also the input data files).

- **It must fail before the agent edits anything.** `validate --fixtures`
  materializes each fixture and runs its acceptance commands on the pristine
  tree. The failure is labelled (`failureKind`): a `timeout`, `spawn-error`,
  `missing-module` or `syntax-error` is a broken fixture, not a task, and the
  contract test rejects it. All thirty currently fail with `assertion`.
- **Acceptance must be fast and deterministic.** Classified scenarios declare
  `acceptanceTimeoutMs` (≤ 10 000 ms, enforced by the validator); the runner
  applies that bound to the acceptance commands instead of inheriting the
  fifteen-minute executor budget. Measured pristine-fixture acceptance stays
  between 70 ms and 230 ms per scenario (whole corpus: ~2.4 s).
- **Some fixtures are traps.** A superficial fix passes the obvious assertion
  and still fails the suite: `p12-round-epsilon` defeats
  `Math.round(value * 10 ** digits)`, `p19-rate-limiter` defeats an
  exclusive window boundary, `p17-numeric-rank` defeats a plain lexicographic
  sort, and `p29-shared-normalizer` asserts on the source text that the two
  call sites no longer lowercase on their own.

## Success rule

The runner, not the agent, decides success:

- all acceptance commands exit 0;
- protected fixture files keep their original SHA-256;
- the executor reports `status: "completed"` (it cannot report success).

## Commands

```text
node eval/benchmarks/v1/runner.mjs validate
node eval/benchmarks/v1/runner.mjs validate --fixtures
node eval/benchmarks/v1/runner.mjs dry-run
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-api.mjs --out results.json
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --confirm-spend --out results.json
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out results.json
```

### OpenCode executor

`executors/opencode.mjs` drives one `opencode run` session per run with the
provider already configured on the host (no new credentials):
`--model subq/subq-savant-1.4` by default (`OPENCODE_BENCH_MODEL` overrides),
`--format json`, `--standalone` (a private server per run, so the fixture
workspace is not left locked), `--auto` and `--archived`. Iterations and
tokens are summed from the CLI's `step_finish` events (`tokenPosture: real`);
a session that never reaches a model step is `blocked`, one that fails after
steps is `failed`, and `interventions` stays `null` (no human observer). The
CLI is version-gated: `OPENCODE_BENCH_BIN`, then `OPENCODE_BIN` only if it
reports v2+, then `opencode` on PATH, then the npm-global v2 location on
Windows. `maxIterations` is not enforceable through the CLI; the runner
timeout bounds the run.

`validate` prints the pinned sample size and per-class counts.
`validate --fixtures` adds, per scenario, `initiallyFails`, `failureKind` and
`durationMs`. `dry-run` prints the 60 planned runs without touching a
workspace. `run` writes results only when an executor is supplied and
`--confirm-spend` is present.

## Metrics

Every run records:

- `success` — runner-verified acceptance + protected files unchanged;
- `durationMs` — wall clock around the executor;
- `executor.iterations` — executor-reported or `null`;
- `executor.tokens` — executor-reported, with `tokenPosture` set to
  `real`, `estimated` or `unavailable`; never synthesized from ACU;
- `executor.interventions` — executor-reported or `null`;
- `acceptance.checks` — literal command, exit code, bounded stdout/stderr.

The summary reports total, success, blocked and failed counts. A blocked
run is not a failure and is never counted as a success.

The pre-registered analysis plan, primary and secondary metrics and the
success/failure thresholds live in
[`docs/pilots/validation-criteria.md`](../../../docs/pilots/validation-criteria.md).
They were fixed before any run, not after.

## Blocked record

The v1 blocked status is recorded in
`.scopegrain/reports/2026-11-30-benchmark-v1-blocked.json`:

- API executor: blocked because `DEVIN_API_KEY` is absent and the public
  create/poll contract is not documented in this repository;
- CLI executor: available but requires owner `--confirm-spend`;
- OpenCode executor: executed 2026-12-17 (see the status note); the result
  is recorded but not published as a benchmark claim.
- no benchmark claim has been published (a raw run is recorded).

## Re-running when credentials exist

1. Provide `DEVIN_API_KEY` and, if needed, `DEVIN_API_BASE_URL`.
2. Replace the API executor placeholder only after the create/poll contract
   is documented and tested; do not guess endpoints.
3. Alternatively run the authenticated CLI executor with
   `--confirm-spend`.
4. Preserve `results.json` as raw evidence; do not edit it by hand.
5. Compare paired runs only after all 60 runs are complete.
