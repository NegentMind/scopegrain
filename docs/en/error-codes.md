<!-- translated-from: docs/error-codes.md @ 2026-12-08 -->
# Error codes and exit codes

> Status: **default proposal**, pending owner approval. The *currently
> implemented* contract is at the end. The `code` (for example
> `JOURNAL_MALFORMED`) is the fine, stable contract; the exit code is the
> coarse class consumed by scripts.

## Today (actual behavior)

- `0` success.
- `2` usage error: **only** `INVALID_ARGS` (`src/cli.mjs`).
- `1` any other failure.
- `task gate` (the gate channel for host hooks) adds on its success path:
  `0` allow, `2` deny, `3` require-gate, `1` error (fail-closed). This
  contract belongs to the gate and does not take part in the table below.

## Proposal: exit-code classes

A code belongs to a class; the class fixes the exit code. Codes are
namespaced by domain (`JOURNAL_`, `VANTADB_`, `VERIFY_`, `CATALOG_`,
`PLAN_`, `TASK_`, `APPROVAL_`, `WORKSPACE_`, `MIGRATION_`, ...).

| Exit | Class | Representative examples |
|---|---|---|
| 0 | success | — |
| 1 | internal or unknown failure | `INTERNAL`, `READ_FAILED`, `WRITE_FAILED`, `VIEW_WORKER_EXIT` |
| 2 | usage / invalid input | `INVALID_ARGS`, `INVALID_*`, `MALFORMED_JSON`, `CONFIG_*`, `*_INVALID_INPUT` |
| 3 | denied by policy or gate | `METHODOLOGY_BLOCKED`, `METHODOLOGY_REQUIRED`, `SESSION_ACTION_DENIED`, `SCOPE_DENIED`, `WRITE_DISABLED`, `APPROVAL_*`, `OWNER_DECISION_REQUIRED`, `DISPOSITION_BLOCKS` |
| 4 | not found | `*_NOT_FOUND`, `NOT_FOUND`, `ARTIFACT_DOC_NOT_FOUND` |
| 5 | conflict or stale state | `CONFLICT`, `*_CONFLICT`, `REVISION_MISMATCH`, `*_STALE`, `*_MISMATCH`, `TASK_CONFLICT`, `WORKSPACE_CONFLICT` |
| 6 | integrity / malformed | `*_MALFORMED`, `HASH_MISMATCH`, `*_INTEGRITY_*`, `RESOURCE_INTEGRITY_MISMATCH` |
| 7 | environment / external | `VANTADB_*`, `VERIFY_EXEC_*`, `EADDRINUSE` |

## Rules

- A new code must be assigned to a class; the default is `1` (unknown),
  never `0`.
- Changing an existing code's exit code is a breaking change: it requires a
  `CHANGELOG.md` note and a version bump.
- `task gate` keeps its own `0/2/3` contract and does not take part in this
  table.
- The authoritative source of codes is the code (`err('CODE', ...)`), not
  this table: if they diverge, the code wins and this table is corrected.

## Status

Only `2` and `1` are implemented today. The class table above is a proposal
to review before fixing it as a public contract.
