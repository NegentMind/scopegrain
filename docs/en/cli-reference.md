<!-- translated-from: docs/cli-reference.md @ 2026-12-30 -->
# CLI surface reference

> English translation. The canonical Spanish document is
> [`../cli-reference.md`](../cli-reference.md); the Spanish text prevails if they diverge.

Reference for the `scopegrain` binary verbs that `doctor`'s
`docs-cli-drift` check reported as
undocumented. The full command table comes from `scopegrain --help`;
this document covers lifecycle, owned records, catalog resource
recovery and the catalog aliases resolved at dispatch.

## Derivation: verb → home document

The table below covers every surface verb without its own section in
this document. Each verb spelling derives from the canonical table
`src/cli/surface.mjs` (`COMMAND_SPECS`), the same source that feeds
`scopegrain --help`; the destination is the document that documents it
and where the operator finds its syntax and contract. Verbs with their
own section keep that section in this document.

| Verb | Home document |
|---|---|
| `inspect` | [capability-map](../capability-map.md) |
| `workspace show` | [onboarding](../onboarding.md) |
| `workspace init` | [onboarding](../onboarding.md) |
| `workspace register` | [onboarding](../onboarding.md) |
| `journal list` | [journal-recovery](../journal-recovery.md) |
| `journal show` | [journal-recovery](../journal-recovery.md) |
| `journal recover` | [journal-recovery](../journal-recovery.md) |
| `journal compact` | [journal-recovery](../journal-recovery.md) |
| `journal legal-hold place` | [journal-recovery](../journal-recovery.md) |
| `journal legal-hold list` | [journal-recovery](../journal-recovery.md) |
| `journal legal-hold release` | [journal-recovery](../journal-recovery.md) |
| `vantadb status` | [vantadb](../vantadb.md) |
| `vantadb get` | [vantadb](../vantadb.md) |
| `vantadb search` | [vantadb](../vantadb.md) |
| `vantadb list` | [vantadb](../vantadb.md) |
| `vantadb reinforce` | [vantadb](../vantadb.md) |
| `vantadb recall` | [vantadb](../vantadb.md) |
| `vantadb context` | [vantadb](../vantadb.md) |
| `vantadb distill` | [vantadb](../vantadb.md) |
| `vantadb sync-memory` | [vantadb](../vantadb.md) |
| `capture create` | [captures](../internal/captures.md) (minimal section below) |
| `capture show` | [captures](../internal/captures.md) (minimal section below) |
| `note create` | (minimal section below) |
| `note show` | (minimal section below) |
| `note list` | (minimal section below) |
| `note links` | (minimal section below) |
| `note search` | (minimal section below) |
| `task create` | [task-workflow](../task-workflow.md) |
| `task authorize` | [task-workflow](../task-workflow.md) |
| `task reassess` | [task-workflow](../task-workflow.md) |
| `task link-suggest` | [task-workflow](../task-workflow.md) |
| `task link` | [task-workflow](../task-workflow.md) |
| `task unlink` | [task-workflow](../task-workflow.md) |
| `task disposition` | [task-workflow](../task-workflow.md) |
| `task note` | [task-workflow](../task-workflow.md) |
| `task step` | [task-workflow](../task-workflow.md) |
| `task transition` | [task-workflow](../task-workflow.md) · daily walkthrough and `--evidence` format: [daily-task-flow](daily-task-flow.md) |
| `specification create` | [record-ownership](../internal/record-ownership.md) |
| `specification show` | [record-ownership](../internal/record-ownership.md) |
| `design create` | [record-ownership](../internal/record-ownership.md) |
| `design show` | [record-ownership](../internal/record-ownership.md) |
| `outcome create` | [record-ownership](../internal/record-ownership.md) |
| `outcome show` | [record-ownership](../internal/record-ownership.md) |
| `methodology check` | [methodology](../internal/methodology.md) |
| `catalog list` | [workflows](../internal/workflows.md) |
| `catalog select` | [workflows](../internal/workflows.md) |
| `catalog check` | [workflows](../internal/workflows.md) |
| `catalog legacy` | [workflows](../internal/workflows.md) |
| `catalog legacy-show` | [workflows](../internal/workflows.md) |
| `skills index` | [skills-manifest](../skills-manifest.md) |
| `skills status` | [skills-manifest](../skills-manifest.md) |
| `skills list` | [skills-manifest](../skills-manifest.md) |
| `skills show` | [skills-manifest](../skills-manifest.md) |
| `skills search` | [skills-manifest](../skills-manifest.md) |
| `dist extension-deactivate` | [distribution](../internal/distribution.md) |
| `plan list` | [workflows](../internal/workflows.md) |
| `plan show` | [workflows](../internal/workflows.md) |
| `artifact add` | [workflows](../internal/workflows.md) (minimal section below) |
| `artifact list` | [workflows](../internal/workflows.md) (minimal section below) |
| `artifact show` | [workflows](../internal/workflows.md) (minimal section below) |
| `host manifest` | [native-hosts](../native-hosts.md) (minimal section below) |
| `capture proposals` | [captures](../internal/captures.md) |
| `capture review` | [captures](../internal/captures.md) (minimal section below) |

### capture create / capture show / capture review — minimal section

Syntax (from `COMMAND_SPECS` in `src/cli/surface.mjs`):

- `capture create --project PATH [--config REL] --input FILE [--apply]`
- `capture show UUID --project PATH [--config REL]`
- `capture review --project PATH --input FILE [--apply]`

Full contract and examples in [captures](../internal/captures.md).

### note create / note show / note list / note links / note search — minimal section

Syntax (from `COMMAND_SPECS` in `src/cli/surface.mjs`):

- `note create --project PATH [--config REL] --input FILE [--apply]`
- `note show UUID --project PATH [--config REL]`
- `note list --project PATH [--config REL]`
- `note links UUID --project PATH [--config REL]`
- `note search TEXT --project PATH [--config REL]`

A note is an owned record sibling of capture: the closed input
`{title, body, areaIds, tags?, links?}` is created in one two-event
journal operation (note + ownership sidecar) under
`<paths.memory>/notes/<id>.json`, just like capture under `captures/`.
`create` previews by default (`mode:"dry-run"`, writing nothing) and
only `--apply` commits. `links` (`{kind, id}` with kind
`see|supersedes|duplicateOf|blocks`) must name existing proven notes;
a dangling target fails closed. Free text (title, body, tags) passes
the shared ingest secret scan (task 446) before persistence: a hit
returns `SECRET_INGEST_BLOCKED` with the pattern tag only. `list`
returns proven notes newest first and unproven files as `malformed`
(never adopted); `search` is a case-insensitive local substring over
title/body/tags — semantic search stays with `vantadb sync`. `links`
resolves the outbound links and inbound references of one proven
note. The equivalent MCP surface is `note_create`/`note_get`/
`note_list`/`note_search`/`note_links` with the same
preview/`apply:true` discipline.

### artifact add / artifact list / artifact show — minimal section

Syntax (from `COMMAND_SPECS` in `src/cli/surface.mjs`):

- `artifact add KIND --input FILE [--apply]`
- `artifact list KIND`
- `artifact show KIND UUID`

Full contract and examples in [workflows](../internal/workflows.md).

### host manifest — minimal section

Syntax (from `COMMAND_SPECS` in `src/cli/surface.mjs`):

- `host manifest --project PATH --host NAME [--surface X]`

Full contract and examples in [native-hosts](../native-hosts.md).

## Surface stability

- **Stable:** every verb documented in this document (and in the
  `scopegrain --help` table) keeps its invocation form, its JSON output
  keys and its exit-code contract while the major version does not change.
  Changing any of the three is a breaking change (`CHANGELOG.md` note +
  version bump).
- **Experimental:** verbs absent from this document, and any field marked
  as such in its section, carry no stability guarantee across minor
  versions.
- The complete public compatibility and deprecation policy —the stable
  surface beyond these verbs (MCP tools, record reading and
  `core`/`advanced` catalog `id`s) and how obsolescence is retired—
  lives in the
  [product contract](../internal/en/product-contract.md#public-compatibility-and-deprecation-policy);
  on conflict over compatibility promises, that section prevails over
  this one. The operating summary of the pre-1.0 freeze, deprecation window
  and 1.0 exit criteria lives in the
  [deprecation policy](deprecation-policy.md) (ADR 0014).
- Count numbers (verbs, MCP tools, catalog entries) are informational: the
  authoritative source is `scopegrain --help` and the live registry, not
  fixed figures in prose.

Common conventions (source: dispatcher `src/cli.mjs` and canonical table `src/cli/surface.mjs`):

- All output is JSON on stdout; errors are JSON on stderr. The exit
  code is 2 for `INVALID_ARGS` (usage errors: unknown flag, extra
  positional, malformed value), 1 for any other failure and 0 on
  success. Verbs with their own contract reserve semantic codes on
  the success path (`task gate`: 2 deny, 3 require-gate;
  `verify run --fail-on-error` propagates the child code) — a
  usage-error 2 stays fail-closed for those consumers.
- Mutating verbs show a read-only preview (`mode: 'dry-run'`) unless
  `--apply` is passed; `--apply` is create-only and never overwrites,
  merges or reinitializes.
  Documented exception: the `dist` local-registry verbs
  (`extension-register`, `extension-activate`, `extension-deactivate`,
  `bundle-mount`, `bundle-unmount`, `preset-register`) mutate the
  registry immediately — bounded non-destructive appends/flips
  (duplicates conflict with `CONFLICT`), not file-tree mutations.
- Preview by default for bounded-effect verbs: `helper install`,
  `report save`, `task activate`, `task deactivate`, `task doc`,
  `journal checkpoint` and `savepoint save` write nothing without `--apply`; without the flag
  they return `mode: 'dry-run'`, `applied: false` and a `plan` with the
  exact effect (path, pointer, content change or pending-operation
  count). `journal checkpoint` is detailed in
  [journal-recovery](../journal-recovery.md); the rest, in their
  sections.
- `--yes` and `--force` do not exist: confirmation is always explicit.
- `--project PATH` autodetects: without the flag the CLI walks up from
  the cwd to the first `.scopegrain/config.json` (bounded at 10 levels
  or the filesystem root). An explicit flag always wins, and with no
  marker at all the error is the historical `INVALID_ARGS`. `init` is
  the exception: it names the directory to initialize, is never
  inferred, and requires the flag. `--config REL` selects an
  alternate config. An empty `--project` (`--project=`) is
  `INVALID_ARGS` before any context or catalog resolution: an empty
  path is never read as the cwd, and `--help` does not mask it.
- GNU flag syntax: `--flag=value` is equivalent to `--flag value`
  (a boolean flag given `=value` is `INVALID_ARGS`), and `--` ends
  flag parsing — what follows counts as positionals.
- A single-dash token is always a flag, never a positional: an unknown
  short flag (`-x`) is `INVALID_ARGS` instead of degrading to a
  positional (previously `task show -x` resolved `-x` as an ID). Only
  `-h`, `-v` and `-V` are declared; `--` remains the escape hatch for
  leading-dash positionals.
- A command family without a subcommand does not guess:
  `scopegrain <family>` is `INVALID_ARGS` and the message enumerates that
  family's valid subcommands
  (`<family> requires a subcommand; valid: …`); with an unknown
  subcommand the message is
  `unknown subcommand '…' for <family>; valid: …`. Both lists derive from
  the canonical table, not from a hand copy.
- An unknown flag does not always fail immediately: the error is
  deferred so an explicit `--help` wins (`cmd --help --typo` prints that
  verb's help). Structurally broken argv — missing or empty value,
  `--yes`/`--force` — does fail at once: help never masks a malformed
  command line.
- `<verb|family> --help` (or `-h`) prints bounded brief help by default;
  `--full` shows the enriched payload and `--brief` is the explicit
  default (see "CLI help: brief by default and `--full`"). An unknown
  command with `--help` falls back to the global table.
- An operator-supplied input document resolving outside the resolved
  project root — `--input`, `--baseline`, `--answers`, `--evidence` or
  `--assessment` on a project-bound verb, or the positional `FILE` of
  `journal verify-anchor` when a project is bound (`--project`, or
  `--config` with a detected root) — emits an
  `INPUT_OUTSIDE_PROJECT` warning on stderr **before dispatch** (also when
  dispatch later fails): advisory defense-in-depth, never a block;
  TEMP inputs from the operator's own tooling keep working. Operator
  exceptions (no project bound, contained project-relative reads and
  toolchain paths) are the single list in `docs/security.md`.
- Integer flags (`--limit`, `--tail`, `--timeout`, `--top-k`,
  `--cursor`, `--revision`, `--index`, `--since-sequence`,
  `--token-limit`, `--port`, `--structure-debounce`) require a
  non-negative decimal; anything else is `INVALID_ARGS`, never `NaN`.
- `context` and `workflow` accept `--fields CSV` (top-level key
  projection of the resulting packet) and `--compact` (single-line
  JSON); every other verb rejects them with `INVALID_ARGS`.
- Interactive prompts (`init` without `--answers`/`--defaults`) go to
  stderr: stdout never carries anything but the result JSON.

### JSON input, uniform envelope and structured errors

- Every verb with `--input` accepts three equivalent sources: `--input FILE`, `--input -` (stdin bounded by the document limit) and `--data JSON` (inline document; mutually exclusive with `--input`). `--print-template` prints the verb template or schema guide without reading input or writing; on `task create` it emits a template with the `methodology` block when the configured mode is not `manual`.
- `MALFORMED_JSON` reports structured `line`, `column` and `position` (plus the message); `REVISION_MISMATCH` reports `expectedRevision` and `actualRevision`. `task show` and `scopegrain context` expose `nextSteps` (state, revision, permitted actions, next states and missing ACCEPT evidence), derived from the same predicate as `task check-action`.
- Task mutations (`meta`, `note`, `step`, `link`/`unlink`, `disposition`, `authorize`, `reassess`, `repair`, `transition`) return the same envelope in preview and apply: `{mode:'dry-run'|'applied',applied:boolean,task}` (CLI and MCP); CLOSE adds `document` and `activeTask:null`.
- `task list` is bounded by default: on non-TTY stdout it returns summary rows `{id,title,state,priority,updatedAt}`; a TTY without `--summary` or `--fields` including `tasks` returns full records, and `--summary` forces summary rows in both cases. Read one task in full with `task show`. `--limit`/`--cursor` paginate stably and always declare `total`/`returned`/`nextCursor`.
- The CLI `scopegrain context` fallback includes `mcpParity` (effective profile resolved from `SCOPEGRAIN_MCP_TOOLS` or `full`), same as the MCP tool `scopegrain_context`, and `hostGates.opencode` (`configured`, `installed`, `status`, `files`, `missing`, `installCommand`) with the read-only state of the optional OpenCode gate that doctor reports in the `opencode-gate` check.
- The catalog alias for `report-status` is `workflow-status`; the former `status` was renamed to avoid colliding with the MCP name `scopegrain_status` (doctor). The catalog/adapter test fails if an alias collides with a top-level CLI verb or a `scopegrain_*` name.
- `verify run --evidence FILE` is an explicit preview/apply exception: after an approved journaled run it writes (or extends, including `mkdir`) the derived v2 evidence file without requiring `--apply`; every other mutation keeps the dry-run default.

Error-code families (orientation list — the envelope is always
`{error:{code,message,retryable}}`; the canonical command table and
usages come from `scopegrain --help`):

| Family | Meaning |
|---|---|
| `INVALID_*`, `MALFORMED`, `UNKNOWN_KEY` | Rejected input, flag or document shape |
| `NOT_FOUND`, `*_NOT_FOUND`, `INPUT_NOT_FOUND` | Missing resource, record or file |
| `CONFLICT`, `*_CONFLICT`, `INIT_CONFLICT`, `CAS_MISMATCH`, `REVISION_MISMATCH`, `STATE_CONFLICT` | State/version collision; of live codes only `REVISION_MISMATCH` and `WRITE_FAILED` carry `retryable: true` (`CAS_MISMATCH`/`STATE_CONFLICT`/`JOURNAL_BUSY` are declared but not emitted) |
| `READ_FAILED`, `WRITE_FAILED`, `INVALID_PATH`, `DOCUMENT_TOO_LARGE`, `INPUT_TOO_LARGE` | Disk access or size problems |
| `GOAL_LOG_TRUNCATED` | The readable window of `goals.jsonl` does not cover the log: operations that resolve goal ids (`goal create` with `parentGoalId`, `goal transition`, `goal update`) fail closed instead of answering a false `INVALID_ID` |
| `WORKSPACE_*`, `JOURNAL_*` | Workspace enrollment and journal kernel |
| `SESSION_*` | Bounded sessions (budget, revision, schema) |
| `APPROVAL_*` | Approval records (CAS, state, schema) |
| `CATALOG_*`, `BUNDLE_*`, `HASH_MISMATCH`, `REMOTE_CATALOG_UNSUPPORTED` | Catalog, bundles and the `dist` mounted layer |
| `VERIFY_*` | Verification commands (approval, cwd, executable, timeout) |
| `VANTADB_*`, `BRAIN_*` | VantaDB backend and brain channel |
| `METHODOLOGY_REQUIRED`, `INTERACTIVE_REQUIRED`, `HOST_*` | Methodology, interaction and host gates |
| `INTERNAL` | Any unclassified failure — reportable as a defect |

An `INTERNAL` does not leak paths or implementation detail in the
`message`: the raw exception text is appended only when the operator
asks for it with `SCOPEGRAIN_DEBUG=1` in the environment. Without that
opt-in the envelope stays stable and public; with it, it becomes a
diagnostic aid. It is not a parser option: it is an environment
variable and does not change the exit code.

A CLI module or command load failure (for example a transient
`SyntaxError` in a dependency during a concurrent edit) is reported as
`code: "INTERNAL"` with a safe, actionable message: `module load
failed: <relative module> (<type>: <short detail>); the Scopegrain CLI
could not load this module - fix the installation, then run
scopegrain doctor or restart the host`. It carries no absolute paths
or stack. The generated gate bridge propagates that detail as `gate
exited 1: ...` and stays fail-closed (deny/block), distinguishable from
a normal denial.

## CLI help: brief by default and `--full`

`scopegrain <verb> --help` and `scopegrain <family> --help` answer in
**brief** mode by default; `--brief` is the explicit default and `--full`
shows the enriched help. `--brief` and `--full` are mutually exclusive
(`INVALID_ARGS`). Token budgets use the shared deterministic heuristic
(`utf8-bytes/4` over the pretty-printed JSON) and every payload declares
its `budget` (`mode`, `maxEstimatedTokens`, `estimator`):

| Payload | Maximum budget (estimated tokens) | Content |
|---|---|---|
| `scopegrain <verb> --help` (brief) | 300 | `command`, `mode`, `usage`, `description`, `flags`, `required`, `advanced`, `budget`, `hint` |
| `scopegrain <verb> --help --full` | 1500 | All of the above plus `requiredFlags`, `flagDetails`, `inputSchema`, `example`, `exitCodes`, `output` and `notes` |
| `scopegrain <family> --help` (brief) | 300 | `family`, `mode`, `usage`, `description`, `count`, `subcommandNames`, `budget`, `hint` |
| `scopegrain <family> --help --full` | 4000 | All of the above plus `subcommands`/`commands` with the family's enriched entries |
| `scopegrain --help` (global brief) | 800 | `mode`, `usage`, `commandCount`, `familyCount`, `families`, `budget`, `hint` |
| `scopegrain --help --full` (global) | 20000 | Complete verb table, `notes`, `dailyFavorites`, `intentions`, `advancedCommands` |

The global `scopegrain --help` follows the same brief-by-default contract;
`--full` returns the complete table and guide sections. Tests pin the size
and that the ES/EN documentation declares the same limits.

## Lifecycle

Internal detail of each `prepare`/`apply`: `../lifecycle.md`
(`src/core/lifecycle.mjs`).

### adopt

`adopt --project PATH [--config REL] [--apply]`

Detects an already-initialized project and reports what adopting it
would bind: resolved config, existing workspace enrollment, journal
state and `issues`; the report ends in
`status: 'adoptable' | 'attention'`. With `--apply` it performs **only**
workspace enrollment when the report is `adoptable`, the workspace is
missing and the config resolved; it never reinitializes or overwrites.

### backup

`backup --project PATH --to REL [--config REL] [--apply]`

Exports the config, the adjacent `discovery.json` and every regular
file under the declared `config.paths` into `<dest>/manifest.json` +
`<dest>/files/<rel>`. `--to` must be a project-relative path that does
not overlap any source. On `--apply` every source is re-read and
re-hashed; anything that changed since the preview is skipped
(`skipped`) instead of being exported under a stale hash.

### restore

`restore --project PATH --from REL [--apply]`

Restores a bundle created by `backup`: validates `manifest.json`,
verifies each payload's sha256 and classifies every entry as
`create`/`skip`/`conflict`. `--apply` creates only absent targets;
identical ones are skipped and diverged ones are reported as
conflicts, never merged. It does not require `--config`: it operates
on the project root.

### uninstall

`uninstall --project PATH [--config REL] [--apply]`

Enumerates and deletes **only** files provably owned by the harness:
the config, byte-identical generated files (or ones pinned by the
catalog snapshot) and files under `paths.state`. On `--apply` each
candidate is hash re-verified before deletion; anything diverged or
changed is reported in `leftBehind`, never deleted. Emptied harness
directories are removed bottom-up; the project root is never touched.

## Journal: external anchors and pilot telemetry

Signed checkpoints and `journal verify` are documented in
[journal-recovery](../journal-recovery.md). The following two pairs are
create-only external artifacts derived from the journal: preview is the
default and neither writes without `--apply`.

### journal rotate-key

```text
scopegrain journal rotate-key --project PATH [--config REL] [--apply]
```

Rotates the journal Ed25519 signing key without invalidating history: the
new generation lives under `integrity/keys/` and the rotation record —
signed by the previous key — is published under `integrity/rotations/`.
Earlier checkpoints still verify with their original key through the
authenticated lineage; rotation is refused when the active key does not
continue the last checkpoint's chain. Dry-run by default; writes only with
`--apply`.

### journal export-anchor / journal verify-anchor

```text
scopegrain journal export-anchor --project PATH [--config REL] [--apply]
scopegrain journal verify-anchor FILE [--project PATH] [--config REL] [--fail-on-error]
```

`journal export-anchor` takes the latest valid signed checkpoint and builds a
self-contained JSON artifact carrying the checkpoint, its Ed25519 signature,
the public key that verifies it and the closed canonicalization instructions.
`--apply` creates `<paths.state>/integrity/anchor-<checkpointSeq>-<timestamp>.json`
without overwriting divergent content. The copy must be moved to independent
media to have external evidentiary value.

`journal verify-anchor` validates `FILE` offline: closed shape,
`checkpointDigest`, the public-key `keyId` fingerprint and the signature over
`canonicalJSON(checkpoint)`. It does not require a project; when `--project`
is passed it adds the prefix cross-check against the bound local journal
(`external-anchor`: the local checkpoint at the anchor's seq must keep the
anchored digest/chainHead/headSequence/keyId; legitimate advancement after
the anchor does not break the cross-check).
`--fail-on-error` turns an invalid artifact into exit 1. The full contract
and trust boundary are in [verification](../internal/en/verification.md#external-journal-anchor).

### journal export-telemetry / journal verify-telemetry

```text
scopegrain journal export-telemetry --project PATH [--config REL] [--apply]
scopegrain journal verify-telemetry FILE [--fail-on-error]
```

`journal export-telemetry` aggregates pilot state into a minimized,
pseudonymized artifact: states, counts, sequences, hour buckets and journal
aggregates; never titles, paths, snapshots, prompts, free text or raw UUIDs.
The dry run prints the complete artifact for review. `--apply` creates
`pilot-export/telemetry-<window>-<digest>.json` in the project root (outside
`.scopegrain/`); re-exporting unchanged state is a no-op and a divergent
destination exits with `CONFLICT`.

`journal verify-telemetry` validates the artifact offline against its embedded
schema and recomputes `contentDigest`; it detects editing or corruption but
does not authenticate the participant or the honesty of the source state. The
allowlist and submission procedure are in
[pilots/telemetry-export](../internal/en/pilots/telemetry-export.md).

## Governed formal-binding migrations

`migration` artifacts repair one exceptional case: a legacy V3 task still
in `PLAN`, still pristine and without formal references may receive its
first `specId`/`designId`/`scenarioRefs` binding under content-bound
approval. They are not a generic rebinding mechanism: any previous formal
reference, verification/review evidence, transition, terminal disposition
or plan membership invalidates the migration.

### migration create

```text
scopegrain migration create --project PATH [--config REL] --input FILE [--apply]
```

`--input` is a closed JSON document:

```json
{
  "taskId": "UUID",
  "expectedTaskRevision": 0,
  "specId": "UUID",
  "designId": "UUID",
  "scenarioRefs": [
    { "requirementId": "R1", "scenarioId": "S1" }
  ],
  "areaIds": ["workspace-area-UUID"],
  "reason": "human reason for the repair",
  "references": ["optional/path"]
}
```

Required keys: `taskId`, `expectedTaskRevision`, `specId`, `designId`,
`scenarioRefs`, `areaIds` and `reason`. `scenarioRefs` must be explicit,
non-empty and present in the specification; it is normalized to the spec's
canonical spelling. `areaIds` must be authorized by the enrolled workspace.
`methodology` is the optional complete replacement assessment; when omitted
the artifact uses `change: "preserve"`. A replacement must preserve
`request`, `intent` and `authorization` exactly, resolve what is needed to
classify as `sdd`, and cannot use `blocked`, `light` or `read-only` routes.
`references` is optional artifact metadata.

`create` derives the current task snapshot and spec/design digests; it never
accepts them from input. Before writing it validates the complete typed
contract, expected CAS revision, pristine state, absence of an owned-task
sidecar, containment of task scope in approved spec scope, absence of open
questions and current `approved` spec/design approvals. History may contain
non-transition bookkeeping (`created`, `meta-update`, `authorized`,
`reassessed`) — required to repair legacy assessments/authorization — but any
transition or unknown event invalidates migration. Approval of the migration
artifact itself cannot be required during `create` because it does not exist
yet; it is mandatory during `apply`.

Without `--apply` the command returns `mode: "dry-run"`, `applied: false`,
the validated artifact and create-only `files`; it creates neither a lock
nor a file. With `--apply` it creates
`<paths.plans>/migrations/<uuid>.json` without overwriting. Repeating the
same creation while the state remains valid reuses a semantically and
deterministically identical artifact (`reused: true`, `created: 0`, `noop`)
instead of accumulating duplicates; divergent artifacts are never repaired
or merged. Validation is repeated under the creation lock before writing.

### migration list / migration show

```text
scopegrain migration list --project PATH [--config REL]
scopegrain migration show --project PATH UUID [--config REL]
```

Bounded read-only inspection. `list` returns `migrations` and `malformed`;
`show` returns the complete artifact plus the same applicability report.
Stored-contract validity is separated from current state:
`application.status` is `pending` when the migration can be applied,
`applied` when journaled lineage already proves application, or `blocked`
with `issues` when the artifact remains valid but current state no longer
permits application.

### migration apply

```text
scopegrain migration apply --project PATH UUID --revision N [--apply]
```

`--revision N` is the exact CAS revision observed by the artifact
(`data.task.observedRevision`); no semantic overrides exist. Without
`--apply` the command returns the byte-exact plan of the single journaled
event (`operation: "update"`, `sourceKind: "task-migration"`, hashes,
revisions and postimage bytes) without acquiring locks or writing. With
`--apply` it requires an individual `approved` approval of the migration
artifact itself, revalidates spec/design/scenarios/scope/pristine state in
the journaled path and updates the task through CAS. Retrying an already
committed migration with the same lineage returns
`alreadyApplied: true`/`status: "unchanged"` without incrementing the
revision; lineage, digest, approval or revision divergence fails closed.

Minimum operator flow:

```text
scopegrain migration create --project . --input migration.json
scopegrain migration create --project . --input migration.json --apply
scopegrain approval target --project . --input target.json
scopegrain approval create --project . --input approval.json --apply
scopegrain approval answer --project . --input answer.json --apply
scopegrain migration apply --project . MIGRATION_UUID --revision 0
scopegrain migration apply --project . MIGRATION_UUID --revision 0 --apply
```

Frequent migration-specific errors: `MIGRATION_TASK_NOT_PRISTINE`,
`MIGRATION_BINDING_DRIFT`, `MIGRATION_APPROVAL_REQUIRED`,
`MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_PLAN_MEMBERSHIP`,
`MIGRATION_DATA_MALFORMED`, `INVALID_SCENARIO_REFS` and
`REVISION_MISMATCH`.

## Owned records

### approval show

`approval show --project PATH DIGEST`

Returns the stored approval record whose id is the sha256 digest
`DIGEST`. Read-only: validates the shape, rejects symlinks and requires
the content id to match the filename.

### approval answer

`approval answer --project PATH --input FILE [--apply]`

Answers an existing approval. The JSON input is a closed object
`{id, answer, expectedRevision, expectedTargetDigest, actor, comment?}`
with `answer` in `approve|reject|decline|custom|revoke`. The dry-run
returns the prospective record (`previousRevision`, `next`); `--apply`
revalidates the CAS (revision and target digest) under a lock before
rewriting the file. `revoke` is only valid from `approved`, and
answers on a non-`pending` record (or `custom`) require a non-empty
`comment`.

Batch mode: when the input carries `match` or `ids` (mutually
exclusive), it resolves a bounded set of `pending` approvals —
`{match:{kind?, artifactKind?, status:'pending'}|ids:[sha256...],
answer, actor, comment?}` with `answer` in
`approve|reject|decline|custom` (`revoke` stays single-shot). The batch
only answers what `policy/auto-approve.json` covers: a closed enum
`{schemaVersion:1, rules:[{id, target:{kind,artifactKind?}}]}` that
pre-authorizes targets by kind; an absent file or `rules:[]` covers
nothing (fail-closed). Each item reports `answer|answered`, `skipped`
(with `reason`: `not-covered-by-policy`, `not-pending:*`, `not-found`)
or `error`; the answered record stores its source rule in the history
comment (`rule:<id>`) and every item goes through the same locked CAS
as a single answer. At most `200` per batch.

### session show

`session show UUID` (with optional `--project PATH` and `--config REL`)

Returns the stored bounded session record with id `UUID`. Read-only:
validates the file shape and that the internal id matches.

### session create / session record

`session create --task UUID --limit N [--token-limit N] [--apply]`
`session record UUID --revision N --input FILE [--apply]`

`create` opens a bounded session (`schemaVersion` 2; stored v1 documents
stay readable and are promoted on record). The optional
`--token-limit N` flag declares a self-reported token budget (integer
>= 1; `null` when omitted). `record` appends an event
`{action, evidence, context?, tokens?}` where `tokens` is a closed
`{prompt, completion, total}` object of integers >= 0 with
`total === prompt + completion`. Tokens are caller-declared, never
observed: `tokenUsage.measures` is `self-reported-unverified`. The event
that reaches the budget is accepted (the declared consumption already
happened); an event that would push the stored sum above it, and any
record after the budget is reached, fail with
`SESSION_TOKEN_BUDGET_EXHAUSTED` — a stored document never exceeds its
own `tokenLimit`. `resume` and the `record` dry-run expose
`usage.tokenUsage` / `tokenUsage` with `reported`, `limit`, `remaining`,
`percent` (`null` without a budget) and `measures`.

### savepoint save / savepoint show

`savepoint save --project PATH --input FILE [--apply]`
`savepoint show [--project PATH] [--config REL]`

`save` stores a full continuity snapshot — `sessionId`, `activeTask`,
`hypotheses`, `pendingDecisions` and `nextStep` — at
`<paths.state>/savepoint.json`. It is not a patch: the first write creates
the chain and every later write supersedes it at revision+1 inside one
journaled CAS operation; prior images remain in the journal. Session/task
references are validated at write time and never revalidated on read (the
savepoint may outlive its session). `show` and the `context` packet adopt
the tip only when the declared committed operation proves byte-identical
bytes; tampering or missing proof degrades with a structured error, never
silent rewriting. Without `--apply`, `save` returns the `create|supersede`
mode and the prospective document.

## Declarative catalog selection

### catalog select

`catalog select [--project PATH] [--config REL] [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME...]]`

Resolves an ECC-compatible preset (`--profile`, default `core`) and the
optional `--with` components (comma-separated list; `family:*` expands the
whole family) over the live catalog: the workspace snapshot with
`--project`, the installation without it. It is read-only and returns
`profile`, `capabilities`, `tiers`, `counts` (`total` plus a `kind`/`tier`
breakdown), context `bytes` and `entries` (`kind`, `id`, `tier`).
Resolution is dependency-closed and bounded by this catalog: an unknown
preset or an undeclared component fails closed with `INVALID_ARGS`, never
falling back to a silent subset. References in the map declared by profile
documents are validated against the signed snapshot catalog before the
mounted and local layers are merged: those layers extend the catalog,
never the selection namespace.

Example: `node bin/scopegrain.mjs catalog select --project P --profile minimal --with capability:database`

`init --project PATH [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME...]]`
accepts the same flags in any mode (interactive, `--answers`, `--defaults`,
`--guided`) and persists the preset as `catalog.selection`
(`{profile, with[]}`) in the project configuration; an answers file may
declare it too. The initial mount projects only that selection
(`catalogFiles({selection})`), and `doctor`/`update` regenerate the plan
with the SAME persisted selection, so a minimal project reports no
perpetual upgrade. Without a declared preset nothing changes: the full
governed catalog is mounted and old configurations stay valid. `--with`
without `--profile` resolves the `core` preset. An unknown preset fails
closed; `catalog check` still validates the complete manifest.

### init --guided --personal

`init --project PATH --guided --personal [--apply]`

Adds the eight personal onboarding decision questions to the guided wizard
(roster and per-role permissions, model pins, plugins/style, sandbox, skill
scoring, memory and rotation, pipeline checkpoints and telemetry). Each
question lists 2-4 explained options and proposes a recommended default
derived from repository policy; an empty reply keeps the default and an
invalid option is asked again. It requires `--scope project` (the record is
part of the scaffold).

The answers are stored as a JSONL provenance record at
`<paths.decisions>/onboarding-personal.jsonl` (by default
`.scopegrain/decisions/`), with `family`, `choice`, `default`, `provenance`
(`default` or `explicit`), `source` (`guided` or `answers`) and `date` per
line. Personalization is also effective: the six configuration families
(`rosterPermissions`, `modelPins`, `pluginsStyle`, `sandbox`, `skillScoring`,
`telemetry`) persist validated in `config.personal`; `memoryRotation` and
`pipelineCheckpoints` persist in `.scopegrain/policy/personal.json` (with
optional `limits.memoryRotation`, `limits.budgetDefaults` and
`skillOverrides`). `paths.memory` and `versioning.memory` remain base init
questions. An `--answers` file may declare the optional `personal` object;
`--defaults` does not enable it. The record is append-only by convention: a
re-run with the same decisions is a noop and a different decision fails with
`INIT_CONFLICT` instead of rewriting the owner's decision. Nothing is ever
written to the legacy inventory or `.opencode/`.

## Catalog resource recovery

All four subcommands read the workspace snapshot and never download or
use external fallbacks: the byte source is always this installation at
the snapshot-pinned SHA (`src/core/resource-recovery.mjs`).

### resource search

`resource search [KIND] --project PATH [--query Q]`

Lists workspace-catalog entries filtered by `KIND`
(`command|agent|skill|rule|reference|profile|prompt|mcp`) and by a
substring query over id/description. Metadata only: it works even when
a resource body is missing on disk.

### resource diagnose

`resource diagnose KIND ID --project PATH`

Read-only health report for one installed resource:
`missing`, `invalid-form`, `legacy-unpinned`, `unreadable`,
`oversized`, `drift` (with `actualSha256`) or `healthy`, comparing the
content against the snapshot-pinned sha256. Non-healthy statuses
include `hint` (recommended action) and `suggestions`: a deterministic
ranking of up to 5 probable resources scored over catalog metadata
(id tokens, description, same kind, mode, bindings) with per-candidate
`reasons` declared. An unknown id still throws `CATALOG_UNKNOWN_ID`,
now naming the near matches in the message.

### resource restore-plan

`resource restore-plan --project PATH --input FILE`

Dry-run only: computes the restore plan for the input
`{kind, id, expectedCurrentHash}`. It yields `action: 'create'` only
when the target is absent and this installation's copy hashes to the
pinned SHA; `expectedCurrentHash` acts as a CAS over an existing
target and any divergence is `RESOURCE_RESTORE_CONFLICT`.

### resource restore

`resource restore --project PATH --input FILE [--apply]`

Same plan as `restore-plan`; without `--apply` it returns
`mode: 'dry-run'` and with `--apply` it creates the file only when the
revalidated plan is `create` (`action: 'noop'` when the target already
matches the pin).

## ECC resource conversion

### resource ecc-convert

`resource ecc-convert --project PATH --source DIR [--out FILE [--apply]]`

Dry-run conversion of a pinned ECC snapshot into Scopegrain resource entries.
The ECC tree is read as untrusted data (bounded reads, symlinks never
followed, executable payloads classified and never copied) and the classified
report is returned: counts (walked files, emitted ids, license-retained
pieces, placeholders, post-transform duplicates) plus the report sections
(excluded/conditioned 558 paths, translations, divergences,
only-non-canonical ids, cross-kind pairs) and the fail-closed errors. The live
workspace catalog supplies id-collision classes (the owner's P1-P4 answers are
the defaults). `--out FILE` names a project-relative destination for the
complete plan (entries, rendered files, rows, report) that the bundle-creation
step will consume; nothing is written without `--apply` and the file is
create-only. The converter never writes installation state and never executes
ECC content.

## Catalog aliases

Aliases are single-token verbs resolved at dispatch against the
catalog (`command/*` entries and `aliases` in
`resources/manifest.json`, mirrored in the workspace snapshot). Each
alias dispatches through the same path as `workflow COMMAND`: it
builds a read-only packet (canonical command + resolved resources +
profile) for a host to interpret; the harness never executes the
content. Common flags for every alias:
`--project PATH [--config REL] [--mode M] [--task UUID] [--host H] [--profile ID] [--interaction direct|guided] [--arguments TEXT] [--script PATH] [--full]`.

`--arguments`/`--script` feed the command's placeholder substitution
(`{ARGUMENTS}`/`{SCRIPT}`): when the body declares a token and no value
is supplied, resolution fails closed (`UNRESOLVED_PLACEHOLDER`) instead
of silently stripping it.

Lazy is the default posture: the packet does not inline resource
bodies — every `resources`/`contributedResources` entry carries
`{kind,id,description,path,sha256}` (no `content`, no composed preset
layers — hits are declared under `presets.deferred`) and the packet
exposes `hydrate` with the hydration channels (`catalog show KIND ID` /
`scopegrain_catalog_get`). The command and profile bodies stay full.
`--full` is the opt-in that inlines bodies for hosts without catalog
access; `--lazy` remains accepted for compatibility (it is the default)
and contradicting it with `--full` fails closed (`INVALID_ARGS`). An
explicit `lazy:false` in the programmatic API keeps the legacy inlining
contract.

`packet.posture` declares `{current: 'lazy'|'full', recommended: 'lazy'}`
— lazy is the recommended posture for hosts that can hydrate via
`catalog_get`. When the command's rendered body equals `content` (no
placeholders), the packet emits `command.sameAsContent:true` instead of
a second copy; `command.rendered` only appears when it differs
(consumers: `command.rendered ?? command.content`).

With `--task`, skills declared on `task.skills` auto-include into
`resources.skills` (task-typed routing, declared on
`packet.taskRouting`: `included` resolved ids, `skipped` ids not in the
catalog). Command-declared dependencies still fail closed; unresolvable
task ids are reported, never fatal. `taskRouting.suggested` additionally
declares the heuristic's candidates derived from task metadata (see
`task suggest`) — a pure trace, never entering the bucket by itself.

`packet.deep` declares the opt-in mounted-bundle layer:
`{available, mounted, bundles[], path:'bundles/'}` — entries carrying
`bundle` are deep resources whose bodies live under
`<configDir>/bundles/<bundle>/` and hydrate through the same channels.

| Alias | Canonical command | Modes |
|---|---|---|
| `backlog` | `triage-work` | `default` (default) |
| `ship` | `assess-release` | `default` (default) |
| `rollback` | `plan-recovery` | `default` (default) |
| `harness` | `audit-harness` | `default` (default) |
| `code-simplify` | `simplify-code` | `default` (default) |
| `codeGraph` | `analyze-structure` | `default` (default) |
| `cleanCA` | `review-change` | `default` (default), with parameter `focus: architecture` |
| `webperf` | `audit-web-performance` | `quick` (default), `deep` |
| `pipeline` | `plan-work` / `implement-task` / `coordinate-plan` / `report-status` | `plan` (default), `task`, `run`, `interactive` (guided) |


Level-0 intent shortcuts (pure aliases, no composition):

| Alias | Canonical command | Modes |
|---|---|---|
| `start` | `plan-work` | `default` (default) |
| `work` | `implement-task` | `default` (default) |
| `finish` | `verify-work` | `quick` (default) |
| `workflow-status` | `report-status` | `default` (default) |
| `handoff` | `coordinate-plan` | `default` (default) |
The `status` alias was renamed to `workflow-status` to avoid colliding with the MCP tool `scopegrain_status` (doctor); the catalog/adapter test fails if an alias collides with a top-level CLI verb or a `scopegrain_*` name.

Examples:

```text
scopegrain backlog --project .
scopegrain ship --project . --task <uuid>
scopegrain pipeline --project . --mode run
```

Other aliases declared in the catalog (`spec` -> `specify-change`,
`audit` -> `verify-work`/`review-change`/
`audit-project` by mode, `research` -> `investigate`/
`compare-options`) follow exactly the same mechanism. The catalog
command `amend-spec` amends a locked spec via a recorded impact
analysis; it is not a CLI verb.

### Imported ECC commands

The ECC conversion added catalog commands from `commands/` and the legacy
shims (reconciled inventory in the ECC conversion: every entry keeps its
pinned provenance). All declare only the `default` mode, without colliding
with native aliases, and dispatch as single-token aliases through the same
path as this section:

`aside` · `astra-review` · `auto-update` · `build-fix` · `checkpoint` · `claw` · `code-review`
`cost-report` · `cpp-build` · `cpp-review` · `cpp-test` · `docs` · `e2e` · `ecc-agent-sort`
`ecc-context-budget` · `ecc-devfleet` · `ecc-guide-command` · `ecc-issue-review`
`ecc-marketing-campaign` · `ecc-orch-add-feature` · `ecc-orch-build-mvp` · `ecc-orch-change-feature`
`ecc-orch-fix-defect` · `ecc-orch-refine-code` · `ecc-orch-review` · `ecc-plan-canvas`
`ecc-rules-distill` · `ecc-security-scan` · `ecc-skill-host-compat` · `ecc-token-card`
`ecc-ui-canvas` · `epic-claim` · `epic-decompose` · `epic-publish` · `epic-review` · `epic-sync`
`epic-unblock` · `epic-validate` · `eval` · `evolve` · `fastapi-review` · `feature-dev`
`flutter-build` · `flutter-review` · `flutter-test` · `gan-build` · `gan-design` · `go-build`
`go-review` · `go-test` · `gradle-build` · `harness-audit` · `hookify` · `hookify-configure`
`hookify-help` · `hookify-list` · `instinct-export` · `instinct-import` · `instinct-status` · `jira`
`kotlin-build` · `kotlin-review` · `kotlin-test` · `learn` · `learn-eval` · `loop-start`
`loop-status` · `model-route` · `multi-backend` · `multi-execute` · `multi-frontend` · `multi-plan`
`multi-workflow` · `orchestrate` · `plan` · `plan-prd` · `pm2` · `pr` · `project-init` · `projects`
`promote` · `prompt-optimize` · `prp-commit` · `prp-implement` · `prp-plan` · `prp-pr` · `prp-prd`
`prune` · `python-review` · `quality-gate` · `react-build` · `react-review` · `react-test`
`refactor-clean` · `resume-session` · `review-pr` · `rust-build` · `rust-review` · `rust-test`
`santa-loop` · `save-session` · `sessions` · `setup-pm` · `skill-create` · `skill-health` · `tdd`
`test-coverage` · `update-codemaps` · `update-docs` · `verify` · `vue-review`

## Structural discovery

### investigate --diff

`investigate --project PATH [--config REL] [--save] [--diff]`

With `--diff`, the semantic investigation is compared against the
recorded discovery evidence (`discovery.json` and the configuration) and
reports: fingerprint match/mismatch, added/removed/retained manifests
and lockfiles, content changed under an unchanged path set, added or
dropped stacks and commands, new host signals, stale decisions and
explanatory notes. `doctor` embeds this diff in its fingerprint warning
when the evidence changed, and `update --diff` attaches it as
`discoveryDiff` in the result before re-projecting generated files.

### init --repin

`init --project PATH [--config REL] --repin [--apply]`

Surgical re-pin of discovery evidence after legitimate repository
evolution (added/changed manifests or lockfiles). `init --apply` cannot
serve this case: its create-only plan conflicts on any customized
destination — AGENTS.md/CLAUDE.md carrying owner content outside the
managed region is the normal shape of a real adopter. `--repin`
rewrites only the harness-owned bookkeeping bytes — the `discovery`
block embedded in `config.json` and `discovery.json` itself —
preserving the other configuration fields (`verification.commands`,
hosts, paths, versioning), with possible JSON serialization
normalization. Dry-run by default: without `--apply` it reports
`repin: "preview"` with before/after fingerprints and writes
nothing; when the fingerprint is already current it reports
`repin: "noop"`. Incompatible with `--answers`/`--defaults`
(it re-derives nothing) and requires an initialized project
(`CONFIG_NOT_FOUND` otherwise).

### init --defaults: narrow hosts by default

`init --project PATH --defaults [--all-hosts] [--apply]`

`--defaults` host selection is narrow by default (task 540): repo host
signals, then user-global config hosts, then host CLIs detected on
this machine (the same PATH probe `doctor` reports), and when nothing
detects anything the declared minimum `generic`. Before, with no
signals, `--defaults` seeded all 14 known hosts (1471 planned files,
1304 under `integrations/`); now it seeds only the selected hosts and
their artifacts. `--all-hosts` is the explicit opt-in that restores
the broad 14-host set; it requires `--defaults` and, on an already
initialized narrower project, fails with `INIT_CONFLICT` instead of
being silently ignored. Interactive mode and `--answers` are
unchanged: the wizard still proposes its editable list and shows the
plan before writing.

### init --install-hooks

`init --project PATH --defaults --install-hooks [--apply]`

Explicit consent to project the configured hosts' hook-gate artifacts.
Without `--apply` it only previews; with `--apply` it installs only
project-local `hook-gate`/`hook-gate-bridge` files, never MCP, skills or
global host configuration. The result declares
`nativeGateInstall.hosts` with applied files, skips, warnings or a
per-host error; no installation is simulated.

### assess

`assess --input DIFF_FILE [--assessment FILE]`

Evidence-only risk classification over a unified diff. The core never
runs git: the operator produces the diff with their own tooling (e.g.
`git diff > out.patch`) and `assess` derives signals from paths, file
modes and added content. Deterministic JSON output: `risk`
(`passive|medium|high`), `reasons[]` with signal+path+detail,
`changed_paths`, `changed_lines` and `review_due` (`high_risk` |
`under_budget` | `passive`). Fail-closed: binary content, malformed
diffs or exceeded limits never lower the tier. With `--assessment` (a
methodology assessment JSON) it compares declared risk against the
derived tier and reports a `discrepancy` when the declaration under- or
over-states it. This is an input signal for the assessment — it neither
decides nor replaces it.

### structure scan / status / show

```
scopegrain structure scan --project PATH [--config REL] [--apply]
scopegrain structure status --project PATH [--config REL]
scopegrain structure show --project PATH [--config REL]
```

Bounded structural analysis of the project tree: file inventory,
LOC/bytes per language, imports, internal and external dependency edges,
fan-in/fan-out and heuristic complexity. It produces a deterministic
fingerprint used for change detection without rescanning.

- `scan` is a preview; `--apply` persists the index at
  `<paths.state>/cache/structure-index.json`. `init --apply` seeds it.
- `status` reports whether an index exists and whether the fingerprint
  is still fresh.
- `show` returns the persisted document (or `NOT_FOUND` when absent).
- `context` includes the freshness summary so the agent knows when to
  refresh before relying on the index.
- The packet also exposes `methodology` and `intake` (the project's
  `intake.mode`, `off` by default). The same packet is served over MCP
  by the read-only `scopegrain_context` tool.

- The walk honors the project-root `.gitignore` (that file only, no
  nested files or global excludes, git never executed): ignored paths
  stay out of the inventory and fingerprint, and changes in them do not
  mark the index stale. A missing, unreadable or invalid `.gitignore`
  keeps the walk's static exclusions.

It never reads secrets or binary contents, never executes project
commands, honors depth/entry budgets with warnings, and rejects
symlinks/junctions under the existing security boundaries.

## Automatic context rehydration (VantaDB)

When a VantaDB backend is enrolled, the projected project history is
injected automatically at both resume points — no manual CLI queries:

```
context --project PATH [--tail N] [--no-vantadb] [--no-structure] [--structure-debounce MS] [--timeout MS] [--fields CSV] [--compact] [--explain]
session resume UUID [--no-vantadb] [--timeout MS]
```

- `context` adds `vantadb`: a bounded `memory_search` (top_k 5, in the
  per-project namespace `l1/sg-<projectHash>`) over distilled L1
  memories, so the session-start packet carries verified, project-
  isolated episodic context.
- `session resume` adds `vantadb`: `memory_context` by `recordId` over
  the `sg-formal-v1-*` namespaces — every remotely projected journal
  event for that task.
- Both fail closed: without enrollment the field is
  `{ enrolled: false }`; a dead backend degrades to
  `{ enrolled: true, error: {...} }` without aborting the packet.
- `--no-vantadb` skips the backend spawn entirely; `--timeout MS`
  bounds the wait (15 s default).
- `--fields CSV` projects only the listed top-level keys
  (`--fields project,methodology` returns `{project, methodology}`) —
  meant for large packets where only a few sections are needed.
- `--compact` emits the JSON document on a single line (no indent),
  same as on `workflow`.
- `mcpParity` also travels in the CLI packet: effective profile resolved from `SCOPEGRAIN_MCP_TOOLS` (or `full`) and the complete `cliOnly` list, same as the MCP tool `scopegrain_context`.
- `--explain` adds `explain`: per-section provenance (source,
  selection rule, `estimatedTokens`), the applied flags and, with
  `--fields`, the requested/matched/unknown projection report. Opt-in
  debug layer — `tokenEstimate` figures do not cover it (equivalent to
  the MCP `explain` argument).
- `--no-structure` serves the persisted structural index without
  rescanning the tree (equivalent to the MCP `noStructure` argument).
- `--structure-debounce MS` is opt-in: within the `MS` window the
  structural freshness answer comes from a bounded cache
  (`<paths.state>/cache/structure-status.json`) instead of rescanning;
  it is the only write `context` can produce — best-effort, derived,
  and invalidated by any `structure scan|refresh`.
- The MCP tool `scopegrain_session_resume` applies the same
  record-level rehydration. The MCP surface is mostly read-only
  (49 of 79 tools); its 30 local write tools mutate only project
  records, dry-run by default with explicit `--apply`; only
  `scopegrain_verify_run` launches a previously approved local
  executable via literal argv, without a shell (see capability map).

## Operational memory, goals and metrics

Bounded append-only JSONL logs under `paths.memory`; field contract in
`resources/core/references/backlog-format.md` and task verbs in
`docs/en/task-workflow.md` (`task meta|disposition|note|step`,
`task list --backlog`).

### memory add / memory list

```text
memory add --project PATH --log lessons|outcomes|progress --input FILE
memory list --project PATH --log lessons|outcomes|progress|goals|activity|gate-decisions [--tail N]
```

`add` validates the entry against the per-log closed schema (lessons
`{topic?,text,ref?,taskId?}`, outcomes `{taskId,outcome,skills[]}`,
progress `{taskId,title,result,outcome?,verifyRuns?,...}`, where `outcome` is
`ok|fail` and `verifyRuns` are the UUIDs of the verification runs backing the
evidence, without repeats) and appends it; `list` returns the
latest `tail` entries (default 50, max 1000) plus malformed lines. The
`goals` and `activity` logs are read-only here: goals enter through
`goal *` and retroactive activity through `activity record`.

Logs larger than the configured document cap are read as a bounded tail
window, so an oversized log never breaks session start; the result marks
`truncated: true`. On append, an active segment that already exceeds the
cap rotates whole into `paths.memory/archive/` — immutable and never
deleted — so a single log file does not grow without bound. Rotation is
best-effort: a busy file defers it and the append still succeeds.

### memory proposals

```text
scopegrain memory proposals --project PATH [--min N] [--tail N]
```

Suggestive read-only surface — it never writes rules or memory. It
groups `lessons` entries by normalized topic (untopiced entries group
by exact text); a recurrent group (`--min`, default 2) with no covering
rule emits a `promote` proposal carrying `suggestedRule` (id + content
ready to save and feed to `rule propose --input`), and a group matching
an active/proposed rule emits `merge` with the still-uncovered lessons
as evidence. Identical texts dedupe into one evidence row carrying
`occurrences`; the same text repeated across different groups is
reported under `duplicates`. Groups below the threshold or already
promoted (every entry refs the rule) appear under `suppressed` with the
reason. Evidence is capped at 10 rows per proposal
(`evidenceTruncated` flags it; the draft keeps every text); a `ref`
only counts as covered in the exact `resources/<tier>/rules/<id>.md` form. If
the suggested id collides with a non-promotable rule (e.g. archived),
the proposal reports `conflict` and suggests an alternative
`lesson-<hash>` id. Deterministic: `proposalId` derives from content;
no dates — a rejected proposal reappears with the same id, which the
owner can use to track the decision externally. `source.skipped`
counts JSON-valid but structurally invalid entries (no `text`),
separate from parse-level `malformed`. `scopegrain_memory_proposals`
exposes the same result via MCP.

### goal create / goal list / goal show / goal transition / goal update

```text
goal create --project PATH --input FILE
goal list --project PATH
goal show --project PATH ID
goal transition --project PATH ID --to STATUS
goal update --project PATH ID --revision N --input FILE [--apply]
```

Meta-level objectives: `{id,title,description?,status,horizon?,metrics?}`
records in `goals.jsonl`; latest entry per `id` wins. Tasks link via
`task.goalIds`. `create` requires `title` and generates the UUID;
`transition` re-appends the current entry with the new status.

`goal update` changes ONLY the measurement fields of an existing goal:
the `--input` file is an object with a non-empty subset of `metrics`,
`successMetrics` and `guardrails` (same shapes as `create`; `metrics`
accepts `null` or an array of non-empty string labels or metric objects,
at most 64 items; `successMetrics`/`guardrails` accept `null` to clear on
the CLI/core — the MCP schema accepts the lists and omits them to keep). Any other key (`title`, `status`, `id`, `priority`...)
is rejected with `UNKNOWN_KEY`: unlisted fields are NOT touched and are
copied verbatim into the new entry. `--revision N` is required and does
CAS on the derived `revision` token (0 at creation, +1 per re-append;
visible in `goal list`/`goal show`): if another transition or update
wrote first, the write fails with `REVISION_MISMATCH` instead of losing
the update. Without `--apply` it only previews the plan (validating the
patch shape); with `--apply` it persists and returns the updated goal
with its new `revision`. MCP `scopegrain_goal_update` runs the same core
verb.

`goal list` (and `GET /api/goals`, MCP `scopegrain_goal_list`) returns
`{goals, malformed, truncated, tail}`. `goals.jsonl` is read WHOLE — active
segment plus every rotated archive segment — latest-per-id across segments
(no 1000-line cap): `truncated` only declares that a segment exceeds the
readable byte window (past cap + one maximum line) or that the archive
listing itself was bounded (`tail` is kept for compatibility). Operations
that need the WHOLE log to resolve an id never read absence as
non-existence: with `truncated: true` they answer `GOAL_LOG_TRUNCATED`
(`goal create` with `parentGoalId`, `goal update` and `goal transition`), and the action
is to compact the log below the window and retry. The context packet
(`scopegrain context`) lists non-terminal goals
(open/proposed/active/at-risk/verifying/stalled) with their status. In the
same packet, `tasks.ready`/`tasks.blocked` are capped at 25/20 rows by
default, with `readyTotal`/`blockedTotal` and the `readyTruncated`/
`blockedTruncated` flags always declared (`explain` declares it;
`total`/`open`/`byState` are never trimmed). MCP
`scopegrain_goal_transition` accepts the same nine V2 states as the CLI.

Optional V2 fields (closed shape, each validated only when present):
`successMetrics` `[{name,operator:lt|lte|eq|gte|gt,target,current?,
source?}]`, `guardrails` (each element a non-empty string or the same
metric shape), `priority` `p0|p1|p2|p3`, `deadline` ISO
`YYYY-MM-DD[THH:mm]`, `modality` `milestone|continuous`, `parentGoalId`
UUID of an existing goal (hierarchy), `linkedPlanKeys` `[slug]`
(format-only — plan existence is verified where ctx is available),
`notes` string. `status` widens to
`open|proposed|active|at-risk|verifying|achieved|stalled|abandoned|dropped`
— legacy values stay valid with no migration. `transition` preserves all
V2 fields on re-append.

`goal show ID` derives the progress rollup (read-only, nothing
persists): tasks linked via `task.goalIds`, plans linked (the members'
`planKey` plus `linkedPlanKeys` — each reports its `derivedStatus` and
percent, or `{error}` when missing), a per-state `counts` histogram,
`percent` progress, evaluated `successMetrics` (`met: true|false|null`
— absent `current` or mixed types do not evaluate) and `health`
`on-track|at-risk|null` when a `deadline` exists (past and incomplete ->
`at-risk`; 100% or still open -> `on-track`).

### metrics

`metrics --project PATH [--usage [--days N] [--tail N]]`

Aggregates derived on read (nothing precomputed on write): counts by
state/backlog/type/priority/disposition, verification and first-try
rates, close-time p50/p95/p99 and per-skill ok/fail rates. With
`--usage` it adds the `surfaceUsage` section: per-CLI-command and
per-MCP-tool use derived only from already-recorded signals
(gate-decisions, activity, the remaining worklogs and committed journal
events), windowable via `--days`/`--tail`, classified
`core|occasional|never` under thresholds declared in the report. No
recorded signal distinguishes the CLI verb from the MCP tool sharing a
core, and read-only verbs leave no trace: zeroes mean "no attributed
signal in the window", never proven non-use.

`--usage` also adds the opt-in OpenCode plugin signal and the `opencode`
section: with `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` in the OpenCode process, the
plugin registers `tool.execute.before`/`tool.execute.after` and
`session.hook("context")` and writes bounded lines (at most 2000 lines /
262144 bytes, line <= 512 bytes) to
`<paths.state>/cache/opencode-usage.jsonl` with `kind` (`tool`|`context`),
`mcp|cli|native` surface, tool name, active task (UUID or `null`),
`durationMs` and `contextBytes` (UTF-8 bytes of system+messages+tools, not
tokens), never prompts, inputs, commands or secrets.
`reader.opencodeUsageLog` declares `status`, `entries`, `malformed` and
`hint`; recognized `mcp`/`cli` tools are attributed with the
`opencode-usage-log` signal and unrecognized names stay as orphans.
Code Mode (`execute`) and shell command classification is an in-memory
heuristic. It is best-effort: a write failure never breaks the gate or tool
calls. Host LLM token consumption stays in OpenCode's `opencode.db`/session
store and is not read or invented here.

### report save / report list

```text
scopegrain report save --project PATH [--apply]
scopegrain report list --project PATH [--tail N]
```

`save` runs the live doctor report and persists it create-only under
`paths.reports` as `<ISO>-status.json`; `list` enumerates saved reports
newest-first (default 50). Preview by default: without `--apply` it
returns the exact `rel` that would be created plus the report
`status`/`summary`, without writing or creating the directory.

### activity record

```text
scopegrain activity record --project PATH --input FILE [--apply]
```

Retroactively registers work done outside the task lifecycle as
**bookkeeping evidence**, never as actionable work: writes an entry to
the `activity` log (`<state>/memory/activity.jsonl`), surfaced via
`context`, the API, MCP and the VantaDB runtime. A retroactive record
cannot honestly produce the evidence `ACCEPT`/`CLOSE` require, so the
default behavior **creates no tasks** — the workflow policy has no legal
transition for them.

Link resolution, in order: (1) explicit `taskId` links to that task;
(2) without `taskId`, the active-task pointer (`SCOPEGRAIN_TASK` or
`<state>/active-task`) links automatically — evidence lands on real
work; (3) with no pointer the entry lands `taskId: null` — "evidence
beats linkage": a corrupt pointer degrades to `linkWarning` without
losing the record. Opt-in `record: "task"` preserves the legacy
behavior (`type: ops` task in PLAN) for manual calls that do want an
actionable item.

Input: `{kind: action|commit|note, title, summary?, ref?, files?,
taskId?, author?, methodology?, record?}`. Only with `record: "task"`
and under gated methodology modes it synthesizes a **declared**
assessment (authorized by the actor - never a fabricated approval).

### hooks install / hooks uninstall

```text
scopegrain hooks install --project PATH [--apply]
scopegrain hooks uninstall --project PATH [--apply]
```

Installs/removes a managed block in `.git/hooks/post-commit` that calls
`activity record` after every commit (auto-registration of out-of-loop
commits). Idempotent, never rewrites user hook content and never breaks
a commit (always exits 0).

### hooks halt / hooks resume (declarative kill switch)

```text
scopegrain hooks halt --project PATH [--gate] [--reason TEXT] [--apply]
scopegrain hooks resume --project PATH [--apply]
```

Inserts/removes a marked `preAction` rule (`id:"scopegrain-halt"`,
`when:{action:"*"}`) in the install root's `policy/hooks.json`. `halt`
blocks every action (`then:"block"` by default, `--gate` uses
`require-gate` for a soft halt); `resume` removes it. Atomic under a
verified lock, idempotent (identical rule or absence -> `changed:false`),
invalidates the policy cache on write, and records an `activity` line
(`kind:"policy-halt"`) in the project's worklog as the audit trail.
Without `--apply` returns `mode:"preview"`.

### worktree create / worktree list / worktree remove / worktree sync

```text
scopegrain worktree create NAME --project PATH [--branch NAME] [--base REF] [--path DIR] [--task UUID] [--plan KEY] [--apply]
scopegrain worktree list --project PATH [--config REL]
scopegrain worktree remove NAME|PATH --project PATH [--apply]
scopegrain worktree sync NAME|PATH --project PATH [--apply]
```

Pure-git linked-worktree management: it never creates host sessions.
`create`/preview adds a new branch (or reuses an existing `--branch`)
in a sibling directory of the canonical checkout (`<canonical>-<NAME>`
by default; an explicit `--path` is allowed only outside the repo
tree). Mutating operations run under a verified lock in the git common
dir (`scopegrain-worktree.lock`) and preview without `--apply`.
`remove` refuses (`WORKTREE_BLOCKED`) with uncommitted changes or
associated active work (`--task` / `--plan` recorded at create; task
state is re-read from the operational store). The worktree inherits the
canonical checkout's untracked `.opencode`: symlink on POSIX, copy on
Windows (documented degradation: symlinks need privilege); a tracked
`.opencode` arrives with the checkout and is never touched. `sync`
refreshes that mirror and reports ahead/behind against the recorded
base branch (local refs, no fetch). Without git on PATH the surface
degrades with an explicit `GIT_NOT_FOUND`; it is never invoked through
a shell.

### tools list / tools show / tools register / tools remove / tools discover

```text
scopegrain tools list --project PATH [--config REL]
scopegrain tools show ID|NAME --project PATH [--config REL]
scopegrain tools register --entry FILE --name N --purpose P --project PATH [--config REL] [--apply]
scopegrain tools remove ID|NAME --project PATH [--config REL] [--apply]
scopegrain tools discover --project PATH [--config REL] [--apply]
```

Project tools registry: a closed, versioned JSON manifest at
`<configDir>/tools/tools.json` (`.scopegrain/tools/tools.json` by default).
Each entry declares `{id, name, purpose, entry, sha256, language?, createdAt,
updatedAt}`: `entry` is a project-relative path (validated with
`resolveInside`) and `sha256` is the hash of the real file content, computed
by the harness on every registration or refresh — the caller never supplies
the hash. `register` rejects duplicate names and missing or linked entries,
and previews by default; `remove` takes an id or name and also previews;
`show` adds the live entry status (`entryStatus.changed`). `discover`
read-only scans `paths.scratch/scripts` and the project `scripts/` for
executable extensions (`.mjs`, `.js`, `.py`, `.ps1`, `.sh`) and separates
unregistered entries from registered ones whose hash changed; with `--apply`
it registers the former (basename-derived name, purpose `discovered`) and
refreshes the latter. A name conflict is reported as `name-conflict` and
never overwrites. The registry is inert: nothing registered is executed.

## SDD cycle (spec-kit extraction waves)

### task activate / task active / task deactivate

```text
scopegrain task activate --project PATH ID|SLUG [--apply]
scopegrain task active --project PATH
scopegrain task deactivate --project PATH [--apply]
```

Every task carries a monotonic `NNN-` slug derived from the title. The
active-task pointer resolves `SCOPEGRAIN_TASK` (env) before the
`<state>/active-task` file; a tampered pointer fails closed. Preview by
default: without `--apply`, `activate` resolves the task (same
`NOT_FOUND` gate as the write path) and returns the destination pointer,
and `deactivate` reports the pointer and whether it was set, without
touching the file.

### task converge / task analyze / task checklist

```text
scopegrain task converge --project PATH ID|SLUG [--record]
scopegrain task analyze --project PATH ID|SLUG
scopegrain task checklist --project PATH [ID] (--input FILE [--apply] |
  ID --key CHK### --status S --revision N [--text NOTE])
```

`converge` compares the real state against spec/design/plan/tasks and
emits typed findings with a verdict; `--record` persists a create-only
convergence record. `analyze` produces the cross-artifact report with
severities and coverage. `checklist` manages reviewer-owned `CHK###`
artifacts (create-only, CAS, gated in converge). Checklist items still
`pending` or `fail` also block `REVIEW -> ACCEPT` directly
(`ACCEPT_CHECKLIST_OPEN`) — the gate is universal, independent of
methodology mode; `pass` and `na` never block. An unreadable or
malformed checklist file blocks too: `converge` emits it as a
`CHECKLIST_MALFORMED` finding (blocking severity) and the ACCEPT gate
counts it among the blocking `checklist finding(s)`, naming the first
finding's code. That includes parseable JSON without a valid identity
(missing `id`/`taskId` UUID or `title`): with no attributable `taskId`
the record cannot be silently discarded for any task, so it surfaces as
a global `MALFORMED`. Without an ID, `task checklist` returns
`{checklists, malformed}` (the same semantics as the API store scan):
malformed files are listed with file and typed error, sorted by
filename — a blocked operator never sees an empty list hiding the
cause. Findings order is likewise sorted-filename order, so the gate's
`first:` is deterministic.

### task archive / task restore

```text
scopegrain task archive --project PATH [--state CLOSE,ABANDON] [--id UUID[,UUID]] [--apply]
scopegrain task restore --project PATH (ID | --id UUID[,UUID] | --all) [--apply]
```

`task archive` moves terminal task `.json`/`.md` pairs to
`<archive>/tasks/` (default `.scopegrain/archive/tasks/`, sibling of
`paths.tasks`) with an `<archive>/manifest.json` manifest (state, source,
size and `sha256`) and a verified backup under `<archive>/backups/<runId>/`.
Preview by default; `--apply` persists. Only terminal states are accepted;
destination conflicts fail with `ARCHIVE_CONFLICT`, invalid manifests with
`ARCHIVE_MALFORMED`. `task restore` requires id/`--id`/`--all`, verifies
manifest hashes (`ARCHIVE_INTEGRITY`), rejects live collisions
(`RESTORE_CONFLICT`) and previews by default. Base readers exclude archived
tasks; use `task list --include-archived`, `metrics --include-archived`,
`task show` or the detail API to audit them. See
[task workflow and evidence](task-workflow.md#native-archiving-of-terminal-tasks).

### task doc

```text
scopegrain task doc --project PATH ID [--apply]
```

Renders the task's human-readable Markdown document at
`<paths.tasks>/<uuid>.md` (front matter with id, state, revision and
timestamps; sections for contract, scope, methodology, dependencies,
steps, verification, review, notes and history), with headings and
labels following `config.locale`. Preview by default: without `--apply`
it renders and diffs in memory against the existing file — same
renderer, same target path and same `NOT_FOUND` gate as the write path
— and returns `{taskId, path, changed}` without writing. The write is
idempotent: identical content does not rewrite the file.

### task suggest

```text
scopegrain task suggest --project PATH ID|SLUG [--limit N] [--action A]
scopegrain task suggest --project PATH ID|SLUG [--action A] --record [--agent ID] [--skills a,b] [--phase STATE] [--apply]
```

Suggestive task-type -> capability heuristic (`scopegrain_task_suggest`
in MCP): scores catalog skills against the record's `type`/`title`/
`contract`/`scope` and returns ranked candidates with declared `reasons`
(`type:bug~debug`, `title:…`, `scope:…`). Catalog skills carry a
`core`/`advanced`/`experimental` tier; the default proposal is core-only
and the response envelope declares the active `tiers` plus each
candidate's `tier`. Skills already declared on `task.skills` are excluded
and echoed under `declared`. By default it is read-only: it never writes
`task.skills` or injects into packets — declaration stays explicit.

The same response includes `selection`: the closed action→agent+personalized
skills map (`plan`, `task-file`, `implement`, `debug`, `review`, `research`,
`security`, `test`, `docs`, `release`, `performance`, `frontend`,
`migration`, `integration`, `ops`). The action is inferred from task
metadata or forced with `--action`; `selection` declares `action`,
`actionSource` (`inferred`/`explicit`/`fallback`), `matchedSignals`,
`agent`, `skills` (with `tier` and `reasons: ["action:<action>"]`),
`missing`, and declared metadata (`declaredAgent`/`declaredSkills`). See
[selection by action](../internal/en/action-selection.md). `--limit` only bounds the
heuristic skill ranking; the action map is fixed.

The `--record` persistence route requires an explicit selection
(`--agent ID` and/or `--skills a,b`; the heuristic never self-records) and
writes through `task meta` in a single CAS mutation: sets `agentRole` when
`--agent` is given, unions `task.skills` when `--skills` is given, and adds
auditable notes `SKILLS_CARGADAS[<phase>]` (per-skill justification:
`action:<action>` from the map, `heuristic: <reasons>` from the ranking, or
`manual-selection`) and `AGENTE_SELECCIONADO[<phase>]` (action mapping or
`manual-selection` when it differs). Unknown agent or skills fail with
`INVALID_ARGS`. `--phase` is a lifecycle state of policy/workflow.json; it
defaults to the task's current state. Previews by default; `--apply`
persists.

### task repair

```text
scopegrain task repair --project PATH ID --revision N --clear verification,review --reason TEXT --actor NAME [--apply]
```

Bounded recovery route for records wedged by invalid stored evidence
(`TASK_MALFORMED` on `verification`/`review`): re-reads the record without
validating the evidence, clears ONLY the `--clear` fields that actually fail
validation (never valid evidence; a mixed `--clear` naming a valid field
fails writing nothing), requires CAS on `--revision` and appends an
`evidence-repair` history entry with `actor` and `reason` (fields keep the
order requested in `--clear`). Previews by default; `--apply` persists. The
MCP tool `scopegrain_task_repair` runs the same core semantics (same typed
validation; dry-run by default, `apply: true` persists and answers the
`{mode, applied, task}` envelope). It does not repair titles or contracts:
task content is immutable after creation. If the current revision is
unknown, a wrong `--revision` answers `REVISION_MISMATCH` reporting the
record's real revision. Owned-store records (sidecar at
`<paths.state>/record-ownership/task/<id>.json`) fail closed with
`OWNED_TASK_REPAIR_UNSUPPORTED` on preview and `--apply` alike, without
touching a single byte: the legacy writer cannot advance the ownership
chain.

### plan stories / specification clarify / constitution

```text
scopegrain plan stories --project PATH KEY
scopegrain specification clarify --project PATH --input FILE [--apply]
scopegrain constitution show|set --project PATH [--input FILE]
```

`stories` renders `tasks.md` per user-story (`T###`, `[P]`, phases).
`clarify` records dated, create-only clarification sessions on the spec.
`constitution` manages the versioned constitution (semver + complexity
tracking). The resulting `constitution.json` is the machine-readable
source of truth (version, principles, history); the `constitution.md`
companion of the `constitution` rule carries reasons and the
principle-to-rule mapping, and the JSON prevails on version/statement
conflicts.

### helper install / helper list

```text
scopegrain helper install --project PATH --input FILE [--apply]
scopegrain helper list --project PATH
```

Installs project-local helper scripts with a manifest (declarative
contract; the harness never executes them). `list` enumerates and
verifies integrity. Preview by default: without `--apply` it returns the
install plan validated against the manifest without writing
destinations.

## Distribution (dist)

Declarative distribution machinery: `file://` catalogs only — a remote
URI is `REMOTE_CATALOG_UNSUPPORTED`, never a download.

```text
scopegrain dist run --project PATH --input FILE [--no-resume]
scopegrain dist stack --project PATH --input FILE
scopegrain dist compose --project PATH --input FILE
scopegrain dist validate --project PATH --input FILE
scopegrain dist bundle-validate --project PATH --input FILE
scopegrain dist bundle-install --project PATH --input FILE [--apply]
scopegrain dist bundle-mount --project PATH ID
scopegrain dist bundle-unmount --project PATH ID
scopegrain dist bundle-uninstall --project PATH ID [--keep-files] [--apply]
scopegrain dist mounted-list --project PATH
scopegrain dist extension-register --project PATH --input FILE
scopegrain dist extension-list --project PATH
scopegrain dist extension-activate|deactivate --project PATH ID
scopegrain dist extension-remove --project PATH ID [--apply]
scopegrain dist preset-register --project PATH --input FILE
scopegrain dist preset-list --project PATH
scopegrain dist preset-remove --project PATH ID [--apply]
scopegrain dist pack --project PATH --source DIR --out FILE
```

`run` executes declarative workflows whose steps may only name
whitelisted harness primitives (`task.transition`, `methodology.check`,
`converge.evaluate`, `converge.record`, `analyze.task`,
`checklist.mark`, `checklist.findings`, `noop`); never shell nor
third-party binaries. Step `args` are closed per op: an unknown key is
rejected at document validation instead of being silently dropped. In
`task.transition`, `verification` and `review` map onto the transition
DTO and `evidence` is a legacy alias for `verification` — declaring both
is ambiguous and rejected. Atomic checkpoints under
`<state>/workflow-runs/` allow resuming without re-running completed
steps. `stack` merges local
catalogs by priority. `compose` applies `replace|prepend|append|wrap`
layers. `validate`/`bundle-validate` check submissions (slug id, semver,
mandatory sha256 pinning on remote sources).

`bundle-install` (input `{bundle, sources:[{uri,priority}]}`) copies the
required `file://` sources under `<configDir>/bundles/<id>/` — bounded
(256 files / 16 MiB / 32 depth levels), create-only, idempotent
re-install, content-addressed provenance in `provenance.json`; pinned
sha256 is verified before copying.

`bundle-mount` registers the installed bundle's typed entries in
`<configDir>/mounted-catalog.json`, a layer `loadWorkspaceCatalog`
merges after snapshot validation: each entry confined to `bundles/` and
sha256-verified on every load. Re-mounting the same bundle refreshes;
collisions with snapshot ids or other bundles are `CONFLICT`.
Directory-type sources mount the kind's conventional file (`SKILL.md`,
`AGENT.md`, ...); entries without a main file are reported in
`unmounted`, never guessed. `bundle-unmount` removes only that bundle's
entries. `bundle-uninstall` unmounts and deletes only files still
matching provenance — divergent bytes land in `leftBehind`;
`--keep-files` deletes nothing. Provenance tampered to point outside the
bundle directory fails `MALFORMED`. `bundle-uninstall`,
`extension-remove` and `preset-remove` follow the same
preview/`--apply` contract as `bundle-install`: without `--apply` they
return `mode: 'dry-run'` with the plan (entries to unmount,
`deleteCandidates`, registry record to delete) validated against current
state — `NOT_FOUND`/`CONFLICT` surface in the preview, not only at
write time.

Presets declare `overrides:[{target, op, content}]` where `target` is
`'*'`, `'<kind>/*'` or `'<kind>/<id>'` and `op` is `replace`, `prepend`,
`append`, `wrap` (with `{{BODY}}`) or `replace-section` (with
`selector`, a lowercase heading anchor: replaces the section body, not
the heading nor same/higher-level sections; empty content removes the
body; a missing heading is a no-op). They apply to projected resources
in the workflow packet (ascending priority, last wins) and the trace is
declared in `packet.presets.applied`. `preset-remove` deletes a
registered preset.

Extensions follow the lifecycle `registered -> active <-> disabled`:
`extension-activate` validates that the `contributes` (`<kind>/<id>`)
exist in the workspace catalog before activating; an `active` extension
contributes its declared resources to the workflow packet
(`packet.contributedResources` + trace in `packet.extensions.applied`).
`extension-remove` requires `disabled` state — no silent teardown. All
registry mutations (`extensions.json`, `presets.json`, `bundles/`,
`mounted-catalog.json`) serialize under a verified `dist.lock`. Mounted
resources are first-class consumers: `host activate` projects them as
native bridges through the same pipeline as snapshot resources — their
`resourcePath` points inside `<configDir>/bundles/<id>/`, and `doctor`
treats the mounted layer as an overlay (never an `upgradeAvailable`
signal).

`host parity --project . [--hosts CSV]` compares the canonical resource
sets each selected host would project (activation plan, read-only) via
each bridge's `source:` frontmatter. It reports per-host `coverage`,
`drift` (resources absent from a host that does emit that kind — a
projection-bug signal) and `structural` (absences where the host emits
no resource of that kind at all, e.g. codex with no `agent/*`). Hosts
with surfaces (antigravity) are compared by the union of their declared
variants.

`dist selftest --project PATH` exercises the full distribution cycle
(discovery → validate → dry-run → install → mount → unmount →
uninstall) against a fixture generated inside the project and always
removed afterwards. Returns `{ok, steps[]}` with each step
pass/fail — local diagnostics, no telemetry. Mutations leave a trail in
`dist-journal.jsonl` (CAS via `previousSha256`/`newSha256`); with an
enrolled workspace the registry write also goes through the journal
kernel (`journaled: true`).

`dist journal --project PATH [--tail N] [--registry R] [--op O] [--id I]`
reads that trail in bounded fashion: returns `{entries, corrupt, chain}`
where `chain` verifies the per-file CAS property
(`previousSha256[n] == newSha256[n-1]` for the same `rel`) — `valid`,
`broken@<revision>` or `empty`. Corrupt lines are reported in `corrupt`,
never aborting the read.

`dist pack` packages a source directory into a deterministic POSIX ustar
tarball: identical input bytes produce identical output bytes (mtime 0,
uid/gid 0, normalized modes, name-sorted entries, no machine-local
fields). It is the publishable-artifact path; distribution remains
local-only — there is no remote feed.

### policy/hooks.json — declarative example

```json
{"schemaVersion": 1,
 "hooks": {"before": {"*": [{"id": "log", "description": "notice"}]},
           "after": {"implement-task": [{"id": "check",
             "description": "verify"}]}}}
```

The real shape is `{hooks: {before|after: {<commandId>|'*': [{id, description,
command?}]}}}`: phase first, command second — the inverse produces
`POLICY_MALFORMED`. Each entry requires `id` + `description`; `command`
is optional.

`before`/`after` hooks are projected into `packet.hooks` as advisory data
for the host; the harness never executes them.

The optional `preAction` key is the bounded executable layer: closed
`when` conditions over task metadata, evaluated by the runtime inside
`evaluateTaskActions`, with declared effects — `block` prunes the action
from the permitted set (real denial), `require-gate` keeps it but flags
it on `gated` (the host must obtain approval), `record` only annotates.
Never argv, never scripts: conditions and effects are data.

```json
{"schemaVersion": 1, "hooks": {},
 "preAction": [{"id": "gate-large-scope",
   "when": {"action": "edit", "scopeOver": 9},
   "then": "require-gate",
   "reason": "scope above 9 needs approval"}]}
```

`when.action` is an action name or `*`; `when.stateIn` a task-state list;
`when.scopeOver` an integer (strict `>` over `task.scope.length`);
`when.skillsMissing` a skill list — matches if the task lacks any;
`when.scopeOverlapIn` a task-state list — cross-task condition: matches
when another task in one of those states declares a scope entry that
overlaps this task's (equal or directory containment). The task itself is
excluded; an empty scope declares no write region and never overlaps.
Matched peer ids are traced as `with` on the applied entry.
`when.dataClassificationIn` a level list
(`public|internal|confidential|pii`) — matches when the task's effective
classification (its own, or the parent plan's when the task declares
none) is in the list; an unclassified task never matches. The ladder is
monotonic: `task meta` cannot lower that effective value without
`approvalRef` of a registered approval (see `docs/en/task-workflow.md`).
Matching entries are traced on `packet.actionHooks.applied` and
`task check-action`/`scopegrain_check_action` expose `actionHooks` + `gate`.

### task gate / host gate — native interception channel

```text
scopegrain task gate --project PATH ID|SLUG|- ACTION [--path PATH] [--host HOST]
scopegrain host gate --project PATH --host NAME [--shell cmd|posix|powershell|pwsh] [--min-risk medium|high|critical]
```

`host gate` and `host activate` accept `--min-risk medium|high|critical` for
the opt-in tool-risk hold (task 370): the installed bridge reflects that
`minRisk` and the explicit flag wins over
`.scopegrain/policy/tool-risk.json` (see [Native host projections](native-hosts.md)).
A value outside that set fails with `INVALID_ARGS` before planning writes.

`task gate` is the decision endpoint a host hook can call before an
action: it runs the full check (state + methodology + `preAction`) and
emits `{decision: allow|deny|gate, exitCode, check}` with the exit
contract `0` allow, `2` deny, `3` require-gate and `1` error —
fail-closed: any non-zero code must block the hook. `-` as the task
resolves `SCOPEGRAIN_TASK` then the active-task pointer.

`host gate` emits the read-only proposal wiring each host's documented
surface to the gate — the command itself installs nothing and the harness
never writes shared host configuration. For the three hosts with documented hook surfaces,
`init` also projects installable artifacts under `integrations/native/`;
the only installation path is the consented `host activate --gate-only --apply`. The
`init` output exposes them as `nativeGateOffers` with destinations, limits
and the exact activation `argv`; the offer itself installs nothing:

- `devin`: `.devin/hooks.v1.json` (`PreToolUse`, matcher
  `edit|write|multi_edit|notebook_edit` → `edit`) plus
  `.devin/scopegrain-gate-bridge.mjs`. The bridge emits `approve`/`block`;
  errors block because Devin does not block non-zero exits other than 2.
- `opencode`: project-local plugin `.opencode/plugins/scopegrain-gate.js`
  plus `.opencode/scopegrain-gate-bridge.mjs`. The `permission.evaluate`
  (primary) and `execute.before` (fallback) hooks forward every action or tool
  that is neither read-class nor a known host tool (`question`, `subagent`,
  todo, `skill`, `webfetch`, `websearch`...) to the bridge; the single
  `classifyHookTool` classifier decides edit/exec (exec delegates
  `edit`+`verify`). Known host tools stay ungated and are never blocked; only
  an unknown name fails closed. An `allow` does not weaken a pre-existing host
  `ask`, and gate `ask` never weakens host `deny`.
- `antigravity` App/CLI: `.agents/hooks.json` (`PreToolUse`, matcher
  `write_file|edit_file|replace_file_content|write_to_file` → `edit`)
  plus `.agents/scopegrain-gate-bridge.mjs`. The bridge always exits 0
  with `allow`/`deny`/`force_ask` because Antigravity ignores non-zero
  exits. The IDE surface is out of scope.
- `claude`: manual `hooks.PreToolUse` fragment (matcher `Edit|Write|
  MultiEdit|NotebookEdit` → `edit`) for `.claude/settings.json`.
- `codex`: `approval_policy = "on-request"` for `.codex/config.toml` —
  declarative, no gate call.
- `hermes`/`generic` and the rest: `documented-only`, no fragment — a
  native pilot remains required before any claim.

The proposal separates what actually decides with two fields.
`gateKind: 'executable'` means a hook invokes `task gate` and applies its
verdict; `gateKind: 'declarative'` means only host policy is declared and
the gate is never consulted; `gateKind: null` means no verified surface
exists and no fragment is emitted. `shell` (`'posix'` | `'cmd'` |
`'powershell'` | `null`) identifies the grammar the command was generated
in: it is machine-local, not portable across systems; by default no
PowerShell variant is emitted (only with an explicit `shell`).
`--shell cmd|posix|powershell` forces that grammar in the proposal
(`pwsh` is an accepted alias of `powershell`); without the flag the
rendering machine's platform inference is unchanged, and an unknown
value is a usage error (`INVALID_ARGS`) that emits no proposal. Per-host
detail in [native-hosts](../native-hosts.md).

The scope is edit-class and —where the host surface is wired—
exec-class (OpenCode wires edit+exec; Claude, as an experimental manual
proposal, also edit+exec; Devin and Antigravity edit only); network,
MCP and native UI actions are out of scope. The mechanism uses the project active task (or
`SCOPEGRAIN_TASK`), is not session-isolated for concurrent host sessions,
and is non-adversarial workflow control rather than a security boundary.
`interceptsNativeTools` stays `false` in the proposal: interception exists
only after consented activation and real host verification.

### verify * — supervised verification commands

```text
scopegrain verify list --project PATH
scopegrain verify add --project PATH --command CMD [--apply]
scopegrain verify approve ID --project PATH [--apply]
scopegrain verify discover --project PATH [--apply] [--approve]
scopegrain verify approve-discovered --project PATH [--all] [--apply]
scopegrain verify run ID --project PATH [--timeout MS] [--expect-exit N] [--expect-stdout PAT] [--expect-stderr PAT] [--evidence FILE] [--fail-on-error]
```

Full contract in `../verification.md`: nothing auto-approves or
auto-executes — `add`/`approve`/`discover` preview like every other
mutating verb, and `run` only executes an explicitly approved record as
literal argv (bounded, never a shell). `--fail-on-error` propagates the
child exit code (or 1 on timeout/signal) for CI. In an enrolled workspace,
`run` also journals `verify-run` evidence and returns `runEvidence`; only a
confirmed operation's `runEvidence.reference` can feed verification
`schemaVersion:2` (see `docs/internal/en/verification.md`).
`--evidence FILE` is the documented preview/apply exception: it writes that assembled v2 check
(`{verification:{schemaVersion:2,checks:[{command,cwd,status,evidence,verifyRun}]}}`)
to FILE, or extends it when the file exists (one check per run, never
duplicating the same runId); it requires a journaled run and fails with
`VERIFY_RUN_NOT_JOURNALED` otherwise.

Windows note: `.cmd`/`.bat` remain forbidden. As a bounded exception,
when `npm` or `npx` is pinned to Node's extensionless shim, `run` uses
neither a shell nor the batch wrapper: it internally rewrites execution
to the real `node_modules/npm/bin/npm-cli.js` or `npx-cli.js` entrypoint
through the current Node runtime. The result records `pinnedExe`,
`resolvedExe`, `resolvedArgv` and `shimRewrite`; when that mapping is not
a safe regular file it fails closed with `VERIFY_EXEC_REJECTED`. Other
package managers or shims receive no such exception.

### eval replay — deterministic regression floor

```text
scopegrain eval replay --project PATH --input FILE [--baseline FILE]
```

Re-runs the cases declared in a closed fixture
`{schemaVersion:1, id, cases:[{id, compile:{kind,opts?}, expect:[..]}]}`
by compiling the real artifact (`kind: 'context'` calls
`assembleContextPacket` with opts `{tail?, explain?}` — the floor is
deliberately narrow: nothing that calls out, writes caches or
depends on wall time is declarable, and replay always forces
`noVantadb` + `noStructure` and drops ambient `SCOPEGRAIN_TASK`;
`kind: 'workflow'` calls `buildWorkflowPacket` with
`{command, mode?, taskId?, host?, profile?, interaction?, arguments?,
script?, lazy?}` — `command` required) and evaluating per-case
expectations `{path, op, value?}` (`op` in `exists|eq|contains|regex|
gte|lte`; `path` is a dot path with numeric segments for arrays,
resolved over own properties only). `gte`/`lte` require a finite
numeric `value`; `regex` requires a valid pattern of up to 200
characters compiled at validation; `contains` over a string
requires a string `value` (no coercion); `eq`/`contains` over
arrays compare by JSON serialization (key-order sensitive on
objects). Each case reports `satisfied/total` + `failures[]` with
`expected`/`actual`/`found`; a compile or evaluation error reports
`error` (0 satisfied) without aborting the replay.

With `--baseline FILE` (a previous replay output — the
`kind:'eval-replay'` envelope and each `{id, satisfied}` entry are
validated) it adds `comparison`: per-case
`better|worse|same|new|dropped` from the `satisfied` counts, a
`summary` counting every verdict separately, and `overall` =
`worse` on any worse/dropped, `better` on improvements only, else
`same`. Fully deterministic and read-only — the stochastic LLM
judge stays external in `eval/llm-judge`. Canonical example:
`eval/replay-example.json`.

### eval * - local registry and auditable promotion gates

```text
scopegrain eval record --project PATH --input FILE [--config REL] [--apply]
scopegrain eval activate CANDIDATE --project PATH --evidence-ref REF [--config REL] [--apply]
scopegrain eval promote --project PATH --input FILE [--config REL] [--apply]
scopegrain eval rollback --project PATH --evidence-ref REF [--config REL] [--apply]
scopegrain eval registry --project PATH [--config REL]
```

`record`/`promote`/`activate`/`rollback` preview by default and write only
with `--apply`; `registry` is read-only. All state lives under
`<paths.state>/eval/` (`candidates/<sha256>.json`, `active.json`,
`audit.jsonl`) and is inert: no evaluator runs, no network or spawn, and
nothing is pushed into a runtime - the active pointer is local state the
caller reads explicitly.

`record` accepts a closed document
`{schemaVersion:1, config, traceRefs:[..], evidenceRefs:[..]}`. `config` is
canonicalized as key-sorted JSON (<= 1 MiB); references are trimmed, sorted
and deduped (1..100 refs, <= 4096 chars each; empty or whitespace-only
fails). The `id` is the hex SHA-256 of the canonical artifact
`{config, traceRefs, evidenceRefs}` and addresses the immutable candidate:
re-applying identical content is idempotent (`alreadyRecorded:true`) and a
tampered file or collision fails closed with `EVAL_MALFORMED`.

`activate CANDIDATE --evidence-ref REF` sets the single first active
baseline (if one already exists it fails with `INVALID_STATE`; use
`eval promote`) and records the `initial_activation` entry with its
evidence reference.

`promote` accepts a closed document
`{schemaVersion:1, candidateId, baselineId, seeds:[u64..],
measurements:{evaluator:"recorded-v1", scores:{<candidateId>:{<seed>:score}},
health:{<candidateId>:bool}}, policy:{minSamples, minMeanDelta, minWinRate},
evidenceRef}`. `seeds` are explicit paired seeds - non-negative safe
integers, unique, <= 10000; each seed requires the candidate and baseline
scores in that order (`scores` allows up to 20000 entries, finite in
[0,1]); `health` requires exactly one candidate-keyed boolean assertion
and it must match the promoted candidate. The policy is validated
(`minSamples` > 0, finite `minMeanDelta`, `minWinRate` in [0,1]) and the
computation is deterministic: `candidateMean`, `baselineMean`, `meanDelta`
and `winRate` (only strict wins `candidateScore > baselineScore` count; a
tie is not a win). Every threshold must pass: insufficient samples, low
mean delta or low win rate yield `passed:false` with descriptive
`failures[]` (not an error). The baseline must be the active candidate and
differ from the candidate. With `--apply`: a failed comparison persists the
evaluation as `promotion_rejected` without moving the active pointer; a
passed comparison with a healthy assertion promotes (`promoted`, updates
`active.json`); a passed comparison with an unhealthy assertion keeps the
active candidate and records `promotion_rolled_back`
(`healthCheckStatus:"unhealthy"`, `failures` with "post-promotion health
check returned false"). Health evidence is stored as the snapshot
`{schemaVersion:1, evaluator:"recorded-v1", candidateId, assertedHealthy,
sha256}` where `sha256` is the SHA-256 of the canonical snapshot without
the `sha256` field.

`rollback --evidence-ref REF` restores the candidate active before the last
activation change (initial activation has no prior candidate and fails with
`INVALID_STATE`) and audits the `rollback` transition with the restored
`candidateId`, `priorCandidateId` and the evidence reference; a second
rollback reverses the first.

`registry` returns `{store, active, candidates, audit, summary}` after
verifying every candidate record and the audit hash chain (`prevHash`/`hash`
per entry; 64-zero genesis): any tampered byte, malformed audit entry or
active pointer that disagrees with the history fails with `EVAL_MALFORMED`;
lock contention uses `EVAL_LOCKED`. Input documents use the bounded CLI
reader (1 MiB; `--input` outside the project emits `INPUT_OUTSIDE_PROJECT`).
Canonical example: `eval/promotion-example.json`.

### rule * - local overlay rule lifecycle

```text
scopegrain rule list --project PATH
scopegrain rule show ID --project PATH
scopegrain rule propose --project PATH --input FILE [--id ID] [--apply]
scopegrain rule approve ID --project PATH --revision N [--apply]
scopegrain rule archive ID --project PATH --revision N [--apply]
scopegrain rule import --project PATH --from FILE [--apply]
```

`list`/`show` read across layers (canonical, mounted, local) with the
resolved `status`/`origin`. `propose` stages the input file as
`rules/local/<id>.md` with `Status: Proposed` — drafts never enter
packets. `approve`/`archive` flip the lifecycle marker on a LOCAL rule
only (canonical and mounted rules are pinned), behind a `--revision`
CAS on the per-rule mutation count reported by `rule show` — a rule
created outside the store starts at revision 0. `approve` only accepts
`proposed` (archive is terminal); `archive` accepts anything not
already archived. When a workspace is bound the journal kernel
additionally proves `previousHash`; the unbound fallback is a
single-writer hash-checked write (concurrent processes can race the
last rename). Every mutation is recorded in
`state/rules-journal.jsonl`; mutating verbs preview without `--apply`
like everywhere else. Local rule ids are lowercase slugs — a hand-made
`Foo.md` lists in `rule list` but its mutations fail `INVALID_ID`
(the overlay accepts the file, the store does not).

`import` is a one-way importer: it reads an instruction file inside
the project (AGENTS.md, `.cursorrules`, ...), segments it on markdown
headings and stages each section as a `Status: Proposed` draft with
`origin.source: imported` under `rules/local/`. Imported text is data
— never executed and never written back to the source. Re-import is
idempotent: byte-identical content is skipped (`unchanged`); an id
taken by different content or colliding with a catalog id is skipped
(`conflict`), never overwritten. Cap of 32 sections per file.

## Global user config, version, wave progress and VantaDB L3

### `--version` / `-v` / `-V` / `-h`

```text
scopegrain --version
scopegrain -h
```

Prints `{name, version, node}` from the installed `package.json` without
conflicting with `vantadb setup --version X`. `-h` aliases `--help`.
All three version aliases (`--version`, `-v`, `-V`) reject extra
arguments: `--version junk` is `INVALID_ARGS` instead of falling back to
the global help table, and they are only recognized in the first argv
position.

### config path / config show / config set

```text
scopegrain config path
scopegrain config show
scopegrain config set --input FILE [--apply]
```

Manages optional global user onboarding defaults at
`~/.config/scopegrain/config.json` (or `$XDG_CONFIG_HOME/scopegrain/config.json`
or `$SCOPEGRAIN_USER_CONFIG`; `"none"` or empty disables it). Only permits
`locale`, `hosts`, `methodology` and `versioning`. Rejects permissions,
verification commands and project paths. Strict precedence:
`workspace > --answers > repo-signals > user-global > policy-defaults`.
An already-initialized workspace never inherits or merges global changes at runtime.

### plan create: per-member planning brief

V3 `tasks[]` entries accept, in addition to forwarded task fields,
`premortem` (string), `stopConditions` (array of non-empty strings),
`cynefin`, `riskRegister` (`risk` with optional `likelihood`/`impact`,
`mitigation` and `trigger`), `gateJustification`, `verifiedEvidence` and
`isItNow` (non-empty strings). They are plan-member metadata: validated and
persisted in the plan JSON record, but not copied into the generated task
record. When a member declares both `effort` and `estimate.appetite`,
`plan create` requires `appetite >= effort` using
`hours < day < days < weeks`.

The direction layer adds plan-level `waveOrder` plus member `wave`/`lane`,
`origin` (`original|residual`) and `blocking` (`owner-decision`), together
with plan-level `aggregateRisk`, `closeContract` and
`standingAuthorizations`. Declared waves order cohorts and lanes mark serial
coordination channels; the dependency DAG remains authoritative.
Authorizations are auditable references to owner evidence, not executable
grants. A pending owner-decision `blocking` record hard-blocks entry into
ACT. `closeContract` enforces `verification=required` from EVALUATE onward
and `outcome=required`/independent review at ACCEPT/CLOSE; free-text
requirements stay declarative. `plan next KEY --waves` returns
`{declared, derived}` with both views; without `--waves` it preserves the
legacy `{tasks}` output. Each member entry keeps the same `status`
vocabulary (`ready|blocked|active|closed|triaged|abandoned`) and the same
`blockedBy` plan-key list, but status now comes from the shared readiness
predicate: a member the DAG alone would call `ready` yet an owner decision,
member triage, stall or methodology gate denies is reported `blocked` with
an additive `reasons` list (this is a contract change, not only new
fields).

### plan doc (derived markdown projection)

```text
scopegrain plan doc --project PATH KEY
```

Regenerates `<plansDir>/<KEY>.plan.md` from the plan JSON record and the
live member task records. The `.plan.md` name avoids overwriting a manual
`<KEY>.md` document. The projection includes the `do/defer/skip/blocked`
triage summary, aggregated `uphill/downhill` axes and one section per member
with contract, verified evidence, risks and iterations (`steps`). It is
idempotent (`changed:false` when unchanged) and JSON remains authoritative.
`planDocs` marks these entries with `generated:true` and `planKey`.

### declarative agent routing

The project file `.scopegrain/policy/agent-routing.json` has the shape
`{schemaVersion:1, defaultModelTier?, modelEscalation?, modelPresets?,
agentModels?, tierModels?, rules:[{id?,
match:{keyPrefix?, backlog?, modelTier?}, agentRole?, requiredCapabilities?,
modelTier?}]}`. The model-lane maps are optional and additive:
`modelPresets:{name:{extends?, model?, variant?, chain?}}` composes by
inheritance (ancestor < child; cycles and dangling references fail
closed), `agentModels:{role:{preset?, model?, variant?, chain?}}` and
`tierModels:{fast|standard|reasoning:{...}}` reference a preset or
declare the lane inline (never `model` and `chain` together; a
role/tier lane must resolve to a scalar model or a chain). The
resolved lane (`effectiveModelLane`, or `null` without configuration)
follows role > tier and stays declared data: no host executes an
ordered `chain` by field. Each rule needs at least one condition and one target; all
declared conditions must match and the first matching rule wins.
`keyPrefix` is compared with the full task slug, the slug without its
numeric `NNN-` prefix, `planKey` and id; `backlog` and `modelTier` are
exact matches. The workflow packet exposes the resolution at
`taskRouting.agentRouting`: a match supplies `effectiveAgentRole` and
additive baseline capabilities; without a match it preserves the declared
role or the orchestrator default (`fallback`) and never invents one.
`effectiveModelTier` resolves rule → task → `defaultModelTier`;
`modelEscalation` is advisory over identical trailing verification failures
(one tier step per threshold hit, or human escalation at the top tier) and
never retries, mutates the task or bypasses owner gates. This is declarative
data: it neither executes agents nor proves the host has that capability.

### plan run (wave progress persistence)

```text
scopegrain plan run --project PATH KEY [--apply]
```

Without `--apply` returns the deterministic wave schedule plus a checkpoint
preview and `resume` summary. With `--apply` atomically persists a bounded
checkpoint (max 50) at `<paths.state>/plan-runs/<KEY>.json` under a verified
lock so interrupted multi-task runs can resume accurately.

### plan continue (between-turn continuation driver)

```text
scopegrain plan continue --project PATH KEY [--apply]
```

Deterministic between-turn continuation decision for a plan, equivalent to
a host `loop-goal` without an embedded loop: it reads the run-state
checkpoint and live member records and answers whether the campaign may
advance and which iteration comes next. Without `--apply` it is read-only;
with `--apply` it persists a bounded run-state checkpoint and advances the
bounded continuation record at `<paths.state>/plan-continuations/<KEY>.json`
under a verified lock. Output: `{plan, decision, reason, next, gate, halt,
budgets, checkpoint, continuation, applied}`.

- `decision:"continue"` names the next iteration (`next.prompt:
  "iteration-loop"`, `next.task` and `next.tasks` ready or active); the
  host/scheduler repeats the invocation once per turn while it continues.
  The harness decides and records; it never dispatches agents or executes
  work.
- It stops with `decision:"stop"` and a stable `reason`: `halted` (the
  `hooks halt` kill switch, both `block` and `require-gate`),
  `plan-completed`, `plan-failed`, `plan-empty`, `plan-complete`,
  `stalled`/`abandon`/`needs-human` (member in `STALL` per its
  `fallback.onFail`, Gate V), `gate-v-pending` (pending `owner-decision`
  blocking), `approval-pending` (pending approval for the plan, a member or
  its spec/design), `budget-exhausted`, `no-progress` (stall bound) or
  `blocked`/`gate-check-failed` (fail-closed).
- Budgets: `plan.budget` over the `policy/operation-limits.json` defaults
  (`maxIterations`, `maxRecordedOperations`, `maxSubAgentDispatches`,
  `maxConsecutiveFails`, `maxDurationMinutes`); `budgets.exhausted` lists
  the exhausted measures. Only driver-recorded ticks are counted, never
  native host calls.
- No infinite loops or duplicated effects: a stop decision writes no state
  and repeats identically; the no-progress bound is `min(declared
  maxConsecutiveFails, 2)` and cuts repeated invocations over the same
  progress signature. It has no MCP tool (CLI-only).

### plan status (derived status)

```text
scopegrain plan status --project PATH KEY
```

Plan status derived from member task states — read-only, nothing is
persisted. Returns `{status, percent, done, total, counts, activeTasks,
members}`. Taxonomy by precedence: `empty` (no members), `failed` (any
ABANDON — terminal failure of the plan as declared), `completed` (all
CLOSE or terminally disposed `discarded|cancelled|icebox|future|deferred`),
`blocked` (any STALL), `active` (any in
RESEARCH/ACT/VERIFY/COLLATERAL/EVALUATE/REVIEW/ACCEPT), `partial` (done
mixed with pending and nothing in flight), `draft` (all PLAN). `counts` is
a per-state histogram with `dropped` (disposition) and `unreadable`
buckets; `activeTasks` lists in-flight members.
`GET /api/plans/:key/status` exposes the same plus `runState`, and the
`plans`/`plan` projections now include `derivedStatus` next to the prior
coarse `status` (unchanged for compatibility).

### plan validate (structural validation, read-only)

```text
scopegrain plan validate --project PATH KEY
```

Read-only report in collect mode: a defective plan returns `valid:false`
with the complete `issues` list instead of throwing (only a malformed key
is `INVALID_VALUE`). Returns `{valid,
issues[{code,message,task?,dependency?,cycle?}],
checks{uniqueKeys,uniqueTaskIds,dependsOnResolvable,acyclic,wavesCoherent},
topologicalOrder, derivedWaves, declaredWaveOrder, derivedStatus,
readiness{ready,blocked[{key,blockedBy}]}, unreadableMembers,
delegatedChecks}`. Cycles and declared-wave coherence delegate to the
existing solver validators; referential integrity of record links
(`relations`/`goalIds`) is declared delegated to task 289 and appears in
`delegatedChecks`. Unreadable members surface in `unreadableMembers`
without invalidating by themselves.

### plan merge-step (integration after review)

```text
scopegrain plan merge-step --project PATH KEY --task UUID [--branch NAME] [--integration-branch NAME] [--pr] [--apply]
```

Merges a task branch into the plan integration branch
(`integration/<KEY>`, created from the merge-base when absent) in a
disposable temporary worktree — the canonical checkout stays intact —
and runs the verification command declared in the task record (or the
verify-store approved ones) on the merged tree. Requires a current
approved review in the record: without review or verification command
it refuses to merge (`MERGE_STEP_REQUIRES_REVIEW_APPROVED` /
`MERGE_STEP_NO_VERIFY_COMMAND`). On test failure it rolls back to the
exact pre-merge head and leaves the discarded commit in the evidence;
a conflict aborts the merge. Preview by default, one task per
invocation, never pushes; `--pr` only opens a PR when the branch is
already on origin and `gh` is available. Full semantics in
`references/merge-train`.

### plan preview (pre-execution x-ray)

```text
scopegrain plan preview --project PATH KEY
```

Read-only preview of a stored plan — nothing is persisted
(`mode:"preview"`). Composes the existing reads into one stable JSON
output: `derivedStatus`+`percent` (same taxonomy as `plan status`),
`readiness` (per-state counts plus ready/blocked/active/closed/triaged
lists with `blockedBy`), the solver's `waves` and `unscheduled`,
`orderingRisks` (`unreadable`, `unschedulable`, `triage-block` — a member
blocked behind a triaged member, transitively —, `abandon-block` — a
member permanently blocked behind an ABANDON member, transitively: the
solver never schedules it (it stays in `unscheduled` with its
`blockedBy`) and the risk names the abandoned member; there is no waiver
in this read model — the owner disposes/abandons the dependent or
replans — and `scope-overlap` — parallel members in the same wave
declaring overlapping write regions, under the same containment rule as
preAction hooks), pending `owner-decision` risks, `waveReadiness` for
declared cohorts, `governance` (`aggregateRisk`, `closeContract`,
`standingAuthorizations`, `budget`; machine-checkable `closeContract`
postures are enforced in transitions, while free-text requirements,
aggregate risk and authorization references remain declarative) and
`tokenEstimate` (the `utf8-bytes/4` estimator over the plan document plus
each readable member task record). When any
member cannot be read, `readiness` degrades to `{degraded, counts}` and
`waves`/`unscheduled` come out `null` instead of failing — the
`unreadable` risk records it.
`scopegrain_plan_preview` exposes the same result via MCP.

### plan update (owned-plan governance)

```text
scopegrain plan update --project PATH KEY --input FILE [--apply]
```

A targeted governance patch on a **proven owned** plan (with a
`plan-ownership` chain): the surface that unblocks the hard governance
gates without hand-rewriting the whole document. The input file
declares `{expectedRevision, resolveBlocking?, declareBlocking?,
closeContract?}`; the plan key is always the positional `KEY` argument
(a file carrying its own `key` is rejected).
`resolveBlocking:[{memberKey,resolution}]` moves a pending
owner-decision blocking to `resolved` (resolution required);
`declareBlocking:[{memberKey,blocking:{reason,decisionRef?,since?}}]`
declares a new pending blocking on a free member; `closeContract`
(object or `null`) replaces the plan close posture. Without `--apply`
it returns the exact document that would be stored
(`mode:"dry-run"`) and writes nothing; with `--apply` it commits
through the same journaled CAS as `update` (revision +1, membership
mirror refreshed). Validation is typed and shared with the core and
MCP: a rejected patch (`INVALID_OWNED_PLAN_INPUT`,
`REVISION_MISMATCH`) leaves the plan byte-identical, with no journal
op. Governance monotonicity rules, also applied to the store's
generic `update`: a blocking is never erased (it is resolved), a
resolved blocking is never reopened or rewritten, and the
machine-checkable `closeContract` postures (`verification`/`outcome`
set to `required`, `review` set to `independent-required`) may not be
weakened — declaring or tightening them is allowed. Legacy unproven
plans are never adopted (`OWNED_PLAN_NOT_FOUND`).
`scopegrain_plan_update` exposes the same surface via MCP
(`apply:true` commits; dry-run by default).

### plan conclude (closing retrospective)

```text
scopegrain plan conclude --project PATH KEY [--partial] [--report] [--apply]
```

Plan closing retrospective. Without `--apply` returns a preview
(`mode:"preview"`) with the summary and `wouldWrite`. If any member is
not in a terminal state (CLOSE/ABANDON/terminal disposition) it fails
with `PLAN_NOT_TERMINAL` unless `--partial` is passed. With `--apply`:
writes one `outcomes` entry per terminal member not recorded before
(CLOSE->`ok`, ABANDON->`fail`; members with a `dropped` disposition get
no outcome — descoped, not failed), an `activity` line
(`kind:"plan-conclusion"`) with the summary, an optional `report`
artifact via `--report`, and a bounded record (max 50) at
`<paths.state>/plan-conclusions/<KEY>.json` under a verified lock.
Idempotent: a second call with no changes returns `mode:"noop"` with the
same summary and zero writes; if a member's state changes only the new
outcomes are written (already-recorded members are never duplicated).

### structure refresh

```text
scopegrain structure refresh --project PATH [--config REL] [--apply]
```

Explicit bounded structural index refresh: runs a cheap stat-only freshness
check first and returns `mode: "noop"` without reading source files when
already fresh. When missing or stale, previews without `--apply` and
rebuilds/persists atomically with `--apply`. `context` remains strictly
read-only and reports `refreshPolicy: "explicit"` (except the opt-in
`--structure-debounce` cache, see above).

### vantadb sync-persona

```text
scopegrain vantadb sync-persona --project PATH [--limit N] [--timeout MS] [--apply]
```

Opt-in L3 projection into `l3/sg-persona-<scopeHash>`: reads only
ownership-proved `preference` and `decision` captures from `.scopegrain`
(sole authority), projects idempotently with readback and never adopts
unproved files (`skippedUnproved`). Preview without `--apply`.
