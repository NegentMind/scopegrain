# Benchmark mínimo interno (tarea 432)

Versión mínima ejecutable del benchmark pareado, sin participantes externos
y sin modelo real: el mismo conjunto de seis tareas pequeñas corre dos
veces, en workspaces temporales separados — `baseline` (fixture plano) y
`harness` (fixture + `scopegrain init --defaults --apply`). Es el camino
interno y local; el benchmark pareado v1 con modelo real sigue bloqueado
por credenciales y confirmación de gasto en
[`../v1`](../v1/README.md), y el piloto externo es una tarea separada.

## Executor local: simulado y determinista

El camino ejecutable usa el **executor de referencia determinista**
(`deterministic-simulated`, `model: null`): aplica las `solutionFiles`
declaradas en el corpus. **Sustituye a un modelo; no es un modelo real.**
Un pass de este camino prueba la tubería del harness (materialización,
init, verificación por el runner, hashes de ficheros protegidos) y mide
cifras literales por brazo; nunca es evidencia de que Scopegrain mejore
la calidad de salida de un modelo.

El runner — nunca el executor — decide el éxito: ejecuta los comandos de
aceptación y comprueba que los ficheros protegidos conservan su SHA-256.
Los jobs enviados a executores externos **nunca** incluyen las
`solutionFiles`.

## Corpus

`corpus.json` está congelado en 6 escenarios pareados (12 ejecuciones):
3 `bugfix` (m01, m02, m04) y 3 `feature` (m03, m05, m06). El runner
rechaza cualquier corpus que no tenga exactamente 6 escenarios. Cada
fixture falla en prístino por `assertion` y pasa con la solución de
referencia (`validate --fixtures` lo comprueba: `initiallyFails`,
`failureKind`, `solutionPasses`). No hay aleatoriedad: mismo comando,
mismo procedimiento (`seed: 432` registra solo la procedencia).

## Métricas (método literal por corrida)

| Métrica | Método |
|---|---|
| `success` / PASS | El runner ejecuta la aceptación tras el executor y exige exit 0 en todos los comandos + ficheros protegidos intactos |
| `initiallyFails` | Aceptación ejecutada por el runner sobre el fixture prístino, antes de init/executor |
| `attempts`, `rework` | `attempts` lo reporta el executor (referencia: 1); `rework = attempts − 1`; `null` si el executor no lo reporta |
| `durationMs` | Reloj de pared alrededor del executor (referencia: solo escrituras de ficheros) |
| `initDurationMs` | Reloj de pared de `scopegrain init` (solo brazo `harness`; `null` en baseline) |
| `context.presentedBytes` | Bytes UTF-8 del prompt + suma de bytes de todos los ficheros del workspace al arrancar el executor (material disponible, no leído necesariamente) |
| `contextTokensEstimate` | `ceil(presentedBytes / 4)` — **estimación** declarada (`utf8-bytes/4`), no medición de consumo |
| `tokens` / `tokenPosture` | Consumo real solo si lo reporta el executor; en el camino de referencia es `null` / `'unavailable'`, nunca sintetizado |

## Primera corrida real (archivada en `results.json`)

Comando literal ejecutado el 2026-12-12 (ventana 02:55:49–02:56:14 UTC,
~25 s):

```bash
node eval/benchmarks/mini/runner.mjs run --executor reference --out eval/benchmarks/mini/results.json
```

Resultado del runner (resumen literal de `results.json`):

- `status: completed`, 12/12 ejecuciones con éxito verificado por el
  runner; pareado: `bothPass: 6`, resto 0. Ambos brazos pasan por
  construcción del executor de referencia: la paridad de PASS mide la
  tubería, no una mejora de modelo.
- Intentos: 6 por brazo (`rework: 0` en ambos).
- Material disponible (`presentedBytes`): baseline 446–651 por tarea
  (total 3370); harness 1 979 059–1 979 280 por tarea (total
  11 875 090), dominado por el snapshot que `init` copia al workspace.
  Estimación asociada (`utf8-bytes/4`): baseline 844 en total; harness
  2 968 775. Son bytes disponibles, no tokens consumidos.
- `init` (solo harness): 2 949–4 298 ms por tarea, 19 723 ms en total.
  Duración del executor de referencia: 1–2 ms por tarea.

## Comandos

```bash
node eval/benchmarks/mini/runner.mjs validate
node eval/benchmarks/mini/runner.mjs validate --fixtures
node eval/benchmarks/mini/runner.mjs dry-run
node eval/benchmarks/mini/runner.mjs run --executor reference --out eval/benchmarks/mini/results.json
node --test tests/eval/benchmark-mini.test.mjs
```

Con un executor externo (modelo real) el runner exige `--confirm-spend`
porque puede gastar tiempo/créditos de agente; sin esa confirmación
devuelve `blocked` (exit 3), nunca un resultado simulado:

```bash
node eval/benchmarks/mini/runner.mjs run --executor <ruta-executor> --confirm-spend
```

No se ejecutó ese camino en la tarea 432: no había credenciales del
proveedor en el entorno (`DEVIN_API_KEY` ausente) ni autorización de
gasto, así que no se afirma ninguna corrida con modelo real.

## Límites honestos

- El executor de referencia es determinista y simulado: no mide
  corrección, productividad ni calidad de ningún modelo, con o sin
  disciplina Scopegrain. Medir eso sigue siendo el benchmark v1 (60
  ejecuciones con modelo real), bloqueado sin resultados.
- Los tokens de contexto son una estimación `utf8-bytes/4` del material
  **disponible** (prompt + todos los bytes del workspace al arrancar),
  no del material leído ni del consumo del modelo. La cifra del brazo
  harness está dominada por el snapshot inicializado (~1,98 MB), lo que
  acota el coste de contexto potencial de la disciplina, no su lectura
  real.
- `rework` del camino de referencia es 0 por construcción (una sola
  aplicación sin bucle): la métrica queda ejercitada como plumbing, no
  como comparación entre brazos.
- Son 6 tareas-fixture en una sola máquina (Windows, Node v26.8.1 en la
  primera corrida); las duraciones son una única pasada de reloj de
  pared, no distribuciones.
- Sin red y sin participantes externos: nada aquí sustituye al piloto
  externo (tarea propia, aún sin participantes) ni al benchmark v1.
