# Participant log — template v1

Copy this file once per pilot project and fill it in continuously. Use local
labels (`T01`, `T02`) instead of real titles. Do not paste code, prompts,
paths, secrets, client names or file contents. This log complements
[`telemetry-form.md`](telemetry-form.md); it does not replace its definitions
or its `real / estimated / unavailable` postures.

## 0. Minimal log identity

| Field | Value |
|---|---|
| Participant ID | `p-____` |
| Project type (no commercial name) | `________________` |
| Host and version if known | `________________` |
| Model | `________________` |
| Scopegrain version (`scopegrain --version`) | `________________` |
| Declared crossover order | `without-Scopegrain first / with-Scopegrain first` |
| Participation period start / end | `____ / ____` |
| Project has work for | `≥ 2 weeks / ≥ 10 tasks` |

## 1. Work sessions

Duplicate rows as needed. A session can cover several tasks.

| Date | Arm | Start | End | Local tasks | Observer | Same host/model? | Notes |
|---|---|---|---|---|---|---|---|
| `____` | `with / without / mixed` | `__:__` | `__:__` | `T__` | `____` | `yes/no` | `____` |
| `____` | `with / without / mixed` | `__:__` | `__:__` | `T__` | `____` | `yes/no` | `____` |

## 2. Per-task record

Declare `T01` and `T02` as the comparable pair before starting. For tasks
outside the pre-registered pair, use `longitudinal` as the arm if you are
already using the harness in real work.

| Local task | Arm | Comparable pair | First command start | First `CLOSE` with evidence | `M02` min | `M10` duration min | Final state `M01` | Redacted evidence ref. |
|---|---|---|---|---|---:|---:|---|---|
| `T01` | `with / without` | `T02` | `____` | `____` | `__` | `__` | `exact workflow state` | `____` |
| `T02` | `with / without` | `T01` | `____` | `____` | `__` | `__` | `exact workflow state` | `____` |
| `T__` | `longitudinal` | `—` | `____` | `____` | `__` | `__` | `exact workflow state` | `____` |

Definitions:

- **Attempted:** the participant ran the first work command.
- **Closed:** reached `CLOSE` with evidence according to the flow.
- **Abandoned:** moved to `ABANDON` or was abandoned after starting; it counts
  as failure under `X6` and is not erased.
- **Paused/blocked by external cause:** this is not a terminal state. If still
  open, use `STALL` when appropriate or the exact current state; if the
  external cause ends the work, the real outcome is `ABANDON`. `BLOCKED` does
  not exist in the workflow and must not be invented.
- If there is no `CLOSE`, `M02` is `unavailable`, never `0`.

## 3. Human interventions (`M05`)

Count only actions not requested by the flow: editing harness artifacts by
hand, manually rerunning a failed command or correcting the prompt. Reading
documentation does not count.

| Date/time | Task | Human action | Reason | Requested by flow? | Counts in `M05`? |
|---|---|---|---|---|---|
| `____` | `T__` | `________________` | `________________` | `yes/no` | `yes/no` |
| `____` | `T__` | `________________` | `________________` | `yes/no` | `yes/no` |

Total counted in `M05`, Scopegrain arm: `__` · no-Scopegrain arm: `__`.

## 4. Rework events

An operational rework is a return to `ACT` from `VERIFY`, `EVALUATE`, `REVIEW`,
`ACCEPT` or `COLLATERAL` (`* -> ACT`). Record the event as qualitative
observation; the formal `M04` value is copied from the
`journal export-telemetry` artifact (`tasks[N].reworkCount`). If that export
fails, `M04` is `unavailable`, not a manual sum.

| Date/time | Task | Transition | Who detected the problem | Brief cause, without sensitive content |
|---|---|---|---|---|
| `____` | `T__` | `____ -> ACT` | `agent / human / verification` | `________________` |
| `____` | `T__` | `____ -> ACT` | `agent / human / verification` | `________________` |

Observed reworks per task: `T01 __`, `T02 __`, others `__`.

## 5. Escaped defects

An escaped defect is a failure discovered after declaring the task closed or
accepted: in later review, later tests, real use or production. Do not include
traces or code.

| Local ID | Task | Detected after | Date | Severity | Brief impact | Attributable to the flow? |
|---|---|---|---|---|---|---|
| `D__` | `T__` | `CLOSE / merge / use` | `____` | `low/medium/high/critical` | `________________` | `yes/no/uncertain` |
| `D__` | `T__` | `CLOSE / merge / use` | `____` | `low/medium/high/critical` | `________________` | `yes/no/uncertain` |

## 6. Friction, blockers and help

| Date/time | Phase | What happened | How it was resolved | Owner required? | Documentation sufficient? |
|---|---|---|---|---|---|
| `____` | `setup / PLAN / ACT / VERIFY / REVIEW / export` | `________________` | `________________` | `yes/no` | `yes/no/not applicable` |
| `____` | `setup / PLAN / ACT / VERIFY / REVIEW / export` | `________________` | `________________` | `yes/no` | `yes/no/not applicable` |

## 7. Reviewed verbatim quotes

Copy only quotes you can share. Remove names, paths, secrets and commercial
details. Indicate whether the quote is paraphrased.

| Date | Context | Quote or paraphrase | Reviewed by participant? |
|---|---|---|---|
| `____` | `________________` | `“________________”` | `yes/no` |
| `____` | `________________` | `“________________”` | `yes/no` |

## 8. Project closeout summary

| Field | Value |
|---|---|
| Attempted tasks | `__` |
| Closed tasks | `__` |
| Abandoned tasks | `__` |
| Tasks in `STALL` at period close | `__` |
| Total observed reworks | `__` |
| Total escaped defects | `__` |
| Security or data-loss incidents (`M12`) | `__` |
| Did quickstart require owner help? (`M16`) | `true / false` |
| Quickstart time (`M15`, min) | `__` |
| Bounded final comment | `________________` |

## 9. Review before sharing

- [ ] There are no real titles, paths, prompts, code, secrets or commercial names.
- [ ] The `T01/T02` labels do not identify the project.
- [ ] Cells without data use `unavailable` or an explanation, not invention.
- [ ] Primary metrics `M02` and `M05` have timestamps or an observer.
- [ ] This log does not contain `M14`: that metric belongs to benchmark E1 and is produced by its runner.
