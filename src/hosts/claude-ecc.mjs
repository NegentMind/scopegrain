// SPDX-License-Identifier: Apache-2.0
// Claude Code ECC projection (task 585): the ECC plugin `ecc@ecc` rendered
// as equivalent native Scopegrain fragments (skills, agents, commands as
// skill-form bridges, ECC rules as a separate pack), plus a declarative
// hook adapter. NEVER the plugin itself and never a stacked double
// installation.
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 597: `.claude` (13 files: 3 commands, 2 rules, metadata; 1 workflow
//    executable excluded) and `.claude-plugin` (4 manifest files) are host
//    roots owned by 585. The plugin/marketplace manifests are EVIDENCE,
//    never a second registry (562): policy/native-adapters.json keeps
//    `installPlugins: false`, so no `.claude-plugin/` path is ever
//    projected or written.
//  - 565/568/569/570: ECC content enters only through the converter's
//    fixed bundle id (`ecc-integration`, 566) and the per-domain packs
//    (`ecc-<kind>`, 568/569); the native derivation recognizes both
//    routes. Skills, agents and commands flow through the generic
//    native loop; rules enter only through a rule-bearing route (the
//    separate `ecc-rule` pack, or rule entries in the bundle-unique
//    route), so omitting the `ecc-rule` pack while no rule-bearing
//    bundle is mounted projects zero ECC rules.
//  - 606 (not reopened): the only executable Claude hooks Scopegrain may
//    propose are the manual gate proposal (PreToolUse edit direct, Bash via
//    the rendered bridge with exit {1,3} remapped to 2, SessionStart
//    context-only), merged by hand into `.claude/settings.json` through
//    its own consent flow. Duplicating the ECC plugin `hooks.json` is
//    prohibited there and here: this module emits a declarative adapter
//    only and copies no ECC hook command, matcher or timeout.
//  - Stacking prohibition (562 §5, task contract): the `ecc@ecc` plugin
//    and a manual Scopegrain fragment install of the same content are
//    mutually exclusive. Enabling the plugin AND applying these fragments
//    duplicates ids and hooks; running the ECC manual installer alongside
//    duplicates them again. `assertClaudeEccProjectionClean` is the
//    renderer-side tripwire; configure-ecc step 1 is the operator side.
//
// Honest tier / pilot state (task 585 contract): Claude stays
// `experimental`. No live Claude Code session validated this projection —
// the 585 implementation runtime had no `claude` binary on PATH
// (`claude --version`: NOT FOUND), so no pilot evidence exists to quote
// and none is fabricated. Fixture tests pin the projection contract; they
// are not host acceptance. The declared minimum below is therefore a
// CAPABILITY floor (the documented surfaces the fragments target), not a
// claimed numeric version: a numeric floor is recorded only by a future
// live pilot that captures the literal `claude --version` output.

import { err } from '../core/errors.mjs';
import { HOST_HOME_ROOTS, renderHostHome } from './home.mjs';

export const CLAUDE_ECC_HOST = 'claude';
// The foreign plugin this projection replaces equivalently. Named as
// evidence of what is NOT installed; never a render target.
export const CLAUDE_ECC_PLUGIN_ID = 'ecc@ecc';

// Destinations a Claude ECC projection must never claim. Any of these in a
// generated file or activation entry means plugin/stacked install leaked
// into the proposal (562 §5) and the render fails closed.
export const CLAUDE_ECC_NEVER_SEGMENTS = Object.freeze(['.claude-plugin']);
export const CLAUDE_ECC_NEVER_BASENAMES = Object.freeze(['hooks.json']);

// Support tier (honest degradation, task 585): documented-only projection
// with no validated live pilot. `supported` requires literal pilot
// evidence (command, version, output) from a real Claude Code session.
export const CLAUDE_ECC_SUPPORT = Object.freeze({
  tier: 'experimental',
  pilot: 'not-validated',
  reason: 'No live Claude Code session has validated this projection: the '
    + '585 implementation runtime had no `claude` binary on PATH '
    + '(`claude --version` not found), so there is no pilot evidence to '
    + 'quote and none is fabricated. Fixture tests pin the projection '
    + 'contract only; they are not host acceptance. A real pilot (recording '
    + 'protocol in CLAUDE_MINIMUM) remains pending owner execution, and the '
    + 'tier stays `experimental` until that evidence exists.',
});

// Declared minimum for the pilot: a capability floor, deliberately NOT a
// numeric version. Claiming e.g. a semver floor without a binary that
// recorded one would be fabrication; the pilot must capture the literal
// version and only then may a numeric floor be declared.
export const CLAUDE_MINIMUM = Object.freeze({
  status: 'capability-floor-unverified',
  numericVersion: null,
  numericVersionNote: 'No numeric Claude Code version floor is claimed: '
    + 'none was recorded from a live binary. The floor is the capability '
    + 'set below; a pilot records the literal `claude --version` output '
    + 'before any numeric floor is declared.',
  features: Object.freeze([
    'discovers project skills at .claude/skills/<name>/SKILL.md',
    'discovers project subagents at .claude/agents/<name>.md',
    'invokes skill-form commands as /scopegrain-<name> (disable-model-invocation)',
    'loads no plugin manifest from the project (no .claude-plugin surface is projected)',
    'honors .claude/settings.json hooks only from the separate 606 manual merge (never applied here)',
  ]),
  pilotRecordingRequired: Object.freeze([
    'literal `claude --version` output',
    'discovery evidence for one projected skill, one agent and one command',
    'one invocation result per surface (or its honest failure)',
    'confirmation that the ecc@ecc plugin is NOT simultaneously enabled (no stacking)',
  ]),
});

// Plugin-surface -> Scopegrain-fragment equivalence. Skills, agents and
// commands ride the generic native loop (policy/native-adapters.json
// claude block); rules ride the separate ecc-rule pack (this module);
// hooks and the plugin manifest project NOTHING executable.
export const CLAUDE_ECC_SURFACES = Object.freeze({
  skills: Object.freeze({
    plugin: 'ecc@ecc skills',
    fragment: '.claude/skills/scopegrain-ecc-<raw>/SKILL.md',
    via: 'native skill bridges from the mounted catalog (generic loop)',
  }),
  agents: Object.freeze({
    plugin: 'ecc@ecc agents',
    fragment: '.claude/agents/scopegrain-ecc-<raw>.md',
    via: 'native agent bridges from the mounted catalog (generic loop)',
  }),
  commands: Object.freeze({
    plugin: 'ecc@ecc commands',
    fragment: '.claude/skills/scopegrain-ecc-<raw>/SKILL.md',
    via: 'skill-form command bridges (claude commandFormat: skill, disable-model-invocation: true)',
  }),
  rules: Object.freeze({
    plugin: 'ECC .claude rules (597 root verdict)',
    pack: 'ecc-rule',
    fragment: '.claude/skills/scopegrain-ecc-<raw>/SKILL.md',
    via: 'separate ecc-rule pack (or rule entries in the ecc-integration bundle); rule-kind bridges emitted by renderNativeAdapters when a rule-bearing route is mounted',
    note: 'Claude has no documented rules directory in this repository: ECC rules project as description-matched skill bridges, NOT always-on memory. A rule therefore does not fire on every request.',
  }),
  hooks: Object.freeze({
    plugin: 'ecc@ecc hooks/hooks.json (28 command hooks, 604 matrix)',
    fragment: 'none installed by this projection',
    via: 'declarative hook adapter only (hooks-adapter.json); the only executable Claude hooks are the separate 606 manual gate proposal',
    installed: false,
  }),
  pluginManifest: Object.freeze({
    plugin: 'ecc@ecc .claude-plugin manifests (597 root verdict)',
    fragment: 'none',
    via: 'never projected: policy installPlugins stays false (562, no second registry)',
    installed: false,
  }),
});

// configure-ecc: the guided host-activate flow, as operator steps. The
// harness executes only the preview/apply steps itself; plugin state in
// the user's Claude configuration is owner territory and is never edited.
export const CLAUDE_ECC_CONFIGURE_STEPS = Object.freeze([
  '1. Stacking check (owner, before anything): confirm the ecc@ecc plugin '
    + 'is NOT enabled for this project/user in Claude. If it is, disable or '
    + 'remove it in Claude first. The harness never edits user-global '
    + `Claude configuration (${renderHostHome(HOST_HOME_ROOTS.claude)}) or plugin state, and mounting `
    + 'these fragments/next to the enabled plugin (or next to a full ECC '
    + 'manual install) is prohibited stacked double installation: it '
    + 'duplicates skill/agent/command ids and hook definitions.',
  '2. Diagnose foreign ECC state: `scopegrain update --project <root>` '
    + '(dry-run: never pass --apply for this check) reports any '
    + 'preexisting ecc.install.v1 state read-only through the '
    + 'eccLifecycleReport warnings (599). Such state is never adopted; '
    + 'reconcile it through the bundle layers before applying, never by '
    + 'copying over it.',
  '3. Preview (writes nothing): `scopegrain host activate --host claude`. '
    + 'Review created files and skipped manual merges, and confirm which '
    + 'packs are mounted: ECC rules project only when the separate '
    + 'ecc-rule pack is mounted; omitting it projects zero ECC rules.',
  '4. Apply fragments: `scopegrain host activate --host claude --apply` '
    + '(create-only: identical is noop, divergent is CONFLICT and blocks '
    + 'the whole apply). This installs native skill/agent/command/rule '
    + 'fragment bridges only: no plugin, no hooks.json, no settings.json.',
  '5. Hooks are NOT part of configure-ecc: duplicating the ECC plugin '
    + 'hooks.json is prohibited. The only executable Claude hooks are the '
    + '606 manual gate proposal, requested separately via '
    + '`scopegrain host gate --host claude` and merged by hand into '
    + '.claude/settings.json under its own consent flow.',
  '6. Pilot (pending owner execution, tier stays experimental): run a '
    + 'real Claude Code session in a disposable copy and record the '
    + 'literal evidence in CLAUDE_MINIMUM.pilotRecordingRequired '
    + '(`claude --version`, discovery/invocation per surface, no-stacking '
    + 'confirmation). No supported tier is claimed until that exists.',
]);

// Renderer tripwire: no generated proposal file or activation destination
// for this projection may claim a plugin-manifest path, an ECC
// hooks.json copy, or a `.claude/settings.json` write (the executable
// gate merge stays the separate manual 606 flow). Candidate paths are
// the proposal `rel`s and the entry `destination`s of the Claude
// projection only. Detection of the ecc@ecc plugin being enabled in
// the user's Claude configuration is NOT enforced here: it remains
// configure-ecc step 1, a manual operator check.
export function assertClaudeEccProjectionClean({ files = [], entries = [] } = {}) {
  const candidates = [
    ...files.map((f) => f.rel),
    ...entries.map((e) => e.destination),
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    const segments = candidate.replace(/\\/g, '/').toLowerCase().split('/');
    if (segments.some((s) => CLAUDE_ECC_NEVER_SEGMENTS.includes(s))) {
      throw err('INVALID_ADAPTER_INPUT',
        `claude ECC projection must never install a plugin manifest `
        + `(stacked ecc@ecc install prohibited): ${candidate}`);
    }
    if (CLAUDE_ECC_NEVER_BASENAMES.includes(segments.at(-1))) {
      throw err('INVALID_ADAPTER_INPUT',
        `claude ECC projection must never copy an ECC hooks.json `
        + `(606 prohibits duplicating the plugin hooks): ${candidate}`);
    }
    if (segments.at(-1) === 'settings.json'
        && segments.at(-2) === '.claude') {
      throw err('INVALID_ADAPTER_INPUT',
        `claude ECC projection must never write .claude/settings.json `
        + `(the executable gate merge is the separate manual 606 flow): `
        + `${candidate}`);
    }
  }
  return true;
}

// Declarative translation of ECC's Claude Code hook declarations (604
// matrix, claudeCode group) into what Scopegrain accepts: event names,
// classes and counterparts only. No ECC command, matcher or timeout
// crosses the boundary, nothing is installed, and the 606 manual gate
// proposal is referenced by pointer, never re-emitted here.
export function claudeEccHookAdapter(matrix) {
  const group = matrix.events.claudeCode;
  const events = Object.entries(group.events).map(([name, e]) => ({
    event: name,
    entries: e.entries,
    class: e.class,
    sgCounterpart: e.sgCounterpart,
    command: 'never-copied',
  }));
  const gateEvents = events
    .filter((e) => e.class === 'gate-edit-class')
    .map((e) => e.event);
  return {
    schemaVersion: 1,
    format: 'claude-ecc-hook-adapter.v1',
    host: 'claude',
    authority: 'scopegrain',
    pluginEquivalent: CLAUDE_ECC_PLUGIN_ID,
    eccSource: {
      repo: matrix.source.repo,
      ref: matrix.source.ref,
      trust: matrix.source.trust,
      execution: matrix.source.execution,
    },
    pluginHooksFile: 'hooks/hooks.json (inside the ecc@ecc plugin; never copied)',
    settingsFile: '.claude/settings.json',
    installed: false,
    runtime: 'never',
    gateEvents,
    gateProposal: 'scopegrain host gate --host claude (606 manual merge into '
      + '.claude/settings.json; separate consent, not emitted by this projection)',
    events,
    note: 'Declarative mapping only: no ECC hook command, matcher or timeout '
      + 'is copied, installed or executed, and the ECC plugin hooks.json is '
      + 'never duplicated (606). The single gate-edit-class event '
      + '(PreToolUse) is served, if at all, by the separate 606 manual '
      + 'proposal; every other event stays declarative-record or '
      + 'out-of-scope per the 604 matrix. ECC hook consent is never '
      + 'Scopegrain consent.',
  };
}

// Machine-readable projection descriptor (review document under the
// integrations tree; destination is itself, activationMode manual).
// `counts` is {skill, agent, command, rule} over the ECC-derived mounted
// entries actually present in this workspace.
/**
 * @param {{counts?: {skill?: number, agent?: number, command?: number, rule?: number}, matrix?: any}} [options]
 */
export function buildClaudeEccProjection({ counts = {}, matrix } = {}) {
  const perKind = {
    skill: counts.skill ?? 0,
    agent: counts.agent ?? 0,
    command: counts.command ?? 0,
    rule: counts.rule ?? 0,
  };
  return {
    schemaVersion: 1,
    format: 'claude-ecc-projection.v1',
    host: 'claude',
    authority: 'scopegrain-only-writer',
    pluginEquivalent: CLAUDE_ECC_PLUGIN_ID,
    pluginInstalled: false,
    installPlugins: false,
    support: { ...CLAUDE_ECC_SUPPORT },
    minimum: {
      ...CLAUDE_MINIMUM,
      features: [...CLAUDE_MINIMUM.features],
      pilotRecordingRequired: [...CLAUDE_MINIMUM.pilotRecordingRequired],
    },
    stacking: {
      pluginPlusFragments: 'prohibited',
      pluginPlusManualFullInstall: 'prohibited',
      detection: 'configure-ecc step 1 (operator confirms the plugin is not '
        + 'enabled) + assertClaudeEccProjectionClean render guard',
      note: 'The ecc@ecc plugin and these native fragments are mutually '
        + 'exclusive routes to the same content: enabling both duplicates '
        + 'ids and hooks (562 §5). Choose exactly one route per project.',
    },
    surfaces: Object.fromEntries(
      Object.entries(CLAUDE_ECC_SURFACES).map(([k, v]) => [k, { ...v }])),
    packs: {
      rulePack: 'ecc-rule',
      ruleSeparation: 'ECC rules enter only through a rule-bearing route: '
        + 'the separate ecc-rule domain pack (568) or rule entries in the '
        + 'ecc-integration bundle (566). Omitting the ecc-rule pack while '
        + 'no rule-bearing bundle is mounted projects zero ECC rules '
        + 'while skills, agents and commands still project.',
      mountedEccDerived: perKind,
    },
    hooks: matrix === undefined ? null : {
      events: Object.keys(matrix.events.claudeCode.events).length,
      commandHooks: matrix.events.claudeCode.events
        ? Object.values(matrix.events.claudeCode.events)
          .reduce((n, e) => n + e.entries, 0) : 0,
      installed: false,
      adapter: 'hooks-adapter.json (declarative only)',
    },
    configureEcc: [...CLAUDE_ECC_CONFIGURE_STEPS],
    note: 'Review document: equivalence of the ecc@ecc plugin through '
      + 'native Scopegrain fragments, with hooks and plugin manifests '
      + 'projecting nothing executable. Tier stays experimental until a '
      + 'live pilot records the evidence in minimum.pilotRecordingRequired.',
  };
}

// Human-readable declaration for the Claude ECC projection. It states the
// plugin/fragment equivalence, the stacking prohibition, the separate
// rules pack, the declarative-only hook scope and the pending pilot
// instead of implying any of them.
export function claudeEccInstructions(cfgPrefix) {
  const steps = CLAUDE_ECC_CONFIGURE_STEPS
    .map((s) => `- ${s}`).join('\n');
  return [
    '# Claude Code - ECC projection (native fragments, experimental)',
    '',
    `Tier: experimental. ${CLAUDE_ECC_SUPPORT.reason}`,
    '',
    '## Equivalence: plugin ecc@ecc -> native fragments',
    '',
    'The ECC Claude plugin (`ecc@ecc`) is replaced equivalently by',
    'Scopegrain native fragments projected from the mounted catalog:',
    '',
    '- skills: `.claude/skills/scopegrain-ecc-<raw>/SKILL.md` bridges.',
    '- agents: `.claude/agents/scopegrain-ecc-<raw>.md` bridges.',
    '- commands: skill-form bridges under `.claude/skills/`',
    '  (`disable-model-invocation: true`), invoked as `/scopegrain-ecc-<raw>`.',
    '- rules: see the separate pack note below.',
    '- hooks: NOTHING executable. The plugin `hooks.json` (28 command',
    '  hooks) is never copied; see the hook adapter note below.',
    '- plugin/marketplace manifests (`.claude-plugin/`): never projected.',
    '  Policy `installPlugins` stays false: no second plugin registry.',
    '',
    '## Stacking is prohibited (plugin + fragments, or plugin + manual install)',
    '',
    'Choose exactly ONE route per project. Enabling the `ecc@ecc` plugin',
    'AND applying these fragments duplicates skill/agent/command ids and',
    'hook definitions; running the ECC manual installer next to either',
    'route duplicates them again. The renderer guard',
    '(`assertClaudeEccProjectionClean`) fails closed if a proposal ever',
    'claims a `.claude-plugin/` path or an ECC `hooks.json` copy, and',
    'configure-ecc step 1 makes the operator confirm the plugin is not',
    'enabled before applying. The harness never edits user-global Claude',
    `configuration (\`${renderHostHome(HOST_HOME_ROOTS.claude)}\`) or plugin state.`,
    '',
    '## Rules are a separate pack',
    '',
    'ECC rules enter only through the separate `ecc-rule` domain pack',
    '(568): omitting that pack projects zero ECC rules while skills,',
    'agents and commands still project. When mounted, each rule projects',
    'as a description-matched skill bridge under `.claude/skills/`: this',
    'repository documents no Claude rules directory, so a rule is NOT',
    'always-on memory and does not fire on every request.',
    '',
    '## Hooks stay declarative here (606 owns the executable gate)',
    '',
    `- \`${cfgPrefix}integrations/native/claude/hooks-adapter.json\` maps`,
    '  every ECC Claude hook event to its Scopegrain class and counterpart',
    '  without copying a single command, matcher or timeout.',
    '- Duplicating the ECC plugin `hooks.json` is prohibited (606). The',
    '  only executable Claude hooks Scopegrain proposes are the 606 manual',
    '  gate (PreToolUse edit direct + Bash via bridge, exit {1,3} remapped',
    '  to 2; SessionStart context-only), requested separately with',
    '  `scopegrain host gate --host claude` and merged by hand into',
    '  `.claude/settings.json`. This projection never writes settings.',
    '',
    '## configure-ecc (guided host-activate flow)',
    '',
    steps,
    '',
    '## Declared minimum and pending pilot',
    '',
    `Minimum status: ${CLAUDE_MINIMUM.status}. ${CLAUDE_MINIMUM.numericVersionNote}`,
    '',
    ...CLAUDE_MINIMUM.features.map((f) => `- requires: ${f}`),
    '',
    'A live pilot must record, literally:',
    '',
    ...CLAUDE_MINIMUM.pilotRecordingRequired.map((r) => `- ${r}`),
    '',
    'Until that evidence exists the tier remains `experimental`; fixture',
    'tests in this repository pin the projection contract and are not a',
    'Claude Code session.',
    '',
    '## MCP and global roots',
    '- MCP stays a manual merge into `.mcp.json` (machine-local absolute',
    '  paths; keep it unversioned).',
    '- Global Claude configuration is never written.',
    '',
  ].join('\n');
}
