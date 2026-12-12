# Task Story

> **Use:** A human-readable intent artifact that accompanies ONE delegated
> task. Build an instance from this template when a brief delegates work
> in story format (`task-brief`); link the live record below and re-check
> that record before acting on anything here. Delete placeholders you do
> not adopt.
> **Authority:** The live V3 task record and its lifecycle transitions
> (`PLAN` → `ACT` → `VERIFY` → `EVALUATE` → `REVIEW` → `ACCEPT` → `CLOSE`)
> are the sole authority for state, revision, scope, contract,
> verification and review. This story carries no state, revision or
> verdict of its own and is not a second task-record format: do not
> create, advance or close work from the story alone. On any conflict
> the record prevails — correct or discard the story.
> **Provenance:** Only the story *structure* (context, verifiable
> acceptance criteria, tasks, development notes) is inspired by
> BMAD-METHOD, whose licence is unverified in this repo; no upstream
> text is reproduced and all wording here is original. BMAD
> personas/agents are explicitly not adopted — they would duplicate
> the catalog roster.
> **Language:** Canonical template text stays English, like
> `templates/task-contract.md`; fill the instance in the project
> `locale`.

## Story

- **Outcome (one line):** <observable change a reader will see>
- **Linked record:** <task id / slug — read live state and revision
  there, not here>
- **Requested by / source:** <owner request, backlog key, or finding id>

## Context

Why this work exists now, stated from settled inputs only. Pass frozen
facts and pointers instead of asking the reader to recompute them.

- Problem / why now: <what is missing, broken, or newly possible>
- Settled findings: <facts already verified, with `file:line`, record,
  or evidence pointers>
- Given constraints: <exact interfaces, exclusions, budgets, or runtime
  facts the work must respect; an open product or permission decision
  does not belong here — it blocks dispatch and goes to the lead>

## Acceptance criteria

Numbered, each one verifiable: an observable condition plus the exact
check that proves it and the expected result. A vague adjective alone
("works well", "improved") is not a criterion.

1. <condition> — proved by `<exact command or manual check>` expecting
   <result>.
2. <condition> — proved by `<check>` expecting <result>.

## Scope and exclusions

- In scope: <paths or surfaces the work may touch>
- Out of scope: <what this story explicitly does not change>

## Tasks

A snapshot of the atomic steps, useful for reading order only. The
live `steps[]` in the record carries the authoritative status.

### Step 1: <name>

- Files: `<path>`
- Action: <single action>
- Verify: <exact mechanical check>
- Status at writing: pending | done | skipped (snapshot — see record)

## Dev Notes

Development notes accumulated while working: what the code actually
showed, decisions taken under the record's contract, pitfalls found,
and debt created (with its register id and paying reference). Keep
raw command output out; point to the recorded evidence instead.

- <finding, with pointer>
- Technical debt: none | <id + paying reference>

## Mapping to the live V3 record

Field-to-field mapping for every section above. V3 has no dedicated
acceptance-criteria or exclusions field — do not invent one; use the
fields listed.

| Story section | Live V3 field(s) | Rule |
|---|---|---|
| Outcome (one line) | `title` | The story paraphrases it; the record title prevails |
| Linked record | `id`, `slug` | Reference only; read `state` and `revision` live |
| Context / original request | `contract`, `methodology.request`, `source` | Narration may expand, never override, the recorded request |
| Settled findings | `analysis` (`analysis.blastRadius`, `analysis.impact`) | Findings recorded in the record prevail over this summary |
| Acceptance criteria | `contract`; formal work only: `scenarioRefs` | Each criterion is a verifiable clause of the contract; evidence lands in `verification.checks[]` when run |
| Scope inclusions | `scope` | Mirror the recorded list; additions need a record change first |
| Exclusions | `contract`, `notes` | No dedicated field; state them where the record states them |
| Tasks | `steps[]` (`name`, `files`, `action`, `verify`, `status`) | Story status is a snapshot at writing time |
| Dev Notes | `notes`, `analysis` | Append-only findings; never secrets or raw output presented as fact |
| Checks and results, once run | `verification.checks[]` (`command`, `cwd`, `status`, `evidence`) | The story may quote an evidence pointer, never replace it |
| Review outcome | `review` | The story never records a verdict; review lives in the record |
