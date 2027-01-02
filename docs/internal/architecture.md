# Arquitectura

Scopegrain es un paquete Node.js ESM bajo licencia Apache-2.0 (Node >=22). El nucleo de
almacenamiento/control es sincronico, sin dependencias externas y sin sockets;
no lanza procesos por iniciativa propia. Las excepciones acotadas son explicitas:
`verify run` ejecuta un unico comando previamente aprobado como argv literal
(sin shell; `src/core/verify-commands.mjs:1003`), la integracion VantaDB spawnea
el binario enrolado por operacion (extrayendolo con `tar` durante `setup`;
`src/integrations/vantadb-runtime.mjs:373,478`), el hook `post-commit` instalado
por el harness ejecuta `git` tras cada commit (`src/core/hooks.mjs:78-85`),
`plan merge-step` ejecuta `git`
(`src/core/merge-step.mjs:52`, sobre `runGitTry` en `src/core/worktree.mjs:74`),
los comandos de verificacion aprobados de la tarea como argv literal
(`src/core/merge-step.mjs:293`) y, solo con `--pr` y `gh` disponible, `gh`
(`src/core/merge-step.mjs:326`, `src/core/merge-step.mjs:365`), `worktree
create|list|remove|sync` ejecuta `git` (`src/core/worktree.mjs:74`) y la
verificacion de ACL del journal invoca `icacls` en win32
(`src/core/integrity/checkpoints.mjs:715`, llamadas en `:863` y `:918`) y
`whoami /user` (`:749`, llamadas en `:858` y `:909`).
La escritura queda limitada al proyecto explicitamente indicado (salvo la configuracion
global opcional de onboarding en `~/.config/scopegrain/config.json` mediante
`config set --apply`, que nunca sobreescribe un workspace). El servidor MCP es
opcional y carga sus dependencias (`@modelcontextprotocol/sdk`, `zod`) de
forma perezosa al arrancar. La API HTTP local del visor es opt-in:
`node:http` puro, bind exclusivo a loopback y solo lectura por defecto
(toda ruta se sirve por GET; las unicas escrituras son cuatro PUT opt-in
acotados: un documento de catalogo con `--allow-write`, campos seguros de
la configuracion del proyecto con `--allow-config-write`, datos gobernados
del proyecto con `--allow-data-write` y defaults de onboarding de la
configuracion global del usuario con `--allow-global-config-write`, que
nunca toca un workspace);
`viewer/` es un paquete separado con toolchain propio.

## Modulos

```text
bin/scopegrain.mjs        Entrada del binario; delega en src/cli.mjs
src/cli.mjs               Dispatcher fino: version/help, parsing y validacion de flags, routing exacto, IO inyectable, salida JSON y exit codes; conserva el shim literal COMMANDS para docs-cli-drift
src/cli/surface.mjs       Tabla canonica de specs CLI (verbos, flags, posicionales, usage y descripciones) consumida por el dispatcher
src/cli/args.mjs          helpers compartidos de flags requeridos, --project autodetectado, inputs JSON acotados y enteros decimales
src/cli/*.mjs             handlers cmd* por familia/cohesion (init, task, lifecycle, artifact, capture, hosts, view, etc.); los modulos no importan cli.mjs
src/core/errors.mjs       Errores {code, message} (TaskError)
src/core/fsx.mjs          Helpers sincronicos de filesystem
src/core/paths.mjs        Rutas relativas seguras, contencion, anti-symlink
src/core/config.mjs       Contrato de config.json, answers y colisiones
src/core/user-config.mjs  Defaults globales opcionales de onboarding (~/.config/scopegrain/config.json); precedencia estricta del workspace
src/core/context.mjs      Vincula project root explicito + config cargada
src/core/workspaces.mjs   Identidad por proyecto, areas, autorizacion interna de scope y descriptor owned mutable
src/core/journal/index.mjs Journal interno create/update con CAS bajo lock y outbox acotado (shim: journal.mjs)
src/core/journal/telemetry.mjs Exportador piloto read-only de telemetria agregada/anonimizada (reexportado por journal.mjs)
src/core/record-history.mjs Validadores puros de update changes y coherencia de cadena create/update
src/core/capture-data.mjs Contratos puros de notas/ownership de captura
src/core/captures.mjs     Store tipado de capturas con prueba journal
src/core/capture-proposals.mjs Propuestas deterministicas de captura desde journal, init answers y lecciones (memory-rules)
src/core/record-ownership-data.mjs Primitivas puras del sidecar (capture/spec/design/report rev0)
src/core/record-ownership.mjs Prueba compartida de creacion committed de dos eventos
src/core/owned-specifications.mjs Store tipado de specs V2 con ownership probado
src/core/owned-designs.mjs Store tipado de designs V2 con ownership y binding de spec
src/core/owned-outcomes.mjs Store tipado de outcomes/report V2 con ownership probado
src/integrations/vantadb.mjs  Proyeccion MCP interna de eventos confirmados
src/core/policy.mjs       Carga las politicas canonicas del runtime instalado
src/core/tasks.mjs        Documentos de tarea, createTask, getTask, listTasks
src/core/catalog.mjs      Catalogo activo validado y proyeccion de recursos
src/core/resource-recovery.mjs Busqueda, diagnostico y restauracion por hash
src/core/workflows.mjs    Paquetes de procedimiento/contexto, sin ejecucion LLM
src/core/plans/index.mjs  Planes DAG, readiness desde tareas actuales y store owned mutable (shim: plans.mjs)
src/core/artifacts.mjs    Artefactos operativos inmutables por UUID
src/core/migration-data.mjs Contrato puro, render y digests del artefacto migration
src/core/migrations.mjs   Creacion create-only, inspeccion y apply journaled de migrations
src/core/specification-data.mjs Forma y tipos de especificacion/design
src/core/outcome-data.mjs  Forma del informe vinculado de resultado
src/core/specifications.mjs Especificaciones estructuradas y design vinculado
src/core/approvals.mjs    Aprobaciones por contenido, pregunta/respuesta CAS y store owned mutable
src/core/digests.mjs      JSON canonico y proyecciones estaticas
src/core/methodology-data.mjs Clasificacion pura y referencias de escenarios
src/core/formal-bindings.mjs Lecturas independientes y digests de relaciones
src/core/outcomes.mjs     Outcome evidence + telemetria derivada de tareas terminales (journal/history)
src/core/metrics.mjs      Agregado puro de outcomes terminales (cobertura, reworks, duracion, tokens)
src/core/eval-promotion.mjs Registro local de candidatos de eval content-addressed, gates de promocion con seeds pareados, rollback con evidencia y audit verificado (inerte, sin runtimes)
src/core/methodology.mjs  Gates ACT/ACCEPT y acciones efectivas compartidas
src/core/sessions.mjs     Operaciones registradas, CAS, presupuesto, resume y store owned mutable
src/core/versioning.mjs   Ignore propio y propuestas externas por categoria
src/core/evidence.mjs     Validacion pura de verification/review y formas schemaVersion 1/2
src/core/verify-runs.mjs  Artefactos verify-run journaled y resolucion de bindings por evento/hash
src/core/review-independence.mjs Clasificacion/validacion de contextos review registrados en sesiones
src/core/transition.mjs   Transiciones CAS con lock por tarea, checkAction y store owned mutable
src/core/bootstrap.mjs    Plan de init, preflight, apply con rollback
src/core/doctor.mjs       Chequeo de salud de solo lectura
src/core/docs-cli-drift.mjs Deriva docs<->CLI: verbos, flags, conteos, paridad ES/EN y enlaces internos vs superficie real
src/core/lifecycle.mjs    adopt/update/backup/restore/uninstall: previews y applies create-only
src/discovery/inspect.mjs Escaneo acotado de manifiestos
src/discovery/semantic.mjs Investigacion semantica acotada de solo lectura
src/hosts/render.mjs      Fragmentos de integracion por anfitrion
src/hosts/native.mjs      Propuestas nativas versionadas para diecisiete hosts (generic = scaffold); soporte OpenCode-only + generic opcional (ADR 0013), resto legado
src/hosts/gate-proposal.mjs Propuestas/artefactos hook-gate edit+exec (donde cableado) para Devin, OpenCode, Antigravity y Claude
src/hosts/activation.mjs  Activacion opt-in create-only de propuestas locales al proyecto
src/hosts/host-manifest.mjs Manifesto por host: sha256 + ownership (whole/partial/shared)
src/hosts/home.mjs        Raices HOME por host: tabla unica, tokens globales y forma por plataforma (win32/POSIX)
src/hosts/host-text.mjs   Lectura de texto de host: UTF-8 estricto, BOM inicial y CRLF sin alterar la identidad por bytes
src/adapters/            Entradas compatibles hacia src/hosts
src/core/managed-section.mjs Secciones SCOPEGRAIN:BEGIN/END en AGENTS.md/CLAUDE.md
src/core/host-cli.mjs     Deteccion de CLIs de host por filesystem (sin child_process)
src/core/mcp-inventory.mjs Inventario MCP auto-descriptivo derivado de los descriptors
src/core/operations.mjs   Descriptors de operacion compartidos (CLI/MCP parity)
src/core/active.mjs       Puntero de tarea activa: env SCOPEGRAIN_TASK sobre state
src/core/activity.mjs     Registro retroactivo de actividad: worklog, nunca tasks imposibles de cerrar
src/core/worklog.mjs      Logs JSONL acotados (lessons/outcomes/progress/goals/activity) con rotacion
src/telemetry/sessions.mjs Agregado local de consumo de sesiones (posturas declared/estimated/unavailable), sin red
src/core/converge.mjs     Findings tipados spec/plan/tasks vs codigo + veredicto
src/core/checklists.mjs   Checklists CHK### reviewer-owned con CAS
src/core/analyze.mjs      Analisis cross-artifact de cobertura y drift
src/core/clarify.mjs      Sesiones de aclaracion fechadas create-only
src/core/constitution.mjs Semver de constitucion + reglas de bump + history
src/core/story-tasks.mjs  Render tasks.md por user-story (T###, [P], fases USn)
src/core/placeholders.mjs Tokens {SCRIPT}/$ARGUMENTS/handoffs fail-closed en commands
src/core/hooks-policy.mjs Carga de policy/hooks.json declarativa (fases before|after por comando)
src/core/jsonc.mjs        JSONC comment stripping + deep merge recursivo
src/core/distribution.mjs Catalog stack file://, composicion, bundles, extensiones, presets, mounted layer
src/core/workflow-runner.mjs Runner declarativo: ops whitelisted, checkpoints atomicos, resume
src/core/identifiers.mjs  Validador unificado de ids (slugs + reservados Windows)
src/core/locks.mjs        Locks verificados por token (acquire/release con {dev,ino})
src/core/helpers.mjs      Instalacion de helper scripts: JSON-stdio, copia acotada, tamper check
src/mcp/server.mjs        Servidor MCP (stdio por defecto, HTTP loopback opt-in): lectura + mutaciones journaled acotadas
src/api/server.mjs        API JSON local read-only por defecto: loopback unico; 4 rutas admiten PUT opt-in (--allow-write / --allow-config-write / --allow-data-write / --allow-global-config-write)
src/api/queries/index.mjs Fachada de consulta con cotas duras para la API local (shim: queries.mjs)
src/core/config-edit.mjs  Edicion gobernada de la configuracion: catalogo cerrado, CAS por digest, respaldo y escritura atomica
src/core/global-config-edit.mjs Edicion gobernada de la configuracion global del usuario (defaults de onboarding): catalogo cerrado, CAS, respaldo y escritura atomica sin tocar workspaces
viewer/                   Visor local (Vite/React/TS/Tailwind/shadcn), paquete aparte; editores opt-in de config/datos (la API conserva los 4 PUT)
assets/                   Recursos graficos SVG del proyecto
```

## Flujo de datos

```text
CLI (--project) -> resolveProjectRoot -> inspectProject -> answers
  -> createConfig -> buildInitPlan -> preflightPlan -> applyPlan
CLI task/doctor/mcp -> resolveContext -> loadConfig -> operaciones
```

- Toda ruta de proyecto viene de `--project` o de la configuracion cargada;
  nada se deriva ascendiendo desde la instalacion.
- Sin `--config`, la seleccion usa `.scopegrain/config.json`. Una
  seleccion explicita ausente o invalida no hace fallback.
- Un descriptor en `paths.state/workspace.json` identifica un unico
  `projectRoot`, proyecto, repositorio logico y areas. Se crea solo mediante
  enrolamiento explicito, independiente de bootstrap y config V1. Un binding
  interno conserva grants por area y exige todos los IDs de un scope;
  revalida la raiz y el digest antes de autorizar o resolver el repositorio.
  Una metadata ausente produce `WORKSPACE_NOT_FOUND`; si desaparece o cambia
  al revalidarlo, ese binding queda invalidado permanentemente con
  `WORKSPACE_STALE`; se requiere un nuevo binding explicito.
- Las areas son opcionales (owner decision 2026-12-31; ADR 0010): el
  enrolamiento no exige ni inventa areas, `areas: []` es valido y un
  workspace sin areas enlaza un scope de area vacio (`areaIds: []`) que el
  journal acepta solo para ese scope. Las areas declaradas siguen siendo
  scopes logicos, no ACL del sistema operativo ni sandbox; los stores que
  exigen areas explicitas (capturas, notas, owned) mantienen su contrato no
  vacio. La capa de workspace no conecta VantaDB ni implementa sincronizacion
  o autorizacion MCP; no autentica identidades ni aisla actores con acceso al
  mismo filesystem. Compartir evidencia es un export opt-in de solo lectura
  (ADR 0011, `docs/evidence-export.md`), no sincronizacion multiusuario.
- El journal interno guarda snapshots, intent y outbox antes de mutar
  fuentes; solo una aplicacion completa permite el marcador committed,
  tanto en creates (`wx` exclusivo) como en updates CAS (dos fases:
  temporales fsync junto al destino, re-check de `previousHash` y rename).
  Un resultado incierto conserva la reserva activa y bloquea nuevas
  escrituras hasta una reconciliacion explicita futura. Un fallo al limpiar
  la reserva tras el marcador tambien bloquea escrituras, sin repetir la
  operacion. La paginacion del outbox no es una frontera de sincronizacion.
- El seam interno `applyJournaledRecordCreation` es para adaptadores tipados
  de confianza: el kernel genera una vez operationId/createdAt, entrega una
  copia congelada al callback sincrono y valida el resultado como cualquier
  cambio. Todas las fuentes propuestas deben ser creaciones nuevas; un noop
  es conflicto, nunca adopcion. No es API JSON, CLI ni captura activada.
- El seam mutable `applyJournaledRecordUpdate` es el gemelo estricto: cada
  change declara `previousHash` y la `sourceRevision` esperada; el CAS de
  bytes se comprueba antes del lock, bajo el lock antes de reservar
  secuencias y otra vez tras el staging de temporales. Las pre-imagenes
  quedan como snapshots content-addressed de auditoria sin restauracion
  automatica; no hay operaciones mixtas create/update.
  `record-history.mjs` aporta los validadores puros de cadena
  (`validateUpdateChange`, `resultingSourceRevision`,
  `validateRecordTransition`); el journal no indexa por record y la
  coherencia es un check del modelo de lectura.
- `createCaptureStore(ctx, options)` ata un binding autentico y una copia
  privada de config; solo crea la forma capture bajo `paths.memory` y la de
  ownership bajo `paths.state`, ambas en una unica operacion journal
  estricta de dos eventos. `get` exige sidecar canonico, scope autorizado,
  operacion committed de exactamente dos eventos, snapshots que coincidan
  con los bytes actuales y fuente actual igual al snapshot; no adopta
  archivos plausibles ni devuelve historial como actual. Una nota es una
  afirmacion aportada, no identidad autenticada, verdad activa ni
  autorizacion. Sin listados, escritor generico ni captura automatica; el
  CLI `capture create|show` solo aplica este contrato.
- La prueba de ownership de creacion es compartida entre stores tipados:
  `record-ownership.mjs` exige sidecar canonico, scope autorizado,
  operacion committed de exactamente dos eventos create, snapshots
  iguales a los bytes actuales y fuente actual igual al snapshot;
  `record-ownership-data.mjs` cierra la forma del sidecar para `capture`,
  `spec`, `design` y `report`, todos revision0. El JSON Schema estatico
  `schemas/record-ownership.schema.json` sigue siendo exclusivo de capture:
  no valida sidecars de spec, design ni report.
- `createOwnedSpecificationStore(ctx, { areaIds })`,
  `createOwnedDesignStore(ctx, { areaIds })` y
  `createOwnedOutcomeStore(ctx, { areaIds })` son stores opt-in congelados
  con exactamente `prepare`, `create` y `get`. Sus entradas cerradas son
  `{ areaIds, specification }`, `{ areaIds, design }` y
  `{ areaIds, outcome }`. Copian config/grants y clonan el DTO anidado a
  JSON plano; autorizan las areas explicitas all-of antes de preparar.
  Las areas logicas del grant viven en el sidecar/eventos, no se derivan
  de las rutas declaradas en `spec.data.scope`.
- Cada store usa su preparador tipado dentro del seam estricto:
  `prepareSpecification`, `prepareDesign` o `prepareOutcomeEvidence`.
  Las fuentes van a `<paths.plans>/specs/<uuid>.json`,
  `<paths.plans>/designs/<uuid>.json` o `<paths.reports>/<uuid>.json`;
  los sidecars a `<paths.state>/record-ownership/<sourceKind>/<uuid>.json`.
  Se conservan dos eventos create/revision0, hash de bytes exactos y
  recibos completos, incluso inciertos. `prepare` no escribe ni reserva
  IDs: el ID de preview no se reutiliza al crear. `get` valida los bytes
  probados del snapshot, no relee la fuente por el getter legacy.
- El design requiere una spec V2 estructurada cuyo digest coincida,
  aunque el padre no tenga ownership. `validateArtifactBindings` conserva
  esa comprobacion tanto en preparacion como en el getter owned, sin
  releer el design por `getArtifact`. Un outcome se prepara desde la tarea
  formal real en REVIEW, su verification y bindings sanos; sus digests
  son derivados, nunca aportados por el caller. El getter owned del
  report prueba bytes presentes y procedencia, sin volver a leer la tarea
  ni reevaluar sus bindings actuales. Los gates metodologicos siguen
  juzgando vigencia y elegibilidad para ACCEPT.
- Cinco stores owned mutables opt-in reutilizan ambos seams:
  `createOwnedTaskStore` (transition.mjs), `createOwnedApprovalStore`
  (approvals.mjs), `createOwnedSessionStore` (sessions.mjs),
  `createOwnedPlanStore` (plans.mjs) y `createOwnedWorkspaceStore`
  (workspaces.mjs). Cada uno define su sidecar mutable: tarea y
  aprobacion llevan una `chain` densa bajo `record-ownership/`; sesion y
  plan usan cabezas de cadena por dominio; el workspace usa un puntero
  con enrolamiento journal perezoso. El `get` es fail-closed y reprueba la cadena committed hasta
  el create; no hay adopcion, listados ni `prepareAnswer`; los gates de
  dominio corren dentro del callback del kernel. `src/core/owned-flow.mjs`
  expone el facade unico (`createOwnedFlowStores`,
  `createOwnedFlowForWorkspace`) y el cableado CLI/MCP es opt-in explicito
  (`--owned` / `owned:true`): task create/show/transition, approval
  create/show/answer, session create/show/record/resume y workspace
  show/init en CLI; task/approval/session tools existentes en MCP. Sin el
  flag la ruta legacy es la de defecto y nunca adopta registros; con el,
  un workspace no enrolado o un area fuera del grant falla cerrado, y las
  operaciones sin tool MCP (session create/record, workspace) siguen siendo
  solo CLI. Contrato completo en la
  [guia de ownership](record-ownership.md#ownership-mutable-con-historial-journal).
- La gobernanza de un plan (DAG, owner-decision, closeContract) vive en su
  JSON bajo `<paths.plans>/`. Al aplicar un plan (`applyPlan`) se escribe
  junto a el un espejo de membresias en `<paths.plans>/.members/<key>.json`
  (subdirectorio, invisible a los listados). Si el plan fuente desaparece o
  se renombra, `planMembershipsForTask` falla cerrado con
  `PLAN_GOVERNANCE_MISSING` para las tareas que el espejo lista; una tarea con
  `planKey` colgante bloquea igual. El espejo se retira a mano,
  deliberadamente, al desmantelar un plan (cerrando antes sus miembros). En
  el store owned, un update confirmado refresca el espejo desde el documento
  confirmado — un miembro añadido después queda protegido igual — y un
  recibo incierto de create (`ownershipConfirmed:false`) lo retira: el
  espejo queda ligado al estado confirmado, así un `abandon-prepared` nunca
  deja un espejo huérfano bloqueando a sus miembros (si la recuperación
  luego finaliza la operación, el plan queda sin espejo hasta el próximo
  update confirmado). Si el retiro o el refresco fallan, la degradación se
  declara (`mirrorCleanupFailed`/`mirrorRefreshFailed` y warning en el
  journal) en vez de tragársela. La lectura valida estricto: `members` no
  vacío y cada `id` UUID; un espejo symlink/no regular, malformado o con
  `.members` ilegible es `PLAN_GOVERNANCE_UNREADABLE`.
  Como `.scopegrain/` puede estar ignorado por git, se recomienda backup
  explicito o versionado de `<paths.plans>/`; los planes creados a mano o
  restaurados sin espejo no tienen esta proteccion.
- El CLI `specification create|show --owned` adapta el store sin cambiar el
  modo legacy por defecto ni su nota de ayuda. `design create` y
  `outcome create` aceptan `--owned` opcional; los nuevos `design show` y
  `outcome show` lo exigen y fallan con `INVALID_ARGS` antes de acceder al
  contexto si falta. `artifact show design UUID` y
  `artifact show report UUID` conservan la lectura estructural sin afirmar
  ownership. El CLI local usa grants de todas las areas enroladas, pero
  cada entrada sigue pidiendo sus areas explicitas all-of. Sin
  autodeteccion de envolturas, enrolamiento/adopcion implicitos,
  productores automaticos ni hooks; la activacion nativa solo existe como
  comando explicito (`host activate`) y la de VantaDB solo via el enrolamiento
  explicito de `vantadb setup`.
  Contrato de resultados, errores y limites en la
  [guia de ownership](record-ownership.md#cli).
- Los artefactos `migration` son V2, inmutables y excepcionales: cubren solo
  `bind-formal-task` para una task legacy V3 pristine, standalone y sin
  sidecar owned-task. `migration create` deriva snapshot, digests y datos
  typed del estado actual (nunca los acepta del llamante), exige scope de
  workspace autorizado, spec/design actuales aprobados, escenarios canonicos,
  cobertura de scope y una metodologia final SDD; el dry-run es byte-clean y
  el `--apply` de create toma un lock de creacion para una escritura
  create-only. Repetir una creacion semantica y deterministicamente identica
  reutiliza el artefacto existente como no-op; lo divergente nunca se repara
  ni sobrescribe. `migration apply` exige una aprobacion individual en estado
  `approved` del propio artefacto, revalida el estado bajo el camino CAS y
  emite exactamente un evento journal `task-migration`; no es
  una arista del workflow ni un mecanismo general de rebinding. La API HTTP y
  el viewer solo lo exponen en lectura.
- Un ack local es una declaracion del adaptador, no prueba de ejecucion remota.
  Antes de exponer el journal a herramientas no confiables hacen falta
  adaptadores tipados y ownership de registros. El lock es cooperativo; no
  garantiza transacciones OS ni detecta toda manipulacion de head o historial
  sin una auditoria integral separada.
- La recuperacion explicita valida la operacion y sus scopes bajo el lock,
  conserva un recibo inmutable y nunca adopta ni modifica las fuentes.
  Solo un marcador existente permite finalizar como committed; el abandono
  conserva un resultado no confirmado. Sin reserva activa el listado no
  detecta indices historicos ausentes; una pagina vacia no prueba sincronizacion.
- La proyeccion VantaDB es un puente interno, inyectado y sin proceso nativo:
  envia solo eventos historicos confirmados y snapshots verificados por
  `memory_get`/`memory_put`, con claves inmutables y readback. Permite
  reconciliacion al reintentar explicitamente, sin prometer CAS ni una sola
  escritura fisica. El ack local
  declara lo verificado por el adaptador, no autentica el backend. La entrega
  del estado actual requiere ownership y comprobaciones de hash posteriores;
  no hay activacion de escritores, captura automatica, gateway ni motor.
  Un lease cooperativo limita el trabajador sin retener el lock del journal
  durante llamadas remotas; el timeout es contrato del cliente, no
  garantia para callbacks arbitrarios. El cliente concreto vive en
  `src/integrations/vantadb-runtime.mjs`: descarga el binario oficial
  verificado por sha256 solo dentro de `vantadb setup --apply`, spawnea
  `vantadb-server --mcp` por operacion con `VANTADB_STORAGE_PATH` sobre una
  instancia compartida por maquina, y cierra el proceso al terminar. Ver
  [vantadb.md](../vantadb.md).
- `policy/workflow.json` define estados, aristas, acciones, restricciones y
  aceptacion base con campos solo maquina (tokens; sin prosa ni IDs internos).
  La narrativa operativa de esas reglas vive en los ADR 0004/0008/0009 y en
  este documento; `loadPolicy()` falla con `POLICY_INVALID` si vuelve prosa.
  `policy/methodology.json` define el contrato metodologico.
  Los gates agregan controles; no crean otra maquina de estados.
- Las plantillas en `templates/` se renderizan con sustitucion de
  placeholders; despues del render se exige que no quede ningun `{{`.
- Los comandos descubiertos son propuestas (`approved:false`), jamas
  ejecutados por el harness.
- `resources/manifest.json` indexa las fuentes canonicas y sus aliases.
  Los recursos canonicos del manifest viven fisicamente por tier en
  `resources/core/`, `resources/advanced/` y `resources/experimental/`;
  `resources/i18n/` contiene traducciones fuera del conteo del manifest. El
  tier guia carga selectiva, no permisos. El catalogo generado fija el
  snapshot del proyecto y hashes; los paquetes no sustituyen silenciosamente
  sus bytes por los de otra instalacion.
- Los procedimientos los interpreta el anfitrion. Scopegrain no crea
  clientes LLM ni ejecuta subagentes por tener una definicion de rol.
  Las unicas ejecuciones del propio harness son las acotadas y ya
  aprobadas de esta arquitectura: `verify run` (argv aprobado), el
  binario VantaDB enrolado, `dist run` (primitivas declarativas del
  propio harness, sin modelos), `plan merge-step` y `worktree` sobre
  `git`/`gh` y la sonda `icacls` del journal (ver el encabezado). El
  runner externo de la ruta 2 vive fuera del core y consume el contrato
  de runner externo; no altera esta frontera (ver
  [contrato de producto](product-contract.md)).
- La politica de onboarding propone todos los artefactos dentro de
  `.scopegrain/`; las ocho preferencias de versionado no autorizan
  modificar el Git del proyecto ni publicar datos privados.

## Decisiones relevantes

- **Contencion real:** contencion lexica mas rechazo de symlinks/junctions en
  cada ancestro existente; el root elegido debe existir y ser directorio
  real. `project.root` queda fijado a `"."` para mantener la config
  reubicable; el root real se pasa siempre en runtime.
- **Escrituras:** solo despues de preflight completo, con flag exclusivo
  `wx`. Un destino identico es no-op; distinto, enlace o directorio bloquea
  todo el plan antes de escribir nada. El rollback retira unicamente los
  archivos creados por esa operacion; no borra directorios.
- **Re-init:** si la config existe y coincide con las respuestas, y el
  fingerprint de descubrimiento no cambio, se preserva el objeto config
  completo y los bytes originales de `config.json` y `discovery.json`
  (formato, orden, comandos de verificacion aprobados, evidencia original);
  la reejecucion es un no-op cuando tambien coinciden los demas contenidos
  generados. Un snapshot antiguo OpenCode V1/V2 puede producir
  `PLAN_CONFLICT` con el generador V2, sin modificar los archivos anteriores.
  Si `discovery.json` fue borrado, se
  replantea como archivo nuevo con la serializacion actual. Si cambio el
  fingerprint, los contenidos difieren y el preflight bloquea con
  conflicto explicito (reconciliacion manual).
- **Tareas:** lock por archivo `<id>.json.lock` abierto con `wx`; un lock
  existente es conflicto y nunca se recupera automaticamente. Escritura
  atomica via temporal exclusivo + rename; `finally` solo limpia el lock y
  el temporal propios.
- **Evidencia:** verification y review legacy (`schemaVersion` ausente o 1)
  son attestations declaradas validas solo en ruta light/manual; `ACT` las
  invalida y una verificacion nueva invalida la review previa.
  `schemaVersion:2` liga cada check a un evento `verify-run` comprometido en
  el journal (comando/cwd/resultado coincidentes, sin reutilizacion) y review
  fresh liga ambos contextos a sesiones registradas distintas; ambos se
  revalidan al adjuntar, aceptar y cerrar. En ruta formal (`specId` +
  `designId`) el gate ACCEPT/CLOSE y `methodology check --to ACCEPT` exigen
  `verification.schemaVersion: 2` con bindings `verifyRun` y rechazan la
  verificacion legacy con `INVALID_EVIDENCE`; el unico backfill seguro es un
  `verify run` nuevo mas evidencia v2, nunca un binding sintetizado. La
  evidencia maquina no autentica identidad ni intencion.
- **Task docs derivados:** el `.md` de tarea es un snapshot explicito del
  JSON (front matter `generatedAt`, `sourceRevision`, `snapshotState`,
  `snapshotRevision`), nunca una segunda fuente de verdad. Se regenera
  best-effort al crear/transitar/actualizar meta cuando el archivo ya existe,
  deja rastro de obsoletos detectable por `sourceRevision` y `doctor`/context
  lo auditan sin reescribirlo.
- **Sesiones:** el writer emite `schemaVersion: 2` y el lector acepta 1 y
  2; un append promueve una v1 almacenada a v2. `tokenLimit` y el campo
  `tokens` por evento (`{prompt, completion, total}`) son valores
  auto-reportados por el llamador, nunca observados por el harness: la
  medida declarada es `self-reported-unverified` y el presupuesto bloquea
  el siguiente append cuando la suma almacenada alcanza el limite, o un
  evento que la empujaria por encima.
- **Metodologia:** el clasificador puro no importa almacenamiento ni gates.
  Los getters validan la forma de registros historicos; los gates resuelven
  sus referencias actuales sin convertir una perdida ajena en TypeError.
  La preparacion de un outcome usa el REVIEW real, no hashes del caller.
- **Consistencia local:** la transicion revalida su candidato bajo lock y
  comprueba metodologia antes del temporal/rename. `checkAction` y paquetes
  usan la misma evaluacion de acciones, evitando un `edit` paralelo sin gate.
  Esto no es una transaccion serializable entre todos los archivos.
- **Configuracion vinculada:** el contexto conserva la configuracion
  cargada al resolverlo o iniciar MCP; cambios requieren nueva resolucion
  o reinicio. Las copias de politicas en el proyecto son referencias,
  no overrides de las politicas del runtime instalado; la personalizacion
  opt-in vive en `config.personal` y `policy/personal.json` (validados
  cerrados) y solo ajusta las familias personales y sus limites declarados,
  nunca la maquina de estados ni la evidencia CAS/journal.
- **Ciclo de vida:** adopt/update/backup/restore/uninstall re-ejecutan su
  preview dentro del apply antes de mutar (create-only: nada existente se
  sobrescribe ni se fusiona); uninstall borra solo archivos que siguen
  byte-identicos al preview.
- **Descubrimiento:** profundidad <=8, <=5000 entradas (policy enviada;
  fallback historico 4/1000), manifiestos <=128 KiB de una lista permitida; sin seguir enlaces; carpetas puntuales
  excluidas (`.git`, `node_modules`, `vendor`, `.venv`, `venv`, `target`,
  `dist`, `build`, `coverage`, `legacy`, `.scopegrain`, `.scopegrain`, y todo
  nombre que comience por punto salvo `.github`).
- **Fingerprint:** sha256 sobre el arreglo ordenado de
  `JSON.stringify([ruta, tamano, contenido])` por manifiesto admitido, mas
  `JSON.stringify([ruta, 'lockfile'])` por cada lockfile reconocido
  (solo presencia; su contenido nunca se lee). No incluye fecha ni ruta
  absoluta; los manifiestos omitidos por tamano aportan `null` como
  contenido pero conservan ruta y tamano. Anadir o quitar un lockfile
  cambia el fingerprint, porque cambia las propuestas de comandos.

## Esquemas publicados

`schemas/` es la superficie de contratos legible por maquina: cada JSON
Schema (draft 2020-12) describe una forma cerrada que el runtime produce,
persiste o acepta. Son contratos descriptivos, no validadores: la
validacion efectiva ocurre siempre en los validadores del runtime, el
codigo es la autoridad y un esquema que diverge se corrige para describir
la realidad, nunca al reves. Los limites que JSON Schema no puede expresar
(cronologia, coherencia entre campos, CAS) quedan anotados en el
`description` de cada esquema.

| Esquema | Contrato |
|---|---|
| `answers.schema.json` | Respuestas del init interactivo; fingerprint por bytes en sesiones de init |
| `capture.schema.json` | Nota de captura selectiva |
| `record-ownership.schema.json` | Sidecar de ownership (exclusivo de capture) |
| `specification-data.schema.json` | Datos `data` de spec V2 estructurada |
| `design-data.schema.json` | Datos `data` de design V2 vinculado a spec |
| `migration-data.schema.json` | Datos `data` de migration V2 `bind-formal-task` |
| `outcome-data.schema.json` | Datos `data` de report V2 (outcome) |
| `workspace.schema.json` | Descriptor de identidad de workspace (`paths.state/workspace.json`) |
| `journal-intent.schema.json` | Intent de journal (eventos create/update homogeneos) |
| `journal-commit.schema.json` | Marcador de commit de operacion |
| `journal-recovery.schema.json` | Recibo de recuperacion (`finalize-committed`/`abandon-prepared`) |
| `journal-checkpoint.schema.json` | Checkpoint firmado Ed25519 de la cadena de heads (`checkpoints.jsonl`) |
| `approval.schema.json` | Registro de aprobacion por contenido con historial |
| `organic-assessment.schema.json` | Assessment metodologico persistido en tareas V2 |
| `bundle-provenance.schema.json` | Procedencia de bundle instalado (`bundles/<id>/provenance.json`) |
| `mounted-catalog.schema.json` | Capa de catalogo montado (`mounted-catalog.json`) |
| `profile.schema.json` | Perfil de seleccion de recursos |
| `resource-manifest.schema.json` | Catalogo canonico `resources/manifest.json` |
| `hooks-policy.schema.json` | Politica declarativa `policy/hooks.json` |
| `ecc-install-state-diagnosis.schema.json` | Proyeccion read-only del estado de instalacion ECC |
| `agentshield-diagnostic.schema.json` | Proyeccion read-only de diagnostico AgentShield |
| `config.schema.json` | Configuracion del proyecto `.scopegrain/config.json` |
| `workflow.schema.json` | Politica canonica `policy/workflow.json` |
| `task.schema.json` | Registro de tarea persistido `schemaVersion: 3` |
| `plan.schema.json` | Registro de plan persistido `schemaVersion: 3` |

La conformidad es un gate real: `tests/schemas.test.mjs` persiste o deriva
registros con las APIs reales (workspace, intents create/update, commit,
ambos recibos de recovery, aprobaciones pending/answered/revoked, typed data
de migration, assessments normalizados, config generada, `policy/workflow.json`,
tarea V3 y plan V3) y exige que satisfagan cada esquema con un
comprobador acotado del subconjunto draft-2020-12 usado — sin dependencia
de ajv. Un cambio de forma que rompa el contrato hace fallar el test;
un esquema editado con keywords fuera del subconjunto falla en voz alta, y
la tabla de esta seccion se contrasta contra `schemas/` para que no derive.

El evaluador acotado vive en `src/core/schema-subset.mjs` (puro, sin
dependencias ni I/O) y `src/core/schema-contracts.mjs` expone carga perezosa
de `schemas/` para consumidores explicitos. Ningun arranque CLI/MCP/API
importa esos modulos: las fronteras actuales (config, tareas, planes,
evidencia, API y MCP) siguen validando con sus validadores escritos a mano,
que son la autoridad. La validacion por schema en runtime queda disponible
solo para fronteras no confiables que la importen de forma explicita; no es
un sustituto de gates de metodo ni promete cobertura total. `task` y `plan`
describen la forma escrita V3 (los registros legacy V1/V2 se leen con los
validadores runtime) y las reglas cruzadas o limites fuera del subconjunto
se anotan en el `description` de cada esquema; `tests/contracts-wave-schema-parity.test.mjs`
contrasta schema y validador runtime con fixtures validos e invalidos.

## Limites estructurales

- La deteccion de stack se basa en manifiestos, no en `src/`; un stack sin
  manifiesto reconocido permanece desconocido.
- `src/discovery/semantic.mjs` agrega una capa semantica acotada de solo
  lectura (probes fijos, allowlist de manifiestos, senales con evidencia y
  confianza, records de investigacion); aun asi el escaneo no comprende el
  proyecto: la investigacion real sigue siendo labor del agente, exigida
  por las instrucciones generadas.
- Las propuestas MCP son fragmentos machine-local; no se fusionan con la
  configuracion activa del anfitrion ni se registran automaticamente.
  `src/hosts/activation.mjs` aplica opt-in solo propuestas de archivo
  completo con destino dentro del proyecto (create-only, mismas reglas de
  bootstrap); los merges en config compartida y las rutas globales (`~/`)
  son siempre manuales. La activacion consume el catalogo del workspace:
  los recursos mounted (`<configDir>/bundles/<id>/`, sha256-verificados en
  cada carga via `mounted-catalog.json`) materializan como puentes nativos
  por el mismo pipeline que los del snapshot — la capa mounted es overlay,
  nunca altera el manifest proyectado ni dispara `upgradeAvailable` en
  `doctor`.
- Una segunda capa overlay son las reglas locales del owner en
  `<configDir>/rules/local/*.md`: entradas `kind=rule` sin pin del
  snapshot (`overlay: 'local'`), con sha256 calculado al vuelo en cada
  merge — se re-hashean al servirse, asi que una edicion entre carga y
  entrega falla cerrada. El ciclo de vida lo gobierna el frontmatter
  `status` o, sin el, la cabecera `> **Status:**` del archivo
  (`Active | In review | Draft | Deprecated` mapean a
  `active | proposed | proposed | archived`). Un id local que colisiona
  con una entrada canonica o mounted — o que sombrea un alias — es
  `CATALOG_DUPLICATE`, nunca shadowing silencioso. `doctor` reporta el
  conteo bajo `rule-overlay`; el fingerprint de la cache verificada las
  cubre, asi que cualquier edicion invalida la caché. El formato
  completo de reglas esta en `resources/core/references/rules-format.md`.
- Una tercera capa overlay son los overrides locales de recursos en
  `<configDir>/overrides/`: el arbol espeja la ruta de destino proyectada
  del recurso (`prompts/task-brief.md`, `references/architecture.md`, ...).
  Un archivo que coincide reemplaza los bytes servidos por `getResource`
  para esa entrada (y por tanto para paquetes de workflow, `catalog show`,
  MCP `catalog_get` y el viewer API), sin tocar el snapshot pinneado ni
  mutar la entrada del manifiesto: `doctor` sigue comparando el manifiesto
  original para `upgradeAvailable` y reporta el conteo en
  `workspace-catalog`. Los bridges nativos de host apuntan a la ruta del
  override cuando existe. La entrada servida expone `overridePath`,
  `overriddenFrom`, `sha256` propio y `overlay: 'override'`; los bytes del
  override se re-hashean al servirse (una edicion posterior falla cerrada
  como `RESOURCE_INTEGRITY_MISMATCH`). Solo aplica a recursos no-rule:
  los overrides que apuntan a una regla se ignoran con warning porque las
  reglas del owner usan `rules/local/`. Un override sin recurso destino
  solo emite warning y nunca rompe la carga; symlinks, profundidad > 8 y
  mas de 512 archivos fallan cerrado. `verifyFingerprint` incluye el arbol
  de overrides, asi que cualquier cambio invalida la cache verificada.
- Las mutaciones de distribucion (registros de extensiones/presets,
  `mounted-catalog.json`, install/uninstall de bundles) dejan rastro en
  `<configDir>/dist-journal.jsonl` bajo `dist.lock`: cada entrada lleva
  `previousSha256`/`newSha256` encadenados (CAS por bytes) y una
  `revision` monotonica. Si el proyecto tiene un workspace enrolado, la
  escritura del registro se rutea ademas por el kernel del journal
  compartido (`journaled: true`, eventos al outbox); sin enrolamiento la
  escritura es local y el dist journal es la unica traza
  (`journaled: false`).
- La API local (`src/api/`) es una comodidad read-only sin auth mas alla
  del bind loopback: no es un host de produccion y el puerto no debe
  exponerse.
- La proyeccion nativa usa formatos de permisos documentados por host y no
  los instala por iniciativa propia. Para Devin, OpenCode y Antigravity
  existen artefactos hook-gate instalables solo por consentimiento explicito
  (`host activate --gate-only --apply` o `init --install-hooks --apply`). Cuando estan
  instalados evaluan tools de clase edicion y —donde esta cableado
  (OpenCode; Claude como propuesta manual experimental)— de clase
  ejecucion mediante `task gate` antes de su ejecucion; Devin y
  Antigravity cablean solo edicion. Son control de workflow no
  adversarial, no sandbox. Las tools de lectura quedan fuera por diseno
  y red, MCP o UI del host no se interceptan; desactivar el host o
  agotar su timeout no es una garantia cliente.
- Fuera de ese canal edit/exec explicito, el estado se controla solo para
  operaciones que pasan por Scopegrain; el resto de herramientas nativas no
  se intercepta.
- Las comprobaciones de contencion rechazan enlaces en los puntos de
  validacion, pero no constituyen aislamiento del sistema operativo contra
  sustituciones concurrentes hostiles de ancestros del filesystem.
- Los digests vinculan registros/payloads, no el worktree ni los bytes de
  un archivo citado. Identidades, riesgo y resultados son declaraciones.
  Ver [Organic y SDD](methodology.md) para los contratos y limites.
- Los updates journalizados declaran `previousHash` y `sourceRevision`
  como procedencia CAS: el kernel rechecka bytes bajo lock pero no
  verifica la revision contra operaciones previas (no hay indice por
  record). Escritores ajenos al journal pueden intercalar y la prueba
  owned falla cerrado ante la deriva, sin prevenirla ni revertirla.
- Limites TOCTOU declarados: las verificaciones `lstat`/`readFileLimited`
  y la escritura `temp+rename` estan separadas por una ventana en la que
  un proceso concurrente con acceso al directorio puede sustituir el
  destino. El diseno reduce la ventana (re-preflight en apply, create
  exclusivo `wx`) pero no la elimina: la garantia es deteccion
  (conflict/drift), no exclusion mutua con actores ajenos al lock.
  En Windows la comparacion de identidad de rutas sigue la semantica
  case-insensitive del filesystem; un atacante que pueda alternar el
  case de un componente dentro de la ventana queda fuera del modelo.
- Reutilizacion del catalogo verificado: `loadWorkspaceCatalog` repite
  la verificacion sha256 completa solo cuando cambia un fingerprint
  (hash de manifest y mounted-catalog mas tuplas size+mtimeMs de cada
  entrada). Una edicion que preserve size y mtime escapa solo a la
  deteccion ansiosa; `getResource` re-hashea los bytes servidos, asi
  que la entrega sigue fallando cerrado. Misma familia de limite que
  el TOCTOU anterior, explicita.
- Catalogos remotos: non-goal permanente. Toda la maquinaria de
  distribucion (`distribution.mjs`: stack, bundles, extensiones,
  presets, mounted layer) opera solo sobre URIs `file://`; las URIs
  http(s) validan su forma pero `loadCatalogStack`/`installBundle`
  las rechazan con `REMOTE_CATALOG_UNSUPPORTED`. No existe capa de
  descarga, trust anchors ni metadata inerte de "futuro remoto": la
  decision es cerrar la frontera, no diferirla. Un recurso remoto se
  incorpora descargandolo manualmente y referenciandolo via `file://`
  con su sha256 pineado.
- Modelo de persistencia de artefactos: flow-forward. Los artefactos
  formales (specs, designs, outcomes, checklists, clarifications,
  convergence records) son inmutables una vez creados: una nueva
  iteracion produce un nuevo record encadenado (o un nuevo archivo
  create-only), nunca una reescritura in-place del historial. El estado
  mutable deliberado queda confinado a punteros explicitos
  (`active-task`, `head` del journal) y a indices derivados, siempre
  con CAS.

## Escala del store en archivos, traducciones y limites operativos

Traduccion: [English](en/architecture.md). Codigos de error generados:
[error-codes](../error-codes.md).

### Envelope de escala del store en archivos (no migrar aun)

El estado operativo (tareas, journal, worklog, estructura, catalogo) vive en
archivos JSON/JSONL/Markdown: legible, diffeable y reparable por agentes, con
lock propio por registro. Envelope observado en este repo (2026-12-31): ~905
registros de tarea bajo `.scopegrain/tasks`, 139 operaciones de journal,
indice de estructura con ~1989 archivos / ~49 MB / ~555k lineas y context
packet de ~9.4k tokens con truncacion declarada de listas (ready 25 / blocked
20, con `readyTotal`/`blockedTotal` y `readyTruncated`/`blockedTruncated`).
Envelope declarado sin migracion: orden de magnitud de hasta ~5.000 registros
de tarea y ~5.000 operaciones de journal, miles de archivos indexados y
packets dentro del presupuesto configurado.

Indicadores observables para reevaluar (todos de solo lectura): conteos de
`listTasks`/journal por directorio, latencia de `task list`/`context`, tamano
y `tokenEstimate` del packet, flags de truncacion y warnings de capacidad,
tamano del indice de estructura. Criterio de reevaluacion: si la latencia
p95 de listar/context supera ~1 s en la maquina de referencia, si el context
packet trunca listas de forma recurrente pese a `--token-budget`/`--fields`,
o si los registros superan ~5.000, evaluar una cache derivada o indice con
invalidacion por fingerprint; alternativa sin dependencias externas:
`node:sqlite` (disponible en Node >=22) solo si la evidencia lo justifica.
Los archivos siguen siendo la fuente de verdad; no se migra el almacen ahora.

### Caches por proceso y firma (rendimiento)

- **Contenido de catalogo:** `src/core/catalog.mjs` memoiza por proceso el
  contenido de documentos de instalacion con clave `abs` y firma
  `size:mtimeMs:ctimeMs:maxDocumentBytes` (LRU 1024). La entrega de
  recursos de snapshot no reutiliza bytes: `getResource` re-lee y rehashea
  cada vez y falla cerrada ante una edicion incompatible con el hash
  pineado. Las operaciones que leen muchos recursos
  (`loadCatalog`, `catalogFiles`, `resolveEccSelection`,
  `renderNativeAdapters`, comparacion `generated` de `doctor`) comparten un
  set `verifiedDirs` por operacion (P-02b): los prefijos de directorio se
  validan una vez y la hoja se revalida siempre. La cache es de rendimiento,
  no de autoridad: cualquier cambio de stat invalida la entrada y los
  catalogos de snapshot siguen cubiertos por el fingerprint verificado.
- **Skills:** `src/core/skills-manifest.mjs` deriva una firma de raices
  (`rootSignature`) de los roots validados, descriptores, limites, estado de
  cada raiz y stat (`size:mtimeMs:ctimeMs`) de cada `SKILL.md`. El indice
  persistido guarda esa firma; las consultas de solo lectura reutilizan el
  manifiesto solo si firma y fingerprint recomputado coinciden, con cache en
  proceso acotada (8 manifiestos). Arboles con symlinks o entradas ilegibles
  desactivan la firma y ejecutan el scan vivo; las consultas nunca escriben
  el indice.
- **Doctor:** reutiliza un unico catalogo de instalacion validado, usa el
  indice de estructura persistido (`structureIndexFor`) para
  `inspectProject` y comparte `verifiedDirs` en la comparacion de generados;
  metricas reproducibles en [verification](verification.md).

### Trazabilidad de traducciones i18n (anclaje y stale)

Cada traduccion bajo `resources/i18n/es` esta anclada en
`src/i18n/anchors/es.json` (fuera del arbol de locale para no contarse como
traduccion) al `sourcePath` y `sourceSha256` del recurso canonico EN que
espejaba al traducirse. `src/core/i18n-anchors.mjs` expone
`checkI18nAnchors` (lista stale/sin anclar/huerfanas), `resolveI18nTranslation`
(politica de fallback: una traduccion stale o sin anclar devuelve el canonico
EN con warning, nunca texto viejo en silencio) y `buildI18nAnchors` (workflow:
actualizar la traduccion, regenerar el anchor con el hash canonico actual y
revisar el diff). El canon sigue en ingles y la resolucion de recursos
instalados no cambia: la deteccion de stale es un gate de auditoria, no una
retraduccion masiva. Traduccion: [English](en/architecture.md).

La frontera del core se impone además por lint (`no-restricted-imports` en `eslint.config.mjs` sobre `src/core/**`, con allowlists explícitas) y el test `tests/core-boundary-eslint.test.mjs`.

### Verificacion de tipos (checkJs)

`npm run typecheck:core` ejecuta `tsc -p tsconfig.core.json` sobre **todo**
`src/**/*.mjs` con `allowJs` + `checkJs` (sin migrar a TypeScript) y despues
el gate progresivo `scripts/typecheck-strict-gate.mjs`. El proyecto base
mantiene activadas las flags estrictas seguras a nivel global
(`strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`,
`alwaysStrict`, `noImplicitReturns`, `noFallthroughCasesInSwitch`); `strict`,
`noImplicitAny`, `strictNullChecks` y `useUnknownInCatchVariables` siguen
desactivadas globalmente porque el codigo JS legacy aun no las satisface.

La fase estricta empieza por los modulos criticos (journal, integrity, locks,
transition, tasks, evidence) en `tsconfig.core-strict.json` (`strict: true` +
`noImplicitAny` + `strictNullChecks` + `strictPropertyInitialization` +
`useUnknownInCatchVariables`). TypeScript no permite `strict` por archivo, asi
que el proyecto estricto carga el grafo de dependencias y
`scripts/typecheck-strict-gate.mjs` filtra los diagnosticos a los archivos del
scope. La deuda estricta actual queda inventariada de forma explicita por
archivo y codigo TS en `scripts/typecheck-strict-baseline.json`; el gate falla
si un archivo critico nuevo no esta en el baseline o si un conteo aumenta, y
solo permite que baje (regenerar con `--update` tras reducir deuda o anadir un
modulo critico de forma intencional). `npm run typecheck:strict` ejecuta solo
ese gate. `tests/typecheck-coverage.test.mjs` pinea que `tsconfig.core.json`
cubra cada `.mjs` de `src` sin exclusiones, que el scope estricto incluya los
modulos criticos y que el baseline cubra todo el scope. Los errores de
tipado se corrigen con JSDoc/tipos reales, sin `@ts-ignore` masivo ni `any`
generalizado.