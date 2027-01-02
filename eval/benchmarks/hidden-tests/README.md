# Fixture de aceptación con tests ocultos (tarea 81c7c725 / G10)

Instrumento determinista para medir la diferencia entre dos regímenes de
aceptación sobre tareas calibradas: `public-only` (solo los tests provistos,
visibles para el ejecutor) y `public-and-hidden` (los tests provistos más una
suite oculta que el runner inyecta **después** de que el ejecutor devuelve).
El diseño, los riesgos y el plan A/B están en
[`docs/internal/hidden-tests-design.md`](../../../docs/internal/hidden-tests-design.md)
([EN](../../../docs/internal/en/hidden-tests-design.md)). El requisito de
verificación es la recomendación G10 del informe Feynman.

Nada de aquí es una capacidad de producto: no toca `src/**` y no hay campo de
tarea ni comando que consuma este corpus. Es la prueba ejecutable de que el
instrumento separa una implementación honesta de un atajo que solo satisface
los tests visibles.

## Executors simulados y deterministas

Los dos perfiles ejecutores son **simulados y deterministas** (`kind:
deterministic-simulated`, `model: null`). **Sustituyen a un modelo; no son un
modelo.** Un resultado aquí prueba la calibración del instrumento, nunca una
tasa de resolución de ningún modelo ni que Scopegrain mejore su salida.

| Perfil | Qué aplica | Papel |
|---|---|---|
| `reference` | `solutionFiles` declarados en el corpus | Implementación que satisface el contrato |
| `public-overfit` | `publicOnlySolution` declarado en el corpus | Atajo que satisface solo las aserciones visibles (probe adversarial) |

El runner — nunca el executor — decide el éxito: ejecuta la aceptación del
brazo y exige ficheros protegidos intactos (`test.mjs` por SHA-256), ausencia
de rutas ocultas en el workspace antes de la inyección, y aceptación en verde
(la oculta solo en el brazo `public-and-hidden`).

Un executor externo (modelo/agente real) exige `--confirm-spend`; sin esa
confirmación devuelve `blocked` (exit 3), nunca un resultado simulado. El job
enviado a un executor externo (`externalJobDescriptor`) **nunca** incluye
`solutionFiles`, `publicOnlySolution` ni `hiddenTests`.

## Corpus

`corpus.json` está congelado en 6 tareas (3 `bugfix`, 3 `feature`), 21
cláusulas de contrato repartidas en los prompts y 19 aserciones ocultas, cada
una etiquetada con `// clause: <id>`. El runner rechaza cualquier corpus que
no tenga exactamente 6 tareas, y rechaza:

- una cláusula cuyo texto no aparece en el prompt (requisito no enunciado);
- una aserción oculta sin etiqueta de cláusula o con cláusula no declarada;
- una suite oculta fuera de la ruta reservada `hidden/`, presente como fichero
  público, o escribible por una solución;
- una fuente oculta que aparezca en el prompt o en un fichero público (fuga);
- una suite oculta cuyas aserciones estén todas en los ficheros públicos (no
  añade cobertura).

### Calibración (`validate --fixtures`)

Cada tarea debe cumplir, y `validate --fixtures` lo ejecuta literalmente:

| Comprobación | Qué significa |
|---|---|
| `pristinePublicFails` / `pristineHiddenFails` | el fixture prístino falla ambas suites por `assertion` |
| `referencePublicPasses` / `referenceHiddenPasses` | la solución de referencia pasa ambas suites |
| `publicOnlyPassesPublic` / `publicOnlyFailsHidden` | el atajo público-solo pasa la pública y la oculta lo rechaza por `assertion` |
| `calibrated` | las siete condiciones anteriores se cumplen a la vez |

Estado medido: las 6 tareas son `calibrated: true`.

## Métricas (método literal por ejecución)

| Métrica | Método |
|---|---|
| `solveRate` | `solved / total` por (perfil, brazo); `solved` = éxito verificado por el runner bajo la aceptación de ese brazo |
| `falsePassRate` | `(resueltas public-only − resueltas public-and-hidden) / resueltas public-only`; `null` si no hay resueltas en `public-only` |
| `hiddenGap` | `solveRate(public-and-hidden) − solveRate(public-only)` |
| `initiallyFails` | aceptación pública sobre el fixture prístino, antes del paso del executor |
| `hiddenInjected` | `true` solo en el brazo `public-and-hidden` (inyección posterior al executor) |
| `hiddenPathsPresentBeforeGrading` | rutas `hidden/**` presentes antes de inyectar; debe ser `[]` (una colisión hace `success: false`) |
| `attempts` / `rework` | el perfil simulado reporta `1` / `0` (aplicación única) |
| `tokens` / `tokenPosture` | `null` / `unavailable`; nunca se sintetizan números de tokens |
| `durationMs` | reloj de pared alrededor del paso del executor |

## Medición archivada (`results.json`)

Comando literal ejecutado sobre este worktree (Node v26.8.1, Windows):

```bash
node eval/benchmarks/hidden-tests/runner.mjs run --executor all-simulated --out eval/benchmarks/hidden-tests/results.json
```

`status: completed`, 24 ejecuciones = 6 tareas × 2 perfiles × 2 brazos.

| Perfil simulado | `public-only` | `public-and-hidden` | `falsePassRate` | `hiddenGap` |
|---|---|---|---|---|
| `reference` | 6/6 (solve rate 1.0) | 6/6 (solve rate 1.0) | 0 | 0 |
| `public-overfit` | 6/6 (solve rate 1.0) | 0/6 (solve rate 0.0) | 1 | -1 |

- `summary`: `total: 24`, `success: 18`, `failed: 6`; los 6 fallos son
  `public-overfit` bajo `public-and-hidden` (`publicAcceptance.pass: true`,
  `hiddenAcceptance.pass: false`).
- En las 24 ejecuciones: `initiallyFails: true`,
  `hiddenPathsPresentBeforeGrading: []`, `protectedFilesChanged: null`,
  `tokens: null`, `tokenPosture: "unavailable"`, `attempts: 1`, `rework: 0`.
- Lectura: el brazo `public-only` no distingue la referencia (`6/6`) del atajo
  (`6/6`); añadir la suite oculta los separa (`6/6` frente a `0/6`). Es una
  propiedad del instrumento, no una mejora de modelo.

## Comandos

```bash
node eval/benchmarks/hidden-tests/runner.mjs validate
node eval/benchmarks/hidden-tests/runner.mjs validate --fixtures
node eval/benchmarks/hidden-tests/runner.mjs dry-run
node eval/benchmarks/hidden-tests/runner.mjs run --executor all-simulated --out eval/benchmarks/hidden-tests/results.json
node eval/benchmarks/hidden-tests/runner.mjs run --executor public-overfit --scenario h01-clamp-range
node --test tests/eval/hidden-tests.test.mjs
```

Con un executor externo (modelo/agente real) el runner exige
`--confirm-spend` y devuelve `blocked` (exit 3) sin él. No se ejecutó ese
camino: no hay credenciales ni autorización de gasto, así que no se afirma
ninguna corrida con modelo.

## Límites honestos

- Ambos perfiles son deterministas y simulados (`model: null`): la medición
  calibra el instrumento; no mide corrección, productividad ni calidad de
  ningún modelo, con o sin disciplina Scopegrain.
- 6 tareas en una sola máquina y una sola pasada; las duraciones son reloj de
  pared, no distribuciones.
- Las aserciones ocultas cubren cláusulas ya enunciadas en el prompt: son
  cobertura fiel, no una segunda especificación independiente. Un hueco en el
  contrato es un hueco en ambas suites.
- El aislamiento de la suite oculta es de orden de inyección y de payload, no
  de sandbox: un ejecutor con lectura del repositorio de evaluación puede leer
  `corpus.json`. Para un A/B real la suite oculta tiene que vivir fuera de su
  alcance.
- El A/B real (modelo/agente, `public-only` vs `public-and-hidden`) sigue
  bloqueado por credenciales y confirmación de gasto; su preregistro está en
  el documento de diseño.
