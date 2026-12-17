# Benchmark v2: escenarios más duros y repeticiones

Estado: **corrida completa ejecutada el 2026-12-17 con el executor de OpenCode
(SubQ 1.4): 60/60 corridas completadas, 0 bloqueadas, 0 fallidas, tokens
reales en las 60. El éxito volvió a saturarse (30/30 en ambos brazos), así que
v2 tampoco discrimina calidad de resultado con este modelo; lo que sí aporta
es la varianza observada y su intervalo, que no permite afirmar que el harness
gaste más o menos.**

## Qué cambia respecto a v1

La corrida v1 quedó saturada: 30/30 en ambos brazos con SubQ 1.4, así que no
discrimina. v1 está congelado y pre-registrado y este directorio no lo toca
(el runner de v1 sigue exigiendo exactamente 30 escenarios). v2 cambia solo
dos cosas:

1. escenarios más duros (arreglos multi-fichero, refactors estructurales,
   trampas de frontera y de épsilon, contratos más grandes);
2. repeticiones: cada escenario se ejecuta tres veces por brazo, de modo que
   una sesión afortunada no decide un escenario y la varianza se observa en
   vez de suponerse.

## Corpus

10 escenarios, cada uno con `test.mjs` protegido, fallo inicial verificable,
solución de referencia y al menos una trampa superficial:

| id | clase | fixture | trampas | foco |
|---|---|---|---|---|
| `d01-multifile-invoice` | bugfix | 4 ficheros | 2 | arreglo multi-fichero: dinero, impuesto y factura (redondeo half-up, descuento antes de impuesto, validación) |
| `d02-multifile-router` | feature | 4 ficheros | 1 | feature multi-fichero: router con precedencia static > param > wildcard |
| `d03-refactor-pure-report` | refactor | 4 ficheros | 1 | pureza: sin mutar la entrada y reloj inyectado, sin `Date.now()` en el módulo |
| `d04-refactor-single-predicate` | refactor | 6 ficheros | 1 | predicado extraído y una única tabla de estados en tres módulos |
| `d05-window-boundary` | bugfix | 2 ficheros | 1 | bug sutil: orden por tiempo y frontera de ventana inclusive |
| `d06-epsilon-compare` | bugfix | 2 ficheros | 2 | bug sutil: épsilon relativo-o-absoluto, NaN, ±0, infinitos |
| `d07-csv-roundtrip` | feature | 2 ficheros | 1 | contrato complejo: CSV con comillas, saltos embebidos y round-trip |
| `d08-store-undo` | feature | 2 ficheros | 1 | contrato complejo: subscripciones, undo/redo, límite de historial |
| `d09-legacy-pagination` | (sin clase) | 2 ficheros | 1 | legacy de dificultad media: paginación |
| `d10-legacy-lru` | (sin clase) | 2 ficheros | 1 | legacy de dificultad media: caché LRU |

Recuentos por clase: `bugfix` 3, `feature` 3, `refactor` 2, `unclassified` 2.
Las trampas que deben fallar cubren atajos como arreglar solo el último módulo,
`Math.floor` en vez de half-up, épsilon absoluto y estricto, router por orden de
registro, gap sin ordenar, CSV sin escapar comillas, estado no congelado, LRU que
desaloja el primero insertado.

### Justicia de los fixtures (`validate --fixtures`)

- 10/10 fallan en crudo, todos con `failureKind: "assertion"` (ninguno por
  timeout, módulo ausente o error de sintaxis).
- 10/10 pasan con la solución de referencia.
- 12/12 trampas fallan.
- Aceptación rápida: 55–69 ms por escenario en crudo.

La solución y las trampas viven en `corpus.json` y nunca se materializan en el
workspace del agente.

## Protocolo de repetición

- 10 escenarios x 2 brazos x **3 repeticiones = 60 corridas**.
- Una repetición es una sesión independiente del executor en un workspace
  nuevo; no comparte nada con las demás.
- Orden barajado con semilla `20261217` (registrada en `results.json`), para
  que un efecto de orden no se atribuya a un brazo.
- Ejecución secuencial; servidor privado por corrida (`--standalone`).
- `harness` ejecuta `scopegrain init --defaults --apply` antes; `baseline` no.
- El runner persiste tras cada corrida y `--resume` salta las completadas; una
  corrida bloqueada no es éxito ni fallo y se reintenta.
- Incidencias reales de esta corrida: se interrumpió dos veces (timeout del
  shell a los 20 min, y un `EPERM` de Windows al borrar un workspace que la
  sesión aún retenía). Nada se perdió: se reanudó con `--resume`, la limpieza
  ahora reintenta y no aborta, y las 60 corridas quedaron registradas.

## Ejecución

| Campo | Valor |
|---|---|
| Executor | `eval/benchmarks/v1/executors/opencode.mjs` (reutilizado tal cual, sin cambios) |
| Modelo | `subq/subq-savant-1.4` (atestiguado en la cabecera del executor y el host, no embebido en `results.json`) |
| CLI | OpenCode v2.3.2, Node v26.8.1, Windows |
| Corridas | 60 completadas, 0 bloqueadas, 0 fallidas, `tokenPosture: real` en las 60 |
| Tiempo de executor acumulado | 55.7 min |
| Crudo | [`results.json`](results.json) (nunca editado a mano) |
| Análisis | [`analysis.json`](analysis.json) (determinista: semilla 20261217, 2000 remuestreos) |

## Resultados

Por brazo (30 corridas cada uno):

| Brazo | Éxito | Tokens mediana | Tokens media (sd) | Iteraciones mediana | Duración mediana |
|---|---|---|---|---|---|
| `harness` | 30/30 | 49 129 | 50 306 (29 300) | 5.5 | 40.5 s |
| `baseline` | 30/30 | 48 574 | 44 315 (18 111) | 5 | 35.6 s |

Deltas pareados por escenario (harness − baseline, un valor por escenario):

| id | éxito H/B | Δ tokens | Δ iteraciones | Δ duración |
|---|---|---|---|---|
| `d01-multifile-invoice` | 3/3 · 3/3 | +11 392 | +1.33 | +16.0 s |
| `d02-multifile-router` | 3/3 · 3/3 | −51 146 | −1.33 | −30.7 s |
| `d03-refactor-pure-report` | 3/3 · 3/3 | −19 090 | 0 | −1.0 s |
| `d04-refactor-single-predicate` | 3/3 · 3/3 | +44 311 | +1.67 | +14.6 s |
| `d05-window-boundary` | 3/3 · 3/3 | +85 | 0 | −1.5 s |
| `d06-epsilon-compare` | 3/3 · 3/3 | −207 | −0.33 | +1.9 s |
| `d07-csv-roundtrip` | 3/3 · 3/3 | +18 189 | +3.33 | +42.0 s |
| `d08-store-undo` | 3/3 · 3/3 | +2 526 | +0.67 | +19.5 s |
| `d09-legacy-pagination` | 3/3 · 3/3 | +778 | +0.33 | +2.2 s |
| `d10-legacy-lru` | 3/3 · 3/3 | +40 352 | +1.00 | +15.2 s |

Agregado sobre los 10 escenarios (media y mediana del delta, sd entre
escenarios, IC bootstrap percentil 95% de la media):

| Métrica | Media | Mediana | sd | IC 95% |
|---|---|---|---|---|
| Éxito (tasa) | 0 | 0 | 0 | [0, 0] |
| Tokens | +4 719 | +1 652 | 27 522 | [−12 030, +20 660] |
| Iteraciones | +0.67 | +0.50 | 1.28 | [−0.07, +1.47] |
| Duración | +7.8 s | +8.4 s | 18.8 s | [−3.8 s, +18.8 s] |

Signo del delta: tokens a favor del harness en 7/10 escenarios (en contra en 3),
duración 7/10, iteraciones 6/10 (2 empates, 2 en contra).

## ¿Discrimina?

**No.** Con este modelo y este corpus:

- el éxito vuelve a estar saturado (30/30 en ambos brazos), así que no hay
  ninguna señal sobre calidad de resultado;
- los deltas de tokens, iteraciones y duración son positivos en media, pero
  sus IC bootstrap cruzan el cero: no se puede afirmar ni que el harness
  cueste más ni que cueste menos;
- el sd dentro de brazo (18k–29k tokens) es varias veces mayor que el delta
  medio (+4.7k), de modo que con 10 escenarios solo se detectarían efectos
  muy grandes.

No se publica ningún juicio de superioridad. Que el harness "gane" o "pierda"
en un escenario concreto (d02 a favor, d04 en contra) es ruido de sesión, no
un resultado: una sola repetición de más podría invertirlo.

Opciones para una v3 (no hechas, no decididas aquí): escenarios aún más
difíciles o calibrados para ~50% de éxito, un modelo más débil, más
repeticiones por escenario, o métricas por pasos en lugar de totales. Cualquiera
de ellas cambia la pre-registración y necesita una decisión del owner.

## Límites

- 10 escenarios y 3 repeticiones: un delta de éxito de un escenario mueve la
  media 0.1 y el IC bootstrap sobre 10 clusters es ancho por construcción.
- La identidad del executor está atestiguada, no embebida: modelo, versión de
  la CLI y binario viven en la cabecera del executor y en el entorno del host,
  no en `results.json`.
- `maxIterations` no es exigible a través de la CLI de OpenCode; el timeout
  del runner acota la corrida.
- Una trampa demuestra que un atajo concreto falla el test entregado, no que
  todos los atajos fallen: es un piso de dificultad, no un certificado.
- Los tokens son los que reporta la CLI (`step_finish`); no se desglosan por
  caché ni por herramienta.
- `results.json` guarda la ruta absoluta del executor (como v1): es un registro
  del host, no un artefacto portable.

## Reproducir

```text
node eval/benchmarks/v2/runner.mjs validate --fixtures
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json
node eval/benchmarks/v2/analyze.mjs --results eval/benchmarks/v2/results.json
```

## Ficheros

- `corpus.json` — 10 escenarios con fixtures, solución de referencia y trampas.
- `runner.mjs` — validador, protocolo de repeticiones y ejecución.
- `analyze.mjs` — análisis pareado con IC bootstrap determinista.
- `results.json` / `analysis.json` — crudo y análisis de la corrida versionada.
- `results.schema.json` — forma del crudo.
- `tests/benchmark-v2.test.mjs` — contrato del corpus, del runner y del análisis
  (sin llamar al modelo).
