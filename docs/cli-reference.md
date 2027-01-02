# Referencia de la superficie CLI

Referencia de los verbos del binario `scopegrain` que el check
`docs-cli-drift` de `doctor` reportaba como
no documentados. La tabla completa de comandos sale de
`scopegrain --help`; este documento cubre ciclo de vida, registros
owned, recuperacion de recursos del catalogo y los alias de catalogo
resueltos en dispatch.

## Derivación: verbo → documento hogar

La tabla siguiente cubre cada verbo de la superficie sin sección
propia en este documento. La grafía de cada verbo deriva de la tabla
canónica `src/cli/surface.mjs` (`COMMAND_SPECS`), la misma fuente que
alimenta `scopegrain --help`; el destino es el documento que lo
documenta y donde el operador encuentra su sintaxis y su contrato. Los
verbos con sección propia conservan esa sección en este documento.

| Verbo | Documento hogar |
|---|---|
| `inspect` | [capability-map](capability-map.md) |
| `workspace show` | [onboarding](onboarding.md) |
| `workspace init` | [onboarding](onboarding.md) |
| `workspace register` | [onboarding](onboarding.md) |
| `journal list` | [journal-recovery](journal-recovery.md) |
| `journal show` | [journal-recovery](journal-recovery.md) |
| `journal recover` | [journal-recovery](journal-recovery.md) |
| `journal compact` | [journal-recovery](journal-recovery.md) |
| `journal legal-hold place` | [journal-recovery](journal-recovery.md) |
| `journal legal-hold list` | [journal-recovery](journal-recovery.md) |
| `journal legal-hold release` | [journal-recovery](journal-recovery.md) |
| `vantadb status` | [vantadb](vantadb.md) |
| `vantadb get` | [vantadb](vantadb.md) |
| `vantadb search` | [vantadb](vantadb.md) |
| `vantadb list` | [vantadb](vantadb.md) |
| `vantadb reinforce` | [vantadb](vantadb.md) |
| `vantadb recall` | [vantadb](vantadb.md) |
| `vantadb context` | [vantadb](vantadb.md) |
| `vantadb distill` | [vantadb](vantadb.md) |
| `vantadb sync-memory` | [vantadb](vantadb.md) |
| `capture create` | [captures](internal/captures.md) (sección mínima abajo) |
| `capture show` | [captures](internal/captures.md) (sección mínima abajo) |
| `note create` | (sección mínima abajo) |
| `note show` | (sección mínima abajo) |
| `note list` | (sección mínima abajo) |
| `note links` | (sección mínima abajo) |
| `note search` | (sección mínima abajo) |
| `task create` | [task-workflow](task-workflow.md) |
| `task authorize` | [task-workflow](task-workflow.md) |
| `task reassess` | [task-workflow](task-workflow.md) |
| `task link-suggest` | [task-workflow](task-workflow.md) |
| `task link` | [task-workflow](task-workflow.md) |
| `task unlink` | [task-workflow](task-workflow.md) |
| `task disposition` | [task-workflow](task-workflow.md) |
| `task note` | [task-workflow](task-workflow.md) |
| `task step` | [task-workflow](task-workflow.md) |
| `task transition` | [task-workflow](task-workflow.md) · recorrido diario y formato de `--evidence`: [daily-task-flow](daily-task-flow.md) |
| `specification create` | [record-ownership](internal/record-ownership.md) |
| `specification show` | [record-ownership](internal/record-ownership.md) |
| `design create` | [record-ownership](internal/record-ownership.md) |
| `design show` | [record-ownership](internal/record-ownership.md) |
| `outcome create` | [record-ownership](internal/record-ownership.md) |
| `outcome show` | [record-ownership](internal/record-ownership.md) |
| `methodology check` | [methodology](internal/methodology.md) |
| `catalog list` | [workflows](internal/workflows.md) |
| `catalog select` | [workflows](internal/workflows.md) |
| `catalog check` | [workflows](internal/workflows.md) |
| `catalog legacy` | [workflows](internal/workflows.md) |
| `catalog legacy-show` | [workflows](internal/workflows.md) |
| `skills index` | [skills-manifest](skills-manifest.md) |
| `skills status` | [skills-manifest](skills-manifest.md) |
| `skills list` | [skills-manifest](skills-manifest.md) |
| `skills show` | [skills-manifest](skills-manifest.md) |
| `skills search` | [skills-manifest](skills-manifest.md) |
| `dist extension-deactivate` | [distribution](internal/distribution.md) |
| `plan list` | [workflows](internal/workflows.md) |
| `plan show` | [workflows](internal/workflows.md) |
| `artifact add` | [workflows](internal/workflows.md) (sección mínima abajo) |
| `artifact list` | [workflows](internal/workflows.md) (sección mínima abajo) |
| `artifact show` | [workflows](internal/workflows.md) (sección mínima abajo) |
| `host manifest` | [native-hosts](native-hosts.md) (sección mínima abajo) |
| `capture proposals` | [captures](internal/captures.md) |
| `capture review` | [captures](internal/captures.md) (sección mínima abajo) |

### capture create / capture show / capture review — sección mínima

Sintaxis (desde `COMMAND_SPECS` en `src/cli/surface.mjs`):

- `capture create --project PATH [--config REL] --input FILE [--apply]`
- `capture show UUID --project PATH [--config REL]`
- `capture review --project PATH --input FILE [--apply]`

Contrato completo y ejemplos en [captures](internal/captures.md).

### note create / note show / note list / note links / note search — sección mínima

Sintaxis (desde `COMMAND_SPECS` en `src/cli/surface.mjs`):

- `note create --project PATH [--config REL] --input FILE [--apply]`
- `note show UUID --project PATH [--config REL]`
- `note list --project PATH [--config REL]`
- `note links UUID --project PATH [--config REL]`
- `note search TEXT --project PATH [--config REL]`

Una nota es un record owned hermano de capture: el input cerrado
`{title, body, areaIds, tags?, links?}` se crea en una operación de
journal de dos eventos (nota + sidecar de ownership) bajo
`<paths.memory>/notes/<id>.json`, igual que capture bajo `captures/`.
`create` previsualiza por defecto (`mode:"dry-run"`, sin escribir) y
solo `--apply` confirma. Los `links` (`{kind, id}` con kind
`see|supersedes|duplicateOf|blocks`) deben nombrar notas probadas
existentes; un destino colgante falla cerrado. El texto libre
(título, cuerpo, tags) pasa el escaneo de secretos de ingestión
compartido (tarea 446) antes de persistir: un acierto devuelve
`SECRET_INGEST_BLOCKED` con solo la etiqueta del patrón. `list`
devuelve las notas probadas más recientes primero y los ficheros no
probados como `malformed` (nunca adoptados); `search` es substring
local insensible a mayúsculas sobre título/cuerpo/tags — la búsqueda
semántica queda en `vantadb sync`. `links` resuelve los enlaces
salientes y las referencias entrantes de una nota probada. La
superficie MCP equivalente es `note_create`/`note_get`/`note_list`/
`note_search`/`note_links` con la misma disciplina preview/`apply:true`.

### artifact add / artifact list / artifact show — sección mínima

Sintaxis (desde `COMMAND_SPECS` en `src/cli/surface.mjs`):

- `artifact add KIND --input FILE [--apply]`
- `artifact list KIND`
- `artifact show KIND UUID`

Contrato completo y ejemplos en [workflows](internal/workflows.md).

### host manifest — sección mínima

Sintaxis (desde `COMMAND_SPECS` en `src/cli/surface.mjs`):

- `host manifest --project PATH --host NAME [--surface X]`

Contrato completo y ejemplos en [native-hosts](native-hosts.md).

## Estabilidad de la superficie

- **Estable:** todo verbo documentado en este documento (y en la tabla de
  `scopegrain --help`) mantiene su forma de invocacion, su clave JSON de
  salida y su contrato de exit code mientras la version mayor no cambie.
  Cambiar cualquiera de los tres es un cambio incompatible (nota en
  `CHANGELOG.md` + bump de version).
- **Experimental:** los verbos ausentes de este documento, y cualquier
  campo marcado como tal en su seccion, no tienen garantia de estabilidad
  entre versiones menores.
- La politica publica completa de compatibilidad y deprecacion —la
  superficie estable mas alla de estos verbos (tools MCP, lectura de
  registros y `id` de catalogo `core`/`advanced`) y como se retira lo
  obsoleto— vive en el
  [contrato del producto](internal/product-contract.md#politica-publica-de-compatibilidad-y-deprecacion);
  en caso de conflicto sobre promesas de compatibilidad, esa seccion
  prevalece sobre esta. El resumen operativo de congelacion pre-1.0,
  ventana de deprecacion y criterios de salida a 1.0 vive en la
  [politica de deprecacion](deprecation-policy.md) (ADR 0014).
- Los numeros de conteo (verbos, tools MCP, entradas de catalogo) son
  informativos: la fuente autoritativa es `scopegrain --help` y el
  registro vivo, no cifras fijas en prosa.

Convenciones comunes (fuente: dispatcher `src/cli.mjs` y tabla canonica `src/cli/surface.mjs`):

- Toda salida es JSON en stdout; los errores son JSON en stderr. El
  codigo de salida es 2 para `INVALID_ARGS` (errores de uso: flag
  desconocida, posicional de mas, valor mal formado), 1 para cualquier
  otro fallo y 0 en exito. Verbos con contrato propio reservan codigos
  semanticos en el camino feliz (`task gate`: 2 deny, 3 require-gate;
  `verify run --fail-on-error` propaga el codigo del hijo) — un 2 por
  error de uso sigue siendo fail-closed para esos consumidores.
- Los verbos que mutan muestran una vista previa de solo lectura
  (`mode: 'dry-run'`) salvo que se pase `--apply`; `--apply` es
  create-only y nunca sobrescribe, fusiona ni reinicializa.
  Excepcion normada: los verbos de registro local de `dist`
  (`extension-register`, `extension-activate`, `extension-deactivate`,
  `bundle-mount`, `bundle-unmount`, `preset-register`) mutan el
  registro al momento — son append/flip acotados y no destructivos
  (los duplicados chocan con `CONFLICT`), no mutaciones del arbol.
- Preview por defecto en los verbos de efecto acotado: `helper install`,
  `report save`, `task activate`, `task deactivate`, `task doc`,
  `journal checkpoint` y `savepoint save` no escriben nada sin `--apply`; sin el flag
  devuelven `mode: 'dry-run'`, `applied: false` y un `plan` con el efecto
  exacto (ruta, puntero, cambio de contenido o numero de operaciones
  pendientes). `journal checkpoint` se detalla en
  [journal-recovery](journal-recovery.md); el resto, en sus secciones.
- `--yes` y `--force` no existen: la confirmacion siempre es explicita.
- `--project PATH` se autodetecta: sin el flag se asciende desde el
  cwd hasta el primer `.scopegrain/config.json` (tope de 10 niveles o
  la raiz del sistema de archivos). El flag explicito siempre gana, y
  sin marcador alguno el error es el `INVALID_ARGS` historico.
  `init` es la excepcion: nombra el directorio a inicializar, nunca se
  infiere, y exige el flag. `--config REL` selecciona una config
  alternativa. Un `--project` vacio (`--project=`) es `INVALID_ARGS`
  antes de resolver contexto o catalogo: un path vacio nunca se
  interpreta como el cwd, y `--help` no lo enmascara. Un verbo mutante
  (preview/`--apply`, los verbos de registro local de `dist` sin puerta
  `--apply`, `dist run`/`pack`/`selftest`, `verify run`, y los gated
  `investigate --save` / `task converge --record` / `view
  --allow-write`/`--allow-config-write`/`--allow-data-write`/`--allow-global-config-write`) invocado sin
  `--project` explicito muestra el root
  ligado por ancestro en su JSON de salida — preview y aplicada — con
  las claves aditivas de primer nivel `projectRoot` (ruta real
  resuelta) y `projectRootSource: "ancestor"`, que marca la procedencia
  implicita frente al flag explicito. Con `--project` explicito no se
  anade ninguna de las dos claves, y los verbos de solo lectura
  conservan su forma exacta.
- Sintaxis GNU de flags: `--flag=valor` equivale a `--flag valor`
  (un flag booleano con `=valor` es `INVALID_ARGS`), y `--` cierra el
  parseo de flags — lo que sigue cuenta como posicional.
- Un token con un solo guion es siempre flag, nunca posicional: una
  flag corta desconocida (`-x`) es `INVALID_ARGS` en vez de degradar a
  posicional (antes `task show -x` resolvia `-x` como ID). Solo `-h`,
  `-v` y `-V` estan declaradas; `--` sigue siendo la via de escape para
  posicionales que empiezan por guion.
- Una familia de comandos sin subcomando no adivina: `scopegrain <familia>`
  es `INVALID_ARGS` y el mensaje enumera los subcomandos validos de esa
  familia (`<familia> requires a subcommand; valid: …`); con un
  subcomando desconocido el mensaje es
  `unknown subcommand '…' for <familia>; valid: …`. Ambas listas se
  derivan de la tabla canonica, no de una copia a mano.
- Una flag desconocida no siempre falla al instante: el error se difiere
  para que un `--help` explicito gane (`cmd --help --typo` imprime la
  ayuda del verbo). Lo estructuralmente roto — valor ausente o vacio,
  `--yes`/`--force` — si falla de inmediato: la ayuda nunca enmascara
  una linea de comandos mal formada.
- `<verbo|familia> --help` (o `-h`) imprime ayuda breve acotada por
  defecto; `--full` muestra el payload enriquecido y `--brief` es el
  default explicito (ver "Ayuda CLI: modo breve por defecto y `--full`").
  Un comando desconocido con `--help` cae a la tabla global.
- Un documento de entrada del operador que resuelve fuera del proyecto
  resuelto — `--input`, `--baseline`, `--answers`, `--evidence` o
  `--assessment` en un verbo ligado a proyecto, o el `FILE` posicional de
  `journal verify-anchor` cuando se liga proyecto (`--project`, o solo
  `--config` con root detectado) — emite un aviso
  `INPUT_OUTSIDE_PROJECT` en stderr **antes del dispatch** (también cuando
  el dispatch luego falla): defensa en profundidad declarativa, nunca un
  bloqueo; los inputs en TEMP del tooling propio siguen funcionando. Las
  excepciones de operador (sin proyecto ligado, lecturas contenidas
  project-relative y rutas toolchain) son la lista única de
  `docs/security.md`.
- Los enteros de flags (`--limit`, `--tail`, `--timeout`, `--top-k`,
  `--cursor`, `--revision`, `--index`, `--since-sequence`,
  `--token-limit`, `--port`, `--structure-debounce`) exigen decimal
  no negativo; cualquier otra entrada es `INVALID_ARGS`, nunca `NaN`.
- `context` y `workflow` aceptan `--fields CSV` (proyeccion de claves
  de primer nivel del packet resultante) y `--compact` (JSON en una
  sola linea); cualquier otro verbo los rechaza con `INVALID_ARGS`.
- Los prompts interactivos (`init` sin `--answers`/`--defaults`) van a
  stderr: stdout nunca lleva otra cosa que el JSON de resultado.

### Entrada JSON, envelope uniforme y errores estructurados

- Todo verbo con `--input` acepta tres fuentes equivalentes: `--input FILE`, `--input -` (stdin acotado al limite de documento) y `--data JSON` (documento inline; mutuamente excluyente con `--input`). `--print-template` imprime la plantilla o guia de schema del verbo sin leer input ni escribir; en `task create` genera una plantilla con el bloque `methodology` cuando el modo configurado no es `manual`.
- `MALFORMED_JSON` informa `line`, `column` y `position` estructurados (ademas del mensaje); `REVISION_MISMATCH` informa `expectedRevision` y `actualRevision`. `task show` y `scopegrain context` exponen `nextSteps` (estado, revision, acciones permitidas, estados siguientes y evidencia que falta para ACCEPT), derivado del mismo predicado que `task check-action`.
- Las mutaciones de tarea (`meta`, `note`, `step`, `link`/`unlink`, `disposition`, `authorize`, `reassess`, `repair`, `transition`) devuelven el mismo envelope en preview y apply: `{mode:'dry-run'|'applied',applied:boolean,task}` (CLI y MCP); CLOSE añade `document` y `activeTask:null`.
- `task list` es acotado por defecto: sin terminal interactiva (stdout no-TTY) devuelve filas resumen `{id,title,state,priority,updatedAt}`; en TTY sin `--summary` o cuando `--fields` incluye `tasks` devuelve registros completos, y `--summary` fuerza filas resumen en ambos casos. El detalle de una tarea se consulta con `task show`. `--limit`/`--cursor` paginan de forma estable y siempre declaran `total`/`returned`/`nextCursor`.
- El fallback CLI `scopegrain context` incluye `mcpParity` (perfil efectivo resuelto desde `SCOPEGRAIN_MCP_TOOLS` o `full`), igual que la tool MCP `scopegrain_context`, y `hostGates.opencode` (`configured`, `installed`, `status`, `files`, `missing`, `installCommand`) con el estado de solo lectura del gate opcional de OpenCode que doctor reporta en el check `opencode-gate`.
- El alias de catalogo para `report-status` es `workflow-status`; el antiguo `status` se renombro para no colisionar con el nombre MCP `scopegrain_status` (doctor). El catalogo advierte/testea colisiones de alias contra verbos CLI y tools `scopegrain_*`.
- `verify run --evidence FILE` es una excepcion explicita a la disciplina preview/apply: tras una corrida aprobada y journaled escribe (o amplia, incluido `mkdir`) el archivo de evidencia v2 derivado sin exigir `--apply`; el resto de mutaciones mantiene el dry-run por defecto.

Familias de codigos de error (lista orientativa — el envelope siempre
es `{error:{code,message,retryable}}`; la tabla canonica de comandos y
sus usos sale de `scopegrain --help`):

| Familia | Significado |
|---|---|
| `INVALID_*`, `MALFORMED`, `UNKNOWN_KEY` | Entrada, flag o documento rechazado por forma |
| `NOT_FOUND`, `*_NOT_FOUND`, `INPUT_NOT_FOUND` | Recurso, registro o fichero inexistente |
| `CONFLICT`, `*_CONFLICT`, `INIT_CONFLICT`, `CAS_MISMATCH`, `REVISION_MISMATCH`, `STATE_CONFLICT` | Colision de estado/version; de los codigos vivos solo `REVISION_MISMATCH` y `WRITE_FAILED` son `retryable: true` (`CAS_MISMATCH`/`STATE_CONFLICT`/`JOURNAL_BUSY` estan declarados aunque no emitidos) |
| `READ_FAILED`, `WRITE_FAILED`, `INVALID_PATH`, `DOCUMENT_TOO_LARGE`, `INPUT_TOO_LARGE` | Problemas de acceso o tamano en disco |
| `GOAL_LOG_TRUNCATED` | La ventana legible de `goals.jsonl` no cubre el log: las operaciones que resuelven ids de meta (`goal create` con `parentGoalId`, `goal transition`, `goal update`) fallan cerrado en lugar de responder `INVALID_ID` |
| `WORKSPACE_*`, `JOURNAL_*` | Enrolamiento y kernel del journal |
| `SESSION_*` | Sesiones acotadas (presupuesto, revision, esquema) |
| `APPROVAL_*` | Registro de aprobaciones (CAS, estado, esquema) |
| `CATALOG_*`, `BUNDLE_*`, `HASH_MISMATCH`, `REMOTE_CATALOG_UNSUPPORTED` | Catalogo, bundles y capa montada de `dist` |
| `VERIFY_*` | Comandos de verificacion (aprobacion, cwd, ejecutable, timeout) |
| `VANTADB_*`, `BRAIN_*` | Backend VantaDB y canal brain |
| `METHODOLOGY_REQUIRED`, `INTERACTIVE_REQUIRED`, `HOST_*` | Puertas de metodologia, interaccion y host |
| `INTERNAL` | Cualquier fallo no clasificado — reportable como defecto |

Un `INTERNAL` no filtra rutas ni detalle de implementacion en el
`message`: el texto crudo de la excepcion solo se anexa cuando el
operador lo pide con `SCOPEGRAIN_DEBUG=1` en el entorno. Sin ese opt-in
el envelope es estable y publico; con el, sirve para diagnosticar. El
flag no es una opcion del parser: es una variable de entorno y no cambia
el codigo de salida.

Un fallo al cargar un modulo o comando del CLI (por ejemplo un
`SyntaxError` transitorio en una dependencia durante una edicion
concurrente) se reporta con `code: "INTERNAL"` y un mensaje seguro y
accionable: `module load failed: <modulo relativo> (<tipo>: <detalle
corto>); the Scopegrain CLI could not load this module - fix the
installation, then run scopegrain doctor or restart the host`. No
incluye rutas absolutas ni stack. El bridge generado del gate propaga
ese detalle como `gate exited 1: ...` y sigue fallando cerrado
(deny/block), distinguible de una denegacion normal.

## Ayuda CLI: modo breve por defecto y `--full`

`scopegrain <verbo> --help` y `scopegrain <familia> --help` responden en
modo **breve** por defecto; `--brief` es el default explicito y `--full`
muestra el ayuda enriquecido. `--brief` y `--full` son mutuamente
excluyentes (`INVALID_ARGS`). El presupuesto de tokens se estima con el
heuristico determinista compartido (`utf8-bytes/4` sobre el JSON
indentado) y cada payload declara su `budget` (`mode`,
`maxEstimatedTokens`, `estimator`):

| Payload | Presupuesto maximo (tokens estimados) | Contenido |
|---|---|---|
| `scopegrain <verbo> --help` (breve) | 300 | `command`, `mode`, `usage`, `description`, `flags`, `required`, `advanced`, `budget`, `hint` |
| `scopegrain <verbo> --help --full` | 1500 | Todo lo anterior mas `requiredFlags`, `flagDetails`, `inputSchema`, `example`, `exitCodes`, `output` y `notes` |
| `scopegrain <familia> --help` (breve) | 300 | `family`, `mode`, `usage`, `description`, `count`, `subcommandNames`, `budget`, `hint` |
| `scopegrain <familia> --help --full` | 4000 | Todo lo anterior mas `subcommands`/`commands` con las entradas enriquecidas de la familia |
| `scopegrain --help` (breve global) | 800 | `mode`, `usage`, `commandCount`, `familyCount`, `families`, `budget`, `hint` |
| `scopegrain --help --full` (global) | 20000 | Tabla completa de verbos, `notes`, `dailyFavorites`, `intentions`, `advancedCommands` |

La ayuda global `scopegrain --help` sigue el mismo contrato breve por
defecto; `--full` devuelve la tabla completa y las secciones de guia. Los
tests fijan tamano y que la documentacion ES/EN declare los mismos
limites.

## Ciclo de vida

Detalle interno de cada `prepare`/`apply`: `docs/lifecycle.md`
(`src/core/lifecycle.mjs`).

### adopt

`adopt --project PATH [--config REL] [--apply]`

Detecta un proyecto ya inicializado y reporta lo que adoptarlo
vincularia: config resuelta, enrolamiento de workspace existente,
estado del journal e `issues`; el reporte termina en
`status: 'adoptable' | 'attention'`. Con `--apply` ejecuta **solo** el
enrolamiento de workspace cuando el reporte es `adoptable`, falta el
workspace y la config resolvio; nunca reinicializa ni sobrescribe.

### backup

`backup --project PATH --to REL [--config REL] [--apply]`

Exporta la config, el `discovery.json` adyacente y cada archivo regular
bajo las rutas declaradas en `config.paths` hacia
`<dest>/manifest.json` + `<dest>/files/<rel>`. `--to` debe ser una ruta
dentro del proyecto que no solape ninguna fuente. En `--apply` cada
fuente se relee y se re-hashea; lo que cambio desde la vista previa se
omite (`skipped`) en vez de exportarse con hash obsoleto.

### restore

`restore --project PATH --from REL [--apply]`

Restaura un bundle creado por `backup`: valida `manifest.json`,
verifica el sha256 de cada payload y clasifica cada entrada como
`create`/`skip`/`conflict`. `--apply` crea solo los destinos ausentes;
los identicos se omiten y los divergentes se reportan como conflicto,
nunca se fusionan. No requiere `--config`: opera sobre la raiz del
proyecto.

### uninstall

`uninstall --project PATH [--config REL] [--apply]`

Enumera y borra **solo** archivos demostrablemente del harness: la
config, los generados byte-identicos (o fijados por el snapshot del
catalogo) y los archivos bajo `paths.state`. En `--apply` cada
candidato se re-verifica por hash antes de borrarse; lo divergente o
cambiado queda en `leftBehind`, nunca se elimina. Los directorios del
harness que quedan vacios se eliminan de abajo hacia arriba; la raiz
del proyecto nunca se toca.

## Journal: anclas externas y telemetria piloto

Los checkpoints firmados y `journal verify` se documentan en
[journal-recovery](journal-recovery.md). Los dos pares siguientes son
artefactos externos create-only derivados del journal: la vista previa es el
comportamiento por defecto y ninguno escribe sin `--apply`.

### journal rotate-key

```text
scopegrain journal rotate-key --project PATH [--config REL] [--apply]
```

Rota la clave de firma Ed25519 del journal sin invalidar la historia: la
generacion nueva queda bajo `integrity/keys/` y el registro de rotacion —
firmado por la clave anterior — se publica en `integrity/rotations/`. Los
checkpoints anteriores verifican con su clave original mediante el linaje
autenticado; la rotacion se rechaza si la clave activa no continua la cadena
del ultimo checkpoint. Vista previa por defecto; escribe solo con `--apply`.

### journal export-anchor / journal verify-anchor

```text
scopegrain journal export-anchor --project PATH [--config REL] [--apply]
scopegrain journal verify-anchor FILE [--project PATH] [--config REL] [--fail-on-error]
```

`journal export-anchor` toma el ultimo checkpoint firmado valido y construye
un artefacto JSON autocontenido con el checkpoint, su firma Ed25519, la clave
publica que lo verifica y las instrucciones cerradas de canonicalizacion.
`--apply` crea `<paths.state>/integrity/anchor-<checkpointSeq>-<timestamp>.json`
sin sobrescribir un archivo divergente. La copia debe moverse a un medio
independiente para tener valor probatorio externo.

`journal verify-anchor` valida `FILE` offline: forma cerrada,
`checkpointDigest`, huella `keyId` de la clave y firma sobre
`canonicalJSON(checkpoint)`. No requiere proyecto; si se pasa `--project`
añade el cruce de prefijo contra el journal local ligado
(`external-anchor`: el checkpoint local en el seq del ancla debe conservar
digest/chainHead/headSequence/keyId anclados; avanzar legitimo tras el
ancla no rompe el cruce). `--fail-on-error`
convierte un artefacto invalido en exit 1. Contrato completo y limite de
confianza en [verification](internal/verification.md#ancla-externa-del-journal).

### journal export-telemetry / journal verify-telemetry

```text
scopegrain journal export-telemetry --project PATH [--config REL] [--apply]
scopegrain journal verify-telemetry FILE [--fail-on-error]
```

`journal export-telemetry` agrega el estado piloto en un artefacto minimizado
y seudonimizado: estados, conteos, secuencias, buckets horarios y agregados del
journal; nunca titulos, rutas, snapshots, prompts, texto libre ni UUID crudos.
El dry-run imprime el artefacto completo para revision. `--apply` crea
`pilot-export/telemetry-<ventana>-<digest>.json` en la raiz del proyecto
(fuera de `.scopegrain/`); reexportar el mismo estado es no-op y un destino
divergente produce `CONFLICT`.

`journal verify-telemetry` valida el artefacto offline contra su esquema
incrustado y recomputa `contentDigest`; detecta edicion o corrupcion, pero no
autentica al participante ni la honestidad del estado de origen. La allowlist y
el procedimiento de envio estan en
[pilots/telemetry-export](internal/pilots/telemetry-export.md).

## Migraciones gobernadas de vinculacion formal

Los artefactos `migration` reparan un caso excepcional: una task legacy V3
en `PLAN`, todavia pristine y sin referencias formales, puede recibir su
primer par `specId`/`designId`/`scenarioRefs` bajo aprobacion ligada a
contenido. No son un mecanismo generico de rebinding: cualquier referencia
formal previa, evidencia de verificacion/review, transicion, disposicion
terminal o membresia en un plan invalida la migracion.

### migration create

```text
scopegrain migration create --project PATH [--config REL] --input FILE [--apply]
```

`--input` es un documento JSON cerrado:

```json
{
  "taskId": "UUID",
  "expectedTaskRevision": 0,
  "specId": "UUID",
  "designId": "UUID",
  "scenarioRefs": [
    { "requirementId": "R1", "scenarioId": "S1" }
  ],
  "areaIds": ["UUID-del-area"],
  "reason": "motivo humano de la reparacion",
  "references": ["ruta/opcional"]
}
```

Obligatorios: `taskId`, `expectedTaskRevision`, `specId`, `designId`,
`scenarioRefs`, `areaIds` y `reason`. `scenarioRefs` debe ser explicito,
no vacio y existir en la spec; se normaliza a la grafia canonica de la
spec. `areaIds` debe estar autorizado por el workspace enrolado.
`methodology` es el reemplazo completo opcional de la evaluacion; si se
omite, el artefacto usa `change: "preserve"`. Un reemplazo debe conservar
exactamente `request`, `intent` y `authorization`, resolver lo necesario
para clasificar como `sdd` y no puede usar rutas `blocked`, `light` o
`read-only`. `references` es metadata opcional del artefacto.

`create` deriva el snapshot de la task actual y los digests de spec/design;
nunca los acepta desde el input. Antes de escribir valida el contrato typed
completo, la revision CAS esperada, el estado pristine, la ausencia de
sidecar owned-task, la cobertura del scope de la task por el scope de la
spec, la ausencia de open questions y las aprobaciones `approved` actuales
de spec y design. La historia puede contener bookkeeping sin transicion
(`created`, `meta-update`, `authorized`, `reassessed`) — necesario para
reparar assessments/authorization legacy — pero cualquier evento de
transicion o desconocido invalida la migracion. La aprobacion del propio
artefacto migration no puede exigirse en `create` porque todavia no existe;
es obligatoria en `apply`.

Sin `--apply` devuelve `mode: "dry-run"`, `applied: false`, el artefacto
validado y `files` create-only; no crea lock ni archivo. Con `--apply`
crea `<paths.plans>/migrations/<uuid>.json` sin sobrescribir. Repetir la
misma creacion mientras el estado siga siendo valido reutiliza un artefacto
semantica y deterministicamente identico (`reused: true`, `created: 0`,
`noop`) en lugar de acumular duplicados; un artefacto divergente nunca se
repara ni se fusiona. La validacion se repite bajo lock de creacion antes
de la escritura.

### migration list / migration show

```text
scopegrain migration list --project PATH [--config REL]
scopegrain migration show --project PATH UUID [--config REL]
```

Lectura acotada. `list` devuelve `migrations` y `malformed`; `show`
devuelve el artefacto completo mas el mismo informe de aplicabilidad. El
contrato almacenado se separa del estado actual: `application.status` es
`pending` cuando la migracion es aplicable, `applied` cuando la lineage
journalizada ya prueba la aplicacion, o `blocked` con `issues` cuando el
artefacto sigue siendo valido pero el estado actual ya no permite
aplicarlo.

### migration apply

```text
scopegrain migration apply --project PATH UUID --revision N [--apply]
```

`--revision N` es la revision CAS exacta observada en el artefacto
(`data.task.observedRevision`); no hay overrides semanticos. Sin `--apply`
devuelve el plan byte-exacto del unico evento journaled (`operation:
"update"`, `sourceKind: "task-migration"`, hashes, revisiones y bytes del
postimage) sin adquirir locks ni escribir. Con `--apply` exige una
aprobacion individual `approved` del propio artefacto migration, revalida
spec/design/scenarios/scope/estado pristine dentro del camino journaled y
actualiza la task por CAS. Reintentar una migracion ya comprometida con la
misma lineage devuelve `alreadyApplied: true`/`status: "unchanged"` sin
incrementar revision; una divergencia de lineage, digest, aprobacion o
revision falla cerrado.

Flujo operativo minimo:

```text
scopegrain migration create --project . --input migration.json
scopegrain migration create --project . --input migration.json --apply
scopegrain approval target --project . --input target.json
scopegrain approval create --project . --input approval.json --apply
scopegrain approval answer --project . --input answer.json --apply
scopegrain migration apply --project . MIGRATION_UUID --revision 0
scopegrain migration apply --project . MIGRATION_UUID --revision 0 --apply
```

Errores especificos frecuentes: `MIGRATION_TASK_NOT_PRISTINE`,
`MIGRATION_BINDING_DRIFT`, `MIGRATION_APPROVAL_REQUIRED`,
`MIGRATION_SCOPE_OUTSIDE_SPEC`, `MIGRATION_PLAN_MEMBERSHIP`,
`MIGRATION_DATA_MALFORMED`, `INVALID_SCENARIO_REFS` y
`REVISION_MISMATCH`.

## Registros owned

### approval show

`approval show --project PATH DIGEST`

Devuelve el registro de aprobacion almacenado cuyo id es el digest
sha256 `DIGEST`. Solo lectura: valida esquema, rechaza enlaces
simbolicos y exige que el id del contenido coincida con el nombre del
archivo.

### approval answer

`approval answer --project PATH --input FILE [--apply]`

Responde una aprobacion existente. El input JSON es un objeto cerrado
`{id, answer, expectedRevision, expectedTargetDigest, actor, comment?}`
con `answer` en `approve|reject|decline|custom|revoke`. El dry-run
devuelve el registro prospectivo (`previousRevision`, `next`); `--apply`
revalida el CAS (revision y digest del target) bajo lock antes de
reescribir el archivo. `revoke` solo es valido desde `approved`, y las
respuestas sobre un registro no `pending` (o `custom`) exigen
`comment` no vacio.

Modo lote: si el input lleva `match` o `ids` (excluyentes), resuelve un
conjunto acotado de aprobaciones `pending` — `{match:{kind?,
artifactKind?, status:'pending'}|ids:[sha256...], answer, actor,
comment?}` con `answer` en `approve|reject|decline|custom` (`revoke`
sigue siendo individual). El lote solo responde lo que cubre
`policy/auto-approve.json`: una enum cerrada
`{schemaVersion:1, rules:[{id, target:{kind,artifactKind?}}]}` que
pre-autoriza targets por kind; un archivo ausente o `rules:[]` no cubre
nada (fail-closed). Cada item sale como `answer|answered`, `skipped`
(con `reason`: `not-covered-by-policy`, `not-pending:*`, `not-found`) o
`error`; el registro respondido guarda la regla origen en el comentario
de historia (`rule:<id>`) y cada item pasa por el mismo CAS bajo lock
que la respuesta individual. Maximo `200` por lote.

### session show

`session show UUID` (con `--project PATH` y `--config REL` opcionales)

Devuelve el registro de sesion acotada almacenado con id `UUID`. Solo
lectura: valida el esquema del archivo y que el id interno coincida.

### session create / session record

`session create --task UUID --limit N [--token-limit N] [--apply]`
`session record UUID --revision N --input FILE [--apply]`

`create` abre una sesion acotada (`schemaVersion` 2; los documentos v1
almacenados siguen siendo legibles y se promueven al registrar). La flag
opcional `--token-limit N` declara un presupuesto de tokens
auto-reportados (entero >= 1; `null` cuando se omite). `record` anexa un
evento `{action, evidence, context?, tokens?}` donde `tokens` es un
objeto cerrado `{prompt, completion, total}` de enteros >= 0 con
`total === prompt + completion`. Los tokens son declarados por el
llamador, nunca observados: `tokenUsage.measures` vale
`self-reported-unverified`. El evento que alcanza el presupuesto se
acepta (el consumo declarado ya ocurrio); un evento que empujaria la
suma por encima y todo registro posterior a un presupuesto ya alcanzado
fallan con `SESSION_TOKEN_BUDGET_EXHAUSTED`, de modo que un documento
almacenado nunca supera su propio `tokenLimit`. `resume` y el dry-run
de `record` exponen `usage.tokenUsage` / `tokenUsage` con `reported`,
`limit`, `remaining`, `percent` (`null` sin presupuesto) y `measures`.

### savepoint save / savepoint show

`savepoint save --project PATH --input FILE [--apply]`
`savepoint show [--project PATH] [--config REL]`

`save` guarda un snapshot completo de continuidad — `sessionId`,
`activeTask`, `hypotheses`, `pendingDecisions` y `nextStep` — en
`<paths.state>/savepoint.json`. No es patch: la primera escritura crea la
cadena y cada escritura posterior la supersede con revision+1 dentro de una
unica operacion journaled CAS; las imagenes previas quedan en el journal.
Las referencias a sesion/tarea se validan al escribir, no se revalidan al
leer (el savepoint puede sobrevivir a su sesion). `show` y el packet
`context` solo adoptan el tip cuando la operacion committed declarada prueba
bytes identicos; tampering o prueba ausente degrada con error estructurado,
nunca reescritura silenciosa. Sin `--apply`, `save` devuelve el modo
`create|supersede` y el documento prospectivo.

## Seleccion declarativa del catalogo

### catalog select

`catalog select [--project PATH] [--config REL] [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME...]]`

Resuelve un preset ECC-compatible (`--profile`, por defecto `core`) y los
componentes opcionales de `--with` (lista separada por comas; `family:*`
expande la familia entera) sobre el catalogo vigente: el snapshot del
workspace con `--project`, la instalacion sin el. Es solo lectura y
devuelve `profile`, `capabilities`, `tiers`, `counts` (`total` y desglose
por `kind`/`tier`), `bytes` de contexto y `entries` (`kind`, `id`,
`tier`). La resolucion es cerrada por dependencias y acotada a este
catalogo: un preset desconocido o un componente no declarado falla
cerrado con `INVALID_ARGS`, nunca cae a un subconjunto silencioso. Las
referencias del mapa declarado en los perfiles se validan contra el
catalogo firmado del snapshot antes de fusionar las capas montadas y
locales: esas capas amplian el catalogo, nunca el namespace de seleccion.

Ejemplo: `node bin/scopegrain.mjs catalog select --project P --profile minimal --with capability:database`

Las familias declaradas de `--with` son `domain:*` (`domain:web`,
`domain:database`), `lang:*` (`lang:rust`, `lang:python`) y `capability:*`
(`capability:database`); cada familia expande solo sus perfiles declarados.
Con `--profile minimal`, la selección proyecta exactamente el subconjunto que
declara el perfil `core` (su clausura de dependencias), nunca el catálogo
completo. El índice proyectado y los bytes de cuerpo crecen minimal < core
< full, con `full` acotado por este catálogo gobernado.

`init --project PATH [--profile PRESET] [--with FAMILY:NAME[,FAMILY:NAME...]]`
acepta las mismas banderas en cualquier modo (interactivo, `--answers`,
`--defaults`, `--guided`) y persiste el preset como `catalog.selection`
(`{profile, with[]}`) en la configuración del proyecto; un fichero de
answers también puede declararlo. El montaje inicial proyecta solo esa
selección (`catalogFiles({selection})`), y `doctor`/`update` regeneran el
plan con la MISMA selección persistida, así que un proyecto minimal no
reporta una actualización perpetua. Sin preset declarado el comportamiento
no cambia: se monta el catálogo completo gobernado y las configuraciones
antiguas siguen siendo válidas. `--with` sin `--profile` resuelve el preset
`core`. Un preset desconocido falla cerrado; `catalog check` sigue
validando el manifiesto completo.

### init --guided --personal

`init --project PATH --guided --personal [--apply]`

Añade al asistente guiado las ocho preguntas de decisiones personales del
onboarding (roster y permisos por rol, pines de modelo, plugins/estilo,
sandbox, scoring de skills, memoria y rotacion, checkpoints de pipeline y
telemetria). Cada pregunta lista 2-4 opciones explicadas y propone un
default recomendado derivado de la politica del repositorio; una respuesta
vacia conserva el default y una opcion invalida se vuelve a preguntar. Exige
`--scope project` (el registro forma parte del andamio).

Las respuestas se guardan como registro JSONL de procedencia en
`<paths.decisions>/onboarding-personal.jsonl` (por defecto
`.scopegrain/decisions/`), con `family`, `choice`, `default`, `provenance`
(`default` o `explicit`), `source` (`guided` o `answers`) y `date` por linea.
Ademas, la personalizacion es efectiva: las seis familias de configuracion
(`rosterPermissions`, `modelPins`, `pluginsStyle`, `sandbox`, `skillScoring`,
`telemetry`) se persisten validadas en `config.personal`; `memoryRotation` y
`pipelineCheckpoints` se persisten en `.scopegrain/policy/personal.json`
(con `limits.memoryRotation`, `limits.budgetDefaults` y `skillOverrides`
opcionales). `paths.memory` y `versioning.memory` siguen siendo preguntas
base de init. Un fichero `--answers` puede declarar el objeto opcional
`personal`; `--defaults` no lo activa. El registro es append-only por
convencion: una re-ejecucion con las mismas decisiones es no-op y una
decision distinta falla con `INIT_CONFLICT` en vez de reescribir la decision
del propietario. Nunca se escribe en el inventario legacy ni en
`.opencode/`.

## Recuperacion de recursos del catalogo

Los cuatro subcomandos leen el snapshot del workspace y nunca descargan
ni usan fallbacks externos: la fuente de bytes es siempre esta
instalacion al SHA fijado por el snapshot (`src/core/resource-recovery.mjs`).

### resource search

`resource search [KIND] --project PATH [--query Q]`

Lista entradas del catalogo del workspace filtradas por `KIND`
(`command|agent|skill|rule|reference|profile|prompt|mcp`) y por una
consulta de subcadena sobre id/descripcion. Solo metadatos: funciona
aunque el cuerpo del recurso falte en disco.

### resource diagnose

`resource diagnose KIND ID --project PATH`

Informe de salud de solo lectura de un recurso instalado:
`missing`, `invalid-form`, `legacy-unpinned`, `unreadable`,
`oversized`, `drift` (con `actualSha256`) o `healthy` comparando el
contenido con el sha256 fijado por el snapshot. Los estados no-healthy
incluyen `hint` (accion recomendada) y `suggestions`: ranking
determinista de hasta 5 recursos probables puntuado sobre metadatos del
catalogo (tokens de id, descripcion, mismo kind, modo, bindings) con
`reasons` declaradas por candidato. Un id desconocido sigue siendo
`CATALOG_UNKNOWN_ID`, ahora con los candidatos cercanos en el mensaje.

### resource restore-plan

`resource restore-plan --project PATH --input FILE`

Dry-run exclusivamente: calcula el plan de restauracion para el input
`{kind, id, expectedCurrentHash}`. Produce `action: 'create'` solo si
el destino esta ausente y la copia de esta instalacion hashea al SHA
fijado; `expectedCurrentHash` actua como CAS sobre un destino
existente y cualquier divergencia es `RESOURCE_RESTORE_CONFLICT`.

### resource restore

`resource restore --project PATH --input FILE [--apply]`

Mismo plan que `restore-plan`; sin `--apply` devuelve `mode: 'dry-run'`
y con `--apply` crea el archivo solo cuando el plan revalidado es
`create` (`action: 'noop'` si el destino ya coincide con el pin).

## Conversion de recursos ECC

### resource ecc-convert

`resource ecc-convert --project PATH --source DIR [--out FILE [--apply]]`

Dry-run de conversion de un snapshot ECC fijado a entradas de recursos
Scopegrain. Lee el arbol ECC como dato no confiable (lecturas acotadas,
symlinks nunca seguidos, payloads ejecutables clasificados y no copiados) y
devuelve el informe clasificado: conteos (ficheros recorridos, ids emitidos,
piezas retenidas por licencia, placeholders, duplicados post-transformacion)
mas las secciones del informe (rutas excluidas/condicionadas 558, traducciones,
divergencias, ids solo-no-canonicos, pares cross-kind) y los errores
fail-closed. El catalogo vivo del workspace aporta las clases de colision de
ids (las respuestas del owner P1-P4 son los defaults). `--out FILE` nombra un
destino relativo al proyecto para el plan completo (entradas, ficheros
renderizados, filas, informe) que consumira el paso de creacion de bundles; no
se escribe nada sin `--apply` y el fichero es create-only. El converter nunca
escribe estado de instalacion ni ejecuta contenido ECC.

## Alias de catalogo

Los alias son verbos de un token resueltos en dispatch contra el
catalogo (entradas `command/*` y `aliases` de
`resources/manifest.json`, replicados en el snapshot del workspace).
Cada alias despacha por la misma via que `workflow COMMAND`: construye
un paquete de solo lectura (comando canonico + recursos resueltos +
perfil) que un host interpreta; el harness nunca ejecuta el contenido.
Flags comunes de todo alias:
`--project PATH [--config REL] [--mode M] [--task UUID] [--host H] [--profile ID] [--interaction direct|guided] [--arguments TEXT] [--script PATH] [--full]`.

`--arguments`/`--script` alimentan la sustitucion de placeholders del
comando (`{ARGUMENTS}`/`{SCRIPT}`): si el cuerpo declara un token y no
se suministra valor, la resolucion falla cerrada
(`UNRESOLVED_PLACEHOLDER`) en vez de recortar en silencio.

La postura por defecto es lazy: el packet no inlinea los cuerpos de los
recursos — cada entrada de `resources`/`contributedResources` lleva
`{kind,id,description,path,sha256}` (sin `content`, sin capas de preset
compuestas — los hits se declaran en `presets.deferred`) y el packet expone
`hydrate` con los canales de hidratacion (`catalog show KIND ID` /
`scopegrain_catalog_get`). El comando y el perfil siguen completos.
`--full` es el opt-in que inlinea los cuerpos para hosts sin acceso al
catalogo; `--lazy` se conserva aceptado por compatibilidad (es el default)
y contradecirlo con `--full` falla cerrado (`INVALID_ARGS`). Un `lazy:false`
explicito en la API programmatica mantiene el contrato legacy de inlinear.

`packet.posture` declara `{current: 'lazy'|'full', recommended: 'lazy'}` —
lazy es la postura recomendada para hosts que pueden hidratar via
`catalog_get`. Cuando el cuerpo renderizado del comando coincide con
`content` (sin placeholders), el packet emite `command.sameAsContent:true`
en vez de una segunda copia; `command.rendered` solo aparece cuando difiere
(consumidores: `command.rendered ?? command.content`).

Con `--task`, las skills declaradas en `task.skills` se auto-incluyen en
`resources.skills` (routing por tarea, declarado en `packet.taskRouting`:
`included` resueltos, `skipped` ids sin catalogo). Las dependencias del
comando siguen fallando cerrado; las ids de tarea que no resuelven se
reportan, nunca abortan. `taskRouting.suggested` declara ademas las
candidatas del heuristico por metadatos de tarea (ver `task suggest`)
— traza pura, nunca entra al bucket por si sola.

`packet.deep` declara la capa opt-in de bundles montados:
`{available, mounted, bundles[], path:'bundles/'}` — entradas con
`bundle` son recursos profundos cuyo cuerpo vive bajo
`<configDir>/bundles/<bundle>/` e hidrata por los mismos canales.

| Alias | Comando canonico | Modos |
|---|---|---|
| `backlog` | `triage-work` | `default` (default) |
| `ship` | `assess-release` | `default` (default) |
| `rollback` | `plan-recovery` | `default` (default) |
| `harness` | `audit-harness` | `default` (default) |
| `code-simplify` | `simplify-code` | `default` (default) |
| `codeGraph` | `analyze-structure` | `default` (default) |
| `cleanCA` | `review-change` | `default` (default), con parametro `focus: architecture` |
| `webperf` | `audit-web-performance` | `quick` (default), `deep` |
| `pipeline` | `plan-work` / `implement-task` / `coordinate-plan` / `report-status` | `plan` (default), `task`, `run`, `interactive` (guiado) |


Atajos de intencion nivel-0 (aliases puros, sin composicion):

| Alias | Comando canonico | Modos |
|---|---|---|
| `start` | `plan-work` | `default` (default) |
| `work` | `implement-task` | `default` (default) |
| `finish` | `verify-work` | `quick` (default) |
| `workflow-status` | `report-status` | `default` (default) |
| `handoff` | `coordinate-plan` | `default` (default) |

El alias `status` se renombro a `workflow-status` para no colisionar con la tool MCP `scopegrain_status` (doctor); el dispatch/test de catalogo falla si un alias colisiona con un verbo CLI top-level o un nombre `scopegrain_*`.

Ejemplos:

```text
scopegrain backlog --project .
scopegrain ship --project . --task <uuid>
scopegrain pipeline --project . --mode run
```

Otros alias declarados en el catalogo (`spec` -> `specify-change`,
`audit` -> `verify-work`/`review-change`/
`audit-project` segun modo, `research` -> `investigate`/
`compare-options`) siguen exactamente el mismo mecanismo. El comando
de catalogo `amend-spec` enmienda un spec bloqueado via analisis de
impacto registrado; no es un verbo CLI.

### Comandos importados de ECC

La conversión ECC sumó comandos de catálogo adicionales desde `commands/`
y los shims heredados (inventario reconciliado en la conversión ECC: cada
entrada conserva su procedencia fijada). Todos declaran solo el modo
`default`, sin colisión con aliases nativos, y despachan como alias de un
token por la misma vía de esta sección:

`aside` · `astra-review` · `auto-update` · `build-fix` · `checkpoint` · `claw` · `code-review`
`cost-report` · `cpp-build` · `cpp-review` · `cpp-test` · `docs` · `e2e` · `ecc-agent-sort`
`ecc-context-budget` · `ecc-devfleet` · `ecc-guide-command` · `ecc-issue-review`
`ecc-marketing-campaign` · `ecc-orch-add-feature` · `ecc-orch-build-mvp` · `ecc-orch-change-feature`
`ecc-orch-fix-defect` · `ecc-orch-refine-code` · `ecc-orch-review` · `ecc-plan-canvas`
`ecc-rules-distill` · `ecc-security-scan` · `ecc-skill-host-compat` · `ecc-token-card`
`ecc-ui-canvas` · `epic-claim` · `epic-decompose` · `epic-publish` · `epic-review` · `epic-sync`
`epic-unblock` · `epic-validate` · `eval` · `evolve` · `fastapi-review` · `feature-dev`
`flutter-build` · `flutter-review` · `flutter-test` · `gan-build` · `gan-design` · `go-build`
`go-review` · `go-test` · `gradle-build` · `harness-audit` · `hookify` · `hookify-configure`
`hookify-help` · `hookify-list` · `instinct-export` · `instinct-import` · `instinct-status` · `jira`
`kotlin-build` · `kotlin-review` · `kotlin-test` · `learn` · `learn-eval` · `loop-start`
`loop-status` · `model-route` · `multi-backend` · `multi-execute` · `multi-frontend` · `multi-plan`
`multi-workflow` · `orchestrate` · `plan` · `plan-prd` · `pm2` · `pr` · `project-init` · `projects`
`promote` · `prompt-optimize` · `prp-commit` · `prp-implement` · `prp-plan` · `prp-pr` · `prp-prd`
`prune` · `python-review` · `quality-gate` · `react-build` · `react-review` · `react-test`
`refactor-clean` · `resume-session` · `review-pr` · `rust-build` · `rust-review` · `rust-test`
`santa-loop` · `save-session` · `sessions` · `setup-pm` · `skill-create` · `skill-health` · `tdd`
`test-coverage` · `update-codemaps` · `update-docs` · `verify` · `vue-review`

## Descubrimiento estructural

### investigate --diff

`investigate --project PATH [--config REL] [--save] [--diff]`

Con `--diff`, la investigacion semantica se compara contra la evidencia
de descubrimiento registrada (`discovery.json` y la configuracion) y
reporta: fingerprint igual/cambiado, manifiestos y lockfiles
anadidos/eliminados/retenidos, contenido modificado con el mismo conjunto
de rutas, stacks y comandos nuevos o desaparecidos, nuevas senales de
host, decisiones obsoletas y notas explicativas. `doctor` incluye este
diff en su advertencia de fingerprint cuando la evidencia cambio, y
`update --diff` lo adjunta como `discoveryDiff` en el resultado antes de
re-proyectar archivos generados.

### init --repin

`init --project PATH [--config REL] --repin [--apply]`

Re-pin quirurgico de la evidencia de descubrimiento tras evolucion
legitima del repositorio (manifiestos o lockfiles nuevos/cambiados).
`init --apply` no puede servir este caso: su plan create-only choca con
cualquier destino personalizado — AGENTS.md/CLAUDE.md con contenido del
propietario fuera de la region administrada es la forma normal de un
adoptante real. `--repin` reescribe unicamente los bytes bookkeeping
propiedad del harness — el bloque `discovery` embebido en
`config.json` y el propio `discovery.json` — preservando los demas
campos de la configuracion (`verification.commands`, hosts, paths,
versioning), con posible normalizacion de serializacion JSON. Dry-run por defecto: sin `--apply` reporta
`repin: "preview"` con los fingerprints before/after y no escribe
nada; cuando la huella ya es actual reporta `repin: "noop"`.
Es incompatible con `--answers`/`--defaults` (no re-deriva nada) y
exige un proyecto ya inicializado (`CONFIG_NOT_FOUND` en caso contrario).

### init --defaults: hosts estrechos por defecto

`init --project PATH --defaults [--all-hosts] [--apply]`

La seleccion de hosts de `--defaults` es estrecha por defecto (tarea
540): senales de host del repo, luego hosts del config global de
usuario, luego las CLIs de host detectadas en esta maquina (el mismo
sondeo PATH que reporta `doctor`), y si nada de eso detecta nada el
minimo declarado `generic`. Antes, sin senales, `--defaults` sembraba
los 14 hosts conocidos (1471 ficheros en el plan, 1304 bajo
`integrations/`); ahora siembra solo los hosts seleccionados y sus
artefactos. `--all-hosts` es el opt-in explicito que restaura el
conjunto amplio de los 17 hosts; exige `--defaults` y, sobre un
proyecto ya inicializado con un conjunto mas estrecho, falla con
`INIT_CONFLICT` en vez de ignorarse. El modo interactivo y `--answers`
no cambian: el wizard sigue proponiendo su lista editable y mostrando
el plan antes de escribir.

### init --install-hooks

`init --project PATH --defaults --install-hooks [--apply]`

Consentimiento explicito para proyectar los artefactos de hook-gate de
los hosts configurados. Sin `--apply` solo previsualiza; con `--apply`
instala unicamente archivos `hook-gate`/`hook-gate-bridge` project-local,
nunca MCP, skills ni configuracion global del host. El resultado declara
`nativeGateInstall.hosts` con archivos aplicados, omitidos, warnings o
error por host; no se simula una instalacion.

### assess

`assess --input DIFF_FILE [--assessment FILE]`

Clasificacion de riesgo solo-por-evidencia sobre un unified diff. El core
no ejecuta git: el operador produce el diff con su propia herramienta
(p.ej. `git diff > out.patch`) y `assess` deriva senales de rutas, modos
de archivo y contenido anadido. Salida JSON determinista: `risk`
(`passive|medium|high`), `reasons[]` con senal+path+detalle,
`changed_paths`, `changed_lines` y `review_due` (`high_risk` |
`under_budget` | `passive`). Falla cerrada: contenido binario, diff
malformado o limites excedidos nunca bajan el tier. Con `--assessment`
(un assessment de methodology JSON) compara el riesgo declarado contra el
derivado y reporta `discrepancy` cuando el declarado subestima o
sobreestima. Es una senal de entrada al assessment — no lo decide ni lo
reemplaza.

### structure scan / status / show

```
scopegrain structure scan --project PATH [--config REL] [--apply]
scopegrain structure status --project PATH [--config REL]
scopegrain structure show --project PATH [--config REL]
```

Analisis estructural acotado del arbol del proyecto: inventario de
archivos, LOC/bytes por lenguaje, imports, aristas de dependencia
internas y externas, fan-in/fan-out y complejidad heuristica. Produce un
fingerprint determinista usado para detectar cambios sin re-escanear.

- `scan` es vista previa; `--apply` persiste el indice en
  `<paths.state>/cache/structure-index.json`. `init --apply` lo siembra.
- `status` reporta si existe indice y si el fingerprint sigue fresco.
- `show` devuelve el documento persistido (o `NOT_FOUND` si no hay).
- `context` incluye el resumen de frescura para que el agente sepa cuando
  refrescar antes de confiar en el indice.
- El packet tambien expone `methodology` e `intake` (`intake.mode` del
  proyecto, `off` por defecto). El mismo packet se sirve por MCP con la
  tool read-only `scopegrain_context`.

- El recorrido respeta el `.gitignore` de la raiz del proyecto (solo ese
  archivo, sin anidados ni excludes globales, sin ejecutar git): las
  rutas ignoradas no entran en el inventario ni en el fingerprint, y sus
  cambios no marcan el indice como stale. Un `.gitignore` ausente,
  ilegible o invalido mantiene las exclusiones estaticas del recorrido.

Nunca lee secretos ni contenido de binarios, no ejecuta comandos del
proyecto, respeta los limites de profundidad/entradas con warnings, y
rechaza symlinks/junctions segun las fronteras de seguridad existentes.

## Rehidratacion automatica de contexto (VantaDB)

Cuando un backend VantaDB esta enrolado, la historia proyectada del
proyecto se inyecta sola en los dos puntos de reanudacion — sin
consultas manuales al CLI:

```
context --project PATH [--tail N] [--no-vantadb] [--no-structure] [--structure-debounce MS] [--timeout MS] [--fields CSV] [--compact] [--explain]
session resume UUID [--no-vantadb] [--timeout MS]
```

- `context` anade `vantadb`: `memory_search` acotado (top_k 5, en el
  namespace por-proyecto `l1/sg-<projectHash>`) sobre las memorias L1
  destiladas, para que el packet de inicio de sesion traiga contexto
  episodico verificado y aislado por proyecto.
- `session resume` anade `vantadb`: `memory_context` por `recordId`
  sobre los namespaces `sg-formal-v1-*` — todos los eventos de journal
  proyectados remotamente para esa tarea.
- Ambos fallan cerrados: sin enrolamiento el campo es
  `{ enrolled: false }`; un backend caido degrada a
  `{ enrolled: true, error: {...} }` sin abortar el packet.
- `--no-vantadb` omite por completo el spawn del backend;
  `--timeout MS` acota la espera (15 s por defecto).
- `--fields CSV` proyecta solo las claves de primer nivel listadas
  (`--fields project,methodology` devuelve `{project, methodology}`) —
  pensado para packets grandes del que solo interesan unas secciones.
- `--compact` emite el documento JSON en una sola linea (sin indentar),
  igual que en `workflow`.
- `mcpParity` viaja tambien en el packet CLI: perfil efectivo resuelto desde `SCOPEGRAIN_MCP_TOOLS` (o `full`) y lista `cliOnly` completa, igual que en la tool MCP `scopegrain_context`.
- `--explain` anade `explain`: procedencia por seccion (origen, regla
  de seleccion, `estimatedTokens`), flags aplicadas y, con `--fields`,
  la proyeccion pedida/matched/unknown. Capa de depuracion opt-in —
  las cifras de `tokenEstimate` no la cubren (equivale al argumento
  MCP `explain`).
- `--no-structure` sirve el indice estructural persistido sin
  re-escanear el arbol (equivale al argumento MCP `noStructure`).
- `--structure-debounce MS` opt-in: dentro de la ventana `MS` la
  frescura estructural se sirve de una cache acotada
  (`<paths.state>/cache/structure-status.json`) en vez de re-escanear;
  es la unica escritura que `context` puede producir — best-effort,
  derivada e invalidada por cualquier `structure scan|refresh`.
- La herramienta MCP `scopegrain_session_resume` aplica la misma
  rehidratacion por record. La superficie MCP es mayoritariamente de
  lectura (49 de 79 tools); sus 30 tools de escritura locales mutan
  solo records del proyecto, con dry-run por defecto y `--apply`
  explicito; solo `scopegrain_verify_run` lanza un ejecutable local
  previamente aprobado, con argv literal y sin shell (ver capability-map).

## Memoria operativa, metas y metricas

Logs JSONL acotados y append-only bajo `paths.memory`; contrato de campos
en `resources/core/references/backlog-format.md` y verbos de tarea en
`docs/task-workflow.md` (`task meta|disposition|note|step`,
`task list --backlog`).

### memory add / memory list

```text
memory add --project PATH --log lessons|outcomes|progress --input FILE
memory list --project PATH --log lessons|outcomes|progress|goals|activity|gate-decisions [--tail N]
```

`add` valida la entrada contra el esquema del log (cerrada por tipo:
lecciones `{topic?,text,ref?,taskId?}`, outcomes `{taskId,outcome,skills[]}`,
progreso `{taskId,title,result,outcome?,verifyRuns?,...}`, donde `outcome` es
`ok|fail` y `verifyRuns` los ids UUID de corridas de verificación que respaldan
la evidencia, sin repetir) y la anexa; `list` devuelve las
ultimas `tail` entradas (default 50, max 1000) mas las lineas malformadas.
Los logs `goals` y `activity` son de solo lectura aqui: las metas entran
por `goal *` y la actividad retroactiva por `activity record`.

Un log que supera el limite de documento configurado se lee como ventana
de cola acotada, de modo que un log grande nunca rompe el arranque de
sesion; el resultado marca `truncated: true`. Al anexar, un segmento
activo que ya excede el limite rota completo a `paths.memory/archive/` —
inmutable y nunca borrado — para que un fichero de log no crezca sin
limite. La rotacion es best-effort: un fichero ocupado la difiere y el
append se completa igualmente.

### memory proposals

```text
scopegrain memory proposals --project PATH [--min N] [--tail N]
```

Superficie sugestiva de solo lectura — nunca escribe reglas ni memoria.
Agrupa las entradas de `lessons` por topico normalizado (las sin topico
agrupan por texto exacto); un grupo recurrente (`--min`, default 2) sin
regla que lo cubra emite una propuesta `promote` con `suggestedRule`
(id + contenido listo para guardar y pasar a `rule propose --input`),
y un grupo que coincide con una regla activa/propuesta emite `merge`
con las lecciones aun no cubiertas como evidencia. Textos identicos
deduplican a una sola evidencia con `occurrences`; los mismos textos
repetidos en grupos distintos se reportan en `duplicates`. Grupos bajo
el umbral o ya promovidos (todas las entradas referencian la regla)
aparecen en `suppressed` con la razon. La evidencia se limita a 10
filas por propuesta (`evidenceTruncated` lo marca; el draft conserva
todos los textos); un `ref` solo cuenta como cubierto con la forma
exacta `resources/<tier>/rules/<id>.md`. Si el id sugerido colisiona con una
regla no promovible (p. ej. archivada), la propuesta reporta `conflict`
y sugiere un id alternativo `lesson-<hash>`. Deterministico:
`proposalId` deriva del contenido; sin fechas — una propuesta
rechazada reaparece con el mismo id, que el owner puede usar para
trackear la decision externamente. `source.skipped` cuenta las
entradas JSON validas pero estructuralmente invalidas (sin `text`),
separadas del `malformed` de parseo. `scopegrain_memory_proposals`
expone el mismo resultado via MCP.

### goal create / goal list / goal show / goal transition / goal update

```text
goal create --project PATH --input FILE
goal list --project PATH
goal show --project PATH ID
goal transition --project PATH ID --to STATUS
goal update --project PATH ID --revision N --input FILE [--apply]
```

Metas/objetivos generales: registros `{id,title,description?,status,
horizon?,metrics?}` en `goals.jsonl`; el ultimo registro por `id` gana.
Las tareas enlazan via `task.goalIds`. `create` exige `title` y genera el
UUID; `transition` re-anexa la entrada actual con el nuevo estado.

`goal update` cambia SOLO los campos de medicion de una meta existente:
el fichero `--input` es un objeto con un subconjunto no vacio de
`metrics`, `successMetrics` y `guardrails` (mismas formas que en
`create`; `metrics` admite `null` o un array de etiquetas string no
vacias u objetos de metrica, con maximo 64 elementos;
`successMetrics`/`guardrails` admiten `null` para limpiar en CLI/core — el
esquema MCP acepta las listas y las omite para conservarlas). Cualquier
otra clave (`title`, `status`, `id`, `priority`...) se rechaza con
`UNKNOWN_KEY`: los campos no listados NO se tocan y se copian intactos
en la nueva entrada. `--revision N` es obligatorio y hace CAS sobre el
token derivado `revision` (0 al crear, +1 por cada re-anexado; visible en
`goal list`/`goal show`): si otra transicion o update escribio antes, la
escritura falla con `REVISION_MISMATCH` en vez de perder la actualizacion.
Sin `--apply` solo previsualiza el plan (validando la forma del patch);
con `--apply` persiste y devuelve la meta actualizada con su `revision`
nueva. MCP `scopegrain_goal_update` ejecuta el mismo verbo del core.

`goal list` (y `GET /api/goals`, MCP `scopegrain_goal_list`) devuelve
`{goals, malformed, truncated, tail}`. `goals.jsonl` se lee COMPLETO —
segmento activo mas todos los segmentos rotados en `archive/` —
latest-por-id entre segmentos (sin tope de 1000 lineas): `truncated` solo
declara que un segmento excede la ventana de bytes legible (mas alla de
cap + una linea maxima) o que el listado de archivo se trunco (`tail` se
mantiene por compatibilidad). Las operaciones que necesitan el log
COMPLETO para resolver un id no leen ausencia como inexistencia: con
`truncated: true` responden `GOAL_LOG_TRUNCATED` (`goal create` con
`parentGoalId`, `goal update` y `goal transition`), y la accion es compactar el log por
debajo de la ventana y reintentar. El paquete de contexto
(`scopegrain context`) lista las metas no terminales
(open/proposed/active/at-risk/verifying/stalled) con su estado. En el
mismo paquete, `tasks.ready`/`tasks.blocked` vienen capadas a 25/20 filas
por defecto, con `readyTotal`/`blockedTotal` y las banderas
`readyTruncated`/`blockedTruncated` siempre declarados (`explain` lo
declara; los totales `total`/`open`/`byState` nunca se recortan). MCP
`scopegrain_goal_transition` acepta los mismos nueve estados V2 que el CLI.

Campos V2 opcionales (forma cerrada, cada uno validado solo si viene):
`successMetrics` `[{name,operator:lt|lte|eq|gte|gt,target,current?,
source?}]`, `guardrails` (cada elemento string no vacio o el mismo shape
de metrica), `priority` `p0|p1|p2|p3`, `deadline` ISO `YYYY-MM-DD[THH:mm]`,
`modality` `milestone|continuous`, `parentGoalId` UUID de meta existente
(jerarquia), `linkedPlanKeys` `[slug]` (solo formato — la existencia del
plan se verifica donde hay ctx), `notes` string. `status` amplia a
`open|proposed|active|at-risk|verifying|achieved|stalled|abandoned|dropped`
— los valores heredados siguen validos sin migracion. `transition`
preserva todos los campos V2 al re-anexar.

`goal show ID` deriva el rollup de progreso (read-only, nada persiste):
tareas vinculadas via `task.goalIds`, planes vinculados (`planKey` de
esas tareas mas `linkedPlanKeys` — cada plan devuelve su `derivedStatus`
y percent, o `{error}` si no existe), histograma `counts` por estado,
`percent` de avance, `successMetrics` evaluadas (`met: true|false|null`
— `current` ausente o tipos mixtos no evaluan) y `health`
`on-track|at-risk|null` cuando hay `deadline` (vencida e incompleta ->
`at-risk`; completa al 100% o aun vigente -> `on-track`).

### metrics

`metrics --project PATH [--usage [--days N] [--tail N]]`

Agregados derivados al leer (nada precomputado al escribir): conteos por
estado/backlog/tipo/prioridad/disposicion, tasas de verificacion y
first-try, duraciones de cierre p50/p95/p99 y tasas ok/fail por skill.
Con `--usage` agrega la seccion `surfaceUsage`: uso por comando CLI y
herramienta MCP derivado solo de senales ya registradas (gate-decisions,
activity, resto de worklogs y eventos journal commiteados), con ventana
acotable por `--days`/`--tail` y clasificacion `core|occasional|never`
de umbrales declarados en el reporte. Ninguna senal registrada distingue
el verbo CLI de la herramienta MCP que comparten nucleo, ni los verbos
de solo lectura dejan rastro: los ceros significan "sin senal atribuida
en la ventana", nunca no-uso probado.

`--usage` agrega ademas la senal opt-in del plugin OpenCode y la seccion
`opencode`: con `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` en el proceso OpenCode, el
plugin registra `tool.execute.before`/`tool.execute.after` y
`session.hook("context")` y escribe lineas acotadas (maximo 2000 lineas /
262144 bytes, linea <= 512 bytes) en
`<paths.state>/cache/opencode-usage.jsonl` con `kind` (`tool`|`context`),
superficie `mcp|cli|native`, nombre de tool, tarea activa (UUID o `null`),
`durationMs` y `contextBytes` (bytes UTF-8 de system+messages+tools, no
tokens), nunca prompts, inputs, comandos ni secretos. `reader.opencodeUsageLog`
declara `status`, `entries`, `malformed` y `hint`; las tools `mcp`/`cli`
reconocidas por catalogo se atribuyen con la senal `opencode-usage-log` y
los nombres no reconocidos quedan como huerfanos. La clasificacion de Code
Mode (`execute`) y comandos shell es heuristica en memoria. Es best-effort:
un fallo de escritura no rompe gate ni tool calls. El consumo de tokens LLM
del host sigue en `opencode.db`/sesiones de OpenCode y no se lee ni se
inventa aqui.

### report save / report list

```text
scopegrain report save --project PATH [--apply]
scopegrain report list --project PATH [--tail N]
```

`save` ejecuta el doctor-report en vivo y lo persiste create-only en
`paths.reports` como `<ISO>-status.json`; `list` enumera los reportes
guardados, mas reciente primero (default 50). Preview por defecto: sin
`--apply` devuelve el `rel` exacto que se crearia y el `status`/`summary`
del reporte, sin escribir ni crear el directorio.

### activity record

```text
scopegrain activity record --project PATH --input FILE [--apply]
```

Registra retroactivamente trabajo hecho fuera del ciclo de tareas como
**evidencia de bookkeeping**, nunca como trabajo accionable: escribe una
entrada en el log `activity` (`<state>/memory/activity.jsonl`), visible en
`context`, la API, MCP y el runtime VantaDB. Un registro retroactivo no
puede producir honestamente la evidencia que `ACCEPT`/`CLOSE` exigen, así
que el comportamiento por defecto **no crea tareas** — la política de
workflow no tiene transición legal para ellas.

Resolución de enlace, en orden: (1) `taskId` explícito enlaza a esa
tarea; (2) sin `taskId`, el puntero de tarea activa (`SCOPEGRAIN_TASK` o
`<state>/active-task`) enlaza automáticamente — la evidencia aterriza en
el trabajo real; (3) sin puntero, la entrada queda `taskId: null` —
"evidence beats linkage": un puntero corrupto degrada a `linkWarning`
sin perder el registro. Opt-in `record: "task"` conserva el comportamiento
legado (tarea `type: ops` en PLAN) para llamadas manuales que sí quieren
un ítem accionable.

Input: `{kind: action|commit|note, title, summary?, ref?, files?,
taskId?, author?, methodology?, record?}`. Solo con `record: "task"` y
bajo modos metodológicos exigentes sintetiza una evaluación **declarada**
(authorized por el actor, no una aprobación fabricada).

### hooks install / hooks uninstall

```text
scopegrain hooks install --project PATH [--apply]
scopegrain hooks uninstall --project PATH [--apply]
```

Instala/retira un bloque administrado en `.git/hooks/post-commit` que
invoca `activity record` tras cada commit (auto-registro de commits
fuera de tarea). Idempotente, nunca sobreescribe hooks de usuario y
nunca rompe un commit (exit 0 siempre).

### hooks halt / hooks resume (kill switch declarativo)

```text
scopegrain hooks halt --project PATH [--gate] [--reason TEXT] [--apply]
scopegrain hooks resume --project PATH [--apply]
```

Inserta/retira una regla `preAction` marcada (`id:"scopegrain-halt"`,
`when:{action:"*"}`) en `policy/hooks.json` del install root. `halt`
bloquea toda accion (`then:"block"` por defecto, `--gate` usa
`require-gate` para un halt suave); `resume` la remueve. Atomico bajo
lock verificado, idempotente (regla identica o ausencia -> `changed:false`),
invalida la cache de politica al escribir, y registra una linea
`activity` (`kind:"policy-halt"`) en el worklog del proyecto como rastro
de auditoria. Sin `--apply` devuelve `mode:"preview"`.

### worktree create / worktree list / worktree remove / worktree sync

```text
scopegrain worktree create NAME --project PATH [--branch NAME] [--base REF] [--path DIR] [--task UUID] [--plan KEY] [--apply]
scopegrain worktree list --project PATH [--config REL]
scopegrain worktree remove NAME|PATH --project PATH [--apply]
scopegrain worktree sync NAME|PATH --project PATH [--apply]
```

Gestion de worktrees enlazados con git puro: nunca crea sesiones de
host. `create`/preview crea una rama nueva (o reutiliza `--branch`
existente) en un directorio hermano del checkout canonico
(`<canonico>-<NAME>` por defecto; `--path` explicito permitido solo
fuera del arbol del repo). Las operaciones mutantes corren bajo un lock
verificado en el git common dir (`scopegrain-worktree.lock`) y
previewan sin `--apply`. `remove` se niega (`WORKTREE_BLOCKED`) con
cambios sin commitear o con trabajo asociado activo (`--task` /
`--plan` registrados en create; se re-lee el estado de las tareas del
store operativo). El worktree hereda la `.opencode` sin trackear del
checkout canonico: symlink en POSIX, copia en Windows (degradacion
documentada: los symlinks exigen privilegio); una `.opencode`
trackeada llega con el checkout y no se toca. `sync` refresca ese
espejo y reporta ahead/behind contra la rama base registrada (refs
locales, sin fetch). Sin git en PATH el surface degrada con
`GIT_NOT_FOUND` explicito; jamas se invoca via shell.

### tools list / tools show / tools register / tools remove / tools discover

```text
scopegrain tools list --project PATH [--config REL]
scopegrain tools show ID|NAME --project PATH [--config REL]
scopegrain tools register --entry FILE --name N --purpose P --project PATH [--config REL] [--apply]
scopegrain tools remove ID|NAME --project PATH [--config REL] [--apply]
scopegrain tools discover --project PATH [--config REL] [--apply]
```

Registro de herramientas del proyecto: manifest JSON cerrado y versionado en
`<configDir>/tools/tools.json` (por defecto `.scopegrain/tools/tools.json`).
Cada entrada declara `{id, name, purpose, entry, sha256, language?, createdAt,
updatedAt}`: `entry` es una ruta relativa dentro del proyecto (validada con
`resolveInside`) y `sha256` es el hash del contenido real del fichero,
calculado por el harness en cada alta o refresco — el llamador nunca aporta el
hash. `register` rechaza nombres duplicados y entradas inexistentes o
enlazadas, y previsualiza por defecto; `remove` acepta id o nombre y también
previsualiza; `show` añade el estado vivo de la entrada
(`entryStatus.changed`). `discover` escanea en solo lectura
`paths.scratch/scripts` y `scripts/` del proyecto en busca de extensiones
ejecutables (`.mjs`, `.js`, `.py`, `.ps1`, `.sh`) y separa las entradas no
registradas de las registradas cuyo hash cambió; con `--apply` registra las
primeras (nombre derivado del basename, propósito `discovered`) y refresca las
segundas. Un conflicto de nombre se declara como `name-conflict`, nunca
sobrescribe. El registro es inerte: nada de lo registrado se ejecuta.

## Ciclo SDD (spec-kit extraction waves)

### task activate / task active / task deactivate

```text
scopegrain task activate --project PATH ID|SLUG [--apply]
scopegrain task active --project PATH
scopegrain task deactivate --project PATH [--apply]
```

Toda tarea lleva un slug `NNN-` monotonico derivado del titulo. El puntero
de tarea activa se resuelve `SCOPEGRAIN_TASK` (env) antes que el archivo
`<state>/active-task`; un puntero manipulado falla cerrado. Preview por
defecto: sin `--apply`, `activate` resuelve la tarea (mismo `NOT_FOUND`
que el camino de escritura) y devuelve el puntero destino, y `deactivate`
reporta el puntero y si estaba ocupado, sin tocar el archivo.

### task converge / task analyze / task checklist

```text
scopegrain task converge --project PATH ID|SLUG [--record]
scopegrain task analyze --project PATH ID|SLUG
scopegrain task checklist --project PATH [ID] (--input FILE [--apply] |
  ID --key CHK### --status S --revision N [--text NOTE])
```

`converge` compara el estado real contra spec/design/plan/tasks y emite
findings tipados con veredicto; `--record` persiste un convergence record
create-only. `analyze` produce el reporte cross-artifact con severidades
y cobertura. `checklist` gestiona artefactos `CHK###` reviewer-owned
(create-only, CAS, gated en converge). Los items `pending` o `fail`
tambien bloquean `REVIEW -> ACCEPT` directamente
(`ACCEPT_CHECKLIST_OPEN`) — el gate es universal, independiente del modo
methodology; `pass` y `na` nunca bloquean. Un fichero de checklist
ilegible o malformado tambien bloquea: `converge` lo emite como finding
`CHECKLIST_MALFORMED` (severidad blocking) y el gate de ACCEPT lo cuenta
entre los `checklist finding(s)` que bloquean, nombrando el codigo del
primero. Esto incluye JSON parseable sin identidad valida (`id`/`taskId`
UUID o `title` ausentes): sin `taskId` atribuible el registro no puede
descartarse en silencio para ninguna tarea, asi que emerge como
`MALFORMED` global. Sin ID, `task checklist` devuelve
`{checklists, malformed}` (misma semantica que el scan del API): los
malformados se listan con fichero y error tipado, ordenados por nombre
de fichero — el operador bloqueado nunca ve una lista vacia que oculte
la causa. El orden de findings es igualmente el orden de fichero
ordenado, asi que el `first:` del gate es deterministico.

### task archive / task restore

```text
scopegrain task archive --project PATH [--state CLOSE,ABANDON] [--id UUID[,UUID]] [--apply]
scopegrain task restore --project PATH (ID | --id UUID[,UUID] | --all) [--apply]
```

`task archive` mueve pares `.json`/`.md` de tareas terminales a
`<archivo>/tasks/` (por defecto `.scopegrain/archive/tasks/`, hermano de
`paths.tasks`) con manifiesto `<archivo>/manifest.json` (estado, origen,
tamano y `sha256`) y backup verificado en `<archivo>/backups/<runId>/`.
Preview por defecto; `--apply` persiste. Solo acepta estados terminales;
conflictos de destino fallan con `ARCHIVE_CONFLICT`, manifiesto invalido con
`ARCHIVE_MALFORMED`. `task restore` exige id/`--id`/`--all`, verifica los
hashes del manifiesto (`ARCHIVE_INTEGRITY`), rechaza colisiones vivas
(`RESTORE_CONFLICT`) y es preview por defecto. Los lectores base excluyen
archivadas; usar `task list --include-archived`, `metrics --include-archived`,
`task show` o el API de detalle para auditarlas. Véase
[flujo de tareas y evidencias](task-workflow.md#archivado-nativo-de-tareas-terminales).

### task doc

```text
scopegrain task doc --project PATH ID [--apply]
```

Renderiza el documento Markdown legible de la tarea en
`<paths.tasks>/<uuid>.md` (front matter con id, estado, revision y
timestamps; secciones de contrato, scope, metodologia, dependencias,
pasos, verificacion, revision, notas e historia), con encabezados y
etiquetas segun `config.locale`. Preview por defecto: sin `--apply`
renderiza y compara en memoria contra el fichero existente — mismo
renderer, misma ruta destino y mismo `NOT_FOUND` que el camino de
escritura — y devuelve `{taskId, path, changed}` sin escribir. La
escritura es idempotente: contenido identico no reescribe el archivo.

### task suggest

```text
scopegrain task suggest --project PATH ID|SLUG [--limit N] [--action A]
scopegrain task suggest --project PATH ID|SLUG [--action A] --record [--agent ID] [--skills a,b] [--phase STATE] [--apply]
```

Heuristico sugerente tipo-tarea → capacidades (`scopegrain_task_suggest`
en MCP): puntua skills del catalogo contra `type`/`title`/`contract`/
`scope` del registro y devuelve candidatas rankeadas con `reasons`
declaradas (`type:bug~debug`, `title:…`, `scope:…`). Las skills del
catalogo llevan tier `core`/`advanced`/`experimental`; la propuesta por
defecto es solo-core y el envelope declara los `tiers` activos mas el
`tier` de cada candidata. Las skills ya declaradas en `task.skills` se
excluyen y se repiten en `declared`. Por defecto es solo lectura: nunca
escribe `task.skills` ni inyecta al packet — la declaracion sigue siendo
explicita.

La misma respuesta incluye `selection`: el mapa cerrado accion→agente+
skills personalizadas (`plan`, `task-file`, `implement`, `debug`, `review`,
`research`, `security`, `test`, `docs`, `release`, `performance`,
`frontend`, `migration`, `integration`, `ops`). La accion se infiere de los
metadatos de la tarea o se fuerza con `--action`; `selection` declara
`action`, `actionSource` (`inferred`/`explicit`/`fallback`), `matchedSignals`,
`agent`, `skills` (con `tier` y `reasons: ["action:<accion>"]`), `missing` y
lo ya declarado (`declaredAgent`/`declaredSkills`). Ver
[seleccion por accion](internal/action-selection.md). `--limit` solo acota el
ranking heuristico de skills; el mapa de accion es fijo.

La ruta de persistencia `--record` requiere una seleccion explicita
(`--agent ID` y/o `--skills a,b`; el heuristico nunca se auto-registra) y
escribe via `task meta` en una sola mutacion CAS: fija `agentRole` si se da
`--agent`, une `task.skills` si se da `--skills`, y anade notas auditables
`SKILLS_CARGADAS[<fase>]` (justificacion por skill: `action:<accion>` del
mapa, `heuristic: <reasons>` del ranking, o `manual-selection`) y
`AGENTE_SELECCIONADO[<fase>]` (mapping de accion o `manual-selection` si
difiere). Agente o skills desconocidos fallan con `INVALID_ARGS`. `--phase`
es un estado del ciclo de vida de policy/workflow.json; por defecto el
estado actual de la tarea. Previa por defecto; `--apply` persiste.

### task repair

```text
scopegrain task repair --project PATH ID --revision N --clear verification,review --reason TEXT --actor NAME [--apply]
```

Ruta de recuperacion acotada para registros atascados por evidencia almacenada invalida (`TASK_MALFORMED` en `verification`/`review`): relee el registro sin validar la evidencia, limpia SOLO los campos de `--clear` que de verdad fallan la validacion (nunca evidencia valida; un `--clear` mixto con un campo valido falla sin escribir nada), exige CAS por `--revision` y anexa al historial una entrada `evidence-repair` con `actor` y `reason` (los campos quedan en el orden pedido en `--clear`). Previa por defecto; `--apply` persiste. La tool MCP `scopegrain_task_repair` corre la misma semantica del core (misma validacion tipada; dry-run por defecto, `apply: true` persiste y responde el sobre `{mode, applied, task}`). No repara titulos ni contratos: el contenido de la tarea es inmutable tras crearla. Si no conoces la revision actual, un `--revision` incorrecto responde `REVISION_MISMATCH` indicando la revision real del registro. Los registros del owned store (sidecar en `<paths.state>/record-ownership/task/<id>.json`) fallan cerrado con `OWNED_TASK_REPAIR_UNSUPPORTED` en previa y en `--apply`, sin tocar un solo byte: el escritor legacy no puede avanzar la cadena de ownership.

### plan stories / specification clarify / constitution

```text
scopegrain plan stories --project PATH KEY
scopegrain specification clarify --project PATH --input FILE [--apply]
scopegrain constitution show|set --project PATH [--input FILE]
```

`stories` renderiza `tasks.md` por user-story (`T###`, `[P]`, fases).
`clarify` registra sesiones de clarificacion fechadas y create-only en la
spec. `constitution` gestiona la constitucion versionada (semver +
complexity tracking). El `constitution.json` resultante es la fuente
de verdad legible por maquina (version, principios e historial); el
`constitution.md` companion de la regla `constitution` lleva motivos
y mapeo principio-regla, y en conflicto de version o enunciados
prevalece el JSON.

### helper install / helper list

```text
scopegrain helper install --project PATH --input FILE [--apply]
scopegrain helper list --project PATH
```

Instala helper scripts project-local con manifiesto (contrato declarativo;
el harness nunca los ejecuta). `list` enumera y valida integridad. Preview
por defecto: sin `--apply` devuelve el plan de instalacion validado contra
el manifiesto sin escribir destinos.

## Distribucion (dist)

Maquinaria declarativa de distribucion: catalogos `file://` solamente —
una URI remota es `REMOTE_CATALOG_UNSUPPORTED`, nunca una descarga.

```text
scopegrain dist run --project PATH --input FILE [--no-resume]
scopegrain dist stack --project PATH --input FILE
scopegrain dist compose --project PATH --input FILE
scopegrain dist validate --project PATH --input FILE
scopegrain dist bundle-validate --project PATH --input FILE
scopegrain dist bundle-install --project PATH --input FILE [--apply]
scopegrain dist bundle-mount --project PATH ID
scopegrain dist bundle-unmount --project PATH ID
scopegrain dist bundle-uninstall --project PATH ID [--keep-files] [--apply]
scopegrain dist mounted-list --project PATH
scopegrain dist extension-register --project PATH --input FILE
scopegrain dist extension-list --project PATH
scopegrain dist extension-activate|deactivate --project PATH ID
scopegrain dist extension-remove --project PATH ID [--apply]
scopegrain dist preset-register --project PATH --input FILE
scopegrain dist preset-list --project PATH
scopegrain dist preset-remove --project PATH ID [--apply]
scopegrain dist pack --project PATH --source DIR --out FILE
```

`run` ejecuta workflows declarativos cuyos pasos solo nombran primitivas
whitelisted del harness (`task.transition`, `methodology.check`,
`converge.evaluate`, `converge.record`, `analyze.task`,
`checklist.mark`, `checklist.findings`, `noop`); nunca shell ni
binarios de terceros. Los `args` de cada paso son cerrados por op: una
clave desconocida se rechaza en la validacion del documento en vez de
descartarse en silencio. En `task.transition`, `verification` y `review`
mapean al DTO de transicion y `evidence` es alias legacy de
`verification` — declarar ambos es ambiguo y se rechaza. Checkpoints
atomicos bajo `<state>/workflow-runs/` permiten reanudar sin
re-ejecutar pasos completados. `stack` fusiona catalogos
locales por prioridad. `compose` aplica capas `replace|prepend|append|
wrap`. `validate`/`bundle-validate` verifican submissions (id slug,
semver, pinning sha256 obligatorio en fuentes remotas).

`bundle-install` (input `{bundle, sources:[{uri,priority}]}`) copia las
fuentes `file://` requeridas bajo `<configDir>/bundles/<id>/` — acotado
(256 archivos / 16 MiB / 32 niveles de profundidad), create-only,
re-install idempotente, provenance content-addressed en
`provenance.json`; sha256 pineado se verifica antes de copiar.

`bundle-mount` registra las entradas tipadas del bundle instalado en
`<configDir>/mounted-catalog.json`, capa que `loadWorkspaceCatalog`
fusiona tras la validacion del snapshot: cada entrada confinada a
`bundles/` y verificada por sha256 en cada carga. Re-mount del mismo
bundle refresca; colisiones con ids del snapshot o de otros bundles son
`CONFLICT`. Fuentes tipo directorio montan el archivo convencional del
kind (`SKILL.md`, `AGENT.md`, ...); entradas sin main file se reportan en
`unmounted`, nunca se adivinan. `bundle-unmount` quita solo las entradas
del bundle. `bundle-uninstall` desmonta y borra unicamente los archivos
que aun coinciden con la provenance — bytes divergentes quedan en
`leftBehind`; `--keep-files` no borra nada. La provenance alterada para
apuntar fuera del directorio del bundle falla `MALFORMED`.
`bundle-uninstall`, `extension-remove` y `preset-remove` siguen el
mismo contrato preview/`--apply` que `bundle-install`: sin `--apply`
devuelven `mode: 'dry-run'` con el plan (entradas a desmontar,
`deleteCandidates`, registro a eliminar) validado contra el estado
actual — `NOT_FOUND`/`CONFLICT` se reportan en la vista previa, no solo
en la escritura.

Los presets declaran `overrides:[{target, op, content}]` donde `target`
es `'*'`, `'<kind>/*'` o `'<kind>/<id>'` y `op` es `replace`, `prepend`,
`append`, `wrap` (con `{{BODY}}`) o `replace-section` (con `selector`,
anchor de heading en minusculas: sustituye el cuerpo de la seccion, no el
heading ni las secciones de igual o mayor nivel; contenido vacio borra el
cuerpo; heading ausente = sin efecto). Se aplican a los recursos
proyectados en el workflow packet (prioridad ascendente, el ultimo gana)
y la traza sale declarada en `packet.presets.applied`. `preset-remove`
elimina un preset registrado.

Las extensiones llevan lifecycle `registered -> active <-> disabled`:
`extension-activate` valida que los `contributes` (`<kind>/<id>`) existen
en el catalogo del workspace antes de activar; una extension `active`
aporta sus recursos declarados al workflow packet
(`packet.contributedResources` + traza en `packet.extensions.applied`).
`extension-remove` exige estado `disabled` — no hay teardown silencioso.
Todas las mutaciones de registros (`extensions.json`, `presets.json`,
`bundles/`, `mounted-catalog.json`) se serializan bajo `dist.lock`
verificado. Los recursos montados son consumidores de primera clase:
`host activate` los proyecta como puentes nativos por el mismo pipeline
que los recursos del snapshot — su `resourcePath` apunta dentro de
`<configDir>/bundles/<id>/`, y `doctor` trata la capa mounted como
overlay (nunca como señal de `upgradeAvailable`).

`host parity --project . [--hosts CSV]` compara los conjuntos de
recursos canonicos que cada host seleccionado proyectaria (plan de
activacion, solo lectura) a traves del frontmatter `source:` de cada
puente. Reporta `coverage` por host, `drift` (recursos ausentes en un
host que si emite ese kind — senal de bug de proyeccion) y `structural`
(ausencias donde el host no emite ningun recurso de ese kind, p.ej.
codex sin `agent/*`). Hosts con surfaces (antigravity) se comparan por
la union de sus variantes declaradas.

`dist selftest --project PATH` ejercita el ciclo de distribucion
completo (discovery → validate → dry-run → install → mount → unmount →
uninstall) sobre un fixture generado dentro del proyecto y siempre
eliminado al final. Devuelve `{ok, steps[]}` con cada paso
pass/fail — diagnostico local, sin telemetria. Las mutaciones dejan
rastro en `dist-journal.jsonl` (CAS por `previousSha256`/`newSha256`);
con workspace enrolado la escritura del registro pasa ademas por el
kernel del journal (`journaled: true`).

`dist journal --project PATH [--tail N] [--registry R] [--op O] [--id I]`
lee esa traza de forma acotada: devuelve `{entries, corrupt, chain}`
donde `chain` verifica la propiedad CAS por archivo
(`previousSha256[n] == newSha256[n-1]` del mismo `rel`) — `valid`,
`broken@<revision>` o `empty`. Lineas corruptas se reportan en
`corrupt`, nunca abortan la lectura.

`dist pack` empaqueta un directorio fuente en un tarball POSIX ustar
determinista: bytes identicos de entrada producen bytes identicos de
salida (mtime 0, uid/gid 0, modos normalizados, entradas ordenadas por
nombre, sin campos machine-local). Es la ruta del artefacto publicable;
la distribucion sigue siendo local-only — no hay feed remoto.

### policy/hooks.json — ejemplo declarativo

```json
{"schemaVersion": 1,
 "hooks": {"before": {"*": [{"id": "log", "description": "aviso"}]},
           "after": {"implement-task": [{"id": "check",
             "description": "verificar"}]}}}
```

La forma real es `{hooks: {before|after: {<commandId>|'*': [{id, description,
command?}]}}}`: fase primero, comando despues — la inversa produce
`POLICY_MALFORMED`. Cada entrada requiere `id` + `description`; `command`
es opcional.

Los hooks `before`/`after` se proyectan en `packet.hooks` como datos
consultivos para el host; el harness nunca los ejecuta.

La clave opcional `preAction` es la capa ejecutable acotada: condiciones
`when` cerradas sobre metadatos de la tarea, evaluadas por el runtime
dentro de `evaluateTaskActions`, con efectos declarados — `block` poda la
accion del conjunto permitido (denegacion real), `require-gate` la mantiene
pero la marca en `gated` (el host debe obtener aprobacion), `record` solo
anota. Nunca argv ni scripts: condiciones y efectos son datos.

```json
{"schemaVersion": 1, "hooks": {},
 "preAction": [{"id": "gate-large-scope",
   "when": {"action": "edit", "scopeOver": 9},
   "then": "require-gate",
   "reason": "scope above 9 needs approval"}]}
```

`when.action` es una accion o `*`; `when.stateIn` lista de estados;
`when.scopeOver` entero (estricto `>` sobre `task.scope.length`);
`when.skillsMissing` lista de skills — coincide si la tarea carece de
alguna; `when.scopeOverlapIn` lista de estados — condicion cross-task:
coincide cuando otra tarea en uno de esos estados declara un scope que
solapa con el de esta (igualdad o contencion de directorio). La propia
tarea se excluye; un scope vacio no declara region de escritura y nunca
solapa. Los ids de los pares que coinciden quedan trazados como `with`
en la entrada applied. `when.dataClassificationIn` lista de niveles
(`public|internal|confidential|pii`) — coincide cuando la clasificacion
efectiva de la tarea (la suya propia, o la heredada de su plan padre si
no declara una) esta en la lista; una tarea sin clasificacion nunca
coincide. La escalera es monotona: `task meta` no puede bajar ese valor
efectivo sin `approvalRef` de una aprobacion registrada (ver
`docs/task-workflow.md`). Las entradas que coinciden quedan trazadas en
`packet.actionHooks.applied` y `task check-action`/`scopegrain_check_action`
exponen `actionHooks` + `gate`.

### task gate / host gate — canal de intercepcion nativa

```text
scopegrain task gate --project PATH ID|SLUG|- ACTION [--path PATH] [--host HOST]
scopegrain host gate --project PATH --host NAME [--shell cmd|posix|powershell|pwsh] [--min-risk medium|high|critical]
```

`host gate` y `host activate` aceptan `--min-risk medium|high|critical` para
el hold opt-in de riesgo de herramienta (tarea 370): el bridge instalado
refleja ese `minRisk` y el flag explicito manda sobre
`.scopegrain/policy/tool-risk.json` (ver [Formatos nativos](native-hosts.md)).
Un valor fuera de ese conjunto falla con `INVALID_ARGS` antes de planificar
escrituras.

`task gate` es el endpoint de decision que un hook de host puede llamar
antes de una accion: evalua el chequeo completo (estado + metodologia +
`preAction`) y emite `{decision: allow|deny|gate, exitCode, check}` con
contrato de salida `0` allow, `2` deny, `3` require-gate y `1` error —
fail-closed: cualquier codigo no-cero debe bloquear el hook. `-` como
tarea resuelve `SCOPEGRAIN_TASK` y luego el puntero activo.

`host gate` emite la propuesta de solo lectura para conectar la
superficie documentada de cada host al gate — el comando en si nada
instala y el harness nunca escribe configuracion compartida del host.
Para los tres hosts con superficie de hooks documentada, `init` tambien proyecta artefactos
instalables en `integrations/native/` y la unica via de instalacion es la
consentida `host activate --gate-only --apply`. La salida de `init` los expone en
`nativeGateOffers` con destinos, limites y el `argv` exacto de activacion;
esa oferta no instala nada:

- `devin`: `.devin/hooks.v1.json` (`PreToolUse`, matcher
  `edit|write|multi_edit|notebook_edit` → `edit`) mas
  `.devin/scopegrain-gate-bridge.mjs`. El bridge emite `approve`/`block`;
  bloquea tambien errores porque Devin no bloquea exits no-cero distintos
  de 2.
- `opencode`: plugin project-local `.opencode/plugins/scopegrain-gate.js`
  mas `.opencode/scopegrain-gate-bridge.mjs`. Los hooks `permission.evaluate`
  (primario) y `execute.before` (fallback) reenvian al bridge toda accion o
  herramienta que no sea de lectura ni herramienta host conocida (`question`,
  `subagent`, todo, `skill`, `webfetch`, `websearch`...); el clasificador unico
  `classifyHookTool` decide edit/exec (exec delega `edit`+`verify`). Las
  herramientas host conocidas quedan fuera de cobertura y no se bloquean; solo
  un nombre desconocido falla cerrado. Un `allow` no degrada un `ask`
  preexistente del host, y un `ask` del gate nunca degrada un `deny` del host.
- `antigravity` App/CLI: `.agents/hooks.json` (`PreToolUse`, matcher
  `write_file|edit_file|replace_file_content|write_to_file` → `edit`) mas
  `.agents/scopegrain-gate-bridge.mjs`. El bridge siempre sale 0 con
  `allow`/`deny`/`force_ask` porque Antigravity ignora exits no-cero.
  La superficie IDE queda fuera.
- `claude`: fragmento manual `hooks.PreToolUse` (matcher `Edit|Write|
  MultiEdit|NotebookEdit` → `edit`) para `.claude/settings.json`.
- `codex`: `approval_policy = "on-request"` para `.codex/config.toml` —
  declarativo, no llama al gate.
- `hermes`/`generic` y el resto: `documented-only`, sin fragmento — se
  requiere un piloto nativo antes de cualquier claim.

La propuesta distingue lo que de verdad decide con dos campos.
`gateKind: 'executable'` significa que un hook invoca `task gate` y
aplica su veredicto; `gateKind: 'declarative'` significa que solo se
declara politica del host y el gate nunca se consulta; `gateKind: null`
significa que no hay superficie verificada y no se emite fragmento.
`shell` (`'posix'` | `'cmd'` | `'powershell'` | `null`) identifica la
gramatica con la que se genero el comando: es machine-local, no portable
entre sistemas; por defecto no se emite variante PowerShell (solo con
`shell` explicita). `--shell cmd|posix|powershell` fuerza esa gramatica
en la propuesta (`pwsh` es alias aceptado de `powershell`); sin el flag se
mantiene la inferencia por plataforma de la maquina que renderiza, y un
valor desconocido es un error de uso (`INVALID_ARGS`) que no emite
propuesta. Detalle por host en
[native-hosts](native-hosts.md).

El alcance es clase edicion y —donde la superficie del host esta
cableada— clase ejecucion (OpenCode cablea edit+exec; Claude, como
propuesta manual experimental, tambien edit+exec; Devin y Antigravity
solo edit); red, MCP y UI nativa quedan fuera. El mecanismo usa la tarea activa del proyecto (o `SCOPEGRAIN_TASK`),
no esta aislado por sesiones concurrentes del host y es control de workflow
no adversarial, no una frontera de seguridad. `interceptsNativeTools` sigue
`false` en la propuesta: la intercepcion existe solo despues de la
activacion consentida y de una verificacion real del host.

### verify * — comandos de verificacion supervisados

```text
scopegrain verify list --project PATH
scopegrain verify add --project PATH --command CMD [--apply]
scopegrain verify approve ID --project PATH [--apply]
scopegrain verify discover --project PATH [--apply] [--approve]
scopegrain verify approve-discovered --project PATH [--all] [--apply]
scopegrain verify run ID --project PATH [--timeout MS] [--expect-exit N] [--expect-stdout PAT] [--expect-stderr PAT] [--evidence FILE] [--fail-on-error]
```

Contrato completo en `docs/internal/verification.md`: nada se auto-aprueba ni se
auto-ejecuta — `add`/`approve`/`discover` previsualizan como el resto de
verbos mutantes, y `run` solo ejecuta un registro explicitamente
aprobado como argv literal (acotado, nunca un shell). `--fail-on-error`
propaga el codigo de salida del hijo (o 1 en timeout/senal) para CI. En un
workspace enrolled, `run` ademas journala evidencia `verify-run` y devuelve
`runEvidence`; solo `runEvidence.reference` de una operacion confirmada puede
alimentar verification `schemaVersion:2` (ver `docs/internal/verification.md`).
`--evidence FILE` es la excepcion documentada a preview/apply: escribe ese check v2 ya montado
(`{verification:{schemaVersion:2,checks:[{command,cwd,status,evidence,verifyRun}]}}`)
a FILE, o lo acumula si el fichero ya existe (un check por corrida, sin
duplicar el mismo runId); exige una corrida journaled y falla con
`VERIFY_RUN_NOT_JOURNALED` si no la hay.

Nota Windows: `.cmd`/`.bat` siguen prohibidos. Como caso acotado,
cuando `npm` o `npx` se pinea al shim extensionless de Node, `run` no usa
shell ni el wrapper batch: reescribe internamente la ejecución al
entrypoint real `node_modules/npm/bin/npm-cli.js` o `npx-cli.js` mediante
el runtime Node actual. El resultado registra `pinnedExe`, `resolvedExe`,
`resolvedArgv` y `shimRewrite`; si ese mapeo no es un archivo regular
seguro, falla cerrado con `VERIFY_EXEC_REJECTED`. Otros gestores o shims
no reciben esta excepción.

### eval replay — suelo de regresion determinista

```text
scopegrain eval replay --project PATH --input FILE [--baseline FILE]
```

Re-ejecuta los casos declarados en un fixture cerrado
`{schemaVersion:1, id, cases:[{id, compile:{kind,opts?}, expect:[..]}]}`
compilando el artefacto real (`kind: 'context'` llama a
`assembleContextPacket` con opts `{tail?, explain?}` — el suelo es
deliberadamente estrecho: nada que llame fuera, escriba caches o
dependa del reloj es declaranle, y el replay fuerza siempre
`noVantadb` + `noStructure` y suprime `SCOPEGRAIN_TASK` ambiental;
`kind: 'workflow'` llama a `buildWorkflowPacket` con
`{command, mode?, taskId?, host?, profile?, interaction?, arguments?,
script?, lazy?}` — `command` requerido) y evaluando expectativas
`{path, op, value?}` por caso (`op` en `exists|eq|contains|regex|
gte|lte`; `path` es un path punteado con segmentos numericos para
arrays, resuelto solo sobre propiedades propias). `gte`/`lte`
exigen `value` numerico finito; `regex` exige un patron valido de
hasta 200 caracteres compilado en validacion; `contains` sobre un
string exige `value` string (sin coercion); `eq`/`contains` sobre
arrays compara por serializacion JSON (sensible al orden de claves
en objetos). Cada caso reporta `satisfied/total` + `failures[]` con
`expected`/`actual`/`found`; un error de compilacion o de
evaluacion reporta `error` (0 satisfechas) sin abortar el replay.

Con `--baseline FILE` (una salida de replay previa — se valida el
envelope `kind:'eval-replay'` y cada entrada `{id, satisfied}`) anade
`comparison`: por caso `better|worse|same|new|dropped` comparando
`satisfied`, `summary` con cada veredicto contado por separado, y
`overall` = `worse` si hay peores/dropeados, `better` si solo
mejoras, `same` en otro caso. Todo es determinista y de solo
lectura — el juez LLM estocastico sigue externo en `eval/llm-judge`.
Ejemplo canonico: `eval/replay-example.json`.

### eval * - registro local y gates de promocion auditables

```text
scopegrain eval record --project PATH --input FILE [--config REL] [--apply]
scopegrain eval activate CANDIDATE --project PATH --evidence-ref REF [--config REL] [--apply]
scopegrain eval promote --project PATH --input FILE [--config REL] [--apply]
scopegrain eval rollback --project PATH --evidence-ref REF [--config REL] [--apply]
scopegrain eval registry --project PATH [--config REL]
```

`record`/`promote`/`activate`/`rollback` previsualizan por defecto y solo
escriben con `--apply`; `registry` es de solo lectura. Todo el estado vive
bajo `<paths.state>/eval/` (`candidates/<sha256>.json`, `active.json`,
`audit.jsonl`) y es inerte: no se ejecutan evaluadores, no hay red ni
spawn, y no se promociona configuracion a ningun runtime - el puntero
activo es estado local que el llamador consume explicitamente.

`record` acepta un documento cerrado
`{schemaVersion:1, config, traceRefs:[..], evidenceRefs:[..]}`. `config` se
canonicaliza como JSON con claves ordenadas (<= 1 MiB); las referencias se
recortan, ordenan y deduplican (1..100 refs, <= 4096 caracteres cada una;
vacio o solo espacios falla). El `id` es el SHA-256 hexadecimal del
artefacto canonico `{config, traceRefs, evidenceRefs}` y direcciona el
candidato inmutable: re-aplicar el mismo contenido es idempotente
(`alreadyRecorded:true`) y un archivo manipulado o una colision falla
cerrado con `EVAL_MALFORMED`.

`activate CANDIDATE --evidence-ref REF` fija el primer baseline activo
(unico; si ya existe uno activo falla con `INVALID_STATE`, use
`eval promote`) y registra la entrada `initial_activation` con su
referencia de evidencia.

`promote` acepta un documento cerrado
`{schemaVersion:1, candidateId, baselineId, seeds:[u64..],
measurements:{evaluator:"recorded-v1", scores:{<candidateId>:{<seed>:score}},
health:{<candidateId>:bool}}, policy:{minSamples, minMeanDelta, minWinRate},
evidenceRef}`. `seeds` son semillas pareadas explicitas, enteros seguros no
negativos, unicas y <= 10000; por cada semilla se exige score del candidato
y del baseline en ese orden (`scores` admite hasta 20000 entradas, finitas
en [0,1]); `health` exige exactamente una asercion booleana indexada por
candidato y debe corresponder al candidato promocionado. La politica se
valida (`minSamples` > 0, `minMeanDelta` finito, `minWinRate` en [0,1]) y el
calculo es determinista: `candidateMean`, `baselineMean`, `meanDelta` y
`winRate` (solo cuentan victorias estrictas
`candidateScore > baselineScore`; un empate no es victoria). Todos los
umbrales deben pasar: muestra insuficiente, delta medio bajo o win rate
bajo producen `passed:false` con `failures[]` descriptivos (no error). El
baseline debe ser el candidato activo y distinto del candidato. Con
`--apply`: una comparacion fallida persiste la evaluacion como
`promotion_rejected` sin mover el activo; una comparacion aprobada con la
asercion sana promueve (`promoted`, actualiza `active.json`); una
comparacion aprobada con la asercion no sana no cambia el activo y registra
`promotion_rolled_back` (`healthCheckStatus:"unhealthy"`, `failures` con
"post-promotion health check returned false"). La evidencia de salud se
guarda como snapshot `{schemaVersion:1, evaluator:"recorded-v1",
candidateId, assertedHealthy, sha256}` con el SHA-256 del snapshot canonico
sin el campo `sha256`.

`rollback --evidence-ref REF` restaura el candidato activo antes del ultimo
cambio de activacion (la activacion inicial no tiene candidato previo y
falla con `INVALID_STATE`) y audita la transicion `rollback` con el
`candidateId` restaurado, `priorCandidateId` y la referencia de evidencia;
un segundo rollback revierte el primero.

`registry` devuelve `{store, active, candidates, audit, summary}` tras
verificar cada registro de candidato y la cadena de hash del audit
(`prevHash`/`hash` por entrada; genesis de 64 ceros): cualquier byte
manipulado, entrada de audit malformada o puntero activo que no coincida
con el historial falla con `EVAL_MALFORMED`; la contencion del lock usa
`EVAL_LOCKED`. Los documentos de entrada se leen con el lector CLI acotado
(1 MiB; `--input` fuera del proyecto emite `INPUT_OUTSIDE_PROJECT`). Ejemplo
canonico: `eval/promotion-example.json`.

### rule * - ciclo de vida de reglas del overlay local

```text
scopegrain rule list --project PATH
scopegrain rule show ID --project PATH
scopegrain rule propose --project PATH --input FILE [--id ID] [--apply]
scopegrain rule approve ID --project PATH --revision N [--apply]
scopegrain rule archive ID --project PATH --revision N [--apply]
scopegrain rule import --project PATH --from FILE [--apply]
```

`list`/`show` leen todas las capas (canonica, montada, local) con el
`status`/`origin` resuelto. `propose` prepara el archivo de entrada
como `rules/local/<id>.md` con `Status: Proposed` — los borradores
nunca entran en paquetes. `approve`/`archive` cambian el marcador de
ciclo de vida solo en reglas LOCALES (las canonicas y montadas estan
fijadas), detras de un CAS `--revision` sobre el conteo de mutaciones
de la regla que reporta `rule show` — una regla creada fuera del store
arranca en revision 0. `approve` solo acepta `proposed` (archive es
terminal); `archive` acepta cualquier estado no archivado. Con
workspace ligado el kernel del journal ademas prueba `previousHash`;
el fallback sin workspace es una escritura verificada por hash de un
solo escritor (procesos concurrentes pueden competir por el ultimo
rename). Toda mutacion queda en `state/rules-journal.jsonl`; los
verbos mutantes previsualizan sin `--apply` como en el resto. Los ids
de reglas locales son slugs en minusculas — un `Foo.md` creado a mano
aparece en `rule list` pero sus mutaciones fallan `INVALID_ID` (el
overlay acepta el archivo, el store no).

`import` es un importador unidireccional: lee un archivo de
instrucciones dentro del proyecto (AGENTS.md, `.cursorrules`, ...),
lo segmenta por encabezados markdown y prepara cada seccion como
borrador `Status: Proposed` con `origin.source: imported` en
`rules/local/`. El texto importado es dato — nunca se ejecuta ni se
escribe de vuelta al origen. Reimportar es idempotente: contenido
byte-identico se omite (`unchanged`); un id ocupado por contenido
distinto o en colision con el catalogo se omite (`conflict`), nunca
sobreescribe. Tope de 32 secciones por archivo.

## Configuracion global, version, progreso de olas y VantaDB L3

### `--version` / `-v` / `-V` / `-h`

```text
scopegrain --version
scopegrain -h
```

Imprime `{name, version, node}` desde el `package.json` instalado (sin
conflicto con `vantadb setup --version X`). `-h` es alias de `--help`.
Los tres alias de version (`--version`, `-v`, `-V`) no aceptan argumentos
extra: `--version junk` es `INVALID_ARGS` en vez de degradar a la tabla
global de ayuda, y solo se reconocen en la primera posicion del argv.

### config path / config show / config set

```text
scopegrain config path
scopegrain config show
scopegrain config set --input FILE [--apply]
```

Gestiona defaults globales opcionales de onboarding del usuario en
`~/.config/scopegrain/config.json` (o `$XDG_CONFIG_HOME/scopegrain/config.json`
o `$SCOPEGRAIN_USER_CONFIG`; `"none"` o vacio lo desactiva). Solo admite
`locale`, `hosts`, `methodology` y `versioning`. Rechaza permisos, comandos
de verificacion y rutas de proyecto. Precedencia estricta:
`workspace > --answers > repo-signals > user-global > policy-defaults`.
Un workspace ya inicializado nunca hereda ni mezcla cambios globales en runtime.

### plan create: brief de planificación por miembro

Las entradas V3 de `tasks[]` aceptan, además de los campos forward de tarea,
`premortem` (string), `stopConditions` (array de strings no vacíos),
`cynefin`, `riskRegister` (`risk` con `likelihood`/`impact` opcionales,
`mitigation` y `trigger`), `gateJustification`, `verifiedEvidence` e
`isItNow` (strings no vacíos). Son metadatos del miembro del plan: se
validan y persisten en el registro JSON del plan, pero no se copian al
registro de la tarea generada. Cuando el miembro declara `effort` y
`estimate.appetite`, `plan create` exige `appetite >= effort` usando el
orden `hours < day < days < weeks`.

La capa de dirección añade `waveOrder` a nivel plan y `wave`/`lane`,
`origin` (`original|residual`) y `blocking` (`owner-decision`) a nivel
miembro, más `aggregateRisk`, `closeContract` y `standingAuthorizations` a
nivel plan. Las olas declaradas ordenan cohortes y las lanes marcan canales
seriales de coordinación; el DAG de dependencias sigue mandando. Las
autorizaciones son referencias auditables de evidencia owner, no permisos
ejecutables. Un `blocking` owner-decision pendiente bloquea de forma dura la
entrada a ACT. `closeContract` aplica `verification=required` desde EVALUATE
en adelante y `outcome=required`/revisión independiente en ACCEPT/CLOSE; los
requisitos free-text siguen declarativos. `plan next KEY --waves` devuelve
`{declared, derived}` con ambas vistas; sin `--waves` conserva la salida
legacy `{tasks}`. Cada entrada de miembro mantiene el mismo vocabulario de
`status` (`ready|blocked|active|closed|triaged|abandoned`) y la misma lista
`blockedBy` de claves de plan, pero el status ahora sale del predicado
único de preparación: un miembro que el DAG por sí solo llamaría `ready` y
una decisión del owner, el triage del miembro, el stall o una compuerta de
metodología deniegan se informa `blocked` con una lista aditiva
`reasons` (es un cambio de contrato, no solo campos nuevos).

### plan doc (proyección markdown derivada)

```text
scopegrain plan doc --project PATH KEY
```

Regenera `<plansDir>/<KEY>.plan.md` desde el registro JSON del plan y los
registros vivos de sus miembros. El nombre `.plan.md` evita sobrescribir un
documento manual `<KEY>.md`. La proyección incluye resumen de triage
`do/defer/skip/blocked`, agregados `uphill/downhill` y una sección por
miembro con contrato, evidencia verificada, riesgos e iteraciones (`steps`).
Es idempotente (`changed:false` si no cambia) y el JSON sigue siendo la
fuente autoritativa. `planDocs` marca estas entradas con `generated:true` y
`planKey`.

### routing declarativo de agentes

El archivo de proyecto `.scopegrain/policy/agent-routing.json` tiene la
forma `{schemaVersion:1, defaultModelTier?, modelEscalation?,
modelPresets?, agentModels?, tierModels?,
rules:[{id?, match:{keyPrefix?, backlog?, modelTier?}, agentRole?,
requiredCapabilities?, modelTier?}]}`. Los mapas de lanes de modelo son
opcionales y aditivos: `modelPresets:{nombre:{extends?, model?, variant?,
chain?}}` compone por herencia (ancestro < hijo; ciclos y referencias
colgantes fallan cerrado), `agentModels:{rol:{preset?, model?, variant?,
chain?}}` y `tierModels:{fast|standard|reasoning:{...}}` referencian un
preset o declaran la lane inline (nunca `model` y `chain` a la vez; una
lane de rol/tier debe resolverse a modelo escalar o cadena). La lane
resuelta (`effectiveModelLane`, o `null` sin configuracion) sigue
rol > tier y queda como dato: una `chain` ordenada no la ejecuta ningun
host por campo. Cada regla exige al menos una
condición y un destino; todas las condiciones declaradas deben coincidir y
la primera regla coincidente gana. `keyPrefix` se compara con el slug completo, el slug sin el
prefijo numérico `NNN-`, `planKey` e id; `backlog` y `modelTier` son igualdad exacta. El paquete de workflow
expone la resolución en `taskRouting.agentRouting`: un match aporta
`effectiveAgentRole` y capacidades base aditivas; sin match conserva el rol
declarado o el default del orquestador (`fallback`) y nunca inventa uno.
`effectiveModelTier` se resuelve por regla → tarea → `defaultModelTier`;
`modelEscalation` es advisory sobre fallos trailing idénticos de verificación
(un paso de tier por umbral, o escalado humano en el tier máximo) y nunca
reintenta, muta la tarea ni bypassa puertas del owner. Es declarativo: no
ejecuta agentes ni implica que el host tenga esa capacidad.

### plan run (persistencia de olas)

```text
scopegrain plan run --project PATH KEY [--apply]
```

Sin `--apply` devuelve la agenda determinista de olas más la vista previa de
checkpoint y estado de reanudacion (`resume`). Con `--apply` persiste
atomicamente un checkpoint acotado (max 50) en
`<paths.state>/plan-runs/<KEY>.json` bajo lock verificado para reanudar
corridas multi-tarea interrumpidas.

### plan continue (driver de continuacion entre turnos)

```text
scopegrain plan continue --project PATH KEY [--apply]
```

Decision determinista de continuacion entre turnos para un plan, equivalente
al `loop-goal` del host sin bucle embebido: lee el checkpoint de run-state y
los registros vivos de miembros y responde si la campana puede avanzar y que
iteracion viene despues. Sin `--apply` es solo lectura; con `--apply`
persiste un checkpoint de run-state acotado y avanza el registro acotado de
continuacion en `<paths.state>/plan-continuations/<KEY>.json` bajo lock
verificado. Salida: `{plan, decision, reason, next, gate, halt, budgets,
checkpoint, continuation, applied}`.

- `decision:"continue"` indica la siguiente iteracion (`next.prompt:
  "iteration-loop"`, `next.task` y `next.tasks` listos o activos); el
  host/scheduler repite la invocacion una vez por turno mientras continue.
  El harness decide y registra; nunca despacha agentes ni ejecuta trabajo.
- Para en `decision:"stop"` con `reason` estable: `halted` (kill switch
  `hooks halt`, tanto `block` como `require-gate`), `plan-completed`,
  `plan-failed`, `plan-empty`, `plan-complete`, `stalled`/`abandon`/
  `needs-human` (miembro en `STALL` segun su `fallback.onFail`, Gate V),
  `gate-v-pending` (bloqueo `owner-decision` pendiente), `approval-pending`
  (aprobacion pendiente del plan, de un miembro o de su spec/design),
  `budget-exhausted`, `no-progress` (limite de estancamiento) o `blocked`/
  `gate-check-failed` (fail-closed).
- Presupuestos: `plan.budget` sobre los defaults de
  `policy/operation-limits.json` (`maxIterations`, `maxRecordedOperations`,
  `maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes`);
  `budgets.exhausted` lista las medidas agotadas. Solo se contabilizan ticks
  registrados por el driver, nunca llamadas nativas del host.
- Sin bucles infinitos ni efectos duplicados: una decision de parada no
  escribe estado y se repite identica; el limite de sin-progreso es
  `min(maxConsecutiveFails declarado, 2)` y corta invocaciones repetidas
  sobre la misma firma de progreso. No tiene tool MCP (CLI-only).

### plan status (estado derivado)

```text
scopegrain plan status --project PATH KEY
```

Estado del plan derivado de los estados de sus tareas miembro — read-only,
nada se persiste. Devuelve `{status, percent, done, total, counts,
activeTasks, members}`. La taxonomia, por precedencia: `empty` (sin
miembros), `failed` (algun ABANDON — fallo terminal del plan tal como fue
declarado), `completed` (todos CLOSE o con disposicion terminal
`discarded|cancelled|icebox|future|deferred`), `blocked` (algun STALL),
`active` (alguno en RESEARCH/ACT/VERIFY/COLLATERAL/EVALUATE/REVIEW/ACCEPT),
`partial` (terminados mezclados con pendientes sin nada en curso), `draft`
(todo PLAN). `counts` es un histograma por estado con cubos `dropped`
(disposicion) y `unreadable`; `activeTasks` lista los miembros en curso.
`GET /api/plans/:key/status` expone lo mismo mas `runState`, y la
proyeccion `plans`/`plan` incluye `derivedStatus` junto al `status`
grueso previo (sin cambios para compatibilidad).

### plan validate (validacion estructural read-only)

```text
scopegrain plan validate --project PATH KEY
```

Informe read-only en modo collect: un plan con defectos devuelve
`valid:false` con la lista completa de `issues` en vez de lanzar (solo una
clave malformada es `INVALID_VALUE`). Devuelve `{valid,
issues[{code,message,task?,dependency?,cycle?}],
checks{uniqueKeys,uniqueTaskIds,dependsOnResolvable,acyclic,wavesCoherent},
topologicalOrder, derivedWaves, declaredWaveOrder, derivedStatus,
readiness{ready,blocked[{key,blockedBy}]}, unreadableMembers,
delegatedChecks}`. Los ciclos y la coherencia de waves declaradas se
delegan a los validadores existentes del solver; la integridad referencial
de enlaces de registros (`relations`/`goalIds`) se declara delegada a la
tarea 289 y aparece en `delegatedChecks`. Los miembros ilegibles se exponen
en `unreadableMembers` sin invalidar por si solos.

### plan merge-step (integracion tras review)

```text
scopegrain plan merge-step --project PATH KEY --task UUID [--branch NAME] [--integration-branch NAME] [--pr] [--apply]
```

Mergea la rama de una tarea a la rama de integracion del plan
(`integration/<KEY>`, creada desde el merge-base si no existe) en un
worktree temporal desechable —el checkout canonico queda intacto— y
corre el comando de verificacion declarado en el registro de la tarea
(o los aprobados del verify-store) sobre el arbol mergeado. Exige
review aprobado vigente en el registro: sin review o sin comando de
verificacion no mergea (`MERGE_STEP_REQUIRES_REVIEW_APPROVED` /
`MERGE_STEP_NO_VERIFY_COMMAND`). Si los tests fallan, revierte al head
pre-merge exacto y deja el commit descartado en la evidencia; un
conflicto aborta el merge. Preview por defecto, una tarea por
invocacion, nunca push; `--pr` solo abre PR si la rama ya esta en
origin y hay `gh`. Semantica completa en `references/merge-train`.

### plan preview (radiografia pre-ejecucion)

```text
scopegrain plan preview --project PATH KEY
```

Vista previa read-only de un plan almacenado — nada se persiste
(`mode:"preview"`). Compone las lecturas existentes en una sola salida
JSON estable: `derivedStatus`+`percent` (misma taxonomia que
`plan status`), `readiness` (counts por estado mas listas
ready/blocked/active/closed/triaged con `blockedBy`), `waves` y
`unscheduled` del solver, `orderingRisks` (`unreadable`, `unschedulable`,
`triage-block` — miembro bloqueado detras de un miembro triado,
transitivamente —, `abandon-block` — miembro bloqueado permanentemente
detras de un miembro ABANDON, transitivamente: el solver nunca lo agenda
(queda en `unscheduled` con su `blockedBy`) y el riesgo nombra al
abandonado; no hay waiver en este modelo de lectura — el owner
dispone/abandona el dependiente o replantea — y `scope-overlap` — miembros
paralelos en la misma ola que declaran regiones de escritura solapadas,
con la misma regla de contencion que los hooks preAction), riesgos
`owner-decision` pendientes, `waveReadiness` para cohortes declaradas,
`governance` (`aggregateRisk`, `closeContract`, `standingAuthorizations`,
`budget`; las posturas machine-checkable de `closeContract` se aplican
en transiciones, mientras requisitos free-text, riesgo agregado y referencias
de autorización siguen declarativos) y `tokenEstimate` (estimador
`utf8-bytes/4` sobre el documento del plan mas cada registro de tarea
miembro legible). Si algun miembro no se puede
leer, `readiness` degrada a `{degraded, counts}` y `waves`/`unscheduled`
salen `null` en vez de fallar — el riesgo `unreadable` lo registra.
`scopegrain_plan_preview` expone el mismo resultado via MCP.

### plan update (gobernanza de planes owned)

```text
scopegrain plan update --project PATH KEY --input FILE [--apply]
```

Parche de gobernanza dirigido sobre un plan **owned** probado (con
cadena `plan-ownership`): es la superficie que desbloquea los bloqueos
duros de gobernanza sin reescribir el documento completo a mano. El
fichero de entrada declara `{expectedRevision, resolveBlocking?,
declareBlocking?, closeContract?}`; la clave del plan es siempre el
argumento posicional `KEY` (un fichero con `key` propia se rechaza).
`resolveBlocking:[{memberKey,resolution}]` pasa un blocking
owner-decision pendiente a `resolved` (resolucion obligatoria);
`declareBlocking:[{memberKey,blocking:{reason,decisionRef?,since?}}]`
declara un blocking pendiente nuevo sobre un miembro libre;
`closeContract` (objeto o `null`) reemplaza la postura de cierre del
plan. Sin `--apply` devuelve el documento exacto que se almacenaria
(`mode:"dry-run"`) sin escribir nada; con `--apply` commitea por el
mismo CAS journalizado de `update` (revision +1, espejo de membresias
refrescado). La validacion es tipada y compartida con el core y MCP:
un parche rechazado (`INVALID_OWNED_PLAN_INPUT`, `REVISION_MISMATCH`)
deja el plan byte-identico, sin op de journal. Reglas de monotonicidad
de gobernanza, aplicadas tambien al `update` generico del store: un
blocking no se borra (se resuelve), un blocking resuelto no se reabre
ni se reescribe, y las posturas machine-checkable del `closeContract`
(`verification`/`outcome` en `required`, `review` en
`independent-required`) no pueden debilitarse — declararlas o
endurecerlas si esta permitido. Los planes legacy sin probar nunca se
adoptan (`OWNED_PLAN_NOT_FOUND`). `scopegrain_plan_update` expone la
misma superficie via MCP (`apply:true` commitea; por defecto dry-run).

### plan conclude (retrospectiva de cierre)

```text
scopegrain plan conclude --project PATH KEY [--partial] [--report] [--apply]
```

Retrospectiva de cierre del plan. Sin `--apply` devuelve la vista previa
(`mode:"preview"`) con el resumen y `wouldWrite`. Si algun miembro no esta
en estado terminal (CLOSE/ABANDON/disposicion terminal) falla con
`PLAN_NOT_TERMINAL` salvo `--partial`. Con `--apply`: escribe una entrada
`outcomes` por miembro terminal no registrado antes (CLOSE->`ok`,
ABANDON->`fail`; los miembros con disposicion `dropped` no generan
outcome — fueron desechados, no fallaron), una linea `activity`
(`kind:"plan-conclusion"`) con el resumen, un artifact `report` opcional
con `--report`, y un registro acotado (max 50) en
`<paths.state>/plan-conclusions/<KEY>.json` bajo lock verificado.
Idempotente: una segunda llamada sin cambios devuelve `mode:"noop"` con
el mismo resumen y cero escrituras; si cambia el estado de algun miembro
solo se escriben los outcomes nuevos (los miembros ya registrados no se
duplican).

### structure refresh

```text
scopegrain structure refresh --project PATH [--config REL] [--apply]
```

Refresco explicito y acotado del indice estructural: realiza primero un
chequeo barato stat-only y devuelve `mode: "noop"` sin releer archivos cuando
el indice ya esta fresco. Si esta obsoleto o ausente, previsualiza sin `--apply`
y reconstruye/persiste atomicamente con `--apply`. `context` permanece
estrictamente read-only y reporta `refreshPolicy: "explicit"` (salvo la
cache opt-in de `--structure-debounce`, ver arriba).

### vantadb sync-persona

```text
scopegrain vantadb sync-persona --project PATH [--limit N] [--timeout MS] [--apply]
```

Proyeccion opt-in L3 hacia `l3/sg-persona-<scopeHash>`: lee unicamente capturas
con ownership probado de categoria `preference` o `decision` desde `.scopegrain`
(autoridad unica), las proyecta idempotentemente con readback y nunca adopta
archivos no probados (`skippedUnproved`). Vista previa sin `--apply`.
