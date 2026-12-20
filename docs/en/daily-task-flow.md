<!-- translated-from: docs/daily-task-flow.md @ 2026-12-20 -->
# Daily task walkthrough

> Exercised end to end on 2026-12-20 over a disposable project:
> `PLAN → ACT → VERIFY → EVALUATE → REVIEW → ACCEPT → CLOSE` (6 transitions
> applied, final revision 6). The existing suites cover the cycle edges; this
> document fixes the canonical path.

## Prepare the project (once)

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain workspace init --project . --apply
scopegrain doctor --project .
```

`workspace init` writes the workspace enrollment descriptor (ids and areas).
It is **optional for the lightweight flow**; savepoints and journal operations
are separate commands that do require that enrollment.

## Create the task

```powershell
scopegrain task create --project . --input task.json --apply
```

`task.json` carries title, contract, `authorContext`, scope and the
`methodology` assessment. Under organic-sdd, any supplied assessment requires
a **non-empty `evidence`** (`INVALID_METHODOLOGY` otherwise). `preferredRoute`
is optional: when omitted it normalizes to `auto`. `--input` paths resolve
against the working directory, not against `--project`.

## Walk the cycle

```powershell
scopegrain task transition --project . <id> ACT --revision 0 --apply
scopegrain task transition --project . <id> VERIFY --revision 1 --evidence evidence.json --apply
scopegrain task transition --project . <id> EVALUATE --revision 2 --apply
scopegrain task transition --project . <id> REVIEW --revision 3 --apply
scopegrain task transition --project . <id> ACCEPT --revision 4 --evidence review.json --apply
scopegrain task transition --project . <id> CLOSE --revision 5 --apply
```

- `--revision` is the task's current revision (`task show`): a failed
  transition does **not** advance it.
- When ACT cannot be applied the response is `METHODOLOGY_BLOCKED` and the
  reason travels in its `issues`/message: `UNCERTAINTY_UNRESOLVED` (re-assess
  with `scopegrain task reassess --project . <id> --input methodology.json --revision <n> --apply`,
  light records without formal bindings only) or `PLAN_DEPENDENCY_OPEN` (the
  task belongs to a plan with open members: check `plan next` or `plan status`).

## The `--evidence` format

The flag is always `--evidence`, including at ACCEPT. There is no separate
review flag (`INVALID_ARGS`), and the file must **wrap the content by key**:

```json
{ "verification": { "checks": [ { "command": "node --test", "cwd": ".", "status": "pass", "evidence": "…" } ] } }
```

```json
{ "review": { "schemaVersion": 1, "mode": "fresh", "reviewer": "…",
  "authorContext": "…", "reviewerContext": "…", "verdict": "approve" } }
```

A bare `{"checks": …}` fails with `INVALID_EVIDENCE: evidence file may only
contain verification/review`. `review.authorContext` must match the task's
stored author.

## Usability findings registered (f1-tasks, 2026-12-20)

1. **Wrapped evidence and no review flag** (this document covers it and the
   CLI reference links here). Fixed.
2. The methodology requires non-empty `evidence` at task creation: the error
   is clear, but the fast path does not anticipate it. Registered as an
   improvement candidate.
3. A relative `--input` resolves against the cwd, not against `--project`.
   Registered.
4. After a failed transition the revision does not change: re-read it.
   Registered.
5. Task-family help: with `--help` next to task the global help is printed
   instead of the subcommand family; without `--help` the family is listed.
   A discovery gap, not a blocker. Registered.
