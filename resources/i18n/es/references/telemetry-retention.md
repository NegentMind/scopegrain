# Bandas de retención de telemetría derivada (tarea 427)

Política de retención para **solo la telemetría local derivada**: resúmenes
de host producidos por los adaptadores de telemetría y la base de datos local
del plugin externo `opencode-telemetry`. Corre bajo demanda desde el script
runner — no hay daemon, ni scheduler, ni recolección continua.

Frontera, enunciada una vez y forzada por construcción:

- El **journal de registros** (`src/core/journal`, `.scopegrain/state/journal`)
  es evidencia: se archiva intacto y nunca se borra. La compactación preserva
  la evidencia por diseño. Esta política nunca lo lee, lo pliega ni lo borra,
  y ningún camino de código aquí lo toca.
- El formato de exportación de telemetría piloto (decisión de sal de la tarea
  536, `docs/pilots/telemetry-export.md` sección 11) no cambia. Los rollups
  derivan de resúmenes/exportaciones existentes; sin cambio de formato, sin
  nueva sal.

## Qué se acumula en realidad (medido el 2026-12-11, esta máquina)

Método: recorrido recursivo por tamaño de fichero más inspección SQLite de
solo lectura (`mode=ro`) de la base del plugin; conteos re-medidos en cada
paso porque la base está viva mientras el host corre.

| Artefacto | Ubicación | Tamaño medido | Contenidos |
|---|---|---|---|
| Base del plugin (externa, no propiedad de este repo) | `%LOCALAPPDATA%\opencode-telemetry\data.db` (+ `-wal`, `-shm`) | 12,107,568 B total (db 7,897,088 + wal 4,177,712 + shm 32,768) a las 22:28Z y creciendo | 227 sesiones, 8,798 turnos, 14,610 llamadas a herramientas a herramientas — todo datado el 2026-12-11 (el plugin se instaló ese día) |
| Exportaciones piloto | `pilot-export/telemetry-*.json` en la raíz del proyecto | ausentes (0 ficheros) | el exportador es create-only y no se ha aplicado en este proyecto |
| Resúmenes del adaptador-361 | — | no persistidos | `summarizeOpenCodeTelemetry` es puro; sus únicos consumidores en el repo son tests. Hoy no se acumula ningún fichero de resumen |
| Informes de telemetría f3 | `.scopegrain/reports/f3-telemetry-*.json` | 6,331 B en 3 ficheros | registros de informe/verificación, no flujos de telemetría en bruto; no son objetivos de retención |

La base del plugin es por tanto el único almacén realmente acumulable, y está
fuera de este repositorio. El entregable para ella es esta política más el
procedimiento de plegado y purga de más abajo, demostrado primero sobre una
**copia temporal** — la base real nunca se purga sin esa prueba, y no se purgó
en el lote 427 (solo dry-run).

## Bandas

Una política declarada tiene exactamente tres campos (forma cerrada; las
claves desconocidas fallan cerradas):

```json
{ "rawRetentionDays": 8, "maxDiskBytes": 8388608 }
```

- `rawRetentionDays` (requerido, entero >= 0): los eventos en bruto más
  jóvenes que este número de días se retienen intactos. El valor de referencia
  es 8 (el patrón agentglass que cita el contrato de la tarea: plegar a los 8
  días).
- `maxDiskBytes` (requerido, entero positivo): presupuesto de disco declarado
  para el almacén. La presión de presupuesto se **reporta** (`overBudget`),
  nunca se fuerza borrando datos retenidos o no plegados.
- `rollupRetentionDays` (opcional): los rollups son permanentes por default
  (`null`). Cuando se declara, los rollups más viejos que la banda se reportan
  como expirados por el planificador puro; borrar rollups almacenados sigue
  siendo una decisión explícita del adaptador, nunca implícita por el
  presupuesto.

Flujo por pasada:

1. **Banda en bruto** — los eventos con timestamp parseable en o después del
   corte (`now - rawRetentionDays`) permanecen exactamente como están.
2. **Plegado** — los eventos más viejos se pliegan en agregados diarios
   agrupados por (día, cadena/raíz, tarea declarada, plan declarado, postura
   de coste, moneda). Los totales de tokens
   (input/output/cacheRead/cacheWrite/reasoning, con total = input + output),
   los conteos de turnos y llamadas a herramientas, las duraciones, los
   tamaños en bytes y el coste se suman todos al rollup. Las posturas de coste
   nunca se mezclan: los importes declarados, estimados, reales y no
   disponibles se pliegan en grupos separados, preservando las posturas por
   cifra del adaptador 361 (un importe declarado por el host permanece
   `declared`; nunca se eleva a `real`).
3. **Verificación (cuadre)** — los totales del rollup deben cuadrar exactamente
   con los totales pre-purga del subconjunto plegado, por grupo, antes de que
   pueda borrarse ninguna fila en bruto. Cualquier mismatch aborta la pasada
   sin borrar nada.
4. **Purga** — solo se borran filas en bruto plegadas, verificadas y expiradas.

Los eventos sin timestamp parseable o sin id nunca los pliega el planificador y
nunca se purgan; se cuentan como `invalidRetained` para que el operador los
vea.

## Default seguro

Sin política configurada (sin fichero de política, sin flags de política)
significa: `configured: false`, cero rollups escritos, cero filas borradas —
en el planificador puro, en el runner de eventos y en el adaptador SQLite por
igual. Una política presente pero inválida (días negativos, presupuesto
ausente, claves desconocidas) falla cerrada con `RETENTION_POLICY_INVALID`
antes de que se produzca ningún plan. No hay ningún valor de retención
implícito en ningún sitio.

## Específicos de la base del plugin

Tablas: `sessions` (agregado por sesión incl. `est_cost_usd`), `turns`,
`tool_calls`. El adaptador (`src/telemetry/retention-sqlite.mjs`, Node >= 22.5
para `node:sqlite`):

- pliega `turns`/`tool_calls` expirados en `telemetry_rollups_daily` agrupados
  por (día, sesión raíz) usando la cadena padre, más una dimensión
  `cost_posture`;
- atribuye el `est_cost_usd` de una sesión al rollup solo cuando **todos** sus
  turnos presentes son plegables, registrado con postura `estimated` — esa
  cifra es la propia estimación de precios del plugin, y Scopegrain practica
  la misma disciplina de no-elevación que exige a los adaptadores: no se
  reetiqueta como `declared` ni como `real`. (Los resúmenes del adaptador-361
  conservan la postura que el host declaró, `declared` incluida; la etiqueta
  sigue a la fuente, nunca a la conveniencia.)
- sigue watermarks (`_scopegrain_retention_state`) y marcadores de coste
  plegado (`_scopegrain_retention_cost_folded`) para que las re-ejecuciones
  sean incrementales e idempotentes — las filas ya plegadas nunca se cuentan
  dos veces;
- **nunca borra de `sessions`**: es el agregado de coste permanente por
  sesión. Su propio crecimiento (una fila por sesión) es una fuga mucho más
  lenta que los turnos/llamadas en bruto y se señala como trabajo residual, no
  se resuelve en silencio aquí.

Procedimiento de aplicación (una transacción, todo-o-nada):

1. Dry-run primero (`--db PATH` sin `--apply`): plan de solo lectura con
   conteos, bytes, presión de presupuesto y el conjunto de purga.
2. Cierra el host/plugin para que la base quede quieta.
3. `--apply` toma primero una copia online (`VACUUM INTO`, síncrona y
   consistente bajo WAL; nunca sobrescribe una copia existente), luego pliega,
   verifica contra los totales pre-purga **dentro** de la transacción, borra las
   filas plegadas y commitea solo si cada comprobación cuadra. Cualquier fallo
   hace rollback de todo.
4. `VACUUM` (reclamar disco) corre solo con `--vacuum` explícito.
5. El informe lleva conteos y bytes antes/después, conteos borrados, ruta de la
   copia y booleanos de verificación.

## Invocación

```bash
# SQLite plugin DB (dry-run by default)
node scripts/telemetry-retention.mjs --db %LOCALAPPDATA%\opencode-telemetry\data.db \
  --raw-days 8 --max-disk-bytes 8388608
node scripts/telemetry-retention.mjs --db PATH --policy-file policy.json --apply [--vacuum]

# JSON event files derived from adapter summaries
node scripts/telemetry-retention.mjs --events FILE.json --raw-days 8 --max-disk-bytes 8388608
node scripts/telemetry-retention.mjs --events FILE.json --policy-file policy.json --apply
```

El modo de eventos hace copia del fichero de entrada (`.bak-<timestamp>`,
nunca sobrescrito), escribe los rollups mergeados a `FILE.json.rollups.json`
**antes** de reescribir el fichero de eventos sin las filas purgadas — un crash
entre medias puede duplicar un plegado al re-ejecutar pero nunca perder uno en
silencio. Códigos de salida: 0 ok (incluido el no-op sin política), 2 error de
uso/política, 1 fallo de verificación o de runtime (nada purgado).

## Evidencia del lote 427 (copia temporal, nunca la base real)

Copia consistente de la base viva del plugin hecha con la API de backup SQLite
(8,792 turnos, 14,601 llamadas a herramientas, 227 sesiones), luego una pasada
de aplicación con `rawRetentionDays: 0`:

- borrados: 8,792 turnos + 14,601 llamadas a herramientas; sesiones intactas
  (227, suma de coste estimado 8.02608512 antes y después);
- las sumas del rollup igualan exactamente los totales pre-purga: input
  82,693,803, output 3,033,536, lectura-cacheada 2,230,717,420, reasoning
  2,463,831, latencia 119,738,167 ms, args de herramientas 6,332,392 B,
  resultados de herramientas 126,234,529 B, duración de herramientas
  59,407,057 ms, coste 8.02608512;
- tamaño de fichero 7,909,376 B -> 294,912 B tras VACUUM explícito; la copia
  pre-purga se retuvo junto a la copia.

Un dry-run de solo lectura contra la base real con la política de referencia (8
días, presupuesto de 8 MiB) reportó 0 filas purgables (todos los datos tienen
menos de 8 días) y `overBudget: true` con 12,107,568 B — un hallazgo para el
operador, sin borrar nada.

## Limitaciones

- El bloqueo de ficheros de Windows puede volver lenta la fontanería SQLite
  ingenua in-process (el `backup()` asíncrono de `node:sqlite` se atascó ~30 s
  en una segunda llamada in-process durante el desarrollo; el adaptador usa por
  tanto `VACUUM INTO` síncrono).
- `sessions` crece en una fila agregada por sesión para siempre bajo esta
  política; acotarla necesita su propia decisión declarada (lleva el único
  registro de coste por sesión).
- El modo de eventos asume que el operador corre una pasada cada vez sobre un
  fichero; los escritores concurrentes están fuera de alcance.
