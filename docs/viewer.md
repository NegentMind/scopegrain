# Visor (bloque G)

Visor local **solo lectura por defecto; 3 editores UI opt-in y 1 PUT catálogo solo-API** para los stores de Scopegrain. Dos piezas:

- `src/api/` - una API JSON solo-localhost sobre los stores configurados
  (`node:http`, cero dependencias, solo lectura por defecto; las unicas
  escrituras son cuatro PUT opt-in acotados: documentos del catalogo —ruta
  solo-API—, campos seguros de la configuracion del proyecto, datos
  gobernados del proyecto y defaults de onboarding de la configuracion global
  del usuario, ver mas abajo). La interfaz usa tres editores opt-in
  (configuracion del proyecto, configuracion global y datos); el PUT de
  catalogo no tiene editor UI y es solo-API.
- `viewer/` - un paquete autocontenido Vite + React + TypeScript +
  Tailwind + shadcn/ui que renderiza los datos de la API.

La API expone lo que ya existe en disco a traves de los getters del core
y las ubicaciones de los stores. No adopta archivos, no ejecuta comandos
ni activa hosts. El opt-in explicito `--allow-write` habilita un
canal de escritura acotado (la edicion de documentos del catalogo,
descrita abajo), `--allow-config-write` habilita el editor gobernado
de la configuracion del proyecto (campos seguros, vista previa y CAS),
`--allow-data-write` el editor gobernado de datos del proyecto
(context.md del owner, notas que se suplantan y campos semanticos de
tarea) y `--allow-global-config-write` el editor gobernado de la
configuracion global del usuario (defaults de onboarding; nunca la
configuracion de un workspace); sin ellos, la API sigue siendo
estrictamente GET. Es una
superficie de conveniencia local, no un host de produccion: no hay
autenticacion mas alla del bind a loopback (y, en modo escritura, el
token por arranque descrito abajo), no hay modelo multi-usuario
ni TLS. No exponer el puerto.

## Ejecucion

```powershell
scopegrain view --project PATH [--host 127.0.0.1|::1] [--port N] [--allow-write] [--allow-config-write] [--allow-data-write] [--allow-global-config-write] [--no-reload]
```

Auto-recarga (por defecto): la API corre en un hilo Worker con su
propio registro de modulos — el supervisor vigila el arbol `src/` del
install root (fingerprint stat-only, ~1.5s de intervalo) y respawna el
worker cuando cambia, asi que un proceso `view` largo nunca sirve
codigo desfasado (validadores viejos contra records nuevos, rutas
recien añadidas devolviendo 404). El bind y el puerto caminado se
conservan entre respawns y el resultado reporta `reloadMode:
"supervised"`. `--no-reload` desactiva el supervisor para embedders y
tests que gestionan el ciclo de vida del proceso a mano; con el, la
API corre in-process como antes. `GET /api/health` expone `startedAt`,
`stamp` (fingerprint vivo del arbol), `stale` (cambio desde el arranque
— accionable solo en modo manual) y `reloadMode` para que el visor
pueda avisar o refrescar datos.

`--allow-write` (opt-in): habilita `PUT /api/catalog/:kind/:id`, la
edicion acotada del archivo proyectado de una entrada del catalogo. El
body es `{content, expectedSha256}`: `expectedSha256` debe igualar el
sha256 de los bytes actuales del archivo (CAS; divergencia → 409
`WRITE_CONFLICT`) y `content` comparte el tope de bytes de los documentos
(`maxDocumentBytes`; exceso → 422 `DOCUMENT_TOO_LARGE`). La escritura es
atomica (temp exclusivo + fsync + rename dentro del configDir, sin
symlinks) y, al aplicarse, el pin `sha256` de la entrada se actualiza en
`catalog.json` (o `mounted-catalog.json` para entradas de bundles) para
que el snapshot siga verificando. El siguiente `update` reporta el
archivo como divergente del catalogo de instalacion: las ediciones nunca
se revierten solas; `update --reconcile` es el revert explicito del
owner. Sin el flag, PUT responde 403 `WRITE_DISABLED`.

`--allow-config-write` (opt-in, independiente del anterior): habilita la
edicion gobernada de la configuracion del proyecto desde la vista Sistema.
No es un editor libre de JSON: el catalogo de campos es CERRADO y lo
define `src/core/config-edit.mjs`:

- Editables: `locale` (`es`|`en`), `intake.mode`
  (`off`|`capture`|`suggest`|`auto`) y cada clave declarada de `paths`
  (`plans`, `tasks`, `reports`, `research`, `decisions`, `memory`,
  `state`, `reviews`, `strategy`, `avance`, `specs`, `wiki`,
  `references`, `scratch`).
- Excluidos y declarados en la propia respuesta: `hosts`
  (integraciones), `versioning`, `methodology`, `verification`,
  `discovery`, `project.name`, `project.root`, `catalog.selection`
  (el preset debe resolverse contra el catalogo montado antes de
  persistirlo), `schemaVersion`, y las claves de workspace, journal e
  integridad (no son campos de `config.json`; sus stores tienen sus
  propios comandos gobernados).

Cada valor pasa por los validadores reales de la config (`validateLocale`,
`validateIntake`, las reglas de destino y solapamiento de `paths` y la
validacion completa del objeto con `validateConfigObject`): un valor
invalido, una clave desconocida o un campo fuera del catalogo falla con
error tipado y no escribe nada. El flujo es preview y luego apply:

- `PUT /api/config` con `{field, value}` -> `{mode:"dry-run", current,
  proposed, digest, changed, ...}`; no escribe.
- `PUT /api/config` con `{field, value, expectedDigest}` -> aplica solo si
  el sha256 de los bytes actuales del fichero coincide (CAS; si no, 409
  `WRITE_CONFLICT`) y devuelve `{mode:"applied", previous, current,
  digest, backup}`.

La escritura toma un lock verificado exclusivo, guarda una copia de los
bytes previos en `<paths.state>/config-backups/` (nunca sobrescribe un
respaldo existente) y reemplaza el fichero de forma atomica (temporal
exclusivo + fsync + rename) re-serializando el JSON con el mismo formato
que escribe `init` (2 espacios y salto de linea final). La API en
ejecucion conserva el contexto del arranque: un cambio de rutas surte
efecto al reiniciar `view` (o en la siguiente invocacion de la CLI). Sin
el flag, PUT responde 403 `WRITE_DISABLED`.

`--allow-data-write` (opt-in, independiente de los anteriores): habilita
la edicion manual gobernada de datos del proyecto desde la vista Sistema.
Igual que el editor de configuracion, no es un editor libre: el catalogo es
CERRADO y lo define `src/core/data-edit.mjs`:

- `context-md`: el contenido de `<configDir>/context.md`, el fichero de
  conocimiento persistente del OWNER. Se edita solo por accion explicita
  del owner: la vista previa devuelve el diff linea a linea actual ->
  propuesto y el `digest` (sha256 de los bytes vivos; `null` si el fichero
  no existe), y aplicar exige ese digest como CAS, guarda un respaldo en
  `<paths.state>/data-backups/` y escribe con lock verificado + temporal
  exclusivo + fsync + rename. Un context.md que es symlink, no es fichero
  regular, excede el limite de documento o no es UTF-8 valido falla con
  error tipado y nunca se reescribe.
- `note`: no muta ninguna nota. Las notas son solo-añadir, asi que una
  correccion es un ALTA de nota nueva con un enlace `supersedes` a la
  existente (conserva sus etiquetas y cubre las areas del workspace). La
  valida el mismo store de notas (`createNoteStore`), incluido el escaneo
  de secretos 446 y la comprobacion de que el objetivo sigue siendo una
  nota probada; el CAS es el digest canonico de la nota suplantada.
- `task-disposition`, `task-priority`, `task-backlog` y `task-meta` (por id
  de tarea): pasan por `updateTaskMeta` (CAS sobre la revision, historial y
  validacion de la forma de tarea). `task-meta` acepta solo las claves
  cerradas `backlog`, `priority`, `severity`, `type`, `effort`, `source`,
  `dependsOn` y `goalIds`. Asignar un backlog con nombre mantiene la
  congelacion de la tarea 400 (requiere una referencia a decision
  registrada en `source`).

Excluidos y declarados en la propia respuesta: estado y ciclo de vida,
evidencia/verificacion/review, contrato y demas campos de contenido,
pasos y notas de tarea, `estimate`/`relations`/`analysis`/
`dataClassification`/`budget` dentro de `task-meta`, journal, workspace,
identidad, reglas activas, cualquier borrado, capturas, documentos del
catalogo y la configuracion (tienen sus propios canales gobernados), y el
ciclo de vida del propio context.md (mover, renombrar o borrar).

El flujo es preview y luego apply sobre la misma ruta:

- `PUT /api/data` con `{field, target?, value}` -> `{mode:"dry-run",
  mechanism, current, proposed, diff|..., digest|revision, changed, ...}`;
  no escribe nada.
- `PUT /api/data` con el mismo body mas UN token CAS (`expectedDigest`
  para `context-md`/`note`, `expectedRevision` para las tareas) ->
  `{mode:"applied", ...}`. Un token obsoleto es 409
  `WRITE_CONFLICT`/`REVISION_MISMATCH` y no escribe; el body es cerrado
  (claves desconocidas 400) y no se aceptan los dos tokens a la vez.

Sin el flag, PUT responde 403 `WRITE_DISABLED`.

`--allow-global-config-write` (opt-in, independiente de los anteriores):
habilita la edicion gobernada de la configuracion global del usuario
(defaults de onboarding en `~/.config/scopegrain/config.json`,
`$XDG_CONFIG_HOME/scopegrain/config.json` o `SCOPEGRAIN_USER_CONFIG`;
`none` la desactiva) desde la vista Sistema. No es un editor libre de
JSON: el catalogo CERRADO vive en `src/core/global-config-edit.mjs`,
valida con `validateUserConfig` y NUNCA lee ni escribe la configuracion de
un workspace. Editables: `locale`, `hosts` (lista no vacia de hosts
conocidos sin duplicados), `methodology` y `preferences.style` /
`preferences.model`. Excluidos y declarados: `schemaVersion`,
`versioning`, `analytics.projects`, rutas/workspace y toda clave no
permitida por el contrato (verificacion, aprobaciones, journal, catalogo,
personal). La escritura usa CAS sobre el sha256 de los bytes actuales
(sha256 de bytes vacios si el fichero no existe), lock verificado,
respaldo en `<paths.state>/global-config-backups/` y temporal exclusivo +
rename. Flujo preview/apply en `PUT /api/global-config`:
`{field, value}` -> `{mode:"dry-run", current, proposed, digest, changed,
...}` sin escribir; con `expectedDigest` -> `{mode:"applied", previous,
current, digest, backup, ...}`. Sin el flag, PUT responde 403
`WRITE_DISABLED`; si la configuracion global esta deshabilitada, la API
declara `available:false` y responde 403 `USER_CONFIG_DISABLED`.

Con cualquiera de los cuatro opt-ins de escritura, el PUT exige ademas el
token aleatorio por arranque en la
cabecera `X-Scopegrain-Write-Token` (BAJA-1 de la auditoria 425): sin
cabecera responde 403 `WRITE_TOKEN_REQUIRED` y con un token incorrecto
403 `WRITE_TOKEN_INVALID`; en ambos casos no se escribe nada, y el CAS
sigue aplicando tras el chequeo. Como lo obtiene cada cliente: la SPA lo
pide same-origin en `GET /api/write-token` antes de previsualizar o
guardar (ese
endpoint pasa la misma guarda Host/Origen loopback y nunca concede
CORS, asi que una pagina de otro puerto loopback no puede leerlo); un
cliente no-SPA lo toma del campo `writeToken` del JSON de arranque por
stdout de `view`, o de `api.writeToken` en el handle de
`createApiServer` — el mismo valor en los tres canales, estable durante
toda la vida del proceso `view` (los respawns supervisados no lo
rotan). Modelo de amenaza: el token detiene a paginas del navegador en
otros puertos loopback (p. ej. un dev server ajeno) que dispararan el
PUT a ciegas apoyandose solo en la guarda de origen; un proceso local
no-navegador puede leer el endpoint o el JSON de arranque, pero ya
tiene acceso directo a los archivos en disco. Sigue sin ser
autenticacion multiusuario: el bind a loopback continua siendo la
frontera.

Cotas propias del servidor (BAJA-3): timeout de cabeceras 10 s,
timeout de request 30 s, keep-alive 5 s y maximo 64 conexiones
(constantes `SERVER_*` en `src/api/server.mjs`), en lugar de los
defaults de Node (60 s / 300 s / sin limite) pensados para servidores
publicos; un cliente loopback legitimo completa en milisegundos, y un
cliente atascado o en goteo lento deja de ocupar el socket a esos
plazos. Sin cambio de shapes de respuesta.

`view` inicia la API de loopback y, cuando el build del visor se
distribuye con el paquete (`viewer/dist`), lo monta en el mismo origen:
`/` sirve la SPA con fallback a `index.html` para rutas de cliente, los
assets con hash bajo `/assets/` son inmutables en cache y los escapes
por traversal se rechazan. Sin un build presente, la API sola sigue
respondiendo bajo `/api`. Al arrancar, `view` avisa en su JSON de salida
por stdout (`viewerBuild.status` y, si falta el build o `viewer/src` es
más nuevo que `viewer/dist/index.html`, un campo `warning` con el comando
exacto `npm run build:viewer`); el aviso nunca bloquea la API ni
construye nada automáticamente.

Iniciada desde el modulo:

```js
import { createApiServer } from './src/api/server.mjs';

const api = createApiServer({
  project: 'C:/path/to/project',   // explicit project root (required)
  config: '.scopegrain/config.json', // optional project-relative override
  host: '127.0.0.1',               // default; loopback only
  port: 7731,                      // default; 0 = ephemeral
});
const { host, port } = await api.listen();
// ... await api.close();
```

`createApiServer` resuelve el contexto de forma anticipada, de modo que
un proyecto o config invalido falla antes de que el socket se abra. El
host debe ser el literal `127.0.0.1` o `::1`; `localhost`, `0.0.0.0`,
`::` y cualquier otro nombre lanzan `INVALID_HOST` antes del binding. El
binding de workspace usado por los endpoints de journal y captures es el
mismo grant de todas las areas que usa el CLI local.

Visor (desarrollo):

```powershell
cd viewer
npm install
npm run dev          # http://127.0.0.1:5173, /api proxied to the API
```

El dev server de Vite proxea `/api` a `VITE_API_TARGET` (por defecto
`http://127.0.0.1:7731`), de modo que no se necesita ni se concede CORS.
`npm run build` hace typecheck (`tsc --noEmit`) y emite `dist/`; `npm
run typecheck` ejecuta solo el gate de tipos.

## Endpoints

Todas las respuestas son JSON. Los errores usan `{error:{code,message}}`
con el status HTTP correspondiente: `*_NOT_FOUND` 404,
`INVALID_*`/`UNKNOWN_*`/`PATH_OVERLAP`/`PATH_COLLISION`/`RESERVED_PATH`/
`OUTSIDE_ROOT` 400, `*_MALFORMED`/`*_DRIFT`/
`DOCUMENT_TOO_LARGE` 422, `SCOPE_DENIED`/`WRITE_DISABLED`/
`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID`/`USER_CONFIG_DISABLED` 403,
`*_CONFLICT`/`WORKSPACE_STALE` 409, cualquier otra cosa 500. El codigo
desnudo `MALFORMED` (UTF-8 invalido en un worklog) tambien es 422. Metodos
no-GET sobre cualquier ruta devuelven 405 (PUT al endpoint del catalogo
sin `--allow-write`, a `/api/config` sin `--allow-config-write`, a
`/api/data` sin `--allow-data-write` o a `/api/global-config` sin
`--allow-global-config-write`, devuelve 403 `WRITE_DISABLED`);
rutas desconocidas
404; parametros de query desconocidos 400.

| Endpoint | Payload |
| --- | --- |
| `GET /api/health` | `{status, api, schemaVersion, serverTime, startedAt, stamp, stale, reloadMode}` |
| `GET /api/workspace` | resumen del proyecto, descriptor de workspace (o `null` cuando no esta enrolado), conteos de stores, areas |
| `GET /api/tasks?limit=&offset=&order=` | resumenes de tareas + `malformed[]` + `total` (registros validos paginables) + `truncated`/`scanTruncated` |
| `GET /api/tasks/:id` | registro de tarea completo (`contract`/`authorContext` truncados) |
| `GET /api/tasks/link-suggest` | aristas candidatas no registradas (huecos del DAG de plan, títulos similares): `{sourceId, targetId, kind, reason, evidence, sourceRevision, sourceTitle, targetTitle}` - solo lectura, se aplican con `task link --apply`; la vista Mapa las lista |
| `GET /api/tasks/:id/doc` | documento de tarea renderizado (`<paths.tasks>/<uuid>.md` via `task doc`) o `doc: null` |
| `GET /api/plans` | planes + readiness por tarea (o `readinessError`) + `malformed[]`; paginacion opt-in `?limit=&offset=` con `total`/`truncated`/`scanTruncated` (sin params, lista completa legacy) |
| `GET /api/plan-docs` | listado de archivos de plan (`<paths.plans>/*.md`: nombre, bytes, updatedAt); paginacion opt-in `?limit=&offset=` con `total`/`truncated` (has-next-page) y `scanTruncated` (cap de escaneo, 501) separados; sin params, lista completa escaneada |
| `GET /api/plan-docs/:name` | contenido de un archivo de plan (slug `*.md` acotado al dir de planes) |
| `GET /api/plans/:key` | documento de plan + readiness + olas (`waves`) + progreso persistido (`runState`); fallos derivados por seccion en `readinessError`/`wavesError`/`runStateError` (el detalle abre igualmente) |
| `GET /api/plans/:key/status` | estado derivado del ciclo de vida + `runState` (`runStateError` si el registro de corrida no se puede leer) |
| `GET /api/graph/files?limit=&offset=` | grafo Meta→Plan→Tarea cruzado con el índice estructural: rutas declaradas (`scope`, `steps[].files`) y registradas (`files` en progress/activity) por tarea; `indexed:null`/`matched:null` marcan datos ausentes, `index.present:false` sin índice; `scanTruncated` siempre `false` (la lista de tareas no tiene cap de escaneo; paridad de shape con `plans`); un worklog con UTF-8 invalido responde 422 `MALFORMED` |
| `GET /api/artifact-docs?kind=` | documentos `.md` sueltos por tipo (dirs canónicos + legacy `.scopegrain/<kind>/`): nombre, título, status, fecha, bytes; `truncated`/`total` cuando el escaneo por directorio supera 501 |
| `GET /api/artifact-docs/:kind/:name?dir=` | contenido de un documento de artefacto (slug `*.md` acotado a los dirs del tipo); `dir` opcional (uno de los dirs del tipo, de la entrada del listado) desambigua nombres iguales en dirs canónico/legacy; sin `dir`, primera coincidencia |
| `GET /api/artifacts?kind=&limit=&offset=&order=` | `kind` requerido, uno de `spec design migration report research decision lesson handoff review` |
| `GET /api/artifacts/:kind/:id` | documento de artefacto (`body` truncado) |
| `GET /api/journal/operations?limit=&offset=&order=&archived=` | resumenes de operaciones: `state`, `eventCount`, `sourceKinds`, `recordIds`; `archived=1` lista `journal/archive/operations` en lugar de las vivas (otro valor: 400 `INVALID_QUERY`) |
| `GET /api/journal/operations/:id` | intent completo con eventos + recibo de recuperacion + `commitConfirmedAt` (instante de confirmacion del commit, `null` si el registro no lo trae) |
| `GET /api/journal/pending?limit=&afterSequence=` | eventos confirmados/preparados sin ack remoto (outbox del journal) paginados por cursor de secuencia: `{pending, nextAfterSequence}`; la vista Diario los lista con conteo cargado (`+` si hay mas paginas) |
| `GET /api/journal/operations/:id/events/:eventId/snapshot` | contenido acotado del snapshot de un evento, resuelto solo dentro del journal por `(operationId, eventId)` y verificado por hash (`readJournalSnapshot`): `{content, contentType, encoding, truncated, bytes, servedBytes, maxBytes=262144}`; pasado el cap sirve un prefijo con `truncated:true` y los totales reales; JSON/UTF-8 como `utf8`, binario como `base64` `application/octet-stream`; ids malformados 400 `INVALID_ID`, evento/operacion desconocidos o de otra operacion 404 `JOURNAL_NOT_FOUND`, ref fuera de `journal/snapshots` 422 `JOURNAL_SNAPSHOT_REF_INVALID`, blob alterado 422 `JOURNAL_SNAPSHOT_MISMATCH`; la vista Diario lo muestra bajo demanda en el detalle de la operacion |
| `GET /api/captures?limit=&offset=&order=` | `status` por captura + `ownershipConfirmed` + registro acotado o error; la vista Propuestas filtra por `category` sobre lo cargado (las propuestas de regla son capturas con `category='rule'`) |
| `GET /api/notes?q=&limit=` | notas probadas del proyecto (mismo lector del core que la CLI, `createNoteStore`): `{notes:[{id,title,body,bodyTruncated,tags,createdAt,scope:{areaIds}}], malformed[], truncated}`; `q` opcional busca sin distinguir mayúsculas en título/cuerpo/etiquetas (vacío → 400 `INVALID_QUERY`), `limit` 1..500 (defecto 200) y `truncated` declara el corte; `body` acotado a 16384 caracteres con `bodyTruncated` como única señal. Solo lectura: no existe ruta de escritura |
| `GET /api/memory?log=&tail=&archives=` | worklogs JSONL (`lessons`, `outcomes`, `progress`, `activity`) con lectura acotada: `{log, entries, malformed}`; `archives=1` incluye los segmentos archivados; un worklog con UTF-8 invalido responde 422 `MALFORMED` (no 500) |
| `GET /api/goals` | metas del proyecto + tareas vinculadas y porcentaje de avance; `truncated` (bool) y `tail` (1000) declaran si la ventana leida cubre `goals.jsonl` |
| `GET /api/metrics` | agregados por estado/backlog/prioridad/tipo/disposicion y verificacion; `outcomes` terminales (cobertura, reworks, duracion, estTok, tokens reales) y `sessionConsumption` declarado; cuando el proceso servidor recibio el catalogo de superficie de la CLI, anade `surfaceUsage` (el mismo informe de `metrics --usage`: ventana, cobertura, `cli`/`mcp`/`unknown` y limites) |
| `GET /api/reports` / `GET /api/reports/:name` | snapshots `<stamp>-status.json` guardados por `report save`, donde `<stamp>` es el instante ISO canonico con `:`/`.` → `-` de ancho fijo (`AAAA-MM-DDTHH-MM-SS-SSS-Z`); solo los stamps que son fechas reales son snapshots, asi que el orden por nombre es cronologico por construccion. Otros `.json` co-residentes en `paths.reports` (artefactos UUID `kind=report`, volcados de evidencia) se cuentan en `foreignCount`, nunca como `malformed`; `malformed` queda para corrupcion real de un snapshot (`*-status.json` no regular, nombre que no es un stamp CLI valido — p. ej. `zzz-status.json` — o JSON ilegible) |
| `GET /api/sessions` / `GET /api/sessions/:id` | sesiones acotadas + `resumeContext` (tarea vinculada, presupuesto, comando de reanudacion) |
| `GET /api/approvals` / `GET /api/approvals/:id` | cola HITL de aprobaciones y detalle con respuestas/scope/digest |
| `GET /api/catalog` | catalogo de recursos del workspace y verificacion por hash |
| `GET /api/catalog/:kind/:id` | cuerpo del archivo proyectado de una entrada (confinado al configDir, acotado, `sha256` incluido); resuelve aliases; `writable` indica si PUT esta habilitado para este doc. `?locale=xx` sirve la variante de `resources/i18n/<locale>/<entry.path>` cuando existe (solo lectura, `writable:false`); `doc.locale` en la respuesta indica el idioma servido |
| `PUT /api/catalog/:kind/:id` | edicion del archivo proyectado, solo con `--allow-write` y la cabecera `X-Scopegrain-Write-Token`: `{content, expectedSha256}` → `{kind,id,path,sha256,applied}`; CAS 409 `WRITE_CONFLICT`, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID` |
| `GET /api/config` | catalogo CERRADO de campos editables de la configuracion del proyecto con su valor vigente, `digest` (sha256 de los bytes actuales), `writable` (si el servidor arranco con `--allow-config-write`) y `excluded[]` (campos peligrosos declarados con su razon); solo lectura |
| `PUT /api/config` | edicion gobernada de un campo del catalogo, solo con `--allow-config-write` y la cabecera `X-Scopegrain-Write-Token`: `{field, value}` → preview `{mode:"dry-run", current, proposed, digest, changed}` sin escribir; `{field, value, expectedDigest}` → `{mode:"applied", previous, current, digest, backup, changed}` con CAS 409 `WRITE_CONFLICT`; campo/valor invalido 400, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID` |
| `GET /api/global-config` | catalogo CERRADO de defaults de onboarding globales del usuario: `path`, `source` (`env`/`xdg`/`default`/`disabled`), `available`, `exists`, `digest` (sha256 de los bytes actuales; sha256 de vacio si no existe; `null` si esta deshabilitada), `writable` (si el servidor arranco con `--allow-global-config-write`), campos editables (`locale`, `hosts`, `methodology`, `preferences.style`, `preferences.model`) con su valor vigente y `excluded[]` declarado; nunca lee ni escribe la configuracion de un workspace; solo lectura |
| `PUT /api/global-config` | edicion gobernada de un campo del catalogo global, solo con `--allow-global-config-write` y la cabecera `X-Scopegrain-Write-Token`: `{field, value}` → preview `{mode:"dry-run", current, proposed, digest, changed}` sin escribir; `{field, value, expectedDigest}` → `{mode:"applied", previous, current, digest, backup, changed}` con CAS 409 `WRITE_CONFLICT`; campo/valor invalido 400, 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID`/`USER_CONFIG_DISABLED`, 422 config global malformada o demasiado grande; un workspace nunca se modifica |
| `GET /api/data` | catalogo CERRADO de datos editables (campos, mecanismo por campo - `digest` o `revision` -, opciones, claves cerradas de `task-meta`), estado actual de context.md (existencia, bytes, digest, contenido acotado) y `excluded[]` declarado con su razon; `writable` indica si el servidor arranco con `--allow-data-write`; solo lectura |
| `PUT /api/data` | edicion gobernada de UN campo del catalogo, solo con `--allow-data-write` y la cabecera `X-Scopegrain-Write-Token`: `{field, target?, value}` → preview sin escribir; con `expectedDigest` (context.md/nota) o `expectedRevision` (tarea) → aplica bajo CAS. 403 `WRITE_DISABLED`/`WRITE_TOKEN_REQUIRED`/`WRITE_TOKEN_INVALID`, 400 campo/valor/body invalido, 409 conflicto o revision obsoleta, 422 context.md malformado o demasiado grande |
| `GET /api/write-token` | token por arranque exigido por los PUT opt-in (`{writeToken}`, mismo valor que el campo `writeToken` del JSON de arranque); sin ningun opt-in de escritura (`--allow-write`, `--allow-config-write`, `--allow-data-write`, `--allow-global-config-write`) → 403 `WRITE_DISABLED` |
| `GET /api/rules` | indice de reglas (snapshot, mounted y overlay local): `{id, status, origin, category, activation, enforcement, path}` hidratado desde bytes verificados; una regla cuyo meta falla cerrada sale en `malformed` con su codigo - nunca fabrica un status. El panel Reglas de la vista Catalogo lo muestra y enlaza las propuestas a la bandeja Propuestas |
| `GET /api/verify` | comandos de verificacion descubiertos y aprobados |
| `GET /api/vantadb` | estado de enrolamiento VantaDB (sin spawnear binario) |
| `GET /api/workflow` | maquina de estados canonica y transiciones permitidas |
| `GET /api/repo?limit=` | estado de GitHub de solo lectura via `gh`: PRs, issues y ejecuciones de workflows con sus agregados (`prsOpen`, `issuesOpen`, `runsFailing`, `runsInProgress`, último run) y `errors[]` declarados por comando; `limit` 1..100 (defecto 30) acota cada sección; `available:false` cuando `gh` no está instalado; sin `gh api`, sin escrituras y sin exponer tokens |

`outcomes.estTok` (por tarea terminal) declara `estimatedTokens`, `estimator`
(`utf8-bytes/4`), `basis` (`latest-snapshot-bytes`), `documents` y
`supersededSnapshots`: suma los bytes de la ultima version verificada de
cada documento del journal (clave `sourceKind:recordId`) en lugar de
contar cada snapshot, de modo que N commits del mismo registro no inflan
la cifra; `documents` es cuantos documentos distintos cubre la ventana y
`supersededSnapshots` cuantos snapshots quedaron reemplazados (eventos
menos documentos). El valor estimado queda por debajo del que producia la
base anterior (`snapshot-bytes`) y sigue siendo una heuristica local,
nunca el conteo del tokenizer del anfitrion. El agregado `outcomes.estTok`
de `GET /api/metrics` resume esas estimaciones como `total` y `p50`.

`surfaceUsage` (opcional) solo aparece cuando el servidor `view` arrancó
desde la CLI con el catálogo de superficie disponible: es el mismo
informe de `metrics --usage` sobre la ventana por defecto, derivado solo
de señales ya registradas (worklogs, decisiones de gate y operaciones del
journal), sin telemetría nueva ni escrituras. Una fila a cero significa
ausencia de señal atribuida, no desuso probado; `limits` declara los
sesgos de atribución conocidos. Los embedders que llaman a
`createApiServer` sin catálogo conservan el payload anterior sin la
clave.

Valores de `state` de las operaciones del journal: `committed`,
`prepared` (sin confirmar), `abandoned`. Valores de `status` de
capturas:

| status | significado |
| --- | --- |
| `proved` | sidecar canonico + operacion committed de dos eventos + bytes actuales iguales al snapshot |
| `drifted` | los bytes fuente actuales difieren del snapshot probado (`CAPTURE_SOURCE_CHANGED`) |
| `unconfirmed` | la operacion propietaria no esta committed (`CAPTURE_NOT_COMMITTED`) |
| `unproved` | no se encontro prueba de ownership (`CAPTURE_NOT_FOUND`) |
| `malformed` | la prueba o el registro fallo la validacion (`CAPTURE_MALFORMED`) |
| `error` | cualquier otro fallo de lectura |

### Notas

`GET /api/notes` expone la mitad de lectura del store de notas probadas
(`<paths.memory>/notes`, el mismo `createNoteStore` que usa
`scopegrain note create`): cada nota sale como
`{id, title, body, bodyTruncated, tags, createdAt, scope:{areaIds}}`, con
`malformed[]` para ficheros no probados (nunca adoptados) y `truncated`
cuando `limit` corta la página.

- `q` (opcional): búsqueda de texto sin distinguir mayúsculas sobre
  título, cuerpo y etiquetas. Un `q` vacío o en blanco es 400
  `INVALID_QUERY`, no una lista completa silenciosa.
- `limit` (opcional): 1..500, defecto 200. Igual que en el resto de listas,
  un valor fuera de rango o no numérico es 400 `INVALID_QUERY`.
- `body` se acota a 16384 caracteres (`maxBodyChars`) con el marcador
  `[truncated by api]`; `bodyTruncated` es la señal para el cliente.
- Requiere workspace enrolado (404 `WORKSPACE_NOT_FOUND`). Esta ruta es
  solo lectura: corregir una nota es el campo `note` de `PUT /api/data`
  (alta con `supersedes`, nunca mutacion) cuando el servidor arranca con
  `--allow-data-write`; la creacion ordinaria sigue en la CLI/MCP.

El panel «Notas» de la vista Memoria consume este endpoint con un buscador
con debounce, la lista de notas (título, extracto del cuerpo, etiquetas,
fecha e id copiable) y estados de vacío/carga/error. No añade una vista de
navegación nueva.

## Limites

- `limit` por defecto es 200, maximo 500; `offset` es un entero no
  negativo. `order` es `asc` o `desc` (defecto `desc` = mas reciente
  primero) en las listas paginadas por fecha (`tasks`, `artifacts`,
  `journal/operations`, `captures`, `checklists`, `reports`, `sessions`,
  `approvals`): el orden se aplica antes de paginar y las entradas sin
  fecha conocida quedan siempre al final. Los checklists exigen
  timestamps canonicos (`...sssZ`, el mismo round-trip que tasks y
  sessions): un registro con timestamp no canonico (offset `+02:00`,
  sin milisegundos) cae en `malformed[]` en vez de ordenarse por fecha
  en silencio.
- Los escaneos de `plan-docs`, `journal/operations` y `reports` se
  limitan a 501 entradas: en ellas, `truncated` significa que hay una
  pagina siguiente alcanzable por `limit`/`offset` y `scanTruncated` que
  el escaneo mismo fue capado (hay registros inalcanzables por offset).
  Las listas de stores JSON (`tasks`, `artifacts`, `captures`,
  `checklists`, `sessions`, `approvals`) enumeran todos los registros
  `.json` del store — los ficheros no-registro (p. ej. los `.md` de
  tarea) no consumen escaneo — y paginan sobre la lista completa:
  `scanTruncated` es `false` y `truncated` marca exactamente la pagina
  siguiente alcanzable; `tasks` expone ademas `total`. `artifact-docs`
  no pagina: su `truncated` marca el cap de escaneo y `total` conserva
  el conteo real de nombres.
- Toda respuesta truncada se declara en la UI: sufijo junto a la cifra
  afectada o nota de ventana; ningun texto recortado por registro se
  presenta como completo (`bodyTruncated`, `titleTruncated`,
  `contractTruncated`, `authorContextTruncated`, `summaryTruncated`,
  `textTruncated`, `docTruncated`, `filesTruncated`).
- El `body` de artefactos se trunca en 16384 caracteres con
  `[truncated by api]` y un flag `bodyTruncated`; el `summary` de
  capturas en 4096; `contract`/`authorContext`/`title` de tareas en
  2048.
- Las entradas malformed se exponen en `malformed[]` (`file` + `{code,
  message}`), nunca se descartan silenciosamente - mismo contrato que
  `listTasks`.
- URIs de request de mas de 4096 bytes devuelven 414. Los bodies de
  request solo se leen en los canales PUT opt-in (catalogo, configuracion
  y datos): JSON acotado a
  `maxDocumentBytes` mas un pequeño margen de envoltura (exceso → 422);
  el resto de los requests nunca lee body.

La API solo lee dentro de las rutas de store configuradas
(`paths.tasks/plans/reports/research/decisions/memory/state`); ningun
acceso dinamico al filesystem se deriva del input del request mas alla
de la validacion UUID/slug.

## No objetivos

- Sin escrituras salvo los canales opt-in acotados de edicion de
  documentos del catalogo (`--allow-write`), de campos seguros de la
  configuracion del proyecto (`--allow-config-write`), de datos gobernados
  del proyecto (`--allow-data-write`) y de defaults de onboarding de la
  configuracion global del usuario (`--allow-global-config-write`, que
  nunca toca un workspace); nada mas muta. Sin acciones de
  recuperacion, envio de acks ni previews.
- Sin autenticacion, autorizacion ni aislamiento multi-usuario. El bind
  a loopback es todo el limite de acceso; la API no es un host de
  produccion.
- Sin websockets ni push - el visor hace polling/refresco.
- Sin adopcion de archivos plausibles: las lecturas pasan por los mismos
  getters estrictos y pruebas de ownership que el CLI; los datos
  almacenados malformed emergen como errores, no como conjeturas.
- Los endpoints con scope de workspace (`journal`, `captures`) devuelven
  `WORKSPACE_NOT_FOUND` (404) en proyectos no enrolados;
  `/api/workspace` sigue respondiendo con `workspace: null`.

## Capacidades de la interfaz (que puede y que no puede hacer el usuario)

El visor es **de solo lectura por defecto** (loopback-only, sin autenticacion): las unicas escrituras son los editores gobernados de la configuracion del proyecto, de la configuracion global del usuario (defaults de onboarding) y de datos del proyecto en la vista Sistema, y solo cuando la API arranca con `--allow-config-write`, `--allow-global-config-write` o `--allow-data-write`; la edicion de recursos del catalogo se hace desde la CLI. Soporta cambio inmediato de idioma **Español / English** en la barra superior (paridad 100%) y tema claro/oscuro/sistema.

### Que SI puede hacer el usuario en las 19 vistas

| Vista | Qué inspecciona y qué acciones ofrece |
|---|---|
| **Resumen (`Summary`)** | Cockpit del día: abiertas por estado, bloqueadas, esperando aprobación, salud, actividad reciente y planes; identidad del proyecto y conteos de stores. |
| **Dominios (`Domains`)** | Vista compacta de cada dominio con accesos directos: tareas, planes, metas, gobierno, sesiones, aprobaciones, diario, artefactos, propuestas, memoria, informes, mapa, métricas, catálogo y sistema. |
| **Tareas (`Tasks`)** | Filtrado combinado por texto, estado, backlog, prioridad, tipo y disposicion; detalle completo de contrato, ruta/metodologia (`request`, `authorization`, `understanding`, `uncertainty`, `risk`, `continuity`, `evidence`), verificacion, review, pasos, dependencias, notas, historial y documento Markdown. |
| **Tablero (`Board`)** | Kanban derivado de los registros por estado del ciclo de vida: columnas por estado, tarjetas acotadas por columna y propuesta de movimiento validada contra las transiciones permitidas (la propuesta imprime el comando; el visor no escribe). |
| **Planes (`Plans`)** | Planes semanticos DAG (estado, porcentaje, `specId`/`designId`, `appetite`, `cynefin`, readiness por tarea, dependencias, olas ejecutables con chips clickeables hacia cada tarea, progreso persistido `runState` con checkpoints) y lectura Markdown de archivos `*.md` de planes. |
| **Metas (`Goals`)** | Metas abiertas/logradas/descartadas, horizonte, barra de progreso y listado interactivo de tareas enlazadas a cada meta. |
| **Gobierno (`Governance`)** | Tarea activa, constitucion del proyecto y checklists del revisor con el estado de cada item (icono + palabra, nunca solo color). |
| **Sesiones (`Sessions`)** | Sesiones acotadas con presupuesto de operaciones, detalle con panel de contexto y reanudacion (`resumeContext`: tarea vinculada, barra de uso/restante, referencias `plan`/`spec`/`design`, ultimo evento y comando exacto de `session resume`). |
| **Aprobaciones (`Approvals`)** | Cola HITL de aprobaciones por digest, estado, rutas acotadas e historial de respuestas/revocaciones. |
| **GitHub (`Repo`)** | Estado del repositorio leido con `gh` en solo lectura: PRs (número, título, estado, autor, rama y enlace), issues (estado, etiquetas, autor), ejecuciones de workflows (estado/conclusión, rama, evento, fecha) y agregados; errores por sección declarados en lugar de silenciados. Sin escrituras, sin `gh api` y sin tokens. |
| **Diario (`Journal`)** | Operaciones del journal (`committed`/`prepared`/`abandoned`), eventos, hashes y recibos de recuperacion. |
| **Artefactos (`Artifacts`)** | Pestanas por tipo (`spec`, `design`, `migration`, `report`, `research`, `decision`, `lesson`, `handoff`, `review`), tanto registros JSON con bindings como documentos Markdown renderizados. |
| **Propuestas (`Proposals`)** | Notas de captura selectiva con estado de prueba de ownership (`proved`, `drifted`, `unconfirmed`, `unproved`, `malformed`) y scopes. |
| **Memoria (`Memory`)** | Worklogs JSONL (`progress`, `lessons`, `outcomes`, `activity`) con trazabilidad a commits y tareas: en `progress` cada fila muestra la tarea, el outcome archivado al CLOSE (`approve` u otro veredicto) y el resumen, y panel «Notas» de solo lectura con búsqueda sobre las notas probadas del proyecto. |
| **Informes (`Reports`)** | Snapshots historicos guardados con `report save`. |
| **Mapa (`Map`)** | Embudo de ciclo de vida C0 (`PLAN → ACT → VERIFY → COLLATERAL → EVALUATE → REVIEW → ACCEPT → CLOSE` + `RESEARCH`/`STALL`/`ABANDON`) y mapa SVG de dependencias entre tareas. |
| **Metricas (`Metrics`)** | Distribuciones por estado/backlog/prioridad/tipo/disposicion, tasas de cierre/verificacion y uso de superficie (solo lectura) cuando la API lo entrega. |
| **Catalogo (`Catalog`)** | Inventario de recursos proyectados (comandos, agentes, skills, reglas, referencias, prompts, perfiles) e integridad por hash. Solo lectura: muestra y busca cada recurso; para editar, localiza el archivo con `scopegrain catalog show` y edítalo desde la CLI. |
| **Sistema (`System`)** | Guia rapida del operador humano, maquina de estados en vivo, enrolamiento VantaDB, comandos de verificacion aprobados/descubiertos y, con la API opt-in, el editor gobernado de la configuracion del proyecto (campos seguros con vista previa y confirmacion; los campos peligrosos se listan como no editables), el editor gobernado de la configuracion global del usuario (solo defaults de onboarding permitidos por el contrato, sin tocar workspaces; lo excluido se declara) y el editor gobernado de datos del proyecto (context.md del owner con diff, correccion de notas por `supersedes`, disposicion/prioridad/backlog/metadatos de una tarea; todo con vista previa, CAS y confirmacion, y lo no editable declarado). |

### Que NO puede hacer desde la interfaz (y su comando equivalente)

| Accion mutante | Por que no esta en la UI | Comando CLI / MCP equivalente |
|---|---|---|
| Crear o transicionar tareas | Toda transicion exige CAS, evidencia y gates de metodologia | `scopegrain task create` / `scopegrain task transition` |
| Crear planes o guardar checkpoints de olas | Las escrituras requieren `--apply` explicito | `scopegrain plan create --apply` / `scopegrain plan run KEY --apply` |
| Responder aprobaciones HITL | Las respuestas se vinculan por digest de contenido y actor explicito | `scopegrain approval answer --apply` |
| Aprobar o ejecutar comandos de verificacion | Ejecucion manual con lista blanca explicita, nunca desde navegador | `scopegrain verify approve --apply` / `scopegrain verify run ID` |
| Activar hosts, hooks, VantaDB o recuperar journal | Operaciones privilegiadas del workspace | `host activate`, `hooks install`, `vantadb setup`, `journal recover` |
| Editar hosts, versioning, metodologia o JSON libre de configuracion | Fuera del catalogo cerrado del editor: nunca se escribe un documento JSON arbitrario | `scopegrain init` (reconfiguracion) o edicion manual revisada |
| Cambiar el estado/ciclo de vida o la evidencia de una tarea, borrar datos del proyecto, o mover/renombrar/borrar `context.md` | El editor de datos solo toca el catalogo cerrado y nunca ofrece transiciones ni borrado: la evidencia esta ligada al digest de aprobacion y las transiciones pasan por sus gates | `scopegrain task transition`, `verify`, el flujo de review, o la edicion manual revisada del owner |

## Capturas y recorrido grabado

Capturas verificadas en navegador real (Chromium 1440×900, 0 errores de consola/red, 0 overflow en escritorio y movil):

> **Pendiente de recaptura:** estas imagenes de `docs/assets` (y el
> recorrido en video) son anteriores al rediseno del viewer del
> 2026-12-16 y no muestran el sistema visual «grano» ni las 19 vistas
> actuales. Se conservan como referencia historica hasta recapturarlas en
> navegador; no se han borrado.

- Video recorrido completo (EN + ES): [`assets/viewer-walkthrough.webm`](assets/viewer-walkthrough.webm)
- Espacio de trabajo (ES): ![Workspace ES](assets/viewer-workspace-es.png)
- Tareas y detalle (ES): ![Tareas ES](assets/viewer-tasks-es.png)
- Metas y tareas vinculadas (ES): ![Metas ES](assets/viewer-goals-es.png)
- Sesion y panel de contexto/reanudacion (EN): ![Sessions EN](assets/viewer-session-detail-en.png)
- Grafo de ciclo de vida y dependencias (EN): ![Graph EN](assets/viewer-graph-en.png) — el grafo es la estructura; la vista se llama Mapa.

## Estructura del visor

```text
viewer/
  src/lib/api.ts       cliente tipado de la superficie API usada por el visor
  src/lib/i18n.ts      diccionarios EN/ES con paridad 100%
  src/lib/useApi.ts    hook de carga/error/refresco
  src/components/ui/   componentes shadcn/ui
  src/components/      StatusBits, ErrorBoundary, Markdown, PlansCard, viz,
                       ProjectConfigEditor (editor opt-in de configuracion),
                       ProjectDataEditor (editor opt-in de datos)
  src/views/           19 vistas (Summary, Domains, Tasks, Board, Plans,
                       Goals, Governance, Sessions, Approvals, GitHub,
                       Journal, Artifacts, Proposals, Memory, Reports, Map,
                       Metrics, Catalog, System)
```
