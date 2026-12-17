# Scopegrain paired benchmark v2

Status: **corpus, runner and analysis are built; the v1 run was saturated
(30/30 in both arms with SubQ 1.4), so v2 trades breadth for difficulty and
repetition**. `results.json` is the raw record of the v2 run and is never
edited by hand.

v1 (`eval/benchmarks/v1/`) is frozen and pre-registered: this directory does
not modify it and the v1 runner still pins exactly thirty scenarios. The v2
runner restates the v1 contract (acceptance is verified by the runner,
protected files are hash-checked, an executor never reports success) because
it cannot import a runner that rejects any corpus but v1's.

## Why v2

The v1 corpus saturated: both arms solved 30/30, so it cannot discriminate
outcome quality. v2 changes two things and nothing else:

1. **Harder scenarios.** Multi-file fixes, structural refactors, boundary
   and floating-point traps, and larger contracts instead of one-line
   repairs.
2. **Repetitions.** Every scenario runs three independent times per arm, so a
   lucky or unlucky session cannot decide a scenario on its own and the
   spread is observable instead of assumed.

## Corpus

`corpus.json` contains ten scenarios. Each scenario runs three times per
arm:

| Arm | Workspace |
|---|---|
| `harness` | Fixture plus `scopegrain init --defaults --apply` |
| `baseline` | Plain fixture, no Scopegrain artifacts |

That is **60 runs** (10 scenarios x 2 arms x 3 repetitions). The sample size
is pinned: the runner rejects a corpus that is not exactly ten scenarios, so a
pilot can never be judged against a silently different sample.

### Task classes

| Class | Ids | n | What the fixture ships | What the agent must do |
|---|---|---|---|---|
| `bugfix` | `d01`, `d05`, `d06` | 3 | a failing `test.mjs` over a multi-file pipeline, a window boundary or an epsilon comparison | repair the modules, leave the test untouched |
| `feature` | `d02`, `d07`, `d08` | 3 | an acceptance `test.mjs` that encodes a contract, plus stub modules | implement the contract the test states |
| `refactor` | `d03`, `d04` | 2 | behaviour assertions plus a structural constraint (purity and an injected clock; an extracted predicate and one status table) | refactor without breaking public behaviour |
| `unclassified` (legacy repair) | `d09`, `d10` | 2 | a failing `test.mjs` around a medium-sized helper (pagination, LRU cache) | repair the module, leave the test untouched |

The `class` field is declared per scenario and validated against
`corpus.taxonomy`; `validateCorpus` reports the per-class counts. The two
legacy scenarios carry no `class`, so they are counted as `unclassified`
instead of being retro-labelled.

### Fixture fairness

Every scenario is self-contained Node ESM with no third-party dependency and
at least one protected file (`test.mjs`). Beyond v1's invariants, the v2
corpus carries, for each scenario, a `referenceSolution` file overlay and one
or more superficial `traps`:

- **It must fail before the agent edits anything.** `validate --fixtures`
  materializes each fixture and runs its acceptance commands on the pristine
  tree. The failure is labelled (`failureKind`): a `timeout`, `spawn-error`,
  `missing-module` or `syntax-error` is a broken fixture, not a task.
- **The reference solution must pass.** It is applied in a throwaway copy and
  the acceptance commands must exit 0. This is the fairness proof: the task
  is solvable exactly as stated.
- **Every trap must fail.** A trap is a plausible superficial patch (fix only
  the last module, `Math.floor` instead of half-up rounding, an absolute
  epsilon, a registration-order router, a gap check without ordering, ...).
  If a trap passed, the fixture would not discriminate competence from a
  shortcut and the corpus would be wrong.
- **Acceptance must be fast and deterministic.** Every scenario declares
  `acceptanceTimeoutMs` (<= 10 000 ms); measured pristine acceptance stays
  under 100 ms per scenario.

The solution and trap overlays live in `corpus.json` and are never
materialized into an agent workspace: only `fixture.files` is.

## Repetition protocol

- One repetition is one independent executor session in a fresh workspace.
  Nothing is shared between repetitions.
- The 60 runs are executed in a seeded shuffled order (`seed` is recorded in
  `results.json`), so order effects cannot be attributed to an arm after the
  fact.
- Runs are sequential. A private server per run (the executor's
  `--standalone`) keeps sessions independent.
- A `blocked` run (executor never reached a model step) is not a failure and
  is never a success. It is reported separately and is retried by
  `--resume`; completed runs are kept.
- A flaky scenario is visible as mixed outcomes across repetitions. It is
  documented and repeated, never deleted.

## Success rule

The runner, not the agent, decides success:

- all acceptance commands exit 0;
- protected fixture files keep their original SHA-256;
- the executor reports `status: "completed"` (it cannot report success).

## Commands

```text
node eval/benchmarks/v2/runner.mjs validate
node eval/benchmarks/v2/runner.mjs validate --fixtures
node eval/benchmarks/v2/runner.mjs dry-run
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json --resume
node eval/benchmarks/v2/analyze.mjs --results eval/benchmarks/v2/results.json
```

`validate` prints the pinned sample size and per-class counts.
`validate --fixtures` adds, per scenario, `initiallyFails`, `failureKind`,
`durationMs`, `solutionPasses` and the per-trap `passes` verdict.
`dry-run` prints the 60 planned runs in their seeded order without touching a
workspace. `run` writes results only when an executor is supplied and
`--confirm-spend` is present; it persists the partial results file after every
run, so an interrupted session is resumable. `analyze` reads the raw results
and prints the paired analysis.

## Metrics

Every run records:

- `success` -- runner-verified acceptance + protected files unchanged;
- `durationMs` -- wall clock around the executor;
- `executor.iterations` -- executor-reported steps or `null`;
- `executor.tokens` -- executor-reported, with `tokenPosture` set to `real`,
  `estimated` or `unavailable`; never synthesized;
- `executor.interventions` -- executor-reported or `null`;
- `acceptance.checks` -- literal command, exit code, bounded stdout/stderr.

## Analysis

`analyze.mjs` reports, per arm and per scenario, `n`, mean, median, standard
deviation, min and max for success, tokens, iterations and duration, and then
the paired deltas (harness minus baseline, one value per scenario):

- success rate: `successes / completed runs` per arm, delta of the rates;
- tokens: delta of the per-arm medians (tokens are skewed);
- iterations and duration: delta of the per-arm means.

The aggregate is the mean and median of the ten scenario deltas with their
spread, plus a percentile bootstrap interval (2000 resamples, seeded
`mulberry32`, 95%) of the mean delta for every metric. The bootstrap unit is
the scenario, not the run: repetitions of the same scenario are not paired by
index, because two sessions with the same index share nothing but their
index.

## Limits

- Ten scenarios and three repetitions give a coarse view: a success-rate
  delta of one scenario moves the mean by 0.1, and the bootstrap interval
  over ten clusters is wide by construction.
- The executor identity is attested, not embedded: the model, CLI version and
  binary live in the executor header and the host environment, not in
  `results.json`.
- `maxIterations` is not enforceable through the OpenCode CLI; the runner
  timeout bounds a run.
- A trap proves a shortcut fails the shipped test, not that every shortcut
  fails: it is a floor on difficulty, not a certificate.
