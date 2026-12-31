# ADR 0009: Crit adapter as an experimental, unwired module

- Status: accepted
- Rationale: documented
- Date: 2026-12-31 (owner wave decision, task 79c53287)

## Context

`src/experimental/crit-adapter.mjs` translates Crit host review state into
the 354 archive shape (task 747). Its contract tests cover the mapping and
the export-before-approve ordering, but no CLI verb, MCP tool or API route
consumes it. Leaving it under `src/core/` without a production caller made
it look like a wired core surface while it was effectively an orphan
module. Exposing it as a CLI/MCP/API surface needs a reviewed host
integration and permission decision (Crit state lives outside the project
root, and the read-only API never reads arbitrary external directories);
removing it would discard validated adapter logic the owner may still use
for an external Crit loop (task 5d5496f3).

## Decision

Keep the Crit adapter in-tree, but move it out of the core to
`src/experimental/crit-adapter.mjs` and treat it as an experimental module:

- It is not part of the documented CLI, MCP or API surface; importing
  source modules is not a supported product surface.
- No production module under `src/` may import it. The existing contract
  test (`tests/crit-adapter.test.mjs`) is its only in-repo consumer.
- `doctor` reports an `experimental-modules` check: every module under
  `src/experimental/` must have a recorded ADR naming its path and must have
  no production importer; the check fails closed when either condition
  breaks.
- A future production consumer (a CLI command, an MCP tool or a bounded API
  route with an explicit path/permission model) requires its own task and
  moves the module out of `src/experimental/` under this decision's
  supersession rules.

## Consequences

- The orphan status is explicit and machine-checked instead of implicit.
- Moving the file is an internal-path change only: `src/**` is internal and
  no product surface imported it.
- The module remains tested and packaged (`package.json` ships `src/`), so
  no validated behavior is lost; it is simply not promised as stable
  surface.
- Wiring Crit into a production surface remains open follow-up work; this
  ADR does not authorize exposing arbitrary filesystem paths through the
  read-only API.

## Evidence

- `src/experimental/crit-adapter.mjs` (module header and exports).
- `tests/crit-adapter.test.mjs` (contract tests importing the experimental
  path).
- `src/core/doctor.mjs` (`inspectExperimentalModules` and the
  `experimental-modules` check).
- `tests/viewer-follow-wave-crit.test.mjs` (ADR/import discipline pins).
- Task 747 (initial adapter), task 5d5496f3 (Crit human-loop validation),
  task 79c53287 (this disposition).
