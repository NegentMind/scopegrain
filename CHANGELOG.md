# Changelog

All notable changes to this project are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.3.4] - 2027-01-02

### Fixed

- **Global shim MCP launch missing `mcp` subcommand (`src/hosts/render.mjs`)** - global-mode MCP fragments (`deriveLaunch`, `normalizeShimResult`, `useScopegrainShim`) now emit `["scopegrain", "mcp", "--project", ..., "--config", ...]` instead of `["scopegrain", "--project", ...]`, which printed brief CLI help instead of starting the stdio MCP server. Single-token shim arrays passed to `deriveLaunch` also normalize to include `"mcp"`, while dev-mode `["node", serverPath]` launches remain unchanged.
- **False-positive `approve` error signatures in `doctor` (`src/core/error-signature.mjs`)** - `failureSignatures` now skips closed/approved progress entries (`outcome: "ok"`, or `result: "approve"` without `outcome: "fail"`) that lack an explicit `error` field, so completed task summaries mentioning words such as `error`, `fail-closed` or `blocked` are no longer grouped as repeated `approve` failures.

## [0.3.3] - 2027-01-02

### Added

- **ECC commands and rules conversion (tasks 4f5a6e13 / 3640160f)** - converted all 99 maintained ECC commands (+ 12 legacy shims) and 112/121 ECC rules across 22 directories from the pinned `affaan-m/ECC` snapshot into `resources/advanced/` (`resources/manifest.json` `0.2.8`, `730` entries; `ecc-integration` bundle `562` entries), with code-aware placeholder detection, fail-closed `{SCRIPT}` validation, `rule-meta` lifecycle/stack/language frontmatter, `ruleMatchesStack` opt-in filtering, and `docs/ecc-commands-rules-inventory.json`.
- **Hybrid native bridge projection (task 9dd442a8)** - `src/hosts/native.mjs` now inlines verified canonical bodies (with `sha256` provenance) for skills, agents and single-mode commands, keeps a smart multi-mode bridge with exact snapshot fallback, and keeps host-interpolated bodies on the safe bridge with the reason declared; `doctor` detects a tampered inline byte and `update --reconcile` renders bridges against the prospective catalog.
- **Local eval promotion registry (task 371f8762)** - deterministic `eval record|activate|promote|rollback|registry` family over immutable SHA-256 candidates, paired seeds and `minMeanDelta`/`minWinRate`/`minSamples` gates, with health snapshots, hash-chained audit and evidence rollback; no network, shell evaluators or auto-promotion.
- **OpenCode Console interop, experimental (task b1ea69ee)** - reference plus `src/core/console-interop.mjs`: reads one bounded local workspace-budget declaration, clamps local limits with `min(local, remaining)`, fails closed on stale/future/credential-shaped data and degrades to local budgets; no HTTP, credentials, remote writes or parallel billing.
- **Viewer retention signals (task dd8f1293)** - `retentionSignals` on `/api/metrics` and a local-only panel in the viewer Metrics view (conversion, repeated contexts, host retention from gate decisions, default cost postures) derived only from recorded data, with explicit empty states and no external telemetry.
- **ECC re-pin/sync policy and rehearsal (task 7abeed09)** - ES/EN policy (no network or auto-update, SHA-to-SHA diff, changed-only re-audit) and hardened `scripts/ecc-resync.mjs` with pack diff/bump, persisted pack state and exact rollback, rehearsed on synthetic fixtures.
- **Hidden-test acceptance design and ODD pilot (tasks 81c7c725 / 3f88fc6d)** - design-only hidden-test pattern with a calibrated deterministic fixture (no product surface change), and a pre-registered offline ODD formal-vs-light pilot with confidence intervals whose recorded decision is no v3 and no rigor automations from fixture evidence.

### Changed

- **Outcome V2 mandatory for light tasks under `closeContract` (task 1d7c3ee8)** - a light task in a plan whose `closeContract` requires `outcome` must close with typed task-bound Outcome V2 evidence (`specId`/`specDigest`/`designDigest`/`planDigest` null); forged formal bindings and mixed null/typed triples fail closed. Standing grants, viewer code-splitting and other owner-inbox improvements remain explicitly deferred and documented.
- **`task list` summary by default (task 66e857e0)** - non-TTY `task list` now returns the summary projection declared in the CLI surface (10,757 B on the real 53-task store, under the 100 KB budget); full records remain available with `--fields tasks` or on a TTY.

### Fixed

- **Quality hard gaps (task 66e857e0)** - measured `doctor` on the real store drops to about 3.0 s (< 5 s) through per-run caches without relaxing checks, and the `src/**` coverage gate is green (85.43% lines / 83.29% branches / 91.95% functions, 231 files, 0 unloaded); the quality scorecard was updated honestly with no dimension claimed at 9/10.
- **Post-conversion drift (tasks fc31b9f6 / 413964b2)** - lazy rules table in `legacy-rules-mapping` regenerated for all 138 current rules, resource suggestion ranking gains an edit-distance signal so near-identical ids stay first, and imported ECC commands are documented in the CLI reference catalog-aliases section.

## [0.3.2] - 2027-01-01

### Fixed

- **Installed package missing ADR records** - `package.json` `files` now includes `docs/adr/*.md`, so a clean `npm install` has the experimental-module ADR (ADR 0009) that `doctor` verifies and a fresh project reports `failures: 0`. No runtime behavior change.

## [0.3.1] - 2027-01-01

### Fixed

- **MCP Registry namespace casing** - `server.json` name and `package.json` `mcpName` now use the exact GitHub organization namespace `io.github.NegentMind/scopegrain`, matching the MCP Registry namespace ownership check and the validated `2025-12-11` server schema (`packageArguments`/`runtimeHint`). No runtime behavior change.

## [0.3.0] - 2026-12-31

### Added

- **OpenCode native adoption** - mandatory `First action` packet in `AGENTS.md`/agent manual, opt-in compact bootstrap injected through the real OpenCode v2.7 `session.hook("context")` from the single generated gate plugin, opt-in compact skills/prompts discovery index (`SCOPEGRAIN_SKILLS_INDEX`, <=1600 bytes), opt-in auto-task guidance/draft modes (`SCOPEGRAIN_AUTO_TASK=off|suggest|block|draft`, default `off`) and opt-in local usage telemetry (`SCOPEGRAIN_OPENCODE_USAGE_LOG=1`) surfaced by `metrics --usage`. `host gate`/`host activate` now expose `--min-risk medium|high|critical`, wired into the installed bridge, and read-only agents deny the 30 prefixed MCP mutating actions.
- **Plan continuation driver (`plan continue`)** - deterministic cross-turn driver (`scopegrain plan continue --project PATH KEY [--apply]`) that returns the next iteration from the run-state checkpoint and stops on `hooks halt`, terminal states, Gate V/pending approvals, budgets exhausted or no-progress limits; persists bounded continuation state under lock and reports `PLAN_CONFLICT` on races.
- **Host scope, deprecation and release readiness** - ADR 0013 narrows supported hosts to OpenCode V2 plus optional minimal `generic` and freezes legacy hosts, with phase-2 removal of non-shared legacy adapters/tests; ADR 0014 records the pre-1.0 deprecation policy and feature freeze; docs-site generator/Pages workflow, skills mirror/distribution runbook, version-alignment and package-preflight scripts prepare the 0.3.0 npm/registry/site publication.
- **Local resource overrides (`<configDir>/overrides/`)** - project-owner overrides mirror projected catalog destination paths for non-rule resources (for example `overrides/prompts/task-brief.md` or `overrides/references/architecture.md`). `getResource` serves the override bytes with its own sha256 and `overlay: 'override'` while the pinned snapshot and manifest entries stay pristine, so `doctor`'s `upgrade` comparison remains clean and `verifyFingerprint` invalidates the verified cache on any override change; `doctor` reports the override count under `workspace-catalog`, CLI `catalog show`, MCP `catalog_get` and the API viewer surface the override origin, and native host bridges point at the override path. Rule overrides are ignored with a warning (owner rules use `rules/local/`); missing targets warn without failing the load; symlinks, depth > 8 and more than 512 files fail closed. Covered by `tests/catalog-overlay.test.mjs`.
- **Multi-root skills manifest (`skills` family)** - `scopegrain skills index|status|list|show|search` plus read-only MCP tools `scopegrain_skills_status`, `scopegrain_skills_list`, `scopegrain_skills_show` and `scopegrain_skills_search` discover `SKILL.md` entries across built-in project and global host roots and explicit roots declared in `<configDir>/skills-roots.json` or `~/.config/scopegrain/skills-roots.json`. The deterministic manifest reports shadows (first valid id wins, never hidden), invalid entries, fixed-taxonomy categories with `frontmatter > override > inference` precedence and confidence, tags/triggers, source-root metadata and a SHA-256 fingerprint. `skills index --apply` writes a timestamp-free derived cache under `<paths.state>/skills-index.json`; `skills status` reports freshness and drift without writing, and queries use live roots without writing. By scope decision the family is consult-only (no suggestion/selection command, no skill execution or model call). `scanStructure` now skips filesystem entries outside the portable path grammar (for example reserved device names on Windows) instead of aborting the scan.

### Changed

- **OpenCode-first product simplification and quality wave** - supported-host matrix reduced to OpenCode V2 (`generic` optional experimental); MCP `full` profile kept as default after real Code Mode measurement showed `core` adds discovery friction without cutting prompt tokens; `docs/` split into public docs and `docs/internal/`; quickstarts ES/EN rewritten portable, global `--help` brief by default with `--help --full`; typecheck extended to all `src/` with `checkJs` and a strict gate baseline; quality scorecard and viewer/TUI UX smoke refreshed with resulting defects tracked as tasks; real paid-model token A/B stayed under the approved USD 2 cap and supported curated skill projection (-39.85% first-request tokens) and opt-in compression.
- **Documentation in Spanish as primary language** - `README.md` is now the complete Spanish README (what Scopegrain is, what it does and includes, how it works, installation, usage, hosts, verification, license and documentation links) and `README.en.md` is the English translation; `README.es.md` was removed. `docs/` is declared the canonical Spanish documentation set and `docs/en/` its English translation, reversing the previous language policy while preserving heading parity. `scripts/generate-docs.mjs`, `docs-cli-drift` tests, `CONTRIBUTING.md`, `llms.txt` and cross-document links were updated; generated blocks still regenerate identically.
- **Test suite acceleration** - test fixtures set the test-only `SCOPEGRAIN_TEST_FAST_IO=1` durability shortcut for `writeFileExclusive` (the dedicated durability test keeps exercising the real fsync path), `tests/helpers.mjs` reuses cross-process cached bootstrap templates keyed by an input fingerprint and adds lean metadata fixtures, many suites now use `bootstrappedMiniCtx`/`bootstrappedMetaCtx` or opt into native projections only when needed. The full `npm test` run recorded 3603 tests (3601 pass after the fixture fix, 2 platform skips) in 1588.7 s versus 1790.8 s for the previous recorded full run in the same Windows environment.

### Fixed

- **OpenCode gate and context fixes** - `permission.evaluate` shell commands are now extracted from `resources` (closing a real out-of-scope shell write bypass), `opencode_*` host tools classify as ungated, shell writes without a static target fail closed, active tasks release cleanly in states without edit/verify (including REVIEW), ACT no longer logs noisy verify-deny lines, stale structure context is compacted (~4.4 KB), archived terminal task dependencies resolve correctly, and English docs internal evidence links plus native-hosts MCP action literals are aligned.
- **OpenCode host validation on 2026-12-29** - real `opencode v2.6.7` sessions in VantaDB validated merged root + `.opencode/opencode.jsonc` config, 100 resolved agents (including `scopegrain-*` and `vanta-*`), connected `scopegrain` MCP, and live `scopegrain_status` and `scopegrain_skills_status` invocations through `opencode run` with `scopegrain-reviewer` and `scopegrain-lead`; evidence lives under the VantaDB project `.scopegrain/evidence/`.
- **Native gate bootstrap and task activation** - entering `ACT` through the CLI or MCP now arms the `active-task` pointer (and terminal transitions clear it when it points at the closed task); a `task gate` call without an active task returns an actionable message with the exact activation command, and the generated native bridge surfaces that bootstrap state as `ask` for hosts with an operator prompt (OpenCode/Antigravity) instead of a deadlocking hard deny. Hosts without an ask channel keep fail-closed deny/block.
- **MCP task creation with flat methodology** - `scopegrain_task_create` no longer rejects a flat `methodology` assessment under `organic-sdd`; only a missing assessment and missing formal refs pair raises `METHODOLOGY_REQUIRED`.
- **Host-project doctor noise** - `docs-cli-drift` now runs only when the diagnosed project is the Scopegrain install root (or an explicit `docsCliDrift: true` opt-in), so host projects such as VantaDB do not compare their documentation with the Scopegrain CLI surface.
- **Native command alias bridges** - compatibility alias projections point at the target command's projected path instead of `.scopegrain/catalog.json`, and choose the alias's declared default mode target.
- **Discovery consistency** - `graphify-out` generated caches are excluded from bounded discovery/structure scans, a discovery scan's truncation flags are reflected in `projectSummary`, and raw HTML wrapper lines are not mistaken for the project goal.
- **Organic-SDD classification message** - the `classified sdd requires the formal refs pair` error now names the causing fields (`preferredRoute`, `risk=named`, `continuity=record-required`).
- **Skills manifest physical dedupe** - root identity now uses the resolved real path, so a junction such as `.agents/skills -> .opencode/skills` is reported as `duplicate` instead of double-counting and shadowing every skill.

## [0.2.1] - 2026-12-28

### Changed

- **Trusted Publishing validation and provenance** - patch release that
  publishes through GitHub Actions OIDC (npm Trusted Publishing) to validate
  the Trusted Publisher configuration and produce the first Sigstore
  provenance attestation. No runtime behavior changes; version metadata,
  docs and release claims are aligned to 0.2.1.

## [0.2.0] - 2026-12-28

### Added

- **Scoped npm release metadata** - the package is now `@negent-mind/scopegrain` (npm organization `negent-mind`, with `ness-e` as owner); `package-lock.json` and `server.json` carry the scoped identifier, while the CLI binary remains `scopegrain`.
- **Release signing documented and configured** - dedicated SSH signing key registered on GitHub, repository-local signing enabled, and the `SIGNING_ALLOWED_SIGNERS` repository variable populated for `release.yml` (operational details remain in the internal evidence, outside the public package).
- **Release workflow creates the GitHub Release** - after OIDC publish it uploads the verified tarball and its SHA-256 checksum with `gh release create --verify-tag --generate-notes`; the tarball selector supports scoped package filenames.
- **Audited legacy doctor baseline** - an explicit exact-count baseline under `.scopegrain/state/doctor-baseline.json` accepts only the two historical evidence checks without altering any legacy record; malformed or mismatched baselines fail closed.
- **Discovery scan policy 8/5000** - the shipped `discoveryScan` caps were raised from 4/1000 to 8/5000 by explicit policy decision, so the live tree scans without truncation warnings.
- **Doctor informational warning classification & discovery re-pin on `update --reconcile` (task `804`)** -
  `doctor --programmed` separates non-blocking advisory/grandfathered checks
  into `informationalWarnings` while keeping them in `warnings`;
  `update --reconcile` executes the same surgical discovery re-pin as
  `init --repin` (preview and apply, returning `status: 'error'`, typed
  `reason`, and `partialWrites` on failure), and `update --diff` reloads the
  config after `--apply` so the returned `discoveryDiff` reflects the
  repaired fingerprint.
- **Technical stabilization (`f6-suite-doctor`)** - the full Node suite is
  green and free of the `fast-check` dependency: the three `pbt-*` suites
  now use the local deterministic `tests/pbt-support.mjs` generator (the
  MCP runtime dependencies remain required and this run resolved them from
  the toolchain's parent `node_modules`, declared in
  `docs/internal/verification.md`); `api-scan-cache` drives injected clocks,
  `gate-bridge-hardening` uses the documented `evaluateAll` deadline seam
  and `task-registry-coherence` polls for a ctime tick, removing all
  declared flakes; `docs/internal/legacy-rules-mapping.md` (ES/EN) regenerates its
  lazy-loading table from the real catalog tree and
  `tests/foundation.test.mjs` mirrors `docs/ecc-agents-skills-inventory.json`.
  Canonical run recorded in `docs/internal/verification.md` (ES/EN): `npm test`
  exit 0 with 3589 tests / 3587 pass / 0 fail / 2 skipped, viewer 436/436,
  eval 40/40, 10k task-registry scale and default-retention review (43/43),
  and local `doctor` at 47 ok / 10 warnings / 0 failures after
  `update --apply` + `update --reconcile --apply` (including the declared
  discovery/stale-decision warnings left by reconcile). Docs touched outside
  the declared task scope and declared in the commit.
- **Viewer: global user configuration section (`f3-global-settings`)** -
  `src/core/global-config-edit.mjs` adds a governed editor for the user's
  GLOBAL config (onboarding defaults in `~/.config/scopegrain/config.json`,
  `$XDG_CONFIG_HOME` or `SCOPEGRAIN_USER_CONFIG`) with a CLOSED catalog
  (`locale`, `hosts`, `methodology`, `preferences.style`,
  `preferences.model`), validation through `validateUserConfig`, and
  declared exclusions (`schemaVersion`, `versioning`, `analytics.projects`,
  workspace/paths and keys outside the user-config contract). New
  independent opt-in `--allow-global-config-write` adds `GET/PUT
  /api/global-config` (same per-startup write token and closed-body
  preview-then-CAS flow: sha256 of current bytes, or empty-bytes sha256 when
  the file does not exist; verified lock, backup under
  `<paths.state>/global-config-backups/` and atomic rename). Workspace
  configs are never read or overwritten; a disabled global config reports
  `available:false` and refuses writes. The System view mounts
  `GlobalConfigEditor` beside the project config and data editors, showing
  only the allowed fields, read-only/disabled states with the opt-in
  command, and the declared exclusions. Covered by
  `tests/global-config-edit.test.mjs`, `tests/api-global-config-write.test.mjs`
  and `viewer/src/components/GlobalConfigEditor.test.tsx`; viewer/API/CLI
  docs regenerated or updated (declared outside task scope).
- **Action selection of agent and personalized skills (`f5-selection`)** -
  `src/core/task-suggest.mjs` adds a closed 15-action map
  (`ACTION_SELECTION_MAP`: `plan`, `task-file`, `implement`, `debug`,
  `review`, `research`, `security`, `test`, `docs`, `release`,
  `performance`, `frontend`, `migration`, `integration`, `ops`) to a
  canonical agent plus personalized skills, including ECC-adapted skills from
  `f5-personalize`. `resolveTaskAction` infers the action deterministically
  from task metadata (explicit `--action` override, fallback `implement`);
  `suggestActionSelection` returns `selection` with `agent`, `skills` (tier
  and reasons), `missing` and declared metadata without writing anything.
  `task suggest` and MCP `scopegrain_task_suggest` expose `selection`; the
  `--record` path now accepts `--agent` and/or `--skills` plus `--action`
  and persists `agentRole`, skills union and auditable
  `SKILLS_CARGADAS`/`AGENTE_SELECCIONADO` notes in one CAS meta update.
  Dogfood real selection recorded on `f5-selection` (task-file ->
  `requirements-analyst` + `clarify-intent`, `writing-plans`,
  `discernment-nudge`, ACT rev 2) and pinned by
  `tests/action-selection.test.mjs`; docs `action-selection.md` ES/EN and
  CLI reference updated.
- **Neutral ECC agents and skills import (`f5-agents-skills`)** - the canonical
  catalog now ships 67 ECC agents and 272 ECC skills converted from the pinned
  snapshot `affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` under
  the existing declarative boundary (no executable payload, no execution):
  `resources/manifest.json` bumps `0.1.33 -> 0.2.0` (507 entries: 109 `core`,
  394 `advanced`, 4 `experimental`; 37 aliases), with the imported resources
  in the `advanced` tier so `minimal`/`core` selections stay unchanged.
  `docs/ecc-agents-skills-inventory.json` reconciles all 72 agents and 328
  skills with status and exclusion reason (22 secret-gate 616, 26
  placeholder, 12 conditioned-NOTICE 558, 1 excluded-license 558); the 132
  declarative support files stay under their skill directory. Imported
  resources are exposed as native host proposals and validated through the
  existing pack install/mount path (7 packs, 339 entries mounted in the
  disposable smoke). `tests/ecc-agents-skills-import.test.mjs` pins inventory,
  manifest, hashes, declarative/secret boundaries, selection and host
  availability; imported entries ship in English and the viewer falls back to
  the canonical English description (catalogEs test scoped to curated
  entries).
- **Personalization of ECC agents and skills (`f5-personalize`)** -
  `docs/ecc-agents-skills-personalization.json` records one decision for each
  of the 400 source pieces: 339 `adapted` (67 agents + 272 skills; the
  neutral `Scopegrain adaptation v1` block is applied uniformly after
  frontmatter, with triggers recorded per piece:
  ECC/host/tool/model/layout/slash-command/subagent/auto-execution/install-network/operational-command;
  the block declares canonical roles/rules precedence, tool semantics,
  upstream layout/path precedence, the no-execution and consent boundary,
  evidence-honest tone and reviewer/owner authority) and 61 `excluded` (the
  import exclusions: 22 secret-gate, 26 placeholder, 12 conditioned-NOTICE,
  1 excluded-license); 0 `verbatim` because the contract layer is uniform.
  Imports stay in `advanced`
  (catalog 507 entries, manifest 0.2.1); `tests/ecc-agents-skills-personalization.test.mjs`
  verifies registry reconciliation, adaptation block contract, trigger-free
  verbatim proof, hashes and catalog integrity.
- **Guided personal onboarding questions (`f4-questions`)** -
  `init --guided --personal` asks eight explained families (roster and
  per-role permissions, model pins, plugins/style, sandbox, skill scoring,
  memory and rotation, pipeline checkpoints, telemetry) with a recommended
  default derived from authored policy. Answers are recorded as a JSONL
  decision record under `<paths.decisions>/onboarding-personal.jsonl`
  (`family`, `choice`, `default`, `provenance` default/explicit, `source`,
  `date`) and never merged into `config.json`. The answers schema accepts an
  optional `personal` object; `--defaults` never enables it. The record is
  append-only by convention: an identical re-run is a noop and a disagreeing
  answer fails with `INIT_CONFLICT` instead of rewriting an owner decision.
  Extending the answers schema marks prior resumable init sessions stale, as
  the session contract declares (resuming them stays an explicit opt-in).
- **Governed project-data editor in the viewer (`f3-project-data-edit`)** -
  the System view gains a data section that edits only a CLOSED catalog of
  project data through the local API (`src/core/data-edit.mjs`): the
  owner's `<configDir>/context.md` (line diff preview, digest CAS,
  `<paths.state>/data-backups/` backup, verified lock + exclusive temp +
  fsync + rename; never touched without an explicit owner action), a note
  correction as a NEW note superseding an existing one (notes stay
  append-only; the proven note store validates it, tags are preserved),
  and task semantic fields by id (`disposition`, `priority`, `backlog`,
  plus the closed `task-meta` keys backlog/priority/severity/type/effort/
  source/dependsOn/goalIds) through `updateTaskMeta` with revision CAS; a
  named backlog keeps the shared task-400 creation freeze (now one
  `src/core/backlog-freeze.mjs` used by the CLI, MCP and this editor).
  `GET /api/data` serves the catalog with current context.md state and the
  declared exclusions (state/lifecycle, evidence/verification/review,
  contract content, steps/notes, structured meta keys, journal, workspace,
  identity, active rules, deletion and the stores with their own channels).
  `PUT /api/data` exists only behind the new `view --allow-data-write`
  opt-in (plus the per-startup write token): `{field, target?, value}`
  previews and the same body with `expectedDigest` (context.md/note) or
  `expectedRevision` (task) applies under CAS. The viewer renders one
  validated form per field with current → proposed preview and an explicit
  confirmation; without the opt-in every control is disabled and says how
  to enable it. No free-form JSON editor exists.

- **Governed project-config editor in the viewer (`f3-project-settings`)** -
  the System view gains a configuration section that edits only a CLOSED
  catalog of safe `config.json` fields (`locale`, `intake.mode`, every
  declared `paths` key) through the local API. `GET /api/config` serves the
  catalog with current values, the file digest and the declared exclusions
  (hosts/integrations, versioning, methodology, verification, discovery,
  project identity, catalog selection, workspace/journal/integrity keys).
  `PUT /api/config` exists only behind the new `view --allow-config-write`
  opt-in (plus the per-startup write token): `{field, value}` previews and
  `{field, value, expectedDigest}` applies under CAS. Values go through the
  real config validators, the previous file is backed up under
  `<paths.state>/config-backups/` and the new bytes land via verified lock +
  exclusive temp + fsync + rename. The viewer previews current → proposed,
  shows validation errors and requires an explicit confirmation before
  applying; without the opt-in the section is disabled and says how to
  enable it. No free-form JSON editor exists.

- **Persisted discovery summary (`f2-discovery`)** - `inspectProject` adds
  an additive `projectSummary` section to the discovery record
  (`schemaVersion` stays 1; old `discovery.json` documents keep loading):
  detected languages with exactly ONE main language (greatest LOC, ties in
  deterministic name order), the detected goal/spec with `source` and
  `confidence`, and representative modules (workspace areas plus
  `src/<sub>`-style sections) with file counts and derived roles. It is
  derived from the stored structure index when available, otherwise from
  the same bounded structure walk at the discovery policy limits, and
  truncation is declared as `SCAN_TRUNCATED`/`SCAN_PARTIAL_DEPTH` instead of
  inventing coverage. `context` carries it as a bounded, tolerant
  `discovery` section; `inspect --save [--apply]` re-pins it (preview by
  default) and `init` seeds it into `discovery.json`.
- **Project tools registry (`tools list|show|register|remove|discover`, MCP
  `scopegrain_tools_*`, f2-tools-registry)** - a closed, versioned manifest at
  `<configDir>/tools/tools.json` records the project's helper scripts with
  `{id, name, purpose, entry, sha256, language?, createdAt, updatedAt}`. The
  entry is a project-relative path validated with `resolveInside`, and the
  hash is always derived from the real file bytes (the closed input rejects a
  caller-supplied hash); registrations are duplicate-name checked and
  mutations are lock-guarded atomic temp+rename writes. `remove` takes an id
  or name; `discover` read-only scans `paths.scratch/scripts` and `scripts/`
  for executable extensions and separates unregistered entries from
  registered ones whose hash changed, while `discover --apply` registers the
  former (basename-derived name, purpose `discovered`) and refreshes the
  latter (a name conflict is declared, never overwritten). Nothing registered
  is ever executed. Five MCP tools mirror the CLI (`tools_list`,
  `tools_show`, `tools_register`, `tools_remove`, `tools_discover`; the two
  writers keep the `allowWrite` gate).
- **Standard project paths (`f2-folders`)** - the configurable path contract
  grows to 13 keys: the 7 original ones stay mandatory and `reviews`,
  `strategy`, `avance`, `specs`, `wiki` and `references` are optional,
  normalized in memory from the policy defaults so an existing config keeps
  loading unchanged and its bytes are never rewritten. Defaults live under
  the workspace (`references` at `.scopegrain/library/references` to avoid the
  catalog tree). `reviews` is a workspace for loose documents; the formal
  review store stays under `<reports>/<reviewSubdirectory>`.
- **GitHub status in the viewer (`GET /api/repo`, f1-pr-issues)** - a new
  read-only route serves pull requests, issues, workflow runs and an
  aggregate (`prsOpen`, `issuesOpen`, `runsFailing`, `runsInProgress`, last
  run) gathered through fixed `gh` read commands (`repo view`, `pr list`,
  `issue list`, `run list`) with no shell, a controlled child environment
  and bounded time/output; `limit` is 1..100 (default 30). Failures are
  declared, not thrown: `available:false` when `gh` is missing, per-command
  `errors[]` with redacted detail otherwise, and no token ever reaches argv,
  env, logs or the payload. The viewer gains a 19th "GitHub" view with
  summary, PR, issue and workflow-run sections plus empty/loading/error
  states and a reload button.
- **Surface usage in the viewer metrics (`GET /api/metrics`, f1-progress-activity)** -
  when `view` is started from the CLI, the CLI hands over the surface catalog
  and `/api/metrics` mirrors the `metrics --usage` report as `surfaceUsage`
  (window, coverage, CLI/MCP catalogs with their used rows and unknown-origin
  buckets), with no new route and no writes. The Metrics view renders it
  read-only; embedders that create the API without a catalog keep the
  previous payload shape.
- **Notes in the viewer (`GET /api/notes`, f1-inbox-notes)** - the proven
  note store now has a read-only API surface with optional `q` text search
  (title/body/tags) and a bounded `limit`, plus a "Notes" panel with
  debounced search inside the viewer's Memory view. No write route exists:
  notes are still created from the CLI/MCP.
- **`init --profile/--with` (CLI)** — declares the catalog preset in any init
  mode (also via an answers file's `catalog.selection`); it is persisted as
  `catalog.selection` (`{profile, with[]}`) in the project config and bounds
  the mounted catalog. Without a preset the full governed catalog stays the
  default, and `doctor`/`update` compare against the persisted selection
  instead of reporting a perpetual upgrade.

- **`goal update` (CLI) and `scopegrain_goal_update` (MCP)** — set
  `metrics`/`successMetrics`/`guardrails` on an existing goal with a closed
  shape, CAS by revision (stale revisions fail with `REVISION_MISMATCH`),
  immutable fields preserved, and the MCP tool delegating to the same core.
- **Suggestive task heuristic (`task suggest`, MCP `scopegrain_task_suggest`)** —
  deterministic scoring of catalog skills against task metadata
  (type/title/contract/scope) with declared `reasons`. Suggestive only:
  it never writes `task.skills` by itself and never enters the skills bucket;
  the explicit `--record --skills` path persists an auditable selection.
- **Native edit-class gate channel (`task gate`, `host gate`)** —
  `task gate` evaluates state, methodology and preAction policy and returns
  the exit contract `0` allow / `2` deny / `3` require-gate / `1` error.
  Devin, OpenCode and Antigravity can materialize project-local hook-gate
  artifacts only through explicit consent (`host activate --gate-only --apply` or
  `init --install-hooks --apply`). This is non-adversarial workflow control
  limited to edit-class tools, not a sandbox: read-class tools are ungated;
  shell, network, MCP and host UI actions remain outside the hook contract.
- **Gate coverage extended to edit+exec where wired (ADR 0008 supersedes
  0004)** — native hook gates now evaluate edit-class and, on surfaces wired
  for it (OpenCode today), exec-class tools by delegating to `task gate`;
  Devin/Antigravity remain edit-only in their artifacts and Claude remains
  experimental without a live pilot. Network, MCP and host UI remain outside.
  The edit-class bullet above describes the previous posture.
- **Workflow/catalog selectivity** — lazy-by-default workflow packets with
  estimated resource cost, token-budget routing, support-tier metadata,
  intent-oriented catalog command aliases and profile/resource tier
  classification.
- **Operator and evidence surfaces** — graph/file-impact API, rules index,
  task-link suggestions, approval batch answers under declarative policy,
  memory-rule proposals through capture review, verification output asserts,
  eval replay and viewer cache/reload improvements.
- **Telemetry and evaluation scaffolding** — Devin consumption adapter with
  explicit real/estimated/unavailable postures, terminal outcome telemetry,
  and the paired benchmark v1/v2 corpus/runner. Both benchmarks were
  **executed on 2026-12-17** with the OpenCode executor (SubQ 1.4): v1 60/60
  runs (30 pairs) and v2 60/60 runs (10 scenarios x 2 arms x 3 repetitions),
  both **saturated at 30/30 success per arm**, so they publish no quality
  claim; the raw records live under `eval/benchmarks/`. The Devin executors
  remain blocked without credentials or explicit spend confirmation.
- **External pilot package** — `docs/internal/pilots/` contains preparation,
  validation criteria and opt-in telemetry forms. It contains no external
  participants, field metrics or validation outcome.
- **Static gate for the core** — `eslint.config.mjs` (correctness rules only,
  no formatting) and `tsconfig.core.json` (`checkJs` over an incremental
  allowlist that currently type-checks 47 modules through the import graph)
  run as blocking CI steps. The first pass found two real defects, both
  `no-undef`: the `converge` lookup already fixed and a swallowed
  `toCanonicalRelative` call in `lifecycle.mjs`.
- **Paired benchmark v1 corpus expanded** — 10 → **30 scenarios** (7 bugfix,
  7 feature, 6 refactor) and 20 → **60 runs**, with per-scenario class,
  acceptance timeout and a labelled pre-edit failure kind.
- **Pre-registered pilot protocol** — `docs/internal/pilots/validation-criteria.md`
  fixes hypothesis, primary/secondary metrics, success and refutation
  thresholds, exclusions and analysis plan before any data is seen.
- **Declared gate coverage** — `policy/operation-limits.json` gains
  `gateCoverage` (`edit-class` | `full`, closed enum with a legacy default);
  `doctor` reports it and names the classes it does not intercept.

### Removed

- **`src/runner` retired (task 760)** — the process-execution sandbox
  (local provider, backend routing, verifier policy, session goals,
  workspace seed/sync) and the docker/remote stubs are gone. It had no CLI
  or MCP entry point and was absent from the architecture map; the
  architecture document now lists every remaining execution exception
  (merge-step/worktree git, verify run, VantaDB runtime, post-commit hook,
  ACL probes). The verifier-policy contract survives as written guidance
  for an external runner.

### Changed

- **CI portability** - the POSIX worktree sync test now treats the symlinked `.opencode` mirror as live (only the Windows copy proves preview isolation); the viewer SessionsView focus-return assertion waits for the close effect; the Windows CI startup budget has a bounded 160 ms allowance while the local reference budget stays 100 ms; viewer `jsdom` was raised from 26 to 31 to clear the blocking `parse5` advisory.
- **One readiness predicate and indexed registries (audit R-2/R-3)** — MCP
  `next_task`, the session packet, `plan next`/waves and the ACT gate now
  derive readiness from `src/core/readiness.mjs` (typed reasons: direct and
  transitive plan dependencies, member triage, pending owner decisions, stall
  and methodology gates, unreadable plan governance). ABANDON with a terminal
  disposition now satisfies dependents everywhere, matching the gate.
  **Contract change in `plan next`:** a member that the DAG alone called
  `ready` but a gate denies is now reported `blocked` (with additive
  `reasons`); `status` values remain the same vocabulary and `blockedBy` keeps
  its plan-key shape. Task listings are indexed by stat signature with
  explicit invalidation on writes, the plan registry is read once per
  operation, and `task list` accepts opt-in `--limit`/`--cursor` (no flags =
  the previous full listing).
- **Canonical catalog layout restructured by tier** — canonical manifest
  entries now live under `resources/core/`, `resources/advanced/` and
  `resources/experimental/`; `resources/i18n/` holds translations outside
  that count. `resources/manifest.json` is v0.1.31 with 168 entries and
  36 aliases (44 skills, 26 rules, 21 commands, 15 agents, 42 references,
  14 prompts, 5 profiles, 1 MCP descriptor). Tier guides selective loading,
  not permissions.
- **Viewer redesign ("grano" visual system)** — new design tokens, a shell
  grouped into Today/Log/System sections and a day-oriented Summary; all 17
  views (including the kanban Board and the State view) restyled, with 797
  EN/ES i18n keys at 100% parity. The viewer stays read-only by default.
- **Core packaging boundaries** — CLI dispatch split into cohesive modules;
  plans, journal and API queries expose public `index.mjs` domain packages
  while legacy modules remain re-export shims.
- **Documentation catch-up for v0.1.1 surfaces** — `task check-action`, the
  `dist` catalog/bundle/extension/preset family, `capture proposals`/
  `capture review` and `helper install`/`helper list` are documented without
  changing their already shipped behavior.
- **Quickstart onboarding** — the three-command path can install hook-gate
  artifacts only after explicit `--install-hooks` consent. Local scripted
  E2E evidence measured 8.17 s from init to a task in `CLOSE`; this is a
  disposable-fixture automation result, not human onboarding validation.
- **Documentation and evidence resynchronized** — current public counts are
  195 CLI subcommands, 51 MCP tools (31 read-only local, 6 backend-read,
  12 local-write, 2 discard-write), 41 local API GET routes (one opt-in PUT),
  17 viewer views and the tiered 168-entry catalog. Separate local operational
  executions reported post-roadmap `npm run test:fast` at 1995/1995 passing
  and post-reconciliation `doctor` at 38 ok / 2 warnings / 0 failures; both are
  maintainer-machine evidence under Git-ignored `.scopegrain/reports/`, not reproducible release
  gates. The release gate is `npm test` (bounded parallel, concurrency 4) plus
  the viewer lane required by `prepack`; a fresh run on 2026-12-01 reported
  **2070 tests, 2069 pass, 0 fail, 1 skipped in 561 s**, and the declarative
  eval lane reported 5/5.
- **Parallel test execution** — `npm test` now runs with
  `--test-concurrency=4` and `npm run test:fast` with `6`, cutting wall time
  from >38 min (serial, unfinished) to ~9.4 min on a 12-core machine. The
  previous serial entry point is preserved as `npm run test:serial` for flake
  bisection. File-level isolation (one process per file) keeps the existing
  `tests/.tmp` and env scrubbing guarantees.

### Fixed

- **Issues from the 2026-12-28 release audit** - Ubuntu CI `worktree sync` false failure, viewer focus timing on CI, viewer dependency audit (`parse5` via `jsdom@26`), Windows startup-budget noise, doctor generated-policy drift after the policy change, and the scoped tarball filename in the release gate.
- **Windows CRLF checkouts reported every project as diverged** — the managed
  section comparison normalized the on-disk text but not the freshly rendered
  template, so with `core.autocrlf=true` (the Windows default) `doctor` marked
  `AGENTS.md`/`CLAUDE.md` as differing right after `init`. Both sides are now
  normalized.
- **Transient Windows rename failures** — every atomic rename in `src/` goes
  through `renameSyncWithRetry` (EPERM/EBUSY/EACCES while a scanner holds the
  destination), not only the init-session rewrite. This was the cause of the
  intermittent CI failures under load.
- **Platform-specific test paths** — `structure.test.mjs` hardcoded the Windows
  separator, so the structural-index assertion could never pass on Linux.
- **Uninstall candidate detection** — `prepareUninstall` called
  `toCanonicalRelative` without importing it; the resulting `ReferenceError`
  was swallowed by a `catch`, so the "provably harness-created copy" check
  never ran and files the harness did create were reported as user-modified.
- **MCP argument bounds** — `goal_create` array arguments (`successMetrics`,
  `guardrails`, `linkedPlanKeys`) now advertise an item cap, and guardrail
  strings advertise a length cap, so every string argument stays bounded on
  the wire.
- **Packaged metadata expectation** — the packaging test now accounts for
  `server.json`, which ships with the tarball since the MCP registry metadata
  change.
- **`cross-spawn` advisory** — the transitive production dependency of the MCP
  SDK was bumped from `7.0.6` to the patched `7.1.2` line
  (GHSA-ghv9-86vm-4v8m, Windows command injection); `npm audit` reports zero
  vulnerabilities. `7.1.2` was published 2026-11-29 and no older patched
  release exists, so the usual seven-day soak is waived here on purpose.

- **Windows verification shims** — `verify run` resolves extensionless Node
  npm/npx shims to their real entrypoints without invoking a shell, while
  `.cmd`/`.bat` wrappers stay rejected.
- **`task converge` on `planKey` tasks** — convergence threw a
  `ReferenceError` for tasks carrying a `planKey`; the lookup now resolves
  the referenced plan instead of aborting the verb.
- **Journal recovery residue** — `journal acked` and `journal compact` were
  blocked by a leftover operation record without an `intent`; such residue no
  longer deadlocks the acknowledgement/compaction path.
- **Methodology anti-thrash gate** — the `STALL→PLAN→ACT` cycle now counts as
  rework, so repeatedly stalling to re-plan no longer evades the thrash gate.
- **Plan conclusion lost update** — `concludePlan` re-reads the plan under the
  lock before writing, removing the read-modify-write window.
- **Goals V2 over MCP** — goal tools now drive the full V2 lifecycle
  (`open`, `achieved`, `dropped`, `proposed`, `active`, `at-risk`, `verifying`,
  `stalled`, `abandoned`) rather than the legacy three states; the MCP tool
  inventory was resynchronized to the server (`40` tools: `26` `READ_ONLY`,
  `6` `READ_BACKEND`, `6` `WRITE_LOCAL`, `2` `WRITE_DISCARD`), with
  `scopegrain_context` reclassified as `READ_BACKEND` because it can spawn the
  enrolled VantaDB binary.
- **Worklog encoding** — malformed UTF-8 in worklog bodies now returns `422`
  instead of `500`.
- **Goal window truncation** — a truncated goal window fails closed with
  `GOAL_LOG_TRUNCATED` instead of returning a partial read; the capture
  decision log is compacted.
- **Telemetry accounting** — `estTok` deduplicates per document, and
  `'declared'` is added to `DEVIN_POSTURES` so the declared posture is not
  reported as unknown.
- **Generated-state and download hardening** — the generated `.gitignore`
  covers `state/integrity/` and `state/verify-commands.json`; VantaDB download
  redirects are pinned; `tar` is resolved through `realpath`; stderr output is
  redacted; `memory_status` no longer emits absolute paths.

## [0.1.1] - 2026-11-22

### Added

- **Global user onboarding config (`config path|show|set`)** — optional
  user-level defaults (`locale`, `hosts`, `methodology`, `versioning`) at
  `~/.config/scopegrain/config.json` (or `$XDG_CONFIG_HOME` /
  `$SCOPEGRAIN_USER_CONFIG`, disable with `none`). Permissions,
  verification commands and project paths are forbidden; workspace config
  always takes strict precedence at runtime and re-init.
- **Persisted plan-run wave progress (`plan run KEY --apply`)** — bounded
  atomic checkpoints (max 50) under `<state>/plan-runs/<key>.json` under
  verified locks, surfaced via `GET /api/plans/:key` (`runState`) and
  `PlansView` (with clickable wave task chips, fixing `[object Object]`
  rendering).
- **Session resume context in viewer (`GET /api/sessions/:id`)** —
  read-only `resumeContext` panel in `SessionsView` (linked task state
  and refs, budget usage bar, last action, exact `session resume` CLI
  command).
- **VantaDB L3 persona/preferences projection (`vantadb sync-persona`)** —
  opt-in, preview-by-default, idempotent projection of ownership-proved
  `preference` and `decision` captures into `l3/sg-persona-<scopeHash>`
  with readback verification and rejection of unproved files.
- **Explicit structural index refresh (`structure refresh`)** — stat-only
  no-op when fresh, bounded preview/apply when stale, while keeping
  `context` strictly read-only (`refreshPolicy: "explicit"`).
- **Remaining `doctor` checks** — `mcp-deps` (optional, non-blocking),
  `viewer-build` (informational), `user-artifacts` (bounded JSON/UTF-8
  integrity check) and `user-config` (warning on malformed global file),
  bringing `doctor` to 32 checks.
- **CLI version/help flags (`--version`, `-v`, `-V`, `-h`)** — prints
  `{name, version, node}` without conflicting with `vantadb setup --version X`.
- **Legacy workflow parity & portable YAGNI preset** — expanded
  `resources/commands/investigate.md` with the 6-phase research procedure,
  mapped all 5 legacy workflows in `provenance/legacy-inventory.json` to
  canonical commands (`resources/manifest.json` bumped to `0.1.1`), and
  added `examples/preset-yagni.json`.
- **Test fixture optimization** — `bootstrappedMiniCtx`, `test:smoke`
  (215 tests in ~43 s), `test:fast`
  (`npm run test:fast -- --test-concurrency=2`), and
  parameterized `assertOwnedStoreContract`; full serial suite recertified
  at **1411/1411 pass** plus **17/17 viewer tests** and 30-screen EN/ES
  Playwright visual audit with screenshots and walkthrough video under
  `docs/assets/`.

### Fixed

- **POSIX shebang in `bin/tasksystem.mjs`** — normalized CRLF to LF to
  match `bin/scopegrain.mjs` so global installs execute cleanly on
  Linux/macOS.
- **Trimmed npm tarball (<1 MB)** — excluded `docs/assets/` media from
  `package.json` `files` while keeping `viewer/dist` and all written docs.
- **Viewer layout & reload bugs** — fixed `TasksView` split-pane column
  clipping, `SessionsView` `[id]` reload dependency and `Close` header
  alignment, `PlansView` wave task object rendering, and `App.tsx`
  distinct header/boundary keys.

## [0.1.0] - 2026-11-21

### Added

- **Automatic context rehydration (VantaDB)** — when a backend is
  enrolled, `context` injects a bounded `memory_recall` over distilled
  L1 memories and `session resume` plus MCP `scopegrain_session_resume`
  inject `memory_context` per `recordId` over the `sg-formal-v1-*`
  namespaces. Both degrade to explicit markers (`{ enrolled: false }`
  unenrolled, `{ error }` on backend failure), never abort the packet;
  `--no-vantadb` skips the spawn and `--timeout MS` bounds it (15 s
  default). The MCP surface stays read-only.
- **`update --diff`** — attaches `discoveryDiff` to the update result,
  flagging evidence drift before generated files are re-projected.
- **Doctor: stale locks and host-fragment drift** — locks classify
  dead-pid (self-recoverable warning) vs live-pid (never broken) vs
  metadata-less beyond TTL; host fragments are re-rendered and compared
  against installed bytes, reporting divergence.
- **`researchEscalation` gate** — three `VERIFY→ACT` reworks without an
  intervening `RESEARCH` visit now block the next `→ACT` transition
  (`RESEARCH_ESCALATION_REQUIRED`), enforcing the actionable half of the
  authored methodology policy.
- **Structural project index (`structure`)** — bounded scan of the
  project tree producing a persisted index at
  `<state>/cache/structure-index.json`: file inventory, LOC/bytes per
  language, import specifiers, internal/external dependency edges,
  fan-in/fan-out and heuristic complexity, plus a deterministic
  fingerprint for change detection without rescanning. `scan` previews,
  `--apply` persists, `status` reports freshness, `show` returns the
  document. `init --apply` seeds the index and `context` surfaces its
  freshness so agents know when to refresh.
- **`investigate --diff`** — exposes `diffInvestigation`: compares the
  live semantic investigation against recorded discovery evidence and
  reports fingerprint drift, added/removed manifests, lockfiles, stacks,
  commands, new host signals, stale decisions and notes. `doctor` embeds
  the diff in its fingerprint warning.
- **Doctor operational checks** — Node runtime version, canonical policy
  parsing, journal internals (outbox/archive), verify store, sessions,
  worklogs (including rotated archives), record-ownership sidecars,
  `vantadb.json` shape (no runtime — the core stays free of
  `child_process`) and managed git hooks.
- **Owner essentials** — dedicated operator section in `README.md` /
  `README.es.md` and an operator card in the viewer's System view:
  the handful of verbs a human needs (`init`, `doctor`,
  `investigate --diff`, `structure`, `view`, `verify`, `approval`)
  plus the consent boundaries.
- **`docs/en/capability-map.md`** — English twin of the capability
  catalog; the Spanish map now records the resolved and remaining audit
  findings.

### Security

- **Viewer API hardened against DNS rebinding** — every request must be
  addressed to the loopback socket (`Host` hostname must be a loopback
  literal or `localhost`; a non-loopback `Origin` is rejected with
  `421 MISDIRECTED_REQUEST`). Responses now carry `Content-Security-Policy`,
  `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options: DENY`
  and `Referrer-Policy`. `NOT_FOUND` now maps to HTTP 404.
- **VantaDB binary trust** — the enrolled `binaryPath` must name
  `vantadb-server(.exe)` and resolve outside the project root, so a
  versioned `vantadb.json` can never select in-repo bytes to execute.
  Enrollment pins `binarySha256` and every spawn verifies the digest
  when present; synchronous `spawn` failures now surface as
  `VANTADB_SPAWN_FAILED` instead of `INTERNAL`. The generated
  `.scopegrain/.gitignore` now ignores `/vantadb.json` and
  `/context.md`.
- **Hook installation containment** — a crafted `.git` `gitdir:` pointer
  can no longer redirect hook writes outside the project root, and
  interpolated paths in the managed hook block are single-quoted
  (project names containing `"` can no longer inject shell). Hook
  writes use a random exclusive temp name.

### Changed

- **Publication packaging** — `private` removed; `bin`
  (`scopegrain`/`tasksystem`), trimmed `files` (`bin`, `src`, `resources`,
  `policy`, `templates`, `schemas`, `provenance`, `docs/*.md`,
  `docs/en/*.md`, `viewer/dist`, `examples` — 979 kB tarball) and
  repository/homepage/bugs/keywords metadata declared so the package is
  installable (`npm i scopegrain` / `npx scopegrain` / `npm link`).
- **Apache License 2.0 declared** — `LICENSE`, `NOTICE` and `AUTHORS`
  added at the root (`Copyright 2026 The Negent Mind Authors`);
  `package.json` license set to `Apache-2.0`; SPDX headers applied to
  every tracked `.mjs` and to `verify.yml`; `.md`/`.json` files are
  covered by `LICENSE` + `NOTICE`. Registry publication remains gated on
  explicit owner authorization. The provenance gates for license choice
  and the 65 reused-ID authorship attestation are recorded as resolved in
  `docs/internal/provenance.md`.
- **Stale lock recovery** — lock payloads are now JSON `{t, pid, at}`.
  A lock whose writer pid is provably dead is reclaimed on the next
  acquire; a live pid is never broken; metadata-less locks (legacy bare
  tokens, zero-byte sentinels) reclaim only past a one-hour `mtime` TTL.
  Reclaim re-verifies `dev`/`ino` so a delete+recreate race preserves
  the successor's lock. The journal's `.lock` uses the same path, so a
  crashed writer no longer wedges every journaled write. The guarantee
  is documented in `docs/journal-recovery.md`.
- **`journal compact`** — new verb archiving terminal operations
  (committed + fully acknowledged, or abandoned after recovery) intact
  to `archive/operations/`; pending, active and unacked operations are
  kept. Provenance is preserved byte for byte and readers resolve both
  locations. `head.json` now maintains `pendingOperations`, and session
  start reads `pendingJournalOperations` from it instead of scanning
  intents (the context packet field was renamed accordingly).
- **Oversized worklogs no longer break `context`** — logs beyond the
  document cap are read from a bounded tail window (partial first line
  dropped at the byte level, so split UTF-8 sequences cannot fault the
  decode) and reported as `{ truncated: true, entries }`; unreadable
  logs and goals degrade to an error marker inside the packet rather
  than aborting session start.
- **Worklog rotation** — on append, an active segment already over the
  document cap rotates whole into `paths.memory/archive/` (immutable,
  never deleted), so a single log file no longer grows without bound.
  Rotation is best-effort: a file held open elsewhere defers it and the
  append still succeeds.
- **Lazy CLI imports** — `src/cli.mjs` defers every subsystem import to
  `await import()` inside each command body (plus dispatch-local loads
  for alias catalog, `inspect`, `doctor` and `metrics`), so startup no
  longer pays for modules the invoked command never uses. All command
  names, flags, help text and output contracts are unchanged.
- **Policy caching** — `loadPolicy`, `loadJournalPolicy`,
  `loadMethodologyPolicy`, `loadOnboardingDefaults` and `loadLimits`
  return deep-frozen cached objects (`loadLimits` keyed per `policyDir`
  so test fixtures stay isolated); a failed load never poisons the
  cache. `resetPolicyCaches()` exists for test fixtures only.
- **`preflightPlan` collision check is O(n log n)** — canonical sort +
  adjacent-pair prefix detection instead of comparing every ordered
  pair, canonicalizing once per destination.
- **Owned stores factored onto one creation protocol** — the four
  immutable stores (specifications, designs, outcomes, captures) now
  delegate the closed-input/scope/serialization/ownership-proof protocol
  to `createOwnedRecordStore` in `owned-store.mjs`; each store declares
  only its domain rules (−~370 duplicated lines). Public store APIs and
  error codes are unchanged.
- **Backup/restore stream one document at a time** — `applyBackup`
  classifies, re-reads, hash-verifies and writes each entry before
  loading the next source; `applyRestore` classifies all entries first,
  then re-reads and re-hashes each payload at write time (TOCTOU).
  Peak memory is one document instead of the whole bundle; files
  created by a failed apply are still rolled back.
- **Terminal `ABANDON` state** — reachable from every non-terminal state
  except `CLOSE`, requires no evidence or methodology gate, and is the
  only legal destination for tasks whose `disposition` is
  `discarded`/`cancelled` (`DISPOSITION_BLOCKS` otherwise). Soft
  dispositions (`deferred`/`icebox`/`future`) remain advisory.
- **Honest evidence** — verification checks may now record
  `status: pass|fail|error` and reviews `approve|reject|changes-requested`
  (`recordableVerificationStatuses`/`recordableReviewVerdicts` in
  `policy/workflow.json`); `ACCEPT` still requires every check `pass`
  and verdict `approve`, now enforced explicitly.
- **`task meta` no longer rewrites `title`/`contract`** — approved
  content bound into the acceptance digest is immutable outside the
  lifecycle again.
- **Source writes are durable** — `writeFileExclusive` and `applyPlan`
  `fsync` before close, matching the journal's committed marker.
- **Private package posture** — `files`/`bin` removed from the manifest
  until a release direction is decided.

### Fixed

- **Plan V3 `update` emitted an invalid document** — the re-emission now
  preserves `specId`/`designId` (schemaVersion >= 2) and all
  `PLAN_V3_KEYS` (schemaVersion 3), and revalidates the emitted shape
  before the CAS write so an update can never persist an unreadable tip.
- `sessions.mjs` passed positional args to `readOwnedCurrent`'s options
  object, degrading failures to `undefined:`.
- `docs/security.md` (ES/EN) no longer claims the core never uses
  `child_process` or opens sockets; the bounded exceptions
  (`verify run`, loopback viewer, VantaDB downloader) are documented.
- `.agents/mcp_config.json` and `.devin/mcp_config.json` use
  project-relative paths instead of committed absolute machine paths.
- **MCP docs no longer claim read-only** — the server has carried six
  locally-mutating tools for a while (`memory_add`, `goal_create`,
  `goal_transition`, `task_disposition`, `next_task --claimBy`);
  `architecture.md`, `vantadb.md`, `README*.md`,
  `resources/mcps/scopegrain.json` and
  `resources/references/mcp-tools.md` now describe the real boundary.
  Historical session counts in `native-hosts.md`/`verification.md` keep
  their point-in-time numbers.

### Added

- **Viewer `ErrorBoundary`** — a render crash in one view now swaps to
  an accessible fallback (`role="alert"`, details, Retry, i18n) instead
  of unmounting the whole shell; the boundary is keyed by the active
  view so navigation auto-recovers. `TaskDag`'s SVG label is localized.
- **Viewer test/lint tooling** — Vitest + Testing Library + jsdom and
  a flat ESLint config (typescript-eslint + react-hooks) with `npm run
  test`/`npm run lint` scripts, wired into the viewer CI lane. Covers
  the i18n fallback, the cross-view navigation queue, the API error
  contract and the ErrorBoundary.
- **`owned-chain` unit coverage** — `tests/owned-chain.test.mjs`
  exercises the shared proof primitives (hash/bounds/parsing, scope
  validation, genesis/update pairing, binding, chain walk) against a
  real journaled fixture.
- **MCP contract tests always execute** — SDK/zod are hard
  dependencies, so the three MCP suites no longer skip when imports
  fail; a broken install now fails loudly.
- **Session-start context packet + persistent user knowledge** — new
  read-only `context` verb returns a bounded JSON packet
  (`schemaVersion: 1`): instructions/config paths, task counts and the
  `ready` list (PLAN tasks without disposition), open goals, recent
  `progress` entries, up to 3 resumable sessions and pending journal
  events. `.scopegrain/context.md` is the owner's persistent session
  knowledge file: read into the packet (capped at 32 KiB), never written
  by the harness. Session-start instructions were added to the generated
  entrypoints (AGENTS.md/CLAUDE.md template) and to
  `templates/project-instructions.md`.

- **Human-readable task documents** — `task doc --project P <UUID>`
  renders a task record to `<paths.tasks>/<uuid>.md`: front matter plus
  contract, scope, methodology, dependencies, steps, verification,
  review, notes and history sections. Idempotent: an unchanged record
  reports `changed: false` without rewriting.

- **Plan execution agenda** — `plan run <KEY>` derives the full
  dependency-respecting wave schedule from the validated DAG: parallel
  waves of tasks whose pending dependencies all landed in earlier waves,
  with triaged (`defer|skip|blocked`) tasks reported separately. The verb
  is read-only (`{plan, waves, triaged, unscheduled}`); the host/agent
  executes the actual task work — Scopegrain orders, it does not execute.

- **Viewer: full task metadata, task/plan files and localized states** —
  the Tasks view now renders every V3 field (methodology, estimate,
  source, scenarioRefs, relations, goals, verification, review, files,
  rendered task doc) and an 11-column table (priority, type, effort,
  backlog, disposition, deps, steps). New endpoints
  `/api/tasks/:id/doc`, `/api/plan-docs` and `/api/plan-docs/:name`
  expose the rendered task document and the human-readable plan files;
  a new Plans view lists both semantic plans and `.md` plan docs.
  `StateBadge` shows localized labels (`PLAN` → "Por hacer"/"To do")
  with the raw state code in the tooltip, and the top nav moved into a
  responsive sidebar. `task meta` now accepts `title`/`contract` so
  records can be rewritten (used to translate the whole backlog to
  Spanish via `scripts/translate-tasks.mjs`).

- **Viewer: markdown rendering, plan/goal progress and artifact docs** —
  `react-markdown` + `remark-gfm` render task docs, plan files, artifact
  bodies and loose documents (no `dangerouslySetInnerHTML`, GFM tables).
  `/api/plans` and `/api/plans/:key` now join member tasks with their
  live records: per-plan `status` (pending/in_progress/completed), done/
  total counts, `progress` % and execution `waves`. `/api/goals` joins
  tasks by `goalIds` (tasks, taskCount, tasksDone, progress). New
  `/api/artifact-docs?kind=` and `/api/artifact-docs/:kind/:name`
  surface loose `.md` documents (canonical dirs plus legacy
  `.scopegrain/<kind>/` flats) with parsed frontmatter. Memory view
  renders per-log columns (topic/text/ref, task/outcome/skills) and the
  Goals view shows progress bars plus linked-task rows that navigate
  into the task detail. `/api/plan-docs` entries carry title, status,
  kind and date parsed from frontmatter/filename.

- **State root migration `.tasksystem` → `.scopegrain`** — this project
  now uses the canonical default state paths (`.scopegrain/*`); all state
  was relocated. Journal/ownership validation is relocation-safe:
  `snapshotRef` and `sourceRel` anchors compare the record-identity tail
  (`snapshots/<hash>.blob`, `<kind>/<id>.json`) and the content digest,
  never a specific historical state root — committed events keep their
  original `.tasksystem` locators as immutable history.

- **Viewer: operational surfaces + visualizations** — new read-only API
  routes (`/api/sessions`, `/api/approvals`, `/api/catalog`,
  `/api/verify`, `/api/vantadb`, `/api/workflow`) expose session records,
  the HITL approval queue, the resource catalog, verified commands,
  backend status and the C0 workflow policy. New views: Sessions,
  Approvals, Catalog, System, Graph; task summaries now carry semantic V3
  fields (priority, backlog, disposition, type, dependsOn, relations,
  goalIds, steps, uncertainty) with list filters, badges and a detail
  panel that renders all V3 sections with cross-links. `viz.tsx` renders
  the lifecycle funnel (live counts per state) and a layered dependency
  DAG in pure SVG; `usePoll` gives data views auto-refresh.

- **Worklog → VantaDB projection** — `vantadb sync-memory` upserts the
  local operational logs (lessons/outcomes/progress/goals, still the
  authoritative store) as L1 `MemoryRecord`s under the project-scope
  `l1/sg-*` namespace, keyed by content digest (`sg-worklog-<log>-<h16>`)
  so re-runs report `skipped` and produce no duplicates. Each record
  carries `metadata.record_type: 'sg-worklog'` plus `log`, `entryDigest`,
  `taskId`, `kind` and the full entry payload.

- **Rule: subprocess environment isolation** — `mcp-integration` now
  requires spawned MCP servers to pin or strip the target server's
  profile/injection/taint/budget variables explicitly instead of
  inheriting the ambient environment (C1-class defect).

- **VantaDB integration hardening (audit-driven)** — spawn environment is
  now controlled: `VANTADB_MCP_PROFILE` pinned to `brain` (restricted
  profiles reject dispatch-only tools), injection ACL scoped to `l1/`,
  inherited `VANTADB_MCP_*` overrides stripped. `vantaDBContext` surfaces
  engine `abstained`/`abstention_reason`/`truncated` signals instead of
  letting them look like empty results. New `vantadb reinforce` verb
  (host-declared confidence via `memory_reinforce`), `vantadb list
  --cursor` pagination, `vantadb search --mode keyword|vector|hybrid`
  search-profile override (also on `scopegrain_memory_search`), `vantadb
  recall --scope` validated locally, `vantadb status --probe` aggregates
  an `embedding-model-missing` warning, and projected formal records now
  carry filterable `metadata` (`record_type`, `event_id`, `operation_id`).

- **Viewer surface: memory, goals, metrics, reports + i18n** — new
  read-only API routes (`/api/memory`, `/api/goals`, `/api/metrics`,
  `/api/reports`) expose the JSONL worklogs, goals, derived metrics and
  persisted doctor reports. New React views consume them and the whole
  viewer UI is localized ES/EN via `useT()` + locale toggle; project
  `locale` seeds the UI language. Canonical agent resources stay English.
- **Retroactive activity registration** — `activity record` (dry-run /
  `--apply`, `--input` JSON) creates an ops task (`source:
  activity:<kind>`) plus a `progress` worklog entry for work done outside
  the task lifecycle; `taskId` links to an existing task instead. Gated
  methodology modes get a declared assessment (actor-authorized, never a
  fabricated approval). `hooks install|uninstall` manages an idempotent
  `.git/hooks/post-commit` block that auto-records every out-of-loop
  commit and never breaks the commit (always exits 0).
- **Task semantic layer (schemaVersion 3)** — optional backlog/task-file
  fields orthogonal to the lifecycle: named `backlog`, `disposition`
  (deferred/icebox/future/discarded/cancelled, `active` clears),
  `priority`, `severity`, `type`, `effort`, `estimate`, `source`,
  `dependsOn`, typed `relations`, `goalIds`, deep `analysis`, `steps`,
  `notes`, `skills` and `uncertainty`. Any semantic field at creation or
  any `task meta` write upgrades the record to V3; V1/V2 records stay
  valid. New verbs: `task meta|disposition|note|step`, `task list
  --backlog`. CAS revision discipline and stored-shape validation match
  the transition path.
- **Operational memory, goals and metrics** — bounded append-only JSONL
  logs under `paths.memory`: `lessons`, `outcomes` (per-skill ok/fail),
  `progress` (auto-archived on CLOSE) and `goals` (meta objectives linked
  from `task.goalIds`). New commands `memory add|list`, `goal
  create|list|transition` and `metrics` (derived aggregates: state/
  backlog/priority/disposition counts, verification and first-try rates,
  close-time p50/p95/p99, per-skill outcome rates).
- **Capability feedback loop** — `select-capabilities` now consults the
  `outcomes` log/`metrics` skill rates as a selection signal;
  `contract-execution` records `outcome: ok|fail` + used skills at task
  completion; `session-handoff` distills learnings into the `lessons`
  log. This closes the legacy `skill-outcomes.json` producer/consumer
  loop over the JSONL worklog.
- **Persisted reports** — `report save` writes the live doctor snapshot
  create-only under `paths.reports` (`<ISO>-status.json`); `report list`
  enumerates saved reports newest-first.
- **Plan semantic layer (schemaVersion 3)** — legacy plan-file semantics
  on `plan create`: per-task `triage` (`do|defer|skip|blocked` +
  `triageReason`), plan-level `triage` map, `appetite`, `cynefin`,
  `riskRegister`, `premortem`, `stopConditions` and `budget`. Plan task
  entries forward the full task V3 field set (except `dependsOn`, which
  stays the plan DAG) to the generated task records. `plan next` is
  triage-aware: defer/skip/blocked report `triaged`, never `ready`.
- **MCP wave-2 tools (23 → 32)** — `scopegrain_next_task` (priority- and
  dependency-aware selection with note-based `claimBy`),
  `scopegrain_task_meta`, `scopegrain_task_disposition`,
  `scopegrain_memory_add`, `scopegrain_memory_read`,
  `scopegrain_goal_create`, `scopegrain_goal_list`,
  `scopegrain_goal_transition`, `scopegrain_metrics`. Write tools are
  advertised `readOnlyHint: false` and run through the same CAS/lock
  validators as the CLI; the server is no longer strictly read-only.
- **VantaDB opt-in memory backend** — verified binary install from
  GitHub releases (sha256 sidecar enforced), stdio MCP client
  (NDJSON JSON-RPC), project-local enrollment at
  `.scopegrain/vantadb.json`, shared machine storage, auto-spawn of
  `vantadb-server --mcp`, `vantadb setup|status|sync|get` verbs.
- **Read-side memory path** — `vantadb list|search|recall` verbs and
  `callVantaDBTool` bounded proxy; `scopegrain_memory_status`,
  `scopegrain_memory_get`, `scopegrain_memory_search`,
  `scopegrain_memory_recall` MCP tools (tool inventory 18 to 22).
- **`vantadb context` verb** — record-level rehydration: enumerates
  `sg-formal-v1-*` namespaces and searches projected journal events
  for a record ID.
- **`vantadb distill` verb** — curated L1 dual-write: one episodic
  `MemoryRecord` (`l1/sg-<scopeHash>`) per remote-verified journal
  event, making projected history visible to `memory_recall`
  (`scope: agent`, verified end-to-end against vantadb-server 0.9.0).
- **CLI `journal list`** — pending-ops listing with `--limit` and
  `--since-sequence` pagination.
- **CI gates** — `verify.yml` now triggers on PRs to `develop` and
  pushes to `develop`/`main` (previously manual-only), plus a viewer
  typecheck+build lane; concurrency cancellation per ref.
- **Repository metadata** — GitHub topics, `CHANGELOG.md`,
  `.github/CODEOWNERS`, `packageManager` declaration.

### Fixed

- Antigravity pilot findings F-01 through F-07 (verified task lock,
  CLOSE gate, journal owned-path, and related remediations).
- Devin dogfooding findings D-01 (`packageManager` for discovery),
  D-02 (accepted-keys hint in `capture review` errors), D-03
  (`journal list` surface gap).
- Stale `verify.yml` header claiming no remote execution evidence.
- `task doc` rendering crashed with `n.at.slice is not a function` on
  records whose `notes` are plain strings (the field accepts strings and
  `{at,by,text}` objects); notes are now normalized before rendering.
