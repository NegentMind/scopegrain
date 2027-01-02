# Verificacion

## Estado Actual

La evidencia operativa local posterior al roadmap procede de archivos
generados bajo `.scopegrain/reports/` con fecha 2026-11-30.
`.scopegrain/` esta ignorada por Git: esos archivos no acompanan un clon
y no son evidencia reproducible del repositorio. La tabla siguiente copia
solo el resumen verificado, sin rutas personales ni conversion de esa
evidencia local en un gate remoto.

| Comprobacion local | Resultado copiado | Limite honesto |
| --- | --- | --- |
| Suite Node completa (run CI 52262287716, 2026-12-28) | **Verde** en Ubuntu/Windows x Node 22/24; Ubuntu Node 22: 3594 tests, 3586 pass, 0 fail, 8 skipped (solo plataforma); coverage gate 79 lineas / 83 ramas, eval parity, package tarball gate, viewer y audit moderado pasan | Matriz ejecutable fresca y completa en `cae6bd36`; ver bloque de release candidate abajo. Local `test:smoke` 313/313 y suites focalizadas pasaron en el mismo arbol; la suite local completa no se re-ejecuto hasta terminar tras los ultimos arreglos acotados de tests |
| Lint y typecheck | `npm run lint:core`: **0 errores, 0 warnings**; `npm run typecheck:core`: **0 errores**; lint y typecheck del viewer: **0 errores** (2026-12-28) | Verificado localmente y en CI run 52262287716; los 10 errores de lint y 88 de checkJs previos se resolvieron en las tareas 805/809 |
| `doctor` local | resumen **52 ok / 0 warnings / 0 failures**, estado `ready` (2026-12-28) | Estado local tras `init --repin --apply` y `update --reconcile --apply` (solo `.scopegrain/` ignorado; arbol rastreado limpio). Los dos warnings de evidencia legacy se aceptan solo mediante el baseline explicito de conteo exacto (167 verification / 94 review-independence) en `.scopegrain/state/doctor-baseline.json`; `rule-lint` y AgentShield se corrigieron en origen y la policy de discovery es 8/5000. `docs-cli-drift` en verde. Es salud de una maquina concreta, no certificacion portable |
| Quickstart E2E scriptado | `elapsedMs` **8170** (**8.17 s**), init aplicado, hook-gates de Devin/OpenCode instalados (2 archivos por host) y tarea final en `CLOSE` revision 6 | Medicion scriptada en fixture desechable; no es tiempo humano de onboarding ni validacion externa |
| Benchmark pareado v1 | Executor de OpenCode (SubQ 1.4) ejecutado el 2026-12-17: **60/60 corridas (30 pares), saturado 30/30 en ambos brazos**; sin claim publicado | La saturacion no discrimina calidad de resultado. Los executors Devin siguen bloqueados (API sin credencial y CLI sin `--confirm-spend`). Crudo en `eval/benchmarks/v1/results.json` |
| Benchmark pareado v2 | Executor de OpenCode (SubQ 1.4) ejecutado el 2026-12-17: **60/60 corridas (10 escenarios x 2 brazos x 3 repeticiones), saturado 30/30 por brazo**; sin claim publicado | Los IC bootstrap de tokens, iteraciones y duracion cruzan cero: no se afirma que el harness cueste mas ni menos. Detalle en `eval/benchmarks/v2/REPORT.md` |
| Auditoria de evidencia (B4) | `node eval/audit/evidence-audit.mjs --project .` sobre el registro real, 2026-12-18: **822 tareas legibles (0 malformadas)**, **1110 checks**, **20 con referencia a verify-run (1.8%)**, **20/20 enlazados a evidencia comprometida, 0 invalidos**; revisiones **417 registradas / 215 legacy** (66.0%); **190 tareas sin verification ni review** | Medicion de solo lectura del estado local (`.scopegrain/` esta ignorado por Git y no acompana un clon); no es un gate y no demuestra que un comando documentado se reproduzca desde un clon limpio |
| Eficiencia de contexto (B5) | `node eval/benchmarks/context/measure.mjs`: catalogo real 507 entradas/37 alias; indice eager **1421 (minimal) / 13741 (core) / 62967 (full) estTok** - full supera el techo declarado de 16000 y con presupuesto queda en **15853 estTok (123/507 entradas)**. Paquete de inicio: **992 / 1038 / 1103 estTok** en un fixture inicializado (bajo el techo de 7000), pero **6821 / 6866 / 6933 estTok medido en ESTE repositorio** (dentro del techo revisado de 7000 tras decision del owner 2026-12-21; antes 5000 y superado; el packet mide 509 entradas de catalogo montado: 507 del manifiesto + dos reglas overlay del proyecto). Crudo versionado en `eval/benchmarks/context/results.json` | `estimatedTokens` es la heuristica local `utf8-bytes/4`, no el tokenizador del proveedor. La diferencia fixture vs repo real es el contenido de tareas, sesiones y worklogs: con el techo de 5000 el repo real lo superaba y se declaro; la decision del owner 2026-12-21 lo reviso a 7000 y el corte actual queda dentro |
| Continuidad multi-sesion (B2) | Piloto real 2026-12-18, 1 escenario x 2 brazos x 3 segmentos (`c01-amounts`, OpenCode v2.3.2 / SubQ 1.4): **2/2 corridas con exito verificado por el runner**; tokens 167 697 (baseline) vs 268 381 (harness); iteraciones 22 vs 42; retrabajo 13 vs 6; duracion 252 s vs 282 s | Saturado con n=1 escenario: no discrimina y no se publica claim. El retrabajo es una cota inferior extraida de eventos de tools. En el brazo harness los 480 archivos de `.scopegrain` persistieron entre segmentos; el agente no los modifico en este piloto |
| Benchmark minimo interno (432) | `node eval/benchmarks/mini/runner.mjs run --executor reference` exit 0: **12/12 PASS verificado por el runner** (6 pareados, `bothPass: 6`), 2026-12-12 | Executor de referencia **simulado y determinista** (`model: null`): mide la tuberia del harness y cifras literales por brazo (intentos/rework, bytes disponibles con estimacion `utf8-bytes/4`, duraciones); no mide mejora de ningun modelo real. Detalle y limites abajo |
| Piloto externo | **inconcluso** | El paquete documental existe, pero no hay participantes externos, metricas de campo ni informe de validacion/refutacion |

No sumar tandas acotadas ni resultados historicos. Las cifras anteriores
son salidas fechadas de una maquina del mantenedor; una release exige una
ejecucion fresca de los gates declarados en el runbook.

No existe una evaluacion de producto que demuestre que Scopegrain mejora los
outputs de agentes. La evidencia registrada cubre mecanismos internos del
harness y verificaciones acotadas; no mide calidad de outputs, productividad,
correccion ni resultados para usuarios finales.

En esta pagina, `(self-run)` significa ejecutado por el equipo del proyecto;
no es validacion independiente ni aval del proveedor del anfitrion.

### Release candidate 0.2.0 (2026-12-28)

- **Suite completa fresca (CI):** el run de GitHub Actions `52262287716`
  en `cae6bd36` esta verde en Ubuntu/Windows x Node 22/24, coverage gate
  (79% lineas / 83% ramas), eval parity, carril del viewer, package
  tarball gate y audit moderado. La celda Ubuntu Node 22 reporto 3594
  tests: 3586 pass, 0 fail, 8 skips de plataforma.
- **Checks locales sobre el arbol de release:** `lint:core` y
  `typecheck:core` exit 0; `generate-docs --check` exit 0; viewer
  lint/typecheck, **436/436 tests** y build; `test:smoke` **313/313**;
  suites focalizadas de CLI, renderer/shim, paridad win32, discovery,
  baseline de doctor y worktree; `npm pack --ignore-scripts` produce
  `negent-mind-scopegrain-0.2.0.tgz`.
- **Auditorias:** `npm audit --audit-level=moderate` root exit 0 (un
  advisory low por debajo del gate); viewer audit 0 vulnerabilidades; el
  escaneo de secretos para repo publico solo encontro fixtures sinteticos
  en arbol/historial.
- **Doctor:** `ready` con 52 ok / 0 warnings / 0 failures usando el
  baseline legacy explicito (167 verification / 94 review-independence) y
  policy de discovery 8/5000.
- **Limite honesto:** la suite local completa `npm test` no se re-ejecuto
  hasta terminar sobre este arbol final tras los dos ultimos arreglos de
  fixtures; la evidencia fresca completa es el run CI `52262287716`, y
  localmente corrieron el smoke del pre-push y las suites focalizadas. El
  tag firmado de release re-ejecuta la suite completa desde el arbol
  etiquetado.

### Verificacion local 2026-12-29 (post 0.2.1)

- **Suite Node completa:** `npm test` (Windows, Node v26.8.1, `--test-concurrency=4`)
  ejecuto 3603 tests, 3600 pass, 1 fail, 2 skipped, `duration_ms 1587854.28`
  (1588.7 s de pared). El fallo unico fue una regresion de fixture en
  `tests/resource-boundaries.test.mjs` (el fixture omitia la proyeccion nativa
  que doctor valida): corregido con `includeNative: true` y re-verificado
  aislado (13/13 pass). La corrida completa previa registrada en la seccion de
  estabilizacion tardo `1790812.52 ms` (1790.8 s) para 3589 tests, de modo que
  la suite actual es ~11% mas rapida en pared con 14 tests mas.
- **Aceleracion aplicada (solo tests y una rama de fsync):** los fixtures de
  test activan `SCOPEGRAIN_TEST_FAST_IO=1` para omitir el fsync por archivo en
  `writeFileExclusive` (el test dedicado de durabilidad no importa helpers y
  sigue ejercitando fsync real), `tests/helpers.mjs` comparte plantillas de
  bootstrap entre procesos con clave de fingerprint, se omiten por defecto las
  proyecciones nativas en `bootstrappedCtx` (opt-in `includeNative`) y se
  usan `bootstrappedMiniCtx`/`bootstrappedMetaCtx` en tests que no leen el
  snapshot proyectado.
- **Chequeos focalizados:** `docs-cli-drift` (ES/EN, enlaces y conteos),
  `docs-cli-drift-surface`, `foundation`, `ecc-root-docs-resources`,
  `skills-manifest` y `structure` -> 89 pass, 0 fail; `resource-boundaries`
  tras el arreglo -> 13 pass, 0 fail; `node scripts/generate-docs.mjs --check`
  -> `generated documentation is up to date`.
- **OpenCode real v2.6.7 en VantaDB (self-run):** `opencode debug config`
  cargo la configuracion fusionada raiz + `.opencode/opencode.jsonc`;
  `opencode debug agents` resolvio 100 agentes (builtins + `scopegrain-*` +
  `vanta-*`); `opencode mcp list` mostro `scopegrain` conectado junto a los
  MCPs legacy; dos `opencode run` reales (agentes `scopegrain-reviewer` y
  `scopegrain-lead`, Code Mode) invocaron `scopegrain_status`
  (`needs-attention`, 49 ok / 2 warnings / 0 failures, workspace enrolado) y
  `scopegrain_skills_status` (`indexState=fresh`, 1039 skills, 653 ok,
  386 shadowed, 0 invalid). Evidencia en el proyecto VantaDB
  `.scopegrain/evidence/opencode-validation-2026-12-29.md`.

### Endurecimiento del host OpenCode (2026-12-31)

- **Prueba viva `opencode v2.7.0` (Windows, fixtures desechables, modelo gratuito):**
  detalle y limites en
  [opencode-host-harden-validation.md](opencode-host-harden-validation.md).
  Observado: `permission.evaluate` real para edit/shell, mutacion de
  `event.effect`/`event.message` con denegacion efectiva, `tool.execute.before`,
  `session.hook("context")` con `system` mutable; `--min-risk high` llego al
  bridge instalado (`RISK_MIN_RISK = "high"`) y el gate real permitio un write
  dentro de `src` y denego uno fuera de scope; el agente `scopegrain-reviewer`
  expuso 49 tools MCP de solo lectura y 0 de las 30 mutantes con las reglas
  prefijadas `scopegrain_scopegrain_*` (las reglas sin prefijo no coincidian
  con la accion real `scopegrain_scopegrain_note_create`); un `setup()` que
  lanza deja el plugin sin cargar (`WARN failed to load plugin`) y la sesion
  continua (fail-open del arranque de plugin).
- **Tests deterministas:** `tests/security-wave-tool-risk.test.mjs` (CLI
  `--min-risk` -> bridge instalado, precedencia y `INVALID_ARGS`),
  `tests/security-wave-readonly-mcp.test.mjs` (acciones prefijadas contra
  anotaciones WRITE, perfil normal sin denies), `tests/opencode-host-harden.test.mjs`
  (guardas de claims ES/EN y superficie CLI) y el resto de la suite focalizada
  de host OpenCode. `npm run lint:core`, `npm run typecheck:core`,
  `node scripts/generate-docs.mjs --check` y `node scripts/check-doc-claims.mjs`
  en verde.

### Presupuesto de contexto, compresion y aislamiento de memoria (2026-12-31)

- **Porciones offline de `3fde81a8` y `9e465b01` (VantaDB fuera de alcance):**
  se exportaron los defaults del presupuesto usable (`reserve=2048`,
  `ratio=0.6`) y de compresion (`maxEntries=6`), el techo por defecto del
  indice lee `packetBudgetTokens` de la politica (`16000`) y se corrigio la
  alerta de `packetBudgetTokens` para que otro warning no la suprima; un
  presupuesto explicito o derivado que sigue excedido tras la poda emite
  warning visible. `scripts/context-cost.mjs` registra los defaults y acepta
  `--reserve-tokens`, `--budget-ratio` e `--index-budget`.
- **Tests deterministas nuevos:** `tests/context-wave-budget.test.mjs`,
  `tests/context-wave-compression-tiering.test.mjs` y
  `tests/context-wave-memory-isolation.test.mjs` -> **14 pass, 0 fail**
  (`node --test` sobre los tres archivos; Windows, Node v26.8.1). Fixture
  reproducible de paquete (12 entradas de 3000 B): **10423 estTok antes,
  5637 despues con `compress: true` (delta -4786, -45.92%)**; fixture de
  indice (40 skills advanced, techo 400): **3599 estTok sin recortar,
  400 acotado con 5/42 entradas y warning de techo (-88.89%)**; ambos
  cubren antes/despues con `compareContextCost`. Tambien cubren el orden de
  tiers de la poda, el orden de warnings con otro aviso presente, los tiers
  activo/archivo del worklog, el aislamiento de logs locales por proyecto y
  los namespaces derivados puros de identidad de proyecto sin enrolamiento,
  sin binario y sin spawn de VantaDB.
- **Suites focalizadas (15 archivos: 3 nuevos + 12 existentes):** contexto,
  `packet-budget`, `context-explain`, `context-measure`,
  `context-workspace-degradation`, `cli-context-parity`,
  `worklog-rotation`, `memory-rules` y drift de docs -> **135 pass, 0 fail**
  (`duration_ms 110763.88`). Tanda adicional
  `core-perf-context-structure` + `taskdoc-planrun-context` + `cli-audit` ->
  **27 pass, 0 fail**; `feynman-wave-scorecard` -> **3 pass, 0 fail**.
- **Chequeos:** `eslint` focalizado sobre los archivos tocados -> exit 0;
  `npm run typecheck:core` -> exit 0; `node scripts/generate-docs.mjs --check`
  -> documentacion al dia; `node scripts/check-doc-claims.mjs` -> ok.
  `npm run lint:suite` -> 0 errores (2 warnings preexistentes ajenos);
  `npm run lint:core` -> 1 error ajeno en `src/core/doctor.mjs:20` (import
  restringido de otro carril, no tocado en esta ola).
- **Limites honestos (actualizados 2026-12-31):** el A/B real con modelo pago
  se ejecuto despues en [real-token-ab-2026-12-31.md](real-token-ab-2026-12-31.md):
  12 sesiones OpenCode v2.7.0 con `openrouter/deepseek/deepseek-v4.1-flash-1214`,
  gasto total USD 0.037, 3fde81a8 primer request -39.85% y 9e465b01
  compresion -8.09% en sesiones limpias 2/2 pasos (con un outlier de 5 pasos);
  la compresion solo se ejercito con un servidor MCP de fixture porque el
  CLI/MCP publico no expone `compress`, y los presupuestos siguen con
  evidencia determinista offline. VantaDB permanece congelado y opcional: no se probo
  `memory_recall` ni pools globales contra un backend real; los tests de
  namespace son funciones puras y la documentacion mantiene que el namespace
  no es ACL. `src/mcp/server.mjs` no se toco (sin cambios de schema MCP en
  esta ola).

### Estabilizacion tecnica final (tarea 799, 2026-12-21)

- **Suite completa:** `npm test` -> exit 0; salida literal del reporter:
  `tests 3589`, `pass 3587`, `fail 0`, `cancelled 0`, `skipped 2`
  (Windows, Node v26.8.1, `--test-concurrency=4`; los 2 skips son wrappers
  POSIX del gate no ejecutables en win32). Cero flakes declarados. El
  `duration_ms` y el log crudo de la corrida sobre HEAD quedan adjuntos en
  `.scopegrain/evidence/f6-suite-doctor-literal-output-r2.md` y
  `.scopegrain/evidence/f6-suite-doctor-full-suite-r2.log`.
- **Estabilizacion aplicada (solo tests y docs):**
  `tests/pbt-support.mjs` sustituye a `fast-check` por un generador
  determinista local (semillas y `numRuns` fijos; falla si el predicado
  devuelve no-booleano o Promise); `tests/api-scan-cache.test.mjs` inyecta
  reloj en lugar de dormir; `tests/gate-bridge-hardening.test.mjs` usa el
  seam `evaluateAll` con deadline amplio para sus 9 rutas reales (el
  recubrimiento CLI extract+emit de >8 rutas queda declarado como limite:
  se cubre por seam de modulo y por CLI en los subcasos 1/644(2)/3);
  `tests/task-registry-coherence.test.mjs` sondea ctime hasta que avanza
  con timeout acotado antes de reescribir; `docs/internal/legacy-rules-mapping.md`
  (ES/EN) regenera la tabla lazy desde el arbol real;
  `tests/foundation.test.mjs` refleja `docs/ecc-agents-skills-inventory.json`
  en `package.json` y `tests/cli-modularization.test.mjs` cuenta lineas de
  contenido (sin el salto final).
- **Limite de entorno declarado:** el `node_modules` del repo esta vacio;
  esta corrida resolvio las dependencias runtime de MCP (`zod`,
  `@modelcontextprotocol/sdk`) desde el `node_modules` padre de la
  maquina. Los PBT ya no requieren `fast-check` ni devDependencies, pero
  un clon limpio necesita `npm ci` o esas dependencias runtime instaladas
  para el carril MCP.
- **Escala 10k y retencion:** `node --test
  tests/tasks-registry-scale.test.mjs tests/journal-retention.test.mjs
  tests/telemetry-retention.test.mjs tests/journal-derived-gc.test.mjs
  tests/worklog-rotation.test.mjs` -> exit 0: 43 tests, 43 pass, 0 fail,
  0 skipped; el registro de 10k tareas y el de planes pasan sin relecturas
  en caliente (hits/misses deterministas; ratio 10k/1k bajo la cota 40).
  Duracion literal y verify-run enlazado en la evidencia r2.
- **Retencion por defecto revisada:** `policy/operation-limits.json`
  mantiene `journalRetention` y `derivedGc` con TTLs `null`: por defecto
  nada se purga, el journal archiva intacto y nunca borra evidencia
  (`journal-retention.test.mjs`, `journal-derived-gc.test.mjs`); sin
  politica explicita `src/telemetry/retention.mjs` devuelve `null` y no
  purga (`telemetry-retention.test.mjs`); la rotacion de worklogs deriva
  `maxActiveLines = 1000` (`worklog.MAX_TAIL`) y TTL de sesion de
  `budgetDefaults.maxDurationMinutes` (120 min)
  (`worklog-rotation.test.mjs`). Sin cambios de policy: los defaults
  revisados son los seguros.
- **Doctor:** tras `node bin/scopegrain.mjs update --project . --apply` y
  `node bin/scopegrain.mjs update --project . --reconcile --apply` (solo
  estado local ignorado; 0 cambios trackeados),
  `node bin/scopegrain.mjs doctor --project .` -> `status:
  needs-attention`, summary `{ok:47, warnings:10, failures:0}`. Los 10
  warnings declarados son: `rule-lint` (27 advisories),
  `docs-cli-drift` (referencias/conteos historicos),
  `agentshield-diagnostic` (informativo), `verification-evidence`
  (167 legacy), `review-independence` (94 legacy),
  `discovery:SCAN_TRUNCATED`, `discovery:SCAN_PARTIAL_DEPTH`,
  `manifest fingerprint changed since init` (reparacion sugerida
  `init --project . --repin --apply`), `stale decision:
  discovery.fingerprint` y `stale decision: verification.commands`.
  En esa corrida historica `update --reconcile` no re-pino discovery
  (`changedDiscovery:true`, `discoveryDiff.stale:true`); desde la tarea 804
  `update --reconcile` si ejecuta el re-pin.
- **Fuera de `npm test`:** `npm --prefix viewer test` -> 41 archivos, 436
  tests pass; `node --test tests/eval/golden.test.mjs
  tests/eval/*.test.mjs` -> 40 pass; `node scripts/generate-docs.mjs
  --check` -> documentacion generada al dia. Verificaciones enlazadas en
  la evidencia r2.

### Benchmark minimo interno (tarea 432, 2026-12-12) - primera corrida real, executor simulado declarado

El benchmark pareado v1 sigue bloqueado (arriba). La tarea 432 define y
ejecuta ya su version minima interna en `eval/benchmarks/mini/`: 6 tareas
pequenas congeladas (3 `bugfix`, 3 `feature`), cada una en dos workspaces
temporales separados — `baseline` (fixture plano) y `harness` (fixture +
`scopegrain init --defaults --apply`). El runner, nunca el executor,
decide el PASS (aceptacion exit 0 + ficheros protegidos intactos por
SHA-256) y mide tambien el fallo prístino de cada fixture.

Comando exacto de repeticion:

```powershell
node eval/benchmarks/mini/runner.mjs run --executor reference --out eval/benchmarks/mini/results.json
node --test tests/eval/benchmark-mini.test.mjs   # 10 pass, 0 fail (44.4 s en la primera corrida)
```

Primera corrida real (2026-12-12, ventana 02:55:49–02:56:14 UTC, Node
v26.8.1, Windows); el JSON crudo queda archivado en
`eval/benchmarks/mini/results.json`:

| Medicion literal (metodo) | `baseline` | `harness` |
| --- | --- | --- |
| PASS verificado por el runner (aceptacion + protegidos) | 6/6 | 6/6 — pareado `bothPass: 6` |
| Intentos / rework (`attempts`, `rework = attempts − 1` reportados por el executor) | 6 / 0 | 6 / 0 |
| Material disponible al arrancar el executor (prompt + bytes de todos los ficheros del workspace) | 446–651 B/tarea, 3370 B total | 1 979 059–1 979 280 B/tarea, 11 875 090 B total (domina el snapshot de `init`) |
| Estimacion de tokens de ese material (`ceil(bytes/4)`, declarado, no medido) | 844 total | 2 968 775 total |
| `init` de Scopegrain (reloj de pared, solo harness) | — | 2 949–4 298 ms/tarea, 19 723 ms total |
| Tokens reales del executor | `null` / `unavailable` en los 12 runs | `null` / `unavailable` en los 12 runs |

Limites honestos: el executor local es una **referencia determinista
simulada** (`deterministic-simulated`, `model: null`) que aplica las
soluciones declaradas del corpus — sustituye a un modelo y no mide
correccion, productividad ni calidad de salida de ningun modelo, con o
sin disciplina Scopegrain; ese paso es el benchmark v1 con modelo real.
La estimacion de tokens mide material **disponible**, no leido ni
consumido. El `rework: 0` de ambos brazos es resultado de construccion
de la referencia (una sola aplicacion), no una comparacion. Son 6
tareas-fixture en una maquina; las duraciones son una unica pasada.
Sin red ni participantes externos: el piloto externo sigue en su tarea
propia. Procedimiento completo y limites en
[`eval/benchmarks/mini/README.md`](../../eval/benchmarks/mini/README.md).

### Benchmark pareado v1/v2 (2026-12-17) — corridas reales, resultado saturado

Ultima corrida canonica por comando y fecha (crudo versionado en
`eval/benchmarks/`, nunca editado a mano):

```text
node eval/benchmarks/v1/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v1/results.json   # 2026-12-17
node eval/benchmarks/v2/runner.mjs run --executor eval/benchmarks/v1/executors/opencode.mjs --confirm-spend --out eval/benchmarks/v2/results.json   # 2026-12-17
node eval/benchmarks/v2/analyze.mjs --results eval/benchmarks/v2/results.json                                                                      # 2026-12-17
```

- **v1:** 30 escenarios x 2 brazos = 60 corridas; exito **30/30 en `harness`
  y 30/30 en `baseline`**. La saturacion no permite publicar juicio de
  superioridad; solo quedan registrados los deltas pareados de tokens e
  iteraciones.
- **v2:** 10 escenarios x 2 brazos x 3 repeticiones = 60 corridas; mismo
  resultado saturado (30/30 por brazo) y los IC bootstrap de tokens,
  iteraciones y duracion cruzan cero.
- Modelo `subq/subq-savant-1.4` con OpenCode v2.3.2. La identidad del
  executor se atestigua en la cabecera del executor y el entorno del host,
  no se embebe en `results.json`.
- **No se publica ningun claim de mejora:** son corridas reales saturadas
  para ese modelo y corpus. Detalle y limites en
  [`eval/benchmarks/v2/REPORT.md`](../../eval/benchmarks/v2/REPORT.md).

El estandar de medicion (principios, instrumentos por dimension y regla de
«sin claim») vive en [`eval/benchmarks/README.md`](../../eval/benchmarks/README.md).

### Benchmarks propios B2/B4/B5 (2026-12-18) — instrumentos nuevos

Tres instrumentos propios completan la tabla dimension -> instrumento del
programa de medicion. Los tres tienen tests unitarios que no llaman al
modelo; solo B2 necesita un modelo para su corrida real.

- **B2 · Continuidad multi-sesion** (`eval/benchmarks/continuity/`): tres
  sesiones interrumpidas por corrida. La sesion 1 enuncia un requisito
  oculto dentro de un brief largo; las sesiones 2 y 3 deben reanudar desde
  disco y aplicarlo. Brazos `harness` (`.scopegrain` reanudable) y
  `baseline` (solo ficheros); el runner decide el exito por aceptacion
  final y ficheros protegidos, y tras cada segmento registra un checkpoint
  determinista de lo persistido. Metricas: exito final, tokens,
  iteraciones, duracion y retrabajo (lecturas/reescrituras repetidas,
  cota inferior declarada). Piloto real del 2026-12-18 con 1 escenario x 2
  brazos x 1 repeticion: ambas corridas exitosas (saturado, sin claim);
  detalle y limites en `eval/benchmarks/continuity/REPORT.md`.
- **B4 · Evidencia reproducible** (`eval/audit/evidence-audit.mjs`):
  auditoria de solo lectura del registro real de tareas. Salida JSON
  determinista + markdown; nunca es gate (exit 0 salvo error de entrada).
  Cifras de esta maquina el 2026-12-18: 822 tareas legibles, 1110 checks de
  verificacion, 20 atados a un `verify-run` ejecutado (1.8% del total,
  100% de las 20 referencias resueltas como comprometidas, 0 invalidas),
  417 revisiones registradas frente a 215 legacy (66.0%), y 190 tareas sin
  `verification` ni `review`. El limite: mide el registro local, que no
  viaja con un clon, y no prueba reproducibilidad de comandos documentados.
- **B5 · Eficiencia de contexto** (`eval/benchmarks/context/measure.mjs`):
  mide `estTok` del indice eager y del paquete de inicio por perfil
  (`minimal`/`core`/`full`) y por seccion, con las APIs existentes
  (`resolveEccSelection`, `catalogFiles`, `assembleContextPacket`) y el
  estimador local `utf8-bytes/4`. Techos declarados: 7000 intake (revisado
  desde 5000 por decision del owner 2026-12-21) y 16000 indice; superarlos
  produce un aviso explicito, nunca un recorte silencioso. Catalogo real (507
  entradas, 37 alias): indice 1421 / 13741 / 62967 estTok; `full` supera el
  techo y con presupuesto de 16000 queda en 15853 estTok con 123/507 entradas.
  Paquete de inicio en un proyecto de fixture: 992 / 1038 / 1103 estTok por
  perfil; en ESTE repositorio, 6821 / 6866 / 6933 estTok por perfil, dentro
  del techo revisado de 7000. El limite: es una heuristica de tokens, no el
  tokenizador del proveedor.

### Piloto nativo de OpenCode V2 (2026-11-23) — validado en una sesion real (self-run)

Ejecucion sobre `opencode v2.3.2` real (distribucion `@opencode/cli`,
node v26.8.1, Windows 10.0.26200) en este proyecto, commit `fd347dd`, mas
un fixture aislado `%TEMP%\opencode\sg-oc-cert` creado y borrado en la
misma sesion. La evidencia proviene del binario instalado, no de fixtures
de test.

| Paso del procedimiento | Resultado observado |
| --- | --- |
| 1. Preparacion aislada | `host activate --host opencode --apply`: 89 destinos `create`, 0 conflicto, 1 `skipped` (fusion manual de `opencode.jsonc`). El fixture aislado con `hosts:["opencode"]` dio el mismo resultado y se uso para los pasos 5 y 6 |
| 2. Descubrimiento (skills y subagentes) | 15/15 subagentes `scopegrain-*` resueltos por `opencode debug agents`; 74 IDs de skill `scopegrain-*` visibles: 44 desde `.opencode/skills` y 30 que solo existen como puentes de comando proyectados por Antigravity bajo `.agents/skills` |
| 2. Descubrimiento (comandos) | `/scopegrain-status` ejecutado en el composer TUI: expandio limpio el puente de alias (`status` → `report-status`, snapshot `69e32254…33e2` verificado contra `catalog.json`, loader `scopegrain context` disponible). El autocompletado de `/` quedo topado por la TUI (lista de ~10), asi que el conteo de los 30 archivos de comando (observado 2026-11-23) no se enumero en pantalla: lo verificado es el despacho real |
| 3. Invocacion | skill `scopegrain-unified-review` cargada en vivo — el `skill` tool reporto el base dir `.../.opencode/skills/scopegrain-unified-review`, probando precedencia; `scopegrain_status`, `scopegrain_catalog_list` y `scopegrain_list_tasks` invocados por MCP |
| 4. Denegaciones | en `scopegrain-reviewer` los tools `edit` y `shell` no existen en el contexto del hijo (no piden aprobacion: no estan) y las importaciones `fs`/`child_process` fueron denegadas por el loader; las seis tools de escritura local de Scopegrain y los escritores MCP de notion/todoist/tui/chrome-devtools/playwright/argus siguen alcanzables |
| 5. Interrupcion y reanudacion | en el fixture: tarea `6897a2f6…9e7d` (PLAN, revision 0) y sesion `adfc2adb…ff94` (limite 20). Se registro 1 operacion (`used=1`, `revision=1`). Un append con revision vieja fallo con `REVISION_MISMATCH` y una accion `edit` en PLAN con `SESSION_ACTION_DENIED`; en ambos casos el archivo de sesion quedo **byte-identico** (sha256 `91743f93…45a6`). Dos `session resume` seguidos devolvieron `used=1`, `remaining=19`, sin volver a escribir el archivo; `task show` mantuvo PLAN/revision 0 con historial de un solo evento `created` |
| 6. Limpieza | `uninstall --project <fixture> --apply`: 235 archivos borrados, 103 directorios retirados, 0 issues, 2 `leftBehind` divergentes. El sha256 de `~/.config/opencode/opencode.json` quedo **identico antes y despues** (`E8C00D62…428A`) y no aparecio ningun artefacto `scopegrain`/`sg-oc-cert` en el arbol de configuracion global; el fixture se borro completo (0 archivos restantes) |
| 7. Evidencia | este registro mas las tablas de esta seccion |

Conteos literales observados (2026-11-23): `scopegrain_status` → `ok=30, warnings=4,
failures=438`; catalogo → 132 entradas y 32 alias; tareas → 76 registros y
0 malformadas; `scopegrain_mcp_inventory` → 33 tools, 27 `read-only` y 6
`local-write` (`next_task`, `task_meta`, `task_disposition`, `memory_add`,
`goal_create`, `goal_transition`).

Hallazgo del paso 6: `uninstall` deriva su conjunto de borrado de la
configuracion **actual**, no del journal de lo generado. Al reducir
`hosts` a `["opencode"]` despues de `init`, sobrevivieron 532 propuestas
nativas de los hosts retirados, `CLAUDE.md` y el registro de tarea; hubo
que retirarlos en una segunda pasada manual. No es un fallo del camino
normal (init con el conjunto final de hosts) pero si un limite a documentar
antes de reutilizar un fixture entre hosts.

Pruebas ejecutadas junto a este piloto: `native-adapters`,
`host-activation`, `host-cli`, `doctor` y `docs-cli-drift` → 61 pass, 0
fail; `npm run test:smoke` → 215 pass, 0 fail. `doctor` conserva 438
fallos: 436 `generated` mas `upgrade` y `host-fragments`, todos por la
deriva `0.1.0 -> 0.1.1` de `.devin`/`.agents`; `opencode:v2` queda en
`89 ok, 0 pending, 0 divergent`.

| Bloque | Referencia | Evidencia observada (snapshot al 2026-11-24) |
| --- | --- | --- |
| Evidencia, relaciones formales y outcomes | `4a2f3e9` | 73 pass, 0 fail, 0 skipped |
| Gates, transiciones, acciones y sesiones | `9109755` | 111 pass, 0 fail, 0 skipped |
| Nueva interfaz CLI/MCP | Tanda focalizada | Exit 0: 31 pass, 0 fail, 0 skipped, 0 cancelled |
| Suite integral inicial | `npm test` | Exit 1: 520 pass, 1 fail, 0 skipped, 0 cancelled |
| Reparacion focalizada | `tests/review-corrections.test.mjs` | Exit 0: 12 pass, 0 fail, 0 skipped, 0 cancelled |
| Suite integral posterior | `npm test` | Exit 0: 522 pass, 0 fail, 0 skipped, 0 cancelled |
| Foundation focalizada manual | 18 archivos | Exit 0: 163 pass, 0 fail, 0 skipped, 0 cancelled |
| Foundation integral inicial | `npm test` | Exit 1: 505 tests reportados, 501 pass, 4 fail, 0 skipped, 0 cancelled |
| Foundation diagnostico | 4 archivos del intento fallido | Exit 0: 126 pass, 0 fail, 0 skipped, 0 cancelled |
| Foundation integral serial | `npm test`, un archivo a la vez | Exit 0: 536 pass, 0 fail, 0 skipped, 0 cancelled |
| Workspace compatibilidad inicial | 4 archivos, antes del endurecimiento final | Exit 0: 47 pass, 0 fail, 0 skipped, 0 cancelled |
| Workspace focalizada final | `tests/workspaces.test.mjs` | Exit 0: 25 pass, 0 fail, 0 skipped, 0 cancelled |
| Journal compatibilidad inicial | Journal, workspace y bootstrap | Exit 0: 66 pass, 0 fail, 0 skipped, 0 cancelled |
| Journal focalizada final | `tests/journal.test.mjs`, tras revision | Exit 0: 29 pass, 0 fail, 0 skipped, 0 cancelled |
| Proyeccion MCP interna | Proyeccion y MCP in-memory, 2026-11-16 | Exit 0: 28 pass, 0 fail, 0 skipped, 0 cancelled |
| Recuperacion explicita del journal | 5 archivos del plan, 2026-11-16 | Exit 0: 83 pass, 0 fail, 0 skipped, 0 cancelled |
| Seam estricto del journal (Task 1) | 3 archivos del plan, 2026-11-16 | Exit 0: 74 pass, 0 fail, 0 skipped, 0 cancelled |
| Contratos de datos de captura (Task 2) | 1 archivo del plan, 2026-11-16 | Exit 0: 9 pass, 0 fail, 0 skipped, 0 cancelled |
| Store de capturas tipado (Task 3) | 3 archivos del plan, 2026-11-16 | Exit 0: 60 pass, 0 fail, 0 skipped, 0 cancelled |
| CLI capture create/show (Task 4) | Gate enfocado de 8 archivos, 2026-11-16 | Exit 0: 121 pass, 0 fail, 0 skipped, 0 cancelled |
| Integral capturas CLI | `npm test` serial, 2026-11-16 | Exit 0: 673 pass, 0 fail, 0 skipped, 0 cancelled |
| Ownership spec V2 tras revision | Gate focalizado de 3 archivos, 2026-11-16 | Exit 0: 35 pass, 0 fail, 0 skipped, 0 cancelled |
| Integral ownership spec core | `npm test` serial, 2026-11-16 | Exit 0: 699 pass, 0 fail, 0 skipped, 0 cancelled |
| CLI spec owned y UTF8 | Gate focalizado de 4 archivos, 2026-11-16 | Exit 0: 97 pass, 0 fail, 0 skipped, 0 cancelled |
| Integral CLI spec/UTF8 | `npm test` serial, 2026-11-16 | Exit 0: 770 pass, 0 fail, 0 skipped, 0 cancelled |
| Ownership design/outcome, gate inicial | 10 archivos, 2026-11-17 | Exit 1: 195 tests, 191 pass, 4 fail, 0 skipped, 0 cancelled |
| Ownership design/outcome, fixtures corregidos | 2 archivos nuevos, 2026-11-17 | Exit 0: 43 pass, 0 fail, 0 skipped, 0 cancelled |
| Ownership design/outcome, snapshots tras rollback | 1 archivo, tras revision | Exit 0: 20 pass, 0 fail, 0 skipped, 0 cancelled |
| Integral ownership design/outcome | `npm test` serial, 2026-11-18 | Exit 0: 813 pass, 0 fail, 0 skipped, 0 cancelled |
| Ola de ampliacion Scopegrain | Gates focalizados por bloque, 2026-11-17 | Lifecycle 22; semantic 24; hosts 28+42; journal-update 131; productores 15; hardening 229 pass + 4 todo (luego wave-3: 501 pass); viewer API 9; owned plans 19; owned workspaces 53; owned tasks 60; owned sessions 19; owned approvals 32+135; CLI wave-2 152; minors-a 22; journal-wedge 178; utf8-wave3 501 |
| Remediacion FMEA F-01..F-07 | Wave Antigravity + gates focalizados, 2026-11-18 | locks 6/6; plans 7/7; paths+digests 16/16; verify+methodology 152/152; journal 38/38; workspaces 27/27 |
| Integral previa | `npm test` serial, 2026-11-18 | Exit 0: 1152 pass, 0 fail, 0 skipped, 0 cancelled |
| Integral actual (release v0.1.0 prep) | `npm test` serial (`ca27e26`), 2026-11-22 | Exit 0: 1411 pass, 0 fail, 0 skipped, 0 cancelled (831.6 s); `npm run test:smoke` 215/215 pass (43.2 s) |
| Integral tokens (estimacion + sesiones v2) | `npm test` serial, 2026-11-23 | Exit 1: 1440 tests, 1435 pass, 5 fail (4 inestables que pasan aislados; 1 pre-existente en `host-variants`, reproducible en `HEAD` limpio); gate focalizado 36/36; `cd viewer && npm run build` en verde |
| Conteo de suite tras auditoria | Auditoria integral read-only, 2026-11-24 | 1703 tests; ejecucion integral registrada el 2026-11-24 tras las olas de remediacion de la auditoria (0 fallos), superada por la evidencia posterior del roadmap |
| Visor (lint + typecheck + vitest + build + Chromium EN/ES) | `viewer/` + Playwright, 2026-11-22 | Exit 0: eslint 0, tsc 0, vitest 17/17 (5 archivos), build 816 ms; 30 vistas EN/ES sin errores ni overflow |
| E2E proyecto limpio + `npm pack --dry-run` | CLI global `scopegrain@0.1.0`, 2026-11-22 | Exit 0: inspect/investigate/init/workspace/doctor/structure/context/dist selftest/light CLOSE/formal SDD plan+waves/backup; tarball 978.9 kB (341 archivos) |
| Piloto MCP nativo aislado | Windows, servidor anunciado 0.9.0, 2026-11-16 | Exit 0: `passed-storage-only`; sin certificar embeddings ni anfitriones |
| Control nativo de embeddings | Modelo/runtime locales existentes, 2026-11-16 | Exit 1: `blocked-native-embedding-safety`; fase positiva aprobada, controles negativos fallidos |
| Piloto Devin Local (este repo) | Sesion fresca Devin, 2026-11-17 | 42 skills `scopegrain-*` + 15 subagentes auto-cargados; MCP `scopegrain` activo desde `.devin/mcp_config.json`; `scopegrain_status` invocado: doctor con 16 checks y catalogo de 130 entradas integro por hash |
| Piloto Antigravity (este repo) | Sesion Antigravity, 2026-11-18 | `host activate --surface app-cli --apply` genero 86 archivos `.agents/`; la sesion consumio las proyecciones y ejecuto un FMEA multi-agente que reporto 7 hallazgos (F-01..F-07), todos corregidos |
| Piloto nativo Antigravity App/CLI (este repo) | Sesion fresca Antigravity, 2026-11-19 | 72 skills `scopegrain-*` y 15 subagentes auto-descubiertos desde `.agents/`; MCP `scopegrain` activo desde `.agents/mcp_config.json` con 18 herramientas read-only; `scopegrain_status` y `scopegrain_catalog_list` invocados en vivo (doctor `needs-attention` solo por `AGENTS.md`/`CLAUDE.md` deliberadamente divergentes y warnings `changedDiscovery`/`SCAN_PARTIAL_DEPTH`; catalogo de 130 entradas integro por hash); el subagente `scopegrain-reviewer` carecio de herramientas nativas de escritura/shell pero conservo `call_mcp_tool` hacia otros servidores MCP globales |
| Piloto nativo OpenCode V2 (este repo + fixture) | Sesion fresca `opencode v2.3.2`, 2026-11-23 | 15 subagentes y 44 skills desde `.opencode/` (74 IDs visibles tras deduplicar contra `.agents/skills`, con `.opencode/skills` ganando precedencia); `/scopegrain-status` expandio en el composer TUI; MCP `scopegrain` con 33 tools (27 read-only, 6 local-write) y `scopegrain_status`/`catalog_list`/`list_tasks` invocados en vivo; el rol read-only bloqueo `edit`/`shell` por ausencia de tool y dejo alcanzables los escritores MCP externos; interrupcion/reanudacion sin repetir efectos ni duplicar contador (archivo de sesion byte-identico); limpieza sin rastros globales (sha256 de `~/.config/opencode/opencode.json` sin cambios) |
| Primera ejecucion CI | GitHub Actions `verify.yml` manual, run 44391417084, 2026-11-18 | Exit 0: ~3.6 minutos por job, medido sobre la forma de 2 jobs vigente en esa fecha; es referencia historica, no la baseline de la forma actual. La forma actual es distinta: `verify.yml` tiene 4 jobs (`test`, `audit`, `package`, `viewer`) y `release.yml` anade `publish`. Para esa forma hay proxy local medido el 2026-12-12 (tarea 453) e instrumentacion CI para publicar el primer run real de GitHub: ver la seccion «Tiempos CI de la forma actual de 4 jobs» tras el gate de cobertura. Todavia no se cita ningun run de GitHub de la forma de 4 jobs como medido |
| Verificacion VantaDB FIND-681..684 + modelo + hardening env | `vantadb-server 0.9.0` (sha256 `2d1d2e87…`), 2026-11-23 | Exit 0: probe `--probe` con `model_present:true`, `fallback:false`, `status:Ready`, `vector_search:true`, provider `ollama`, runtime `Performance`; `vantadb recall --scope agent` devolvio 3 worklogs reales de `l1/scopegrain` (modo `keyword`); VB-6 verificado en el gate congelado (`passed-functional-embeddings`: `embed_texts` estricto rechaza -32603, `memory_put` persiste `fallback:true`+`warning` sin vector); auditoria de codigo confirmo `dedup_policy` publicado (-32602 en valor invalido), allowlists `VANTADB_MCP_STRICT_PROFILE`/`VANTADB_MCP_ALLOW_TOOLS` (-32601 pre-efectos) y provider fail-closed con 0 egress; hardening spawn-env pineado (`ALLOW_TOOLS` de 8 tools, `DEDUP_POLICY=off`, `STRICT_EMBEDDINGS=true`, `INJECT_NAMESPACES=l1/,l3/`) cubierto por `vantadb-runtime.test.mjs` (54/54) |
| Pilotos en anfitriones/superficies restantes | Pendientes | Ninguna otra superficie de la matriz de soporte tiene piloto nativo en sesion real |

Logs locales conservados en `.scopegrain/verification/organic-sdd/`:
`c2d1-green-final.log`, `c2d2-green-final.log`, sus RED causales y diffs
completos. Estan ignorados por Git; no acompanan automaticamente un clon.
La salida completa de la tanda CLI/MCP esta en
`.scopegrain/verification/publication-cli-mcp-1794188607.log`, tambien
ignorada y no incluida automaticamente en un clon publico.
La integral inicial, la reparacion focalizada y la integral posterior estan,
respectivamente, en `.scopegrain/verification/publication-full-suite-1794189732.log`,
`.scopegrain/verification/publication-review-corrections-1794190234.log` y
`.scopegrain/verification/publication-full-suite-recheck-1794190295.log`.
Estos logs tambien permanecen ignorados y no acompanan un clon publico.

La tanda focalizada foundation fue ejecutada manualmente por el propietario;
su resumen esta en `.scopegrain/verification/scopegrain-foundation-owner-results.md`
y no registra versiones de Node/npm. La integral inicial y la reproduccion
de cuatro archivos estan en
`.scopegrain/verification/scopegrain-foundation-full-suite-1794250002.log` y
`.scopegrain/verification/scopegrain-foundation-four-file-repro-1794250596.log`.
La integral serial autorizada esta en
`.scopegrain/verification/scopegrain-foundation-serial-full-suite-1794255293.log`.
Estos archivos son locales, ignorados y no acompanan un clon publico.

La identidad de workspace se verifico por separado de foundation. La tanda
inicial cubrio workspace, CLI, foundation y config. La revision posterior
agrego invalidacion permanente de bindings obsoletos y comparaciones
`dev`/`ino` con BigInt. Sus cuatro regresiones fallaron antes del cambio;
la focalizada final aprobo 25 pruebas. Un filtro de help C2-E aprobo una
prueba en una ejecucion separada; no se suma a las otras tandas.
Los logs son `.scopegrain/verification/scopegrain-workspaces-green-final-1794257535.log`,
`scopegrain-workspaces-rework-red-1794258058.log`,
`scopegrain-workspaces-rework-green-final-1794258101.log` y
`scopegrain-workspaces-help-1794257497.log` bajo la misma carpeta.
No se repitio la integral de foundation ni se valido VantaDB con este bloque.

El kernel de journal se verifico con snapshots, reserva activa, carreras
create-to-noop, fallos de fuente/marcador, ACK idempotente y scopes all-of.
La revision encontro que una reserva activa sin indice podia parecer una
cola vacia. Tres regresiones de lectura fallaron antes de la correccion;
la focalizada final aprobo 29 pruebas. La tanda previa de compatibilidad
aprobo 66 pruebas y no se suma a la final. Los logs locales son
`.scopegrain/verification/scopegrain-journal-green-complete-1794262437.log`,
`scopegrain-journal-listing-red-1794263030.log` y
`scopegrain-journal-listing-green-1794263051.log` bajo la misma carpeta.
El RED inicial por modulo ausente se conserva separadamente en
`scopegrain-journal-red-1794261393.log`; no prueba fallos de comportamiento.
Este kernel sigue siendo interno y create-only: no activa escritores
publicos, recuperacion automatica, captura, CLI/MCP ni VantaDB. La reserva
incompleta se conserva hasta una reconciliacion explicita futura.
No se repitio la integral ni se ejecutaron pilotos nativos con este bloque.

El puente interno de proyeccion del commit `d5a23a5` se reviso y verifico
por separado mediante
`node --test --test-concurrency=1 tests/vantadb-projection.test.mjs tests/mcp.test.mjs`.
La ejecucion aprobo 28 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 19369.9938 ms. El log local es
`.scopegrain/verification/2026-11-16-vantadb-projection-green-1794801914.log`;
el RED inicial por modulo ausente permanece en
`.scopegrain/verification/scopegrain-vantadb-projection-red-1794264898.log`.
Estos logs estan ignorados y no acompanan automaticamente un clon.
Se verificaron scopes all-of, snapshots y chunks, respuestas MCP tipadas,
conflictos, respuestas perdidas, readback, lease y ACK local recuperable.
El transporte in-memory no certifica el ejecutable VantaDB, sus proveedores
de embeddings ni una base real. No se inicio un motor ni se repitio la
suite integral. Este bloque no activa escritores publicos ni captura.

La recuperacion explicita del journal se verifico por separado en Node.js
v26.8.1 mediante el gate acotado del plan:
`node --test --test-concurrency=1 tests/journal-recovery.test.mjs tests/cli-journal.test.mjs tests/journal.test.mjs tests/vantadb-projection.test.mjs tests/cli.test.mjs`.
La ejecucion aprobo 83 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 59222.3097 ms. El log local es
`.scopegrain/verification/2026-11-16-journal-recovery-rework-green-1794803352.log`.
El RED de la revision reprodujo cuatro fallos antes de la correccion en
`.scopegrain/verification/2026-11-16-journal-recovery-rework-red-1794803301.log`
y el RED inicial por exports ausentes esta en
`2026-11-16-journal-recovery-red-1794802852.log`; el gate intermedio de
79 pruebas y estas ejecuciones no se suman entre si ni a otras tandas.
La revision detecto dos defectos corregidos con regresiones: un lock
reemplazado por otro archivo con el mismo token (identidad `dev`/`ino`
distinta, comprobada ademas de token antes de unlink) y una restauracion
de indice que podia exceder `maxPendingOperations` sin un conteo acotado
de nombres del outbox antes de cualquier escritura.
La recuperacion aprobada preserva fuentes ausentes, parciales, coincidentes
o ajenas sin adoptarlas ni modificarlas; nunca crea un marcador de commit
a partir de bytes coincidentes. Limites: el lock sigue siendo cooperativo
y las comprobaciones de identidad/token no constituyen un unlink atomico
del sistema operativo; con puntero activo nulo el listado acotado no
detecta indices historicos ausentes, por lo que una pagina vacia no prueba
sincronizacion global. No se ejecuto la suite integral ni ningun proceso
nativo con este bloque.

El seam interno estricto `applyJournaledRecordCreation` (Task 1 del plan de
captura) se verifico por separado en Node.js v26.8.1 mediante
`node --test --test-concurrency=1 tests/journal.test.mjs tests/journal-recovery.test.mjs tests/vantadb-projection.test.mjs`.
La ejecucion aprobo 74 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 18901.9009 ms. El log local es
`.scopegrain/verification/2026-11-16-record-seam-green-1794804847.log`
y el RED por export ausente esta en
`2026-11-16-record-seam-red-1794804797.log`. Las regresiones cubren la
identidad congelada compartida, callbacks invalidos, noop inicial y noop
inyectado antes del preflight bajo lock, sin fuentes ni reserva. No se
suma al gate 83 ni a otras tandas; sigue siendo un seam interno sin
captura activada.

Los contratos puros de datos de captura (`src/core/capture-data.mjs` y los
schemas `capture`/`record-ownership`, Task 2 del plan) se verificaron por
separado en Node.js v26.8.1 mediante
`node --test --test-concurrency=1 tests/capture-data.test.mjs`.
La ejecucion aprobo 9 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 140.4566 ms. El log local es
`.scopegrain/verification/2026-11-16-capture-data-green-1794805218.log`
y el RED por modulo ausente esta en
`2026-11-16-capture-data-red-1794805181.log`. Son validadores puros: no
afirman persistencia, captura activada ni ownership probado. No se suma
al gate 74 ni a otras tandas.

El store tipado de capturas (`src/core/captures.mjs`, Task 3 del plan) se
verifico por separado en Node.js v26.8.1 mediante
`node --test --test-concurrency=1 tests/captures.test.mjs tests/capture-data.test.mjs tests/journal.test.mjs`.
La ejecucion aprobo 60 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 6693.1538 ms. El log local es
`.scopegrain/verification/2026-11-16-captures-rework-green-1794806444.log`
y el RED de rework con 16 aprobadas y exactamente 2 regresiones esta en
`2026-11-16-captures-rework-red-1794806425.log`. Esas regresiones
reprodujeron dos defectos antes del arreglo: `prepare` devolvia previews
sin validar destinos inseguros (ancestro archivo o junction) y `get`
podia leer la fuente actual con un binding ya revocado tras la ultima
lectura de snapshot. La ejecucion intermedia de 55 pruebas no se suma.
El store crea la nota y su sidecar en una operacion journal recuperable y
`get` exige prueba committed de dos eventos; a esa fecha no habia CLI,
captura automatica, recoleccion por anfitriones ni resolucion de
preferencia activa o verdad actual.

La superficie CLI `capture create|show` (Task 4 del plan) se verifico en
Node.js v26.8.1 con el gate enfocado final de 8 archivos:
`node --test --test-concurrency=1 tests/capture-data.test.mjs tests/captures.test.mjs tests/cli-captures.test.mjs tests/journal.test.mjs tests/journal-recovery.test.mjs tests/vantadb-projection.test.mjs tests/cli-journal.test.mjs tests/cli.test.mjs`.
La ejecucion aprobo 121 pruebas sin fallos, omisiones ni cancelaciones,
con salida 0 y duracion de 22355.7746 ms. El log local es
`.scopegrain/verification/2026-11-16-final8-green-1794807260.log` y el
RED previo (0 aprobadas, 7 fallos por comando desconocido) esta en
`2026-11-16-cli-captures-red-1794807224.log`. El gate incluye las pruebas
MCP existentes de proyeccion en memoria; no certifica conformidad nativa
ni global. `capture` es escritura manual tipada (vista previa por defecto,
`--apply` explicito, grants all-of del workspace); los productores
automaticos, la recoleccion por anfitriones y el backend nativo siguen
sin estar conectados. Los conteos de tandas previas (9, 60, 74, 83) no se
suman a este gate ni entre si.

Tras el gate enfocado se ejecuto una unica vez la suite integral autorizada
mediante `npm test`, que invoca
`node --test --test-concurrency=1 tests/*.test.mjs` en Node.js v26.8.1 y
npm 11.6.0. Aprobo 673 pruebas sin fallos, omisiones ni cancelaciones, con
salida 0 y duracion de 322695.5689 ms; el log completo esta en
`.scopegrain/verification/2026-11-16-integral-npmtest-1794807643.log`. Es
la referencia integral del bloque CLI de capturas, no un rerun del gate 121 ni una
certificacion de CI, ejecucion nativa o conformidad en anfitriones; los
conteos anteriores no se suman a ella.

El bloque de ownership de especificaciones V2 comparte validadores puros
y prueba de creacion con las capturas, sin alterar los escritores legacy.
La revision detecto la perdida de la guardia de tipo string de
`sourceHash`: el RED reprodujo la aceptacion indebida de un array antes
de restaurarla. El control causal esta en
`.scopegrain/verification/2026-11-16-ownedspec-hashguard-red-1794812682.log`
(8 pass, 1 fail); la tanda posterior a la revision aprobo 35 pruebas
sin fallos, omisiones ni cancelaciones, salida 0 y 4441.2723 ms, mediante
`node --test --test-concurrency=1 tests/record-ownership-data.test.mjs tests/capture-data.test.mjs tests/owned-specifications.test.mjs`.
Su log es
`.scopegrain/verification/2026-11-16-ownedspec-rework-green-1794812910.log`.
El gate inicial de 79 pruebas es anterior a esa correccion; los conjuntos
son distintos y sus conteos no se suman.

Tras la revision completa se ejecuto una unica integral con `npm test`
serial, Node.js v26.8.1 y npm 11.6.0: 699 pass, 0 fail, 0 skipped,
0 cancelled, salida 0 y 1354533.5285 ms. Es la referencia de ese bloque core.
El log completo, incluidas versiones y salida real, esta en
`.scopegrain/verification/2026-11-16-integral-npmtest-1794813511.log`.
Son 26 casos nuevos en los dos archivos de ownership, incluidos en las
699 pruebas, no adicionales a ellas. No hubo reintentos de la integral.
En ese bloque el store era opt-in y core-only; no habia CLI de specs con ownership,
protocolo mutable, productor automatico ni activacion nativa.
Esta integral no sustituye el gate nativo de embeddings bloqueado.

La ampliacion CLI posterior incorpora `specification create|show --owned`
sin cambiar el modo legacy por defecto. Un repro aislado previo confirmo
que `readInputFile` aceptaba un byte `0xff` dentro de `originalRequest`
y persistia U+FFFD en un artefacto legacy. Se corrigio el lector comun:
limite de bytes, roundtrip UTF8 exacto y luego parseo, sin prohibir U+FFFD
valido ni normalizar el texto. El repro esta en
`.scopegrain/verification/2026-11-16-cli-utf8-repro-1794815485.log`.
El RED inicial se conserva en
`.scopegrain/verification/2026-11-16-cli-owned-task1-red.log`: incluyo
un fallo de fixture por ruta reservada, corregido antes de GREEN, ademas
de los fallos de modo aun ausente y perdida UTF8. La expectativa de error
de un UUID desconocido se reconcilio con `OWNED_SPEC_NOT_FOUND` del core;
no se cambio el core para satisfacer el shorthand erroneo del plan.

El gate focalizado aprobo 97 pruebas, 0 fallos, omisiones o cancelaciones,
salida 0 y 60057.2735 ms:
`node --test --test-concurrency=1 tests/cli-utf8.test.mjs tests/cli-owned-specifications.test.mjs tests/cli-captures.test.mjs tests/cli-methodology.test.mjs`.
Su log completo esta en
`.scopegrain/verification/2026-11-16-owned-spec-cli-green-1794816091.log`.

Tras revisar todos los tests, fuente y documentacion, y una segunda
revision en contexto separado sin hallazgos que requirieran cambios,
se congelo el codigo y se ejecuto una unica integral `npm test` serial:
770 pass, 0 fail, 0 skipped, 0 cancelled, salida 0 y 510701.96 ms,
Node.js v26.8.1 y npm 11.6.0. El log crudo con versiones, comando, salidas
y codigo real es
`.scopegrain/verification/2026-11-16-owned-spec-cli-integral-1794816546.log`.
El chequeo de whitespace con `cr-at-eol` acotado al proceso termino
tambien con salida 0, sin escribir configuracion Git. No hubo reintentos,
filtros ni omisiones de la integral; la focalizada no se suma al total.
Estos logs son locales e ignorados, no acompanan automaticamente un clon.
Este bloque no activa productores automaticos, hooks, protocolo mutable
ni VantaDB nativo; tampoco repite ni sustituye el control de embeddings.

La ampliacion de ownership a designs V2 y reports de outcome incorpora
dos stores tipados y CLI opt-in, sin convertir los escritores legacy.
El getter de design valida el binding de spec desde los bytes probados;
el getter de outcome prueba el report presente, no su vigencia respecto
de la tarea mutable ni elegibilidad para ACCEPT. Los gates conservan esa
responsabilidad. La revision completa se realizo tambien en un contexto
separado, incluido el diff literal y los cuatro archivos nuevos.

El RED conductual de CLI termino con 23 tests, 4 pass y 19 fail, salida 1:
`.scopegrain/verification/owned-formal-task1-cli-red-20261117-041450-4162.log`.
El RED core de
`.scopegrain/verification/owned-formal-task1-core-red-20261117-041534-2777.log`
incluye rechazo de los nuevos kinds y fallo de carga por modulos ausentes;
ese fallo de carga no demuestra comportamiento de un store aun inexistente.

La primera tanda dirigida de diez archivos termino con 195 tests,
191 pass y 4 fail, sin omisiones ni cancelaciones, salida 1:
`.scopegrain/verification/2026-11-17-owned-formal-green-1794903811.log`.
Las cuatro expectativas de los fixtures suponian una fuente presente tras
un fallo de companion, pero el rollback existente retiro los archivos
creados en ese escenario. Corregir la expectativa de presencia no cambio
el kernel ni debilito la prueba de ownership. Una primera repeticion de
los dos archivos nuevos aun tuvo 41 pass y 2 fail por expectativas
estructurales restantes:
`.scopegrain/verification/2026-11-17-owned-formal-rerun-1794904101.log`.
Tras corregirlas, esos dos archivos aprobaron 43 pruebas sin fallos,
omisiones ni cancelaciones, salida 0:
`.scopegrain/verification/2026-11-17-owned-formal-rerun2-1794904138.log`.
Los otros ocho archivos no cambiaron ni se repitieron; no se presenta
la combinacion de esas ejecuciones como una unica tanda verde de 195.

La revision posterior preciso que el rollback es best-effort y que la
prueba no depende de su exito. Se agrego la comprobacion de ambos snapshots
y sus hashes tras el rollback del fixture. El unico archivo con aserciones
nuevas se repitio: 20 pass, 0 fail, 0 skipped, 0 cancelled y salida 0:
`.scopegrain/verification/2026-11-17-owned-formal-rework-1794904550.log`.

Con fuente y tests congelados, la unica integral final `npm test` termino
con 813 pass, 0 fail, 0 skipped y 0 cancelled, salida 0,
620603.4447 ms, Node.js v26.8.1 y npm 11.6.0:
`.scopegrain/verification/2026-11-17-owned-formal-integral-1794904701.log`.
El log conserva versiones, comando, stdout/stderr y `NPM_TEST_EXIT=0`.
La integral no tuvo reintentos, filtros ni omisiones; las tandas anteriores
no se suman a su total. Estos logs y los diffs privados estan ignorados
por Git y no acompanan automaticamente un clon. No se activaron
productores, hooks, anfitriones ni VantaDB nativo. La evidencia no
certifica otros sistemas operativos ni la version minima Node.js 22.

La ola de ampliacion siguiente (journal CAS mutable, cinco stores owned
mutables, lifecycle, descubrimiento semantico, activacion de anfitriones y
Hermes provisional, productores de capturas, endurecimiento UTF8 y MCP,
API local y visor React, empaquetado `scopegrain` y documentacion en
ingles) se verifico por bloques con gates focalizados y una revision
independiente del arbol combinado. La revision encontro dos defectos
mayores, ambos corregidos antes de la integral: el store owned de tareas
reconstruia su cadena escaneando `journal/operations` acotado por
`maxPendingOperations` (ahora sidecar mutable con `chain`, ops de dos
eventos); y una reserva de head seguida de un crash antes de escribir el
intent dejaba el journal sin via de recuperacion (`abandon-prepared` ahora
tolera el intent ausente verificando el digest del head). Doce hallazgos
menores se corrigieron o documentaron como limites aceptados.

Con el arbol combinado congelado se ejecuto una unica integral `npm test`
serial, Node.js v26.8.1 y npm 11.6.0: 1152 pass, 0 fail, 0 skipped,
0 cancelled, salida 0 y 6700935.6741 ms:
`.scopegrain/verification/2026-11-17-integral-npmtest-1794931090.log`.
Los gates focalizados por bloque no se suman al total. Hermes queda
provisional sin formato verificado; ningun piloto real de anfitrion se
ejecuto; VantaDB nativo sigue bloqueado por el control negativo de
embeddings. La evidencia no certifica Node.js 22 ni otros sistemas
operativos; el workflow manual ya completo su primera ejecucion remota con
exito (2026-11-18, ~3.6 minutos por job en la forma de 2 jobs vigente
entonces). La estructura actual de CI es otra: `verify.yml` tiene 4 jobs —
`test` (matriz Node 22/24 × ubuntu/windows), `audit` (bloqueante desde la tarea 440),
`package` (gate del tarball) y `viewer` (lint, typecheck, test y build) — y
`release.yml` anade un unico job `publish` que solo corre con un tag
`v*`. Las cifras de esta seccion siguen siendo de la ejecucion de
2026-11-18 (forma de 2 jobs); la medicion por job de la forma actual de
4 jobs es la tarea 453, en la seccion «Tiempos CI de la forma actual de
4 jobs» tras el gate de cobertura (proxy local medido el 2026-12-12 mas
instrumentacion para el primer run real, sin presentar lo local como
tiempo de GitHub).

Antes de este bloque de ownership se ejecuto una vez la receta privada de
piloto MCP nativo, con una
base nueva y datos sinteticos. El ejecutable instalado anuncio `vantadb
0.9.0`; el resultado fue `passed-storage-only`, salida 0. Cuatro eventos
inmutables y sus snapshots UTF8/BOM, binarios y vacios conservaron sus bytes
tras reiniciar el proceso. El proxy rechazo solicitudes sin credenciales
con 401 en ambas sesiones. Los registros observados no contienen vectores.
La ruta de modelo ausente fue deliberada: `StrictUnavailable` no prueba
que falten modelos en el equipo ni certifica recuperacion semantica.
El log es `.scopegrain/verification/2026-11-16-native-probe-1794808334.log`;
las respuestas crudas estan en
`.scopegrain/verification/2026-11-16-native-mcp-5a2e5113-1b51-41f7-a7b9-86a19526e666.json`.
La receta, base y evidencia son privadas e ignoradas; no acompanan un clon.
No se activo una integracion publica ni se modifico VantaDB; tampoco se uso
contenido real. Este piloto no se suma a las 673 pruebas de la suite.

La prueba funcional posterior uso pesos y runtime ONNX ya existentes,
copias propias y textos sinteticos. Con DLL valida pasaron generacion y
persistencia; el gate completo fallo con salida 1 porque, con DLL
deliberadamente ausente y modelos presentes, `capabilities` anuncio
`StrictUnavailable` pero `embed_texts` por defecto y el auto-embed de
`memory_put` devolvieron `fallback:false`, y se persistio un vector384.
La llamada con modelo explicito rechazo correctamente ese runtime ausente.
La activacion nativa automatica permanece bloqueada; no se aplico un
workaround ni se modifico VantaDB. Log privado:
`.scopegrain/verification/2026-11-16-embedding-probe-1794810035.log`;
respuestas:
`.scopegrain/verification/2026-11-16-native-embedding-46c95621-1f91-4eab-99bb-31839b70a884.json`.
Esta prueba no es un benchmark de recuperacion ni se suma a la integral.

El intento integral foundation reporto errores `UNKNOWN` en operaciones de
E/S y archivos de prueba abortados. El diagnostico registro un evento System
2004 de memoria virtual baja durante ese intento; no demuestra la causa
concreta de cada error ni una fuga de memoria. Se acoto el runner a un
archivo de test a la vez, sin omitir casos ni relajar controles. La
[documentacion de Node](https://raw.githubusercontent.com/nodejs/node/v26.8.1/doc/api/cli.md)
describe `--test-concurrency` (de `node --test`), y la
[documentacion de Microsoft](https://learn.microsoft.com/en-us/troubleshoot/windows-server/performance/troubleshoot-application-service-memory-leaks)
describe el evento 2004 y sus limites de diagnostico.

La regresion filtrada del script fallo antes de cambiarlo, como se registra en
`.scopegrain/verification/scopegrain-foundation-concurrency-red-1794255277.log`;
ese filtro no es una suite completa. El script por defecto de la suite es hoy
`node --test --test-concurrency=4 tests/*.test.mjs` (`test:serial` conserva la
variante serial con `--test-concurrency=1`).

La ejecucion integral serial de foundation duro aproximadamente 19 minutos
y 13 segundos.
El job `test` del workflow manual reserva 180 minutos tras observarse ~112
minutos en la integral serial local; su primera ejecucion remota (2026-11-18)
completo con exito en ~3.6 minutos por job. Los demas jobs declaran
presupuestos propios y mas cortos — `audit` 15, `viewer` 30 y `package`
90 minutos — y el job `publish` de `release.yml` reserva 90. El
presupuesto no es una medida: es un techo. Los tiempos por job de la
forma actual, con metodo y limites, estan en la seccion «Tiempos CI de
la forma actual de 4 jobs» (tarea 453); esos techos no se han medido en
GitHub para la forma de 4 jobs.

La integral inicial del bloque anterior fallo porque una prueba obsoleta
esperaba `INVALID_ARGS` para `catalog list --project`, opcion ya admitida;
el contexto sin configuracion devolvio `CONFIG_NOT_FOUND`. Se corrigio la
prueba y se anadio una regresion del snapshot del proyecto, sin cambiar el
runtime. La tanda focalizada y la integral posterior son ejecuciones
separadas.

Los checks y reviews sinteticos de fixtures prueban el mecanismo, no una
ejecucion nativa, identidad autenticada o un resultado real del producto.

Las siguientes tandas de pruebas/arranques se proponen al propietario para
ejecucion manual o autorizacion explicita. Las ejecuciones documentadas
arriba no autorizan automaticamente repetirlas.

## Entorno De Los Gates Historicos

Se ejecutaron las verificaciones con autorizacion expresa del propietario,
sin instalaciones, red, push ni cambios al proyecto de origen.
Entorno observado: Windows, Node.js v26.8.1 y npm 11.6.0. No se ha probado
todavia la version minima declarada (Node.js 22) ni otros sistemas operativos.

## Gate Historico De La Ampliacion Portable

Ejecucion registrada el 2026-11-07 (UTC). Evidencia local:
`.scopegrain/verification/final-gate/`.

| Comprobacion | Resultado observado |
| --- | --- |
| `npm test`, suite completa | Exit 0: 145 pass, 0 fail, 0 skipped, 0 cancelled |
| Smoke end-to-end del CLI y MCP | Exit 0: 41 comprobaciones correctas, 0 fallidas |
| Inicializacion en seco | Plan de 385 archivos; no se crea el workspace |
| Inicializacion aplicada, cuatro anfitriones | 385 archivos proyectados; no se activan raices nativas |
| Doctor y reinicializacion | `ready`; despues created 0, bytes de config/discovery preservados |
| DAG con dos tareas | Sucesora bloqueada hasta que su dependencia llega a CLOSE |
| Implementacion y verificacion del fixture | `node --test sum.test.mjs` ejecutado realmente, exit 0 |
| Evidencia y review | Verificacion con log real; review sintetica declarada, solo para probar el esquema |
| CAS y presupuesto | Revision obsoleta y operacion excedida rechazadas; resume con estado y uso reales |
| Siete tipos de artefactos | Bajo `.scopegrain/`, reviews en reports/reviews; no se crea docs/ |
| Catalogo y proyecciones | 111 recursos y fuentes de propuestas existentes en disco |
| Preferencias Git del fixture | Ignore anidado segun seleccion; `.gitignore` de raiz intacto |
| MCP con transporte real stdio | herramientas read-only mayoritarias; consultas de catalogo, workflow, plan, artefacto y sesion |

Archivos de evidencia:

- `npm-test-final-gate.log`: salida completa de la suite.
- `smoke-report.json` y `smoke.log`: comprobaciones del fixture.
- `smoke.mjs`: script de verificacion puntual, no parte del runtime.
- `node-version.txt` y `npm-version.txt`: versiones observadas.
- `project/.scopegrain/reports/sum-test-runner.log`: salida del test real
  del fixture; la ejecucion fue autorizada explicitamente, no iniciada por
  descubrir el script en el manifiesto.

El smoke registra una review con identificadores sinteticos. Valida
transiciones y dependencias, **no** demuestra revision independiente
automatica, identidad autenticada ni delegacion real dentro de un anfitrion.
El transporte in-memory tambien se comprueba en la suite; stdio se
comprueba adicionalmente en el fixture.

El gate de whitespace detecto terminadores/espacios finales en archivos
editados. Se normalizaron sin cambios de comportamiento y se comprueba
por separado; ese ajuste no se presenta como otra ejecucion de la suite.

Los pilotos de Devin Local, Antigravity App/CLI y OpenCode V2 fueron
validados en sesiones reales (self-run); esa validacion cubrio skills + MCP +
invocacion read-only. No se ejecutaron sesiones reales de Claude Code, Codex,
la superficie IDE de Antigravity, Hermes ni las demas superficies
proyectadas.
No se certifican las 197 skills originales archivadas, plugins externos,
aislamiento nativo, Node.js 22 ni otros sistemas operativos.
Los logs, fixtures y reviews operativos permanecen privados e ignorados;
no acompanan automaticamente a un clon.

## Historico de la primera base

La siguiente tabla corresponde a los commits iniciales, no al conteo actual.

| Comprobacion | Resultado observado |
| --- | --- |
| Primera corrida `npm test` | Exit 1: 72 pass, 1 fail, 0 skipped |
| Causa del fallo | La prueba de rechazo de flags omitio pasar `io` a `run`; no se cambiaron los controles del CLI |
| `node --test tests/cli.test.mjs` despues de corregir la llamada | Exit 0: 9 pass, 0 fail |
| Gate final `npm test` | Exit 0: 73 pass, 0 fail, 0 skipped |
| `--help` e `inspect --project .` | Exit 0; inspect informa gestor no confirmado sin asumir npm |
| `init --answers` sobre fixture vacio | Dry-run, sin escrituras del inicializador |
| `init --answers --apply` | Exit 0; 13 archivos nuevos |
| `doctor` del fixture | Exit 0, status ready, sin warnings |
| Repetir init con las mismas respuestas | Exit 0; created 0 |
| Crear, listar, consultar y transicionar tarea | Exit 0; PLAN revision 0 pasa a ACT revision 1 |
| Transicionar con revision antigua | Exit 1 esperado: REVISION_MISMATCH |

Evidencia local conservada en `tests/.tmp/verification/`: baseline
`npm-test.tap.log`, correccion `cli-tests-fixed.log`, gate
`npm-test-final.log` y logs `smoke-*.log`. El fixture se conserva en
`tests/.tmp/smoke-proyecto/`. Ambos destinos estan ignorados por Git:
la evidencia local no acompana automaticamente a un clon.

En esa primera base las pruebas MCP no conectaban un transporte.
La ampliacion incorpora las comprobaciones in-memory y stdio indicadas
en el gate historico descrito.

## Reproduccion

Los comandos siguientes permiten repetir las comprobaciones manualmente
o autorizar su ejecucion por un agente; la autorizacion no se infiere de
la mera presencia de esta guia.

## Requisito

```powershell
node --version   # se espera >= 22
```

El CLI no requiere dependencias. La suite completa necesita las dependencias
MCP declaradas: `@modelcontextprotocol/sdk` 1.32.2 y `zod` 4.6.7.
Sin ellas, `mcp.test.mjs` puede omitir sus casos opcionales con razon
documentada, pero `mcp-methodology.test.mjs` requiere esas dependencias;
no se promete una ejecucion completa de `npm test` sin ellas.

## Suite completa

Desde la raiz de Scopegrain:

```powershell
npm test
# equivalente serial:
node --test --test-concurrency=1 tests/*.test.mjs
# variante de desarrollo mas rapida (misma glob, concurrencia 2):
npm run test:fast
```

`npm test` serial sigue siendo el gate de release porque `prepack` lo ejecuta;
`test:fast` es una variante de desarrollo y no debe presentarse como el mismo
gate aunque cubra la misma glob de archivos.

## Verificacion por area (mas acotada)

Tandas Organic/SDD reproducibles. La tercera corresponde a la ejecucion
CLI/MCP focalizada indicada arriba; las demas son resultados por bloque,
no una nueva suite integral:

```powershell
node --test tests/evidence.test.mjs tests/formal-bindings.test.mjs tests/outcomes.test.mjs tests/structured-boundaries.test.mjs
node --test tests/methodology-gates.test.mjs tests/transition-methodology.test.mjs tests/workflows.test.mjs tests/sessions.test.mjs
node --test tests/cli-methodology.test.mjs tests/mcp-methodology.test.mjs tests/mcp.test.mjs
```

```powershell
node --test tests/paths.test.mjs      # contencion, traversal, symlinks
node --test tests/discovery.test.mjs  # stacks, limites, fingerprint
node --test tests/config.test.mjs     # contrato de config y respuestas
node --test tests/bootstrap.test.mjs  # plan, preflight, create-only
node --test tests/adapters.test.mjs   # fragmentos por anfitrion
node --test tests/tasks.test.mjs      # transiciones, CAS, evidencias
node --test tests/cli.test.mjs        # superficie CLI, JSON, exit codes
node --test tests/doctor.test.mjs     # doctor: contenido, templates, warnings
node --test tests/mcp.test.mjs        # opcional; requiere dependencias
node --test tests/catalog.test.mjs    # manifest, recursos y dependencias
node --test tests/workflows.test.mjs  # paquetes, perfiles y contexto
node --test tests/plans.test.mjs      # DAG y readiness
node --test tests/artifacts.test.mjs  # destinos y registros tipados
node --test tests/sessions.test.mjs   # CAS, politica y continuidad
node --test tests/versioning.test.mjs # defaults e ignores por categoria
node --test tests/native-adapters.test.mjs # puentes nativos propuestos
node --test tests/cli-workflows.test.mjs # grupos y aliases del catalogo
node --test tests/review-corrections.test.mjs # registros y limites
node --test tests/final-review.test.mjs # temporales, reloj y catalogo
```

Las pruebas de symlink se omiten con mensaje si Windows no permite crear
enlaces sin privilegio.

## Higiene de tests/.tmp (control de acumulacion)

`tests/.tmp` (y `tests/eval/.tmp` para la tanda eval opt-in) es espacio de
trabajo efimero e ignorado por git: cada test borra solo lo que crea. Los
residuos aparecen cuando un proceso muere antes de su limpieza (interrupcion
manual, crash, hijos matados en pruebas de recuperacion, bloqueos
transitorios de archivos en Windows). Para acotar esa acumulacion existe un
conserje best-effort en `tests/tmp-sweep.mjs` con este contrato:

- Procedencia por forma: solo son candidatos los directorios hijos directos
  cuyo nombre termina en guion mas exactamente seis caracteres
  `[0-9A-Za-z]` — la firma que `fs.mkdtemp` agrega a todo fixture creado
  via `makeTempDir` o `runScenario`. Nunca se tocan nombres no conformes
  (fixtures manuales como `humo-proyecto`), archivos sueltos, enlaces ni
  junctions.
- Puerta de edad de 24 horas sobre `max(mtime, birthtime)`: ningun fixture
  activo vive 24 horas, ni siquiera con suites paralelas solapadas, asi que
  un directorio envejecido es por construccion un residuo y nunca un
  directorio activo. La limpieza por test sigue siendo el contrato
  principal; el conserje solo acota residuos.
- Integracion automatica al cargar `tests/helpers.mjs` y
  `tests/eval/lib/driver.mjs`, regulada a una pasada por hora y host
  mediante el archivo testigo `.sweep-stamp`, silenciosa y jamas fatal
  (un fallo del conserje no puede romper una ejecucion de tests).
  Interruptor de apagado: variable de entorno `SCOPEGRAIN_TEST_TMP_SWEEP`
  con valor `off`.
- Uso manual, con vista previa por defecto (sin borrar) y aplicacion
  explicita; la puerta de edad es configurable:

```powershell
node scripts/sweep-tests-tmp.mjs
node scripts/sweep-tests-tmp.mjs --apply
node scripts/sweep-tests-tmp.mjs --apply --max-age-hours 1
```

Cota resultante: la acumulacion estacionaria queda limitada aproximadamente
a una ventana de edad de residuos en lugar de crecer sin limite. Verificado
con `node --test tests/tmp-sweep.test.mjs` (14 pass, 0 fail) y tandas
representativas de consumidores de helpers (16 pass, 0 fail).

### ENOSPC del 2026-11-26: estado de la investigacion

Hechos registrados (sin inferencia causal): la primera ejecucion integral
de la suite en la sesion del 2026-11-26 fallo con escrituras ENOSPC en
fixtures de bootstrap; la repeticion posterior paso 1894/1894 con el mismo
arbol y sin limpieza previa, y una tanda focalizada sobre las areas del
fallo (bootstrap/doctor/evidence, 33/33) tampoco reprodujo
(`.scopegrain/reports/enospc-repro-subset.log`). Al final de esa sesion
`tests/.tmp` acumulaba 1542666714 bytes en 11606 archivos y 10387
directorios, y el propietario lo borro por completo (evidencia:
`.scopegrain/reports/2026-11-26-tests-tmp-deletion.log`). Tras el borrado,
el disco del host reportaba unos 11,1 GB libres de 510,9 GB (~98% ocupado),
es decir presion de disco cronica del host independientemente de la suite.

Estado causal honesto: la causa raiz del ENOSPC NO esta establecida. La
suite verde posterior solo demuestra no-reproducibilidad en esa repeticion,
no confirmacion de ninguna hipotesis. Hipotesis abiertas, ninguna probada:
presion transitoria del host (disco casi lleno mas picos de escritura de la
propia suite o de otros procesos), acumulacion historica de residuos como
factor agravante, o agotamiento de otro recurso reportado como ENOSPC. El
control de acumulacion documentado arriba reduce un factor agravante
plausible; no pretende ser la correccion causal del ENOSPC. Reproducir el
fallo a demanda requeriria llenar el disco del host a proposito, accion
destructiva fuera de alcance.

Cobertura de regresion anadida (2026-12-01): `tests/enospc.test.mjs`
inyecta el fallo en `fs.writeSync` (la syscall que devuelve ENOSPC) y fija
el comportamiento fail-closed del journal en las cuatro ventanas de
escritura (reserva de head, intent, publicacion de fuente y marcador de
commit). No reproduce el ENOSPC real del host: simula el codigo de error en
el punto exacto de fallo, sin privilegios. La causa raiz sigue sin
establecerse.

Runbook operativo ENOSPC (sintesis; el procedimiento completo es el
canonico en [journal-recovery](../journal-recovery.md)): ante un
`ENOSPC` real durante una escritura journaled, el journal falla
cerrado en una de las cuatro ventanas fijadas por
`tests/enospc.test.mjs` —reserva de head (no persiste nada), intent
(head con operacion activa reservada), publicacion de fuente
(`unconfirmed`/`prepared` sin fuente) y marcador de commit (fuente
aplicada sin `commit.json`)— y las ventanas 2-4 bloquean escrituras
nuevas con `JOURNAL_RECOVERY_REQUIRED` hasta resolver la operacion
con `journal recover` (`abandon-prepared`; la secuencia consumida no
retrocede y los bytes ya aplicados se preservan). Si el append de
`checkpoints.jsonl` quedo truncado, `journal verify` lo reporta como
`checkpoints-file` malformado (`unterminated tail`) y aplica el
runbook de corrupcion. Secuencia de salida siempre:
`journal verify --fail-on-error` + `doctor` antes de declarar el
journal sano (la cobertura es inyeccion en `fs.writeSync`, no un
filesystem real agotado: ver `docs/known-limitations.md` n.º 16).

## Latencia de arranque del CLI

Metodo: `hyperfine` (o el minimo de N corridas temporizadas si no esta
disponible) sobre `node bin/scopegrain.mjs --version`, comparado con el
baseline `node -e 0` de la misma maquina. Medicion 2026-12-08 (Windows,
Node 26.8.1, maquina con carga concurrente): minimo 108 ms / mediana
139 ms frente a baseline minimo 63 ms / mediana 89 ms, es decir ~45-50 ms
de sobrecarga sobre arrancar Node en frio (parseo de modulos y CLI).

El arranque carga las familias de comandos bajo demanda (`src/cli.mjs`),
asi que un verbo one-shot solo paga el modulo despachado. La cifra es
indicativa y depende de la maquina: una regresion se detecta comparando
el minimo contra el baseline, no contra un numero absoluto.

Presupuesto: la sobrecarga (minimo del CLI menos minimo del baseline
`node -e 0`) no debe superar 100 ms en la maquina de referencia; por
encima de 200 ms sostenidos o de 2x el baseline se considera regresion
a investigar. Es un presupuesto documental medible con este metodo; su
enforcement como test automatico: `tests/startup-budget.test.mjs`
(tarea 403): el presupuesto local de referencia es 100 ms, mientras que
los runners compartidos de GitHub (`CI=true`) usan una tolerancia adaptativa
`max(180 ms, 2.5x baseline)` para absorber la varianza del runner
(observada 118-188 ms) sin debilitar el contrato local. Ese presupuesto
mide invocaciones individuales del CLI y
**no** los tiempos por job de CI de la seccion «Tiempos CI de la forma
actual de 4 jobs» (tarea 453): son conceptos separados y ningun tiempo
de aquella tabla valida ni viola este presupuesto.

## Humo de solo lectura (no escribe nada)

Desde la raiz de Scopegrain:

```powershell
node .\bin\scopegrain.mjs --help
node .\bin\scopegrain.mjs inspect --project .
```

Para el plan dry-run de `init` usar un fixture vacio pre-creado (sobre este
repo `init` terminaria en `PLAN_CONFLICT`, porque los `AGENTS.md`/`CLAUDE.md`
existentes difieren deliberadamente del contenido generado):

```powershell
mkdir .\tests\.tmp\humo-vacio
node .\bin\scopegrain.mjs init --project .\tests\.tmp\humo-vacio --answers .\examples\answers.json
```

Imprime el plan sin escribir nada.

## Humo con escritura (mutante, solo en fixture desechable)

Crear un proyecto vacio dentro de `tests/.tmp` y aplicar ahi, nunca sobre
un proyecto real ni sobre este repo:

```powershell
mkdir .\tests\.tmp\humo-proyecto
node .\bin\scopegrain.mjs init --project .\tests\.tmp\humo-proyecto --answers .\examples\answers.json --apply
node .\bin\scopegrain.mjs doctor --project .\tests\.tmp\humo-proyecto
node .\bin\scopegrain.mjs task list --project .\tests\.tmp\humo-proyecto
```

`examples/answers.json` selecciona `organic-sdd`. No usar creaciones V1
sin metadatos como si fueran validas en ese modo. Crear tareas con el
contrato apropiado o elegir `manual` explicitamente en respuestas de un
fixture nuevo; no modificar silenciosamente una configuracion existente.

Tambien se puede ejecutar `init` interactivo sobre el fixture (en una
terminal real): pregunta nombre, idioma, anfitriones, ruta de config y las
catorce rutas y ocho preferencias de versionado; muestra el plan y solo
escribe tras `yes` explicito.

## Humo del MCP (opcional, con dependencias instaladas)

```powershell
node .\src\mcp\server.mjs --project .\tests\.tmp\humo-proyecto --config ".scopegrain/config.json"
```

Debe quedar a la espera por stdio (protocolo MCP); cerrar con Ctrl+C.
El log de arranque va a stderr.

## Que reportar

- Salida completa de `npm test` (o de cada archivo acotado).
- Cualquier `FAIL`, `ERR` o skip inesperado.
- Para el humo: el JSON emitido por stdout y cualquier error en stderr.

## Comandos de verificacion supervisados (deuda B6)

Superficie `verify` con registros cerrados persistidos en
`<paths.state>/verify-commands.json`:

- `verify list` — lectura; un almacen ausente equivale a lista vacia.
- `verify add --command CMD [--apply]` — declara un comando; vista previa
  por defecto, `--apply` persiste con `approved:false`.
- `verify discover [--apply]` — convierte los candidatos de la capa de
  descubrimiento semantico en registros `source:'inferred'`, nunca
  aprobados automaticamente. Los comandos no resueltos se reportan como
  `skipped` con `reason:'unresolved-command'`, el codigo de causa
  (`unresolved`: `PACKAGE_MANAGER_UNCONFIRMED`, `CONTRADICTORY_PM` o
  `UNKNOWN_PACKAGE_MANAGER`) y un `hint` con la remediacion exacta:
  declarar `packageManager` en el package.json de ese cwd, cometer un
  unico lockfile o declarar el comando literal con `verify add`.
- `verify approve ID [--apply]` — aprobacion explicita por registro;
  la via CLI para que un comando (declarado o inferido) pase
  a `approved:true`. Vias masivas: `verify discover --approve` importa
  los candidatos literales y los aprueba en una sola escritura
  bloqueada (los no resueltos quedan en `skipped`, nunca se guardan);
  `verify approve-discovered [--apply]` aprueba los registros
  `inferred` ya almacenados. Ambas vistas previas por defecto.
- `verify run ID [--timeout MS] [--expect-exit N] [--expect-stdout PAT]
  [--expect-stderr PAT] [--fail-on-error]` — ejecuta un unico
  registro aprobado. Por defecto imprime el JSON del resultado y sale
  con codigo 0; `--fail-on-error` propaga el codigo de salida del
  comando cuando no es 0 (o 1 en timeout/senal/fallo de assert) para
  uso en CI. Los asserts son comparaciones literales de subcadena
  (`--expect-exit` compara el codigo entero); cada check evaluado se
  registra como evidencia estructurada en `asserts.checks` del
  resultado, nunca silencioso.

Modelo de seguridad: nada se auto-aprueba ni se auto-ejecuta;
`verify run` rechaza registros no aprobados con
`VERIFY_COMMAND_NOT_APPROVED`. El comando se almacena como argv literal
(sin comillas, sin metacaracteres de shell, sin rutas absolutas ni
segmentos `..`); la ejecucion usa `spawn` con array de argumentos —
nunca una cadena de shell ni `shell:true` — con timeout (120 s por
defecto, tope 600 s), salida acotada y `cwd` contenido en el proyecto.
La capacidad declarada `executesProjectCommands:false` se mantiene: el
arnes no ejecuta comandos por iniciativa propia; `verify run` es una
orden explicita del operador.

Windows: los wrappers `.cmd`/`.bat` siguen prohibidos. Si el pin de
`npm`/`npx` es el shim extensionless instalado por Node, el runner aplica
una reescritura cerrada al entrypoint real `node_modules/npm/bin/*-cli.js`
usando el runtime Node actual, sin shell. La evidencia incluye `pinnedExe`,
`resolvedExe`, `resolvedArgv` y `shimRewrite`; una estructura ausente,
enlazada o no regular produce `VERIFY_EXEC_REJECTED`. Verificado con
`node --test tests/verify-commands.test.mjs tests/verify-path-pin.test.mjs`
(31 pass, 0 fail).

### Evidencia ejecutada de `verify run` (verification schemaVersion 2)

En un workspace enrolled, `verify run` tambien intenta journalar un artefacto
inmutable de ejecucion en `<paths.state>/verify-runs/<runId>.json` como un
evento `verify-run`. El JSON del resultado incluye `runEvidence`:

- `state:'journaled'` + `reference` cuando la operacion quedo confirmada;
- `state:'unconfirmed'` cuando existe una operacion recuperable pero aun no
  confirmada;
- `state:'not-journaled'` con `code`/`detail` cuando no hay enrollment o la
  escritura fallo. Nunca se simula una referencia.

`reference` tiene exactamente `{runId, commandId, operationId, eventId,
sourceHash}`. Una verificacion `schemaVersion:2` debe llevar esa referencia en
cada check como `verifyRun` y no puede omitirla ni reutilizar el mismo `runId`
en dos checks. Para no copiarla a mano, `verify run ID --evidence FILE`
escribe el check ya montado desde la corrida confirmada (y acumula en un
fichero existente, un check por `runId`); sin una referencia confirmada falla
con `VERIFY_RUN_NOT_JOURNALED`:

```json
{
  "schemaVersion": 2,
  "checks": [{
    "command": "node scripts/ok.mjs",
    "cwd": ".",
    "status": "pass",
    "evidence": "verify-run journaled",
    "verifyRun": {
      "runId": "<uuid>",
      "commandId": "vc<12-hex>",
      "operationId": "<uuid>",
      "eventId": "<uuid>",
      "sourceHash": "<64-hex>"
    }
  }]
}
```

Al adjuntar, aceptar y cerrar, el runtime resuelve el evento comprometido del
journal, lee el snapshot por hash, valida el artefacto cerrado y exige
coincidencia exacta de `command`, `cwd`, `commandId` y resultado derivado por
el ejecutor. La derivacion es cerrada: timeout/senal => `error`; con asserts,
`pass` solo si todos pasan; sin asserts, exit 0 => `pass` y cualquier otro
codigo => `fail`. Una referencia inexistente, no comprometida, adulterada o
reutilizada falla cerrado con `INVALID_EVIDENCE`. El artefacto durable guarda
digests y conteos de stdout/stderr, no copia su contenido.

Versionado y grandfathering: una verificacion sin `schemaVersion` o con
`schemaVersion:1` sigue siendo la attestation historica para las rutas light
y manual. `doctor` la reporta en `verification-evidence` como warning
(`legacyUnbound`) en vez de reescribir registros antiguos. Las tareas formales
(`specId` + `designId`) son mas estrictas: ACCEPT/CLOSE y el gate metodologico
de ACCEPT rechazan la verificacion legacy con `INVALID_EVIDENCE` y exigen
`schemaVersion:2` con bindings `verifyRun`. Los payloads `schemaVersion:2`
invalidos son fallos estrictos. Esta evidencia prueba que el harness ejecuto
ese argv aprobado y journalo la observacion acotada; no autentica identidad,
intencion, cobertura semantica ni lo que ocurrio fuera del flujo supervisado.

### Independencia registrada de review (review schemaVersion 2)

La review `fresh` historica compara las cadenas declaradas `authorContext` y
`reviewerContext`. Eso sigue siendo insuficiente para distinguir contextos:
dos strings distintas pueden ser la misma sesion operativa. Una review
`schemaVersion:2` anade `authorContextId` y `reviewerContextId` (UUIDs de
sesiones registradas en `<paths.state>/sessions/`):

- ambos ids son obligatorios, distintos y deben resolver a sesiones validas;
- la sesion `authorContextId` debe pertenecer a la tarea revisada;
- la sesion reviewer debe existir como registro independiente, pero no se
  finge que su `taskId` demuestre la frontera real del anfitrion;
- la validacion se repite al adjuntar, aceptar y cerrar.

`doctor` clasifica la postura en `review-independence`:
`separate-registered` para schemaVersion 2 valida, warning `legacy-declared`
para reviews antiguas solo por etiquetas, `waived` para waiver explicito y
fallo para registros estrictos ausentes/invalidos. Los identificadores siguen
siendo declaraciones de contexto operativo, no identidad criptografica ni
prueba de que el anfitrion ejecuto procesos mentales separados.

### «Verde» por contexto: `ready` frente a `needs-attention` por legacy

`doctor` resume el resultado en `summary` (`ok`/`warnings`/`failures`) y
publica `status: 'ready'` solo cuando no hay warnings; cualquier warning
publica `status: 'needs-attention'`, pero los checks con
`severity: 'warning'` no cuentan como `failures`. Qué estado es «verde»
depende del contexto, y hay que leerlo asi:

| Contexto | Estado esperado («verde») | Definicion exacta |
|---|---|---|
| Init recien inicializado, sin evidencia registrada | `ready` estricto | `status: ready`, `warnings: 0`, `failures: 0`. `verification-evidence` pasa con `no verification evidence recorded` (`legacyUnbound: 0`, `bound: 0`, `invalid: []`) y `review-independence` igual, porque aun no hay checks ni reviews que clasificar. |
| Operacion diaria con evidencia declarada (`schemaVersion: 1` y/o review `fresh` por etiquetas; tareas ya cerradas en `CLOSE`) | `needs-attention` normal y no bloqueante | `status: needs-attention`, `failures: 0`, y cada check no-`ok` es un warning legacy: `verification-evidence` con `legacyUnbound > 0` e `invalid: []`, y/o `review-independence` con `legacyUnregistered > 0` e `invalid: []`. Su `detail` lo dice en el propio check («expected in daily operation, non-blocking; failures remain 0»). Este estado no bloquea el ciclo de vida: `ACCEPT`/`CLOSE` ya validaron la evidencia adjunta; `doctor` describe la postura grandfathered, no la invalida. El camino feliz documentado (quickstart con evidencia declarada) termina aqui, y eso es exito en operacion diaria, no un fallo que perseguir enrolando un workspace. |
| Release / postura estricta | `ready` exigido | Antes de publicar, el operador exige explicitamente `status: ready` (cero warnings y cero failures): eso requiere migrar la evidencia a `schemaVersion: 2` bound a `verify run` enrolado y las reviews a registradas (`schemaVersion: 2`) o `waived` explicito, ademas de resolver cualquier otro warning. El harness no publica ni bloquea una publicacion por si solo: exigir `ready` es la comprobacion explicita del operador de release. |

En ningun contexto es esperado un check legacy con `failures > 0` o con
`invalid` no vacio: un check estricto invalido (binding `schemaVersion: 2`
roto o registro malformado) es un fallo real en init, en operacion diaria y
en release.

### Deuda operativa accionable en `doctor`/`context` (tarea 85e6d370)

`context` y `doctor` convierten la deuda operativa en avisos tempranos no
bloqueantes, siempre solo lectura y sin drenar ni mutar nada por decision
propia:

- **Outbox del journal:** umbral por defecto `max(1, ceil(1% de
  maxPendingOperations))` (100 en la politica por defecto de 10000) o
  antiguedad del indice mas antiguo mayor a 7 dias (`outboxMaxAgeDays`
  configurable), ambos con override programatico (`outboxWarnThreshold`,
  `outboxMaxAgeDays`) en `doctor` y `context`. El warning nombra el conteo, la
  antiguedad del indice mas antiguo y los dos caminos exactos de decision del
  owner: `scopegrain vantadb sync --project . --apply` (drenar reconocidos)
  o `scopegrain journal compact --project . --retire-pending --reason TEXT
  --apply` (retirar pendientes). Un warning de umbral, antiguedad o capacidad
  nunca cuenta como failure.
- **Indice de estructura stale:** `doctor` publica el check
  `structure-index` como warning cuando el indice almacenado existe y su
  fingerprint difiere del rescan stat-only actual, con el comando
  `scopegrain structure refresh --project . --apply`; `context` lo anuncia
  igual en `warnings` y en `structure.recommendedCommand`. Un indice ausente
  es cache opcional y no genera warning.
- **Task docs derivados:** `doctor` publica `task-docs` como warning cuando
  un `.md` derivado de tarea ya no coincide con el JSON autoritativo
  (`snapshotState`/`sourceRevision` u otro campo); `context` emite el conteo y un id de
  ejemplo. La regeneracion es explicita con `scopegrain task doc --project .
  <id> --apply`.

### Binding `verify-run` en ruta formal y backfill legacy (tarea 0517d601)

`doctor` clasifica la evidencia de verificacion de tareas con enlace
formal (`specId` + `designId`) por separado: `verification-evidence` expone
`legacyUnboundFormal`, `formalLegacyTasks`, `checks`, `bound` y
`boundOfChecks`, y su detail nombra cuantas de las attestations legacy
pertenecen a ruta formal. El warning sigue siendo no bloqueante en `doctor`,
pero el gate formal ya exige el piso: `evaluateMethodology`/ACCEPT
(`src/core/methodology.mjs`), los gates de transicion ACCEPT/CLOSE
(`src/core/transition.mjs`) y el helper compartido de `src/core/evidence.mjs`
rechazan una tarea formal cuya verificacion no sea `schemaVersion: 2` con
bindings `verifyRun`, devolviendo `INVALID_EVIDENCE`. El unico backfill seguro
esta declarado en el error y en el fix de `doctor`: ejecutar de nuevo el
chequeo aprobado con `scopegrain verify run <id>` en un workspace enrolado y
adjuntar verification `schemaVersion: 2` con el `runEvidence.reference`
devuelto. Nunca se sintetiza ni se reconstruye un `verifyRun` desde una
attestation legacy; un binding `schemaVersion: 2` invalido sigue siendo
failure estricto. La auditoria B4 recurrente
(`node eval/audit/evidence-audit.mjs --project .`) mide la cobertura real de
bindings y el pairing tareas sin verificacion/review.

### Stores owned mutables: facade unico y cableado CLI/MCP (tareas 395cd2c2/4311e8ab)

`src/core/owned-flow.mjs` define el modelo unico para los cuatro dominios
mutables owned (tarea, aprobacion, sesion, workspace/areas):
`MUTABLE_OWNED_DOMAINS` declara tienda y metodos, `createOwnedFlowStores`
construye las cuatro tiendas bajo un unico grant validado de `areaIds` (el
store de workspace enlaza primero y falla cerrado si el workspace no esta
enrolado), `createOwnedFlowForWorkspace` construye las cuatro tiendas desde
las areas del workspace enrolado y falla cerrado con `WORKSPACE_NOT_FOUND` si
no hay descriptor, `resolveOwnedFlowRoute` decide explicitamente entre
`legacy` (por defecto, sin adopcion implicita de registros legacy) y `owned`
(`owned: true`), y `ownedFlowAreas` expone las areas enroladas o `null`. El
cableado es solo opt-in explicito: la CLI `task create|show|transition`,
`approval create|show|answer`, `session create|show|record|resume` y
`workspace show|init` aceptan `--owned`; MCP `task_create`,
`task_transition`, `get_task`, `approval_create`, `approval_answer`,
`approval_get`, `session_get`, `session_resume` aceptan `owned:true`. Session
create/record y las operaciones de workspace siguen siendo solo CLI (no existe
tool MCP; el perfil de 79 tools no cambia). Sin el flag la ruta legacy queda
intacta; con el, un workspace no enrolado o un area desconocida/fuera del
grant falla cerrado y los registros legacy nunca se adoptan.
`approval answer --owned` exige `--apply`/`apply:true` (sin preview owned; el
batch sigue en legacy) y `workspace init --owned` actualiza areas de un
descriptor enrolado. `tests/wave-owned-flow.test.mjs` ejercita el facade y
`tests/owned-verify-wave-flow.test.mjs` cubre paridad CLI, MCP, fail-closed y
defecto legacy.

### Migracion de una sola vez del fingerprint de descubrimiento (tareas 274/279, 2026-12-12)

`fingerprintParts` incluye ahora el contenido hasheado acotado de los
ficheros de instrucciones (`README.md` raiz, toda instruccion anidada y —
desde la tarea 709— tambien los `AGENTS.md`/`CLAUDE.md` raiz, cuya
proyeccion post-init comparte el mismo render que init escribe). En proyectos ya
enrolados, la primera pasada tras actualizar mostrara `changedDiscovery`
una sola vez: es la migracion esperada, no un drift real; se resuelve
repineando con el comando que el propio check indica y la pasada
siguiente vuelve al estado anterior. No requiere accion manual sobre los
ficheros de instrucciones.

### Monitoreo programado invocable (tarea 448): `doctor --programmed` y `journal verify --programmed`

Sin demonio propio, sin red y sin instalar nada en el sistema: el
operador registra manualmente la invocacion en su Task Scheduler/cron
(o la ejecuta bajo demanda) y la orden devuelve una evidencia estable
para alertas. Hay una invocacion combinada y su forma separada:

```text
scopegrain doctor --project PATH [--config REL] --programmed
scopegrain journal verify --project PATH [--config REL] [--expect-digest HEX] [--skip-chain-scan] --programmed
```

`doctor --programmed` es la invocacion unica de monitoreo continuo:
corre el informe completo de `doctor` (incluido el check CLI
`backup-encryption`) y, sobre el workspace enrolado, una verificacion
completa de integridad del journal, y lo pliega todo en un solo sobre
JSON por stdout. `journal verify --programmed` es la misma forma
programada en solitario, con las opciones clasicas de `verify`
(`--expect-digest`, `--skip-chain-scan`) respetadas. Sin
`--programmed`, ambas superficies quedan intactas: `doctor` sigue
siendo solo lectura y `journal verify` conserva su resultado y su
`--fail-on-error` historicos.

Sobre estable (mismo objeto en stdout, en el registro de ultima
ejecucion y como una linea JSON en el log):

| Campo | Valor |
|---|---|
| `schemaVersion` | `1` |
| `mode` / `verb` | `programmed` / `doctor` o `journal verify` |
| `level` | `info` (sin hallazgos), `warn` (solo warnings) o `error` (fallos atribuibles) |
| `verdict` | `ok` solo con `level: info`; `needs-attention` en cualquier otro caso |
| `exitCode` | `1` solo con `level: error`; `0` en `info`/`warn` (los errores de uso siguen saliendo `2` por stderr) |
| `at` | instante ISO de fin de la corrida, segun el reloj local |
| `doctor` (solo verbo `doctor`) | `status`, `summary` (`ok`/`warnings`/`failures`) y las listas por nombre `failures`, `warnings`, `grandfatheredWarnings`, `informationalWarnings` (nombres unicos en orden de primera aparicion; los conteos exactos viven en `summary`) |
| `journal` | `ok`, `signed`, conteo `checks`, lista `failedChecks` y, si la verificacion lanzo, `error: {code, message}` con `failedChecks: ["journal-verify-error"]` |
| `state` | rutas proyecto-relativas `lastRun` y `log` del registro escrito |

Que cuenta como fallo nuevo frente a warning heredado lo fija el
clasificador `classifyDoctorFindings` de `src/core/doctor.mjs`, la
misma particion de la seccion «Verde» de arriba:

- **Fallo (`level: error`, exit 1):** todo check de doctor `ok: false`
  sin `severity: 'warning'` (incluido un `verification-evidence` o un
  `review-independence` estricto invalido, con `invalid` no vacio: nunca
  es legacy), o cualquier check del journal en `failedChecks`.
- **Warning heredado grandfathered (solo `level: warn`, exit 0):**
  `verification-evidence` con `severity: 'warning'`, `legacyUnbound > 0`
  e `invalid: []`, y/o `review-independence` con `severity: 'warning'`,
  `legacyUnregistered > 0` e `invalid: []`. Son los nombres de
  `doctor.grandfatheredWarnings`; en operacion diaria su presencia es
  el estado normal ya descrito, no una alerta.
- **Warning informativo (solo `level: warn`, exit 0):** `rule-lint` y
  `agentshield-diagnostic` son advisory por diseno y nunca elevan el
  nivel de la corrida; tambien se listan en
  `doctor.informationalWarnings`, junto con los grandfathered legacy,
  para separar senales informativas de los fallos accionables sin
  ocultarlas de `warnings`.
- **Warning no grandfathered (solo `level: warn`, exit 0):** el resto
  de checks `severity: 'warning'`; aparecen en `doctor.warnings` para
  que el NOC humano vigile apariciones nuevas por nombre, pero no
  disparan el exit 1.

Registro en estado (solo este modo escribe; es su contrato explicito):

- `<paths.state>/programmed/doctor.json` y
  `<paths.state>/programmed/journal-verify.json`: ultima corrida de
  cada verbo, sobrescrita atomicamente en cada invocacion.
- `<paths.state>/programmed/programmed.jsonl`: una linea JSON por
  corrida (ambos verbos entrelazados; filtrar por `verb`). El harness
  no lo trunca ni rota: archivarlo/rotarlo es tarea del operador.

Cadencia: la revision trimestral del stack de la tarea 430 (anclas
2026-12-12, 2027-03-12, 2027-06-12, 2027-09-12; ver
[ecosystem.md](ecosystem.md)) es el momento declarado para correr
`doctor --programmed` y leer su `doctor.json`; el operador puede
programarla ademas con la frecuencia que decida (diaria, semanal) —
esa cadencia externa no la impone ni la instala el harness. Limites
honestos: el registro programado es evidencia operativa local, no una
atestacion firmada (la firma vive en el journal verificado); el sobre
no sustituye leer los checks completos de un `doctor` interactivo, y
la mitad journal exige el workspace enrolado igual que
`journal verify`.

### Compatibilidad declarada (tarea 471): promesa frente a evidencia

La politica publica de compatibilidad vive ahora en
[contrato del producto](product-contract.md#politica-publica-de-compatibilidad-y-deprecacion).
Esta nota fija que evidencia la sostiene y que no:

- **Node:** requisito declarado `>=22` (`engines`); la evidencia local
  ejecutada es Node v26.8.1 en Windows (secciones historicas arriba) y
  la propia pagina advierte que la minima 22 y otros sistemas
  operativos no se han probado localmente; la matriz CI 22/24 x
  ubuntu/windows esta declarada y la tarea 453 (2026-12-12) publica un
  proxy local por paso para su forma vigente de 4 jobs, con el metodo
  y los limites declarados (no son tiempos de GitHub: aun no hay un run
  de la forma de 4 jobs citado como medido). Por tanto `>=22` es
  requisito, no validacion por version.
- **Pilotos en vivo (self-run ya registrados arriba):** OpenCode
  `v2.3.2` (2026-11-23), Devin Local (2026-11-17) y Antigravity
  App/CLI (2026-11-19). El re-test de la tarea 383 (diciembre) anade:
  Devin funciona en esta maquina (doctor del temporal con 15 warnings
  `CFG005`, 0 fallos), Codex degradado con `codex-cli 0.125.0` (sin
  trust ignora la configuracion), Claude sin CLI en la maquina y
  Antigravity CLI ausente (sin revalidar; solo proyecciones en
  temporal). Proyeccion generada no equivale a ejecucion probada.
- **OpenCode `>=2.4.3` (tarea 390):** upgrade validado el 2026-12-29 con
  `opencode v2.6.7` en VantaDB (self-run: config fusionada, agentes, MCP y
  skills); las versiones intermedias `2.4.x`/`2.5.1` no se probaron y no se
  afirma compatibilidad con ellas.
- **Coherencia con el «verde» de la tarea 548:** la lectura legacy que
  la politica promete es la misma que clasifica `doctor` — verificacion
  `schemaVersion: 1` y review `fresh` por etiquetas se leen con warning
  (`legacyUnbound`/`legacy-declared`), no se rechazan ni se reescriben;
  eso sigue siendo `needs-attention` normal y no bloqueante en
  operacion diaria y solo la postura estricta de release exige migrar.
  Nada de lo anadido por la 471 cambia ese estado.
- **Comprobaciones literales de la 471 (2026-12-12, conteos re-verificados
  a 2026-12-17):** conteo del
  manifiesto por ejecucion (`resources/manifest.json` version `0.1.31`,
  168 entradas, 36 alias; tiers `core` 109 / `advanced` 55 /
  `experimental` 4); enlaces locales de la seccion nueva en ambos
  `product-contract.md`, 22 revisados y 0 ausentes;
  `node scripts/generate-docs.mjs --check` en verde («generated
  documentation is up to date»); y
  `node --test tests/docs-cli-drift.test.mjs tests/catalog.test.mjs`
  con 33 pass, 0 fail. La verificacion contra el release `0.2.0` no
  se afirma: ese release aun no existe (tags `v0.1.0`/`v0.1.1`).

### Gate de cobertura de lineas de `src/core` en CI (tarea 667): linea de base medida

El job `audit` de `.github/workflows/verify.yml` es bloqueante desde la
tarea 440 (`npm audit --audit-level=moderate` en la raiz y en `viewer/`);
no es informativo. Esta nota cierra la otra mitad del contrato de la 440,
que quedo como «reported, not gated» despues de aquel slice: el paso de
cobertura del job `test` ya no solo reporta, afirma un suelo de lineas.

- **Mecanismo (ya presente, sin red ni dependencias nuevas):** el
  reporter nativo de Node, `node --test --experimental-test-coverage`,
  detras del script `test:coverage`. El reporter desglosa por fichero;
  con `--test-coverage-include="src/core/**"` su fila agregada
  `all files` cubre solo los ficheros de `src/core` cargados durante
  la corrida. Salvedad de alcance declarada: es el denominador por
  defecto de Node (sin `--test-coverage-include-all`), asi que un
  fichero de `src/core` nunca cargado por la suite queda fuera del
  calculo; el gate tampoco afirma umbrales de ramas ni de funciones.
- **Linea de base medida:** 79.09% de lineas (columna `line %`
  de la fila `all files`) el 2026-12-12, sobre HEAD `b64206907b9aa6e3ba5cc68273061c45ee14ecc4`
  (Windows, Node v26.8.1, npm 11.6.0), con el comando exacto:
  `node --test --experimental-test-coverage --test-coverage-include="src/core/**" --test-concurrency=1 tests/*.test.mjs`.
  Es el equivalente exacto del paso de CI sin el umbral todavia
  aplicado (`npm run test:coverage` ejecuta desde esta tarea ese
  mismo comando). Metodo: lectura literal del agregado que el propio
  reporter calcula sobre el alcance incluido; no se promediaron los
  porcentajes por fichero ni se invento ningun harness nuevo.
- **Umbral fijado:** entero inferior declarado de la medida,
  `--test-coverage-lines=79`, aplicado en el paso
  `Run complete test suite with coverage report (src/core line gate)`
  de `verify.yml` (celda ubuntu/Node 24), siempre por debajo o igual
  a lo medido localmente: el gate nace para no retroceder, no para
  fingir un objetivo inalcanzable. El job `audit` de la tarea 440 y el
  resto de pasos quedan intactos.
- **Excepciones:** `policy/exceptions.json` y `scripts/check-exceptions.mjs` se ejecutan en el job lint de CI (y en `npm run exceptions:check`): una excepción necesita id, scope, approvedBy, until y reason, y las vencidas bloquean. Hoy no hay excepciones activas. Si alguna vez hiciera falta una,
  debe documentarse en el comentario del workflow antes de fusionar,
  con id, motivo, fecha de expiracion y condicion de retirada;
  bajar el suelo sin una remedicion registrada no es una excepcion.
- **Demostracion local del gate:** con el comando exacto del workflow
  (incluido `--test-coverage-lines=79`), el reporter imprimio
  `all files | 79.17` de lineas sin emitir error
  `does not meet threshold`: el suelo se cumple con la medida real.
  El exit del proceso fue 1 solo por tests ajenos al gate en esa
  corrida (2571 tests, 2567 pass, 2 fail — el historico
  `owned-specifications:716` y un `EPERM` de junction en
  `resource-boundaries:107` —, 2 skipped); ni ese exit se presenta
  como suite en verde ni un fallo del umbral, que no se emitio. La
  demostracion negativa usa un fixture desechable en `%TEMP%` con el
  mismo mecanismo (sin tocar `src/`): el fixture reporta 62.50% de
  lineas; con `--test-coverage-lines=50` el comando sale 0 y con
  `--test-coverage-lines=100` falla con exit 1 y el error literal
  `62.50% line coverage does not meet threshold of 100%.`
- **Limites honestos:** la medida es local (Windows/Node 26.8.1)
  frente a la celda CI ubuntu/Node 24; el entero inferior absorbe una
  variacion menor entre plataformas, pero no certifica igualdad
  entre ellas. Nada corre en GitHub desde esta tarea: la primera
  ejecucion remota del gate es la del workflow tras su fusion. Esta
  corrida de coverage mide cobertura; no se presenta como una suite
  completa en verde (un rojo ajeno dentro de la corrida, por ejemplo
  el historico `owned-specifications:716`, no lo cambia este gate ni
  lo vuelve verde esta medida).

### Tiempos CI de la forma actual de 4 jobs (tarea 453): proxy local medido e instrumentacion para el primer run real

La unica cifra remota previa, ~3.6 minutos por job del run
44391417084 (2026-11-18), pertenece a la forma de 2 jobs vigente
entonces y **no** es la baseline de la forma actual. Esta seccion
publica lo que la tarea 453 midio localmente el 2026-12-12 y la
instrumentacion menor anadida a `verify.yml` para que el primer run
real de GitHub publique sus tiempos por job. Ningun tiempo local de
esta tabla es un tiempo de GitHub: nada se ejecuto en GitHub desde
esta maquina y no hay un run de la forma de 4 jobs citado como medido.

- **Entorno de la medicion local:** Windows, Node v26.8.1, npm 11.6.0,
  HEAD `389f7f948e30d33a078f8894fd5ea638fb067e2b`, worktree dedicado
  `sg/453` con junctions `node_modules` (raiz y `viewer/`) al checkout
  principal: las dependencias ya existian, asi que los pasos `npm ci`
  de CI quedan fuera de toda cifra local. Fecha: 2026-12-12 (UTC).
- **Metodo:** una corrida temporizada por comando
  (`[Diagnostics.Stopwatch]` de PowerShell alrededor de
  `cmd /c <comando literal>`); `hyperfine` no esta instalado en esta
  maquina (comprobado), asi que no hay minimo ni mediana de N: cada
  fila es una unica pasada y donde el reporter de Node lo publica se
  cita ademas su `duration_ms`. Sin red: `npm audit` y `npm ci` no se
  ejecutaron localmente.
- **Instrumentacion CI anadida (sin tocar ningun gate):** en cada uno
  de los 4 jobs, un primer paso registra `SG_JOB_START_EPOCH` via
  `$GITHUB_ENV` y un ultimo paso `if: always()` publica en
  `$GITHUB_STEP_SUMMARY` una tabla con job (y matriz Node/OS en `test`),
  runner OS, run ID, commit y segundos transcurridos desde el paso de
  timing. Los tiempos por paso siguen siendo los de la lista de pasos
  del run en la UI de GitHub; no se re-ejecuta nada para medir y los
  comandos de suite, coverage 79, audit moderate y los
  `timeout-minutes` quedan intactos. El elapsed publicado excluye la
  cola y el aprovisionamiento del runner (empieza antes de checkout y
  termina en el paso de resumen). Tras la fusion, la primera corrida
  real es la fuente autoritativa: esta tabla debera actualizarse con
  el run ID, la fecha y el elapsed del step summary y la lista de
  pasos de ese run.
- **Presupuesto de arranque (tarea 403):** el presupuesto de
  `<= 100 ms` sobre `node -e 0` (`tests/startup-budget.test.mjs`, ver
  «Latencia de arranque del CLI») mide invocaciones individuales del
  CLI; no aplica a los tiempos por job de esta tabla ni queda validado
  o violado por ellos. Se enlaza solo para separar ambos conceptos.

| Job | Paso medido localmente (comando literal) | Tiempo de pared local (1 corrida) | Resultado de esa corrida | Alcance honesto |
| --- | --- | --- | --- | --- |
| `test` (celdas sin coverage) | `npm test` (= `node --test --test-concurrency=4 tests/*.test.mjs`) | **565.9 s** (9.43 min); reporter `duration_ms 565150.7` | exit 1: 2596 tests, 2593 pass, 1 fail, 2 skipped; unico fail el historico `owned-specifications:716` (asercion en :716), baseline conocido ajeno a esta tarea | Proxy Windows/Node 26 contra celdas CI Node 22/24 x ubuntu/windows; no es tiempo de GitHub |
| `test` (celda ubuntu/24) | `node --test --experimental-test-coverage --test-coverage-include="src/core/**" --test-coverage-lines=79 --test-concurrency=1 tests/*.test.mjs` | **1292.4 s** (21.54 min); reporter `duration_ms 1290049.7` | exit 1 solo por `owned-specifications:716` (mismos conteos: 2596/2593/1/2); `all files` 79.23% de lineas, sin error `does not meet threshold`: el gate 79 se cumple en esta corrida | Serial + coverage frente a concurrencia 4 sin coverage: el cociente 2.28x confunde ambas diferencias y no se atribuye solo al coverage |
| `test` (gates previos) | `npm run lint:core`; `node scripts/generate-docs.mjs --check`; `npm run typecheck:core` | 3.17 s; 0.40 s; 1.03 s (suma de corridas separadas: 4.60 s) | lint exit 1 (5 errores `no-control-regex`); docs-check exit 0; typecheck exit 1 (5 errores TS) sobre este HEAD | Tiempos de corridas en rojo: en CI real esos pasos cortan el job antes de la suite mientras sigan rojos |
| `test` (eval) | `node --test tests/eval/scenarios.test.mjs` | **21.33 s**; reporter `duration_ms 21194.6` | exit 0: 2 pass, 0 fail | Paso posterior a la suite en todas las celdas |
| `test` (resto) | checkout, setup-node, `npm ci`, guard de manifiesto (PR) y smoke CLI (solo ubuntu) | no medido | — | Solo existen en un runner real; entraran en el elapsed del step summary y en la lista de pasos del primer run |
| `audit` | `npm audit --audit-level=moderate` (raiz) y `npm --prefix viewer audit --audit-level=moderate` | no medido | — | Requiere el registro npm (red): no se ejecuto localmente; el gate bloqueante moderate de la tarea 440 no cambia |
| `package` | Equivalente PowerShell del syntax-check (`node --check` sobre 169 `*.mjs` de `bin`+`src`); `npm pack --ignore-scripts --pack-destination <tmp>` | 10.24 s; 3.07 s (659 entradas, 2.7 MB) | syntax exit 0 (0 fallos); pack exit 0 | Equivalentes declarados, no los pasos literales de CI: el paso real «Pack dry-run» ejecuta `prepack` (build del viewer + `npm test`, medidos en sus filas: 13.96 s y 565.9 s por separado) y no se re-ejecuto completo aqui; sumar componentes medidos por separado daria ~593 s, que **no** es un tiempo de job medido. `npm ci` raiz+viewer, fuera por red/instalacion |
| `viewer` | `npm run lint` (13.29 s); `npm run typecheck` (18.30 s); `npm run test` (31.31 s, vitest 268 tests); `npm run build` (13.96 s), en `viewer/` | Suma de corridas separadas: **76.86 s** | Las cuatro exit 0 | Proxy de los pasos medibles; falta `npm ci` del viewer en CI (red/instalacion). La suma no es una corrida del job |

Lectura honesta de la tabla: las unicas filas con tiempo son pasos
locales concretos en una maquina Windows con Node 26; los jobs de CI
corren en matrices Node 22/24 x ubuntu/windows (o ubuntu en
`audit`/`package`/`viewer`) tras checkout y `npm ci`, de modo que los
tiempos reales por job solo los publicara el primer run posterior a
la fusion, via el elapsed del step summary de cada job y la lista de
pasos del run. Los `timeout-minutes` declarados (`test` 180, `audit`
15, `package` 90, `viewer` 30) siguen siendo techos, no medidas. El
rojo historico `owned-specifications:716` aparece en las dos corridas
de suite de esta tabla y se declara como unico fail de ambas; no lo
maquilla esta medicion ni lo introduce.

### Rendimiento P-02/P-05: memoizacion por proceso, firma y cache de skills (tareas c358c131/d9456274, 2026-12-31)

- **Catalogo (`src/core/catalog.mjs`)**: el contenido de documentos de
  instalacion se memoiza por proceso con clave `abs` y firma
  `size:mtimeMs:ctimeMs:maxDocumentBytes` (LRU acotada a 1024 entradas).
  `getResource` sobre snapshots sigue releyendo y rehasheando cada entrega
  (la edicion que preserva mtime pero cambia `ctime` invalida la firma y
  falla cerrada como antes); solo se comparte un set `verifiedDirs` por
  operacion logica (P-02b) para validar una vez los prefijos de directorio
  y seguir revalidando la hoja. `loadCatalog`, `catalogFiles` y
  `resolveEccSelection` comparten ese set; `renderNativeAdapters` comparte
  el suyo y reutiliza la descripcion canonica ya leida por entrada (antes
  leia dos veces skill/command). `doctor` conserva el catalogo de
  instalacion validado y lo reutiliza en `upgrade` y `docs-cli-drift`, y
  en `generated` comparte `verifiedDirs`; ademas pasa el indice de
  estructura persistido (`structureIndexFor`) a `inspectProject` en vez de
  repetir el walk completo de cuerpos, y `bytesEqualOnDisk` usa precheck
  de tamano + una lectura acotada.
- **Skills (`src/core/skills-manifest.mjs`)**: nueva firma de raices
  (`rootSignature`, sha256 de docs de roots validados, descriptores,
  limites, estado/realpath de raiz y por skill nombre/tipo y stat
  `size:mtimeMs:ctimeMs` de `SKILL.md`; arboles exoticos con symlinks o
  entradas ilegibles devuelven `null` y fuerza scan vivo). El indice
  persistido guarda esa firma; `buildSkillsManifest`, `listSkills`,
  `searchSkills`, `showSkill` y `skillsStatus` reutilizan el indice solo
  si la firma coincide y el fingerprint del manifiesto recomputado es
  valido, con cache en proceso acotada a 8 manifiestos. Las consultas
  siguen sin escribir el indice; un indice corrupto o firma cambiada cae
  al scan vivo.
- **Tests nuevos:** `tests/perf-wave-doctor-catalog.test.mjs` (memo e
  invalidacion por stat, entrega fresca de snapshot, lectura unica de
  recursos en `renderNativeAdapters`, doctor con indice de estructura
  persistido) y `tests/perf-wave-skills-manifest.test.mjs` (reuso
  persistido sin abrir `SKILL.md` en proceso hijo, invalidacion por
  contenido/tamano/ctime, alta/baja y rama symlink sin cache).

Medicion reproducible (Windows 11, 12 vCPU, Node v26.8.1, 2026-12-31,
misma maquina; `doctor`/`context` desde el arbol actual y baseline extraido
con `git archive HEAD | tar -x -C <tmp>/sg-baseline-head`, ambos contra
`.scopegrain` de este repo, corridas intercaladas):

```powershell
$base = Join-Path $env:TEMP 'sg-baseline-head'  # git archive HEAD | tar -x -C $base
node "$base/bin/scopegrain.mjs" doctor --project .
node bin/scopegrain.mjs doctor --project .
node "$base/bin/scopegrain.mjs" context --project .
node bin/scopegrain.mjs context --project .
```

| Medicion | Antes | Despues | Limite honesto |
| --- | --- | --- | --- |
| `doctor` CLI (repo completo, 2 corridas intercaladas) | **6169 / 5324 ms** | **2520 / 2525 ms** | Objetivo `<5000 ms` cumplido en esta maquina; la carga concurrente del host vario entre sesiones (en otro par intercalado mas cargado: baseline 8191/8322 ms, actual 3598/3749 ms). No es certificacion portable |
| `context` CLI (2 corridas intercaladas) | 5493 / 5144 ms | 5037 / 4989 ms | Sin cambio atribuible a esta ola: el coste residual esta en `context-packet`/readiness/archivo (fuera de los archivos modificados); el objetivo `<1000 ms` sigue pendiente |
| `listSkills` con 1000 skills sinteticas (mismo proceso, tras la primera llamada) | 568-571 ms (tipico; 906.9 ms una corrida) | **18.5-21.3 ms** | Mide llamadas calientes con cache en proceso; la primera llamada con firma + scan completo tarda ~575 ms (el trabajo de scan original) |
| `listSkills` en proceso fresco con indice persistido aplicado | 542.9 ms (baseline, ignora indice) | **17.6-31.7 ms** | El indice se publica con `refreshSkillsIndex(...{apply:true})` (~559 ms una vez); la consulta solo hace stat de raices y valida fingerprint |

Fixture de skills reproducible: directorio temporal con `config.json`
generado por `createConfig` (`hosts:['opencode']`), `HOME`/`SCOPEGRAIN_USER_CONFIG`
aislados y 1000 archivos `.opencode/skills/skill-<i>/SKILL.md` con
frontmatter (`description: Synthetic skill <i> ...`, categorias/tags) y
~1.1 KB de cuerpo; se invoca `listSkills(ctx,{ env })` tres veces con el
modulo actual y con `src/core/skills-manifest.mjs` extraido de `HEAD`, y
tras `refreshSkillsIndex(ctx,{ env, apply: true })` en un proceso hijo
nuevo. Test de regresion permanente: `tests/perf-wave-skills-manifest.test.mjs`.

Suites focalizadas ejecutadas el 2026-12-31 (Windows, Node v26.8.1):
`node --test tests/perf-wave-doctor-catalog.test.mjs
tests/perf-wave-skills-manifest.test.mjs` -> 7 pass, 0 fail;
`tests/doctor.test.mjs tests/native-adapters.test.mjs
tests/core-perf-context-structure.test.mjs tests/wave-doctor-debt.test.mjs
tests/agent-routing-model-presets.test.mjs` -> 75 pass, 0 fail;
`tests/skills-manifest.test.mjs tests/skills-manifest-hosts.test.mjs` ->
11 pass, 0 fail; `tests/catalog.test.mjs
tests/catalog-structure-perf.test.mjs tests/resource-snapshots.test.mjs
tests/catalog-overlay.test.mjs` -> 39 pass, 0 fail.

## Ancla externa del journal

`journal export-anchor --project PATH [--config REL] [--apply]` construye un
artefacto JSON autocontenido a partir del ultimo checkpoint firmado. La vista
previa por defecto imprime el artefacto y no escribe; `--apply` lo crea, sin
sobrescribir contenido divergente, en
`<paths.state>/integrity/anchor-<checkpointSeq>-<timestamp>.json`. El artefacto
incluye `checkpointDigest`, `chainHead`, el checkpoint firmado completo, la
firma Ed25519, la clave publica SPKI/PEM y las instrucciones cerradas de
verificacion offline. El operador debe copiar ese archivo fuera del arbol del
proyecto: la copia dentro del proyecto es solo la exportacion inicial, no una
separacion de medios.

Verificacion offline:

```text
scopegrain journal verify-anchor FILE [--project PATH] [--config REL] [--fail-on-error]
```

Lee `FILE` con cota de tamano, no escribe y
no exige contexto de proyecto. Prueba la forma cerrada,
`sha256(canonicalJSON(checkpoint))`, el fingerprint `keyId` de la clave publica
y la firma sobre los bytes canonicos del checkpoint. Si se pasa `--project`,
añade el cruce de prefijo `external-anchor` contra el journal local ligado:
la linea local con el `checkpointSeq` del ancla debe conservar el
`checkpointDigest`, `chainHead`, `headSequence` y `keyId` anclados (avanzar
legitimamente tras el ancla no rompe el cruce; reescribir la historia si).
No prueba la procedencia de la copia ni que la clave sea autentica; esa confianza
viene de preservar la copia exportada fuera del alcance del atacante o de
autenticar la clave por un canal independiente.

`checkpointDigest` es la referencia externa. Si el journal no debia avanzar,
puede contrastarse con `journal verify --expect-digest HEX`. Si existen
checkpoints posteriores legitimos, ese flag no es una comparacion de prefijo:
`journal verify-anchor --project` ya hace el cruce de prefijo
(`external-anchor`) contra la linea del `checkpointSeq` del ancla, y
`journal verify` valida la cadena completa.

## Artefacto de telemetria piloto

```text
scopegrain journal export-telemetry --project PATH [--config REL] [--apply]
scopegrain journal verify-telemetry FILE [--fail-on-error]
```

`journal export-telemetry` es un exportador piloto opt-in, offline y
create-only. El dry-run imprime el artefacto completo y no escribe; `--apply`
crea `pilot-export/telemetry-<ventana>-<digest>.json` en la raiz del proyecto,
fuera de `.scopegrain/`. El contenido esta limitado a seudonimos hash,
estados, conteos, secuencias, buckets horarios y agregados del journal. No
incluye titulos, rutas, prompts, snapshots, texto libre ni UUID crudos; aun
asi, la seudonimizacion no garantiza anonimato en muestras pequenas y el
artefacto debe revisarse antes de compartirse.

`journal verify-telemetry` valida offline la forma cerrada, el contrato de
anonimizacion incrustado y `contentDigest` sobre
`canonicalJSON({source,window,tasks,totals})`. Detecta edicion o corrupcion
del archivo; no autentica al participante ni prueba que el estado agregado
fuese honesto. `--fail-on-error` devuelve exit 1 si la verificacion no es
`ok`. La allowlist operativa y el procedimiento de consentimiento/envio estan
en [pilots/telemetry-export](pilots/telemetry-export.md).

## Compactacion de estructura obsoleta y senal MCP opt-in (2026-12-31)

Paquete de inicio: cuando `structure.stale: true`, la seccion `structure`
ya no vuelca la rodaja de filas del indice obsoleto; conserva `fingerprint`,
`summary`, `liveFiles`, `recommendedCommand` y, con tarea activa con alcance,
`relevant.matched`/`relevant.total` con `files: []`, `filesOmitted: true` y
`filesOmittedReason: "structure-index-stale"`. Indice fresco mantiene la
rodaja acotada de 200 filas y `--no-structure` (vista almacenada,
`stale:null`) mantiene la forma previa. Medido con fixture reproducible
(400 archivos en alcance, workspace/tarea activos, `structureDebounceMs:0`,
Node v26.8.1, Windows):

| Medicion (fixture 400 archivos) | Antes | Despues | Limite honesto |
| --- | --- | --- | --- |
| Seccion `structure` stale | **20.061 B / 5.016 estTok** (200 filas) | **727 B / 182 estTok** (`files: []`) | Fixture reproduce el orden de magnitud observado en VantaDB (~23 KB / 5.833 tok); no se toco el estado de VantaDB |
| Paquete total stale | **23.719 B / 5.930 estTok** | **4.380 B / 1.095 estTok** | `estTok` es `utf8-bytes/4`, no tokenizer real |
| Paquete fresco (control) | 23.593 B / 5.899 estTok | 23.593 B / 5.899 estTok | Sin cambio: la compactacion solo aplica a stale |

La sonda stat-only de frescura no cambia: el coste de tiempo observado en
VantaDB (48 -> 955 ms al estar stale) es el rescan vivo, no el tamano del
payload, y sigue pendiente si se quiere reducir.

`metrics --usage` declara ahora el limite de atribucion en
`reader.mcpUsageLog` (`status` absent/ok/unavailable, `signal`, `entries`,
`malformed`, `truncated`, `maxEntries`, `maxBytes`, `optInEnv`, `hint`) y en
`limits`. La unica senal de origen MCP es opt-in: con
`SCOPEGRAIN_MCP_USAGE_LOG=1` en el proceso del servidor MCP (stdio o HTTP),
el wrapper de `createMCPServer` registra una linea sin payload
(`{schemaVersion:1, at, tool}`) por llamada manejada en
`<paths.state>/cache/mcp-usage.jsonl`, acotado a 2000 lineas / 256 KiB
(recorta las mas viejas), best-effort y sin contar sondas directas a
`createMCPTools`. Pruebas nuevas:
`tests/context-stale-metrics-wave-structure.test.mjs` y
`tests/context-stale-metrics-wave-mcp-usage.test.mjs`. No se mide ni inventa
consumo de tokens LLM por tarea: el host no lo expone y el reporte lo declara.

`node --test tests/context-stale-metrics-wave-structure.test.mjs
tests/context-stale-metrics-wave-mcp-usage.test.mjs
tests/surface-usage.test.mjs tests/api-surface-usage.test.mjs
tests/context-structure-slice.test.mjs` -> 26 pass, 0 fail.

## Release 0.3.3 (2027-01-02)

- **Suite completa fresca (local):** `npm run test:fast` sobre el árbol
  integrado completo (merge de la oleada de 11 tareas seleccionadas por el
  owner): **4129 tests, 4127 pass, 0 fail, 2 skipped**. Dos corridas
  completas previas dejaron 1 fallo cada una, corregido y re-verificado
  focalmente antes de la corrida verde final: drift de docs por los
  verbos ECC importados (documentados en `docs/cli-reference.md`) y flake
  del smoke vivo de OpenCode bajo concurrencia 6 (`mcp list` del fixture;
  presupuesto de reintentos ampliado en `scripts/opencode-smoke.mjs`).
- **Gates:** `npm run lint` 0 errores (2 warnings preexistentes en tests),
  `typecheck:core` 0 regresiones sobre el baseline, `generate-docs --check`,
  `check-doc-claims`, `check-requirements` y `build-docs-site --check`
  (219 páginas / 4231 enlaces) en verde sobre el árbol integrado.
- **Cierre en store:** 3 de las 11 tareas cerradas con evidencia
  (`81c7c725`, `3f88fc6d`, `b1ea69ee`); `66e857e0` permanece abierta
  (ninguna dimensión del scorecard llega a 9/10) y las otras 7 quedan en
  PLAN con nota de evidencia: su cierre está bloqueado por el gate
  metodológico (ruta sdd / incertidumbre sin resolver), comprobado por
  dry-run. El trabajo integrado no se confunde con el cierre administrativo.

## Release 0.3.4 (2027-01-02)

- **Fixes:** (1) `src/hosts/render.mjs` ahora emite `["scopegrain", "mcp",
  "--project", ..., "--config", ...]` en modo shim global (antes faltaba el
  subcomando `mcp` y el shim imprimía la ayuda breve en vez de arrancar el
  servidor MCP stdio); probado contra OpenCode v2.7 en Windows (`sg-bare
  connected`). (2) `src/core/error-signature.mjs` omite entradas de
  progreso aprobadas/`ok` sin campo `error` explícito, evitando el falso
  positivo `signature repeated x56: approve` observado en `doctor`.
- **Verificación focalizada:** `render-shim`, `native-shim-parity`,
  `win32-spaces-paths`, `win32-parity-677`, `error-signature`, `adapters`,
  `host-activation`, `opencode-follow-wave-docs`, `doctor` → **111/111
  pass**; `lint:core`, `typecheck:core` (0 regresiones),
  `generate-docs --check`, `check-doc-claims`, `check-requirements` y
  `build-docs-site --check` (219 páginas / 4231 enlaces) en verde. La
  suite completa y el gate de cobertura corren en `release.yml` antes del
  publish OIDC.
