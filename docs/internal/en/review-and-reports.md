<!-- translated-from: docs/internal/review-and-reports.md @ 2027-01-01 -->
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

The canonical report path is **`outcome create` (report V2)**: a typed
`kind: report` artifact with `schemaVersion: 2`, digest-bound to the formal
task, spec, design, plan and verification; for a light task it is produced
only when a plan `closeContract.outcome: "required"` demands it, with the
spec/design/plan fields set to `null` (see `docs/internal/methodology.md`,
`docs/internal/workflows.md` and `schemas/outcome-data.schema.json`). The
other two formats stay available as **compatible deprecated aliases** (owner
decision 2026-12-31; ADR 0010) and declare `deprecation` in their JSON result
without changing behavior:

```powershell
# Canonical: report V2 bound to a formal task in REVIEW (or a light task under closeContract)
scopegrain outcome create --project . --input outcome.json --apply
# Legacy alias: doctor snapshot (status ok/warnings/failures)
scopegrain report save --project . --apply
scopegrain report list --project . --tail 3
# Legacy alias: free-form V1 report under reports/
scopegrain artifact add report --project . --input report.json --apply
```

`report save` writes `<timestamp>-status.json` with the doctor state;
`report list --tail N` lists the folder's `.json` files in reverse name order
(filter `*-status.json` to see only doctor snapshots). `artifact add report`
writes a free-form V1 artifact without a task binding.

- They are local state (`.scopegrain/` is git-ignored): they do not travel with a clone; sharing evidence is an [opt-in read-only export](../../en/evidence-export.md).
- They are evidence of a concrete run, **not a gate**: a report blocks nothing.
- Research and audit reports live separately in `.scopegrain/research/` with their own convention (`docs/research.md`).
- A task's result report is linked from its verification evidence (`verify run` and the transition), not pasted into the record by hand.

## Common templates

- Review request: `resources/core/prompts/review-request.md`.
- Session recitation: `resources/core/prompts/session-recitation.md`.
- Session handoff: `resources/core/skills/session-handoff/SKILL.md`.
- Pilot reports: `docs/internal/pilots/result-report-template.md`.

## Limits

- The independence check cannot prove the reviewer is another person or model: it records declared context, not authenticated identity.
- Reports keep what doctor measured on that machine at that moment; they are not portable certification.
