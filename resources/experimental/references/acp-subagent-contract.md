# ACP Subagent Contract (experimental)

Status: **experimental, contract-only**. This reference documents an
observed delegation pattern — expose an external Agent Client Protocol
(ACP) agent to an OpenCode orchestrator as a subagent whose only tool is
`acp_run` — before any Scopegrain implementation exists. It authorizes no
code, no host activation, no subprocess launch and no model routing. A
future adoption is allowed only through the bounded pilot in
§Adoption criterion.

Two kinds of statements appear below and are labelled as such:

- **Observed** — verified against the sources in §Sources (Slim's
  `docs/acp-agents.md` in a local clone, and OpenCode's official ACP
  documentation). Each structural claim carries an inline citation.
- **Declared (Scopegrain contract)** — normative rules this project would
  impose on any future pilot. These are proposals to be tested by the
  pilot, not facts about either external implementation.

## Model exterior vs selector interior

Two independent model choices exist and must never be conflated
(Observed, Slim `docs/acp-agents.md:78-86`):

| Choice | Field | Lives in | Meaning |
|---|---|---|---|
| Outer model | `wrapperModel` (or native `subagent.model`) | OpenCode agent config | The OpenCode model that runs the wrapper subagent and calls `acp_run`. Fixed per wrapper agent; unset, it follows the preset's primary model, then the session model (Slim:70). |
| Inner selector | `acp_run.model` | One tool call | The exact selector string advertised by the external ACP server for **this invocation only**. It is not an OpenCode `provider/model`; no host session model is read or translated (Slim:84-86). |

Consequences (Observed, Slim:88-99):

- A later call may supply a different advertised selector without changing
  the outer wrapper model.
- Omitting `model` uses the external agent's own default: there is no
  remembered selection, no process-global model state and no environment
  mutation.
- Each invocation starts its own ACP subprocess/session, including
  parallel calls (Slim:97-99). The selector is therefore per-invocation
  state, never ambient configuration.
- Selector availability depends on the specific server/version: do not
  guess aliases for other models (Slim:94-96).

Declared (Scopegrain contract): catalogs and routing data keep using
Scopegrain's abstract tiers only. An inner ACP selector is runtime data
of a pilot adapter, never a catalog entry, never a provider/model ID in
the manifest, and never written back as global state.

## Minimum wrapper surface

Observed (Slim:11-14, 23-24, 176-184):

- Each enabled `acpAgents` entry creates one lightweight wrapper
  subagent. Disabling `acp_run` in `disabled_tools` removes the tool and
  its wrapper agents; disabling one wrapper via `disabled_agents` leaves
  the other ACP agents intact.
- The wrapper can only call `acp_run`. It is sandboxed from normal local
  tools such as `bash`, `edit`, `task`, `webfetch`, `grep` and `glob`.
- `acp_run` can only be called by the matching wrapper agent.
- The plugin asks before launching the configured subprocess, and secrets
  are kept in environment variables with only the minimum passed via
  `env` (Slim:65, 178-184).

Declared (Scopegrain contract): the wrapper surface is exactly
{`acp_run`}. No direct `bash`/`edit`/`task`/`grep`/`glob`/`webfetch` in
the wrapper process, and no fallback that silently gives the wrapper a
local tool when ACP is unavailable. Work that needs those tools runs as a
native subagent, not through ACP (§When not to use ACP).

Caveat (Observed, Slim:181-182): the external ACP agent may still run its
own tools depending on its own implementation and permission flow. The
wrapper sandbox restricts the *wrapper*, not the external process.

## stdio flow per invocation

Observed bridge sequence (Slim:14-21, 131-145):

1. Check the calling agent and request launch permission.
2. Start the configured ACP subprocess over stdio and send `initialize`.
   The bridge may attempt the first advertised `authMethods` entry if the
   agent reports an auth-required error before `session/new`
   (Slim:153-157); some agents still need manual setup first, e.g. the
   server's own login command (Slim:159-166).
3. Create a session with `session/new`. If `acp_run.model` was supplied,
   validate the advertised selector and confirm it with
   `session/set_config_option`.
4. Send the task with `session/prompt` only after successful selection.
5. Collect `session/update` `agent_message_chunk` text and return the
   final message as the tool result. Progress streams to the host as
   live tool metadata while the external agent works (Slim:168-174).

Exact-validation rules (Observed, Slim:133-140):

- The `session/new` response must advertise exactly one model-select
  config option (by ID or category `model`) containing the requested
  exact value in its flat or grouped options.
- Before prompting, `session/set_config_option` must return that same
  option ID with exactly the requested `currentValue`.
- Missing or ambiguous options, unsupported values, setter errors or
  mismatched confirmations stop the run **without sending a prompt**.
  Older protocols are not emulated with `session/set_model`, and there
  is no silent default fallback.
- Omission does not require model config options and sends no setter.

Timeout/cleanup (Observed, Slim:142-145): the timeout budget starts after
launch permission and covers ACP startup, selection and prompting; abort
before spawn prevents launch, and a timeout/abort during selection
prevents even a late acknowledgement from triggering a prompt. All paths
await subprocess cleanup.

Transport corroboration from OpenCode-as-ACP-server documentation
(Observed, OpenCode ACP docs, §Transport,
https://opencode.ai/docs/cli/acp/): the client starts the agent as a
child process and the two exchange newline-delimited JSON-RPC messages
over stdin/stdout, using ACP protocol version 1. That page also documents
config options on `session/new` responses — `model` (enabled models as
`provider/model`, an optional `/variant` suffix setting effort), `effort`
and `mode` — set via `session/set_config_option` (§Config options). Note
the different deployment shape: OpenCode's own server runs one process
serving many sessions behind a private, port-less server, whereas the
Slim bridge starts one subprocess per invocation (Slim:97-99). Do not
transfer one shape's lifecycle assumptions to the other.

Metadata honesty (Observed, Slim:147-151): on success the bridge makes a
best-effort metadata call with `requestedModel` and `acpModel`, both
holding the exact requested/confirmed ACP selector. These fields observe
protocol acknowledgement, not proof of the provider's final routing; UI
visibility is host-dependent and backend output is unchanged even if the
metadata callback throws.

## `permissionMode` ≠ `permission`

Observed distinction (Slim:71-76): these are separate concepts.

- **`permission`** (normal custom, built-in and preset OpenCode agents):
  SDK-enforced, expressive per-tool rules with pattern support, accepting
  `ask`/`allow`/`deny`.
- **`permissionMode`** (ACP agents only): how the plugin answers the
  external ACP subprocess's permission requests, with simpler
  `ask`/`allow`/`reject` options. Default `ask` (Slim:71).

From the server side, OpenCode's ACP documentation shows permission
requests offering `allow_once` / `allow_always` / `reject`, and questions
sent as `elicitation/create` forms only when the client advertises
`elicitation.form`; if a question cannot be shown, it is cancelled and
the model continues without an answer (OpenCode ACP docs, §Permissions
and §Questions). In the Slim bridge, the corresponding host-side answers
come from `permissionMode` and from the launch-permission check before
spawn (Slim:16, 71).

Declared precedence (Scopegrain contract, for any future pilot):

1. `permission` is the outer, OpenCode-side gate: whether the delegating
   agent may invoke the wrapper and whether the wrapper may call
   `acp_run` at all. A `deny`/`ask`-refused there stops the invocation
   before any subprocess exists.
2. `permissionMode` is the inner, bridge-side policy: how each
   permission request that the external process manages to send is
   answered after launch. It grants nothing locally.
3. Neither layer widens the other. `permissionMode: allow` does not give
   the wrapper local tools, does not bypass the launch-permission check
   and does not override a `permission` deny. Conversely, a permissive
   outer `permission` does not force the bridge to auto-allow external
   requests: `ask`/`reject` still apply per request.
4. On conflict, each layer's deny is final within that layer (most
   restrictive wins, layer by layer, never cross-layer override).

## Honest risk: the inner selector is LLM-mediated

Observed (Slim:101-129): the generated orchestrator guidance passes an
explicit inner choice inside the **delegation prompt text**, e.g. a line
`Inner ACP selector: <value>` followed by the task. The wrapper's prompt
carries only its role and the outer/inner distinction; the `acp_run`
tool description owns call syntax. Slim states this plainly: the
extraction is **LLM-mediated — there is no native `subagent` argument or
deterministic parser for delegation text**. Native `subagent.model`
still selects only the outer wrapper and must not be used to choose the
inner ACP model (Slim:112-117).

Rules the wrapper prompt must carry (Observed, Slim:119-123): never infer
a selector from its own model, a previous call, or incidental model names
in task content; pass through only an explicitly requested inner
selector; omit the argument only when no inner selector was requested.

Failure surface (Observed, Slim:125-129): custom `prompt` /
`orchestratorPrompt` overrides replace the generated instructions and
bypass the default extraction/routing guidance. The tool cannot infer
that an override omitted a requested selection.

So the honest statement is: **in the observed pattern there is no
deterministic channel from delegator intent to `acp_run.model`** — a
language model reads prose and decides. That is the central risk of this
contract, and any pilot must measure it rather than assume it away.

Possible mitigations and their costs (Declared proposals, not observed
features):

| Mitigation | What it buys | Cost / residual risk |
|---|---|---|
| Fixed delegation block format (`Inner ACP selector: …` line) | Cheap convention; auditable in transcripts | Still LLM-mediated; paraphrase, translation or a custom override prompt can drop or duplicate the line. |
| Exact advertised-selector validation (already in the bridge, Slim:133-140) | Unsupported/guessed selectors fail closed before any prompt | Requires enumerating each server's advertised options; selectors drift per server/version. |
| Fail-closed on ambiguity: multiple model-like names, marker missing but model vocabulary present → refuse or omit-and-report | Converts silent wrong-model runs into visible refusals | False refusals; needs a declared "model vocabulary" per server. |
| Omit-by-default, never infer (Slim:97-99, 119-121) | Absence of a request is a defined state, not a guess | Default model may not match intent; the delegator must say so explicitly every time. |
| Record `requestedModel`/`acpModel` metadata as evidence (Slim:147-151) | Post-hoc audit of what was confirmed at protocol level | Best-effort and host-dependent; observes acknowledgement, not final provider routing. |
| Typed native channel (future host/plugin API carrying the selector as a real argument) | Removes extraction from prose entirely | Not available in the observed pattern; couples the pilot to a specific host API version — that coupling is exactly what the provisional-adapter pilot must price. |

## When not to use ACP

Prefer a native OpenCode subagent when any of these holds (Declared,
derived from the observed constraints above):

- The needed model is available natively in OpenCode: `subagent.model`
  already selects it deterministically, with no subprocess, no second
  permission system and no LLM-mediated extraction.
- Model choice must be reproducible or auditable to the character: ACP
  selection in the observed pattern depends on delegation prose.
- The task needs direct local tools (`bash`, `edit`, `grep`, …) under
  the delegating agent's own `permission` rules: the ACP wrapper is
  deliberately stripped of them (Slim:14, 23-24).
- The external server does not advertise an exact model-select option,
  requires manual auth that has not been done, or cannot be launched
  with the minimum environment (Slim:133-140, 153-166, 183-184).
- Latency, process lifecycle or cleanup guarantees matter more than
  reaching that specific external agent: every invocation pays a
  subprocess start, selection round-trip and teardown (Slim:142-145).

Use ACP only when the goal is precisely to reach an *external*
ACP-compatible agent (e.g. another vendor's coding agent) that is not
available as a native OpenCode model (Observed motivation,
Slim:3-7), and the pilot gates in §Adoption criterion are met.

## Host requirements

Observed requirements a host/bridge must satisfy (Slim options table
Slim:61-72 and flow above; OpenCode ACP docs §Sessions, §Transport):

- **One subprocess per invocation** in the bridge pattern, including
  parallel calls; `command` holds the executable and flags go in `args`;
  `env` carries only the minimum secrets needed (Slim:63-65, 97-99,
  183-184). (OpenCode's own ACP server is the contrasting shape: one
  process, many sessions, private server, no network port for ACP.)
- **Working directory of the session**: `cwd` defaults to the current
  project directory and can be overridden, with ACP paths absolute
  (Slim:66). OpenCode as ACP server likewise requires an absolute `cwd`
  on session creation and uses that directory's configuration — models,
  agents, commands, skills, instructions, plugins, MCP servers — for the
  session (§Sessions). A pilot must declare which directory each session
  runs in; never inherit an ambient one silently.
- **Permissions and questions go to the ACP client/host**: permission
  requests are answered per `permissionMode` by the bridge (Slim:71-76),
  or, server-side, offered to the client with once/always/reject options;
  questions reach the client only via advertised capabilities such as
  `elicitation.form`, otherwise they are cancelled (§Permissions,
  §Questions). The host must therefore be able to surface or
  auto-answer these requests under declared policy — a headless host
  with no answer path must default to `ask`→surfacing or `reject`, never
  to silent allow (Declared).
- **Authentication first**: the external agent may advertise
  `authMethods` and require auth before `session/new`; manual login may
  be necessary (Slim:153-166). OpenCode's own server uses the provider
  credentials already signed in via `opencode auth login`
  (§Authentication). Declare auth state per server before any pilot run.
- **Timeout and cleanup**: a declared `timeoutMs` (default `0` = no
  timeout in Slim, Slim:72) bounds startup + selection + prompting, and
  every path awaits subprocess cleanup (Slim:142-145). A pilot must set
  a finite timeout; `0` is a config convenience, not a contract default
  (Declared).

## Adoption criterion

Declared (Scopegrain contract). ACP-as-subagent is **not adopted** by
this reference. It may be reconsidered only after a bounded pilot in the
OpenCode adapter, explicitly marked provisional, and only when all of
the following hold:

1. **Sequence respected.** The pilot sits after the external-runner
   contract v2 (task 356, `external-runner-contract.md:19-24`: executor
   spike → this contract → independent verifier → worktree CLI, before
   any foreground runner). ACP execution reports must map onto that
   contract's report states; ACP does not become a second runner.
2. **Deterministic verification.** Pilot outcomes are judged by the
   independent verifier with deterministic policy (task 369), on typed
   checks over bounded evidence — selector exactness, fail-closed cases,
   permission answers, timeout/cleanup, output fidelity — never by an
   LLM judge alone and never by the wrapper's own success claim.
3. **Product frontier respected.** The Electron/desktop product frontier
   (task 407) keeps the shell a disposable client over existing assets
   with **no agent runtime of its own, no new relay and no core
   changes**: ACP belongs to the host/adapter layer as a client of
   external processes, never to the desktop shell and never to the
   core. A pilot that needs core or product-shell changes is out of
   scope by definition.
4. **Pilot exits with evidence or not at all.** One external ACP server,
   declared `cwd`, auth state, `permissionMode` and finite timeout;
   measured selector-extraction error rate under the delegation-block
   convention; measured fail-closed behaviour for missing/ambiguous/
   unsupported selectors (Slim:133-140). If extraction cannot be made
   reliable enough for the chosen risk class, the pilot is archived and
   native subagents remain the mechanism (see also task 431, which
   crosses this reference when evaluating external hosts).

Until that pilot exists and passes, the correct Scopegrain posture is:
documented pattern, no implementation, no manifest promotion beyond
registering this experimental reference itself.

## Sources

- Slim (oh-my-opencode-slim), `docs/acp-agents.md`, local clone
  `~/repos/oh-my-opencode-slim/docs/acp-agents.md` (examined
  2026-12-11): wrapper/`acp_run` model and sandbox (lines 11-24);
  options incl. `wrapperModel`, `permissionMode`, `cwd`, `timeoutMs`
  (61-72); `permission` vs `permissionMode` (74-76); outer/inner model
  independence, per-invocation selector, no global state (78-99);
  LLM-mediated delegation extraction and its limits (101-129);
  exact-selector validation and fail-closed behaviour (131-145);
  metadata honesty (147-151); authentication (153-166); progress
  visibility (168-174); safety notes (176-184).
- OpenCode official documentation, “ACP” (`https://opencode.ai/docs/cli/acp/`,
  fetched 2026-12-11): `opencode acp` command and client config;
  §Authentication (`opencode auth login`, `opencode-login` method);
  §Transport (child process, newline-delimited JSON-RPC over
  stdin/stdout, ACP protocol version 1, private port-less server);
  §Sessions (absolute `cwd`, per-directory configuration, one prompt at
  a time per session); §Config options (`model`/`effort`/`mode` via
  `session/set_config_option`); §Permissions (once/always/reject);
  §Questions (`elicitation.create` forms only when advertised).
- Scopegrain internal: task 365 contract (this reference);
  `references/external-runner-contract`
  (task 356 sequence, lines 19-24); task 369 (independent verifier with
  deterministic policy); task 407 (Electron product frontier: disposable
  shell client, no own agent runtime, no core changes); task 431
  (external-host evaluation crossing this reference).
