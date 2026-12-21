# Ciclo de vida del producto

El bloque de ciclo de vida (`src/core/lifecycle.mjs`) completa la superficie
operativa del harness: `init` crea, `doctor` diagnostica, y este modulo
cubre adoptar, actualizar, respaldar, restaurar y desinstalar. Cada verbo
expone una vista previa de solo lectura (`prepare*`) y, cuando aplica, una
operacion mutante (`apply*`) de semantica create-only.

Reglas comunes:

- Las vistas previas no escriben, no crean directorios y no reservan
  identificadores. Un `prepare` nunca es prueba de que el estado siga igual.
- Cada `apply` vuelve a ejecutar su `prepare` internamente y reverifica
  bytes, destinos y hashes inmediatamente antes de mutar.
- Nada existente se sobrescribe ni se fusiona: los destinos ocupados son
  conflictos reportados, y toda escritura publica via tmp+hardlink
  create-only en `applyPlan` (con fallback `wx` en filesystems sin
  hardlinks; preflight completo y rollback de solo lo creado). Dos
  excepciones documentadas y acotadas: la accion `managed` de `update`
  reescribe in-place solo la region `SCOPEGRAIN:BEGIN..END` de un archivo
  que opto por ella, y `update --reconcile` reescribe archivos divergentes
  demostrablemente generados (unlink + `wx`, mismo preflight) — nunca
  contenido ajeno.
- Las rutas se validan con `assertDestination`/`resolveInside`: sin
  absolutas, unidades, UNC, `..`, prefijos reservados
  (`.git`/`node_modules`/`legacy`/`.opencode`) ni ancestros enlazados. Los
  enlaces simbolicos nunca se siguen; se reportan y se omiten.
- Las entradas son objetos cerrados; claves desconocidas producen
  `LIFECYCLE_INVALID_INPUT`. La config se clona antes de usarse.
- `ctx` es el resultado de `resolveContext`: `{projectRoot, configPath,
  configDir, config}`.

## adopt

`prepareAdopt(projectRoot, options?)` detecta un proyecto ya inicializado y
reporta lo que adoptar vincularia. No existe `applyAdopt`: la adopcion no
escribe nada.

```js
{
  mode: 'dry-run', projectRoot, configRel, config,
  workspace, journalState, status, issues
}
```

- `configRel` es la config resuelta (`.scopegrain/config.json`);
  `options.config` fuerza una ruta explicita.
  Sin config valida queda en `null` con un issue (`CONFIG_NOT_FOUND`,
  `MALFORMED_JSON`, `CONFIG_VERSION`, ...).
- `config` resume `{name, locale, hosts, methodology, paths}` cuando la
  config carga.
- `workspace` resume `{rel, workspaceId, revision, areas}` cuando existe
  enrolamiento valido; la ausencia es neutral (el enrolamiento es opt-in),
  un descriptor malformado es un issue.
- `journalState`: `absent` (sin directorio journal), `idle`, `active`
  (head con `activeOperation`), `attention` (head malformado, head
  ausente con historial, o el journal no es directorio) o `unknown` cuando
  la config no carga y las rutas son indeterminables.
- `status`: `adoptable` o `attention`. La adopcion nunca reinicializa:
  para inicializar un proyecto sin config se usa `init`.

## update

`prepareUpdate(ctx, {installRoot?}?)` reconstruye el plan de archivos
generados por el harness (plantillas, politicas, recursos del catalogo,
fragmentos de anfitriones) conservando los bytes en disco de
`config.json`/`discovery.json`, y clasifica cada archivo:

| accion | significado |
| --- | --- |
| `create` | destino ausente; puede crearse |
| `noop` | bytes identicos a los generados (o region administrada identica) |
| `managed` | destino divergente cuya region `SCOPEGRAIN:BEGIN..END` puede refrescarse in-place — la unica escritura no create-only del codebase, confinada a la region delimitada por marcadores que el archivo opto por llevar; jamas toca bytes de usuario fuera de ella |
| `conflict` | destino distinto, enlace, directorio o colision interna |

`applyUpdate(ctx, {installRoot?, reconcile?}?)` crea solo los `create` y
refresca las regiones `managed` (relee bajo el mismo lstat de
clasificacion, rechaza enlaces/no-regulares, aborta si los marcadores
desaparecieron a mitad del apply y escribe via temp exclusivo + rename);
los `conflict` se reportan y nunca se sobrescriben. `config.json` se
reporta y queda fuera del conjunto generado: la configuracion es del
proyecto, no un recurso refrescable. La excepcion es el re-pin de
`discovery` que `--reconcile` ejecuta tras refrescar el arbol: reescribe el
bloque `discovery` (y puede normalizar claves opcionales al serializar la
config cargada) sin tocar el resto de ajustes del owner. Un destino que aparece entre la
vista previa y el apply aborta todo con `PLAN_CONFLICT`. A diferencia de
`applyActivation` en [hosts](native-hosts.md), que es todo-o-nada,
`update` aplica parcialmente: los `create` viables se escriben aunque
coexistan `conflict` reportados.

Con `reconcile:true` (`update --reconcile`), el preview marca cada
`conflict` con `reconcile:true|false` y el apply reescribe SOLO los
archivos divergentes bajo una raiz generada por el harness. Las raices
no son una lista copiada a mano: se derivan del propio plan, como los
directorios de primer nivel de todo archivo generado anidado (el
directorio de la config —`.scopegrain/` o el configurado— y cualquier
subdirectorio proyectado que el generador emita). La reescritura replica
el flujo manual: unlink del archivo divergente y recreacion con `wx`
exclusivo via `applyPlan`, con su preflight completo y rollback de solo
lo creado.

Reconcile nunca toca el contenido de `config.json` salvo el bloque
`discovery` del re-pin (aunque viva bajo la raiz generada),
archivos de nivel raiz (`AGENTS.md`, `CLAUDE.md` y cualquier destino sin
directorio padre), destinos que son enlaces o directorios, colisiones
internas del plan y cualquier cosa no producida por el generador. Cuando
la config vive en la raiz del proyecto, los archivos generados de nivel
raiz (`instructions.md`, `discovery.json`, `task-contract.md`) tampoco
son reconciliables: en la raiz no hay forma de distinguir lo generado de
lo ajeno. El resultado del apply reporta `reconciled` (con el motivo
original del conflicto) junto a los `conflict` restantes.

Con `reconcile:true` el preview y el apply incluyen ademas `repin`:
`{status, fingerprint, files}` con `status` `preview` (dry-run), `applied`,
`noop` o `error` (con `reason` y `partialWrites` si el fallo ocurrio a
mitad). Es la misma operacion quirurgica de `init --repin`: conserva
`verification.commands`, hosts, paths y el resto de ajustes, y solo
reescribe discovery; como serializa la config cargada, claves opcionales
ausentes pueden materializarse con su default. Un `error` no revierte los
archivos ya reconciliados por `update`.

Con `reconcile:true` el preview y el apply incluyen ademas una seccion
`hostBridges`: los destinos host *aplicables* (`.claude/`, `.devin/`,
`.agents/`, `.opencode/`, `.codex/`...) viven fuera de las raices
generadas que posee el plan de init, asi que el reconcile los evalua en
una segunda pasada — re-deriva el conjunto que `host activate` escribiria
para cada host configurado y cada surface declarada, y juzga cada destino
contra disco con el mismo modelo de seguridad. Solo un archivo regular
divergente cuyos bytes nuevos son demostrablemente generados se reescribe
(unlink + `wx`): los merge targets (`kind` en `MERGE_KINDS` —
agent-declaration, mcp), los destinos globales o reservados y los
archivos mantenidos a mano siempre quedan `conflict`. Los destinos
`pending` (ausentes) se reportan pero nunca se crean: la primera
activacion sigue siendo una decision explicita de `host activate`. Cuando
varias surfaces generan bytes distintos para un destino, la reescritura
exige un unico mejor candidato con evidencia de bytes en otros destinos;
un empate o cero evidencia se reporta como divergente-no-reconciliable
para `host activate --surface` o revision manual. El reporte
`hostBridges` expone `{files, counts, conflicts, errors}` (mas
`reconciled` en el apply).

## Area scratch del proyecto

`init` y `update --apply` crean, al aplicar, un area de trabajo propia del
proyecto en `paths.scratch` (default `.scopegrain/workspace`) con tres
subdirectorios fijos: `tmp/`, `logs/` y `scripts/`. El objetivo es que el
agente no use el TEMP global de la maquina para trabajo del proyecto: los
temporales viven dentro del arbol del proyecto, bajo su `.gitignore`, y
desaparecen con el. El layout interno es fijo (constantes del core); lo que
se configura es solo la ruta base.

La ruta es un `paths.*` mas: relativa al proyecto, contenida, sin solaparse
con las demas rutas ni con los archivos generados. Un proyecto que no la
declare carga con el default sin reescribir su config, y `update --apply`
recrea la estructura si falta. Un preview (init sin `--apply`, `update` sin
`--apply`) nunca crea nada: solo lista los directorios planificados.

### Convencion de limpieza

| Directorio | Quien lo escribe | Limpieza |
| --- | --- | --- |
| `tmp/` | el agente | desechable: el agente puede vaciarlo libremente al terminar una tarea o una sesion |
| `logs/` | el proyecto | del proyecto: se conserva salvo decision del owner (rotacion o limpieza manual) |
| `scripts/` | el proyecto | del proyecto: scripts auxiliares del owner; nunca se borran por inercia |

Que NO se pone en el area scratch: evidencia (vive en sus propios stores),
artefactos entregables (planes, tareas, informes, reviews), secretos ni
credenciales. Nada del area scratch se respalda (el backup la excluye) ni
se versiona (el `.gitignore` del directorio de config la ignora siempre,
con independencia de los flags de versioning).

La limpieza no tiene verbo CLI: es una operacion de sistema de archivos
sobre `tmp/`; `update --apply` recrea la estructura si se borro de mas.

## backup

`prepareBackup(ctx, {destination})` produce el manifiesto de exportacion:
el archivo de config, sus archivos hermanos `discovery.json` y
`catalog.json` (snapshot del catalogo) mas cada archivo regular bajo los
`paths.*` declarados que son fuente de backup (todos menos `scratch`, que
es efimero por contrato: incluye `state/` con `workspace.json`,
`journal/` y los sidecars de ownership), menos las exclusiones del
bundle plano descritas en el procedimiento de backup/restore del estado
(claves privadas de integridad y cache regenerable, siempre reportadas
en `issues[]`). Cada entrada lleva `{rel, sha256, bytes}`. Los
enlaces y archivos no regulares se omiten y se listan en `issues[]`;
nunca se siguen.

`destination` es obligatorio, relativo al proyecto y no puede solapar
(ancestro en cualquier direccion) la config ni ningun `paths.*` -- un
paquete dentro de una fuente escaneada se incluiria a si mismo
(`BACKUP_DESTINATION_OVERLAP`). Prefijos reservados, absolutas, unidades y
`..` se rechazan en el limite.

`applyBackup(ctx, {destination})` relee y rehashea cada fuente; una fuente
que cambio desde la vista previa se omite (`skipped`) antes que exportar
bytes bajo un hash obsoleto. Escribe create-only:

```text
<destination>/manifest.json        {schemaVersion:1, kind:'scopegrain-backup',
                                    createdAt, source:{configRel}, entries:[]}
<destination>/files/<rel>          arbol de contenido con rutas relativas
```

Un paquete previo o cualquier byte existente en el destino produce
`PLAN_CONFLICT` antes de escribir nada. El limite de entradas del arbol es
`MAX_MANIFEST_ENTRIES` (10000); excederlo produce `BACKUP_CAPACITY`.

## restore

`prepareRestore(projectRoot, bundleRel)` lee `manifest.json` del paquete
(esquema cerrado: `RESTORE_MANIFEST_MISSING`,
`RESTORE_MANIFEST_MALFORMED`, `RESTORE_ENTRY_INVALID`), verifica cada
payload `<bundle>/files/<rel>` contra su sha256 y clasifica:

| accion | motivo |
| --- | --- |
| `create` | destino ausente y payload verificado |
| `skip` | `payload-missing`, `payload-hash-mismatch`, `identical`, `self-referential` (entrada dentro del paquete) |
| `conflict` | destino existente con bytes distintos, enlace o no regular |

`applyRestore(projectRoot, bundleRel)` crea solo los `create`, escribiendo
los bytes verificados del payload. Los conflictos se reportan, nunca se
fusionan ni sobrescriben. Un destino que aparece entre la clasificacion y
la escritura aborta todo el lote con `PLAN_CONFLICT`.

### Procedimiento de backup/restore del estado operativo

El estado `.scopegrain/` puede ser copia unica local gitignored (tareas,
journal con hash-chain y planes en un solo disco). Este procedimiento usa
los verbos `backup`/`restore` existentes, sin formato nuevo: el bundle es
el directorio create-only con `manifest.json` (`schemaVersion: 1`,
`kind: 'scopegrain-backup'`, una entrada `{rel, sha256, bytes}` por
fichero) mas el arbol `files/<rel>`. La capa de backups cifrados (445, mas abajo)
envuelve este mismo bundle sin cambiar el formato interno del manifiesto,
y el bundle plano sigue restaurando igual.

Que respalda exactamente:

| Si (en el bundle) | Detalle |
| --- | --- |
| `config.json`, `discovery.json`, `catalog.json` | la config y sus dos archivos hermanos junto a ella |
| `paths.plans/` | planes (JSON) |
| `paths.tasks/` | tareas `*.json` y su espejo `*.md` |
| `paths.state/journal/` | operaciones, outbox, snapshots, `head.json`, `checkpoints.jsonl` |
| `paths.state/integrity/` publico | `journal-ed25519.pub`, `keys/<keyId>.pub` y `rotations/` — nunca la clave privada |
| resto de paths declarados | `reports/`, `research/`, `decisions/`, `memory/`, y en `state/`: `workspace.json`, sesiones, verify-runs, record-ownership |

Que NO respalda (siempre visible en `issues[]` o fuera del alcance):

- **Claves privadas de integridad** (`<state>/integrity/*.key`,
  `<state>/integrity/keys/*.key`): excluidas del bundle plano con
  `BACKUP_ENTRY_EXCLUDED` (`private-integrity-key`). Su custodia es
  separada y cifrada (445). Consecuencia escrita: un arbol restaurado
  sin la clave privada **verifica** su journal (la verificacion usa el
  keyring publico conservado: checkpoints, firmas y cadena de eventos),
  pero no puede firmar checkpoints nuevos ni rotar la clave hasta que el
  operador restaure la privada desde su custodia separada; sin ella, una
  clave nueva seria genesis separada y no continuaria la cadena anterior
  a efectos de confianza (ver [recuperacion del journal](journal-recovery.md)).
- **Cache regenerable** (`<state>/cache/`, `<state>/tmp/`): excluida con
  `BACKUP_ENTRY_EXCLUDED` (`regenerable-cache`).
- **Ficheros sobre el limite de documento** (`DOCUMENT_TOO_LARGE`): se
  omiten y se listan; el bundle no es copia bit a bit del arbol declarado.
- **Enlaces y no regulares**: omitidos y listados, nunca seguidos.
- **Snapshot generado fuera de los paths declarados**
  (`agents/`, `commands/`, `skills/`, `rules/`, `references/`,
  `prompts/`, `mcps/`, `policy/`, `profiles/`, `integrations/`,
  `instructions.md`, `task-contract.md` y los `AGENTS.md`/`CLAUDE.md`
  raiz): regenerable con `init`/`update`; no viaja en el bundle.
- **Fuera del bundle por diseno**: `verification/` (evidencia de verify
  runs re-ejecutable), `reviews/` de nivel superior, `drafts/`, `tmp*`,
  `dist-journal.jsonl`, `context.md` (conocimiento de sesion del owner,
  por maquina y gitignored a proposito: copiar aparte si se quiere
  conservar) y `vantadb.json` (ruta de binario por maquina).

Cuando y donde:

- **Destinos**: el verbo exige destino relativo dentro del proyecto
  (create-only y anti-solape), asi que el staging nace dentro:
  `.scopegrain/backups/<stamp>`. El procedimiento exige copiar ese
  directorio **fuera del disco del proyecto (fuera de C:)** de inmediato
  y borrar el staging in-repo tras verificar la copia; la unica copia
  nunca puede quedarse solo en C:.
- **Cadencia**: por evento, antes de cualquier cambio masivo de estado
  (migraciones de store, `update --reconcile`, limpiezas de disco), y de
  forma periodica en proyectos activos.
- **Rotacion** (por analogia con la propuesta de la tarea de higiene de
  disco, 382): conservar los 5 bundles mas recientes y todo bundle de
  menos de 90 dias, con techo de 10 copias externas; un bundle solo se borra
  con lista explicita aprobada por el owner, nunca por inercia.

Drill de restauracion (receta; ejecutada el 2026-12-11, cifras abajo):

```text
scopegrain backup --project . --to .scopegrain/backups/<stamp>          # preview: revisar issues
scopegrain backup --project . --to .scopegrain/backups/<stamp> --apply  # create-only
# copiar <stamp> fuera de C:, verificar, borrar el staging in-repo
scopegrain restore --project <arbol-vacio> --from bundle --apply
scopegrain journal verify --project <arbol-vacio>
scopegrain doctor --project <arbol-vacio>
```

En un arbol vacio, `doctor` reportara fallos de snapshot generado
ausente (`generated`, `workspace-catalog`, `host-fragments`): son el
snapshot regenerable que no viaja en el bundle, no defectos del bundle;
se curan con `update --reconcile --apply` sobre el arbol restaurado.
Restaurar sobre el proyecto real no los produce: `restore` es
create-only sobre los huecos y reporta conflictos sin sobrescribir.

Resultado literal del drill (2026-12-11): preview de 1789 entradas /
17.287.111 bytes, con 7 exclusiones reportadas (1 clave privada,
2 cache, 4 tmp) y 5 `DOCUMENT_TOO_LARGE` en `reports/`; apply creo
1790 ficheros (entradas + `manifest.json`) sin `skipped`. El bundle
copiado fuera del repo ocupo 1790 ficheros / 17.638.239 bytes, sin la
clave privada y con `journal-ed25519.pub` y `catalog.json` presentes.
Restore en arbol temporal vacio fuera del repo: `restored` 1789,
`skipped` 0, `conflicts` 0; rehash independiente contra el manifiesto:
1789 entradas, 0 ausentes, 0 mismatches. Tareas identicas antes/despues:
611 `*.json` + 268 `*.md`, por estado CLOSE 321, PLAN 182, ABANDON 102,
ACT 4, STALL 2, 0 errores de parseo. Journal identico: 104 ficheros,
25 checkpoints; `journal verify` en el restaurado: `ok: true` firmado,
`headSequence` 26, firmas y cadena de eventos validas solo con la clave
publica. `doctor` antes: ok 38 / warnings 4 / failures 0; despues, en
el arbol vacio: ok 33 / warnings 6 / failures 744, todos atribuidos al
snapshot generado ausente (742 `generated` missing — `integrations/` 578,
`skills/` 44, `references/` 33, `rules/` 25, `commands/` 20, `agents/` 15,
`prompts/` 11 y resto de generados — mas `workspace-catalog` y
`host-fragments` por la misma causa raiz), cero fallos atribuibles al
contenido del bundle. Los directorios temporales del drill (bundle y
arbol restaurado, fuera del repo) se borraron tras la verificacion; el
staging in-repo se borro al copiar fuera y nada del estado real se toco.

### Backups cifrados y custodia cifrada (445)

El bundle plano de arriba no cifra ni autentica el paquete (solo hashes
internos). La capa 445 envuelve ese mismo bundle en un artefacto cifrado
y autenticado `*.sgbackup`, sin tocar el formato v1 en claro: un backup
plano anterior sigue restaurando exactamente igual.

Formato y mecanismo. El contrato pedia age como formato preferido, pero
`age` no esta instalado en la maquina de referencia y esta tarea no podia
descargar binarios, asi que el artefacto usa `SGBACKUP1` con la criptografia
ya presente via `node:crypto` (sin dependencias nuevas): clave de fichero
aleatoria de 256 bits, AES-256-GCM sobre el archivo del bundle, y por
destinatario X25519 (ECDH efimero) + HKDF-SHA256 (RFC 5869) + AES-256-GCM
para envolver la clave de fichero. La cabecera lleva una version de formato
y va ligada como AAD: editarla (destinatarios, fechas, digests) rompe la
autenticacion. Las propiedades son las pedidas —confidencialidad,
autenticacion de cabecera y ciphertext, y clave por destinatario—, pero el
formato NO es intercambiable con age: un artefacto `SGBACKUP1` solo lo abre
`scopegrain restore --key`. Migrar a age real seria otra tarea si el owner
instala `age`.

Que se cifra exactamente:

| Modo | Que viaja |
| --- | --- |
| `backup --encrypt` | el bundle v1 completo (mismo manifest + arbol `files/`, mismas exclusiones de la 426: la clave privada de integridad sigue FUERA del bundle) |
| `backup --encrypt-file SRC` | un solo fichero suelto — la custodia cifrada de la clave privada de integridad excluida en la 426 — en su propio artefacto |

Destinatarios y claves:

- El operador genera su par X25519 una vez (ejemplo con `node:crypto`, sin
  dependencias) y custodia la privada fuera del proyecto, con permisos
  restrictivos:
  `node -e "const c=require('crypto'),fs=require('fs');const {publicKey,privateKey}=c.generateKeyPairSync('x25519');fs.writeFileSync('recipient.pub.pem',publicKey.export({type:'spki',format:'pem'}));fs.writeFileSync('recipient.key.pem',privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})"`
  (en Windows, restringir la ACL del fichero de clave privada igual que
  pide el chequeo `integrity-key` de `doctor`).
- Solo la clave **publica** se pasa con `--recipient PUB[,PUB2...]`. El
  artefacto nombra a cada destinatario solo por su huella
  `sha256(SPKI DER de la publica)` en la cabecera. La clave privada del
  destinatario nunca entra en un artefacto, un resultado ni un log: al
  cifrar no se lee, y al restaurar solo se usa para desenvolver la clave
  de fichero en memoria.
- Al restaurar, si la huella de la privada no esta entre los destinatarios
  del artefacto, el comando rechaza con `BACKUP_RECIPIENT_MISMATCH` sin
  escribir nada.

Comandos (preview primero, create-only, igual que el resto de verbos):

```text
scopegrain backup --project . --to .scopegrain/backups/<stamp>.sgbackup --encrypt --recipient <pub.pem>          # preview
scopegrain backup --project . --to .scopegrain/backups/<stamp>.sgbackup --encrypt --recipient <pub.pem> --apply  # create-only
scopegrain restore --project <arbol> --from backups/<stamp>.sgbackup --key <priv.pem>          # preview de clasificacion
scopegrain restore --project <arbol> --from backups/<stamp>.sgbackup --key <priv.pem> --apply  # restaura lo create
# custodia de la clave privada de integridad (por separado, su propio artefacto):
scopegrain backup --project . --to .scopegrain/backups/integrity-custody.sgbackup --encrypt-file .scopegrain/state/integrity/journal-ed25519.key --recipient <pub.pem> --apply
scopegrain restore --project . --from .scopegrain/backups/integrity-custody.sgbackup --key <priv.pem> --decrypt-file <destino-seguro> --apply
```

La restauracion cifrada verifica **antes de escribir nada**: autenticacion
GCM de cabecera y ciphertext, digest del plaintext, y el sha256 de cada
entrada del manifest interno; despues, el `restore` del core vuelve a
verificar cada payload contra el manifest del bundle en staging. Un
artefacto manipulado se rechaza con `BACKUP_TAMPERED` y no escribe ni un
fichero. Un bundle manipulado tambien se rechaza en el staging si un hash
no coincide. El staging transitorio (bundle en claro dentro del arbol
destino mientras dura el comando) se borra siempre al terminar, tambien en
preview.

Recuperar la clave de integridad desde su custodia: descifrar con
`--decrypt-file` a un destino seguro dentro del proyecto, colocar el
fichero en su ruta original (`<state>/integrity/journal-ed25519.key` o
`keys/<keyId>.key`), restringir su ACL, borrar la copia temporal en claro
y comprobar `journal verify`. Hasta ese momento rige la consecuencia
escrita en la 426: el arbol restaurado verifica con la publica pero no
firma checkpoints nuevos. La custodia real de este proyecto NO se creo en
esta tarea: el mecanismo se probo con una clave falsa en temporal, y crear
la custodia verdadera (con el comando de arriba, copiando el `.sgbackup`
fuera del disco y borrando la copia in-repo) queda como procedimiento del
owner.

Doctor: el chequeo `backup-encryption` (nivel aviso, nunca fallo) mira el
artefacto mas reciente bajo `<configDir>/backups/` — si es un bundle plano,
avisa de que el backup mas reciente es plano; si es un `.sgbackup` cuya
cabecera no valida, avisa de que es ilegible; si es cifrado valido, pasa.
Sin artefactos en esa carpeta no anade chequeo.

Rotacion: la de artefactos sigue la de la 426 (5 mas recientes, todo lo de
menos de 90 dias, techo de 10 copias externas, enlaces con la propuesta de
higiene de disco de la 382). La de **destinatarios**: generar un par nuevo,
verificar que la privada vieja descifra una preview, recifrar el backup
vigente con la nueva publica (restaurar a un arbol temporal y volver a
`backup --encrypt --recipient <nueva-pub>`; para anadir un segundo
destinatario, recifrar listando ambas publicas), verificar que la nueva
descifra, y solo entonces destruir la privada vieja de forma segura.
Nunca se conserva un artefacto cuya unica privada se haya destruido sin
haber verificado antes la copia recifrada.

Drill literal (2026-12-12, clave de destinatario de test en temporal,
fuera del repo): preview cifrado de 1932 entradas / 18.339.628 bytes (12
issues, las exclusiones de la 426); apply con 0 `skipped`, artefacto de
18.653.000 bytes (sha256
`7898676e87b3593459b6e510300fd12ced762f912031206fd279e787f48fa4f4`), sin
staging residual. Comprobacion literal de no-legibilidad: el artefacto no
contiene en claro `.scopegrain/tasks/`, el slug de esta tarea,
`Hoy la documentacion admite`, `catalog.json` ni `journal-ed25519`.
Clave privada equivocada: `BACKUP_RECIPIENT_MISMATCH` y arbol destino
vacio. Un byte alterado al final del ciphertext: `BACKUP_TAMPERED` y arbol
destino vacio. Restore en arbol temporal vacio: preview `create` 1932 /
`skip` 0 / `conflict` 0 (sin escribir en destino), apply `restored` 1932 /
`skipped` 0 / `conflicts` 0, y una segunda preview sobre el arbol restaurado
clasifica las 1932 entradas `skip` (identicas: los bytes restaurados
coinciden con el manifest). Arbol restaurado: 1932 ficheros, 719 tareas
`*.json` + 288 `*.md` con 0 errores de parseo (CLOSE 370, PLAN 241, ABANDON
102, VERIFY 2, STALL 3, ACT 1), `catalog.json` y `journal-ed25519.pub`
presentes, ningun `.key`. Custodia probada con una clave falsa: artefacto
de 761 bytes sin el marcador en claro y recuperada byte a byte. La clave
privada de integridad real no se leyo (solo stat antes/despues: mismo
tamano y mtime). Todos los temporales (fuera del repo) y los restos
in-repo del drill (artefacto, staging y ficheros falsos) se borraron; el
estado real no se toco. Las cifras crecen respecto a la 426 (1789
entonces) porque el estado sigue creciendo; lo que se verifica es la
consistencia interna entradas == restaurados == reverificados.

## uninstall

`prepareUninstall(ctx, {installRoot?}?)` enumera solo archivos
demostrablemente creados por el harness:

- la config (`reason:'config'`),
- cada archivo generado cuyos bytes en disco son identicos a lo que la
  instalacion actual produciria (`reason:'generated'`), o cuyo sha256
  coincide con la entrada del snapshot del proyecto (`reason:
  'snapshot-pinned'` -- archivos sin modificar de una instalacion anterior
  que la actual ya no reproduce),
- cada archivo regular bajo `paths.state` (`reason:'state'`).

Todo candidato lleva `{rel, sha256, bytes, reason}`. Los generados que
difieren quedan en `leftBehind` con motivo `diverged`; enlaces y no
regulares tambien quedan atras. Las rutas de artefactos
(`plans`/`tasks`/`reports`/`research`/`decisions`/`memory`) contienen
trabajo del usuario y del agente: nunca se enumeran.

El plano de distribucion (bundles, mounted catalog, registros de
extensiones/presets y `dist-journal.jsonl`) se retira con la misma
autoridad de identidad de bytes. Los registros de extensiones y presets
solo se retiran junto con el journal, porque sus mutaciones se encadenan
en ese trail por CAS: si el journal queda atras (cadena rota, estado que aun
referencia o un bundle no retirable), los registros tambien quedan, con
motivo `dist journal it trails is still present`.

`applyUninstall(ctx, {installRoot?}?)` reenumera, vuelve a leer y rehashea
cada candidato y borra solo archivos regulares cuyos bytes siguen
coincidiendo con el hash de la vista previa. Un archivo que cambio queda en
`leftBehind` con `changed-since-preview`; un enlace o no regular con
`not-regular`. Despues elimina directorios del harness vaciados de abajo
hacia arriba (ancestros de archivos borrados dentro del directorio de
config, `paths.state` o los directorios generados de primer nivel); la
raiz del proyecto nunca se elimina y no se escribe nada mas.

## Diagnostico en doctor

`doctor` anade chequeos de solo lectura, entre ellos:

- `workspace-enrollment`: informa `not enrolled`, `enrolled` o falla si el
  descriptor existe pero no es un archivo regular valido.
- `journal`: informa `no journal`, `no recorded operations`, `journal
  idle`, o falla ante head malformado/no regular o una
  `activeOperation` pendiente (la recuperacion explicita sigue siendo del
  journal; ver [recuperacion del journal](journal-recovery.md)).
- `host-merge-targets`: inspecciona los merge targets machine-local
  declarados en el plan de activacion (`.mcp.json`,
  `.codex/config.toml`, `opencode.jsonc`, `.devin/config.json`,
  `.agents/mcp_config.json`, `.devin/mcp_config.json`) — justo los
  archivos fusionados a mano que llevan rutas absolutas del equipo.
  Reporta `pending` (destino ausente), `stale` (no regular, ilegible o
  con ruta absoluta fuera de la raiz del proyecto) y `diverged` (bytes
  distintos del fragmento generado actual); ausencia de merge targets
  declarados tambien se reporta.
- `docs-cli-drift` (nivel aviso, nunca cuenta como fallo): compara los
  verbos que la documentacion del proyecto presenta como comandos
  ejecutables (`README*.md`, `docs/*.md`, `docs/en/*.md`) con la
  superficie real del CLI (tabla `COMMANDS` mas ids y alias `command`
  del catalogo). Lista los verbos documentados inexistentes (`stale`) y
  los reales nunca referenciados (`undocumented`); sin documentacion el
  chequeo se omite.

El informe ademas incluye `summary` con el recuento `{ok, warnings,
failures}`: separa las advertencias puras de los chequeos fallidos, de
modo que un consumidor distingue "todo paso con avisos" de "algo fallo"
sin interpretar `status` (`needs-attention` sigue aplicandose siempre que
existan warnings).

## Limites

- Nada de esto es una transaccion serializable: las reverificaciones en
  `apply` acotan la ventana, no la eliminan. La coordinacion de escritores
  concurrentes sigue siendo responsabilidad del operador.
- Los hashes prueban bytes, no procedencia ni identidad; un archivo con
  contenido identico al generado se considera del harness.
- El bundle plano no cifra ni autentica el paquete: el manifesto permite
  verificar integridad interna, no autoria. La capa cifrada (445) anade
  confidencialidad y autenticacion sobre ese mismo bundle; ver «Backups
  cifrados y custodia cifrada» mas arriba.
- La desinstalacion no toca el Git del proyecto, ramas, tags ni historial;
  tampoco archivos fuera del conjunto enumerado.
