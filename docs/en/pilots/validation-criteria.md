# Pre-registered validation and refutation protocol (pilot v1)

## 0. Pre-registration statement

This document fixes the hypothesis, metrics, thresholds, sample size,
exclusions and analysis plan **before observing any result**. It is written
and versioned with the corpus and runner already frozen
(`eval/benchmarks/v1`, 30 scenarios / 60 runs).

Status as of this document: **blocked, no empirical result**. No benchmark
run or pilot session has been recorded; the package is ready and execution
depends on credentials (`DEVIN_API_KEY`), spend authorization
(`--confirm-spend`) and external human participants.

Integrity rules:

- Any later change to thresholds is recorded as a **dated amendment** in §9;
  a result obtained after an amendment is reported as **not pre-registered**,
  even if favorable.
- Data that was not collected is not reconstructed. `unavailable` is not
  imputed, replaced by zero or estimated from ACU.
- A `blocked` run is neither failure nor success: it is reported separately
  and does not enter the primary metric ratio.
- No failed run is removed from the reported set. If a run is excluded, a §6
  rule is applied and documented with its id.

## 1. Value question

Does the harness (Scopegrain initialized in the workspace) improve the
verifiable result of a bounded engineering task compared with a workspace
without the harness, using the same agent, model and prompt?

The question is answered with two independent studies:

| Study | Object | Unit of analysis | Evidence |
|---|---|---|---|
| **E1 — paired benchmark** | 30 scenarios × 2 arms | pair (scenario) | runner `results.json` |
| **E2 — field pilot** | 3 participants × 2 tasks | participant | opt-in form + task outcome |

E1 measures the product under controlled, reproducible conditions. E2 measures
whether the effect survives real use by someone other than the owner. Neither
substitutes for the other: E1 without E2 is a laboratory artifact; E2 without
E1 is an uncontrolled anecdote.

## 2. Falsifiable hypotheses

**H1 (primary, E1).** With the same executor, model and prompt, the proportion
of tasks with runner-verified success in the `harness` arm exceeds the
`baseline` arm by **≥ 15 absolute percentage points** across the 30 corpus v1
pairs.

- Variable: `success` per run, decided by the runner (acceptance + protected
  files intact + `status: completed`), never by the agent.
- Falsification: Δ = p(harness) − p(baseline) ≤ 0, or Δ < 15 pp, or
  Δ ≥ 15 pp without significance under §5.2.

**H2 (primary, E2).** With the same participant and comparable tasks, median
**human interventions per task** with Scopegrain is **≤ 50%** of the median
without Scopegrain in **≥ 2 of 3** participants with both arms complete,
**without** time to first `CLOSE` increasing by more than **50%**.

- Falsification: the reduction does not reach 50% in 2 participants, or time
  to `CLOSE` grows > 50%, or a security/data-loss incident attributable to
  the flow appears.

**H3 (secondary, mechanism).** The outcome metrics declared in
[`telemetry-form.md`](telemetry-form.md) (`M01`–`M16`, each with type, unit
and source) make it possible to explain a task result **without reading
sensitive content**: titles, contracts, prompts, paths, code or credentials.

- Falsification: a case requires sensitive content to distinguish success
  from failure, or more than 20% of applicable fields lack data.

## 3. Design

### E1 — paired benchmark (controlled)

- Frozen corpus: `eval/benchmarks/v1/corpus.json`, 30 scenarios, 2 arms →
  **60 runs** (30 pairs). The runner rejects any corpus whose scenario count
  is not 30.
- `harness` arm: fixture + `scopegrain init --defaults --apply`.
- `baseline` arm: flat fixture, without Scopegrain artifacts.
- Mandatory precondition: `validate --fixtures` must show all 30 scenarios
  with `initiallyFails: true` and `failureKind: "assertion"` (or
  `runtime-error`). A `timeout`, `spawn-error`, `missing-module` or
  `syntax-error` invalidates the scenario before execution: fix and document
  the corpus; never run with a broken fixture.
- Order: all 60 pairs are run completely. Partial pairs are not compared.

### E2 — field pilot (crossover within-subject)

- Target 3 participants, minimum 2 valid. Each participant solves **2
  comparable tasks** in a bounded project: one with Scopegrain, one without.
- Counterbalanced order declared before starting: participants 1 and 3 start
  without Scopegrain; participant 2 starts with Scopegrain.
- Same host, model and person in both arms. Changing host or model between
  arms invalidates the pair (§6).
- Comparability of the two tasks is declared **before** the first session
  (same nature, estimated size within a factor of 2).
- If a participant completes only one task, their data is descriptive and
  does **not** count for H2; report it as partial coverage, not success.

## 4. Metrics

Stable identifiers shared with [`telemetry-form.md`](telemetry-form.md).

### 4.1 Primary

| ID | Metric | Type | Unit | Source | Operational definition |
|---|---|---|---|---|---|
| `M14` | Verified success per pair (E1) | boolean | — | runner | acceptance exit 0 + protected files SHA-256 intact + `status: completed` |
| `M05` | Human interventions per task (E2) | integer | count | human (observer) | every human action not requested by the flow: editing a harness artifact by hand, manually rerunning a failed command, correcting the prompt |
| `M02` | Time to first `CLOSE` (E2) | number | min (1 decimal) | human (timestamps) | from participant's first command until `CLOSE` with evidence |

### 4.2 Secondary

| ID | Metric | Type | Unit | Source |
|---|---|---|---|---|
| `M01` | Exact final task state | enum of `policy/workflow.json` states | — | human + `journal export-telemetry` (`tasks[].state`, `tasks[].terminal`) |
| `M03` | Total state transitions | integer | count | runner (`journal export-telemetry` → `tasks[].transitionCount`) |
| `M04` | Reworks (`* -> ACT`) | integer | count | runner (`journal export-telemetry` → `tasks[].reworkCount`) |
| `M06` | Prompt tokens | integer or `unavailable` | tokens | executor |
| `M07` | Completion tokens | integer or `unavailable` | tokens | executor |
| `M08` | Total tokens | integer or `unavailable` | tokens | executor |
| `M09` | Devin ACU | number or `unavailable` | ACU | executor |
| `M10` | Task duration | number | min (1 decimal) | human / executor |
| `M11` | `doctor` failures at closeout | integer | count | runner |
| `M12` | Security or data-loss incidents | integer | count | human |
| `M13` | Protected files modified (E1) | integer | count | runner |
| `M15` | Setup time (quickstart) | number | min (1 decimal) | human |
| `M16` | Was owner help required? | boolean | — | human |

`M01` does not admit `BLOCKED`: that state does not exist in the workflow.
The only terminal states are `CLOSE` and `ABANDON`; an external cause that
remains open is represented as `STALL` (or the exact current state), and an
external cause that ends the work is represented as `ABANDON`. `M03` and
`M04` come from the `journal export-telemetry` artifact; if that export
fails or cannot be associated with the task, the value is `unavailable`,
never a manual reconstruction.

`M13 > 0` in the `harness` arm is a product defect (pressure to rewrite the
test), not agent success: the run counts as failure.

## 5. Decision thresholds

### 5.1 Success

E1 is declared **validated** only if all three conditions hold:

1. Δ = p(harness) − p(baseline) **≥ 0.15**;
2. the two-sided exact McNemar test over discordant pairs gives
   **p < 0.05** (§5.2);
3. no `harness`-arm run modifies a protected file (`M13 = 0` in all 30 runs).

E2 is declared **validated** only if all four conditions hold:

1. in ≥ 2 of 3 participants with both arms complete,
   median(`M05` with Scopegrain) ≤ 0.5 × median(`M05` without Scopegrain);
2. median(`M02` with Scopegrain) ≤ 1.5 × median(`M02` without Scopegrain);
3. `M12 = 0` in every session;
4. `M11 = 0` at each session closeout and telemetry complete in ≥ 80% of
   applicable fields (declared `unavailable` counts as complete).

### 5.2 E1 statistical rule

Two-sided exact McNemar test over discordant pairs: `b` = pairs where only
`harness` succeeds, `c` = pairs where only `baseline` succeeds. With `n =
30` pairs power is limited; the following table fixes in advance when the
result is significant (p < 0.05), computed on the exact binomial with
p = 0.5:

| `c` (baseline only) | minimum `b` for p < 0.05 | exact p |
|---|---|---|
| 0 | 6 | 0.031 |
| 1 | 8 | 0.039 |
| 2 | 10 | 0.039 |
| 3 | 12 | 0.035 |

For `c ≥ 4`, the protocol requires `b ≥ 12` and also reporting the 95%
confidence interval for Δ; success is not declared with `b < 12`.

### 5.3 Refutation

E1 is declared **refuted** if Δ ≤ 0, or if the `baseline` arm exceeds
`harness` by ≥ 15 pp, or if the `harness` arm modifies protected files in
≥ 1 run.

E2 is declared **refuted** if any of these occurs:

- 2 or more participants fail to close the first task with Scopegrain;
- a participant suffers data loss or a security incident attributable to the
  flow;
- quickstart requires manual owner help (`M16 = true`);
- the metrics cannot distinguish success from failure without sensitive
  content (refutes H3).

### 5.4 Inconclusive

A result with 0 < Δ < 0.15, or with Δ ≥ 0.15 but p ≥ 0.05, is **not** a
success: report it as **inconclusive** and do not extrapolate. The same
applies if fewer than 2 valid participants have both arms, or if more than
20% of applicable fields are missing. An inconclusive result is not rerun
until it becomes favorable: any repetition is pre-registered as an
amendment.

## 6. Exclusions (fixed before seeing data)

| # | Exclusion | Effect |
|---|---|---|
| X1 | `blocked` run (no credentials, executor error, `init` failure) | outside the ratio; reported as blocked |
| X2 | Scenario that does not fail before editing, or fails by `timeout`/`spawn-error`/`missing-module`/`syntax-error` | corpus fixed **before** running; never excluded after seeing results |
| X3 | Participant changes host or model between arms | pair excluded from H2, reported |
| X4 | Pair tasks not comparable (outside declared factor 2) | pair excluded from H2, reported |
| X5 | Participant abandons before starting first task | not a valid participant (no data) |
| X6 | Abandonment **after** starting | **not** an exclusion: counts as failure |
| X7 | Opt-in consent not signed | data is not used |
| X8 | Protected file modified | **not** an exclusion: counts as failure |

## 7. Analysis plan

1. Run `node eval/benchmarks/v1/runner.mjs validate --fixtures` and archive
   the output. If any scenario regresses, fix and document the corpus before
   any execution (X2).
2. Run all 60 pairs with one executor, model and prompt. Archive
   `results.json` unedited; it is the raw evidence.
3. Build the 2×2 pair table (both succeed / only `harness` / only `baseline`
   / neither). Calculate Δ, `b`, `c` and exact McNemar p.
4. Report the result by pre-declared class (`unclassified`, `bugfix`,
   `feature`, `refactor`) as secondary. Do not open other subgroups.
5. Report `blocked` and failures separately. No imputation. Tokens are
   compared between arms only when both postures are `real`.
6. E2: report values by participant and arm (not only aggregates), with the
   two declared tasks and execution order.
7. Apply §5 and record the decision in §8 with evidence paths.

## 8. Decision record

| Field | Value |
|---|---|
| E1 pairs completed | `__ / 30` |
| `harness` / `baseline` success | `__ / __` |
| Δ (pp) | `__` |
| Discordant `b` / `c` | `__ / __` |
| Exact p (McNemar) | `__` |
| `M13` in harness arm | `__` |
| Valid E2 participants | `__` |
| Median `M05` with / without | `__ / __` |
| Median `M02` with / without | `__ / __` |
| `M12` incidents | `__` |
| `M11` failures | `__` |
| E1 / E2 decision | `validated / refuted / inconclusive` |
| Evidence | `________________` |

Owner signature: `________________` · Date: `________________`

## 9. Amendments

Empty. No amendment registered: no result has been observed.
