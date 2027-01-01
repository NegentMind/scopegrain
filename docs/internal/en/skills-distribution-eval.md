<!-- translated-from: docs/internal/skills-distribution-eval.md @ 2026-12-31 -->
# Evaluation: distributing the skills catalog via skills.sh / `npx skills add`

> English translation. The canonical Spanish document is
> [`../skills-distribution-eval.md`](../skills-distribution-eval.md); the Spanish text prevails if they diverge.

> Evaluation from the 2026-11-24 audit. Goal: decide whether publishing
> `resources/skills/` as a package consumable by the Agent Skills
> ecosystem (skills.sh, `vercel-labs/skills` CLI) is worthwhile.

## 1. Verified current state

| Fact | Value | Reference |
|---|---|---|
| Skills | **44 directories** `resources/skills/<id>/SKILL.md` (as of 2026-11-24) | `resources/skills/` |
| Frontmatter | Only `name` + `description` across all 44 (verified; no extra fields). `name` matches the directory in all 44; max `description` ~173 chars — within spec | `resources/skills/*/SKILL.md` |
| i18n mirror | **44 ES mirrors** at `resources/i18n/es/skills/<id>/SKILL.md` with the **same names** | `resources/i18n/es/skills/` |
| Harness catalog | `resources/manifest.json` indexes skills as `{kind:"skill", id, path, description}` plus `kind:"skill"` aliases (e.g. `using-agent-skills`→`select-capabilities`) | `resources/manifest.json` |
| Coupling | **14/44 skills reference** `resources/references\|rules\|commands` or the `scopegrain` CLI; 2-3 cite `task gate`/`scopegrain_*`. The rest is generic methodology | grep over `resources/skills/` |

## 2. What the Agent Skills standard requires (agentskills.io/specification)

- `<skill-name>/` directory with mandatory `SKILL.md`; optional
  `scripts/`, `references/`, `assets/`.
- YAML frontmatter: required `name` (1-64, lowercase+hyphens, **must
  match the directory**) and `description` (≤1024); optional
  `license`/`compatibility`/`metadata`/`allowed-tools`.
- `npx skills add` (vercel-labs/skills, released 2026-01-20) installs
  from GitHub `owner/repo` shorthand, GitHub/GitLab/Azure/git URLs and
  local paths; `--skill <id>` (of `npx skills add`) selects one; direct in-repo skill paths
  are supported (`.../tree/main/<path>/<id>`). Installs into the skills
  directories of ~75 agents. Anonymous telemetry by default
  (`DISABLE_TELEMETRY=1` to opt out).

## 3. Compatibility

| Criterion | Status | Assessment |
|---|---|---|
| `dir/SKILL.md` layout | ✅ 100% compliant | The tree already IS the standard format |
| Minimal frontmatter | ✅ Compliant (name==dir, description ≤1024) | Verified across all 44 |
| Standard `skills/` root | ⚠️ Partial | Skills live under `resources/skills/`, not `skills/`. The CLI accepts direct `tree/main/resources/skills/<id>` paths, but auto-discovery of `npx skills add owner/repo` at non-conventional roots is **not empirically verified** — must be tested before promising it |
| Duplicate names (i18n) | ⚠️ Risk | `resources/i18n/es/skills/` duplicates all 44 `name`s. If discovery scans recursively it will find 88 files named SKILL.md with 44 duplicated names → predictable ambiguity or arbitrary picks. Confirmation pending |
| Manifest aliases | n/a | `kind:"skill"` aliases are a harness concept; the ecosystem does not understand them (irrelevant, not a blocker) |
| Functional independence | ⚠️ Partial | 14/44 cite harness resources that would not travel (references/rules) — the skill would work but with dangling references. The rest is portable |

## 4. Options

| Option | Effort | Pros | Cons |
|---|---|---|---|
| **A. Publish the repo as-is** (`npx skills add NegentMind/scopegrain --skill <id>` or `tree/` paths) | ~0 (document) | Zero work; works today via direct path | Ambiguous discovery (non-standard root + i18n duplicates); 14/44 coupling; messy `skills.sh` listing |
| **B. Dedicated mirror repo** `NegentMind/scopegrain-skills` with `skills/` populated from `resources/skills/` at release | S-M (sync script + CI) | Clean discovery, conventional root, no duplicates; allows curating the portable subset | A second repo to maintain; drift risk between `resources/skills` and the mirror (mitigable with the same `check-manifest-version` pattern) |
| **C. Do not publish; the binary already installs them** | 0 | `scopegrain init`/`host activate` already projects skills to each host via the catalog + manifest — the native channel exists | Zero skills.sh visibility; does not leverage the ecosystem |

## 5. Recommendation

**C short-term; B if ecosystem presence is wanted.** A is free but
mediocre (ambiguous discovery + dangling references in a third of the
catalog).

Honest arguments:

- The real distribution channel for these skills **already exists and
  is superior for its purpose**: `resources/manifest.json` + per-host
  projection (`native.mjs`) installs them where each agent reads them,
  preserving the command↔skill↔rule↔reference coherence that defines
  the harness. `npx skills add` would break that coherence: it would
  install loose skills without the references/rules 14 of them cite.
- The standalone value of the catalog is **partial**: ~2/3 are
  exportable generic methodology (TDD, debugging, reviews), but that
  niche is saturated on skills.sh; Scopegrain's differentiator is the
  *system*, not loose skills.
- If B is chosen: curate a portable subset (no `resources/*`
  references), add `license: Apache-2.0` to the frontmatter, and
  empirically verify the CLI's discovery before advertising the
  install command.

Pending empirical verification (not checkable without running the
external CLI): whether `npx skills add owner/repo` auto-discovers
`resources/skills/` and how it handles the 44 duplicated names in the
i18n mirror.

## 6. Verified status 2026-12-31

The figures in sections 1-4 are the historical 2026-11-24 snapshot and are
kept as context; the current repository state is different:

| Fact | Current value (2026-12-31) | Reference |
|---|---|---|
| Layout | `resources/skills/` no longer exists: skills live per tier in `resources/core/skills/` (29) and `resources/advanced/skills/` (287), 316 `kind:"skill"` manifest entries in total | `resources/manifest.json` |
| i18n mirror | `resources/i18n/es/skills/` keeps 44 ES translations with the same names; duplicate-name coupling remains a risk to validate | `resources/i18n/es/skills/` |
| Harness coupling | In the core tier, 14 of 29 skills mention `scopegrain`, `.scopegrain`, `scopegrain_` or `resources/*`; 15 are portable methodology with no coupling | `resources/core/skills/` |
| Prepared artifact | `scripts/build-skills-mirror.mjs` generates locally a tree ready for the mirror repo (option B): 15 portable core skills with `license: Apache-2.0`, README, LICENSE/NOTICE/AUTHORS, validator and CI; it neither publishes nor needs network | `scripts/build-skills-mirror.mjs`, `tests/skills-mirror.test.mjs` |
| Exclusions | The 287 advanced skills (ECC import) and the 14 coupled core skills stay out of the mirror; widening curation requires provenance/license review | `docs/internal/distribution-runbook.md` |
| B/C decision | No literal decision is recorded; the owner (2026-12-31) asked to prepare distribution with release 0.3.0 and publish once credentials/remote are confirmed. The runbook prepares B without executing it and keeps C valid | `docs/internal/distribution-runbook.md` |
| External verification | `npx skills add`, the skills.sh listing and mirror discovery have not been run; they remain pending empirical verification | — |
