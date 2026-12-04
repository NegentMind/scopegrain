# ADR 0001: Journal mutations as write-ahead intents with fail-closed recovery

- Status: accepted
- Rationale: reconstructed
- Date: unknown (journal kernel introduced in `bea6efc`)

## Context

Harness-owned records are ordinary project files, but the operations that
create or update them are not naturally atomic: an operation can cover a
record and its ownership sidecar, span several files, crash between the
first and last write, or race another cooperative writer. A simple state
file cannot represent the difference between "the source was never
written", "the source was written but the operation marker was not", and
"the operation is known to be complete". Byte equality after the fact
cannot prove completion.

The implementation also has to tolerate stale locks, Windows filesystem
behavior and updates based on a caller's potentially stale view. Silent
adoption or automatic rollback would destroy evidence.

## Decision

Use a write-ahead intent journal for journaled harness-owned creates and
updates:

1. Validate workspace scope, document bounds and, for updates, the
   declared `previousHash`/`sourceRevision` CAS inputs.
2. Under the journal lock, reserve sequence numbers in `head.json`,
   persist content-addressed snapshots, the operation intent and its
   outbox index before mutating sources.
3. Apply the source mutations. Only a complete apply may create the
   operation's `commit.json` marker; afterwards the active head pointer is
   cleared.
4. An active or unconfirmed operation blocks later journal writes until an
   operator explicitly recovers the known operation.
5. Recovery requires the expected intent digest. `finalize-committed`
   requires an existing commit marker; `abandon-prepared` records that the
   result is unconfirmed. Recovery never invents a marker, adopts foreign
   bytes, deletes partial output or restores a prior image automatically.
6. Update pre-images are retained as content-addressed audit evidence,
   not as an automatic rollback mechanism.

## Consequences

- A crash leaves an explicit, auditable `prepared` state instead of a
  silent possibly-corrupt success.
- Writers fail closed while recovery is pending. Availability is traded
  for integrity: the operator must inspect and decide.
- The journal is not a serializable transaction across the filesystem and
  the lock remains cooperative. Writers outside Scopegrain can still
  interleave; owned readers detect the resulting drift rather than
  preventing it.
- Storage cost is higher because intents, commits, snapshots and archived
  operations are retained. Compaction archives terminal operations but
  does not delete provenance.

## Evidence

- `bea6efc` — `feat: add scoped create-only journal kernel`; introduced
  the kernel. Its commit message does not record the rationale.
- `450a283` — `feat(journal): add explicit recovery with preserved
  evidence`; also does not record a detailed rationale.
- `c53ed5c` — the CAS update seam re-checks `previousHash` before the
  lock, under it before sequence reservation and again before rename; its
  message explicitly describes a missing-intent crash window that
  previously wedged the journal.
- `73dc45c` — verified lock recovery, full-archive compaction and the
  `pendingOperations` head counter.
- `docs/en/journal-recovery.md` — current operator contract: byte equality
  is not completion proof, recovery never auto-restores, and corrupt
  histories fail closed.
- `src/core/journal/index.mjs` — `persistIntent`, `finalizeOperation`,
  `writableJournal`, `lockedCreation` and `lockedUpdate` implement the
  ordering and fail-closed states.

The "why" above is reconstructed from those implementation facts and later
commit messages; no contemporaneous ADR or design note for the original
kernel was found.
