# Rules Format

Canonical contract for rule resources (`kind: "rule"`): markdown files
with optional bounded frontmatter, a status lifecycle, scope activation
and advisory verification references. Parsed by
`src/core/rule-meta.mjs`; enforced nowhere — metadata is data for hosts
and packet assembly, never executable policy.

## File shape

```
---
status: active
category: code-style
activation.globs: src/**/*.ts, tests/**
enforcement.verificationRef: vca1b2c3d4e5f6
---

# Rule title

> **Status:** Active

Free markdown body. The human-readable header is optional and only
acts as a status fallback (see Lifecycle).
```

- Frontmatter is OPTIONAL. A file without a `---` fence parses to
  defaults (`status: active`, `enforcement.level: advisory`).
- Grammar is deliberately flat: `key: value` lines only, dotted keys
  address nested fields. This is NOT YAML — no nested blocks, no
  anchors, no arrays; lists are comma-separated values on one line.
- A UTF-8 BOM before the fence is stripped, never silently downgrades
  the file to defaults.
- Only the head of the file is read (first 8192 characters — UTF-16
  code units, not bytes). The fence must close inside it or the file
  fails closed with `RULE_META_MALFORMED`. Blank lines and `#` comment
  lines inside the block are ignored; surrounding quotes on values are
  stripped.

## Closed key set

Unknown keys are rejected — the format evolves by extending the parser,
never by silent passthrough.

| Key | Type | Values / bounds |
|---|---|---|
| `category` | scalar | `code-style`, `architecture`, `testing`, `git-workflow`, `communication`, `security`, `other` |
| `status` | scalar | `active`, `proposed`, `archived` |
| `origin.source` | scalar | `canonical`, `local`, `user-manual`, `imported`, `auto-learned` |
| `origin.evidenceRefs` | list | ids, max 120 chars each |
| `activation.globs` | list | glob patterns (grammar below) |
| `activation.stacks` | list | stack slugs `[a-z0-9][a-z0-9+#.-]{0,39}`, lowercased |
| `activation.languages` | list | same slug grammar |
| `enforcement.level` | scalar | `advisory` (default), `strict` |
| `enforcement.verificationRef` | scalar | id slug `[a-z0-9][a-z0-9-]{0,63}`, lowercased |
| `examples.good` | scalar | free text, 500-char cap |
| `examples.bad` | scalar | free text, 500-char cap |

Scalars cap at 300 chars; lists cap at 32 comma-separated items of at
most 160 chars each (evidence refs cap per-item at 120 instead).
Empty values and duplicate keys fail closed.

## Lifecycle

`status` has three values:

- `proposed` — candidate, never enters workflow packets. Produced by
  `rule import`, `rule propose`, or an approved `rule`-category capture
  proposal (which writes a draft via the same gate).
- `active` — participates in packet assembly, subject to activation.
- `archived` — excluded; preserved for history. Re-activation requires
  a deliberate status change, not silence.

When a file has no frontmatter `status`, the human-authored header
`> **Status:** X` is the fallback, longest-prefix matched:
`Active → active`; `Proposed`, `In review`, `Draft → proposed`;
`Archived`, `Deprecated → archived`. A frontmatter key always wins.
Unrecognized header values keep the default (`active`).

Local overlay files (`rules/local/*.md`) are unpinned project-private
rules that merge over the canonical catalog — same format, same
lifecycle, `origin.source` resolves to `local` unless declared.

## Activation

`activation` scopes when a rule applies. Absent or empty means
transversal — the rule applies to every task.

- `activation.globs` — matched against `task.scope` paths during
  `buildWorkflowPacket`. No match moves the rule to
  `packet.rulesFiltered` with a reason — declared, never silently
  dropped. An empty or absent task scope fails closed: glob-scoped
  rules never fire on unknown file scope.
- `activation.stacks` / `activation.languages` — declared context hints
  for hosts; packet filtering today keys on `globs` only.

Glob grammar is intentionally small and dependency-free: `*` any chars
within a segment, `?` one char, `**` zero or more full segments.
Case-insensitive. No character classes, no negation. A `**` inside a
segment (e.g. `a**/x`) is conservative in lint overlap analysis.

## Enforcement and verification

`enforcement.level` is advisory metadata for the host (`advisory` |
`strict`) — the harness itself never enforces or executes anything from
a rule file.

`enforcement.verificationRef` names a command BY ID from the
`verification.commands` contract (`state/verify-commands.json`):
projected into packets as `verifyRef` next to each resolved rule
(declared and extension-contributed alike). It is a reference, never
an inline command — rule bodies and frontmatter carry no executable
text, and resolving the ref is a lookup, not a run.

## Provenance

`origin.source` records where a rule came from:

- `canonical` — shipped with the resource snapshot (pinned).
- `local` — project overlay (`rules/local/`).
- `user-manual` — hand-authored by the project owner.
- `imported` — produced by `rule import` from an existing instruction
  file (`AGENTS.md`, `.cursorrules`, …), one-way, as `proposed` drafts.
- `auto-learned` — reserved provenance for machine-learned drafts. It
  is author-declared today: nothing stamps it automatically — drafts
  produced by the memory-rules proposal producer land under
  `rules/local/` and parse `origin.source: local` unless the author
  declares otherwise. Still gated by human review before `active`.

`origin.evidenceRefs` may point at the journal operations, lessons or
import source sections that motivated the rule.

## Continuous learning

Learnings recorded in the worklog `learnings` ledger (closed shape owned by
`src/core/worklog.mjs`, cycle owned by `src/core/capture-proposals.mjs`) are
the evidence trail behind machine-assisted rule drafts. The ledger is
append-only and latest-entry-per-id; every record is a declaration, never an
authenticated identity or proof that an actor approved anything.

The learning state is authoritative; the rule header is its projection:

| Learning state | Rule `status` | Header fallback |
|---|---|---|
| `draft` | `proposed` | `> **Status:** Draft` |
| `in-review` | `proposed` | `> **Status:** In review` |
| `active` | `active` | `> **Status:** Active` |
| `deprecated` | `archived` | `> **Status:** Deprecated` |
| `expired` | `archived` | `> **Status:** Archived` |

- **Promotion evidence.** An `active` learning records `approval` (the gate
  level that accepted it) and its `evidence` refs; `origin.evidenceRefs` may
  cite the learningId. The owner decision (task 609, recorded 2026-12-15)
  selects level (a), `proposals-only`: promotion requires the LATEST
  decision for the proposal to be an `approve` whose `proposalHash` matches
  the `proposal-hash:` evidence recorded in the learning at creation — an
  earlier approve superseded by a later reject never authorizes. The
  effective gate level is read from the persisted `learning-gate` record
  (latest entry wins); absent a record the fail-closed `proposals-only`
  level applies, whatever level a caller requests.
- **Review.** The `review` action moves `draft` to `in-review`; it is not a
  prerequisite for promotion — promotion from `draft` or `in-review` is the
  only path to `active` (review is an explicit checkpoint, not a gate).
- **Expiration.** `expiresAt` bounds a non-active learning. Past it the
  record can only be rejected or expired, never promoted; recurrence
  re-proposes the statement as a fresh cycle. An active learning does not
  expire silently — it is reverted deliberately.
- **Rollback.** An `active` learning is reverted by appending a NEW lineage
  whose `rollbackOf` names it: the reverted id derives as `deprecated`, the
  rule returns to `archived`, and history is never rewritten.

The automation level (proposals only, low-risk auto-activation with audit,
or full auto-activation) is an owner decision recorded in the persisted
`learning-gate` record; levels beyond `proposals-only` are never assumed
from a caller request. The owner decision recorded (task 609) is
`proposals-only`. Nothing here executes: a learning record
carries no commands, and the harness never activates a rule by itself.

## Non-goals

- No inline commands, no `auto_fix`, no execution hooks. Verification
  is always by reference (`verificationRef`); anything executable lives
  in `verification.commands`, never in a rule file.
- No silent activation: `proposed` rules stay dormant until a human
  `rule approve` records the decision.
- No full YAML: the parser accepts the closed flat grammar only.
