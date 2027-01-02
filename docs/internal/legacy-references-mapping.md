# References legacy → actuales: mapeo y selección por tarea

El árbol legacy (`legacy/opencode/references`) y el inventario de procedencia (`provenance/legacy-inventory.json`) contienen las mismas 24 entradas: todas resuelven a un recurso actual del catálogo y ninguna queda huérfana. El contrato hablaba de 25 porque listaba `agent-skills-selection`, que no existe en ese árbol ni en el inventario; se descarta con razón registrada más abajo. Este documento fija el mapeo y cuándo cargar cada reference según el tipo de tarea o acción.

## Tabla de mapeo

| Legacy | Actual | Estado |
|---|---|---|
| `REFERENCE-SYNTHESIS` | `resources/core/references/reference-maintenance.md` | **renombrada** (`resources/manifest.json` → `aliases`) |
| `accessibility-checklist` | `resources/advanced/references/accessibility-checklist.md` | directa |
| `architecture` | `resources/core/references/architecture.md` | directa |
| `backlog-format` | `resources/core/references/backlog-format.md` | directa |
| `build-system` | `resources/core/references/build-system.md` | directa |
| `clean-code-clean-architecture` | `resources/core/references/clean-code-clean-architecture.md` | directa |
| `definition-of-done` | `resources/core/references/definition-of-done.md` | directa |
| `dev-tools` | `resources/core/references/dev-tools.md` | directa |
| `floor-guard` | `resources/core/references/quality-floor.md` | **renombrada** (`resources/manifest.json` → `aliases`) |
| `frontend-web` | `resources/advanced/references/frontend-web.md` | directa |
| `mcp-tools` | `resources/advanced/references/mcp-tools.md` | directa |
| `observability-checklist` | `resources/advanced/references/observability-checklist.md` | directa |
| `ocr-review` | `resources/advanced/references/ocr-review.md` | directa |
| `orchestration-patterns` | `resources/core/references/orchestration-patterns.md` | directa |
| `performance-checklist` | `resources/advanced/references/performance-checklist.md` | directa |
| `python-sdk` | `resources/advanced/references/python-sdk.md` | directa |
| `research-modules` | `resources/core/references/research-modules.md` | directa |
| `security-checklist` | `resources/advanced/references/security-checklist.md` | directa |
| `ship-runbook` | `resources/advanced/references/ship-runbook.md` | directa |
| `skills-engineering` | `resources/core/references/skills-engineering.md` | directa |
| `task-system` | `resources/core/references/task-domain.md` | **renombrada** (`resources/manifest.json` → `aliases`, `task-system` → `task-domain`) |
| `test-suite` | `resources/core/references/test-suite.md` | directa |
| `testing-patterns` | `resources/core/references/testing-patterns.md` | directa |
| `understand-anything` | `resources/core/references/graph-investigation.md` | **renombrada** (`resources/manifest.json` → `aliases`) |

El inventario de procedencia registra cada entrada con su origen y su reemplazo; los renombrados viven como alias en el manifest, no como copia del archivo.

## Selección por tipo de tarea o acción

Cada reference se carga bajo demanda cuando el tipo de tarea o acción la requiere; la columna «Declarada por» se deriva del campo `references` de las entradas no-reference del manifest y `tests/references-index.test.mjs` la compara fila a fila. Una reference sin consumidor declarado no está muerta: se selecciona por tema cuando la tarea la necesita.

| Reference | Cuándo cargarla (tipo de tarea o acción) | Declarada por |
|---|---|---|
| `architecture` | Cambios estructurales, diseño o auditoría de la arquitectura del proyecto; planes y especificaciones que la tocan. | amend-spec, analyze-structure, audit-project, plan-work, specify-change |
| `backlog-format` | Escribir o interpretar backlogs, triaje, planes, registro operativo y métricas derivadas. | analyze-structure, audit-harness, audit-project, audit-web-performance, implement-task, investigate, plan-work, review-change, triage-work, verify-work |
| `build-system` | Leer manifiestos y comandos de build o verificación sin inventarlos. | verify-work |
| `clean-code-clean-architecture` | Revisar claridad y límites de código sin puntuaciones de estilo arbitrarias. | review-change, simplify-code |
| `definition-of-done` | Distinguir aceptación de tarea, readiness de commit y readiness de release. | amend-spec, assess-release, implement-task, review-change, specify-change |
| `dev-tools` | Descubrir herramientas locales opcionales sin asumirlas como requisito. | (sin consumidor declarado) |
| `quality-floor` | Conservar los requisitos de calidad aprobados sin rebajarlos para pasar. | audit-project, verify-work |
| `frontend-web` | Trabajo de interfaz web: evidencia del proyecto y límites de inspección. | (sin consumidor declarado) |
| `mcp-tools` | Revisar herramientas de solo lectura del harness y límites de transporte explícitos. | audit-harness |
| `observability-checklist` | Instrumentación, evidencia y correlación para afirmaciones operativas. | audit-web-performance |
| `ocr-review` | Separar defectos visuales o de texto observados de evidencia inaccesible en revisiones visuales. | (sin consumidor declarado) |
| `orchestration-patterns` | Añadir comandos o roles que coordinan varios agentes; delegación con dependencias y fan-in. | coordinate-plan |
| `performance-checklist` | Cambios de rendimiento web: carga, entorno, baseline y resultado real. | audit-web-performance |
| `python-sdk` | Revisar el contrato y los límites del SDK de Python. | (sin consumidor declarado) |
| `research-modules` | Derivar áreas de investigación del repositorio seleccionado. | audit-harness, compare-options, coordinate-plan, implement-task, investigate, plan-recovery, plan-work |
| `security-checklist` | Revisar entradas, identidad, permisos, datos sensibles y dependencias. | audit-project |
| `ship-runbook` | Preflight de entrega y autorización de recuperación por acción; releases y rollbacks. | assess-release, plan-recovery, rollback-release |
| `skills-engineering` | Decidir qué skills cargar por fase, tipo de tarea y palabras clave; catálogo único y procedencia. | audit-harness |
| `test-suite` | Elegir la verificación desde scripts reales y criterios de aceptación declarados. | audit-project, verify-work |
| `testing-patterns` | Diseñar pruebas de regresión, límites, inyección de fallos y aserciones sin escritura. | implement-task, simplify-code, verify-work |
| `graph-investigation` | Investigar símbolos, rutas de llamada y blast radius con fallback explícito si no hay grafo. | analyze-structure, audit-harness, compare-options, coordinate-plan, implement-task, investigate, plan-recovery, plan-work, specify-change |
| `accessibility-checklist` | Nombres accesibles, semántica, operación y evidencia verificada en interfaces. | (sin consumidor declarado) |
| `reference-maintenance` | Mantener referencias respaldadas por evidencia y evitar deriva documental. | (sin consumidor declarado) |
| `rules-format` | Escribir o revisar rules con frontmatter acotado, activación y ciclo de vida sin comandos inline. | (sin consumidor declarado) |
| `task-domain` | Ciclo de vida de tareas, planes y estado de continuación; integración de agentes con la herramienta de tareas. | coordinate-plan, intake, report-status |
| `external-runner-contract` | Diseñar o revisar ejecutores externos reanudables de planes (claim CAS, brief, RESULT, checkpoint). | (sin consumidor declarado) |
| `workflow-profiles` | Guías de fases por tipo de trabajo (bug, feature, refactor, research); solo asesoría, la política manda. | (sin consumidor declarado) |
| `fresh-judge` | Crear revisiones o juicios en contexto fresco con evidencia acotada y veredicto tipado por check. | (sin consumidor declarado) |
| `parallel-scope-guard` | Ejecutar tareas en paralelo: predecir scopes de escritura disjuntos y rutas fail-closed. | orch-review |
| `review-gate-contract` | Definir gates de revisión humana de planes con scopes, anclas, drift y resolución humana. | orch-review |
| `model-routing-categories` | Elegir rol de agente y tier de modelo por categoría de trabajo y escalado profundo. | (sin consumidor declarado) |
| `telemetry-retention` | Definir retención de telemetría local (raw, rollup diario, purga) y presupuesto de disco. | (sin consumidor declarado) |
| `merge-train` | Integrar una tarea revisada en la rama del plan, ejecutar su verificación y revertir si falla. | (sin consumidor declarado) |
| `acp-subagent-contract` | Trabajar con el contrato experimental ACP-as-subagent (selector, permisos y riesgo del selector mediado por LLM). | (sin consumidor declarado) |
| `wave-gate` | Cerrar una wave con paquete de evidencia registrado, revisión fresca y remediación acotada. | coordinate-plan, verify-work |
| `opencode-backend-executor` | Explorar el sustrato de ejecución backend experimental en win32 y sus límites de contrato. | (sin consumidor declarado) |
| `tool-risk-gate` | Evaluar riesgo de herramienta en OpenCode y cola de retención opt-in; no es sandbox. | (sin consumidor declarado) |
| `opencode-console-interop` | Consumir presupuestos y policies declarados de un workspace de OpenCode Console sin credenciales ni billing paralelo; degrada a presupuestos locales sin federación. | (sin consumidor declarado) |
| `verifier-policy` | Política de verificador independiente: checks tipados y decisión determinista security-first. | (sin consumidor declarado) |
| `workflows-readme` | Consultar la documentación declarativa de workflows ECC (orch-review, contrato e invocación). | orch-review |
| `agent-instruction-files` | Escribir o adaptar archivos de instrucciones de agente; defensa de prompts y secciones gestionadas. | (sin consumidor declarado) |
| `agentic-workflow-guide` | Diseñar automatización del ciclo de vida con consentimiento, subagentes, memoria, MCPs y worktrees. | (sin consumidor declarado) |
| `agentic-security-guide` | Revisar superficies de ataque, aislamiento, sanitización, mínima agencia, observabilidad y kill switches. | (sin consumidor declarado) |

## Candidatas descartadas

- `agent-skills-selection`: el contrato la listaba como posible faltante, pero no existe en `legacy/opencode/references`, en `provenance/legacy-inventory.json` ni en `provenance/legacy-source-manifest.json`. No se porta ni se inventa un alias: la selección de skills ya está estandarizada en `resources/core/references/skills-engineering.md` (protocolo SDP) y las references se seleccionan con la tabla de arriba.

## Límites

- El mapeo declara cobertura, no equivalencia verbatim: el inventario clasifica el trabajo como `fresh-portable-procedure-not-verbatim-equivalence`, así que las references actuales son material fresco adaptado (pueden generalizar o reescribir el legacy) y son la verdad vigente.
- `task-system` conserva su id legacy como alias en `resources/manifest.json` hacia `task-domain`, sin duplicar el archivo; el resto de renombradas ya tenía alias declarado.
- `tests/references-index.test.mjs` fija este índice: toda reference legacy del inventario debe resolver a un recurso actual, los alias deben existir en el manifest y las tablas de mapeo y selección deben coincidir con el catálogo.
