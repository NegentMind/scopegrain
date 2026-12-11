# Review Gate Contract — Human Plan Review (Crit-style)

Archivable JSON evidence contract for a human review gate over a plan
artifact. A host adapter (plan viewer, annotator UI) may collect
comments interactively, but the evidence that gates the lifecycle is
this JSON shape, archived under the configured reports/decisions
state — never the host UI's session state. This file defines the
contract only; it imposes no host UI and executes nothing.

## Archive shape

```json
{
  "reviewSessionId": "review-<stable-id>",
  "round": 1,
  "planDigest": "<digest of the plan artifact this round reviewed>",
  "planRef": "<path or id of the plan artifact>",
  "approved": false,
  "waiver": null,
  "comments": [
    {
      "id": "c1",
      "scope": "line",
      "quote": "<exact anchored text>",
      "anchor": { "path": "plan.md", "start_line": 12, "end_line": 14 },
      "author": "<declared author label>",
      "body": "<comment body>",
      "replies": [
        { "id": "r1", "author": "<declared author label>", "body": "<reply>" }
      ],
      "resolved": false,
      "drifted": false
    }
  ]
}
```

Fields:

- `reviewSessionId` — stable id of the whole review session across
  rounds; `round` — integer ≥ 1, incremented per REVIEW round within
  the session. Comment `id`s are stable within the session and are
  never reused for a different `quote`.
- `planDigest` — digest of the plan artifact content the round binds
  to, recorded when the round opens. `planRef` names that artifact.
- `approved` — boolean human decision for the round; `approved: true`
  corresponds to the `approve` verdict vocabulary of
  `policy/workflow.json` acceptance (`approve | reject |
  changes-requested`).
- `waiver` — `null`, or the recorded owner waiver
  `{owner, reference, reason}` (the `waiverRequiredFields` of
  `policy/workflow.json`; see `rules/review.md` rule 3). A waiver
  records an owned risk; it is never self-granted by an agent.
- `comments[]` — one entry per comment:
  - `id` — stable comment id; agents reply **by id** (see Replies).
  - `scope` — `review` (whole plan), `file` (one artifact file), or
    `line` (an anchored span).
  - `quote` — the exact excerpt the comment anchors to; required for
    `line` scope, and for `file`/`review` scope when the comment
    targets specific text (otherwise the empty string).
  - `anchor` — locator object: `path` (artifact path, `null` for
    `review` scope), `start_line` and `end_line` (integers for `line`
    scope, `null` otherwise).
  - `author` — declared author label. Labels are attestations, not
    authenticated identity (`rules/evidence.md` rule 4).
  - `body` — the comment text.
  - `replies[]` — replies appended by id; each carries its own `id`,
    declared `author` and `body`.
  - `resolved` — boolean. **Only the human sets `resolved: true`.**
  - `drifted` — boolean computed at EVALUATE (see below).

## Lifecycle mapping

Transitions follow `policy/workflow.json`
(`EVALUATE → REVIEW → ACCEPT`, with `REVIEW → ACT` for rework).

- **REVIEW opens the round and blocks via the adapter.** Entering
  REVIEW freezes the round input: the adapter records
  `reviewSessionId`, the new `round` number and `planDigest` over the
  plan artifact as presented. While the round is open, the host
  adapter blocks progression past the gate (no ACCEPT, no merge-step)
  until the round closes; the archived JSON is the evidence the
  adapter and the harness check — UI state alone never gates.
- **The agent replies by id, without resolving.** For each comment the
  agent appends a `replies[]` entry addressed to that comment `id`
  (accepting, rebutting with evidence, or stating the planned fix).
  The agent must never set `resolved: true` — not even after
  implementing the fix. Resolution is the human's act alone; an
  agent-set `resolved` is invalid evidence, not a resolution.
- **EVALUATE re-ingests and re-validates.** Before any ACCEPT (and
  before a further REVIEW round), EVALUATE re-reads the archived
  JSON: it collects every comment with `resolved != true`, and for
  each one contrasts `anchor` + `quote` against the **current** plan
  artifact and re-verifies `planDigest`:
  - If the anchored text is no longer found at the anchor (moved,
    edited or deleted), the comment is `drifted: true` — drift
    means **revalidate**: the human re-anchors, supersedes or
    resolves it against the current plan (new round if the text
    changed materially). A drifted comment's prior state carries no
    approval forward.
  - If the recomputed digest differs from the round's `planDigest`,
    the round binds to the old content only; drift checks run for
    every comment and any prior `approved` does not transfer.
- **ACCEPT requires all of:** `approved: true` for the round, zero
  unresolved comments (`resolved != true`) — or a registered
  `waiver` covering them — zero drifted-and-unrevalidated comments,
  and the digest frozen: the current plan digest equals the digest
  recorded at approval. A waiver covers unresolved comments only; it
  does not waive digest mismatch or fabricate approval.
- **Any later edit invalidates the acceptance.** Editing the plan
  after ACCEPT changes its digest and voids the acceptance
  (`rules/review.md` rule 5: new work invalidates prior approval);
  the task returns via `ACCEPT → ACT`/`REVIEW → ACT` and needs a new
  round against the new digest. Never present a superseded approval
  as current.

## Host-side UX tools are not the contract

Plannotator / open-plan-annotator class tools remain **host-side UX
only** and are not adopted as the contract. Reason: a gate whose
evidence is worth anything must be archivable and re-verifiable
after the host session ends — stable comment ids, an explicit
anchor/quote per comment, human-only `resolved`, drift detection
against the current plan, and a digest binding approval to exact
content. A host annotator's native session/UI format does not by
itself guarantee that stable, re-checkable shape, so adopting it as
the contract would bind acceptance evidence to a tool's internal
state instead of to an archived artifact the harness can re-ingest
at EVALUATE. Such tools may render the plan and collect comments
interactively, but the adapter must export/translate them into the
JSON shape above — with `resolved` set only by the human — before
the round can gate anything.

## Boundaries

- This contract records declared labels and decisions; it
  authenticates nobody and proves no identity
  (`rules/human-decisions.md` rule 4, `rules/evidence.md` rule 4).
- It adds no execution: verification/review authority and the
  transition rules stay in `policy/workflow.json` and in
  `commands/review-change.md` / `prompts/review-request.md`, which
  cite this reference.
