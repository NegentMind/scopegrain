<!-- translated-from: docs/internal/ecc-personalize.md @ 2026-12-21 -->
# Personalization of ECC agents and skills for the Scopegrain flow (f5-personalize)

Neutral adaptation layer over the 339 resources imported from ECC
(`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, license
`MIT-ECC-AFFAAN`). Each of the 400 source pieces (72 agents + 328 skills)
has a recorded decision in `docs/ecc-agents-skills-personalization.json`:
adapted or excluded. Boundary 560(a) holds: declarative content only, no
ECC code loaded or executed.

## Decision summary

| Type | Adapted | Verbatim-justified | Excluded | Total |
|---|---:|---:|---:|---:|
| Agents | 67 | 0 | 5 | 72 |
| Skills | 272 | 0 | 56 | 328 |
| **Total** | **339** | **0** | **61** | **400** |

- **Adapted (339)**: every imported resource receives the `Scopegrain
  adaptation v1 (neutral)` block right after its `name`/`description`
  frontmatter, in English (catalog canonical language). It is applied
  uniformly instead of leaving pieces verbatim: absence of declared triggers
  alone does not certify tool/tone/contract neutrality for third-party
  operational content. Detected triggers (overlaps allowed) are recorded per
  piece: `ecc-source` 96, `slash-command` 78, `host-stack` 74, `host-path`
  68, `install-network` 67, `operational-command` 42, `upstream-layout` 37,
  `subagent-orchestration` 19, `model-name` 13, `tool-name` 12,
  `auto-execution` 7. The block sets:
  - **Precedence of roles and rules**: the 15 canonical roles (`lead`,
    `architect`, `implementer`, `reviewer`, `researcher`,
    `verification-engineer`, `security-auditor`, `resilience-tester`,
    `performance-engineer`, `documentation`, `requirements-analyst`,
    `release-engineer`, `integration-engineer`, `algorithm-specialist`,
    `harness-maintainer`) and rules `rules/safety`, `rules/workflow`,
    `rules/evidence`, `rules/review`, `rules/human-decisions`,
    `rules/resource-integrity` prevail over upstream personas, slash
    commands, installers, hooks, host paths (`.claude/`, `.codex/`,
    `.opencode/`, `CLAUDE.md`, `AGENTS.md`), upstream repository
    layout/paths (`skills/*/SKILL.md`, `agents/*.md`, `rules/*`), models,
    subagents, auto-execution directives or installer/network commands in
    the source text.
  - **Tools**: tool names in examples are capabilities, not fixed host
    tools; only task-approved tools, scope and permissions apply.
  - **Execution contract**: never execute installers, `npx`, scripts or
    network actions unless the task explicitly authorizes them; never run an
    automatic workflow without asking for confirmation when a consequential
    step needs consent; never copy executable payload; a specialist never
    invokes other personas or claims approvals, checks or results that did
    not happen.
  - **Tone and authority**: evidence-honest tone (verified facts,
    uncertainty and limits stated explicitly); REVIEW/ACCEPT stay with the
    independent reviewer and the owner.
  Pieces without any taxonomy trigger say so in their `rationale` and still
  receive the uniform block.
- **Verbatim-justified (0)**: the category remains available in the contract
  but was not used in this import; all 339 imported pieces are governed by
  the block. The 61 pieces not entering the catalog are recorded as
  `excluded`.
- **Excluded (61)**: copies of the import exclusions (22 `secret-gate`, 26
  `placeholder`, 12 `conditioned-NOTICE`, 1 `excluded-license`) with the
  same reason and tag/group; they are not in the catalog.

## Relation to the import inventory

- `docs/ecc-agents-skills-inventory.json` keeps the 400 rows with current
  catalog-file `sha256` (for the 339 adapted files it reflects the new
  block) and snapshot `sourceSha256`.
- The personalization registry references each piece's
  `kind`/`sourceId`/`finalId` and manifest path, so reconciliation against
  the inventory is exactly 1:1.
- The catalog shape and counts do not change: `resources/manifest.json`
  rises to `0.2.1` (content bump for the adaptation; 507 entries: 109 core /
  394 advanced / 4 experimental); the 339 adaptations are content changes
  in existing files.

## Declared limits

- Adaptation is a governed contract layer (uniform block + trigger
  classification) over inherited domain knowledge; it does not rewrite every
  technical paragraph or translate the 339 resources (source language is
  English). Manifest descriptions keep the source metadata.
- ECC rules referenced by some texts (`rules/<stack>/...`) are not part of
  this catalog; the block states only Scopegrain rules govern. Per-task
  selection and proposal/snapshot coherence are addressed in `f5-selection`.
- The block introduces no commands, executable paths or payload; the suite
  verifies null `secretPatternTag` and hash/integrity on adapted resources.

## Validation

```text
node --test tests/ecc-agents-skills-personalization.test.mjs
node --test tests/ecc-agents-skills-import.test.mjs
node --test tests/catalog-contract.test.mjs tests/resource-format.test.mjs
node scripts/generate-docs.mjs --check
```
