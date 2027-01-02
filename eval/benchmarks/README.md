# Benchmark and measurement standard

This directory holds Scopegrain's own measurement instruments. The goal is to
measure the value of the harness in every dimension with pre-registered,
reproducible runs - and to say "does not discriminate" when the data does not
support more.

The measurement program (dimensions, instruments, conditions) is recorded
under `.scopegrain/research/benchmark-program-2026-12-18/` in a working
checkout; this README is the durable standard that ships with the code.

## Principles

1. **Pre-registration.** Hypothesis, primary/secondary metrics, success and
   refutation thresholds are fixed before data arrives (`docs/pilots/validation-criteria.md`).
2. **The runner decides.** Success is verified acceptance plus intact
   protected files, never what an executor claims.
3. **Raw data is versioned.** `results.json` is never edited by hand; the
   analysis is derived and can be recomputed (fixed seed, percentile
   bootstrap).
4. **No unsupported claim.** If the confidence intervals cross zero, or the
   corpus saturates, the result is published with "does not discriminate" -
   never as superiority.
5. **Declared provenance.** Model, CLI and executor binary are declared in
   the report/executor, not embedded in the raw record.
6. **Determinism.** Same seed and corpus give the same order and the same
   analysis; the clock is injected in tests.

Every benchmark follows the same shape: `corpus.json` + `runner.mjs` +
`analyze.mjs` + `results.schema.json` + `README.md` + `REPORT.md`, and unit
tests that never call a model. Shared statistics live in
[`lib/stats.mjs`](lib/stats.mjs) so every delta is computed the same way.

## Instruments

| Dimension | Falsifiable question | Instrument | Status |
|---|---|---|---|
| Outcome | Does the agent finish better with the harness? | Paired benchmark [v1](v1/README.md) / [v2](v2/README.md) | Saturated (30/30 both arms); B1 conditioned on a weaker model or a calibrated corpus (owner decision) |
| Efficiency | Tokens, iterations, time per task? | Same paired runs + packet metrics | Measured; bootstrap CIs cross zero - no claim |
| Continuity | Does it resume without losing state after interruptions? | [B2 continuity](continuity/README.md) | Built; real pilot result in its `REPORT.md` |
| Process quality | Is the evidence reproducible and auditable? | [B4 evidence audit](../audit/evidence-audit.mjs) | Built; read-only report over the real registry |
| Context | What does each profile cost in context? | [B5 context measurement](context/README.md) | Built; measured against declared ceilings |
| Proportional rigor | What does the formal route cost over light, and where does classification escape? | [ODD pilot](odd-pilot/README.md) | Built (offline fixtures, 2027-01-01) |
| Portability | Does the same task flow on two hosts? | B6 | Blocked: needs >= 2 installed and piloted hosts |
| Perceived value | Does anyone adopt or pay? | Field pilots (`docs/pilots/`) | Kit ready; needs people |
| Acceptance validity | Does a public-only acceptance overstate the solve rate against a hidden suite? | [Hidden-test acceptance](hidden-tests/README.md) | Built; deterministic fixture measurement (simulated profiles, `model: null`); real A/B blocked behind spend |

## The paired benchmarks (v1 and v2)

[v1](v1/README.md) is frozen and pre-registered: 30 scenarios x 2 arms, one
run each. [v2](v2/README.md) keeps the same contract with harder scenarios and
three repetitions per arm (60 runs), a pinned sample size and a seeded,
scenario-clustered bootstrap analysis.

Both arms run the same model and CLI: `harness` is the fixture plus
`scopegrain init`, `baseline` is the plain fixture. The runner verifies
acceptance and protected files; the executor only reports what the CLI proved
(iterations, tokens with a posture - `real`, `estimated`, `unavailable`).

How to run:

```text
node eval/benchmarks/v2/runner.mjs validate --fixtures
node eval/benchmarks/v2/runner.mjs dry-run
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json
node eval/benchmarks/v2/analyze.mjs --results eval/benchmarks/v2/results.json
```

How to read: `results.json` is raw; `analyze.mjs` prints per-arm and
per-scenario distributions plus harness-minus-baseline deltas with a
percentile bootstrap interval. With both arms saturated at 30/30 the result
is "does not discriminate" - the honest outcome, not a failed run.

Limits: ten to thirty scenarios on one machine, one model, no human in the
loop; the executor identity is attested by the environment, not embedded.

## The minimal internal benchmark

[mini](mini/README.md) exercises the whole pairing pipeline with a
deterministic **simulated** reference executor (`model: null`). It measures
the harness plumbing and literal per-arm figures (attempts/rework, available
bytes with the `utf8-bytes/4` estimate, durations) - not any model's quality.

## Hidden-test acceptance (G10)

[hidden-tests](hidden-tests/README.md) is the calibrated fixture for the
test-first acceptance pattern (recommendation G10, task 81c7c725): six tasks
ship public tests in the workspace and a hidden suite that the runner injects
only after the executor returns. Two deterministic **simulated** profiles
(`reference`, `public-overfit`; `model: null`) run under two acceptance arms
(`public-only`, `public-and-hidden`): the public-only arm scores both
profiles 6/6, the public-and-hidden arm scores `reference` 6/6 and
`public-overfit` 0/6. That measures the instrument - not any model. Design,
risks and the blocked A/B protocol: `docs/internal/hidden-tests-design.md`.

## B2 - continuity across sessions

[continuity](continuity/README.md): three interrupted agent sessions over one
workspace. Session 1 states a hidden requirement inside a long brief; sessions
2 and 3 must resume from disk and apply it. Arms: `harness` (`.scopegrain/`
state resumable) vs `baseline` (files only). Metrics: final acceptance,
tokens, iterations, duration and rework (repeated reads/rewrites per segment,
a declared lower bound). The checkpoint after every segment records what
actually persisted.

## B4 - evidence reproducibility

[`../audit/evidence-audit.mjs`](../audit/evidence-audit.mjs) is a read-only
audit of a real task registry: share of verification checks bound to an
executed verify-run, registered vs legacy reviews, tasks without
verification or review. It prints deterministic JSON plus readable markdown
and always exits 0 (except input errors): it measures, it does not gate.

## B5 - context efficiency

[context](context/README.md) measures the eager catalog index and the
session-start packet per profile (`minimal`, `core`, `full`) and per section
with the harness's own APIs and estimator. The declared ceilings (7000 intake,
16000 index estTok) are advisory: exceeding one is reported as a warning, never
silently trimmed away or turned into a gate.

## ODD pilot - formal versus light route

[odd-pilot](odd-pilot/README.md) audits the ODD classifier against an
independent rubric over 54 frozen fixture scenarios (honest, under-declared
and over-declared strata) and measures the paired overhead of the formal
route over the light route through the real CLI on 12 fixture scenarios
(6 from `mini` plus d01-d06 from `v2`). It is deterministic and offline: no
model, no human, no network. Raw results and the derived analysis are
versioned; the pre-registered design and decision are in
[`docs/internal/odd-pilot-2027-01-01.md`](../../docs/internal/odd-pilot-2027-01-01.md)
(ES) and
[`docs/internal/en/odd-pilot-2027-01-01.md`](../../docs/internal/en/odd-pilot-2027-01-01.md)
(EN). Outcome (2027-01-01): formal route costs +18 CLI steps, +8.5 evidence
records and +665.84 ms of in-process harness time per scenario (bootstrap
95% CI 631.88-702.32 ms); honest classification agrees 26/26, single-trigger
under-declaration escapes 12/12 and over-declaration yields 12/12 false
positives. The offline result does not authorise v3 or rigor automation.

## Conditioned and blocked instruments

- **B1 - discriminating outcome.** Needs a weaker model or a corpus calibrated
  to where the baseline fails 40-60% of the time. Owner decision; today the
  decision is "no v3, prioritize pilots".
- **B6 - multi-host handoff.** Needs at least two installed and piloted hosts
  (for example Claude Code / Codex on another machine). Not implemented.

Declaring a condition is part of the result: no instrument is faked to fill
the table.

## What this standard does not prove

- Estimated tokens are a heuristic (UTF-8 bytes / 4), not a provider's
  tokenizer.
- Fixture acceptance proves the task contract, not real-world task quality.
- Runs are self-run on one machine unless a report says otherwise; they are
  not independent review or external validation.
- A saturated corpus cannot discriminate, no matter how many runs it has.
