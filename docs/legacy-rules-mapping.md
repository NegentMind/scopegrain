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
| `api-contract` | amend-spec, analyze-structure, architect, plan-work, review-change, simplify-code, specify-change |
| `clean-code` | (sin referencia directa) |
| `constitution` | specify-change |
| `deviation` | (sin referencia directa) |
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
| `core-engine` | (sin referencia directa) |
| `durability` | architect, plan-recovery, rollback-release |
| `frontend-web` | audit-web-performance |
| `indexes` | (sin referencia directa) |
| `js-ecosystem` | (sin referencia directa) |
| `licensing-and-provenance` | assess-release |
| `mcp-integration` | audit-harness |
| `memory-budget` | coordinate-plan |
| `python-bindings` | (sin referencia directa) |
| `query-dsl` | (sin referencia directa) |
| `release-ci` | assess-release, rollback-release |
| `server-mcp` | (sin referencia directa) |

Una rule sin referencia directa no está muerta: se resuelve por selección de tarea/catálogo cuando el trabajo la necesita (p. ej. un cambio en el motor de consultas monta `query-dsl`). La tabla registra el estado real, no una asignación inventada.

## Límites

- El mapeo declara equivalencia de contenido heredado, no certifica que cada frase legacy siga vigente: las rules actuales son la verdad y pueden haber sido adaptadas.
- `tests/rules-index.test.mjs` fija este índice: toda rule legacy del inventario debe tener recurso actual, el rename debe existir en el manifest y las tablas de este documento deben listar las 14.
