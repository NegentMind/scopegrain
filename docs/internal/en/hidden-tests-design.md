<!-- translated-from: docs/internal/hidden-tests-design.md @ 2027-01-02 -->
# Design: test-first acceptance with hidden tests (task 81c7c725 / G10)

> **Status:** DESIGN + DETERMINISTIC EVALUATION. Owner decision: this task
> produces design, fixture and measurement; it **does not change `src/**`**.
> No task field, command or product verification consumes the contract or the
> hidden suite described here; sections 3 and 5 mark explicitly what is a
> proposal. The executable prototype lives in `eval/benchmarks/hidden-tests/`
> ([README](../../../eval/benchmarks/hidden-tests/README.md)).

## 1. What is proposed

That acceptance **travels with the task** as an explicit contract and is
validated against two test sets, not one:

| Set | Who sees it | When it runs |
|---|---|---|
| Public (provided) tests | The executor, inside the workspace | During the work and in acceptance |
| Hidden (private) tests | Nobody until grading | The runner injects them **after** the executor returns |

The premise of G10 is that a task graded only with the provided tests can look
solved when the executor overfitted the visible assertions (hardcoding cases,
`if (input === ...)`, returning the expected constant). The hidden suite,
which checks clauses already stated in the contract with other data, separates
the honest implementation from the shortcut.

## 2. When it applies (calibrated tasks)

It applies when all of these hold:

- the task has an **executable, deterministic** acceptance (assertions on
  behaviour, no network or external services);
- the contract can be **stated clause by clause** before the work, each clause
  with a checkable text;
- there is a **real overfit risk** to the visible tests (the task is codeable
  with a shortcut that satisfies the provided cases);
- the authoring and maintenance cost of the hidden suite is proportionate to
  the value (small or medium unit/integration tasks);
- the task is **calibrated**: the pristine fixture fails by assertion, the
  reference solution passes both suites, and a public-only shortcut passes the
  public suite while the hidden suite rejects it.

It does not apply, or is not enough on its own, when:

- the "contract" is ambiguous or discovered while working (exploration,
  spikes, research, open design);
- documentation, prose or configuration changes without assertions;
- results that depend on visual or human judgement (UI aesthetics, perceived
  quality) without mechanical assertions;
- non-deterministic tasks or tasks with external dependencies (credentials,
  network, clock, real concurrency);
- security tasks whose hidden wording would **leak the vector** (the exact
  exploit), or where the suite must live in another environment;
- large tasks or tasks with a changing contract: the hidden suite goes stale
  and maintenance outweighs the benefit;
- when there is no way to store the suite out of reach of the executor (see
  the residual limit in §5).

## 3. How the acceptance contract travels

Proposed shape (not implemented; only the fixture exercises it today):

1. **Clauses in the brief.** Each clause carries an id (`c01`, `c02`, …) and a
   text the task states. Clauses are both the specification and the coverage
   index of the hidden suite.
2. **Tagged hidden suite.** Every hidden assertion carries `// clause: <id>`.
   The validator rejects an untagged assertion or one referencing an
   undeclared clause.
3. **Mechanical fairness.** Every hidden assertion maps to a declared clause,
   and that clause's text must appear in the prompt. A hidden suite cannot ask
   for a requirement the contract does not state.
4. **Proposal for the task record (future task touching `src/**`):** an
   acceptance field with `public` (visible commands), `hidden` (suite
   reference and covered clauses) and `arm` (`public-only` |
   `public-and-hidden`) in the verification evidence. It **does not exist**
   here.
5. **Storage:** the hidden suite lives outside the executor's workspace (in
   the evaluation corpus or an out-of-band store) and is materialised under
   the reserved `hidden/` path only after the executor returns.

## 4. Public / hidden test separation

| Aspect | Public test | Hidden test |
|---|---|---|
| Corpus location | `fixture.files` | `hiddenTests.files`, under `hidden/` |
| Visibility to the executor | In the workspace from the start | Absent until grading |
| Execution time | Before and after the executor | Only after the executor returns (`injectHidden`) |
| In the prompt | Yes, mentioned (`node test.mjs`) | Never |
| In an external executor's job | Public acceptance commands | Excluded (`externalJobDescriptor`) |
| Protection | SHA-256 in `protectedFiles` | Reserved path; prior collision ⇒ `success: false` |

Controls the runner enforces in every calibration and run:

- `validateCorpus` rejects a hidden source that appears in the prompt or in
  any public file, a hidden path written by a solution, and a hidden suite
  whose assertions are all repeated in the public tests;
- `hiddenPresentBeforeGrading` checks that no `hidden/**` path exists in the
  workspace before injection; a non-empty result invalidates the run;
- the `results.json` summary does not copy hidden-suite content: only
  acceptance outcomes, `hiddenInjected` and path lengths.

## 5. Risks and limits

| Risk | Channel / mechanism | Mitigation in this design | Residual limit |
|---|---|---|---|
| Leak into the workspace or prompt | copying the suite into the fixture or the brief | leak guard in `validateCorpus` (hidden source ⊆ prompt/files ⇒ reject) | the corpus still lives in the evaluation repository |
| Leak by reading the eval repo | executor with read access to the eval tree | in the fixture the suite is never in the workspace; the external job excludes it | **unresolved**: an executor with access to the eval repo can read `corpus.json`; a real A/B needs an out-of-band store |
| Unstated requirement (unfair hidden test) | assertion on a detail the contract omits | mandatory `// clause:` tag + clause text in the prompt | a badly written contract leaves the gap in both suites |
| Overspecification | hidden suite coupled to internals | suites import only the API the prompt names | depends on authoring; no automatic coupling check |
| Dependencies | hidden suite imports modules absent from the fixture | same Node, no third-party dependency; a `missing-module` failure is labelled a broken fixture, not a task | no network/install check |
| Drift when the contract changes | stale hidden suite | suite versioned in the same corpus; `validate --fixtures` runs it | recurring maintenance cost |
| Predictability | hidden cases always the same | fixed-seed corpus, varied across authors | an executor can guess the pattern |
| Reward hacking that also passes the hidden suite | shortcut satisfying both contracts | `public-overfit` is a declared probe; relation to G12 | a hidden suite does not replace anti-reward-hacking probes |
| Non-determinism | timeout, network, order | pure assertions; timeout labelled `timeout` | no flakiness proof here |

## 6. G10 review

| Field | Value |
|---|---|
| Recommendation | Test-first with hidden tests: acceptance travels with the task and is validated against private tests, not only the provided ones |
| Source | Mathews & Nagappan, ASE 2024 (T2) |
| Effort / risk / area | M / Low / Harness – Tasks |
| How to verify (report) | A/B with/without provided tests; solve rate on hidden tests |

Satisfied by this task:

- **Design** (§1–§5): pattern, applicability, clause contract, public/hidden
  separation, risks and limits.
- **Calibrated fixture and deterministic measurement** (§7): executable
  instrument with 6 calibrated tasks and public vs hidden solve rate.
- **A/B preregistration** (§8): hypothesis, arms, metrics and refutation.

Pending (out of this task; needs `src/**`, spend or operations):

- acceptance contract in the task record and in verification evidence (a
  future task touching `src/**`);
- real A/B with a model/agent and authorised spend (`--confirm-spend`);
- hidden-suite store outside the executor's read reach.

Relation to other recommendations: G11 (stronger checks: mutation, static
analysis, fuzzing) and G12 (anti-reward-hacking probes, where `public-overfit`
is a declared probe) are complementary; G06 requires a corpus calibrated to
40–60 % baseline failure, which is the applicability condition of §2.

## 7. Fixture and deterministic measurement

Artifact: `eval/benchmarks/hidden-tests/` (`corpus.json`, `runner.mjs`,
`results.json`, `README.md`) and `tests/eval/hidden-tests.test.mjs`.
Instrument documentation in the [fixture README](../../../eval/benchmarks/hidden-tests/README.md).

### Calibrated corpus

- 6 tasks (`3` `bugfix`, `3` `feature`), `h01`–`h06`.
- 21 contract clauses stated in the prompt, 19 hidden assertions tagged with
  their clause.
- All 6 tasks are `calibrated: true` in `validate --fixtures`: the pristine
  fixture fails the public suite **and** the hidden suite by `assertion`; the
  reference solution passes both; the public-only shortcut passes the public
  suite and the hidden suite rejects it by `assertion`.

### Archived measurement (`results.json`)

24 runs = 6 tasks × 2 simulated profiles × 2 acceptance arms. Both profiles
are **simulated and deterministic** (`model: null`): `reference` applies the
declared solution and `public-overfit` applies the declared shortcut.
Neither profile is a model.

| Simulated profile | `public-only` | `public-and-hidden` | `falsePassRate` | `hiddenGap` |
|---|---|---|---|---|
| `reference` | 6/6 (solve rate 1.0) | 6/6 (solve rate 1.0) | 0 | 0 |
| `public-overfit` | 6/6 (solve rate 1.0) | 0/6 (solve rate 0.0) | 1 | -1 |

- Literal summary: `total: 24`, `success: 18`, `failed: 6`, `blocked: 0`. The 6
  failures are `public-overfit` under `public-and-hidden` (public acceptance
  green, hidden acceptance red).
- In all 24 runs: `initiallyFails: true`,
  `hiddenPathsPresentBeforeGrading: []`, `protectedFilesChanged: null`,
  `hiddenInjected` `false` in `public-only` and `true` in
  `public-and-hidden`, `tokens: null`, `tokenPosture: "unavailable"`,
  `attempts: 1`, `rework: 0`.
- Reading: the `public-only` arm does not tell the reference (`6/6`) from the
  shortcut (`6/6`); adding the hidden suite separates them (`6/6` versus
  `0/6`). That is an **instrument property** (calibration), not a model rate
  and not evidence that Scopegrain improves a model.

### Commands

```bash
node eval/benchmarks/hidden-tests/runner.mjs validate --fixtures
node eval/benchmarks/hidden-tests/runner.mjs dry-run
node eval/benchmarks/hidden-tests/runner.mjs run --executor all-simulated --out eval/benchmarks/hidden-tests/results.json
node --test tests/eval/hidden-tests.test.mjs
```

## 8. A/B evaluation plan (preregistration; not executed)

- **Null hypothesis H0:** `public-only` acceptance does not overstate the
  solve rate relative to `public-and-hidden`. **H1:** the rate reported with
  `public-only` is higher than with `public-and-hidden` (false positives
  exist).
- **Unit:** a calibrated task from the corpus. **Executor:** a real
  model/agent (blocked today by credentials and spend; the runner returns
  `blocked` without `--confirm-spend`).
- **Arms:** A `public-only`, B `public-and-hidden`. The agent sees no hidden
  suite in either arm; to isolate the acceptance variable, the same output
  produced by the agent is graded twice (once per arm). If rework guided by
  hidden failures is added, it must be declared as a separate regime.
- **Primary metric:** hidden solve rate = tasks passing public **and** hidden
  / total. **Secondary:** false-pass rate (formula in the README), rework,
  attempts and tokens with their posture.
- **Size:** pilot with this corpus (6 tasks × 2 arms × ≥3 repetitions); final
  design ≥30 calibrated tasks at 40–60 % baseline failure (G06) × 2 arms with
  a task-clustered bootstrap.
- **Prior calibration condition:** `validate --fixtures` green before running;
  an uncalibrated task does not enter the A/B.
- **Refutation:** if the bootstrap interval of the false-pass-rate difference
  crosses zero, publish "does not discriminate" with the interval; never
  superiority.
- **Spend constraint:** no model figure may be written before an authorised
  run with `--confirm-spend`.

## 9. Limits of this deliverable

- No changes to `src/**`: there is no task field, command or integrated
  verification; §3 is a proposal except for the evaluation fixture.
- Both executor profiles are simulated and deterministic (`model: null`): the
  measurement calibrates the instrument, it measures no model. No model rate
  is invented or measured.
- 6 tasks on one machine, a single pass; durations are wall clock without a
  distribution.
- Hidden assertions cover clauses already stated: faithful coverage, not an
  independent second specification.
- Hidden-suite isolation is by injection order and payload, not a sandbox: the
  suite lives in the evaluation repository and an executor with read access to
  that tree can see it. Scopegrain gates are not a sandbox.
- The real A/B with a model stays blocked behind credentials and spend
  confirmation.
