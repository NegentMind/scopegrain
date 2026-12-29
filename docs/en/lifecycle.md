<!-- translated-from: docs/lifecycle.md @ 2026-12-29 -->
# Product lifecycle

> English translation. The canonical Spanish document is
> [`../lifecycle.md`](../lifecycle.md); the Spanish text prevails if they diverge.

The lifecycle block (`src/core/lifecycle.mjs`) completes the harness's
operational surface: `init` creates, `doctor` diagnoses, and this
module covers adopt, update, backup, restore and uninstall. Each verb
exposes a read-only preview (`prepare*`) and, where applicable, a
mutating operation (`apply*`) with create-only semantics.

Common rules:

- Previews do not write, do not create directories and do not reserve
  identifiers. A `prepare` is never proof that the state remains the
  same.
- Each `apply` re-runs its `prepare` internally and re-verifies bytes,
  destinations and hashes immediately before mutating.
- Nothing existing is overwritten or merged: occupied destinations are
  reported conflicts, and every write publishes via create-only tmp+hardlink
  in `applyPlan` (with an exclusive `wx` fallback on filesystems
  without hardlinks; full preflight and rollback of only what was
  created).
  Two documented, bounded exceptions: `update`'s `managed` action
  rewrites in place only the `SCOPEGRAIN:BEGIN..END` region of a file
  that opted into it, and `update --reconcile` rewrites provably
  generated diverged files (unlink + `wx`, same preflight) — never
  foreign content.
- Paths are validated with `assertDestination`/`resolveInside`: no
  absolute paths, drive letters, UNC, `..`, reserved prefixes
  (`.git`/`node_modules`/`legacy`/`.opencode`) or linked ancestors.
  Symlinks are never followed; they are reported and skipped.
- Inputs are closed objects; unknown keys produce
  `LIFECYCLE_INVALID_INPUT`. The config is cloned before use.
- `ctx` is the result of `resolveContext`: `{projectRoot, configPath,
  configDir, config}`.

## adopt

`prepareAdopt(projectRoot, options?)` detects an already initialized
project and reports what adopting would link. There is no `applyAdopt`:
adoption writes nothing.

```js
{
  mode: 'dry-run', projectRoot, configRel, config,
  workspace, journalState, status, issues
}
```

- `configRel` is the resolved config (`.scopegrain/config.json`);
  `options.config` forces an explicit
  path. Without a valid config it stays `null` with an issue
  (`CONFIG_NOT_FOUND`, `CONFIG_VERSION`, `MALFORMED_JSON`, ...).
- `config` summarizes `{name, locale, hosts, methodology, paths}`
  when the config loads.
- `workspace` summarizes `{rel, workspaceId, revision, areas}` when
  valid enrollment exists; absence is neutral (enrollment is opt-in),
  a malformed descriptor is an issue.
- `journalState`: `absent` (no journal directory), `idle`, `active`
  (head with `activeOperation`), `attention` (malformed head, absent
  head with history, or the journal is not a directory) or `unknown`
  when the config does not load and paths are indeterminable.
- `status`: `adoptable` or `attention`. Adoption never reinitializes:
  to initialize a project without config, `init` is used.

## update

`prepareUpdate(ctx, {installRoot?}?)` rebuilds the plan of
harness-generated files (templates, policies, catalog resources, host
fragments) preserving the on-disk bytes of
`config.json`/`discovery.json`, and classifies each file:

| action | meaning |
| --- | --- |
| `create` | destination absent; can be created |
| `noop` | bytes identical to the generated ones (or identical managed region) |
| `managed` | diverged destination whose `SCOPEGRAIN:BEGIN..END` region may be refreshed in place — the only non-create-only write in the codebase, confined to the marker-delimited region the file opted into; user bytes outside it are never touched |
| `conflict` | different destination, link, directory or internal collision |

`applyUpdate(ctx, {installRoot?, reconcile?}?)` creates only the
`create` entries and refreshes `managed` regions (re-reads under the
same classification lstat, refuses links/non-regular files, aborts if
the markers vanished mid-apply and writes through an exclusive temp +
rename); `conflict` entries are reported and never
overwritten. `config.json` is reported and stays out of the generated
set: the configuration belongs to the project, it is not a refreshable
resource. The exception is the `discovery` re-pin that `--reconcile`
runs after refreshing the tree: it rewrites the `discovery` block (and
may normalize optional keys when serializing the loaded config) without
touching the rest of the owner's settings. A destination that appears between the preview and the apply
aborts everything with `PLAN_CONFLICT`. Unlike `applyActivation` in
[hosts](native-hosts.md), which is all-or-nothing, `update` applies
partially: viable `create` entries are written even while `conflict`
entries are reported.

With `reconcile:true` (`update --reconcile`), the preview marks every
`conflict` with `reconcile:true|false` and the apply rewrites ONLY
diverged files under a harness-generated root. The roots are not a
hand-copied list: they are derived from the plan itself, as the
top-level directory of every nested generated file (the config
directory — `.scopegrain/` or the configured one — plus any projected
subdirectory the generator emits). The rewrite mirrors the manual
flow: unlink the diverged file, then recreate through applyPlan's
exclusive `wx` write with its full preflight and rollback of only what
it created.

Reconcile never touches the content of `config.json` except the
`discovery` block rewritten by the re-pin (even though it lives under
the generated root), root-level files (`AGENTS.md`, `CLAUDE.md` and
any destination without a parent directory), destinations that are
links or directories, internal plan collisions and anything not
produced by the generator. When the config lives at the project
root, root-level generated files (`instructions.md`,
`discovery.json`, `task-contract.md`) are not reconcilable either:
at the root there is no way to tell generated bytes from foreign
ones. The apply result reports `reconciled` (with the original
conflict reason) alongside the remaining `conflicts`.

With `reconcile:true` the preview and the apply also include `repin`:
`{status, fingerprint, files}` where `status` is `preview` (dry-run),
`applied`, `noop` or `error` (with `reason` and `partialWrites` when the
failure happened midway). It is the same surgical operation as
`init --repin`: it preserves `verification.commands`, hosts, paths and
the rest of the settings, and only rewrites discovery; because it
serializes the loaded config, absent optional keys may materialize with
their default. An `error` does not roll back the files `update` already
reconciled.

With `reconcile:true` the preview and the apply also include a
`hostBridges` section: applyable host destinations (`.claude/`,
`.devin/`, `.agents/`, `.opencode/`, `.codex/`...) live outside the
generated roots the init plan owns, so reconcile evaluates them in a
second pass — it re-derives the set `host activate` would write for
every configured host and declared surface, and judges each
destination against disk with the same safety model. Only a diverged
regular file whose new bytes are provably generated is rewritten
(unlink + `wx`): merge targets (`kind` in `MERGE_KINDS` —
agent-declaration, mcp), global or reserved destinations and
hand-maintained files always stay `conflict`. `pending` (absent)
destinations are reported but never created: first activation remains
an explicit `host activate` decision. When several surfaces generate
different bytes for one destination, the rewrite requires a single
best candidate with byte-evidence from other destinations; a tie or
zero evidence is reported as diverged-but-not-reconcilable for
`host activate --surface` or manual review. The `hostBridges` report
exposes `{files, counts, conflicts, errors}` (plus `reconciled` on
apply).

## Project scratch area

`init` and `update --apply` create, on apply, a project-owned work area at
`paths.scratch` (default `.scopegrain/workspace`) with three fixed
subdirectories: `tmp/`, `logs/` and `scripts/`. The point is that the
agent stops using the machine's global TEMP for project work: temporaries
live inside the project tree, under its `.gitignore`, and disappear with
it. The inner layout is fixed (core constants); only the base path is
configurable.

The path is one more `paths.*`: project-relative, contained, non-
overlapping with the other paths and with generated files. A project that
does not declare it loads with the default without rewriting its config,
and `update --apply` recreates the structure when missing. A preview
(init without `--apply`, `update` without `--apply`) never creates
anything: it only lists the planned directories.

### Cleanup convention

| Directory | Who writes it | Cleanup |
| --- | --- | --- |
| `tmp/` | the agent | disposable: the agent may empty it freely at the end of a task or session |
| `logs/` | the project | project-owned: kept unless the owner decides otherwise (rotation or manual cleanup) |
| `scripts/` | the project | project-owned: owner helper scripts; never deleted by inertia |

What does NOT belong in the scratch area: evidence (it lives in its own
stores), deliverable artifacts (plans, tasks, reports, reviews), secrets or
credentials. Nothing in the scratch area is backed up (backup excludes it)
or versioned (the config directory's `.gitignore` always ignores it,
regardless of the versioning flags).

Cleanup has no CLI verb: it is a filesystem operation on `tmp/`;
`update --apply` recreates the structure if too much was deleted.

## backup

`prepareBackup(ctx, {destination})` produces the export manifest: the
config file, its sibling `discovery.json` and `catalog.json` (catalog
snapshot) files, plus every regular file under the declared `paths.*`
that are backup sources (all but `scratch`, ephemeral by contract:
includes `state/` with `workspace.json`, `journal/` and the ownership
sidecars), minus the plain-bundle exclusions described in the
operational state backup/restore procedure (private integrity keys and
regenerable cache, always reported in `issues[]`). Each entry carries
`{rel, sha256, bytes}`. Links and non-regular files are skipped and
listed in `issues[]`; they are never followed.

`destination` is required, project-relative and cannot overlap
(ancestor in either direction) the config or any `paths.*` — a bundle
inside a scanned source would include itself
(`BACKUP_DESTINATION_OVERLAP`). Reserved prefixes, absolute paths,
drive letters and `..` are rejected at the boundary.

`applyBackup(ctx, {destination})` rereads and rehashes each source; a
source that changed since the preview is skipped (`skipped`) rather
than exporting bytes under a stale hash. It writes create-only:

```text
<destination>/manifest.json        {schemaVersion:1, kind:'scopegrain-backup',
                                    createdAt, source:{configRel}, entries:[]}
<destination>/files/<rel>          content tree with relative paths
```

A prior bundle or any existing byte at the destination produces
`PLAN_CONFLICT` before writing anything. The tree entry limit is
`MAX_MANIFEST_ENTRIES` (10000); exceeding it produces
`BACKUP_CAPACITY`.

## restore

`prepareRestore(projectRoot, bundleRel)` reads the bundle's
`manifest.json` (closed schema: `RESTORE_MANIFEST_MISSING`,
`RESTORE_MANIFEST_MALFORMED`, `RESTORE_ENTRY_INVALID`), verifies each
payload `<bundle>/files/<rel>` against its sha256 and classifies:

| action | reason |
| --- | --- |
| `create` | destination absent and payload verified |
| `skip` | `payload-missing`, `payload-hash-mismatch`, `identical`, `self-referential` (entry inside the bundle) |
| `conflict` | existing destination with different bytes, link or non-regular |

`applyRestore(projectRoot, bundleRel)` creates only the `create`
entries, writing the verified payload bytes. Conflicts are reported,
never merged or overwritten. A destination that appears between
classification and writing aborts the whole batch with
`PLAN_CONFLICT`.

### Operational state backup/restore procedure

The `.scopegrain/` state can be a single local gitignored copy (tasks,
hash-chained journal and plans on one disk). This procedure uses the
existing `backup`/`restore` verbs with no new format: the bundle is the
create-only directory with `manifest.json` (`schemaVersion: 1`,
`kind: 'scopegrain-backup'`, one `{rel, sha256, bytes}` entry per file)
plus the `files/<rel>` tree. The encrypted-backup layer (445, below)
wraps this same bundle without changing the manifest's internal format,
and the plain bundle still restores exactly as before.

What is backed up exactly:

| Yes (in the bundle) | Detail |
| --- | --- |
| `config.json`, `discovery.json`, `catalog.json` | the config and its two sibling files next to it |
| `paths.plans/` | plans (JSON) |
| `paths.tasks/` | task `*.json` files and their `*.md` mirrors |
| `paths.state/journal/` | operations, outbox, snapshots, `head.json`, `checkpoints.jsonl` |
| public `paths.state/integrity/` | `journal-ed25519.pub`, `keys/<keyId>.pub` and `rotations/` — never the private key |
| remaining declared paths | `reports/`, `research/`, `decisions/`, `memory/`, and in `state/`: `workspace.json`, sessions, verify-runs, record-ownership |

What is NOT backed up (always visible in `issues[]` or out of scope):

- **Private integrity keys** (`<state>/integrity/*.key`,
  `<state>/integrity/keys/*.key`): excluded from the plain bundle with
  `BACKUP_ENTRY_EXCLUDED` (`private-integrity-key`). Custody is separate
  and encrypted (445). Written consequence: a tree restored without the
  private key **verifies** its journal (verification uses the preserved
  public keyring: checkpoints, signatures and event chain), but cannot
  sign new checkpoints or rotate the key until the operator restores
  the private key from its separate custody; without it, a new key
  would be a separate genesis and would not continue the previous
  chain for trust purposes (see [journal recovery](journal-recovery.md)).
- **Regenerable cache** (`<state>/cache/`, `<state>/tmp/`): excluded
  with `BACKUP_ENTRY_EXCLUDED` (`regenerable-cache`).
- **Files over the document limit** (`DOCUMENT_TOO_LARGE`): skipped and
  listed; the bundle is not a bit-for-bit copy of the declared tree.
- **Links and non-regular files**: skipped and listed, never followed.
- **Generated snapshot outside the declared paths** (`agents/`,
  `commands/`, `skills/`, `rules/`, `references/`, `prompts/`, `mcps/`,
  `policy/`, `profiles/`, `integrations/`, `instructions.md`,
  `task-contract.md` and root `AGENTS.md`/`CLAUDE.md`): regenerable via
  `init`/`update`; it does not travel in the bundle.
- **Out of the bundle by design**: `verification/` (re-runnable
  verify-run evidence), top-level `reviews/`, `drafts/`, `tmp*`,
  `dist-journal.jsonl`, `context.md` (owner session knowledge,
  per-machine and deliberately gitignored: copy separately if it must
  be kept) and `vantadb.json` (per-machine binary path).

When and where:

- **Destinations**: the verb requires a project-relative destination
  (create-only and anti-overlap), so staging is born inside the project:
  `.scopegrain/backups/<stamp>`. The procedure requires copying that
  directory **off the project disk (off C:)** immediately and deleting
  the in-repo staging after verifying the copy; the only copy must
  never remain solely on C:.
- **Cadence**: per event, before any massive state change (store
  migrations, `update --reconcile`, disk cleanups), and periodically in
  active projects.
- **Rotation** (by analogy with the disk-hygiene task 382 proposal):
  keep the 5 most recent bundles and every bundle younger than 90 days,
  capped at 10 external copies; a bundle is deleted only with an
  explicit owner-approved list, never by inertia.

Restore drill (recipe; executed 2026-12-11, figures below):

```text
scopegrain backup --project . --to .scopegrain/backups/<stamp>          # preview: review issues
scopegrain backup --project . --to .scopegrain/backups/<stamp> --apply  # create-only
# copy <stamp> off C:, verify, delete the in-repo staging
scopegrain restore --project <empty-tree> --from bundle --apply
scopegrain journal verify --project <empty-tree>
scopegrain doctor --project <empty-tree>
```

In an empty tree, `doctor` will report missing generated-snapshot
failures (`generated`, `workspace-catalog`, `host-fragments`): that is
the regenerable snapshot that does not travel in the bundle, not bundle
defects; cure it with `update --reconcile --apply` on the restored tree.
Restoring over the real project does not produce them: `restore` is
create-only over the gaps and reports conflicts without overwriting.

Literal drill outcome (2026-12-11): preview of 1789 entries /
17,287,111 bytes, with 7 reported exclusions (1 private key, 2 cache,
4 tmp) and 5 `DOCUMENT_TOO_LARGE` in `reports/`; apply created 1790
files (entries + `manifest.json`) with no `skipped`. The bundle copied
outside the repo occupied 1790 files / 17,638,239 bytes, without the
private key and with `journal-ed25519.pub` and `catalog.json` present.
Restore into an empty temp tree outside the repo: `restored` 1789,
`skipped` 0, `conflicts` 0; independent rehash against the manifest:
1789 entries, 0 missing, 0 mismatches. Tasks identical before/after:
611 `*.json` + 268 `*.md`, by state CLOSE 321, PLAN 182, ABANDON 102,
ACT 4, STALL 2, 0 parse errors. Journal identical: 104 files,
25 checkpoints; `journal verify` on the restored tree: `ok: true`,
signed, `headSequence` 26, valid signatures and event chain with the
public key only. `doctor` before: ok 38 / warnings 4 / failures 0;
after, in the empty tree: ok 33 / warnings 6 / failures 744, all
attributed to the missing generated snapshot (742 `generated` missing —
`integrations/` 578, `skills/` 44, `references/` 33, `rules/` 25,
`commands/` 20, `agents/` 15, `prompts/` 11 and remaining generated —
plus `workspace-catalog` and `host-fragments` for the same root cause),
zero failures attributable to bundle content. The drill's temp
directories (bundle and restored tree, outside the repo) were deleted
after verification; the in-repo staging was deleted when copied out and
no real state was touched.

### Encrypted backups and encrypted custody (445)

The plain bundle above neither encrypts nor authenticates the package
(internal hashes only). The 445 layer wraps that same bundle in an
encrypted, authenticated `*.sgbackup` artifact without touching the v1
cleartext format: a previous plain backup still restores exactly as
before.

Format and mechanism. The contract asked for age as the preferred format,
but `age` is not installed on the reference machine and this task could
not download binaries, so the artifact is `SGBACKUP1` built on the crypto
already present via `node:crypto` (no new dependencies): a random 256-bit
file key, AES-256-GCM over the bundle archive, and per recipient X25519
(ephemeral ECDH) + HKDF-SHA256 (RFC 5869) + AES-256-GCM wrapping the file
key. The header carries a format version and is bound as AAD: editing it
(recipients, timestamps, digests) breaks authentication. The properties
are the requested ones —confidentiality, authentication of header and
ciphertext, and a key per recipient— but the format is NOT
interchangeable with age: only `scopegrain restore --key` opens an
`SGBACKUP1` artifact. Migrating to real age would be a separate task if
the owner installs `age`.

What exactly is encrypted:

| Mode | What travels |
| --- | --- |
| `backup --encrypt` | the full v1 bundle (same manifest + `files/` tree, same 426 exclusions: the private integrity key still stays OUT of the bundle) |
| `backup --encrypt-file SRC` | a single loose file — the encrypted custody of the private integrity key excluded in 426 — in its own artifact |

Recipients and keys:

- The operator generates their X25519 pair once (example with
  `node:crypto`, no dependencies) and custodies the private key outside
  the project with restrictive permissions:
  `node -e "const c=require('crypto'),fs=require('fs');const {publicKey,privateKey}=c.generateKeyPairSync('x25519');fs.writeFileSync('recipient.pub.pem',publicKey.export({type:'spki',format:'pem'}));fs.writeFileSync('recipient.key.pem',privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})"`
  (on Windows, restrict the private key file's ACL as doctor's
  `integrity-key` check requires).
- Only the **public** key is passed with `--recipient PUB[,PUB2...]`. The
  artifact names each recipient only by fingerprint
  `sha256(SPKI DER of the public key)` in the header. The recipient's
  private key never enters an artifact, a result or a log: encryption
  never reads it, and restore uses it only to unwrap the file key in
  memory.
- On restore, if the private key's fingerprint is not among the artifact's
  recipients, the command rejects with `BACKUP_RECIPIENT_MISMATCH` and
  writes nothing.

Commands (preview first, create-only, like every other verb):

```text
scopegrain backup --project . --to .scopegrain/backups/<stamp>.sgbackup --encrypt --recipient <pub.pem>          # preview
scopegrain backup --project . --to .scopegrain/backups/<stamp>.sgbackup --encrypt --recipient <pub.pem> --apply  # create-only
scopegrain restore --project <tree> --from backups/<stamp>.sgbackup --key <priv.pem>          # classification preview
scopegrain restore --project <tree> --from backups/<stamp>.sgbackup --key <priv.pem> --apply  # restores the creates
# custody of the private integrity key (separately, its own artifact):
scopegrain backup --project . --to .scopegrain/backups/integrity-custody.sgbackup --encrypt-file .scopegrain/state/integrity/journal-ed25519.key --recipient <pub.pem> --apply
scopegrain restore --project . --from .scopegrain/backups/integrity-custody.sgbackup --key <priv.pem> --decrypt-file <safe-destination> --apply
```

Encrypted restore verifies **before writing anything**: GCM
authentication of header and ciphertext, the plaintext digest, and the
sha256 of every entry in the inner manifest; afterwards core `restore`
re-verifies each payload against the bundle manifest in staging. A
tampered artifact is rejected with `BACKUP_TAMPERED` and writes not a
single file. The transient staging bundle (cleartext bundle inside the
target tree while the command runs) is always deleted when the command
ends, in preview and apply alike.

Recovering the integrity key from its custody: decrypt with
`--decrypt-file` to a safe destination inside the project, place the file
at its original path (`<state>/integrity/journal-ed25519.key` or
`keys/<keyId>.key`), restrict its ACL, delete the temporary cleartext
copy and check `journal verify`. Until then the written consequence from
426 stands: the restored tree verifies with the public key but cannot
sign new checkpoints. This project's real custody was NOT created in this
task: the mechanism was proven with a fake key in a temp dir, and creating
the real custody (with the command above, copying the `.sgbackup` off
disk and deleting the in-repo copy) remains the owner's procedure.

Doctor: the `backup-encryption` check (warning level, never a failure)
looks at the newest artifact under `<configDir>/backups/` — a plain
bundle there warns that the newest backup is plain; a `.sgbackup` whose
header does not validate warns that it is unreadable; a valid encrypted
artifact passes. With no artifacts in that folder it adds no check.

Rotation: artifact rotation follows 426 (5 most recent, everything under
90 days, cap of 10 external copies, tied to the 382 disk-hygiene
proposal). Recipient rotation: generate a new pair, verify the old
private key decrypts a preview, re-encrypt the current backup with the
new public key (restore into a temp tree and `backup --encrypt
--recipient <new-pub>` again; to add a second recipient, re-encrypt
listing both public keys), verify the new key decrypts, and only then
securely destroy the old private key. Never keep an artifact whose only
private key has been destroyed before verifying the re-encrypted copy.

Literal drill (2026-12-12, test recipient key in a temp dir outside the
repo): encrypted preview of 1932 entries / 18,339,628 bytes (12 issues,
the 426 exclusions); apply with 0 `skipped`, an 18,653,000-byte artifact
(sha256
`7898676e87b3593459b6e510300fd12ced762f912031206fd279e787f48fa4f4`) and no
staging left behind. Literal non-legibility check: the artifact contains
none of `.scopegrain/tasks/`, this task's slug, `Hoy la documentacion
admite`, `catalog.json` or `journal-ed25519` in cleartext. Wrong private
key: `BACKUP_RECIPIENT_MISMATCH` and an empty target tree. One flipped
byte at the end of the ciphertext: `BACKUP_TAMPERED` and an empty target
tree. Restore into an empty temp tree: preview `create` 1932 / `skip` 0 /
`conflict` 0 (nothing written to the target), apply `restored` 1932 /
`skipped` 0 / `conflicts` 0, and a second preview over the restored tree
classifies all 1932 entries `skip` (identical: restored bytes match the
manifest). Restored tree: 1932 files, 719 task `*.json` + 288 `*.md` with
0 parse errors (CLOSE 370, PLAN 241, ABANDON 102, VERIFY 2, STALL 3, ACT
1), `catalog.json` and `journal-ed25519.pub` present, no `.key` file.
Custody proven with a fake key: a 761-byte artifact without the marker in
cleartext, recovered byte for byte. The real private integrity key was
never read (stat before/after: same size and mtime). All temp dirs
(outside the repo) and the drill's in-repo leftovers (artifact, staging,
fake files) were deleted; no real state was touched. Counts grew versus
426 (1789 then) because the state keeps growing; what is verified is the
internal consistency entries == restored == re-verified.

## uninstall

`prepareUninstall(ctx, {installRoot?}?)` enumerates only files
demonstrably created by the harness:

- the config (`reason:'config'`),
- each generated file whose on-disk bytes are identical to what the
  current installation would produce (`reason:'generated'`), or whose
  sha256 matches the project snapshot entry (`reason:
  'snapshot-pinned'` — unmodified files from an earlier installation
  that the current one no longer reproduces),
- each regular file under `paths.state` (`reason:'state'`).

Every candidate carries `{rel, sha256, bytes, reason}`. Generated files
that differ stay in `leftBehind` with reason `diverged`; links and
non-regular files are also left behind. Artifact paths
(`plans`/`tasks`/`reports`/`research`/`decisions`/`memory`) contain
user and agent work: they are never enumerated.

The distribution plane (bundles, mounted catalog, extension/preset
registries and `dist-journal.jsonl`) retires with the same byte-identity
authority. Extension and preset registries retire only together with the
journal, because their mutations chain through it by CAS: if the journal
stays behind (broken chain, state it still references, or a bundle that
cannot be retired), the registries stay too, with reason
`dist journal it trails is still present`.

`applyUninstall(ctx, {installRoot?}?)` re-enumerates, rereads and
rehashes each candidate and deletes only regular files whose bytes
still match the preview hash. A file that changed stays in
`leftBehind` with `changed-since-preview`; a link or non-regular with
`not-regular`. Then it removes emptied harness directories bottom-up
(ancestors of deleted files inside the config directory,
`paths.state` or the top-level generated directories); the project
root is never removed and nothing else is written.

## Diagnosis in doctor

`doctor` adds read-only checks, among them:

- `workspace-enrollment`: reports `not enrolled`, `enrolled` or fails
  if the descriptor exists but is not a valid regular file.
- `journal`: reports `no journal`, `no recorded operations`,
  `journal idle`, or fails on a malformed/non-regular head or a
  pending `activeOperation` (explicit recovery still belongs to the
  journal; see [journal recovery](journal-recovery.md)).
- `host-merge-targets`: inspects the machine-local merge targets
  declared in the activation plan (`.mcp.json`,
  `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`,
  `.agents/mcp_config.json`, `.devin/mcp_config.json`) — precisely the
  hand-merged files carrying machine-absolute paths. It reports
  `pending` (absent destination), `stale` (non-regular, unreadable or
  an absolute path outside the project root) and `diverged` (bytes
  differing from the current generated fragment); no declared merge
  targets is reported too.
- `docs-cli-drift` (warning level, never counts as a failure): compares
  the verbs project documentation presents as runnable commands
  (`README*.md`, `docs/*.md`, `docs/en/*.md`) against the real CLI
  surface (the `COMMANDS` table plus `command` catalog ids and aliases).
  It lists documented-but-nonexistent verbs (`stale`) and real verbs
  never referenced (`undocumented`); with no documentation the check is
  skipped.

The report also carries `summary` with `{ok, warnings, failures}`
counts: it separates pure warnings from failed checks, so a consumer
can tell "everything passed with warnings" from "something failed"
without interpreting `status` (`needs-attention` still applies whenever
warnings exist).

## Limits

- None of this is a serializable transaction: the `apply`
  re-verifications bound the window, they do not eliminate it.
  Coordinating concurrent writers remains the operator's
  responsibility.
- Hashes prove bytes, not provenance or identity; a file with content
  identical to the generated one is considered the harness's.
- The plain bundle does not encrypt or authenticate the package: the
  manifest allows verifying internal integrity, not authorship. The
  encrypted layer (445) adds confidentiality and authentication over that
  same bundle; see "Encrypted backups and encrypted custody" above.
- Uninstall does not touch the project's Git, branches, tags or
  history; nor files outside the enumerated set.
