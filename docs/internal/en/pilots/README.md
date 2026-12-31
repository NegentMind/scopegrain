<!-- translated-from: docs/internal/pilots/README.md @ 2026-12-04 -->
# External pilot v1

Status: **package ready; execution blocked on credentials and external
humans. No empirical result.**

This directory does not contain pilot results. It contains the material for
1–3 real users to complete a bounded project, plus the protocol that decides
in advance what counts as validation, refutation or an inconclusive result.

## Documents

| Document | Role |
|---|---|
| [`validation-criteria.md`](validation-criteria.md) | **Pre-registered protocol**: falsifiable hypotheses, primary/secondary metrics, thresholds, sample size, exclusions and analysis plan. Fixed before seeing results. |
| [`telemetry-form.md`](telemetry-form.md) | **Collection instrument**: every metric with type, unit and source (`runner` / `executor` / `human`), plus integrity rules. |
| [`paired-benchmark-protocol.md`](paired-benchmark-protocol.md) | **Paired protocol by host (688, v1)**: one simple and one high-risk task with/without Scopegrain, metrics mapped to `M01`–`M16` and a publication template; design without results (execution: task 689). |
| [`result-report-template.md`](result-report-template.md) | **Mandatory report template (696)**: single presentation for publishing a pilot or benchmark result; no template, no published result. References the paired protocol and its validator without duplicating the schema. |
| [`recruitment-kit.md`](recruitment-kit.md) | **Candidate-facing kit**: what is measured, time commitment, installation, privacy and falsification frame. |
| [`participant-log-template.md`](participant-log-template.md) | **Longitudinal log template**: sessions, tasks, reworks, escaped defects, friction and redacted quotes. |
| [`telemetry-export.md`](telemetry-export.md) | **Opt-in export**: `journal export-telemetry`, artifact verification, `.scopegrain/` inclusion/exclusion rules and checklist. |
| [`eval/benchmarks/v1/README.md`](../../../../eval/benchmarks/v1/README.md) | Controlled paired benchmark (30 scenarios, 60 runs) feeding primary metric `M14`. |

Reading order for a candidate: `recruitment-kit.md`. For a participant: this
README → protocol → form → log/export template. Nobody should read the
protocol after seeing results: it is published first by design.

## The 3 pilot steps

1. **Prepare (15 min, owner + participant)**
   - The participant verifies `node --version` and `npm --version`, then
     installs Scopegrain from npm or from the clone.
   - Create the two separate roots in the
     [recruitment kit](recruitment-kit.md) isolation procedure and verify that
     the baseline does not contain `.scopegrain/config.json`.
   - Run the [quickstart](../../../en/quickstart.md) only in the harness arm:
     `init --defaults --install-hooks --apply`, `doctor`, `view`.
   - Declare **before** the first session: the bounded project, the two
     comparable tasks (one per arm) and the crossover order.
   - Record `M15` (setup time) and `M16` (was owner help required?).
     `M16 = true` refutes the self-service hypothesis.

2. **Work (two bounded sessions, one arm each)**
   - Arm without Scopegrain and arm with Scopegrain: same host, same model,
     same person. The order is fixed by the protocol (§3), not the participant.
   - In the harness arm: first task with contract and scope, moving through
     `PLAN -> ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT -> CLOSE` with
     real evidence.
   - The observer counts human interventions (`M05`) without helping. Helping
     invalidates the metric, not the session: record and report it.

3. **Close and measure (15 min)**
   - In the harness arm run `scopegrain journal export-telemetry --project
     <harness-root>` as a dry run, review the artifact and only then repeat
     with `--apply`; verify the file with `journal verify-telemetry`.
     Complement it with the final `doctor` for each arm.
   - Complete the [opt-in telemetry form](telemetry-form.md), one table per
     arm, with a posture for each self-reported metric.
   - Apply the [pre-registered criteria](validation-criteria.md) §5 and record
     the decision in §8.
   - Archive the report in this directory **only** if there is real data;
     otherwise the status remains blocked.

## Pilot rules

- Explicit opt-in: nothing is sent or shared unless the participant checks
  the box and signs the reference.
- No sensitive content: titles, contracts, paths, prompts, code or credentials
  are not collected. Only aggregate metrics (`M01`–`M16`).
- A pilot is not a demo: if the participant cannot complete the task, record
  it as refutation; do not "fix" the result.
- The owner does not run the pilot for the participant or intervene while
  `M05` is measured.
- A session is not repeated because the result is disliked. Any repetition is
  pre-registered as an amendment in `validation-criteria.md` §9.
- Runner data is not copied by hand: reference the raw `results.json` path.

## Expected evidence

- Measured and repeatable `quickstart` (`M15`, `M16`).
- Two real tasks per participant (one arm each) with verifiable evidence.
- Complete opt-in form or reason for non-participation.
- Final report with a decision: validated, refuted or inconclusive, plus the
  paired-benchmark status.
