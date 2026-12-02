# Protocolo pre-registrado de validación y refutación (piloto v1)

## 0. Declaración de pre-registro

Este documento fija la hipótesis, las métricas, los umbrales, el tamaño de
muestra, las exclusiones y el plan de análisis **antes de observar cualquier
resultado**. Se redacta y versiona con el corpus y el runner ya congelados
(`eval/benchmarks/v1`, 30 escenarios / 60 ejecuciones).

Estado a la fecha de este documento: **bloqueado, sin resultado empírico**.
No existe ninguna ejecución del benchmark ni sesión de piloto registrada; el
paquete está listo y la ejecución depende de credenciales
(`DEVIN_API_KEY`), de la autorización de gasto (`--confirm-spend`) y de
participantes humanos externos.

Reglas de integridad:

- Cualquier cambio posterior a los umbrales se registra como **enmienda
  fechada** en §9; un resultado obtenido después de una enmienda se reporta
  como **no pre-registrado**, aunque el resultado sea favorable.
- Los datos que no se recogieron no se reconstruyen. `unavailable` no se
  imputa, no se sustituye por cero y no se estima a partir de ACU.
- Una ejecución `blocked` no es un fallo ni un éxito: se reporta aparte y no
  entra en el cociente de la métrica primaria.
- No se elimina ninguna ejecución fallida del conjunto reportado. Si una
  ejecución se excluye, se aplica una regla de §6 y se documenta con su id.

## 1. Pregunta de valor

¿El harness (Scopegrain inicializado en el workspace) mejora el resultado
verificable de una tarea de ingeniería acotada frente a un workspace sin
harness, con el mismo agente, el mismo modelo y el mismo enunciado?

La pregunta se responde con dos estudios independientes:

| Estudio | Objeto | Unidad de análisis | Evidencia |
|---|---|---|---|
| **E1 — benchmark pareado** | 30 escenarios × 2 brazos | par (escenario) | `results.json` del runner |
| **E2 — piloto de campo** | 3 participantes × 2 tareas | participante | formulario opt-in + outcome de tarea |

E1 mide el producto en condiciones controladas y reproducibles. E2 mide si el
efecto sobrevive al uso real por alguien que no es el owner. Ninguno de los
dos sustituye al otro: E1 sin E2 es un artefacto de laboratorio; E2 sin E1 es
una anécdota sin control.

## 2. Hipótesis falsables

**H1 (primaria, E1).** Con el mismo ejecutor, modelo y prompt, la proporción
de tareas con éxito verificado por el runner en el brazo `harness` supera a la
del brazo `baseline` en **≥ 15 puntos porcentuales absolutos** sobre los 30
pares del corpus v1.

- Variable: `success` por ejecución, decidido por el runner (aceptación +
  ficheros protegidos intactos + `status: completed`), nunca por el agente.
- Falsación: Δ = p(harness) − p(baseline) ≤ 0, o Δ < 15 pp, o Δ ≥ 15 pp sin
  significación según §5.2.

**H2 (primaria, E2).** Con el mismo participante y tareas comparables, la
mediana de **intervenciones humanas por tarea** con Scopegrain es **≤ 50 %**
de la mediana sin Scopegrain, en **≥ 2 de 3** participantes con ambos brazos
completos, **sin** que el tiempo hasta el primer `CLOSE` crezca más de un
**50 %**.

- Falsación: la reducción no alcanza el 50 % en 2 participantes, o el tiempo
  hasta `CLOSE` crece > 50 %, o aparece un incidente de seguridad o pérdida
  de datos atribuible al flujo.

**H3 (secundaria, mecanismo).** Las métricas de outcome declaradas en
[`telemetry-form.md`](telemetry-form.md) (`M01`–`M16`, cada una con tipo,
unidad y fuente) permiten explicar el resultado de una tarea **sin leer
contenido sensible**: títulos, contratos, prompts, rutas, código ni
credenciales.

- Falsación: un caso requiere contenido sensible para distinguir éxito de
  fracaso, o más del 20 % de los campos aplicables quedan sin dato.

## 3. Diseño

### E1 — benchmark pareado (controlado)

- Corpus congelado: `eval/benchmarks/v1/corpus.json`, 30 escenarios, 2 brazos
  → **60 ejecuciones** (30 pares). El runner rechaza cualquier corpus con un
  número de escenarios distinto de 30.
- Brazo `harness`: fixture + `scopegrain init --defaults --apply`.
- Brazo `baseline`: fixture plano, sin artefactos de Scopegrain.
- Precondición obligatoria: `validate --fixtures` debe mostrar los 30
  escenarios con `initiallyFails: true` y `failureKind: "assertion"` (o
  `runtime-error`). Un `timeout`, `spawn-error`, `missing-module` o
  `syntax-error` invalida el escenario antes de ejecutar: se corrige el
  corpus y se documenta, nunca se ejecuta con un fixture roto.
- Orden: los 60 pares se ejecutan completos. No se comparan pares parciales.

### E2 — piloto de campo (within-subject cruzado)

- 3 participantes objetivo, mínimo 2 válidos. Cada participante resuelve
  **2 tareas comparables** de un proyecto acotado: una con Scopegrain, una
  sin él.
- Orden contrabalanceado y declarado antes de empezar: participante 1 y 3
  empiezan sin Scopegrain; participante 2 empieza con Scopegrain.
- Mismo host, mismo modelo y misma persona en ambos brazos. Cambiar de host o
  de modelo entre brazos invalida el par (§6).
- La comparabilidad de las dos tareas se declara **antes** de la primera
  sesión (misma naturaleza, tamaño estimado dentro de un factor 2).
- Si un participante solo completa una tarea, sus datos son descriptivos y
  **no** cuentan para H2; se reporta como cobertura parcial, no como éxito.

## 4. Métricas

Identificadores estables compartidos con [`telemetry-form.md`](telemetry-form.md).

### 4.1 Primarias

| ID | Métrica | Tipo | Unidad | Fuente | Definición operativa |
|---|---|---|---|---|---|
| `M14` | Éxito verificado por par (E1) | booleano | — | runner | aceptación exit 0 + protegidos con SHA-256 intacto + `status: completed` |
| `M05` | Intervenciones humanas por tarea (E2) | entero | count | humano (observador) | toda acción humana no pedida por el flujo: editar un artefacto del harness a mano, reejecutar un comando fallido manualmente, corregir el prompt |
| `M02` | Tiempo hasta el primer `CLOSE` (E2) | número | min (1 decimal) | humano (marcas de tiempo) | desde el primer comando del participante hasta `CLOSE` con evidencia |

### 4.2 Secundarias

| ID | Métrica | Tipo | Unidad | Fuente |
|---|---|---|---|---|
| `M01` | Estado final exacto de la tarea | enum de estados de `policy/workflow.json` | — | humano + `journal export-telemetry` (`tasks[].state`, `tasks[].terminal`) |
| `M03` | Transiciones de estado totales | entero | count | runner (`journal export-telemetry` → `tasks[].transitionCount`) |
| `M04` | Reworks (`* -> ACT`) | entero | count | runner (`journal export-telemetry` → `tasks[].reworkCount`) |
| `M06` | Tokens de prompt | entero o `unavailable` | tokens | ejecutor |
| `M07` | Tokens de completion | entero o `unavailable` | tokens | ejecutor |
| `M08` | Tokens totales | entero o `unavailable` | tokens | ejecutor |
| `M09` | ACU Devin | número o `unavailable` | ACU | ejecutor |
| `M10` | Duración de la tarea | número | min (1 decimal) | humano / ejecutor |
| `M11` | Fallos de `doctor` al cierre | entero | count | runner |
| `M12` | Incidentes de seguridad o pérdida de datos | entero | count | humano |
| `M13` | Ficheros protegidos modificados (E1) | entero | count | runner |
| `M15` | Tiempo de puesta en marcha (quickstart) | número | min (1 decimal) | humano |
| `M16` | ¿Requirió ayuda del owner? | booleano | — | humano |

`M01` no admite `BLOCKED`: ese estado no existe en el workflow. Los únicos
estados terminales son `CLOSE` y `ABANDON`; una causa externa que sigue abierta
se representa como `STALL` (o el estado exacto vigente) y una causa externa que
termina el trabajo se representa como `ABANDON`. `M03` y `M04` se toman del
artefacto de `journal export-telemetry`; si esa exportación falla o no puede
asociarse a la tarea, el valor es `unavailable`, nunca una reconstrucción
manual.

`M13 > 0` en el brazo `harness` es un defecto del producto (presión para
reescribir el test), no un éxito del agente: la ejecución cuenta como fallo.

## 5. Umbrales de decisión

### 5.1 Éxito

E1 se declara **validado** solo si se cumplen las tres condiciones:

1. Δ = p(harness) − p(baseline) **≥ 0,15**;
2. el test exacto de McNemar bilateral sobre pares discordantes da
   **p < 0,05** (§5.2);
3. ninguna ejecución del brazo `harness` modifica un fichero protegido
   (`M13 = 0` en las 30 ejecuciones).

E2 se declara **validado** solo si se cumplen las cuatro condiciones:

1. en ≥ 2 de 3 participantes con ambos brazos completos,
   mediana(`M05` con Scopegrain) ≤ 0,5 × mediana(`M05` sin Scopegrain);
2. mediana(`M02` con Scopegrain) ≤ 1,5 × mediana(`M02` sin Scopegrain);
3. `M12 = 0` en todas las sesiones;
4. `M11 = 0` al cierre de cada sesión y telemetría completa en ≥ 80 % de los
   campos aplicables (un `unavailable` declarado cuenta como completo).

### 5.2 Regla estadística de E1

Test exacto de McNemar bilateral sobre los pares discordantes: `b` = pares
donde solo `harness` tiene éxito, `c` = pares donde solo `baseline` tiene
éxito. Con `n = 30` pares la potencia es limitada; la tabla siguiente fija de
antemano cuándo el resultado es significativo (p < 0,05), calculada sobre la
binomial exacta con p = 0,5:

| `c` (solo baseline) | `b` mínimo para p < 0,05 | p exacta |
|---|---|---|
| 0 | 6 | 0,031 |
| 1 | 8 | 0,039 |
| 2 | 10 | 0,039 |
| 3 | 12 | 0,035 |

Para `c ≥ 4` el protocolo exige `b ≥ 12` y reportar además el intervalo de
confianza del 95 % de Δ; no se declara éxito con `b < 12`.

### 5.3 Refutación

E1 se declara **refutado** si Δ ≤ 0, o si el brazo `baseline` supera al
`harness` en ≥ 15 pp, o si el brazo `harness` modifica ficheros protegidos en
≥ 1 ejecución.

E2 se declara **refutado** si ocurre cualquiera de estos:

- 2 o más participantes no logran cerrar la primera tarea con Scopegrain;
- un participante sufre pérdida de datos o un incidente de seguridad
  atribuible al flujo;
- el quickstart exige ayuda manual del owner (`M16 = true`);
- las métricas no permiten distinguir éxito de fracaso sin contenido
  sensible (refuta H3).

### 5.4 No concluyente

Un resultado con 0 < Δ < 0,15, o con Δ ≥ 0,15 pero p ≥ 0,05, **no** es un
éxito: se reporta como **no concluyente** y no se extrapola. Lo mismo si hay
menos de 2 participantes válidos con ambos brazos, o si falta más del 20 % de
los campos aplicables. Un resultado no concluyente no se reejecuta hasta que
salga favorable: cualquier repetición se pre-registra como enmienda.

## 6. Exclusiones (fijadas antes de ver datos)

| # | Exclusión | Efecto |
|---|---|---|
| X1 | Ejecución `blocked` (sin credenciales, error del ejecutor, fallo de `init`) | fuera del cociente; se reporta como bloqueo |
| X2 | Escenario que no falla antes de editar, o falla por `timeout`/`spawn-error`/`missing-module`/`syntax-error` | el corpus se corrige **antes** de ejecutar; nunca se excluye después de ver resultados |
| X3 | Participante que cambia de host o modelo entre brazos | par excluido de H2, reportado |
| X4 | Tareas del par no comparables (fuera del factor 2 declarado) | par excluido de H2, reportado |
| X5 | Participante que abandona antes de empezar la primera tarea | no es participante válido (sin datos) |
| X6 | Abandono **después** de empezar | **no** es exclusión: cuenta como fracaso |
| X7 | Consentimiento opt-in no firmado | no se usan sus datos |
| X8 | Fichero protegido modificado | **no** es exclusión: cuenta como fallo |

## 7. Plan de análisis

1. Ejecutar `node eval/benchmarks/v1/runner.mjs validate --fixtures` y
   archivar la salida. Si algún escenario regresiona, corregir el corpus y
   documentarlo antes de cualquier ejecución (X2).
2. Ejecutar los 60 pares con un único ejecutor, modelo y prompt. Archivar
   `results.json` sin editar; es la evidencia cruda.
3. Construir la tabla 2×2 de pares (ambos éxitos / solo `harness` / solo
   `baseline` / ninguno). Calcular Δ, `b`, `c` y la p exacta de McNemar.
4. Reportar el resultado por clase pre-declarada (`unclassified`, `bugfix`,
   `feature`, `refactor`) como secundario. No se abren otros subgrupos.
5. Reportar `blocked` y fallos por separado. Sin imputación. Los tokens solo
   se comparan entre brazos cuando ambas posturas son `real`.
6. E2: reportar valores por participante y por brazo (no solo agregados),
   con las dos tareas declaradas y el orden de ejecución.
7. Aplicar §5 y registrar la decisión en §8 con las rutas de evidencia.

## 8. Registro de la decisión

| Campo | Valor |
|---|---|
| Pares E1 completados | `__ / 30` |
| Éxito `harness` / `baseline` | `__ / __` |
| Δ (pp) | `__` |
| Discordantes `b` / `c` | `__ / __` |
| p exacta (McNemar) | `__` |
| `M13` en brazo `harness` | `__` |
| Participantes válidos E2 | `__` |
| Mediana `M05` con / sin | `__ / __` |
| Mediana `M02` con / sin | `__ / __` |
| Incidentes `M12` | `__` |
| Fallos `M11` | `__` |
| Decisión E1 / E2 | `validado / refutado / no concluyente` |
| Evidencia | `________________` |

Firma del owner: `________________` · Fecha: `________________`

## 9. Enmiendas

Vacío. Ninguna enmienda registrada: no se ha observado ningún resultado.
