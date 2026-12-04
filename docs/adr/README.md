# Architecture Decision Records

This directory records why load-bearing Scopegrain decisions exist. It is
not a design archive for every feature and not a substitute for the
current contracts in `docs/`, `policy/` and the code.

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

## Index

| ADR | Decision | Rationale |
|---|---|---|
| [0001](0001-journal-write-ahead-intent.md) | Journal mutations as write-ahead intents with fail-closed recovery | reconstructed |
| [0002](0002-preview-first-apply-writes.md) | Preview-first mutation with explicit `--apply` | mixed |
| [0003](0003-core-dependency-boundary.md) | Dependency-free core with optional MCP dependencies isolated | reconstructed |
| [0004](0004-edit-class-only-gate.md) | Native gates limited to edit-class tools; no shell mediation | mixed |
| [0005](0005-generated-surface-documentation.md) | Generate public-surface documentation and check it in CI | documented |
| [0006](0006-opt-in-checkpoint-signing.md) | Ed25519 journal checkpoint signing is opt-in | mixed |
| [0007](0007-atomic-writes-platform-retry.md) | Atomic create-only writes with bounded Windows rename retries | documented |
