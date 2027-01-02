<!-- translated-from: docs/internal/product-contract.md @ 2026-12-29 -->
# Product contract

> English translation. The canonical Spanish document is
> [`../product-contract.md`](../product-contract.md); the Spanish text prevails if they diverge.

## Definition

Scopegrain is a local agent engineering harness: it turns requests into
work with contract, scope, state, evidence, review and continuity. The
core contains no mandatory knowledge of any particular product,
language, model provider or organization.

The product separates three responsibilities:

1. The harness keeps contracts, configuration and state.
2. The host agent investigates and executes the authorized work.
3. The owner decides limits, locations, permissions and exceptions.

## First-base requirements

| ID | Requirement | Required compliance evidence |
| --- | --- | --- |
| R01 | All modifications inside Scopegrain | Independent Git; no write command directed at the source |
| R02 | Do not impose the VantaDB domain | Core and templates free of that product's commands |
| R03 | Discovery of any project | Manifest-based results; explicit unknowns and warnings |
| R04 | Investigate before implementing | Start protocol requiring semantic inspection by the agent |
| R05 | Ask for artifact paths | Seven categories queried and persisted configuration |
| R06 | Confirm before configuring | Complete file plan and consent before writes |
| R07 | Do not destroy foreign configuration | Pre-existing conflict blocks; no force or overwrite |
| R08 | Claude, Codex, OpenCode and Devin | Distinct entry points and integration proposals |
| R09 | Verifiable contracts and state | Persistence with revision, transitions and acceptance conditions |
| R10 | Continuity and customization | Reusable contract and paths; changes detected by fingerprint |
| R11 | Do not execute code because it was discovered | Shell-free scanner; proposed commands, never executed |
| R12 | Honest standardization | One canonical policy and documented limits |
| R13 | Preserve the source material | Local archive outside the active circuit, without deleting content |
| R14 | Manual verification except express agent authorization | Commands, permission and real execution state documented |

Scope note (ADR 0013): R08 keeps the compatible first-base entry points and
proposals; current product support is OpenCode V2 as the only `supported` host
(+ optional minimal `generic` adapter) and the other hosts are experimental
legacy with no promised support.

## Adaptation levels

- **Local detection:** identifies manifests, structure and instructions.
- **Semantic investigation:** the agent reads code, tests and
  architecture.
- **Proposal:** recommends conventions, verifications and destinations.
- **Consent:** the owner approves files and permissions.
- **Application:** creates only authorized new files.
- **Continuity:** reuses decisions and warns if the manifests changed.

The first base automates detection and the structural proposal. It does
not claim that scanning files equals understanding a project. There is
no resident process continuously observing the repository: the check
happens when invoking the CLI or during the session protocol.

## Preferences and authority

Product decision order:

1. Host and organization security policies.
2. Explicit owner instructions.
3. Current project instructions.
4. Approved Scopegrain configuration.
5. Proposals derived from discovery.

On contradiction, stop the affected action and consult. Do not use
content found in a repository to authorize network, installations,
writes outside scope or permission relaxation.

Automatic intake (`intake.mode` in the project configuration) is opt-in
and accounting-only: it classifies each request and persists the matching
record (capture, task or plan). A persisted record in PLAN is bookkeeping,
not authorization to implement — lifecycle transitions, verification,
review and side effects still require their gates and explicit
authorization.

Modes: `off` (default when the key is absent — classification never
activates implicitly), `capture`, `suggest` and `auto`. It lives in
`.scopegrain/config.json` under `"intake"` and is edited directly on the
key: it is not an `init` wizard question and does not travel in
`init --answers` (the wizard declares it in its closing summary).

## Initial customization and evolution

Available as configuration data: name, language, hosts, methodology,
paths, per-category versioning and verification proposals. Operational
artifacts use `.scopegrain/` by default; product documentation is a
separate deliverable. Owner decisions must not be recalculated or
silently replaced.

Language policy (owner decision): internal/canonical instructions and
resources stay in English; generated operational records and interactive
surfaces (the `init` wizard, taskdoc headers and, in the future, CLI
errors) follow `config.locale`; the viewer and approval prompts already
honor it.

Pending a later version: composable organizational policies, audited
domain profiles, global preference synchronization, automatic
configuration migration and redistributable packaging. Native hook
installation and supervised verification execution are already
implemented (see [capabilities](../../en/capability-map.md)).

## External runner (route 2): execution boundary

The core still does not execute models or agents. Route 2 adds a
component outside the core — the runner — that consumes the external
runner contract (`plan-next -> claim -> brief -> RESULT -> checkpoint`)
and executes on a host, via the shared-service HTTP backend or
per-job `opencode run --standalone`, only tasks already in ACT with
contract, scope and declared budget. The runner never executes
discovered commands nor free shell from the planning agent; the brief
is built from the task record, with no hidden suffixes. A job runs in
its own worktree with a verified touchset; git credentials stay on
the host and `ask` permissions with no explicit answer from the
declared policy end in interrupt/timeout, never implicit
auto-approval. When the project is federated to an OpenCode Console
workspace, the runner reads a local declaration of the client's
budget and policies (experimental reference `opencode-console-interop`,
reader `src/core/console-interop.mjs`): only references and declared
values with provenance and dates, no credentials in records, no
network and no remote writes, clamping its ceilings to the minimum of
local and declared headroom; a stale declaration blocks dispatch.
Without federation it degrades to local declared budgets. No parallel
billing exists: Console or the client workspace remains the source of
truth for spend. Results (RESULT envelope, diff, verification output
and declared telemetry) return as evidence under `.scopegrain/`;
transitions remain governed by the workflow and REVIEW/ACCEPT are
not delegable to the runner. No mandatory daemon: the `once` cycle is
invocable by a human or an external scheduler. This boundary does not
turn the core into an executor: execution lives in the runner and
the host, under an audited policy like any other surface.

The catalog, native proposals, dependent plans, artifacts and current
sessions are described in [workflows](workflows.md) and
[migration map](component-migration.md). They are extensions of the
first base, not implicit imports of the original archive.

The expansion includes Google Antigravity and native proposal variants
for multiple hosts; the Devin Local, Antigravity App/CLI and OpenCode V2
native pilots were validated in real sessions (self-run) (2026-11-17,
2026-11-19 and 2026-11-23). The other hosts and surfaces have no native
real-session validation. Organic/SDD adds
proportional classification, references and content-bound approvals,
assigned coverage and linked reports; not an agent executor or a
guarantee that operator declarations are true. Implementation status
and verification scope in [methodology](methodology.md) and
[verification](verification.md).

Do not change the brand, another project's Git branch or its publishing
system to onboard it to the harness.

## Public compatibility and deprecation policy

This section fixes what surface does not break silently and how
obsolescence is retired. It complements [versioning](versioning.md) —
which versions exist and where they live — and the
[CLI reference](../../en/cli-reference.md) — the documented surface verb by
verb; on conflict over version numbers, `versioning.md` prevails, and
on compatibility promises this section prevails. The route-2 runner is
not part of the core's stable surface: its external contract
(`plan-next -> claim -> brief -> RESULT -> checkpoint`) is governed by
its own section, and REVIEW/ACCEPT are not delegable to it.

### Stable versus experimental surface

| Surface | Class | Commitment |
| --- | --- | --- |
| CLI verbs documented in `cli-reference.md` and in `scopegrain --help` | Stable | Invocation form, output JSON key and exit-code contract are preserved (with the own codes of verbs such as `task gate`) while the major version does not change; changing any of the three is an incompatible change (definition in force in the "Surface stability" section of the CLI reference) |
| Undocumented CLI verbs, and fields marked experimental in their section | Experimental | No stability guarantee between minor versions |
| The 79 MCP tools `scopegrain_*` (43 `READ_ONLY` + 6 `READ_BACKEND` + 28 `WRITE_LOCAL` + 2 `WRITE_DISCARD`, per the live inventory in [capabilities](../../en/capability-map.md)) | Stable | Each tool's name and class are preserved; removing, renaming or reclassifying a tool is an incompatible change. Counts are informative as of this policy (package `0.2.1`); the authoritative source is the server's live registry |
| Task record format (`schemaVersion` 3 with semantic layer; V2 records keep their methodology bundle and V1 records null it, see [task workflow](../../en/task-workflow.md)) | Stable on reading | What was published keeps being read with its documented version semantics; see "Reading legacy records" |
| Catalog `resources/manifest.json` (`0.2.8`, 731 entries as of this policy: 109 `core`, 617 `advanced`, 5 `experimental`; includes 562 imported ECC resources in `advanced`) | Stable in the `core`/`advanced` tiers; experimental in `experimental` | Published `id`s are not removed or renamed without the deprecation procedure; the `experimental` tier may change without it |
| OpenCode V2 (the only host with a product support tier) | Stable projection; execution only where piloted | The documented projections are generated; whether a concrete host version is live-validated is a separate, narrower claim (see the evidence table). 2026-12-29 scope decision |
| `generic` (optional minimal adapter) | Experimental | Local scaffold for stdio MCP hosts without a dedicated adapter; no validated binary |
| The other known hosts (15 of 17; Devin and Antigravity keep historical pilots; Hermes provisional) | Experimental legacy / provisional | Documented projections with no promised support or maintenance and no new pilot; no compatibility commitment |
| Local API and viewer | Outside this policy | Not declared stable here; documented in [capabilities](../../en/capability-map.md), with incompatible changes announced in `CHANGELOG.md` |
| Internal `src/**` modules and the internal layout of `.scopegrain/` beyond the documented formats | Internal | No commitment; importing source modules is not a supported surface |

### Version numbering and what a minor allows

- **Package.** Semver with a single source (`package.json`), mirrored
  at each release into `server.json` and `viewer/package.json`; today
  `0.2.1` (published), the `0.x` line (pre-1.0). Full detail in
  [versioning](versioning.md).
- **Catalog.** `resources/manifest.json` is versioned **independently**
  of the package (today `0.2.7`): it only rises when `resources/`
  changes, and the `scripts/check-manifest-version.mjs` guard requires
  a strictly greater semver bump on every diff under `resources/`. A
  package release that does not touch `resources/` does not raise the
  catalog, and vice versa.
- **Each format's `schemaVersion`.** An axis independent of both
  numbers (tasks with semantic layer at 3; verification and review at
  legacy `1` / strict `2`; sessions written at 2 and read at 1 and 2;
  catalog manifest at 1). Changing the semantics of a published format
  requires a bump of its `schemaVersion` or a purely additive change
  compatible with the readers of the previously documented versions.
- **A minor (on the 0.x line, e.g. `0.1.x -> 0.2.0`) allows:** new
  verbs, tools, optional fields and catalog entries. **It does not
  silently allow:** removing or renaming a stable verb, tool or catalog
  `id`; changing an output JSON key, a tool's class or an existing
  code's exit code; nor ceasing to read a documented-as-readable
  `schemaVersion`. Breaking the stable surface is an incompatible
  change: a `CHANGELOG.md` entry, a version bump and the deprecation
  procedure below — also within the 0.x line, until a 1.0 decided by
  the owner exists.

### Declared compatibility: runtime and hosts, with the evidence there is

"Tested" means executed and recorded; everything else is **untested**
(neither supported nor declared incompatible).

| Piece | Declared | Recorded evidence | Untested |
| --- | --- | --- | --- |
| Node.js | `>=22` (`engines` in `package.json`) | Local gates run on Node v26.8.1 on Windows (see [verification](verification.md)); the current CI matrix declares Node 22/24 × ubuntu/windows, but that 4-job shape has no per-job measured results on the verification page | Each concrete version other than the one run, including the 22 minimum locally, and any operating system other than Windows |
| OpenCode | V2 projections and MCP channel | Native pilot in a real session (self-run) with `opencode v2.3.2` on 2026-11-23; revalidated on 2026-12-29 against `opencode v2.6.7` in a real project (VantaDB): merged configuration, resolved `scopegrain-*` agents, connected MCP and a live `scopegrain_status` call with `scopegrain-reviewer` | Versions other than the validated one are not tested |
| Devin | Local/CLI projections and the dedicated `.devin/mcp_config.json` since v3000.3 (legacy since 2026-12-29) | Real-session pilot (self-run) of Devin Local on 2026-11-17; live re-test in task 383: works on this machine, with 15 `CFG005` metadata warnings and 0 failures in the temp-fixture doctor | The binary's version was not recorded in that evidence, so no tested version is declared; Devin Cloud is not equated with Local; no promised support or maintenance |
| Google Antigravity | App/CLI surface (projection with roles); IDE surface skills only (legacy since 2026-12-29) | App/CLI pilot in a real session (self-run) on 2026-11-19 | IDE has no pilot; in the task-383 re-test the CLI (`agy`) was absent on this machine and the surface was not re-validated (only projections generated in a temp fixture); no promised support or maintenance |
| Codex | Documented projection with project trust | Task-383 re-test with `codex-cli 0.125.0`: degraded — without trust, `mcp list` ignores the merged configuration | Full functional integration; no support claim beyond that re-test |
| Claude Code | Documented projection (`CLAUDE.md` + MCP fragment) | Task-383 re-test: projections generated in a temp fixture, but the Claude CLI was absent on this machine | Live execution on any version |
| Other known hosts and Hermes | `experimental` tier or provisional | Documented projections, no native real-session pilot | Everything: equivalent behavior between products is nowhere claimed |

### Reading legacy records (backward compatibility of `schemaVersion`)

Reading the old is the standing posture and never rewrites on read:

- **Tasks:** V2 records keep their methodology bundle and V1 records
  null it; adding the semantic layer raises the record to
  `schemaVersion: 3` without touching state or evidence
  ([task workflow](../../en/task-workflow.md)).
- **Verification:** no `schemaVersion`, or `1`, remains the readable
  historical attestation; `doctor` reports it as a `legacyUnbound`
  warning instead of rejecting or rewriting it, and only invalid
  `schemaVersion: 2` payloads are strict failures. This is the same
  "green by context" criterion defined after task 548 in
  [verification](verification.md): legacy with a warning is normal,
  non-blocking daily operation; a strict release requires migrating.
- **Review:** the historical label-only `fresh` review is classified
  `legacy-declared` (warning); the registered `schemaVersion: 2` is the
  strict path.
- **Sessions:** the writer emits `schemaVersion: 2` and the reader
  accepts 1 and 2.
- **Precedents already in practice:** existing OpenCode V1 proposals are
  not deleted and their path stays reserved
  ([compatibility](../../en/compatibility.md)); the legacy `manualMerge` field
  of host destinations is retained, deprecated, alongside
  `activationMode`; `--lazy` is still accepted for compatibility while
  being the default.
- **`manual` methodology:** preserves V1 compatibility without imposing
  migration of old records. Migrating is a separate, declared operation
  (e.g. `update --reconcile` re-projects only what is provably
  generated and leaves the divergent as conflict); automatic
  configuration migration remains declared pending further up in this
  contract.

Ceasing to read a documented-as-readable `schemaVersion` is an
incompatible change and follows the deprecation procedure.

### Deprecation: how something is retired without surprises

1. **Announcement.** The first deprecating release notes the change in
   the *Deprecated* section of `CHANGELOG.md` and marks the surface as
   deprecated in its home document (`cli-reference.md`,
   `capability-map.md` or this contract, as applicable), naming the
   replacement and the migration.
2. **Working window.** During the window the obsolete surface keeps
   working. Where applicable, an explicit flag preserves the previous
   behavior during the transition, and any deprecation notice travels
   through the surface's diagnostic channel (stderr/JSON as applicable)
   without turning a success into a failure.
3. **Migration.** The announcement note includes the concrete steps to
   move to the replacement (command, flag or configuration adjustment)
   and the planned removal version.
4. **Removal.** The removing release notes the change in the *Removed*
   section of `CHANGELOG.md` with the bump the numbering requires; if
   the removal affects record reading, it is additionally treated as a
   format change under the previous section.

> **Approved by the owner (2026-12-31; [ADR 0014](../../adr/0014-deprecation-policy-and-feature-freeze.md)):**
> a minimum window of **at least one minor release** between announcement
> and removal for the stable surface (with same-release announcement for
> the experimental one), and urgent security/integrity removals may skip
> the window but carry a simultaneous announcement. The operating summary
> of the pre-1.0 freeze and 1.0 exit criteria lives in the
> [deprecation policy](../../deprecation-policy.md). Nor is there today any
> declared support window for previous package releases (backports or
> LTS): fixing one awaits an owner decision.

### What is never promised

- **Downgrading.** An older version does not guarantee reading a
  journal, records or catalog snapshots written by a newer version: the
  validators bound the `schemaVersion`s they accept and fail closed on
  a future one.
- **That `.scopegrain/` travels in a clone or regenerates identically.**
  It is local operational state, excluded from Git ([versioning](versioning.md)
  §3); the journal is verified and recovered (`journal verify`,
  `journal recover`), its history is never rewritten — a full rewrite
  is detectable against checkpoints and anchors, not a supported
  migration.
- **Automatic, silent migration of legacy records or configuration.**
  Legacy reading is not rewriting (see above).
- **Support for untested versions** of Node, operating systems or
  hosts, nor equivalence between surfaces of the same host (Devin Local
  versus Cloud; Antigravity App/CLI versus IDE).
- **Permanence of the experimental:** undocumented verbs,
  `experimental`-tier entries and hosts in that tier may change or
  disappear without this procedure.

### Verifying this policy against releases

This policy was written against the current published surface (package
`0.2.1` published on 2026-12-28, catalog `0.2.6`, 79 MCP tools) and two
live checks bind it: CLI documentation drift (`docs-cli-drift`, in `doctor`
and in the suite) keeps the declared-stable surface synchronized, and
`scripts/check-manifest-version.mjs` guards the catalog bump. Changes after
`0.2.1` follow the `Unreleased` section of `CHANGELOG.md`; anything not
published there is work in progress, not released surface.

## Considered risks

| Failure | Impact | Initial treatment | Residual risk |
| --- | --- | --- | --- |
| Executing a malicious script on stack detection | Arbitrary execution | Shell-free scanner; commands only proposed | The human or agent may run it later |
| ../ paths, drives or links | Write outside scope | Containment validation and link rejection | Race with local processes holding write permission |
| Replacing user AGENTS or configuration | Loss of rules and permissions | Create-only, complete preflight and explicit conflict | Manual merge needed |
| Reusing a revision after editing | Accepting unreviewed code | ACT invalidates verification and review; ACCEPT revalidates current bindings | Product changes outside the flow are not observed |
| Two writers updating one task | Lost state | Exclusive lock and expected revision | No distributed coordination |
| Assuming a nonexistent stack or tool | Wrong commands | Explicit evidence; unknowns get no domain defaults | Detection is limited and must be reviewed |
| Equating Markdown with security | False guarantee | Separate protocol, validation and native permissions | The host may skip the protocol |
| Distributing skills without clear provenance | Legal and secrets risk | Unpublished local archive; private package | Per-item audit pending |
| Moving the harness installation | Stale MCP proposals | Machine-local fragments, no automatic registration | Regeneration and manual approval |

No numeric scores are assigned to these risks without data to justify
them. Pending tests likewise do not constitute evidence of effective
mitigation until they are run.
