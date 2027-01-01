---
title: Native host projections and limits
kind: guide
---
<!-- translated-from: docs/native-hosts.md @ 2026-12-31 -->
# Native Host Projections

> English translation. The canonical Spanish document is
> [`../native-hosts.md`](../native-hosts.md); the Spanish text prevails if they diverge.

Scopegrain shares canonical procedures and project snapshots across
seventeen known hosts (the `KNOWN_HOSTS` registry), including the admitted
provisional host (Hermes) and the uncertified `generic` fallback adapter
(scaffold for stdio MCP hosts without a dedicated adapter). Native
files are thin bridges, not independently maintained implementations.
The `scopegrain-` namespace avoids replacing built-ins.

## Support scope (2026-12-29 decision; ADR 0013)

The product support matrix is **1 + optional**: `opencode` is the only
`supported` host; `generic` is an optional minimal adapter (`experimental`,
local scaffold with no validated binary); the other 15 known hosts are
**experimental legacy** with no support or maintenance promise. Their
projections are kept for compatibility and `HOST_SUPPORT_TIERS` classifies them
as `experimental` (as do `doctor` and the activation plan). The historical
self-run pilots of Devin Local/CLI (2026-11-17) and Antigravity App/CLI
(2026-11-19) remain as evidence for their legacy projections, not as a
support tier. The operator guide for the supported host is the
[OpenCode guide](opencode-quickstart.md). Nothing about legacy hosts is
promised as supported. OpenCode V2 has a self-run pilot 2026-11-23
(`opencode v2.3.2`) and a 2026-12-29 revalidation against `opencode v2.6.7`
in a real project (VantaDB). See
[ADR 0013](../adr/0013-opencode-only-host-scope.md).

The pre-1.0 freeze and deprecation policy
([ADR 0014](../adr/0014-deprecation-policy-and-feature-freeze.md),
[deprecation policy](deprecation-policy.md)) apply per tier: OpenCode V2 is
the supported stable surface with a window; `generic` and the 15 legacy
hosts are experimental with no promised deprecation window.

| Host | Product tier | Promise |
| --- | --- | --- |
| OpenCode V2 (`opencode`) | `supported` | only supported host (primary; Windows evidence) |
| `generic` MCP scaffold | `experimental` | optional minimal adapter, uncertified |
| Devin Local/CLI, Antigravity App/CLI and IDE | `experimental` (legacy) | no support or maintenance; historical self-run pilot |
| Claude Code, Codex, GitHub Copilot, Cursor, Hermes Agent, Cline, Roo Code, Kilo Code, Gemini CLI, Windsurf, Zed, CodeBuddy, JoyCode | `experimental` (legacy) | projections/proposals; no support or maintenance |

**Platform scope:** all OpenCode pilot evidence is from Windows (self-run,
one machine and one project); no Linux or macOS evidence is recorded. The
`supported` tier claim is bounded to Windows until an off-Windows pilot is
recorded; no parity or support is claimed for Linux/macOS, and hook/permission
behavior on those platforms remains pending live evidence.

## Status

Documented formats and local fixture tests are not native validation.
Structural parse checks on applied fixtures verify only that generated
files are syntactically well-formed, never that a real host binary accepts,
discovers or enforces them. Three native pilots were validated in real
sessions (self-run): a fresh real Devin Local session on 2026-11-17
auto-loaded the 42 `scopegrain-*` skills and 15 subagents, activated the
`scopegrain` MCP from `.devin/mcp_config.json` and invoked
`scopegrain_status` (read-only, 16 doctor checks, 130-entry catalog
hash-verified); a fresh real Antigravity App/CLI session on 2026-11-19
auto-discovered the 72 `scopegrain-*` skills and 15 subagents under
`.agents/`, activated the `scopegrain` MCP from `.agents/mcp_config.json`
(22 read-only tools) and invoked `scopegrain_status` and
`scopegrain_catalog_list` live; and OpenCode V2 completed its pilot on
2026-11-23 against `opencode v2.3.2` as detailed below. The other hosts and
surfaces — Claude, Codex, the Antigravity IDE surface, provisional Hermes,
GitHub Copilot, Cursor and the tier-2b set (Cline, Roo Code, Kilo Code,
Gemini CLI, Windsurf), Zed and the CodeBuddy and JoyCode adapters (minimal
profile, no verified format) —
still lack a native pilot. `self-run` means executed
Of those historical pilots, only OpenCode V2 keeps the `supported` tier; Devin and Antigravity remain experimental legacy (ADR 0013).
by the project team, not independent validation or an endorsement by the host
vendor. The foundation suite completed locally with one test file at a time;
see [verification](../internal/en/verification.md) for its scope and separate earlier runs.

OpenCode V2 completed its pilot on 2026-11-23 against a real
`opencode v2.3.2` installation, including steps 5 (interruption and
resumption) and 6 (cleanup) in an isolated temporary fixture: see
[OpenCode V2 surface limits](#opencode-v2-surface-limits) and
[verification](../internal/en/verification.md). All seven procedure steps were executed
with evidence, so OpenCode V2 is the third surface validated in a real
session (self-run). The `/` autocomplete is capped by the TUI, so the 30
command files were not
enumerated on screen; what is verified is real dispatch of
`/scopegrain-status` from the composer.
No host was activated by these changes. Initialization creates proposals
under the selected configuration directory, normally
`.scopegrain/integrations/`; intended active paths below are NOT written
automatically.

| Host | Invocation proposal | Intended skill path | Intended role path |
| --- | --- | --- | --- |
| Claude Code | `/scopegrain-NAME` | `.claude/skills/<name>/SKILL.md` | `.claude/agents/<name>.md` |
| Codex | `$scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.codex/agents/*.toml` plus declarations |
| OpenCode V2 | `/scopegrain-NAME` | `.opencode/skills/<name>/SKILL.md` | `.opencode/agents/<name>.md` |
| Devin CLI/Local | `/scopegrain-NAME` | `.devin/skills/<name>/SKILL.md` | `.devin/agents/<name>.md` |
| Antigravity App/CLI | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.agents/agents/<name>.md` |
| Antigravity IDE | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | None assumed; skills-only proposal |
| GitHub Copilot | `/scopegrain-NAME` | `.agents/skills/<name>/SKILL.md` | `.github/agents/<name>.md` |
| Cursor | `/scopegrain-NAME` | `.cursor/skills/<name>/SKILL.md` | `.cursor/agents/<name>.md` |
| Cline | `/scopegrain-NAME` | `.cline/skills/<name>/SKILL.md` | None: subagents are `.yaml` under `.cline/agents` (CLI/Desktop only) and are not projected |
| Roo Code | `/scopegrain-NAME` | `.roo/skills/<name>/SKILL.md` | None: modes are YAML settings, not markdown agent files |
| Kilo Code | `/scopegrain-NAME` | `.kilo/skills/<name>/SKILL.md` | `.kilo/agents/<name>.md` |
| Gemini CLI | `/scopegrain-NAME` | `.gemini/skills/<name>/SKILL.md` | None documented at project level |
| Windsurf (legacy Cascade) | `/scopegrain-NAME` | `.windsurf/skills/<name>/SKILL.md` | None documented under `.windsurf/` |
| Hermes Agent (provisional) | None verified | `~/.hermes/skills/` (global; never written) | None assumed |
| Zed (minimal profile) | None verified | None verified | None assumed |
| CodeBuddy (minimal profile) | None verified | None verified | None assumed |
| JoyCode (minimal profile) | None verified | None verified | None assumed |

OpenCode native command bridges additionally target `.opencode/commands/`,
which the host dispatches only from its interactive composer; a
non-interactive `opencode run` does not expand them. Commands, skills and
roles still refer to the same configured canonical resources and runtime.
Copying a bridge without its project configuration and snapshot is
insufficient.

The GitHub Copilot adapter also covers the reusable prompt files under
`.github/prompts/<name>.prompt.md` (invoked as `/<name>`): every catalog
`prompt` resource is projected as a bridge with the namespaced
`scopegrain-<id>` name, and activation can create them create-only. The
`chat.promptFiles` key that enables them lives in `.vscode/settings.json`,
which is user-owned shared configuration: it is emitted as a manual-merge
fragment and activation never writes it. `.github/skills` is another root
documented by Copilot but is not written: the skill root is the shared
`.agents/skills` (codex and antigravity declare it too), and duplicating
the same ids into two roots would shadow them at discovery time; content
discovered there comes from the declared catalog or clone through the
converter, never from raw copies.

## Tier-2b surfaces

The five tier-2b adapters follow the tier-2 declarative pattern with these
differences, verified against current official documentation:

- **Cline**: commands projected as skills (workflows are on a deprecation
  path toward skills). Managed rules bridge `.cline/rules/scopegrain.md`
  and auto-detected `AGENTS.md`. Cline subagents are `.yaml` files under
  `.cline/agents` and only apply to the CLI/Desktop products — no
  markdown agent bridges are emitted. There is no project-level MCP
  config: the `cline-mcp.json` fragment declares the global destination
  `~/.cline/data/settings/cline_mcp_settings.json` (the VS Code
  extension keeps its own file under globalStorage) — never written.
- **Roo Code**: markdown slash commands in `.roo/commands/`, skills in
  `.roo/skills/` (v3.38+), rules bridge `.roo/rules/scopegrain.md`,
  `AGENTS.md` (`roo-cline.useAgentRules`, on by default). No agent
  bridges: modes are YAML definitions, not `.md` files. MCP: manual
  merge of `mcpServers.scopegrain` into `.roo/mcp.json`.
- **Kilo Code**: `.kilo/` roots of the current product (the legacy
  `.kilocode/` extension layout still auto-loads rules for backward
  compatibility, which is why the rules bridge targets
  `.kilocode/rules/scopegrain.md`). Commands `.kilo/commands/<n>.md`,
  agents `.kilo/agents/<n>.md` (documented `mode`/`permission`
  frontmatter, but no restriction proposal is emitted), always-loaded
  `AGENTS.md`. MCP: manual merge of `mcp.scopegrain` (`type: "local"`,
  `enabled: false`) into `kilo.jsonc` (or `.kilo/kilo.jsonc`, which takes
  precedence).
- **Gemini CLI**: skills `.gemini/skills/` (requires a trusted folder),
  TOML commands `.gemini/commands/<n>.toml` (`prompt` + `description`) —
  the new `commandFormat: 'toml'` dialect of the declarative model. The
  default context file is `GEMINI.md` (managed bridge at the project
  root); `AGENTS.md` only loads via a `context.fileName` opt-in the
  harness never writes. No agent bridges. MCP: manual merge of
  `mcpServers.scopegrain` into `.gemini/settings.json`; `trust` is never
  emitted.
- **Windsurf**: legacy Cascade surface (`.windsurf/`). Devin Desktop/
  Devin Local reads the `.devin/` roots already covered by the `devin`
  adapter; the windsurf adapter covers the documented legacy roots:
  `.windsurf/skills/`, workflows `.windsurf/workflows/`, rules
  `.windsurf/rules/scopegrain.md`, `AGENTS.md`. MCP exists only globally
  at `~/.codeium/windsurf/mcp_config.json` — never written.

Hosts without a documented markdown agent surface omit `agentRoot` in
policy: the absence of `agent/*` bridges is structural (a documented
host limitation), never a fabricated root.

## Minimal profile: Gemini CLI, Zed, CodeBuddy and JoyCode

All four hosts use the minimal profile by default
(`src/hosts/minimal-profile.mjs`): every surface is declared, and whatever
the host does not have is declared ABSENT instead of fabricated. In
particular `hooks` and the gate command do not exist for any of them: the
`documented-only` row in `policy/ecc-hook-profiles.json` records them with
no `gateArtifacts`, no destinations and `command: null`, and `gateProposal`
reports them as documented-only.

- **Gemini CLI**: only the documented surfaces are kept - `.gemini/skills/`,
  TOML commands `.gemini/commands/` and the managed `GEMINI.md` bridge; no
  agents and no hooks. ECC's `.gemini/GEMINI.md` (1 file) projects through
  that managed bridge and is never copied. MCP remains a manual merge into
  `.gemini/settings.json` with `trust` never emitted.
- **Zed**: a pure minimal profile. No project-level skill, command, agent,
  hook or MCP format is verified in this repository, so none is projected;
  the descriptor `<configDir>/integrations/native/zed/zed-proposal.json`
  declares each surface absent. `.zed/settings.json` is host policy (agent
  tool permissions) and is never copied, merged or written. ECC's `.zed`
  root (1 file) stays a `renderer` root in the host-hidden table (597).
- **CodeBuddy**: a pure minimal profile. ECC's `.codebuddy` root (6 files,
  4 install/uninstall executables) is a `renderer` root in the 597 table
  owned by this task; the executables are never run and no ECC byte is
  copied. No project-level format or settings file is verified for the
  host, so every surface is declared absent and nothing of the host is
  written.
- **JoyCode**: a pure minimal profile. It has no ECC root in the 597
  census and none is invented. No project-level format or settings file is
  verified either: every surface is declared absent and nothing of the host
  is written.

All four stay `experimental` until a native pilot validates them.

## Explicit Variants

Only OpenCode V2 proposals are generated, using `permissions`,
`mcp.servers` and `disabled`. Existing V1 files are not deleted. Inspect the
activation plan and do not assume a V2 proposal works on V1.

Antigravity App/CLI and IDE are separate surfaces. The App/CLI proposal
includes documented custom agents; the IDE proposal does not infer that
capability. The `integrations/antigravity-mcp.json` fragment remains
disabled (`disabled: true`), while the dedicated `.agents/mcp_config.json`
file is ready to apply via
`host activate --host antigravity --surface <app-cli|ide> --apply`. No
automatic agent, workflow or MCP installation occurs.

The same Antigravity adapter covers two routes: the project-local one under
`.agents/` (the only one the harness writes) and the user-global plugin under
`~/.gemini/config/plugins/` (ECC precedent: `.../ecc`, with lifecycle hooks
in its `hooks.json`). The global route is emitted only as a manual proposal
(`<configDir>/integrations/native/antigravity/global-plugin.md`, a
`plugin-global` entry classified in `skipped`): it is never written, and it
must not duplicate `scopegrain-*` skill ids already projected, which would be
shadowed at discovery time.

Codex role declarations are collected outside discoverable role files in
`agents-fragment.toml`. Together with the MCP fragment, activation
synthesizes them into the project's `.codex/config.toml` when that file
does not exist yet (manual merge if it exists and diverges): see
[Codex: project trust and project config](#codex-project-trust-and-project-config-verified-on-01250).
Role loading and discovery depend on the installed version.

The `.agents/` convention is shared by products. A namespaced file there
can still be discovered by more than one host; it is not product isolation.

## Provisional Hosts

Hermes Agent is an admitted host whose native format has NOT been verified
against an in-repo specification; it has no `policy/native-adapters.json`
block by design. Instead of fabricated per-resource bridges, selecting
`hermes` emits exactly two review artifacts under
`<configDir>/integrations/native/hermes/`:

- `hermes-proposal.json` — a descriptor marked `format: "provisional"`,
  `verified: false`, pointing at the machine-local MCP fragment and
  naming its documented manual-merge target
  (`~/.hermes/config.yaml`, key `mcp_servers.scopegrain`).
- `instructions.md` — manual activation steps and the sources consulted.

The companion fragment `integrations/hermes-mcp.json` wraps a
`fragment.mcp_servers` subtree in strict JSON (a valid YAML 1.2 subset,
so it can be reviewed against the documented YAML shape) with
`enabled: false`. All Hermes roots are global paths under `~/.hermes/`;
the harness never writes them — see the activation contract below.

## `generic` Adapter (Uncertified Scaffold)

`generic` is the fallback adapter for stdio MCP-capable hosts without a
dedicated adapter. It is NOT certified against any product: no real host
claims the `.agent/` roots — they are a project-local convention the
owner must point at manually. Its output contract:

- Skill and command bridges at `.agent/skills/<name>/SKILL.md`
  (`commandFormat: 'skill'` — commands project as skills).
- Agent bridges at `.agent/agents/<name>.md` — plain markdown, no
  frontmatter.
- MCP fragment `integrations/generic-mcp.json` in the common stdio JSON
  shape: `{note, mcpServers.scopegrain:{type:'stdio', command:'node',
  args, disabled:true}}`. The `disabled:true` forces opt-in: the
  fragment is merged by hand after review; the harness never writes host
  configuration.
- The `invocation: 'workflow NAME'` label is a documentation convention
  inside bridge text; nothing enforces it.

`host activate --host generic --apply` materializes the `.agent/` roots
under the project, create-only and without global writes — like any
other host. No pilot: there is no certification that any binary
discovers or enforces these roots.

## Qoder: Plugin Renderer Without an Admitted Host (experimental)

Qoder is not a Scopegrain host today: it is absent from `KNOWN_HOSTS` and
has no block in `policy/native-adapters.json`, so `host activate` cannot
select it. What exists is a proposal renderer, `src/hosts/qoder.mjs`
(re-exported in `src/adapters/qoder.mjs`), which produces a reviewable
native plugin for CLI and IDE under
`.scopegrain/integrations/native/qoder/`. Admitting `qoder` as a host is
the owner's decision (literal question at the end of this section).

- **Root.** `.qoder-plugin` is the manifest root (reconciled host-hidden
  root table). Manifest pointers resolve against the bundle root, not
  against `.qoder-plugin/`: the ECC evidence is its own manifest, which
  declares `./hooks/qoder-hooks.json` while its hooks live at the
  repository root. For a Scopegrain project the bundle root would be the
  project root, which is why the projection declares no `skills`,
  `commands`, `agents` or `mcpServers`.
- **`SessionStart` hook in exec form.** `command` is the Node executable
  and `args` is a literal array: no shell, no `${...}` expansion, no stdin
  read and no network. The command loads the context packet (`context`,
  read-only) with `--compact`, `--no-vantadb` and a bounded `--timeout`.
  There is no permission decision and no tool interception: this is
  context loading, not a gate. The matcher
  `startup|resume|clear|compact|new` is ECC-observed usage, not
  independently verified.
- **Declared limited scope.** Only ECC's reviewed `SessionStart` is
  projected. The Claude hook profile is not ported: no blocking
  `PreToolUse`, no `PostToolUse`, no asynchronous `Stop`/`SubagentStop`
  jobs, no Claude-specific matchers or tool vocabulary, and no ECC hook
  profiles with their consent runtime. The failure policy is unasserted:
  the exit code is passed through, but how Qoder treats a failing
  `SessionStart` (warn or block) is not verified.
- **`chrome-devtools` MCP pinned, never wired.** The launch comes from the
  external inventory (task 583) and must be an exact pin
  (`chrome-devtools-mcp@1.10.1`); without an exact pin the render fails.
  It stays a review document with `enabled: false`, `autoEnable: false`
  and `activation: manual-review-only`, with no pointer from the
  manifest: Qoder documents no per-server switch, so wiring it would
  enable it at install time and `npx` would download it on first use
  (network).
- **CLI and IDE.** One projection serves both surfaces; the IDE installs
  the same bundle as a ZIP (per ECC's README), so no surface selector is
  emitted.
- **Pilot.** Tier `experimental`: no real Qoder CLI/IDE session has
  validated the projection. The repository tests model only the
  structural contract of `qoder plugins validate/install/list` with a
  fixture CLI (`tests/fixtures/qoder-cli.mjs`, which is NOT Qoder) in
  temporary directories; that is not host acceptance. A real pilot
  follows this guide's seven-step procedure and remains queued for the
  owner.

Owner decision pending (recorded, not adjudicated):

> Do we admit qoder as a host in `KNOWN_HOSTS` with `.qoder-plugin` as the
> canonical project-local root (hooks and proposed MCP only), or do we wait
> for a verified specification of its skills/commands/agents roots before
> projecting content?

Closed options: `admit-hooks-only` (recommended), `wait-for-spec`,
`full-plugin`. The recommendation is to admit hooks only while no verified
specification exists: projecting skills would require writing the project
root, which the harness never occupies with host content.

## Permissions And Models

Selected read-only roles receive host-specific restrictions:

- Claude: requested read-tool list.
- Codex: requested read-only filesystem sandbox.
- OpenCode V2: requested edit/shell/subagent denial — see
  [OpenCode V2 surface limits](#opencode-v2-surface-limits) for the scope
  actually measured on a real installation.
- Devin: custom subagent tool allowlist.
- Antigravity App/CLI: requested documented read-tool list; IDE has no
  custom-agent restriction proposal because agents are not assumed there.

These scopes are not equivalent guarantees. Validate actual tool names,
effective denial, MCP side effects and organization policy inside the host.
The 2026-11-19 App/CLI pilot confirmed effective denial of the native
write and shell tools for the read-only role, yet `call_mcp_tool` stayed
exposed and reaches other globally configured MCP servers with external
write operations — the read-tool list does not isolate third-party MCP
effects. Other roles inherit the owner's native policy; model prompts are
not a sandbox or a substitute for native permission enforcement.

Devin inline skill `allowed-tools` grants auto-approval rather than
restricting availability. Generated inline skills deliberately omit it.
Only the documented custom subagent field is treated as an availability
allowlist, and that custom-agent interface is experimental. A child that
cannot ask the user must return a blocker to the lead, not fabricate consent.
Devin Cloud behavior is not certified by the CLI/Local pilot or fixtures.

Models remain under host policy or an explicit owner choice. No universal
provider, model identifier, cost estimate or paid call is selected by
Scopegrain. Availability, router behavior and billing are host-dependent.

The one declarative exception is the project model lane system
(decisions 359/360, single source 397): the optional `modelPresets`,
`agentModels` and `tierModels` maps live inside
`policy/agent-routing.json`, the same live routing source — there is
no second models file. A preset may compose via `extends`
inheritance (ancestor < child) and declares either a scalar `model`
with optional `variant`, or an ordered `chain` of `{model, variant?}`
entries kept as declared data: no host executes it by field.
Resolution precedence: ancestor preset fields < child preset fields <
inline `agentModels[role]` (or `tierModels[tier]`) overrides, and a
role lane wins over a tier lane; without a declared tier lane,
`defaultModelTier` applies. Minimal example (identifiers are
placeholders, not catalog entries):

```json
{
  "modelPresets": {
    "base": { "model": "example-provider/base-model", "variant": "low" },
    "tuned": { "extends": "base", "variant": "high" }
  },
  "agentModels": {
    "implementer": { "preset": "tuned" },
    "reviewer": { "chain": [
      { "model": "example-provider/first-model", "variant": "high" },
      { "model": "example-provider/fallback-model" }
    ] }
  }
}
```

Only the OpenCode markdown agent projection emits the resolved lane:
`model:` (and `variant:` when present) in the frontmatter of
`.opencode/agents/<role>.md`; a `chain` emits only its first entry.
Without lane configuration the output is byte-equivalent to before
and plan entries keep `modelSelection: 'host-policy'`. Every other
host (Claude, Codex, Devin, Antigravity and the rest) has no
per-agent model field in this projection: a deliberate no-op, bytes
untouched. The versioned repo policy declares no lanes, so new
projects start with no model pinned.

## OpenCode V2 Surface Limits

Measured against a real `opencode v2.3.2` installation (node v26.8.1,
Windows 10.0.26200) on 2026-11-23, with the bridges applied to an isolated
fixture project. These adapter observations complement the interactive
pilot recorded above: by themselves they do not validate discovery,
invocation and end-to-end denials on other versions or surfaces. OpenCode
V2 was used as documented at
[opencode.ai/docs](https://opencode.ai/docs/): skills, agents, commands and
MCP servers.

What the real binary accepted:

- `.opencode/skills/<id>/SKILL.md` and `.opencode/agents/<id>.md` are
  discovered without further configuration — 44 skills and 15 subagents
  were resolved from the applied fixture. Frontmatter scalars,
  `mode: subagent` and the `metadata.*` provenance block were tolerated.
- The ordered `permissions` list (`action`/`resource`/`effect`) is the V2
  schema and is enforced, last matching rule winning. The V1 legacy
  `permission` map (singular) is the form the migration guide deprecates;
  generated V2 bridges do not use it.
- `mcp.servers.<name>` with `type: "local"`, a `command` array and
  `disabled` is the canonical V2 MCP shape and connects as written once
  `disabled` is cleared. V2 documentation states server names no longer
  live directly under `mcp`; a real installation may still honour that
  legacy flat form alongside it, so a merged project file can legitimately
  carry both.
- `.opencode/commands/<name>.md` is the documented command path, but the
  host dispatches commands only from the interactive composer:
  `opencode run "/<name>"` does not expand one. A non-interactive run can
  therefore neither prove nor disprove command discovery — command counts
  must be read from a fresh interactive session.

### 2026-12-29 revalidation with `opencode v2.6.7` (self-run)

In a real project (VantaDB) the following was recorded with `opencode
v2.6.7`: `opencode debug config` loaded the merged configuration; `opencode
debug agents` resolved 100 agents (builtins + `scopegrain-*` + others);
`opencode mcp list` showed `scopegrain` connected; and two real `opencode run`
sessions (`scopegrain-reviewer` and `scopegrain-lead`, Code Mode) invoked
`scopegrain_status` and `scopegrain_skills_status`. Full evidence lives in
that VantaDB project's `.scopegrain/evidence/opencode-validation-2026-12-29.md`
(Git-ignored) and is summarized in `docs/internal/verification.md`. Limits: self-run,
Windows, single project; the `v2.6.7` revalidation alone does not prove
hook/plugin registration, `event` mutability, behaviour when `setup()`
throws, or live denial of `readOnlyMcpDeny`. The `v2.7.0` local smoke without
network/model through `scripts/opencode-smoke.mjs` (below) covers config,
read-only agents, MCP and `find_tool`. On 2026-12-31 a live check with
`opencode v2.7.0` and a free model in disposable fixtures was also recorded
(see `docs/internal/opencode-host-harden-validation.md`): real
`permission.evaluate` for edit/shell, `event.effect`/`event.message` mutation
with effective denial, `tool.execute.before`, `session.hook("context")` with
mutable `event.system`, and effective denial of the 30 mutating MCP tools in
the read-only agent with the prefixed rules. It also observed that a plugin
whose `setup()` throws does NOT block the session: the host logs
`WARN failed to load plugin`, skips the plugin and continues (plugin-startup
fail-open). Still pending: hook firing on `v2.6.7` and off Windows.

### Local smoke 2026-12-31 with `opencode v2.7.0` (no network/model)

Reproducible with `node scripts/opencode-smoke.mjs --project .` (JSON on
stdout, exit 0 when every exercised check passes). Run in this repository:

- **Configuration merge**: in a temporary fixture with
  `.opencode/opencode.json` (`smoke-project-json`) and `opencode.jsonc`
  (`smoke-root-jsonc`), `opencode debug config` loaded both sources and
  `opencode mcp list` listed both servers (`disabled`). On the real project,
  `opencode debug config` loaded the root `opencode.jsonc` and the
  `.opencode` directory; merged MCP servers include `scopegrain`.
- **MCP connected**: `opencode mcp list` showed `✓ scopegrain connected`
  (local stdio startup, no network).
- **Agents and read-only permissions**: `opencode debug agents` resolved 22
  agents (15 `scopegrain-*`); the 7 read-only agents from
  `readOnlyAgentIds` resolved `mode: subagent` with the 30
  `readOnlyMcpDeny` actions plus `edit`/`shell`/`subagent` as effective
  `deny` rules (0 missing, 0 stale).
- **Core MCP and progressive discovery**: a real stdio handshake with
  `--tools core` advertised the core subset (26 advertised tools);
  `scopegrain_find_tool` with
  `{name:"scopegrain_metrics",activate:true}` activated the tool, the client
  received `notifications/tools/list_changed` (`tools.listChanged: true`)
  and `tools/list` grew to 27 tools.
- **Gate**: the repo's curated projection does not install
  `.opencode/plugins/scopegrain-gate.js` or
  `.opencode/scopegrain-gate-bridge.mjs`, so doctor (`opencode-gate`) and
  `context` (`hostGates.opencode`) report `installed: false`,
  `status: "not-installed"` (optional, doctor does not block).
- **Honest limit**: in this offline smoke `permission.evaluate` and
  `execute.before` do not fire because they require a model turn; their
  offline contract is covered by the fixture tests
  `opencode-gate-bypass-1fdebdcd.test.mjs` and `gate-channel.test.mjs`. Live
  firing was recorded separately on 2026-12-31 with `opencode v2.7.0` and a
  free model in disposable fixtures
  (`docs/internal/opencode-host-harden-validation.md`); `v2.6.7` hooks remain
  unvalidated.

### Read-only role scope in OpenCode V2

The 2026-11-23 `opencode v2.3.2` pilot resolved the base `scopegrain-reviewer`
table as `edit`, `shell` and `subagent` denied with the rest inheriting
`* -> allow`. The current contract keeps those three rules and adds
`readOnlyMcpDeny` in `policy/native-variants.json`: one exact-action `deny`
rule for the **30 mutating Scopegrain MCP tools** (`WRITE_LOCAL`/
`WRITE_DISCARD` in `src/mcp/server.mjs`, including `scopegrain_memory_add`,
`scopegrain_task_transition`, `scopegrain_verify_run`,
`scopegrain_migration_apply`...). OpenCode v2.7 evaluates MCP tools under the
full action name `<server>_<tool>`: with the `scopegrain` server key from the
generated configuration, `scopegrain_note_create` is evaluated with a doubled
prefix (`scopegrain_` + `scopegrain_note_create`). The policy list therefore
carries the 30 prefixed names. The generated effective table is, abbreviated:

```text
action                                resource   effect
*                                     *          allow  <- host base policy, inherited
read                                  *.env      ask
edit                                  *          deny   <- proposal
shell                                 *          deny   <- proposal
subagent                              *          deny   <- proposal
scopegrain_ + scopegrain_approval_answer *          deny   <- proposal (readOnlyMcpDeny)
... (other 29 exact actions)          *          deny   <- proposal (readOnlyMcpDeny)
```

`edit`, `shell`, `subagent` and the 30 mutating MCP actions are effectively
denied because the last matching rule wins. Read-only Scopegrain MCP tools
(`scopegrain_status`, `scopegrain_context`, `scopegrain_get_task`,
`scopegrain_memory_read`...) stay allowed. Every action not named there
still inherits `* -> allow`: `webfetch`, `websearch`, `skill`, `todowrite`,
the MCP resource tools and every external or third-party mutating MCP tool
(`<server>_<tool>`). The read-only role can therefore still cause external
effects through the network or a third-party MCP server. This is the same
class of finding the 2026-11-19 Antigravity pilot recorded for
`call_mcp_tool`: a read-only proposal does not isolate third-party MCP or
network effects. Renaming the MCP server in the OpenCode configuration (a key
other than `scopegrain`) invalidates the prefixed deny rules.

The closed 30-action list is checked by
`tests/security-wave-readonly-mcp.test.mjs` against the MCP server
annotations (prefixing each WRITE tool name with `scopegrain_`) and against
the effective table; a new write tool without a rule, or a wildcard/malformed
entry in `readOnlyMcpDeny`, fails the test or rendering (`POLICY_MALFORMED`).
Effective denial was checked live on 2026-12-31 with `opencode v2.7.0`
(Windows, disposable fixture, free model): with the prefixed rules, the
`scopegrain-reviewer` agent's Code Mode toolset exposes no mutating tools and
exposes the read-only ones; with the previous unprefixed rules the real action
(`scopegrain_` + `scopegrain_note_create`) matched nothing and the mutating
tool stayed available. Third-party and network permission behavior stays outside
scope. A real child session launched as `scopegrain-reviewer` on 2026-11-23
(before this list) measured the concrete effect: the `edit` and `shell` tools
**do not exist** in the child context (they do not ask for approval, they are
unavailable) and the loader denies `fs`, `node:fs`, `node:child_process`,
`path` and `os`. Neither `todowrite` nor the subagent tool appeared. What
remained available is `read`, `glob`, `grep`, `webfetch`, `websearch`,
`skill`, `question` and the MCP catalog. The read-only posture holds for disk,
shell and Scopegrain MCP writes; it is not a read-only sandbox over
third-party MCP or network.

### Cross-host skill discovery

OpenCode also indexes `.claude/skills` and `.agents/skills` for
compatibility. Documented precedence is project `.opencode/skills` first,
then `.agents/skills`, then `.claude/skills`, and skills are selected by
ID. Activating several hosts in one project therefore exposes the same
`scopegrain-*` IDs through more than one root: the highest-precedence copy
is the one loaded, but the overlapping roots are not isolation and the
duplicate surface is project-specific.

Measured in this workspace on 2026-11-23, with `.agents/skills/` already
populated by the Antigravity pilot (74 IDs) and `.opencode/skills/` just
activated (44 IDs, all already present in `.agents`): the visible count was
**74**, not 118, so de-duplication by ID does happen; and the
`scopegrain-unified-review` skill loaded from
`.opencode/skills/scopegrain-unified-review`, confirming the
higher-precedence root wins. The practical effect is that activating
OpenCode adds no new IDs when Antigravity already projected the same
skills, but it does replace the copy that gets loaded.

### Mounted ECC content in the OpenCode adapter (task 588)

When the mounted catalog contains ECC-derived entries (bundle
`ecc-integration`, 562/566), the OpenCode adapter adds two manual
declarative proposals under `integrations/native/opencode/`:
`ecc-adapter.json` (the projection map) and `instructions.md` (the
operator declaration). Without mounted ECC content, the OpenCode
projection is byte-equivalent to the pre-588 one.

- ECC skills, commands and agents already flowed through the generic
  loop; the map declares them projected with their destinations
  (`.opencode/skills/<name>/SKILL.md`, `.opencode/commands/<name>.md`,
  `.opencode/agents/<name>.md`). Naming is the single policy rule
  (`scopegrain-<id>`): ECC ids that collided with Scopegrain carry the
  converter's `ecc-` prefix (565), so Scopegrain's `architect` and ECC's
  `ecc-architect` are distinct subagents, and ECC ids without a collision
  keep their bare id under the same prefix. No destination is duplicated;
  a native-name collision fails closed before writing. The read-only
  denial frontmatter still applies only to the policy-declared
  Scopegrain agent ids, never by name similarity to an ECC agent.
- Root precedence is the one measured on 2026-11-23: `.opencode/skills`
  first, then `.agents/skills`, then `.claude/skills`, with skill
  de-duplication by name. Activating a second host that shares
  `.agents/skills` (codex, antigravity, copilot) exposes the same native
  names there; the `.opencode/skills` copy is the one loaded.
- ECC rules, prompts, references and profiles have no documented native
  OpenCode surface: the map declares them `notProjected` with their
  reason instead of dropping them silently. They remain catalog
  resources reachable through MCP; rule activation globs stay inert data.
- The Scopegrain gate plugin (`.opencode/plugins/scopegrain-gate.js`,
  task 606, edit+exec delegating to `task gate`) is untouched: no ECC
  content may target `.opencode/plugins/` or `.opencode/tools/`, because
  ECC plugins and tools are executable and are never copied (560a).
  The host's `supported` tier is retained on the existing V2 pilot
  regression (activation, native adapters and 606 hooks green, plus the
  byte-equivalence without ECC); this layer ran no new live OpenCode
  session, so it claims no live-session evidence beyond the 2026-11-23
  pilot.

## Activation Contract

`src/hosts/activation.mjs` provides the opt-in machinery that materializes
generated native proposals into project-local host destinations:

- `prepareActivation(ctx, {host, surface?})` returns
  `{mode: 'dry-run', host, surface, format, supportTier, files: [{rel, action}], skipped, warnings}`
  where `action` is `create`, `conflict` or `noop` under the same checks
  as `preflightPlan` (planned collisions, containment, links/non-files,
  bounded identical-bytes comparison). It writes nothing. `applyActivation`
  returns the same shape with `mode: 'applied'` plus the `applied` count.
- **Machine-readable support tiers (`supportTier`).** Every host carries
  exactly one of two tiers: `supported` (the only supported host: OpenCode
  V2, with a native pilot validated in a real session) or `experimental`
  (legacy: documentary or historical projection with no promised support,
  including Devin, Antigravity, GitHub Copilot, Cursor and the `generic`
  adapter). There is no third `absent` tier: adapter scaffolding present in
  the repository is declared `experimental`, never implied support. The tier
  is operator/consumer metadata; it never changes activation behavior,
  permission scope or write authority. It is exposed in:
  - `activationPlan.hosts.<host>.supportTier` - the host-level tier (default
    for every surface); `opencode` is `supported`, the rest is
    `experimental`. When a host declares a surface override,
    `activationPlan.hosts.<host>.surfaceSupportTiers` lists it by selector
    (currently only `antigravity`: `{ide: 'experimental'}`, precedence
    metadata; the whole host is experimental legacy).
  - `activationPlan.entries[].supportTier` - the effective tier of each
    entry; variant-derived entries resolve through their variant
    (`opencode` `v2` -> `supported`; `antigravity` `app-cli`/`ide` ->
    `experimental`) and entries without a variant carry the host-level tier.
  - `supportTier` in the `prepareActivation`/`applyActivation` responses -
    the effective tier for the selected host/surface (e.g. antigravity
    `--surface app-cli` resolves `experimental`).
  - The doctor `host-fragments` check - structured `supportTiers` field
    keyed by each evaluated `host` or `host:surface` label.
  - `effectiveSupportTier(host, surface?)` and the
    `HOST_SUPPORT_TIERS`/`HOST_SURFACE_SUPPORT_TIERS` maps exported from
    `src/hosts/native.mjs` are the canonical source; an unmapped host
    conservatively resolves to `experimental`.

- Every manifest proposal declares `activationMode`: `apply` (whole file
  `host activate --apply` may create), `merge` (fragment merged by hand
  into shared host configuration — Claude `.mcp.json`, Codex
  `.codex/config.toml`, OpenCode `opencode.jsonc`, Copilot
  `.vscode/mcp.json` and `.vscode/settings.json` (`chat.promptFiles`),
  Cursor `.cursor/mcp.json`, Roo `.roo/mcp.json`,
  Kilo `kilo.jsonc` and Gemini CLI `.gemini/settings.json` — listed under
  `skipped` by activation) or `manual` (disclosure/review only). The
  legacy `manualMerge` key is retained only for consumers of the older
  schema and is deprecated in favor of `activationMode`. The generated
  plan uses `schemaVersion: 2`: v2 introduces the `hook-gate`/
  `hook-gate-bridge` kinds and the optional `sharedConfig` marker.
- `applyActivation(ctx, {host, surface?})` re-runs the throwing preflight
  immediately before writing (`PLAN_CONFLICT` aborts everything), then
  creates files with exclusive `wx` descriptors and rolls back only the
  files it created. Existing identical files are `noop`; divergent or
  linked destinations are conflicts — never overwrites.
- Only whole new project-local files are applyable. Entries that merge
  into shared host configuration (`agent-declaration` fragments,
  `mcp` descriptors) and any destination that is not a canonical
  project-relative path — including every global `~` path — are reported
  in `skipped` with warnings and never written. Machine-local MCP
  fragments under `integrations/<host>-mcp.*` stay manual-merge proposals.
- Devin and Antigravity are bounded exceptions to the merge-only MCP rule
  (OpenCode has its own dedicated file in the next bullet): since
  Devin v3000.3 project MCP servers live in the dedicated whole file
  `.devin/mcp_config.json`, and in Antigravity they live in
  `.agents/mcp_config.json`, so activation applies them like any other
  projected file (create-only; a divergent existing file is a conflict,
  never an overwrite). The legacy shared `.devin/config.json` destination
  stays a skipped `mcp` merge entry for pre-v3000.3 hosts, and the
  `integrations/antigravity-mcp.json` fragment remains `disabled: true`.
  The generated files embed absolute machine-local paths — regenerate per
  machine with `host activate --host devin --apply` or
  `host activate --host antigravity --surface <app-cli|ide> --apply`
  after relocating the project or the installation (Devin does not expand
  env vars, so no templating is possible). The same machine-local caveat
  applies to every host's MCP fragment: `.mcp.json` (Claude),
  `.codex/config.toml` (Codex) and the OpenCode V2 proposal all embed
  absolute `serverPath`/`--project` values and must be re-merged or
  regenerated after a move.
- OpenCode V2 has a dedicated whole project config file,
  `.opencode/opencode.json`, which the host discovers and deep-merges next
  to root `opencode.json`/`opencode.jsonc` (verified with
  `opencode v2.6.7`: all four project paths load and merge).
  `host activate --host opencode --apply` writes it (create-only: an existing
  divergent file is a conflict and is never overwritten) with
  `mcp.servers.scopegrain` enabled (`type: "local"`, `disabled: false`) and
  machine-local `--project`/server paths; regenerate after relocating. The
  root destination `opencode.jsonc` (or `opencode.json`) remains a shared
  manual-merge target declared as a skipped `mcp` entry: `host manifest`
  labels it `shared`, activation lists it in `skipped`, `doctor` never
  re-renders it as a fragment, and the root file is never written. The
  generated fragment `integrations/opencode-mcp.json` is born with
  `disabled: true` as a proposal for that manual root route; the dedicated
  `.opencode/opencode.json` is what enables MCP by default. Alongside it,
  activation installs the `scopegrain-*` skills/agents/commands and the gate
  plugin; the `AGENTS.md` block and `<configDir>/agent-manual.md` (internal
  agent usage manual) tell the default agent to start with
  `scopegrain_context` and prefer the `scopegrain_*` MCP tools.
  Claude fragments keep the older, silent arrangement; Codex fragments
  are the bounded exception in the next section.
- **Applied-destination freshness:** `host activate` is create-only and never
  overwrites a divergent existing file. When `policy/` changes (for example
  the read-only agent `readOnlyMcpDeny` list), already applied
  `.opencode/agents/scopegrain-*.md` files become stale and activation
  reports them as `conflict` instead of refreshing them. There is no
  `--refresh-existing` flag in this slice and host roots are never regenerated
  automatically. The operator must review the conflict, remove/rename the
  stale generated files (or isolate the subset with `--entry`) and re-run
  `host activate --host opencode --apply`. `doctor` does expose freshness in
  `opencode-readonly-agents` (naming stale agents and missing `deny` actions)
  and gate state in `opencode-gate`; `context.hostGates.opencode` mirrors the
  gate state. Neither writes or regenerates anything.
  `tests/security-wave-readonly-mcp.test.mjs` verifies that rendered and
  applied agents in a temporary project do include all 30 `scopegrain_*`
  rules.
- `surface` selects a variant id (e.g. `app-cli`, `ide`) or one of its
  declared surfaces. Because Antigravity variants emit the same
  destinations with different permissions, omitting a surface there makes
  duplicated destinations collide into `conflict` — selection is required
  in practice. For the provisional host, `format` is `'provisional'` and
  nothing is auto-applied.
- `--entry PATTERN[,PATTERN...]` (API: `select` or `only`) is an explicit
  curation selector for both preview and `--apply`: each glob pattern (`*`
  within one segment, `**` across segments, `?` one character) is matched
  case-insensitively against each activation entry's `kind`, `id`,
  `kind/id`, `destination` and `source`; a leading `!` excludes. Positive
  patterns select only matching entries; with exclusions alone the whole
  host plan starts selected and the excluded entries are removed. The
  selection applies after `--surface`/`--gate-only` and before
  classification or writes: non-selected entries are reported in `omitted`
  next to `selection {patterns, selected, omitted}`, are never written and
  leave their existing destinations (identical or divergent) untouched. An
  empty selection, a selection matching nothing, or a positive pattern
  matching no entry fails with `INVALID_ARGS`. Without `--entry` behavior
  is unchanged; over the selected set `PLAN_CONFLICT` and the
  create-only/noop policy are preserved.
- Proposal bytes are re-derived from catalog and policy at call time; a
  hand-edited proposal file never propagates into a destination.
- Every generated artifact carries a provenance stamp: frontmatter
  `metadata.generated-by`/`scopegrain-version`/`source` in Markdown, a
  `# generated-by` comment in TOML and the `x-scopegrain-version` key in
  whole-file `mcp_config.json`. Deterministic (no timestamps) — a stale
  or hand-copied file is diagnosable without re-rendering.

### Codex: project trust and project config (verified on 0.125.0)

Verified live against `codex-cli 0.125.0` in a disposable temp project
(tasks 383 and 537; no experiment touched the real user config beyond
reading its existing trust state):

- **Create-only synthesized merge.** The two fragments targeting
  `.codex/config.toml` (the `[agents.*]` declarations from
  `integrations/native/codex/agents-fragment.toml` and the
  `[mcp_servers.scopegrain]` block from `integrations/codex-mcp.toml`)
  are synthesized into ONE project file when the destination does not
  exist yet or is already byte-identical to the synthesis:
  `host activate --host codex --apply` creates it as a whole-file
  `sharedConfig` file (create-only, never overwrites;
  `update --reconcile` never rewrites a diverged copy). If
  `.codex/config.toml` already exists with different content, both
  fragments stay `skipped` (manual merge) and the rest of activation
  still applies. The file embeds machine-local absolute paths: keep it
  unversioned and regenerate it after relocating the project or
  installation.
- **Trust: an operator step, never Scopegrain's.** Codex only loads
  project config for trusted directories; trust lives in the USER config
  (`~/.codex/config.toml`), which Scopegrain never writes. Without
  trust, `codex mcp list` does not show `scopegrain` at all even when
  the project TOML is valid. To trust the project, run `codex` inside it
  and accept the trust prompt, or add by hand to `~/.codex/config.toml`
  (absolute project-root path; literal-string form as observed in real
  configs — the basic-string form with escaped backslashes was also
  verified):

  ```toml
  [projects.'C:\absolute\path\to\project']
  trust_level = "trusted"
  ```

- **Verification.** With cwd at the project root (from a subdirectory
  Codex resolves via the git root; without git only the exact root
  counts): `codex mcp list` (or its structured output) must list `scopegrain`, and
  `codex mcp get scopegrain` shows the generated command/args
  (`node <abs serverPath> --project <abs root> --config .scopegrain/config.json` in dev mode).
- **Verified negatives (do not use as substitutes):**
  `codex -c 'projects."<path>".trust_level="trusted"' mcp list` does NOT
  make the project config visible (tested in three path forms): a `-c`
  override does not replace persisted trust in the user file. A direct
  `-c mcp_servers.scopegrain.command=...` override does list the server
  (proving the definition is consumable) but is session-only and bypasses
  the project file: it is not the supported path.
- **Disposable verification without touching the real config.** To test
  a temp project without trusting anything in `~/.codex`: create a temp
  `CODEX_HOME` whose `config.toml` contains only the
  `[projects.'<temp path>'] trust_level = "trusted"` block above, run
  `codex mcp list` in JSON format with cwd in the temp project and `CODEX_HOME`
  pointing there (on 0.125.0 it needs no login for `mcp list/get`), then
  delete both temps. Never add temp projects to the real user config
  for an experiment.
- **Agents.** The `[agents.*]` declarations ride in the same trusted file
  (15 in the full catalog). On 0.125.0 no listing command was found that
  exposes custom agents (`codex debug prompt-input` does not name them):
  interactive-session discovery remains CLI-unverified and must not be
  assumed.
- **Never touched:** `~/.codex/config.toml` and its `trust_level`,
  Codex authentication, and every other global host config. Activation
  creates at most the project's own `.codex/config.toml`.

Applying activation creates host roots inside the project only
(`.claude/`, `.codex/`, `.opencode/`, `.devin/`, `.agents/`, `.cursor/`,
`.github/`, `.cline/`, `.roo/`, `.kilo/`, `.kilocode/`, `.gemini/` and
`.windsurf/`, plus the root `GEMINI.md` for Gemini CLI). It never
writes global host configuration and grants no auto-approval. Gate
hooks/plugins are project-local whole files and are materialized only
when the owner explicitly runs `host activate --gate-only --apply`; `init` projects
them as reviewable proposals and never installs them. The JSON output of
`init` (dry-run and apply) discloses them under `nativeGateOffers`: host,
surface, destinations, the `sharedConfig` subset, limits and the exact
consented activation `argv` with `--gate-only` (gate artifacts only, not the
host MCP/skills bridges). That offer neither runs activation nor folds
it into the general file-creation consent.

Bounded shared-config case: `.devin/hooks.v1.json` and
`.agents/hooks.json` are whole files only when absent; existing user hooks
make activation report a conflict rather than merge or overwrite, and the
whole `--apply` aborts atomically (the bridge is not created either, so a
hook can never be left pointing at a missing bridge). They
carry `sharedConfig: true` in the plan and `host manifest` labels them
`shared`: `update --reconcile` never rewrites a divergent copy wholesale.
The dedicated `scopegrain-gate-*` bridges/plugins remain generated,
reconcilable files.

There is no automatic merge by design, and the reason is not laziness. The
ordering semantics of several `PreToolUse` groups in those files are not
verified: a merge that lands behind a permissive user group installs a gate
that never runs — silent fail-open, worse than a conflict — and it would
write into a user-owned file outside the create-only contract that
`update --reconcile` honours. The conflict is therefore the delivery point
of the exact procedure, and the message (both the preview `reason` and the
`PLAN_CONFLICT` from `--apply`) carries it:

1. Back up and rename the existing file aside.
2. Run `host activate --host devin --gate-only --apply` (or
   `--host antigravity --surface app-cli`): it creates the bridge plus a
   hooks file containing only the Scopegrain group/key.
3. Merge the saved groups back by hand — Devin: inside the `PreToolUse`
   array; Antigravity: top-level keys next to `scopegrain-gate` — keeping
   `timeout: 15` and the absolute bridge path unchanged.
4. Check the bridge parses (`node --check
   .devin/scopegrain-gate-bridge.mjs`) before trusting the hook.

After a manual merge the destination legitimately differs from the
generated proposal: `host activate` keeps classifying it `conflict` and
doctor's `host-fragments` check lists it as divergent. That is expected,
not a regression — do not rerun `--apply` for that host without reviewing
the destination.

### ECC content on Cursor (experimental)

When ECC content is mounted through the converter's bundle id
(`ecc-integration`), the Cursor adapter also projects it locally: ECC agents
and skills through the normal `.cursor/agents/` and `.cursor/skills/` bridges
(ids stay `scopegrain-ecc-<raw>`), and each ECC rule as an agent-requested
`.cursor/rules/<name>.mdc` (`alwaysApply: false`). It also generates a
declarative hook descriptor (`hooks-adapter.json`) that maps ECC's Cursor hook
events without copying a single command: `.cursor/hooks.json` is never
written, and Cursor exposes no pre-edit event, so no Cursor event is wired to
the edit-class gate. Cursor's loading behavior varies by build and none is
verified against a live build here, so the host stays `experimental` until a
native pilot exists. The root `AGENTS.md` stays at the project root: the
adapter never installs `AGENTS.md` inside `.cursor`.

### ECC content on Claude Code (experimental, task 585)

When ECC content is mounted (single `ecc-integration` bundle or per-domain
`ecc-<kind>`/`ecc-<kind>-N` packs, 568/569), the Claude adapter projects
the `ecc@ecc` plugin as equivalent native Scopegrain fragments, never as the
plugin: ECC skills, agents and commands through the normal `.claude/skills/`
and `.claude/agents/` bridges (ids `scopegrain-ecc-<raw>`; commands in skill
form with `disable-model-invocation`), and each ECC rule — only through a
rule-bearing route (the separate `ecc-rule` pack, or rules in the single
bundle) — as a description-matched skill bridge
under `.claude/skills/` (no Claude rules directory is documented in this
repository: such a rule is NOT always-on memory). It also generates a
projection descriptor (`claude-ecc-projection.json`) and a declarative hook
adapter (`hooks-adapter.json`) mapping the 8 Claude events of the 604 matrix
(28 ECC command hooks) without copying a single command: the plugin
`hooks.json` is never duplicated (prohibited in 606), and the only executable
gate remains the separate 606 manual proposal (`host gate --host claude`,
merged by hand into `.claude/settings.json`).

Stacking this installation with the `ecc@ecc` plugin enabled — or with a
full manual ECC install — is prohibited: it would duplicate ids and hooks
(562 §5). The guided `configure-ecc` flow (step 1: the owner confirms the
plugin is not enabled; the harness never edits user-global configuration under
`~/.claude`; step 2: dry-run `scopegrain update` (no `--apply`) reports any
preexisting `ecc.install.v1` state read-only via the `eccLifecycleReport`
warnings — `doctor` does not diagnose it) precedes the usual
`host activate --host claude`, and a renderer
guard fails closed if a proposal ever claims a `.claude-plugin/` path or a
copy of the ECC `hooks.json`.

Honest tier: Claude stays `experimental`, declared as such in the descriptor
and the generated instructions. No real-session pilot exists: the 585
implementation runtime had no `claude` binary on PATH (`claude --version`: not
found), so there is no pilot evidence to quote and none is fabricated. The
declared minimum version is a capability floor (discovery of
`.claude/skills/<name>/SKILL.md` skills and `.claude/agents/<name>.md`
subagents, `/scopegrain-*` invocation), not a numeric version: no numeric
floor is claimed until a live pilot records the literal `claude --version`
output together with per-surface discovery/invocation evidence and the
no-stacking confirmation (protocol in `CLAUDE_MINIMUM`,
`src/hosts/claude-ecc.mjs`). The projection fixtures pin the contract; they
are not host acceptance.

## Native Enforcement Hooks

For the three hosts with a documented hook surface and a validated adapter
pilot, consented activation can install a bounded pre-edit gate. Live
evidence for the hook itself is limited: the OpenCode pilot is `opencode
v2.3.2` on Windows (2026-11-23); the 2026-12-29 revalidation with `opencode
v2.6.7` on VantaDB validated merged configuration, agents, MCP and tool
invocation; and on 2026-12-31 a live check with `opencode v2.7.0` (Windows,
disposable fixture, free model) validated real `permission.evaluate` for
edit/shell, `event.effect`/`event.message` mutability, `tool.execute.before`
and `session.hook("context")`. The same check observed that a plugin whose
`setup()` throws is left unloaded while the session continues (plugin-startup
fail-open). Devin and Antigravity still need a live enforcement pilot:

| Host | Installed file | Mechanism |
| --- | --- | --- |
| Devin | `.devin/hooks.v1.json` + `.devin/scopegrain-gate-bridge.mjs` | `PreToolUse` command hook |
| OpenCode | `.opencode/plugins/scopegrain-gate.js` + `.opencode/scopegrain-gate-bridge.mjs` | v2 plugin `permission.evaluate`; `execute.before` only as a fallback |
| Antigravity App/CLI | `.agents/hooks.json` + `.agents/scopegrain-gate-bridge.mjs` | `PreToolUse` command hook |

The bridge invokes `scopegrain task gate` with the abstract `edit`
action and, when the hook payload carries the edited path, passes it as
`--path` so the gate contrasts it against the active task's declared
scope (task 552). Runtime coverage (task 606, decision 605 as corrected
by 605-R; ADR 0008): edit-class tools (`edit`/`write`/`patch` and
documented equivalents) and —where wired— exec-class tools (bash/shell)
always delegate to `task gate`; exec evaluates both `edit` and `verify`
(the workflow has no first-class exec action) and is denied in PLAN.
Today OpenCode and Claude's manual proposal wire edit+exec (Claude
stays tier `experimental`: no live pilot confirms it yet); Devin and
Antigravity wire edit only and declare exec and SessionStart not-wired
(shell vocabulary unverified here). The OpenCode plugin keeps no fixed
allow-lists of its own: it forwards every action or tool that is neither
read-class nor a known host tool to the bridge and the single classifier
(`classifyHookTool`) decides; unclassified names fail closed (task
`1fdebdcd`). Reads and known host tools outside edit+exec (`question`,
`subagent`, `task`, todo, `skill`, `webfetch`, `websearch`) stay ungated
and are never blocked; only unknown names fail closed (MCP or custom
tools outside the known set fall to `other` and are denied fail-closed if
they reach the hook). Network use, MCP tools and host UI actions are not covered
classes (an unclassified non-read event that reaches the hook fails closed:
the gate never authorizes them) even with
edit+exec; this is not a sandbox, and the host's own permission posture
always still applies. SessionStart equivalents are context-only (no
permission decision) and post-tool counterparts record-only (never
enforcement): a tool that already ran is neither retroactively
authorized nor denied. Duplicating the ECC plugin `hooks.json` is
prohibited; no ECC hook authorizes by itself or repairs code in PLAN.
By path (verified live in smoke 541 and corrected in 552): when the
hook payload carries the edited path — Devin and Antigravity
`PreToolUse` (`tool_input.file_path` and known variants), OpenCode
`permission.evaluate` (`resources`) and `execute.before`
(`input.filePath`) — the bridge passes it to `task gate --path` and the
gate denies fail-closed when the path escapes the project root, when
the task declares no writable scope, or when it falls outside the
active task's declared scope. When the payload carries no recognizable
path — including Claude's manual proposal, whose shell wrapper does not
parse the hook's stdin — the decision degrades to the previous
behaviour: action and active task only, with no path discrimination.
That degradation is the declared behaviour for those cases, not a
containment guarantee. When the bridge can run, its decision is
fail-closed: any gate error becomes a native `block`/`deny`. In OpenCode
a gate `allow` does not weaken a pre-existing host `ask`; the host's
human approval still applies. Antigravity IDE does not install this hook
because that surface remains experimental.

### OpenCode: `permission.evaluate`, the `execute.before` fallback and the plugin API source

`permission.evaluate` is the primary surface the generated plugin tries
to register (`ctx.permission.hook('evaluate', …)`) and
`execute.before` is the compatibility fallback
(`ctx.tool.hook('execute.before', …)`) when the first does not exist or
its registration rejects. This repository cites no documented official
source for either surface: the [Sources](#sources) section lists, for
OpenCode, commands, agents, MCP and the V1/V2 migration source, but no
host plugins/permissions page, and the generated plugin carries no
citation of that API. What this repository does prove is our plugin's
behaviour against fabricated events in the gate suites — with the field
shapes observed in the pilot/smoke for `resources` and `input.filePath` —
and, for concrete surfaces such as the 2.3.2 `bash` event shape, the risk
reference states expressly that it was not verified against a live host
session. The 2026-12-29 revalidation with `opencode v2.6.7` on VantaDB
(self-run; `docs/internal/verification.md`, `.scopegrain/evidence/opencode-validation-2026-12-29.md`
in that project) proved merged configuration, `scopegrain-*` agents,
connected MCP and live `scopegrain_status`/`scopegrain_skills_status` calls,
but not hook registration, `event` mutability or that the host blocks when
`setup()` throws. Treat the stability of hook names and event fields as a
host surface not guaranteed by any source cited here. In `opencode v2.7.0`
observed on 2026-12-31 (`docs/internal/opencode-host-harden-validation.md`):
when a plugin throws during `setup()`, the host logs `WARN failed to load
plugin`, skips it and the session continues (plugin-startup fail-open); it is
not a hard block. The fail-closed guarantee therefore applies to the bridge
once the plugin is loaded (any unexpected decision or error denies), and the
operator must verify the installed state (`doctor`, `opencode-gate`) and that
the plugin loads in their build. Real `permission.evaluate`,
`tool.execute.before` and `session.hook("context")` hooks were observed on
`v2.7.0` with effective event mutation; `v2.6.7` and off Windows remain
pending.

### Tool-risk hold (opt-in)

The tool-risk hold (task 370) is enabled only explicitly, for OpenCode:

- Through the host API: `gateProposal(ctx, { host: 'opencode', toolRisk: {
  minRisk: 'medium'|'high'|'critical' } })`, `renderGateArtifacts(...,
  toolRisk)` and `buildActivation/prepareActivation/applyActivation(...,
  toolRisk)`.
- Through the CLI: `--min-risk medium|high|critical` on `host gate` and
  `host activate` (preview and `--apply`). The explicit flag maps to
  `toolRisk: { minRisk }`, wins over the project file, and an invalid value
  fails closed with `INVALID_ARGS` before planning writes.
- From the project: a `.scopegrain/policy/tool-risk.json` file with closed
  shape `{"schemaVersion":1,"minRisk":"medium|high|critical"}`. `host gate`
  and `host activate` read it when `--min-risk` is absent; an absent file
  leaves the hold disabled (`RISK_MIN_RISK = null`), a malformed file fails
  closed (`POLICY_MALFORMED`) and an explicit `toolRisk: null` disables it
  even when the file opts in. The installed bridge reflects `RISK_MIN_RISK`
  and byte parity with `host gate` is tested in
  `tests/security-wave-tool-risk.test.mjs`, including the `--min-risk` ->
  installed bridge wiring.

The hold is opt-in hardening: at medium/high it holds as `ask`, at critical
it denies, it records in `<paths.state>/gate-holds.jsonl` and release needs a
credential separate from the token that raised it.

On the primary surface, the handler translates the bridge decision
without losing `ask`: a `deny` sets `effect: 'deny'`, a gate `ask` sets
`effect: 'ask'` (require-gate tightens an `allow`, never weakens an
already-resolved host `deny`) and an `allow` leaves the host effect
untouched. On the `execute.before` fallback that translation does not
exist: the handler only lets an `allow` decision through and throws on
any other decision, `ask` included. That is, on the fallback an `ask`
(require-gate: "the operator needs to review") becomes a blocked call,
not a prompt: it fails closed, at the cost of contradicting the primary
surface's `ask` contract and of taking away the operator's chance to
approve that edit at the host prompt. Bridge errors reach that same
point as `deny` (the plugin's decision function converts a failed spawn
or an invalid output into `deny`), so on the fallback `ask`, `deny` and
evaluation error are indistinguishable to the operator: the edit does
not run. The recorded decision for this behaviour is to document it as
is, without changing the fallback code.

Decision log (task 553): every `task gate` evaluation — allowed,
denied, require-gate (recorded as `ask`) or evaluation error — is
appended as one JSON line to `<paths.state>/gate-decisions.jsonl`, with
the active task (id/slug or `null`), the host (the `--host` the bridge
passes), the action, the evaluated path when the payload carried one,
the decision, the reason and a chained hash (`prevHash`/`hash`). Writes
use the verified lock `gate-decisions.jsonl.lock` with brief retries
between concurrent bridge processes; when the policy document size or
1000 lines is crossed, the writer rotates the whole segment under the
same lock to `gate-decisions/archive/` (immutable segments, never
deleted by the harness: later archival or deletion is the operator's,
outside these declared paths). Read it through the existing surface
`memory list --log gate-decisions [--tail N]`; `doctor` (check
`gate-decisions`) verifies the closed schema and the full chain,
including archived segments. A recording failure never inverts the
decision: the result reports it as `decisionLog.recorded: false` with
its error and the computed decision still applies; failures where the
CLI never starts (bridge spawn/timeout) leave no line, because there
was no gate evaluation to record.

`host gate` separates what actually decides with two fields. `gateKind:
'executable'` means a hook invokes `task gate` and applies its verdict
(Devin, OpenCode, Antigravity App/CLI and Claude's manual proposal);
`gateKind: 'declarative'` means only host policy is declared (Codex,
`approval_policy = "on-request"`) and the gate is never consulted;
`gateKind: null` means no verified surface exists and no fragment is
emitted. `shell` (`'posix'` | `'cmd'` | `'powershell'` | `null`) identifies
the grammar the command was generated for: it is machine-local, not
portable across systems, and Claude's wrapper remaps every non-zero code
to 2 in both grammars. By default (platform inference) no PowerShell
variant is emitted —only `posix`/`cmd`—; with an explicit
`shell: 'powershell'`/`'pwsh'` the proposal does emit the PowerShell
variant, and a host on another shell must regenerate, not copy, the
wrapper.

Hook time budget: the hook declares `timeout: 15` s and the bridge limits
its own wait for `task gate` to 8 s, with a margin derived from the
template and checked at generation time (at least 2 s must remain for
process startup). The margin is the only real defence against a host kill:
a killed hook prints no decision and no wrapper can recover from that. On
top of it, the command adds a fail-closed fallback when node or the bridge
cannot start (non-zero code) and, in the POSIX grammar, also when the
bridge exits 0 without printing a decision; under `cmd` the fallback covers
launch failure only. The values are not changed lightly: raising the hook
`timeout` or lowering the bridge one requires measuring the real worst case
of `task gate` on the machine, not an estimate.

All of these files contain machine-local absolute paths. Keep them out
of version control. After moving the project or the installation, review
the destination: diverged dedicated bridges/plugins can be reconciled with
`update --reconcile --apply`; `.devin/hooks.v1.json` and
`.agents/hooks.json` are shared configuration and require a manual merge or
explicit owner replacement before rerunning `host activate --apply`.

Explicit model limits: the gate uses the project active task (or
`SCOPEGRAIN_TASK`) and is not bound to concurrent host sessions. It is
non-adversarial workflow control, not a security boundary: network, MCP,
host UI, tools outside the classes wired on each host (606/ADR 0008) and
self-modification of gate files remain outside its authority. The bridge fails closed when it can run and the
command includes a deny fallback for launch failures and, on POSIX, for a
bridge that prints no decision; an outer host kill timeout, disabled hooks
or a host that does not load the configuration remain host-dependent — the
margin between the hook deadline and the bridge deadline only lowers the
probability of a kill, it cannot become an absolute client-side guarantee.

Bridge hardening (task 643): two declared decisions close the
non-blocking optionals from the 552/554 review without changing the
semantics settled there. (1) Illegible stdin: the sender of JSON on
stdin is the Devin/Antigravity `PreToolUse` hook (the OpenCode plugin
always serializes JSON, and Claude's manual proposal never invokes the
bridge: its wrapper calls `task gate` without parsing stdin), so a
non-empty stdin that does not parse as JSON is malformed input, not a
legitimate shape: the bridge denies fail-closed with a legible reason,
without evaluating the gate and therefore with no line in the decision
log. Empty stdin (or whitespace-only, or a terminal) still means "no
payload" and degrades to the action/active-task-only decision declared
in 552. (2) Path excess: extraction no longer silently caps at 8. Every
extracted path is evaluated under one shared deadline (the same total
budget a single evaluation had); the strictest result wins and, if the
budget runs out mid-list, the call denies fail-closed instead of
approving the unevaluated tail. Accepted trade-off: a legitimate
multi-file edit completes when every path is in scope, at the cost of
one gate spawn per path; latency stays bounded inside the hook deadline.

## Activation And Recovery

Inspect the complete generated activation plan, source, destination,
version/surface and existing settings. Activation requires specific approval
for that fixture/project and any associated tools, models, network or cost.
Initialization does not install hooks/plugins by default
(`init --install-hooks` is the explicit consent that installs gate-only
artifacts), alter active host roots, grant auto-approval, register
external servers or start MCP.

`host manifest --project PATH --host NAME [--surface X]` produces the
per-host install manifest (spec-kit parity): every file activation would
generate, with sha256 and an ownership label — `whole` (harness-owned
file), `partial` (user file carrying a managed `SCOPEGRAIN` section) or
`shared` (host configuration: manual merge or a non-reconcilable create-only hook config). It is a
read-only preview artifact; writing or applying remains a separate
explicit step.

MCP configuration is machine-local. Relocation can leave absolute paths
pointing to the old project or installation; `doctor` reports that condition.
The `host-merge-targets` check also inspects every declared `merge`/`manual`
destination (`.mcp.json`, `.codex/config.toml`, `.devin/config.json`,
`opencode.jsonc`, `.vscode/mcp.json`, `.vscode/settings.json`,
`.cursor/mcp.json`,
`.roo/mcp.json`, `kilo.jsonc`, `.gemini/settings.json`, ...) and
verifies the merged `scopegrain` block is still
present and intact — a missing destination or a lost merge fails the check.
Rebinding requires review of the new destination, not silent replacement.
Resource restoration only recovers compatible missing canonical bytes; it
does not overwrite divergent files or reconnect a remote MCP service.

`uninstall` derives its deletion set from the current configuration, not
from the journal of what was generated. If the `hosts` set is narrowed
after `init`, the native proposals of the removed hosts, their root
entrypoints and any diverged artifact survive `uninstall --apply` and need
a manual second pass; task records are preserved by design. Measured in the
OpenCode pilot fixture on 2026-11-23: 235 files deleted, 103 directories
removed, 2 diverged artifacts reported as `leftBehind` and 532 stale
proposals that had to be removed by hand.

The portable CLI works without native registration. Its project-bound MCP
server is an optional stdio query surface, not a mutating remote executor.
See [onboarding](onboarding.md), [security](security.md) and
[verification](../internal/en/verification.md).

## Windows Parity

What is specific to Windows is resolved in shared pieces, not in literals
scattered across adapters:

- **User roots** (`src/hosts/home.mjs`): a single `HOST_HOME_ROOTS` table
  declares the documented global paths (`~/.claude`, `~/.codex`,
  `~/.config/opencode`, ...) in the canonical, platform-independent `~/...`
  form; `renderHostHome` spells them for the operator (`%USERPROFILE%\...` on
  win32, `~/...` elsewhere). On win32 the user directory resolves with
  precedence `USERPROFILE` > `HOMEDRIVE`+`HOMEPATH` > `HOME` (Git Bash/MSYS
  exports a POSIX-style `HOME` that win32 cannot open); on POSIX `HOME` wins.
  `env.home` remains the test seam.
- **Global destinations**: `isHostHomeToken` recognizes `~/x`, `~\x`,
  `%USERPROFILE%\x`, `$HOME/x`, `${HOME}/x` and `$env:USERPROFILE\x` (both
  separator styles, case-insensitive). A global destination is classified
  manual-only BEFORE canonicalization: without that recognition,
  `%USERPROFILE%/.claude/skills` is a valid project-relative path and
  activation could create that directory inside the project. Descriptors
  always keep `~/...`; only operator-facing text uses the platform form.
- **Path comparison**: win32 path identity goes through `portableKey` (the
  single comparison canonicalization: separators, `..`, casing). POSIX keeps
  byte-exact comparison.
- **Hook path rewriting**: `bridgeHookCommand`, `claudeGateCommand` and
  `claudeSessionStartCommand` quote every path as one token. The PowerShell
  grammar uses the call operator `&` with single-quoted literals (an embedded
  single quote doubles: `o'brien` -> `o''brien`; `$`, `%` and `"` stay
  literal) and `$LASTEXITCODE` for fail-closed. cmd.exe uses double quotes and
  rejects with a typed error what that grammar cannot quote safely (`"`, `%`,
  `!`, and a path ending in a backslash, because the backslash would escape
  the closing quote). JSON artifacts (`hooks.v1.json`, `hooks.json`,
  settings) are serialized with `JSON.stringify`, so backslashes and quotes
  survive parsing; tests compare the generated commands and execute them with
  real `pwsh`.
- **CRLF and BOM**: host configuration, hook and template reads decode with
  `src/hosts/host-text.mjs` (strict UTF-8, one leading BOM removed, CRLF left
  intact because JSON/TOML/JS tolerate it). Normalization is for parsing
  only: byte identity (manifest hashes, integrity digests, create-only
  comparison and cache verification) still sees the file exactly as stored,
  so a CRLF copy never silently passes as the pinned artifact.
- **Junctions and symlinks**: host paths reuse the existing containment
  (`resolveInside`/`assertNoSymlinkChain`, `mkdirpVerified`). A junction at a
  host root makes every preview destination a conflict and the apply is
  refused with a typed error; nothing is ever written through it.

Real limitations (there is no total parity):

- The ECC installer (`install.ps1`, `install.sh`) is neither executed nor
  replicated: it is untrusted content outside the frontier (560), and no ECC
  byte is installed from here.
- The PowerShell variant of the wrappers is emitted only on explicit request
  (`--shell powershell|pwsh`); platform inference on win32 yields the cmd.exe
  grammar, which is what a Devin/Antigravity hook receives by default. A host
  that runs hooks through another shell must regenerate, not copy.
- Doctor's AgentShield diagnostic stays byte-anchored: a
  `.claude/settings.json` with a UTF-8 BOM (PowerShell 5) is reported as an
  unscanned surface (conservative warning), never as a false clean scan.
- There is no WSL/MSYS path translation (`/mnt/c/...`, `/c/...`) to win32:
  the root precedence avoids depending on them, it does not convert them.
- The gate remains non-adversarial workflow control, not a sandbox, and the
  host matrix is frozen: this is platform work, not gate semantics.

## Native Pilots

Devin Local completed its pilot in a fresh real session on 2026-11-17 and
Antigravity App/CLI completed its own on 2026-11-19 (see Status above);
OpenCode V2 completed its own on 2026-11-23. Devin Cloud remains outside
the Devin pilot's scope. For every other selected
version/surface — Claude, Codex, the Antigravity IDE surface, the
provisional Hermes and the five tier-2b hosts — separately approve an
isolated pilot:
verify discovery and invocation, actual role tools and write denials,
unapproved MCP/network effects, delegation, interruption/resumption,
recovery without repeating effects and cleanup of only approved owned
configuration. Keep transcripts, actual versions, logs and full diffs.
Success on one host or surface does not validate another.

### Pilot validation procedure

Manual per host/surface. It is an owner action: execution requires a
real installed host and explicit approval of any associated tool,
model, network or cost.

1. **Isolated setup.** Fresh fixture project (not the development
   repo): `scopegrain init`, projected catalog, `host activate
   --host <H> [--surface S] --apply`. Record real versions of the host,
   the `node` runtime and the OS in the evidence.
2. **Discovery.** Fresh session of the real host: verify the
   skills/bridges appear without undocumented manual steps, the
   `scopegrain-` namespace does not collide with built-ins, and the MCP
   fragment loads the server (or stays disabled when the fragment says
   so).
3. **Invocation.** Run at least one `scopegrain-*` skill and one
   read-only MCP tool (e.g. `scopegrain_status`); verify output
   against the fixture state.
4. **Denials.** In a read-only role attempt one native write operation
   and one third-party MCP call: both must fail or request approval —
   document the real scope (native denial does not isolate external
   MCP effects, see the Antigravity pilot).
5. **Interruption and resumption.** Cut an operation mid-flight and
   resume: no repeated effects, no corrupt state.
6. **Cleanup.** Deactivate and remove only the approved fixture
   configuration; verify no traces remain in global host config.
7. **Evidence.** Keep the full transcript, diffs of written files,
   versions and logs. Record the result in this document (Status) with
   date — one host/surface validated in a real session (self-run) implies
   none of the others.

Validation criterion: all 7 steps executed with archived evidence.
Failure criterion: any unverified step leaves the host/surface as
"without pilot" — never "partially validated".

## Sources

The implementation contracts are
[native adapters](../../policy/native-adapters.json) and
[native variants](../../policy/native-variants.json).
Official sources consulted during the migration:

- Claude [skills](https://code.claude.com/docs/en/skills) and
  [subagents](https://code.claude.com/docs/en/sub-agents).
- Codex official [skill discovery](https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs)
  and [role loader](https://github.com/openai/codex/blob/main/codex-rs/agent-roles/src/loader.rs).
- OpenCode [commands](https://opencode.ai/docs/commands/),
  [agents](https://opencode.ai/docs/agents/),
  [MCP](https://opencode.ai/docs/mcp-servers/) and
  [versioned migration source](https://github.com/anomalyco/opencode/blob/v2.1.2/services/www/src/docs/content/migrate-v1.mdx).
- Devin [skills](https://docs.devin.ai/cli/extensibility/skills/creating-skills.md),
  [subagents](https://docs.devin.ai/cli/subagents.md) and
  [MCP](https://docs.devin.ai/cli/extensibility/mcp/configuration.md).
- Antigravity [skills](https://antigravity.google/docs/skills),
  [subagents](https://antigravity.google/docs/subagents),
  [MCP](https://antigravity.google/docs/mcp) and
  [IDE workflows](https://antigravity.google/docs/ide/workflows).
- Cline [skills](https://docs.cline.bot/customization/skills),
  [configuration layout](https://docs.cline.bot/getting-started/config),
  [rules](https://github.com/cline/cline/blob/main/docs/customization/cline-rules.mdx)
  and [MCP](https://github.com/cline/cline/blob/main/docs/mcp/mcp-overview.mdx).
- Roo Code [skills](https://github.com/RooCodeInc/Roo-Code/blob/main/apps/docs/docs/features/skills.mdx),
  [custom instructions/AGENTS.md and rules](https://github.com/RooCodeInc/Roo-Code/blob/main/apps/docs/docs/features/custom-instructions.md),
  [slash commands](https://github.com/RooCodeInc/Roo-Code/pull/6263) and
  [project MCP](https://roocodeinc.github.io/Roo-Code/features/mcp/using-mcp-in-roo/).
- Kilo Code [skills](https://kilo.ai/docs/customize/skills),
  [workflows/slash commands](https://kilo.ai/docs/customize/workflows),
  [custom modes/agents](https://kilo.ai/docs/customize/custom-modes),
  [subagents](https://kilo.ai/docs/customize/custom-subagents),
  [rules](https://kilo.ai/docs/customize/custom-rules),
  [AGENTS.md](https://kilo.ai/docs/customize/agents-md) and
  [MCP](https://kilo.ai/docs/automate/mcp/using-in-kilo-code).
- Gemini CLI [skills](https://geminicli.com/docs/cli/using-agent-skills/),
  [TOML commands](https://geminicli.com/docs/cli/custom-commands/),
  [GEMINI.md/context](https://geminicli.com/docs/cli/gemini-md/) and
  [MCP](https://geminicli.com/docs/tools/mcp-server/).
- Windsurf [skills and customization surface](https://docs.windsurf.com/windsurf/cascade/skills.md)
  and [config import in Devin CLI](https://docs.devin.ai/cli/reference/configuration/read-config-from).
- Hermes Agent [configuration](https://hermes-agent.nousresearch.com/docs/user-guide/configuration),
  [MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp),
  [skills](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills)
  and [MCP config reference](https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference)
  — consulted for the provisional proposal; not verified against a live
  install.

## Host-root hygiene and doctor checks

Project-local host roots (`.opencode/skills`, `.opencode/agents`,
`.opencode/commands`, `.opencode/opencode.json`, `.agents/`, `.claude/`,
`.devin/`, `.codex/`) are machine-local generated output from the catalog and
policy, not versioned source: `.gitignore` excludes them and they are
regenerated with `scopegrain host activate --project . --host <name> --apply`
after moving the project or updating the catalog. Do not copy stale roots
across hosts or version tooling commands carrying personal paths.

The `host-roots` doctor check (read-only) scans those roots: files that do
not belong to any configured activation plan are reported as a warning
(stale copies or tooling files), while an absolute personal path outside the
project (for example `C:\\Users\\<user>\\AppData\\...` or
`/home/<user>/...`) is a blocking failure naming the file; the fix is to
remove it and regenerate with `host activate`. An unknown file without
personal paths does not block.

The `opencode-readonly-agents` check verifies that every applied read-only
agent under `.opencode/agents/scopegrain-<role>.md` keeps
`mode: subagent` and covers the 30 `readOnlyMcpDeny` actions declared for
OpenCode v2 in `policy/native-variants.json`. An applied agent with stale
deny frontmatter (only edit/shell/subagent) fails until regenerated with
`scopegrain host activate --project . --host opencode --apply`.

The `opencode-gate` check exposes whether the optional OpenCode gate is
installed: both project-local artifacts present
(`.opencode/plugins/scopegrain-gate.js` and `.opencode/scopegrain-gate-bridge.mjs`)
report `installed: true`, `status: "installed"`; one missing is `partial`
(non-blocking warning with `fix`) and none is an informational
`not-installed` (`ok: true`, doctor does not block) with the install command
`scopegrain host activate --project . --host opencode --gate-only --apply`.
The CLI fallback `scopegrain context` exposes the same state at
`hostGates.opencode` (`configured`, `installed`, `status`, `files`, `missing`,
`installCommand`); doctor and context are read-only and never install or
repair the gate. In this repository's curated projection the gate is not
installed: doctor reports `not-installed` (optional) while the read-only
agents do carry the full `readOnlyMcpDeny` list.

OpenCode activates MCP by default by writing the project-local
`.opencode/opencode.json` (`mcp.servers.scopegrain` with `disabled: false`);
root `opencode.jsonc` remains only an optional manual-merge route. Only the
skills selected by the workspace catalog/profile are projected into
`.opencode/skills` (an applied root can be a partial subset, e.g. 44 of 323
entries until regenerated); the canonical source is the catalog snapshot and
`scopegrain_skills_search`.
