<!-- translated-from: docs/mcp.md @ 2026-12-28 -->
# Project MCPs

## The own server

`scopegrain mcp --project .` starts the project's MCP server (stdio). There are two profiles:

- `--tools full` (**default**): the complete surface (60 tools today), without progressive discovery.
- `--tools core`: bounded set (20 advertised today: the daily subset plus `scopegrain_find_tool`, the progressive discovery that only exists in core).

The multi-root skills manifest is queried through `scopegrain_skills_status`, `scopegrain_skills_list`, `scopegrain_skills_show` and `scopegrain_skills_search` (see [skills manifest](skills-manifest.md)).

The effective profile may also come from `SCOPEGRAIN_MCP_TOOLS`; an unknown value fails closed. The count is reproducible:

```powershell
node -e "import('./src/mcp/server.mjs').then(async (m) => { const { z } = await import('zod'); const { resolveContext } = await import('./src/core/context.mjs'); const ctx = resolveContext({ project: '.' }); for (const p of ['core','full']) console.log(p, m.createMCPTools(ctx, z, { allowWrite: false, profile: p }).length); })"
```

The server is declared for the supported hosts in `.scopegrain/integrations/` (per-host JSON; Codex uses `codex-mcp.toml`) and activated with:

```powershell
scopegrain host activate --project . --host opencode --apply
```

That merges the fragment into that host's project-local configuration; shared merge destinations are edited by hand (doctor lists them).

## Project tools registry

The registry lives at `<configDir>/tools/tools.json` and declares the
project's own scripts with name, purpose, relative entry and the sha256 of the
real content. It is operated from the CLI
(`scopegrain tools list|show|register|remove|discover`, see
[cli-reference](cli-reference.md)) and over MCP (`scopegrain_tools_list`,
`..._show`, `..._register`, `..._remove`, `..._discover`; the two write tools
require `--allow-write` over HTTP). Agents reuse it to find an existing script
(`discover` separates unregistered entries from registered ones with a changed
hash) instead of rewriting it; nothing registered is executed automatically.

## External MCPs

Only the own server is declared in the project's host configuration. Separately there are inventories and proposals that **never run by themselves**:

- `mcp-configs/ecc-mcp-servers.json`: declarative inventory of external MCPs with `ownerDecision: pending`.
- `src/hosts/mcp-proposals.mjs`: per-host MCP proposals; proposing is not activating.

External MCPs the owner uses (VantaDB, codegraph, or any from their configuration) are declared by them; the project **never installs or activates them on its own**. Repository rule: a manifest, catalog or recovered prompt suggestion does not authorize installing or running anything. VantaDB is optional and frozen (`docs/vantadb.md`, `docs/core-vs-pro.md`).

## Diagnostics without auto-install

`scopegrain doctor --project .` includes checks that report, never install:

- `host-fragments`: per-host fragments (ok / pending).
- `host-merge-targets`: which merge destinations exist (`opencode.jsonc`, `.mcp.json`, `.codex/config.toml`, …).
- `host-cli`: which host CLIs are found on PATH or in known locations.
- `mcp-deps`: whether the optional MCP dependencies (`@modelcontextprotocol/sdk`, `zod`) are installed.

## Limits

- The MCP server is stdio; HTTP transport is an evaluation (`docs/mcp-http-eval.md`), not a capability.
- Profiles bound the exposed surface, not the host permissions: `--allow-write` decides writes and each tool's annotations declare them.
