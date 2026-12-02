# Registro de participante — plantilla v1

Copia este archivo una vez por proyecto piloto y rellénalo de forma continua.
Usa etiquetas locales (`T01`, `T02`) en lugar de títulos reales. No pegues
código, prompts, rutas, secretos, nombres de clientes ni contenido de archivos.
Este registro complementa [`telemetry-form.md`](telemetry-form.md); no sustituye
sus definiciones ni sus posturas `real / estimated / unavailable`.

## 0. Identidad mínima del registro

| Campo | Valor |
|---|---|
| Participant ID | `p-____` |
| Tipo de proyecto (sin nombre comercial) | `________________` |
| Host y versión si se conocen | `________________` |
| Modelo | `________________` |
| Versión de Scopegrain (`scopegrain --version`) | `________________` |
| Orden declarado del diseño cruzado | `sin-Scopegrain primero / con-Scopegrain primero` |
| Inicio / fin del período de participación | `____ / ____` |
| Proyecto con trabajo para | `≥ 2 semanas / ≥ 10 tareas` |

## 1. Sesiones de trabajo

Duplica filas según necesidad. Una sesión puede cubrir varias tareas.

| Fecha | Brazo | Inicio | Fin | Tareas locales | Observador | ¿Mismo host/modelo? | Notas |
|---|---|---|---|---|---|---|---|
| `____` | `con / sin / mixto` | `__:__` | `__:__` | `T__` | `____` | `sí/no` | `____` |
| `____` | `con / sin / mixto` | `__:__` | `__:__` | `T__` | `____` | `sí/no` | `____` |

## 2. Registro por tarea

Declara `T01` y `T02` como par comparable antes de empezar. Para tareas fuera
del par pre-registrado usa `longitudinal` como brazo si ya estás usando el
harness en trabajo real.

| Tarea local | Brazo | Par comparable | Inicio del primer comando | Primer `CLOSE` con evidencia | `M02` min | Duración `M10` min | Estado final `M01` | Ref. evidencia redactada |
|---|---|---|---|---|---:|---:|---|---|
| `T01` | `con / sin` | `T02` | `____` | `____` | `__` | `__` | `estado exacto del workflow` | `____` |
| `T02` | `con / sin` | `T01` | `____` | `____` | `__` | `__` | `estado exacto del workflow` | `____` |
| `T__` | `longitudinal` | `—` | `____` | `____` | `__` | `__` | `estado exacto del workflow` | `____` |

Definiciones:

- **Intentada:** el participante ejecutó el primer comando de trabajo.
- **Cerrada:** alcanzó `CLOSE` con evidencia según el flujo.
- **Abandonada:** pasó a `ABANDON` o se abandonó después de empezar; cuenta
  como fracaso según `X6`, no se borra.
- **En pausa/bloqueada por causa externa:** no es un estado terminal. Si sigue
  abierta usa `STALL` cuando corresponda o el estado exacto vigente; si la
  causa externa termina el trabajo, el outcome real es `ABANDON`. `BLOCKED`
  no existe en el workflow y no debe inventarse.
- Si no hay `CLOSE`, `M02` es `unavailable`, nunca `0`.

## 3. Intervenciones humanas (`M05`)

Cuenta solo acciones no pedidas por el flujo: editar artefactos del harness a
mano, reejecutar manualmente un comando fallido o corregir el prompt. Consultar
documentación no cuenta.

| Fecha/hora | Tarea | Acción humana | Motivo | ¿Pedida por el flujo? | ¿Cuenta en `M05`? |
|---|---|---|---|---|---|
| `____` | `T__` | `________________` | `________________` | `sí/no` | `sí/no` |
| `____` | `T__` | `________________` | `________________` | `sí/no` | `sí/no` |

Total que cuenta en `M05`, brazo con Scopegrain: `__` · brazo sin Scopegrain: `__`.

## 4. Eventos de rework

Un rework operativo es una vuelta a `ACT` desde `VERIFY`, `EVALUATE`, `REVIEW`,
`ACCEPT` o `COLLATERAL` (`* -> ACT`). Registra el evento como observación
cualitativa; el valor formal `M04` se copia del artefacto
`journal export-telemetry` (`tasks[N].reworkCount`). Si esa exportación falla,
`M04` es `unavailable`, no una suma manual.

| Fecha/hora | Tarea | Transición | Quién detectó el problema | Causa breve, sin contenido sensible |
|---|---|---|---|---|
| `____` | `T__` | `____ -> ACT` | `agente / humano / verificación` | `________________` |
| `____` | `T__` | `____ -> ACT` | `agente / humano / verificación` | `________________` |

Total observado de reworks por tarea: `T01 __`, `T02 __`, otras `__`.

## 5. Defectos escapados

Un defecto escapado es un fallo descubierto después de declarar la tarea cerrada
o aceptada: en revisión posterior, pruebas posteriores, uso real o producción.
No incluyas trazas ni código.

| ID local | Tarea | Detectado después de | Fecha | Severidad | Impacto breve | ¿Atribuible al flujo? |
|---|---|---|---|---|---|---|
| `D__` | `T__` | `CLOSE / merge / uso` | `____` | `baja/media/alta/crítica` | `________________` | `sí/no/incierto` |
| `D__` | `T__` | `CLOSE / merge / uso` | `____` | `baja/media/alta/crítica` | `________________` | `sí/no/incierto` |

## 6. Fricción, bloqueos y ayuda

| Fecha/hora | Fase | Qué ocurrió | Cómo se resolvió | ¿Requirió owner? | ¿Documentación suficiente? |
|---|---|---|---|---|---|
| `____` | `setup / PLAN / ACT / VERIFY / REVIEW / export` | `________________` | `________________` | `sí/no` | `sí/no/no aplica` |
| `____` | `setup / PLAN / ACT / VERIFY / REVIEW / export` | `________________` | `________________` | `sí/no` | `sí/no/no aplica` |

## 7. Citas textuales revisadas

Copia solo citas que puedas compartir. Elimina nombres, rutas, secretos y detalles
comerciales. Indica si la cita está parafraseada.

| Fecha | Contexto | Cita o paráfrasis | ¿Revisada por el participante? |
|---|---|---|---|
| `____` | `________________` | `“________________”` | `sí/no` |
| `____` | `________________` | `“________________”` | `sí/no` |

## 8. Resumen de cierre del proyecto

| Campo | Valor |
|---|---|
| Tareas intentadas | `__` |
| Tareas cerradas | `__` |
| Tareas abandonadas | `__` |
| Tareas en `STALL` al cierre del período | `__` |
| Reworks observados totales | `__` |
| Defectos escapados totales | `__` |
| Incidentes de seguridad o pérdida de datos (`M12`) | `__` |
| ¿Quickstart requirió ayuda del owner? (`M16`) | `true / false` |
| Tiempo de quickstart (`M15`, min) | `__` |
| Comentario final acotado | `________________` |

## 9. Revisión antes de compartir

- [ ] No hay títulos reales, rutas, prompts, código, secretos ni nombres comerciales.
- [ ] Las etiquetas `T01/T02` no permiten identificar el proyecto.
- [ ] Las celdas sin dato usan `unavailable` o una explicación, no una invención.
- [ ] Las métricas primarias `M02` y `M05` tienen marcas de tiempo u observador.
- [ ] Este registro no contiene `M14`: esa métrica pertenece al benchmark E1 y la produce su runner.
