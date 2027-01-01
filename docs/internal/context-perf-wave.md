# Ola de rendimiento de `context` (2027-01-01)

Perfilado y optimizacion del camino caliente de `scopegrain context` (tarea
`c358c131-7be8-4e85-9370-423b1f53e630`). Rama/worktree `spike/context-perf`
(base develop `1abf21c2`). No se toco el checkout principal ni VantaDB: el
estado operativo se copio en solo lectura dentro del worktree (`.scopegrain/`
esta ignorado por git) para medir sobre el corpus real.

## Resumen

- **`context` CLI en frio de cache de estructura** (borrando
  `state/cache/structure-status.json`, `--no-vantadb`): mediana **1222 ms ->
  836 ms** (rango 1119-1548 -> 721-989, n=5). Bajo 1 s en todas las corridas
  medidas.
- **`assembleContextPacket` en proceso** (`scripts/context-cost.mjs`):
  - estructura en frio: mediana **1010 ms -> 652 ms** (-35,4%, n=7);
  - cache de estructura caliente: mediana **432 ms -> 288 ms** (-33,3%, n=7).
- **`scanStructure(..., { statOnly: true })`** sobre 2019 ficheros:
  `lstatSync` **14.398 -> 3.038** (-78,9%); mediana 5 corridas **561 ms ->
  250 ms**.
- **Syscalls del CLI `context --no-vantadb`** (estructura en frio):
  `lstatSync` **15.224 -> 3.726** (-75,5%); aperturas acotadas
  (`readFileLimited`) **151 -> 138** (-8,6%: 12 relecturas duplicadas de tarea
  y 1 bind de workspace duplicado eliminados).
- Sin cambios de forma del paquete ni de semantica de frescura: los mismos
  flags, mismas secciones, mismos codigos de error y mismo debounce de 30 s
  para el estado de estructura.

## Metodologia reproducible

1. Worktree `spike/context-perf` en `1abf21c2` con `node_modules` instalado.
2. Copia de solo lectura del estado `.scopegrain/` del checkout principal al
   worktree (ignorado por git): 53 tareas JSON, 20 planes JSON, 137 pendientes
   de outbox, 21 sesiones, indice de estructura de 2019 ficheros. Se refresca
   el indice dentro del worktree (`structure refresh --apply`) para medir con
   el estado fresco.
3. Arbol base equivalente: `git archive 1abf21c2` extraido en un directorio
   temporal con la misma copia de `.scopegrain/` y su indice refrescado alli
   (los mtimes del archivo extraido difieren, por eso se refresca en ambos).
4. Mediciones intercaladas base/actual en la misma sesion de maquina:
   - en proceso: `node scripts/context-cost.mjs --project <arbol> --no-index`
     (usa `assembleContextPacket` con `noVantadb: true`);
   - CLI: `node bin/scopegrain.mjs context --project <arbol> --no-vantadb`;
   - "frio" = se borra `state/cache/structure-status.json` antes de cada
     corrida; "caliente" = el paquete se ejecuta dentro de la ventana de 30 s
     del debounce, de modo que `structureStatus` sirve la cache;
   - conteo de syscalls: `node --require <tracer> ...` que envuelve
     `fs.lstatSync`/`fs.openSync` y cuenta por llamada (solo para diagnostico,
     no se versiona).
5. Limite de ruido: la maquina mostro varianza alta de E/S (Defender/indice).
   Por eso la evidencia incluye conteos deterministas de syscalls y tests que
   acotan llamadas, no solo tiempos.

## Cuellos identificados

- `scanStructure` stat-only resolvia cada fichero con `resolveInside`, que
  recorre la cadena de segmentos con `assertNoSymlinkChain` (un `lstat` por
  segmento) y ademas hacia otro `lstat` del fichero: ~15.200 `lstat` para 2018
  ficheros.
- `readStructureIndex` abria y parseaba el indice completo en cada llamada
  (estado, slice relevante del paquete, doctor) sin memo por proceso.
- `evaluateMethodology` (rama ligera) llamaba `planBlockersForTask` sin pasar
  la tarea ya cargada; `planMembershipsForTask` reabria 12 tareas JSON de
  candidatos en el paquete.
- `assembleContextPacket` hacia un segundo `bindWorkspace` para el savepoint
  (otra lectura de `workspace.json` y otro `statSync` de identidad de raiz).
- `listPlans` resolvia `plansDirAbs` por cada plan (`resolveInside` completo)
  y hacia `lstat` del fichero dos veces (listado y `getPlan`).

## Cambios

- `src/discovery/structure.mjs`:
  - un unico `Set` `verifiedDirs` por recorrido con `resolveInside(..., {
    verifiedDirs })`; los hijos directos de un directorio ya verificado se
    unen por nombre (el nombre viene de `readdir` y ya paso
    `toCanonicalRelative`) y se hacen un solo `lstat` para la firma;
  - memo por proceso de `readStructureIndex` bajo firma
    `(size, mtimeMs, ctimeMs, ino)` con `forgetStructureIndex()` y
    invalidacion en `writeStructureIndex`; mismo contrato que
    `task-registry.mjs` (documento compartido inmutable, fallos no se
    cachean).
- `src/core/paths.mjs`: `assertNoSymlinkChain` registra la raiz validada en
  `verifiedDirs` de la misma operacion (si es symlink o no-directorio sigue
  lanzando en la primera validacion y nunca se cachea); residual TOCTOU igual
  al patron P-02b ya usado por catalogo/doctor.
- `src/core/methodology.mjs`: pasa `task` a `planMembershipsForTask` y
  `planBlockersForTask` (rama ligera y closeContract).
- `src/core/context-packet.mjs`: reutiliza el binding autenticado del journal
  para el savepoint; cada lectura del journal sigue revalidando el descriptor
  via el binding.
- `src/core/plans/read.mjs`: `listPlans` reutiliza la resolucion del
  directorio y el `lstat` del listado (`readPlanFile(file, key, fst)`).
- `tests/perf-wave-context-hotpath.test.mjs`: guardas deterministas de
  `lstat` en el escaneo stat-only, memo/invalidacion de
  `readStructureIndex`, una sola apertura por tarea candidata en readiness y
  reuso del binding de workspace (<= 3 lecturas de `workspace.json`).

## Antes / despues

| Medicion | Base `1abf21c2` | Actual | Cambio |
| --- | --- | --- | --- |
| `scanStructure` stat-only, `lstatSync` (2019 ficheros) | 14.398 | 3.038 | -78,9% |
| `scanStructure` stat-only, mediana 5 corridas | 561 ms (475-659) | 250 ms (216-365) | -55,4% |
| `context-cost` estructura frio, mediana n=7 | 1010 ms (669-1229) | 652 ms (460-726) | -35,4% |
| `context-cost` estructura caliente, mediana n=7 | 432 ms (298-478) | 288 ms (260-420) | -33,3% |
| CLI `context --no-vantadb` frio, mediana n=5 | 1222 ms (1119-1548) | 836 ms (721-989) | -31,6% |
| CLI `context --no-vantadb` caliente, mediana n=5 | 1037 ms (884-1235) | 845 ms (642-1072) | -18,5% |
| CLI, `lstatSync` por invocacion | 15.224 | 3.726 | -75,5% |
| CLI, aperturas `readFileLimited` | 151 | 138 | -8,6% |

Objetivo del owner (`context < 1 s`): cumplido en las mediciones en proceso
(frio y caliente) y en CLI frio/caliente por mediana; una corrida CLI caliente
bajo carga alta llego a 1072 ms, dentro del ruido de E/S observado en la
maquina.

## Limites y pendientes

- **VantaDB domina el tiempo cuando esta inscrito y lento**: sin
  `--no-vantadb`, en esta maquina `context` tardo 17,9 s porque
  `vantadb-server.exe` agoto el timeout documentado de 15 s
  (`VANTADB_TIMEOUT`, `docs/cli-reference.md`). No se cambio el timeout por
  defecto (cambio de semantica documentada); las mediciones usan
  `--no-vantadb`. Si el owner quiere `<1 s` con VantaDB inscrito, la decision
  pendiente es un presupuesto de rehidratacion menor o su desacoplamiento.
- No se reduce el trabajo de validacion del contrato (se siguen leyendo y
  validando tareas, planes, docs derivados y manifiesto de archivo con los
  mismos codigos); no se debilita ningun gate ni se omite deteccion de
  symlinks.
- La cache de estado de estructura sigue siendo opt-in por `debounceMs` (30 s
  por defecto en `context`); `structureStatus` con `debounceMs: 0` sigue sin
  escribir y hace el recorrido stat-only, ahora mas barato.
- El arranque ESM (107 modulos cargados por `context`) no se toco; queda como
  margen futuro si se quiere bajar de ~700-850 ms en CLI.
- Los tests no imponen umbrales de tiempo (evitan flake); imponen cotas de
  syscalls y de aperturas, y la medicion de tiempos se documenta aqui.
