<!-- translated-from: docs/mcp.md @ 2026-12-20 -->
# Project MCPs

## The own server

`scopegrain mcp --project .` starts the project's MCP server (stdio). There are two profiles:

- `--tools core` (the default for the own server in a session): the bounded set for daily work (20 tools today).
- `--tools full`: the complete surface (51 tools today), with deferred discovery.

The count is reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

The server is also declared for the supported hosts in `.scopegrain/integrations/<host>-mcp.json` and merged into the host configuration with:

```powershell
scopegrain host activate --project . --host opencode --apply
```

## External MCPs

External MCPs the owner uses (VantaDB, codegraph, or any from their host configuration) are declared by them in their configuration; the project **never installs or activates them on its own**. Repository rule: a manifest, catalog or recovered prompt suggestion does not authorize installing or running anything.

Only the own server is declared in this project; VantaDB is optional and frozen (`docs/vantadb.md`, `docs/core-vs-pro.md`).

## Diagnostics without auto-install

`scopegrain doctor --project .` includes checks that report, never install:

- `host-fragments`: per-host fragments (ok / pending).
- `host-merge-targets`: which merge destinations exist (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: which host CLIs are on PATH.
- `mcp-deps`: whether the optional MCP dependencies (`@modelcontextprotocol/sdk`, `zod`) are installed.

## Limits

- The MCP server is stdio; HTTP transport is an evaluation (`docs/mcp-http-eval.md`), not a capability.
- Profiles bound the exposed surface, not the host permissions: `--allow-write` decides writes and each tool's annotations declare them.
