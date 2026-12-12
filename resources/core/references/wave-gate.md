# Wave Gate — Closing a Wave Only With Its Evidence Package

A wave is complete only when its evidence package is recorded and the
lead/owner accepts it. This reference formalizes the wave close the
owner loop already runs — parallel batch, fresh review in a distinct
context, per-task commits on explicit paths, then a wave verification
with `doctor` and journal verification — as a checkable contract
instead of session memory. It executes nothing: it introduces no
watcher, executor or auto-complete. Closing a wave stays a lead/owner
decision with evidence attached; there is no new auto-complete path.

## Position in the lifecycle

| Artifact | When | Question it answers |
|---|---|---|
| `references/parallel-scope-guard` | Before dispatch | "May these tasks share a wave?" |
| Per-task close (`coordinate-plan` Step 4) | Per returned result | "Did this task meet its contract?" |
| **This gate** | At the wave boundary | "Has the whole wave earned completion?" |
| `references/merge-train` | After review, per landing | "May this reviewed task land on the integration branch?" |

The gate does not replace any neighbour. Per-task recovery
(`prompts/recovery-brief` ladder), the fresh-review primitive
(`references/fresh-judge`) and the merge train keep their own rules;
this gate only requires their recorded outputs to exist before the
wave is marked complete and before the next wave starts. A failed
task inside a wave already blocks subsequent waves
(`prompts/plan-execution` §A.6.e); the gate adds the positive side:
even an all-green wave does not advance without its package.

## The evidence package

Record one package per wave, in the plan/task verification records
and the wave verification report that `verify-work` already produces
(the per-wave analogue of inspecting evidence per task via
`report-status`). No new evidence store and no new state directory:
the package lives where task verification, review payloads and
progress records already live.

```yaml
waveGate:
  wave: <plan key + wave index>
  tasks: [<task slugs in this wave>]
  perTask:
    - task: <slug>
      contractCommands:   # commands declared in the task contract, real output
        - command: <literal command>
          cwd: <directory>
          status: pass | fail | not-exercised
          evidence: <recorded output reference>
      diffReviewed: true      # complete diff inspected, not the self-report
      freshReview:            # references/fresh-judge, distinct context
        reviewerContext: <declared reviewer context>
        verdict: <typed verdict per check>
      commit: <sha once the lead lands it | pending-lead with explicit paths>
  taxonomy: [...]             # next section; one typed row per applicable check
  waveIntegrity:
    doctor: <recorded result | not-exercised with reason>
    journalVerify: <recorded result | not-exercised with reason>
  baseline:                   # declared before/at close, never reopened here
    preExistingFailures: [<test/file:line declarations>]
    newFailuresVsBaseline: []
  derivatives:                # registered, not silently fixed in this wave
    - <finding-record / backlog reference>
  remediation:
    attempts: 1               # initial close attempt; retries counted below
    feedback: [<fresh-review or check findings per attempt>]
  decision:
    by: lead | owner
    verdict: complete | stall
    waiver: null              # owner waiver only; never self-granted
```

A summary is not the package, and a proposed or partially run command
is never a passing check (`verify-work`). Missing, unreadable or
self-reported evidence is `not-exercised`, and `not-exercised` never
counts as pass — the wave stays open until the item is exercised, an
owner waiver records the accepted risk with the gap named, or the
wave goes to STALL (below). A waiver is an explicit owner decision
recorded in the package; it does not fabricate the missing evidence
and no agent grants it to itself.

## Check taxonomy

Every row is recorded per wave with a typed status (`pass`, `fail` or
`not-exercised` plus the reason). Rows that do not apply are recorded
as `not-exercised` with the reason — never silently omitted.

| Check | What counts as evidence | When `not-exercised` is honest |
|---|---|---|
| Contract commands | The exact commands the task contracts declare, run with real output recorded per task above | Never: a contract command not run leaves the wave open |
| Syntax / parse | The project's recorded parse/format check over the touched surface passes — recorded commands only, never a hardcoded stack (`verify-work`) | Only when the touched surface has no parseable artifact (e.g. prose-only wave) and the reason says so |
| Placeholder / stub scan | The wave diff contains no unresolved template placeholders and no unimplemented stubs (`references/quality-floor` checks 2–3; zero placeholders in `prompts/plan-execution` §A.5) | Never for a diff-bearing wave: the scan is over the diff itself |
| SAST, when it applies | Only when the wave touches an untrusted-input or trust-boundary surface *and* the project has recorded a SAST command: its recorded output is the evidence | When the wave touches no such surface, or the project records no SAST command — stated with the reason, not skipped silently. This reference mandates no SAST tool and hardcodes none |
| Build / generated freshness | The project's recorded build, or generated-artifact freshness check, when the wave touches build outputs or generated files | When the wave touches neither — recorded as such |
| Quality budget | Declared budgets hold: operation ceilings are hard stops (`prompts/plan-execution` §A.5.m), the quality floor is not weakened (`references/quality-floor` check 5), and no failure beyond the declared baseline appears | Never: budget state is read from the records at close |
| Mutation testing (opt-in) | Only when a task contract explicitly declares it; its recorded output then counts like any contract command | By default: absence never blocks the gate, and it is never required implicitly |
| Wave integrity | Recorded `scopegrain doctor` and `journal verify` results for the project at wave close — local health and chain integrity evidence, not certification | When the run is not authorized in this wave, with the reason recorded |

The first row is the floor of the taxonomy: taxonomy checks add to
the contract commands, they never substitute for them. A wave whose
taxonomy is green but whose contract commands were not run has no
package.

## Baseline and derivatives

- **Declared baseline, not reopened.** Pre-existing failures known at
  wave start (for this repository today, for example the declared
  `owned-specifications` and `security-spawn` baseline failures) are
  listed in the package before the comparison. They are not counted
  against the wave, not fixed inside it, and not used as cover for new
  failures: any failure not in the declared baseline is a gate
  failure. Declaring a failure pre-existing requires evidence (where
  it was observed failing before this wave), following the quality
  floor's demand to distinguish a defective fixture from a regression
  with source evidence.
- **Derivatives are registered, not absorbed.** Findings outside the
  wave's contracts are recorded at discovery time per
  `prompts/finding-record` (schema per `references/backlog-format`,
  deduplicated, `source` naming the wave report) and listed in the
  package. A derivative is neither silently fixed inside the wave —
  that would expand its scope unreviewed — nor silently dropped.

## Remediation is bounded: third failure is STALL

The gate counts wave-level close attempts, after each task's own
recovery ladder has run (`coordinate-plan` Step 4):

1. **Attempt 1 — initial close.** The package is assembled and judged
   (fresh review of the wave diff plus the taxonomy).
2. **Attempts 2–3 — two bounded retries with feedback.** Each retry
   returns the concrete findings (failing check, file:line, failure
   mechanism) to the owning lane; the lane corrects within its
   contract, the affected checks re-run with fresh output, and the
   attempt counter increments in the package. Counter resets are
   silent only in fiction — a reset is recorded or it did not happen.
3. **Third failure — STALL.** The wave does not advance and the gate
   is not skipped: the wave passes to STALL/blocker for an owner
   decision (fix differently, descope by recorded decision, or accept
   a recorded waiver of the named gap). This is the wave-level
   instance of the bounds the loop already applies per task — 3
   consecutive non-DONE results pause and ask the owner
   (`coordinate-plan` Step 4, `prompts/plan-execution` §A.5.l) and at
   most 2 re-reviews before STALL at a deepwork pass end
   (`coordinate-plan`, deepwork passes).

Per-task commits land before or at the close as work units on
explicit paths (`work-unit-commits`): each task's unit is committed
by the lead with only its own files staged, foreign lane changes left
uncommitted and reported. The package records the commit sha once
landed; while a lane's commit is pending, it records the explicit
unit paths instead — never a claimed commit that does not exist.

## Coordinator checklist (at wave close)

1. Every task in the wave has its contract commands recorded with
   real output, its complete diff inspected, and its fresh-review
   verdict from a distinct declared context.
2. Every taxonomy row has a typed status; `not-exercised` rows carry
   their reason; no row is omitted.
3. `doctor` and `journal verify` results are recorded, or their
   non-execution is recorded with its reason.
4. The declared baseline is listed and the wave adds no failure
   beyond it; derivatives found in the wave are registered and
   referenced, not absorbed or dropped.
5. The attempt counter is honest: ≤ 2 feedback retries so far, or
   the wave is in STALL awaiting the owner — never advanced past a
   failed gate or an agent-granted waiver.
6. The lead/owner `decision` field closes the package. Without it,
   the wave is not complete however green the checks look.

## Limits

- This reference defines the closing contract only; it executes
  nothing, starts no service and grants no capability. The commands
  it names run under their own existing authorizations
  (`verify-work`, the supervised verify store, manual verification).
- Declared reviewer and author contexts are attestations, not
  authenticated identity; a fresh-context verdict is evidence seen,
  not proof that all host actions were observed
  (`references/fresh-judge`).
- `doctor` and `journal verify` describe local project health and
  journal-chain integrity at close time; they certify neither the
  wave's correctness nor any release.
