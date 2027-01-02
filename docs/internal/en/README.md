<!-- translated-from: docs/internal/README.md @ 2026-12-31 -->
# Internal documentation index

Maintenance, evaluation and history documentation for Scopegrain. Spanish
documents live in `docs/internal/` and their English translation in
`docs/internal/en/`. They previously lived in `docs/` and `docs/en/`; they were
moved here without deleting content and with links updated.

- [Taxonomy of `docs/`](../../en/README.md)
- [End-user index](../../en/index.md)
- [Spanish internal index](../README.md)

## Architecture, core and implementation

- [Architecture](architecture.md) — Node.js ESM package and core boundaries.
- [Implementation contract](implementation.md) — approved technical basis.
- [Bounded semantic investigation](semantic-discovery.md) — read-only manifest layer.
- [Selective captures](captures.md) — typed store of capture notes.
- [Creation with proven ownership](record-ownership.md) — ownership semantics and creation seam.
- [Signed journal checkpoint](records-integrity-design.md) — records-integrity design.
- [Declarative distribution](distribution.md) - multi-source catalog, bundles, extensions and presets.
- [Hybrid native-bridge projection spec](hybrid-projection-spec.md) - body inlining with provenance, multi-mode bridge and doctor validation (2027-01-01).
- [Hybrid native-bridge projection design](hybrid-projection-design.md) - surfaces, templates, phases, risks and rollback.
- [Resource provenance and attestation](provenance.md) - per-ID attestation register.
- [Versioning policy](versioning.md) — what is versioned and where each version lives.
- [Legacy components and migration](component-migration.md) — per-component destination of inherited material.
- [Migration and known limitations](migration.md) — repository provenance and what was migrated.
- [Agent and skill selection by action](action-selection.md) — action→agent/skills map.
- [Imported ECC agents and skills](ecc-agents-skills.md) — import inventory.
- [ECC personalization](ecc-personalize.md) — recorded decision per piece.
- [Inherited ECC guides](ecc-guides.md) — adapted guides with pinned provenance.
- [ECC re-pin/sync policy and procedure](ecc-resync-policy.md) — manual sync between pins, changed-only audit, converter, packs and rollback.
- [Installed global stack (ecosystem)](ecosystem.md) — declared components and versions.

## Product, method, verification and maintenance

- [Product contract](product-contract.md) — definition and first-base requirements.
- [Positioning](product-positioning.md) — host-neutral layer and local-first limits.
- [Free core and Pro](core-vs-pro.md) — boundary without prices.
- [Organic and SDD](methodology.md) - lightweight and formal route, light Outcome V2 under `closeContract`.
- [Owner decisions (2027-01-01)](owner-decisions-2027-01-01.md) - `1d7c3ee8` inbox items: what was implemented, what was deferred and its limits.
- [`ABANDON` task review (2027-01-01)](abandon-archive-review-2027-01-01.md) - read-only case-by-case review of the main checkout archive.
- [Verification](verification.md) — recorded local operational evidence.
- [Local retention signals](retention-signals.md) - viewer signals from recorded data, no external telemetry or automatic upload, with limits and empty states (task dd8f1293).
- [`context` performance wave (2027-01-01)](context-perf-wave.md) — profiling, changes and before/after measurements (task c358c131).
- [Quality scorecard](quality-scorecard.md) — measurement and reproducible baseline.
- [Design: test-first acceptance with hidden tests](hidden-tests-design.md) - hidden-test acceptance pattern (G10): applicability, clause contract, risks, calibrated fixture and deterministic measurement.
- [Real UX smoke: viewer and TUI 2026-12-31](ux-smoke-viewer-tui-2026-12-31.md) - real viewer and TUI checklist with copied corpus; observed defects.
- [Real interactive TUI smoke with plugins 2027-01-01](tui-smoke-interactive-2027-01-01.md) - PTY session with OpenCode v2.7.0 and the 6 plugins: navigation, `/quota`, toast, Ensemble sidebar/dashboard and limits.
- [Public claims and evidence](public-claims-evidence.md) — claim → evidence matrix.
- [Measured onboarding: scripted and human protocol](onboarding-human-protocol.md) — before/after results in a clean fixture and a people test still pending.
- [Backlog triage](backlog-triage.md) — rule and triage buckets.
- [`good first issue` candidates](good-first-issues.md) — contributor program issue queue ready to create.
- [Workflows and continuity](workflows.md) — project parameters and cross-session continuity.
- [Independent review and reports](review-and-reports.md) — review and report V2.
- [npm release runbook](release-runbook.md) - publishing process.
- [External distribution runbook](distribution-runbook.md) - skills.sh, MCP Registry and awesome-opencode PR; local preparation.
- [Public documentation site (GitHub Pages)](docs-site.md) - static generator, link verification and activation.
- [Tier-2 host adapter evaluation](host-adapters-tier2.md) - uncertified candidates.
- [MCP HTTP evaluation](mcp-http-eval.md) - opt-in loopback transport.
- [MCP profile evaluation in OpenCode Code Mode](opencode-profile-evaluation.md) - `full` vs `core`: session tokens, calls and friction (2026-12-31).
- [Real token and cost A/B with a paid model](real-token-ab-2026-12-31.md) - curated projection and worklog compression: real tokens, cost and limits (2026-12-31).
- [Offline ODD pilot: light versus formal route](odd-pilot-2027-01-01.md) - audited classification (54 scenarios), paired overhead (12 scenarios), escapes/false positives with CIs and no-v3 decision (task 3f88fc6d, G16).
- [External anchoring evaluation](external-anchoring-eval.md) — checkpoint deletion gap.
- [Skills distribution evaluation](skills-distribution-eval.md) — publishing via skills.sh.

## History, demo and external pilot

- [Full audit 2026-11-24](audit-2026-11-24.md) — historical snapshot.
- [OpenCode adoption diagnosis 2026-12-31](opencode-adoption-diagnosis.md) — why spontaneous adoption was 0% and the first-action improvement.
- [OpenCode native gate validation 2026-12-31](opencode-native-gate-validation.md) - real `permission.evaluate` shape, shell extraction and allow/deny matrix on v2.7.
- [OpenCode host hardening validation 2026-12-31](opencode-host-harden-validation.md) - real hooks, mutable event, throwing `setup()`, `--min-risk` and MCP denial in read-only on v2.7.0.
- [Auto-task prototype on first edit without an active task](opencode-native-auto-task-prototype.md) — `SCOPEGRAIN_AUTO_TASK` modes, bounded scope, draft without ghost tasks and limits.
- [Daily-flow dogfood](dogfood-daily-flow.md) — internal metrics without external validation.
- [Product demo](../demo/README.md) — historical evidence with video and captions.
- [Demo transcript](../demo/transcript.md) — bilingual text equivalent.
- [External pilot v1](pilots/README.md) — package and protocol with no empirical results.
- [10-minute demo script](../pilots/demo-script.md) — reproducible script.

## Decisions (ADR)

- [Architecture Decision Records (ADR)](adr.md) — ADR introduction moved here from `docs/adr.md`.
- [Architecture Decision Records](../../adr/README.md) — canonical Spanish ADRs remain in `docs/adr/`.
