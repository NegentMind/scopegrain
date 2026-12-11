<!-- translated-from: docs/lifecycle.md @ 2026-11-23 -->
# Product lifecycle

> English translation of the canonical Spanish document
> (`../lifecycle.md`). The Spanish version prevails.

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
overwritten. `config.json` is reported but stays out of the write set:
the configuration belongs to the project, it is not a refreshable
resource. A destination that appears between the preview and the apply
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

Reconcile never touches: `config.json` (even though it lives under
the generated root), root-level files (`AGENTS.md`, `CLAUDE.md` and
any destination without a parent directory), destinations that are
links or directories, internal plan collisions and anything not
produced by the generator. When the config lives at the project
root, root-level generated files (`instructions.md`,
`discovery.json`, `task-contract.md`) are not reconcilable either:
at the root there is no way to tell generated bytes from foreign
ones. The apply result reports `reconciled` (with the original
conflict reason) alongside the remaining `conflicts`.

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

## backup

`prepareBackup(ctx, {destination})` produces the export manifest: the
config file, its sibling `discovery.json` and `catalog.json` (catalog
snapshot) files, plus every regular file under the seven declared
`paths.*` (includes `state/` with `workspace.json`, `journal/` and the
ownership sidecars), minus the plain-bundle exclusions described in the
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
plus the `files/<rel>` tree. The sibling encrypted-backup task (445)
will wrap this same bundle (age preferred); the manifest's internal
format does not change.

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
- Backups do not encrypt or authenticate the bundle: the manifest
  allows verifying internal integrity, not authorship.
- Uninstall does not touch the project's Git, branches, tags or
  history; nor files outside the enumerated set.
