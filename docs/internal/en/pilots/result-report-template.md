<!-- translated-from: docs/internal/pilots/result-report-template.md @ 2026-12-12 -->
# Mandatory result report template — pilots and benchmarks (696)

Single reusable template for publishing the result of a Scopegrain pilot
or benchmark. It formalizes, outside the paired protocol, the
presentation that protocol already required in its §8: this template is
the reference that any publishable report must cite and fill in, whether
a field pilot or a paired benchmark by host.

## 1. Publication rule

**No template, no published result.**

A result is publishable only as a complete report that uses this
template, with every mandatory field (§3) filled in or declared
`unavailable` with its reason. An empty cell is missing data, not an
answer; an explicit `unavailable` is a complete answer. No figure is
published without its method, source and declared posture, and no
resulting public claim stands without linking evidence or being
labelled a hypothesis. Runs with the declared simulated executor
(`deterministic-simulated`) prove the plumbing and are never a
publishable result (paired protocol §7).

Mechanical authority, without duplicating the schema: for the paired
benchmark, the valid shape of the report is fixed by the validator
[`eval/benchmarks/paired/validate-report.mjs`](../../../../eval/benchmarks/paired/validate-report.mjs)
over a copy of
[`report.template.json`](../../../../eval/benchmarks/paired/report.template.json)
(schema in `results.schema.json`). This template does not redefine that
schema: it references it (§4). Only a `completed` report that passes
that validator is publishable as a paired result; the `not-executed`
template is not.

## 2. How to fill it in

- Copy §3 into a new report before executing, declare the method and the
  arm order **before** seeing results, and do not change them afterwards.
- Every metric declares its source: `runner` (reproducible from the
  archived evidence), `executor` (self-reported, never verifiable on its
  own) or `human` (observer with timestamps), in the terms of the
  [telemetry form](telemetry-form.md).
- Tokens always declare their **posture**: `real` only if a provider or
  runner field supplies them; `declared`/`estimated` in session;
  `unavailable` = `null` with a reason, never a faked `0`. ACU and
  tokens are never converted into each other. Tokens are only compared
  between arms when both postures authorize the comparison (paired
  protocol §5).
- The raw JSON is archived unedited; editing the evidence invalidates
  the set. Sensitive content is excluded by declaring it, not redacted
  by hand over the evidence (paired protocol §6).

## 3. Template (fill-in)

### Method

- Study type: `field pilot` / `paired benchmark` / `controlled benchmark`: `__`
- Protocol and version (link the document, e.g. `scopegrain-paired-benchmark` v1): `__`
- Hypothesis or question under test: `__`
- Design (arms, order declared before starting, repetitions per cell): `__`
- Success rule decided before executing (who decides, and how): `__`

### Host and version

- Host: `__`
- Model (identical in both arms if paired): `__`
- Scopegrain version: `__`
- Executor and its class (`runner-executor` / `host-session` in the paired benchmark): `__`
- Participant pseudonym and consent reference, or "operator execution": `__`

### Tasks

| Task | Scenario/corpus | Literal prompt or reference | Acceptance |
|---|---|---|---|
| `__` | `__` | `__` | `__` |

- Precondition checked (the pristine fixture's acceptance fails, and why): `__`

### Setup

- Measured bring-up (`init`/`quickstart`, with clock and source): `__`
- Owner/observer help received (`M16` in the pilot): `__`
- What was installed or initialized per arm, and what was not: `__`

### Context and tokens

- Bytes presented at start (available material, not read material): `__`
- Context estimate and declared estimator (e.g. `utf8-bytes/4`, posture `estimated`): `__`
- Tokens by kind (`prompt`/`completion`/`total`) with posture and source, or `unavailable` with a reason: `__`
- Another host magnitude in its own unit (e.g. ACU only on Devin, unconverted): `__`
- Wall-clock duration per run, with source: `__`

### Review friction

- Human interventions not requested by the flow (`M05`), counted by an observer: `__`
- Attempts and rework (`rework = attempts - 1`), with source: `__`
- Workflow transitions and reworks where applicable (`M03`/`M04`, harness arm only): `__`

### Verification evidence

- Literal acceptance command per task/arm, exit code and bounded output: `__`
- Protected files intact or changed (`M13`; a change voids success): `__`
- Final `doctor` failures where applicable (`M11`): `__`
- Mechanical validator result where one exists (literal command and `ok` output): `__`

### Delivery quality

- Success per task and arm, decided by the declared rule (never by the agent's own declaration): `__`
- Final workflow state where applicable (`M01`): `__`
- Security incidents (`M12`): none, or a description of the impact without secrets: `__`
- Differences between arms: descriptive only, per cell, with no cross-host averages or rankings: `__`

### Limits

- What this report does not measure (inference, subjective quality, adoption, unseen tasks, a single machine/pass…): `__`
- Known biases (task familiarity, observer as instrument, re-identifiable small samples…): `__`
- What a stronger claim would require (pre-registration, repetitions, another task): `__`

### Raw data and anonymization

- Path of the raw report archived unedited: `__`
- Pseudonymization applied and what was excluded by declaration: `__`
- Consent: signed reference, or "operator execution": `__`

## 4. Correspondence with the paired benchmark (688)

For a paired benchmark, each block of §3 is filled from the JSON report
and this template is published together with that anonymized JSON and
the validator output, as the [paired protocol](paired-benchmark-protocol.md)
§8 already required. The authority for the shape is the validator, not
this table:

| Block of this template | Paired report field | Source |
|---|---|---|
| Method | `protocolId`, `protocolVersion`, order declared in protocol §3 | prior declaration |
| Host and version | `host`, `model`, `scopegrainVersion`, `executorKind` | prior declaration |
| Tasks | `pairs[].taskId`, `risk` (`simple`/`high`) | frozen corpora |
| Setup | `setup.initDurationMs`, `setup.quickstartMinutes_M15`, `setup.ownerHelp_M16` | `runner` / `human` |
| Context and tokens | `context.presentedBytes`, `context.contextTokensEstimate`, `tokens.*_M06/M07/M08` with `posture`/`source`, `acu_M09`, `durationMs` | `runner` / `executor` / `provider` |
| Review friction | `friction.humanInterventions_M05`, `friction.attempts`, `friction.rework`, `friction.workflowTransitions_M03`, `friction.workflowReworks_M04` | `human` / `executor` / `runner` |
| Verification evidence | `verification.initiallyFails`, `verification.acceptance[]`, `verification.protectedFilesChanged_M13`, `verification.doctorFailures_M11` | `runner` |
| Delivery quality | `success` (`M14`), `workflowFinalState_M01`, `quality.securityIncidents_M12` | `runner` / `human` |
| Limits and raw data | protocol §6–§7; `anonymization.participantPseudonym`, `anonymization.consentReference`, `anonymization.sensitiveContentIncluded` | 689 publication |

```bash
node eval/benchmarks/paired/validate-report.mjs <report>
```

## 5. Correspondence with the external pilot

For a field pilot, the data come from the
[telemetry form](telemetry-form.md) (metrics `M01`–`M16` with type, unit
and source) and from the [telemetry export](telemetry-export.md); the
decision (validated / refuted / inconclusive) is taken with the
pre-registered criteria of [validation](validation-criteria.md), which
this template does **not** modify: no thresholds, hypotheses or analysis
plan. The participant's longitudinal record is
[participant-log-template.md](participant-log-template.md). A pilot
report without real data is not archived as a result: the pilot remains
blocked, and that is declared as such.

## 6. Pre-publication checklist

- [ ] Method, host/version and arm order declared before executing.
- [ ] All nine blocks of §3 are filled in or declared `unavailable` with a reason; no empty cell remains.
- [ ] Every figure carries a source and, for tokens, a posture; no ACU↔token conversion.
- [ ] Verification evidence was decided by the runner/operator, not the agent; protected files checked intact.
- [ ] If paired, `validate-report.mjs` exited `ok` over the raw JSON archived unedited.
- [ ] Anonymization and consent in order; nothing sensitive in the report.
- [ ] The limits of §3 travel in the same publication as the figures.

## 7. Real report using this template

None yet: this template takes effect with the first real report; it does
not replace it. As of this document there is no pilot with data and no
executed paired run in the repo —the [pilots directory](README.md)
declares it ("no empirical result") and the only benchmark
`results.json` present comes from the declared simulated executor,
which paired protocol §7 forbids publishing as a result—. Fabricating
an example report with invented figures would violate the §1 rule, so
the first real instance will be filled in with the external execution
689 and linked from here.

| Real report | Type | Path | Status |
|---|---|---|---|
| — | paired benchmark (689) | — | pending external execution; no publishable figures |
