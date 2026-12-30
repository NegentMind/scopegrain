// SPDX-License-Identifier: Apache-2.0
// Shared MCP parity metadata: which capabilities have no MCP tool and which
// profile is effective. Kept in core so both the MCP server and the CLI
// context fallback can report the same contract without loading the server.
import { err } from './errors.mjs';

export const MCP_TOOL_PROFILES = ['full', 'core'];

// Capabilities with no MCP tool: declared explicitly in the MCP context
// packet (mcpParity.cliOnly) and documented in docs/mcp.md so an MCP-only
// session knows exactly when a shell fallback is required.
export const MCP_PARITY_CLI_ONLY = Object.freeze([
  Object.freeze({
    capability: 'plan create',
    command: 'scopegrain plan create --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'creating a plan; plan_update only patches an existing plan',
    reason: 'Plan creation has no MCP tool; use the CLI plan create verb.',
  }),
  Object.freeze({
    capability: 'session create for schema v2 review contexts',
    command: 'scopegrain session create --task UUID --limit N --apply',
    needsShell: true,
    whenRequired: 'registering author/reviewer sessions for schemaVersion 2 fresh review evidence',
    reason: 'SchemaVersion 2 fresh review contexts require registered sessions created through CLI session create; no MCP session create tool exists.',
  }),
  Object.freeze({
    capability: 'artifact add for review/decision/research/report-v1/handoff/lesson',
    command: 'scopegrain artifact add KIND --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'creating non-typed/legacy artifact kinds outside specification/design/outcome',
    reason: 'MCP create tools cover typed specification/design/outcome only; other artifact kinds and legacy V1 reports require CLI artifact add.',
  }),
  Object.freeze({
    capability: 'design/outcome show',
    command: 'scopegrain design show --project PATH UUID --owned',
    needsShell: true,
    whenRequired: 'reading owned design/outcome records',
    reason: 'Owned design/outcome reads have no MCP show tool; use CLI design show or outcome show --owned.',
  }),
  Object.freeze({
    capability: 'admin host activate/update/structure refresh/inspect --save',
    command: 'scopegrain host activate --project PATH --host HOST --apply',
    needsShell: true,
    whenRequired: 'host activation, self-update, structure refresh or inspect --save',
    reason: 'Host activation, self-update, structure refresh and inspect --save are administrative CLI-only operations.',
  }),
  Object.freeze({
    capability: 'journal recover',
    command: 'scopegrain journal recover OPERATION --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'recovering a wedged journal operation',
    reason: 'Journal recovery is an administrative CLI-only operation.',
  }),
]);

export function mcpParityForProfile(profile) {
  const resolved = resolveMcpToolProfile({ profile });
  const cliOnly = MCP_PARITY_CLI_ONLY.map((entry) => ({ ...entry }));
  return {
    schemaVersion: 1,
    profile: resolved,
    fullTaskFlowViaMcp: resolved === 'full',
    fullTaskFlowScope: 'light/typed-v1 task flow via the full profile; plan create, schemaVersion 2 review sessions, legacy artifact kinds, design/outcome reads, admin operations and journal recover remain CLI-only',
    shellFallbackRequired: resolved !== 'full'
      || cliOnly.some((entry) => entry.needsShell),
    cliOnly,
  };
}

// Resolves the effective profile. `env` is the SCOPEGRAIN_MCP_TOOLS value
// (defaults to process.env); empty values fall through to the next source.
// Unknown values fail closed instead of silently widening or narrowing.
export function resolveMcpToolProfile({ profile, env } = {}) {
  const candidates = [profile, env,
    env === undefined ? process.env.SCOPEGRAIN_MCP_TOOLS : undefined];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const wanted = raw.trim();
    if (!MCP_TOOL_PROFILES.includes(wanted)) {
      throw err('INVALID_ARGS',
        `unknown MCP tool profile '${wanted}' `
        + `(expected one of: ${MCP_TOOL_PROFILES.join(' | ')})`);
    }
    return wanted;
  }
  return 'full';
}
