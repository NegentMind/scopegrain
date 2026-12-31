# ADR 0007: Atomic create-only writes with bounded Windows rename retries

- Status: accepted
- Rationale: documented
- Date: 2026-11 (`0d42158`), hardened in 2026-12 (`3967e38`)

## Context

Harness writes must be both crash-conscious and conservative toward user
bytes. A direct `writeFileSync` can truncate or corrupt a destination on
failure, while a rename that silently replaces an existing file violates
the create-only contract. Portable creation is constrained because
`RENAME_NOREPLACE` is not available across supported platforms.

Windows adds two operational realities documented by CI failures: scanners,
indexers or backup agents can transiently hold a destination open and make
rename fail with `EPERM`/`EBUSY`/`EACCES`; and CRLF checkout or generation
differences can produce false byte drift in text files.

## Decision

Use explicit filesystem protocols rather than ad-hoc writes:

- preflight every destination before writing anything;
- create files with exclusive `wx` semantics;
- stage content in an fsync'd temporary file and publish it atomically;
  bootstrap creation uses hard-link publication where available and falls
  back to direct exclusive creation on filesystems that cannot support it;
- for replacement updates, write the temporary file beside the destination,
  revalidate CAS inputs, then rename;
- route replacement renames through `renameSyncWithRetry`, with a short
  bounded retry only for transient `EPERM`/`EBUSY`/`EACCES`;
- remove only temporary files provably owned by the current operation;
- normalize line endings only in comparison/generation layers whose
  contract is textual; do not use normalization to hide real byte drift in
  integrity-sensitive records.

## Consequences

- A crash can leave an owned temporary file or an absent destination, but
  not a silently half-written destination presented as complete.
- Create-only semantics survive platforms without atomic no-replace rename.
- Windows transient-lock noise is absorbed without turning permanent
  permission errors into infinite loops.
- The design still has a declared TOCTOU window: another local process can
  alter a destination between validation and publication. The guarantee is
  conflict/drift detection at Scopegrain boundaries, not operating-system
  isolation.
- Contributors must use shared primitives. Duplicating write logic is a
  correctness and cross-platform risk, not a convenience refactor.

## Evidence

- `0d42158` — explicit rationale for bootstrap publication: stage exclusive
  temporary files and publish with `linkSync` because `RENAME_NOREPLACE` is
  not portable; fall back to `wx` on `EPERM`/`EXDEV`-class filesystems.
- `3967e38` — documents real CI failures: CRLF comparison false drift and
  transient Windows `EPERM` under load; afterwards every atomic rename in
  `src/` goes through `renameSyncWithRetry`.
- `src/core/bootstrap.mjs` — `preflightPlan`, `writePlanFile` and
  `applyPlan` implement create-only preflight, staging, publication and
  rollback ownership.
- `src/core/fsx.mjs` — `writeFileExclusive` fsyncs before close and
  `renameSyncWithRetry` retries only the transient error set with bounded
  backoff.
- `src/core/journal/index.mjs` — update staging revalidates CAS before
  rename and post-verifies resulting bytes.
- `docs/internal/architecture.md` — declares the residual TOCTOU limit instead of
  claiming exclusion against actors outside the cooperative lock.

The rationale is directly documented in the two cited commits and the
architecture limitations.
