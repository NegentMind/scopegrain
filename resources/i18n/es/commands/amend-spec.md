---
name: amend-spec
description: Enmienda una especificación bloqueada por contrato solo mediante un análisis de impacto registrado y un nuevo bloqueo vinculado a digest.
---
# Enmendar una especificación bloqueada

Invoca `spec-driven-development`, `outcome-driven-development` y
`documentation-and-adrs`. Roles: `requirements-analyst` redacta el análisis
de impacto, `architect` revisa los límites, `lead` registra la decisión.
Reglas rectoras: `rules/methodology`, `rules/api-contract`.

Una especificación está bloqueada por contrato cuando una tarea formal (par
`specId`+`designId`) puede entrar en ACT con ella: cada sección de bloqueo
poblada (propósito, alcance, criterios de aceptación, riesgos/dependencias,
verificación — ver `specify-change`) y la aprobación existente vinculada a
digest aprobando los bytes actuales de la spec. No existe ningún campo
`spec_locked` almacenado ni ninguna segunda máquina de estados; la aprobación
sobre el digest inmutable del artefacto ES el bloqueo
(`policy/workflow.json` `constraints.specLock*`, forzado en `methodology.mjs`
en PLAN -> ACT).

## Regla

Los cambios post-bloqueo van solo por la vía de enmienda. Nunca edites in situ
un artefacto de spec bloqueado, nunca reutilices su aprobación antigua para
bytes cambiados (el digest difiere, así que la aprobación antigua es obsoleta
por construcción) y nunca inicies ni continúes trabajo ACT contra una spec
cuyas secciones cambiadas no tengan un análisis de impacto registrado.

## Paso 1 — Análisis de impacto (registrado antes de cualquier artefacto nuevo)

Escribe el análisis en la ruta de planes/decisiones configurada junto a la
spec que enmienda. Debe contener:

| Campo | Contenido |
|---|---|
| `amends` | id de la spec enmendada + su digest actual |
| `reason` | qué nueva evidencia fuerza el cambio |
| `sectionsChanged` | por sección de bloqueo (purpose / scope / acceptanceCriteria / risksDependencies / verification): enunciado antiguo -> enunciado nuevo, o `unchanged` |
| `delta` | clasificación por requisito frente a la spec bloqueada: ids `ADDED` solo en la nueva revisión, ids `MODIFIED` presentes en ambas con un enunciado/escenario cambiado, ids `REMOVED` solo en la spec bloqueada; ids sin cambio contabilizados explícitamente (definición, validación y ejemplo más abajo) |
| `tasksAffected` | cada tarea vinculada a la spec (vía `specId` o los `scenarioRefs` miembros del plan) con su estado actual; para cada una, cuáles de sus escenarios asignados cambian de significado |
| `reverificationRequired` | los escenarios/comprobaciones exactos que deben re-ejecutarse, y qué tareas deben re-entrar en ACT (anulando evidencia previa) o re-recoger evidencia de resultado antes de ACCEPT |
| `approvalsRequired` | nueva aprobación de spec, nueva aprobación de diseño vinculada al nuevo digest de spec y la aprobación de tarea/plan — todas frescas, sobre digests actuales |

Las filas vacías de `sectionsChanged` son `unchanged`, declarado explícitamente
— una sección omitida se lee como "no evaluado", no como "sin impacto".

### Delta: definición y validación frente a la spec bloqueada

Clasifica por id de requisito (sin distinguir mayúsculas, como hacen la
unicidad del runtime y las vinculaciones de escenarios de las tareas)
entre la spec bloqueada citada en `amends` y la nueva revisión propuesta;
los ids de escenario clasifican igual dentro de cada requisito. El delta
se deriva de los `requirements[]` de ambos lados — nunca se almacena en
los datos estructurados de la spec ni es una segunda lista de requisitos;
los `requirements[]` del artefacto nuevo siguen siendo la autoridad.

Validación — toda regla debe cumplirse, re-comprobada en el Paso 2 contra
el artefacto creado antes de recoger cualquier aprobación:

1. Partición exacta: cada id de requisito/escenario de cualquier lado se
   clasifica exactamente una vez — `ADDED`, `MODIFIED`, `REMOVED`, o
   `unchanged` explícito. Una diferencia sin contabilizar invalida el delta.
2. Referencial: un id `ADDED` no existe en la spec bloqueada; los ids
   `MODIFIED`/`REMOVED` sí (los ids de escenario igual dentro de su requisito).
3. Diferencia real: `MODIFIED` nombra los campos que difieren (`statement`,
   o por escenario `given`/`when`/`then`, antiguo -> nuevo); el contenido
   idéntico es `unchanged`, nunca modificado. Un id renombrado es
   `REMOVED` + `ADDED`, nunca `MODIFIED` — la identidad es el id que las
   tareas vinculadas referencian.
4. Borrado contabilizado: cada requisito/escenario `REMOVED` declara su
   motivo y aparece en `tasksAffected` con su disposición; todo lo
   vinculado a él queda anulado o re-vinculado solo por el Paso 3.
5. Derivado, no almacenado: si el delta registrado y cualquiera de los
   `requirements[]` no coinciden, detente y re-deriva el delta — nunca
   trates el delta como una segunda lista que mantener junto a los
   requisitos de la spec nueva.

Ejemplo resuelto (texto propio, completo). La spec bloqueada `S1` lleva
`REQ-1/SC-1` (then: "report shows total"), `REQ-2/SC-2` y `REQ-3/SC-3`.
La revisión propuesta `S2` lleva `REQ-1/SC-1` (then: "report shows total
and tax"), `REQ-2/SC-2` idéntico y el nuevo `REQ-4/SC-4`; `REQ-3` se retira:

| Clase | Requisito | Escenario | Antes (bloqueado) | Ahora (nuevo) |
|---|---|---|---|---|
| `MODIFIED` | `REQ-1` | `SC-1` | then: report shows total | then: report shows total and tax |
| `ADDED` | `REQ-4` | `SC-4` | — | given/when/then completo en `S2` |
| `REMOVED` | `REQ-3` | `SC-3` | enunciado bloqueado | — (motivo y tareas afectadas registrados) |

Sin cambio, contabilizado: `REQ-2/SC-2`. Comprobación de partición: `S1`
{`REQ-1`, `REQ-2`, `REQ-3`} y `S2` {`REQ-1`, `REQ-2`, `REQ-4`} quedan cada
uno clasificado exactamente una vez — delta válido.

## Paso 2 — Nueva revisión bloqueada

1. Crea la especificación enmendada como un NUEVO artefacto de spec inmutable
   (factory `prepareSpecification` existente / `specification create`),
   enlazado al antiguo con un enlace subspec de tipo `supersedes` cuando la
   superficie lo soporte. El artefacto antiguo permanece intacto como
   historial.
2. Crea un nuevo artefacto de diseño vinculado al NUEVO digest de spec.
3. Puebla cada sección de bloqueo en los datos estructurados
   (`outcome.statement`, `scope[]`,
   `requirements[].scenarios[].then`, `constraints[]` o un enlace subspec de
   dependencia, `outcome.evidencePlan`) — `specify-change` Paso 4.
4. Re-deriva el delta del Paso 1 desde los `requirements[]` del artefacto
   bloqueado y de los del NUEVO artefacto, y compáralo fila por fila con
   el delta registrado. Cualquier diferencia detiene la enmienda aquí:
   corrige y re-deriva el análisis de impacto, y no recojas aprobaciones
   sobre un delta que no describe los bytes nuevos.
5. Recoge aprobaciones frescas sobre los digests nuevos de spec, diseño y
   tarea/plan mediante el flujo de aprobación existente. Esto restablece el
   bloqueo; hasta que exista, PLAN -> ACT permanece bloqueado
   (`SPEC_LOCK_INCOMPLETE` / `APPROVAL_STALE` / `APPROVAL_NOT_APPROVED`).

## Paso 3 — Re-vincula las tareas afectadas con honestidad

- Tareas aún en PLAN vinculadas a la spec antigua: re-vincúlalas al par
  enmendado solo mediante un mecanismo con puerta existente (vía formal de
  rebind/migración o registros de tarea sucesores vinculados al nuevo par). Si
  la superficie del host no ofrece tal vía, detente y reporta el bloqueador —
  nunca edites a mano ficheros del almacén de tareas o artefactos, y nunca
  dejes una tarea apuntando a la spec reemplazada afirmando que la enmienda
  aplica.
- Tareas ya más allá de PLAN: registra en el análisis cuáles re-entran en ACT y
  qué evidencia queda anulada; la re-entrada sigue los bordes normales del
  ciclo de vida.
- Actualiza la matriz de trazabilidad del plan (`prompts/plan-brief`) para que
  cada escenario cambiado siga mapeando requisito -> tarea.

## Paso 4 — Re-verifica

Ejecuta exactamente las comprobaciones `reverificationRequired` del Paso 1 más
la evaluación normal de la puerta ACT, y registra los resultados por tarea
afectada. Las comprobaciones no ejecutadas se reportan como pendientes, nunca
como superadas.

## Paso 5 — Archiva el cambio cerrado

Archivar es un cierre de registro, no un estado nuevo del ciclo de vida:
las tareas afectadas siguen cerrando por los bordes normales ACCEPT ->
CLOSE. Cuando su evidencia de re-verificación esté registrada (Paso 4),
termina el registro del análisis de impacto como propuesta de cambio
archivada: referencia la spec bloqueada id+digest, la nueva spec
id+digest, el nuevo diseño id, las refs de aprobaciones frescas, el delta
validado y los resultados/refs de evidencia de re-verificación por tarea.
Consérvalo en la misma ruta de planes/decisiones configurada (Paso 1); el
artefacto antiguo permanece intacto como historial. Un delta con evidencia
aún pendiente queda abierto y se reporta pendiente — nunca archivado como
cerrado.

## Contrato de salida

```markdown
# Amend: spec <id> (<old digest prefix>)
## Reason
## Delta (validated against locked spec <id>)
| Class | Requirement | Scenario | Was | Now |
Unchanged, accounted: <requirement/scenario ids>
## Sections changed
| Section | Was | Now |
## Tasks affected
| Task | State | Scenarios affected | Re-verification required |
## New lock
- New spec: <id> (supersedes <id>) · New design: <id>
- Approvals: spec/design/task|plan digests approved <refs>
## Archived change
- Analysis record: <path> · locked <id>@<digest prefix> -> new <id>@<digest prefix> · design <id> · approvals <refs> · evidence <refs>
```

## Señales de alarma

- Editar in situ el fichero del artefacto bloqueado o su cuerpo renderizado.
- Reutilizar la aprobación pre-enmienda, o describir bytes nuevos como
  "aprobados".
- Enmendar criterios de aceptación sin listar las tareas/escenarios afectados.
- Re-vincular tareas editando a mano ficheros del almacén en lugar de una vía
  con puerta.
- Un delta almacenado en los datos estructurados de la spec, o mantenido como
  segunda lista de requisitos que puede divergir de `requirements[]`.
- Un id `ADDED` que la spec bloqueada ya contiene, un id `MODIFIED`/`REMOVED`
  que no contiene, un id renombrado clasificado como `MODIFIED`, o cualquier
  diferencia de requisito/escenario sin contabilizar.
- Archivar el cambio mientras la evidencia de re-verificación sigue pendiente.

## Entrega

`specify-change` produce la siguiente revisión bloqueable; `plan-work`
re-planifica las tareas afectadas desde la matriz de trazabilidad actualizada;
`implement-task` solo reanuda tareas cuya disposición del Paso 3 está
registrada.
