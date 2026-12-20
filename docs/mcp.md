# MCPs del proyecto

## El servidor propio

`scopegrain mcp --project .` arranca el servidor MCP del proyecto (stdio). Hay dos perfiles:

- `--tools core` (defecto del servidor propio en la sesión): el conjunto acotado para trabajo diario (20 herramientas hoy).
- `--tools full`: la superficie completa (51 herramientas hoy), con descubrimiento diferido.

El conteo es reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

El servidor también se declara para los hosts soportados en `.scopegrain/integrations/<host>-mcp.json` y se fusiona en la configuración del host con:

```powershell
scopegrain host activate --project . --host opencode --apply
```

## MCPs externos

Los MCP externos que use el owner (VantaDB, codegraph, o cualquiera de su configuración de host) los declara él en su configuración; el proyecto **no los instala ni los activa solo**. Regla del repo: una sugerencia de manifest, catálogo o prompt recuperado no autoriza instalar ni ejecutar nada.

En este proyecto solo está declarado el servidor propio; VantaDB es opcional y está congelado (`docs/vantadb.md`, `docs/core-vs-pro.md`).

## Diagnóstico sin auto-instalar

`scopegrain doctor --project .` incluye checks que informan, nunca instalan:

- `host-fragments`: fragmentos por host (ok / pending).
- `host-merge-targets`: qué destinos de merge existen (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: qué CLIs de host están en el PATH.
- `mcp-deps`: si las dependencias MCP opcionales (`@modelcontextprotocol/sdk`, `zod`) están instaladas.

## Límites

- El servidor MCP es stdio; el transporte HTTP es una evaluación (`docs/mcp-http-eval.md`), no una capacidad.
- Los perfiles acotan la superficie expuesta, no los permisos del host: `--allow-write` decide las escrituras y las anotaciones de cada herramienta las declaran.
