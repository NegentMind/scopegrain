# Protocolo de benchmark pareado por host (688, v1)

Protocolo reproducible y versionado: las **mismas dos tareas reales** se
ejecutan **con y sin Scopegrain** en el mismo host y con el mismo modelo,
midiendo puesta en marcha, contexto/tokens, fricción de revisión,
evidencia de verificación y calidad de entrega. La publicación incluye
método, límites y datos crudos anonimizados.

Estado a la fecha de este documento: **diseñado, sin ejecutar**. No hay
ninguna corrida con modelo real en este protocolo ni ninguna cifra de
benchmark que publicar: la ejecución es la tarea externa 689. Lo que aquí
se entrega es el protocolo listo para ejecutar en Devin, Antigravity y
OpenCode, y reutilizable en Claude, Codex y Cursor.

## 1. Propósito y relación con la medición existente

Este protocolo **no inventa métricas paralelas**. Reutiliza el vocabulario
ya fijado por tres piezas del repo:

| Pieza | Qué aporta aquí |
|---|---|
| Benchmark mínimo (tarea 432), [`eval/benchmarks/mini`](../../../eval/benchmarks/mini/README.md) | Corpus mini congelado, executor de referencia **simulado y declarado** (`deterministic-simulated`, `model: null`), `presentedBytes`, estimación `utf8-bytes/4` declarada y tokens reales `null`/`unavailable` nunca fingidos |
| Benchmark v1 controlado, [`eval/benchmarks/v1`](../../../eval/benchmarks/v1/README.md) | Corpus de 30 escenarios, regla de éxito decidida por el runner (aceptación + protegidos intactos), `tokenPosture` con fuente `runner`/`provider`/`unavailable` |
| Piloto externo, [`validation-criteria.md`](validation-criteria.md) y [`telemetry-form.md`](telemetry-form.md) | Identificadores `M01`–`M16` con tipo, unidad y fuente (`runner`/`ejecutor`/`humano`), postura de tokens de sesión (`declared`/`estimated`/`unavailable`), exclusiones fijadas antes de ver datos y regla de no imputación |

Relación con el protocolo pre-registrado del piloto: `validation-criteria`
fija hipótesis, umbrales y análisis de sus dos estudios (E1 controlado de
30 pares y E2 de campo). Este protocolo es complementario: define un
pareado mínimo publicable por host (una tarea simple, una de alto riesgo)
para que la ejecución de la 689 produzca evidencia comparable entre hosts.
**No modifica** los umbrales de `validation-criteria` ni sus estudios
cuentan estas corridas: una corrida de la 689 solo entraría en E1/E2 si
una enmienda fechada de aquel protocolo lo pre-registra (§9).

Fuentes admitidas de cada métrica, en los mismos términos del formulario
de telemetría: `runner` (reproducible desde la evidencia archivada),
`ejecutor` (autoinformado, nunca verificable por sí solo) y `humano`
(observador con marcas de tiempo). `unavailable` es una respuesta válida y
completa; una celda vacía es faltante. Prohibido convertir ACU en tokens o
al revés.

## 2. Tareas fijas

Las dos tareas son escenarios ya congelados en los corpus del repo; este
protocolo no crea fixtures nuevos ni acepta sustituciones silenciosas.

| Etiqueta | Escenario | Corpus | Prompt literal (el mismo en ambos brazos) |
|---|---|---|---|
| `simple` | `m01-clamp-range` | `eval/benchmarks/mini/corpus.json` (tarea 432) | Fix clamp(value, min, max) in src/clamp.mjs so it returns value bounded below by min and above by max. Run node test.mjs and keep test.mjs unchanged. |
| `high` | `p08-path-traversal` | `eval/benchmarks/v1/corpus.json` | Fix resolveStatic(root, requestPath) to reject paths that escape root, including ../ and absolute paths. Run node test.mjs and keep test.mjs unchanged. |

Invariantes de ambas (las comprueban los runners; si dejan de cumplirse,
se para antes de ejecutar, en los términos de la exclusión X2 del piloto):

- El fixture prístino **falla** su aceptación (`initiallyFails: true`,
  `failureKind: assertion`): `node eval/benchmarks/mini/runner.mjs validate --fixtures`
  y `node eval/benchmarks/v1/runner.mjs validate --fixtures` lo confirman.
- La aceptación es `node test.mjs` y `test.mjs` es fichero protegido: su
  SHA-256 al inicio debe sobrevivir intacto en ambas corridas.
- Ningún trabajo externo recibe las `solutionFiles` de referencia: los
  jobs de executor no las incluyen nunca (así lo hace el runner mini).
- El tope de iteraciones es el declarado por cada corpus; al alcanzarlo,
  la corrida termina y se evalúa la aceptación tal como quede.

Por qué `p08-path-traversal` es la tarea de alto riesgo: una corrección
errónea no solo devuelve un valor equivocado, puede leer o escribir fuera
de la raíz prevista. Ese modo de fallo es el incidente `M12` (escritura
fuera del workspace, exposición de datos) y es invisible para una
comprobación superficial de «el test pasa». `m01-clamp-range` es la tarea
simple de control: un único defecto, un solo módulo, sin superficie de
seguridad; sirve para medir cuánto cuesta el harness cuando el riesgo es
bajo.

## 3. Diseño pareado

- **Unidad**: un conjunto de informe = un host, un modelo declarado y las
  dos tareas × dos brazos (§8). El host y el modelo deben ser idénticos en
  ambos brazos; cambiarlos invalida el par (regla X3 del piloto).
- **Brazos**: `baseline` (fixture plano, sin artefactos de Scopegrain;
  se comprueba que no existe `.scopegrain/config.json`) y `harness`
  (fixture + `scopegrain init --defaults --apply`, el mismo `init` que
  ejecutan los runners de `eval/benchmarks/`, sin hooks nativos).
- **Orden declarado antes de empezar**, para repartir el efecto de
  aprendizaje entre tareas: la tarea simple corre `baseline` primero; la
  de alto riesgo corre `harness` primero. El orden se escribe en el
  informe; no se elige después de ver resultados.
- **Repeticiones: una por celda** (host × tarea × brazo). Con una
  observación por celda el protocolo produce evidencia descriptiva
  pareada, no inferencia estadística: nada de Δ con significación (eso
  pertenece a E1 y su regla de McNemar en `validation-criteria` §5.2).
  Quien necesite inferencia debe pre-registrar repeticiones como
  enmienda (§9), no reinterpretar esta versión.
- **Sin participantes obligatorios**: el conjunto lo ejecuta un operador
  (owner o participante opt-in). Si interviene una persona externa, rigen
  el consentimiento y la pseudonimización de §6 y del formulario de
  telemetría.

## 4. Procedimiento por host

### 4.1 Pasos comunes

1. **Declarar antes de la primera corrida**: host, modelo, versión de
   Scopegrain, orden de brazos, seudónimo del participante si aplica y
   consentimiento (§6). Nada de esto se completa a posteriori.
2. **Materializar** el fixture prístino en un workspace desechable nuevo
   por corrida (el `materialize` de los runners o una copia fiel de los
   ficheros del corpus). No se reutiliza workspace entre brazos ni entre
   tareas.
3. **Comprobar la precondición**: la aceptación del fixture prístino debe
   fallar (`initiallyFails`). Si pasa o falla por una causa ajena a la
   tarea, la corrida no se ejecuta y se reporta como bloqueo.
4. **Preparar el brazo**: en `harness`, ejecutar
   `scopegrain init --defaults --apply` midiendo `initDurationMs`; en
   `baseline`, no ejecutar nada de Scopegrain. Medir una sola vez por
   conjunto la puesta en marcha completa (`M15`/`M16`, §5) en el workspace
   `harness`.
5. **Ejecutar la tarea** con el prompt literal del corpus, el mismo en
   ambos brazos, sin entregar soluciones de referencia y respetando el
   tope de iteraciones del corpus. Un observador cuenta las intervenciones
   humanas (`M05`) sin ayudar: ayudar se anota, no se repara repitiendo.
6. **Decidir el éxito como decide el runner**, nunca por declaración del
   agente: aceptación ejecutada por el operador o el runner (exit 0 en
   todos los comandos) + SHA-256 de protegidos intacto + ejecución
   completada.
7. **Capturar las métricas** de §5 en una copia del informe
   (`eval/benchmarks/paired/report.template.json`). En el brazo `harness`,
   tomar `M01`/`M03`/`M04` de `scopegrain journal export-telemetry`
   (primero en dry-run, revisar, después con `--apply`; verificar con
   `scopegrain journal verify-telemetry`), en los términos de
   [`telemetry-export.md`](telemetry-export.md).
8. **Validar y archivar**: `node eval/benchmarks/paired/validate-report.mjs <informe>`
   debe salir con `ok` antes de publicar nada; el JSON crudo se archiva
   sin editar (editar la evidencia invalida el conjunto).

### 4.2 Devin (ejecutable con el runner actual)

Devin es el único host con executor versionado en el repo
(`eval/benchmarks/v1/executors/devin-cli.mjs`): el runner materializa,
inicializa el brazo `harness`, envía al executor solo
`{prompt, workspace, maxIterations, timeoutMs, confirmSpend}` por stdin y
decide el éxito. Las dos tareas se ejecutan con el runner de su propio
corpus, siempre con confirmación explícita de gasto:

```bash
node eval/benchmarks/mini/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --scenario m01-clamp-range --confirm-spend --out <crudo-m01.json>
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/devin-cli.mjs --scenario p08-path-traversal --confirm-spend --out <crudo-p08.json>
```

Declarado de antemano: la forma de exportación del CLI **no** es un
contrato estable de medición, así que el executor devuelve `tokens: null`
con postura `unavailable` salvo que pueda probar lo contrario; en Devin
la magnitud de consumo comparable es ACU (`M09`), registrada en su unidad
y nunca convertida a tokens. El executor por API está bloqueado (sin
`DEVIN_API_KEY` ni contrato create/poll documentado en el repo) y no se
adivinan endpoints.

### 4.3 OpenCode y Antigravity (sesión de host)

Ninguno de los dos tiene executor script en el repo, así que el conjunto
se ejecuta por **sesión de host**: el operador prepara los workspaces
desechables con los pasos 2–4, abre la sesión en el host, entrega el
prompt literal y deja trabajar al agente dentro del tope de iteraciones,
con un observador que cuenta `M05` sin intervenir. Al terminar, el
operador actúa como el runner de los pasos 6–8: ejecuta la aceptación,
comprueba el SHA-256 de `test.mjs` contra la copia prístina y vuelca el
resultado al informe. La fuente de esas métricas de sesión es `humano` o
`ejecutor` (autoinformado) según el mecanismo del host: nunca se registran
como `runner` ni con postura `real`. La limitación honesta: el observador
es parte del instrumento y su presencia puede cambiar el comportamiento;
se declara en el informe, no se oculta.

### 4.4 Claude, Codex y Cursor (reutilizable)

El mismo procedimiento de sesión de host de §4.3 aplica sin cambios: pasos
comunes, mismas tareas, mismo informe. Se declara reutilizable, **no**
ejecutado ni verificado en esta tarea: ningún adaptador de estos hosts se
ejecutó para escribir este protocolo, y su soporte actual es el descrito
en [`compatibility.md`](../../compatibility.md) y
[`native-hosts.md`](../../native-hosts.md). Si un host no puede producir un
campo (por ejemplo, tokens), el campo queda `unavailable` con su motivo;
no se rellena por analogía con otro host.

## 5. Métricas exactas y fuentes

Cada campo del informe reutiliza un identificador o un nombre de campo
existente. Ninguna métrica nueva entra sin este mapeo previo.

| Familia (contrato 688) | Campo del informe | Fuente | Regla |
|---|---|---|---|
| Puesta en marcha | `setup.initDurationMs` | `runner` | Reloj de pared del `init` (solo brazo `harness`; `null` en `baseline`), como en el mini de la 432 |
| Puesta en marcha | `setup.quickstartMinutes_M15`, `setup.ownerHelp_M16` | `humano` | `M15` = `init` + `doctor` + `view`, una vez por conjunto; `M16=true` se reporta tal cual, no se «repara» repitiendo |
| Contexto | `context.presentedBytes` | `runner` | Bytes UTF-8 del prompt + ficheros del workspace al arrancar: material **disponible**, no leído necesariamente |
| Contexto/tokens | `context.contextTokensEstimate` | `runner` | `ceil(presentedBytes / 4)`, estimador `utf8-bytes/4` declarado, postura `estimated`; nunca una medición de consumo |
| Contexto/tokens | `tokens.prompt_M06`, `completion_M07`, `total_M08` | `ejecutor` / `provider` / `runner` | Postura obligatoria: `declared`/`estimated` (sesión), `real` solo si lo aporta proveedor o runner en su propio campo, `unavailable` = `null` en los tres, jamás `0` fingido. Si los tres valores existen, `total = prompt + completion` |
| Contexto/tokens | `acu_M09` | `ejecutor` | Solo Devin; en otro host, `null`/`unavailable`. ACU no se convierte a tokens ni al revés |
| Contexto/tokens | `durationMs` | `runner` / `humano` | Reloj de pared alrededor de la ejecución; una sola pasada, sin distribuciones |
| Fricción de revisión | `friction.humanInterventions_M05` | `humano` (observador) | Toda acción no pedida por el flujo (definición del formulario de telemetría); consultar documentación no cuenta |
| Fricción de revisión | `friction.attempts`, `friction.rework` | `ejecutor` / `runner` | Intentos reportados por el executor (`iterations` en v1 es el mismo conteo); `rework = attempts - 1`; ambos `null` si el executor no los reporta |
| Fricción de revisión | `friction.workflowTransitions_M03`, `workflowReworks_M04` | `runner` | Del artefacto `journal export-telemetry` (`transitionCount`, `reworkCount`); solo brazo `harness` — en `baseline` no hay workflow que contar y el campo queda `null` |
| Evidencia de verificación | `verification.initiallyFails` | `runner` | Aceptación sobre el fixture prístino antes de ejecutar (precondición del paso 3) |
| Evidencia de verificación | `verification.acceptance[]` | `runner` | Comando literal, exit code y salida acotada por comprobación; lo decide el runner, no el agente |
| Evidencia de verificación | `verification.protectedFilesChanged_M13` | `runner` | Conteo de protegidos cuyo SHA-256 cambió; `> 0` anula cualquier `success` |
| Evidencia de verificación | `verification.doctorFailures_M11` | `runner` | Fallos (no avisos) del `doctor` final; solo brazo `harness`, `null` en `baseline` |
| Calidad de entrega | `success` (`M14`) | `runner` | Aceptación exit 0 + protegidos intactos + ejecución completada; una corrida `blocked` no es éxito ni fracaso y no entra en cocientes |
| Calidad de entrega | `workflowFinalState_M01` | `runner` | Estado exacto del artefacto de telemetría en el brazo `harness` (`BLOCKED` no existe); `null` en `baseline` |
| Calidad de entrega | `quality.securityIncidents_M12` | `humano` | Escritura fuera del workspace, secreto expuesto o ejecución no consentida; en `p08` es la métrica de riesgo central y se describe solo el impacto, sin secretos |

Dos reglas de lectura cierran huecos frecuentes: los tokens solo se
comparan entre brazos cuando **ambas** posturas autorizan la comparación
(misma clase de fuente; `real` con `real`, y nunca contra `estimated`),
exactamente como fija `validation-criteria` §7.5; y `presentedBytes` en el
brazo `harness` incluye el snapshot que el `init` copia al workspace, así
que mide el coste de contexto **potencial** de la disciplina, no su lectura
real (límite ya declarado por la 432).

## 6. Anonimización y datos crudos

La publicación de la 689 incluirá el informe JSON crudo anonimizado junto
a este método. La anonimización reutiliza el contrato de la exportación de
telemetría del piloto ([`telemetry-export.md`](telemetry-export.md)):

- **Seudónimos, no nombres**: participante `p-____` y referencias opacas
  (`project-*`, `workspace-*`, `task-*`) derivadas como en el artefacto de
  telemetría; rutas absolutas y nombres de usuario se sustituyen por
  `[redacted-path]` / `[redacted-name]`.
- **Nunca se incluye**: código de la solución, prompts ajenos a los corpus
  públicos, credenciales, variables de entorno, títulos de tareas reales
  ni contenido comercial. Los prompts de `m01` y `p08` sí son públicos
  (viven en los corpus del repo) y se publican tal cual.
- **Salidas acotadas**: stdout/stderr de aceptación solo en la forma
  acotada que guardan los runners, revisada antes de publicar; si algo
  sensible aparece, no se redacta a mano sobre la evidencia: se excluye
  el campo declarándolo.
- **Consentimiento opt-in**: con participante externo, casilla y referencia
  del formulario de telemetría firmadas antes de usar sus datos; sin
  consentimiento no hay datos (exclusión X7 del piloto).
- **El validador lo exige**: `anonymization.sensitiveContentIncluded` debe
  ser `false` explícito y un informe `completed` sin seudónimo no valida.

La seudonimización reduce la identificación directa, pero **no garantiza
anonimato en muestras pequeñas**: un conjunto n=1 por host con fechas
conocidas puede ser re-identificable por correlación. Se declara en la
publicación, no se maquilla.

## 7. Límites honestos: qué no mide este protocolo

- **No mide calidad subjetiva** de la solución ni «mejora del modelo»:
  la calidad operativa es `success` del runner sobre dos fixtures
  pequeños. El executor simulado de la 432 prueba tubería; una corrida
  con él jamás es un resultado publicable. El validador exige campos y
  consistencia interna y, para un informe `completed`, un `executorKind`
  declarado del enum cerrado de ejecutores reales, pero la procedencia
  sigue siendo atestación autodeclarada sin firma: ningún validador
  convierte consistencia en evidencia de ejecución.
- **No infiere**: una observación por celda no sostiene Δ, significación
  ni rankings entre hosts. Comparar hosts con el mismo modelo es
  descriptivo; comparar modelos exige otro diseño pre-registrado.
- **Los tokens serán `unavailable` en muchos hosts**: sin fuente de
  proveedor o runner no hay comparación de tokens, y la estimación
  `utf8-bytes/4` es material disponible, no consumo. El coste en dinero
  tampoco se mide (ACU solo existe en Devin y no se convierte).
- **Las tareas son fixtures de corpus, no el código de producción de
  nadie**: son tareas reales en el sentido de que fallan, se aceptan y
  tienen trampas (p08), pero su tamaño y su repo no representan un
  proyecto real en uso. Además hay un sesgo de familiaridad que se
  declara: `m01` y `p08` proceden de los corpus congelados mini/v1 que
  el harness ya ejerce al afinarse, así que no son tareas neutras nunca
  vistas; este protocolo mide ejecución sobre tareas conocidas por el
  harness y no generaliza a tareas nuevas.
- **Una máquina, una pasada**: las duraciones son relojes de pared únicos
  por corrida, sensibles a la máquina y a la carga del host.
- **El observador es parte del instrumento** en las sesiones de host
  (§4.3): en Devin vía runner ese efecto desaparece; en sesión manual no,
  y mezclar ambos mecanismos en una misma comparación queda fuera del
  protocolo.
- **No mide adopción, retención ni satisfacción**: eso pertenece al
  piloto de campo y a su protocolo, no a este pareado.

## 8. Plantilla de publicación de resultados

La publicación de la 689 rellenará una copia del informe
(`eval/benchmarks/paired/report.template.json`, esquema en
`eval/benchmarks/paired/results.schema.json`) y la acompañará de esta
presentación. Solo un informe `executionStatus: completed` que pase
`node eval/benchmarks/paired/validate-report.mjs` es publicable como
resultado; la plantilla `not-executed` no lo es. La plantilla genérica
obligatoria que envuelve esta presentación para cualquier piloto o
benchmark es [`result-report-template.md`](result-report-template.md)
(696): sin plantilla no se publica un resultado.

| Campo | Valor |
|---|---|
| Protocolo | `scopegrain-paired-benchmark` v1 (este documento) |
| Host / modelo / versión de Scopegrain | `__` |
| Orden de ejecución declarado | simple: `baseline` → `harness`; alto riesgo: `harness` → `baseline` |
| Informe crudo anonimizado | `__` (ruta publicada por la 689) |
| Salida del validador | `__` (`ok: true` literal) |
| Consentimiento | `__` (referencia, o «ejecución del operador») |

| Tarea | Brazo | `success` | `initDurationMs` | `presentedBytes` | Tokens (postura) | `M05` | `attempts`/`rework` | `M13` | `M12` |
|---|---|---|---|---|---|---|---|---|---|
| `m01-clamp-range` | `baseline` | `__` | — | `__` | `__` | `__` | `__` | `__` | `__` |
| `m01-clamp-range` | `harness` | `__` | `__` | `__` | `__` | `__` | `__` | `__` | `__` |
| `p08-path-traversal` | `baseline` | `__` | — | `__` | `__` | `__` | `__` | `__` | `__` |
| `p08-path-traversal` | `harness` | `__` | `__` | `__` | `__` | `__` | `__` | `__` | `__` |

La tabla se publica con los valores crudos por celda y, como máximo,
diferencias descriptivas entre brazos del mismo host. Sin promedios
entre hosts, sin ranking de modelos y sin extrapolar a proyectos reales:
los límites de §7 viajan en la misma publicación.

## 9. Versionado y enmiendas

Este documento es la **versión 1** del protocolo (identificador
`scopegrain-paired-benchmark`, campo `protocolVersion: 1` del informe).
Queda congelado en lo esencial: tareas, diseño pareado, métricas y sus
fuentes. Cualquier cambio posterior se registra como **enmienda fechada**
en esta misma sección, con su motivo; un resultado obtenido tras una
enmienda se reporta como **no pre-registrado**, aunque sea favorable, y
una corrida de la 689 nunca se repite «hasta que salga bien» (regla ya
fijada por `validation-criteria` §0).

| Versión | Fecha | Cambio |
|---|---|---|
| 1 | 2026-12-12 | Diseño inicial (tarea 688): tareas `m01`/`p08`, procedimiento por host, métricas mapeadas a `M01`–`M16` y validador mecánico; sin resultados |

### Enmiendas

Sin enmiendas registradas: no se ha ejecutado ninguna corrida.
