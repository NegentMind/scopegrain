# ADR 0003: Dependency-free core with optional MCP dependencies isolated

- Status: accepted
- Rationale: reconstructed
- Date: unknown

## Context

The harness core is meant to run inside heterogeneous coding-agent hosts
on Node.js 22 or later. Every runtime dependency increases installation,
lockfile, audit and supply-chain surface, and can make otherwise local
control-plane code fail before the operator reaches a useful error.

The often repeated shorthand "zero runtime dependencies" is imprecise for
the repository as a whole: `package.json` has always carried the MCP SDK
and `zod` since the initial harness commit. The accurate invariant is
narrower: the **core** uses Node built-ins only, while optional surface
integrations keep their dependencies lazy and isolated.

## Decision

Keep `src/core/` free of external runtime dependencies. Do not let CLI
startup import optional integration dependencies. The MCP server is an
opt-in surface and dynamically imports `@modelcontextprotocol/sdk` and
`zod` only when `src/mcp/server.mjs` is started or its server factory is
created. Test, lint, typecheck and viewer tooling belongs in
`devDependencies` or the separate `viewer/` package.

A new runtime dependency requires explicit justification, lockfile review,
a bounded integration point and evidence that it cannot reasonably be
implemented with the Node built-ins already used by the core.

## Consequences

- The core remains inspectable and portable with a small install-time
  failure surface.
- Optional MCP startup can fail or be diagnosed independently without
  making CLI-only use unavailable.
- Some functionality is reimplemented in bounded form rather than imported
  (for example canonical JSON, schema-subset validation and filesystem
  primitives). That increases local code and test burden.
- The dependency boundary requires constant review pressure: a convenient
  import in a core module is architecturally significant even when it
  appears to work.

## Evidence

- `eslint.config.mjs` and `tests/core-boundary-eslint.test.mjs` - the boundary is
  enforced by `no-restricted-imports` over `src/core/**` (no external packages,
  no child_process/http/net/cluster/worker_threads, no imports of
  host/adapter/MCP/API/CLI/discovery/telemetry surfaces) with explicit
  per-module allowlists for the few justified exceptions.
- `docs/internal/architecture.md` — the architecture states that the storage/control
  core is synchronous, without external dependencies and without sockets;
  it also states that the optional MCP server loads
  `@modelcontextprotocol/sdk` and `zod` lazily.
- `package.json` — current runtime dependencies are limited to
  `@modelcontextprotocol/sdk` and `zod`; lint/typecheck/property-test
  tooling is in `devDependencies`.
- `src/mcp/server.mjs` — both packages are dynamically imported inside the
  MCP server path, not at module evaluation time for the CLI.
- `5dc2f87` — the initial package already carried the MCP dependencies; no
  commit was found that records a literal zero-runtime-dependency decision
  for the whole package.
- `ca27e26` — missing optional MCP dependencies are non-blocking for
  CLI-only readiness in `doctor`.
- `3928663` — dependency updates are treated as security maintenance for
  the MCP SDK/zod advisory surface.
- `f6315b1` — the documentation generator is explicitly "zero npm deps";
  that claim applies to the script, not to the whole package.

No contemporaneous rationale was found. Portability, auditability and
failure isolation are reconstructions from the implemented boundary and
current documentation.
