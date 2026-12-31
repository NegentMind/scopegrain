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

## Limites

- Es una mejora de instruccion, no de enforcement: un modelo puede seguir
  ignorandola; el gate actual no puede forzar la primera llamada.
- Queda pendiente repetir la evaluacion controlada con modelo real para medir
  la nueva tasa de adopcion (no se ejecuto red ni modelo aqui).
- Si se necesita refuerzo de sistema, el propietario puede anadir
  manualmente `agent.build.prompt` o `instructions` en la configuracion raiz;
  el `.opencode/opencode.json` generado no lo hace para no sobrescribir
  configuracion propia.
