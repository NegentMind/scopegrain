<!-- translated-from: docs/ecc-personalize.md @ 2026-12-21 -->
# Personalization of ECC agents and skills for the Scopegrain flow (f5-personalize)

Neutral adaptation layer over the 339 resources imported from ECC
(`affaan-m/ECC` @ `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, license
`MIT-ECC-AFFAAN`). Each of the 400 source pieces (72 agents + 328 skills)
has a recorded decision in `docs/ecc-agents-skills-personalization.json`:
adapted, verbatim-justified or excluded. Boundary 560(a) holds: declarative
content only, no ECC code loaded or executed.

## Decision summary

| Type | Adapted | Verbatim-justified | Excluded | Total |
|---|---:|---:|---:|---:|
| Agents | 18 | 49 | 5 | 72 |
| Skills | 141 | 131 | 56 | 328 |
| **Total** | **159** | **180** | **61** | **400** |

- **Adapted (159)**: content mentions an origin marker requiring the
  Scopegrain contract (overlaps allowed): `ecc-source` 96, `host-stack` 74,
  `host-path` 68, `upstream-layout` 20, `subagent-orchestration` 19,
  `model-name` 13, `tool-name` 12. Each adapted file keeps its
  `name`/`description` frontmatter and receives immediately after it the
  English `Scopegrain adaptation v1 (neutral)` block (catalog canonical
  language). The block sets:
  - **Precedence of roles and rules**: the 15 canonical roles (`lead`,
    `architect`, `implementer`, `reviewer`, `researcher`,
    `verification-engineer`, `security-auditor`, `resilience-tester`,
    `performance-engineer`, `documentation`, `requirements-analyst`,
    `release-engineer`, `integration-engineer`, `algorithm-specialist`,
    `harness-maintainer`) and rules `rules/safety`, `rules/workflow`,
    `rules/evidence`, `rules/review`, `rules/human-decisions`,
    `rules/resource-integrity` prevail over upstream personas, slash
    commands, installers, hooks, host paths (`.claude/`, `.codex/`,
    `.opencode/`, `CLAUDE.md`, `AGENTS.md`), models or subagents in the
    source text.
  - **Tools**: tool names in examples are capabilities, not fixed host
    tools; only task-approved tools, scope and permissions apply.
  - **Execution contract**: never execute installers, `npx`, scripts or
    network actions unless the task explicitly authorizes them; never copy
    executable payload; a specialist never invokes other personas or claims
    approvals, checks or results that did not happen.
  - **Tone and authority**: evidence-honest tone (verified facts,
    uncertainty and limits stated explicitly); REVIEW/ACCEPT stay with the
    independent reviewer and the owner.
- **Verbatim-justified (180)**: the body contains none of the seven triggers
  above; it is host-neutral domain guidance and stays untouched from the
  import conversion (which already applied the prompt defense baseline and
  neutral frontmatter). Each row records its justification; the suite checks
  they remain trigger-free.
- **Excluded (61)**: copies of the import exclusions (22 `secret-gate`, 26
  `placeholder`, 12 `conditioned-NOTICE`, 1 `excluded-license`) with the
  same reason and tag/group; they are not in the catalog.

## Relation to the import inventory

- `docs/ecc-agents-skills-inventory.json` keeps the 400 rows with current
  catalog-file `sha256` (for the 159 adapted files it reflects the new
  block) and snapshot `sourceSha256`; verbatim files keep the conversion
  `sha256`.
- The personalization registry references each piece's
  `kind`/`sourceId`/`finalId` and manifest path, so reconciliation against
  the inventory is exactly 1:1.
- The catalog shape and counts do not change: `resources/manifest.json`
  rises to `0.2.1` (content bump for the adaptation; 507 entries: 109 core /
  394 advanced / 4 experimental); the 159 adaptations are content changes
  in existing files.

## Declared limits

- Adaptation is a governed contract layer (block + trigger classification)
  over inherited domain knowledge; it does not rewrite every technical
  paragraph or translate the 339 resources (source language is English).
  Manifest descriptions keep the source metadata.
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
