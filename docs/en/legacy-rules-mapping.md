<!-- translated-from: docs/legacy-rules-mapping.md @ 2026-12-21 -->
# Legacy → current rules: mapping and lazy loading

All 14 rules in the legacy tree (plus its `README.md`) are covered today: none is orphaned. This document fixes the mapping and which resources load each rule.

## Mapping table

| Legacy | Current | State |
|---|---|---|
| `api-contract` | `resources/core/rules/api-contract.md` | moved to core |
| `concurrency-async` | `resources/advanced/rules/concurrency-async.md` | same |
| `core-engine` | `resources/advanced/rules/core-engine.md` | same |
| `durability` | `resources/advanced/rules/durability.md` | same |
| `frontend-web` | `resources/advanced/rules/frontend-web.md` | same |
| `indexes` | `resources/advanced/rules/indexes.md` | same |
| `js-ecosystem` | `resources/advanced/rules/js-ecosystem.md` | same |
| `mcp-integration` | `resources/advanced/rules/mcp-integration.md` | same |
| `memory-budget` | `resources/advanced/rules/memory-budget.md` | same |
| `open-core-licensing` | `resources/advanced/rules/licensing-and-provenance.md` | **renamed** (`resources/manifest.json` → `aliases`) |
| `python-bindings` | `resources/advanced/rules/python-bindings.md` | same |
| `query-dsl` | `resources/advanced/rules/query-dsl.md` | same |
| `release-ci` | `resources/advanced/rules/release-ci.md` | same |
| `server-mcp` | `resources/advanced/rules/server-mcp.md` | same |

The provenance inventory (`provenance/legacy-inventory.json`) records the same 14 entries with their source and replacement; the rename lives as a manifest alias, not as a copy.

## Lazy loading per consumer

Rules are not all loaded: a packet resolves only the ones its command/task declares (lazy is the default posture of `src/core/workflows.mjs`). Real references today:

| Rule | Referenced by |
|---|---|
| `api-contract` | amend-spec, analyze-structure, architect, plan-work, review-change, simplify-code, specify-change |
| `clean-code` | (no direct reference) |
| `constitution` | specify-change |
| `deviation` | (no direct reference) |
| `evidence` | analyze-structure, audit-project, audit-web-performance, compare-options, implement-task, implementer, investigate, lead, orch-review, report-status, reviewer, rollback-release, triage-work, verification-engineer, verify-work |
| `human-decisions` | compare-options, intake, lead, plan-recovery, requirements-analyst, rollback-release |
| `methodology` | amend-spec, implement-task, implementer, intake, lead, plan-work, specify-change |
| `research-escalation` | implement-task, investigate |
| `resource-integrity` | audit-harness |
| `review` | implement-task, orch-review, review-change, simplify-code |
| `safety` | audit-project |
| `touchset-scope` | verify-work |
| `workflow` | coordinate-plan, implement-task, intake, plan-work |
| `concurrency-async` | architect |
| `core-engine` | (no direct reference) |
| `durability` | architect, plan-recovery, rollback-release |
| `frontend-web` | audit-web-performance |
| `indexes` | (no direct reference) |
| `js-ecosystem` | (no direct reference) |
| `licensing-and-provenance` | assess-release |
| `mcp-integration` | audit-harness |
| `memory-budget` | coordinate-plan |
| `python-bindings` | (no direct reference) |
| `query-dsl` | (no direct reference) |
| `release-ci` | assess-release, rollback-release |
| `server-mcp` | (no direct reference) |

A rule without a direct reference is not dead: it is resolved by task/catalog selection when the work needs it (e.g. a query-engine change mounts `query-dsl`). The table records the real state, not an invented assignment.

## Limits

- The mapping declares equivalence of inherited content; it does not certify every legacy sentence is still current: the actual rules are the truth and may have been adapted.
- `tests/rules-index.test.mjs` pins this index: every legacy rule in the inventory must have a current resource, the rename must exist in the manifest and this document's tables must list all 14.
