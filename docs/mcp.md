# MCPs del proyecto

## El servidor propio

`scopegrain mcp --project .` arranca el servidor MCP del proyecto (stdio). Hay dos perfiles:

- `--tools full` (**defecto**): la superficie completa (79 herramientas hoy), sin descubrimiento progresivo.
- `--tools core`: conjunto acotado (20 anunciadas hoy: el subconjunto diario más `scopegrain_find_tool`, el descubrimiento progresivo que solo existe en core).

El perfil `full` permite completar el flujo real de una tarea sin shell: crear/transicionar la tarea, autorizar o reevaluar su metodología, registrar y aprobar comandos de verificación (`scopegrain_verify_list|add|approve|run`), crear objetivos de aprobación y responderlos (`scopegrain_approval_target|create|answer`, incluida la forma batch acotada por `policy/auto-approve.json`), crear especificaciones/diseños/outcomes tipados u owned (`scopegrain_specification_create`, `scopegrain_design_create`, `scopegrain_outcome_create`), enlazar tareas (`scopegrain_task_link|unlink`), gestionar checklists de revisor (`scopegrain_checklist_*`) y consultar el rollup de un goal (`scopegrain_goal_show`). Las mutaciones mantienen el contrato CLI de dry-run por defecto y `apply: true` explícito; `scopegrain_verify_run` solo ejecuta un comando previamente aprobado mediante argv literal, sin shell, y respeta `--allow-write` sobre HTTP.

### Matriz de paridad y fallback shell

`scopegrain_context` incluye `mcpParity` (solo en la tool MCP; el packet de CLI no cambia): `profile`, `fullTaskFlowViaMcp`, `fullTaskFlowScope`, `shellFallbackRequired` (`true` cuando queda alguna capacidad `cliOnly` con `needsShell`, hoy ambos perfiles) y `cliOnly` con la lista explícita de capacidades sin tool MCP (`capability`, `command`, `needsShell`, `whenRequired`, `reason`). El perfil `full` cubre el flujo light/typed-v1 de una tarea por MCP; `plan create`, `session create` para contextos v2, `artifact add` legacy, lecturas design/outcome, operaciones admin y `journal recover` siguen siendo CLI-only.

| Capacidad / gate | Superficie MCP | Razón CLI-only |
|---|---|---|
| Crear tarea, metadatos y transición | `scopegrain_task_create`, `scopegrain_task_meta`, `scopegrain_task_transition` | — |
| Autorizar/reevaluar metodología y enlaces | `scopegrain_task_authorize`, `scopegrain_task_reassess`, `scopegrain_task_link`, `scopegrain_task_unlink` | — |
| Verificación supervisada | `scopegrain_verify_list`, `scopegrain_verify_add`, `scopegrain_verify_approve`, `scopegrain_verify_run` | — |
| Aprobaciones | `scopegrain_approval_target`, `scopegrain_approval_create`, `scopegrain_approval_answer` | — |
| Crear specs/diseños/outcomes | `scopegrain_specification_create`, `scopegrain_design_create`, `scopegrain_outcome_create` | — |
| Checklists de revisor | `scopegrain_checklist_create`, `scopegrain_checklist_get`, `scopegrain_checklist_list`, `scopegrain_checklist_mark` | — |
| Goals | `scopegrain_goal_create`, `scopegrain_goal_list`, `scopegrain_goal_show` | — |
| `plan create` | ninguno | CLI-only: no hay tool MCP para crear planes; usar `scopegrain plan create`. |
| `session create for schema v2 review contexts` | ninguno | CLI-only: las revisiones fresh schemaVersion 2 requieren sesiones registradas creadas con `scopegrain session create`. |
| `artifact add for review/decision/research/report-v1/handoff/lesson` | `specification_create`/`design_create`/`outcome_create` solo para tipos tipados | CLI-only: otros tipos y reportes V1 requieren `scopegrain artifact add`. |
| `design/outcome show` | ninguno (solo `artifact_get`/`specification_get`) | CLI-only: lecturas owned con `scopegrain design show` / `scopegrain outcome show --owned`. |
| `admin host activate/update/structure refresh/inspect --save` | ninguno | CLI-only: operaciones administrativas de host, update, estructura e inspect --save. |
| `journal recover` | ninguno | CLI-only: la recuperación del journal es administrativa. |

### Frontera de seguridad de las escrituras MCP

El perfil `full` con escrituras habilitadas (stdio por defecto; HTTP solo con `--allow-write`) es **equivalente a shell** para el proyecto: `scopegrain_verify_add` + `scopegrain_verify_approve` + `scopegrain_verify_run` permiten autoaprobar y ejecutar un proceso con argv literal, y `scopegrain_approval_answer` puede responder gates de aprobación. `scopegrain_verify_run` lanza un proceso local sin shell, solo comandos previamente aprobados, con timeout, salida acotada y asserts. Las anotaciones (`WRITE_LOCAL`) declaran la clase de la tool pero no crean control de acceso: si no se quiere ejecución local, se debe restringir el cliente/agente que invoca tools de escritura, usar el perfil `core` o HTTP sin `--allow-write` (las escrituras responden `WRITE_DISABLED`).

El manifiesto multi-raíz de skills se consulta con `scopegrain_skills_status`, `scopegrain_skills_list`, `scopegrain_skills_show` y `scopegrain_skills_search` (ver [manifiesto de skills](skills-manifest.md)).

El perfil efectivo también puede venir de `SCOPEGRAIN_MCP_TOOLS`; un valor desconocido falla en cerrado. El conteo es reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

El servidor se declara para los hosts configurados en `.scopegrain/integrations/` (JSON por host; Codex usa `codex-mcp.toml`) y se activa por host con:

```powershell
scopegrain host activate --project . --host opencode --apply
```

En OpenCode la activacion escribe un archivo completo del proyecto, `.opencode/opencode.json`, con `mcp.servers.scopegrain` activo (`type: "local"`, `disabled: false`) y el comando `node <serverPath> --project <ruta> --config .scopegrain/config.json` (o el shim `scopegrain` cuando se resuelve en PATH); OpenCode lo carga y lo fusiona junto a cualquier `opencode.json`/`opencode.jsonc` de la raiz, que Scopegrain nunca toca. El fragmento `integrations/opencode-mcp.json` (`disabled: true`) y el destino compartido `opencode.jsonc` siguen siendo propuestas de fusion manual para quien prefiera la configuracion raiz (copiar `mcp.servers.scopegrain` y quitar `disabled: true`); los demas destinos de merge compartidos (`.mcp.json`, `.codex/config.toml`, etc.) se editan a mano y `doctor` los lista. El mismo comando `host activate --apply` activa las skills, agentes y comandos `scopegrain-*` y el plugin del gate; el bloque de `AGENTS.md` y `<configDir>/agent-manual.md` (manual interno de uso por agentes) indican al agente por defecto que empiece por `scopegrain_context` y prefiera las herramientas MCP `scopegrain_*`. Si `.opencode/opencode.json` ya existe con otro contenido, la activacion falla en conflicto y no lo sobrescribe: fusiona el servidor a mano o reconcilia el archivo. Tras mover el proyecto o la instalacion hay que regenerar el archivo. Guia completa de cero a primera tarea: [guia OpenCode](opencode-quickstart.md).

## Registro de herramientas del proyecto

El registro vive en `<configDir>/tools/tools.json` y declara los scripts del
propio proyecto con nombre, propósito, entrada relativa y el sha256 del
contenido real. Se opera por CLI (`scopegrain tools list|show|register|remove|discover`,
ver [cli-reference](cli-reference.md)) y por MCP (`scopegrain_tools_list`,
`..._show`, `..._register`, `..._remove`, `..._discover`; las dos de escritura
requieren `--allow-write` sobre HTTP). Los agentes lo reutilizan para descubrir
un script existente (`discover` separa las entradas no registradas de las
registradas con hash cambiado) en vez de reescribirlo; nada registrado se
ejecuta automáticamente.

## MCPs externos

En la configuración de host del proyecto solo está declarado el servidor propio. Aparte existen inventarios y propuestas que **nunca se ejecutan solos**:

- `mcp-configs/ecc-mcp-servers.json`: inventario declarativo de MCPs externos con `ownerDecision: pending`.
- `src/hosts/mcp-proposals.mjs`: propuestas de MCP por host; proponer no es activar.

Los MCP externos que use el owner (VantaDB, codegraph, o cualquiera de su configuración) los declara él; el proyecto **no los instala ni los activa solo**. Regla del repo: una sugerencia de manifest, catálogo o prompt recuperado no autoriza instalar ni ejecutar nada. VantaDB es opcional y está congelado (`docs/vantadb.md`, `docs/core-vs-pro.md`).

## Diagnóstico sin auto-instalar

`scopegrain doctor --project .` incluye checks que informan, nunca instalan:

- `host-fragments`: fragmentos por host (ok / pending).
- `host-merge-targets`: qué destinos de merge existen (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: qué CLIs de host se encuentran en el PATH o en ubicaciones conocidas.
- `mcp-deps`: si las dependencias MCP opcionales (`@modelcontextprotocol/sdk`, `zod`) están instaladas.

## Límites

- El servidor MCP escucha por stdio por defecto; `mcp --http` sirve HTTP en loopback (`127.0.0.1`) como transporte opt-in, y las tools de escritura sobre HTTP exigen `--allow-write` (sin el, responden `WRITE_DISABLED`). La evaluacion historica del transporte HTTP vive en `docs/mcp-http-eval.md`; la capacidad actual es la del CLI (`mcp --help`).
- El fragmento MCP de OpenCode no fija `--tools core`: sin `--tools` el servidor usa el perfil `full` (79 tools). Para acotar la superficie, anadir `"--tools", "core"` al array `command` del bloque fusionado (ver [guia OpenCode](opencode-quickstart.md)).
- Los perfiles acotan la superficie expuesta, no los permisos del host: `--allow-write` decide las escrituras y las anotaciones de cada herramienta las declaran.
- `scopegrain_verify_run` puede lanzar un ejecutable local, pero solo uno previamente registrado y aprobado explícitamente en el store de verificación; no usa shell ni interpreta sintaxis de shell.
