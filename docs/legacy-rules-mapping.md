# Rules legacy → actuales: mapeo y carga lazy

Las 14 rules del árbol legacy (más su `README.md`) están todas cubiertas hoy: ninguna queda huérfana. Este documento fija el mapeo y qué recursos cargan cada rule.

## Tabla de mapeo

| Legacy | Actual | Estado |
|---|---|---|
| `api-contract` | `resources/core/rules/api-contract.md` | movida a core |
| `concurrency-async` | `resources/advanced/rules/concurrency-async.md` | igual |
| `core-engine` | `resources/advanced/rules/core-engine.md` | igual |
| `durability` | `resources/advanced/rules/durability.md` | igual |
| `frontend-web` | `resources/advanced/rules/frontend-web.md` | igual |
| `indexes` | `resources/advanced/rules/indexes.md` | igual |
| `js-ecosystem` | `resources/advanced/rules/js-ecosystem.md` | igual |
| `mcp-integration` | `resources/advanced/rules/mcp-integration.md` | igual |
| `memory-budget` | `resources/advanced/rules/memory-budget.md` | igual |
| `open-core-licensing` | `resources/advanced/rules/licensing-and-provenance.md` | **renombrada** (`resources/manifest.json` → `aliases`) |
| `python-bindings` | `resources/advanced/rules/python-bindings.md` | igual |
| `query-dsl` | `resources/advanced/rules/query-dsl.md` | igual |
| `release-ci` | `resources/advanced/rules/release-ci.md` | igual |
| `server-mcp` | `resources/advanced/rules/server-mcp.md` | igual |

El inventario de procedencia (`provenance/legacy-inventory.json`) registra las mismas 14 entradas con su origen y reemplazo; el rename vive como alias en el manifest, no como copia.

## Carga lazy por consumidor

Las rules no se cargan todas: un paquete resuelve solo las que declara su comando/tarea (la postura lazy es el defecto de `src/core/workflows.mjs`). Referencias reales hoy:

| Rule | La referencian |
|---|---|
| `api-contract` | amend-spec, analyze-structure, architect, integration-engineer, plan-work, review-change, simplify-code, specify-change |
| `clean-code` | clean-code-clean-architecture |
| `concurrency-async` | architect |
| `constitution` | agent-instruction-files, specify-change |
| `core-engine` | (sin referencia directa) |
| `deviation` | task-brief |
| `durability` | agent-instruction-files, architect, plan-recovery, resilience-tester, rollback-release |
| `evidence` | agentic-workflow-guide, analyze-structure, audit-project, audit-web-performance, compare-options, implement-task, implementer, investigate, lead, orch-review, parallel-scope-guard, release-engineer, report-status, review-gate-contract, reviewer, rollback-release, security-auditor, triage-work, verification-engineer, verify-work |
| `frontend-web` | audit-web-performance |
| `human-decisions` | compare-options, intake, lead, plan-recovery, release-engineer, requirements-analyst, review-gate-contract, rollback-release |
| `indexes` | algorithm-specialist |
| `js-ecosystem` | (sin referencia directa) |
| `licensing-and-provenance` | assess-release |
| `mcp-integration` | audit-harness, integration-engineer |
| `memory-budget` | agent-instruction-files, agentic-security-guide, agentic-workflow-guide, coordinate-plan |
| `methodology` | agent-instruction-files, amend-spec, implement-task, implementer, intake, lead, plan-brief, plan-work, specify-change |
| `python-bindings` | (sin referencia directa) |
| `query-dsl` | (sin referencia directa) |
| `release-ci` | assess-release, rollback-release |
| `research-escalation` | implement-task, investigate |
| `resource-integrity` | agent-instruction-files, agentic-security-guide, audit-harness |
| `review` | implement-task, orch-review, review-change, review-gate-contract, simplify-code |
| `safety` | agent-instruction-files, agentic-security-guide, agentic-workflow-guide, audit-project |
| `server-mcp` | (sin referencia directa) |
| `touchset-scope` | parallel-scope-guard, verify-work |
| `workflow` | agentic-workflow-guide, coordinate-plan, implement-task, intake, plan-work |

Una rule sin referencia directa no está muerta: se resuelve por selección de tarea/catálogo cuando el trabajo la necesita (p. ej. un cambio en el motor de consultas monta `query-dsl`). La tabla registra el estado real, no una asignación inventada: se deriva de las menciones `rules/<id>` en cualquier recurso `.md` de los tiers `core`, `advanced` y `experimental` que no sea una rule ni una traducción (comandos, agentes, skills, prompts y references), y `tests/rules-index.test.mjs` la compara fila a fila con el árbol.

## Límites

- El mapeo declara cobertura, no equivalencia verbatim: el inventario clasifica el trabajo como `fresh-portable-procedure-not-verbatim-equivalence`, así que las rules actuales son procedimientos frescos adaptados (pueden generalizar o reescribir el legacy) y son la verdad vigente.
- `tests/rules-index.test.mjs` fija este índice: toda rule legacy del inventario debe tener recurso actual, el rename debe existir en el manifest y las dos tablas de este documento deben coincidir con el árbol real.
