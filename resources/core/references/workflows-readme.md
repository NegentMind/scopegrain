# ECC native workflows (pilot) - declarative replica

Source: ECC `workflows/README.md` at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), task 580 of
the `ecc-integration` chain. This is documentation, not a program: nothing
here runs, and the ECC workflow script it describes is never imported or
executed.

## What ECC's native workflows are

Scripts in ECC's `workflows/` directory are Claude Code **Workflow** tool
scripts - deterministic, multi-agent orchestration that runs in the
background and fans out to subagents.

ECC labels it a **pilot**: its orchestration (`orch-*`, `multi-*`, GAN/Santa
loops) is hand-rolled on top of the Task/Agent tool, and these scripts port
the autonomous, fan-out-heavy segments to the native engine for
barrier-free pipelining, automatic concurrency capping, structured-output
validation and resumability.

## `orch-review.workflow.js`

A native port of **orch-pipeline Phase 5 (Review)**.

The gated outer loop (Gate 1 after Plan, Gate 2 before Commit) stays in the
main conversation: native workflows run autonomously in the background and
cannot pause for interactive approval. The script owns only the segment
between the gates:

1. **Review** - one reviewer agent per dimension, in parallel:
   - `ecc:code-reviewer` (correctness and quality) - always;
   - the matching `ecc:<language>-reviewer` - when `args.language` maps to
     one;
   - `ecc:security-reviewer` - only when the orch-pipeline security trigger
     matches the diff or paths.
2. **Dedup** - independent reviewers routinely flag the same line, so
   findings are merged across dimensions keyed on the normalized
   `evidence` snippet (titles and line numbers drift per reviewer; the
   offending code does not). Each surviving finding records which
   `dimensions` reported it and keeps the strictest severity.
3. **Verify** - every unique `CRITICAL`/`HIGH` finding goes to an
   independent adversarial verifier that defaults to *not refuting* on
   uncertainty. `MEDIUM`/`LOW` pass through as advisory.

The Review-Verify barrier is deliberate: deduplicating before verification
stops the verifier running N times on the same bug (ECC reports 11 raw
findings collapsing to 4 unique in local testing, roughly halving verifier
cost).

### Invocation contract (ECC)

The main loop computes the diff, then calls the Workflow tool with
`scriptPath: "workflows/orch-review.workflow.js"` and `args`:

| Arg | Type | Rule |
|---|---|---|
| `diff` | string | Required; non-empty unified diff text |
| `language` | string | Optional; selects a language reviewer |
| `changedFiles` | string[] | Optional; feeds the security trigger |

Invalid input throws (the gate fails closed): a missing or empty `diff`,
malformed JSON args, a non-array `changedFiles` or non-string entries are
rejected rather than silently approving an unreviewed payload.

### Returns (ECC)

| Field | Meaning |
|---|---|
| `verdict` | `APPROVE` or `CHANGES_REQUESTED` (the latter if any blocker or a dimension failed) |
| `incomplete` | true when one or more review dimensions failed to run |
| `failedDimensions` | `{ dimension, error }` with a bounded error label, never raw subagent text |
| `blocking` | Confirmed CRITICAL/HIGH plus unverifiable and uncertain ones - must clear before Gate 2 |
| `advisory` | MEDIUM/LOW plus adversarially-refuted findings |
| `stats` | `{ dimensions, failed, raw, unique, confirmed, unverified, uncertain, refuted }` |

The main loop presents `blocking` at Gate 2; the human still approves the
commit. The gate fails closed at every stage: a dead reviewer records its
dimension in `failedDimensions` (the verdict is never a clean `APPROVE`),
and a dead or null verifier keeps the blocker in `blocking` tagged "could
not be verified" rather than demoting it to advisory.

## Scopegrain mapping (this replica)

| ECC element | Scopegrain resource |
|---|---|
| `workflows/README.md` | this reference (`workflows-readme`) |
| `workflows/orch-review.workflow.js` | command `orch-review` - the semantics as a declarative command packet; the JS is classified non-convertible and never imported |
| reviewer agents (`ecc:code-reviewer`, `ecc:<language>-reviewer`, `ecc:security-reviewer`) | `agent/reviewer` briefed per dimension with `prompts/review-request`; no per-language Scopegrain agent is invented |
| adversarial verifier | a fresh-context verifier briefed with the finding and the diff only |
| Gate 2 | the human gate; `blocking`/`advisory` split per `references/review-gate-contract` |
| `stats` | counters in the RESULT block per `prompts/session-recitation` |

## Not adopted here

ECC lists follow-ups in the same README (i18n mirrors of `/orch-review`,
wiring it into the orch-pipeline Review phase, installer/manifest wiring,
porting the Research sweep and Plan judge-panel segments). None of them is
part of this replica; they would need their own records.
