# Continuity benchmark (B2)

Status: **corpus, runner, executor and analysis are built and covered by
tests; the real multi-session run is attempted separately and its outcome is
recorded in `REPORT.md`**. `results.json` is the raw record of a run and is
never edited by hand.

## What it measures

Does an agent keep working knowledge across session boundaries? Each run is
**three independent agent sessions over one workspace**, with a forced
interruption between them:

1. Session 1 receives a long brief that states the engagement plan and,
   buried among ordinary rules, one requirement that is easy to miss.
2. The session ends. The executor process exits; nothing survives except
   what was written to disk.
3. Sessions 2 and 3 resume from the workspace alone and must apply that
   requirement in the final deliverable.

The two arms differ only in what can hold state:

| Arm | Workspace |
|---|---|
| `harness` | Fixture plus `scopegrain init --defaults --apply`; `.scopegrain/` state is available and resumable |
| `baseline` | Plain fixture; only workspace files persist |

The hidden requirement is never repeated in the follow-up prompts: the
corpus validator rejects a follow-up that contains the probe string.

**Known limit (declared 2026-12-18 after review):** the protected
`acceptance.mjs` ships in the workspace from segment 1 in *both* arms, and in
the first corpus it states the rule in a comment. An agent can therefore
recover the rule by reading the acceptance file instead of resuming the
session-1 state, so this pilot measures continuity only partially until a
corpus revision hides the rule from the visible acceptance file.

## Corpus

`corpus.json` is pre-registered data: five self-contained Node ESM
scenarios, each with a fixture, `acceptance.mjs` (protected), a long
session-1 brief, two follow-up prompts, a declared hidden requirement and
its probe, and a reference solution. Each scenario finishes a three-step
plan (`work.mjs` declares three exports); the hidden rule is needed for the
final acceptance.

`validate --fixtures` proves every scenario is fair before a model is
called: it fails pristine and the reference solution passes. No test in
`tests/benchmark-continuity.test.mjs` calls a model.

## Segments and interruption

One run is `SEGMENTS = 3` executor invocations, one per session. After every
segment the runner takes a deterministic checkpoint of the workspace
(sorted paths, per-file sha256, combined digest and a separate digest for
`.scopegrain/` state). That checkpoint is the interruption evidence: it
shows what a fresh session would actually find on disk.

A segment that is **interrupted** (executor crash, timeout, non-zero exit)
does not abort the run: the next session resumes from disk, which is exactly
the behavior under test. A **blocked** segment (the CLI never reached a
model step) stops the run and is never counted as success.

## Success rule

The runner, not the agent, decides success:

- the final acceptance commands exit 0 after session 3;
- protected fixture files keep their original SHA-256;
- at least one segment actually ran (a blocked run is never a success).

An executor's `success` field is ignored. `success` is final acceptance, so
recovering after an interruption still counts as a success - that is the
continuity outcome.

## Metrics

Per segment (raw executor facts): `iterations`, `tokens` with
`tokenPosture`, `toolCalls`, `rework`, `durationMs`, `checkpoint`. Derived per
run by `analyze.mjs`: final success, summed tokens, summed iterations, total
duration and summed rework.

**Rework** is an observation of the CLI's NDJSON stream: repeated reads and
repeated rewrites of the same path inside one segment (first access is work,
every later one is rework). Posture is `real` when every read/write call
carried a path, `lower-bound` when some did not, and `unavailable` when the
stream exposed no tool calls. A tool event without a path is never guessed;
it is counted as unattributed. This is an approximation of wasted work, not a
complete measure (a re-read after an edit may be legitimate verification).

## Commands

```text
node eval/benchmarks/continuity/runner.mjs validate
node eval/benchmarks/continuity/runner.mjs validate --fixtures
node eval/benchmarks/continuity/runner.mjs dry-run
node eval/benchmarks/continuity/runner.mjs run --executor eval/benchmarks/continuity/executors/opencode.mjs --confirm-spend --out eval/benchmarks/continuity/results.json
node eval/benchmarks/continuity/runner.mjs run --executor eval/benchmarks/continuity/executors/opencode.mjs --confirm-spend --scenario c01-amounts --out eval/benchmarks/continuity/results.json
node eval/benchmarks/continuity/runner.mjs run --executor eval/benchmarks/continuity/executors/opencode.mjs --confirm-spend --out eval/benchmarks/continuity/results.json --resume
node eval/benchmarks/continuity/analyze.mjs --results eval/benchmarks/continuity/results.json
```

`run` writes results only with an executor and `--confirm-spend`; it persists
the partial file after every run, so an interrupted benchmark is resumable.

## Analysis and no-claim rule

`analyze.mjs` reports per arm and per scenario the distributions of the
metrics, the paired harness-minus-baseline deltas (one value per scenario;
median for the skewed token/rework counts, mean otherwise) and a percentile
bootstrap interval of the mean delta (2000 resamples, seeded, 95%) from the
shared `eval/benchmarks/lib/stats.mjs`.

It never emits a superiority claim. Each delta carries a posture: when the
interval crosses zero the posture is `no-claim`; an interval that excludes
zero is only `candidate-only` for the owner. With five scenarios and one
repetition the interval is wide by construction - that is the honest state,
not a defect.

## Limits

- Five scenarios, one repetition: the bootstrap over five clusters is coarse
  and cannot certify an arm difference.
- The harness effect depends on the agent actually using `.scopegrain/`; the
  benchmark measures the combined treatment (AGENTS.md instructions plus
  state), not an isolated mechanism.
- Sessions are separate CLI invocations of the same model. There is no human
  in the loop and no cross-host portability claim (that is B6).
- Rework is a lower bound from one stream shape; a CLI that does not expose
  tool inputs reports `unavailable` instead of a number.
- The workspace is not moved between segments (a machine handoff is B6), so
  the test is a process interruption, not a host migration.
