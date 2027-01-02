# Revisión de tareas `ABANDON` (2027-01-01)

Revisión de solo lectura del archivo real del checkout principal
`C:\Users\Eros\VantaDB Proyect\Scopegrain` solicitada por el owner en la tarea
`1d7c3ee8` (punto "85 tareas `ABANDON` (`75de3c62`)"). **No se modificó
ninguna tarea, disposición ni archivo del store principal.**

## Alcance y evidencia

- **Inventario leído:** `.scopegrain/tasks/*.json` y
  `.scopegrain/archive/tasks/*.json` del checkout principal, solo lectura.
- **Sobre el número 85:** la foto del paquete de contexto del 2026-11-26 en
  `.scopegrain/reports/2026-11-26-owner-all-plan-context.json` declara
  `tasks.total = 268` y `tasks.byState.ABANDON = 85`. A fecha 2027-01-01 el
  store real contiene **149** registros en `ABANDON`: 148 en
  `.scopegrain/archive/tasks/` y 1 en `.scopegrain/tasks/` (`976e5ed9`,
  transicionado el 2027-01-01). Los 85 históricos son un subconjunto; esta
  revisión cubre los 149 reales.
- **Fuentes por fila:** el JSON de la tarea (estado actual, `disposition`,
  `history` con la última transición a `ABANDON` y la fecha), más el registro
  sucesor cuando la fila lo referencia. La ruta y la fecha de abandono se
  indican en la última columna de la tabla.

## Criterio de disposición recomendada

- **`duplicada`**: existe una tarea sucesora cerrada o viva que cubre el
  contrato, o el triaje del 2026-12-29 la declaró absorbida/duplicada; no
  aporta trabajo pendiente distinto.
- **`mantener archivada`**: hay evidencia de decisión del owner (OpenCode
  único host/ADR 0013, VantaDB congelado, recorte ECC, retiro de
  `src/runner`), de remediación/entrega completada, de registro contable
  automático o de obsolescencia documentada; no procede reabrir.
- **`reabrir`**: solo si el contrato sigue vigente y no existe sucesora ni
  decisión que lo retire. **Resultado: 0 tareas.**

**Balance:** 149 revisadas → 31 `duplicada`, 118 `mantener archivada`,
0 `reabrir`. Ninguna tarea del store principal fue tocada.

## Hallazgos y huecos de metadatos

1. **`976e5ed9` (Smoke UX real de viewer/TUI)**: el 2027-01-01 se registró
   el trabajo entregado (`docs/internal/tui-smoke-interactive-2027-01-01.md`)
   y se pasó `STALL -> ABANDON` con `disposition: deferred` porque
   `ABANDON -> CLOSE` no está permitido por el workflow. Recomendación:
   mantener archivada como completada; no reabrir. Hueco de metadatos: el
   estado y la disposición no expresan "entregada".
2. **`72b8f87c` (spike de backend `@opencode/client`)**: abandonada el
   2026-12-17 sin `disposition` registrada; su dependencia operativa
   (`src/runner`) fue retirada en la tarea 760 (2026-12-16) y su revisión
   previa pedía `STALL` hasta autorizar servicio+cliente. Recomendación:
   mantener archivada como obsoleta; reabrir solo si se aprueba un nuevo
   alcance de runner/automatización. Hueco: falta razón de disposición.
3. **Duplicados abandonados el 2026-12-11 sin disposición**: `1a3a7ba6`,
   `404c9a71`, `127fe19d`, `2437b966`, `40d57c3f`, `05de89b5`, `3f0e595d`,
   `931a42e8` y E1–E6 (`c18a05e3`, `07e273a7`, `34b3d80c`, `702b41d0`,
   `17feba33`, `5f4deeaf`). Todos tienen sucesora cerrada verificada (ver
   tabla); se recomiendan como `duplicada`.
4. **`56a1990c` (benchmark v3)**: absorbida por `bb7bff27` (PLAN) y
   `0ac78163`/`81c7c725` (PLAN); no se pierde el frente de benchmark.
5. **Decisión de no tocar el store**: cualquier transición posterior
   (restaurar/cerrar/archivar `976e5ed9`, anotar disposición en `72b8f87c`)
   queda fuera de este frente y requiere autorización explícita sobre el
   checkout principal.

## Tareas no mecánicas (76)

| ID | Título | Disposición recomendada | Criterio / evidencia | Archivo y fecha de abandono |
|---|---|---|---|---|
| `02118ff9` | Proyectar memoria ECC confirmada hacia VantaDB enrolado | mantener archivada | decision owner 2026-12-29: VantaDB congelado y fuera de superficie estable | `.scopegrain/archive/tasks/02118ff9-6cbe-4d67-b82f-e79e702af4c2.json` (2026-12-29) |
| `05de89b5` | Reparar evidencia almacenada invalida: verbo task repair con CAS y auditoria | duplicada | duplicada de 3f0e595d, 931a42e8 y db880f06 (CLOSE: task repair) | `.scopegrain/archive/tasks/05de89b5-0bd5-4b84-b1f5-0ca4c5d15bae.json` (2026-12-11) |
| `07e273a7` | E2: Skill work-unit-commits (commit como parte del trabajo autorizado) | duplicada | duplicada de ea9e6798 (E2 CLOSE: work-unit-commits) | `.scopegrain/archive/tasks/07e273a7-f42e-4d44-8aaa-93b5c4d8a4cd.json` (2026-11-21) |
| `0f53a269` | Runner Scopegrain ruta-2: ciclo foreground once (ready->claim->worktree->sesion->RESULT->touchset->verificador->REVIEW->merge-step) con reconciliacion on-demand y BLOCKER.md derivado | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/0f53a269-b14a-4045-9366-d92d1ed3f694.json` (2026-12-29) |
| `1159aec3` | Enforcement de researchEscalation | mantener archivada | mitad count-based entregada (commit 7e0309a); mitad de fallos similares declarada no mecanizable | `.scopegrain/archive/tasks/1159aec3-b15a-466a-bfaa-c7867c33a731.json` (2026-11-21) |
| `127fe19d` | Truncamientos agregados sin renderizar: sessionsTruncated y catalog.truncated | duplicada | absorbida por 19c6f109 (CLOSE: truncamientos agregados visibles) | `.scopegrain/archive/tasks/127fe19d-dfc5-4fd9-b2df-8d5a799d3594.json` (2026-12-11) |
| `146dcbef` | AGENTS.md: advertir que init sin flags es interactivo | duplicada | Superseded por 528-docs-menores-precisiones-de-texto-init-i: el contrato de esta tarea queda subsumido literalmente en el paraguas creado en triage 399 | `.scopegrain/archive/tasks/146dcbef-12a6-4678-9a60-f4dfa6cf051d.json` (2026-12-11) |
| `17feba33` | E5: Clasificador de riesgo por evidencia del diff (assess determinista) | duplicada | duplicada de c12f0223 (E5 CLOSE: risk-assess) | `.scopegrain/archive/tasks/17feba33-d18c-4530-a290-08838484938e.json` (2026-11-21) |
| `18181ea4` | Piloto nativo real de Cursor y criterio de graduacion | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/18181ea4-21f8-4716-b824-9d0cd7fad919.json` (2026-12-29) |
| `18768c10` | Panel de misiones e inbox unico de gates en el viewer: estados, badges de espera y deep-link a sesion/worktree | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/18768c10-401c-49a1-8c60-878618bce70a.json` (2026-12-29) |
| `1a3a7ba6` | Harness axe en tests del viewer, labels de nodos del grafo y overflow de bindings del catalogo | duplicada | duplicada de 5b71172a (CLOSE: axe/ids/reflow, "sustituye a 1a3a7ba6") | `.scopegrain/archive/tasks/1a3a7ba6-9c7f-4d80-8bb8-d44a8400b962.json` (2026-12-11) |
| `1d37df7f` | Ola 3: rehidratación automática de contexto en flujos de sesión/tarea | mantener archivada | entregada en ola 0.1.0 (vantadb-rehydrate); registrada como cancelled | `.scopegrain/archive/tasks/1d37df7f-f0c9-49a7-b2c3-dcccf5e1f629.json` (2026-11-23) |
| `23f616ea` | Sincronizar estado ecc2 (SQLite) con el journal Scopegrain | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/23f616ea-da48-4570-9edb-4b335dd1d0fe.json` (2026-12-29) |
| `23fc66e8` | Replicar el adaptador pi/core de ECC | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/23fc66e8-5654-4e1e-89cf-53fca8ebd46c.json` (2026-12-29) |
| `2437b966` | Outbox del journal: no encolar sin VantaDB, retiro local explicito y visibilidad de pendientes | duplicada | duplicada de 40d57c3f y 16593670 (CLOSE: outbox) | `.scopegrain/archive/tasks/2437b966-28ea-42e6-af91-e06faff74ec6.json` (2026-12-11) |
| `28852c77` | Piloto nativo real de Codex y criterio de graduacion | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/28852c77-83f0-426e-b501-b638cf0bec06.json` (2026-12-29) |
| `2e799838` | P1: B6 handoff multi-host y reclasificacion de claims de soporte | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/2e799838-b283-497c-a217-25d3b067a66f.json` (2026-12-29) |
| `2ef390f5` | Triggers programados del runner: invocacion once por Task Scheduler/cron, modos continuar vs sesion-nueva y deteccion de triggers perdidos | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/2ef390f5-e082-44c6-9c0f-57559977c41b.json` (2026-12-29) |
| `30a3a641` | Crear el plan residual v2 para lo alpha/excluido/decidido-aparcar | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/30a3a641-ceb0-421b-8e5b-463c5673f18d.json` (2026-12-29) |
| `30b070a0` | Replicar dashboard TUI y operacion daemon de ecc2 | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/30b070a0-af5e-4b40-a341-218b4c2d1361.json` (2026-12-29) |
| `32a9a059` | Adaptar comandos multi-* contra runtime CCG externo revisado | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/32a9a059-fc2e-4a2d-83d8-a8e2b4213bfe.json` (2026-12-29) |
| `34b3d80c` | E3: Review proporcional por riesgo (tiers y boundary de commit) | duplicada | duplicada de 48b4f044 (E3 CLOSE: review proporcional) | `.scopegrain/archive/tasks/34b3d80c-262c-4b75-965f-017f56e38509.json` (2026-11-21) |
| `372e6cab` | Semantica de steering: cola de follow-up unica y reemplazable por sesion en el runner | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/372e6cab-eb7f-4a78-a4e9-00118e4ba235.json` (2026-12-29) |
| `37d9734a` | Capability probes en el spike de backend: preguntar capacidades/versiones a la API antes de conducir sesiones | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/37d9734a-18e3-403b-a9e7-3b15f8f42920.json` (2026-12-17) |
| `3f0e595d` | Reparar evidencia almacenada invalida: verbo task repair con CAS y auditoria | duplicada | duplicada de 05de89b5, 931a42e8 y db880f06 (CLOSE: task repair) | `.scopegrain/archive/tasks/3f0e595d-d073-4394-9663-d20109058f7a.json` (2026-12-11) |
| `404c9a71` | Tests rojos preexistentes en develop: owned-specifications y security-spawn | duplicada | duplicada de 69097fbd (CLOSE: tests rojos preexistentes, mismos 2 fallos citados) | `.scopegrain/archive/tasks/404c9a71-54e2-4820-9965-c373a962cd70.json` (2026-12-11) |
| `40d57c3f` | Outbox del journal: no encolar sin VantaDB, retiro local explicito y visibilidad de pendientes | duplicada | duplicada de 2437b966 y 16593670 (CLOSE: outbox) | `.scopegrain/archive/tasks/40d57c3f-17b0-461e-9844-9e2f9bde1242.json` (2026-12-11) |
| `43b6885e` | Recuperar o crear las aprobaciones formales del par spec/design de la 305 en el store | duplicada | Superseded by the live 305 (taxonomia de error codes), now CLOSE rev15: this record existed only to unblock the 305 registration lifecycle, which closed via the revpro family approvals on 2026-12-13. No remaining work | `.scopegrain/archive/tasks/43b6885e-b5a1-40a7-9320-b8ba83f982ea.json` (2026-12-14) |
| `44b1be37` | Gobernar merges de settings/marketplace sin duplicar hooks | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/44b1be37-ef2b-4b71-b847-dea588d4fbb4.json` (2026-12-29) |
| `4b313861` | Externalizar la metadata de hosts a policy | duplicada | Superseded por 023-v0-2-0-proyecci-n-h-brida-de-puentes-nat: la CLOSE 395-secuencia-host-sin-solapes-decision-de-p registra que en el diseno de 023 se resuelve 278 moviendo KNOWN_HOSTS/metadata a policy/hosts.json como fuente unica antes de 360 | `.scopegrain/archive/tasks/4b313861-961f-4224-8ec4-cee46e09f604.json` (2026-12-11) |
| `4f69f3f0` | Implementar adapter Astra review consentido | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/4f69f3f0-4bff-49dd-b1da-8b6ef8d3efb4.json` (2026-12-29) |
| `52157022` | Corregir el texto V1/V2 de permissionScope | duplicada | Superseded por 528-docs-menores-precisiones-de-texto-init-i: el contrato de esta tarea queda subsumido literalmente en el paraguas creado en triage 399 | `.scopegrain/archive/tasks/52157022-578f-4b02-abec-be9c4399a6da.json` (2026-12-11) |
| `56a1990c` | P1: disenar y ejecutar benchmark pareado v3 discriminante | duplicada | absorbida por bb7bff27 (PLAN) y 0ac78163/81c7c725 (PLAN: benchmark v3) | `.scopegrain/archive/tasks/56a1990c-6ba8-4a6d-ba69-40d4e97bc5d8.json` (2026-12-29) |
| `56dc01eb` | Primera release etiquetada v0.1.0 | mantener archivada | completada: v0.1.0/v0.1.1 publicadas (2dcb26c); registrada como cancelled | `.scopegrain/archive/tasks/56dc01eb-251b-4b14-8749-ed12630f5121.json` (2026-11-23) |
| `58456686` | Replicar el gate de release de artefactos empaquetados | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/58456686-7cd3-49e2-9172-aa2f66577513.json` (2026-12-29) |
| `59f13515` | smoke manual: edición directa de config fuera del bucle de tarea | mantener archivada | smoke obsoleto del hook activity previo (94b27e54) | `.scopegrain/archive/tasks/59f13515-d27f-48c8-ba5f-6ccda4819591.json` (2026-11-23) |
| `5af0f75d` | Re-drenar proyecciones pendientes del journal con instancia unica de vantadb-server (operador) | mantener archivada | decision owner 2026-12-29: VantaDB congelado y fuera de superficie estable | `.scopegrain/archive/tasks/5af0f75d-02a3-4b2f-9789-b2c36ae1fe99.json` (2026-12-29) |
| `5f4deeaf` | E6: Skill chained-pr (estrategia de delivery en slices) | duplicada | duplicada de 76f0c16c (E6 CLOSE: chained-pr) | `.scopegrain/archive/tasks/5f4deeaf-17cd-40d7-b5f4-c992e029fa84.json` (2026-11-21) |
| `626a0b56` | Precisar writeHostRoots: raíces globales, no todas | duplicada | Superseded por 528-docs-menores-precisiones-de-texto-init-i: el contrato de esta tarea queda subsumido literalmente en el paraguas creado en triage 399 | `.scopegrain/archive/tasks/626a0b56-0145-41fa-8e66-d1220ce9fd1e.json` (2026-12-11) |
| `6449c3b5` | smoke manual: edición directa de config fuera del bucle de tarea | duplicada | duplicada de 59f13515 (mismo smoke manual) | `.scopegrain/archive/tasks/6449c3b5-d716-4dc6-ab71-7d24286242da.json` (2026-11-20) |
| `702b41d0` | E4: Contratos concretos de delegación (triggers, edit surfaces, return contract) | duplicada | duplicada de a8d40244 (E4 CLOSE: delegation contracts) | `.scopegrain/archive/tasks/702b41d0-d87e-4cdc-a611-81b655edbe6e.json` (2026-11-21) |
| `7257b16c` | Cablear el provider Docker real del sandbox tras la interfaz 372 | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/7257b16c-1c0d-481a-88b9-b01fddf16e94.json` (2026-12-29) |
| `72b8f87c` | Spike de backend ejecutor: verificar wait/interrupt/reply cross-proceso del cliente HTTP en OpenCode 2.3.2 y pinnear @opencode/client compatible | mantener archivada | obsoleta por retiro de src/runner (tarea 760, 2026-12-16); sin disposicion registrada (hueco de metadatos) | `.scopegrain/archive/tasks/72b8f87c-0d2f-4911-a740-e5f6653478c3.json` (2026-12-17) |
| `75de3c62` | Aplicar disposiciones de cierre de backlog segun decision owner | duplicada | funcion absorbida por triaje 759 (razon registrada 2026-12-17) | `.scopegrain/archive/tasks/75de3c62-1053-462b-827f-68955a4458c4.json` (2026-12-17) |
| `79593495` | Crear adaptadores Qwen y Kimi Code acotados al proyecto | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/79593495-1587-4ba7-81a9-332f1c817179.json` (2026-12-29) |
| `7dcbc8cf` | Primer operador externo: validación acotada de adopción multi-host | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/7dcbc8cf-4d23-4645-8421-4c36d62aa76f.json` (2026-12-29) |
| `7f320f80` | Release publica final y pilotos con design partners | mantener archivada | absorbida por triaje 2026-12-29 y release ya publicada; sin tarea viva que la requiera | `.scopegrain/archive/tasks/7f320f80-acca-4ba4-ac2a-efe6e2944236.json` (2026-12-29) |
| `89177ab7` | Gate de drift del conteo MCP (43 real vs 35 docs) | duplicada | superseded por 309-gate-de-drift-documental-flags-conteos-i | `.scopegrain/archive/tasks/89177ab7-1ba8-4bbe-b556-f93a59b5eb09.json` (2026-12-11) |
| `8aec9aee` | Declarar el tope de 64 documentos en docs-cli-drift | duplicada | superseded por 309-gate-de-drift-documental-flags-conteos-i | `.scopegrain/archive/tasks/8aec9aee-c95f-4dba-ac10-276221a542d2.json` (2026-12-11) |
| `8f6c4e6a` | Piloto externo P0-2 (requiere humanos) | duplicada | duplicada por el programa de pilotos externos (693) y la 232; pilotos tras el benchmark | `.scopegrain/archive/tasks/8f6c4e6a-aa27-42b1-a201-f03418b74c5e.json` (2026-12-17) |
| `9244b332` | Decidir la licencia del producto (UNLICENSED) | mantener archivada | decision aplicada: relicencia Apache-2.0 en d8f7590 | `.scopegrain/archive/tasks/9244b332-228f-4806-b1b1-fa45e9193a9b.json` (2026-11-21) |
| `931a42e8` | Reparar evidencia almacenada invalida: verbo task repair con CAS y auditoria | duplicada | duplicada de 05de89b5, 3f0e595d y db880f06 (CLOSE: task repair) | `.scopegrain/archive/tasks/931a42e8-3385-4326-a56b-3bc09f7076c2.json` (2026-12-11) |
| `976e5ed9` | Smoke UX real: levantar el viewer y usar la TUI con los plugins instalados (Ensemble, telemetria, reporter, crit) en sesion normal | mantener archivada | trabajo entregado (2027-01-01, docs/internal/tui-smoke-interactive-2027-01-01.md); ABANDON->CLOSE no permitido; disposition deferred | `.scopegrain/tasks/976e5ed9-dbd4-450a-b119-c25c94ac5b6d.json` (2027-01-01) |
| `98fbddd3` | Piloto nativo real de Claude Code y criterio de graduacion | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/98fbddd3-9ae7-4768-a226-16f072a067f2.json` (2026-12-29) |
| `a01f96f1` | Replicar ecc feedback sin subida automatica de diagnosticos | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/a01f96f1-6deb-4a2a-9cde-51a2381864dd.json` (2026-12-29) |
| `a1280622` | Replicar el asesor ecc consult de componentes | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/a1280622-7e80-4337-a782-7672f3241b2d.json` (2026-12-29) |
| `a49c2d1f` | Protocolo de comparativa ciega de modelos y multi-run con fusion: brief identico, juez fresco y veredicto por criterio | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/a49c2d1f-eb5e-4714-8ccd-f212a547f373.json` (2026-12-29) |
| `a5c17597` | Gate 0: informe de diff del harness VantaDB antes de absorber nada | mantener archivada | decision owner 2026-12-29: VantaDB congelado y fuera de superficie estable | `.scopegrain/archive/tasks/a5c17597-fbc3-43b2-8da2-0545f0287c17.json` (2026-12-29) |
| `ae4fe06d` | Publicación 0.1.1 y branch protection | mantener archivada | superada por release 0.2.0 (466); publicacion 0.1.1 no aplica | `.scopegrain/archive/tasks/ae4fe06d-36c0-493e-92d9-387ebabc2ad0.json` (2026-12-17) |
| `af621ca1` | Lazy imports en cli.mjs | duplicada | superseded por 313-decidir-la-carga-perezosa-de-comandos-en: decision ADOPT registrada en 313 con evidencia src/cli.mjs:18 lazyCmd | `.scopegrain/archive/tasks/af621ca1-0a42-4e63-b9b0-3dda792e200c.json` (2026-12-11) |
| `b157af8e` | Crear adaptadores Hermes, OpenClaw y Mistral Vibe | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/b157af8e-6d2f-4e27-8a9a-1cbc63b99486.json` (2026-12-29) |
| `bb50782d` | Replicar shims legacy de comandos retirados (/tdd, /eval) | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/bb50782d-3a8f-47df-b484-9f6b5562b110.json` (2026-12-29) |
| `c18a05e3` | E1: Enriquecer la skill ODD con el canon gentle-ai | duplicada | duplicada de c6930f3b (E1 CLOSE: skill ODD) | `.scopegrain/archive/tasks/c18a05e3-69c8-43fb-be49-e4c240573fae.json` (2026-11-21) |
| `c2f84049` | Implementar adapter Ito/Kimi y docs de gateway segun decision | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/c2f84049-3065-4883-8ca0-ec08ba588bf4.json` (2026-12-29) |
| `c8fce115` | Implementar src/llm segun decision o registrar exclusion con tests | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/c8fce115-e0dc-4b8e-b6fb-44a015287f5a.json` (2026-12-29) |
| `caf7a099` | Convertir los packs de traducciones ECC decididos | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/caf7a099-8eb8-42b7-9acf-ceae66f29463.json` (2026-12-29) |
| `cf52590b` | Replicar el empaquetado plugins/ecc como extension Scopegrain | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/cf52590b-69e7-4ec0-840a-3ab1bb75c552.json` (2026-12-29) |
| `d12fcc61` | Benchmark P0-1 (bloqueado por DEVIN_API_KEY) | duplicada | duplicada por el benchmark pareado autorizado (689); esta version esperaba DEVIN_API_KEY | `.scopegrain/archive/tasks/d12fcc61-ec68-491a-8552-82b857feebd6.json` (2026-12-17) |
| `d9aa1745` | Aprobacion remota emparejada para gates: QR de un uso, codigo ligado a huella de clave publica y niveles read/answer/full revocables | mantener archivada | obsoleta por retiro de src/runner (760) | `.scopegrain/archive/tasks/d9aa1745-864a-4922-9f7b-aa28b7c0ebfb.json` (2026-12-29) |
| `dc3aebb0` | Reduccion de alcance: VantaDB fuera de superficie estable/MVP y congelar ampliaciones | mantener archivada | decision owner 2026-12-29: VantaDB congelado y fuera de superficie estable | `.scopegrain/archive/tasks/dc3aebb0-9ca0-4f04-8ce4-5223736e4da1.json` (2026-12-29) |
| `e1d17fda` | Contrato API<->viewer | duplicada | superseded por 108-test-de-contrato-api-viewer (CLOSE rev6): sin delta de rutas sin cubrir, ROUTES=39 verificadas con cliente en tests/api-viewer-contract.test.mjs 4/4 | `.scopegrain/archive/tasks/e1d17fda-f153-4893-b2c4-4a5ade8a9985.json` (2026-12-11) |
| `e4ca4324` | Primer piloto externo con metricas de campo opt-in | duplicada | absorbida por 24b912f8 y el programa de pilotos; sin trabajo vivo | `.scopegrain/archive/tasks/e4ca4324-1b07-4179-9815-b665d7c5570b.json` (2026-12-29) |
| `ea3e0600` | Re-tests en vivo pendientes de instalacion por el owner: CLI de claude y antigravity (agy) para cerrar 383 | mantener archivada | decision owner 2026-12-29 / ADR 0013: OpenCode unico host | `.scopegrain/archive/tasks/ea3e0600-cb75-46da-a917-387808425010.json` (2026-12-29) |
| `eedae389` | Adaptar ecc2 como runner externo de tareas ACT | mantener archivada | decision owner 2026-12-29: ECC como bundle opcional, lote descartado | `.scopegrain/archive/tasks/eedae389-fbcc-4c77-a976-2c70c54a5990.json` (2026-12-29) |
| `f377aca0` | Decidir si y cuando cobrar el Pro de $10 | duplicada | superseded por decision 6f671cdc (2026-12-16/17): frontera Pro y precio tras validacion | `.scopegrain/archive/tasks/f377aca0-6ff8-40d2-af70-2bd99db9cc2e.json` (2026-12-17) |
| `fba0b6eb` | Una sola fuente para conteos de tests y estado operativo | duplicada | superseded por 309-gate-de-drift-documental-flags-conteos-i | `.scopegrain/archive/tasks/fba0b6eb-d31c-4710-9172-5eab937dd616.json` (2026-12-11) |


## Grupos mecánicos (73)

- **Remediados de la auditoría 2026-11-23 (36):** `0bcbc4a2`, `14befcfc`, `191df102`, `19cdbd04`, `2cf80699`, `2da0baa9`, `444b405a`, `4b2a7819`, `53e7130e`, `550ce80d`, `55df3e75`, `5d599077`, `6e68d70a`, `6fcadb84`, `7085824e`, `7520078b`, `7eaf894e`, `822e1d95`, `8a81f656`, `8c919dee`, `9527c516`, `977abe47`, `9977b59f`, `a1b895ef`, `ab66a9e0`, `b66124f3`, `c2c29523`, `cc323526`, `d5873845`, `d5f38aaf`, `d64f267c`, `d726a1f5`, `db0fcc72`, `e9c93a44`, `f69cfd2e`, `faf97a4d`. Criterio: hallazgo remediado/cerrado en la ola 2026-11-23; se conservan archivados como historial.
- **Registros contables de commit/actividad (37):** `023ea3fb`, `024ebf3b`, `0296b814`, `040c2cb0`, `0bbcb8ae`, `0e565feb`, `16df62da`, `1c4c8b39`, `1ed94c1a`, `2923ae62`, `2cecbb93`, `3ec7b2fe`, `479d9616`, `47a056e3`, `543e3c4d`, `5f227474`, `639430bf`, `6b915f15`, `70760f64`, `78a6fcc7`, `7dab4435`, `86db5c0b`, `8c37c02b`, `9c2bddc6`, `9e59aac2`, `a07a4455`, `ad787040`, `af187053`, `b6f052ad`, `c44b158d`, `cf703be3`, `d4048666`, `d699a2b2`, `dd220944`, `de5c4486`, `e201c9d1`, `e4567a01`. Criterio: tarea auto-generada por el hook de commit; el trabajo ya está en el commit referenciado, sin acción de backlog.

