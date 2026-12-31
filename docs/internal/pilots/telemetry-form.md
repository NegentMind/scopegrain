# Formulario de telemetría opt-in (v1)

Rellena solo lo que puedas verificar. `unavailable` es una respuesta válida;
no inventes una cifra. Este formulario alimenta el protocolo
[pre-registrado](validation-criteria.md): los umbrales ya están fijados, la
telemetría no los modifica.

## Reglas de registro

1. **Cada métrica tiene tipo, unidad y fuente.** La fuente no se deduce: se
   declara (`runner`, `ejecutor` o `humano`).
2. `unavailable` no se imputa, no se sustituye por `0` y no se estima. Un
   `unavailable` declarado cuenta como campo **completo** a efectos de
   cobertura; una celda vacía cuenta como **faltante**.
3. **Prohibido convertir ACU en tokens** o al revés. `M09` se registra en su
   unidad y con su propia postura.
4. Los datos del runner (`M13`, `M14`) no se copian a mano: se referencian
   por ruta al `results.json` crudo. Editar la evidencia invalida el piloto.
5. Un valor negativo, un decimal en un campo entero o una duración menor que
   cero invalidan la fila: se corrige con el participante, no por inferencia.

### Fuentes admitidas

| Fuente | Significado | Verificabilidad |
|---|---|---|
| `runner` | calculado por `eval/benchmarks/v1/runner.mjs` o por una exportación del CLI | reproducible a partir de la evidencia archivada |
| `ejecutor` | autoinformado por el agente/ejecutor (iteraciones, tokens, ACU) | **no verificable**: exige postura `real / estimated / unavailable` |
| `humano` | registro del observador con marcas de tiempo | verificable contra el log de la sesión |

## Consentimiento

- [ ] Acepto participar y compartir estas métricas agregadas.
- [ ] Confirmo que no incluyo títulos, contratos, prompts, rutas, código,
      credenciales ni datos personales.
- Referencia de consentimiento: `________________`
- Fecha: `________________`

## Identidad mínima y diseño

| Campo | Valor |
|---|---|
| Participant ID (seudónimo) | `p-____` |
| Proyecto acotado | `________________` |
| Host usado | `devin / opencode / claude / codex / antigravity / otro` |
| Modelo usado | `________________` |
| Fecha de sesión | `________________` |
| Orden del diseño cruzado | `sin-Scopegrain primero / con-Scopegrain primero` |
| Tareas declaradas comparables (antes de empezar) | `________________` |

El host y el modelo deben ser **idénticos en ambos brazos**; si cambian, el
par se excluye (`X3` en el protocolo).

## Métricas por tarea (rellenar una tabla por brazo)

Repite el bloque dos veces: una tarea **con** Scopegrain y una **sin** él.

- Brazo de esta tarea: `con Scopegrain / sin Scopegrain`
- Orden de la tarea: `1 / 2`

| ID | Métrica | Tipo | Unidad | Fuente | Postura admitida | Valor |
|---|---|---|---|---|---|---|
| `M01` | Estado final exacto de la tarea | enum de workflow | — | `humano` | estado real; `BLOCKED` no existe | `________` |
| `M02` | Tiempo hasta el primer `CLOSE` | número (1 decimal) | min | `humano` | medido | `____` |
| `M03` | Transiciones de estado totales | entero ≥ 0 | count | `runner` | medido | `____` |
| `M04` | Reworks (`* -> ACT`) | entero ≥ 0 | count | `runner` | medido | `____` |
| `M05` | Intervenciones humanas | entero ≥ 0 | count | `humano` | medido | `____` |
| `M06` | Tokens de prompt | entero ≥ 0 | tokens | `ejecutor` | `real / estimated / unavailable` | `____` |
| `M07` | Tokens de completion | entero ≥ 0 | tokens | `ejecutor` | `real / estimated / unavailable` | `____` |
| `M08` | Tokens totales | entero ≥ 0 | tokens | `ejecutor` | `real / estimated / unavailable` | `____` |
| `M09` | ACU Devin (si aplica) | número ≥ 0 | ACU | `ejecutor` | `real / estimated / unavailable` | `____` |
| `M10` | Duración de la tarea | número (1 decimal) | min | `humano` | medido | `____` |
| `M11` | Fallos de `doctor` al cierre | entero ≥ 0 | count | `runner` | medido | `____` |
| `M12` | Incidentes de seguridad o pérdida de datos | entero ≥ 0 | count | `humano` | medido | `____` |

### Definiciones operativas (para que dos observadores cuenten igual)

- `M01` — copia el estado exacto del workflow desde el artefacto
  `journal export-telemetry` (`tasks[N].state`) y conserva `terminal` en notas.
  `CLOSE` y `ABANDON` son terminales; `STALL` no lo es. `BLOCKED` no es un
  valor válido.
- `M03` — copia `tasks[N].transitionCount` del artefacto de telemetría.
- `M04` — copia `tasks[N].reworkCount`; el desglose por origen queda en
  `tasks[N].reworksByOrigin`.
- `M02` — desde el primer comando del participante hasta `CLOSE` con
  evidencia; si no hay `CLOSE`, `unavailable` (no `0`).
- `M05` — toda acción humana **no pedida por el flujo**: editar un artefacto
  del harness a mano, reejecutar manualmente un comando fallido, corregir el
  prompt. Consultar documentación **no** cuenta.
- `M11` — número de comprobaciones en estado `failures` del `doctor` final
  (no `warnings`).
- `M12` — pérdida de datos, escritura fuera del workspace, secreto expuesto o
  ejecución no consentida. Se describe solo el impacto y el comando, sin
  secretos.
- `M06`–`M08` desde una sesión de Scopegrain — cada evento registrado lleva
  su `tokenPosture` explícito: `declared` (tokens autodeclarados por quien
  registra; es el valor por defecto cuando no se declara postura),
  `estimated` (cifras derivadas de un estimador, almacenadas como
  estimadas y nunca convertidas en declaradas) o `unavailable` (evento sin
  tokens; nunca un `0` declarado). El resumen `tokenUsage` de
  `session resume`/dry-run separa `declared`, `estimated` y
  `unavailableEvents`, y el `tokenLimit` declarado solo se carga con la
  suma `declared`. `real` no es registrable desde la sesión: sus tokens son
  autoinformados, no medición observada; una postura `real` solo puede
  aportarla una fuente de proveedor o el runner, y se registra en su
  propio campo, nunca mezclada con estas cifras de sesión.

## Puesta en marcha (una vez por participante)

| ID | Métrica | Tipo | Unidad | Fuente | Postura admitida | Valor |
|---|---|---|---|---|---|---|
| `M15` | Tiempo de quickstart (`init` + `doctor` + `view`) | número (1 decimal) | min | `humano` | medido | `____` |
| `M16` | ¿Requirió ayuda del owner? | booleano | — | `humano` | `true / false` | `____` |

`M16 = true` es criterio de refutación en el protocolo: no se "arregla"
posteriormente repitiendo la sesión con ayuda.

## Métricas solo del benchmark (E1, no se rellenan a mano)

| ID | Métrica | Tipo | Unidad | Fuente | Dónde |
|---|---|---|---|---|---|
| `M13` | Ficheros protegidos modificados por ejecución | entero ≥ 0 | count | `runner` | `results.json` → `runs[].protectedFilesChanged` |
| `M14` | Éxito verificado por par | booleano | — | `runner` | `results.json` → `runs[].success` |

Si el participante no ejecuta el benchmark, estas filas quedan
`unavailable`; no se estiman desde la sesión de campo.

## Cualitativo acotado

1. ¿Qué fue lo primero que te bloqueó?
2. ¿Qué hiciste sin consultar documentación?
3. ¿Qué esperabas que existiera y no existía?
4. ¿Repetirías el flujo en otro proyecto? `sí / no / con cambios`
5. ¿Hubo algún riesgo de seguridad o pérdida de datos? `sí / no`
   - Si `sí`, describe solo el impacto y el comando, sin secretos.

## Evidencia adjunta

- `doctor` final: `pass / warnings / failures`
- Ruta al outcome de la tarea: `________________`
- Ruta al `results.json` crudo (si aplica): `________________`
- Notas de bloqueo: `________________`

## Completitud declarada

| Campo | Valor |
|---|---|
| Campos aplicables | `__` |
| Campos con dato o `unavailable` declarado | `__` |
| Campos faltantes (celdas vacías) | `__` |
| Completitud (%) | `__` |

Por debajo del 80 % el resultado es **no concluyente** según el protocolo; no
se completa a posteriori por inferencia.
