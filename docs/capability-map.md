# Scopegrain — Mapa completo de capacidades

<!-- GENERATED:reference-state -->
Catálogo detallado de superficies, subsistemas, comandos y garantías del harness. Estado de
referencia: rama `develop`, `scopegrain@0.3.2`, catálogo `507` entradas (`manifest.json`
v`0.2.7`, organizado físicamente por tiers `core`, `advanced` y `experimental`); la cifra
vigente de la suite de tests se registra en [verification](internal/verification.md) (cambia
con cada ejecución).
<!-- /GENERATED:reference-state -->

> Convenciones: *(write)* = muta estado; *(preview/apply)* = dry-run por defecto,
> `--apply` confirma; lo demás es read-only. `--yes`/`--force` no existen: toda
> confirmación es explícita. Salida siempre JSON (stdout resultados, stderr errores).

---

## 1. Superficies de entrada

<!-- GENERATED:entry-surface-rows -->
| Superficie | Inventario | Acceso |
|---|---|---|
| CLI `bin/scopegrain.mjs` | 208 subcomandos registrados en 50 familias del dispatcher, imports perezosos por comando | Humano y agente |
| MCP `src/mcp/server.mjs` | 79 tools `scopegrain_*`: 43 `READ_ONLY` + 6 `READ_BACKEND` (`openWorldHint`, spawn del binario VantaDB enrolado) + 30 de escritura (28 `WRITE_LOCAL` + 2 `WRITE_DISCARD`) | Hosts MCP (stdio por defecto; mcp --http loopback opt-in) |
| API local `src/api/server.mjs` | 46 rutas `/api/*` servidas por GET | Loopback-only; solo lectura por defecto — 4 endpoints admiten PUT solo con el opt-in `--allow-write`, `--allow-config-write`, `--allow-data-write` o `--allow-global-config-write` |
| Visor `viewer/` (`scopegrain view`) | 18 vistas React 19 + TS + Vite + Tailwind | Solo lectura por defecto; editores opt-in de config (proyecto/global) y datos, humano |
| Catálogo `resources/manifest.json` | 507 entradas + 37 aliases | Proyectable al proyecto |
<!-- /GENERATED:entry-surface-rows -->

---

## 2. CLI — catálogo por dominio

### 2.1 Descubrimiento y onboarding

| Comando | Qué hace |
|---|---|
| `inspect` | Snapshot acotado de manifiestos (7 stacks `MANIFEST_STACK`: node, rust, python, go, java, php, ruby — más dotnet por extensión, lockfiles por presencia, scripts test/lint/build de package.json, AGENTS/CLAUDE/README, fingerprint sha256). Guarda `discovery.json` con el `projectSummary` añadido (lenguajes con UN principal por LOC, objetivo con fuente, módulos con rol); `--save [--apply]` la re-pina |
| `investigate [--save] [--diff]` | Análisis semántico: + dart/flutter/swift/gradle, topología monorepo, plataformas, frameworks de test, CI, hosts, i18n, layout. Sugiere respuestas de init con confianza+evidencia. `--save` persiste un research record. `--diff` compara la evidencia actual contra `discovery.json`+config: fingerprint, manifiestos/lockfiles ±/retenidos, contenido cambiado, stacks/comandos ±, señales de host nuevas, decisiones stale, notas |
| `assess --input DIFF` | Clasificación de riesgo solo-por-evidencia sobre un unified diff (paths, modos, contenido): tier `passive|medium|high`, razones, `review_due`. Fail-closed, solo lectura, sin git/child_process; `--assessment` reporta discrepancia vs riesgo declarado |
| `init` | Onboarding: investiga, pregunta nombre/locale/hosts/methodology, **13 rutas** (`plans tasks reports research decisions memory state reviews strategy avance specs wiki references`), **8 flags de versionado**, propone `.gitignore` acotado y siembra el índice estructural. `--defaults`/`--answers` para no interactivo |
| `adopt` | Determinista: reporta config, enrollment y journal de un proyecto con restos previos; `--apply` solo crea el enrollment si `adoptable` |
| `doctor` | En un proyecto sano enrolado, ~45 filas de check: 31 familias con nombre + 13 `paths.*` + la condicional `journal-internals`; `upgrade` añade una fila ante divergencia de snapshot. Warnings de discovery por truncamiento son warnings globales, no checks; instalación + salud operativa |
| `structure scan/status/show` | Índice estructural acotado del árbol: inventario, LOC/bytes por lenguaje, imports, aristas internas/externas, fan-in/fan-out, complejidad heurística, fingerprint determinista. `scan --apply` persiste en `<state>/cache/structure-index.json`; `status` reporta frescura sin re-escanear; `context` lo expone al agente |
| `update [--reconcile]` | Re-proyecta archivos generados desde la instalación actual; `--reconcile` reescribe solo los divergentes bajo raíces del harness y los destinos host aplicables demostrablemente generados (merge targets y archivos manuales siguen como `conflict`); la acción `managed` refresca in-place solo regiones `SCOPEGRAIN:BEGIN..END`; reporta `hostBridges` |
| `uninstall` | Borra solo lo demostrablemente creado por el harness; archivos divergentes quedan `leftBehind` |

### 2.2 Contexto y workflow

| Comando | Qué hace |
|---|---|
| `context [--tail N] [--no-vantadb] [--no-structure]` | Packet de arranque de sesión: instrucciones, `context.md` del usuario, `locale`, workspace, tareas listas, goals, journal pendiente, worklog reciente y savepoint estructurado verificado por journal (degradable, nunca aborta). `--no-structure` sirve el índice persistido sin re-escanear (`structureDebounceMs` existe a nivel API); `tokenEstimate` declara `excludesSelf:true` y la cifra auto-inclusiva `wire`; `warnings[]` avisa cuando el wire supera el presupuesto advisory `packetBudgetTokens` (16000, `policy/operation-limits.json`) |
| `workflow COMMAND` | Packet de un comando instalado: resources + modes + host + profile + interaction |
| `task check-action` | Gate: ¿puedo ejecutar ACTION sobre la tarea ahora? (acciones abstractas read/edit/propose/…; `interceptsNativeTools:false` en core/policy — los hook-gates instalados (edit y, donde está cableado, exec) son un canal explícito separado) |
| `task gate` | Endpoint de decisión para hooks de host: mismo chequeo + contrato de salida 0/2/3/1 (fail-closed) |
| `host gate` | Propuesta read-only del canal de gate; Devin/OpenCode/Antigravity proyectan artifacts instalables por `host activate --apply` para clase edición y —donde está cableado— ejecución, el resto queda manual o `documented-only` |
| `task suggest` | Heurístico sugerente tipo-tarea → capacidades: candidatas rankeadas con `reasons` declaradas, pins protectores de riesgo y ajuste acotado por outcomes históricos; nunca inyecta en el packet. `--record --skills` persiste una selección explícita en `task.skills` + nota auditable `SKILLS_CARGADAS[fase]` |
| `methodology check` | Readiness de tarea hacia `ACT`/`ACCEPT` según modo metodológico; `--outcome-evidence` simula el report |
| `savepoint save/show` | Savepoint estructurado de continuidad (sesión/tarea activa, hipótesis, decisiones pendientes, `nextStep`): snapshot completo create/supersede en una operación journaled CAS; la lectura verifica el tip contra el journal y degrada fail-closed |

### 2.3 Tareas, planes, sesiones

| Comando | Qué hace |
|---|---|
| `task create/list/show` | Records V3 con dependencias, scope, metodología; extensión aditiva `tags` (≤32 etiquetas libres acotadas) y `blastRadius` estructurado (`summary`, `affectedPaths` canónicas, `riskNote`) |
| `task meta` | Actualiza campos (patch controlado, bump de revisión), incluidos set/clear CAS de `tags` y `blastRadius`; bajar `dataClassification` exige `approvalRef` de una aprobación registrada |
| `task disposition` | `deferred\|icebox\|future\|discarded\|cancelled`; discarded/cancelled bloquean todo salvo ABANDON |
| `task note` / `task step` | Notas y estado por paso (pending/done/skipped) |
| `task transition` | CAS + evidencia + gates metodológicos/terminales + enforcement owner-decision y closeContract del plan |
| `task doc` | Render del documento de contrato de la tarea |
| `task activate/active/deactivate` | Puntero de tarea activa (`SCOPEGRAIN_TASK` > `<state>/active-task`); slugs `NNN-` monotónicos por tarea |
| `task converge` | Compara implementación vs spec/plan/tasks → findings tipados + veredicto; `--record` persiste create-only |
| `task analyze` | Reporte cross-artifact con severidades y cobertura spec↔plan↔tasks |
| `task checklist` | Artefactos `CHK###` reviewer-owned (create-only, CAS, gate en converge) |
| `plan create/list/show/next` | Planes con tasks y dependencias; V3 admite `waveOrder`, miembros con `wave`/`lane`, `origin` residual y `blocking` owner-decision (pendientes bloquean ACT), más gobernanza `aggregateRisk`/`closeContract`/`standingAuthorizations` (las posturas verificables de closeContract se aplican; requirements/risk/authorizations siguen declarativos); `plan next --waves` expone cohortes declaradas + schedule DAG derivado |
| `plan stories` | Render `tasks.md` por user-story (`T###`, `[P]`, fases) |
| `plan run` | Scheduling por olas respetando el DAG de dependencias; las lanes declaradas se exponen como canales seriales de coordinación sin reemplazar el DAG |
| `plan continue` | Driver determinista entre turnos: retoma desde el checkpoint de run-state, devuelve la siguiente iteracion y para en `hooks halt`, estado terminal, Gate V/aprobacion sin respuesta, presupuestos o sin-progreso; el host repite el tick |
| `session create/show/record/resume` | Sesiones con presupuesto explícito de operaciones (límite `maxSessionEvents`), CAS, lock propio, eventos ACT; presupuesto de tokens auto-reportados opcional (`tokenLimit`, `self-reported-unverified`) |

### 2.4 Journal (integridad transaccional)

| Comando | Qué hace |
|---|---|
| `journal list/show` | Operaciones y eventos; resuelve `operations/` + `archive/operations/` |
| `journal recover` | Finaliza o abandona una operación interrumpida (crash recovery, nunca replay) |
| `journal compact` | Archiva ops terminales a `archive/operations/` (rename atómico, idempotente, procedencia intacta); `--retire-pending --reason TEXT` retira ademas las committed sin proyectar con recibo en `archive/retirements/` |
| `journal legal-hold place/list/release` | Marca de conservacion por operacion sobre la API core (bloquea archivar/retirar/desindexar en compact); `release` exige digest esperado + owner/reference/reason y deja recibo auditado |

### 2.5 Records owned (cadena de propiedad criptográfica)

Cada tipo es una cadena hash: genesis + updates encadenados, binding de scope
(UUIDs), snapshot verificable, sidecar de ownership en `<state>/record-ownership/`.
Implementados sobre `owned-store.mjs` (factory) + `owned-chain.mjs` (primitivas).

| Dominio | Comandos |
|---|---|
| Specifications | `specification create/show [--owned]` |
| Designs | `design create/show --owned` (vinculados a spec por digest) |
| Outcomes | `outcome create/show --owned` (report V2 con 9 campos computados) |
| Captures | `capture create/show`, `capture proposals` (desde journal + lessons), `capture review` (HITL; `rule` ademas escribe borrador en overlay) |
| Notes | `note create/show/list/links/search` (texto libre owned bajo `<memory>/notes`, enlaces a notas probadas; MCP `note_create/get/list/search/links`) |
| Artifacts | `artifact add/list/show KIND` |
| Approvals | `approval target/create/show/answer` (pendientes/respondidas/revocadas) |

### 2.6 Memoria, goals, métricas, actividad

| Comando | Qué hace |
|---|---|
| `memory add/list --log lessons\|outcomes\|progress` | Worklogs JSONL; rotación best-effort a `memory/archive/` por tamaño, ventana máxima de líneas o TTL de inactividad en logs episódicos; lectura por ventana de cola acotada con continuación archive-aware donde el consumidor lo pide |
| `goal create/list/show/transition/update` | Goals vinculados a tareas, progreso agregado y actualizacion CAS de metricas de medicion |
| `metrics` | Agregados de store + tasas de outcome por skill derivadas del log activo y archivado, con cobertura explícita |
| `outcome create/show --owned` | Informe canónico: report V2 ligado a tarea formal o a tarea light bajo `closeContract.outcome: "required"` (campos formales en `null`) |
| `report save/list` | Alias legado deprecado: snapshots del doctor (canónico: `outcome create`) |
| `activity record` | Actividad que enlaza tarea + progreso |

### 2.7 Catálogo, recursos, hosts, hooks

| Comando | Qué hace |
|---|---|
| `catalog list/show/check/select` | Manifiesto canónico, snapshots SHA-pinned, drift |
| `catalog legacy/legacy-show` | Procedencia congelada de recursos legacy (solo metadata) |
| `resource search/diagnose` | Recursos instalados vs snapshot; tamper-evidence |
| `resource restore-plan/restore` | Restore CAS con re-verificación TOCTOU |
| `host activate` | <!-- GENERATED:host-surface -->Fragmentos nativos por host+surface; 17 hosts conocidos: claude, codex, opencode, devin, antigravity, copilot, cursor, hermes, generic, cline, roo, kilo, gemini-cli, windsurf, zed, codebuddy y joycode. Cada destino declara `activationMode: apply\|merge\|manual` (el campo legado `manualMerge` se conserva deprecado); los merge targets (`.mcp.json`, `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`, `.agents/mcp_config.json`, `.devin/mcp_config.json`) son machine-local, gitignored y auditados por el check `host-merge-targets` de `doctor`. Proponer ≠ activar; solo destinos project-local. Tiers de soporte host-level: 1 hosts son `supported` (`opencode`); el resto es `experimental`. Overrides de surface: `antigravity:ide=experimental`. 3 hosts (`devin`, `opencode` y `antigravity`) también pueden instalar artefactos hook-gate explícitos para tools de clase edición y —donde está cableado— de clase ejecución (OpenCode edit+exec; Devin/Antigravity solo edit)<!-- /GENERATED:host-surface --> |
| `hooks install/uninstall` | Bloque administrado en `post-commit`, idempotente, nunca toca hooks del usuario |
| `helper install/list` | Helper scripts project-local con manifiesto declarativo (el harness nunca los ejecuta) |
| `specification clarify` | Sesiones de clarificación fechadas, create-only, sobre la spec |
| `constitution show/set` | Constitución versionada semver + complexity tracking |

### 2.7b Distribución declarativa (familia `dist`)

| Comando | Qué hace |
|---|---|
| `dist run` | Runner de workflows declarativos: solo primitivas whitelisted del harness (`task.transition`, `methodology.check`, `converge.*`, `analyze.task`, `checklist.*`, `noop`), args cerrados por op — `task.transition` acepta `verification`/`review` (`evidence` como alias, ambos juntos se rechazan); checkpoints atómicos en `<state>/workflow-runs/`, resume sin re-ejecución |
| `dist stack` | Fusiona catálogos `file://` por prioridad; URIs remotas = `REMOTE_CATALOG_UNSUPPORTED` (nunca descarga) |
| `dist compose` | Composición en capas `replace/prepend/append/wrap` de recursos |
| `dist validate` / `dist bundle-validate` | Validación de submissions: id slug, semver, `source.uri`, sha256 obligatorio en fuentes remotas; bundles con pins + detección de missing |
| `dist bundle-install` | Copia fuentes `file://` requeridas bajo `<configDir>/bundles/<id>/` (256 archivos / 16 MiB max, create-only, idempotente, provenance content-addressed); dry-run por defecto, `--apply` escribe |
| `dist bundle-mount/unmount` | Monta/desmonta un bundle instalado en el catálogo del workspace |
| `dist bundle-uninstall` | Retira un bundle instalado; `--keep-files` conserva los archivos copiados |
| `dist mounted-list` | Lista las entradas montadas activas |
| `dist extension-register/list/activate/deactivate` | Registro create-only + lifecycle `registered→active⇄disabled`; activate valida `contributes` contra el catálogo del workspace |
| `dist extension-remove` | Retira una extensión registrada (debe estar `disabled` primero) |
| `dist preset-register/list` | Registro create-only de presets; `overrides` con `target` (`*`, `kind/*`, `kind/id`) se consumen en `buildWorkflowPacket` con traza en `packet.presets.applied` |
| `dist preset-remove` | Retira un preset registrado |
| `dist selftest` | Autodiagnóstico del subsistema dist |
| `dist journal` | Lee el trail CAS de mutaciones (`--tail`, `--registry`, `--op`, `--id`) |
| `dist pack` | Empaqueta un directorio en un bundle determinista (`--source DIR --out FILE`) |

### 2.8 Verificación acotada

| Comando | Qué hace |
|---|---|
| `verify discover` | Infiere candidatos desde manifests reales (nunca inventados; pm ambiguo → skipped) |
| `verify add/approve/approve-discovered` | Whitelist explícita, tamper-evident, preview+apply |
| `verify run ID` | Ejecuta solo comandos aprobados como argv literal (nunca shell): timeout acotado, output capado, `--fail-on-error` opcional, asserts literales de salida (`--expect-exit/-stdout/-stderr`); en workspace enrolled journala evidencia `verify-run` y devuelve `runEvidence.reference` para verification `schemaVersion:2` |

### 2.9 Ciclo de vida de la instalación

| Comando | Qué hace |
|---|---|
| `backup --to REL` | Bundle auto-descriptivo con hash por entrada; streaming, create-only |
| `restore --from REL` | Restore con re-verificación TOCTOU y rollback por `createdAbs` |
| `view` | Sirve API loopback (solo lectura por defecto; 4 PUT opt-in acotados) + visor estático |

### 2.10 Integración VantaDB (opcional, nunca autoritativa)

`vantadb setup/status/sync/get/search/list/reinforce/recall/context/distill/sync-memory`
— proyección L1 del journal/worklogs al motor de memoria externo; `binarySha256`
obligatorio en `vantadb.json` (verificado antes de cada spawn), spawn con
allowlist de env (sin herencia de `process.env`), `secretEgressCheck` bloquea
nombres/patrones de secretos en la proyección; solo drena eventos
committed+acked.

### 2.11 Otros

| Comando | Qué hace |
|---|---|
| `mcp` | Arranca el servidor MCP (stdio) |
| `workspace show/init` | Enrollment con binding opaco |

### 2.12 Preview/apply y mutación

Las tablas de arriba enumeran verbos, no su contrato de escritura. Cómo
leerlas (`src/cli/surface.mjs`, [cli-reference](cli-reference.md)):

- **Preview por defecto, escribe con `--apply`** (siete verbos):
  `helper install`, `report save`, `task activate`, `task deactivate`,
  `task doc`, `journal checkpoint` y `savepoint save`. Sin el flag devuelven
  `mode: 'dry-run'`, `applied: false` y un `plan` con el efecto exacto;
  el resto de verbos mutantes del CLI sigue la misma convención.
- **Excepción normada — registro local de `dist`**: `extension-register`,
  `extension-activate`, `extension-deactivate`, `bundle-mount`,
  `bundle-unmount` y `preset-register` mutan el registro al momento, sin
  preview ni `--apply`: son append/flip acotados y no destructivos (los
  duplicados chocan con `CONFLICT`), no mutaciones del árbol. Los verbos
  destructivos de la familia (`bundle-uninstall`, `extension-remove`,
  `preset-remove`) sí previewan. Contrato completo en
  [cli-reference](cli-reference.md).
- **Cómo distinguir un verbo mutante**: la tabla canónica `COMMAND_SPECS`
  de `src/cli/surface.mjs` declara `flags` y `usage` por verbo; es mutante
  si su `usage` incluye `--apply` o si pertenece a la excepción de registro
  de `dist`. Las notas de esa misma tabla resumen la convención para todo
  el CLI.

---

## 3. MCP — <!-- GENERATED:mcp-total-heading -->79<!-- /GENERATED:mcp-total-heading --> tools `scopegrain_*`

### Read-only locales (<!-- GENERATED:mcp-readonly-count -->43<!-- /GENERATED:mcp-readonly-count -->) — `readOnlyHint`, `openWorldHint:false`

<!-- GENERATED:mcp-readonly-list -->
`approval_get`, `approval_target`, `artifact_get`, `catalog_get`, `catalog_list`,
`check_action`, `checklist_get`, `checklist_list`, `get_task`, `goal_list`, `goal_show`,
`inspect`, `list_tasks`, `mcp_inventory`, `memory_proposals`, `memory_read`,
`memory_status`, `methodology_check`, `metrics`, `migration_get`, `note_get`, `note_links`,
`note_list`, `note_search`, `plan_get`, `plan_next`, `plan_preview`, `resource_diagnose`,
`resource_search`, `session_get`, `skills_list`, `skills_search`, `skills_show`,
`skills_status`, `specification_get`, `status`, `task_link_suggest`, `task_suggest`,
`tools_discover`, `tools_list`, `tools_show`, `verify_list`, `workflow_packet`
<!-- /GENERATED:mcp-readonly-list -->

### Read-only con backend (<!-- GENERATED:mcp-backend-count -->6<!-- /GENERATED:mcp-backend-count -->) — `readOnlyHint` + `openWorldHint:true`

Semántica de lectura, pero el handler lanza el binario `vantadb-server`
enrolado y envía datos al backend de memoria configurado:

<!-- GENERATED:mcp-backend-list -->
`context`, `memory_context`, `memory_get`, `memory_recall`, `memory_search`,
`session_resume`
<!-- /GENERATED:mcp-backend-list -->

### Escritura local (<!-- GENERATED:mcp-write-count -->30<!-- /GENERATED:mcp-write-count -->)

| Tool | Mutación | Anotación |
|---|---|---|
| `scopegrain_next_task` | Reclama la siguiente tarea cuando se pasa `claimBy` (read si se omite) | `WRITE_LOCAL` |
| `scopegrain_task_meta` | Aplica un patch controlado de metadatos con CAS de revisión | `WRITE_LOCAL` |
| `scopegrain_memory_add` | Append a un worklog `lessons\|outcomes\|progress` | `WRITE_LOCAL` |
| `scopegrain_goal_create` | Crea un goal | `WRITE_LOCAL` |
| `scopegrain_note_create` | Crea una nota libre owned bajo las rutas de memoria del proyecto (dry-run por defecto; `apply: true` escribe) | `WRITE_LOCAL` |
| `scopegrain_goal_update` | Actualiza `metrics`/`successMetrics`/`guardrails` de un goal existente con CAS por revisión; id, título y estado no cambian | `WRITE_LOCAL` |
| `scopegrain_task_transition` | Transición FSM de tarea con `--apply` (dry-run si se omite) | `WRITE_LOCAL` |
| `scopegrain_task_repair` | Repara evidencia almacenada inválida (`verification`/`review`) sobre una tarea atascada, con la misma semántica CAS que `task repair` (dry-run por defecto; `apply: true` persiste; los registros owned fallan cerrado con `OWNED_TASK_REPAIR_UNSUPPORTED`) | `WRITE_LOCAL` |
| `scopegrain_task_create` | Crea tarea (input record o campos planos) | `WRITE_LOCAL` |
| `scopegrain_task_disposition` | Fija/limpia la disposición de una tarea | `WRITE_DISCARD` (`destructiveHint`: semántica de descarte) |
| `scopegrain_goal_transition` | Transición de goal; acepta los 9 estados V2 (`open`, `achieved`, `dropped`, `proposed`, `active`, `at-risk`, `verifying`, `stalled`, `abandoned`) | `WRITE_DISCARD` (`destructiveHint`: `dropped`/`abandoned` descartan el goal) |
| `scopegrain_migration_create` | Prepara un artefacto de migración formal-binding gobernado para una tarea legada pristine (dry-run por defecto; `apply: true` escribe el artefacto create-only) | `WRITE_LOCAL` |
| `scopegrain_migration_apply` | Aplica la migración formal-binding preparada | `WRITE_LOCAL` |
| `scopegrain_plan_update` | Parche de gobernanza sobre un plan owned probado: resuelve o declara blockings owner-decision y/o fija el `closeContract` (dry-run por defecto; `apply: true` commitea con CAS) | `WRITE_LOCAL` |
| `scopegrain_tools_register` | Registra una herramienta del proyecto: el `sha256` se deriva del fichero de entrada real (dry-run por defecto; `apply: true` escribe el registro atómico) | `WRITE_LOCAL` |
| `scopegrain_tools_remove` | Elimina una herramienta registrada por id o nombre (dry-run por defecto; `apply: true` escribe el registro atómico) | `WRITE_LOCAL` |
| `scopegrain_verify_add` | Registra un comando de verificación con argv literal (sin sintaxis de shell; cwd relativo al proyecto; dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_verify_approve` | Aprueba explícitamente un comando registrado y fija el ejecutable resuelto (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_verify_run` | Ejecuta un único comando aprobado con spawn de argv literal, timeout y asserts de salida (sin shell) | `WRITE_LOCAL` |
| `scopegrain_approval_create` | Crea una aprobación pendiente ligada al contenido de un target descrito (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_approval_answer` | Responde una aprobación individual o lote cubierto por `policy/auto-approve.json` (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_specification_create` | Crea una especificación V2 tipada o, con `owned: true`, un registro owned con ownership probado | `WRITE_LOCAL` |
| `scopegrain_design_create` | Crea un diseño V2 ligado a una spec o, con `owned: true`, un registro owned | `WRITE_LOCAL` |
| `scopegrain_outcome_create` | Crea evidencia de outcome para una tarea formal en REVIEW o, con `owned: true`, un registro owned | `WRITE_LOCAL` |
| `scopegrain_task_authorize` | Autoriza una evaluación metodológica en estado `missing` con CAS (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_task_reassess` | Reemplaza la evaluación metodológica de una tarea ligera con CAS (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_task_link` | Añade una dependencia o relación tipada a una tarea, rechazando autoenlaces (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_task_unlink` | Retira una dependencia o relación tipada de una tarea (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_checklist_create` | Crea una checklist de revisor ligada a una tarea (dry-run por defecto) | `WRITE_LOCAL` |
| `scopegrain_checklist_mark` | Fija el veredicto de un ítem de checklist con CAS por revisión (dry-run por defecto) | `WRITE_LOCAL` |

Ver `resources/advanced/references/mcp-tools.md` para la clasificación canónica por tool.

Reglas: argumentos acotados y schemas estrictos; importar `server.mjs` nunca
arranca transporte ni exige deps extra; errores core pasan sin traducir.

---

## 4. API local — <!-- GENERATED:api-route-count -->46<!-- /GENERATED:api-route-count --> rutas GET (<!-- GENERATED:api-write-note -->4 endpoints admiten PUT opt-in<!-- /GENERATED:api-write-note -->)

<!-- GENERATED:api-route-list -->
`/api/health` · `config` · `data` · `global-config` · `workspace` · `tasks` ·
`tasks/link-suggest` · `tasks/:id` · `tasks/:id/doc` · `plans` · `plan-docs` ·
`plan-docs/:name` · `plans/:key` · `plans/:key/status` · `artifact-docs` ·
`artifact-docs/:kind/:name` · `artifacts` · `artifacts/:kind/:id` · `journal/operations` ·
`journal/operations/:id` · `journal/operations/:id/events/:eventId/snapshot` ·
`journal/pending` · `captures` · `notes` · `memory` · `checklists` · `constitution` ·
`active-task` · `goals` · `goals/:id` · `metrics` · `reports` · `reports/:name` ·
`sessions` · `sessions/:id` · `approvals` · `approvals/:id` · `catalog` ·
`catalog/:kind/:id` · `write-token` · `verify` · `vantadb` · `workflow` · `repo` ·
`graph/files` · `rules`
<!-- /GENERATED:api-route-list -->

Seguridad: loopback únicamente, anti-DNS-rebinding (Host/Origin),
`Cache-Control: no-store`, `nosniff`, `no-referrer`. Solo lectura por
defecto: todo método no-GET recibe 405. El acceso de escritura es opt-in —
`PUT /api/catalog/:kind/:id` (edición acotada de documento de catálogo con
verificación CAS y cuerpo JSON acotado) existe solo cuando la API se arranca
con `--allow-write` (`view --allow-write`); sin ese opt-in el PUT recibe 403
`WRITE_DISABLED` en vez de 405, para distinguir capacidad deshabilitada de
método inexistente. La superficie estática del visor sigue siendo GET-only
en todos los modos.

## 5. Visor — <!-- GENERATED:viewer-count -->18<!-- /GENERATED:viewer-count --> vistas

<!-- GENERATED:viewer-list -->
Resumen · Dominios · Tareas · Tablero · Planes · Metas · Gobierno · Sesiones ·
Aprobaciones · Diario · Artefactos · Propuestas · Memoria · Informes · Mapa · Métricas ·
Catálogo · Sistema
<!-- /GENERATED:viewer-list -->
(Mapa = DAG de dependencias + funnel de lifecycle).

La vista experimental **GitHub/Repo** (19.ª) queda oculta de la navegación por
defecto y solo se habilita con `experimental.viewer.repo: true` en
`.scopegrain/config.json`; `/api/repo` sigue disponible en solo lectura.

Producto: Markdown renderizado (react-markdown+GFM), i18n EN/ES, `ErrorBoundary`
por pestaña con retry y detalles colapsables, a11y (teclado en filas, `aria-*`,
SVGs etiquetados), toolchain completo (vitest+RTL, eslint flat, typecheck, CI lane).

---

## 6. Máquina de estados (`policy/workflow.json`)

Estados (11): `PLAN → ACT → VERIFY → [COLLATERAL] → EVALUATE → REVIEW → ACCEPT → CLOSE`,
más `RESEARCH`, `STALL`, `ABANDON` (terminal). Reglas:

- CAS obligatorio (`expectedRevision`); evidencia prohibida en `→ACT` (la anula).
- `REVIEW→REVIEW` solo para adjuntar evidencia verification/review.
- Gate universal de ACCEPT: todos los checks `pass` + review `approve`
  (`fresh`: reviewerContext ≠ authorContext; `waived`: owner+reference+reason).
  Contratos estrictos opt-in: verification `schemaVersion:2` exige cada check
  ligado a un `verify run` journaled, único y coincidente; review fresh
  `schemaVersion:2` exige `authorContextId`/`reviewerContextId` distintos y
  registrados como sesiones. Ambos se revalidan en attach/ACCEPT/CLOSE;
  payloads legacy quedan grandfathered y `doctor` los marca como warnings.
- Gate metodológico re-evaluado en `→ACT`, `→ACCEPT` y `→CLOSE`.
- Dispositions `discarded`/`cancelled` → solo `→ABANDON`.
- El bloque `constraints` del contrato canónico declara estos gates de runtime
  que las aristas no pueden expresar — `terminalDispositions`
  (`discarded`/`cancelled` → `ABANDON`) y `methodologyRevalidatedTargets`
  (`ACT`, `ACCEPT`, `CLOSE`) — y `transition.mjs` los pinea: divergencia entre
  política y runtime produce `POLICY_INVALID`.
- Origen legacy C0: espina fiel; divergencias deliberadas — COLLATERAL opcional
  (`VERIFY→EVALUATE` directo), `VERIFY→ACT`/`REVIEW→ACT` en re-trabajo,
  STALL recuperable, ABANDON nuevo, guardas cuantitativas legacy
  (Gate V, budgets, WIP) declaradas pero sin enforcement.

## 7. Metodologías (`policy/methodology.json`)

| Modo | ACT exige | ACCEPT adicional |
|---|---|---|
| `manual` | Nada (V1 sin gates) | Gate universal |
| `organic-sdd` ruta `light` | Assessment válido clasificado `light` + scope | + shapes de verification/review |
| `organic-sdd` ruta `sdd` / `sdd` | Par `specId`+`designId`, bindings sanos, spec sin open questions, approvals vigentes, deps en CLOSE, ≥1 scenario | + cobertura exacta de `scenarioRefs` + `OUTCOME_REQUIRED` (report V2 aprobado) |

- **ODD = Organic-Driven Development** (`oddDefinition:"organic-driven"`, enforceado).
- "Outcome-Driven" NO es modo: los outcome records son evidencia de aceptación.
- Rutas internas: `manual`, `read-only`, `blocked`, `light`, `sdd`.
- `researchEscalation`: mitad enforceada — `revisitDesignAfterAttemptsWithoutProgress` (3 reworks `VERIFY→ACT` sin visita a `RESEARCH` bloquea `→ACT`); `investigateAfterSimilarFailures` (2 fallos causalmente similares → investigar) es declarada y NO mecanizada — la similitud causal es obligación del agente (`causalGrouping: explicitly-recorded-hypothesis-not-inferred-from-counts`), ver `rules/research-escalation.md`.

## 8. Garantías estructurales

- **Fail-closed**: malformación/tampering/binding stale/scope insuficiente → error tipado antes de escribir.
- **Create-only + CAS**: nunca se sobrescriben bytes ajenos; foreign files siempre preservados.
- **Journal transaccional**: committed + ACK; recovery via receipt; locks `{t,pid,at}` (pid muerto reclamable, vivo jamás, legacy por TTL, anti-carrera dev/ino).
- **Symlinks/junctions rechazados** en journal, scopes, restore, metadata.
- **Determinismo**: misma entrada → mismos bytes; timestamps por caller.
- **Acotado**: budgets de tamaño/profundidad en toda lectura de estado no confiable.
- **Sin efectos implícitos**: MCP import no arranca server; CLI lazy; ejecución `manual`, network `ask`, push `ask`.
- **Hooks nativos acotados**: cuando se instalan explícitamente, los hook-gates de Devin/OpenCode/Antigravity consultan `task gate` antes de tools de clase edición y —donde está cableado (OpenCode; Claude como propuesta manual experimental)— de clase ejecución; Devin y Antigravity cablean solo edición. Son control de workflow no adversarial, no sandbox: read-class queda fuera por diseño y red, MCP o UI del host no se interceptan.
- **Privacidad**: material secreto-adyacente nunca se lee ni lista en discovery.

## 9. Recursos canónicos (proyectables)

<!-- GENERATED:canonical-resources -->
Las entradas canónicas del manifest se organizan físicamente por tiers: `core/` = 109,
`advanced/` = 394 y `experimental/` = 4 recursos de catálogo; `resources/i18n/` contiene
traducciones fuera de ese conteo. Inventario por tipo: 316 skills · 26 rules · 21 commands ·
82 agents · 42 references · 14 prompts · 5 profiles · 1 mcp = **507 entradas** + 37 aliases.
`manifest.json` v`0.2.7` es el catálogo con snapshots SHA (`catalog check` verifica drift;
byte-determinista, sin `generatedAt`); instalación via `init`/`update`, versionado opt-in
por categoría. Las claves de perfil requeridas son `skills`/`rules`/`references`; `mcps` es
opcional (gating de descriptores MCP por perfil — `core` declara `mcp/scopegrain`, que
suplementa todo packet).
<!-- /GENERATED:canonical-resources -->

El comando avanzado `rollback-release` completa el ciclo `assess-release` →
`plan-recovery`: ejecuta solo un plan de rollback aprobado, congela evidencia
previa, separa commit/push/deploy/publish/migración/notificación/borrado como
puertas distintas y cierra con verificación y comunicación explícitas.

## 10. Estado y rutas

| Clave | Default | Contenido |
|---|---|---|
| `state` | `.scopegrain/state/` | journal, sessions, workspace, verify-commands, record-ownership, init-session, `savepoint.json` (tip mutable verificado contra journal), `cache/structure-index.json`, `cache/catalog-fingerprint.json` (cache verify-then-pin del fingerprint del catálogo; el re-hash por recurso sigue enforceado al servir) |
| `plans` | `.scopegrain/plans/` | planes + `specs/` |
| `tasks` | `.scopegrain/tasks/` | records de tarea |
| `reports` | `.scopegrain/reports/` | reports + `reviews/` (fijo) |
| `research` | `.scopegrain/research/` | research records |
| `decisions` | `.scopegrain/decisions/` | `approvals/` |
| `memory` | `.scopegrain/memory/` | worklogs JSONL, `archive/`, `captures/`, goals |
| `reviews` | `.scopegrain/reviews/` | workspace de revisiones en documentos sueltos; los artefactos formales review siguen en `reports/reviews/` |
| `strategy` | `.scopegrain/strategy/` | documentos de estrategia |
| `avance` | `.scopegrain/avance/` | documentos de avance |
| `specs` | `.scopegrain/specs/` | workspace de especificaciones en documentos sueltos; los artefactos formales spec siguen en `plans/specs/` |
| `wiki` | `.scopegrain/wiki/` | documentos de wiki |
| `references` | `.scopegrain/library/references/` | documentos de referencia (`.scopegrain/references/` es el arbol de componentes del catalogo y no puede declararse) |
| `scratch` | `.scopegrain/workspace/` | area de trabajo efimera del proyecto con subdirectorios fijos `tmp/`, `logs/` y `scripts/`; siempre gitignored y nunca respaldada (convencion de limpieza en [lifecycle](lifecycle.md)) |
| config dir | `.scopegrain/` | config.json, instructions.md, agent-manual.md, discovery.json, catalog.json, resources instalados, policy, context.md |

Las seis claves f2-folders y scratch son opcionales al leer: un config
anterior a ellas carga con estos defaults, sin reescribir el fichero ni
mover nada en disco. `init` pregunta y persiste las catorce explicitamente.

## 11. Deuda y gaps conocidos (auditoría 2026-11-20, actualizada 2026-12-01)

1. **Discovery / Índice estructural**: resuelto en lo accionable — `structure scan|status|show|refresh` implementado (2026-11-21..22); `context` se mantiene estrictamente read-only reportando `refreshPolicy: "explicit"`. Siguen fuera del core por diseño: AST real/símbolos (delegado al host), Deno/Makefile/Docker/devcontainer y contenido de workflows CI.
2. ~~**Research agentic legacy**~~: resuelto (2026-11-22) — `resources/core/commands/investigate.md` formaliza las 6 fases de investigación estructurada, los 5 workflows legacy en `provenance/legacy-inventory.json` mapean a sus comandos portables canónicos (`manifest.json` v`0.1.1`), y `examples/preset-yagni.json` provee el equivalente agnóstico de host al modo `ponytail`.
3. ~~**`diffInvestigation`**~~: resuelto — expuesta como `investigate --diff` (2026-11-21) y embebida en el warning de fingerprint de `doctor`.
4. ~~**Doctor**~~: resuelto (2026-11-22; inventario actualizado 2026-12-20) — en un proyecto sano enrolado, ~45 filas: 30 familias con nombre + 14 `paths.*` + la condicional `journal-internals`, incluyendo `mcp-deps`, `viewer-build`, `user-artifacts`, `user-config`, `stale-locks`, `host-fragments`, `host-merge-targets` (merge targets machine-local: `.mcp.json`, `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`), `host-cli`, `domain-packages` y `docs-cli-drift`; `upgrade` aparece además ante divergencia de snapshot. La evidencia local final reportó 38 checks `ok`, 2 warnings resumidos y 0 failures; no es una garantía reproducible fuera de esa máquina.
5. **Guards cuantitativas legacy**: resuelto parcialmente — `researchEscalation` enforceado 2026-11-21 (3 reworks `VERIFY→ACT` sin visita a `RESEARCH` bloquean `→ACT`). Siguen sin: budgets de iteración/duración, WIP, y la mitad "similar failures" de la escalada (requeriría hipótesis como campo de record).
6. ~~**Tests**~~: resuelto (2026-11-22) — añadido `bootstrappedMiniCtx`, scripts `test:smoke` y `test:fast` (node `--test-concurrency=2`), migración de suites unitarias y `methodology-fixtures.mjs`, y `assertOwnedStoreContract` parametrizado sin eliminar cobertura adversarial.
7. **Init y config global**: resuelto (2026-11-22) — soporte de configuración global de usuario (`~/.config/scopegrain/config.json`, `config path|show|set`) solo para defaults de onboarding con precedencia absoluta del workspace; las subestructuras internas del store siguen fijas por diseño.
8. ~~**Rehidratación de contexto y VantaDB L3**~~: resuelto (2026-11-21..22) — `context` inyecta `memory_search` acotado al namespace por-proyecto `l1/sg-<projectHash>`, `session resume` + MCP inyectan `memory_context` por `recordId`, y `vantadb sync-persona` proyecta capturas `preference`/`decision` probadas a `l3/sg-persona-<projectHash>`.
9. ~~**Persistencia de olas de plan y visor**~~: resuelto (2026-11-22) — `plan run --apply` persiste checkpoints atómicos en `<state>/plan-runs/<key>.json`, expuestos en `/api/plans/:key` y `PlansView`; `/api/sessions/:id` y `SessionsView` exponen `resumeContext`.
10. **Validación de producto externa**: sigue abierta — el benchmark pareado v1
    tiene **30 escenarios (60 runs)** en tres clases, con protocolo pre-registrado
    en `docs/internal/pilots/validation-criteria.md` (hipótesis falsable, umbrales y plan
    de análisis fijados antes de ver datos), pero su ejecución real sigue
    bloqueada sin resultados (credencial API ausente y gasto CLI sin confirmar);
    el paquete de piloto externo existe en `docs/internal/pilots/`, pero no hay
    participantes externos ni métricas de campo. No existe evidencia de que
    Scopegrain mejore outputs, productividad o outcomes.

## 12. Trazabilidad de requisitos

Matriz estable de requisitos (`R##` en [contrato de producto](internal/product-contract.md),
`MVP-##` en [mvp](mvp.md)) y capacidades (`CAP-##`). `scripts/check-requirements.mjs`
falla si un documento cita un ID inexistente, si un requisito queda huérfano
(sin par ES/EN o sin fila) o si una capacidad declarada `presente` no tiene
test o verificador asociado. Los IDs son estables: se añaden, no se renumeran.

| ID | Requisito o capacidad | Estado | Test o verificador |
| --- | --- | --- | --- |
| R01 | Modificaciones solo dentro de Scopegrain | presente | `tests/bootstrap.test.mjs` |
| R02 | No imponer el dominio de VantaDB | presente | `tests/core-boundary-eslint.test.mjs` |
| R03 | Descubrimiento de cualquier proyecto | presente | `tests/discovery.test.mjs` |
| R04 | Investigar antes de implementar | presente | `tests/semantic-discovery.test.mjs` |
| R05 | Preguntar rutas de artefactos | presente | `tests/config.test.mjs` |
| R06 | Confirmar antes de configurar | presente | `tests/bootstrap.test.mjs` |
| R07 | No destruir configuracion ajena | presente | `tests/config-edit.test.mjs` |
| R08 | Claude, Codex, OpenCode y Devin | presente | `tests/host-activation.test.mjs` |
| R09 | Contratos y estado verificables | presente | `tests/tasks.test.mjs` |
| R10 | Continuidad y personalizacion | presente | `tests/discovery.test.mjs` |
| R11 | No ejecutar codigo por descubrirlo | presente | `tests/semantic-discovery.test.mjs` |
| R12 | Estandarizacion honesta | presente | `tests/policy-audit.test.mjs` |
| R13 | Preservar el material de origen | presente | `tests/task-system-equivalence.test.mjs` |
| R14 | Verificacion manual salvo autorizacion expresa | presente | `tests/verify-commands.test.mjs` |
| MVP-01 | Tareas | presente | `tests/tasks.test.mjs` |
| MVP-02 | Planes | presente | `tests/plans.test.mjs` |
| MVP-03 | Evidencia y revision | presente | `tests/evidence.test.mjs` |
| MVP-04 | Contexto y continuidad | presente | `tests/sessions.test.mjs` |
| MVP-05 | Registro y memoria | presente | `tests/captures.test.mjs` |
| MVP-06 | Catalogo | presente | `tests/catalog.test.mjs` |
| MVP-07 | Hosts soportados | presente | `tests/host-activation.test.mjs` |
| MVP-08 | MCP | presente | `tests/mcp.test.mjs` |
| MVP-09 | Visor local | presente | `tests/api-viewer-contract.test.mjs`, `tests/viewer-build.test.mjs` |
| MVP-10 | Verificaciones | presente | `tests/verify-commands.test.mjs`, `scripts/check-exceptions.mjs` |
| CAP-01 | CLI | presente | `tests/cli.test.mjs` |
| CAP-02 | Servidor MCP | presente | `tests/mcp.test.mjs` |
| CAP-03 | API local | presente | `tests/api-server.test.mjs` |
| CAP-04 | Visor | presente | `tests/api-viewer-contract.test.mjs`, `tests/viewer-build.test.mjs` |
| CAP-05 | Journal | presente | `tests/journal.test.mjs` |
| CAP-06 | Tareas, planes y sesiones | presente | `tests/tasks.test.mjs`, `tests/plans.test.mjs`, `tests/sessions.test.mjs` |
| CAP-07 | Registros owned | presente | `tests/owned-chain.test.mjs` |
| CAP-08 | Memoria, goals y metricas | presente | `tests/outcome-telemetry.test.mjs` |
| CAP-09 | Catalogo, recursos, hosts y hooks | presente | `tests/catalog.test.mjs`, `tests/host-activation.test.mjs` |
| CAP-10 | Distribucion declarativa | presente | `tests/workflow-runner.test.mjs`, `tests/ecc-bundle-packs.test.mjs` |
| CAP-11 | Verificacion acotada | presente | `tests/verify-commands.test.mjs` |
| CAP-12 | Ciclo de vida de la instalacion | presente | `tests/lifecycle.test.mjs` |
| CAP-13 | Integracion VantaDB | presente | `tests/vantadb-runtime.test.mjs` |
| CAP-14 | Contrato de estados y metodologias | presente | `tests/methodology-gates.test.mjs` |
| CAP-15 | Garantias estructurales | presente | `tests/core-hardening.test.mjs` |
| CAP-16 | Documentacion y drift | presente | `tests/docs-cli-drift.test.mjs` |
