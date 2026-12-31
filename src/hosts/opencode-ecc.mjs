// SPDX-License-Identifier: Apache-2.0
// OpenCode ECC adapter (task 588).
//
// ECC content enters only through the converter's fixed bundle id
// (562/566, see hosts/ecc.mjs): an entry is ECC-derived exactly when its
// mounted `bundle` is that id. The generic native loop already projects
// ECC skills, commands and agents onto the documented OpenCode surfaces
// (.opencode/skills, .opencode/commands, .opencode/agents) under the one
// policy namespace (`scopegrain-` + catalog id: bare converter ids stay
// bare, colliding pieces carry the converter's `ecc-` prefix, so SG keeps
// `architect` and ECC ships `ecc-architect` - 565 P1/P4). What was missing
// is the ECC-specific layer: an explicit, reviewable declaration of which
// kinds project, which skill root wins when several hosts are activated in
// one project, how subagent names stay distinct, and which ECC kinds have
// no documented OpenCode surface and therefore never project. That is what
// this module renders - a declarative descriptor (manual activation, never
// applied) plus operator instructions. It copies no ECC executable: ECC
// plugins, tools and hooks stay classified-and-reported (560a), and the
// Scopegrain gate plugin (task 606) remains the only plugin surface.
import { err } from '../core/errors.mjs';

// Project skill roots in host precedence order (docs/native-hosts.md,
// measured 2026-11-23): OpenCode indexes .claude/skills and .agents/skills
// for compatibility and dedupes skills by name, with the project
// .opencode/skills copy winning. SG hosts that share .agents/skills
// (codex, antigravity, copilot) therefore expose the same native skill
// names OpenCode projects; the .opencode copy replaces the loaded one.
export const OPENCODE_SKILL_ROOT_PRECEDENCE = Object.freeze([
  '.opencode/skills',
  '.agents/skills',
  '.claude/skills',
]);

// Documented OpenCode destinations per projected kind. `rule`, `prompt`,
// `reference` and `profile` have no documented native surface in the
// OpenCode host policy (policy/native-adapters.json): they stay catalog
// resources, reachable through the MCP catalog surface, and are declared
// as not projected instead of being silently dropped.
export const OPENCODE_ECC_PROJECTED_SURFACES = Object.freeze({
  skill: '.opencode/skills/<name>/SKILL.md',
  command: '.opencode/commands/<name>.md',
  agent: '.opencode/agents/<name>.md',
});

export const OPENCODE_ECC_NOT_PROJECTED_REASONS = Object.freeze({
  rule: 'no documented OpenCode rules surface; the ECC rule remains a '
    + 'catalog resource (activation `paths` globs stay inert data)',
  prompt: 'no documented OpenCode prompt-file surface; the ECC prompt '
    + 'remains a catalog resource',
  reference: 'no documented OpenCode reference surface; the ECC reference '
    + 'remains a catalog resource',
  profile: 'no documented OpenCode profile surface; the ECC profile '
    + 'remains a catalog resource',
});

// Destinations ECC-derived content may never target. `.opencode/tools/`
// holds executable tool implementations - ECC tools are TypeScript and are
// classified, never copied (560a). `.opencode/plugins/` is Scopegrain's
// gate-plugin surface (task 606 writes exactly
// `.opencode/plugins/scopegrain-gate.js`); an ECC-derived entry landing
// there would shadow or duplicate the gate wiring, so it is forbidden for
// ECC content even though the SG gate entry itself lives there.
export function opencodeEccForbiddenDestination(destination) {
  const d = String(destination).replace(/\\/g, '/').toLowerCase();
  if (d === '.opencode/tools' || d.startsWith('.opencode/tools/')) {
    return true;
  }
  if (d.startsWith('.opencode/plugins/')) return true;
  return false;
}

// Build the declarative ECC projection map for OpenCode. `entries` are the
// ECC-derived catalog entries with the activation destination the generic
// loop emitted for them (or null when none was emitted). Duplicate
// kind/id pairs and forbidden destinations fail closed: a projection map
// that lists the same subagent twice, or that points ECC content at the
// plugin/tool surfaces, must never render.
export function opencodeEccAdapter(entries) {
  if (!Array.isArray(entries)) {
    throw err('INVALID_ADAPTER_INPUT',
      'opencodeEccAdapter requires an entries array');
  }
  const seen = new Set();
  const projected = [];
  const notProjected = [];
  for (const e of entries) {
    if (e === null || typeof e !== 'object'
        || typeof e.kind !== 'string' || e.kind === ''
        || typeof e.id !== 'string' || e.id === '') {
      throw err('INVALID_ADAPTER_INPUT',
        'opencodeEccAdapter entries require kind and id strings');
    }
    const key = `${e.kind}/${e.id}`.toLowerCase();
    if (seen.has(key)) {
      throw err('INVALID_ADAPTER_INPUT',
        `opencodeEccAdapter duplicate ECC entry ${key}`);
    }
    seen.add(key);
    if (e.destination !== null && e.destination !== undefined) {
      if (typeof e.destination !== 'string' || e.destination === '') {
        throw err('INVALID_ADAPTER_INPUT',
          `opencodeEccAdapter entry ${key} has an invalid destination`);
      }
      if (opencodeEccForbiddenDestination(e.destination)) {
        throw err('INVALID_ADAPTER_INPUT',
          `opencodeEccAdapter entry ${key} targets forbidden destination `
          + `${e.destination} (ECC plugins/tools are never copied; the `
          + 'plugin surface belongs to the Scopegrain gate wiring)');
      }
      projected.push({
        kind: e.kind, id: e.id, destination: e.destination, projected: true,
      });
    } else {
      notProjected.push({
        kind: e.kind,
        id: e.id,
        projected: false,
        reason: OPENCODE_ECC_NOT_PROJECTED_REASONS[e.kind]
          ?? 'no documented OpenCode native surface for this kind; the '
            + 'entry remains a catalog resource',
      });
    }
  }
  const byKindId = (a, b) => {
    const ka = `${a.kind}/${a.id}`.toLowerCase();
    const kb = `${b.kind}/${b.id}`.toLowerCase();
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  };
  projected.sort(byKindId);
  notProjected.sort(byKindId);
  return {
    schemaVersion: 1,
    format: 'opencode-ecc-adapter.v1',
    host: 'opencode',
    authority: 'scopegrain',
    eccSource: {
      bundle: 'ecc-integration',
      execution: 'never',
    },
    installed: false,
    skillRootPrecedence: [...OPENCODE_SKILL_ROOT_PRECEDENCE],
    projectedSurfaces: { ...OPENCODE_ECC_PROJECTED_SURFACES },
    gatePlugin: {
      destination: '.opencode/plugins/scopegrain-gate.js',
      owner: 'scopegrain gate wiring (task 606)',
      eccPlugins: 'never-copied',
    },
    projected,
    notProjected,
    note: 'Declarative projection map only: skills, commands and agents '
      + 'project through the generic native loop under the scopegrain- '
      + 'namespace; kinds without a documented OpenCode surface are '
      + 'listed as not projected and remain catalog resources. No ECC '
      + 'plugin, tool, hook or installer is copied or executed, and the '
      + '606 gate plugin wiring is neither duplicated nor replaced.',
  };
}

// Human-readable declaration for the OpenCode ECC adapter proposal. It
// states the skill-root precedence, the subagent naming rule and the
// not-projected kinds instead of implying any of them.
export function opencodeEccInstructions(cfgPrefix) {
  return [
    '# OpenCode - ECC adapter (mounted ECC content)',
    '',
    'Tier: the OpenCode host tier stays `supported` (native pilot V2,',
    '2026-11-23). This ECC layer adds no new tier claim: it adapts',
    'already-mounted ECC catalog content to the existing OpenCode',
    'projection and declares what does not project.',
    '',
    '## Projected surfaces and naming',
    '- ECC-derived skills, commands and agents project through the',
    '  generic native loop under the one policy namespace',
    '  (`scopegrain-<catalog id>`): converter ids that collided with',
    '  Scopegrain carry the `ecc-` prefix (565), so Scopegrain keeps',
    '  `architect` (`scopegrain-architect`) and ECC ships',
    '  `ecc-architect` (`scopegrain-ecc-architect`) as distinct',
    '  subagents. Non-colliding ECC pieces keep their bare catalog id',
    '  under the same prefix. No two projected entries share a native',
    '  name within a surface; a collision fails closed before writing.',
    '- Agents emit as OpenCode V2 subagents (`mode: subagent`); the',
    '  read-only denial frontmatter applies only to the policy',
    '  read-only Scopegrain agent ids, never by name similarity to an',
    '  ECC agent.',
    '',
    '## Skill-root precedence',
    'OpenCode also indexes `.agents/skills` and `.claude/skills` for',
    'compatibility and dedupes skills by name. Precedence, highest',
    'first: `.opencode/skills`, then `.agents/skills`, then',
    '`.claude/skills`. Activating a second host that shares',
    '`.agents/skills` (codex, antigravity, copilot) exposes the same',
    'native skill names there; the `.opencode/skills` copy is the one',
    'loaded. Overlapping roots are not isolation.',
    '',
    '## Not projected (declared, not silent)',
    '- ECC rules, prompts, references and profiles have no documented',
    '  OpenCode native surface in this adapter, so they never become',
    '  host files. They remain catalog resources, reachable through the',
    '  MCP catalog surface; rule activation globs stay inert data.',
    '  The generated',
    `  \`${cfgPrefix}integrations/native/opencode/ecc-adapter.json\` lists`,
    '  every ECC-derived entry as projected (with its destination) or',
    '  not projected (with the reason).',
    '',
    '## Gate plugin boundary (task 606 untouched)',
    '- `.opencode/plugins/scopegrain-gate.js` remains the only plugin',
    '  surface: edit+exec-class tools delegate to `task gate` exactly as',
    '  wired before this adapter existed. ECC plugins, custom tools and',
    '  hooks are executable content and are never copied, installed or',
    '  executed (560a); no ECC entry may target `.opencode/plugins/` or',
    '  `.opencode/tools/`.',
    '',
    '## Automatic instruction loading',
    '- OpenCode loads the project-root `AGENTS.md` and the user-global',
    '  `~/.config/opencode/AGENTS.md` into session instructions;',
    '  `.opencode/AGENTS.md` is not loaded by the session start. The generated',
    '  `AGENTS.md` opens with the mandatory first-action block that routes the',
    '  default agent to `scopegrain_context` before any other tool (OpenCode',
    '  Code Mode: `execute` with `tools.scopegrain.scopegrain_context`; CLI',
    '  fallback `scopegrain context --project .`). It is a text instruction,',
    '  not a sandbox: the gate does not force the first tool call.',
    '- The same generated `.opencode/plugins/scopegrain-gate.js` plugin',
    '  (still the only plugin surface) also registers',
    '  `ctx.session.hook("context")` best-effort and injects a compact',
    '  first-action instruction into the model system prompt',
    '  (`event.system.push({ type: "text", text })`) on every request,',
    '  so the bootstrap is present even when `AGENTS.md` is diluted. There',
    '  is no `session.start` plugin hook in OpenCode v2.7; `agent.transform`',
    '  is the in-memory fallback when `session.hook` is absent.',
    '  `SCOPEGRAIN_BOOTSTRAP=off` disables the injection. It is guidance,',
    '  not a sandbox, and it never edits owner configuration files.',
    '',
    '## MCP and global roots',
    '- MCP is activated project-locally by `host activate --host opencode',
    '  --apply`, which writes `.opencode/opencode.json` with',
    '  `mcp.servers.scopegrain` enabled (`type: "local"`, `disabled: false`):',
    '  machine-local absolute paths, kept unversioned and regenerated per',
    '  machine. The root `opencode.jsonc` fragment remains an optional',
    '  manual-merge proposal for owners who prefer the shared root config;',
    '  it is never auto-applied and never required for MCP.',
    '- Global OpenCode configuration is never written.',
    '',
  ].join('\n');
}
