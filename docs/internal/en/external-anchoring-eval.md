<!-- translated-from: docs/internal/external-anchoring-eval.md @ 2026-12-29 -->
# Evaluation: external anchoring of journal checkpoints

> English translation. The canonical Spanish document is
> [`../external-anchoring-eval.md`](../external-anchoring-eval.md); the Spanish text prevails if they diverge.

> Evaluation from the 2026-11-24 audit, complementary to
> [records-integrity-design.md](../records-integrity-design.md). The
> signed checkpoint covers rollback/truncation/fabrication **inside**
> the local perimeter; its declared gap is deletion or wholesale
> replacement of `checkpoints.jsonl` when the verifier does not know
> the latest digest through an external channel. External anchoring
> closes that gap. This evaluates options; the implemented state
> after task 442 is fixed in section 5: the harness implements the
> export/cross-verification layer **without network**; no network
> anchoring is activated from the harness (network layers are the
> operator's external tools, per explicit operation).

## 1. What gets anchored

The artifact anchored is the **digest of the latest checkpoint**
(`sha256(JCS(checkpoint))` from the design) — 32 bytes proving "this
journal state existed at this instant". Anchoring the digest, not the
file, minimizes cost and exposure (no content leaves the perimeter).

## 2. Options evaluated

| Option | What it proves | Cost | Audit benefit | Local-first fit |
|---|---|---|---|---|
| **Exported copy** (`journal export-anchor --apply` → copy outside the tree; implemented) | Prior existence against a copy the attacker may not reach | 0 deps (existing verb) | Medium: only as strong as the second medium's separation | Excellent: no network, no services |
| **Signed `git tag -s`** (digest in the tag message, or an exported `checkpoints.jsonl` committed to an audit repo) | State at tag time + binding to the releaser's GPG/SSH identity | ~0 extra: a signed tag is already proposed in [release-runbook.md](../release-runbook.md) | Good: git history + remote hosting (GitHub) give a third copy and weak time-sealing | Good: git is already the flow; tag signing needs an existing key |
| **RFC 3161 TSA** (e.g. freetsa) | Qualified timestamp of the digest by an external authority | Low: one HTTPS request + a `.tsr` file | Medium-good: external time proof without identity | Fair: one-off opt-in network |
| **OpenTimestamps** (`ots stamp` on the digest) | Inclusion of the digest in a tree anchored to Bitcoin | Low: CLI or lib; free, no account; async confirmation | Good: permanent public anchoring without depending on an authority | Good: opt-in network, no identity |
| **Rekor / Sigstore** (`cosign sign-blob` of the digest or of `checkpoints.jsonl`) | Immutable entry in a public transparency log + signer identity (keyless OIDC or key) | Medium-high: cosign binary, OIDC flow or key management, log verification | Highest: public third party, queryable, with identity | Poor for daily local use; reasonable as a release option |

## 3. Analysis

- **For internal/forensic audit**, the real bar is "does the verifier
  know a digest beyond the attacker's reach?". The exported copy and
  the signed tag solve that at near-zero cost. OTS and Rekor add
  *public verifiability* — relevant only if third parties must audit
  the journal without trusting the operator, a case a local-first
  harness does not have by default.
- **`network:"ask"`** in `policy/workflow.json` mandates: any network
  anchoring is an explicit opt-in per operation, never automatic.
- Rekor has the opposite problem too: the checkpoint digest is public —
  harmless (they are hashes), but the *act* of anchoring on a cadence
  reveals activity rhythm. Minor detail, declared.
- The signed tag only covers releases; the journal advances between
  releases. Continuity between releases needs periodic export or
  per-operation anchoring — hence the layered recommendation.

## 4. Recommendation

**Opt-in layers, none mandatory:**

1. **Default (zero cost):** `journal checkpoint` + export of the latest
   checkpoint to a second location outside the journaled tree
   (another disk, a private repo, email — operator's choice). It is
   the difference between "detectable" and "probably detectable".
2. **At every release:** `git tag -s` whose message includes
   `journal-checkpoint: <digest>` (one extra line in the runbook
   command; ~zero cost) or, better, the exported
   `{head.json, checkpoints.jsonl}` bundle attached to the release.
3. **Optional (public audit):** `cosign sign-blob` over the exported
   `checkpoints.jsonl` → Rekor. Recommended only if the project
   publishes evidence for third parties; OpenTimestamps is the
   lighter alternative when public anchoring without OIDC is wanted.
4. **Not recommended:** RFC 3161 as the sole layer (dependency on a
   specific authority with no benefit over the signed tag), and any
   automatic anchoring in the commit path (would violate
   `network:"ask"` and couple the journal to an external service).

Bottom line: the `records-integrity-design.md` design is sufficient
without anchoring for local use; anchoring is an incremental upgrade
activated where a trust channel already exists (git remote, signed
release), not a new dependency.

## 5. Implemented state and fixed default (task 442)

The task-442 contract asked for implementing the chosen option:
periodic anchoring off-machine, verification crossing the external
anchor, and documented custody, with the network in `ask` mode.
The evaluation above already bounded that option: **no automatic
anchoring in the commit path** and no network calls from the
harness (section 3). The fixed default is therefore layered and
network-free from the harness:

1. **Periodic default (operator procedure, no harness daemon):**
   the operator schedules — their own scheduler/cron, or the
   release step — the `journal checkpoint --apply` +
   `journal export-anchor --apply` sequence and copies the
   resulting artifact outside the project tree to an
   **operator-approved destination** (another disk, private repo,
   team custody). The harness never initiates that copy and never
   knows the destination: transport (manual copy, sync, `git push`
   of the audit repo) is a separate operator action outside the
   harness, hence under their explicit per-operation approval.
   Suggested cadence, not mandatory: at every release and at an
   operator-chosen period between releases; the uncovered window
   is the age of the last exported anchor.
2. **At every release:** `git tag -s` with the
   `journal-checkpoint: <checkpointDigest>` line in the message
   (or the exported `anchor-*.json` attached to the release), using
   the operator's existing git/GPG/SSH tooling. The harness signs
   no tags and touches no git network.
3. **Optional, public audit:** RFC 3161, OpenTimestamps or
   Rekor/Sigstore over the `checkpointDigest` (or the exported
   artifact) with the corresponding external tool
   (`cosign sign-blob`, `ots stamp`, the operator's TSA client).
   Each submission is an explicit operator operation to a
   destination they choose; the harness implements none of those
   transports and accepts no configured destinations, so there is
   no default network call and none to unapproved destinations.

```text
scopegrain journal checkpoint --project PATH --apply
scopegrain journal export-anchor --project PATH --apply
# copy <paths.state>/integrity/anchor-<checkpointSeq>-<ts>.json
# OUTSIDE the project tree (operator-approved destination)
scopegrain journal verify-anchor <external-copy> --project PATH \
  --config REL --fail-on-error
```

### 5.1 Cross-verification against the anchor

`journal verify-anchor FILE --project PATH` (project bound) now
adds, beyond the local public-key comparison, a prefix cross-check:
the local checkpoint at the anchor's `checkpointSeq` must still
carry the anchored `checkpointDigest`, `chainHead`,
`headSequence` and `keyId` (check `external-anchor` in
`verifyJournalIntegrity`, option `externalAnchor`). This is a
**prefix** comparison, unlike `journal verify --expect-digest`,
which requires equality with the last checkpoint: legitimately
advancing past the anchor does not break the cross-check, but
rewriting any checkpoint at or before the anchor — even while
keeping the private key and locally valid signatures — is detected
(simulated complete rewrite in `tests/journal-anchor.test.mjs`,
task 442). An invalid artifact never reaches the cross-check and
also fails closed.

### 5.2 What the exported anchor carries (privacy, verified in code)

The artifact (`scopegrain-journal-anchor`) contains only:
`schemaVersion`, `artifactType`, `createdAt`, `checkpointDigest`,
`chainHead`, the checkpoint (`schemaVersion`, `checkpointSeq`,
`createdAt`, `headSequence`, `headSha256`, `chainHead`,
`prevCheckpointDigest` and, after a rotation, `supersedesKeyId`),
the signature (`alg`, `keyId`, `sig`), the **public** key
(`format`, `keyId`, `pem` SPKI) and the closed verification
instructions. It carries no task or record content: no titles, no
paths, no `recordId`s, no snapshots, no free text, and never the
private key. What a published anchor does reveal is activity
metadata: timestamps, sequences/counters and digests (including
rhythm, if anchors are published on a cadence). The task-442 tests
pin that closed field list.

### 5.3 Key custody: no longer the only root

The private key stays local
(`<paths.state>/integrity/journal-ed25519.key`, with a restrictive
ACL on creation and the `doctor integrity-key` check; it never
appears in the anchor). It becomes one root among two **only if**
the operator preserves the anchor (or at least its
`checkpointDigest` + `keyId` through an independent channel)
off-machine: the verifier then knows the expected digest from
outside the attacker's reach, and not even the compromised
private key can rewrite the anchored prefix without breaking the
cross-check. If the external copy is lost or stays inside the
same tree/machine the attacker reaches, protection falls back to
local-only and is declared as such. Key loss, compromise and
rotation are handled in the runbook in
[journal-recovery.md](../../en/journal-recovery.md) (task 459), the
operational reference; it is not duplicated here.

### 5.4 What it proves and what it does not (honest threat)

| Scenario | Detected? |
|---|---|
| Complete rewrite keeping the keypair (compromised key) at/before the anchor | Yes, against the preserved external copy (prefix cross-check) |
| Complete rewrite with a new key | Yes, via the anchored `keyId`/public key and the cross-check (`journal verify` alone would still say `ok`) |
| Rollback/truncation below the last anchor | Yes, if the external anchor is preserved |
| History rewritten **after** the last exported anchor | Not until the next export: the window is the chosen cadence (§5.1) |
| Attacker who also reaches/destroys the external copy | No: there is no guarantee without a destination outside their control |
| Provenance/honesty of the artifact on its own | Not proved: `verify-anchor` proves internal consistency; trust comes from external custody of the copy/public key |

Without an external copy, a complete rewrite with the key on the
same machine remains locally indistinguishable: external anchoring
sells no guarantees; it moves the root of trust to the medium the
operator keeps outside the attacker's reach.
