<!-- translated-from: docs/internal/public-claims-evidence.md @ 2026-12-29 -->
# Public claims: claim → evidence matrix

Matrix of the material public claims in `README.en.md` (EN)/`README.md` (ES) and
`docs/` (the `docs/en/` mirrors count once: same claim, second language).
A claim is *material* when a reader/evaluator would take it as a product
fact: identity, version, capabilities and counts, host support, process
guarantees, measured results, distribution and pricing. Base inventory over
HEAD `9b174fb` (2026-12-12), with no network: the cited evidence is only
the repository itself (code, tests, docs, manifests). Freshness note
(2026-12-21, HEAD `5b0cd9e`): README line citations follow the historical
base except C-05, C-19, C-21 and C-25, refreshed against the current README; the
rest keeps the base as declared inventory.

Statuses:

- **Evidence in repo** — cited code/test/manifest supports the claim today.
- **Generated evidence** — `scripts/generate-docs.mjs` derives the statement
  from the live source and `tests/docs-cli-drift.test.mjs` watches it.
- **Locally declared / pending** — the repo records the fact, but the
  original artefact is not in the repo (git-ignored local evidence or a
  remote record): pending reproduction for an external reader.
- **Hypothesis / goal** — declared target, not a measured achievement.
- **No claim** — no public statement on the topic at HEAD.

## Matrix

| ID | Claim (citation) | Evidence in the repo | Status |
|---|---|---|---|
| C-01 | Scopegrain 0.2.1; Node.js ≥22 — `README.md:5` (ES) / `README.en.md:5` (EN) | `package.json:3` (`"version": "0.2.1"`), `engines.node >=22` | Evidence in repo |
| C-02 | Apache-2.0 license — `README.md:454-455` | `LICENSE`, `NOTICE`, `AUTHORS`; `package.json` `license: Apache-2.0` | Evidence in repo |
| C-03 | The core executes no models or agents; Scopegrain is not a sandbox — `README.md:9,20,382-384` | `docs/internal/en/product-contract.md` (contract); no executor in `src/`; edit+exec-where-wired gates (C-12) | Evidence in repo |
| C-04 | Local state under `.scopegrain/`; config at `.scopegrain/config.json` — `README.md:9,189-190` | `src/core/config*.mjs`, tests `tests/config.test.mjs`, `tests/paths.test.mjs` | Evidence in repo |
| C-05 | Web viewer: 18 default views EN/ES (the 19th GitHub/Repo view is experimental, hidden unless `experimental.viewer.repo: true`), read-only by default (governed opt-in writes: project configuration, global user configuration and project data) - `README.md` (GENERATED block) | Derived from `viewer/src/App.tsx` (18 `NAV` entries + opt-in experimental `REPO_NAV`) + i18n labels in `viewer/src/lib/i18n.ts` via `scripts/generate-docs.mjs` (derive `viewer.views`); the API keeps the opt-in PUTs `--allow-write` (catalog), `--allow-config-write` (`PUT /api/config`), `--allow-data-write` (`PUT /api/data`) and `--allow-global-config-write` (`PUT /api/global-config`): `src/api/server.mjs`, `src/core/config-edit.mjs`, `src/core/data-edit.mjs`, `src/core/global-config-edit.mjs`, `tests/api-server.test.mjs`, `tests/api-config-write.test.mjs`, `tests/api-data-write.test.mjs`, `tests/api-global-config-write.test.mjs`, `tests/config-edit.test.mjs`, `tests/data-edit.test.mjs`, `tests/global-config-edit.test.mjs` | Generated evidence |
| C-06 | 79-tool `scopegrain_*` MCP server (read-mostly, no shell) — `README.md:184,389-394` | 79 `name: 'scopegrain_` literals in `src/mcp/server.mjs`; derived by `scripts/generate-docs.mjs:146-159`; inventory `src/core/mcp-inventory.mjs`; `tests/mcp.test.mjs` | Generated evidence |
| C-07 | Catalog, role, profile, API-route and CLI-verb counts in `capability-map`/`system-report` — `docs/en/capability-map.md` (GENERATED blocks) | `resources/manifest.json` + derivation in `scripts/generate-docs.mjs:160-221`; drift watched by `tests/docs-cli-drift.test.mjs` | Generated evidence |
| C-08 | CLI surface by area (verb table) — `README.md:325-334` | `docs/en/cli-reference.md` + `src/cli/surface.mjs`; `tests/docs-cli-drift.test.mjs`; `tests/cli.test.mjs` | Evidence in repo |
| C-09 | Nothing writes without `--apply` or explicit confirmation; no `--yes`/`--force` bypass — `README.md:176-177,227-228,317-320` | ADR 0002 `docs/adr/0002-preview-first-apply-writes.md`; preview-first CLI surface in `src/cli/surface.mjs` | Evidence in repo |
| C-10 | Commands discovered in manifests are never executed — `README.md:229,241-243` | Read-only `inspect`/`discovery` (`src/core/discovery*.mjs`); discovery tests | Evidence in repo |
| C-11 | Locks/CAS + local journal with an auditable mutation trail — `README.md:177-179` | ADRs 0001/0007 (`docs/adr/0001-*.md`, `0007-*.md`); `tests/journal.test.mjs`. Scope: tested mechanism, not absolute impossibility | Evidence in repo (scoped) |
| C-12 | Host gates cover edit+exec where a surface is wired (OpenCode both; Claude experimental proposal; Devin/Antigravity edit only); network/MCP/UI stay outside and reads stay out by design — `README.md:181-184,388-394` | ADR 0008 `docs/adr/0008-edit-exec-gate-coverage.md` (supersedes 0004); `policy/operation-limits.json` (`gateCoverage: full`); `docs/en/known-limitations.md:1` | Evidence in repo |
| C-13 | Hashes bind declared records/evidence; they prove neither real execution nor actor/reviewer identity — `README.md:395-397` | `docs/en/security.md` ("Attestations, not identity"); `docs/en/known-limitations.md:3-4` | Evidence in repo (declared, consistent negation) |
| C-14 | Host support matrix (2026-12-29 decision; ADR 0013): OpenCode V2 only `supported`; `generic` optional minimal adapter; 15 hosts experimental legacy with no promised support - `README.md` host and trust limits section | Machine-readable classification: `HOST_SUPPORT_TIERS` in `src/hosts/native.mjs` (only `opencode` supported), `supportedTierHosts: ["opencode"]` in `policy/workflow.json`, `supportTier` in `src/hosts/activation.mjs`, `host-fragments` check in `src/core/doctor.mjs`; generated block in `capability-map`. Historical pilots are self-run (see C-16) | Evidence in repo (classification); pilot event: see C-16 |
| C-15 | Devin Cloud is not equivalent to Devin Local/CLI — `README.md:361,378-380` | Scope statement consistent with C-14 (`docs/en/native-hosts.md`; Devin is experimental legacy with no support) | Evidence in repo (declared scope) |
| C-16 | Historical self-run pilot details (only OpenCode keeps support; Devin/Antigravity are legacy): Devin 2026-11-17 (42 skills, 15 subagents), Antigravity 2026-11-19 (72/15), OpenCode V2 2026-11-23 against `opencode v2.3.2` (15/15, 74 de-duplicated IDs) — `README.md:425-447` | Recorded in `docs/internal/en/verification.md:158-165`; the original sessions are not repo artefacts | Locally declared / pending (declared history, not reproducible from the repo) |
| C-17 | No product evaluation claims that Scopegrain improves outputs — `README.md:20,408-411` | Explicit negation, consistently backed: `docs/internal/en/pilots/README.md` (no results), `docs/internal/en/pilots/paired-benchmark-protocol.md` (design, no results), `docs/internal/en/pilots/validation-criteria.md` | Evidence in repo (the negation is backed) |
| C-18 | Quickstart goal: under 10 minutes to a first task in `CLOSE` — `docs/en/quickstart.md:4`, `docs/en/index.md` (Operator) | Declared goal; the 8.17 s measurement is scripted, not human (`README.md:420-421`) | Hypothesis / goal |
| C-19 | Post-roadmap figures: README no longer pins numbers; it points to `docs/internal/en/verification.md` and `CHANGELOG.md` (full suite recorded: 3603 tests, 2 platform skips; historical `test:fast` 1995/1995) — `README.md:429-439` | Same figures in `docs/internal/en/verification.md:16-21` and `docs/internal/en/release-runbook.md` §0; the README itself states the originals live under git-ignored `.scopegrain/reports/` and are not distributed | Locally declared / pending (not reproducible from a clone) |
| C-20 | GitHub Actions: first successful remote run on 2026-11-18 — `README.md:448-450` | The workflow exists (`.github/workflows/verify.yml`, cited triggers); the remote result is not a repo artefact | Locally declared / pending (requires the remote record) |
| C-21 | The package is distributed as `@negent-mind/scopegrain`; npm installation is documented at `README.md:30-36` (with the clone flow as the unreleased-source path) | `docs/internal/en/release-runbook.md` §0: registry availability is verified at every release; not checkable offline without registry access | Release-gated |
| C-22 | `package.json` declares the `scopegrain` binary and a bounded `files[]` list (`viewer/dist` included; `docs/assets` excluded) — `README.md:456-459` | `package.json` (`bin`, `files[]`) | Evidence in repo |
| C-23 | Inherited material under `legacy/` is not part of the tracked repository and stays outside the distribution — `README.md:460-462` (ES), `README.en.md:468-470` (EN) | Partially false at HEAD: `legacy/opencode/` is git-ignored (`.gitignore:2`) and outside `files[]`, but `legacy/README.md` and `legacy/provenance/copied-git-pointer.txt` are tracked (`git ls-files legacy`) | **Corrected** in both READMEs (qualified: tracked provenance stubs; inherited copy untracked) |
| C-24 | Pricing / free-core vs Pro boundary | No claim: no price figure anywhere in `README*`/`docs/` at HEAD (the external figure that motivated the task is not in the repo). The core/Pro boundary is documented in `docs/internal/en/core-vs-pro.md` (decision 698, no prices; Pro not implemented) and the local-first/export positioning is in ADR 0011 | No claim |
| C-25 | The viewer build is required to serve the UI (`view`); without it only the API responds — `README.md:79-81` | `src/api/server.mjs` / `view` command; `tests/api-server.test.mjs` | Evidence in repo |
| C-26 | `dist bundle-install`: 256-file / 16 MiB cap, `file://` sources only — `docs/internal/en/distribution.md:53` | `src/core/distribution.mjs:656` (`MAX_BUNDLE_TOTAL = 16 * 1024 * 1024`) and bundle validation in the same module | Evidence in repo |
| C-27 | Known limitations: register of residuals the system does not guarantee — `docs/en/index.md` (Evaluator), `docs/en/known-limitations.md` | Register with per-entry nature and code reference (`docs/en/known-limitations.md:1-10` and following) | Evidence in repo (declared register) |
| C-28 | Evaluation documents (`host-adapters-tier2`, `mcp-http-eval`, `external-anchoring-eval`, `skills-distribution-eval`) are not implemented plans — `docs/en/index.md` (Evaluator) | Self-declared in each document and in the index ("not an authorized implementation plan") | Evidence in repo (self-declared scope) |

## Summary

- **28 material claims mapped.**
- With evidence in repo (including generated): C-01–C-15, C-17, C-22,
  C-25–C-28 (21 rows; C-14 splits the classification, with evidence, from
  the pilot event, C-16).
- Locally declared / pending reproduction from the repo: C-16, C-19, C-20,
  C-21 (4).
- Hypothesis / goal: C-18 (1). No claim: C-24 (1). Corrected: C-23 (1).
- Outcome improvement (C-17): the public surface explicitly denies it; no
  benchmark with results exists at HEAD. Stars/downloads are used as
  adoption evidence in no mapped statement.
- Pricing (C-24): no public claim at HEAD; none is invented here.

## Maintenance

Update this matrix in the same change that introduces or modifies a
material public claim. Derived counts (C-05–C-08, C-14) are watched by
`tests/docs-cli-drift.test.mjs`; this matrix does not restate those figures
as independent facts, it cites their derivation.
