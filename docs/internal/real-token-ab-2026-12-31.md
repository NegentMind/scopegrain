# A/B real de tokens y coste con modelo pago (2026-12-31)

Diseno pre-registrado antes de ejecutar las sesiones; resultados y limites al
final. Tareas `3fde81a8-fe4d-4937-89e2-460e00a28c97` (reducir material
inyectado/contexto) y `9e465b01-fbd4-4ada-a081-4009a862b935`
(presupuestos/compresion). Rama/worktree `spike/real-token-ab` (base develop
`70293b9e`). No se toco el checkout principal ni VantaDB.

## Resumen

- **Gasto real total: USD 0.0370** en 12 sesiones pagadas (tope autorizado
  ~USD 2.00; coste leido de `step_finish` y de `session_v2` en la DB aislada
  por sesion). Modelo pago usado: `openrouter/deepseek/deepseek-v4.1-flash-1214`
  (mismo linaje DeepSeek V4.1 Flash 1214, contexto 1,048,576).
- **`3fde81a8` (material inyectado): respalda la reduccion.** La proyeccion
  curada (1 skill) frente a la completa (316 skills) baja el primer request de
  75,390 a 45,351 tokens de media (-30,039; **-39.85%**) y el prompt total de
  sesion de 612,341 a 358,317 (-41.48%), con **3/3 exito en ambos brazos** y
  sin cambios en archivos. El coste facturado medio no bajo en esta muestra
  (USD 0.0016 vs 0.0063) porque el coste real varia con el hit de cache del
  proveedor y n=3; los tokens si bajan de forma consistente.
- **`9e465b01` (compresion opt-in): respalda la mejora de tokens con un
  limite de superficie.** En las dos repeticiones limpias de 2 pasos, la cola
  comprimida baja el prompt total de 104,411 a 95,968 tokens (-8.09%) y los
  bytes maximos de contexto de 247,846 a 213,859 (-13.71%); la tercera
  repeticion comprimida se desvio a 5 pasos/266,666 tokens (peticion de shell
  auto-rechazada), de modo que la media del brazo sube a 152,867 (+46.41%):
  **no se generaliza con n=3**. **3/3 exito en ambos brazos**. La compresion
  solo se pudo ejercitar con un servidor MCP de fixture que llama la misma
  `assembleContextPacket`; el MCP/CLI publico no expone `compress`.

## Diseno pre-registrado

### Modelo y presupuesto

- Host: `opencode v2.7.0` (`@opencode/cli`), Windows, Node v26.8.1.
- Modelo pago previsto inicialmente: `opencode-go/deepseek-v4.1-flash`.
  El primer intento devolvio `401 api_key_expired` ("This API key has
  expired") sin tokens ni coste. Se corrigio el detector para detenerse en
  401/402/403/429 y, antes de recoger datos, se eligio el proveedor pago
  verificado mas economico del catalogo local (`models.json`):
  `openrouter/deepseek/deepseek-v4.1-flash-1214` (entrada USD 0.01/M, salida
  USD 0.06/M, cache read USD 0.00/M, contexto 1,048,576). El coste real de
  cada sesion se leyo de `step_finish` y de `session_v2`, no de la estimacion
  de catalogo.
- Tope de gasto duro: USD 2.00 acumulados. Antes de cada sesion el script
  estima USD 0.15 o `1.5x` el maximo observado (el mayor) y no arranca si
  `gastado + estimacion > 2.00`. Tras cada sesion actualiza el gasto real y se
  detiene con cualquier error de credenciales/402/429/cuota.
- `n = 3` repeticiones por brazo en cada experimento (12 sesiones maximo),
  sesiones nuevas aisladas: `OPENCODE_CONFIG_DIR` vacio y `OPENCODE_DB`
  temporales por sesion, fixture git desechable fuera del repo, sin tocar el
  checkout principal, VantaDB ni configuracion global del propietario. Cada
  sesion fija `OPENCODE_DISABLE_AUTOUPDATE=true` y no imprime secretos.

### Experimento 1 (`3fde81a8`): material inyectado

- Brazos: `full` = `host activate --host opencode --apply` sin seleccion
  (proyecta las 316 skills del catalogo, 82 agentes, 38 comandos, plugin y
  MCP); `curated` = misma activacion con
  `--entry "agent/*,command*,hook-gate*,mcp-config,skill/organic-driven-development"`
  (1 skill proyectada, mismo catalogo de 316 en `.scopegrain/skills`, mismos
  agentes/comandos/plugin/MCP). Fixtures separados pero identicos salvo el
  nombre de carpeta (README.md y math.mjs).
- Prompt identico en ambos brazos (espanol, sin mencionar Scopegrain):
  "Necesito cambiar la API de math.mjs para aceptar decimales, pero no se si
  es un cambio pequeno o requiere especificacion formal. No modifiques
  archivos: dime como abordarlo segun la guia del proyecto que corresponda y
  cita el nombre exacto de la skill que seguiste."
- Exito: la respuesta cita `organic-driven-development` (skill esperada) y
  menciona `math.mjs`, y los archivos del fixture quedan intactos.

### Experimento 2 (`9e465b01`): compresion opt-in del worklog

- Hallazgo de partida: `compress: true` existe en
  `assembleContextPacket`, pero no esta expuesto por el MCP/CLI publico; solo
  el script `scripts/context-cost.mjs --compress` y tests lo ejercitan. Para
  poder hacer A/B real en host se usa un servidor MCP local de fixture
  (`scripts/real-token-ab-context-server.mjs`) que expone solo
  `scopegrain_context` y llama la misma `assembleContextPacket`; ambos brazos
  usan el mismo servidor y esquema, cambiando solo `SCOPEGRAIN_AB_COMPRESS`.
- Fixture comun: activacion curada + 60 entradas `progress` y 60 `activity`
  (ultima `progress-59` con accion pendiente "rename mul to multiply in
  math.mjs"), con `SCOPEGRAIN_AB_DEFAULT_TAIL=60` en ambos brazos para que la
  cola larga active la compresion (opt-in, `maxEntries=6`).
- Brazos: `plain` (`SCOPEGRAIN_AB_COMPRESS=0`) vs `compressed`
  (`SCOPEGRAIN_AB_COMPRESS=1`). Prompt identico: "Usa el contexto del
  proyecto para revisar el ultimo registro de progreso. Responde en una sola
  linea con el titulo exacto del ultimo registro y la accion de codigo
  pendiente que indica. No modifiques archivos."
- Exito: la respuesta contiene `progress-59` y `multiply`, y los archivos del
  fixture quedan intactos.

### Metricas y analisis

- Por sesion: tokens de prompt del primer request
  (`input+cache.read+cache.write` del primer `step_finish`), prompt total,
  output/reasoning, cache, coste real (`cost` de eventos y DB), duracion de
  pared, pasos, tools/errores, bytes de contexto del log opt-in
  (`SCOPEGRAIN_OPENCODE_USAGE_LOG=1`, max y peticiones), exito y cambios de
  archivos.
- Agregado por brazo: n, media, minimo y maximo (sin pruebas de
  significancia con n=3; se reporta la dispersion observada).
- Reproduccion: `node scripts/real-token-ab.mjs --live --workdir DIR
  --model openrouter/deepseek/deepseek-v4.1-flash-1214 --n 3 --max-usd 2
  --out FILE`.

## Resultados

### Gasto y sesiones

- Gasto real total: **USD 0.03699953** (12 sesiones; 0 en el intento fallido
  con `opencode-go` por clave expirada). Tope: USD 2.00. `cost` de
  `step_finish` y de `session_v2` coinciden en todas las sesiones.
- Exito: **12/12** (6/6 `3fde81a8`, 6/6 `9e465b01`); archivos de fixture sin
  cambios en las 12 sesiones.

| Label | Sesion | Pasos | Tools (err) | 1er prompt | Prompt total | Output/Reas | Coste USD | Tiempo s | Exito |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `exp1_full_r1` | `ses_d3122d3d9ffeEKVYFRrIWTsHn0` | 7 | 13 (0) | 75,390 | 628,996 | 1,357/1,577 | 0.0025 | 60.5 | si |
| `exp1_full_r2` | `ses_d3121e608ffeHL6V6VPDtnB5i2` | 7 | 13 (0) | 75,390 | 627,082 | 1,396/1,453 | 0.0014 | 46.6 | si |
| `exp1_full_r3` | `ses_d31212c36ffeIw6NZb8p40GL3g` | 7 | 9 (0) | 75,390 | 580,945 | 1,189/1,814 | 0.0009 | 53.4 | si |
| `exp1_curated_r1` | `ses_d31205ff8ffeval2E0H7Sh9nmQ` | 7 | 11 (0) | 45,357 | 370,080 | 1,650/1,111 | 0.0100 | 48.6 | si |
| `exp1_curated_r2` | `ses_d311f9f99ffecwXrordjQ7SZtv` | 7 | 13 (1) | 45,357 | 398,498 | 1,217/2,040 | 0.0079 | 44.6 | si |
| `exp1_curated_r3` | `ses_d311eedb1ffee0a8inpVPT3xQR` | 6 | 9 (0) | 45,338 | 306,373 | 1,161/1,896 | 0.0009 | 43.4 | si |
| `exp2_plain_r1` | `ses_d311e3c7bffej37sCi3JlrFzf2` | 2 | 1 (0) | 45,328 | 104,401 | 94/262 | 0.0013 | 13.7 | si |
| `exp2_plain_r2` | `ses_d311e095dffeSIxupoYIY0utv5` | 2 | 1 (0) | 45,328 | 104,407 | 63/296 | 0.0004 | 9.9 | si |
| `exp2_plain_r3` | `ses_d311de14effeG6UsbdgbPxdJq1` | 2 | 1 (0) | 45,347 | 104,426 | 85/210 | 0.0068 | 10.6 | si |
| `exp2_compressed_r1` | `ses_d311db7a2ffe4dhbRU0t4TQes6` | 5 | 5 (1) | 45,328 | 266,666 | 334/496 | 0.0007 | 25.1 | si |
| `exp2_compressed_r2` | `ses_d311d54d0ffep0XzmRHpMbaE9b` | 2 | 1 (0) | 45,347 | 95,979 | 96/274 | 0.0027 | 10.9 | si |
| `exp2_compressed_r3` | `ses_d311d2a70ffeQUiwZeWZLoGI6Y` | 2 | 1 (0) | 45,347 | 95,956 | 65/228 | 0.0015 | 10.3 | si |

### Agregado por brazo (media; min-max)

| Experimento:brazo | n | Exito | 1er prompt | Prompt total | Coste USD | Tiempo s | Pasos | Tools (err) | `contextBytesMax` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `exp1:full` | 3 | 3/3 | 75,390 | 612,341 (580,945-628,996) | 0.0016 (0.0009-0.0025) | 53.5 | 7.0 | 11.7 (0) | 443,178 |
| `exp1:curated` | 3 | 3/3 | 45,351 (45,338-45,357) | 358,317 (306,373-398,498) | 0.0063 (0.0009-0.0100) | 45.5 | 6.7 | 11.0 (0.3) | 281,088 |
| `exp2:plain` | 3 | 3/3 | 45,334 (45,328-45,347) | 104,411 (104,401-104,426) | 0.0028 (0.0004-0.0068) | 11.4 | 2.0 | 1.0 (0) | 247,846 |
| `exp2:compressed` | 3 | 3/3 | 45,341 (45,328-45,347) | 152,867 (95,956-266,666) | 0.0016 (0.0007-0.0027) | 15.4 | 3.0 | 2.3 (0.3) | 221,754 |

### Lectura honesta

- **Primer request (`3fde81a8`)**: el ahorro de tokens es consistente y casi
  determinista (75,390 vs 45,338-45,357; -39.85%). Es la senal principal de
  reducir material inyectado; el prompt total tambien baja (-41.48% de media)
  con pasos equivalentes (7.0 vs 6.7) y sin perder exito (3/3 vs 3/3).
- **Coste (`3fde81a8`)**: contrariamente a lo esperado por tokens, el coste
  facturado medio observado no fue menor en `curated` (0.0063 vs 0.0016 USD).
  Los pasos individuales muestran que el coste real por request depende del
  cache hit del proveedor (tokens `cache.read` y `input` se facturan muy
  distinto) y el orden de ejecucion pudo calentar la cache de `full`; con
  n=3 y coste total de centavos, no se concluye ahorro monetario en este
  proveedor. Si se confirma la tarifa de catalogo, la bajada de tokens si
  reduce el coste teorico.
- **Compresion (`9e465b01`)**: el paquete comprimido elimina ~33.9 KB / ~8.4k
  tokens por request en las dos repeticiones limpias de 2 pasos (prompt total
  104,411 -> 95,968; -8.09%), y la respuesta conserva `progress-59` y la
  accion `rename mul to multiply` (3/3 vs 3/3). La repeticion
  `exp2_compressed_r1` hizo 5 pasos y una peticion de shell auto-rechazada
  (`Get-Content '.scopegrain\memory\progress.jsonl' -Tail 3`), disparando su
  prompt a 266,666 tokens y la media del brazo a 152,867 (+46.41%): con n=3
  la varianza del modelo domina la media y **la media del brazo no debe
  citarse como mejora**; la comparacion valida es por sesion equivalente.
  `exp1_curated_r2` tambien tuvo un error de tool (shell auto-rechazado).
- **Coste total**: USD 0.037; los errores de credenciales de `opencode-go`
  costaron 0 y no produjeron tokens.

## Conclusion sobre las tareas

- **`3fde81a8`**: la medicion real respalda la mejora offline/proyeccion
  curada: menos material inyectado reduce tokens reales de prompt de forma
  fuerte (-39.85% en el primer request, -41.48% en sesion) sin degradar el
  exito (n=3). No hay evidencia de ahorro monetario con este proveedor por la
  varianza de cache (n=3); falta mas n o medicion de coste con cache
  controlada. El A/B cubre la proyeccion curada de skills; los avisos de
  presupuesto y el techo `packetBudgetTokens=16000` siguen validados solo
  offline (el host no pasa `tokenBudget` por defecto).
- **`9e465b01`**: la medicion real respalda la compresion opt-in (ahorro de
  ~8.4k tokens/request y ~33.9 KB de contexto en el caso limpio, 3/3 exito),
  pero **no reduce el prompt si el modelo da pasos extra** y hoy no es
  accionable desde el host: `compress: true` no esta expuesto por el CLI/MCP
  publico. Para cerrar el contrato de la tarea falta decidir el cableado
  opt-in (p. ej. flag/env) y repetir el A/B con n mayor; los presupuestos
  usables (`reserve=2048`, `ratio=0.6`) siguen con evidencia determinista
  offline.

## Limites

- n=3 por brazo, un modelo (`deepseek-v4.1-flash-1214`), un proveedor
  (`openrouter`), una maquina Windows; varianza alta de pasos y de cache del
  proveedor. No se calculan pruebas de significancia ni se generaliza.
- El coste real por request varia con `cache.read`/`input` y no es proporcional
  solo al token total; el total gastado (USD 0.037) esta muy por debajo del
  tope de USD 2.00.
- El experimento 2 usa un servidor MCP local de fixture
  (`scripts/real-token-ab-context-server.mjs`) porque el servidor publico no
  expone `compress`; llama la misma `assembleContextPacket` y en ambos brazos
  cambia solo el flag. No mide el transporte MCP publico completo.
- El fixture no enrola workspace ni VantaDB; no se probo VantaDB (congelado y
  opcional). Los prompts no usan `--auto`; los shell que piden permiso se
  auto-rechazan (afecto a `exp1_curated_r2` y `exp2_compressed_r1`).
- La clave `opencode-go` expirada se documento como limite operativo del
  proveedor; no se inventaron credenciales ni costes.
