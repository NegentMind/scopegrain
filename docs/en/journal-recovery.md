<!-- translated-from: docs/journal-recovery.md @ 2026-12-29 -->
# Explicit journal recovery

> English translation. The canonical Spanish document is
> [`../journal-recovery.md`](../journal-recovery.md); the Spanish text prevails if they diverge.

Recovery operates on a known operation, in an already enrolled project
and workspace. Coordinate writer and worker inactivity first; the lock
is cooperative, not operating-system isolation or administrative
identity authentication.

List pending, unacknowledged events through a bounded window
(`--since-sequence` pages by journal sequence, `--limit` bounds the page):

```text
scopegrain journal list --project PATH [--config REL] [--since-sequence N] [--limit N]
```

Query the operation and its intent digest:

```text
scopegrain journal show OPERATION --project PATH [--config REL]
```

Prepare a JSON file with `action`, `expectedIntentDigest` and `reason`.
`action` is `finalize-committed` or `abandon-prepared`; the reason is
preserved verbatim. Options example (`expectedIntentDigest` is a
placeholder: replace it with the real digest reported by
`journal show`):

```json
{
  "action": "abandon-prepared",
  "expectedIntentDigest": "<intent-digest-returned-by-journal-show>",
  "reason": "operator decision after local review"
}
```

Choose the action after reviewing local evidence:

```text
scopegrain journal recover OPERATION --project PATH [--config REL] --input FILE
scopegrain journal recover OPERATION --project PATH [--config REL] --input FILE --apply
```

Without `--apply` the operation is a read-only preview. With `--apply`
permissions, intent, snapshots, head and index are rechecked before
persisting the decision. The receipt keeps the first date and first
reason; a change of decision or reason is a conflict.

`finalize-committed` requires a valid commit marker. Byte equality in
the source does not prove the operation finished and does not allow
creating a marker. `abandon-prepared` keeps an unconfirmed result:
absent, partial, matching or foreign files are not reverted, adopted,
deleted or modified. Review and resolve the sources separately.

## Update operations (CAS)

`update` operations follow the same `prepared`/`committed` cycle and are
recovered with the same actions, expected-attempt digest and immutable
receipt. An `update` event declares `previousHash` (hash of the expected
current bytes) and `sourceRevision` (expected current revision); the CAS
is checked before reserving sequences and again under the lock before
the temporary+rename atomic rename. A `previousHash` mismatch, an absent
source or a non-regular destination is a closed conflict
(`JOURNAL_SOURCE_CONFLICT`) with no reserved journal state; a failure in
the apply phase keeps the uncertain `unconfirmed`/`prepared` receipt just
like creations. If a failure happens while renaming a target after other
targets were already renamed (task `bb9345a6`, R-01), the already-renamed
targets are restored from their verified pre-image before the error is
propagated, so a source+sidecar pair is never left split; the restore is
cooperative: if the target no longer holds the applied bytes, foreign
bytes are not overwritten and the reconciliation failure is recorded. If
the restore itself cannot complete, `WRITE_FAILED` is reported and the
state fails closed. An uncatchable kill/crash between renames is resolved
from the pre-images under `snapshots/` as a reviewed manual restore.

Recovery is identical: `finalize-committed` requires the commit marker;
`abandon-prepared` keeps an unconfirmed result and never restores the
prior image: updated, partial or foreign bytes remain as they are. The
verified prior image is persisted as `snapshots/<previousHash>.blob`
only as evidence for a reviewed manual restore; recovery never restores
it automatically. Each event's snapshot (`snapshotRef`) is always the
post-image.

The CAS is cooperative under the journal lock: writers not going through
the journal can interleave in the window between the check and the
rename, without operating-system isolation. The declared
`sourceRevision` is provenance metadata: the kernel keeps no per-record
index and does not verify the number against historic operations; chain
coherence (resulting revision = expected + 1, `previousHash` equal to
the prior `sourceHash`) is a read-model check, not a write gate.

Incomplete or corrupt histories and invalid snapshots fail closed;
they are not rebuilt automatically.

## Stale lock recovery

Lock files carry a JSON payload `{t, pid, at}` holding the token, the
writer's pid and a timestamp. The recovery guarantee is:

- **Dead pid**: the lock is reclaimed on the next acquire. A process
  that no longer exists can never finish its section, so keeping its
  lock would block the journal forever.
- **Live pid**: the lock is never broken, regardless of age. A
  suspended writer is still a real writer; breaking its lock would
  admit a second writer into the same section.
- **No metadata** (legacy bare tokens, zero-byte sentinels): the lock
  is reclaimed only after `mtime` ages past a one-hour TTL.
- **Replacement race**: reclaim re-verifies `dev`/`ino` identity
  between inspect and unlink; a concurrent delete+recreate preserves
  the successor's lock.

The lock remains cooperative: it compares `dev`/`ino` and token before
releasing, but those checks are not an atomic OS unlink; external
coordination (never running two writers on the same state) remains the
operator's responsibility.

## Compaction with full archival

Terminal operations — `committed` with every event acknowledged, or
`abandoned` after recovery — are archived intact, never deleted:

```text
scopegrain journal compact --project PATH [--config REL]
```

The command moves `operations/<id>` to `archive/operations/<id>` under
the journal lock. Pending, active, `prepared` and unacknowledged
operations are kept, except no-projection-marked ones (below). Snapshots
are content-addressed and shared, so they stay in place; provenance is
preserved byte for byte and readers (`journal show`, acked listings)
resolve both locations. `head.json` maintains `pendingOperations`, the
counter session start reads instead of scanning the journal.

## Declarative retention and legal hold

Journal retention is declarative, closed and can only harden keeping
data, never loosen it. The `journalRetention` block in
`policy/operation-limits.json` admits only these keys:
`terminalOperationTtlDays` (null by default, or an integer >= 0:
terminal operations become eligible for compaction only once older
than that many days from their intent `createdAt`; null keeps the
historical immediate archival) and `snapshotTtlDays` / `worklogTtlDays`,
which admit only null. A non-null TTL for snapshots or worklogs, an
unknown key or an invalid TTL fails typed (`POLICY_MALFORMED`) in the
policy loader — in compaction, before anything mutates — never a lax
fallback. With no block configured the conservative defaults apply:
current behaviour, unchanged.

What no configuration deletes: journal operations archive intact into
`archive/operations/` (compaction never removes evidence) and snapshots
and worklogs are evidence retained forever through this path. The
purging bands (task 427) govern only derived telemetry in the plugin
database, never records. After archiving, `journal verify` still
verifies the full chain (9/9 in the regression fixture).

A legal hold is a consultable per-operation mark
(`legal-holds/<operationId>.json`, bound to the `intentDigest`, with
owner/reference/reason), created through the core API
`placeJournalLegalHold`. While it stands, compaction does not archive,
retire or deindex that operation: it appears in the result as `held`
and stays in place, index included. Neither a TTL, nor a policy change,
nor compaction itself lifts a hold: only the declared path,
`releaseJournalLegalHold` with the mark's digest
(`expectedHoldDigest`) plus owner/reference/reason, which leaves an
audit receipt under `legal-hold-releases/` before removing the mark. A
malformed hold record makes compaction fail closed
(`JOURNAL_MALFORMED`): it is never read as absence of a hold.

The operator surface over that core API is the `journal legal-hold place`,
`journal legal-hold list` and `journal legal-hold release` verbs, with
the core's typed validation unduplicated: `place` requires an existing
operation and raises `JOURNAL_LEGAL_HOLD_EXISTS` when a mark already
stands; `list` returns the standing marks with their `holdDigest`;
`release` requires `--expected-hold-digest` plus `--owner`,
`--reference` and `--reason`, and a wrong digest fails with
`JOURNAL_LEGAL_HOLD_CONFLICT` without lifting the mark. Like the other
mutating journal verbs, `place` and `release` preview without writing
until `--apply`; `list` is always read-only.

```text
scopegrain journal legal-hold place OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT [--apply]
scopegrain journal legal-hold list --project PATH [--config REL]
scopegrain journal legal-hold release OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT --expected-hold-digest HEX [--apply]
```

### Derived GC (task 290)

The records journal has no GC: nothing above deletes evidence. What
does accumulate without a written policy is derived local state, and
only that is what the derived GC may delete, under the closed
`derivedGc` block of `policy/operation-limits.json` (same loader that
validates `journalRetention`; an unknown key or an invalid TTL fails
typed `POLICY_MALFORMED` before anything is enumerated or deleted):

- `structureCacheTtlDays`: `<paths.state>/cache/{structure-index,
  structure-status,catalog-fingerprint}.json` — regenerable caches;
  deleting them only costs a re-derivation.
- `siemExportTtlDays`: export copies under
  `<paths.state>/integrity/siem-<from>-<to>-<digest16>.jsonl|.cef` —
  re-emittable from the intact journal at any time.
- `orphanTempTtlDays`: orphaned staging temps of the harness itself
  (journal `.head-*.tmp` / `.intent-*.tmp`, `*.upd-*.tmp`,
  `.scopegrain-tmp-*`, `<file>.tmp-<pid>`, `<file>.compacting`) as
  direct children of the journal base, `cache/` or `integrity/`.

Each key admits `null` (the default: class disabled, nothing is ever
deleted — the historical behaviour) or a non-negative integer: only
artifacts whose `mtime` is older than that age are eligible; a future
`mtime` (clock skew) is never eligible. The surface is core API:
`previewDerivedGc(bound, {now})` enumerates the candidate set without
mutating anything, and `gcDerivedArtifacts(bound, {now, apply})` is a
dry run by default; with `apply` it re-plans under the journal lock
and revalidates each file (regular file, same `mtime`/size) right
before unlinking, reporting in `failed` whatever changed after the
plan. Never enumerable by construction: `operations/`, `archive/`,
`snapshots/`, `outbox/`, `legal-holds/`, checkpoints, signing keys,
records, sessions or verify-runs; no directory is ever removed. An
`.intent-<operationId>-*.tmp` temp of an operation with a legal hold
present is always skipped: GC never touches anything belonging to a
held operation.

## Optional projection and local retirement

The only normal `ack` comes from the VantaDB projection. When the project
is not enrolled (no `vantadb.json` in the config dir), the journal does NOT
enqueue a projection: no `outbox/` index is written, writes do not consume
pending capacity and the operation carries a content-validated
`no-projection.json` marker. Those operations archive in normal compaction
as terminals. A present-but-invalid `vantadb.json` counts as enrolled
(it enqueues; doctor/sync surface the error). With enrollment but no
`sync`, the outbox never drains on its own and at `maxPendingOperations`
journaled writes fail with `JOURNAL_CAPACITY` — hence the explicit local
retirement:

```text
scopegrain journal compact --project PATH [--retire-pending --reason TEXT] [--apply]
```

`--retire-pending` (with a mandatory `--reason`) also archives `committed`
operations without every event acknowledged: before mutating it validates
each candidate's index, scope authorization and snapshots; they move
intact to `archive/operations/` (evidence is never deleted), their
`outbox/` index is removed, `head.json` is updated and batched receipts
land in `archive/retirements/` with `operationId`+`intentDigest`, the
reason and pending counts before/after. Their VantaDB projection is
deliberately dropped: a later `sync` will not see them. The active
operation and `prepared` ones are never retired; recovering a marked
operation rebuilds no index and applies no capacity gate. A pass
interrupted by a crash is reconciled by the next `--retire-pending`.
`doctor` reports the pending count, the oldest index age and warns at
full capacity (that signal is a non-blocking warning: it counts under
`summary.warnings`, never `summary.failures`, and its `fix` points at
draining or retiring via `journal compact --retire-pending`).

The preview without `--apply` (`journal compact` without `--apply`) is
selection only (`validation: 'selection-only'` in the plan): it counts
candidates with the same selection the apply pass uses, without phase-2
validation — per-candidate index digest, scope authorization and snapshot
integrity. A candidate with an absent snapshot or a denied scope can
figure as eligible in the preview; the apply pass revalidates it under
the lock before mutating and aborts typed (e.g.
`JOURNAL_SNAPSHOT_MISSING`, `SCOPE_DENIED`) without archiving, retiring,
deindexing or writing receipts. The preview count does not promise that
the apply pass will succeed.

An active reservation without an index is detected when listing
pending operations. If the active pointer is null, the bounded listing
cannot detect a missing historic index: an empty page does not prove
global synchronization. Explicit recovery of the known operation can
rebuild its index; a separate full audit is needed to detect unknown
absences.

## Signed checkpoints (Ed25519)

The journal can seal its state with Ed25519-signed checkpoints in
`checkpoints.jsonl` (append-only, inside the journal directory; keys
live under `<paths.state>/integrity/`, outside the journal tree). Each
checkpoint records `headSequence`, `headSha256`, the accumulated event
`chainHead` and the previous checkpoint digest, signed with the local
private key. `head.json` folds `chainHead` per event, so truncations,
rollbacks and fabricated events are detectable.

The key can rotate without invalidating history: the initial pair remains
the genesis generation, each rotated generation lives under
`integrity/keys/<keyId>.{key,pub}` and every transition is authorized by an
immutable signed record under `integrity/rotations/`. The first checkpoint
under a different key declares `supersedesKeyId`; `journal verify`
authenticates that rotation chain and uses the complete keyring rather than
only the active key. A manual key replacement without a signed rotation
breaks verification instead of silently continuing.
The CLI verb already exists on the surface: `journal rotate-key` (see the
[CLI reference](../cli-reference.md)). Rotation requires the current
active key to sign the transition; without it there is no valid rotation
(see the next subsection).

```text
scopegrain journal checkpoint --project PATH [--config REL] [--apply]
scopegrain journal verify --project PATH [--config REL] [--expect-digest HEX] [--skip-chain-scan] [--fail-on-error]
```

`journal checkpoint` generates the keypair on first use and requires a
quiescent journal (no active operation). Preview by default: without
`--apply` it returns `mode: 'dry-run'` with the pending-operation count
and touches neither the keypair nor the checkpoint; `--apply` emits it.
From then on, every `finalizeOperation` auto-seals a checkpoint. `journal verify` recomputes
the checkpoint chain, signatures, head sequence and — unless
`--skip-chain-scan` — the full `chainHead`; `--expect-digest` requires a
concrete digest of the last checkpoint (external anchoring) and
`--fail-on-error` propagates exit 1 when verification is not `ok`.
Verification is recomputable by third parties: the full design is in
[records-integrity-design](../internal/records-integrity-design.md).

### SIEM audit export (`journal export-siem`)

`journal export-siem` emits the reduced audit trail of the journal and
its checkpoints in a format a SIEM can consume, on demand or scheduled by
the client's scheduler (pull mode: no continuous sending and no network
destination; the operator collects the file). It requires a valid signed
checkpoint, with the same fail-closed rejection as `export-anchor`
(`JOURNAL_CHECKPOINT_MISSING` / `JOURNAL_CHECKPOINT_UNTRUSTED`).

```text
scopegrain journal export-siem --project PATH [--config REL] [--format jsonl|cef] [--from-sequence N] [--to-sequence N] [--apply]
```

Without `--apply` it is a dry-run: the JSON output carries the full
`content` for review and writes nothing. With `--apply` it creates
(create-only) under `<paths.state>/integrity/siem-<from>-<to>-<digest16>.jsonl|.cef`:
a byte-identical re-export is a noop (`created: false`) and a divergent
destination yields `CONFLICT`, never an overwrite. Pagination is by
inclusive sequence range (`--from-sequence`/`--to-sequence`; by default,
from sequence 1 up to the effective head); an inverted explicit range is
rejected with `INVALID_JOURNAL_INPUT`. The header anchor is always the
latest checkpoint, even when the exported range excludes it.

**JSONL (schemaVersion 1, the re-verifiable form).** First line,
`recordType: "header"`: `range`, an `anchor` summary
(`checkpointDigest`, `checkpointSeq`, `chainHead`, `headSequence`,
`headSha256`, `keyId`, `createdAt`), minimized `verification`
(`ok`, `signed`, `checks: [{name, ok}]` without details), the full
`anchorArtifact` and `contentDigest`. Then one record per event and per
checkpoint:

- `journal-event`: `sequence`, `at`, `operation` (`create|update`),
  `operationKey` (`operation-` pseudonym plus truncated sha256 of the
  operation UUID), `sourceKind`, `sourceRevision`, operation `state`
  (`prepared|committed|abandoned`), `result` (`sealed` when the sequence
  is covered by the anchor and journal verification is `ok`; `unsealed`
  when it follows the anchor; `unverified` when verification is not
  `ok`) and `actor: null` — the journal declares no per-event actor and
  the export does not invent one.
- `checkpoint`: `sequence` (= `headSequence`), `checkpointSequence`,
  `at`, `chainHead`, `checkpointDigest`, `headSha256`,
  `prevCheckpointDigest`, `actor` = signing `keyId` (the checkpoint's
  declaration) and `result` (`verified|unverified|invalid`, recomputed
  at export time against the local keyring; `unverified` = no local
  public key for that `keyId`).

Minimized by construction: the scan never opens snapshots and no field
carries task content or free text — no titles, contracts, paths
(`sourceRel`), `recordId`, snapshot/source hashes, raw
operation/event/workspace UUIDs or secrets. `contentDigest` is the
sha256 of `canonicalJSON({schemaVersion, artifactType, range, anchor,
verification, records})` (format-independent). Independent
re-verification: extract `anchorArtifact` from the first line into a
file and run `journal verify-anchor FILE` on it; the header `anchor`
summary must match that artifact and `contentDigest` must recompute
over the records. The core offline verifier (`verifyJournalSiemExport`)
applies exactly those checks.

**CEF (ingestion rendering, not evidence).** `--format cef` renders the
same semantic model —same `contentDigest` for the same range— as
`CEF:0|Scopegrain|journal|1|<signature>|<name>|<severity>|<ext>` lines:

| Record | signature / name / severity | Extensions |
| --- | --- | --- |
| Header | `export-header` / `scopegrain journal export-siem` / 0 | `schemaVersion`, `format=cef`, `rangeFrom`, `rangeTo`, `anchorCheckpointSeq`, `anchorCheckpointDigest`, `chainHead`, `headSequence`, `headSha256`, `actor` (= anchor `keyId`), `verificationOk`, `verificationSigned`, `verificationChecks` (`name:ok|fail` joined by commas), `contentDigest` |
| `journal-event` | signature = `operation`; name = `journal-event`; severity 1 `sealed` / 5 `unsealed` / 8 `unverified` | `schemaVersion`, `sequence`, `at`, `operation`, `operationKey`, `sourceKind`, `sourceRevision` (omitted when null), `state`, `result`, `actor=undeclared`, anchor `chainHead` and `anchorCheckpointDigest` |
| `checkpoint` | `checkpoint` / `journal-checkpoint`; severity 1 when `verified`, 8 otherwise | `schemaVersion`, `sequence`, `checkpointSequence`, `at`, `chainHead` (omitted when null), `checkpointDigest`, `headSha256`, `prevCheckpointDigest` (omitted when null), `result`, `actor` (= signing `keyId`), `anchorCheckpointDigest` |

CEF extensions escape `\`, `=` and newlines. CEF does not embed the
anchor artifact: to re-verify, export the same range as JSONL and
compare the shared `contentDigest`.

### Runbook 1: lost or compromised integrity key

Symptoms distinguishing each case (verified against the current CLI on a
fixture with a sealed journal; hashes and `keyId`s vary per project).
First coordinate writer inactivity: without it, a checkpoint mid-write
can mix this runbook's symptoms with runbook 3's. Run
`journal verify --project PATH --fail-on-error` and read the whole
`checks` list, not just the aggregate: `ok: false` with
`--fail-on-error` propagates exit 1 on stderr; without the flag the
process exits 0 even when `ok` is `false`.

| Case | `journal verify` | Additional signal |
| --- | --- | --- |
| Private key lost, public present (includes a tree restored from the plain bundle, which excludes the private key by design) | `ok: true`, `signed: true`: sealed history verifies against the public keyring alone | New writes go unsealed: `head-sequence.headSequence` > `checkpointSequence` in `lastCheckpoint` and `head-anchor.detail.sealed: false`. `journal rotate-key` (preview) fails exit 1 `INTEGRITY_KEY_NOT_FOUND` |
| Both keys absent, or only the public key absent | `ok: false`, `signed: false`, sole failing check `checkpoint-signatures` with `detail.reason: "public key missing"`; every other layer green | `doctor`'s `integrity-key` check absent or false depending on ACL; it cannot by itself tell private from public loss |
| Key compromised, still under your control | `ok: true` (the signature is still cryptographically valid) | No symptom in `verify`: this is a custody fact, not a verification fact |

> **Do not use `journal checkpoint --apply` to "regenerate" a lost
> key, and the old trap no longer applies.** Since the fix in task
> 661, with signed history present (checkpoints, rotations or the
> genesis public key) and the private key absent, the command fails
> closed BEFORE writing any file with `INTEGRITY_KEY_NOT_FOUND`
> ("journal signing history exists but the private signing key is
> missing; restore the private key from custody instead of generating
> a replacement"): zero mutation verified by tree snapshot. In that
> state `journal rotate-key` answers the same custody error without
> suggesting `checkpoint --apply`. Only versions before that fix could
> leave a spurious pair after a loss (a new private key that no longer
> matches the preserved public key, and a later `rotate-key` answering
> `INTEGRITY_KEY_MISMATCH`): if that origin is suspected, apply step 2
> before restoring custody. No product verb re-issues a fresh genesis
> over an existing `checkpoints.jsonl`.

Procedure:

1. **Classify the case** with the table above and record the good
   `keyId`: `lastCheckpoint.keyId` from `journal verify`, or the
   exported anchor's `publicKey.keyId` (prevention step below). That
   `keyId` is the reference every key file appearing afterwards is
   checked against.
2. **Remove any spurious pair** from before the 661 fix, generated
   after the loss: if
   `integrity/journal-ed25519.key` exists but `journal rotate-key`
   answers `INTEGRITY_KEY_MISMATCH`, or the files' `keyId` is not step
   1's, set them aside outside the tree (evidence copy, never deleted
   outright yet) and restore only material whose `keyId` matches.
   Rotating is not recovering: `journal rotate-key` requires the
   current active key to sign the transition; without it there is no
   valid rotation, and replacing the key by hand without a signed
   record breaks `journal verify` by design.
3. **With the private key in separate custody** (the plain bundle never
   contains it: it is excluded as `BACKUP_ENTRY_EXCLUDED` /
   `private-integrity-key`): restore the complete
   `<paths.state>/integrity/` tree —private, public and `rotations/`—
   together with the journal, not only the `.key` file, and verify:

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain journal checkpoint --project PATH --apply
   scopegrain journal verify --project PATH --fail-on-error
   ```

   After each step you may literally assert: after the first `verify`,
   `ok: true` and `signed: true` against the restored keyring; after
   `checkpoint --apply`, a new checkpoint under the same `keyId`
   (previous sequence + 1); after the second `verify`, additionally
   `headSequence == checkpointSequence` and
   `head-anchor.detail.sealed: true` (no unsealed tail remains). There
   is no verb to copy the key: copying the custody file is a manual
   operator action (procedure in [lifecycle](../lifecycle.md)).
4. **Only the public key missing** (private present): the only
   self-repairing case without external custody —
   `journal checkpoint --apply` regenerates the `.pub` from the
   private key (same `keyId`) and issues the next checkpoint;
   `journal verify --fail-on-error` must return to `ok: true`,
   `signed: true`. Verified this way on a fixture.
5. **Compromise with control of the key:** first anchor the last known
   good digest off this machine (`journal export-anchor --apply`
   leaves the artifact under `<paths.state>/integrity/`; copy it out),
   then rotate: `journal rotate-key` preview (plan fields:
   `previousKeyId`, `rotationSeq`, `rotationPath`, `createOnly: true`,
   `checkpointChain: "continues"`), `--apply`, a
   `journal checkpoint --apply`, and
   `journal verify --fail-on-error` (the `checkpoint-signatures` check
   then reports the new `activeKeyId`, `keyIds` with old and new keys,
   and `rotationCount >= 1`). Treat the rotation record signed by the
   compromised key as suspect —it authenticates the transition, but
   the doubtful key signed it— and destroy the compromised custody
   copy yourself: rotation does not erase the old key. If you do not
   control the key, assume every checkpoint after the compromise date
   is unreliable, even though `verify` says `ok: true`.
6. **Ongoing prevention:** export the anchor and store the digest and
   public key off this machine; cross-check at every audit with
   `journal verify --expect-digest HEX` (a false `expect-digest` check
   with `{expected, actual}` exposes rollback or substitution against
   the external anchor) and with `journal verify-anchor FILE` over the
   exported artifact.

**Irrecoverable, stated plainly:** without a copy of the private key in
any custody, this journal never seals again: there is no product path
to continue the chain or to re-issue a genesis over the existing
history. What does survive, if the public key is preserved (do not
delete it "to start over": without it not even past history verifies
locally), is the verifiability of already-issued checkpoints; new
writes continue unsealed (normal commit, auto-seal silently skipped
and, if a seal attempt fails, the error lands as a warning on the
writing operation). The unsealed tail is always read by comparing
`head-sequence.detail.headSequence` against
`lastCheckpoint.headSequence`: an `ok: true` with a larger tail is
intact history without a fresh signature. Declaring the chain closed
at the last anchored checkpoint is an owner decision; substituting a
fresh state (or deleting `checkpoints.jsonl` to force a genesis)
destroys the signed evidence and is outside this runbook: stop and
escalate to the owner before any deletion.

### Runbook 2: corrupt journal or malformed `head.json`

Diagnosis: run `journal verify --project PATH --fail-on-error` and map
the failing check; a check absent from the output is not a `true`
(verified on a deliberately damaged fixture):

| Failing check in `journal verify` | Meaning |
| --- | --- |
| `checkpoints-file` with `detail.status: "malformed"` and `reason: "checkpoints file has unterminated tail"` | Checkpoint append truncated (crash or ENOSPC mid-write). It is the only check in the output: `verify` returns early with `ok: false`, `signed: false` |
| `checkpoint-format` with `{line, code, message}` | A complete line does not parse or is not canonical JSON |
| `checkpoint-chain` with `{line, field}` | `checkpointSeq`, `prevCheckpointDigest` or `headSequence` break the chain between checkpoints |
| `checkpoint-signatures` (`public key missing`, `keyId differs from the local public key`, `invalid signature`, `no signed rotation chain connects the checkpoint keys`) | See runbook 1 |
| `journal-head` with `reason: "head.json missing"` | History exists (`operations/`, `outbox/` or archive) without a head: `signed: true` may still hold, but `ok: false` and the head/chain checks are skipped |
| `journal-head` with `JOURNAL_MALFORMED` ("malformed journal head" / "journal head has invalid fields") | Unreadable JSON or fields outside the contract (`schemaVersion`, `lastSequence`, `activeOperation` shape, non-hash `chainHead`). `journal list` and `journal checkpoint --apply` fail with the same code, exit 1 |
| `journal-quiescent` false with `activeOperation` | Valid head but an operation in flight: explicit recovery (sections above), not corruption |
| `event-chain` false and `checkpoint-anchor` true | Only the head's `chainHead` diverges from the persisted intents; the sealed prefix still matches |
| `event-chain` and `checkpoint-anchor` both false, with the same `actual` | The persisted intent history diverges from the signed prefix: rewritten or altered history. `signed: true` means checkpoint-to-checkpoint signatures are valid, not that current events are the sealed ones |
| `head-anchor` with `sealed: false` (always `ok: true`) | Informational: writes after the last checkpoint. Compare `headSequence` against `checkpointSequence`; alone it is not damage |
| `expect-digest` false with `{expected, actual}` | The last checkpoint is not the digest anchored off-machine (rollback or substitution) |

Cross-check with `doctor --project PATH`: its `journal` check reports
the same states in text ("journal head unreadable: ...", "journal head
is missing while history exists", invalid fields, active operation)
and carries a `fix` field pointing at restoring the head from the
`backup`. Note: `doctor`'s `integrity-key` check only speaks about the
`.key` file's ACL, not about whether the pair matches.

Repair order (there is no repair verb and no automatic rebuild;
corrupt histories fail closed):

1. **Stop writers and workers** and copy the evidence as-is:
   `<paths.state>/journal/` and `<paths.state>/integrity/` to a
   destination outside the tree, before touching anything. Every later
   repair is checked against that copy.
2. **Restore only the damaged artifact from a verified bundle**
   (backup/restore procedure in [lifecycle](../lifecycle.md)): the
   bundle holds `head.json`, `checkpoints.jsonl`, operations,
   snapshots and the public keyring with a per-file sha256 in its
   manifest. The `restore --apply` verb is create-only (it fills gaps,
   never overwrites the live tree), so putting one file back into the
   live tree is a manual operator copy from the verified bundle copy,
   re-hashing against the manifest before copying.
3. **Verify in this order, without skipping steps:**

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain doctor --project PATH
   ```

   You may assert the repair only if the first command yields
   `ok: true` and `signed: true` with the usual nine checks green
   (`checkpoints-file`, `checkpoint-format`, `checkpoint-chain`,
   `checkpoint-signatures`, `journal-head`, `head-sequence`,
   `head-anchor`, `event-chain`, `checkpoint-anchor`) and `doctor`'s
   `journal` check passes. `head-anchor.detail.sealed: false` with
   `headSequence > checkpointSequence` means a complete repair with a
   new unsealed tail: issue `journal checkpoint --apply` (requires a
   journal with no active operation) and repeat the `verify`.
4. **Never seal over corruption to "fix" it:** with a malformed head,
   `journal checkpoint --apply` fails `JOURNAL_MALFORMED`; with a
   well-formed but altered head `chainHead`, it would seal the false
   value into a new checkpoint and `event-chain` would stay false
   against it. Do not hand-edit complete `checkpoints.jsonl` lines or
   head fields either: the result is state no check has signed.

**When to declare the loss** (and stop, escalating to the owner): there
is no bundle with an intact copy of the damaged artifact (or its sha256
does not match the manifest), the head is missing or malformed with no
head backup, or `event-chain` and `checkpoint-anchor` both come out
false with the same `actual`. The only admissible manual exception
without a bundle is the truncated append (`unterminated tail`):
removing only the partial, unterminated tail —never a complete line—
returns the file to its last signed state, and even then it requires
owner approval and a green step-3 `verify` before proceeding.
Declaring the loss means recording the last anchored
`lastCheckpoint.digest`, keeping the step-1 evidence copy, and deciding
with the owner whether the journal continues unsealed or the state is
substituted; the product does not rebuild heads or histories on its
own.

### Runbook 3: ENOSPC during writing

The failure belongs to the host (disk full), not the journal: the
honest cursor is that the real host ENOSPC root cause is still
unestablished and the automated coverage is injection of the error
code at `fs.writeSync`, not a truly exhausted filesystem (the ENOSPC
section of [verification](../internal/verification.md) and the declared
limitation in [known-limitations](../known-limitations.md)). What the
tests do pin (`tests/enospc.test.mjs`) is the fail-closed behaviour
across the four windows, which is what the operator observes:

| Write window | Observable state after the failure |
| --- | --- |
| Head reservation | Nothing persists: no new head, intent, outbox, published source or temp files. With space freed, the retry commits exactly one operation |
| Intent write | Readable head with a reserved `activeOperation` and a consumed sequence; no commit, outbox or source. Every new write fails `JOURNAL_RECOVERY_REQUIRED` until the operation is resolved |
| Source publication | `unconfirmed`/`prepared` operation, absent source, head with active pointer: recovery admits only `abandon-prepared` |
| Commit marker | Source applied but no `commit.json`; `finalize-committed` is refused (`JOURNAL_RECOVERY_CONFLICT`). Only `abandon-prepared`, which preserves already-applied bytes without reverting them |

Procedure:

1. **Free space on the host** (an operating-system action, outside the
   product; in this repo the historical `tests/.tmp` accumulation is
   bounded by the sweep documented in
   [verification](../internal/verification.md)). Do not blindly retry the
   write: if windows 2–4 left an active operation, the retry is
   refused and state does not advance on its own.
2. **Identify the blocked operation** and its digest:

   ```text
   scopegrain journal list --project PATH
   scopegrain journal show OPERATION --project PATH
   ```

   If `journal list` fails with `JOURNAL_MALFORMED` on the head, the
   damage is no longer just ENOSPC: switch to runbook 2.
3. **Resolve with the explicit recovery of the sections above** (JSON
   file with `action`, `expectedIntentDigest` from `journal show` and
   `reason`; preview without `--apply`, application with `--apply`).
   In windows 2–4 the honest action is `abandon-prepared`: it consumes
   the reserved sequence (never rewinds), preserves any
   already-applied bytes and leaves the source for separate manual
   review. `finalize-committed` only with a valid commit marker
   present.
4. **Verify the exit:**

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain doctor --project PATH
   ```

   Assertable after the step: head with no active operation, green
   `verify` (with runbook 1's unsealed-tail caveat if auto-seal failed
   on the same ENOSPC) and `doctor`'s `journal` check with no pending
   recovery failure. If `checkpoints.jsonl` was left with a truncated
   tail (`unterminated tail` under `checkpoints-file`), the append hit
   a full disk in the wrong window: follow runbook 2 from its step 1.

**Honest limits:** a real write against an exhausted filesystem can
split bytes in ways `fs.writeSync` injection does not simulate
(partial OS writes, filesystem journaling); therefore, after any real
ENOSPC the order is `verify` + `doctor` before declaring the journal
healthy, and restoration from bundle (runbook 2) if any check comes
out false. The journal does not free space, rotate foreign temp files
or turn an `abandon-prepared` into a commit: the unconfirmed is kept
as evidence and resolved outside, by hand.

