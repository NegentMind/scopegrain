# Diagnostico: 0% de adopcion espontanea en OpenCode (2026-12-31)

Evaluacion controlada en VantaDB (informe
`.scopegrain/reports/2026-12-31-evaluacion-scopegrain.md` y datos en
`2026-12-31-evaluacion-scopegrain-data/`): dos sesiones nuevas con
`opencode run --format json`, prompts que no mencionan Scopegrain, resultado
**0/2 sesiones con adopcion** (A1 `ses_d34b7e78dffencbYy6oLvxCBH1` y A2
`ses_d34b7477bffeZp2f03YmIVE2Yf`; A3 bloqueada por cuota del proveedor). Las
dos sesiones resolvieron con `read`/`write`/`shell` nativos, sin
`scopegrain_context`, tarea activa, MCP, verify/review ni skills/prompts.

## Que se comprobo en el host (solo lectura, sin red)

Inspeccion de `opencode v2.7.0` y de la base local
`C:\Users\Eros\.local\share\opencode\opencode.db` (solo lectura) para ambas
sesiones:

- `session_v2.directory` = `C:/Users/Eros/VantaDB Proyect/VantaDB`; agente
  `null` (el agente por defecto `build` de OpenCode). El cwd era el proyecto
  correcto.
- `instruction_state` y `instruction_blob` de A1/A2 contienen
  `core/instructions` (hash `3736d608...`, 7.244 caracteres) con dos archivos:
  `C:\Users\Eros\.config\opencode\AGENTS.md` (3.571 chars) y
  `C:\Users\Eros\VantaDB Proyect\VantaDB\AGENTS.md` (3.351 chars, con el
  bloque gestionado de Scopegrain y `scopegrain_context`). **`AGENTS.md` si se
  cargo**; no fue un fallo de cwd, de `.opencode` ni de carga de
  instrucciones.
- `.opencode/AGENTS.md` de VantaDB **no** aparece en `core/instructions`: no
  se carga al arrancar la sesion.
- El prompt de sistema esta dominado por otros bloques: `core/skill-guidance`
  pesa 163.329 chars, `core/codemode` 12.919, `core/mcp-guidance` 13.592,
  frente a 7.244 de `core/instructions`. A1 arranco con 66.236 tokens de
  input en el primer paso (y 276.352 de cache read en la sesion).
- `opencode debug config` en VantaDB muestra las fuentes de proyecto
  (`.opencode/opencode.json`, `.opencode/opencode.jsonc`, raiz) y
  `mcp.servers.scopegrain` con `disabled: false`; `opencode debug agents`
  muestra el agente por defecto `build`. El MCP y los agentes `scopegrain-*`
  estaban configurados, pero `opencode run` no obliga a invocarlos.
- `opencode debug agents` confirma que OpenCode admite instrucciones de alta
  prioridad por agente (`agent.build.prompt` se resuelve como campo `system`);
  en un fixture temporal se comprobo que `.opencode/opencode.json` se fusiona
  despues de la configuracion raiz y **sobrescribe** el `prompt` de `build`
  del propietario. Por eso el generador no emite `agent.build.prompt` ni
  `instructions` (evita pisar configuracion del propietario).

## Causa del 0%

1. No fue un fallo de carga: `AGENTS.md` raiz si llego al modelo. Era una
   instruccion declarativa y procedural ("Read `...` before working",
   "At the start of every session, load..."), sin una orden de primera accion
   concreta ni una llamada de herramienta ejecutable, y estaba diluida entre
   ~66k tokens de prompt de sistema (especialmente 163 KB de descripciones de
   skills).
2. En OpenCode V2 Code Mode los tools MCP no son tools de primer nivel: hay
   que llamar `execute` con `tools.scopegrain.scopegrain_context` o buscar con
   `search`. La instruccion anterior no daba esa llamada concreta, anadiendo
   friccion.
3. El gate de OpenCode solo evalua tools de edicion/ejecucion contra el scope
   de la tarea activa; no exige cargar el paquete de sesion, consultar la
   tarea ni pasar por VERIFY/REVIEW. Con una tarea activa preexistente, las
   ediciones dentro de scope se permitieron y el flujo nativo fue suficiente
   para terminar la tarea.
4. El agente por defecto (`build`) no tiene una instruccion operativa fuerte
   de Scopegrain en su prompt de sistema; los agentes `scopegrain-*` y las
   skills existen, pero `opencode run` no los activa por si solo.

## Mejora implementada (offline y verificable)

- `templates/entrypoint.md` (genera `AGENTS.md`/`CLAUDE.md` y entrypoints
  nativos): bloque `First action (mandatory - before any other tool call)` al
  inicio, con la llamada Code Mode concreta
  (`return await tools.scopegrain.scopegrain_context({});`), el fallback CLI,
  la regla de "no esperar mencion del usuario" y un punto de control antes
  de la primera edicion o shell.
- `templates/agent-manual.md` y `templates/project-instructions.md`: misma
  seccion de primera accion al inicio y secuencia de inicio actualizada
  (mantienen el contrato de lifecycle, gate, locale y limites).
- `src/hosts/opencode-ecc.mjs`: la declaracion de propuestas OpenCode
  documenta que se carga `AGENTS.md` raiz (y global), que
  `.opencode/AGENTS.md` no se carga y que la primera accion es texto, no
  sandbox.
- `docs/opencode-quickstart.md` y `docs/en/opencode-quickstart.md`: seccion
  de adopcion automatica con la verificacion local y el limite explicito;
  `docs/internal/README.md` y `docs/internal/en/README.md` enlazan este
  informe.
- Tests nuevos `tests/adoption-wave-*.test.mjs`: validan que la instruccion
  de primera accion aparece en los artefactos de `init`, `update`,
  `host activate` y en `AGENTS.md`/`instructions.md`/`agent-manual.md`, y que
  la documentacion y el limite quedan declarados.

## Prototipo nativo: bootstrap de sesion en el plugin OpenCode (2026-12-31)

Rama/worktree `spike/opencode-native` (tarea
`968c82bb-788f-411f-b6b2-376729516a78`). Objetivo: inyectar la primera accion
en el prompt de sistema del agente por defecto sin esperar mencion del
usuario y sin sobrescribir configuracion del propietario.

### API real de plugins de OpenCode v2.7 (verificacion offline, sin red)

Inspeccion de `opencode v2.7.0` y `@opencode/plugin@2.0.15`
(`dist/promise/plugin.d.ts`, `session.d.ts`, `tool.d.ts`,
`permission.d.ts`, `agent.d.ts`, `registration.d.ts`):

- Un plugin es `{ id, setup(ctx) }`; `ctx` expone `session`, `permission`,
  `tool`, `agent`, `skill`, `command`, `event`, entre otros dominios. Los
  nombres de hooks se tomaron de esos `.d.ts`, no se inventaron.
- Hooks reales observados en `SessionHooks` (`session.d.ts`): `context`,
  `prompt`, `compaction`, `generate`, `title`, `model.request`,
  `http.request`, `http.response`, `experimental.ws.handshake`,
  `experimental.ws.send`, `experimental.ws.receive`, `retry`; en concreto
  `ctx.session.hook("context", cb)` recibe `SessionContext` con
  `system: Array<{type:"text",text}>` mutable antes de cada request del
  modelo y `ctx.session.hook("prompt", cb)` un `SessionPrompt` mutable.
  Tambien `ctx.permission.hook("evaluate", cb)`,
  `ctx.tool.hook("execute.before"|"execute.after", cb)`,
  `ctx.agent.transform(editor)` (muta en memoria `agent.system`), y
  transform de `skill`, `command` y `tool`, mas `ctx.event.subscribe`.
- No existe hook `session.start`/`session.created` de plugin ni hook que
  edite archivos de instrucciones al iniciar sesion: `context` es el punto
  mas temprano de inyeccion de prompt y corre por request del modelo, no
  antes de guardar el prompt del usuario. `permission.evaluate` y
  `execute.before` corren en la llamada de herramienta, demasiado tarde para
  bootstrapear la sesion.
- Evidencia local sin red: en un fixture desechable, OpenCode descubre
  automaticamente `.opencode/plugins/*.js` y `opencode --standalone debug
  agents` ejecuto `setup(ctx)` con `ctx.session.hook` y
  `ctx.permission.hook` reales (ambos `function`); el plugin generado
  registro `session:context` y `permission:evaluate`. `opencode plugin list`
  solo lista plugins declarados en la configuracion global, no los
  project-local.

### Implementacion

- `src/hosts/opencode-bootstrap.mjs`: instruccion compacta con marcador
  `[SCOPEGRAIN_BOOTSTRAP_V1]` y declaracion `OPENCODE_PLUGIN_API_V2_7`.
- `templates/hosts/opencode-gate-plugin.js` genera
  `.opencode/plugins/scopegrain-gate.js` (el unico plugin, sin archivo de
  plugin nuevo ni tool MCP nueva; las 79 tools siguen intactas): en
  `setup(ctx)` registra `session.hook("context")` best-effort y hace
  `event.system.push({type:"text",text})` una sola vez (idempotente por
  marcador); si el hook no existe usa el fallback `agent.transform` sobre
  agentes primarios; un fallo de bootstrap nunca bloquea el gate
  `permission.evaluate`. `SCOPEGRAIN_BOOTSTRAP=off` lo desactiva. No toca
  `agent.build.prompt` ni `instructions` del propietario.
- `src/hosts/gate-proposal.mjs` inyecta texto y marcador al renderizar el
  plugin; `host activate`/`init --install-hooks` lo instalan igual que antes.
- Tests `tests/opencode-native-bootstrap.test.mjs`.

### Prueba local con modelo (1 sesion minima)

En el fixture desechable `sg-oc-bootstrap-fixture`, prompt
`Reply with exactly OK.` (no menciona Scopegrain), `opencode run --format
json`, modelo gratuito `opencode/deepseek-v4.1-flash-free`, sesion
`ses_d31fccb1cffewWzRvkqIPwXYPi`, coste 0: el primer tool fue `execute` con
`return await tools.scopegrain.scopegrain_context({});` (el primer intento
respondio "Unknown tool" por carrera de arranque del MCP; el reintento
devolvio el paquete de sesion); el `reasoning` registrado dice "there's a
mandatory harness instruction to load session-start packet before first...";
la respuesta final fue `OK`. Adopcion espontanea 1/1 en este fixture.

### Limites del prototipo

- Sigue siendo guia, no enforcement (not a sandbox): el plugin inyecta en el
  system prompt, pero no puede obligar al modelo ni impedir ediciones; eso
  depende del gate contra la tarea activa.
- El hook `context` corre en cada request del modelo, no una sola vez por
  sesion ni antes de que el prompt del usuario se guarde; la idempotencia es
  por marcador en `event.system`.
- No existe hook `session.start` en el API v2.7; forzar la primera tool call
  exigiria cambio de host o un gate mas estricto.
- `opencode plugin list` no enumera plugins project-local; la evidencia de
  carga es que `setup` se ejecuto con `opencode --standalone debug agents`.
- Una sola sesion no mide tasa; repetir la evaluacion controlada con A1/A3.

## Telemetría local de uso desde el plugin OpenCode (`metrics --usage`)

Rama/worktree `spike/opencode-native` (tarea
`1bfc4d1c-cdb0-451e-8ce2-fb0badfd249c`). Objetivo: medir uso real de tools,
tarea activa, duración y tamaño de contexto desde el plugin project-local,
sin prompts ni secretos, y atribuirlo en `metrics --usage`.

### Contrato observable y límites

- Opt-in explícito: solo con `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` en el proceso
  OpenCode el plugin registra los hooks de telemetría; sin la variable no
  registra hooks de telemetría ni toca archivos. Se escribe en
  `<paths.state>/cache/opencode-usage.jsonl` (default
  `.scopegrain/state/cache/opencode-usage.jsonl`).
- Hooks reales de OpenCode v2.7 usados (ya verificados en
  `@opencode/plugin@2.0.15`, sin inventar hooks): `tool.execute.before`
  (captura el inicio por `event.id`) y `tool.execute.after` (emite un registro
  `kind: "tool"` con `surface: "mcp" | "cli" | "native"`, `tool`, `task`
  UUID activo o `null` y `durationMs` si hubo inicio); `session.hook("context")`
  emite `kind: "context"` con `contextBytes` (bytes UTF-8 serializados de
  `system` + `messages` + `tools`, no tokens).
- Sin payload: nunca se guardan prompts, mensajes, texto de sistema, input,
  resultado, comando ni ruta; la clasificación de `execute` (Code Mode) y de
  comandos shell es heurística en memoria (busca `tools.scopegrain.<tool>` o
  el verbo `scopegrain ...`) y solo persiste el nombre acotado. Nombres no
  reconocidos quedan como huérfanos en el reporte.
- Acotado: 2000 líneas y 262144 bytes como máximo (línea máxima 512 bytes);
  se recortan las líneas más viejas al anexar. `durationMs` fuera de
  `[0, 24h]` o `contextBytes` fuera de rango se rechazan. Entradas
  malformadas o con claves extra (payload) se cuentan como `malformed` y se
  ignoran.
- Best-effort: cualquier fallo del plugin (resolución de ruta, escritura,
  callback) se captura; nunca bloquea el gate `permission.evaluate` ni una
  tool call. El reporte `metrics --usage` añade la sección `opencode`
  (conteos por superficie, duraciones, contexto, filas por tool y por tarea)
  y `reader.opencodeUsageLog` (`status`, `entries`, `malformed`, `hint`).
- Límites de tokens del host: OpenCode expone el consumo de tokens en su
  propio almacén de sesiones (`opencode.db` / stats de sesión), no en estos
  hooks de plugin; el harness no lo lee ni lo infiere. `contextBytes` es un
  tamaño en bytes, no una estimación de tokens; ningún número de tokens se
  inventa en `metrics --usage`.

### Medición real (fixture desechable)

Fixture `sg-oc-usage-fixture` (fuera del repo, plugin generado con el codigo
de esta rama) con `SCOPEGRAIN_OPENCODE_USAGE_LOG=1`, modelo gratuito
`opencode/deepseek-v4.1-flash-free`, `opencode run --standalone --format
json` y coste 0 en las tres sesiones (sin 402):

- `ses_d31e89188ffeQxj7ZvibAIuTuO` (`Reply with exactly OK.`): salida `OK`,
  tokens que reporta el host `input=41255 output=3 reasoning=167
  cache.read=2816`; el plugin registro un evento `context` con
  `contextBytes=184204` y ningun tool. El host expone tokens en el evento
  `step_finish`, pero el plugin no los guarda (no son parte del contrato de
  telemetria acotada).
- `ses_d31e851d1ffelI1PwZScZsrQmf` (leer `notes.txt` y responder `OK`):
  `tool_use` `read` nativo; el plugin registro tool `surface:"native",
  tool:"read", durationMs:15` y eventos `context` (184246/184663 bytes).
- `ses_d31e810c3ffePQZs8i6DY08Q7b` (llamar `execute` con
  `tools.scopegrain.scopegrain_context` y responder `OK`): el MCP respondio el
  paquete de sesion; el plugin registro `surface:"mcp",
  tool:"scopegrain_context", durationMs:372` y ademas el evento interno
  cualificado por servidor `scopegrain_scopegrain_context` (97 ms) del mismo
  `execute`, mas eventos `context` (hasta 201146 bytes). `metrics --usage`
  del fixture atribuyo `mcp` `scopegrain_context` con senal
  `opencode-usage-log`, `opencode.toolCalls.total=3` (2 mcp, 1 native),
  `context.requests=5`, `bytesTotal=938544`, `malformed=0`; `task` quedo
  `null` porque el fixture no tenia `active-task` (la atribucion por UUID se
  cubre en tests unitarios). El doble evento de un solo `execute` (outer
  `execute` clasificado + tool MCP interno con nombre de servidor) es una
  semantica observada del host y un limite declarado de conteo.

## Indice compacto de descubrimiento de skills/prompts (`SCOPEGRAIN_SKILLS_INDEX`)

Rama/worktree `spike/skills-discovery` (plan `opencode-native-experiments`,
miembro `skills-discovery`; contrato `c6f2110b` no encontrado en
`.scopegrain/tasks/`). Objetivo: que el agente descubra skills y prompts del
catalogo sin depender de explorar `.opencode/skills` ni de volcar cientos de
descripciones al contexto. OpenCode indexa `.opencode/skills` en su propio
system prompt, pero esa raiz puede ser un subconjunto curado (en este
worktree 44 skills proyectadas frente a 316 del catalogo `resources/` mas 14
prompts) y los prompts no tienen superficie nativa en OpenCode.

### Implementacion

- `src/hosts/opencode-skills-index.mjs` genera un indice de **solo
  metadatos (ids, nunca descripciones ni rutas de cuerpo)** en el momento de
  renderizar el plugin project-local (`.opencode/plugins/scopegrain-gate.js`):
  fuente primaria el catalogo del workspace
  (`<configDir>/catalog.json`, sin hashear recursos), fallback al catalogo de
  instalacion (`resources/manifest.json`) y, si ninguno se puede leer,
  fallback de solo busqueda; nunca lanza ni bloquea la generacion del gate.
- Contenido: marcador `[SCOPEGRAIN_SKILLS_INDEX_V1]`, las superficies reales
  de busqueda y carga (`scopegrain_resource_search`,
  `scopegrain_catalog_get`, `scopegrain_skills_search`; fallback CLI
  `scopegrain resource search skill --project . --query <topic>`), la lista de
  categorias de la taxonomia y la lista corta de skills core (29) y prompts
  (14); las skills advanced del catalogo (287) no se listan y se declaran como
  `(+287 more)`. No inventa tools: los nombres se contrastan con
  `src/mcp/server.mjs` en tests.
- Carga sugerida: `scopegrain_catalog_get({kind:"skill",id})` o leer
  `.scopegrain/skills/<id>/SKILL.md` (el puente proyectado es
  `.opencode/skills/scopegrain-<id>/SKILL.md`).
- Presupuesto estricto: `OPENCODE_SKILLS_INDEX_MAX_BYTES = 1600` bytes UTF-8
  y `OPENCODE_SKILLS_INDEX_MAX_TOKENS = 400` (estimador `bytes/4`); el render
  real con el catalogo completo mide 1587 bytes / 397 tokens estimados. Si un
  catalogo excede el presupuesto se recortan ids desde el final de forma
  determinista y se informa `omitted`/`truncated`; `maxBytes` fuera de rango
  falla con `INVALID_ARGS`.
- opt-in: `SCOPEGRAIN_SKILLS_INDEX=1` (`true`/`on`/`yes`); por defecto esta
  apagado y `off`/`0`/`false`/`disabled`/vacio lo mantienen apagado (el
  bootstrap queda identico byte a byte). `SCOPEGRAIN_BOOTSTRAP=off` lo
  desactiva tambien. Con opt-in el plugin empuja un segundo `text` al mismo
  `session.hook("context")` despues del bootstrap, idempotente por marcador;
  el fallback en memoria `agent.transform` anade bootstrap e indice una sola
  vez. Cualquier fallo al inyectarlo es best-effort y no afecta bootstrap,
  telemetria ni `permission.evaluate`; no se anade plugin, tool, hook ni toca
  configuracion del propietario.

### Medicion real (fixture desechable, coste 0)

Fixture `sg-oc-skills-fixture` (fuera del repo; `scopegrain init --defaults
--install-hooks --apply` + `host activate --host opencode --apply`), host
`opencode v2.7.0`, modelo gratuito `opencode/deepseek-v4.1-flash-free`,
`opencode run --standalone --format json` con config/db aisladas, coste 0 en
las tres sesiones (sin 402). Prompt en espanol que no menciona Scopegrain:
"Necesito cambiar la API de math.mjs para aceptar decimales, pero no se si es
un cambio pequeno o requiere especificacion formal. No modifiques archivos:
dime como abordarlo segun la guia del proyecto que corresponda y cita la skill
que seguiste."

- Proyeccion completa (316 skills en `.opencode/skills`), indice apagado,
  sesion `ses_d31d29000ffebhsIu7q5HSsTjG`: primer request 75.363 tokens de
  prompt (`step_finish`: input+cache.read+cache.write), 7 pasos, 18 tools;
  cargo la skill correcta `organic-driven-development` desde
  `.scopegrain/skills/organic-driven-development/SKILL.md`.
- Proyeccion curada (1 skill proyectada; catalogo de 316 en `.scopegrain`),
  indice apagado, sesion `ses_d31d36a58ffeboEchW1LujEni5`: primer request
  45.314 tokens (-30.049, -39,9% frente a la proyeccion completa), 8 pasos,
  20 tools; cargo la misma skill correcta desde el catalogo.
- Proyeccion curada, `SCOPEGRAIN_SKILLS_INDEX=1`, sesion
  `ses_d31d44262ffeKobvMuhg0cfOqp`: primer request 45.704 tokens (+390
  frente a indice apagado; coherente con los 397 tokens estimados del indice
  de 1587 bytes), 9 pasos, 28 tools; cargo la misma skill correcta y ademas
  llamo `scopegrain_skills_list` y `scopegrain_resource_search` sobre el
  catalogo.

Hallazgo honesto: la proyeccion curada ahorra ~30k tokens en el primer
request frente a proyectar las 316 skills, pero en este fixture y modelo el
indice no cambio la correccion de carga (2/2 sin indice y 1/1 con indice
cargaron la skill correcta; el modelo ya exploro `.scopegrain/catalog.json`).
El indice anade ~390 tokens por request y hace explicito el catalogo y sus
superficies reales de busqueda; con n=1 por condicion y alta variabilidad del
modelo no se afirma mejora de tasa ni de pasos (con indice hizo 9 pasos/28
tools frente a 8/20, dentro de la variabilidad observada). Sigue siendo guia,
no es un sandbox, y no impone carga de skills.

## Limites

- Es una mejora de instruccion, no de enforcement: un modelo puede seguir
  ignorandola; el gate actual no puede forzar la primera llamada.
- La mejora de system prompt del plugin se probo en 1 sesion (1/1); queda
  pendiente repetir la evaluacion controlada con modelo real para medir tasa
  (no se ejecuto red aqui, la prueba local de modelo fue con el proveedor
  gratuito y coste 0).
- Si se necesita refuerzo de sistema, el propietario puede anadir
  manualmente `agent.build.prompt` o `instructions` en la configuracion raiz;
  el `.opencode/opencode.json` generado no lo hace para no sobrescribir
  configuracion propia. El plugin project-local si inyecta en system prompt
  sin tocar esa configuracion.
