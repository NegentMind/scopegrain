<!-- translated-from: docs/internal/onboarding-human-protocol.md @ 2027-01-01 -->
# Measured onboarding: scripted results and a human test protocol

Tasks: `f37ebb5b` (light first session) and `0ff34a7f` (measured human
onboarding and progressive UX).

## Declared limit (read first)

This page separates two things and does not mix them:

1. **Scripted before/after measurement.** A script (`measure.mjs`) drives the
   real CLI in a clean fixture. It measures wall time, invocations, steps,
   output size, novice errors and the progressive-disclosure surface. It does
   **not** measure human comprehension, hesitation, recovery or time.
2. **Human test protocol.** Steps, metrics and observations ready to run.
   **Status: not executed.** No "< 10 minutes with humans" claim holds until a
   real session is recorded.

Honesty rule: scripted figures are never presented as human time and do not
replace the human session.

## Scripted measurement

```bash
node docs/internal/onboarding-measure/measure.mjs --label after
```

- Isolation: fixture under `TEMP/opencode`, isolated `SCOPEGRAIN_HOME` and
  `SCOPEGRAIN_USER_CONFIG=none` (never reads or writes the real global state),
  deleted in `finally`.
- Repetitions: 3 per label; the median wall and CLI times are recorded.
- Flow: `init --defaults --install-hooks --apply` -> `doctor` -> `context` ->
  `workspace init --apply` -> `task create` -> 6 transitions to `CLOSE`, plus 2
  novice errors that must fail closed (exit != 0).
- Artifacts: `docs/internal/onboarding-measure/result-before.json` (base
  `1abf21c2`, without the improvements) and `result-after.json` (this branch).

### Before/after results

| Scripted metric | Before (`1abf21c2`) | After (branch) |
| --- | --- | --- |
| Wall time, median of 3 runs | 92,689 ms (84–119 s) | 98,073 ms (70–113 s) |
| Aggregate CLI time, median of 3 runs | 91,991 ms | 97,147 ms |
| Invocations per run (2 are novice errors) | 17 | 17 |
| Minimum happy-path commands | 8 | 8 |
| `init --apply` includes `nextSteps` | no | yes (5: `doctor`, `context`, `first-task`, `viewer`, `mcp-surface`) |
| `doctor` includes `nextSteps` with each non-ok check's `fix` | no | yes (1 after init, 4 after `CLOSE`) |
| Main first-task path with copyable UUID capture | no (6 manual `<UUID>` + 2 in the historical demo) | yes (`TASK_ID` block; 6 `<UUID>` remain in the step-by-step variant and 2 in the demo) |
| `quickstart` discloses the MCP `core` profile | no (ES/EN) | yes (ES/EN) |
| `quickstart` mentions `nextSteps` | no | yes |
| MCP profile: `full` / announced `core` (source inventory) | 79 / 26 | 79 / 26 |
| Viewer views: default / experimental | 18 / 1 | 18 / 1 |
| Final task state | `CLOSE`, revision 6 | `CLOSE`, revision 6 |
| Novice errors failing closed | 2/2 | 2/2 |

Reading notes:

- Scripted time **did not improve**: 92,689 -> 98,073 ms (+5.8%) is within
  the run-to-run spread of the same loaded machine (84–119 s before, 70–113 s
  after; the machine was shared with other sessions). This branch's
  improvements are structural (`nextSteps` fields, copyable block and
  progressive-disclosure docs), not performance; the median and all three runs
  are published, not a single number.
- The fixture `doctor` starts at `needs-attention` with `failures: 0` and one
  `global-state` warning induced by the isolated `SCOPEGRAIN_HOME`; it is the
  measurement environment, not a defect. After `CLOSE` the legacy warnings
  `verification-evidence`, `review-independence` and `structure-index` appear
  as well.
- MCP/viewer counts are a source inventory at this HEAD, not a live
  `tools/list` call.

## Human test protocol

Goal: measure the clone -> first closed task path with a person who does not
know Scopegrain, and contrast it with the scripted measurement.

### Profile and setup

- Person: developer with Node 22+ and git, no prior Scopegrain knowledge (not
  a maintainer). Ideally 3 sessions; at minimum 1 pilot.
- Machine: any OS with bash/zsh or PowerShell 7+. Record screen and audio
  (explicit consent).
- Empty destination project (`demo-project`) and a copy of the harness clone
  already downloaded (this measures usage, not the network download).
- Facilitator: hands over the link to `docs/quickstart.md` and does not help
  during the first 10 minutes; notes the time of each milestone and blocker.

### Session script (stopwatch from t0)

| # | Milestone | What is recorded |
| --- | --- | --- |
| t0 | Starts reading the quickstart | time to the first command |
| t1 | `scopegrain --version` succeeds | install/link errors |
| t2 | `init --apply` finishes | use of `nextSteps`, doubts about `answers` |
| t3 | `doctor` finishes | reads `status`/`nextSteps`; interprets `failures: 0` |
| t4 | `context` run (if at all) | found via `nextSteps` or via docs |
| t5 | `task create --apply` | confusion with `task.json` |
| t6 | evidence written (`evidence.json`) | understands check and review |
| t7 | task in `CLOSE` | total time; "<10 min" claim only if t7-t0 < 600 s |

### Metrics to record

- **TTFTC**: time from t0 to t7 in seconds (primary metric; threshold 600 s).
- Typed vs. pasted commands; manual `<UUID>` substitutions.
- Errors/blockers: how many, of which kind (rejected command, confusing output,
  no hint in the result) and whether self-resolved in < 1 min.
- Help lookups (`--help`, `help`, docs) and where they were found.
- Comprehension (3 questions at the end): what `doctor` `ready` vs
  `needs-attention` with `failures: 0` means; where the task and its evidence
  live; which command they would run next.

### Pilot pass criteria

- Median TTFTC < 10 minutes.
- 0 blockers without autonomous recovery (the facilitator does not intervene).
- At least 2 of 3 comprehension answers correct.

### What to observe (friction signals)

- More than 30 s staring at an output without acting: `nextSteps` was not seen
  or is not actionable.
- Pasting the transitions block and getting the UUID or revision wrong (the
  reason for the copyable block).
- Reading past "Before you start" before running the first command.
- Reading `needs-attention` with `failures: 0` as a blocking failure.
- Looking for `--force`/`--yes` (they do not exist) or trying to install in the
  destination.

### Recording results

Store one session as `docs/internal/onboarding-measure/human-session-<date>.json`
with this minimal shape (no personal data):

```json
{
  "schemaVersion": 1,
  "date": "YYYY-MM-DD",
  "participant": "dev-1 (no prior Scopegrain experience)",
  "os": "win32 | linux | darwin",
  "ttftcSeconds": null,
  "commandsTyped": null,
  "commandsPasted": null,
  "blockers": [{ "at": "t3", "step": "doctor", "detail": "", "resolvedBy": "self|facilitator" }],
  "comprehension": { "doctorStatus": null, "taskStorage": null, "nextCommand": null },
  "observations": [],
  "humanMeasured": true
}
```

Until such a file exists with `"humanMeasured": true`, the verdict for tasks
`f37ebb5b` and `0ff34a7f` remains "scripted measurement ready; human session
pending".
