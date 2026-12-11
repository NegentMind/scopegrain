# Architecture Decision Records

This directory records why load-bearing Scopegrain decisions exist. It is
not a design archive for every feature and not a substitute for the
current contracts in `docs/`, `policy/` and the code.

Language exception (declared, task 402): this directory is Spanish-only
by design. There is intentionally no `docs/en/adr/` mirror; the canonical
record stays here and `docs/en/adr.md` points to it. Translating the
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

## Index

| ADR | Decision | Status | Date | Rationale |
|---|---|---|---|---|
| [0001](0001-journal-write-ahead-intent.md) | Journal mutations as write-ahead intents with fail-closed recovery | accepted | unknown (journal kernel introduced in `bea6efc`) | reconstructed |
| [0002](0002-preview-first-apply-writes.md) | Preview-first mutation with explicit `--apply` | accepted | unknown (present since early consent-based onboarding) | mixed |
| [0003](0003-core-dependency-boundary.md) | Dependency-free core with optional MCP dependencies isolated | accepted | unknown | reconstructed |
| [0004](0004-edit-class-only-gate.md) | Native gates limited to edit-class tools; no shell mediation | accepted | 2026-11 (first native gate channel in `67a7c17`; enforcement work in `c504d87`) | mixed |
| [0005](0005-generated-surface-documentation.md) | Generate public-surface documentation and check it in CI | accepted | 2026-12-02 (`f6315b1`) | documented |
| [0006](0006-opt-in-checkpoint-signing.md) | Ed25519 journal checkpoint signing is opt-in | accepted | 2026-11 (`ac9bfbb`) | mixed |
| [0007](0007-atomic-writes-platform-retry.md) | Atomic create-only writes with bounded Windows rename retries | accepted | 2026-11 (`0d42158`), hardened in 2026-12 (`3967e38`) | documented |
