# OpenCode Backend Executor — Spike Evidence (experimental)

Status: **experimental spike (task 367), evidence only**. This reference
records the *observed* behavior of the executor-backend substrate for the
route-2 external runner (task 368) and the capability probes (task 413).
It authorizes no runner code, no service start and no host activation.
Statements are labelled:

- **Observed (executed)** — produced by a real command in this spike,
  with the literal output recorded below.
- **Observed (prior session, not re-executed)** — read from
  `.scopegrain/research/ecosistema-orquestacion-2026-12-11.md`; this spike
  did not re-run it.
- **NOT verified** — explicitly not executed here; the reason is stated.
- **Declared (Scopegrain contract)** — a proposal for tasks 368/413, not
  a fact about OpenCode.

## What this spike is and is not

- **Is**: a disposable, repeatable process-lifecycle experiment
  (the spike test `tests/runner-backend-spike.test.mjs` was retired with
  the in-repo runner, task 760; its 6 tests are recorded below) plus
  read-only CLI probes (`--version` / `--help`), executed 2026-12-11 on
  win32.
- **Is not**: runner code (contract: "sin codigo de runner en este lote"),
  an HTTP session driver, or a pinned `@opencode/client` integration.
  No OpenCode service was started or contacted, and no package was
  installed; see §Not verified.

## Environment (Observed, executed 2026-12-11)

| Probe | Literal result |
|---|---|
| `node --version` | `v26.8.1` |
| `npm --version` | `11.6.0` |
| `opencode --version` | `opencode v2.3.2` |
| Global `@opencode/cli` (`%APPDATA%\npm\node_modules\@opencode\cli\package.json`) | `version=2.3.2`, no `dependencies` entries (native binary) |
| `npm ls @opencode/client` (project) | empty — client **not installed** locally |
| Local `node_modules/@opencode` | directory exists, contains no packages |
| Global `@opencode` | only `cli` — no global client package either |

Consequence: the compatible `@opencode/client` version for CLI 2.3.2
**could not be pinned from installed artifacts** — none is present. The
contract's claim that npm serves 2.5.1 was **not re-verified** (no network
access was authorized for this spike). Pinning remains open (§Version
skew predicate).

## CLI surface (Observed, executed via `--help`, read-only)

`opencode --help` (v2.3.2) lists, among others: `run`, `serve` ("Start
the v2 API and web server"), `session`, `api` ("Make a request to the
running server"), `service`, `acp`, `models`, `upgrade`.

- `opencode run --help`: `--session <id>` (create if it does not exist),
  `--worktree [=name]` (new session in a new git worktree),
  `--format default|json`, `--archived` ("useful for scripted or CI
  runs"), `--fork`, `--auto` ("Auto-approve permissions that are not
  explicitly denied" — must never be the runner default, per
  `docs/product-contract.md` runner frontier), `--model`, `--agent`.
  Global flags on every subcommand: `--standalone` ("Run with a private
  server instead of the background service"), `--server <URL>`.
- `opencode serve --help`: `--hostname`, `--port`, `--cors` (repeatable),
  `--service`, `--stdio`. Executing `serve` starts a service and was
  **not** done here.
- `opencode session --help`: subcommands `list`, `delete`, `export`,
  `import`.
- `opencode api --help`: an OpenAPI operation ID **or** `method path`
  against the running server; `--data`, `--header`, `--param`.

These are help texts, not behavior: which of them block, stream, or
return which shapes is **not verified** by this spike.

## Process lifecycle (Observed, executed — the spike test)

Spike test (retired with the in-repo runner, task 760) — **6/6 pass,
twice** (1.6 s and 2.2 s wall). The test spawned real `node -e` children;
no mocks. Literal observations on win32:

| Case | Observed `{code, signal, elapsedMs}` | Meaning |
|---|---|---|
| Normal exit | `code 0`, `signal null`, stdout verbatim | `close` resolves after stdio flush |
| Exit 7 + stderr | `code 7`, `signal null`, stderr verbatim | Non-zero codes propagate unchanged |
| Missing binary | `error` event `ENOENT` in ~7 ms | Spawn failure is an event, not a hang |
| Timeout kill (400 ms timer, sleeper) | two runs: `{code:1, signal:null, elapsedMs:743}` and `{1, null, 736}`; partial stdout (`partial-ready\n`) already flushed | win32 kill surfaces as exit 1, never a signal |
| Interrupt from another process (`taskkill /F` by pid file) | `{1, null, 348}` and `{1, null, 443}` | Cross-process interrupt resolves the wait |
| Tree kill (`taskkill /PID <parent> /T /F`, parent+grandchild) | `{1, null, 484}` and `{1, null, 498}`; **both** pids dead within the 3 s poll | `/T` really walks the tree on win32 |

Derived semantics (Observed, win32 / Node 26):

1. `child.kill()` / `taskkill /F` produce **no SIGTERM semantics**:
   `signal` is always `null`, `code` is `1`. Runner logic must not wait
   for a signal name on win32.
2. `taskkill /T /F <pid>` is sufficient and necessary for tree cleanup:
   killing only the parent would orphan the grandchild (asserted alive
   before, dead after, in the test).
3. Death is not instantaneous: the test polls `process.kill(pid, 0)`
   every 50 ms with a 3 s budget. A runner must poll, not assume.
4. stdout written before the kill **is** captured (`close` after
   `exit`); a runner that listens only to `exit` would lose it.
5. Spawn failure (`ENOENT`) neither hangs nor resolves `close` with a
   code — the `error` event is the only channel.

## Minimum sequence for the runner substrate (Declared)

For the `opencode run --standalone` per-job path (product-contract
runner frontier), the proven substrate is:

```
probe: opencode --version == pinned expectation       (abort otherwise)
spawn: opencode run --standalone --format json ...    (never --auto by default)
wait:  collect stdout/stderr; resolve on 'close'
       ┬ normal: code 0/7 propagate verbatim
       ├ timeout/stall: taskkill /PID <pid> /T /F, then poll pid death ≤3s
       └ spawn error: surface ENOENT immediately, never hang
```

For the shared-HTTP path, the sequence **prepared but NOT executed**
here (task 413 must run it once a service + client are authorized):
version probe (`GET /api/info` and/or CLI `--version` predicate) →
capability probe (`/openapi.json` inventory) → session create in
location/worktree → prompt with queue delivery → wait (experimental
wait or events) → cross-process interrupt → `permission.asked` reply
(`once`/`reject`) → cost/token probe → budget interrupt.

## Capability matrix (input to task 413)

| Capability | Status |
|---|---|
| CLI present and versioned (2.3.2) | **Observed (executed)** — `opencode --version` |
| `run --standalone` / `--server` / `--worktree` / `--format json` / `--archived` flags exist | **Observed (executed)** — `run --help` output |
| `session list/delete/export/import`, `api <operation\|method path>` | **Observed (executed)** — help output only |
| Shared service reachable at `127.0.0.1:28894`, `/api/info` → v2.3.2 | **Observed (prior session, not re-executed)** — `.scopegrain/research/ecosistema-orquestacion-2026-12-11.md:20-22`; this spike started/contacted no service |
| HTTP session create / prompt queue / experimental wait / events | **NOT verified** — no service started, no client installed (permissions) |
| Interrupt from another process over HTTP | **NOT verified** over HTTP; process-level equivalent **verified** (`taskkill /F`, table above) |
| `permission.asked` reply (`once`/`reject`) | **NOT verified** |
| Cost/token probe and budget interrupt | **NOT verified** |
| `@opencode/client` pin compatible with 2.3.2 | **NOT verified** — package absent locally and globally; npm latest unverified offline |

## Version skew predicate (Declared — for 413/368)

Before dispatching any job the runner must abort startup unless both
hold: (a) `opencode --version` equals the pinned CLI version, and
(b) the client/server version pair agrees (server-reported version ==
client package version). A mismatch is a hard stop recorded as
evidence, never a silent proceed — this is the 413 acceptance rule
("abortar el arranque del runner si una capacidad critica falta")
applied to versions. The concrete pin (client x.y.z for CLI 2.3.2) is
**still unknown** and must be produced by 413 with network/install
authorization; this spike only proves the predicate's inputs are
observable (`--version` in ~tens of ms, no service needed).

## Backend routing by task (Declared — task 410)

The choice of where a task runs travels in the task/plan record, not in
global config, and an external runner honors it without silent downgrade
(the in-repo routing module was retired with the runner, task 760; the
external runner contract keeps the declaration discipline):

- Declaration forms (exactly one per record): `backend` (+ optional
  top-level `endpoint`), or nested `routing: { backend, endpoint? }`.
  Declaring both forms is an ambiguous-record configuration error.
- Precedence: task record → project record → `local` default.
- `remote` is an alias of `ssh`; the routing vocabulary is exactly
  `local`/`ssh`/`cloud` (`docker` is a sandbox substrate, not a backend).
- `ssh` requires a declared `endpoint` (target host); `local` rejects
  one. Unknown backends, malformed endpoints and unknown rule keys —
  `fallback` included, since relocation is never a rule — are
  `BACKEND_ROUTING_INVALID_RULE` configuration errors with no effects.

| Declaration | Resolves to | On this machine today |
|---|---|---|
| *(none declared)* | `local` → local provider | **Real**: OS-process provider (372); jobs execute |
| Project declares, task does not | the project's backend | Same availability rules as below |
| `{backend:'local'}` | `local` provider | **Real** |
| `{backend:'ssh'\|'remote', endpoint}` | `ssh` → remote provider | Declared stub: `create` rejects `SANDBOX_PROVIDER_NOT_IMPLEMENTED`; routing surfaces it as `BACKEND_ROUTING_PROVIDER_NOT_IMPLEMENTED`. Task blocked; **never relocated to local**; nothing executes |
| `{backend:'cloud', endpoint?}` | `cloud` → provider `cloud` | No provider wired → `BACKEND_ROUTING_BACKEND_UNAVAILABLE`; task blocked, nothing executes |
| Malformed / unknown / ambiguous | — | `BACKEND_ROUTING_INVALID_RULE`; no provider is touched |

Notes and limits (no makeup): availability is data-driven — registering
a real `cloud` (or ssh) provider makes the same declaration route to it
(proven with registered fakes in the tests); provider failures other
than not-implemented propagate unwrapped. Routing selects among 372
sandbox providers only: `ssh` here is the remote-provider slot, **not**
an ssh transport and not the OpenCode HTTP core, which remains
unauthorized and unverified (§Open gaps, task 367 STALL).

## Reproduction

```
opencode --version                                       # opencode v2.3.2
opencode run --help                                      # flag surface above
npm ls @opencode/client                                  # (empty) in this project
```

Suite hygiene note (Observed, executed): the untouched baselines
`tests/owned-specifications.test.mjs` (16/17 pass) and
`tests/security-spawn.test.mjs` (10/11 pass, failing test at line 192)
are already red at clean HEAD `e0979f7` in an isolated worktree,
identical with and without this spike. They are pre-existing and out
of this task's scope; nothing here modifies them.

## Open gaps (explicit, no makeup)

1. HTTP semantics (session/wait/interrupt/permission/cost) — the core
   of contract 367 — remain unexecuted pending service+client
   authorization; the process-level substrate beneath them is verified.
2. Client pin for 2.3.2 unknown (§Version skew predicate).
3. `--standalone` real end-to-end job (real model turn in a worktree)
   unexecuted; only the spawn/wait/kill substrate around a `node`
   child was proven. Task 368's acceptance (cheap real session) still
   owes that run.
4. Non-win32 behavior unobserved (tree-kill test self-skips off win32).
