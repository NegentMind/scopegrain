<!-- translated-from: docs/review-and-reports.md @ 2026-12-20 -->
# Independent review and reproducible reports

## The review

Every task that reaches ACCEPT carries a **different-context review**: a workflow rule (`freshContextsMustDiffer`), not a courtesy. The review is recorded as evidence on the ACCEPT transition:

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "the task's stored author",
  "reviewerContext": "who reviewed and from where",
  "verdict": "approve" } }
```

- `authorContext` must match the stored author exactly; `reviewerContext` must differ.
- `mode: fresh` is the norm; `waived` requires explicit owner, reference and reason and is recorded.
- The verdict belongs to the reviewer: the implementer never self-approves.

`scopegrain doctor` includes an independence check (`review-independence`): it detects unregistered or legacy reviews, not whether the judgement was truly separate. Reviews predating the policy show as "legacy grandfathered".

Request template: `resources/core/prompts/review-request.md`. A real full review example: `.scopegrain/reviews/review-full-20261201-200029.md`.

## The reports

A report is a dated snapshot of state, stored under the `reports` path (`.scopegrain/reports/` by default):

```powershell
scopegrain report save --project . --apply
scopegrain report list --project . --tail 3
```

`report save` writes `<timestamp>-status.json` with the doctor state (status and ok/warnings/failures summary). `report list --tail N` lists the folder's `.json` files in reverse name order: since the folder co-hosts other UUID-named artifacts (e.g. `f4-transition-verify.json`), filter `*-status.json` to see only the status reports.

- They are local state (`.scopegrain/` is git-ignored): they do not travel with a clone.
- They are evidence of a concrete run, **not a gate**: a report blocks nothing.
- Research and audit reports live separately in `.scopegrain/research/` with their own convention (`docs/research.md`).
- A task's result report is linked from its verification evidence (`verify run` and the transition), not pasted into the record by hand.

## Common templates

- Review request: `resources/core/prompts/review-request.md`.
- Session recitation: `resources/core/prompts/session-recitation.md`.
- Session handoff: `resources/core/skills/session-handoff/SKILL.md`.
- Pilot reports: `docs/pilots/result-report-template.md`.

## Limits

- The independence check cannot prove the reviewer is another person or model: it records declared context, not authenticated identity.
- Reports keep what doctor measured on that machine at that moment; they are not portable certification.
