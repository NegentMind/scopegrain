# Scorecard de calidad y linea base reproducible

> Medido 2026-12-31 (segunda medicion tras las olas) sobre el worktree
> `spike/quality-rescore-smoke` (base `70293b9e`), Windows, Node v26.8.1, con
> una copia local de solo lectura del estado real `.scopegrain/` (48 tareas
> activas, 20 planes, 139 operaciones de diario, 137 proyecciones en outbox y
> 2.760 ficheros archivados). La copia cruda de esta corrida esta en
> `docs/quality-scorecard.baseline.json`; este documento no inventa cifras y
> separa lo medido de lo no medido.

## Ola de arreglos 2027-01-01

Medicion local posterior a la ola de fallos UX, rendimiento, onboarding, soporte y release `0.3.2` (Windows, Node v26.8.1, estado real del checkout):

| Metrica | Valor 2027-01-01 | Nota |
| --- | --- | --- |
| `doctor` | 57 ok / 1 warning legacy / 0 failures, ~7,6 s en una corrida bajo carga | `doctor` sigue por encima de 5 s; el unico warning es `verification-evidence` legacy declarado |
| Outbox pendiente | 0 (137 retiradas con `journal compact --retire-pending --reason`) | warning de journal eliminado; VantaDB congelado/opcional |
| `context` | CLI frio mediana 836 ms (721-989) y caliente 845 ms con `--no-vantadb`; en proceso frio 652 ms / caliente 288 ms; `lstat` 15.224 -> 3.726 | con VantaDB inscrito y lento domina su timeout de 15 s; objetivo <1 s logrado en medianas controladas |
| Planes con archivados | 19/20 planes con `readinessError` -> 0; ejemplo 65/65, 100% | `ec1a52b3` corregido; API mantiene TASK_NOT_FOUND solo para IDs inexistentes |
| Endpoints viewer (frio / caliente) | `/api/metrics` 660/25 ms; journal operations 86/19 ms; journal pending 274/20 ms; vantadb 267/16 ms; workspace 283/5 ms | presupuestos en `docs/viewer.md`; antes 3.390/944/624/779/370 ms en smoke |
| Viewer | CSP estricta con `/theme-boot.js` externo; GraphView 25/25 tests; lint/typecheck verdes | sin script inline ni error de consola por CSP; mapa excluye archivados del conteo |
| TUI interactiva | OpenCode v2.7 con 6 plugins por PTY real; sesion OK, `/quota`, toasts, dashboard Ensemble y reporter sin contaminar | smoke interactivo documentado en `docs/internal/tui-smoke-interactive-2027-01-01.md`; metadata de agentes OpenCode movida a comentario de cuerpo |
| Onboarding | `init`/`doctor` con `nextSteps`; quickstart copiable sin UUID manual; medicion scriptada antes/despues y protocolo humano | la medicion con personas reales no se ejecuto; queda como limite explicito |
| Soporte y contribucion | Discussions activado; ISSUES 11-14 abiertas; SUPPORT.md/FAQ en cola; CONTRIBUTING con checklist de mantenedor | guia no validada por contribuidor humano externo; etiquetas good first issue/help wanted/needs-info creadas |
| Release y distribucion | npm 0.3.2, GitHub Release, MCP Registry 0.3.2 (OIDC), Pages y espejo de skills publicados | ver runbooks internos; benchmark publico sigue sin publicar |

Brechas abiertas tras la ola: `doctor` <5 s (no alcanzado), `task list` <100 KB (el estado activo con 53 ficheros de tarea sigue ~300 KB), cobertura `src/**` sin medir en esta ola, y notas cualitativas por debajo de 9/10 en varias dimensiones. La tarea `66e857e0` permanece abierta con estas brechas; las tareas de fallos concretos (`ec1a52b3`, `f587ae6b`, `130965b3`, `e6221965`, `701fc008`, `c358c131`) y de onboarding/soporte quedaron cerradas con evidencia.

## Linea base reproducible

El informe crudo se regenera con:

```text
node scripts/quality-scorecard.mjs --project . --with-doctor --with-task-list --out docs/quality-scorecard.baseline.json
node scripts/context-cost.mjs --project . --no-index
node scripts/strong-checks.mjs
node bin/scopegrain.mjs --help
node bin/scopegrain.mjs --help --full
```

El worktree no trae `.scopegrain/` propio (esta ignorado por git). Para medir
el corpus real se copio `.scopegrain/` del checkout principal en modo lectura
hacia este worktree antes de ejecutar los scripts; no se modifico el checkout
principal. `--project .` apunta asi al estado real copiado y no a un proyecto
vacio.

| Metrica | Valor medido 2026-12-31 | Base |
| --- | --- | --- |
| Paquete de contexto por defecto | 31.716 bytes / 7.929 estTok / 1.726 ms / 2 avisos | `assembleContextPacket` en proceso, `noVantadb: true`; corridas manuales posteriores: 1.726-3.090 ms bajo carga concurrente |
| Indice de catalogo minimo / core | 1.421 / 13.743 estTok | techo por defecto 16.000, ambos dentro; duracion 797 ms |
| Indice de catalogo full | 62.969 estTok sin recortar; 15.856 recortado | supera el techo por defecto y emite aviso |
| Help CLI (brief por defecto) | 1.038 bytes / 260 estTok / 130 ms | `scopegrain --help` |
| Help CLI (full) | 65.333 bytes / 16.334 estTok / ~185 ms | `scopegrain --help --full` |
| Listado de tareas | 299.855 bytes / 413 ms | `scopegrain task list --project .` sobre 48 tareas activas |
| Doctor | 6.034 ms (primera corrida); 62 checks; resumen 51 ok / 4 warnings / 7 failures; 11 warnings en el array; sin array `failures` | `scopegrain doctor --project .`; dos corridas posteriores: 9.343 y 12.587 ms bajo carga de la sesion |
| Estado MCP (`scopegrain_status`) | 51 ok / 4 warnings / 7 failures | mismo calculo que `doctor`; 5 `generated` divergentes + `integrity-key` (ACL de la copia) + `git-hook` (puntero de worktree) |
| Outbox pendiente | 137 proyecciones; indice mas antiguo 2026-12-04T20:07:40.721Z | `.scopegrain/state/journal/outbox` |
| Archivos de test | 422 de nivel superior + 5 en `tests/eval`; 4 fixtures | conteo de `tests/` |
| Modulos de `src/` | 234 | conteo de `src/**/*.mjs` |
| Cobertura | no medida en esta corrida | requiere `npm run test:coverage:gate` |
| Revision y defect escape | 13 tareas aceptadas sobre 48 activas, 0 `ACCEPT -> ACT` (tasa 0); 13 `waived` | proxy de retrabajo post-aceptacion; el corpus activo se redujo frente a las 958 tareas del snapshot anterior |
| Aprobaciones | 52 totales; 51 aprobadas, 1 rechazada; 52 respuestas, 0 re-respuestas | libro `decisions/approvals` |
| Latencia de aprobaciones | primera respuesta p50 8.492 ms, p95 59.099.355 ms, max 71.884.921 ms; pendientes 0 | `approvalTelemetry` agregado |
| Checks fuertes | 7/7 mutantes asesinados, 0 falsos pases, 0.086 s (86 ms) | `scripts/strong-checks.mjs` (13 JSON de politica, 145 modulos core escaneados, 80 casos de fuzz, 60 diferenciales) |
| Contradicciones mecanicas de docs | `generate-docs --check` OK; `check-doc-claims` OK (paquete 0.2.1, catalogo 0.2.6); `docs-cli-drift` 64 docs sin drift | `node scripts/generate-docs.mjs --check`, `node scripts/check-doc-claims.mjs`, doctor |

### Desglose de doctor / MCP status

El resumen de `doctor` en esta copia es 51 ok / 4 warnings / 7 failures. El
array `warnings` tiene 11 entradas y el objeto no trae array `failures`; no
confundir el campo `failures: 0` del script (ausencia de array) con el
resumen. Los 7 failures del resumen son:

- 5 checks `generated` divergentes (`.scopegrain/integrations/opencode-mcp.json`,
  `.scopegrain/policy/agent-routing.json` y 3 ficheros nativos OpenCode): son
  fragmentos generados en el estado copiado con una version anterior del
  harness; requieren decision owner (`update --apply`) y no son un fallo de
  ejecucion de doctor.
- `integrity-key`: la clave Ed25519 copiada hereda ACL legibles por otros en
  la ruta temporal del worktree; artefacto de la copia.
- `git-hook`: `.git` es un puntero de worktree que escapa del project root;
  artefacto del worktree, no del checkout principal.

Los 4 warnings del resumen (11 entradas incluyendo las anteriores) son:
journal/outbox (137 pendientes), `structure-index` stale en la copia,
`verification-evidence` (52 checks legacy declarados sin verify-run) y
`review-independence` (1 revision legacy sin sesiones registradas). En una
corrida posterior aparecio ademas `host-roots` por dos comandos generados por
el plugin de telemetria de OpenCode durante el smoke de TUI; se documenta en
`docs/internal/ux-smoke-viewer-tui-2026-12-31.md` y se retiraron esos dos
ficheros ignorados del worktree. Tras la tarea 701fc008, `doctor` reconoce
esas dos plantillas exactas como artefactos conocidos del plugin sin warning
(`knownPluginArtifacts`), con el contrato y los limites en
`docs/native-hosts.md`.

## Comparacion antes/despues

Linea base del contrato (revision profunda 2026-12-29) frente al snapshot
anterior de este documento (misma fecha, primera ola) y la medicion actual:

| Metrica | Contrato 2026-12-29 | Snapshot previo 2026-12-31 | Actual 2026-12-31 | Lectura honesta |
| --- | --- | --- | --- | --- |
| Doctor | 22.600-30.500 ms | 13.577 ms | 6.034 ms (rango 6.034-12.587 ms) | mejora grande pero sigue >5 s; carga concurrente eleva la cola |
| Contexto | 1.400-2.100 ms | 1.468 ms (39.728 B / 9.932 estTok / 3 avisos) | 1.726 ms (31.716 B / 7.929 estTok / 2 avisos; hasta 3.090 ms) | paquete mas pequeno, pero objetivo <1 s no cumplido |
| `listJournalPending` | 900 ms (0,9 s) | no medido en el snapshot | 624 ms (API `pending?limit=5`); 944 ms (`journal/operations?limit=5`) | sigue siendo lento para UI; medido en smoke, no en script base |
| `task list` | 6,1 MB | 6.318.509 B | 299.855 B sobre 48 tareas activas | el corpus activo bajo de 958 a 48 tareas (archivo); por tarea sigue ~6,2 KB, el objetivo <100 KB no esta resuelto |
| Help | 64,5 KB | 64.908 B (full por defecto) | brief 1.038 B / 260 estTok; full 65.333 B / 16.334 estTok | brief por defecto resuelto; full sin presupuestar y +425 B |
| MCP status | 47 ok / 7 warnings / 104 failures (102 generados) | 51 ok / 10 warnings / 4 failures | 51 ok / 4 warnings / 7 failures | se elimino el ruido de hosts no OpenCode; quedan 5 generados + 2 artefactos de entorno |
| Outbox pendiente | 137 | 137 | 137 | sin cambios |
| Tests | 329 archivos | 390 + 5 eval | 422 + 5 eval | +32 archivos de test en esta ola |
| Modulos `src/` | 211 | 229 | 234 | +5 modulos |
| Cobertura | 129/211 | no medida | no medida | sin evidencia nueva |
| Checks fuertes | no medido | 7/7, 0.256 s | 7/7, 0.086 s | verde, mas rapido |
| Docs mecanicos | contradicciones reportadas | no medido en snapshot | `generate-docs`, `check-doc-claims` y `docs-cli-drift` verdes | verde mecanico; no sustituye revision semantica |

Notas de honestidad:

- `estimatedTokens` es `utf8-bytes/4`, nunca el tokenizador del anfitrion.
- El corpus activo de esta medicion tiene 48 tareas y 20 planes; las cifras
  de tareas/revision/archivos no son comparables 1:1 con el snapshot de 958
  tareas de la primera ola. La bajada de `task list` y de tareas aceptadas es
  sobre todo del corpus archivado, no una optimizacion de payload.
- La cobertura de `src/**` no se ejecuto aqui porque la suite completa de
  cobertura ronda decenas de minutos; el script la deja como no medida y el
  comando exacto queda arriba.
- El defect escape es `ACCEPT -> ACT` sobre el registro; no hay etiquetas
  semanticas de defecto en Scopegrain y por tanto no es un conteo de defectos.
- La compresion opt-in de colas de worklog se valida en codigo y en un A/B
  determinista de fixture; no se ejecuto un A/B con modelo real.
- El doctor tiene ruido de entorno en la copia del worktree (`integrity-key`,
  `git-hook`) y estado generado desactualizado (`generated`); se separan en el
  desglose para no atribuirlos a una regresion del producto.

## Brecha frente a objetivos

| Objetivo | Medido | Estado |
| --- | --- | --- |
| `doctor` < 5.000 ms | 6.034 ms (rango 6.034-12.587 ms) | brecha; tarea c358c131 y familia de rendimiento |
| `context` < 1.000 ms | 1.726 ms (hasta 3.090 ms) | brecha; tarea c358c131 |
| `task list` < 100 KB | 299.855 B | brecha; tarea 97e0e148; el corpus activo es 48 tareas |
| Help acotado por presupuesto | brief 260 estTok (dentro); full 16.334 estTok | brief cerrado; full sigue fuera de presupuesto (4f9bdead, e6fd1d54) |
| Outbox pendiente 0 o retiro aprobado | 137 | brecha; tarea 85e6d370 y comando `vantadb sync` o `journal compact --retire-pending` |
| Cobertura `src/**` con suelos | no medida | brecha de evidencia; tarea 3588f1df |
| Contradicciones de docs | checks mecanicos verdes | verde mecanico; falta revision semantica y claims |
| Revision independiente real | 13 aceptadas, 0 escapes, 13 `waived` | sin revisores registrados en el corpus activo; protocolo listo (58ecf626) |

## Scorecard y tareas concretas

No se inflan notas: ninguna dimension llega a 9/10. Las notas cualitativas de
la revision profunda del 2026-12-29 se mantienen como referencia y esta ola no
las sube sin evidencia nueva:

| Dimension | Nota | Datos que impiden subirla |
| --- | --- | --- |
| Core | 7/10 | doctor 6-12,6 s >5 s; contexto 1,7-3,1 s >1 s; outbox 137; plan status con 19/20 planes con miembros archivados no resueltos (ver smoke UX) |
| Seguridad | 7.5/10 | sin nueva evidencia de seguridad en esta corrida |
| OpenCode | 6/10 | `opencode v2.7.0` lista 6 plugins y la TUI arranca/renderiza, pero sidebar Ensemble, toasts de cuota/telemetria y reporter interactivo no se ejercieron |
| Verificacion | 6.5/10 | checks fuertes verdes y docs mecanicos verdes; cobertura `src/**` sin medir; 13 aceptadas con 13 `waived` |
| Rendimiento | 5/10 | doctor mejoro pero sigue arriba del objetivo; contexto no mejora; `/api/metrics` 3.390 ms y endpoints de journal 624-944 ms en smoke |
| CLI/MCP | 5.5/10 | help brief cerrado (260 estTok); `task list` 300 KB >100 KB; MCP status 7 failures (5 generados + 2 entorno); outbox 137 |
| Viewer | 6/10 | 18 vistas renderizan sin errores de pagina; error CSP en cada carga; planes en 0% por TASK_NOT_FOUND; etiqueta de Mapa "253 de 48 tareas enlazadas" |
| Docs | 6/10 | `generate-docs --check`, `check-doc-claims` y `docs-cli-drift` verdes; no se re-auditaron claims semanticos y persiste el hallazgo de contradicciones de la revision profunda |
| Producto | 4.5/10 | plan status roto con el corpus archivado, TUI interactiva sin verificar y onboarding/outcomes sin evidencia nueva |

Tareas concretas de cierre de brecha ya registradas:

- Rendimiento de `doctor`/`context`: c358c131.
- Payload de `task list` y filtros: 97e0e148.
- Help breve por defecto: 4f9bdead y e6fd1d54 (brief resuelto; full pendiente).
- Deuda operativa de doctor/context (outbox, indice, docs derivados): 85e6d370.
- Cobertura completa con suelos: 3588f1df.
- Revision independiente real y defect escape: 58ecf626.
- Contexto/memoria y compresion opt-in: 9e465b01.
- Checkpoints de aprobacion y telemetria: c926ff54.
- Reloj y entrega tardia en recursos: b61257a5.
- Evidencia de OpenCode fuera de Windows: cdeb8fec; smoke vivo de OpenCode: 762721ec.
- Defectos UX del smoke 2026-12-31 (planes archivados, CSP, Mapa, latencias):
  ver `docs/internal/ux-smoke-viewer-tui-2026-12-31.md`.

## Limites

- El reporte es una medicion local de una maquina y un worktree; no es un
  benchmark de CI ni una promesa de rendimiento en otra maquina. Las corridas
  se hicieron con carga concurrente de la sesion, de ahi el rango de tiempos.
- Los scripts no descargan, instalan ni escriben estado del proyecto; solo
  leen archivos y, con `--out`, escriben el JSON indicado. La copia de
  `.scopegrain` y de `viewer/node_modules` para el smoke fue lectura del
  checkout principal; no se escribio en el.
- Ninguna metrica sustituye la revision humana ni prueba identidad
  autenticada; las fronteras de confianza siguen las de methodology y
  security.
- `scripts/strong-checks.mjs` es seguro para local o CI (sin red ni
  escrituras); cuesta ~0.09 s por corrida y cubre dos modulos puros, no el
  codigo completo. Puede ejecutarse como paso informativo o gate propio.
