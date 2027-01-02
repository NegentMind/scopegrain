# MCPs del proyecto

## El servidor propio

`scopegrain mcp --project .` arranca el servidor MCP del proyecto (stdio). Hay dos perfiles:

- `--tools full` (**defecto**): la superficie completa (79 herramientas hoy), sin descubrimiento progresivo.
- `--tools core`: conjunto acotado (26 anunciadas hoy: 25 herramientas del subconjunto diario más `scopegrain_find_tool`, el descubrimiento progresivo que solo existe en core): `scopegrain_context`, `scopegrain_status`, `scopegrain_list_tasks`, `scopegrain_get_task`, `scopegrain_next_task`, `scopegrain_task_create`, `scopegrain_task_transition`, `scopegrain_task_meta`, `scopegrain_task_disposition`, `scopegrain_check_action`, `scopegrain_memory_read`, `scopegrain_memory_add`, `scopegrain_note_create`, `scopegrain_note_get`, `scopegrain_note_list`, `scopegrain_note_search`, `scopegrain_plan_next`, `scopegrain_catalog_list`, `scopegrain_catalog_get`, `scopegrain_workflow_packet`, `scopegrain_skills_search`, `scopegrain_verify_list`, `scopegrain_verify_add`, `scopegrain_verify_approve`, `scopegrain_verify_run` + `scopegrain_find_tool`. Pierde el resto del perfil full (aprobaciones, goals, checklists, migraciones, tools registry, plan update/preview/get, skills list/show/status, lecturas backend de memoria, task authorize/reassess/link, getters de artefactos/specs/sessions/tools...), recuperables por sesión con `scopegrain_find_tool` (activate:true) o reiniciando con `--tools full`.

El perfil `full` permite completar el flujo real de una tarea sin shell: crear/transicionar la tarea, autorizar o reevaluar su metodología, registrar y aprobar comandos de verificación (`scopegrain_verify_list|add|approve|run`), crear objetivos de aprobación y responderlos (`scopegrain_approval_target|create|answer`, incluida la forma batch acotada por `policy/auto-approve.json`), crear especificaciones/diseños/outcomes tipados u owned (`scopegrain_specification_create`, `scopegrain_design_create`, `scopegrain_outcome_create`), enlazar tareas (`scopegrain_task_link|unlink`), gestionar checklists de revisor (`scopegrain_checklist_*`) y consultar el rollup de un goal (`scopegrain_goal_show`). Las mutaciones mantienen el contrato CLI de dry-run por defecto y `apply: true` explícito; `scopegrain_verify_run` solo ejecuta un comando previamente aprobado mediante argv literal, sin shell, y respeta `--allow-write` sobre HTTP.

### Matriz de paridad y fallback shell

`scopegrain_context` incluye `mcpParity`; el fallback CLI `scopegrain context` añade el mismo bloque con el perfil efectivo (resuelto desde `SCOPEGRAIN_MCP_TOOLS` o `full`): `profile`, `fullTaskFlowViaMcp`, `fullTaskFlowScope`, `shellFallbackRequired` (`true` cuando queda alguna capacidad `cliOnly` con `needsShell`, hoy ambos perfiles) y `cliOnly` con la lista explícita de capacidades sin tool MCP (`capability`, `command`, `needsShell`, `whenRequired`, `reason`). El perfil `full` cubre el flujo light/typed-v1 de una tarea por MCP; las capacidades fuera de ese flujo están enumeradas en `cliOnly` (35 entradas: plan create/list, sesiones, artifacts legacy, admin, journals, distribution, structure, etc.).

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
| `plan continue driver` | ninguno | CLI-only: la decisión de continuación entre turnos es un verbo CLI sin tool MCP; el host/scheduler lo invoca por turno hasta `decision:"stop"`. |
| `session create for schema v2 review contexts` | ninguno | CLI-only: las revisiones fresh schemaVersion 2 requieren sesiones registradas creadas con `scopegrain session create`. |
| `artifact add for review/decision/research/report-v1/handoff/lesson` | `specification_create`/`design_create`/`outcome_create` solo para tipos tipados | CLI-only: otros tipos y reportes V1 requieren `scopegrain artifact add`. |
| `design/outcome show` | ninguno (solo `get_task`/artifacts) | CLI-only: `specification show`, `design show` y `outcome show` leen el store tipado; con `--owned` leen el registro owned. |
| `admin host activate/manifest/parity/gate/update/structure refresh/inspect --save` | ninguno | CLI-only: operaciones administrativas de host, update, estructura e inspect --save. |
| `journal recover` | ninguno | CLI-only: la recuperación del journal es administrativa. |

### Capacidades CLI-only declaradas

`mcpParity.cliOnly` enumera todas las capacidades sin tool MCP; ninguna otra superficie CLI queda sin declarar:

- `plan create`
- `plan continue driver`
- `session create for schema v2 review contexts`
- `artifact add for review/decision/research/report-v1/handoff/lesson`
- `design/outcome show`
- `admin host activate/manifest/parity/gate/update/structure refresh/inspect --save`
- `journal recover`
- `workspace init/show/register`
- `capture create / capture review / capture show / capture proposals`
- `rule list/show/propose/approve/archive/import`
- `report save/list`
- `savepoint save/show`
- `verify discover/approve-discovered`
- `hooks install/uninstall/halt/resume`
- `config path/show/set`
- `worktree create/list/remove/sync`
- `dist run/stack/compose/validate/bundle-validate/extension-register/extension-list/extension-activate/extension-deactivate/extension-remove/bundle-install/bundle-mount/bundle-unmount/bundle-uninstall/mounted-list/selftest/journal/pack/preset-register/preset-list/preset-remove`
- `view`
- `eval replay`
- `eval record/activate/promote/rollback/registry`
- `catalog check/select/legacy/legacy-show`
- `resource restore-plan/restore/ecc-convert`
- `skills index`
- `lifecycle init/adopt/update/backup/restore/uninstall/helper install/helper list`
- `plan create/list/show/status/validate/conclude/merge-step/run/stories/doc`
- `specification clarify`
- `constitution show/set`
- `activity record`
- `artifact add/list`
- `session create/record`
- `journal list/show/verify/checkpoint/export-anchor/verify-anchor/export-telemetry/verify-telemetry/export-siem/compact/legal-hold place/release/rotate-key`
- `migration list`
- `structure scan/status/show/refresh`
- `vantadb setup/sync/list/reinforce/distill/sync-memory/sync-persona`
- `task activate/active/deactivate/doc/gate/analyze/converge/archive/restore`
- `investigate/assess`

### Contrato JSON y errores MCP

Las tools MCP devuelven el mismo envelope que el CLI: las mutaciones usan `{mode:'dry-run'|'applied',applied:boolean,task|record}` (preview por defecto; `apply:true` persiste), y los errores viajan como `{error:{code,message,retryable,...}}` tanto en `content[0].text` como en `structuredContent` (con campos estructurados como `expectedRevision`/`actualRevision` en `REVISION_MISMATCH` o `line`/`column` en `MALFORMED_JSON`). `scopegrain_context` acepta además `tokenBudget`, `fields` y `compact` (paridad con el CLI) y los schemas de entrada son cerrados (sin `z.record(unknown)` en `task_meta.set`, `task_create.methodology`/`relations`, `goal_create.metrics`; `workflow_packet.mode` es un token acotado). El entrypoint directo `node src/mcp/server.mjs` usa un parser estricto: flags desconocidos o sin valor fallan con `INVALID_ARGS` y exit 2.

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

En OpenCode la activacion escribe un archivo completo del proyecto, `.opencode/opencode.json`, con `mcp.servers.scopegrain` activo (`type: "local"`, `disabled: false`) y el comando `node <serverPath> --project <ruta> --config .scopegrain/config.json` (o `scopegrain mcp --project <ruta> --config .scopegrain/config.json` cuando el shim `scopegrain` se resuelve en PATH); OpenCode lo carga y lo fusiona junto a cualquier `opencode.json`/`opencode.jsonc` de la raiz, que Scopegrain nunca toca. El fragmento `integrations/opencode-mcp.json` (`disabled: true`) y el destino compartido `opencode.jsonc` siguen siendo propuestas de fusion manual para quien prefiera la configuracion raiz (copiar `mcp.servers.scopegrain` y quitar `disabled: true`); los demas destinos de merge compartidos (`.mcp.json`, `.codex/config.toml`, etc.) se editan a mano y `doctor` los lista. El mismo comando `host activate --apply` activa las skills, agentes y comandos `scopegrain-*` y el plugin del gate; el bloque de `AGENTS.md` y `<configDir>/agent-manual.md` (manual interno de uso por agentes) indican al agente por defecto que empiece por `scopegrain_context` y prefiera las herramientas MCP `scopegrain_*`. Si `.opencode/opencode.json` ya existe con otro contenido, la activacion falla en conflicto y no lo sobrescribe: fusiona el servidor a mano o reconcilia el archivo. Tras mover el proyecto o la instalacion hay que regenerar el archivo. Guia completa de cero a primera tarea: [guia OpenCode](opencode-quickstart.md).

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

Los MCP externos que use el owner (VantaDB, codegraph, o cualquiera de su configuración) los declara él; el proyecto **no los instala ni los activa solo**. Regla del repo: una sugerencia de manifest, catálogo o prompt recuperado no autoriza instalar ni ejecutar nada. VantaDB es opcional y está congelado (`docs/vantadb.md`, `docs/internal/core-vs-pro.md`).

## Diagnóstico sin auto-instalar

`scopegrain doctor --project .` incluye checks que informan, nunca instalan:

- `host-fragments`: fragmentos por host (ok / pending).
- `host-merge-targets`: qué destinos de merge existen (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: qué CLIs de host se encuentran en el PATH o en ubicaciones conocidas.
- `mcp-deps`: si las dependencias MCP opcionales (`@modelcontextprotocol/sdk`, `zod`) están instaladas.

## Code Mode y perfiles de herramientas

OpenCode V2 expone las tools MCP por **Code Mode** por defecto (`codemode: true`):
el cliente ve el namespace `scopegrain` mediante `execute`/`search` en lugar de
79 definiciones nativas. Fijar `codemode: false` en `scopegrain` haría nativas
todas las tools y aumentaría el contexto; no es el valor recomendado.

Perfiles medidos en el servidor vivo: `full` (por defecto) anuncia 79 tools
(~95,5 KB; ~23,9k tokens estimados con `bytes/4` sobre el JSON de `tools/list`,
incluyendo `outputSchema`, anotaciones y `execution`); `core` anuncia 25 tools
más `scopegrain_find_tool` = 26 (~34,6 KB; ~8,7k tokens, ~−64%). `--tools core`
es opt-in manual (el fragmento generado no lo emite); `scopegrain_find_tool`
informa `total/returned/truncated` al buscar y puede activar una tool en sesión
(`activate:true`). `mcpParity.discovery` declara `progressive` para `core` y
`direct` para `full`. En OpenCode Code Mode (por defecto) ese payload de
`tools/list` es coste de protocolo, no de prompt: ambos perfiles exponen el
mismo prompt de sistema. La medición de sesiones, llamadas y fricción está en
la [evaluación de perfiles MCP en Code Mode](internal/opencode-profile-evaluation.md).

## Límites

- El servidor MCP escucha por stdio por defecto; `mcp --http` sirve HTTP en loopback (`127.0.0.1`) como transporte opt-in, y las tools de escritura sobre HTTP exigen `--allow-write` (sin el, responden `WRITE_DISABLED`). La evaluacion historica del transporte HTTP vive en `docs/internal/mcp-http-eval.md`; la capacidad actual es la del CLI (`mcp --help`).
- Ni el fragmento MCP de OpenCode (`integrations/opencode-mcp.json`) ni el `.opencode/opencode.json` activo generado por `host activate` fijan `--tools core`: sin `--tools` el servidor usa el perfil `full` (79 tools). Para acotar la superficie, anadir `"--tools", "core"` al array `command` del `.opencode/opencode.json` aplicado o del bloque fusionado (ver [guia OpenCode](opencode-quickstart.md)); el smoke local valido con `--tools core` (26 tools anunciadas) y `scopegrain_find_tool` activa el resto por sesion.
- Los perfiles acotan la superficie expuesta, no los permisos del host: `--allow-write` decide las escrituras y las anotaciones de cada herramienta las declaran.
- `scopegrain_verify_run` puede lanzar un ejecutable local, pero solo uno previamente registrado y aprobado explícitamente en el store de verificación; no usa shell ni interpreta sintaxis de shell.
