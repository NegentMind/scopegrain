---
name: rollback-release
description: Ejecuta un rollback post-release aprobado con evidencia y comunicación.
---
# Ejecutar el rollback de una release

Contraparte de ejecución de `plan-recovery` para una release fallida o
parcialmente aplicada. Carga `shipping-and-launch` y
`debugging-and-error-recovery` con `references/ship-runbook`; actúa como
`release-engineer`. Una superficie de efectos amplia o incierta puede
delegarse en solo lectura a `resilience-tester` por el comando orquestador
o el contexto del usuario — las personas nunca invocan personas. Reglas
rectoras: `rules/release-ci`, `rules/durability`, `rules/human-decisions`,
`rules/evidence`.

Este comando actúa solo dentro del sobre exacto de autoridad aprobado por
el propietario. Invocarlo no es autorización. Si no existe un plan aprobado
ejecutable, detente y entrega a `plan-recovery`. Un GO de ship, un plan de
rollback o un commit local nunca autorizan push, despliegue, publicación,
migración, notificación, borrado, retirada de publicación ni cirugía de
historial. Usa `prompts/decision-request` para cada clase de acción y
renueva el consentimiento cuando cambien las entradas o efectos revisados.

## Entradas requeridas

- El informe ship y el estado last-ship producidos por `assess-release`
  (fallback: historial git más recibos de release, marcado explícitamente
  como evidencia más débil).
- El plan de rollback ejecutable: el plan exacto registrado para ese ship,
  o un informe de `plan-recovery` aprobado para ejecución. El plan
  específico del ship prevalece sobre el procedimiento genérico de este
  comando.
- El desencadenante del incidente, el estado seguro deseado, la
  revisión/artefacto objetivo y el sobre de acciones aprobado por el
  propietario con las acciones excluidas nombradas.
- Acceso a evidencia actual: señales de monitorización/salud, estado del
  despliegue o registro, estado de migraciones y recibos de backup/rollback.
  El acceso ausente es una laguna de evidencia, no una comprobación exitosa.

## Paso 1 — Congelar la evidencia del estado previo

Antes de la primera mutación, captura el estado inicial observado sin
exponer valores secretos:

- Estado fuente: rama, HEAD, estado del working tree, tags relevantes y los
  SHA enviado/anterior.
- Estado de runtime: artefacto/versión desplegada, estado de feature flags o
  rollout, claves de configuración (solo nombres y no vacuidad), versión de
  migración y señales de salud/error/latencia.
- Estado externo: visibilidad de versión en registro/paquete, recibos de
  despliegue, cachés o integraciones afectadas, backups disponibles y su
  alcance.
- Incertidumbre: efectos completados, pendientes y desconocidos. Nunca
  infieras estado externo del progreso local ni de una reversión fuente
  exitosa.

Persiste la evidencia en bruto o las rutas de artefactos en el informe de
ejecución del rollback. Cuando la ejecución sea manual del propietario,
entrega los comandos exactos y registra la salida devuelta; un comando
propuesto no es evidencia.

## Paso 2 — Confirmar la estrategia de reversión

Selecciona o confirma la estrategia menos invasiva que coincida con los
efectos registrados. Esta selección es un punto de decisión cuando el plan
aprobado no la fijó ya.

| Estrategia | Usar cuando | Límite / condición de aborto |
|---|---|---|
| Desactivar flag o revertir rollout/config | La release está controlada por una flag, porcentaje o configuración reversible | La incompatibilidad de código/esquema sigue activa tras el cambio de flag |
| Redesplegar el artefacto anterior conocido bueno | Existe un artefacto previo y el mecanismo de despliegue es reversible | Los datos del registro, datos migrados o integraciones externas permanecen cambiados |
| Reversión fuente + rebuild/redeploy | Los consumidores reciben artefactos construidos desde fuente y el objetivo es ancestro de HEAD | Artefactos inmutables ya publicados, datos o notificaciones no se deshacen |
| Migración inversa o restauración de backup | Existe una ruta inversa probada o backup y su frontera de pérdida de datos es explícita | Recuperación de datos destructiva, parcial o no probada — detente para decisión explícita del propietario |
| Corrección de registro / republicación de patch | El artefacto publicado no puede retirarse o debe ser sustituido | No revierte por sí sola despliegues en ejecución ni datos mutados |

Prefiere `git revert` sobre cirugía de historial en ramas compartidas. Un
arreglo roll-forward no es un rollback: etiquétalo como tal y envíalo por
una ruta separada de evaluación de release y autorización.

## Paso 3 — Ejecutar la secuencia aprobada

1. Confirma precondiciones: working tree limpio o explícitamente preservado,
   backups para todo lo que se sobrescriba, identidad de revisión/artefacto
   objetivo y cada clase de permiso aprobada. Conflictos, migraciones
   destructivas o propiedad incierta abortan el paso afectado.
2. Ejecuta solo los pasos aprobados, en el orden seguro registrado. Contén
   primero (flag/rollout/runtime), después sigue el orden de dependencias:
   restauración de runtime antes de limpieza fuente, reversión fuente antes
   de cualquier republicación de patch, y recuperación de datos solo tras
   verificar su backup o ruta inversa — el plan específico del ship tiene
   precedencia.
3. Después de cada paso registra: id de paso, acción exacta, objetivo,
   referencia de aprobación, herramienta/comando y directorio de trabajo,
   salida/resultado, artefacto de evidencia y verificación todavía pendiente.
4. Detente en el primer paso fallido, conflictivo o inesperadamente
   divergente. Reporta hecho/pendiente/desconocido y preserva el estado
   parcial; nunca improvises más allá del fallo ni reintentes operaciones
   destructivas porque sean convenientes.
5. Trata commit, push, despliegue, publicación, migración, notificación,
   borrado, retirada de publicación y cirugía de historial como puertas
   distintas. Pasar o aprobar una nunca implica la siguiente.

## Paso 4 — Verificar la restauración

- Ejecuta los comandos de verificación registrados del proyecto donde estén
  autorizados; cuando la ejecución esté reservada al propietario, entrega
  comandos exactos y espera la salida completa.
- Verifica ambos lados del rollback: la versión/flag/estado defectuoso está
  ausente o desactivado, y la versión/estado anterior conocido bueno está
  presente y sirviendo.
- Vuelve a ejecutar las comprobaciones post-lanzamiento de
  `shipping-and-launch`: salud, tasa de errores, latencia, flujo crítico y
  logs. Compáralas con los desencadenantes del rollback y el baseline,
  dentro de la ventana de observación declarada por el plan.
- Reconcilia explícitamente efectos externos: recibo de despliegue,
  visibilidad en registro, versión de migración, estado de caché/flags y
  estado de integraciones. Marca observaciones no disponibles como
  `not-run` o `unknown`.
- Si la verificación falla, detente. Un segundo rollback, reparación de
  datos o roll-forward es una nueva decisión del propietario, no una
  continuación automática.

## Paso 5 — Comunicar

Prepara la comunicación como hechos respaldados por evidencia: impacto,
estado actual, mitigación completada, riesgo restante y hora de la próxima
actualización. No especules ni expongas secretos, datos personales o
detalles internos de implementación.

- Stakeholders internos: notifica al inicio del rollback, contención,
  verificación y resolución/aborto cuando esos canales estén aprobados.
- Comunicación orientada a usuarios: un efecto externo separado que requiere
  aprobación explícita de audiencia, canal y texto exacto.
- Si el envío no está autorizado, incluye los borradores en el informe y
  márcalos `not sent`; nunca trates un mensaje redactado como enviado.

## Paso 6 — Cerrar el registro de ejecución

Escribe el informe de ejecución como
`<reports path>/rollback-execution-<YYYYMMDD>-<HHMMSS>.md` más una fila en
el índice. Usa esta estructura:

```markdown
# Rollback execution — <release/revision> — <date>
## Verdict: RESTORED | PARTIAL | BLOCKED | FAILED | UNVERIFIED
## Trigger and pre-state evidence
## Authority envelope (approved actions / excluded actions)
## Strategy selected and rejected alternatives
## Step log: id · action · approval · result · evidence · pending verification
## External effects reconciled
## Verification: command/result/artifact/not-run
## Communications: sent/draft/not sent
## Remaining risk, lessons and follow-up findings
```

Persiste un registro last-rollback machine-readable en la ruta de estado
configurada: `{timestamp, ship_revision, strategy, verdict,
completed_actions, pending_actions, report_file}`. Registra el estado de
continuación según `prompts/session-recitation`; defectos o riesgos
recién confirmados se registran según `prompts/finding-record` en lugar de
absorberse silenciosamente.

## Autoridad y verificación

La ejecución está acotada por el plan aprobado exacto y las clases de
permiso. La inspección de solo lectura puede ocurrir antes de la aprobación;
la mutación no. Nunca hagas force-push, reescribas historial compartido,
borres datos, restaures sobre contenido existente, retires un artefacto
publicado ni notifiques a terceros sin esa acción específica y sus
consecuencias aprobadas. La evidencia cita comandos, artefactos y recibos
observados; los efectos no verificados permanecen explícitos.

## Señales de alarma

- Un plan de rollback o GO de ship tratado como autoridad de ejecución.
- Una reversión fuente tratada como prueba de que los efectos de registro,
  despliegue, datos o caché fueron revertidos.
- Mutación continuada tras un paso fallido/conflictivo.
- `reset --hard`, borrado, retirada de publicación, restauración de datos o
  cirugía de historial usados para hacer pasar un paso sin aprobación exacta.
- Verificación afirmada desde intención, un pase pre-release obsoleto o solo
  estado local.
- Comunicación enviada porque existe un borrador, o secretos/datos
  personales copiados en evidencia.

## Entrega

- `RESTORED`: cierra con `report-status`; los defectos de seguimiento pasan
  por `implement-task` tras triage.
- `PARTIAL`, `BLOCKED`, `FAILED` o `UNVERIFIED`: preserva evidencia, devuelve
  la decisión al propietario y usa `plan-recovery` para un plan revisado.
- Cualquier re-release o roll-forward requiere un ciclo nuevo de
  `assess-release`.
