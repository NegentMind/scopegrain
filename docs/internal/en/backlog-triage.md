<!-- translated-from: docs/internal/backlog-triage.md @ 2026-12-20 -->
# Backlog triage

## How work enters
`intake.mode` (in `.scopegrain/config.json`) decides what happens with each owner request: `off` (not recorded), `capture` (capture only), `suggest` (suggests) or `auto` (records a task or plan by size). A PLAN record does not authorize implementation: it is bookkeeping.

## The three-condition rule (adopted 2026-12-16)
A new PLAN must have:
1. **an owner**,
2. **a decision or a date**,
3. **a falsifiable acceptance criterion**.

Without all three it is born with a terminal disposition (ABANDON) or is not created. It applies to new records; existing ones are triaged with the same criterion without rewriting their history.

## Triage buckets
- **Now**: executable today (owner, decision and criterion satisfied).
- **Blocked**: waiting on a decision, a plan, an external (credential, host, person) or a previous task. Marked `deferred` with the reason.
- **Terminal**: duplicate, superseded, or lacking owner/decision/criterion. Link it (`duplicateOf`/`supersedes` when applicable), set the disposition (`discarded`/`cancelled`) and transition to ABANDON.

Dispositions: `deferred`, `icebox`, `future`, `discarded`, `cancelled` (`active` clears them). Deferring is reversible; ABANDON is terminal and keeps the record with its reason.

## Repeatable procedure
1. Radiography: `scopegrain task list --project .` and a count by state; the context packet already summarizes lists and blockers.
2. Group by topic/plan and by dependency state (a task with all deps closed is a "now" candidate).
3. Apply the three-condition rule to each and assign a bucket.
4. Apply dispositions (`scopegrain task disposition … --apply`) and, for terminal ones, ABANDON with its reason.
5. Document the batch (a report under `.scopegrain/research/` or a note in the triage task) with the effect: how many remain per bucket.
6. Repeat when intake grows or a big decision changes.

## Backlog-creation freeze (2026-12-16)
Creation stays frozen until total PLAN drops below 25 (owner decision: measured on the total). An explicit owner request can still create work; it is declared as an exception.

## Real example
The 2026-12-16/17 triage: 42 `deferred` dispositions (ECC replication paused, hosts frozen, runner, pilots, VantaDB), 4 duplicates linked and abandoned, 16 decisions closed through their lifecycle, and a per-bucket disposition proposal. Record: `.scopegrain/decisions/2026-12-16-audit-consolidated-decisions.md` and `.scopegrain/research/audit-2026-12-16/08-dispositions-proposal.md`.

## Limits
- Deferring does not reduce the total PLAN count; only ABANDON or CLOSE do.
- Plan mirrors may list already-abandoned members: check the plan before assuming a member is alive.
- The `triage-work` skill and `resources/core/references/backlog-format.md` complete the backlog format detail.
