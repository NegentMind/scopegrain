# ADR 0006: Ed25519 journal checkpoint signing is opt-in

- Status: accepted
- Rationale: mixed
- Date: 2026-11 (`ac9bfbb`)

## Context

The journal's hashes and chain make accidental corruption detectable, but
an operator may also want tamper evidence against truncation, rollback or
fabricated history. Ed25519 is available in `node:crypto`, so the design
can add signatures without a new runtime dependency.

The protection is limited. The private key lives on the same machine as
the journal; a compromised key can sign fabricated state, and a complete
rewrite of journal, checkpoints and key material is indistinguishable from
a new legitimate journal unless the public key or checkpoint digest was
distributed externally. The original external-anchoring story was not
complete when signing was introduced.

## Decision

Do not arm signing implicitly. The owner opts in by running
`journal checkpoint --apply`; that command generates the local keypair on
first use, requires a quiescent journal and emits the first checkpoint.
Without an armed key the journal operates normally but unsigned, and
verification reports that state explicitly (`signed:false`) rather than
silently treating it as valid or invalid.

Once the key exists, successful journal finalization auto-seals subsequent
committed heads into append-only `checkpoints.jsonl`. Each checkpoint
contains the head sequence/hash, accumulated `chainHead`, previous
checkpoint digest and an Ed25519 signature. External anchor export is a
separate explicit operation; unsigned journals refuse anchor export.

## Consequences

- No secret key material is created as a side effect of unrelated journal
  writes.
- Operators choose the point at which tamper evidence starts and are
  responsible for key custody, rotation and external distribution.
- Unsigned journals lack this tamper-evidence layer. That is a visible
  state, not a hidden failure mode.
- Auto-sealing after opt-in reduces the chance that normal writes drift
  ahead of the checkpoint chain, but a failed checkpoint emission is only
  a post-commit warning; it does not roll back the committed operation.
- The design remains tamper evidence, not authentication, HSM-backed key
  protection, replication or proof against an adversary with live OS-level
  control.

## Evidence

- `docs/internal/records-integrity-design.md` — status is implemented and opt-in;
  without an armed key the journal does not sign and verification reports
  `signed:false`. The threat section explicitly excludes key compromise,
  complete rewrite, deletion of all checkpoints without an external copy
  and live OS-level adversaries.
- `docs/en/journal-recovery.md` — `journal checkpoint` previews by default,
  requires `--apply`, generates the keypair only on first use, and then
  causes later finalization to auto-seal checkpoints.
- `ac9bfbb` — implements the `chainHead` fold, append-only checkpoints,
  Ed25519 keys under `<paths.state>/integrity`, opt-in auto-seal on commit
  and `journal verify`.
- `b8361e0` — wires the checkpoint/verify CLI surface.
- `0a3e41b` — adds explicit exportable external anchors and refuses export
  for unsigned journals.
- `src/core/integrity/checkpoints.mjs` and `src/core/journal/index.mjs` —
  checkpoint emission and post-commit integration.

The mechanism and opt-in state are documented. The specific inference that
opt-in avoids implicit secret creation and overclaiming security is
reconstructed from the threat limits; no document found states that sentence
as the original rationale.
