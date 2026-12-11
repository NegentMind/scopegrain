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
| `tasksAffected` | cada tarea vinculada a la spec (vía `specId` o los `scenarioRefs` miembros del plan) con su estado actual; para cada una, cuáles de sus escenarios asignados cambian de significado |
| `reverificationRequired` | los escenarios/comprobaciones exactos que deben re-ejecutarse, y qué tareas deben re-entrar en ACT (anulando evidencia previa) o re-recoger evidencia de resultado antes de ACCEPT |
| `approvalsRequired` | nueva aprobación de spec, nueva aprobación de diseño vinculada al nuevo digest de spec y la aprobación de tarea/plan — todas frescas, sobre digests actuales |

Las filas vacías de `sectionsChanged` son `unchanged`, declarado explícitamente
— una sección omitida se lee como "no evaluado", no como "sin impacto".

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
4. Recoge aprobaciones frescas sobre los digests nuevos de spec, diseño y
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

## Contrato de salida

```markdown
# Amend: spec <id> (<old digest prefix>)
## Reason
## Sections changed
| Section | Was | Now |
## Tasks affected
| Task | State | Scenarios affected | Re-verification required |
## New lock
- New spec: <id> (supersedes <id>) · New design: <id>
- Approvals: spec/design/task|plan digests approved <refs>
```

## Señales de alarma

- Editar in situ el fichero del artefacto bloqueado o su cuerpo renderizado.
- Reutilizar la aprobación pre-enmienda, o describir bytes nuevos como
  "aprobados".
- Enmendar criterios de aceptación sin listar las tareas/escenarios afectados.
- Re-vincular tareas editando a mano ficheros del almacén en lugar de una vía
  con puerta.

## Entrega

`specify-change` produce la siguiente revisión bloqueable; `plan-work`
re-planifica las tareas afectadas desde la matriz de trazabilidad actualizada;
`implement-task` solo reanuda tareas cuya disposición del Paso 3 está
registrada.
