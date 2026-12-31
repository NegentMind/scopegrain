# Plantilla obligatoria de informe de resultado — pilotos y benchmarks (696)

Plantilla única y reutilizable para publicar el resultado de un piloto o de
un benchmark de Scopegrain. Formaliza, fuera del protocolo pareado, la
presentación que aquel ya exigía en su §8: esta plantilla es la referencia
que cualquier informe publicable debe citar y rellenar, sea un piloto de
campo o un benchmark pareado por host.

## 1. Regla de publicación

**Sin plantilla no se publica un resultado.**

Un resultado solo es publicable como informe completo que usa esta
plantilla, con todos sus campos obligatorios (§3) rellenos o declarados
`unavailable` con su motivo. Una celda vacía es un faltante, no una
respuesta; `unavailable` explícito sí es una respuesta completa. Ninguna
cifra se publica sin su método, su fuente y su postura declarados, y
ninguna afirmación pública resultante se sostiene sin enlazar la evidencia
o etiquetarse como hipótesis. Las ejecuciones con el ejecutor simulado
declarado (`deterministic-simulated`) sirven para probar la tubería y
jamás son un resultado publicable (protocolo pareado §7).

Autoridad mecánica, sin duplicar esquema: para el benchmark pareado, la
forma válida del informe la fija el validador
[`eval/benchmarks/paired/validate-report.mjs`](../../../eval/benchmarks/paired/validate-report.mjs)
sobre una copia de
[`report.template.json`](../../../eval/benchmarks/paired/report.template.json)
(esquema en `results.schema.json`). Esta plantilla no redefine ese
esquema: lo referencia (§4). Solo un informe `completed` que pase ese
validador es publicable como resultado pareado; la plantilla
`not-executed` no lo es.

## 2. Cómo rellenarla

- Copia §3 en un informe nuevo antes de ejecutar, declara el método y el
  orden de brazos **antes** de ver resultados y no los cambies después.
- Cada métrica declara su fuente: `runner` (reproducible desde la
  evidencia archivada), `ejecutor` (autoinformado, nunca verificable por
  sí solo) o `humano` (observador con marcas de tiempo), en los términos
  del [formulario de telemetría](telemetry-form.md).
- Los tokens declaran su **postura** siempre: `real` solo si los aporta
  un campo de proveedor o runner; `declared`/`estimated` en sesión;
  `unavailable` = `null` con motivo, jamás `0` fingido. ACU y tokens
  nunca se convierten entre sí. Los tokens solo se comparan entre brazos
  cuando ambas posturas autorizan la comparación (protocolo pareado §5).
- El JSON crudo se archiva sin editar; editar la evidencia invalida el
  conjunto. Lo sensible se excluye declarándolo, no se redacta a mano
  sobre la evidencia (protocolo pareado §6).

## 3. Plantilla (rellenable)

### Método

- Tipo de estudio: `piloto de campo` / `benchmark pareado` / `benchmark controlado`: `__`
- Protocolo y versión (enlazar el documento, p. ej. `scopegrain-paired-benchmark` v1): `__`
- Hipótesis o pregunta que se pone a prueba: `__`
- Diseño (brazos, orden declarado antes de empezar, repeticiones por celda): `__`
- Regla de éxito decidida antes de ejecutar (quién decide y cómo): `__`

### Host y versión

- Host: `__`
- Modelo (idéntico en ambos brazos si hay pareado): `__`
- Versión de Scopegrain: `__`
- Ejecutor y su clase (`runner-executor` / `host-session` en el pareado): `__`
- Seudónimo del participante y referencia de consentimiento, o «ejecución del operador»: `__`

### Tareas

| Tarea | Escenario/corpus | Prompt literal o referencia | Aceptación |
|---|---|---|---|
| `__` | `__` | `__` | `__` |

- Precondición comprobada (la aceptación del fixture prístino falla y por qué): `__`

### Setup

- Puesta en marcha medida (`init`/`quickstart`, con reloj y fuente): `__`
- Ayuda del propietario/observador recibida (`M16` en el piloto): `__`
- Qué se instaló o inicializó por brazo, y qué no: `__`

### Contexto y tokens

- Bytes presentados al arrancar (material disponible, no leído): `__`
- Estimación de contexto y estimador declarado (p. ej. `utf8-bytes/4`, postura `estimated`): `__`
- Tokens por tipo (`prompt`/`completion`/`total`) con postura y fuente, o `unavailable` con motivo: `__`
- Otra magnitud del host en su propia unidad (p. ej. ACU solo en Devin, sin convertir): `__`
- Duración de pared por corrida, con fuente: `__`

### Fricción de revisión

- Intervenciones humanas no pedidas por el flujo (`M05`), contadas por observador: `__`
- Intentos y rework (`rework = attempts - 1`), con fuente: `__`
- Transiciones y reworks del workflow donde aplique (`M03`/`M04`, solo brazo con harness): `__`

### Evidencia de verificación

- Comando literal de aceptación por tarea/brazo, exit code y salida acotada: `__`
- Ficheros protegidos intactos o cambiados (`M13`; un cambio anula el éxito): `__`
- Fallos del `doctor` final donde aplique (`M11`): `__`
- Resultado del validador mecánico cuando exista (comando literal y salida `ok`): `__`

### Calidad de entrega

- Éxito por tarea y brazo, decidido por la regla declarada (nunca por declaración del agente): `__`
- Estado final del workflow donde aplique (`M01`): `__`
- Incidentes de seguridad (`M12`): ninguno, o descripción del impacto sin secretos: `__`
- Diferencias entre brazos: solo descriptivas, por celda, sin promedios entre hosts ni rankings: `__`

### Límites

- Qué no mide este informe (inferencia, calidad subjetiva, adopción, tareas no vistas, una sola máquina/pasada…): `__`
- Sesgos conocidos (familiaridad con las tareas, observador como instrumento, muestras pequeñas re-identificables…): `__`
- Qué haría falta para sostener una afirmación mayor (pre-registro, repeticiones, otra tarea): `__`

### Datos crudos y anonimización

- Ruta del informe crudo archivado sin editar: `__`
- Seudonimización aplicada y qué se excluyó declarándolo: `__`
- Consentimiento: referencia firmada, o «ejecución del operador»: `__`

## 4. Correspondencia con el benchmark pareado (688)

Para un benchmark pareado, cada bloque de §3 se rellena desde el informe
JSON y esta plantilla se publica junto a ese JSON anonimizado y a la
salida del validador, como ya exigía el
[protocolo pareado](paired-benchmark-protocol.md) §8. La autoridad de la
forma es el validador, no esta tabla:

| Bloque de esta plantilla | Campo del informe pareado | Fuente |
|---|---|---|
| Método | `protocolId`, `protocolVersion`, orden declarado en el protocolo §3 | declaración previa |
| Host y versión | `host`, `model`, `scopegrainVersion`, `executorKind` | declaración previa |
| Tareas | `pairs[].taskId`, `risk` (`simple`/`high`) | corpus congelados |
| Setup | `setup.initDurationMs`, `setup.quickstartMinutes_M15`, `setup.ownerHelp_M16` | `runner` / `humano` |
| Contexto y tokens | `context.presentedBytes`, `context.contextTokensEstimate`, `tokens.*_M06/M07/M08` con `posture`/`source`, `acu_M09`, `durationMs` | `runner` / `ejecutor` / `provider` |
| Fricción de revisión | `friction.humanInterventions_M05`, `friction.attempts`, `friction.rework`, `friction.workflowTransitions_M03`, `friction.workflowReworks_M04` | `humano` / `ejecutor` / `runner` |
| Evidencia de verificación | `verification.initiallyFails`, `verification.acceptance[]`, `verification.protectedFilesChanged_M13`, `verification.doctorFailures_M11` | `runner` |
| Calidad de entrega | `success` (`M14`), `workflowFinalState_M01`, `quality.securityIncidents_M12` | `runner` / `humano` |
| Límites y datos crudos | protocolo §6–§7; `anonymization.participantPseudonym`, `anonymization.consentReference`, `anonymization.sensitiveContentIncluded` | publicación 689 |

```bash
node eval/benchmarks/paired/validate-report.mjs <informe>
```

## 5. Correspondencia con el piloto externo

Para un piloto de campo, los datos salen del
[formulario de telemetría](telemetry-form.md) (métricas `M01`–`M16` con
tipo, unidad y fuente) y de la
[exportación de telemetría](telemetry-export.md); la decisión
(validado / refutado / no concluyente) se toma con los criterios
pre-registrados de [validación](validation-criteria.md), que esta
plantilla **no modifica**: ni umbrales, hipótesis ni plan de análisis.
El registro longitudinal del participante es
[participant-log-template.md](participant-log-template.md). Un informe
de piloto sin datos reales no se archiva como resultado: el piloto sigue
bloqueado y así se declara.

## 6. Lista de comprobación antes de publicar

- [ ] Método, host/versión y orden de brazos declarados antes de ejecutar.
- [ ] Los nueve bloques de §3 están rellenos o declarados `unavailable` con motivo; no queda ninguna celda vacía.
- [ ] Cada cifra lleva fuente y, en tokens, postura; ninguna conversión ACU↔tokens.
- [ ] La evidencia de verificación la decidió el runner/operador, no el agente; protegidos intactos comprobados.
- [ ] Si es pareado, `validate-report.mjs` salió con `ok` sobre el JSON crudo archivado sin editar.
- [ ] Anonimización y consentimiento en regla; nada sensible en el informe.
- [ ] Los límites de §3 viajan en la misma publicación que las cifras.

## 7. Informe real que usa esta plantilla

Ninguno todavía: esta plantilla entra en vigor con el primer informe
real, no lo sustituye. A la fecha de este documento no existe en el repo
ningún piloto con datos ni ninguna corrida pareada ejecutada —el
[directorio de pilotos](README.md) lo declara («sin resultado
empírico») y el único `results.json` de benchmark presente procede del
ejecutor simulado declarado, que el protocolo pareado §7 prohíbe
publicar como resultado—. Fabricar un informe de ejemplo con cifras
inventadas violaría la regla de §1, así que la primera instancia real se
rellenará con la ejecución externa 689 y se enlazará desde aquí.

| Informe real | Tipo | Ruta | Estado |
|---|---|---|---|
| — | benchmark pareado (689) | — | pendiente de ejecución externa; sin cifras publicables |
