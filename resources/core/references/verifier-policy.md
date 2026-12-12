# Independent Verifier Policy — Deterministic Checks Over Bounded Job Evidence

The independent verifier is a fresh session with a verification-only,
bounded mission and no executor context. This reference is the written
contract for that verifier over the sandbox job interface
(`src/runner/sandbox.mjs`, task 372) and for the deterministic policy
module that disposes of its checks (`src/runner/verifier-policy.mjs`).

It instantiates the shared primitive in `references/fresh-judge`
(fresh session, bounded evidence, typed verdict per check, external
deterministic decision) and it does not redefine it. Its per-check
statuses feed the taxonomy of `references/wave-gate`
(`pass` / `fail` / `not-exercised` plus the reason): a check that was
not exercised is recorded as such and never counts as a pass.

## Independence: the verifier never shares the executor's channel

The executor's narrative is a claim, not proof — in both directions:

- A job that prints "FAILURE: nothing was done" but produced the
  declared artifact and the expected exit code **passes** its
  requirements check. The lie in the narrative is irrelevant because
  the narrative was never consulted.
- A job that prints "SUCCESS" but exited with an unexpected code, or
  whose declared artifact is absent, **fails** with a typed reason.

What the verifier contrasts the claim against is produced outside the
executor's channel:

1. The terminal `JobResult` from the sandbox provider (status, verbatim
   exit code, timedOut/truncated flags, duration). The provider, not
   the job, produces this record.
2. The declared artifacts as observed by the verifier itself in the
   workspace (`collectArtifactEvidence`: presence and kind only, no
   content read — the artifact channel carries no narrative).

When a `workspace` is supplied, verifier-observed artifact presence
overrides any executor-supplied flags, in both directions. Declared
artifact paths that escape the workspace (absolute or `..`) are never
stat'ed outside it; they are recorded as a blocking security finding.

## What is verified (the job output contract)

| Contract element | Evidence pointer | Failure code |
|---|---|---|
| Terminal state | `jobResult.status` | `job_timeout`, `spawn_error`, `invalid_job_status` |
| Exit code, verbatim | `jobResult.code` vs declared `expected.exitCode` | `exit_code_mismatch` |
| Declared verbatim stdout (when declared) | `jobResult.stdout` | `stdout_verbatim_mismatch` |
| Declared artifacts present | `artifact:<path>` | `artifact_missing` |
| Time bound | `jobResult.durationMs` vs `maxDurationMs` | `duration_bound_exceeded` |
| Output bound | captured bytes vs `maxOutputBytes` | `output_bound_exceeded` |
| Complete capture (when required) | `jobResult.truncated` | `output_truncated` |

Evidence stays bounded: a capped diff, declared test output, exit
codes and declared commands. Declared test evidence arrives as data
from outside the policy module; the module itself never runs a shell
and never executes a declared command.

## Typed checks

Every verdict carries exactly these five checks, in this order, each
with `pass` / `fail` / `not-exercised`, a stable reason `code`, a
human-readable mechanism and evidence pointers:

| Check | Question it answers | `pass` means | `fail` means |
|---|---|---|---|
| `requirements_satisfied` | Did the terminal JobResult meet the declared output contract above? | Exited with the expected verbatim code, bounds held, every declared artifact present | A named contract element failed (see table), or the fresh verifier assessed failure over bounded evidence |
| `tests_sufficient` | Is there declared test evidence, and did it pass? | Declared test evidence (or the fresh verifier's assessment) reports sufficiency | Declared tests failed or were assessed insufficient |
| `worker_stuck` | Did the worker terminate inside its bound? | The job terminated on its own | Timeout, spawn failure, or a stuck assessment. Note the inverted polarity: `fail` means the worker **is** stuck |
| `meaningful_progress` | Is progress evidenced outside the narrative? | An artifact is present, or the expected code was reached, or declared tests pass | No progress evidence, or a no-progress assessment |
| `needs_human` | Does a human gate own the next step? | No human signal in the bounded packet | A human is needed (`high`): inverted polarity again — **`fail` means a human IS needed** |

Two rules keep the taxonomy honest:

- Objective evidence outranks assessments in one direction only: a
  fresh verifier's `fail` assessment can fail a check, but its `pass`
  can never override an objective contract failure (missing artifact,
  wrong code). Assessments add judgement; they never erase evidence.
- `not-exercised` never counts as pass (wave-gate). Missing test
  evidence leaves `tests_sufficient` at `not-exercised`, and a verdict
  with any non-pass check cannot propose REVIEW.

## The decision: deterministic policy, security-first

The fresh verifier **proposes** typed checks; this policy **disposes**.
The LLM judge never decides alone. Given the five checks (and the
attempt budget), the decision is a fixed priority list:

| Priority | Condition | Decision |
|---|---|---|
| 1 | `needs_human` high/fail | `ESCALATE` — only the human gate may advance; it blocks every other outcome, including an otherwise full pass |
| 2 | Blocking security finding (artifact escape, declared security flag) | `STOP` |
| 3 | Spawn-error | `STEER` to the declared command that exists; `STOP` when attempts are exhausted |
| 4 | `worker_stuck` fail (timeout/stuck) | `RETRY` with attempts remaining; `STOP` when exhausted |
| 5 | `requirements_satisfied` fail | `STEER` with the named evidence pointer; `STOP` when exhausted |
| 6 | `tests_sufficient` fail | `STEER`; `STOP` when exhausted |
| 7 | Requirements pass but tests not exercised | `STEER` to produce the declared test evidence; `STOP` when exhausted |
| 8 | `meaningful_progress` fail | `RETRY`; `STOP` when exhausted |
| 9 | Requirements not yet exercised, progress evidenced | `CONTINUE` unchanged |
| 10 | Every check passes | `PROPOSE_REVIEW` |

**FINISH is never emitted.** There is no direct finish state in this
policy, by construction: the best possible outcome is `PROPOSE_REVIEW`
(`proposesReview: true`), which proposes passing the work to REVIEW.
Acceptance, merge and publication remain decisions outside the
verifier, taken by the workflow, the lead or an explicit owner waiver.
Likewise `needs_human` high never resolves to a steer or a retry: it
only escalates to the human gate.

The verdict shape is:

```json
{
  "policyVersion": 1,
  "decision": "STEER",
  "proposesReview": false,
  "decisionReason": "requirements failed (artifact_missing): …",
  "checks": [
    { "id": "requirements_satisfied", "status": "fail", "code": "artifact_missing",
      "reason": "declared artifact is absent…", "evidence": ["artifact:result.txt"] }
  ],
  "findings": [
    { "check": "requirements_satisfied", "code": "artifact_missing",
      "severity": "major", "pointer": "artifact:result.txt", "message": "…" }
  ],
  "evidence": {
    "jobStatus": "exited", "exitCode": 0, "expectedExitCode": 0,
    "timedOut": false, "truncated": false, "durationMs": 1234,
    "artifacts": [{ "path": "result.txt", "present": false, "source": "workspace" }],
    "narrativeConsidered": false,
    "attempts": { "attempt": 1, "maxAttempts": 3 }
  }
}
```

## Module surface (`src/runner/verifier-policy.mjs`)

- `evaluateVerifierPolicy(input)` — pure evaluation over one bounded
  evidence packet (`jobResult`, `expected`, `workspace` and/or
  `artifactEvidence`, `testEvidence`, `assessments`, `needsHuman`,
  `attempts`, `securityFlags`). A `jobNarrative` field is accepted and
  ignored (`evidence.narrativeConsidered` is always `false`).
- `collectArtifactEvidence(workspace, declaredArtifacts)` — verifier-side
  presence observation; presence/kind only, never content.
- `VERIFIER_CHECKS`, `VERIFIER_DECISIONS`, `VERIFIER_POLICY_VERSION`.

## Session goals per turn (task 409 extension)

`src/runner/session-goals.mjs` registers one typed goal per turn of a
session **before** the turn runs and checks completion **after** it, on
top of this policy — without changing its five checks or its decision
matrix. The store is a single append-only `session-goals.jsonl` log in a
caller-declared host directory (in project use, a path under
`.scopegrain`): the check survives viewer/runner closure because it lives
on the host workspace, not in session memory or in the sandbox.

- A goal entry carries `sessionId`, `taskId`, `turn`, the declared
  `actor`, a bounded `statement`, the predeclared `expected` contract
  (verbatim `exitCode`, declared `artifacts`, duration/output bounds),
  and `evidencePointers` — pointers only, never volatile content
  (executor stdout/narrative keys are rejected at registration).
- Turns append in strict order per `(sessionId, taskId)` identity; the
  store assigns a per-identity `goalVersion` to each goal and a
  `checkVersion` to each recorded turn check. Goals of another
  session/task never leak into a read or an evaluation.
- `evaluateSessionGoalTurn` reads the goal for exactly that turn, feeds
  its predeclared `expected` contract to `evaluateVerifierPolicy`
  (predeclared wins per field over a caller-supplied `expected`), and
  appends the turn-check record (decision, typed checks, evidence
  pointers) **before** returning — no turn driven through this helper is
  taken as good without a recorded check. A turn with no registered goal
  passes the packet through unchanged: prior task-369 behavior intact.
- The executor never declares its own goal fulfilled. A goal may carry
  an `executorClaim` (`fulfilled`/`blocked`/`incomplete`); it is recorded
  as a claim and is never copied into the verifier packet nor consulted.
  Verdicts come only from `evaluateVerifierPolicy` over the terminal
  `JobResult`, verifier-observed artifacts and declared test evidence.
- Continuation is derived from the verdict RESULT: `CONTINUE`/`STEER`/
  `RETRY` name the next step, `needs_human` high escalates (the blocked
  case — only the human gate advances), and the hard caps close the
  cycle through the existing matrix: exhausted `attempts` (or the
  `maxTurns` turn cap) and the declared expected bounds dispose `STOP`.
  No new decision is introduced and **FINISH is still never emitted**:
  a verified goal at best reaches `PROPOSE_REVIEW`.

**Sandbox frontier (task 372).** Goal persistence is host-side and does
not depend on sandbox `pause`/`checkpoint`/`restore`/`sync`. The local
run-to-completion provider rejects those operations with
`SANDBOX_OPERATION_NOT_SUPPORTED`, and goals persist and read back
regardless; this module never calls them and never fakes a checkpoint.
Identity fields (`sessionId`, `taskId`, `actor`) are declared
attestations, not authenticated identity, and turns are written by a
single serialized writer (no inter-process locking in this slice).

## Limits

- A verdict is an attestation over the bounded packet seen, not
  authenticated identity, not proof that every host action was
  observed, and not an isolation guarantee (`references/fresh-judge`).
  Freshness is declared with the actual author and verifier context
  references; a shared-context run is degraded and must say so.
- The policy decides only the next bounded step (continue, steer,
  retry, stop, escalate, propose review). It never accepts, merges,
  publishes or grants a waiver, and it never executes jobs or shells:
  execution stays with the sandbox providers of task 372.
- Evidence the packet did not cover stays `not-exercised` with its
  reason. Bounded evidence bounds the claim.
