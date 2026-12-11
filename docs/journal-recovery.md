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
igual que en las creaciones.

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
de pendientes, la antiguedad del indice mas viejo y avisa a capacidad plena.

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
[records-integrity-design](records-integrity-design.md).

### Si pierdes la clave o se ve comprometida

- **Rotar no es recuperar.** `journal rotate-key` exige la clave activa
  vigente para firmar la transicion; sin ella no existe rotacion valida.
  Reemplazar la clave a mano sin registro firmado rompe `journal verify`
  en vez de continuar en silencio: es el comportamiento buscado, no un
  error a parchear borrando checkpoints.
- **Perdida de la clave activa.** Los checkpoints ya emitidos siguen
  siendo verificables contra el keyring publico conservado, pero no se
  pueden emitir checkpoints nuevos ni continuar la cadena. La salida es
  restaurar clave y estado desde backup (la copia completa de
  `<paths.state>/integrity/` junto con el journal, no solo la clave) y
  verificar con `journal verify`. Sin backup, el journal continua sin
  sellar: `verify` lo reportara sobre lo nuevo y la historia posterior
  carecera de checkpoints firmados hasta re-emitir una clave nueva como
  genesis separada, que no continua la cadena anterior a efectos de
  confianza.
- **Compromiso.** Si aun controlas la clave, rota de inmediato, pero
  trata el registro de rotacion firmado por la clave comprometida como
  sospechoso y ancla el ultimo digest conocido bueno fuera de la
  maquina cuanto antes. Si no la controlas, asume que todo checkpoint
  posterior a la fecha de compromiso no es fiable.
- **Prevencion.** Exporta el anchor (`journal export-anchor`) y guarda
  el digest y la clave publica fuera de esta maquina: es la unica
  copia que protege si se pierden clave y journal a la vez.

