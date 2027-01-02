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
    capability: 'plan continue driver',
    command: 'scopegrain plan continue --project PATH KEY [--apply]',
    needsShell: true,
    whenRequired: 'advancing a plan across host turns from its run-state checkpoint (hooks halt, budgets, fail modes, Gate V/approval waits)',
    reason: 'The between-turn continuation decision is a CLI verb with no MCP tool; the host/scheduler invokes it once per turn and repeats until decision=stop.',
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
    command: 'scopegrain design show --project PATH UUID [--owned]',
    needsShell: true,
    whenRequired: 'reading owned design/outcome records',
    reason: 'Owned design/outcome reads have no MCP show tool; use CLI design show or outcome show --owned.',
  }),
  Object.freeze({
    capability: 'admin host activate/manifest/parity/gate/update/structure refresh/inspect --save',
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
  Object.freeze({
    capability: 'workspace init/show/register',
    command: 'scopegrain workspace show --project PATH [--config REL]',
    needsShell: true,
    whenRequired: 'enrolling, reading or registering the workspace descriptor',
    reason: 'Workspace descriptor show/init and global-home register have no MCP tool; context only summarizes an enrolled workspace.',
  }),
  Object.freeze({
    capability: 'capture create / capture review / capture show / capture proposals',
    command: 'scopegrain capture create --project PATH [--config REL] --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'capturing external input for later review or reviewing pending proposals',
    reason: 'Captures and capture review are CLI-only; no MCP capture tool exists.',
  }),
  Object.freeze({
    capability: 'rule list/show/propose/approve/archive/import',
    command: 'scopegrain rule list --project PATH [--config REL]',
    needsShell: true,
    whenRequired: 'managing local overlay rules (propose, approve, archive, import)',
    reason: 'Local rule lifecycle is CLI-only; no MCP rule tool exists.',
  }),
  Object.freeze({
    capability: 'report save/list',
    command: 'scopegrain report save --project PATH [--apply]',
    needsShell: true,
    whenRequired: 'persisting or listing doctor reports',
    reason: 'Persisted report management has no MCP tool.',
  }),
  Object.freeze({
    capability: 'savepoint save/show',
    command: 'scopegrain savepoint show [--project PATH] [--config REL]',
    needsShell: true,
    whenRequired: 'writing or reading a journaled context save point',
    reason: 'Save points are CLI-only; the context packet only reads a verified tip.',
  }),
  Object.freeze({
    capability: 'verify discover/approve-discovered',
    command: 'scopegrain verify discover --project PATH [--apply] [--approve]',
    needsShell: true,
    whenRequired: 'discovering candidate verification commands or bulk-approving stored inferred ones',
    reason: 'Discovery and bulk approval have no MCP tool; verify_list/add/approve/run are exposed over MCP.',
  }),
  Object.freeze({
    capability: 'hooks install/uninstall/halt/resume',
    command: 'scopegrain hooks install --project PATH [--apply]',
    needsShell: true,
    whenRequired: 'installing or controlling git post-commit hooks',
    reason: 'Git hook management is CLI-only.',
  }),
  Object.freeze({
    capability: 'config path/show/set',
    command: 'scopegrain config show',
    needsShell: true,
    whenRequired: 'reading or writing user-global onboarding configuration',
    reason: 'User-global configuration verbs have no MCP tool.',
  }),
  Object.freeze({
    capability: 'worktree create/list/remove/sync',
    command: 'scopegrain worktree list --project PATH [--config REL]',
    needsShell: true,
    whenRequired: 'creating, listing, removing or syncing linked git worktrees',
    reason: 'Worktree management is pure git and CLI-only.',
  }),
  Object.freeze({
    capability: 'dist run/stack/compose/validate/bundle-validate/extension-register/extension-list/extension-activate/extension-deactivate/extension-remove/bundle-install/bundle-mount/bundle-unmount/bundle-uninstall/mounted-list/selftest/journal/pack/preset-register/preset-list/preset-remove',
    command: 'scopegrain dist mounted-list --project PATH',
    needsShell: true,
    whenRequired: 'assembling, validating, installing or mounting distribution bundles and extensions',
    reason: 'Distribution management is CLI-only; no MCP dist tool exists.',
  }),
  Object.freeze({
    capability: 'view',
    command: 'scopegrain view --project PATH [--config REL] [--port N] [--host ADDR] [--allow-write] [--allow-config-write] [--allow-data-write] [--allow-global-config-write] [--no-reload]',
    needsShell: true,
    whenRequired: 'serving the loopback API/viewer',
    reason: 'The viewer server is a long-running CLI process, not an MCP tool.',
  }),
  Object.freeze({
    capability: 'eval replay',
    command: 'scopegrain eval replay --project PATH --input FILE [--baseline FILE]',
    needsShell: true,
    whenRequired: 'replaying deterministic eval fixtures against a baseline',
    reason: 'Eval replay is a CLI-only verification floor.',
  }),
  Object.freeze({
    capability: 'eval record/activate/promote/rollback/registry',
    command: 'scopegrain eval promote --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'recording eval candidates, gating promotions on paired seeds, rolling back with evidence or reading the local eval registry',
    reason: 'The eval promotion registry is deterministic local state with no MCP tool; promotion never touches runtimes.',
  }),
  Object.freeze({
    capability: 'catalog check/select/legacy/legacy-show',
    command: 'scopegrain catalog check [--project PATH]',
    needsShell: true,
    whenRequired: 'checking catalog integrity, selecting a catalog preset or reading frozen legacy metadata',
    reason: 'Catalog integrity/selection/legacy verbs have no MCP tool; catalog_list/get are exposed.',
  }),
  Object.freeze({
    capability: 'resource restore-plan/restore/ecc-convert',
    command: 'scopegrain resource restore-plan --project PATH --input FILE',
    needsShell: true,
    whenRequired: 'restoring pinned catalog resources or converting ECC bundles',
    reason: 'Resource restore and conversion are CLI-only; resource_search/resource_diagnose are exposed.',
  }),
  Object.freeze({
    capability: 'skills index',
    command: 'scopegrain skills index --project PATH [--config REL] [--apply]',
    needsShell: true,
    whenRequired: 'rebuilding the derived multi-root skills manifest index',
    reason: 'The skills index is a derived write/rebuild verb; MCP exposes read-only skills_status/list/show/search.',
  }),
  Object.freeze({
    capability: 'lifecycle init/adopt/update/backup/restore/uninstall/helper install/helper list',
    command: 'scopegrain update --project PATH [--config REL] [--reconcile] [--diff] [--apply]',
    needsShell: true,
    whenRequired: 'bootstrapping, adopting, updating, backing up, restoring or uninstalling a project',
    reason: 'Project lifecycle and helper management are administrative CLI-only verbs.',
  }),
  Object.freeze({
    capability: 'plan create/list/show/status/validate/conclude/merge-step/run/stories/doc',
    command: 'scopegrain plan show KEY',
    needsShell: true,
    whenRequired: 'creating, listing, validating, concluding or merging plan steps',
    reason: 'MCP exposes plan_get/plan_next/plan_preview/plan_update only; the remaining plan verbs are CLI-only.',
  }),
  Object.freeze({
    capability: 'specification clarify',
    command: 'scopegrain specification clarify --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'recording a clarification session for a specification',
    reason: 'Clarification sessions have no MCP tool; specification_create/get are exposed.',
  }),
  Object.freeze({
    capability: 'constitution show/set',
    command: 'scopegrain constitution show --project PATH',
    needsShell: true,
    whenRequired: 'reading or setting the versioned project constitution',
    reason: 'Constitution management is CLI-only.',
  }),
  Object.freeze({
    capability: 'activity record',
    command: 'scopegrain activity record --project PATH --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'recording retroactive activity outside the task loop',
    reason: 'Activity recording has no MCP tool.',
  }),
  Object.freeze({
    capability: 'artifact add/list',
    command: 'scopegrain artifact list KIND',
    needsShell: true,
    whenRequired: 'listing artifacts or adding legacy artifact kinds not covered by typed create tools',
    reason: 'Only artifact_get and the typed specification/design/outcome create tools are exposed over MCP.',
  }),
  Object.freeze({
    capability: 'session create/record',
    command: 'scopegrain session record UUID --revision N --input FILE [--apply]',
    needsShell: true,
    whenRequired: 'creating a review session or recording session token usage',
    reason: 'MCP exposes session_get/resume only; creating/recording sessions is CLI-only.',
  }),
  Object.freeze({
    capability: 'journal list/show/verify/checkpoint/export-anchor/verify-anchor/export-telemetry/verify-telemetry/export-siem/compact/legal-hold place/release/rotate-key',
    command: 'scopegrain journal list --project PATH [--config REL] [--since-sequence N] [--limit N]',
    needsShell: true,
    whenRequired: 'inspecting, verifying, exporting, compacting or holding the journal',
    reason: 'Journal administration is CLI-only (context reports only the pending count).',
  }),
  Object.freeze({
    capability: 'migration list',
    command: 'scopegrain migration list --project PATH [--config REL]',
    needsShell: true,
    whenRequired: 'listing stored formal-binding migration artifacts',
    reason: 'MCP exposes migration_get/create/apply; migration list is CLI-only.',
  }),
  Object.freeze({
    capability: 'structure scan/status/show/refresh',
    command: 'scopegrain structure status --project PATH [--config REL]',
    needsShell: true,
    whenRequired: 'scanning or refreshing the structural code index',
    reason: 'Structure index administration is CLI-only; context reports status only.',
  }),
  Object.freeze({
    capability: 'vantadb setup/sync/list/reinforce/distill/sync-memory/sync-persona',
    command: 'scopegrain vantadb status --project PATH [--probe] [--timeout MS]',
    needsShell: true,
    whenRequired: 'enrolling, synchronizing or tuning the optional VantaDB backend',
    reason: 'MCP exposes memory_status/get/search/recall/context only; enrollment and sync verbs are CLI-only.',
  }),
  Object.freeze({
    capability: 'task activate/active/deactivate/doc/gate/analyze/converge/archive/restore',
    command: 'scopegrain task active --project PATH',
    needsShell: true,
    whenRequired: 'managing or explicitly recovering the active-task pointer (activate/active/deactivate), derived task doc, gate evaluation, convergence checks or archive/restore of terminal tasks',
    reason: 'These task verbs have no MCP tool; lifecycle/create/meta/transition/links are exposed. Active-task recovery outside a blocked native shell uses task activate/deactivate from an allowed shell/host or an MCP lifecycle transition.',
  }),
  Object.freeze({
    capability: 'investigate/assess',
    command: 'scopegrain investigate --project PATH [--config REL] [--save] [--diff]',
    needsShell: true,
    whenRequired: 'semantic project investigation or unified-diff risk assessment',
    reason: 'Investigation and diff risk classification are CLI-only; MCP inspect covers manifest discovery only.',
  }),
]);

export function mcpParityForProfile(profile) {
  const resolved = resolveMcpToolProfile({ profile });
  const cliOnly = MCP_PARITY_CLI_ONLY.map((entry) => ({ ...entry }));
  return {
    schemaVersion: 1,
    profile: resolved,
    fullTaskFlowViaMcp: resolved === 'full',
    fullTaskFlowScope: 'light/typed-v1 task flow via the full profile; the cliOnly list enumerates every remaining CLI-only capability (plan create/list, sessions, legacy artifacts, admin, journals, distribution, structure, etc.)',
    shellFallbackRequired: resolved !== 'full'
      || cliOnly.some((entry) => entry.needsShell),
    discovery: resolved === 'core'
      ? { mode: 'progressive', tool: 'scopegrain_find_tool',
          activateArgument: 'activate:true',
          note: 'Core exposes the daily subset; discover and activate other tools per session with scopegrain_find_tool(activate:true) or restart with --tools full.' }
      : { mode: 'direct', tool: null, activateArgument: null,
          note: 'Full advertises every registered tool (79 today) with no discovery meta-tool; use --tools core for a smaller surface.' },
    cliOnly,
  };
}

// Resolves the effective profile. `env` is the SCOPEGRAIN_MCP_TOOLS value
// (defaults to process.env); empty values fall through to the next source.
// Unknown values fail closed instead of silently widening or narrowing.
/**
 * @param {{ profile?: string | null, env?: string | null }} [options]
 */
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
