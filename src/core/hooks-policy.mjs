// SPDX-License-Identifier: Apache-2.0
// Declarative command hooks (spec-kit before_/after_ parity): policy file
// policy/hooks.json declares advisory hooks projected to hosts inside the
// workflow packet. Hooks are data — descriptions of pre/post actions a
// host may honor; the harness never executes them, matching the
// non-executing posture of command bodies.
//
// The optional `preAction` list is the bounded EXECUTABLE layer: closed
// `when` conditions over task metadata evaluated by the runtime inside
// evaluateTaskActions, with effects limited to a declared enum —
//   block        action removed from permitted (enforced deny)
//   require-gate action stays permitted but is flagged on `gated`
//                (advisory: the host must obtain approval before using it)
//   record       audit annotation only — no restriction
// Never argv, never scripts: conditions and effects are data.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { err } from './errors.mjs';
import { DATA_CLASSIFICATIONS } from './tasks.mjs';
import { decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  removeIfExists, renameSyncWithRetry } from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { SECRET_INGEST_CODE, secretPatternTag } from './secret-patterns.mjs';

const INSTALL_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '../..');
const POLICY_REL = 'policy/hooks.json';
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PHASES = new Set(['before', 'after']);
const PRE_ACTION_EFFECTS = new Set(['block', 'require-gate', 'record']);
const PRE_ACTION_WHEN_KEYS = new Set(
  ['action', 'stateIn', 'scopeOver', 'skillsMissing', 'scopeOverlapIn',
    'dataClassificationIn', 'budgetExhausted']);
const STATE_RE = /^[A-Z]+$/;

let cached = null;

// {before: {commandId|'*': [{id, description}]}, after: {...}} — missing
// file means no hooks (empty policy, not an error).
export function loadHooksPolicy({ installRoot = INSTALL_ROOT } = {}) {
  if (cached && installRoot === INSTALL_ROOT) return cached;
  const abs = path.join(installRoot, POLICY_REL);
  let doc = { schemaVersion: 1, hooks: {} };
  if (fs.existsSync(abs)) {
    const l = readFileLimited(abs, 65536);
    if (l.exceeded) throw err('POLICY_MALFORMED', `${POLICY_REL} too large`);
    doc = JSON.parse(decodeUtf8Strict(l.content, 'POLICY_MALFORMED', POLICY_REL));
  }
  if (doc === null || typeof doc !== 'object' || doc.schemaVersion !== 1
      || doc.hooks === null || typeof doc.hooks !== 'object'
      || Array.isArray(doc.hooks)) {
    throw err('POLICY_MALFORMED', `${POLICY_REL} has invalid shape`);
  }
  for (const k of Object.keys(doc)) {
    if (!['schemaVersion', 'hooks', 'preAction'].includes(k)) {
      throw err('POLICY_MALFORMED', `${POLICY_REL} has unknown key '${k}'`);
    }
  }
  const out = { before: {}, after: {} };
  for (const phase of Object.keys(doc.hooks)) {
    if (!PHASES.has(phase)) {
      throw err('POLICY_MALFORMED',
        `${POLICY_REL} has unknown hook phase '${phase}'`);
    }
    const byCmd = doc.hooks[phase];
    if (byCmd === null || typeof byCmd !== 'object' || Array.isArray(byCmd)) {
      throw err('POLICY_MALFORMED', `${POLICY_REL}.${phase} must be an object`);
    }
    for (const [cmd, list] of Object.entries(byCmd)) {
      if (cmd !== '*' && !ID_RE.test(cmd)) {
        throw err('POLICY_MALFORMED',
          `${POLICY_REL}.${phase} has invalid command key '${cmd}'`);
      }
      if (!Array.isArray(list)) {
        throw err('POLICY_MALFORMED',
          `${POLICY_REL}.${phase}.${cmd} must be an array`);
      }
      out[phase][cmd] = list.map((h, i) => {
        if (h === null || typeof h !== 'object' || Array.isArray(h)
            || typeof h.id !== 'string' || !ID_RE.test(h.id)
            || typeof h.description !== 'string') {
          throw err('POLICY_MALFORMED',
            `${POLICY_REL}.${phase}.${cmd}[${i}] requires {id, description}`);
        }
        for (const k of Object.keys(h)) {
          if (!['id', 'description', 'command'].includes(k)) {
            throw err('POLICY_MALFORMED',
              `${POLICY_REL}.${phase}.${cmd}[${i}] unknown key '${k}'`);
          }
        }
        return { id: h.id, description: h.description,
          ...(h.command !== undefined ? { command: h.command } : {}) };
      });
    }
  }
  // Optional bounded executable layer: declarative pre-action hooks.
  const preAction = [];
  if (doc.preAction !== undefined) {
    if (!Array.isArray(doc.preAction)) {
      throw err('POLICY_MALFORMED', `${POLICY_REL}.preAction must be an array`);
    }
    for (const [i, h] of doc.preAction.entries()) {
      const at = `${POLICY_REL}.preAction[${i}]`;
      if (h === null || typeof h !== 'object' || Array.isArray(h)) {
        throw err('POLICY_MALFORMED', `${at} must be an object`);
      }
      for (const k of Object.keys(h)) {
        if (!['id', 'when', 'then', 'reason'].includes(k)) {
          throw err('POLICY_MALFORMED', `${at} has unknown key '${k}'`);
        }
      }
      if (typeof h.id !== 'string' || !ID_RE.test(h.id)) {
        throw err('POLICY_MALFORMED', `${at} has invalid id`);
      }
      if (!PRE_ACTION_EFFECTS.has(h.then)) {
        throw err('POLICY_MALFORMED',
          `${at}.then must be one of ${[...PRE_ACTION_EFFECTS].join('|')}`);
      }
      if (h.reason !== undefined && typeof h.reason !== 'string') {
        throw err('POLICY_MALFORMED', `${at}.reason must be a string`);
      }
      const w = h.when;
      if (w === null || typeof w !== 'object' || Array.isArray(w)) {
        throw err('POLICY_MALFORMED', `${at}.when must be an object`);
      }
      for (const k of Object.keys(w)) {
        if (!PRE_ACTION_WHEN_KEYS.has(k)) {
          throw err('POLICY_MALFORMED',
            `${at}.when has unknown key '${k}'`);
        }
      }
      // Action names are policy-declared slugs (all current ones match
      // ID_RE); `*` is the wildcard. Reject anything else so a typo can
      // never silently widen or narrow a rule.
      if (typeof w.action !== 'string'
          || (w.action !== '*' && !ID_RE.test(w.action))) {
        throw err('POLICY_MALFORMED',
          `${at}.when.action must be '*' or an action-name slug`);
      }
      if (w.stateIn !== undefined
          && (!Array.isArray(w.stateIn) || w.stateIn.length === 0
            || !w.stateIn.every((s) => typeof s === 'string'
              && STATE_RE.test(s)))) {
        throw err('POLICY_MALFORMED',
          `${at}.when.stateIn must be a non-empty task-state array`);
      }
      if (w.scopeOver !== undefined
          && (!Number.isInteger(w.scopeOver) || w.scopeOver < 0)) {
        throw err('POLICY_MALFORMED',
          `${at}.when.scopeOver must be a non-negative integer`);
      }
      if (w.skillsMissing !== undefined
          && (!Array.isArray(w.skillsMissing)
            || !w.skillsMissing.every((s) => typeof s === 'string'
              && s.trim() !== ''))) {
        throw err('POLICY_MALFORMED',
          `${at}.when.skillsMissing must be a string array`);
      }
      if (w.scopeOverlapIn !== undefined
          && (!Array.isArray(w.scopeOverlapIn) || w.scopeOverlapIn.length === 0
            || !w.scopeOverlapIn.every((s) => typeof s === 'string'
              && STATE_RE.test(s)))) {
        throw err('POLICY_MALFORMED',
          `${at}.when.scopeOverlapIn must be a non-empty task-state array`);
      }
      if (w.dataClassificationIn !== undefined
          && (!Array.isArray(w.dataClassificationIn)
            || w.dataClassificationIn.length === 0
            || !w.dataClassificationIn.every(
              (s) => DATA_CLASSIFICATIONS.has(s)))) {
        throw err('POLICY_MALFORMED',
          `${at}.when.dataClassificationIn must be a non-empty array of public|internal|confidential|pii`);
      }
      if (w.budgetExhausted !== undefined
          && typeof w.budgetExhausted !== 'boolean') {
        throw err('POLICY_MALFORMED',
          `${at}.when.budgetExhausted must be boolean`);
      }
      preAction.push({ id: h.id, when: w, then: h.then,
        reason: h.reason ?? null });
    }
  }
  const result = { ...out, preAction };
  if (installRoot === INSTALL_ROOT) cached = result;
  return result;
}

// Hooks applying to a command id: global '*' first, then command-specific.
export function hooksFor(commandId, { installRoot = INSTALL_ROOT } = {}) {
  const policy = loadHooksPolicy({ installRoot });
  const pick = (phase) => [
    ...(policy[phase]['*'] ?? []),
    ...(policy[phase][commandId] ?? []),
  ];
  return { before: pick('before'), after: pick('after') };
}

// Scope entries are canonical project-relative paths: they overlap when
// equal or one prefixes the other (directory containment).
function scopesOverlap(a, b) {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

// Returns null on no-match, or an object with the matched peer ids when
// the hook is scopeOverlapIn (empty for other conditions). `peers` is the
// caller-supplied cross-task view — [{id, state, scope}] — resolved where
// ctx exists (evaluateTaskActions); hooks-policy itself stays pure. A
// task or peer with an empty scope declares no write region and never
// overlaps; the task itself is excluded by id.
function preActionMatches(w, task, action, peers, classification, budget) {
  if (w.action !== '*' && w.action !== action) return null;
  if (w.stateIn !== undefined && !w.stateIn.includes(task.state)) {
    return null;
  }
  if (w.scopeOver !== undefined
      && !(Array.isArray(task.scope) && task.scope.length > w.scopeOver)) {
    return null;
  }
  if (w.skillsMissing !== undefined) {
    const have = new Set(Array.isArray(task.skills) ? task.skills : []);
    if (!w.skillsMissing.some((s) => !have.has(s))) return null;
  }
  let conflicts;
  if (w.scopeOverlapIn !== undefined) {
    if (!Array.isArray(peers) || !Array.isArray(task.scope)
        || task.scope.length === 0) return null;
    conflicts = peers.filter((p) => p.id !== task.id
      && w.scopeOverlapIn.includes(p.state)
      && Array.isArray(p.scope) && p.scope.length > 0
      && task.scope.some((s) => p.scope.some((q) => scopesOverlap(s, q))))
      .map((p) => p.id);
    if (conflicts.length === 0) return null;
  }
  if (w.dataClassificationIn !== undefined
      && !w.dataClassificationIn.includes(classification)) {
    return null;
  }
  if (w.budgetExhausted !== undefined) {
    const exhausted = Array.isArray(budget?.exhausted)
      && budget.exhausted.length > 0;
    if (w.budgetExhausted !== exhausted) return null;
  }
  return { conflicts };
}

// Evaluates declarative pre-action hooks over the already-permitted
// action set. `block` prunes (real enforcement); `require-gate` flags;
// `record` annotates. Everything lands on the trace — never silent.
// `peers` feeds the cross-task `when.scopeOverlapIn` condition; callers
// without a peer view (no ctx) may omit it — those conditions then never
// match. Matched peer ids land on the applied entry as `with`.
/**
 * @param {any} task
 * @param {Iterable<string>} permitted
 * @param {{installRoot?: string, peers?: any, classification?: string,
 *   budget?: any}} options
 */
export function applyPreActionHooks(task, permitted,
    { installRoot, peers, classification, budget } = {}) {
  const hooks = loadHooksPolicy({ installRoot }).preAction;
  if (hooks.length === 0) {
    return { permitted: [...permitted], applied: [], gated: [] };
  }
  const kept = [];
  const applied = [];
  const gated = [];
  for (const action of permitted) {
    let drop = false;
    for (const h of hooks) {
      const match = preActionMatches(
        h.when, task, action, peers, classification, budget);
      if (!match) continue;
      applied.push({ id: h.id, action, effect: h.then, reason: h.reason,
        ...(match.conflicts ? { with: match.conflicts } : {}) });
      if (h.then === 'block') drop = true;
      if (h.then === 'require-gate') {
        gated.push({ action, hook: h.id, reason: h.reason });
      }
    }
    if (!drop) kept.push(action);
  }
  return { permitted: kept, applied, gated };
}

// ---------------------------------------------------------------------------
// Runtime hook coverage (task 606, owner decision 605): which native-tool
// classes the installed host hook artifacts evaluate, and through which
// `task gate` / checkAction actions. A hook NEVER authorizes by itself: an
// allow exists only where a gate evaluation returned allow for the class's
// declared action(s); every error path fails closed (deny/block/ask per
// host protocol) when the hook actually runs. Coverage is edit + exec;
// reads are ungated by design (605). SessionStart equivalents are
// context-only (no permission decision) and post-tool counterparts are
// record-only (a tool that already ran cannot be retroactively denied) —
// neither ever grants, repairs or blocks anything. Duplicating the ECC
// plugin hooks.json is prohibited: nothing here copies, installs or runs
// an ECC hook command.
//
// The exec mapping is declared, not borrowed silently: the workflow
// vocabulary has no first-class exec action today (policy/workflow.json
// actions are read|research|propose|edit|verify|evaluate|review), so an
// exec-class tool delegates to `task gate` for BOTH `edit` and `verify`
// and is allowed only when at least one evaluation allows and none asks
// (require-gate) or errors. Consequences, all decided by the gate alone:
// PLAN denies exec (neither action is permitted — an ECC-style repair
// script can never run there), ACT allows via edit, VERIFY allows via
// verify. The hook adds no permission source of its own: it can only
// combine gate answers, never upgrade deny/ask/error into allow.
// ---------------------------------------------------------------------------

// Self-contained by design: gate-proposal.mjs injects this function's
// source text into the generated bridge (single source of truth, the same
// pattern as scoreToolRisk), so it must not reference module-scope state.
export function classifyHookTool(toolName) {
  const editTools = [
    'edit', 'write', 'patch', 'multi_edit', 'multiedit', 'notebook_edit',
    'notebookedit', 'apply_patch', 'write_file', 'edit_file',
    'replace_file_content', 'write_to_file', 'multi_replace_file_content',
  ];
  const execTools = [
    'bash', 'shell', 'sh', 'zsh', 'powershell', 'pwsh', 'exec', 'execute',
    'run_command', 'shell_execution',
  ];
  const readTools = [
    'read', 'view', 'grep', 'glob', 'search', 'cat', 'list_files',
    'read_file', 'before_read_file',
  ];
  // Known host tools outside edit/exec coverage (workflow interaction,
  // subagents, skills, todo lists, network/UI fetch): ungated by design,
  // never mistaken for read-class but equally outside the gate's contract.
  const hostTools = [
    'question', 'subagent', 'task', 'todowrite', 'todoread', 'skill',
    'webfetch', 'websearch', 'list', 'lsp', 'ast_grep', 'fetch',
    'codesearch',
  ];
  // Explicit MCP/plugin tool prefixes (operator-configured integrations
  // observed in OpenCode workspaces: scopegrain MCP, codegraph, playwright,
  // chrome-devtools, vantadb, graphify). They are host-class and ungated by
  // design, like the known host tools above. Only exact known prefixes are
  // listed — never a generic wildcard such as `mcp_` — so any unknown or
  // arbitrary name still falls to 'other' and fails closed.
  const hostToolPrefixes = [
    'scopegrain_', 'codegraph_', 'playwright_', 'chrome_devtools_',
    'vantadb_', 'graphify_', 'opencode_',
  ];
  const tool = String(toolName ?? '').toLowerCase().trim();
  if (tool === '') return 'other';
  if (editTools.includes(tool)) return 'edit';
  if (execTools.includes(tool)) return 'exec';
  if (readTools.includes(tool)) return 'read';
  if (hostTools.includes(tool)) return 'host';
  if (hostToolPrefixes.some(
    (prefix) => tool.startsWith(prefix) && tool.length > prefix.length)) {
    return 'host';
  }
  return 'other';
}

// Gate actions an installed hook evaluates per tool class. Read and host
// map to none: ungated by design (605 + host tools outside edit/exec
// coverage), decision recorded nowhere because no evaluation happens.
export const HOOK_GATE_ACTIONS = Object.freeze({
  edit: Object.freeze(['edit']),
  exec: Object.freeze(['edit', 'verify']),
  read: Object.freeze([]),
  host: Object.freeze([]),
});

function hookFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) hookFreeze(item);
    Object.freeze(value);
  }
  return value;
}

const HOOK_DEGRADATION = Object.freeze({
  timeout: 'If the host kills the hook at its deadline, no decision is '
    + 'printed and Scopegrain cannot recover it; the margin between the '
    + 'host deadline and the bridge deadline only reduces the probability. '
    + 'No guarantee under host timeout/kill.',
  hostDisabled: 'If the host has hooks disabled, the artifact is not '
    + 'installed, or the host does not load the configuration, Scopegrain '
    + 'intercepts nothing: coverage is zero, never silently partial. '
    + 'No guarantee when hooks are disabled or not loaded.',
  bridgeFailure: 'When the hook runs, a bridge or gate failure is '
    + 'fail-closed (deny/block per host protocol, ask only where the gate '
    + 'itself answered require-gate). A hook never authorizes by itself.',
});

const POST_TOOL_RECORD_ONLY = Object.freeze({
  wired: false,
  enforcement: 'none',
  counterpart: 'declarative record only (policy/hooks.json after entries / '
    + 'activity record); a post-tool counterpart can never authorize, '
    + 'repair or retroactively deny a tool that already ran',
});

function absentHookSurface(reason) {
  return Object.freeze({ wired: false, surface: null, reason });
}

function unwiredHookSurface(surface, reason) {
  return Object.freeze({ wired: false, surface, reason });
}

// Per-host runtime hook surface declaration (606). `tier` mirrors the
// native pilot tiers in src/hosts/native.mjs HOST_SUPPORT_TIERS (605-R1
// correction 2026-12-15): devin/opencode/antigravity are supported there;
// claude/codex and the rest are experimental. The 640 GA target
// (supported OpenCode + Claude Code) is NOT claimed for claude here: no
// real-session pilot evidence exists in this repository yet, so claude
// stays experimental with its limits declared until a pilot confirms it.
// The per-class `wired` flags below govern actual coverage — a supported
// tier never implies exec wiring where `wired: false`. Every KNOWN_HOSTS
// entry is classified explicitly; the parity test pins this table against
// KNOWN_HOSTS so a new host can never silently inherit a surface.
const HOOK_RUNTIME_SURFACES = {
  opencode: {
    host: 'opencode',
    tier: 'supported',
    sessionStart: absentHookSurface(
      'No verified session-start plugin surface is documented for OpenCode '
      + 'in this repository; the context packet stays an explicit '
      + 'owner-invoked `scopegrain context` command. Absence declared, '
      + 'never fabricated.'),
    preToolUse: {
      edit: {
        wired: true,
        via: 'generated plugin permission.evaluate (primary) / '
          + 'execute.before (fallback) -> gate bridge -> task gate edit',
      },
      exec: {
        wired: true,
        via: 'generated plugin forwards bash-class tools -> gate bridge '
          + 'exec evaluation (task gate edit+verify, see HOOK_GATE_ACTIONS)',
      },
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
  claude: {
    host: 'claude',
    // Experimental (605-R1): the 640 GA target names claude supported, but
    // no real-session pilot evidence exists in this repository, and the
    // 2026-11-24 audit left a latent fail-open note on Claude exit-code
    // semantics (only exit 2 blocks). The wrapper remaps every non-zero
    // gate exit to 2 and is stub-tested, but until a live pilot confirms
    // the host honors it, exec coverage here is a manual proposal with
    // declared limits — never a supported claim.
    tier: 'experimental',
    sessionStart: {
      wired: true,
      surface: 'settings.json hooks.SessionStart (manual proposal)',
      permissionDecision: 'none',
      failurePolicy: 'context-only: the hook runs the read-only context '
        + 'packet and carries no permission decision whether it succeeds, '
        + 'fails, times out or is disabled',
    },
    preToolUse: {
      edit: {
        wired: true,
        via: 'manual settings.json PreToolUse Edit|Write|MultiEdit|'
          + 'NotebookEdit -> task gate edit (shell wrapper remaps every '
          + 'non-zero exit to blocking 2)',
      },
      exec: {
        wired: true,
        via: 'manual settings.json PreToolUse Bash -> rendered gate bridge '
          + '(claude protocol: exit 2 on deny/ask/error) -> task gate '
          + 'edit+verify',
      },
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
  devin: {
    host: 'devin',
    tier: 'supported',
    sessionStart: absentHookSurface(
      'No verified SessionStart surface is documented for Devin in this '
      + 'repository; none is emitted or promised.'),
    preToolUse: {
      edit: {
        wired: true,
        via: 'generated .devin/hooks.v1.json PreToolUse command hook -> '
          + 'gate bridge -> task gate edit',
      },
      exec: unwiredHookSurface(
        '.devin/hooks.v1.json PreToolUse',
        'The PreToolUse surface exists, but the shell tool-name vocabulary '
        + 'for Devin is not verified in this repository, so no exec matcher '
        + 'is emitted in this slice. Declared absence, never a guess.'),
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
  antigravity: {
    host: 'antigravity',
    tier: 'supported',
    sessionStart: absentHookSurface(
      'No verified lifecycle hook surface is documented for the '
      + 'project-local App/CLI route in this repository; none is emitted '
      + 'or promised. The IDE surface installs no gate hook at all.'),
    preToolUse: {
      edit: {
        wired: true,
        via: 'generated .agents/hooks.json PreToolUse command hook -> '
          + 'gate bridge -> task gate edit (App/CLI only)',
      },
      exec: unwiredHookSurface(
        '.agents/hooks.json PreToolUse',
        'The PreToolUse surface exists, but the shell tool-name vocabulary '
        + 'for Antigravity is not verified in this repository, so no exec '
        + 'matcher is emitted in this slice. Declared absence, never a '
        + 'guess.'),
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
  codex: {
    host: 'codex',
    tier: 'experimental',
    sessionStart: absentHookSurface(
      'Codex has no verified hook surface documented in this repository; '
      + 'no SessionStart hook is emitted or promised.'),
    preToolUse: {
      edit: unwiredHookSurface(
        'config.toml approval_policy',
        'Declarative host approval only (on-request): the proposal never '
        + 'calls task gate, so edit/exec coverage is the host posture, '
        + 'not a Scopegrain decision.'),
      exec: unwiredHookSurface(
        'config.toml approval_policy',
        'Declarative host approval only (on-request): never calls task '
        + 'gate.'),
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
  cursor: {
    host: 'cursor',
    tier: 'experimental',
    sessionStart: unwiredHookSurface(
      '.cursor/hooks.json sessionStart (documented in the ECC matrix)',
      'The surface is documented, but the adapter stays declarative-only '
      + '(task 589): .cursor/hooks.json is never written and no runtime '
      + 'hook is wired in this slice.'),
    preToolUse: {
      edit: unwiredHookSurface(
        'none exposed by Cursor (its file-edit hook is post-edit)',
        'No pre-edit interception event is exposed, so no Cursor event is '
        + 'wired to the edit gate.'),
      exec: unwiredHookSurface(
        '.cursor/hooks.json beforeShellExecution (documented in the ECC '
        + 'matrix)',
        'The surface is documented, but the adapter stays declarative-only '
        + '(task 589): .cursor/hooks.json is never written and no runtime '
        + 'hook is wired in this slice.'),
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  },
};

// Hosts with no verified hook surface documented in this repository. The
// absence is declared per host; a future verified surface changes the row
// through this table plus tests, never by silent fallback.
for (const host of [
  'copilot', 'hermes', 'generic', 'cline', 'roo', 'kilo', 'gemini-cli',
  'windsurf', 'zed', 'codebuddy', 'joycode',
]) {
  const reason = `No verified hook surface is documented for '${host}' in `
    + 'this repository; absence is declared, never fabricated.';
  HOOK_RUNTIME_SURFACES[host] = hookFreeze({
    host,
    tier: 'experimental',
    sessionStart: absentHookSurface(reason),
    preToolUse: {
      edit: absentHookSurface(reason),
      exec: absentHookSurface(reason),
    },
    postToolUse: POST_TOOL_RECORD_ONLY,
    reads: 'ungated-by-design',
  });
}
hookFreeze(HOOK_RUNTIME_SURFACES);

// Declared runtime hook surface for one host (606): opencode wires
// edit+exec pre-tool hooks delegating in `task gate`; claude wires the
// same classes as an experimental manual proposal; devin/antigravity
// wire edit only and declare exec/SessionStart not-wired; every other
// host is experimental with whatever adapter exists today, or an
// explicit declared absence. The degradation block always travels with
// the declaration so no consumer can present timeout/disable behaviour as
// a guarantee the harness cannot make.
export function runtimeHookSurface(host) {
  if (typeof host !== 'string' || !Object.hasOwn(HOOK_RUNTIME_SURFACES, host)) {
    throw err('INVALID_VALUE',
      `no runtime hook surface declared for host '${String(host)}'`);
  }
  const surface = HOOK_RUNTIME_SURFACES[host];
  // The delegation sentence must never imply a gate consultation that
  // no wired hook performs (606 review O3): hosts without any wired
  // pre-tool class (codex, documented-only, …) declare no delegation,
  // and partially wired hosts name only the classes actually delegated.
  const wiredClasses = ['edit', 'exec']
    .filter((klass) => surface.preToolUse?.[klass]?.wired === true);
  const delegation = wiredClasses.length === 0
    ? 'no wired pre-tool hook for this host: task gate / checkAction '
      + 'is not consulted and decides nothing here; a hook never '
      + 'authorizes by itself'
    : 'task gate / checkAction always decides for wired classes ('
      + `${wiredClasses.join('+')}); unwired classes are not delegated `
      + 'and decide nothing here; a hook never authorizes by itself';
  return hookFreeze({
    ...surface,
    delegation,
    degradation: HOOK_DEGRADATION,
  });
}

export function runtimeHookHosts() {
  return Object.keys(HOOK_RUNTIME_SURFACES);
}

// ---------------------------------------------------------------------------
// Declarative kill switch: `hooks halt` inserts a marked preAction rule
// (`id: scopegrain-halt`, `when:{action:'*'}`) that blocks or gates every
// action for every task; `hooks resume` removes it. Atomic write under a
// verified lock, idempotent, and it invalidates the policy cache so the
// next evaluation sees the change immediately.
const HALT_ID = 'scopegrain-halt';

// Raw read for the write path — tolerant by design (a kill switch must
// work even over a shape-invalid policy file; only unparseable JSON or a
// non-object document blocks it).
function readPolicyDoc(installRoot) {
  const abs = path.join(installRoot, POLICY_REL);
  const st = lstatOrNull(abs);
  if (!st) return { abs, doc: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('POLICY_MALFORMED', `${POLICY_REL} is not a regular file`);
  }
  const l = readFileLimited(abs, 65536);
  if (l.exceeded) throw err('POLICY_MALFORMED', `${POLICY_REL} too large`);
  const doc = JSON.parse(
    decodeUtf8Strict(l.content, 'POLICY_MALFORMED', POLICY_REL));
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw err('POLICY_MALFORMED', `${POLICY_REL} must be an object`);
  }
  return { abs, doc };
}

function writePolicyDoc(abs, doc) {
  mkdirpSync(path.dirname(abs));
  const lock = acquireVerifiedLock(`${abs}.lock`, 'POLICY_LOCKED',
    `${POLICY_REL} is locked by another writer`);
  const tmpAbs = `${abs}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  try {
    const payload = JSON.stringify(doc, null, 2) + '\n';
    if (Buffer.byteLength(payload, 'utf8') > 65536) {
      throw err('POLICY_MALFORMED', `${POLICY_REL} exceeds 64KiB`);
    }
    fs.writeFileSync(tmpAbs, payload, { flag: 'wx' });
    renameSyncWithRetry(tmpAbs, abs);
    cached = null;
  } catch (e) {
    removeIfExists(tmpAbs);
    throw e;
  } finally {
    releaseVerifiedLock(lock);
  }
}

// effect: 'block' prunes every action (hard kill); 'require-gate' keeps
// them but flags every one (soft halt). Missing file -> canonical doc
// created. Idempotent: an identical halt rule is a noop.
/**
 * @param {{installRoot?: string, effect?: string, reason?: string,
 *   apply?: boolean}} [options]
 */
export function setPolicyHalt({ installRoot = INSTALL_ROOT,
    effect = 'block', reason, apply = false } = {}) {
  if (!PRE_ACTION_EFFECTS.has(effect) || effect === 'record') {
    throw err('INVALID_VALUE', "halt effect must be 'block' or 'require-gate'");
  }
  // Ingest scan (task 446): the proposed halt reason is free text that
  // this write persists into policy/hooks.json — screen it with the
  // shared catalog before any proposal (preview included) or write.
  // Existing policy content is not rescanned (no retroactive scan);
  // this point has no waiver override: the reason is operator-chosen
  // short text and can always be rephrased.
  const effectiveReason = reason ?? 'declarative kill switch (hooks halt)';
  const tag = secretPatternTag(effectiveReason);
  if (tag) {
    throw err(SECRET_INGEST_CODE,
      `hooks halt reason matched ${tag}; credential-shaped material `
      + 'is never persisted — rephrase without it');
  }
  const { abs, doc } = readPolicyDoc(installRoot);
  const preAction = Array.isArray(doc?.preAction) ? doc.preAction : [];
  const existing = preAction.find((h) => h && h.id === HALT_ID);
  const entry = {
    id: HALT_ID,
    when: { action: '*' },
    then: effect,
    reason: effectiveReason,
  };
  const identical = existing !== undefined
    && existing.then === entry.then && existing.reason === entry.reason
    && existing.when?.action === '*';
  const halted = existing !== undefined;
  if (!apply) {
    return {
      mode: 'preview', halted, changed: !identical,
      entry, path: POLICY_REL,
    };
  }
  if (identical) {
    return {
      mode: 'applied', halted: true, changed: false,
      entry: existing, path: POLICY_REL,
    };
  }
  const next = {
    schemaVersion: 1, hooks: {}, ...doc,
    preAction: [...preAction.filter((h) => !h || h.id !== HALT_ID), entry],
  };
  writePolicyDoc(abs, next);
  return {
    mode: 'applied', halted: true, changed: true, entry, path: POLICY_REL,
  };
}

export function clearPolicyHalt({ installRoot = INSTALL_ROOT,
    apply = false } = {}) {
  const { abs, doc } = readPolicyDoc(installRoot);
  const preAction = Array.isArray(doc?.preAction) ? doc.preAction : [];
  const kept = preAction.filter((h) => !h || h.id !== HALT_ID);
  const changed = kept.length !== preAction.length;
  if (!apply) {
    return {
      mode: 'preview', halted: changed,
      changed, path: POLICY_REL,
    };
  }
  if (!changed) {
    return { mode: 'applied', halted: false, changed: false,
      path: POLICY_REL };
  }
  writePolicyDoc(abs, { schemaVersion: 1, hooks: {}, ...doc,
    preAction: kept });
  return { mode: 'applied', halted: false, changed: true,
    path: POLICY_REL };
}

// Read-only halt query for drivers/schedulers: reports the kill-switch rule
// present in policy/hooks.json without writing. `effect` is 'block' or
// 'require-gate' (hooks halt semantics); both halt a continuation loop.
export function policyHaltState({ installRoot = INSTALL_ROOT } = {}) {
  const policy = loadHooksPolicy({ installRoot });
  const rule = policy.preAction.find((h) => h.id === HALT_ID);
  if (!rule) return { halted: false, effect: null, reason: null };
  return { halted: true, effect: rule.then, reason: rule.reason ?? null };
}
