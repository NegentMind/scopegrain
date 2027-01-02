# Señales locales de retención (tarea dd8f1293)

Superficie interna/local del visor para medir retención con datos que el
proyecto ya registra, sin telemetría externa ni subida automática. No es un
dashboard de vanidad (estrellas o descargas no cuentan como adopción): todas
las cifras salen del estado local en disco y se derivan al leer.

## Contrato y privacidad

- `GET /api/metrics` añade `retentionSignals` (esquema 1) y la vista
  Métricas lo muestra en el panel «Señales locales de retención».
- `privacy` declara siempre: `localOnly:true`, `externalTelemetry:false`,
  `automaticUpload:false`, `aggregateOnly:true`, `recordedDataOnly:true`.
- No hay llamadas de red, ni escrituras, ni proceso externo: es agregación
  pura sobre tareas vivas, decisiones de gate, puerta de salida de outcomes
  y registros de sesión ya presentes.
- Cada sección expone `status` (`ok` o `empty`) y `limits` con códigos
  estables; los códigos se traducen en el visor (ES/EN). Ausencia de datos
  nunca se presenta como cero medido y ningún agregado se etiqueta `real`.

## Señales

| Señal | Definición local | Fuente registrada | Estado vacío |
| --- | --- | --- | --- |
| `conversion` | Cada tarea viva es un issue; resultado = tarea en `CLOSE` cuya medida canónica de cierre (`closeProgressOutcome`) es `ok` (todas las comprobaciones pasan y la revisión es `approve`). `conversionRate = results / issues`; `outcomeRate = results / (results + resultsFail)`. | Tareas vivas (`listTasks`) y su `verification`/`review` registrados. | `status:'empty'` cuando `issues = 0`; tasas `null`, nunca 100 %. |
| `repeatedTeams` | Proxy de equipos repetidos: contextos de autor no vacíos (`authorContext`) que aparecen en 2 o más tareas; también tareas con `reviewerContext` distinto del autor. | `authorContext` y `review.reviewerContext` de tareas vivas. | `status:'empty'` cuando no hay contextos; `repeatRate:null`. |
| `hosts` | Actividad y retención por host: días UTC distintos con decisiones de gate etiquetadas con `host`; `returning` = al menos 2 días (`thresholds.returningMinActiveDays`). Los hosts configurados salen de `config.hosts`. | `gate-decisions.jsonl` (vivas y archivadas) del estado operativo. | `status:'empty'` cuando ninguna decisión trae host etiquetado; los hosts configurados se listan con 0 decisiones. |
| `defaultCost` | Coste por defecto medido como proxys ya registrados: estimación por instantánea de resultado terminal (`utf8-bytes/4`, `total` y `p50`), tokens de sesión separados por postura (`declared`/`estimated`) y bytes de contexto observados del log opt-in de OpenCode cuando `surfaceUsage` está en el payload. | `outcomes.estTok`, `sessionConsumption` y `surfaceUsage.opencode.context`. | `status:'empty'` y `posture:'unavailable'` cuando no hay estimación, tokens ni bytes de contexto. |

## Límites declarados (códigos `limits`)

- `live-tasks-only`: la conversión y los contextos usan solo el almacén vivo
  de tareas; los registros archivados quedan fuera para mantener acotada la
  lectura de métricas.
- `requires-verification-and-review`: un resultado solo es `ok` con todas
  las comprobaciones en `pass` y veredicto `approve`; sin evidencia cuenta
  como cierre sin ok.
- `no-external-issues`: los issues son tareas registradas, no issues de
  GitHub ni de otro tracker; no se contacta ningún servicio.
- `free-text-contexts` y `no-authenticated-identity`: los contextos de autor
  y revisor son etiquetas de texto libre, sin identidad autenticada de
  equipo o cuenta; los equipos repetidos son un proxy.
- `repeat-focus-is-proxy`: mide recurrencia de etiquetas entre tareas, no
  retención de una organización.
- `gate-decisions-only`, `no-host-in-tasks`, `zero-not-unused`: la actividad
  por host solo proviene de decisiones `task gate` con host; tareas, sesiones
  y outcomes no registran host; cero significa ausencia de señal atribuida,
  no desuso probado.
- `no-observed-metering`, `estimated-from-bytes`, `declared-self-reported`:
  no existe facturación LLM observada localmente; las estimaciones usan
  bytes utf8/4 de la última instantánea verificada y los tokens de sesión son
  autoinformados, sin mezclarse con las estimaciones.
- `no-external-telemetry`, `no-automatic-upload`, `derived-on-read`,
  `live-reference-state`: nada se envía ni se sube automáticamente; las
  cifras reflejan el almacén en el momento de lectura.

## Localización en el visor

Panel dentro de la vista Métricas (`viewer/src/views/MetricsView.tsx`,
`RetentionSignalsSection`): cabecera y nota, cuatro bloques (conversión,
equipos repetidos, hosts, coste por defecto) con tablas accesibles o cajas de
estado vacío, y la lista de límites traducida. Textos ES/EN en
`viewer/src/lib/i18n.ts` (`metrics.retention*`).

## Verificación

Comandos focalizados ejecutados en el worktree `spike/viewer-retention`:

```bash
node --test tests/retention-signals.test.mjs
node --test tests/api-metrics-telemetry.test.mjs tests/api-viewer-contract.test.mjs tests/outcome-telemetry.test.mjs tests/api-wave-metrics-i18n.test.mjs
npm --prefix viewer test
npm --prefix viewer run lint
npm --prefix viewer run typecheck
npm --prefix viewer run build
node scripts/generate-docs.mjs --check
node scripts/check-doc-claims.mjs
npm run lint:core
npm run typecheck:core
```

`tests/retention-signals.test.mjs` cubre: proyecto vacío con estados vacíos y
límites, conversión y equipos repetidos desde evidencia de tareas, retención
por host (hosts configurados, etiquetados, sin etiqueta y recurrencia en dos
días), coste por defecto con posturas separadas, fallback de lectura de
sesiones y cableado de `GET /api/metrics`. `tests/api-viewer-contract.test.mjs`
fija la forma del payload y los flags de privacidad;
`viewer/src/views/MetricsView.test.tsx` cubre render, estados vacíos y ES/EN.

## Límites abiertos

- No hay identidad de equipo ni host por tarea/sesión en el formato
  registrado; cuando el corpus no tenga decisiones de gate con host o
  contextos de autor, las señales quedan en estado vacío en vez de inventar.
- El coste es un proxy de tokens/bytes, no facturación del proveedor; el
  benchmark de coste por defecto con modelo pago vive en
  [real-token-ab-2026-12-31](real-token-ab-2026-12-31.md) y no se persiste en
  el almacén del proyecto.
- No se añade telemetría nueva: ampliar la señal requiere primero registrar
  el dato correspondiente de forma explícita y gobernada.
