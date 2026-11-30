# Scopegrain paired benchmark v1

Status: **runner ready, execution blocked in this environment**.

`DEVIN_API_KEY` and `DEVIN_API_BASE_URL` are absent. The Devin CLI is
authenticated locally, but executing the benchmark spends real agent time
and credits, so the runner refuses to start without explicit
`--confirm-spend`. No result in this directory is simulated: the checked-in
artifacts are a corpus, a runner and a blocked-status record only.

## Corpus

`corpus.json` contains ten small repair scenarios. Each scenario runs twice:

| Arm | Workspace |
|---|---|
| `harness` | Fixture plus `scopegrain init --defaults --apply` |
| `baseline` | Plain fixture, no Scopegrain artifacts |

That is **20 runs** (10 pairs). Every fixture has a failing `test.mjs`.
The runner, not the agent, decides success:

- all acceptance commands exit 0;
- protected fixture files (`test.mjs`) keep their original SHA-256;
- the executor reports `status: "completed"` (it cannot report success).

## Commands

```text
node eval/benchmarks/v1/runner.mjs validate
node eval/benchmarks/v1/runner.mjs validate --fixtures
node eval/benchmarks/v1/runner.mjs dry-run
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-api.mjs --out results.json
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --confirm-spend --out results.json
```

`validate --fixtures` materializes every scenario and asserts that its
acceptance command fails before any agent edits it. `dry-run` prints the 20
planned runs without touching a workspace. `run` writes results only when
an executor is supplied and `--confirm-spend` is present.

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

## Blocked record

The v1 blocked status is recorded in
`.scopegrain/reports/2026-11-30-benchmark-v1-blocked.json`:

- API executor: blocked because `DEVIN_API_KEY` is absent and the public
  create/poll contract is not documented in this repository;
- CLI executor: available but requires owner `--confirm-spend`;
- no benchmark result has been published.

## Re-running when credentials exist

1. Provide `DEVIN_API_KEY` and, if needed, `DEVIN_API_BASE_URL`.
2. Replace the API executor placeholder only after the create/poll contract
   is documented and tested; do not guess endpoints.
3. Alternatively run the authenticated CLI executor with
   `--confirm-spend`.
4. Preserve `results.json` as raw evidence; do not edit it by hand.
5. Compare paired runs only after all 20 runs are complete.
