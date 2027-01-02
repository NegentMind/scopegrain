# OpenCode Console Interop: Declared Workspace Budgets and Policies (experimental)

Status: **experimental (task b1ea69ee), reference plus local declaration
reader only**. This reference documents the minimum consumption path for a
Scopegrain project federated to an OpenCode Console workspace: an external
runner reads a locally *declared* workspace budget snapshot (remaining caps,
applicable policies, workspace/tenant, provenance, dates) and clamps its own
budgets to the client's declared headroom. It does not integrate with Console
over the network, does not store Console credentials, and does not create a
parallel billing or policy plane. No host is activated and no billing is
invented by this document.

Two kinds of statements appear below and are labelled:

- **Observed (executed)** - produced by the test suite of this repository on
  fixtures shipped under `tests/fixtures/console-interop/` with no network and
  no credentials.
- **Declared (Scopegrain contract)** - normative rules this project imposes on
  the reader (`src/core/console-interop.mjs`) and on any runner that consumes
  it. Console-side behavior is **NOT verified** here: no Console API was
  contacted.

## What this is and is not

- **Is**: a read-only resolver over one local declaration file
  (`${paths.state}/console/workspace-budget.json`, default
  `.scopegrain/state/console/workspace-budget.json`) that validates a closed
  field set, rejects credential-bearing keys, echoes declared identity dates
  and provenance, and returns the ceilings a runner must respect; without a
  declaration it degrades to the project's local declared budgets.
- **Is not**: an HTTP client, an OAuth/SSO/SCIM integration, a credential
  store, a remote writer, a token/cost meter or a billing ledger. The Console
  workspace remains the source of truth for what was actually spent.

## Consumed field matrix

Every field below is the complete set consumed by
`validateConsoleDeclaration` / `resolveConsoleBudget`
(`src/core/console-interop.mjs`); no other declaration field is read. The test
`tests/console-interop.test.mjs` pins this table against the code export
`consoleDeclarationFields()` in both languages.

| Field | Type | Required | Consumption and rule |
|---|---|---|---|
| `schemaVersion` | integer | yes | Must be `1`; any other value fails closed (`POLICY_MALFORMED`). |
| `workspace.workspaceId` | string | yes | Non-empty label (max 128 chars); echoed as declared workspace identity, never treated as authenticated identity. |
| `workspace.tenant` | string | yes | Non-empty label (max 128 chars); echoed as declared tenant, never treated as authenticated identity. |
| `capturedAt` | ISO-8601 UTC string | yes | Canonical timestamp when the client values were captured; start of the freshness window. |
| `expiresAt` | ISO-8601 UTC string | yes | Canonical timestamp, strictly later than `capturedAt`; end of the freshness window. Outside the window the declaration is stale and dispatch is blocked. |
| `provenance.source` | enum | yes | One of `console-api`, `console-export`, `operator-declared`; labels how the values were obtained. |
| `provenance.ref` | opaque ref string | yes | `scheme://path` without userinfo, query or fragment (max 512 chars); the reference to the Console object, never a credential. |
| `provenance.recordedBy` | string | yes | Non-empty label (max 128 chars) naming who recorded the declaration; a claim, not authentication. |
| `provenance.recordedAt` | ISO-8601 UTC string | yes | Canonical timestamp when the declaration was recorded. |
| `remaining.maxIterations` | non-negative integer | no | Client-declared remaining headroom for this measure, treated as an absolute ceiling in the caller's usage basis; clamps the local ceiling to `min(localLimit, remaining)`. |
| `remaining.maxRecordedOperations` | non-negative integer | no | Same clamping rule for recorded operations; `0` exhausts the measure. |
| `remaining.maxSubAgentDispatches` | non-negative integer | no | Same clamping rule for member/subagent dispatches. |
| `remaining.maxConsecutiveFails` | non-negative integer | no | Same clamping rule for consecutive failures. |
| `remaining.maxDurationMinutes` | non-negative integer | no | Same clamping rule for elapsed duration. |
| `policies[].id` | string | yes | Policy identifier (lowercase `[a-z0-9._-]`, max 64 chars). Consumed as declared metadata only; Scopegrain does not evaluate Console policies. |
| `policies[].applies` | boolean | yes | Declared applicability flag echoed to the runner; never interpreted as an enforcement decision. |
| `policies[].ref` | opaque ref string | no | Optional `scheme://path` reference to the policy object, same rule as `provenance.ref`. |

The five `remaining.*` measures are exactly the operational measures in
`BUDGET_LIMIT_KEYS` (`maxIterations`, `maxRecordedOperations`,
`maxSubAgentDispatches`, `maxConsecutiveFails`, `maxDurationMinutes`); an
unknown measure name is rejected. `policies` holds at most 64 entries. Unknown
top-level keys are rejected, so the declaration cannot grow an unvalidated
surface.

## Resolution rules (Declared)

`resolveConsoleBudget({ ctx, task, plan, usage, now })` returns one of three
modes, all read-only:

1. **`local-declared`** (`status: 'not-federated'`, `degraded: true`) - no
   declaration file exists. The result carries the local declared ceilings from
   `effectiveBudgetLimits` (task/plan budgets and policy `budgetDefaults`,
   most-restrictive minimum, self-elevation still refused), `workspace`,
   `provenance`, `remaining` and `policies` are `null`, and `allowed` follows
   the local exhaustion check.
2. **`workspace-declared` / `fresh`** - the declaration exists, validates, and
   `now` lies inside `[capturedAt, expiresAt]`. For each declared `remaining`
   measure the effective ceiling becomes `min(localLimit, remaining)`: the
   declared value is treated as an absolute ceiling in the same usage basis
   the caller supplies as `usage` (the runner passes its recorded usage;
   including work that predates the capture is conservative and only stops
   earlier). It never widens a local cap. A measure with `remaining: 0` is
   exhausted. `workspace`, `provenance`, `capturedAt`, `expiresAt`,
   `remaining` and `policies` are echoed as declared values.
3. **`workspace-declared` / `stale`** - the declaration exists and validates
   but `now` is outside the freshness window (including a capture timestamp in
   the future). The result sets `allowed: false` and keeps the local `limits`
   only for reporting: the runner stops dispatching instead of silently
   falling back to local ceilings that could exceed the client cap.

`allowed` is `true` only when the mode is `local-declared` or fresh and
`exhausted` is empty. The result never writes files, never journals a
consumption and never decrements the client's remaining values: Console (or
the client workspace) owns the actual accounting, and the runner only stops
earlier when the declared headroom or the local budget runs out.

## No credentials in records (Declared)

- The declaration is limited to references and declared values with
  provenance. Any object key matching `secret`, `token`, `password`, `passwd`,
  `api-key`/`apiKey`, `authorization`, `cookie`, `credential`, `bearer` or
  `private-key` at any depth is rejected with `POLICY_MALFORMED` before the
  field set is interpreted, and the offending value is never included in the
  error message.
- Reference strings (`provenance.ref`, `policies[].ref`) must be opaque
  `scheme://path` references: userinfo, query strings, fragments and whitespace
  are refused so a URL-shaped reference cannot smuggle a token or secret.
- Records under `.scopegrain/` (journal, worklog, task records, evidence)
  hold only scalar declared values and references from this matrix. No API
  key, cookie, Authorization header or signed URL is ever persisted.

## Degradation without federation (Declared)

Without a declaration - the project is not federated to a Console workspace,
or no snapshot has been written - the runner degrades to the local declared
budgets with the historical semantics: project `operation-limits.json`
`budgetDefaults`, project `policy/personal.json` overrides, task `budget` and
plan `budget` resolved to the most restrictive value, and the journaled
ledger usage. Nothing in this feature changes the local budget path, the
ledger format or the `BUDGET_*` error codes. The degradation is reported
explicitly (`mode: 'local-declared'`, `degraded: true`,
`degradedReason: 'not-federated'`) so evidence can tell the two situations
apart.

## Trust limits (Declared)

- **Declared, not authenticated.** Workspace, tenant, provenance, policies and
  remaining values are claims recorded locally. Scopegrain does not verify them
  against Console, does not authenticate the recorder and does not prove the
  caller is allowed to write the declaration. Write access to the declaration
  file is a local permissions boundary, not an identity boundary.
- **Policy metadata is not enforcement.** `policies[]` is surfaced so a runner
  and evidence can display which client policies were declared as applicable.
  Scopegrain does not evaluate them, and reading them never replaces its own
  workflow gates, review requirements or approval rules; those remain additive.
- **Not a billing plane.** Remaining values are integer headroom hints in the
  same five operational measures the harness can honestly count. Token/cost
  metering, provider pricing, invoicing and spend reconciliation stay outside
  this contract.
- **No freshness beyond the declared window.** Freshness is exactly
  `capturedAt <= now <= expiresAt`; there is no network revalidation and no
  background refresh in this change.

## What is NOT implemented

- No HTTP/GraphQL client to the Console API, no credential or token handling,
  no OAuth/SSO/SCIM flow, no automatic declaration fetch or refresh.
- No remote writes of any kind: no budget decrement, no policy update, no
  usage report pushed to Console.
- No parallel billing ledger, token accounting or cost projection.
- No new CLI verb, MCP tool, API route or host hook; no enforcement inside a
  running host. The module is a bounded library surface for an external runner
  and for evidence assembly.
- No evaluation engine for Console policies and no automatic conflict
  resolution between Console policies and Scopegrain gates.

## Evidence and reopening

- Tests (`tests/console-interop.test.mjs`) execute the reader over the
  fixtures in `tests/fixtures/console-interop/` (fresh, zero-remaining, stale,
  credential-bearing, unknown-key, invalid-reference): no network, no
  credentials, deterministic timestamps passed as `now`.
- Reopen real Console integration only with an owner-authorized task that
  names the exact API surface, credential storage boundary and write scope.
  Until then the declaration file is written by the operator or client tooling
  outside Scopegrain and this module only reads it.
