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
