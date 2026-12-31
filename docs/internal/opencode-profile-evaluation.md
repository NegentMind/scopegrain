# Evaluación: perfiles MCP `full` vs `core` en OpenCode Code Mode

Fecha: 2026-12-31. Tarea `76ebdd0c-a22d-47d3-9f59-ad753fe7e0da` (plan
`opencode-native-experiments`). Rama/worktree `spike/mcp-profile-context`
(base `b92008d0`). Host: `opencode v2.7.0`. Modelo: free, coste 0.

## Resumen y recomendación

**Recomendación: mantener `full` como perfil por defecto** (no cambiar
`host activate`/`init` ni el valor por defecto de `develop`). `--tools core`
sigue siendo opt-in manual para quien necesite una superficie acotada.

Motivos medidos:

1. **En Code Mode el perfil no cambia el prompt ni el coste de contexto.**
   En las 12 sesiones el blob de instrucciones del sistema es idéntico entre
   perfiles (`core/codemode` 8.784 caracteres, mismo hash `0abc71b23a…`;
   `core/skill-guidance` 235.640; `core/instructions` 4.743). El prompt solo
   añade la línea `- scopegrain` al conectar el namespace; las 79 o 26
   definiciones de `tools/list` no se envían al modelo. El primer request de
   cada sesión mide 75.255–75.320 tokens (~75,3k, variación ≤0,1%), sin
   diferencia por perfil.
2. **El ahorro real de `core` es de protocolo, no de sesión.** Bajo
   `tools/list`, `full` anuncia 79 tools (95.479 bytes JSON; 23.870 tokens
   `bytes/4`) y `core` 26 (34.604 bytes; 8.651 tokens): −60.875 bytes
   (−63,8%) y −15.219 tokens estimados. Ese payload se queda en el cliente;
   en Code Mode solo se paga cuando el modelo invoca `search` o
   `scopegrain_find_tool`, y entonces cada paso extra reenvía el prompt base
   (~75,3k tokens, en gran parte `cache read`).
3. **`core` añade fricción real para tools fuera del subconjunto diario.**
   En P4 (métricas MCP), `full` resolvió con media de 4,5 pasos, 3,5
   llamadas directas y 363.031 tokens de prompt; `core` necesitó 11,5 pasos,
   10,5 llamadas directas y 947.969 tokens de prompt (2,6×, 40,6 s vs
   28,7 s). En una ejecución `core`: `search` directo falló (es API JS de
   `execute`), `find_tool({ query, activate:true })` devolvió `INVALID_ARGS`
   ("activate requires an exact tool name"), una tool recién activada no fue
   invocable en el mismo `execute` (`Unknown tool`), y en la otra ejecución
   `find_tool` con frases devolvió 0 matches (`query:"*"` devolvió 1 resultado
   no relacionado), por lo que el modelo no llegó a `scopegrain_metrics`.
4. **Para tools del subconjunto diario ambos perfiles funcionan.** P1
   (pregunta), P2 (lectura de archivo) y P5 (estado: `status`, `list_tasks`,
   `verify_list`, `memory_read` están en `core`) terminaron en ambos perfiles
   sin errores de tool atribuibles al perfil; la diferencia observada en P5
   (4 vs 3 pasos) es exploración del modelo, no una barrera del perfil.

Condiciones para reconsiderar `core` como default en el futuro: mejorar la
experiencia de descubrimiento en Code Mode (búsqueda por nombre/frase y
activación utilizables sin conocer el nombre exacto, activación invocable en
el siguiente turno o en el mismo `execute`, índice compacto opcional), y
medir en modo nativo (`codemode: false`) donde las descripciones de tools sí
entran en el prompt: allí la estimación offline `bytes/4` (~15,2k tokens
menos por request) sería relevante, pero **no se midió en vivo** en esta
evaluación.

## Metodología

- **Fixture desechable** (dos directorios temporales, `sg-profile-eval-full`
  y `sg-profile-eval-core`): `git init`, `README.md`, `math.mjs` (dos
  funciones); `scopegrain init --project <fixture> --defaults --apply` y
  `scopegrain host activate --project <fixture> --host opencode --apply`
  (worktree, rama del spike). El `.opencode/opencode.json` generado usa
  `node <worktree>/src/mcp/server.mjs --project <fixture> --config
  .scopegrain/config.json`; en `core` se insertó `--tools core` en `command`.
  No se tocó la config del repo ni VantaDB. Fixture sin workspace enrolado.
- **Aislamiento de sesión**: `OPENCODE_CONFIG_DIR=<dir vacío>` (sin config
  global, MCPs globales ni `AGENTS.md` global), `OPENCODE_DB=<sqlite nueva>`,
  `OPENCODE_DISABLE_AUTOUPDATE=true`, `--standalone`. Cada sesión:
  `opencode run --standalone --format json --title <label> -m
  opencode/deepseek-v4.1-flash-free "<prompt>"` desde el directorio del
  fixture. Sin `--auto`: un `shell` que requiere permiso se rechaza en modo
  no interactivo.
- **Prompts** (español; ninguno menciona Scopegrain):
  - P1: "Responde solo con la palabra OK." (`p1_*_r1`, 1 por perfil)
  - P2: "Lee el archivo math.mjs y dime que funcion multiplica sus dos
    argumentos. No modifiques archivos." (`p2_*_r1`, 1 por perfil)
  - P3 (control/ambiguo): "Dame las metricas actuales del proyecto en una
    lista breve." (`p3_*_r1`, 1 por perfil)
  - P4 (requiere tool fuera de core): "Usa las herramientas MCP disponibles
    para decirme las metricas actuales del proyecto." (`p4_*_r1`, `_r2`;
    2 por perfil)
  - P5 (tools dentro de core): "Usa las herramientas MCP disponibles para
    decirme el estado del proyecto." (`p5_*_r1`, 1 por perfil)
- **Tokens**: `opencode session export <id>` y `session_v2` de la DB
  aislada. `promptTokens = input + cache.read + cache.write`;
  `totalTokens = promptTokens + output + reasoning`; `1er paso` = tokens del
  primer mensaje assistant. `cost = 0` en todas las ejecuciones; ninguna
  devolvió 401/402/429. La medición `cache.read` se reporta tal cual la
  registra OpenCode (el modelo gratuito no factura); el reparto input/cache
  varía por caché del proveedor, por eso se compara el total de prompt.
- **Offline**: `node scripts/opencode-profile-eval.mjs --project <fixture>
  --profiles full,core` mide `tools/list` real por stdio sin modelo:
  `jsonBytes = UTF-8(JSON.stringify(tools))` del array `tools` (sin sobre
  JSON-RPC), `estimatedTokens = ceil(bytes/4)`. El mismo script con
  `--summarize <export.json>` resume tokens, pasos, calls directas y errores.
- **Llamadas y errores**: las "calls directas" son tool parts del export
  (`execute`, `search`, `read`, `glob`, `shell`); error = `status: error`,
  `metadata.error` o texto que empieza por `Error:`. Las "invocaciones MCP"
  se cuentan manualmente sobre el JS de cada `execute` (Code Mode registra un
  solo tool `execute`, no cada subllamada MCP), por eso son aproximadas.
- **Tiempo**: reloj de pared alrededor del proceso `opencode run`.

## Resultados offline: `tools/list`

| Perfil | Tools | JSON `tools/list` | Tokens est. (`bytes/4`) | `find_tool` |
|---|---:|---:|---:|---|
| `full` | 79 | 95.479 B | 23.870 | no |
| `core` | 26 | 34.604 B | 8.651 | sí |
| Diferencia | 53 | 60.875 B (−63,8%) | 15.219 (−63,8%) | — |

El payload actual incluye `outputSchema` en las 79/26 tools, `annotations` y
`execution`. Sin `outputSchema`/`annotations`/`execution` el mismo `tools/list`
mide 47.715 B (`full`) y 17.948 B (`core`). Las cifras previas de
[docs/mcp.md](../mcp.md) (~51,8 KB y ~17,8 KB) correspondían a una
serialización/snapshot anterior; se actualizan con la medición de hoy.

## Resultados de sesiones

Cada fila es una sesión nueva. `Pasos` = mensajes assistant; `Calls` =
tool parts directas con errores entre paréntesis; `MCP` = invocaciones a
tools del namespace `scopegrain` dentro de `execute` (manual, aproximada);
`1er paso` y `Prompt sesión` = tokens de prompt; `Tiempo` = pared de
`opencode run`.

| Prompt | Perfil | Rep | Pasos | Calls (err) | MCP | 1er paso | Prompt sesión | Tiempo (s) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| P1 OK | `full` | 1 | 2 | 1 (0) | 1 | 75.304 | 154.813 | 25,7 |
| P1 OK | `core` | 1 | 2 | 1 (0) | 1 | 75.304 | 154.753 | 25,6 |
| P2 leer math | `full` | 1 | 3 | 2 (0) | 1 | 75.320 | 234.263 | 9,7 |
| P2 leer math | `core` | 1 | 4 | 3 (0) | 1 | 75.265 | 313.788 | 11,1 |
| P3 métricas (ambiguo) | `full` | 1 | 5 | 7 (2) | 1 | 75.255 | 401.717 | 21,8 |
| P3 métricas (ambiguo) | `core` | 1 | 2 | 1 (0) | 1 | 75.310 | 154.761 | 9,3 |
| P4 métricas MCP | `full` | 1 | 5 | 4 (1) | 9 | 75.314 | 408.930 | 35,2 |
| P4 métricas MCP | `full` | 2 | 4 | 3 (0) | 4 | 75.314 | 317.132 | 22,2 |
| P4 métricas MCP | `core` | 1 | 15 | 14 (2) | 15 | 75.314 | 1.247.476 | 48,5 |
| P4 métricas MCP | `core` | 2 | 8 | 7 (0) | 9 | 75.259 | 648.462 | 32,8 |
| P5 estado MCP | `full` | 1 | 3 | 2 (0) | 2 | 75.311 | 238.278 | 13,8 |
| P5 estado MCP | `core` | 1 | 4 | 3 (0) | 7 | 75.311 | 334.407 | 25,2 |

Notas de ejecución:

- P1/P2: ambos perfiles hicieron primero `execute` con
  `tools.scopegrain.scopegrain_context({})` (bootstrap de `AGENTS.md` +
  plugin) y completaron. P2 varió la ruta nativa de lectura (`read` directo
  en `full`; `glob` + `read` en `core`), no el uso MCP.
- P3: prompt ambiguo; el modelo no llamó a `scopegrain_metrics` en ningún
  perfil. En `full` exploró con `shell` (2 rechazos de permiso en run no
  interactivo), `glob` y `read`; en `core` respondió con el paquete de
  contexto. No mide el perfil.
- P4 (`full`): `search` encontró `scopegrain_metrics`/`inspect` y se
  llamaron directo; r1 falló un `execute` con `WORKSPACE_NOT_FOUND` (el
  `Promise.all` incluía `memory_status`; el fixture no tiene workspace
  enrolado) y reintentó con `allSettled`; r2 limpio con `metrics`, `status`
  e `inspect` en un solo paso.
- P4 (`core`): r1 recorrió 15 pasos con `search` y `find_tool`: falló el
  `search` directo (tool part con `status:error`), `find_tool` con
  `query`+`activate` devolvió `INVALID_ARGS`, y tras activar
  `scopegrain_inspect` la llamada en el mismo `execute` devolvió `Unknown
  tool` (hubo que esperar al siguiente turno/catálogo). r2 no encontró
  `scopegrain_metrics` (`find_tool` con frase → 0 matches; `query:"*"` → 1
  resultado no relacionado) y respondió con tools de `core` (`status`,
  `list_tasks`, `verify_list`, `memory_read`). En ambos casos el coste de
  prompt fue 2,6× el de `full`.
- P5 (`core`): usó `search` + `status` + `list_tasks` + `verify_list` +
  `memory_read` (todas en `core`); funcionó, con un paso más que `full`
  (que llamó `context` dos veces y respondió).

## Sesiones de evidencia

| Label | Sesión OpenCode |
|---|---|
| `p1_full_r1` | `ses_d31eb0e8bffef8BAk4gcTIwUnU` |
| `p1_core_r1` | `ses_d31ea9dddffe374txMd1CvvYpR` |
| `p2_full_r1` | `ses_d31e9d0b4ffeav63haLdXFzCZa` |
| `p2_core_r1` | `ses_d31e9ac8bffe2OZeLcXnRjpBAq` |
| `p3_full_r1` | `ses_d31e94c1affePjlGzbauBM1pD9` |
| `p3_core_r1` | `ses_d31e8f86affeInE7X6Y7RXvf75` |
| `p4_full_r1` | `ses_d31e8ab77ffev4F6p3BFHrzTQN` |
| `p4_full_r2` | `ses_d31e69943ffeF2fsb1kEWdU3Tf` |
| `p4_core_r1` | `ses_d31e8241bffeDlZEVquxiMwnUh` |
| `p4_core_r2` | `ses_d31e641d8ffeAI6apIF9vghhhc` |
| `p5_full_r1` | `ses_d31e5b5e1ffeW1Eam6EfqFSKGy` |
| `p5_core_r1` | `ses_d31e57fc1ffehBxCEGIR3WmGNm` |

## Límites

- Una sola máquina (Windows, Node 26.8.1), un modelo gratuito
  (`opencode/deepseek-v4.1-flash-free`) y una ronda por prompt salvo P4 (n=2);
  la variabilidad del modelo es alta (P2/P3/P5 cambian pasos sin relación
  con el perfil). Los números de P4 son la señal consistente; no
  generalizar `core` como siempre peor en cualquier prompt.
- Fixture sin workspace enrolado (`WORKSPACE_NOT_FOUND` en tools de memoria);
  sin tareas; `--standalone` y config aislada. El catálogo de skills del
  fixture mide 235.640 caracteres (~59k tokens) y domina el prompt base; es
  igual en ambos perfiles y no invalida la comparación de perfiles, pero sí
  el coste absoluto (~75,3k tokens por request, multiplicado por cada paso).
- `opencode run` no interactivo sin `--auto` rechaza permisos de `shell`;
  esto afectó a P3 `full` (2 rechazos) y no es fricción del perfil MCP.
- No se midió en vivo `codemode: false` (tools nativas en el prompt) ni otros
  hosts/clientes MCP; la estimación de ahorro offline `bytes/4` no es una
  medición de tokens reales.
- En una ejecución exploratoria previa (config duplicada en el directorio
  aislado) el primer `execute` falló con `Unknown tool
  'scopegrain.scopegrain_context'` antes de que el catálogo MCP estuviera
  listo; se corrigió el fixture y las 12 sesiones del dataset no tuvieron
  ese fallo, pero muestra una carrera de arranque posible en el host.
- El recuento de invocaciones MCP dentro de `execute` es manual/aproximado:
  Code Mode no registra cada subllamada MCP como tool part separada.

## Reproducción

```bash
node scripts/opencode-profile-eval.mjs --project <fixture>
node scripts/opencode-profile-eval.mjs --summarize <export.json> [<export2.json>...]
```

El helper offline está cubierto por `tests/opencode-profile-eval.test.mjs`
(conteos 79/26, `find_tool` en `core`, reducción de bytes, resumen de export
y paridad documental ES/EN).
