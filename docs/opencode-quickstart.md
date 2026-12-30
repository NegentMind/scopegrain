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

## 3. Activar las proyecciones locales

```powershell
scopegrain host activate --project . --host opencode
scopegrain host activate --project . --host opencode --apply
```

Sin `--apply` es vista previa. Con `--apply` se crean (solo si no existen y
son identicos o nuevos) las raices locales del proyecto:
`.opencode/skills/scopegrain-*/SKILL.md`, `.opencode/agents/*.md` y
`.opencode/commands/*.md`. Los archivos existentes divergentes son
`conflict` y nunca se sobrescriben.

**Importante:** `host activate --apply` **no** fusiona el fragmento MCP en la
configuracion de OpenCode. El destino `opencode.jsonc` aparece como
`skipped`; la fusion es manual en el paso 4.

## 4. Fusionar el MCP a mano y quitar `disabled`

Revisa `.scopegrain/integrations/opencode-mcp.json`. Tiene esta forma (rutas
absolutas machine-local de tu maquina):

```json
{
  "mcp": {
    "servers": {
      "scopegrain": {
        "type": "local",
        "command": [
          "node",
          "C:\\ruta\\a\\scopegrain\\src\\mcp\\server.mjs",
          "--project",
          "C:\\ruta\\a\\mi-proyecto",
          "--config",
          ".scopegrain/config.json"
        ],
        "disabled": true
      }
    }
  }
}
```

Fusiona el bloque `mcp.servers.scopegrain` en el `opencode.jsonc` del
proyecto (o `opencode.json` si el proyecto usa ese nombre) y cambia
`"disabled": true` por `"disabled": false`. El fragmento nace deshabilitado:
una fusion literal deja el servidor MCP desconectado (`disabled: false` es
obligatorio para que conecte). Conserva el resto de tu configuracion.

Si ya tienes una raiz `mcp.servers.scopegrain` en `opencode.jsonc`, sustituye
solo ese bloque. No hay ningun comando de Scopegrain que escriba
`opencode.jsonc`: es configuracion compartida del host y queda fuera de la
activacion.

### Perfil de tools recomendado (`core`)

Sin `--tools`, el servidor usa el perfil `full`: 79 tools, incluidas las de
escritura y ejecucion de verificacion. Para una superficie diaria mas
pequena, anade `--tools core` al array `command` del bloque fusionado:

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

Con `core` se anuncian 20 tools (subconjunto diario mas
`scopegrain_find_tool`, el descubrimiento progresivo). El fragmento generado
por `host activate`/`init` todavia no emite `--tools core`; la adicion es
manual tras la fusion.

### Reubicacion

Las rutas del fragmento son absolutas. Si mueves el proyecto o la
instalacion, regenera con `host activate --host opencode --apply`, vuelve a
fusionar el fragmento y repite la limpieza de `disabled` (el fragmento
regenerado vuelve a nacer `disabled: true`).

## 5. Reiniciar OpenCode y verificar

Reinicia OpenCode (o recarga la sesion) para que lea la configuracion
fusionada. La configuracion se resuelve al iniciar; no hay watcher.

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
tools MCP (`scopegrain_task_show`, `scopegrain_task_transition`) o el CLI.
Cierra la tarea con el ciclo `ACT -> VERIFY -> EVALUATE -> REVIEW -> ACCEPT ->
CLOSE` del quickstart, adjuntando `--evidence`.

## Que hace y que no hace OpenCode en este flujo

- **Hace:** descubre `.opencode/skills/`, `.opencode/agents/`,
  `.opencode/commands/` y el servidor MCP declarado en `opencode.jsonc`; el
  gate instalado con `--install-hooks` evalua tools de edicion y ejecucion
  contra la tarea activa (`task gate`).
- **No hace:** `host activate` no escribe `opencode.jsonc`; no instala
  configuracion global; no activa MCP externos; no aisla red, MCP de
  terceros ni la UI del host. El rol de solo lectura deniega `edit`, `shell` y
  `subagent`, pero no es un sandbox sobre red o MCP ([limites de superficie
  de OpenCode V2](native-hosts.md#limites-de-superficie-de-opencode-v2)).

## Si algo falla

- `host activate` reporta el fragmento MCP en `skipped`: es esperado; fusiona
  a mano y quita `disabled`.
- El servidor MCP no aparece en OpenCode: revisa que `opencode.jsonc` este en
  la raiz del proyecto, que `disabled` sea `false`, que las rutas absolutas
  existan y que `@modelcontextprotocol/sdk`/`zod` esten instalados en el
  origen.
- `doctor` reporta `PLAN_CONFLICT`: hay un archivo existente divergente; no
  re-ejecutes `--apply` sin revisar el destino.
- Ejecuta `scopegrain doctor --project .`: cada fallo trae un campo `fix`.
  No existen `--force` ni `--yes`.
