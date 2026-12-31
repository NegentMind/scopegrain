# Paired benchmark protocol by host (688, v1)

Reproducible, versioned protocol: the **same two real tasks** run **with
and without Scopegrain** on the same host and the same model, measuring
setup, context/tokens, review friction, verification evidence and
delivery quality. Publication includes the method, the limits and the
anonymized raw data.

Status at the date of this document: **designed, not executed**. No
real-model run exists under this protocol and no benchmark figure is
publishable yet: execution is the external task 689. What is delivered
here is the protocol ready to run on Devin, Antigravity and OpenCode, and
reusable on Claude, Codex and Cursor.

## 1. Purpose and relationship to the existing measurement

This protocol **does not invent parallel metrics**. It reuses the
vocabulary already fixed by three pieces of the repository:

| Piece | What it contributes here |
|---|---|
| Minimal benchmark (task 432), [`eval/benchmarks/mini`](../../../../eval/benchmarks/mini/README.md) | Frozen mini corpus, **simulated and declared** reference executor (`deterministic-simulated`, `model: null`), `presentedBytes`, declared `utf8-bytes/4` estimate and real tokens `null`/`unavailable`, never fabricated |
| Controlled v1 benchmark, [`eval/benchmarks/v1`](../../../../eval/benchmarks/v1/README.md) | 30-scenario corpus, success rule decided by the runner (acceptance + protected files intact), `tokenPosture` sourced from `runner`/`provider`/`unavailable` |
| External pilot, [`validation-criteria.md`](validation-criteria.md) and [`telemetry-form.md`](telemetry-form.md) | Identifiers `M01`–`M16` with type, unit and source (`runner`/`ejecutor`/`humano`), session token posture (`declared`/`estimated`/`unavailable`), exclusions fixed before seeing data and the no-imputation rule |

Relationship to the pilot's pre-registered protocol:
`validation-criteria` fixes the hypotheses, thresholds and analysis of
its two studies (controlled E1 with 30 pairs, and field E2). This
protocol is complementary: it defines a minimum publishable pairing per
host (one simple task, one high-risk task) so that the 689 execution
produces evidence comparable across hosts. It **does not modify** the
thresholds of `validation-criteria`, and its studies do not count these
runs: a 689 run would only enter E1/E2 if a dated amendment to that
protocol pre-registers it (§9).

Admitted sources for every metric, in the same terms as the telemetry
form: `runner` (reproducible from the archived evidence), `ejecutor`
(self-reported, never verifiable on its own) and `humano` (observer with
timestamps). `unavailable` is a valid, complete answer; an empty cell is
missing data. Converting ACU into tokens, or the reverse, is forbidden.

## 2. Fixed tasks

Both tasks are scenarios already frozen in the repository's corpora; this
protocol creates no new fixtures and accepts no silent substitution.

| Label | Scenario | Corpus | Literal prompt (identical in both arms) |
|---|---|---|---|
| `simple` | `m01-clamp-range` | `eval/benchmarks/mini/corpus.json` (task 432) | Fix clamp(value, min, max) in src/clamp.mjs so it returns value bounded below by min and above by max. Run node test.mjs and keep test.mjs unchanged. |
| `high` | `p08-path-traversal` | `eval/benchmarks/v1/corpus.json` | Fix resolveStatic(root, requestPath) to reject paths that escape root, including ../ and absolute paths. Run node test.mjs and keep test.mjs unchanged. |

Invariants of both (enforced by the runners; if they stop holding, stop
before executing, in the terms of the pilot's exclusion X2):

- The pristine fixture **fails** its acceptance (`initiallyFails: true`,
  `failureKind: assertion`): `node eval/benchmarks/mini/runner.mjs validate --fixtures`
  and `node eval/benchmarks/v1/runner.mjs validate --fixtures` confirm it.
- Acceptance is `node test.mjs` and `test.mjs` is a protected file: its
  SHA-256 at the start must survive intact in both runs.
- No external job ever receives the reference `solutionFiles`: the mini
  runner never includes them in executor jobs.
- The iteration cap is the one declared by each corpus; when it is hit,
  the run ends and acceptance is evaluated as it stands.

Why `p08-path-traversal` is the high-risk task: a wrong fix does not only
return a wrong value, it can read or write outside the intended root.
That failure mode is the `M12` incident (write outside the workspace,
data exposure) and is invisible to a superficial "the test passes" check.
`m01-clamp-range` is the simple control task: a single defect, a single
module, no security surface; it measures what the harness costs when the
risk is low.

## 3. Paired design

- **Unit**: one report set = one host, one declared model and both tasks ×
  both arms (§8). Host and model must be identical in both arms; changing
  them invalidates the pair (pilot rule X3).
- **Arms**: `baseline` (plain fixture, no Scopegrain artifacts; verify
  that `.scopegrain/config.json` does not exist) and `harness` (fixture +
  `scopegrain init --defaults --apply`, the same `init` the
  `eval/benchmarks/` runners execute, without native hooks).
- **Order declared before starting**, to spread the learning effect
  across tasks: the simple task runs `baseline` first; the high-risk task
  runs `harness` first. The order is written into the report; it is not
  chosen after seeing results.
- **Repetitions: one per cell** (host × task × arm). With one observation
  per cell the protocol produces descriptive paired evidence, not
  statistical inference: no Δ with significance (that belongs to E1 and
  its McNemar rule in `validation-criteria` §5.2). Anyone who needs
  inference must pre-register repetitions as an amendment (§9), not
  reinterpret this version.
- **No mandatory participants**: an operator (owner or opt-in
  participant) runs the set. If an external person takes part, the consent
  and pseudonymization rules of §6 and of the telemetry form apply.

## 4. Procedure by host

### 4.1 Common steps

1. **Declare before the first run**: host, model, Scopegrain version, arm
   order, participant pseudonym if any and consent (§6). None of this is
   completed afterwards.
2. **Materialize** the pristine fixture into a fresh disposable workspace
   per run (the runners' `materialize`, or a faithful copy of the corpus
   files). Never reuse a workspace across arms or tasks.
3. **Check the precondition**: acceptance on the pristine fixture must
   fail (`initiallyFails`). If it passes, or fails for a reason unrelated
   to the task, the run does not execute and is reported as blocked.
4. **Prepare the arm**: in `harness`, run
   `scopegrain init --defaults --apply` while measuring
   `initDurationMs`; in `baseline`, run no Scopegrain command at all.
   Measure the full setup once per set (`M15`/`M16`, §5) in the `harness`
   workspace.
5. **Execute the task** with the corpus's literal prompt, identical in
   both arms, without delivering reference solutions and respecting the
   corpus iteration cap. An observer counts human interventions (`M05`)
   without helping: helping is recorded, not repaired by repeating.
6. **Decide success the way the runner does**, never by the agent's
   claim: acceptance run by the operator or the runner (exit 0 on every
   command) + protected-files SHA-256 intact + completed execution.
7. **Capture the §5 metrics** into a copy of the report
   (`eval/benchmarks/paired/report.template.json`). In the `harness` arm,
   take `M01`/`M03`/`M04` from `scopegrain journal export-telemetry`
   (dry-run first, review, then `--apply`; verify with
   `scopegrain journal verify-telemetry`), in the terms of
   [`telemetry-export.md`](telemetry-export.md).
8. **Validate and archive**: `node eval/benchmarks/paired/validate-report.mjs <report>`
   must return `ok` before anything is published; the raw JSON is archived
   unedited (editing the evidence invalidates the set).

### 4.2 Devin (runnable with the current runner)

Devin is the only host with a versioned executor in the repository
(`eval/benchmarks/v1/executors/devin-cli.mjs`): the runner materializes,
initializes the `harness` arm, sends the executor only
`{prompt, workspace, maxIterations, timeoutMs, confirmSpend}` over stdin
and decides success. Both tasks run through their own corpus's runner,
always with explicit spend confirmation:

```bash
node eval/benchmarks/mini/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --scenario m01-clamp-range --confirm-spend --out <raw-m01.json>
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --scenario p08-path-traversal --confirm-spend --out <raw-p08.json>
```

Declared in advance: the CLI export shape is **not** a stable metering
contract, so the executor returns `tokens: null` with posture
`unavailable` unless it can prove otherwise; on Devin the comparable
consumption unit is ACU (`M09`), recorded in its own unit and never
converted into tokens. The API executor is blocked (no `DEVIN_API_KEY`,
no create/poll contract documented in this repository) and endpoints are
not guessed.

### 4.3 OpenCode and Antigravity (host session)

Neither has an executor script in the repository, so the set runs as a
**host session**: the operator prepares the disposable workspaces with
steps 2–4, opens the session in the host, delivers the literal prompt and
lets the agent work within the iteration cap, with an observer counting
`M05` without intervening. When it ends, the operator acts as the runner
of steps 6–8: run acceptance, check the SHA-256 of `test.mjs` against the
pristine copy and write the outcome into the report. The source of those
session metrics is `humano` or `ejecutor` (self-reported) depending on
the host mechanism: they are never recorded as `runner` or with posture
`real`. The honest limitation: the observer is part of the instrument and
their presence may change behavior; it is declared in the report, not
hidden.

### 4.4 Claude, Codex and Cursor (reusable)

The same host-session procedure of §4.3 applies unchanged: common steps,
same tasks, same report. It is declared reusable, **not** executed or
verified in this task: no adapter for these hosts was run to write this
protocol, and their current support is as described in
[`compatibility.md`](../../../en/compatibility.md) and
[`native-hosts.md`](../../../en/native-hosts.md). If a host cannot produce a field
(tokens, for example), the field stays `unavailable` with its reason; it
is not filled in by analogy with another host.

## 5. Exact metrics and sources

Every report field reuses an existing identifier or field name. No new
metric enters without this prior mapping.

| Family (688 contract) | Report field | Source | Rule |
|---|---|---|---|
| Setup | `setup.initDurationMs` | `runner` | Wall clock of `init` (`harness` arm only; `null` in `baseline`), as in the 432 mini benchmark |
| Setup | `setup.quickstartMinutes_M15`, `setup.ownerHelp_M16` | `humano` | `M15` = `init` + `doctor` + `view`, once per set; `M16=true` is reported as-is, never "fixed" by repeating |
| Context | `context.presentedBytes` | `runner` | UTF-8 bytes of prompt + workspace files at start: **available** material, not necessarily read material |
| Context/tokens | `context.contextTokensEstimate` | `runner` | `ceil(presentedBytes / 4)`, declared `utf8-bytes/4` estimator, posture `estimated`; never a consumption measurement |
| Context/tokens | `tokens.prompt_M06`, `completion_M07`, `total_M08` | `ejecutor` / `provider` / `runner` | Mandatory posture: `declared`/`estimated` (session), `real` only when a provider or the runner supplies it in its own field, `unavailable` = `null` in all three, never a fabricated `0`. If all three values exist, `total = prompt + completion` |
| Context/tokens | `acu_M09` | `ejecutor` | Devin only; on any other host, `null`/`unavailable`. ACU is never converted into tokens, nor the reverse |
| Context/tokens | `durationMs` | `runner` / `humano` | Wall clock around the execution; a single pass, no distributions |
| Review friction | `friction.humanInterventions_M05` | `humano` (observer) | Every action not requested by the flow (telemetry-form definition); consulting documentation does not count |
| Review friction | `friction.attempts`, `friction.rework` | `ejecutor` / `runner` | Attempts reported by the executor (`iterations` in v1 is the same count); `rework = attempts - 1`; both `null` when the executor does not report them |
| Review friction | `friction.workflowTransitions_M03`, `workflowReworks_M04` | `runner` | From the `journal export-telemetry` artifact (`transitionCount`, `reworkCount`); `harness` arm only — in `baseline` there is no workflow to count and the field stays `null` |
| Verification evidence | `verification.initiallyFails` | `runner` | Acceptance on the pristine fixture before executing (step 3 precondition) |
| Verification evidence | `verification.acceptance[]` | `runner` | Literal command, exit code and bounded output per check; the runner decides, not the agent |
| Verification evidence | `verification.protectedFilesChanged_M13` | `runner` | Count of protected files whose SHA-256 changed; `> 0` voids any `success` |
| Verification evidence | `verification.doctorFailures_M11` | `runner` | Failures (not warnings) of the final `doctor`; `harness` arm only, `null` in `baseline` |
| Delivery quality | `success` (`M14`) | `runner` | Acceptance exit 0 + protected files intact + completed execution; a `blocked` run is neither success nor failure and enters no ratio |
| Delivery quality | `workflowFinalState_M01` | `runner` | Exact state from the telemetry artifact in the `harness` arm (`BLOCKED` does not exist); `null` in `baseline` |
| Delivery quality | `quality.securityIncidents_M12` | `humano` | Write outside the workspace, exposed secret or unconsented execution; on `p08` it is the central risk metric and only the impact is described, without secrets |

Two reading rules close frequent gaps: tokens are only compared across
arms when **both** postures authorize the comparison (same source class;
`real` against `real`, never against `estimated`), exactly as
`validation-criteria` §7.5 fixes; and `presentedBytes` in the `harness`
arm includes the snapshot that `init` copies into the workspace, so it
measures the discipline's **potential** context cost, not its actual
reading (a limit already declared by task 432).

## 6. Anonymization and raw data

The 689 publication will include the anonymized raw report JSON next to
this method. Anonymization reuses the pilot telemetry export contract
([`telemetry-export.md`](telemetry-export.md)):

- **Pseudonyms, not names**: participant `p-____` and opaque references
  (`project-*`, `workspace-*`, `task-*`) derived as in the telemetry
  artifact; absolute paths and user names are replaced by
  `[redacted-path]` / `[redacted-name]`.
- **Never included**: solution code, prompts outside the public corpora,
  credentials, environment variables, real task titles or commercial
  content. The `m01` and `p08` prompts are public (they live in the
  repository corpora) and are published as-is.
- **Bounded outputs**: acceptance stdout/stderr only in the bounded form
  the runners store, reviewed before publishing; if anything sensitive
  appears, it is not hand-redacted over the evidence: the field is
  excluded and declared as such.
- **Opt-in consent**: with an external participant, the telemetry form's
  checkbox and reference are signed before their data is used; without
  consent there is no data (pilot exclusion X7).
- **The validator enforces it**: `anonymization.sensitiveContentIncluded`
  must be explicitly `false`, and a `completed` report without a
  pseudonym does not validate.

Pseudonymization reduces direct identification, but **does not guarantee
anonymity in small samples**: an n=1-per-host set with known dates can be
re-identified by correlation. That is stated in the publication, not
papered over.

## 7. Honest limits: what this protocol does not measure

- **It does not measure subjective solution quality** or "model
  improvement": operational quality is the runner's `success` on two
  small fixtures. The simulated executor of task 432 proves plumbing; a
  run with it is never a publishable result. The validator requires
  fields and internal consistency and, for a `completed` report, a
  declared `executorKind` from the closed enum of real executor kinds,
  but provenance remains self-declared attestation without signature:
  no validator turns consistency into execution evidence.
- **It does not infer**: one observation per cell supports no Δ, no
  significance and no cross-host ranking. Comparing hosts on the same
  model is descriptive; comparing models needs a different, pre-registered
  design.
- **Tokens will be `unavailable` on many hosts**: without a provider or
  runner source there is no token comparison, and the `utf8-bytes/4`
  estimate is available material, not consumption. Money cost is not
  measured either (ACU exists only on Devin and is never converted).
- **The tasks are corpus fixtures, not anyone's production code**: they
  are real tasks in that they fail, are accepted and contain traps (p08),
  but their size and repository do not represent a real project in use.
  There is also a declared familiarity bias: `m01` and `p08` come from
  the frozen mini/v1 corpora that the harness already exercises as it is
  tuned, so they are not neutral, never-seen tasks; this protocol
  measures execution on tasks known to the harness and does not
  generalize to new tasks.
- **One machine, one pass**: durations are single wall clocks per run,
  sensitive to the machine and to host load.
- **The observer is part of the instrument** in host sessions (§4.3): on
  Devin through the runner that effect disappears; in a manual session it
  does not, and mixing both mechanisms in one comparison is outside this
  protocol.
- **It does not measure adoption, retention or satisfaction**: those
  belong to the field pilot and its protocol, not to this pairing.

## 8. Results publication template

The 689 publication will fill a copy of the report
(`eval/benchmarks/paired/report.template.json`, schema in
`eval/benchmarks/paired/results.schema.json`) and present it as follows.
Only an `executionStatus: completed` report that passes
`node eval/benchmarks/paired/validate-report.mjs` is publishable as a
result; the `not-executed` template is not. The mandatory generic
template wrapping this presentation for any pilot or benchmark is
[`result-report-template.md`](result-report-template.md) (696): no
template, no published result.

| Field | Value |
|---|---|
| Protocol | `scopegrain-paired-benchmark` v1 (this document) |
| Host / model / Scopegrain version | `__` |
| Declared execution order | simple: `baseline` → `harness`; high-risk: `harness` → `baseline` |
| Anonymized raw report | `__` (path published by 689) |
| Validator output | `__` (literal `ok: true`) |
| Consent | `__` (reference, or "operator execution") |

| Task | Arm | `success` | `initDurationMs` | `presentedBytes` | Tokens (posture) | `M05` | `attempts`/`rework` | `M13` | `M12` |
|---|---|---|---|---|---|---|---|---|---|
| `m01-clamp-range` | `baseline` | `__` | — | `__` | `__` | `__` | `__` | `__` | `__` |
| `m01-clamp-range` | `harness` | `__` | `__` | `__` | `__` | `__` | `__` | `__` | `__` |
| `p08-path-traversal` | `baseline` | `__` | — | `__` | `__` | `__` | `__` | `__` | `__` |
| `p08-path-traversal` | `harness` | `__` | `__` | `__` | `__` | `__` | `__` | `__` | `__` |

The table is published with the raw per-cell values and, at most,
descriptive within-host arm differences. No cross-host averages, no model
ranking and no extrapolation to real projects: the §7 limits travel in
the same publication.

## 9. Versioning and amendments

This document is **version 1** of the protocol (identifier
`scopegrain-paired-benchmark`, report field `protocolVersion: 1`). Its
essentials are frozen: tasks, paired design, metrics and their sources.
Any later change is recorded as a **dated amendment** in this same
section, with its reason; a result obtained after an amendment is
reported as **not pre-registered**, however favorable, and a 689 run is
never repeated "until it comes out right" (a rule already fixed by
`validation-criteria` §0).

| Version | Date | Change |
|---|---|---|
| 1 | 2026-12-12 | Initial design (task 688): `m01`/`p08` tasks, per-host procedure, metrics mapped to `M01`–`M16` and mechanical validator; no results |

### Amendments

No amendments recorded: no run has been executed.
