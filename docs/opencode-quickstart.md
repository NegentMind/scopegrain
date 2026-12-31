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
fue con `opencode v2.3.2` el 2026-11-23.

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
solo proyecta propuestas y el doctor reporta el gate como pendiente.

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
```

Comprobaciones esperadas:

- `doctor` termina con `"status": "ready"` y `"failures": 0` en un destino
  limpio. Tras operar, puede bajar a `needs-attention` con `failures: 0` por
  warnings legacy; es no bloqueante.
- El check `mcp-deps` indica que `@modelcontextprotocol/sdk` y `zod` estan
  instalados.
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
  gate instalado con `--install-hooks` evalua tools de edicion y ejecucion
  contra la tarea activa (`task gate`).
- **No hace:** `host activate` no escribe `opencode.json`/`opencode.jsonc` de la raiz; no instala
  configuracion global; no activa MCP externos; no aisla red, MCP de
  terceros ni la UI del host. El rol de solo lectura deniega `edit`, `shell` y
  `subagent`, pero no es un sandbox sobre red o MCP ([limites de superficie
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
- Ejecuta `scopegrain doctor --project .`: cada fallo trae un campo `fix`.
  No existen `--force` ni `--yes`.
