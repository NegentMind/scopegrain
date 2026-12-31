# Extension OpenCode: de cero a primera tarea

Guia practica para un operador nuevo que usa **OpenCode V2** como anfitrion.
Objetivo: instalar Scopegrain, inicializar el proyecto, conectar el servidor
MCP y llegar a una primera tarea cerrada. Solo se afirman hechos verificados
en este repositorio; los comandos se ejecutan manualmente.

OpenCode V2 es el anfitrion soportado principal (tier `supported`). La
validacion viva registrada es del 2026-12-29 contra `opencode v2.6.7` en un
proyecto real (VantaDB): configuracion fusionada, agentes `scopegrain-*`
resueltos, MCP `scopegrain` conectado e invocacion real de
`scopegrain_status` con el agente `scopegrain-reviewer`. El piloto anterior
fue con `opencode v2.3.2` el 2026-11-23. El smoke local del 2026-12-31 con
`opencode v2.7.0` (sin red ni modelo, `node scripts/opencode-smoke.mjs
--project .`) valido la fusion `.opencode/opencode.json` + `opencode.jsonc`,
los 7 agentes read-only con las 30 acciones `readOnlyMcpDeny` en `deny`, el
MCP `scopegrain` conectado y `scopegrain_find_tool` con
`notifications/tools/list_changed`. El 2026-12-31 se registro ademas una
prueba viva con `opencode v2.7.0` y modelo gratuito en fixtures desechables
(Windows): `permission.evaluate` real con mutacion de `event.effect`,
`tool.execute.before`, `session.hook("context")` con `system` mutable,
denegacion efectiva de las 30 tools MCP mutantes en el agente read-only con
las reglas prefijadas `scopegrain_scopegrain_*`, y que un `setup()` que lanza
deja el plugin sin cargar sin bloquear la sesion; ver
[docs/internal/opencode-host-harden-validation.md](internal/opencode-host-harden-validation.md).
`v2.6.7` con hooks y fuera de Windows siguen pendientes.

## 1. Instalar el CLI

Requisito: Node.js 22 o posterior. El servidor MCP necesita las dependencias
declaradas en `package.json` (`npm install` en el origen).

Desde npm (release publicada `0.2.1`):

```powershell
npm install -g @negent-mind/scopegrain@0.2.1
scopegrain --version
```

```bash
npm install -g @negent-mind/scopegrain@0.2.1
scopegrain --version
```

Desde un clon local (directorio de ORIGEN, nunca el proyecto destino):

```powershell
git clone https://github.com/NegentMind/scopegrain.git
cd scopegrain
npm install
npm --prefix viewer install
npm run build:viewer
npm link
scopegrain --version   # esperado: 0.2.1
```

Sin `npm link`, usa `node .\bin\scopegrain.mjs` (Windows) o
`node ./bin/scopegrain.mjs` (bash) en lugar de `scopegrain`.

## 2. Inicializar el proyecto con host OpenCode

En el directorio de DESTINO (tu proyecto):

```powershell
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
```

```bash
scopegrain init --project . --defaults --install-hooks --apply
scopegrain doctor --project .
```

Si el proyecto no es greenfield o quieres responder el asistente, usa
`--answers respuestas.json` (ver [onboarding](onboarding.md)). Comprueba que
`.scopegrain/config.json` incluye `"opencode"` en `hosts` y que existe el
fragmento `.scopegrain/integrations/opencode-mcp.json`.

`--install-hooks` es consentimiento explicito solo para los artefactos del
gate (`.opencode/plugins/scopegrain-gate.js` y su bridge); sin el, `init`
solo proyecta propuestas. El check `opencode-gate` de `doctor` expone el
estado: `installed: true` con plugin y bridge presentes, `partial` (warning no
bloqueante) si falta uno, o `not-installed` informativo (`ok: true`) con el
comando `scopegrain host activate --project . --host opencode --gate-only
--apply` para instalarlo despues; `scopegrain context` lo repite en
`hostGates.opencode`. Doctor y context solo informan: nunca instalan ni
reparan el gate.

## 3. Activar las proyecciones locales y el MCP

```powershell
scopegrain host activate --project . --host opencode
scopegrain host activate --project . --host opencode --apply
```

Sin `--apply` es vista previa. Con `--apply` se crean (solo si no existen y
son identicos o nuevos) las raices locales del proyecto:
`.opencode/skills/scopegrain-*/SKILL.md`, `.opencode/agents/*.md`,
`.opencode/commands/*.md`, el plugin del gate (`.opencode/plugins/`) y el
archivo proyecto-local `.opencode/opencode.json` con
`mcp.servers.scopegrain` activo (`type: "local"`, `disabled: false`). Los
archivos existentes divergentes son `conflict` y nunca se sobrescriben: si
`.opencode/opencode.json` ya existe con otro contenido, fusiona el servidor a
mano o reconcilia el archivo.

OpenCode carga y fusiona `.opencode/opencode.json` con el `opencode.json` o
`opencode.jsonc` de la raiz del proyecto. Scopegrain nunca toca esos archivos
de la raiz; el fragmento `.scopegrain/integrations/opencode-mcp.json`
(`disabled: true`) queda solo como propuesta de fusion manual para quien
prefiera configurar la raiz.

Para una proyeccion curada (sin regenerar cientos de entradas), limita la
activacion con `--entry`: por ejemplo `scopegrain host activate --project .
--host opencode --entry workflow-status --entry "agent/*"` crea solo las
entradas seleccionadas y lista las demas en `omitted`. Una raiz `.opencode`
puede ser un subconjunto parcial; `doctor` (`opencode-readonly-agents`,
`opencode-gate`) y `context.hostGates.opencode` reportan frescura y estado del
gate de lo que si esta aplicado.

## 4. Perfil de tools recomendado (`core`)

Sin `--tools`, el servidor usa el perfil `full`: 79 tools, incluidas todas
las de escritura y las lecturas backend de memoria. Para una superficie
diaria mas pequena, anade `--tools core` al array `command` de
`.opencode/opencode.json` (o del bloque fusionado en la raiz):

```json
"command": [
  "node",
  "C:\\ruta\\a\\scopegrain\\src\\mcp\\server.mjs",
  "--tools", "core",
  "--project",
  "C:\\ruta\\a\\mi-proyecto",
  "--config", ".scopegrain/config.json"
]
```

Con `core` se anuncian 26 tools: el subconjunto diario (contexto, status,
ciclo de tarea y creacion/metadatos/transiciones, memoria read/add, notas,
plan next, catalogo list/get, workflow package, skills search, verify
list/add/approve/run) mas `scopegrain_find_tool`, el descubrimiento
progresivo que activa por sesion cualquier tool fuera de core. Pierdes
del listado inicial el resto del perfil full (aprobaciones, goals,
checklists, migraciones, tools registry, plan update/preview/get, skills
list/show/status, lecturas backend de memoria, task authorize/reassess/link,
getters de artefactos/specs/sessions/tools...). El `.opencode/opencode.json`
generado por `host activate`/`init` todavia no emite `--tools core`; la
adicion es manual tras la activacion.

Medicion 2026-12-31 en OpenCode Code Mode: `full` y `core` exponen el mismo
prompt de sistema (el `tools/list` no llega al modelo), asi que `core` no
ahorra tokens de sesion y anade pasos de descubrimiento
(`scopegrain_find_tool`) para tools fuera del subconjunto diario. La
recomendacion medida es mantener `full` como perfil por defecto y usar
`core` solo como opt-in de superficie acotada; detalles en la
[evaluacion de perfiles MCP en Code Mode](internal/opencode-profile-evaluation.md).

### Reubicacion

Las rutas del servidor son absolutas. Si mueves el proyecto o la
instalacion, regenera con `host activate --host opencode --apply`; si el
`.opencode/opencode.json` previo divergia, reconcilialo a mano (la
activacion reporta conflicto y no lo sobrescribe).

## 5. Reiniciar OpenCode y verificar

Reinicia OpenCode (o recarga la sesion) para que lea la configuracion. La
configuracion se resuelve al iniciar; no hay watcher.

```powershell
scopegrain doctor --project .
scopegrain task list --project .
opencode debug config
opencode debug agents
opencode mcp list
node scripts/opencode-smoke.mjs --project .
```

Comprobaciones esperadas:

- `doctor` termina con `"status": "ready"` y `"failures": 0` en un destino
  limpio. Tras operar, puede bajar a `needs-attention` con `failures: 0` por
  warnings legacy; es no bloqueante.
- El check `mcp-deps` indica que `@modelcontextprotocol/sdk` y `zod` estan
  instalados.
- `opencode debug config` lista las fuentes del proyecto (`.opencode` y, si
  existe, `opencode.jsonc`/`opencode.json` de la raiz) y en la configuracion
  fusionada `mcp.servers` incluye `scopegrain` (`disabled: false`); con
  `opencode.jsonc` raiz adicional ambos servidores se fusionan.
- `opencode debug agents` resuelve los agentes `scopegrain-*`: los 7 roles de
  solo lectura llevan `mode: subagent` y las 30 acciones `readOnlyMcpDeny` mas
  `edit`/`shell`/`subagent` como `deny`. El check `opencode-readonly-agents`
  de `doctor` cuenta lo mismo sin ejecutar el host.
- `opencode mcp list` muestra `✓ scopegrain connected` (stdio local, sin red).
- `node scripts/opencode-smoke.mjs --project .` imprime un JSON con `ok: true`
  (config fusionada, MCP conectado, agentes read-only, `scopegrain_find_tool`
  con `notifications/tools/list_changed`) sin red ni modelo; el disparo vivo
  de hooks y la denegacion viva se registraron aparte con modelo gratuito en
  [docs/internal/opencode-host-harden-validation.md](internal/opencode-host-harden-validation.md).
- Dentro de OpenCode, el servidor MCP `scopegrain` aparece conectado y las
  tools `scopegrain_*` estan disponibles (puedes pedir a una sesion del
  agente `scopegrain-reviewer` que invoque `scopegrain_status`).

## 6. Cargar el paquete de sesion

```powershell
scopegrain context --project .
```

`context` es de solo lectura y entrega el paquete de inicio de sesion
(instrucciones, tareas listas, objetivos abiertos y progreso reciente). En
OpenCode, las instrucciones generadas en `AGENTS.md` invocan este comando al
empezar la sesion. `workspace init --apply` es opcional para el flujo ligero
y necesario antes de registros owned, savepoints o journal:

```powershell
scopegrain workspace init --project . --apply
```

## 6.1 Adopcion automatica sin mencionar Scopegrain

OpenCode carga automaticamente en cada sesion el `AGENTS.md` de la raiz del
proyecto (ademas de `~/.config/opencode/AGENTS.md`); verificado el
2026-12-31 contra `opencode v2.7.0` en el estado de instrucciones de sesion
(`core/instructions`). `.opencode/AGENTS.md` no se carga en el arranque de
sesion: no dependas de el.

El `AGENTS.md` generado empieza con `First action (mandatory)` y exige cargar
`scopegrain_context` antes de cualquier otra tool, sin esperar a que el
usuario mencione Scopegrain. En OpenCode V2 Code Mode la llamada concreta es
`execute` con `return await tools.scopegrain.scopegrain_context({});`
(o `search({ query: "scopegrain_context" })` primero); el fallback CLI es
`scopegrain context --project .`. Despues el agente usa la tarea activa del
paquete y, si corresponde, crea o activa una tarea antes de editar.

Esto es una instruccion de texto, no un sandbox: el gate no obliga a
ejecutarla. El `.opencode/opencode.json` generado declara solo el servidor
MCP y no escribe `agent.build.prompt` ni `instructions` para no pisar la
configuracion del propietario; si hace falta refuerzo a nivel de sistema,
anadelos a mano en la configuracion raiz. El diagnostico y los limites estan
en [docs/internal/opencode-adoption-diagnosis.md](internal/opencode-adoption-diagnosis.md).

El plugin project-local `.opencode/plugins/scopegrain-gate.js` (el unico
plugin, instalado por `host activate --apply` o `init --install-hooks
--apply`) registra ademas `ctx.session.hook("context")` best-effort: en cada
request del modelo anade al system prompt una instruccion compacta con el
mismo `scopegrain_context` de Code Mode (`event.system.push({ type: "text",
text })`), idempotente por marcador `[SCOPEGRAIN_BOOTSTRAP_V1]`. No existe
hook `session.start` en OpenCode v2.7; si `session.hook` faltara, usa el
fallback en memoria `agent.transform` sobre agentes primarios. Pon
`SCOPEGRAIN_BOOTSTRAP=off` para desactivarlo. Sigue siendo guia, no
enforcement, y no modifica archivos de configuracion del propietario. En una
prueba local con `opencode run` (modelo gratuito, 1 sesion, prompt que no
mencionaba Scopegrain) el primer tool fue `execute` con
`tools.scopegrain.scopegrain_context`.

### Descubrimiento compacto de skills/prompts (`SCOPEGRAIN_SKILLS_INDEX`)

`.opencode/skills` puede ser un subconjunto curado del catalogo (las entradas
proyectadas frente a 316 skills del catalogo). El mismo plugin puede
inyectar, solo con opt-in `SCOPEGRAIN_SKILLS_INDEX=1`, un indice compacto de
solo ids (sin descripciones) con las skills core, los prompts, la taxonomia y
las superficies reales de busqueda (`scopegrain_resource_search`,
`scopegrain_catalog_get`, `scopegrain_skills_search`; fallback CLI
`scopegrain resource search skill --project . --query <topic>`). El indice se
calcula al renderizar el plugin desde el catalogo del workspace (fallback al
de instalacion) y esta acotado a 1600 bytes UTF-8 (~400 tokens estimados);
por defecto esta apagado, `SCOPEGRAIN_BOOTSTRAP=off` lo apaga tambien y un
fallo al inyectarlo nunca afecta al bootstrap ni al gate. Medicion con modelo
gratuito y fixture curado: la proyeccion curada ahorra ~30k tokens en el
primer request frente a proyectar las 316 skills; el indice anade ~390 tokens
y no cambio la correccion de carga en 1 sesion (limites y sesiones en
[docs/internal/opencode-adoption-diagnosis.md](internal/opencode-adoption-diagnosis.md)).

## Telemetria local opcional del plugin (`metrics --usage`)

Con `SCOPEGRAIN_OPENCODE_USAGE_LOG=1` en el proceso OpenCode, el mismo plugin
registra telemetria local acotada en hooks reales v2.7 (`tool.execute.before`,
`tool.execute.after`, `session.hook("context")`) y escribe como maximo 2000
lineas / 262144 bytes en `<paths.state>/cache/opencode-usage.jsonl` (default
`.scopegrain/state/cache/opencode-usage.jsonl`). Cada evento guarda solo
hechos acotados: timestamp, `kind` (`tool`|`context`), superficie
`mcp|cli|native`, nombre de tool, UUID de tarea activa o `null`, `durationMs`
y `contextBytes` (bytes UTF-8 de system+messages+tools, no tokens); nunca
prompts, inputs, comandos ni secretos. `scopegrain metrics --usage` los
atribuye en la seccion `opencode` y en las filas `cli`/`mcp` cuando el nombre
coincide con el catalogo. Es best-effort (no rompe gate ni tools) y esta
apagado por defecto; sin opt-in no se registra ningun hook de telemetria. El
consumo de tokens del host sigue en el almacen de sesiones de OpenCode
(`opencode.db`); el reporte no lo lee ni lo inventa.

## Auto-tarea opt-in al primer edit sin tarea activa (prototipo)

Con `SCOPEGRAIN_AUTO_TASK` el plugin project-local endurece la respuesta cuando
llega un edit/write sin tarea activa (default `off`, comportamiento legacy):
`suggest` mantiene `ask` y adjunta un scope acotado al path editado (mas
instruccion en `session.hook("context")`), `block` responde `deny`, y `draft`
ademas escribe un JSON revisable en
`<paths.state>/auto-task-drafts/<hash>.json` sin registrar ninguna tarea ni
tocar el backlog. Ningun modo permite edicion silenciosa, ningun modo bloquea
lecturas, y quitar la variable revierte el comportamiento. El scope es el path
relativo exacto; paths fuera del proyecto o reservados fallan cerrado. Detalles
y limites (no es un sandbox; solo `permission.evaluate` + fallback
`execute.before` para edit-class) en
[docs/internal/opencode-native-auto-task-prototype.md](internal/opencode-native-auto-task-prototype.md).

## 7. Primera tarea

Crea una tarea con contrato y alcance, recorrela con evidencia y cierrala.
El formato minimo de `task.json` y `evidence.json` esta en el
[quickstart](quickstart.md) —no se duplica aqui.

```powershell
scopegrain task create --project . --input task.json --apply
scopegrain task list --project .
```

Con la tarea creada, una sesion de OpenCode puede leerla con `context` y las
tools MCP (`scopegrain_get_task`, `scopegrain_task_transition`) o el CLI.
Cierra la tarea con el ciclo `ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT ->
CLOSE` del quickstart, adjuntando `--evidence`.

## Que hace y que no hace OpenCode en este flujo

- **Hace:** descubre `.opencode/skills/`, `.opencode/agents/`,
  `.opencode/commands/` y el servidor MCP declarado en `.opencode/opencode.json` (fusionado con la raiz); el
  gate instalado con `init --install-hooks --apply`, `host activate --apply`
  o `host activate --gate-only --apply` evalua tools de edicion y ejecucion
  contra la tarea activa (`task gate`).
- **No hace:** `host activate` no escribe `opencode.json`/`opencode.jsonc` de la raiz; no instala
  configuracion global; no activa MCP externos; no aisla red, MCP de
  terceros ni la UI del host. El rol de solo lectura deniega `edit`, `shell`,
  `subagent` y las 30 tools MCP mutantes de Scopegrain (acciones prefijadas
  `scopegrain_scopegrain_*`), pero no es un sandbox sobre red o MCP
  ([limites de superficie
  de OpenCode V2](native-hosts.md#limites-de-superficie-de-opencode-v2)).

## Si algo falla

- `host activate` escribe `.opencode/opencode.json`; si ya existia con otro
  contenido reporta `conflict`: reconcilialo a mano.
- El servidor MCP no aparece en OpenCode: revisa `.opencode/opencode.json`,
  que `disabled` sea `false`, que las rutas absolutas
  existan y que `@modelcontextprotocol/sdk`/`zod` esten instalados en el
  origen.
- `doctor` reporta `PLAN_CONFLICT`: hay un archivo existente divergente; no
  re-ejecutes `--apply` sin revisar el destino.
- `doctor` reporta `opencode-readonly-agents` obsoleto: regenera los agentes
  read-only con `host activate --project . --host opencode --entry "agent/*"
  --apply` tras revisar el conflicto, o reconcilia; `opencode-gate` `partial`
  indica que falta plugin o bridge.
- Ejecuta `scopegrain doctor --project .`: cada fallo trae un campo `fix`.
  No existen `--force` ni `--yes`.
