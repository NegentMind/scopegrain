# Smoke UX real: viewer y TUI (2026-12-31)

Fecha: 2026-12-31. Worktree `spike/quality-rescore-smoke` (base `70293b9e`,
Windows, Node v26.8.1, OpenCode v2.7.0). El smoke se hizo sobre el worktree
con una copia local de solo lectura del estado real `.scopegrain/` del
checkout principal (48 tareas activas, 20 planes, 139 operaciones de diario,
137 proyecciones en outbox, 2 informes `*-status.json`, 219 JSON ajenos en
`reports/` y 2.760 ficheros archivados). No se escribio en el checkout
principal ni se dejo ningun servidor o proceso del smoke en ejecucion.

## Reproduccion

Viewer (sin red ni instalaciones: se copio `viewer/node_modules` ya instalado
del checkout principal en modo lectura y se construyo el dist del worktree):

```text
npm --prefix viewer run build
node bin/scopegrain.mjs view --project . --host 127.0.0.1 --port 7822 --no-reload
# probes HTTP locales con fetch contra /api/* y assets; Playwright MCP sobre http://127.0.0.1:7822/
```

`npm --prefix viewer run build` termino con EXIT 0 en ~15 s (tsc + vite build
en 1,86 s). El servidor sirvio `viewer/dist` status `fresh`, stderr 0 bytes,
y se cerro verificando que el puerto 7822 ya no escucha.

TUI:

```text
opencode --version
opencode plugin list
cmd /c "opencode --standalone"   # arranque con timeout de 8 s y kill del arbol
```

## Resultado del viewer (HTTP)

Todas las rutas principales respondieron 200 salvo las pruebas negativas
esperadas. Tiempos medidos con fetch local (primera llamada, sin cache):

| Ruta | Resultado | Tamano | Tiempo |
| --- | --- | --- | --- |
| `/api/health` | 200 `{status: ok, reloadMode: manual, stale: false}` | 0,3 KB | <10 ms |
| `/api/workspace` | 200; counts: tasks 48, plans 20, journalOperations 139, malformedTasks 0 | 1,7 KB | 370 ms |
| `/api/metrics` | 200; malformed 0 | 62 KB | 3.390 ms |
| `/api/goals` | 200; truncated false, malformed 0 | 15 KB | 108 ms |
| `/api/tasks` | 200; total 48, truncado false, scanTruncated false, malformed 0 | 83 KB | 86 ms |
| `/api/tasks?limit=5&offset=0/5` | 200; paginas disjuntas (total 48) | ~9-10 KB | 4-20 ms |
| `/api/tasks?limit=500` | 200; 48 items | 83 KB | 15 ms |
| `/api/tasks/:id` | 200 | 5,3 KB | 16 ms |
| `/api/plans` | 200; 20 planes, 0 malformed | 224 KB | 197 ms |
| `/api/plans/:key` | 200; 65 miembros con `error: TASK_NOT_FOUND` | 37 KB | 22 ms |
| `/api/plans/:key/status` | 200; `status: draft`, `derivedStatus: draft`, `counts.unreadable: 65`, 0% | 12 KB | 31 ms |
| `/api/journal/operations?limit=5` | 200; truncado true | 2,3 KB | 944 ms |
| `/api/journal/pending?limit=5` | 200; nextAfterSequence 8 | 2,0 KB | 624 ms |
| `/api/reports?limit=5` | 200; reportsLen 2, malformed 0, foreignCount 219 | 0,2 KB | 13 ms |
| `/api/plan-docs?limit=5` | 200; total 29, truncado true | 1,6 KB | 23 ms |
| `/api/graph/files?limit=5` | 200; tasks 5/48, plans 20, malformed 0 | 60 KB | 59 ms |
| `/api/tasks/link-suggest` | 200; 4 sugerencias, tasksTotal 48 | 2,2 KB | 39 ms |
| `/api/sessions`, `/api/approvals` | 200; malformed 0 | 6 KB / 29 KB | 94 ms / 115 ms |
| `/api/catalog`, `/api/rules`, `/api/verify` | 200; 199 KB / 8 KB / 34 KB | - | 60 ms / 103 ms / 18 ms |
| `/api/vantadb`, `/api/workflow`, `/api/memory?log=progress` | 200 | 0,5 KB / 3 KB / 11 KB | 779 ms / 13 ms / 16 ms |
| `/api/captures`, `/api/checklists` | 200; 2 capturas / lista vacia, malformed 0 | 2,3 KB / 0,1 KB | 88 ms / 9 ms |
| `/api/unknown-api` | 404 `NOT_FOUND` | 0,1 KB | 14 ms |
| `GET /api/tasks?limit=abc`, `?bogus=1` | 400 `INVALID_QUERY` | - | - |
| `POST /api/tasks` | 405 `METHOD_NOT_ALLOWED` | - | - |

Estaticos: `/` devuelve 1623 bytes `text/html` con titulo `Scopegrain Viewer`;
los 3 assets referenciados responden 200 (294.577 + 208.259 + 84.551 bytes);
`/tasks` y `/no-existe-xyz` hacen fallback SPA 200; `/assets/no-existe.js` y
`/assets/%2e%2e%2fpackage.json` responden 404.

## Resultado del viewer (Playwright)

Se recorrieron las 18 vistas del visor en localizacion espanola. Todas
renderizaron contenido sin `role=alert`, sin `pageerror` y sin errores de
consola nuevos durante la navegacion; el unico error de consola es el de CSP
al cargar la pagina inicial (ver defectos). Observaciones por vista:

- Resumen: 35 tareas abiertas (33 PLAN, 2 STALL), 0 aprobaciones pendientes,
  salud 98,1% (51/52 comprobaciones de verificacion), actividad reciente y
  identidad del proyecto con 48 tareas / 20 planes / 59 artefactos / 2
  capturas / 139 operaciones.
- Tareas: 48/48 tareas, filtros de estado/backlog/prioridad/tipo/disposicion,
  paginacion visible; sin roturas.
- Planes: 17 Borrador, 2 Parcial y 1 Completado. Las tarjetas muestran
  `preparacion no disponible: TASK_NOT_FOUND` y `0/65 - 0%` (ver defecto 1).
- Diario: operaciones y `Confirmaciones pendientes 50+`, sin errores.
- Artefactos: 15 especificaciones y pestanas por tipo; sin errores.
- Propuestas: 2 capturas verificadas; sin errores.
- Memoria: pestanas de lecciones/outcomes/progreso/actividad/metas; sin errores.
- Informes: 2 informes `*-status.json` seleccionables; los 219 JSON ajenos se
  separan en `foreignCount` y no aparecen como malformados; la vista no
  muestra el contador de ajenos.
- Metricas: 48 tareas, distribucion por estado/disposicion/backlog/tipo.
- Catalogo: 21 comandos, 82 agentes, 316 skills, 14 prompts, 27 reglas,
  42 referencias, 5 perfiles, 1 MCP.
- Sistema, Aprobaciones, Sesiones, Gobierno: contenido correcto (52
  aprobaciones, 0 pendientes; sin tarea activa ni constitucion en el corpus).
- Mapa: `253 de 48 tareas enlazadas - 18 DAGs de plan - 369 aristas`,
  `13 aristas ... fuera de la pagina cargada`, y 19 DAGs con preparacion no
  disponible por `TASK_NOT_FOUND` (ver defecto 4).
- Dominios, Tablero, Metas: renderizan (48 tareas, 13 metas, 20 planes).
  No se midio el numero de GET simultaneos de Dominios en este smoke.

## Resultado de la TUI (OpenCode v2.7.0)

- `opencode --version` -> `2.7.0`.
- `opencode plugin list` lista 6 plugins: `@slkiser/opencode-quota.server`
  6.2.1, `crit` local, `ensemble` 0.21.5, `opencode-loop` local,
  `opencode-telemetry` local y `subagent-reporter` local. La primera lectura
  en frio devolvio solo `crit`; dos lecturas posteriores mostraron los 6 de
  forma estable.
- Arranque no bloqueante: `opencode --standalone` en el worktree con timeout
  de 8 s; el proceso seguia vivo, stdout 10.623 bytes ANSI, stderr 0 bytes.
  El texto renderizado muestra el shell de chat: `OpenCode 2.7.0`, `Ask
  anything...`, cwd `.../Temp/opencode/sg-wt-quality-smoke`, chip
  `Build - DeepSeek V4.1 Flash 1214 Free`, `OpenCode - max`, `shift+tab
  agents`, `ctrl+p commands`. El arbol de procesos se cerro con `taskkill
  /T /F`; no quedaron puertos del smoke escuchando.
- Efecto lateral observado: al arrancar la TUI, el plugin `opencode-telemetry`
  escribio dos ficheros ignorados en el worktree,
  `.opencode/commands/telemetry-inspect.md` y `telemetry-report.md`, con rutas
  absolutas personales (`C:\Users\Eros\AppData\Roaming\npm\node_modules\opencode-telemetry\...`).
  Con ellos presentes, `doctor` paso a reportar warning `host-roots` por 2
  ficheros con ruta personal y 2 ficheros extra no generados; se retiraron
  ambos ficheros tras documentar el hallazgo.

No probado (no se simula): navegacion interactiva real de la TUI (teclado,
abrir dialogo de settings, cambiar agente/modelo), sidebar/dashboard de
Ensemble dentro de la TUI, toasts de cuota y telemetria, comportamiento del
reporter durante `opencode run` con subagentes, y servidor/API de OpenCode
autenticado. El arranque en este entorno fue con stdio redirigido (sin TTY
interactiva), asi que solo prueba arranque y render inicial, no interaccion.

## Defectos observados

Severidad propuesta para triaje; el orquestador decide las tareas hijas.

1. **Alta - El estado de planes no resuelve tareas archivadas.** 19 de 20
   planes tienen miembros en `.scopegrain/archive/` que `scanPlanMembers` lee
   solo con `getTask` activo: 17 planes quedan en `Borrador 0%` con
   `counts.unreadable` igual a su total (`audit-remediation-2026-11-24` 65/65,
   `daily-flow-2026-12` 36/36, etc.), `ecc-integration-2026-12` 5/88 6% y
   `scopegrain-prepublication-2026-12` 2/15 13%; solo
   `opencode-native-experiments` queda 6/6 completado. Evidencia:
   `GET /api/plans/audit-remediation-2026-11-24/status` ->
   `status: draft, derivedStatus: draft, counts: {unreadable: 65}`;
   `GET /api/plans/audit-remediation-2026-11-24` primer miembro
   `ce940cf7-ba34-4653-8f74-76eef80b8817` con `error: TASK_NOT_FOUND`, ausente
   de `.scopegrain/tasks/` y presente en `.scopegrain/archive/`; codigo
   `src/core/plans/status.mjs:59-87` (`scanPlanMembers` usa `getTask`) y
   `src/api/queries/index.mjs:1139-1180` (`planTaskBreakdown`). La UI de
   Planes muestra `preparacion no disponible: TASK_NOT_FOUND` y 0%; Mapa
   repite 19 DAGs no disponibles. Impacto: progreso de planes y DAGs erroneo
   en el corpus real.
2. **Media - CSP bloquea el script inline de tema del viewer.** En cada carga
   la consola registra: `Executing inline script violates ... 'script-src
   'self'' ... has been blocked` en `/` linea 7. Origen:
   `viewer/index.html:7-32` (script de arranque de tema) frente a
   `src/api/server.mjs:151-154` (`Content-Security-Policy: ... script-src
   'self'`). Impacto: error de consola permanente y tema guardado no aplicado
   antes del primer pintado (posible flash). Arreglo probable: externalizar el
   script o anadir su hash a CSP, con test de consola/atributo `dark`.
3. **Media - Endpoints lentos para la UI.** `/api/metrics` 3.390 ms (62 KB),
   `/api/journal/operations?limit=5` 944 ms, `/api/journal/pending?limit=5`
   624 ms, `/api/vantadb` 779 ms, `/api/workspace` 370 ms en local. Impacto:
   apertura de vistas Metricas/Diario/Workspace con espera perceptible; alinea
   con la brecha de rendimiento c358c131.
4. **Baja/Media - Etiqueta del Mapa con razon imposible.** La vista Mapa
   muestra `253 de 48 tareas enlazadas - 18 DAGs de plan - 369 aristas`:
   `viewer/src/views/GraphView.tsx:231-289` cuenta `linkedIds` incluyendo
   nodos de planes archivados (253) mientras el denominador es
   `tasksData.tasks.length` (48 activas). Impacto: metrica confusa; tambien
   expone los 19 DAGs con `TASK_NOT_FOUND` del defecto 1.
5. **Baja - Efecto lateral del plugin de telemetria en host roots.** El
   arranque de la TUI con `opencode-telemetry` escribe
   `.opencode/commands/telemetry-{inspect,report}.md` ignorados con rutas
   absolutas de usuario; `doctor` lo detecta como warning `host-roots` (2
   ficheros con ruta personal, 2 extra no generados). Impacto: ruido de
   doctor y ficheros locales fuera del contrato de host roots; revisar si el
   plugin debe escribir solo en user-global o en rutas portables.
   Resolucion (tarea 701fc008): `doctor` reconoce las dos plantillas exactas
   del plugin como artefactos conocidos sin warning (`knownPluginArtifacts`);
   copias editadas, renombradas o con otra ruta personal siguen avisando.
   Contrato y limites en `docs/native-hosts.md`.
6. **Informativo - Defectos previos verificados como corregidos en el smoke.**
   El defecto de tope de tareas (543) ya no se reproduce: `/api/tasks`
   devuelve `total`, `scanTruncated: false` y 48/48. El ruido de informes
   (544) ya no aparece como `malformed` (0) sino como `foreignCount: 219`. La
   tarjeta de plan usa el estado derivado (`Borrador`/`Parcial`) coherente con
   `/status`; el problema que queda es el defecto 1, no el render de la
   tarjeta.

## Limites del smoke

- El corpus es el estado real copiado en la fecha; el archivo historico
  reduce las tareas activas a 48, por lo que los conteos de planes y DAGs
  reflejan ese estado y no el de la revision del 2026-12-11.
- El visor se levanto en loopback sin `--allow-write`; no se probaron
  editores ni escrituras.
- Playwright se ejecuto con el navegador del MCP local; no se probo
  accesibilidad manual completa ni viewport movil.
- La TUI no se ejercio con entrada interactiva real; sidebar/tosts/reporter
  quedan pendientes de una sesion humana o piloto externo.
- No se ejecuto la suite completa de cobertura ni tests de viewer; las
  verificaciones ejecutadas de esta tarea son las listadas en el scorecard y
  en el commit de la rama spike.
