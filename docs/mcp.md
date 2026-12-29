# MCPs del proyecto

## El servidor propio

`scopegrain mcp --project .` arranca el servidor MCP del proyecto (stdio). Hay dos perfiles:

- `--tools full` (**defecto**): la superficie completa (60 herramientas hoy), sin descubrimiento progresivo.
- `--tools core`: conjunto acotado (20 anunciadas hoy: el subconjunto diario más `scopegrain_find_tool`, el descubrimiento progresivo que solo existe en core).

El manifiesto multi-raíz de skills se consulta con `scopegrain_skills_status`, `scopegrain_skills_list`, `scopegrain_skills_show` y `scopegrain_skills_search` (ver [manifiesto de skills](skills-manifest.md)).

El perfil efectivo también puede venir de `SCOPEGRAIN_MCP_TOOLS`; un valor desconocido falla en cerrado. El conteo es reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

El servidor se declara para los hosts soportados en `.scopegrain/integrations/` (JSON por host; Codex usa `codex-mcp.toml`) y se activa con:

```powershell
scopegrain host activate --project . --host opencode --apply
```

Eso fusiona el fragmento en la configuración local del proyecto de ese host; los destinos de merge compartidos se editan a mano (el doctor los lista).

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

- El servidor MCP es stdio; el transporte HTTP es una evaluación (`docs/mcp-http-eval.md`), no una capacidad.
- Los perfiles acotan la superficie expuesta, no los permisos del host: `--allow-write` decide las escrituras y las anotaciones de cada herramienta las declaran.
