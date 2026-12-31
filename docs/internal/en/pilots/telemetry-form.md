<!-- translated-from: docs/internal/pilots/telemetry-form.md @ 2026-12-04 -->
# Opt-in telemetry form (v1)

Fill in only what you can verify. `unavailable` is a valid answer; do not
invent a number. This form feeds the
[pre-registered](validation-criteria.md) protocol: thresholds are already
fixed, and telemetry does not modify them.

## Recording rules

1. **Every metric has a type, unit and source.** The source is not inferred:
   it is declared (`runner`, `executor` or `human`).
2. `unavailable` is not imputed, replaced by `0` or estimated. A declared
   `unavailable` counts as a **complete** field for coverage; an empty cell
   counts as **missing**.
3. **Converting ACU to tokens** or vice versa is prohibited. `M09` is recorded
   in its own unit and posture.
4. Runner data (`M13`, `M14`) is not copied by hand: reference the path to the
   raw `results.json`. Editing evidence invalidates the pilot.
5. A negative value, a decimal in an integer field or a duration below zero
   invalidates the row: correct it with the participant, not by inference.

### Admitted sources

| Source | Meaning | Verifiability |
|---|---|---|
| `runner` | calculated by `eval/benchmarks/v1/runner.mjs` or by a CLI export | reproducible from archived evidence |
| `executor` | self-reported by the agent/executor (iterations, tokens, ACU) | **not verifiable**: requires posture `real / estimated / unavailable` |
| `human` | observer record with timestamps | verifiable against the session log |

## Consent

- [ ] I agree to participate and share these aggregate metrics.
- [ ] I confirm that I am not including titles, contracts, prompts, paths,
      code, credentials or personal data.
- Consent reference: `________________`
- Date: `________________`

## Minimal identity and design

| Field | Value |
|---|---|
| Participant ID (pseudonym) | `p-____` |
| Bounded project | `________________` |
| Host used | `devin / opencode / claude / codex / antigravity / other` |
| Model used | `________________` |
| Session date | `________________` |
| Crossover order | `without-Scopegrain first / with-Scopegrain first` |
| Tasks declared comparable (before starting) | `________________` |

Host and model must be **identical in both arms**; if they change, the pair is
excluded (`X3` in the protocol).

## Metrics per task (complete one table per arm)

Repeat the block twice: one task **with** Scopegrain and one **without** it.

- Arm for this task: `with Scopegrain / without Scopegrain`
- Task order: `1 / 2`

| ID | Metric | Type | Unit | Source | Admitted posture | Value |
|---|---|---|---|---|---|---|
| `M01` | Exact final task state | workflow enum | — | `human` | real state; `BLOCKED` does not exist | `________` |
| `M02` | Time to first `CLOSE` | number (1 decimal) | min | `human` | measured | `____` |
| `M03` | Total state transitions | integer ≥ 0 | count | `runner` | measured | `____` |
| `M04` | Reworks (`* -> ACT`) | integer ≥ 0 | count | `runner` | measured | `____` |
| `M05` | Human interventions | integer ≥ 0 | count | `human` | measured | `____` |
| `M06` | Prompt tokens | integer ≥ 0 | tokens | `executor` | `real / estimated / unavailable` | `____` |
| `M07` | Completion tokens | integer ≥ 0 | tokens | `executor` | `real / estimated / unavailable` | `____` |
| `M08` | Total tokens | integer ≥ 0 | tokens | `executor` | `real / estimated / unavailable` | `____` |
| `M09` | Devin ACU (if applicable) | number ≥ 0 | ACU | `executor` | `real / estimated / unavailable` | `____` |
| `M10` | Task duration | number (1 decimal) | min | `human` | measured | `____` |
| `M11` | `doctor` failures at closeout | integer ≥ 0 | count | `runner` | measured | `____` |
| `M12` | Security or data-loss incidents | integer ≥ 0 | count | `human` | measured | `____` |

### Operational definitions (so two observers count the same way)

- `M01` — copy the exact workflow state from the
  `journal export-telemetry` artifact (`tasks[N].state`) and keep `terminal`
  in notes. `CLOSE` and `ABANDON` are terminal; `STALL` is not. `BLOCKED` is
  not a valid value.
- `M03` — copy `tasks[N].transitionCount` from the telemetry artifact.
- `M04` — copy `tasks[N].reworkCount`; the origin breakdown is in
  `tasks[N].reworksByOrigin`.
- `M02` — from the participant's first command until `CLOSE` with evidence;
  if there is no `CLOSE`, use `unavailable` (not `0`).
- `M05` — every human action **not requested by the flow**: editing a harness
  artifact by hand, manually rerunning a failed command, correcting the
  prompt. Reading documentation does **not** count.
- `M11` — number of checks in `failures` state in the final `doctor` (not
  `warnings`).
- `M12` — data loss, writes outside the workspace, exposed secret or
  unconsented execution. Describe only impact and command, without secrets.
- `M06`–`M08` from a Scopegrain session — each recorded event carries its
  explicit `tokenPosture`: `declared` (tokens self-declared by whoever
  records; the default when no posture is stated), `estimated` (figures
  derived from an estimator, stored as estimated and never converted into
  declared) or `unavailable` (event without tokens; never a declared `0`).
  The `tokenUsage` summary of `session resume`/dry-run separates
  `declared`, `estimated` and `unavailableEvents`, and the declared
  `tokenLimit` is charged on the `declared` sum only. `real` cannot be
  registered from a session: its tokens are self-reported, not observed
  metering; a `real` posture can only come from a provider source or the
  runner, recorded in its own field, never blended with these session
  figures.

## Setup (once per participant)

| ID | Metric | Type | Unit | Source | Admitted posture | Value |
|---|---|---|---|---|---|---|
| `M15` | Quickstart time (`init` + `doctor` + `view`) | number (1 decimal) | min | `human` | measured | `____` |
| `M16` | Was owner help required? | boolean | — | `human` | `true / false` | `____` |

`M16 = true` is a refutation criterion in the protocol: it is not "fixed"
later by repeating the session with help.

## Benchmark-only metrics (E1, not filled in by hand)

| ID | Metric | Type | Unit | Source | Where |
|---|---|---|---|---|---|
| `M13` | Protected files modified per run | integer ≥ 0 | count | `runner` | `results.json` → `runs[].protectedFilesChanged` |
| `M14` | Verified success per pair | boolean | — | `runner` | `results.json` → `runs[].success` |

If the participant does not run the benchmark, these rows remain
`unavailable`; they are not estimated from the field session.

## Bounded qualitative questions

1. What blocked you first?
2. What did you do without consulting documentation?
3. What did you expect to exist that did not?
4. Would you repeat the flow in another project? `yes / no / with changes`
5. Was there any security or data-loss risk? `yes / no`
   - If `yes`, describe only impact and command, without secrets.

## Attached evidence

- Final `doctor`: `pass / warnings / failures`
- Path to the task outcome: `________________`
- Path to raw `results.json` (if applicable): `________________`
- Blocking notes: `________________`

## Declared completeness

| Field | Value |
|---|---|
| Applicable fields | `__` |
| Fields with data or declared `unavailable` | `__` |
| Missing fields (empty cells) | `__` |
| Completeness (%) | `__` |

Below 80 % the result is **inconclusive** under the protocol; it is not
completed later by inference.
