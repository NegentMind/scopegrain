# mcp-configs - declarative MCP server inventory

Data only. Nothing in this directory is executed: reading it never starts,
installs, downloads, registers or connects an MCP server.

`ecc-mcp-servers.json` is the normalized inventory of the MCP servers declared
by the upstream ECC snapshot. It exists so an owner or reviewer can see, per
server, what would be launched, which environment variable **names** it expects
and whether its package is pinned - before any decision to opt in.

## Provenance

| Field | Value |
|---|---|
| Source | `affaan-m/ECC` (<https://github.com/affaan-m/ECC>) |
| Pinned ref | `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` |
| Source files | `mcp-configs/mcp-servers.json`, `.mcp.json` |
| License | MIT - Copyright (c) 2026 Affaan Mustafa |

The pin, byte sizes and sha256 of both source files are recorded in the
inventory's `provenance` block. ECC's own `_comments` block is preserved
verbatim as `upstreamNotes`.

## Normalization applied on import

- `env` and `headers` keep **key names only**; values are never copied, so
  no credential value enters this repository.
- Descriptions are upstream text kept verbatim for review, including their
  placeholder guidance (`YOUR_*_HERE`, `Bearer <redacted-placeholder>`):
  placeholders mark where a credential would go, they are not credentials.
- Argument placeholders (`YOUR_PROJECT_REF`, `/absolute/path/...`) are kept
  because they are part of the launch spec a reviewer must see.
- Order is the upstream order, with the default connector first.

## Policy replicated from ECC

- **One default connector: `chrome-devtools`** - the only server a host
  proposal offers by default. It is still a *disabled proposal*: Scopegrain
  never auto-enables or auto-registers any MCP server in a host.
- **The rest is opt-in by catalog**: a server enters a proposal only when it is
  explicitly selected.
- **`ECC_DISABLED_MCPS` is a declared exclusion**: a listed id stays in the
  inventory marked `excluded`, and any proposal for it is skipped with that
  reason. Unknown ids are reported, never invented as servers.
- Upstream's own warning is preserved: keep under 10 MCPs enabled to preserve
  context window.

## Pin status legend

| Status | Meaning |
|---|---|
| `exact` | The package spec names one exact version (`pkg@1.2.3`, `pkg==1.2.3`). |
| `latest` | Explicit floating tag (`@latest`). |
| `range` | A range/tag other than an exact version. |
| `none` | No version declared (bare package, bare binary, `-m module`). |
| `path` | A local path is pinned, not a version. |
| `not-applicable` | Remote `http` endpoint: no local package to pin. |

Pin status is a fact from the declaration, not a supply-chain clearance: an
`exact` pin is only as trustworthy as its package. Servers without an exact
pin are the ones task 671 flagged (unpinned `npx`/`uvx`/`python3` launches).

## What this directory is not

- Not host configuration. Per-host proposals are rendered by
  `src/hosts/mcp-proposals.mjs` as review documents and are never written into
  a host root.
- Not an install script, allowlist or approval. Every server entry carries
  `ownerDecision: "pending"`.
- Not a license or security verdict on the upstream packages themselves.

## Owner decision (registered, pending)

Recommendation (not adjudicated): keep all 38 servers as disabled
inventory/proposals, adopt none yet, and keep any server without an exact pin
out of future proposals until version and provenance are fixed.

Literal question:

> ¿Apruebas la política MCP de Scopegrain - chrome-devtools como único conector
> por defecto (propuesta deshabilitada, nunca auto-habilitada), el resto opt-in
> por catálogo y ECC_DISABLED_MCPS como exclusión declarada - y, por servidor,
> cuáles adoptar, cuáles dejar como propuesta opt-in y cuáles excluir?

English gloss: do you approve the MCP policy (chrome-devtools as the single
default connector, always a disabled proposal; everything else opt-in; 
`ECC_DISABLED_MCPS` as a declared exclusion) and, per server, which ones to
adopt, keep as opt-in proposals or exclude?
