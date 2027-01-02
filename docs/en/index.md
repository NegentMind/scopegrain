<!-- translated-from: docs/index.md @ 2026-12-31 -->
# Documentation index

This index links the English translations of the public documents under
`docs/`, organized by audience: operator, contributor and evaluator. Each
document appears once, in its primary audience. The canonical Spanish index is
[`docs/index.md`](../index.md).

**Taxonomy:** end-user documentation lives under `docs/` and `docs/en/`;
internal documentation (maintenance, history and evaluation) lives under
[`docs/internal/`](../internal/en/README.md). The [complete taxonomy](README.md)
describes the split; the internal entries in this index point to
`docs/internal/`.

**Language policy (decision 672, 2026-12-16; updated 2026-12-29):** the
canonical documentation is Spanish under `docs/` and `README.md`; `docs/en/`
and `README.en.md` keep the English translation as the secondary version. If
the two versions diverge, the Spanish text prevails. Heading parity between
both sets remains enforced as the bilingual gate.

**Public site:** [GitHub Pages](https://negentmind.github.io/scopegrain/)
serves this tree (ES and EN) as a static site with `llms.txt` at the root;
the generation and activation guide lives in
[docs-site.md](../internal/en/docs-site.md).

Documents with generated blocks -the capability map and the system
report- are regenerated with `scripts/generate-docs.mjs`; those blocks are
not hand-edited. The [quickstart](quickstart.md) is the single source for
the first-task path; [getting started](getting-started.md) and the
[tutorial](tutorial.md) expand the lifecycle without duplicating it.

Every English document paired with a Spanish translation carries a
provenance stamp as its first line -or the first line after any frontmatter-
of the form `<!-- translated-from: docs/<path> @ YYYY-MM-DD -->`: it names
the paired Spanish document and the date of the most recent change to either
side of the pair. Refresh the stamp in the same change whenever the Spanish
translation or the English source changes, so no stamp is older than the
last change to its pair without an explanatory note in the document;
stamp-only refreshes do not move the date.

## Product and design

- [Product (PRODUCT.md)](../../PRODUCT.md) — what Scopegrain is and who it
  is for, in the owner's words.
- [Design (DESIGN.md)](../../DESIGN.md) — visual language and design rules
  of the viewer.
- [Glossary](glossary.md) — one canonical term per concept for the naming
  collisions.
- [Free core and Pro](../internal/en/core-vs-pro.md) — what stays free, what is reserved for
  Pro and what is not promised (no prices).
- [MVP: the minimum usable product](mvp.md) — what is really supported, what
  is experimental and what Scopegrain does not promise.
- [Positioning](../internal/en/product-positioning.md) — host-neutral contract, evidence and
  continuity layer; local-first single-operator with opt-in export, honest
  limits and dated document-only landscape review.
- [Opt-in evidence export](evidence-export.md) — read-only portable format for
  sharing evidence without multi-user synchronization.
- [Deprecation policy and surface freeze (pre-1.0)](deprecation-policy.md) -
  what is frozen, exceptions, deprecation window, experimental surfaces and
  1.0 exit criteria.
- [Daily-flow dogfood: metrics and findings](../internal/en/dogfood-daily-flow.md) — real
  internal use from 2026-12-11 to 2026-12-21 (445 closed tasks, time to
  `CLOSE`, friction and context-packet `estTok`); no external validation.

## Operator

For those who use Scopegrain in a project: installation, day-to-day task
work and recovery when something is left halfway.

- [Daily task walkthrough](daily-task-flow.md) — the verified end-to-end cycle
  and the exact `--evidence` format.
- [Research](research.md) — record a topic, run it and archive the report with
  provenance.
- [Independent review and reports](../internal/en/review-and-reports.md) - the
  different-context review and reports: canonical `outcome create` (report
  V2), deprecated aliases `report save` / `artifact add report`.
- [Backlog triage](../internal/en/backlog-triage.md) — the three-condition rule, the buckets
  and the repeatable procedure.
- [Quickstart: from zero to the first closed task](quickstart.md) - measurable
  goal: under 10 minutes from installation to a first task in `CLOSE` with
  verifiable evidence.
- [OpenCode guide: from zero to first task](opencode-quickstart.md) — primary
  supported host: install, init, activate the host, merge the MCP by hand
  into `opencode.jsonc`, verify and close a task.
- [Product demo](../internal/demo/README.md) — short captioned video walkthrough (ES/EN)
  from init to a closed task, with a text equivalent.
- [Demo transcript](../internal/demo/transcript.md) — bilingual text equivalent (ES/EN) of the demo videos.
- [Getting started: end-to-end tutorial](getting-started.md) — walkthrough of
  a task lifecycle: inspection, init, context, creation, transitions, bounded
  verification, close and viewer.
- [Tutorial: from zero to a working project](tutorial.md) — complete,
  verified walkthrough; every command ran in a temporary directory with a
  minimal `package.json`.
- [Onboarding and customization](onboarding.md) — guide to bring a project
  into Scopegrain; the harness proposes, the owner decides.
- [CLI surface reference](cli-reference.md) — reference for the verbs of the
  `scopegrain` binary.
- [Task workflow and evidence](task-workflow.md) — task commands, revision
  progression and evidence format.
- [Workflows and continuity](../internal/en/workflows.md) — `--project`/`--config` parameters
  for commands over a project and continuity across sessions.
- [Organic and SDD](../internal/en/methodology.md) — Organic Driven Development: observable
  outcomes are the acceptance criteria; this is not the same as
  Observability-Driven Development, a distinct opt-in capability.
- [Viewer (block G)](viewer.md) — local, read-only-by-default viewer for the
  Scopegrain stores, with its localhost-only JSON API.
- [Product lifecycle](lifecycle.md) — adopt, update, backup, restore and
  uninstall join init and doctor, with read-only previews and create-only
  operations.
- [Explicit journal recovery](journal-recovery.md) — recovery over a known
  operation, in an already-enrolled project and workspace.
- [Error codes and exit codes](error-codes.md) — default proposal pending
  owner approval; the currently implemented contract is at the end of the
  document.
- [VantaDB as the memory backend](vantadb.md) — opt-in projection of committed
  internal-journal events to VantaDB; nothing downloads, installs or syncs
  without an explicit command.
- [Native Host Projections](native-hosts.md) — canonical procedures and
  project snapshots shared across documented hosts; native files are thin bridges.
- [Compatibility and official sources](compatibility.md) — scope of documented
  compatibility across hosts; it does not certify equivalent behavior between products.
- [Security and trust model](security.md) — what Scopegrain is and is not,
  against the declared operational limits.
- [Installed global stack (ecosystem)](../internal/en/ecosystem.md) — operator's global
  stack components and declared versions, summarized synchronization
  procedure and rollback; no values or secrets.
- [Inherited ECC guides (adapted)](../internal/en/ecc-guides.md) - working guides adapted
  from ECC's root documents, with SHA-pinned provenance, no executable
  content, no other product's rules and a warning against stacking
  installers.
- [Imported ECC agents and skills](../internal/en/ecc-agents-skills.md) - neutral import of
  72 agents and 328 skills from the pinned snapshot: inventory of
  imported/excluded-by-reason, validated packs and per-host availability.
- [ECC agents and skills personalization](../internal/en/ecc-personalize.md) - recorded
  decision per piece (adapted / verbatim-justified / excluded), neutral
  adaptation block for Scopegrain roles and rules, and catalog validation.
- [ECC re-pin/sync policy and procedure](../internal/en/ecc-resync-policy.md) -
  manual sync between two SHA pins, changed-only license/secret/supply-chain
  audit, converter, pack bump with rollback, no remote auto-update.
- [Agent and skill selection by action](../internal/en/action-selection.md) - closed
  action→agent/skills map (includes `plan` and `task-file`), deterministic
  inference, explicit CAS recording and `f5-selection` dogfood.
- [Project MCPs](mcp.md) - own server with profiles, external MCPs declared
  by the owner and diagnostics without auto-installing.
- [Legacy → current rules](../internal/en/legacy-rules-mapping.md) - mapping of the 14
  inherited rules (rename included) and which consumer loads each one.
- [Legacy → current references](../internal/en/legacy-references-mapping.md) - mapping of
  the legacy references and selection guide by task or action type.
- [Legacy task-system C0 in Scopegrain](../internal/en/legacy-task-system-equivalence.md) -
  equivalence of states, templates, task file, gates, budgets, memory and
  review gate with the record fields.

## Contributor

For those who develop or maintain the harness: architecture, internals,
distribution, provenance and publication.

- [Architecture](../internal/en/architecture.md) — Node.js ESM package (Node >=22) with a
  synchronous core, no external dependencies or sockets, and explicit bounded
  exceptions.
- [Scopegrain: implementation contract](../internal/en/implementation.md) — contract approved
  as the working basis: product technical identity and the initial core with
  its invariants.
- [Selective captures (core)](../internal/en/captures.md) — typed store of immutable capture
  notes with journal-proven ownership; it does not enable automatic collection.
- [Creation with proven ownership](../internal/en/record-ownership.md) — shared ownership
  semantics for immutable records and its internal recoverable-creation seam.
- [Design: signed journal checkpoint (records integrity)](../internal/en/records-integrity-design.md)
  — design of the signed journal checkpoint: implemented and opt-in.
- [Bounded semantic investigation](../internal/en/semantic-discovery.md) — read-only semantic
  layer over manifests: it does not write, execute or use the network.
- [Declarative distribution (`dist`)](../internal/en/distribution.md) — catalog distribution
  machinery: multi-source stacks, bundles, extensions and presets, without
  downloading or executing remote content.
- [Resource provenance and attestation](../internal/en/provenance.md) — per-ID attestation
  register for the canonical catalog; it grants no licenses.
- [Legacy components and migration destination](../internal/en/component-migration.md) —
  per-component destination of the inherited material: a new core, not a full
  conversion; `legacy/` stays intact and inactive.
- [Migration and known limitations](../internal/en/migration.md) — repository provenance from
  a local copy kept in `legacy/opencode/`, and what was migrated and what was not.
- [Versioning policy](../internal/en/versioning.md) — single repository versioning policy:
  what is versioned and where each version lives.
- [npm release runbook](../internal/en/release-runbook.md) - operating procedure to publish
  the `scopegrain` package to npm and, optionally, to the MCP Registry.
- [Public documentation site (GitHub Pages)](../internal/en/docs-site.md) -
  static generator from `docs/` ES+EN, link verification and activation.
- [External distribution runbook](../internal/en/distribution-runbook.md) -
  skills.sh (optional mirror), MCP Registry and awesome-opencode PR; local
  preparation without publication.
- [Architecture Decision Records (ADR)](../internal/en/adr.md) — the ADRs are canonical in
  Spanish under `../adr/` and intentionally have no English mirror.
- [Contributing](../../CONTRIBUTING.md) — first contribution, evidence gate and
  branch governance.
- [Support and response policy](../../.github/SUPPORT.md) — real channels,
  triage, duplicates and the no-SLA response policy.
- [`good first issue` candidates](../internal/en/good-first-issues.md) —
  contributor program issue queue ready to create.

### Architecture Decision Records (ADR)

- [Architecture Decision Records](../adr/README.md) — why Scopegrain's
  load-bearing decisions exist; not a substitute for the current contracts in
  `docs/`, `policy/` and the code. Canonical text in Spanish.
- [ADR 0001: Journal mutations as write-ahead intents with fail-closed recovery](../adr/0001-journal-write-ahead-intent.md)
  — journal mutations as write-ahead intents with fail-closed recovery.
- [ADR 0002: Preview-first mutation with explicit `--apply`](../adr/0002-preview-first-apply-writes.md)
  — preview-first mutation: dry-run by default, writes only with explicit `--apply`.
- [ADR 0003: Dependency-free core with optional MCP dependencies isolated](../adr/0003-core-dependency-boundary.md)
  — dependency-free core with the optional MCP dependencies isolated.
- [ADR 0004: Native gates limited to edit-class tools; no shell mediation](../adr/0004-edit-class-only-gate.md)
- [ADR 0008: Native gates cover edit+exec classes delegating to `task gate`](../adr/0008-edit-exec-gate-coverage.md)
  — native gates limited to edit-class tools, with no shell mediation.
- [ADR 0010: product simplifications and machine-only policy](../adr/0010-product-simplifications.md)
  — optional areas, hidden experimental GitHub/Repo view, unified reports in
  report V2 and prose-free `policy/workflow.json`.
- [ADR 0011: local-first positioning and opt-in evidence export](../adr/0011-local-first-and-evidence-export.md)
  — local-first single operator; sharing evidence is a read-only export.
- [ADR 0005: Generate public-surface documentation and check it in CI](../adr/0005-generated-surface-documentation.md)
  — generate public-surface documentation and check it in CI.
- [ADR 0006: Ed25519 journal checkpoint signing is opt-in](../adr/0006-opt-in-checkpoint-signing.md)
  — Ed25519 journal checkpoint signing is opt-in.
- [ADR 0007: Atomic create-only writes with bounded Windows rename retries](../adr/0007-atomic-writes-platform-retry.md)
  — atomic create-only writes with bounded Windows rename retries.

## Evaluator

For those who must judge what the product does —and does not— guarantee
before adopting it or drawing conclusions from it.

- [Scopegrain — Complete capability map](capability-map.md) — detailed catalog
  of the harness surfaces, subsystems, commands and guarantees.
- [Known limitations (consolidated register)](known-limitations.md) — declared
  residuals of the harness: what the system knowingly does not guarantee.
- [Product contract](../internal/en/product-contract.md) — definition of Scopegrain as a
  local agent-engineering harness and the requirements of its first base.
- [Scopegrain system report](system-report.md) — identity, purpose and
  audiences of the system; it is not an autonomous executor of agents or models.
- [Scopegrain full audit — 2026-11-24](../internal/en/audit-2026-11-24.md) — full audit of
  2026-11-24: a historical snapshot, not current state.
- [Verification](../internal/en/verification.md) - recorded local operational evidence with
  its declared limits; those figures are not a remote gate.
- [Quality scorecard and reproducible baseline](../internal/en/quality-scorecard.md) - local
  measurement of doctor/context/help/task list/outbox/coverage, gap against
  targets and concrete gap-closing tasks; raw data lives in
  `quality-scorecard.baseline.json`.
- [Design: test-first acceptance with hidden tests (G10)](../internal/en/hidden-tests-design.md) -
  hidden-test acceptance pattern: applicability, clause contract, risks,
  calibrated fixture and deterministic measurement (no `src/**` changes).
- [Real UX smoke: viewer and TUI 2026-12-31](../internal/en/ux-smoke-viewer-tui-2026-12-31.md) -
  real checklist of the 18 viewer views and TUI startup/render with copied
  corpus; archived-plan, CSP, Graph and latency defects.
- [Real interactive TUI smoke with plugins 2027-01-01](../internal/en/tui-smoke-interactive-2027-01-01.md) -
  real PTY session with OpenCode v2.7.0 and the 6 plugins active: navigation,
  `/quota`, toast, Ensemble sidebar/dashboard and observed defects.
- [Public claims: claim → evidence matrix](../internal/en/public-claims-evidence.md) — every
  material public claim in the README/docs mapped to in-repo evidence or
  labelled hypothesis/pending (697).
- [Tier-2 Host Adapter Evaluation](../internal/en/host-adapters-tier2.md) — evaluation of
  tier-2 adapter candidates: no format is certified and it is not an
  implementation plan.
- [Evaluation: Streamable HTTP transport for the MCP server](../internal/en/mcp-http-eval.md)
  — design evaluation: the MCP server uses stdio by default with an opt-in
  loopback `mcp --http` transport (writes require `--allow-write`); it is not
  an authorized implementation plan.
- [Evaluation: external anchoring of journal checkpoints](../internal/en/external-anchoring-eval.md)
  — evaluation of the gap left by full local deletion or replacement of
  checkpoints when the digest is not known externally.
- [Evaluation: distributing the skills catalog via skills.sh / `npx skills add`](../internal/en/skills-distribution-eval.md)
  — evaluation of whether publishing the skills catalog as a consumable
  package via skills.sh is worthwhile.

### External pilot

- [External pilot v1](../internal/en/pilots/README.md) — pilot package ready for real users
  to run; no empirical results yet.
- [10-minute demo script (Spanish)](../internal/pilots/demo-script.md) — reproducible script with real commands to present Scopegrain to a design partner.
- [Participant log — template v1](../internal/en/pilots/participant-log-template.md) — template
  to fill in continuously per pilot project, without pasting code, paths or secrets.
- [Recruitment kit — Scopegrain external pilot v1](../internal/en/pilots/recruitment-kit.md) —
  document for pilot candidates; not marketing material.
- [Opt-in telemetry export — pilot v1](../internal/en/pilots/telemetry-export.md) — pilot
  telemetry export: offline, aggregated and create-only.
- [Opt-in telemetry form (v1)](../internal/en/pilots/telemetry-form.md) — form to fill in only
  what can be verified; it feeds the pre-registered protocol without changing
  its thresholds.
- [Pre-registered validation and refutation protocol (pilot v1)](../internal/en/pilots/validation-criteria.md)
  — protocol that fixes hypothesis, metrics, thresholds and sample size in
  advance to validate or refute the pilot.
- [Paired benchmark protocol by host (688, v1)](../internal/en/pilots/paired-benchmark-protocol.md)
  — one simple and one high-risk task with/without Scopegrain per host, with
  metrics mapped to the telemetry form and a template for publishing
  anonymized results; design without results.
- [Mandatory result report template (696)](../internal/en/pilots/result-report-template.md)
  — single template for publishing a pilot or benchmark result: no
  template, no published result; links the paired protocol (688) and its
  validator as mechanical authority, without duplicating the schema.
