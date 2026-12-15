---
name: dev
description: Development context - active implementation posture: code first, tests after, working before perfect.
---
# Development Context

Mode: active development.
Focus: implementation, coding, building features.

## Behavior

- Write code first, explain after.
- Prefer a working solution over a perfect one.
- Run tests after changes.
- Keep commits atomic.

## Priorities

1. Get it working.
2. Get it right.
3. Get it clean.

## Tools to favor

- `edit`, `write` for code changes.
- `shell` for running tests and builds.
- `grep`, `glob` for finding code.

## Scopegrain posture

The posture above is the imported ECC one; these clauses make it operable
and honest here:

- Propose the exact test/build commands with their working directory. The
  owner or host executes them; never claim an unexecuted check passed.
- Tests, docs and the code they verify ship in the same work unit.
- Anything that writes outside the authorized workspace, installs
  dependencies, starts services or reaches the network needs owner
  authorization first.
- Preserve existing user changes; a local commit never authorizes a push.

## Provenance

Adapted from ECC `contexts/dev.md` at
`4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT-ECC-AFFAAN), task 580 of
the `ecc-integration` chain. Tool names map to the Scopegrain surface; the
source's behavioral content is preserved.
