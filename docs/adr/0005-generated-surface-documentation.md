# ADR 0005: Generate public-surface documentation and check it in CI

- Status: accepted
- Rationale: documented
- Date: 2026-12-02 (`f6315b1`)

## Context

The public surface is large: 165 CLI verbs, 40 MCP tools, dozens of local
API routes and a tiered resource catalog. Hand-maintained counts and
inventories had already drifted. Commit `f6315b1` records concrete wrong
facts: documentation claimed 30 CLI families when the real surface had 44,
and the known-host count was also wrong. (Counts at this writing; the
current surface is 175 CLI verbs and 43 MCP tools — see the capability
map, kept fresh by the check this ADR mandates.)

A second coupling makes the problem worse: `src/cli.mjs` retains a literal
`COMMANDS` anchor for source scanning while `src/cli/surface.mjs` owns the
canonical command specifications. Changing one without the other produces
a reachable-but-undocumented or documented-but-unreachable surface.

## Decision

Treat code and catalog metadata as the only source of truth for numeric
surface inventory:

- extract CLI verbs from the literal `COMMANDS` anchor and cross-check them
  against `COMMAND_SPECS`;
- extract MCP names/annotations, API routes, viewer views, catalog counts
  and host support data from their owning modules;
- rewrite only explicit `<!-- GENERATED:name -->` blocks in owned
  documentation;
- make generation deterministic and line-ending tolerant;
- run `node scripts/generate-docs.mjs --check` in CI so stale generated
  output fails the lane;
- keep hardcoded surface counts in tests as deliberate tripwires that force
  the contributor to acknowledge a public-surface change.

## Consequences

- Count drift is mechanical failure rather than a reviewer's memory test.
- Contributors must follow the full CLI registration procedure: spec,
  dispatcher shim, parser flags, dispatch wiring, tests, hand-written
  reference docs, then generated docs.
- Generated blocks must not be edited by hand. Presentation changes belong
  in `scripts/generate-docs.mjs`.
- The generator is intentionally strict. Malformed source layout fails
  closed instead of producing a confident but wrong inventory.
- Some hardcoded counts remain in tests. That is not contradiction: they
  are change detectors, while generated documentation is the published
  surface inventory.

## Evidence

- `f6315b1` — explicit rationale: generate counts from canonical sources,
  correct wrong hand-maintained facts, provide idempotent `--check` mode
  for CI, zero npm dependencies in the generator.
- `6b8d68f` — doctor derives CLI/MCP/API/catalog counts mechanically and
  rejects falsified capability-map totals.
- `37d2665` — CLI modularization preserves the exact surface through the
  literal `COMMANDS` shim and canonical `surface.mjs` table.
- `0a3e41b` — concrete maintenance example: two journal verbs raised the
  surface 163 to 165; the shim, spec, tests and generated counts moved in
  one commit.
- `scripts/generate-docs.mjs` — target list, strict extraction invariants,
  generated-block replacement and `--check` behavior.
- `.github/workflows/verify.yml` — CI runs
  `node scripts/generate-docs.mjs --check` after lint.
- `tests/cli-modularization.test.mjs` and
  `tests/docs-cli-drift.test.mjs` — hardcoded count tripwires and parity
  checks.

This rationale is documented directly in `f6315b1` and the current CI/chain
of checks.
