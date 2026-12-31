# Task-system C0 legacy en Scopegrain: equivalencia y campos

El legado `.opencode/task-system` define la maquina C0, plantillas de tipo, la ficha de tarea, los gates P/D/V/C, presupuestos, stagnation, rotacion de memoria y el review gate. Este documento mapea cada elemento a la ficha de tarea y la metodologia de Scopegrain con estado `cubierto`, `adaptado` o `descartado` (con razon), y fija que campos cubiertos existen en el registro.

## Estados C0

| Legacy | Scopegrain | Estado | Nota |
|---|---|---|---|
| `PLAN` | `PLAN` | adaptado | Se anaden salidas a `RESEARCH`, `STALL` y `ABANDON`; el plan sigue sin `edit`. |
| `ACT` | `ACT` | adaptado | Unico estado con `edit`; contiene el scope y los gates de metodologia en la entrada; no hay enforcement de herramientas nativas. |
| `VERIFY` | `VERIFY` | adaptado | El reintento vuelve a `ACT` (el legacy volvia a `PLAN`); la verificacion se registra como checks `pass`/`fail`/`error` y solo `pass` acepta. |
| `COLLATERAL` | `COLLATERAL` | adaptado | Se anaden `ACT`, `STALL` y `ABANDON`; conserva el diagnostico de errores colaterales. |
| `RESEARCH` | `RESEARCH` | adaptado | Vuelve a `PLAN`, `ACT`, `STALL` o `ABANDON`; conserva la investigacion previa a implementar. |
| `EVALUATE` | `EVALUATE` | adaptado | El fallo vuelve a `ACT`; anade `STALL` y `ABANDON`; la auto-evaluacion no exige edicion. |
| `REVIEW` | `REVIEW` | adaptado | Acepta review fresh con contextos distintos o waiver del owner; un rechazo vuelve a `ACT` (no directo a `VERIFY`) y `REVIEW` a `REVIEW` acumula evidencia. |
| `ACCEPT` | `ACCEPT` | cubierto | Exige verificacion con checks `pass`, review `approve` y checklist cerrada; anade salidas `ACT`, `STALL` y `ABANDON`. |
| `CLOSE` | `CLOSE` | cubierto | Terminal; archiva el outcome en el log de progreso. |
| `STALL` | `STALL` | adaptado | Umbral de dos stalls consecutivos con `STALL_GATE_BLOCKED`; `STALL` a `PLAN` exige `stallClearance`. |

`ABANDON` es un estado terminal anadido por Scopegrain: una tarea abierta con disposicion `discarded` o `cancelled` solo puede ir a `ABANDON`; no exige evidencia ni gate metodologico y no tiene salida. El legacy no tenia un estado de abandono separado.

## Plantillas por tipo

| Legacy | Scopegrain | Estado | Nota |
|---|---|---|---|
| `bug-fix` | `type: bug` y reference `workflow-profiles` | adaptado | Fases guia en `workflow-profiles`; la evidencia de depuracion cabe en `analysis.debugEvidence`; no hay enforcement por fase de tools permitidas. |
| `feature-add` | `type: feature` y reference `workflow-profiles`; cadena SDD formal (`specId`/`designId`, `specLock`) | adaptado | Las fases son guia; la spec formal solo se exige en metodologia SDD o por specLock; la ruta ligera `organic-sdd` clasifica el trabajo sin spec ficticio. |
| `refactor` | `type: refactor` y reference `workflow-profiles` | adaptado | Fases audit/migrate/cleanup/verify como guia; el host ejecuta la comprobacion por slice, el harness no la fuerza. |
| `research` | `type: research` y reference `workflow-profiles` | adaptado | Fases scoping/searching/extracting/synthesizing/verifying como guia; el trabajo usa los comandos y referencias de investigacion. |
| `nine-second-saloon` | descartado como tipo dedicado | descartado | Flujo de incidentes especifico de VantaDB; no tiene perfil dedicado. `ops`/`mixed` mas aprobaciones y gates del workflow cubren el trabajo seguro; no se anade un tipo nuevo. |

Los tipos actuales del registro son `bug`, `feature`, `refactor`, `research`, `docs`, `ops` y `mixed`; `docs`, `ops` y `mixed` siguen el ciclo generico sin perfil de fases por tipo.

## Secciones del task file

| Seccion legacy | Campos o mecanismo actual | Estado | Nota |
|---|---|---|---|
| `metadata` (Metadata) | `id`, `title`, `slug`, `state`, `revision`, `priority`, `type`, `effort`, `estimate`, `source`, `planKey`, `createdAt`, `updatedAt`, `tags`, `budget` | adaptado | Estado y `last-synced` se sustituyen por `state`, `updatedAt` y CAS de `revision`; `PENDING`/`IN PROGRESS`/`COMPLETED`/`FAILED` se expresan con estados del workflow. |
| `blast-radius` (Blast Radius) | `blastRadius` (`summary`, `affectedPaths`, `riskNote`), `scope` | adaptado | `affectedPaths` exige rutas relativas canonicas; componentes que no son rutas van en `summary` o `riskNote`. |
| `rule-0-impact` (Impacto mapeado) | `analysis.impact`, `analysis.blastRadius`, `blastRadius` | adaptado | El mapa de impacto se conserva como texto declarativo; no hay gate mecanico que verifique lectura previa de archivos (queda en el host). |
| `contract` (Contrato) | `contract` | cubierto | Contrato verificable obligatorio en la creacion; el resto de campos lo complementan. |
| `spec` (Spec SDD) | `specId`, `designId`, `scenarioRefs`, `methodology` y artefactos `specification`/`design` | adaptado | La cadena formal existe para SDD; en ruta ligera no se exige un spec ficticio y la clasificacion metodologica decide. |
| `domain-invariants` (Invariantes de dominio) | `analysis.invariants`, `analysis.debt`, `verification.checks` | adaptado | Invariantes y deuda son texto declarativo; los comandos de verificacion se registran como checks con `command`, `cwd` y `status`. |
| `recitation` (Recitation) | paquete de sesion (`scopegrain context`), `task doc`, `state` e `history` | adaptado | El paquete y la ficha legible derivan del registro; no se replican los campos MCP `activeGoal`/`nextAction` ni una recitation como campo almacenado. |
| `technical-debt` (Deuda tecnica) | `analysis.debt` | adaptado | Deuda como texto declarativo; no hay saldo contable de deuda ni bloqueo automatico. Se complementa con `notes` y `tags`. |
| `definition-of-done` (Definition of Done) | `verification` (checks y coverage), `review`, `expectedOutputs`, `analysis` | adaptado | Los niveles Task/ACCEPT/CLOSE se mecanizan con checks, cobertura, review y checklist; los niveles commit/release son practicas del host/CLI, no gates del registro. |
| `required-tools` (Herramientas necesarias) | `allowedTools`, `requiredCapabilities`, `skills`, `agentRole`, `modelTier`, `executionType` | adaptado | Declarativos: el host enruta y aplica; Scopegrain no intercepta herramientas nativas ni ejecuta un router. |
| `investigation-notes` (Investigation Notes) | `notes`, `source`, comandos `investigate` y `research` | adaptado | Notas append-only en `notes`; hallazgos y fuentes viven en el registro o informe de investigacion. |
| `unknowns-vs-pending` (Incognitas vs Pendientes) | `uncertainty` (`uphill`, `downhill`) | adaptado | Contadores declarativos; el cierre exige evidencia y review, no recalcula `uphill` ni `downhill` automaticamente. |
| `debug-evidence` (Fase 1 Evidencia de Debugging) | `analysis.debugEvidence`, `type: bug`, `notes` | adaptado | Evidencia de depuracion como texto declarativo; la regla RED a GREEN y el orden estricto de pasos no se imponen mecanicamente. |
| `security-performance` (Fases SECURITY y PERFORMANCE) | `analysis.security`, `analysis.performance`, `dataClassification`, `sideEffects`, `scope` | adaptado | Evaluaciones declarativas y clasificacion de datos; no hay disparo automatico por tipo de ruta. |
| `steps` (Steps) | `steps` (`name`, `status`, `verify`, `files`, `action`) y comando `task step` | cubierto | Cada step guarda nombre, estado, verificacion y archivos o accion opcionales; `task step` muta uno por indice con CAS. |
| `dependencies` (Dependencias) | `dependsOn`, `relations`, DAG del plan con `planKey` | cubierto | Dependencias por UUID en la tarea y por clave en el plan; `plan next` y el gate ACT las aplican. |
| `review-gate` (Review) | `review` fresh o waiver, `reviewRubric`, `verification` | adaptado | El gate exige review `approve` en ACCEPT; fresh exige contextos distintos; la identidad es declarada, no autenticada. |
| `notes` (Notas) | `notes` y comando `task note` | cubierto | Notas append-only con CAS. |
| `references` (Referencias) | recursos del catalogo (`resources/manifest.json`), `skills` | adaptado | Las referencias se cargan desde el catalogo por consumidor; el registro guarda `skills` ejercidas y no una lista de referencias por tarea. |
| `context-save-point` (Context Save Point) | `state`, `history`, `revision`, `notes`, journal y sesiones; `task doc` | adaptado | El guardado de contexto se reparte entre historia, revision, notas, journal y sesiones; branch y CI pendientes no son campos del registro (usar `notes` o `tags`). |

## Gates P/D/V/C

| Gate legacy | Implementacion actual | Estado | Nota |
|---|---|---|---|
| `P` (Plan) | capa semantica del plan: `triage`, `cynefin`, `riskRegister`, `premortem`, `stopConditions`, `acceptanceCriteria`, `closeContract`, anotacion `blocking` | adaptado | El triage del plan se valida como campo (`do`, `defer`, `skip`, `blocked`) y `blocking` pendiente bloquea ACT; el plan markdown legacy no existe como tal. |
| `D` (Discovery) | `methodology` (clasificacion y evaluacion), skills `clarify-intent` y `resolve-ambiguity`, `blocking` de owner-decision que bloquea ACT | adaptado | El gate humano se conserva como clasificacion y bloqueo explicito; los disparadores por heuristica (blast radius alto, hot path, API publica, sin spec) se descartan como calculo automatico porque no hay estimador fiable y la decision queda en el operador. |
| `V` (Verify x2) | `consecutiveStallThreshold: 2`, `STALL_GATE_BLOCKED`, `stallClearance`, aristas `VERIFY` a `ACT` o `STALL` | adaptado | El umbral de dos fallos se conserva como dos stalls consecutivos; no se compara igualdad de error (archivo, linea, mensaje) ni se sintetiza causa raiz automaticamente. |
| `C` (Cierre) | gates de `ACCEPT` y `CLOSE` (verification, coverage, review, checklist, `closeContract`), estado `COLLATERAL`, `relations` y `dependsOn` | adaptado | Los gates de cierre son evidencia y CAS; el commit, `git status` y la cuarentena de colaterales siguen siendo del host; `COLLATERAL` conserva la ruta de diagnostico. |

No existe un campo `GATES_EVALUADOS`: la evaluacion de gates queda en la metodologia, la historia, las notas y la evidencia; no se inventa un contador paralelo.

## Presupuestos

| Legacy | Campo actual | Default del harness | Estado | Nota |
|---|---|---|---|---|
| `maxIterations` | `budgetDefaults.maxIterations` | `10` | adaptado | Presupuesto declarativo con enrollment opt-in por tarea o plan; cuenta iteraciones registradas (transiciones), no turns nativos. |
| `maxToolCalls` | `budgetDefaults.maxRecordedOperations` | `40` | adaptado | Cuenta operaciones registradas, no tool calls nativos; no hay intercepcion de herramientas. |
| `maxSubAgents` | `budgetDefaults.maxSubAgentDispatches` | `40` | adaptado | Cuenta dispatches registrados; `plan_member_dispatch` es registro explicito y no hay primitivo de ejecucion de miembros. |
| `maxConsecutiveFails` | `budgetDefaults.maxConsecutiveFails` | `5` | adaptado | Conserva el techo de fallos consecutivos en el ledger de presupuesto. |
| `maxDurationMinutes` | `budgetDefaults.maxDurationMinutes` | `120` | adaptado | Presupuesto de reloj; tambien fija el TTL de inactividad de la rotacion de memoria episodica. |

Los valores de `policy/operation-limits.json` son fallback para registros enrolados con `budget` explicito; no enrolan trabajo legacy por si solos. La elevacion de limites desde la propia tarea se rechaza con `BUDGET_SELF_ELEVATION`.

## Stagnation

| Legacy | Mecanismo actual | Valor vigente | Estado | Nota |
|---|---|---|---|---|
| `stagnation` (Gate V: dos fallos de verify con el mismo error) | `constraints.consecutiveStallThreshold`, `STALL_GATE_BLOCKED`, `stallClearance` y contador `consecutiveStalls` | `2` | adaptado | Dos stalls consecutivos equivalen al umbral; no se compara el error ni se sintetiza causa raiz; sin respuesta se puede usar `ABANDON` o `stallClearance` en `STALL` a `PLAN`. |

## Rotación de memoria

| Legacy | Mecanismo actual | Valor vigente | Estado | Nota |
|---|---|---|---|---|
| `lessons-decisions` (`lessons.md` y `decisions.md` a 50 KB o 200 lineas) | logs JSONL append-only bajo `paths.memory` con `memoryRotationThresholds` y archivo inmutable en `archive/` | `1048576 bytes / 1000 lineas / 120 min` | adaptado | No son markdown ni 50KB/200: los umbrales derivan de `operation-limits.maxDocumentBytes`, `MAX_TAIL` y del TTL de inactividad de `maxDurationMinutes`; los rotados son evidencia y no se borran. |
| `sessions` (archivos `ses_*.json` con TTL 30 dias y cap 50 o 20) | sesiones registradas del runtime y journal; sin poda de archivos por TTL | `(sin equivalente)` | descartado | El runtime no poda archivos de sesion por TTL; conserva sesiones registradas y su retencion depende del almacen y sus rutas. Razon: no se replica el directorio de sesiones legacy. |
| `verify-log` (`verify-log.jsonl` con 50 KB o 200 lineas) | evidencia de verificacion en `verify-run` y journal; sin log agregado truncable | `(sin equivalente)` | descartado | La evidencia de verificacion no se trunca ni se agrega en un log legacy; vive en operaciones journalizadas. |

## Review gate fresh

| Legacy | Mecanismo actual | Estado | Nota |
|---|---|---|---|
| `review-gate` (agente distinto al implementador) | review fresh: `authorContext` igual al de la tarea, `reviewerContext` distinto (`freshContextsMustDiffer`), schema v2 con context ids registrados y distintos, waiver explicito del owner, `approve` obligatorio en ACCEPT | cubierto | La separacion de contextos se valida mecanicamente; la identidad es una declaracion, no autenticacion. El schema v1 solo exige cadenas distintas; v2 ademas liga contextos registrados. |

## Campos cubiertos en el registro

| Campo | Tipo o forma | Uso en la equivalencia |
|---|---|---|
| `id` | UUID | Identidad de la tarea y referencia estable. |
| `title` | string | Titulo de la ficha. |
| `slug` | string | Identificador legible `NNN-slug`. |
| `contract` | string | Contrato verificable de la tarea. |
| `scope` | path relativo canonico | Alcance permitido de escritura y frontera de impacto. |
| `authorContext` | string | Contexto autor de la tarea. |
| `state` | estado del workflow | Estado actual en la maquina de estados. |
| `revision` | int | Revision CAS de la tarea. |
| `verification` | objeto | Checks, cobertura y evidencia de verificacion. |
| `review` | objeto | Review fresh o waiver y veredicto. |
| `methodology` | objeto o null | Evaluacion y autorizacion metodologica. |
| `specId` | UUID o null | Especificacion formal de la cadena SDD. |
| `designId` | UUID o null | Diseno formal de la cadena SDD. |
| `planKey` | string o null | Plan del que proviene o al que pertenece. |
| `scenarioRefs` | lista de UUID | Escenarios formales asignados. |
| `createdAt` | ISO timestamp | Creacion del registro. |
| `updatedAt` | ISO timestamp | Ultima escritura (sustituye a `last-synced`). |
| `history` | lista de eventos | Historia del registro y guardado de contexto. |
| `backlog` | slug o null | Backlog nombrado de la tarea. |
| `disposition` | objeto o null | Disposicion no terminal o terminal. |
| `priority` | enum p0, p1, p2, p3, backlog o null | Prioridad declarada. |
| `severity` | enum critical, high, medium, low, info o null | Severidad declarada. |
| `type` | enum bug, feature, refactor, research, docs, ops, mixed o null | Tipo de trabajo y perfil de fases. |
| `effort` | enum hours, day, days, weeks o null | Esfuerzo declarado. |
| `estimate` | `{turns, appetite}` o null | Turns estimados y apetito Shape-Up. |
| `source` | string o null | Procedencia o fuente de la tarea. |
| `dependsOn` | lista de IDs o null | Dependencias declaradas. |
| `relations` | objeto de listas o null | Relaciones tipadas (see, supersedes, duplicateOf, blocks). |
| `goalIds` | lista de UUID o null | Enlaces a metas. |
| `tags` | lista de strings o null | Etiquetas libres. |
| `blastRadius` | `{summary, affectedPaths, riskNote}` o null | Impacto y rutas afectadas. |
| `analysis` | objeto o null | `blastRadius`, `impact`, `invariants`, `debt`, `debugEvidence`, `security`, `performance`. |
| `steps` | lista de pasos o null | Descomposicion atomica con estado y verificacion. |
| `notes` | lista de strings o null | Notas append-only. |
| `skills` | lista de strings o null | Skills ejercidas en la tarea. |
| `uncertainty` | `{uphill, downhill}` o null | Incognitas abiertas y trabajo pendiente. |
| `allowedTools` | lista de strings o null | Lista declarativa de herramientas permitidas. |
| `requiredCapabilities` | lista de strings o null | Capacidades exigidas para enrutar el executor. |
| `agentRole` | string o null | Perfil de agente declarado. |
| `expectedOutputs` | lista de salidas o null | Artefactos esperados con existencia opcional. |
| `sideEffects` | enum none, reversible, irreversible o null | Clasificacion declarativa de efectos. |
| `executionType` | enum atomic, delegated, hitl o null | Patron de ejecucion declarativo. |
| `outputContract` | string o null | Puntero al contrato o plantilla de salida. |
| `reviewRubric` | string o null | Criterios para el revisor fresh. |
| `fallback` | `{onFail, note}` o null | Destino preferido ante fallo. |
| `contextInheritance` | enum isolated, summary, full o null | Herencia de contexto al reanudar. |
| `modelTier` | enum fast, standard, reasoning o null | Perfil de modelo para el host. |
| `directives` | lista de strings o null | Instrucciones inyectables por el host. |
| `sharedContext` | `{string: string}` o null | Variables compartidas de la tarea. |
| `dataClassification` | enum public, internal, confidential, pii o null | Sensibilidad de los datos. |
| `budget` | `{turns, notes, limites}` o null | Enrollment y techos operativos de la tarea. |

## Universalidad y personalizacion

Este documento es un registro de procedencia y equivalencia, no una configuracion fija del producto. Scopegrain mantiene como nucleo universal la maquina de estados, el CAS, la evidencia y el modelo de campos declarativos; el comportamiento legacy de VantaDB no se incrusta como flujo obligatorio.

- Ajustable por proyecto: `config.json` (`locale`, `hosts`, `paths`, `methodology`, `intake`, `catalog.selection`, `versioning`), la seleccion de catalogo y perfil, los recursos del catalogo y las declaraciones por tarea o plan (`type`, `priority`, `budget`, `methodology`, `triage`, `blocking`, `closeContract`, campos declarativos).
- Los defaults de `policy/workflow.json`, `policy/operation-limits.json` y `policy/methodology.json` son politica canonica de la instalacion; las copias del proyecto son referencias y no overrides (ver `docs/internal/architecture.md`). No se presentan como preferencias personales obligatorias.
- Los umbrales legacy exactos (50 KB/200 lineas y 10/40/40/5/120) no son mandatos del producto: los valores vigentes derivan de la politica instalada y se pueden declarar por tarea o plan donde el contrato lo permite (`budget`). Cambiar los defaults globales exige una decision de producto o de politica, no editar un JSON de proyecto.
- Las ocho decisiones ya son personalizacion efectiva: las seis de configuracion se validan en `config.personal` y las dos de politica (`memoryRotation`, `pipelineCheckpoints`) en `.scopegrain/policy/personal.json`, con `limits.memoryRotation`, `limits.budgetDefaults` y `skillOverrides` opcionales. El registro `onboarding-personal.jsonl` queda como procedencia append-only. Cada eleccion cambia comportamiento real en routing, scoring, memoria, presupuestos, agentes nativos, activacion o export de telemetria; `pipelineCheckpoints` se expone en los packets porque la evidencia CAS/journal no se desactiva.

## Limites

- El mapeo declara cobertura funcional, no paridad literal con el task-system legacy: los nombres de estados y varias aristas cambian para cerrar el ciclo con evidencia y CAS.
- Los campos declarativos (`allowedTools`, `sideEffects`, `executionType`, `outputContract`, `reviewRubric`, `fallback`, `contextInheritance`, `modelTier`, `directives`, `sharedContext`) son intencion para el host: Scopegrain no intercepta herramientas nativas ni ejecuta un enrutador de modelos.
- `tests/task-system-equivalence.test.mjs` fija esta equivalencia: valida las tablas de estados, secciones, gates, presupuestos, stagnation, memoria y review contra `policy/` y el registro real, y comprueba que los campos listados existen en una tarea creada.
