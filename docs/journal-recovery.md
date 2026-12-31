# Recuperacion explicita del journal

La recuperacion opera sobre una operacion conocida, en un proyecto y workspace
ya enrolados. Coordine primero la inactividad de escritores y trabajadores;
el lock es cooperativo, no aislamiento del sistema operativo ni autenticacion
de identidad administrativa.

Liste los eventos pendientes de reconocimiento con una ventana acotada
(`--since-sequence` pagina por secuencia de journal, `--limit` acota la
pagina):

```text
scopegrain journal list --project PATH [--config REL] [--since-sequence N] [--limit N]
```

Consulte la operacion y su digest de intent:

```text
scopegrain journal show OPERATION --project PATH [--config REL]
```

Prepare un archivo JSON con `action`, `expectedIntentDigest` y `reason`.
`action` es `finalize-committed` o `abandon-prepared`; el motivo se conserva
literalmente. Ejemplo de opciones (`expectedIntentDigest` es un marcador de
posicion: reemplacelo por el digest real que informa `journal show`):

```json
{
  "action": "abandon-prepared",
  "expectedIntentDigest": "<digest-de-intent-devuelto-por-journal-show>",
  "reason": "operator decision after local review"
}
```

Elija la accion tras revisar la evidencia local:

```text
scopegrain journal recover OPERATION --project PATH [--config REL] --input FILE
scopegrain journal recover OPERATION --project PATH [--config REL] --input FILE --apply
```

Sin `--apply` la operacion es una vista previa de solo lectura. Con `--apply`
se vuelven a comprobar los permisos, el intent, los snapshots, el head y el
indice antes de persistir la decision. El recibo conserva la primera fecha y
el primer motivo; un cambio de decision o motivo es un conflicto.

`finalize-committed` exige un marcador de commit valido. La coincidencia de
bytes en la fuente no demuestra que la operacion haya terminado y no permite
crear un marcador. `abandon-prepared` conserva un resultado no confirmado:
los archivos ausentes, parciales, coincidentes o ajenos no se revierten,
adoptan, borran ni modifican. Revise y resuelva las fuentes por separado.

## Operaciones de actualizacion (CAS)

Las operaciones `update` siguen el mismo ciclo `prepared`/`committed` y se
recuperan con las mismas acciones, digest de intent esperado y recibo
inmutable. Un evento `update` declara `previousHash` (hash de los bytes
esperados actuales) y `sourceRevision` (revision esperada actual); el CAS
se comprueba antes de reservar secuencias y de nuevo bajo el lock antes
del renombrado atomico temporal+rename. Un `previousHash` que no coincide,
una fuente ausente o un destino no regular es un conflicto cerrado
(`JOURNAL_SOURCE_CONFLICT`) sin estado de journal reservado; un fallo en la
fase de aplicacion conserva el recibo incierto `unconfirmed`/`prepared`
igual que en las creaciones. Si el fallo ocurre al renombrar un objetivo
despues de haber renombrado otros (tarea `bb9345a6`, R-01), los ya
renombrados se restauran desde su preimagen verificada antes de propagar
el error, de modo que un par origen+sidecar no queda partido; la
restauracion es cooperativa: si el objetivo ya no contiene los bytes
aplicados no se sobrescriben bytes ajenos y se registra el fallo de
reconciliacion. Si la restauracion tampoco se completa, se informa
`WRITE_FAILED` y el estado queda fail-closed. Un kill/crash no capturable
entre renames se resuelve con las preimagenes en `snapshots/` como
restauracion manual revisada.

La recuperacion es identica: `finalize-committed` exige el marcador de
commit; `abandon-prepared` conserva un resultado no confirmado y nunca
restaura la imagen previa: los bytes actualizados, parciales o ajenos
permanecen como estan. La imagen previa verificada queda persistida como
`snapshots/<previousHash>.blob` solo como evidencia para una restauracion
manual revisada; la recuperacion jamas la restaura automaticamente.
El snapshot de cada evento (`snapshotRef`) es siempre la post-imagen.

El CAS es cooperativo bajo el lock del journal: escritores que no pasan
por el journal pueden intercalarse en la ventana entre la verificacion y
el renombrado, sin aislamiento del sistema operativo. El `sourceRevision`
declarado es metadato de procedencia: el kernel no mantiene un indice por
registro ni verifica el numero contra operaciones historicas; la coherencia
de cadena (revision resultante = esperada + 1, `previousHash` igual al
`sourceHash` previo) es una comprobacion del modelo de lectura, no un gate
de escritura.

Los historiales incompletos o corruptos y los snapshots invalidos fallan de
forma cerrada; no se reconstruyen automaticamente.

## Recuperacion de locks obsoletos

Los locks llevan una carga JSON `{t, pid, at}` con el token, el pid del
escritor y la marca temporal. La garantia de recuperacion es:

- **Pid muerto**: el lock se reclama en el siguiente `acquire`. Un proceso
  que ya no existe no puede terminar su seccion, asi que retener su lock
  bloquearia el journal para siempre.
- **Pid vivo**: el lock nunca se rompe, por antiguo que sea. Un escritor
  suspendido sigue siendo un escritor real; romper su lock permitiria un
  segundo escritor en la misma seccion.
- **Sin metadatos** (tokens planos heredados, archivos de cero bytes): el
  lock se reclama solo tras superar una antiguedad de una hora en `mtime`.
- **Carrera de reemplazo**: la reclamacion verifica de nuevo la identidad
  `dev`/`ino` entre la inspeccion y el unlink; un delete+recreate concurrente
  preserva el lock del sucesor.

El lock sigue siendo cooperativo: compara `dev`/`ino` y token antes de
liberarse, pero esas comprobaciones no son un unlink atomico del sistema
operativo; la coordinacion externa (no lanzar dos agentes escribiendo sobre
el mismo estado) sigue siendo responsabilidad del operador.

## Compactacion con archivado total

Las operaciones terminales — `committed` con todos sus eventos reconocidos,
o `abandoned` tras recuperacion — se archivan intactas, nunca se borran:

```text
scopegrain journal compact --project PATH [--config REL]
```

El comando mueve `operations/<id>` a `archive/operations/<id>` bajo el lock
del journal. Las operaciones pendientes, activas, `prepared` o con eventos
sin reconocer se conservan, salvo las marcadas como sin proyeccion (ver
abajo). Los snapshots son direccionados por contenido y compartidos, por lo
que permanecen donde estan; la procedencia se preserva byte a byte y las
lecturas (`journal show`, listados acked) resuelven ambas ubicaciones.
`head.json` mantiene `pendingOperations`, el contador que el arranque de
sesion consulta en lugar de escanear el journal.

## Retencion declarativa y legal hold

La retencion del journal es declarativa, cerrada y solo puede endurecer
la conservacion, nunca aflojarla. El bloque `journalRetention` de
`policy/operation-limits.json` admite solo estas claves:
`terminalOperationTtlDays` (null por defecto, o un entero >= 0: las
operaciones terminales solo son elegibles para compactacion al superar
esa edad desde el `createdAt` de su intent; null conserva el archivado
inmediato historico) y `snapshotTtlDays` / `worklogTtlDays`, que solo
admiten null. Un TTL no nulo para snapshots o worklogs, una clave
desconocida o un TTL invalido fallan tipados (`POLICY_MALFORMED`) en el
loader de policy — en compactacion, antes de mutar nada — nunca caen a
un fallback laxo. Sin bloque configurado rigen los defaults
conservadores: el comportamiento actual, sin ningun cambio.

Lo que ninguna configuracion borra: las operaciones del journal se
archivan intactas en `archive/operations/` (la compactacion nunca
elimina evidencia) y los snapshots y worklogs son evidencia retenida
para siempre por esta via. Las bandas que purgan (tarea 427) rigen solo
la telemetria derivada de la BD del plugin, nunca los records. Tras
archivar, `journal verify` sigue verificando la cadena completa (9/9
en el fixture de regresion).

Un legal hold es una marca consultable por operacion
(`legal-holds/<operationId>.json`, ligada al `intentDigest`, con
owner/reference/reason), creada por la API core
`placeJournalLegalHold`. Mientras existe, la compactacion no archiva,
retira ni desindexa esa operacion: aparece en el resultado como
`held` y se conserva en su sitio, indice incluido. Ni un TTL, ni un
cambio de policy ni la propia compactacion levantan un hold: solo el
camino declarado, `releaseJournalLegalHold` con el digest de la marca
(`expectedHoldDigest`) mas owner/reference/reason, que deja un recibo
de auditoria en `legal-hold-releases/` antes de retirar la marca. Un
registro de hold malformado hace fallar la compactacion cerrada
(`JOURNAL_MALFORMED`): nunca se interpreta como ausencia de hold.

La superficie de operador sobre esa API core son los verbos
`journal legal-hold place`, `journal legal-hold list` y
`journal legal-hold release`, con la validacion tipada del core sin
duplicar: `place` exige operacion existente y deja `JOURNAL_LEGAL_HOLD_EXISTS`
si ya hay marca; `list` devuelve las marcas vigentes con su `holdDigest`;
`release` exige `--expected-hold-digest` mas `--owner`, `--reference` y
`--reason`, y un digest erroneo falla con `JOURNAL_LEGAL_HOLD_CONFLICT`
sin retirar la marca. Como el resto de verbos mutantes del journal,
`place` y `release` previsualizan sin escribir hasta `--apply`; `list`
es siempre de lectura.

```text
scopegrain journal legal-hold place OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT [--apply]
scopegrain journal legal-hold list --project PATH [--config REL]
scopegrain journal legal-hold release OPERATION --project PATH [--config REL] --owner TEXT --reference REF --reason TEXT --expected-hold-digest HEX [--apply]
```

### GC de derivados (tarea 290)

El journal de records no tiene GC: nada de lo anterior borra evidencia.
Lo que si se acumula sin politica es estado local derivado, y solo eso
es lo que el GC de derivados puede eliminar, bajo el bloque cerrado
`derivedGc` de `policy/operation-limits.json` (mismo loader que valida
`journalRetention`; una clave desconocida o un TTL invalido fallan
tipados `POLICY_MALFORMED` antes de enumerar o borrar nada):

- `structureCacheTtlDays`: `<paths.state>/cache/{structure-index,
  structure-status,catalog-fingerprint}.json` — caches regenerables;
  borrarlos solo cuesta re-derivar.
- `siemExportTtlDays`: copias de exportacion
  `<paths.state>/integrity/siem-<from>-<to>-<digest16>.jsonl|.cef` —
  re-emitibles desde el journal intacto en cualquier momento.
- `orphanTempTtlDays`: temporales huerfanos de staging del propio
  harness (`.head-*.tmp` / `.intent-*.tmp` del journal, `*.upd-*.tmp`,
  `.scopegrain-tmp-*`, `<fichero>.tmp-<pid>`, `<fichero>.compacting`)
  como hijos directos de la base del journal, `cache/` o `integrity/`.

Cada clave admite `null` (por defecto: clase deshabilitada, nada se
borra jamas — el comportamiento historico) o un entero `>= 0`: solo
son elegibles los artefactos cuyo `mtime` supera esa edad; un `mtime`
futuro (reloj desajustado) nunca es elegible. La superficie es API
core: `previewDerivedGc(bound, {now})` enumera el conjunto candidato
sin mutar nada, y `gcDerivedArtifacts(bound, {now, apply})` es dry-run
por defecto; con `apply` re-planifica bajo el lock del journal y
revalida cada fichero (regular, mismo `mtime`/tamano) inmediatamente
antes de unlinkear, reportando en `failed` lo que cambio tras el plan.
Nunca enumerable por construccion: `operations/`, `archive/`,
`snapshots/`, `outbox/`, `legal-holds/`, checkpoints, claves de firma,
records, sesiones ni verify-runs; ningun directorio se elimina. Un
temporal `.intent-<operationId>-*.tmp` de una operacion con legal hold
presente se salta siempre: el GC no toca nada de una operacion retenida.

## Proyeccion opcional y retiro local

El unico `ack` normal lo produce la proyeccion a VantaDB. Si el proyecto no
esta enrolado (sin `vantadb.json` en el config dir), el journal NO encola
proyeccion: no escribe indice en `outbox/`, las escrituras no consumen
capacidad de pendientes y la operacion lleva un marcador
`no-projection.json` validado por contenido. Esas operaciones se archivan en
la compactacion normal como terminales. Un `vantadb.json` presente aunque
invalido cuenta como enrolado (se encola; doctor/sync surfacean el error).
Con enrolamiento pero sin `sync`, el outbox no se drena solo y al llegar a
`maxPendingOperations` (10000 por defecto en `policy/journal.json`;
`maxOperationEvents` 101 por operacion, paginacion de 50 por defecto y
100 maximo) las escrituras journaled fallan con
`JOURNAL_CAPACITY` — de ahi el retiro local explicito:

```text
scopegrain journal compact --project PATH [--retire-pending --reason TEXT] [--apply]
```

`--retire-pending` (con `--reason` obligatorio) archiva tambien las
operaciones `committed` sin todos sus eventos reconocidos: antes de mutar
valida indice, alcance y snapshots de cada candidata; las mueve intactas a
`archive/operations/` (la evidencia no se borra), elimina su indice de
`outbox/`, actualiza `head.json` y deja recibos troceados por lote en
`archive/retirements/` con `operationId`+`intentDigest`, motivo y
pendientes antes/despues. La proyeccion de esas operaciones a VantaDB se
descarta deliberadamente: un `sync` posterior no las vera. La operacion
activa y las `prepared` nunca se retiran; la recuperacion de una operacion
marcada no reconstruye indice ni aplica el gate de capacidad. Un pase
interrumpido por crash se reconcilia en el siguiente `--retire-pending`
(archiva el resto y completa los indices vivos). `doctor` reporta el numero
de pendientes, la antiguedad del indice mas viejo y avisa a capacidad plena
(esa señal es un warning no bloqueante: suma a `summary.warnings`, nunca a
`summary.failures`, y su `fix` apunta a drenar o retirar vía
`journal compact --retire-pending`).

La vista previa sin `--apply` (`journal compact` sin `--apply`) es solo
selección (`validation: 'selection-only'` en el plan): cuenta candidatas
con la misma selección del apply, sin la fase 2 de validación —digest del
índice, autorización de alcance e integridad de snapshots por candidata—.
Una candidata con snapshot ausente o alcance denegado puede figurar elegible
en la vista previa; el apply la revalida bajo lock antes de mutar y aborta
tipado (p. ej. `JOURNAL_SNAPSHOT_MISSING`, `SCOPE_DENIED`) sin archivar,
retirar, desindexar ni escribir recibos. El conteo de la vista previa no
promete que el apply tenga éxito.

Una reserva activa sin indice se detecta al listar pendientes. Si el puntero
activo es nulo, el listado acotado no puede detectar un indice historico
ausente: una pagina vacia no demuestra sincronizacion global. La recuperacion
explicita de la operacion conocida puede reconstruir su indice; una auditoria
integral separada es necesaria para detectar ausencias desconocidas.

## Checkpoints firmados (Ed25519)

El journal puede sellar su estado con checkpoints firmados Ed25519 en
`checkpoints.jsonl` (append-only, dentro del directorio del journal; las
claves viven en `<paths.state>/integrity/`, fuera del arbol del journal).
Cada checkpoint registra `headSequence`, `headSha256`, el `chainHead`
acumulado de eventos y el digest del checkpoint previo, firmados con la
clave privada local. `head.json` acumula `chainHead` por evento, asi que
truncaciones, rollbacks y fabricaciones de eventos son detectables.

La clave puede rotarse sin invalidar la historia: el par inicial permanece
como génesis, cada generación rotada vive en `integrity/keys/<keyId>.{key,pub}`
y cada transición queda autorizada por un registro firmado e inmutable en
`integrity/rotations/`. El primer checkpoint bajo una clave distinta declara
`supersedesKeyId`; `journal verify` autentica esa cadena de rotación y usa el
keyring completo, no sólo la clave activa. Un reemplazo manual de clave sin
registro firmado rompe la verificación en vez de continuar silenciosamente.
El verbo CLI ya existe en la superficie: `journal rotate-key` (ver la
[referencia CLI](cli-reference.md)). La rotación exige la clave activa
vigente para firmar la transición; sin ella no hay rotación válida
(ver el apartado siguiente).

```text
scopegrain journal checkpoint --project PATH [--config REL] [--apply]
scopegrain journal verify --project PATH [--config REL] [--expect-digest HEX] [--skip-chain-scan] [--fail-on-error]
```

`journal checkpoint` genera el par de claves en el primer uso y exige el
journal sin operacion activa. Preview por defecto: sin `--apply`
devuelve `mode: 'dry-run'` con el numero de operaciones pendientes y no
toca el par de claves ni el checkpoint; `--apply` lo emite. A partir de
ahi, cada `finalizeOperation` auto-sella un checkpoint. `journal verify` recomputa la cadena de
checkpoints, las firmas, la secuencia del head y — salvo
`--skip-chain-scan` — el `chainHead` completo; `--expect-digest` exige un
digest concreto del ultimo checkpoint (anclaje externo) y
`--fail-on-error` propaga exit 1 cuando la verificacion no es `ok`.
La verificacion es recomputable por terceros: el diseno completo esta en
[records-integrity-design](internal/records-integrity-design.md).

### Exportacion de auditoria SIEM (`journal export-siem`)

`journal export-siem` emite el audit trail reducido del journal y sus
checkpoints en formato consumible por un SIEM, bajo demanda o por
programa desde el scheduler del cliente (modo pull: no hay envio continuo
ni destino de red; el operador recoge el fichero). Exige un checkpoint
firmado valido, con el mismo rechazo fail-closed que `export-anchor`
(`JOURNAL_CHECKPOINT_MISSING` / `JOURNAL_CHECKPOINT_UNTRUSTED`).

```text
scopegrain journal export-siem --project PATH [--config REL] [--format jsonl|cef] [--from-sequence N] [--to-sequence N] [--apply]
```

Sin `--apply` es dry-run: la salida JSON trae `content` completo para
revision y no escribe nada. Con `--apply` crea (create-only) en
`<paths.state>/integrity/siem-<from>-<to>-<digest16>.jsonl|.cef`: una
re-exportacion byte-identica es noop (`created: false`) y un destino
divergente da `CONFLICT`, nunca sobrescribe. La paginacion es por rango
inclusivo de secuencia (`--from-sequence`/`--to-sequence`; por defecto,
desde la secuencia 1 hasta la cabeza efectiva); un rango explicito
invertido se rechaza con `INVALID_JOURNAL_INPUT`. El ancla de la cabecera
es siempre el ultimo checkpoint, aunque el rango exportado la excluya.

**JSONL (schemaVersion 1, forma re-verificable).** Primera linea,
`recordType: "header"`: `range`, `anchor` resume
(`checkpointDigest`, `checkpointSeq`, `chainHead`, `headSequence`,
`headSha256`, `keyId`, `createdAt`), `verification` minimizada
(`ok`, `signed`, `checks: [{name, ok}]` sin detalles), el artefacto de
ancla completo `anchorArtifact` y `contentDigest`. Despues, un registro
por evento y por checkpoint:

- `journal-event`: `sequence`, `at`, `operation` (`create|update`),
  `operationKey` (pseudonimo `operation-` + sha256 truncado del UUID de
  operacion), `sourceKind`, `sourceRevision`, `state` de la operacion
  (`prepared|committed|abandoned`), `result`
  (`sealed` si la secuencia esta cubierta por el ancla y la verificacion
  del journal es `ok`; `unsealed` si es posterior al ancla; `unverified`
  si la verificacion no es `ok`) y `actor: null` — el journal no declara
  actor por evento y la exportacion no lo inventa.
- `checkpoint`: `sequence` (= `headSequence`), `checkpointSequence`,
  `at`, `chainHead`, `checkpointDigest`, `headSha256`,
  `prevCheckpointDigest`, `actor` = `keyId` firmante (la declaracion del
  checkpoint) y `result` (`verified|unverified|invalid`, recomputado en
  la exportacion contra el keyring local; `unverified` = sin clave
  publica local para ese `keyId`).

Minimizado por construccion: el escaneo no abre snapshots y ningun campo
lleva contenido de tareas ni textos libres —sin titulos, contratos, rutas
(`sourceRel`), `recordId`, hashes de snapshot/fuente, UUID crudos de
operacion/evento/workspace ni secretos—. `contentDigest` es
sha256 de `canonicalJSON({schemaVersion, artifactType, range, anchor,
verification, records})` (independiente del formato). Re-verificacion
independiente: extraiga `anchorArtifact` de la primera linea a un fichero
y ejecute `journal verify-anchor FILE` sobre el; el resumen `anchor` de
la cabecera debe coincidir con ese artefacto y `contentDigest` debe
recalcular sobre los registros. El verificador offline del core
(`verifyJournalSiemExport`) aplica exactamente esas comprobaciones.

**CEF (rendering de ingesta, no evidencia).** `--format cef` renderiza el
mismo modelo semantico —mismo `contentDigest` para el mismo rango— como
lineas `CEF:0|Scopegrain|journal|1|<signature>|<name>|<severity>|<ext>`:

| Registro | signature / name / severity | Extensiones |
| --- | --- | --- |
| Cabecera | `export-header` / `scopegrain journal export-siem` / 0 | `schemaVersion`, `format=cef`, `rangeFrom`, `rangeTo`, `anchorCheckpointSeq`, `anchorCheckpointDigest`, `chainHead`, `headSequence`, `headSha256`, `actor` (= `keyId` del ancla), `verificationOk`, `verificationSigned`, `verificationChecks` (`name:ok|fail` unidos por comas), `contentDigest` |
| `journal-event` | signature = `operation`; name = `journal-event`; severity 1 `sealed` / 5 `unsealed` / 8 `unverified` | `schemaVersion`, `sequence`, `at`, `operation`, `operationKey`, `sourceKind`, `sourceRevision` (omitido si null), `state`, `result`, `actor=undeclared`, `chainHead` y `anchorCheckpointDigest` del ancla |
| `checkpoint` | `checkpoint` / `journal-checkpoint`; severity 1 si `verified`, 8 en otro caso | `schemaVersion`, `sequence`, `checkpointSequence`, `at`, `chainHead` (omitido si null), `checkpointDigest`, `headSha256`, `prevCheckpointDigest` (omitido si null), `result`, `actor` (= `keyId` firmante), `anchorCheckpointDigest` |

En las extensiones CEF se escapan `\`, `=` y saltos de linea. CEF no
incrusta el artefacto de ancla: para re-verificar, exporte el mismo rango
en JSONL y contraste el `contentDigest` compartido.

### Runbook 1: perdida o compromiso de la clave de integridad

Sintomas que distinguen cada caso (verificados contra el CLI actual en un
fixture con un journal sellado; los hashes y `keyId` varian por proyecto).
Primero coordine la inactividad de escritores: sin ella, un checkpoint a
media escritura puede mezclar sintomas de este runbook con el runbook 3.
Ejecute `journal verify --project PATH --fail-on-error` y lea la lista
`checks` entera, no solo el agregado: `ok: false` con `--fail-on-error`
propaga exit 1 por stderr; sin el flag, el proceso sale 0 aunque `ok`
sea `false`.

| Caso | `journal verify` | Senal adicional |
| --- | --- | --- |
| Privada perdida, publica presente (incluye arbol restaurado desde el bundle plano, que excluye la privada por diseno) | `ok: true`, `signed: true`: la historia sellada verifica solo con el keyring publico | Escrituras nuevas sin sellar: `head-sequence.headSequence` > `checkpointSequence` en `lastCheckpoint` y `head-anchor.detail.sealed: false`. `journal rotate-key` (preview) falla exit 1 `INTEGRITY_KEY_NOT_FOUND` |
| Ambas claves ausentes, o solo la publica ausente | `ok: false`, `signed: false`, unico check falso `checkpoint-signatures` con `detail.reason: "public key missing"`; el resto de capas en verde | `doctor` check `integrity-key` ausente o en falso segun ACL; no distingue por si solo privada de publica |
| Clave comprometida, aun bajo tu control | `ok: true` (la firma sigue siendo criptograficamente valida) | Sin sintoma en `verify`: es un hecho de custodia, no de verificacion |

> **No use `journal checkpoint --apply` para "regenerar" una clave
> perdida, y ya no hace falta temer la trampa antigua.** Desde el fix
> de la tarea 661, con historia firmada presente (checkpoints,
> rotaciones o publica de genesis) y la privada ausente, el comando
> falla cerrado ANTES de escribir fichero alguno con
> `INTEGRITY_KEY_NOT_FOUND` ("journal signing history exists but the
> private signing key is missing; restore the private key from custody
> instead of generating a replacement"): cero mutacion verificada por
> snapshot del arbol. `journal rotate-key` en ese estado responde el
> mismo error de custodia sin sugerir `checkpoint --apply`. Solo las
> versiones anteriores a ese fix podian dejar un par espurio tras la
> perdida (una privada nueva que ya no corresponde a la publica
> conservada, y un `rotate-key` posterior con
> `INTEGRITY_KEY_MISMATCH`): si sospecha ese origen, aplique el paso 2
> antes de restaurar la custodia. No existe un verbo de producto que
> re-emita una genesis nueva sobre un `checkpoints.jsonl` existente.

Procedimiento:

1. **Clasifique el caso** con la tabla de arriba y anote el `keyId`
   bueno: `lastCheckpoint.keyId` de `journal verify`, o el
   `publicKey.keyId` del anchor exportado (paso de prevencion). Ese
   `keyId` es la referencia contra la que se contrasta cada fichero de
   clave que aparezca despues.
2. **Retire cualquier par espurio** de versiones anteriores al fix
   de la 661, generado tras la perdida: si
   `integrity/journal-ed25519.key` existe pero `journal rotate-key`
   responde `INTEGRITY_KEY_MISMATCH`, o el `keyId` de los ficheros no
   es el del paso 1, apartelos fuera del arbol (copia de evidencia,
   nunca borrado directo todavia) y restaure solo material cuyo
   `keyId` coincida. Rotar no es recuperar: `journal rotate-key`
   exige la clave activa vigente para firmar la transicion; sin ella
   no existe rotacion valida, y reemplazar la clave a mano sin
   registro firmado rompe `journal verify` por diseno.
3. **Con custodia separada de la privada** (el bundle plano nunca la
   contiene: sale excluida como `BACKUP_ENTRY_EXCLUDED` /
   `private-integrity-key`): restaure el arbol completo de
   `<paths.state>/integrity/` —privada, publica y `rotations/`— junto
   con el journal, no solo el fichero `.key`, y verifique:

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain journal checkpoint --project PATH --apply
   scopegrain journal verify --project PATH --fail-on-error
   ```

   Tras cada paso puede afirmar, literalmente: tras el primer
   `verify`, `ok: true` y `signed: true` contra el keyring restaurado;
   tras `checkpoint --apply`, un checkpoint nuevo con el mismo
   `keyId` (secuencia anterior + 1); tras el segundo `verify`,
   ademas, `headSequence == checkpointSequence` y
   `head-anchor.detail.sealed: true` (no queda cola sin sellar).
   No hay verbo para copiar la clave: la copia del fichero de
   custodia es manual y del operador (procedimiento en
   [lifecycle](lifecycle.md)).
4. **Solo falta la publica** (privada presente): es el unico caso
   auto-reparable sin custodia externa: `journal checkpoint --apply`
   regenera el `.pub` desde la privada (mismo `keyId`) y emite el
   siguiente checkpoint; `journal verify --fail-on-error` debe volver
   a `ok: true`, `signed: true`. Verificado asi en fixture.
5. **Compromiso con control de la clave:** ancle primero el ultimo
   digest bueno fuera de la maquina (`journal export-anchor --apply`
   deja el artefacto en `<paths.state>/integrity/`; copielo fuera) y
   despues rote: preview de `journal rotate-key` (campos `plan`:
   `previousKeyId`, `rotationSeq`, `rotationPath`, `createOnly: true`,
   `checkpointChain: "continues"`), `--apply`, un
   `journal checkpoint --apply` y `journal verify --fail-on-error`
   (el check `checkpoint-signatures` reporta entonces `activeKeyId`
   nuevo, `keyIds` con la clave vieja y la nueva, y
   `rotationCount >= 1`). Trate el registro de rotacion firmado por la
   clave comprometida como sospechoso —autentica la transicion, pero
   lo firma la clave en duda— y destruya usted mismo la copia
   comprometida en custodia: la rotacion no borra la clave vieja.
   Si no controlas la clave, asuma que todo checkpoint posterior a la
   fecha de compromiso no es fiable, aunque `verify` diga `ok: true`.
6. **Prevencion continua:** exporte el anchor y guarde el digest y la
   clave publica fuera de esta maquina; contraste en cada auditoria
   con `journal verify --expect-digest HEX` (un `expect-digest` falso
   en `checks` con `{expected, actual}` delata rollback o sustitucion
   frente al ancla externa) y con `journal verify-anchor FILE` sobre
   el artefacto exportado.

**Irrecuperable, declarado:** sin copia de la clave privada en
ninguna custodia, este journal no vuelve a sellarse: no hay camino de
producto para continuar la cadena ni para re-emitir una genesis sobre
la historia existente. Lo que si sobrevive, si la publica se conserva
(no la borre "para empezar de cero": sin publica, ni siquiera la
historia pasada verifica localmente), es la verificabilidad de los
checkpoints ya emitidos; las escrituras nuevas continuan sin sellar
(commit normal, auto-sello omitido en silencio y, si un intento de
sello falla, el error queda como warning de la operacion que
escribio). La cola sin sellar se lee siempre comparando
`head-sequence.detail.headSequence` contra
`lastCheckpoint.headSequence`: un `ok: true` con cola mayor es
historia integra pero sin firma nueva. Declarar la cadena cerrada en
el ultimo checkpoint anclado es una decision del owner; sustituir el
estado por uno nuevo (o borrar `checkpoints.jsonl` para forzar una
genesis) destruye la evidencia firmada y queda fuera de este runbook:
pare y escale al owner antes de cualquier borrado.

### Runbook 2: journal corrupto o `head.json` malformado

Diagnostico: ejecute `journal verify --project PATH --fail-on-error` y
mapee el check falso; la ausencia de un check en la salida no es un
`true` (verificado en fixture danado a proposito):

| Check falso en `journal verify` | Significado |
| --- | --- |
| `checkpoints-file` con `detail.status: "malformed"` y `reason: "checkpoints file has unterminated tail"` | Append de checkpoint truncado (crash o ENOSPC a mitad de escritura). Es el unico check de la salida: `verify` retorna temprano con `ok: false`, `signed: false` |
| `checkpoint-format` con `{line, code, message}` | Una linea completa no parsea o no es JSON canonico |
| `checkpoint-chain` con `{line, field}` | `checkpointSeq`, `prevCheckpointDigest` o `headSequence` rompen la cadena entre checkpoints |
| `checkpoint-signatures` (`public key missing`, `keyId differs from the local public key`, `invalid signature`, `no signed rotation chain connects the checkpoint keys`) | Ver runbook 1 |
| `journal-head` con `reason: "head.json missing"` | Hay historia (`operations/`, `outbox/` o archivo) sin head: `signed: true` puede seguir presente, pero `ok: false` y los checks de head/cadena se omiten |
| `journal-head` con `JOURNAL_MALFORMED` ("malformed journal head" / "journal head has invalid fields") | JSON ilegible o campos fuera de contrato (`schemaVersion`, `lastSequence`, forma de `activeOperation`, `chainHead` no hash). `journal list` y `journal checkpoint --apply` fallan con el mismo codigo, exit 1 |
| `journal-quiescent` falso con `activeOperation` | Head valido pero operacion en curso: recuperacion explicita (secciones superiores), no corrupcion |
| `event-chain` falso y `checkpoint-anchor` verdadero | Solo diverge el `chainHead` del head frente a los intents persistidos; el prefijo sellado sigue coincidiendo |
| `event-chain` y `checkpoint-anchor` falsos, con el mismo `actual` | La historia de intents persistida diverge del prefijo firmado: historia reescrita o alterada. `signed: true` describe que las firmas entre checkpoints son validas, no que los eventos actuales sean los sellados |
| `head-anchor` con `sealed: false` (siempre `ok: true`) | Informativo: escrituras posteriores al ultimo checkpoint. Comparar `headSequence` contra `checkpointSequence`; por si solo no es dano |
| `expect-digest` falso con `{expected, actual}` | El ultimo checkpoint no es el digest anclado fuera de la maquina (rollback o sustitucion) |

Contraste cruzado con `doctor --project PATH`: el check `journal`
reporta en texto los mismos estados ("journal head unreadable: ...",
"journal head is missing while history exists", campos invalidos,
operacion activa) y trae un campo `fix` que apunta a restaurar el
head desde el `backup`. Ojo: el check `integrity-key` de `doctor`
solo habla de ACL del fichero `.key`, no de si el par casa.

Orden de reparacion (no existe verbo de reparacion ni reconstruccion
automatica; los historiales corruptos fallan cerrados):

1. **Pare escritores y trabajadores** y copie tal cual la evidencia:
   `<paths.state>/journal/` y `<paths.state>/integrity/` a un destino
   fuera del arbol, antes de tocar nada. Toda reparacion posterior se
   contrasta contra esa copia.
2. **Restaure solo el artefacto danado desde un bundle verificado**
   (procedimiento de backup/restore en [lifecycle](lifecycle.md)):
   el bundle guarda `head.json`, `checkpoints.jsonl`, operaciones,
   snapshots y el keyring publico con sha256 por fichero en su
   manifiesto. El verbo `restore --apply` es create-only (rellena
   huecos, nunca sobrescribe el arbol vivo), asi que la reposicion de
   un fichero concreto en el arbol real es una copia manual del
   operador desde la copia verificada del bundle, rehaciendo el hash
   contra el manifiesto antes de copiar.
3. **Verifique en este orden, sin saltarse pasos:**

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain doctor --project PATH
   ```

   Puede afirmar la reparacion solo si el primer comando da
   `ok: true` y `signed: true` con los nueve checks habituales en
   verde (`checkpoints-file`, `checkpoint-format`,
   `checkpoint-chain`, `checkpoint-signatures`, `journal-head`,
   `head-sequence`, `head-anchor`, `event-chain`,
   `checkpoint-anchor`) y el check `journal` de `doctor` pasa.
   `head-anchor.detail.sealed: false` con
   `headSequence > checkpointSequence` significa reparacion completa
   pero cola nueva sin sellar: emita `journal checkpoint --apply`
   (exige journal sin operacion activa) y repita el `verify`.
4. **Nunca selle sobre corrupcion para "arreglarla":** con el head
   malformado, `journal checkpoint --apply` falla
   `JOURNAL_MALFORMED`; con un `chainHead` de head alterado pero con
   formato valido, sellaria el valor falso en un checkpoint nuevo y
   `event-chain` seguiria falso contra el. Tampoco edite a mano
   lineas completas de `checkpoints.jsonl` ni campos del head: el
   resultado es un estado que ningun check ha firmado.

**Cuando declarar la perdida** (y parar, escalando al owner): no hay
bundle con copia intacta del artefacto danado (o su sha256 no casa
con el manifiesto), el head falta o es malformado sin backup del
head, o `event-chain` y `checkpoint-anchor` salen ambos falsos con el
mismo `actual`. La unica excepcion manual admisible sin bundle es el
append truncado (`unterminated tail`): retirar solo la cola parcial
sin terminar —nunca una linea completa— devuelve el fichero a su
ultimo estado firmado, y aun asi exige aprobacion del owner y el
`verify` del paso 3 en verde antes de seguir. Declarar la perdida
significa fijar por escrito el ultimo `lastCheckpoint.digest`
anclado, conservar la copia de evidencia del paso 1 y decidir con el
owner si el journal sigue sin sellar o se sustituye el estado; el
producto no reconstruye heads ni historias por su cuenta.

### Runbook 3: ENOSPC durante la escritura

El fallo es del host (disco lleno), no del journal: el cursor de
verdad es que causa raiz del ENOSPC real del host sigue sin
establecerse y la cobertura automatica es inyeccion del codigo de
error en `fs.writeSync`, no un disco real agotado (seccion ENOSPC de
[verification](internal/verification.md) y limitacion declarada en
[known-limitations](known-limitations.md)). Lo que si esta fijado
por tests (`tests/enospc.test.mjs`) es el comportamiento fail-closed
en las cuatro ventanas, que es lo que el operador observa:

| Ventana de escritura | Estado observable tras el fallo |
| --- | --- |
| Reserva del head | No persiste nada: sin head nuevo, sin intent, sin outbox, sin fuente publicada ni temporales. Liberado el espacio, el reintento commitea exactamente una operacion |
| Escritura del intent | Head legible con `activeOperation` reservado y secuencia consumida; sin commit, sin outbox ni fuente. Toda escritura nueva falla `JOURNAL_RECOVERY_REQUIRED` hasta resolver la operacion |
| Publicacion de la fuente | Operacion `unconfirmed`/`prepared`, fuente ausente, head con puntero activo: la recuperacion solo admite `abandon-prepared` |
| Marcador de commit | Fuente aplicada pero sin `commit.json`; `finalize-committed` se rechaza (`JOURNAL_RECOVERY_CONFLICT`). Solo `abandon-prepared`, que preserva los bytes ya aplicados sin revertirlos |

Procedimiento:

1. **Libere espacio en el host** (accion del sistema operativo,
   fuera del producto; en este repo la acumulacion historica de
   `tests/.tmp` esta acotada por el barrido documentado en
   [verification](internal/verification.md)). No reintente la escritura a
   ciegas: si la ventana 2, 3 o 4 dejo una operacion activa, el
   reintento sera rechazado y el estado no avanza solo.
2. **Identifique la operacion** bloqueada y su digest:

   ```text
   scopegrain journal list --project PATH
   scopegrain journal show OPERATION --project PATH
   ```

   Si `journal list` falla con `JOURNAL_MALFORMED` sobre el head, el
   dano ya no es solo ENOSPC: cambie al runbook 2.
3. **Resuelva con la recuperacion explicita de las secciones
   superiores** (fichero JSON con `action`, `expectedIntentDigest`
   de `journal show` y `reason`; preview sin `--apply`, aplicacion
   con `--apply`). En las ventanas 2-4 la accion honesta es
   `abandon-prepared`: consume la secuencia reservada (nunca
   retrocede), preserva cualquier byte ya aplicado y deja la fuente
   pendiente de revision manual por separado. `finalize-committed`
   solo con marcador de commit valido presente.
4. **Verifique la salida:**

   ```text
   scopegrain journal verify --project PATH --fail-on-error
   scopegrain doctor --project PATH
   ```

   Afirmable tras el paso: head sin operacion activa, `verify` en
   verde (con la advertencia de cola sin sellar del runbook 1 si el
   auto-sello fallo por el mismo ENOSPC) y check `journal` de
   `doctor` sin fallo de recuperacion pendiente. Si
   `checkpoints.jsonl` quedo con la cola truncada (`unterminated
   tail` en `checkpoints-file`), el append toco disco lleno en la
   ventana equivocada: siga el runbook 2 desde su paso 1.

**Limites honestos:** una escritura real contra un filesystem
agotado puede partir bytes de formas que la inyeccion en
`fs.writeSync` no simula (escrituras parciales del SO, journaling del
filesystem); por eso, tras cualquier ENOSPC real, el orden es
`verify` + `doctor` antes de declarar el journal sano, y la
restauracion desde bundle (runbook 2) si algun check sale falso. El
journal no libera espacio, no rota temporales ajenos ni convierte un
`abandon-prepared` en un commit: lo no confirmado se conserva como
evidencia y se resuelve fuera, a mano.

