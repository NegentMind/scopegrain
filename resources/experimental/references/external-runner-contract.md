# External Runner Contract (v2)

The legacy `opencode-loop` plugin embedded the plan driver: it re-injected
the iteration prompt per task until the campaign finished. Scopegrain has
no embedded loop — execution continuity is a **host concern**. This
document is the canonical protocol an external scheduler must honor to
run a plan resumably without any loop inside the harness. Version 2
supersedes the v1 text of this document (and the closed runner contract it
already carried effects for) while keeping its loop, checkpoint and
terminal-state rules.

Any scheduler that satisfies this contract works: a Devin scheduled
session, a cron job, a CI trigger, a chat turn - the mechanism is the
host's choice. The contract is deliberately scheduler-agnostic. The
harness has **no scheduler of its own and never dispatches**: thresholds,
sweeps and checkpoints below are declared data and discipline that the
runner/host consumes, not machinery the harness runs.

Scopegrain ships the deterministic driver tick as a CLI verb,
`scopegrain plan continue KEY`: it resumes from the run-state checkpoint,
returns the next iteration decision and honors `hooks halt`, declared and
default budgets, member fail modes and Gate V/approval waits. The host
still owns the clock - calling the verb each turn (with `--apply` to record
the tick) while it returns `decision:"continue"` is the loop; the harness
never dispatches by itself.

Declared implementation sequence: the executor-backend spike (task 367),
this contract v2 (task 356), the independent verifier with deterministic
policy (task 369) and the worktree CLI (task 357) come **before** the
foreground runner that implements this chain (task 368). The sequence is
declared here and in task 368's notes because task `dependsOn` is not
meta-updatable; the harness does not enforce the order mechanically.

## The runner loop

One iteration = one turn of the host scheduler. Repeat until a terminal
condition (§Terminal states).

```
context load                 → on-demand orphan sweep (§Orphan sweep)
       ↓ clean or confirmed
plan next KEY                → ready members (triage-aware)
       ↓ pick one ready task
claim                        → atomic task transition PLAN→ACT (CAS on
                               --revision); a claimed task cannot be
                               double-started by a second runner
       ↓
brief                        → assemble the member packet per
                               prompts/plan-execution.md Part B
                               (the ten mandatory blocks)
       ↓ execute the task
job report state             → mapped to a lifecycle transition
                               (§Report states); the RESULT block and
                               that transition are recorded as evidence
       ↓
checkpoint                   → versioned checkpoint appended at the
                               task boundary (and at every wave
                               boundary in parallel mode)
       ↓ repeat
```

`plan next` is triage-aware: members triaged `defer|skip|blocked`
report `triaged`, not `ready` — a runner never dispatches them.

## Report states → lifecycle transitions

Each job/member execution reports exactly one state per iteration. The
runner maps it — and only it — to the lifecycle; a report never skips a
gate, and a stale report (revision behind the current record) is rejected
by the CAS claim/record revision and re-read, never applied blindly.

| Report state | Lifecycle effect |
|---|---|
| `working` | No transition. The task stays `ACT`; the report is progress evidence only (steps/tokens counters, evidence pointers) feeding the stall/timeout thresholds below. |
| `blocked` | Transition to `STALL` and stop that member: ask the owner for a decision (Gate V per `prompts/decision-request`) and record the decision as evidence before any resume. A blocked member is never retried silently. |
| `needs_review` | Transition to `REVIEW` with a fresh-context reviewer. Verification evidence must already be recorded; if it is not, the runner routes the member back to `VERIFY` first — review never accepts work on a completion claim alone. |
| `completed` | Transition to `VERIFY` with the RESULT block as evidence. Completion is a claim to be checked, not a close: `EVALUATE`/`REVIEW`/`ACCEPT`/`CLOSE` remain gated as usual. |

An unrecognized report state is malformed evidence, not a guessable
transition: treat the member as `blocked` (halt it, `STALL`, owner
decision) rather than advancing it in any direction.

## Declared stall/timeout thresholds

Thresholds are declared per run by the owner/run and consumed by the
runner/host; the harness does not measure wall time or native token use
(recorded-operation budgets count recorded operations only — see
§Honesty boundaries). Declared defaults when a run declares none:

| Threshold | Declared default | Meaning |
|---|---|---|
| Stall | 300 s without progress, refined by declared `minSteps`/`minTokens` | A report counts as progress only if the step or token counter advanced beyond the run's declared `minSteps`/`minTokens` floor since the last report/checkpoint. Crossing the window with neither floor met flags a suspected stall → the member follows the `blocked` path (`STALL` + owner decision); the runner does not silently loop it. |
| Timeout | 30 min per member attempt | Expiry stops that attempt, records timeout evidence on the task, and follows the run's `FAIL_MODE` for that member (`stop`/`skip`); a timeout is never recorded as `completed`. |

These time/progress thresholds complement — they do not replace — the
result-based stall rule (consecutive failed iterations on the same member
reach the stall threshold, §Terminal states). Declaring different values
is a run/owner decision recorded with the run, not a harness edit.

## Orphan sweep (on-demand, no daemon)

Every context load — session start, `plan run` read, runner start — runs
this sweep **before** any dispatch. There is no resident daemon and no
background reconciler: the sweep exists because a host invoked a load,
and it is read-only by default.

Findings (each reported as *suspect*, never auto-resolved):

- **Expired claims**: tasks in `ACT` under a claim/lease past its declared
  TTL with no progress evidence recorded since the claim.
- **Uncommitted work**: dirty working-tree paths inside a claimed task's
  scope with no commensurate RESULT/checkpoint recorded.
- **Orphaned sessions**: session records pointing at a task with no
  progress recorded since.
- **Checkpoint divergence**: the latest checkpoint's closed/remaining
  members disagree with the current task records.

The sweep never releases a claim, commits, stashes, discards or retries
anything. Resolution happens only through the normal lifecycle (explicit
transition or note with evidence), plus an owner decision whenever work
may genuinely be in flight. Unresolved findings pause the resume (§Checkpoints and resume).

## Checkpoints and resume

`plan run KEY` (dry-run) and `planRunState` expose the same resume view:
closed members, remaining members, next wave, completion percent, and
`completedSinceLastCheckpoint` against the latest persisted checkpoint.
`plan run KEY --apply` persists bounded checkpoint records under a
verified lock — those records ARE the resumable state. A fresh scheduler
reads them instead of reconstructing progress.

Discipline (v2):

- **Append-only ledger**: the journal, worklog and task history are
  append-only. Claims, report-state mappings, sweep findings, checkpoint
  confirmations and owner decisions land as new entries; corrections are
  new entries that supersede by reference. Runners never rewrite or
  delete ledger entries.
- **Versioned checkpoints at boundaries**: a checkpoint is appended at
  every task boundary and at every wave boundary (parallel mode), not
  only at the end of a run. Each entry carries its `schemaVersion` plus
  the task revisions it summarizes, so a stale or superseded checkpoint
  is detectable instead of silently trusted. Retention stays bounded
  (last `MAX_PLAN_RUN_CHECKPOINTS` entries).
- **Resume pauses to confirm**: on resume the runner presents the
  checkpoint summary, the sweep findings and any divergence, then pauses
  for operator/owner confirmation before claiming the next member. The
  confirmation is recorded in the ledger. A checkpoint with an unknown
  `schemaVersion`, unresolved orphans or divergences does not auto-resume:
  it pauses for an owner decision, like a `blocked` member.

## Session handoff (portable summary between sessions, agents or machines)

A checkpoint (§Checkpoints and resume) is resumable state inside the
harness records. A handoff is the portable counterpart for when continuity
crosses a boundary a checkpoint cannot carry by itself: a new session, a
different agent/context, or a different machine takes over the same task.
The live task/plan record stays authoritative — the handoff is a bounded,
checkable summary handed *with* that record, never a transcript and never
a substitute for its evidence.

### What a valid handoff contains

Every required field must be present; state `none` explicitly instead of
omitting a field.

| Field | Required content |
|---|---|
| Identity and revision | Task id/slug, lifecycle state, current record revision (and checkpoint revision summarized, if any), declared sender context. |
| Objective | The goal in one line plus scope and exclusions, linked to the record — never expanded by the sender. |
| Verified done | Each completed claim with its evidence pointer (a `verification.checks[]` entry, a review verdict, a landed commit). A claim without a pointer is labelled `unverified`, not done. |
| Artifacts and touched paths | Paths changed or produced, linked artifacts, and branch/worktree/commit references when recorded; `none` when there are none. Project-relative paths only. |
| Decisions and their evidence | Each consequential decision with its decider context (declared, not authenticated) and its record/evidence reference — owner decision, gate outcome, or ledger note. |
| Last RESULT | The most recent RESULT envelope (STATUS / SUMMARY / ARTIFACTS / VERIFICATION / NEXT), inline or by record reference. |
| Open blockers | Each blocker with its reason and the pending decision — e.g. a task in `STALL`, why it stalled, and the Gate V question awaiting the owner. A silent stall is not a valid handoff. |
| Known failure baseline | Pre-existing failures declared before or at handoff (check or `file:line`), so the receiver does not reopen them as new faults. Anything failing after handoff is new until matched against this baseline. |
| Next verifiable step | Exactly one next action: path plus command/check plus expected result, and any permission or owner decision it still needs. "Continue working" is not a next step. |

Size bound (declared, testable): by default the whole handoff must fit in
**4096 bytes (UTF-8)**; a run may declare a tighter bound, and a looser one
only as a recorded owner decision. The example below is inside that bound:

```text
HANDOFF task=<slug-or-id> rev=<N> state=<STATE> sender=<declared-context>
objective: <one line>; scope: <paths>; exclusions: <paths or none>
verified-done: <claim -> evidence-pointer>; <claim -> none (unverified)>
artifacts: <paths or none>; commit: <sha or pending-lead>
decisions: <decision -> record-ref (by declared-context)> or none
last-result: STATUS=<...> SUMMARY=<...> NEXT=<...>
blockers: <STALL task=<slug> - reason; decision pending: <question>> or none
baseline: <pre-existing failure check/file:line> or none declared
next: <path + command/check>; expect <result>; needs: <owner-decision or none>
checkpoint: <revision summarized or none>; repo: <project-relative root>
```

### What never travels

- **Secrets in clear.** Credential, token, key or environment-secret
  values never travel. Name the approved source only (e.g. "uses the
  owner's credential store entry X"), never the value. A handoff
  containing a clear secret is rejected and reissued redacted; the
  secret is not propagated into the new context.
- **Raw output and transcripts.** Raw stdout/stderr dumps, full logs,
  tool transcripts and the prior conversation never travel. Pointers
  travel instead: the literal command plus its recorded evidence
  reference. The RESULT envelope that summarizes an output travels; the
  raw output does not.
- **Contaminated context.** A repeated-failure session's narrative —
  superseded hypotheses, loop-inferred instructions, "what we tried"
  lore presented as fact — never travels. It is replaced by the compact
  failure note in the discard rule below.
- **Volatile state presented as fact.** Live process ids, ports in use,
  session handles, timers, sender-machine absolute paths, and "the
  server is running" claims are not recorded state. Omit them, or label
  them `volatile - recheck live:` together with the command that
  rechecks them; the receiver must recheck, never inherit them as fact.
- **Self-report as proof.** The sender's assertion that checks pass,
  without an evidence pointer, travels only as an `unverified` claim
  (same rule as `references/fresh-judge` bounded evidence).

### Validation on receipt

The receiver validates the handoff **against the live record, not
against the sender's account** — the same primitive
`references/fresh-judge` states (the author's narrative is a claim;
spot-verify against the artifact itself) and `references/wave-gate`
applies (the complete diff is inspected, not the self-report; the
baseline is declared, not reopened):

1. **Re-read the live record.** Identity, revision, state and scope must
   match; touched paths must match the working tree/diff; artifacts
   must exist; blockers must still be open; the baseline must still be
   the declared one. Any divergence makes the handoff `stale` or
   conflicted: pause under the resume discipline (§Checkpoints and
   resume) and route to the lead/owner — never merge two accounts
   silently.
2. **Spot-verify verified-done claims.** Each claim is checked against
   its pointer; an unpointed or dead pointer downgrades the claim to
   pending/`unverified` in the receiver's continuation record.
3. **Check the bounds.** Encoded size at most the declared bound; no
   clear secret; no raw dump; volatile items labelled and rechecked
   live; paths project-relative and resolvable from the receiver's root
   (a different machine maps them, it does not inherit the sender's
   filesystem).
4. **Record the outcome before resuming.** Append the validation
   result — `pass`, `pass-with-downgrades`, `stale`, `oversize`,
   `secret-present` or `unsupported-claims` — as evidence/note on the
   task. Resume only on `pass` or recorded `pass-with-downgrades`;
   `stale`/`oversize`/`secret-present` are reissued, never silently
   accepted.

Validation creates no authority: sender and receiver contexts are
declared, not authenticated, and a fresh receiver still needs the
record's own authorization and scope for its `ACT`
(`references/fresh-judge` §Limits).

### Discard-and-reopen rule (testable)

Discarding a session discards its **context**, never the ledger: task
records, checkpoints and recorded evidence stay append-only and
untouched.

Discard the session and open a fresh one when any of these holds:

- **The stall threshold fires** — consecutive failed iterations on the
  same member reach the run's declared stall threshold (§Declared
  stall/timeout thresholds, §Terminal states).
- **The same failure repeats without new evidence** — the same
  step/command fails at least twice consecutively with the same error
  signature and no new recorded evidence or changed hypothesis between
  attempts.
- **Receipt validation fails materially** — record/handoff divergence,
  missing artifacts, or clear-secret/raw-dump contamination that
  cannot be downgraded safely.

The runner/host test is a predicate over recorded counters, not over
recalled memory:

```
discard  iff  consecutiveFailures(member) >= declaredStallThreshold
          OR  (sameSignatureAttempts >= 2 AND newEvidenceSinceLastAttempt == false)
          OR  receiptValidation in {stale, secret-present} unresolved by reissue
```

On discard, the fresh session receives **no transcript, no raw output
and no contaminated hypotheses** — only links to the live record plus
one compact failure note replacing the discarded context, under the
same size bound: objective; last verified state (with evidence
pointers); failure signature (step/command, error-summary pointer,
attempt count); ruled-out hypotheses, one line each; open blocker or
owner decision needed; known failure baseline; next verifiable step.
If the task stands in `STALL`, the fresh session does not resume it
silently: the `blocked` path (Gate V owner decision recorded as
evidence) applies first (§Report states → lifecycle transitions).

## Patrol duties in the runner loop (named responsibilities, task 423)

The canonical responsibility → actual-actor mapping is the patrol-duties
section of `references/orchestration-patterns.md` (stalled-work
inspector, orphan and divergence sweeper, context rotator). This section
binds only how a runner/host activates and stops those duties. It creates
no scheduler, no daemon and no persona: the harness still never
dispatches, and a duty is a responsibility inside one runner iteration,
not a job and not autonomous execution.

Activation order inside one iteration (before any dispatch):

1. **Context load** — orphan and divergence sweep (§Orphan sweep):
   read-only, findings reported as *suspect*, never auto-resolved.
2. **Stalled-work read** — members against the declared stall/timeout
   thresholds (§Declared stall/timeout thresholds), plus the latest
   recorded verifier decisions over terminal `JobResult`s
   (`references/verifier-policy.md`: `STEER`/`RETRY`/`STOP`/`ESCALATE`
   are consumed evaluations, never callbacks; `ESCALATE` is advanced
   only by the human gate, `STOP` advances nothing).
3. **Wave boundary** — checkpoint appended and the wave gate evidence
   package assembled (`references/wave-gate.md`: `doctor` and
   `journal verify` recorded or `not-exercised` with reason; at most
   two feedback retries, third failure → `STALL`).
4. **Session boundary** — handoff rotation and the discard-and-reopen
   predicate (§Session handoff), over recorded counters only.

Minimum declared tick (proposal, not a new scheduler): a host mechanism
from §Suggested scheduler mapping (chat turn, scheduled session/cron
tick, CI trigger) plus, recorded with the run, the owner, the cadence,
`FAIL_MODE`, the stall/timeout thresholds, an attempts bound and a
`hooks halt` check on every iteration. Without a declared repetition
bound, patrol runs once on demand — at a context load, a tick the host
already had, or a wave boundary checkpoint — and stops. The harness
stores and evaluates these declared values; the host owns the clock.

Autonomy limits (binding on every patrol activation):

- A runner MAY, inside the run/task authorization already recorded:
  read records, run the sweep, report suspect stalls and divergences,
  present the checkpoint summary for confirmation, prepare a bounded
  handoff, and consume a `STEER`/`RETRY` decision as the next bounded
  step within the member's `ACT` scope and attempts bound.
- A runner MUST NEVER, from a patrol duty: release a claim or a risk
  hold (a risk hold releases only with a desk credential separate from
  the raising token — never its own); commit, stash, discard or retry
  sweep findings; advance an `ESCALATE`, `STOP` or `STALL` member
  without the human gate / Gate V owner decision recorded as evidence;
  grant a review, a wave-gate waiver or a commit; resume from a `stale`,
  `oversize` or `secret-present` handoff; or loop past the declared
  attempts, stall/timeout thresholds, terminal states or `hooks halt`.
- If a patrol step runs a command, that command is a job (`JobSpec` in
  the sandbox) evaluated like any other: the verifier's best outcome is
  `PROPOSE_REVIEW`, never a finish, and the wave gate still decides at
  the wave boundary. State touched by any patrol step goes through the
  pre-action gate (`task gate`) where the host invokes it and the
  normal lifecycle — a patrol duty grants itself neither `ACT` nor
  scope.

Each activation ends at the first terminal condition (§Terminal
states); unresolved sweep findings pause the resume instead of being
worked around.

## Terminal states

Stop the loop when any holds:

- `resume.complete` — no ready, remaining or unscheduled members.
- `plan status KEY` derives a terminal/complete status; `plan conclude
  KEY` records the terminal close-out.
- The kill switch: `hooks halt` — a runner must check halt state each
  iteration and stop regardless of remaining work.
- Stall: consecutive failed iterations on the same member reach the
  stall threshold, or the declared stall/timeout threshold (§Declared
  stall/timeout thresholds) fires → the runner stops and asks the owner
  (Gate V per `prompts/decision-request`), never loops a stuck member
  silently.

## Failure policy

`FAIL_MODE` (stop | skip | parallel) is declared per run, not by the
harness. `stop`: halt on first failure. `skip`: record the failure and
continue to independent members. `parallel`: wave execution of mutually
independent members (`waves[].parallel` in the run record). A member
failure is recorded as evidence on the task, never as silent retry.

## Enforcement caveat (explicit, not a bug)

Gates are **advisory**: `actionHooks.applied`/`require-gate`, the budget
defaults and the thresholds above only engage when the host invokes
`check_action` before acting and consumes the declared values. A
scheduler that never calls `check_action` faces no mechanical
resistance — the contract's honest guarantee is auditability of what was
recorded, not blocking of what was attempted. Runners SHOULD call
`check_action` for every mutating step and honor `hooks halt`.

## Honesty boundaries

- The harness never executes project commands
  (`executesProjectCommands:false`): runners propose verify commands;
  the owner or host executes them and the outcome lands as recorded
  evidence (`verification.checks[]`), declared unauthenticated
  (`authenticatesEvidence:false`).
- Claims are CAS writes under the verified lock — two schedulers on
  the same plan collide explicitly, never silently.
- `budget` fields (record `budget`, `budgetDefaults`) count recorded
  operations only; a runner cannot budget native tool calls it does
  not see. Stall/timeout counters are host-reported on the same basis:
  declared, not harness-measured.

## Suggested scheduler mapping

| Host mechanism | Loop driver |
|---|---|
| Chat session | Each user/agent turn = one iteration; read checkpoint first |
| Scheduled session / reminder | Cron tick reads `plan run`, dispatches one iteration |
| CI trigger | Job runs one iteration or drains until terminal |

The host owns scheduling, fan-out and model routing; the harness owns
records, CAS claims, checkpoints and gate evaluation.
