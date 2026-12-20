<!-- translated-from: docs/daily-task-flow.md @ 2026-12-20 -->
# Daily task walkthrough

> Verified end-to-end on 2026-12-20 over a disposable project: `PLAN → ACT → VERIFY → EVALUATE → REVIEW → ACCEPT → CLOSE` (revision 6).

## Prepare the project (once)

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain workspace init --project . --apply   # owned records, savepoints and journal
scopegrain doctor --project .
```

## Create the task

```powershell
scopegrain task create --project . --input task.json --apply
```

`task.json` carries title, contract, `authorContext`, scope and the `methodology` assessment. Under organic-sdd the light assessment requires a **non-empty `evidence`** (`INVALID_METHODOLOGY` otherwise) and a `preferredRoute` (`auto` is enough). `--input` paths resolve against the working directory: use absolute paths or run from the project root.

## Walk the cycle

```powershell
scopegrain task transition --project . <id> ACT --revision 0 --apply
scopegrain task transition --project . <id> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <id> EVALUATE --revision 2 --apply
scopegrain task transition --project . <id> REVIEW --revision 3 --apply
scopegrain task transition --project . <id> ACCEPT --revision 4 --evidence review.json --apply
scopegrain task transition --project . <id> CLOSE --revision 5 --apply
```

- `--revision` is the task's current revision (`task show`): a failed transition does **not** advance it.
- If ACT answers `UNCERTAINTY_UNRESOLVED`, re-assess the methodology: `scopegrain task reassess --input <methodology.json> --apply`.
- If ACT answers `PLAN_DEPENDENCY_OPEN`, the task belongs to a plan with open members: check `plan next` or the reason in `plan status`.

## The `--evidence` format (real friction)

The flag is always `--evidence`, even at ACCEPT, and the file must wrap the content **by key**:

```json
{ "verification": { "checks": [ { "command": "node --test", "cwd": ".", "status": "pass", "evidence": "…" } ] } }
```

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "…", "reviewerContext": "…", "verdict": "approve" } }
```

A bare `{"checks": …}` fails with `INVALID_EVIDENCE: evidence file may only contain verification/review`. There is no `--review` flag (`INVALID_ARGS`). `review.authorContext` must match the task's stored author.

## Usability findings registered (f1-tasks, 2026-12-20)

1. **`--evidence` has no `--review` companion and requires the wrapper** (this document covers it; it still needs a link from the CLI reference).
2. The light methodology requires non-empty `evidence` at creation: the error is clear, but the fast path does not anticipate it.
3. A relative `--input` resolves against the cwd, not `--project`: it confuses with `INPUT_OUTSIDE_PROJECT`/not found.
4. After a failed transition the revision does not change: re-read it (`task show`) instead of assuming an increment.

All four are documented here; 1 is linked from `docs/cli-reference.md` and 2-4 are candidates for better error messages.
