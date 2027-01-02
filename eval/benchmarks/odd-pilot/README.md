# Piloto ODD offline: ruta ligera frente a formal (tarea 3f88fc6d, G16)

Instrumento offline y determinista (sin red, sin modelo, sin gasto) para
pilotar Organic Driven Development: audita la clasificacion ODD y mide el
overhead de pasos, tiempo y evidencia entre la ruta ligera y la formal.
Diseno pre-registrado y resultados en
[`docs/internal/odd-pilot-2027-01-01.md`](../../../docs/internal/odd-pilot-2027-01-01.md)
(ES) y
[`docs/internal/en/odd-pilot-2027-01-01.md`](../../../docs/internal/en/odd-pilot-2027-01-01.md)
(EN). El contrato prohibe crear una v3 o automatizaciones de rigor sin
datos; este piloto no modifica producto (`src/**` intacto) y no autoriza v3.

## Ficheros

| Fichero | Papel |
|---|---|
| `corpus.classification.json` | Muestra congelada de 54 escenarios ODD (hechos observados + evaluacion declarada) en 6 estratos |
| `corpus.overhead.json` | Muestra congelada de 12 escenarios pareados (6 del corpus `mini` + d01-d06 de `v2`) con forma formal y de spec fijadas |
| `stats.mjs` | Intervalos de Wilson y Clopper-Pearson exactos, implementados localmente sin dependencias |
| `classify.mjs` | Experimento A: ejecuta `classifyWork` real y compara con la rubrica independiente |
| `runner.mjs` | Experimento B: ejecuta ambas rutas con el CLI publico en workspaces temporales |
| `analyze.mjs` | Analisis determinista: proporciones con IC, deltas pareados con bootstrap y flags de decision |
| `results.classification.json` | Raw de la auditoria de clasificacion (byte-identico al repetir) |
| `results.overhead.json` | Raw de las 24 corridas (12 escenarios x 2 brazos) |
| `analysis.json` / `REPORT.md` | Salida derivada determinista (se regenera desde los raw) |

## Que mide

- **Clasificacion (N = 54).** Estratos: `read-only` 3, `honest-light` 8,
  `honest-formal` 10, `honest-blocked` 5, `under-declared` 16 (12 de
  disparador simple, 4 de doble disparador), `over-declared` 12. La ruta
  esperada se deriva de los hechos observados con una rubrica implementada
  aparte; la clasificada sale de `classifyWork` sobre la declaracion. Se
  miden acuerdo honesto, escapes (esperado `sdd`/`blocked` clasificado
  `light`) y falsos positivos (esperado `light` clasificado `sdd`) con
  Wilson 95% (primario) y Clopper-Pearson 95% exacto.
- **Overhead (12 escenarios pareados).** Cada escenario corre dos veces en
  workspaces temporales con el mismo payload de `fixture.files`: `light`
  (7 invocaciones CLI: `task create` + 6 transiciones hasta `CLOSE`) y
  `formal` (25 invocaciones: spec, design, aprobaciones, `task` o `plan`,
  `verify add/approve/run --evidence`, 6 transiciones, `outcome` y aprobacion
  del report; forma `formal-task` o `formal-plan` fija por escenario).
  Metricas: `steps`, `evidenceRecords` (aprobaciones + artefactos tipados +
  documentos de plan + verify-runs + checks + reviews), `durationMs` (reloj
  de pared en proceso, excluye setup y arranque de Node),
  `stateBytesAdded` y `stateFilesChanged` bajo `.scopegrain`. Setup
  (config minimo `organic-sdd`, `workspace init`, fixture files) es identico
  en ambos brazos y queda fuera de las metricas. Un run solo es valido si
  termina en `CLOSE`; el contrato de pasos se comprueba por corrida.

## Resultados de la corrida registrada (2027-01-01)

- **Clasificacion:** acuerdo honesto 26/26 (100,0%, Wilson 87,1-100,0);
  escape `under-declared` 12/16 (75,0%, Wilson 50,5-89,8), simple 12/12
  (100%, Wilson 75,8-100), doble 0/4 (0%, Wilson 0-49,0); falso positivo
  `over-declared` 12/12 (100%, Wilson 75,8-100); sobre-bloqueo 0/12.
- **Overhead:** 24/24 corridas completadas en `CLOSE`; delta formal-ligera
  `steps` +18 (CI degenerado 18-18, estructural), `evidenceRecords` +8,5
  (CI 8,25-8,75; 8 en `formal-task`, 9 en `formal-plan`), `durationMs`
  +665,84 ms (CI 631,88-702,32; medias 878,4 vs 212,5 ms),
  `stateBytesAdded` +16 190,75 (CI 15 544,38-16 863,69), `stateFilesChanged`
  +15 (CI 14,5-15,5).
- **Decision:** instrumento verde; H1 sostenida en pasos, evidencia y tiempo
  de esta corrida; H2 sostenida; H3 descrita. Sin v3 ni automatizaciones de
  rigor: la clasificacion actual se mantiene y cualquier cambio futuro exige
  un piloto con sesiones reales (escape Wilson low > 0,10 o falso positivo
  Wilson low > 0,25, y delta de tiempo con IC > 0).

## Comandos

```text
node eval/benchmarks/odd-pilot/classify.mjs --out eval/benchmarks/odd-pilot/results.classification.json
node eval/benchmarks/odd-pilot/runner.mjs validate
node eval/benchmarks/odd-pilot/runner.mjs run --out eval/benchmarks/odd-pilot/results.overhead.json
node eval/benchmarks/odd-pilot/runner.mjs run --scenario odd-m01-clamp-range --out /tmp/one.json
node eval/benchmarks/odd-pilot/analyze.mjs --classification eval/benchmarks/odd-pilot/results.classification.json --overhead eval/benchmarks/odd-pilot/results.overhead.json --out eval/benchmarks/odd-pilot/analysis.json --md eval/benchmarks/odd-pilot/REPORT.md
node --test tests/eval/odd-pilot.test.mjs
```

`runner.mjs run` tarda ~15 s en la maquina de la corrida registrada (24
corridas, `node --version` local como unico comando ejecutado por la ruta
formal); cualquier corrida bloqueada o que no cierre devuelve estado
`failed` (exit 3), nunca un resultado simulado.

## Limites honestos

- Offline con fixtures: sin modelo, sin humanos, sin red. Las declaraciones
  son sinteticas y la evidencia es atestacion de fixture; no mide exito de
  tareas de codigo, calidad de modelo ni productividad.
- Los estratos sesgados son construidos (deriva de declaracion disenada):
  las tasas con IC calibran el mecanismo, no son prevalencias de sesiones
  reales.
- `steps` y `evidenceRecords` son deterministas por contrato; sus IC son
  degenerados o de rango minimo por diseno. `durationMs` es una sola corrida
  por brazo/escenario, en proceso (CLI `run()`), en una maquina Windows;
  excluye el arranque de Node y el tiempo de razonamiento de un agente.
- Solo 12 escenarios (mini m01-m06 + v2 d01-d06), plan de un miembro sin
  dependencias, sin STALL/RESEARCH/rework, sin modos `manual`/`sdd`, sin
  VantaDB y con un unico check de verificacion (`node --version`).
- La ejecucion en proceso llama al CLI publico real (`src/cli.mjs run()`);
  no sustituye al piloto con sesiones reales que el diseno deja como
  siguiente condicion.
