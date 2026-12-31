# Flujo de tareas y evidencias

Descripcion factual de los comandos de tarea, la progresion de revision y el
formato de evidencias segun `policy/workflow.json` y
`docs/internal/implementation.md`. Los ejemplos son sinteticos: no son resultados de
ejecucion.

## Compatibilidad y metodologia

Los ejemplos historicos de esta pagina usan tareas V1 en modo `manual`.
En `organic-sdd` o `sdd`, una creacion sin los metadatos requeridos no
representa una tarea autorizada. La guia [Organic y SDD](internal/methodology.md)
describe registros ligeros, especificaciones/design V2, aprobaciones,
escenarios e informes vinculados.

ACT y ACCEPT conservan las aristas del workflow y agregan los gates del
modo/registro. Una consulta metodologica permitida no autoriza por si sola
una transicion ni herramientas nativas. Revocar consentimiento puede quitar
`edit` de una tarea que ya estaba en ACT.

### Migracion fuera de la maquina de estados

`migration apply` no es una transicion de estado ni una excepcion al CAS.
Es la reparacion excepcional de primera vinculacion formal para una task
legacy V3 pristine en PLAN: escribe `specId`, `designId`, `scenarioRefs` y,
si el artefacto lo declara, el reemplazo metodologico aprobado; incrementa
`revision` en uno y anade un evento `formal-binding-migration` al historial
sin cambiar `state`. La operacion exige aprobacion del artefacto migration y
una operacion journal `task-migration`; reintentar la misma lineage committed
es idempotente, pero bytes coincidentes sin lineage no se adoptan.

No existe rebinding general. Si la task tiene cualquier transicion,
verificacion/review, disposicion, referencia formal, membresia de plan o
sidecar owned-task, la migracion falla cerrado y la ruta correcta es
supersedes-and-link. Los detalles de input/dry-run estan en
[CLI reference](cli-reference.md#migration-create).

## Estados y transiciones

La maquina de estados canonica esta en `policy/workflow.json`:

```text
PLAN -> ACT | RESEARCH | STALL | ABANDON
ACT -> VERIFY | STALL | ABANDON
VERIFY -> COLLATERAL | EVALUATE | ACT | STALL | ABANDON
COLLATERAL -> RESEARCH | ACT | EVALUATE | STALL | ABANDON
RESEARCH -> PLAN | ACT | STALL | ABANDON
EVALUATE -> REVIEW | ACT | STALL | ABANDON
REVIEW -> ACCEPT | ACT | STALL | ABANDON
ACCEPT -> CLOSE | ACT | STALL | ABANDON
STALL -> PLAN | ABANDON
CLOSE -> (terminal)
ABANDON -> (terminal)

`ABANDON` es el estado terminal de abandono: no exige evidencia ni gate
metodologico y no tiene transiciones de salida. Una tarea todavia abierta
con `disposition` `discarded`/`cancelled` solo puede transitar a
`ABANDON` (la disposicion es efectiva, no decorativa); reanudar ese
trabajo antes de abandonarlo exige limpiar primero la disposicion. Una
vez en `ABANDON`, limpiar la disposicion no la reanuda: el estado es
terminal y el trabajo continua en una tarea nueva (enlazable con
`supersedes`). Las comprobaciones de
verificacion admiten `status` `pass`/`fail`/`error` como registro
honesto; la aceptacion sigue exigiendo `pass`. Los veredictos de
revision admiten `approve`/`reject`/`changes-requested`; la aceptacion
sigue exigiendo `approve`.

El bloque `constraints` de la politica fija las guardas de contenido que
las aristas no pueden expresar; el runtime las lee y fija
(`transition.mjs`, divergencia = `POLICY_INVALID`):
`terminalDispositions` = `discarded`/`cancelled` con
`terminalDispositionTarget` = `ABANDON`, y
`methodologyRevalidatedTargets` = `ACT`/`ACCEPT`/`CLOSE` (los destinos
que requieren gate metodologico revalidado), y
`consecutiveStallThreshold` = `2`.
```

El contador runtime `consecutiveStalls` cuenta entradas a `STALL` desde el
ultimo progreso downstream (`VERIFY`, `COLLATERAL`, `EVALUATE`, `REVIEW`,
`ACCEPT` o `CLOSE`). `STALL -> PLAN` no lo resetea silenciosamente: al
alcanzar el umbral, las transiciones no-progreso fallan con
`STALL_GATE_BLOCKED`; solo el progreso real, `ABANDON`, o un
`stallClearance` `{by, reason}` registrado en `STALL -> PLAN` continuan.
Las disposiciones terminales `discarded`/`cancelled` exigen `reason` no
vacia en la escritura y en el dato almacenado.

Existe una excepcion que no es arista de la politica: `REVIEW -> REVIEW`
se admite en codigo exclusivamente como adjunto de evidencia. Permite
acumular `verification` y/o `review` mientras la tarea esta aparcada en
REVIEW, sin el rodeo via ACT que vaciaria la evidencia almacenada. El
estado queda en REVIEW y la revision avanza como en toda transicion CAS.
Un `REVIEW -> REVIEW` sin evidencia se rechaza (`INVALID_TRANSITION`):
una auto-transicion vacia solo agregaria ruido al historial. Los
auto-bucles de cualquier otro estado siguen siendo invalidos.

Acciones permitidas por estado (tambien en la politica): `read` en todos;
`research` en PLAN/COLLATERAL/RESEARCH; `propose` en PLAN/ACT/VERIFY/
COLLATERAL/RESEARCH; `edit` solo en ACT; `verify` en VERIFY; `evaluate` en
EVALUATE; `review` en REVIEW.

## Puntero de tarea activa y recuperacion

El puntero persistido vive en `<configDir>/active-task` (por defecto
`.scopegrain/active-task`) y se resuelve despues de `SCOPEGRAIN_TASK`; un
puntero manipulado falla cerrado. `task activate ID|SLUG [--apply]`,
`task active` y `task deactivate [--apply]` lo leen o cambian con preview por
defecto (`--apply` escribe o borra). `task gate` y los hooks nativos de
edicion/ejecucion resuelven `-` contra este puntero.

Alineacion automatica en transiciones (CLI `task transition` y tool MCP
`scopegrain_task_transition` para registros legacy y owned, y
`transitionTask` directo para legacy):

- entrar en `ACT` arma el puntero con el id de la tarea;
- entrar en un estado cuya politica no permite ni `edit` ni `verify`
  (`REVIEW`, `ACCEPT`, `CLOSE`, `ABANDON`, y tambien `PLAN`, `RESEARCH`,
  `COLLATERAL`, `EVALUATE`, `STALL`) libera el puntero persistido solo si
  todavia nombra esa tarea; el envelope de transicion informa
  `activeTask: null` cuando se libero;
- si el puntero nombra otra tarea (cambio de tarea activa), no se toca;
- `VERIFY` conserva el puntero porque autoriza `verify` y mantiene la
  asociacion por defecto de `verify run`; volver a `ACT` lo re-arma;
- `SCOPEGRAIN_TASK` pertenece al entorno del llamador y una transicion nunca
  lo desactiva.

La liberacion es best-effort tras el commit: un fallo al tocar metadatos de
sesion no revierte la transicion, y un puntero corrupto no se borra en
silencio. Si una sesion quedo atrapada con `active-task` apuntando a una
tarea en `REVIEW`/`ACCEPT`/`CLOSE` (estado legado o `task activate` manual),
el gate nativo sigue fallando cerrado (`action 'edit' is not permitted in
state ...`). La recuperacion explicita es liberar o cambiar el puntero con
`task deactivate --apply` / `task activate <otra> --apply` desde un shell
fuera del host bloqueado, o desde una superficie de host no gateada. En una
sesion MCP-only no existe tool `task_activate`/`task_deactivate` (consta en
`mcpParity.cliOnly`): la ruta alternativa sin shell es
`scopegrain_task_transition` a `ACT`, que re-arma el puntero, con el coste
de invalidar la evidencia almacenada. No se edita el archivo a mano ni se
relaja el gate.

## Comandos CLI

```powershell
# Crear (estado PLAN, revision 0, UUID propio): via --input JSON con
# vista previa por defecto; --apply persiste
node .\bin\scopegrain.mjs task create --project P --input task.json [--apply]
```

`task.json` lleva `{title, contract, authorContext, scope}` mas los
metadatos del modo: una evaluacion `methodology` en `organic-sdd`
(`schemas/organic-assessment.schema.json`) o el par `specId`+`designId`.
La forma de flags `--title/--contract/--author [--scope] [--spec --design
--plan]` solo sigue disponible en proyectos con `methodology: "manual"`,
donde crea la tarea V1 directamente; bajo `organic-sdd` o `sdd` sin el
par formal falla con `METHODOLOGY_REQUIRED` apuntando a `--input`.

```powershell
# Listar / mostrar
node .\bin\scopegrain.mjs task list --project P
node .\bin\scopegrain.mjs task list --project P --limit 50 --cursor 50
node .\bin\scopegrain.mjs task show --project P <UUID>

# Transicionar (CAS obligatorio con --revision N)
node .\bin\scopegrain.mjs task transition --project P <UUID> ACT --revision 0
node .\bin\scopegrain.mjs task transition --project P <UUID> VERIFY --revision 1 [--evidence evidence.json]

# Comprobar una accion en el estado actual
node .\bin\scopegrain.mjs task check-action --project P <UUID> edit
```

`task list` pagina solo cuando se pide: sin `--limit`/`--cursor`
devuelve el listado completo como siempre; con cualquiera de los dos
devuelve `{tasks, malformed, total, returned, nextCursor}` sobre el
mismo orden estable (`nextCursor` es el desplazamiento de la pagina
siguiente, `total` el conteo sin paginar). La herramienta MCP
`scopegrain_list_tasks` pagina con la misma semantica (default 100).

`--config` apunta a una config alternativa en cualquiera de ellos.
`--evidence` solo acepta las claves `verification` y/o `review`.

## Archivado nativo de tareas terminales

Las tareas terminales (`CLOSE` y `ABANDON`) se archivan con comandos
nativos, sin borrar datos: el par `.json`/`.md` se mueve de `paths.tasks` a
`<archivo>/tasks/` (por defecto `.scopegrain/archive/tasks/`, derivado como
directorio hermano de `paths.tasks`), con un manifiesto
`<archivo>/manifest.json` que registra estado, origen, tamano y `sha256` de
cada fichero, y una copia de seguridad verificada por ejecucion en
`<archivo>/backups/<runId>/` con `backup-manifest.json`. Los bytes de
origen solo se desenlazan despues de verificar destino, manifiesto y
backup.

```powershell
# Vista previa (por defecto, no escribe) y migracion de terminales
node .\bin\scopegrain.mjs task archive --project P
node .\bin\scopegrain.mjs task archive --project P --apply
node .\bin\scopegrain.mjs task archive --project P --id <UUID>[,<UUID>] --apply

# Restauracion segura (verifica hashes y colisiones; falla cerrado)
node .\bin\scopegrain.mjs task restore --project P <UUID>
node .\bin\scopegrain.mjs task restore --project P <UUID> --apply
node .\bin\scopegrain.mjs task restore --project P --all --apply
```

`task archive` solo acepta estados terminales (por defecto `CLOSE,ABANDON`;
`--state` con otro estado falla con `INVALID_ARGS`; un `--id` no terminal
falla con `INVALID_STATE`). Un destino de archivo existente con contenido
distinto falla con `ARCHIVE_CONFLICT`; una re-ejecucion idempotente no crea
otro backup ni altera las tareas vivas. `task restore` comprueba el hash del
manifiesto (`ARCHIVE_INTEGRITY` si difiere o falta), rechaza un destino vivo
con contenido distinto (`RESTORE_CONFLICT`) y un manifiesto corrupto falla
cerrado con `ARCHIVE_MALFORMED`. Los slugs `NNN-` archivados siguen
reservados para que una restauracion no colisione con tareas nuevas.

Los lectores por defecto excluyen las archivadas porque solo leen
`paths.tasks`: `listTasks`, `scopegrain context`, `doctor`, las metricas
base (`scopegrain metrics`), los listados del API del viewer y
`scopegrain_list_tasks`. Para auditoria e historial:

```powershell
node .\bin\scopegrain.mjs task list --project P --include-archived --summary
node .\bin\scopegrain.mjs metrics --project P --include-archived
```

`task show` (por id o slug), `GET /api/tasks/:id` y `/api/tasks/:id/doc`
siguen leyendo una tarea archivada; `listTerminalTaskOutcomes` y
`outcomeMetrics` aceptan `{includeArchived:true}` y
`deriveTaskOutcome(ctx, id)` resuelve la tarea archivada. La capa de
programa devuelve `archived:true` con `archivedAt` en esas lecturas de una
sola tarea. Las referencias entre tareas activas no se rompen: las
archivadas no se reescriben ni se leen como vivas por los escritores.

## Capa semantica (schemaVersion 3)

El registro de tarea admite una capa semantica opcional — backlog nombrado,
disposicion, prioridad, severidad, tipo, esfuerzo, estimacion, origen,
dependencias (`dependsOn`), relaciones tipadas, enlaces a metas
(`goalIds`), analisis profundo (`analysis`), pasos (`steps`), notas
(`notes`), skills ejercidas e `uncertainty` (uphill/downhill). Es ortogonal
al ciclo de vida: nunca cambia `state` ni toca evidencia. Cualquier campo
semantico en la creacion, o cualquier escritura `meta`, sube el registro a
`schemaVersion: 3` (los V2 conservan su bundle de metodologia; los V1 lo
nulan). Tabla completa de campos: `resources/core/references/backlog-format.md`.

`budget` (registros de tarea y plan) declara techos operativos por
registro — `maxIterations`, `maxRecordedOperations`,
`maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes`,
ademas de `turns`/`notes`. El enrollment es estrictamente opt-in: una
tarea entra en el regimen solo si ella o su plan llevan un objeto
`budget` explicito (incluso `{}`). Los `budgetDefaults` de
`policy/operation-limits.json` son fallback de medidas para registros
ya enrolados, no un enrollment global; un `null` explicito desactiva esa
medida. Proyectos y tareas sin ese campo no crean ledger ni cambian de
comportamiento. Como el ledger es journalizado, el consumo automatico
requiere ademas un workspace enrolado; sin workspace la operacion conserva
la via legacy no medida en lugar de fingir contabilidad.

Precedencia tarea/plan (resuelta una sola vez en el loader,
`effectiveBudgetLimits`, no por consumidor): los `budgetDefaults` son
solo fallback. Cuando la tarea y/o su plan declaran un limite, el techo
efectivo es la declaracion MAS RESTRICTIVA entre ambas capas (el minimo
numerico; un `null` explicito es ilimitado solo para su propia capa y
nunca borra el techo de la otra). Un plan laxo no amplia una tarea
estricta, ni una tarea laxa ignora un plan estricto. Una configuracion
declarada invalida en cualquier capa falla cerrada con
`BUDGET_CONFIG_INVALID` en el loader, nunca se ignora en silencio.
Ningun camino de la propia tarea en ejecucion puede elevar su cota: el
`meta update` de la tarea puede endurecer (o mantener) su presupuesto,
pero subir un limite, desactivar una medida con `null` o desenrolarse
(`budget: null`) sube el techo efectivo y se rechaza con
`BUDGET_SELF_ELEVATION`, sin efectos. La elevacion legitima fluye por
las capas superiores: el `budget` del plan (aplicado por el loader donde
la tarea no declara un techo mas estricto) y el presupuesto declarado
al crear la tarea.

`dataClassification` es una escalera ordenada y monotona
(`public` < `internal` < `confidential` < `pii`, declarada una sola vez en
`src/core/classification.mjs`). `task meta` puede subirla o mantenerla
libremente, pero BAJARLA se rechaza con `CLASSIFICATION_DOWNGRADE` sin
efectos: incluye vaciarla (`null`) cuando eso reduce el valor efectivo y
sombrear con un valor menor la clasificacion heredada del plan. La unica
excepcion es aportar
`approvalRef` en el input de `task meta`: el digest sha256 de una
aprobacion `approved` del ledger de aprobaciones (`approval target/create/
answer`) cuyo target sea esta tarea y su proyeccion estatica actual. La
bajada aprobada queda en la historia de la tarea con `approvalRef` y
`downgrade {field,from,to}`; cada aprobacion autoriza una sola bajada (la
misma referencia no se puede reutilizar). Limite declarado: el ledger
registra consentimiento sobre el contenido de la tarea, no sobre una
mutacion concreta, y el actor de la aprobacion es una etiqueta declarada,
no identidad autenticada. `sideEffects` y `blastRadius` no llevan guarda:
sus esquemas no declaran orden alguno que comparar.

Las medidas cuentan solo operaciones registradas — nunca tool calls
nativos (`budgetMeasures: explicitly-recorded-operations-only`). El
consumo automatico existe hoy en dos operaciones reales:

- `transitionTask` (y la transicion del owned task store): tras validar
  la transicion, el decremento del ledger y la mutacion de la tarea se
  escriben en UNA operacion journalizada CAS multi-evento. La primera
  vez puede crearse antes un ledger de enrollment con cero eventos; eso
  no consume presupuesto. En la operacion compuesta el evento
  `budget-ledger` se aplica primero: un crash puede sobrecontar un
  intento, pero nunca aplicar una transicion sin debitar.
- `verify run`: en la API core el caller puede pasar `taskId`; si se
  omite se usa la tarea activa canonica (`SCOPEGRAIN_TASK` o el puntero
  `active-task`) y `taskId: null` desactiva la asociacion para callers
  embebidos. Una vez validados comando, pin, cwd y asserts, se debita
  una reserva `verify_run` con resultado pesimista `error` ANTES del
  spawn. Al cerrar el proceso, ese mismo evento se corrige en el ledger
  a `pass` o `fail` sin añadir una segunda consumicion; si hay crash o
  el proceso no arranca, permanece `error` (direccion segura). El
  `revision` del ledger es de mutaciones; `events.length` es el numero
  de operaciones consumidas.

`check_action` sigue siendo una evaluacion de lectura y no se consume
automaticamente. `plan_member_dispatch` existe como tipo de evento para
hosts que registren explicitamente un dispatch real mediante la API de
consumo, pero el harness NO tiene hoy un primitivo first-class que
ejecute o lance miembros de plan (`plan run` solo calcula/persiste el
checkpoint de olas); por tanto no hay consumo automatico honesto para
ese tipo hasta que exista dicho primitivo.

El consumo se persiste en un ledger journalizado por tarea
(`<state>/budgets/tasks/`), con pre/post-imagen auditable; la evaluacion
`preAction` expone `when.budgetExhausted` y una regla `preAction` puede
marcar o bloquear acciones cuando una medida llega a su techo. El caso
que alcanza exactamente el limite queda registrado; la operacion siguiente
falla con `BUDGET_EXHAUSTED` hasta decision del owner. En crash durante
apply, el journal deja un receipt `prepared` que bloquea escrituras
posteriores hasta recovery explicito; no se reintenta ni se debita una
segunda vez silenciosamente. La ventana residual es la impossibilidad de
renombrar varios ficheros como un solo atomo: si el crash ocurre entre
renames o tras aplicar los bytes pero antes del commit marker, recovery
conserva las fuentes y puede dejar el sistema fail-closed o una consumicion
sin mutacion (sobreconteo), nunca una mutacion comprometida sin debito.

Dos capas de dependencias, deliberadamente distintas: el DAG de un plan
(`tasks[].dependsOn` por claves) es la restriccion fuerte para la
planificacion y el readiness del plan (`plan next` informa
ready/blocked), y el gate ACT lo exige de forma transitiva para los
miembros que llevan metadata de metodologia (ruta light o formal). En
`manual` con un registro V1 el gate no tiene capa de metodologia: solo
aplican la anotacion owner-decision y el stall gate, asi que el DAG lo
hacen cumplir `plan next` y las superficies de readiness, no ACT. Al
materializar, ese DAG tambien se propaga al registro de cada tarea V3
como `dependsOn` de UUIDs, de modo que consumidores a nivel tarea (el
selector MCP, el packet de sesion, el visor) ven la misma estructura.
El `dependsOn`/`relations` de registro fuera de plan es declarativo para
el gate ACT, pero la seleccion no lo ignora: una dependencia directa sin
terminar deja la tarea como no-ready en `next_task` y en el packet.
Declaralos al encadenar trabajo (`see`, `supersedes`, `duplicateOf`,
`blocks` en `relations`).

```powershell
# Parche de metadata (CAS con --revision N): {set:{...}, disposition?,
# addNote?, stepStatus?} en el fichero --input
node .\bin\scopegrain.mjs task meta --project P <UUID> --revision 2 --input meta.json

# Disposicion (atalajo): deferred|icebox|future|discarded|cancelled;
# 'active' limpia la disposicion
node .\bin\scopegrain.mjs task disposition --project P <UUID> deferred --revision 2 --reason "waiting on owner" --by agent

# Nota y estado de paso
node .\bin\scopegrain.mjs task note --project P <UUID> --revision 3 --text "root cause confirmed"
node .\bin\scopegrain.mjs task step --project P <UUID> --revision 4 --index 0 --status done

# Enlaces entre tareas (atalajo sobre meta): union/diff de dependsOn y
# relaciones tipadas sin fichero JSON. Sin --kind edita dependsOn (el
# destino debe ser una tarea real); con --kind edita relations[REL]
# (admite refs externas). CAS con --revision N
node .\bin\scopegrain.mjs task link --project P <UUID> <TARGET> --revision 1 --apply
node .\bin\scopegrain.mjs task link --project P <UUID> ext:doc-42 --kind see --revision 2 --apply
node .\bin\scopegrain.mjs task unlink --project P <UUID> <TARGET> --revision 3 --apply

# Sugerir enlaces candidatos (solo lectura; nunca escribe). Detecta
# aristas del DAG del plan ausentes del registro y titulos similares
# entre una tarea abierta y una ABANDON (supersedes) o entre dos
# abiertas (see). Aplicar cada una con task link --apply
node .\bin\scopegrain.mjs task link-suggest --project P

# Autorizacion post-creacion (unica via legal para methodology
# authorization 'missing'; CAS con --revision N)
node .\bin\scopegrain.mjs task authorize --project P <UUID> --revision 1 --actor owner --reference "decision D-7" --apply

# Re-evaluacion de la metodologia almacenada (registros light; los
# bindings formales spec/design son inmutables). --input lleva el
# objeto assessment; CAS con --revision N
node .\bin\scopegrain.mjs task reassess --project P <UUID> --revision 1 --input assessment.json --apply

# Listar por backlog nombrado (sin filtro = todos)
node .\bin\scopegrain.mjs task list --project P --backlog futuro

# Documento legible de la tarea (Markdown renderizado desde el registro)
# Preview por defecto; --apply para escribir el archivo
node .\bin\scopegrain.mjs task doc --project P <UUID> [--apply]
```

`task doc` escribe con `--apply` `.scopegrain/tasks/<uuid>.md` (o el
destino configurado en `paths.tasks`): front matter con id,
`generatedAt`, `sourceRevision`, `snapshotState` y `snapshotRevision`
(valores observados al generar el snapshot, nunca estado vivo), y
secciones para contrato, scope, metodologia, dependencias, pasos,
verificacion, revision, notas e historia. El `.md` es un snapshot
derivado del JSON autoritativo: se regenera de forma best-effort al
crear, transitar o actualizar meta cuando el archivo ya existe (las
mutaciones nunca fallan por un fallo de render), y una copia obsoleta es
detectable comparando `sourceRevision`/`snapshotState` con el JSON.
`task doc` explicito sigue disponible y es idempotente — una segunda
ejecucion sin cambios reporta `changed: false` y conserva `generatedAt`.
Los encabezados y etiquetas del documento siguen `config.locale` (el
documento ES un artefacto operacional, no una instruccion canonica — ver
politica de idioma en [product-contract](internal/product-contract.md)).

Los comandos `task create|show|transition`, `approval create|show|answer`,
`session create|show|record|resume` y `workspace show|init` aceptan un
`--owned` booleano explicito (y sus tools MCP `owned:true` donde existe
tool) que enruta las mutaciones/lecturas por `createOwnedFlowStores` de
`src/core/owned-flow.mjs`: grants de area explicitos en el envelope
(`{areaIds, task|target|workspace}` o el scope probado del registro),
journal CAS y prueba de ownership. Sin `--owned` el camino legacy sigue
siendo el defecto y nunca adopta registros legacy; con `--owned` un
workspace no enrolado falla cerrado (`WORKSPACE_NOT_FOUND`) y un area
fuera del grant falla `SCOPE_DENIED`. `approval answer --owned` exige
`--apply`/`apply:true` (el store no tiene preview de respuesta y el batch
sigue en la ruta legacy); `workspace init --owned` actualiza areas de un
workspace ya enrolado (no crea ni adopta el descriptor).

## Contexto de sesion

```powershell
# Paquete de arranque de sesion (solo lectura)
node .\bin\scopegrain.mjs context --project P [--tail N] [--no-vantadb] [--no-structure]
```

`context` devuelve un paquete JSON acotado (`schemaVersion: 1`) con las
rutas de instrucciones y config, `locale` (idioma preferido del usuario:
los artefactos operativos generados y las superficies interactivas lo
siguen), el archivo de conocimiento del usuario
`.scopegrain/context.md` (si existe; leido, nunca escrito — contenido
limitado a 32 KiB), resumen de tareas (totales, abiertas por estado y la
lista `ready`: tareas en PLAN sin disposicion), metas abiertas, ultimas
entradas de `progress`, hasta 3 sesiones reanudables y el conteo de
eventos pendientes del journal. Los hosts lo invocan al inicio de sesion
segun la instruccion generada en AGENTS.md/CLAUDE.md,
`.scopegrain/instructions.md` y el manual interno
`.scopegrain/agent-manual.md`; nunca ejecuta comandos ni modifica estado.
`--no-structure` sirve el indice estructural persistido sin re-escanear
(la opcion `structureDebounceMs` existe a nivel API para una ventana de
cache temporal); el argumento MCP equivalente es `noStructure`.

El paquete incluye `tokenEstimate`: una estimacion local heuristica
`utf8-bytes/4` (bytes UTF-8 tras normalizar CRLF, divididos por cuatro y
redondeados al alza) — nunca el conteo del tokenizer del anfitrion, que
el harness no observa. `tokenEstimate.sections` reporta
`{estimatedTokens, estimator, bytes}` por cada seccion presente; en
`userContext` la medicion cubre solo el `content` devuelto (tras el cap
de 32 KiB) y `coversTruncatedContent` lo declara. `tokenEstimate.total`
estima el paquete completo sin la propia clave `tokenEstimate`
(`excludesSelf: true`); `tokenEstimate.wire` es la cifra honesta
auto-inclusiva — el paquete serializado incluyendo el bloque, iterada a
punto fijo. Cuando `wire` supera el presupuesto consultivo
`packetBudgetTokens` (16000, `policy/operation-limits.json`), el paquete
lo declara en `warnings[]`. Es metadato consultivo y degradable: si falla
sale `null` sin abortar el paquete.

Precision del estimador: `utf8-bytes/4` es exacto para texto ASCII/ingles
(~4 bytes por token) y tiende a **subestimar** en espanol, codigo y JSON
denso en puntuacion, donde el tokenizer real rinde mas tokens por byte
(~2-3). No sustituye la medicion del host: para un presupuesto estricto,
usa `--token-budget` como techo conservador y verifica con el tokenizer
del modelo destino. El estimador es determinista y no tiene plug-in: la
cifra es comparable entre ejecuciones, no absoluta.

Los packets de workflow usan una superficie distinta y consciente de ruta:
`packetBudgetByRoute` (`trivial` 2000, `light` 8000, `sdd` 16000) selecciona
el techo consultivo segun `methodology.taskCheck.route`; todo lo que no sea
`light`/`sdd` comparte el techo conservador `trivial`. Si la clave esta
ausente en una politica legacy, se usa `packetBudgetTokens` como fallback;
si esta presente debe ser exacta y valida o la politica falla cerrado. El
warning nombra el campo aplicado y la ruta de presupuesto cuando existe.

## Memoria operativa, metas y metricas

Logs JSONL acotados y append-only bajo `paths.memory`
(`.scopegrain/memory/`):
`lessons` (aprendizajes), `outcomes` (resultado
ok/fail por skills usadas), `progress` (archivo de avance — se escribe
solo al alcanzar CLOSE), `goals` (metas/objetivos generales; tasks enlazan
via `goalIds`, el ultimo registro por `id` gana).

```powershell
node .\bin\scopegrain.mjs memory add --project P --log lessons --input lesson.json
node .\bin\scopegrain.mjs memory list --project P --log outcomes [--tail 20]
node .\bin\scopegrain.mjs goal create --project P --input goal.json
node .\bin\scopegrain.mjs goal list --project P
node .\bin\scopegrain.mjs goal transition --project P <UUID> --to achieved
node .\bin\scopegrain.mjs metrics --project P
```

`metrics` agrega el store al leer: conteos por estado/backlog/tipo/
prioridad/disposicion, tasas de verificacion y first-try, duraciones
p50/p95/p99 de cierre y tasas de exito por skill.

## Progresion tipica

1. `create` -> PLAN, revision 0.
2. `transition ... ACT --revision 0` -> ACT, revision 1.
3. `VERIFY --revision 1` -> revision 2.
4. `EVALUATE --revision 2` -> revision 3.
5. `REVIEW --revision 3` -> revision 4.
6. `ACCEPT --revision 4 --evidence e.json` -> revision 5, exige evidencia.
7. `CLOSE --revision 5` -> revision 6, terminal.

Si la revision esperada no coincide con la almacenada: `REVISION_MISMATCH`.
Una transicion prohibida por la politica: `INVALID_TRANSITION`. Un lock
existente (`<id>.json.lock`): `TASK_LOCKED`, nunca recuperado
automaticamente.

## Formato de evidencia (attestations declaradas)

`verification` exige checks no vacios; cada check requiere `command`, `cwd`,
`status:"pass"` (unico aceptado por la politica) y `evidence` no vacio.
`review` admite dos modos, ambos con `verdict:"approve"`:

```json
{
  "verification": {
    "checks": [
      {"command": "npm test", "cwd": ".", "status": "pass", "evidence": "salida.log"}
    ]
  },
  "review": {
    "mode": "fresh", "reviewer": "agente-b",
    "authorContext": "ctx-a", "reviewerContext": "ctx-b",
    "verdict": "approve"
  }
}
```

Alternativa `waived`: `{"mode":"waived","owner":"...","reference":"...",
"reason":"...","verdict":"approve"}`. En modo `fresh`, `authorContext` debe
coincidir con el autor almacenado y `reviewerContext` debe ser no vacio y
distinto. Son declaraciones registradas, no identidad autenticada.

Contrato estricto: `verification.schemaVersion:2` convierte cada check en una
referencia `verifyRun` a evidencia journaled de `verify run`; los ids de
ejecucion no pueden repetirse y comando/cwd/resultado deben coincidir con el
artefacto. `review.schemaVersion:2` anade `authorContextId` y
`reviewerContextId` de sesiones registradas distintas; la sesion autora debe
pertenecer a la tarea. Ambos contratos se validan al adjuntar, aceptar y
cerrar. En la ruta formal (`specId` + `designId`) el gate de ACCEPT/CLOSE y
`methodology check --to ACCEPT` exigen `verification.schemaVersion: 2` con
bindings `verifyRun`; una verificacion legacy (sin schemaVersion o version 1)
se rechaza con `INVALID_EVIDENCE`. Los payloads legacy siguen siendo validos
solo en la ruta light/manual como attestations grandfathered; `doctor` los
marca como warnings y no los migra. El unico backfill seguro de una tarea
formal legacy es ejecutar de nuevo el chequeo aprobado con `verify run` en un
workspace enrolado y presentar evidencia `schemaVersion: 2` con la referencia
devuelta; nunca se sintetiza ni reconstruye un `verifyRun`. Contrato completo
en [verification.md](internal/verification.md).

## Invalidacion

- Volver a `ACT` borra `verification` y `review` almacenados; no se puede
  arrastrar aprobacion de una implementacion anterior.
- Adjuntar una nueva `verification` sin `review` en la misma llamada
  invalida la review previa. Esto tambien aplica al adjunto
  `REVIEW -> REVIEW`: para conservar la review hay que reenviarla o
  adjuntarla en otra auto-transicion posterior.
- Una transicion rechazada por validacion o por la politica deja el
  archivo, el estado y la revision intactos. Esto no promete recuperacion
  ante fallos de hardware o corte de energia a mitad de escritura.

## Alcance y lecturas

`scope` es una lista de rutas relativas normalizadas. La creacion valida
destinos y los gates V2 revalidan su contencion actual; un lector historico
no es una comprobacion continua de permisos o referencias ajenas.
No se aceptan `..` ni prefijos reservados. `list` devuelve
`{tasks, malformed}`; los archivos corruptos o con nombre no-UUID se
reportan, nunca se descartan en silencio.
