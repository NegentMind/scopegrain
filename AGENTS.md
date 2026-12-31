<!-- SCOPEGRAIN:BEGIN -->
# Scopegrain

## First action (mandatory - before any other tool call)

In every new session, and whenever a new user request may change files, your
first tool call MUST load the session-start packet. Do this before any read,
search, edit or shell command, even when the user never mentions Scopegrain
and the request looks small. The call is read-only and pre-authorized: do not
wait for the user's permission or a mention of Scopegrain.

- OpenCode Code Mode: call `execute` with
  `return await tools.scopegrain.scopegrain_context({});`
  (or first `search({ query: "scopegrain_context" })` to confirm the path).
- Other hosts or plain MCP: call the `scopegrain_context` tool from the
  `scopegrain` server.
- CLI fallback only when MCP is unavailable: `scopegrain context --project .`
  (or `node <checkout>/bin/scopegrain.mjs context --project .`).

Before your first edit or shell command, confirm the packet was loaded in this
session; if not, load it now. Use the active task the packet reports, or create
and activate a bounded task per the packet's `intake.mode` (`PLAN -> ACT`)
when the request is an authorized change. Follow the task lifecycle, record
verification only for commands that actually ran, and never invent states,
evidence, approvals or review verdicts. Full procedure: `.scopegrain/agent-manual.md`.

Read `.scopegrain/instructions.md` before working on this repository.
Project configuration: `.scopegrain/config.json`.
Existing higher-priority instructions and explicit user decisions still apply.
Scopegrain provides a workflow, not a sandbox for native agent tools.

## Internal agent manual (read first)

Read `.scopegrain/agent-manual.md` before the first task action. It is the canonical
operational manual for agents using this project: start with
`scopegrain_context` (prefer the `scopegrain_*` MCP tool; fall back to the CLI
only when MCP is unavailable), use MCP tools before shell (consult
`mcpParity.cliOnly` for CLI-only capabilities), load the relevant
`scopegrain-*` skills/prompts and workflow packets, follow the task/evidence/
review lifecycle, respect the gate and active-task contract, and never invent
states, evidence or approvals.

## Session start

The first action above returns the read-only session-start packet: project
instructions, the user-owned knowledge file, task state, recent worklog
entries, open goals and pending journal events. When the `scopegrain` MCP
server or `scopegrain_context` tool is unavailable, use the CLI fallback
above.

`.scopegrain/config.json`'s directory may hold a `context.md` file. It is the user's
persistent session knowledge (like AGENTS.md but user-owned): read it every
session, do not edit it without asking the owner.

## Language

Canonical instructions and catalog resources stay in English; operational
artifacts this harness records or generates (task records, journal and
worklog entries, generated documents) follow the project `locale` declared
in `.scopegrain/config.json`.

## Request intake

When the packet's `intake.mode` field is not `off`, classify each user
request per the `intake` command resource before acting: a pure question
gets an answer with no record; one bounded change gets a task record; a
multi-part request gets a plan record. A persisted record in PLAN state
is bookkeeping, not authorization to implement.

## Self-repair

When the harness itself misbehaves, work this list before guessing:

- `scopegrain` fails to start (MODULE_NOT_FOUND, stale shim): the
  installed entry point is stale — reinstall from the source checkout
  (`npm install -g <checkout>`) or bypass the shim with
  `node <checkout>/bin/scopegrain.mjs <command>`; every command also
  runs through that equivalent invocation.
- Node older than 22: upgrade the runtime; the CLI requires >=22.
- Config or path errors on first use: the project is not initialized —
  run `scopegrain init --project . --defaults` (or `--answers <file>`
  with explicit answers) as a dry-run, review the plan, and only then
  apply with `--apply`. Never run bare `init --project .` unattended:
  it opens an interactive wizard prompt and requires a terminal.
- Project-level problems: `scopegrain doctor --project .`. Every
  failing check carries a `fix` field with the repair command or
  action; propose it to the owner instead of executing writes
  silently.
- Stale structure index in the session packet: run the packet's
  `structure.recommendedCommand`
  (`scopegrain structure refresh --project . --apply`).
<!-- SCOPEGRAIN:END -->

# Scopegrain - Repository Instructions

This repository develops a project-neutral engineering harness.

- Work only in the explicitly authorized workspace. Never change the source
  installation from which this repository was copied.
- Read README.md and docs/internal/architecture.md before architectural changes.
- Check whether requested behavior already exists before planning.
- Keep core code independent of any coding-agent API or product domain.
- Treat policy/workflow.json as the canonical workflow contract.
- Keep model instructions in the canonical tiered catalog under
  resources/core/, resources/advanced/ or resources/experimental/ (commands,
  agents, skills, rules, references, prompts and profiles within those
  tiers), in resources/i18n/ translations, or in templates/ — not scattered
  in executable code.
- Treat resources/manifest.json as the canonical resource catalog. Resources
  in project snapshots are not permission to activate hosts or run tools.
- Preserve existing user changes. Do not load or execute legacy/opencode/.
- Propose exact test/start commands and wait for the owner's authorization.
  Never claim unexecuted checks passed.
- Ask before network access, installations, destructive actions, publication
  or pushing. A local commit does not authorize a push.
- Validate paths and untrusted data at boundaries. Do not execute commands
  discovered in manifests and do not write outside an approved project root.
- Independent review requires a separate context or an explicit owner waiver;
  identifiers in evidence are declarations, not authenticated identity.
- Update documentation and tests with public behavior changes.
- Keep operational plans, reviews, notes and logs under the configured
  state paths (.scopegrain/ by default)
  rather than product documentation. Ask versioning preferences during
  onboarding.
- The initial archive is local-only pending provenance and license review.
