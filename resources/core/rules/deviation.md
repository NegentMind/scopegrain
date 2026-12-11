# Deviation Handling — Rules

> **Scope:** what an implementer or delegate does when observed reality
> diverges from the task contract, brief or plan during ACT: the four
> authorized deviation options, their bounds, and the mandatory log.
> **Not here:** question mechanics and consent binding
> (`human-decisions.md`), gate question formats
> (`prompts/decision-request.md`), the delegate RESULT envelope
> (`prompts/task-brief.md`) and continuation record
> (`prompts/session-recitation.md`), evidence standards
> (`evidence.md`).
> **Status:** Active

## Rules

### 1 — Fix inside scope, then log (deviation 1)

- **Must:** when a defect or divergence is found in the planned work
  itself, fix it when the fix stays entirely inside the authorized
  scope, files and contract — no new public surface, no scope
  expansion — verify it, and log the deviation.
- **Must not:** use a deviation 1 fix to quietly fix unrelated issues,
  refactor beyond the contract, or change behavior the contract did
  not authorize.
- **Why:** a bounded fix inside the reviewed scope completes the
  contract; the log keeps the divergence auditable instead of silent.

### 2 — Add the required record or artifact, then log (deviation 2)

- **Must:** when the contract or a governing rule requires an
  additional artifact to finish correctly — a regression test, a
  finding/debt record, a verification artifact — add exactly that
  artifact and log the deviation.
- **Must not:** interpret "add" as permission to add features, public
  symbols, dependencies or scope the contract did not authorize.
- **Why:** required evidence and records are part of done; invented
  scope is not.

### 3 — Unblock with the minimal bounded action, then log (deviation 3)

- **Must:** when a collateral blocker that is not the planned work
  itself prevents proceeding or verifying — for example a stale
  fixture or a derived file that must be regenerated — take the
  minimal, bounded, reversible unblocking action, verify, and log
  the deviation.
- **Must not:** let an unblock action expand the blast radius, fix
  unrelated problems "while here", or perform irreversible effects.
  If the unblock is not clearly minimal and bounded, it is not a
  deviation 3.
- **Why:** a small declared unblock keeps the task moving without
  converting a blocker into unreviewed scope.

### 4 — Stop and ask: the default under doubt (deviation 4)

- **Must:** stop the affected work and escalate the decision when the
  divergence touches product intent, authority, scope, paths, costs,
  permissions, irreversible effects, or whenever it is unclear
  whether deviation 1, 2 or 3 validly applies. When in doubt, the
  answer is deviation 4.
- **Must not:** assume GO, choose an interface or interpretation
  silently, or treat a skipped/unanswered question as approval
  (`→ see human-decisions.md` rules 2–3).
- **Why:** consent detached from its reviewed inputs authorizes a
  different action than the one that was reviewed.

## Logging and escalation

- **Must:** record every deviation 1–3 with: the option number, the
  observed divergence, the action taken, the files/artifacts touched,
  the verification run, and the scope impact. The entry lands in the
  task continuation record per `prompts/session-recitation.md` and is
  named in the delegate RESULT envelope (`prompts/task-brief.md`);
  when it changes direction, also record it as a
  decision/journal entry with the reason, per
  `prompts/decision-request.md` principle 2. Existing journal
  patterns to follow are the harness task-runtime events named in
  resources — `commands/compare-options.md`
  (`compare-options.completed`), `commands/investigate.md`
  (`investigate.completed`), and `prompts/research-brief.md`
  (`<command>.completed`) — applied through the harness runtime, not
  invented locally. If no journal operation is available, the
  continuation/RESULT entry is the mandatory minimum log; a silent
  deviation is never acceptable.
- **Must:** escalate deviation 4 through the lead: a delegate without
  a question interface returns it blocked in its RESULT (per
  `prompts/decision-request.md`, "Who asks") and the lead asks the
  owner — sub-roles never ask directly (`agents/lead.md` §1). Stop
  only the affected item; preserve valid partial results.
- **Must not:** treat deviation handling as authority to invoke
  another persona or role (delegation depth stays ≤ 1), to expand the
  task scope, or to mark the work verified without the run evidence
  (`→ see evidence.md` rules 2–3).
- **Why:** the log is what converts an autonomous adjustment into
  reviewable provenance; without it, deviations 1–3 are silent scope
  changes and deviation 4 never reaches the owner.
