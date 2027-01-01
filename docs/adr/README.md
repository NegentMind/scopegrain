# Architecture Decision Records

This directory records why load-bearing Scopegrain decisions exist. It is
not a design archive for every feature and not a substitute for the
current contracts in `docs/`, `policy/` and the code.

Language exception (declared, task 402): this directory is Spanish-only
by design. There is intentionally no `docs/en/adr/` mirror; the canonical
record stays here and `docs/internal/en/adr.md` points to it. Translating the
ADRs later is a separate, explicit decision — not silent drift.

## Format

ADRs are deliberately lightweight:

```markdown
# ADR NNNN: Title

- Status: accepted | superseded | deprecated
- Rationale: documented | reconstructed | mixed
- Date: YYYY-MM-DD (or "unknown"; do not invent one)

## Context

The forces, constraints and failure modes that made the decision necessary.

## Decision

The decision and its exact scope. State non-goals and exceptions explicitly.

## Consequences

Positive and negative consequences, including operational debt.

## Evidence

Commit hashes, documents and code anchors. Distinguish direct evidence from
inference.
```

Rules:

- Write only what can be grounded in commits, documentation or current
  code. If the original rationale is unrecoverable, say so; do not invent
  history.
- `rationale: documented` means the why is explicit in a commit message or
  contemporaneous document. `rationale: reconstructed` means the decision
  is real but the why is inferred from implementation and later evidence.
- Keep ADRs concise. Link to detailed design documents instead of copying
  them.
- Update or supersede an ADR when the decision changes; do not rewrite it
  silently to match new behavior.
- Supersede, do not silently replace: an ADR becomes `superseded` only
  when a newer ADR replaces its decision. The superseding change must, in
  the same change: (1) create the successor ADR with its own
  Status/Rationale/Date header and a link back to the ADR it supersedes;
  (2) set the old ADR's `Status` to `superseded` and add a header line
  `- Superseded by: [ADR NNNN](NNNN-<slug>.md)` linking to the successor,
  without rewriting its Context or Decision as if the new behavior had
  always been the decision; and (3) update the index row below in the
  same change — `Status` becomes `superseded` and the row links the
  successor (for example, appended to its Decision cell as
  `(superseded by [NNNN](NNNN-<slug>.md))`). An ADR that is merely no
  longer recommended, without a successor decision, is `deprecated`, not
  `superseded`.
- Keep this index in the same change as any ADR status change: adding,
  superseding or deprecating an ADR updates its row here, so the index
  reflects the real state without opening any ADR.

## Index

Rows are ordered by ADR number ascending. `Status`, `Date` and
`Rationale` are copied verbatim from the header lines immediately under
the title of each ADR — the status block its format above requires; the
current ADRs use no YAML frontmatter. The `Date` cell reproduces the
ADR's declared value exactly, including `unknown` and any commit
annotation on that line: do not normalise it, drop the annotation, or
invent a more precise date in the index. If an ADR declares no `Status`
or `Date` line, its cell here reads `(sin declarar)` until the ADR
itself declares one — never infer either value in the index from code,
commits or behavior. `accepted` means currently in force; `superseded`
and `deprecated` rows are no longer current decisions. Every ADR listed
below currently declares `accepted`, except 0004 (superseded).

| ADR | Decision | Status | Date | Rationale |
|---|---|---|---|---|
| [0001](0001-journal-write-ahead-intent.md) | Journal mutations as write-ahead intents with fail-closed recovery | accepted | unknown (journal kernel introduced in `bea6efc`) | reconstructed |
| [0002](0002-preview-first-apply-writes.md) | Preview-first mutation with explicit `--apply` | accepted | unknown (present since early consent-based onboarding) | mixed |
| [0003](0003-core-dependency-boundary.md) | Dependency-free core with optional MCP dependencies isolated | accepted | unknown | reconstructed |
| [0004](0004-edit-class-only-gate.md) | Native gates limited to edit-class tools; no shell mediation (superseded by [0008](0008-edit-exec-gate-coverage.md)) | superseded | 2026-11 (first native gate channel in `67a7c17`; enforcement work in `c504d87`) | mixed |
| [0005](0005-generated-surface-documentation.md) | Generate public-surface documentation and check it in CI | accepted | 2026-12-02 (`f6315b1`) | documented |
| [0006](0006-opt-in-checkpoint-signing.md) | Ed25519 journal checkpoint signing is opt-in | accepted | 2026-11 (`ac9bfbb`) | mixed |
| [0007](0007-atomic-writes-platform-retry.md) | Atomic create-only writes with bounded Windows rename retries | accepted | 2026-11 (`0d42158`), hardened in 2026-12 (`3967e38`) | documented |
| [0008](0008-edit-exec-gate-coverage.md) | Los gates nativos cubren clases edit+exec delegando en `task gate` (tiers de soporte de hosts actualizados por [0013](0013-opencode-only-host-scope.md)) | accepted | 2026-12-15 (owner decision 605; correction 605-R1/R2/R3; task 606) | documented |
| [0009](0009-crit-adapter-experimental.md) | Crit adapter como módulo experimental sin consumidor de producción | accepted | 2026-12-31 (ola owner, tarea 79c53287) | documented |
| [0010](0010-product-simplifications.md) | Simplificaciones de producto: áreas opcionales, vista repo experimental oculta, informes unificados y política solo máquina | accepted | 2026-12-31 (owner decisions on task 681a1b26, deep review 2026-12-29) | documented |
| [0011](0011-local-first-and-evidence-export.md) | Posicionamiento local-first de operador único y export opt-in de evidencia | accepted | 2026-12-31 (owner decision on task 404a8fa9, deep review 2026-12-29) | documented |
| [0012](0012-residual-root-viewer-toolchain-skew.md) | Skew residual de toolchain raíz/viewer con política de auditoría y alineación pendiente de red | accepted | 2026-12-31 (task 4bdbe022) | documented |
| [0013](0013-opencode-only-host-scope.md) | Alcance de hosts: OpenCode V2 unico host soportado; `generic` opcional minimal; 15 hosts legado experimental sin soporte | accepted | 2026-12-31 (owner decision 2026-12-29, task e464a8d0) | documented |
| [0014](0014-deprecation-policy-and-feature-freeze.md) | Politica de deprecacion y congelacion de superficie pre-1.0: ventana de al menos una minor, excepciones y criterios de salida a 1.0 | accepted | 2026-12-31 (decisión owner sobre tarea 53259281) | documented |
