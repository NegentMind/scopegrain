# ADR 0004: Native gates limited to edit-class tools; no shell mediation

- Status: superseded
- Superseded by: [ADR 0008](0008-edit-exec-gate-coverage.md)
- Rationale: mixed
- Date: 2026-11 (first native gate channel in `67a7c17`; enforcement work in `c504d87`)

## Context

Hosts expose different interception primitives, and those primitives do
not form a uniform sandbox. A hook can ask Scopegrain before an edit-class
tool runs, but shell commands, network access, MCP calls, host UI actions
and reads do not have an equivalent portable mediation boundary. Claiming
otherwise would confuse Markdown instructions and advisory hooks with
operating-system enforcement.

Shell mediation is a separate threat model. To make strong claims there,
Scopegrain would need a supervisor or sandbox outside the host, not just a
pre-tool hook. The repository deliberately chooses a narrower truthful
control.

## Decision

Limit native hook gates to edit-class tools and make that scope
machine-readable:

- `policy/operation-limits.json` declares `gateCoverage: "edit-class"`,
  `interceptsNativeTools: false` and `executesProjectCommands: false`.
- `policy/workflow.json` declares shell execution `manual`, network and
  git push `ask`, and `globalInterception: false`.
- Devin, OpenCode and Antigravity gate artifacts are explicit, project-local
  and consent-gated. They evaluate edit operations through `task gate` with
  a fail-closed exit contract.
- Shell, network, MCP, host UI and read-class tools remain outside the
  gate. Documentation must say so instead of implying sandbox coverage.
- `verify run` is not shell mediation. It is a separate supervised executor
  for one explicitly approved literal argv, with `shell:false`, timeout and
  output bounds.

## Consequences

- Edit operations can be denied before mutation when a supported hook is
  installed, without pretending that the whole host is controlled.
- A workflow that expects verification through shell receives an explicit
  coverage warning rather than silent false assurance.
- Operators retain the burden of authorizing shell, network and Git
  operations. This is less convenient than a universal interceptor but
  avoids unenforceable security claims.
- Host-specific behavior can still fail open outside the documented hook
  contract; timeouts, host kills and non-edit tools are residual risks.

## Evidence

- `src/hosts/gate-proposal.mjs` — the module header says the scope is
  deliberately edit-class only and that shell execution is a separate
  threat model.
- `policy/operation-limits.json` — declares `gateCoverage: "edit-class"`
  and `interceptsNativeTools: false`.
- `policy/workflow.json` — declares `execution.shell: "manual"`,
  `network: "ask"`, `gitPush: "ask"` and `globalInterception: false`.
- `docs/en/security.md` — "not a sandbox": shell, network, MCP calls, host
  UI and non-edit tools execute unmediated; installed hook-gates cover
  edit-class tools only.
- `67a7c17` — introduces `task gate`/`host gate`; its message explicitly
  keeps `interceptsNativeTools` false and describes interception as existing
  only after owner merge plus a pilot.
- `c504d87` — adds consent-gated native hook activation for edit-class
  actions.
- `678e0ee` — adds the machine-readable `gateCoverage` declaration and
  doctor/reporting surface.
- `b356eb9` — adds a machine-readable workflow warning when shell execution
  is expected outside edit-class gate coverage.
- `0ac4e27` — preserves the approved executable boundary for Windows npm
  shims without relaxing the batch-file/no-shell prohibition.

The separate-threat-model statement is documented in code; the broader
cost/benefit rationale for not building shell mediation is reconstructed
from the threat model and the repository's repeated no-sandbox contract.
