# Seleccion de agente y skills por accion (f5-selection)

Mapa cerrado accion -> agente canonico + skills personalizadas del catalogo,
con inferencia determinista desde los metadatos de la tarea y registro
explicito por CAS. Cubre tambien las acciones de diseno de planes y de
fichas/contratos de tarea (`plan`, `task-file`). Es sugerente y de solo
lectura por defecto: nunca escribe `task.agentRole`/`task.skills` ni inyecta
recursos en un packet sin seleccion explicita.

## Mapa accion -> agente/skills

| Accion | Agente canonico | Skills | Senales de inferencia |
|---|---|---|---|
| `plan` | `architect` | `planning-and-task-breakdown`, `writing-plans`, `spec-driven-development`, `discernment-nudge` | plan, planning, backlog, roadmap, planificar, planificacion, planes, plan de ejecucion |
| `task-file` | `requirements-analyst` | `clarify-intent`, `writing-plans`, `discernment-nudge` | task file(s), task-file, taskfile, ficha(s) de tarea, task contract, contrato de tarea, task record, task template |
| `implement` | `implementer` | `incremental-implementation`, `test-driven-development`, `code-review-and-quality` | implement(ar), implementation, feature, build, crear, anadir, develop |
| `debug` | `implementer` | `systematic-debugging`, `debugging-and-error-recovery`, `test-driven-development` | bug, fix, crash, error, failure, debug, depurar, corregir, fallo |
| `review` | `reviewer` | `code-review-and-quality`, `independent-review`, `unified-review` | review, revisar, revision, audit, auditoria |
| `research` | `researcher` | `web-research`, `source-driven-development`, `resolve-ambiguity` | research, investigar, compare, comparar, explore |
| `security` | `security-auditor` | `security-and-hardening`, `agent-security-hardening` (ECC adaptada) | security, seguridad, auth, vulnerability, secret |
| `test` | `verification-engineer` | `test-driven-development`, `verification-loop` (ECC adaptada), `unified-review` | test(s), testing, pruebas, coverage, cobertura, qa |
| `docs` | `documentation` | `documentation-and-adrs`, `article-writing` (ECC adaptada), `session-handoff` | docs, documentation, adr, readme, guide, guia, changelog |
| `release` | `release-engineer` | `shipping-and-launch`, `release-notes-one-pager`, `git-workflow-and-versioning` | release, lanzamiento, deploy, publish, version |
| `performance` | `performance-engineer` | `performance-optimization`, `benchmark-methodology` (ECC adaptada), `code-simplification` | performance, rendimiento, latency, benchmark, optimize |
| `frontend` | `implementer` | `react-patterns`, `angular-developer`, `accessibility` (ECC adaptadas) | frontend, ui, ux, css, react, angular, accessibility |
| `migration` | `architect` | `deprecation-and-migration`, `code-simplification`, `chained-pr` | migration, migracion, migrate, deprecate, refactor, upgrade |
| `integration` | `integration-engineer` | `api-connector-builder` (ECC adaptada), `api-and-interface-design`, `source-driven-development` | integration, integracion, connector, webhook, api client |
| `ops` | `resilience-tester` | `kubernetes-patterns`, `agent-runtime-gateway-smoke-test` (ECC adaptadas), `shipping-and-launch` | ops, operations, kubernetes, docker, infra, gateway |

Todas las entradas del mapa existen en el catalogo canonico vigente (507
entradas); el test `tests/action-selection.test.mjs` lo fija. Las skills
marcadas como ECC adaptadas provienen de `f5-agents-skills`/`f5-personalize`
y se seleccionan con su tier `advanced` declarado.

## Inferencia y overrides

- `resolveTaskAction(task)` normaliza `title`, `type`, `scope` y el
  `contract` sin su clausula de aceptacion (`Aceptacion:`/`Acceptance:`,
  para que prosa de verificacion como "a test that pins..." no invente una
  accion), sin acentos y en minusculas. Pondera `title` y `type` x3,
  `scope` x2 y `contract` x1; `authorContext` no aporta senales. Puntua las
  senales declaradas (frase o palabra completa; frases/guiones x3) y elige
  la accion de mayor puntuacion; empate = orden de declaracion del mapa. Sin
  senales cae a `implement` con `actionSource: "fallback"` y
  `matchedSignals: []`. `availableActions` es un array congelado.
- `--action A` (CLI) o `action` (MCP) fuerza la accion; un id desconocido
  falla con `INVALID_ARGS` listando las acciones declaradas.
- `suggestActionSelection(ctx, task, { action })` devuelve
  `{action, actionSource, matchedSignals, availableActions, agent, skills,
  missing, declaredAgent, declaredSkills, note}`. Cada agente/skill incluye
  `kind`, `id`, `tier` y `reasons: ["action:<accion>"]`. Si un destino del
  mapa falta en el snapshot del workspace, se declara en `missing` y no se
  fabrica.
- La CLI (`task suggest`) y la tool MCP `scopegrain_task_suggest` anaden el
  campo `selection` a su respuesta; el heuristico previo de skills
  (`suggestions`, tiers `core` por defecto) se conserva intacto.

## Registro real de la seleccion (dogfood)

La tarea de dogfood `f5-selection` (`f3bca8c9-4fe4-4c88-8198-da051887584b`)
registro su seleccion real sobre el propio flujo:

```text
scopegrain task suggest --project . f3bca8c9-4fe4-4c88-8198-da051887584b \
  --action task-file --record --agent requirements-analyst \
  --skills clarify-intent,writing-plans,discernment-nudge --apply
```

Resultado persistido en el registro de la tarea (revision 2, un solo
`meta-update` CAS):

- `agentRole: "requirements-analyst"`, `skills: ["clarify-intent",
  "writing-plans", "discernment-nudge"]` (accion `task-file`).
- Nota auditable: `SKILLS_CARGADAS[ACT]: ... action:task-file (action
  mapping) ...` y `AGENTE_SELECCIONADO[ACT]: requirements-analyst -
  action:task-file (action mapping)`.
- La misma tarea sin `--action` infiere `task-file` con
  `matchedSignals: ["task files"]` (comprobado en la misma sesion).

La ruta `--record` exige seleccion explicita (`--agent` y/o `--skills`); el
heuristico nunca se auto-registra. Sin `--apply` hace previa; con `--apply`
escribe `agentRole`, la union de `skills` y las notas en UNA mutacion CAS via
`task meta` (`updateTaskMeta`). Agente/skills desconocidos o un `--phase`
fuera de `policy/workflow.json` fallan cerrado con `INVALID_ARGS`.

## Limites declarados

- El mapa es cerrado (15 acciones); acciones nuevas requieren ampliar el
  mapa y su test. No sustituye una politica de enrutamiento de modelos: los
  lanes de modelo siguen en `policy/agent-routing.json`.
- La seleccion es una propuesta trazable, no una autorizacion ni una
  ejecucion: no cambia el estado de la tarea, no concede permisos y no
  inyecta skills en el packet; solo `task suggest --record --apply` persiste
  la seleccion explicita.
- En un proyecto con snapshot de workspace desactualizado (anterior a la
  importacion ECC), las skills adaptadas pueden aparecer en `missing` hasta
  ejecutar `update`; los destinos curados usados por `plan`/`task-file` ya
  existen en snapshots previos.

## Validacion

```text
node --test tests/action-selection.test.mjs
node --test tests/task-suggest.test.mjs tests/task-suggest-feedback.test.mjs
node --test tests/mcp.test.mjs tests/mcp-methodology.test.mjs
node scripts/generate-docs.mjs --check
```
