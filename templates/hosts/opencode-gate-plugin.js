// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local OpenCode gate plugin; regenerate per machine.
// OpenCode v2 auto-discovers this project-local plugin from .opencode/plugins/.
import { spawnSync } from 'node:child_process';

const BRIDGE_PATH = "{{bridgePath}}";
const NODE_PATH = "{{nodePath}}";
// OpenCode v2.7 native session bootstrap (prototype). Verified plugin API
// (@opencode/plugin 2.0.15): `ctx.session.hook("context", cb)` receives the
// mutable model-request context whose `system` array holds
// `{ type: "text", text }` parts; pushing a part injects it into the system
// prompt on every model request. There is no `session.start` plugin hook in
// this API, so `context` is the earliest prompt-injection point.
const BOOTSTRAP_MARKER = "{{bootstrapMarker}}";
const BOOTSTRAP_INSTRUCTION = "{{bootstrapInstruction}}";
// Deadline chain (task 271, F9) — this spawnSync timeout is the OUTER
// deadline. OpenCode runs this plugin in-process and declares no host
// hook timeout, so this value is the only bound that keeps a hung
// bridge from blocking the host indefinitely: at 12000 ms spawnSync
// kills the bridge and fail() below turns that kill into a deny,
// fail-closed and unchanged. The bridge template budgets its own
// `task gate` spawns at TIMEOUT_MS = 8000 ms in total (one shared
// budget across extracted paths) and starts that clock only after its
// own process startup, stdin read and risk scoring. The decided
// margin is 4000 ms (12000 - 8000; twice the 2000 ms startup floor
// generation requires for the 15000 ms command-hook hosts): it
// absorbs the bridge startup that precedes its budget clock plus the
// post-budget emit/risk-hold write, so on every non-hung path the
// bridge prints its structured allow/ask/deny — ask included, on the
// primary surface — before this outer deadline can kill it. Changing
// either constant requires re-deciding this margin in both templates.
const TIMEOUT_MS = 12000;
// Task 1fdebdcd / 606 (owner decision 605): the plugin keeps no short
// allow-lists of its own. `classifyHookTool` is injected verbatim from
// src/core/hooks-policy.mjs (the same single source the bridge uses) and
// every event/tool that is not read-class or a known host tool is forwarded
// to the bridge: edit, exec and unclassified names are decided there
// (unclassified fails closed). Reads and known host tools (question,
// subagent, todo, skill, webfetch...) are ungated and never forwarded.
// Task 370 opt-in risk scoring lives inside the bridge (its rendered
// minRisk), never in this plugin: the plugin forwards every gated event
// unconditionally, and scoring there can only tighten the gate decision -
// it never widens, skips or replaces it.
{{hookClassifierSource}}
function isUngatedClass(action, tool) {
  const ungated = (cls) => cls === 'read' || cls === 'host';
  // Permission events are action-driven; the tool field may carry a
  // subtype/label (for example a subagent target) that must not turn a
  // host/read action into a denied forward. Fall back to tool only when
  // the event carries no action.
  if (action !== undefined && action !== null && action !== '') {
    return ungated(classifyHookTool(action));
  }
  return ungated(classifyHookTool(tool));
}

function fail(reason) {
  return { decision: 'deny', reason: `scopegrain gate: ${reason}` };
}

function bridgeDecision(payload) {
  let child;
  try {
    child = spawnSync(NODE_PATH, [BRIDGE_PATH, 'opencode', 'edit'], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      windowsHide: true,
    });
  } catch (error) {
    return fail(error?.message ?? error);
  }
  if (child.error) return fail(child.error.message);
  if (child.status !== 0) {
    return fail(`bridge exited ${child.status ?? 'without status'}: ${child.stderr || child.stdout || 'no output'}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(child.stdout || '');
  } catch {
    return fail(`unparseable bridge response: ${child.stderr || child.stdout || 'empty output'}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return fail('invalid bridge response: expected an object');
  }
  if (!['allow', 'ask', 'deny'].includes(parsed.decision)) {
    return fail(`invalid bridge decision: ${parsed.decision}`);
  }
  return parsed;
}

function bootstrapDisabled() {
  const value = String(process.env.SCOPEGRAIN_BOOTSTRAP ?? '')
    .trim().toLowerCase();
  return value === 'off' || value === '0' || value === 'false'
    || value === 'disabled';
}

// Best effort: guidance injection must never block or break the gate hook
// registration below. Primary surface is `session.hook("context")`; when a
// host build lacks it, append the instruction to the primary agents'
// in-memory `system` field through `agent.transform` instead of touching
// owner configuration files. Set SCOPEGRAIN_BOOTSTRAP=off to disable.
async function registerBootstrap(ctx) {
  if (bootstrapDisabled()) return;
  const sessionHook = ctx?.session?.hook;
  if (typeof sessionHook === 'function') {
    try {
      await sessionHook.call(ctx.session, 'context', (event) => {
        if (!event || !Array.isArray(event.system)) return;
        const present = event.system.some((part) =>
          part && typeof part.text === 'string'
          && part.text.includes(BOOTSTRAP_MARKER));
        if (present) return;
        event.system.push({ type: 'text', text: BOOTSTRAP_INSTRUCTION });
      });
      return;
    } catch {
      // Fall through to the in-memory agent prompt fallback.
    }
  }
  const agentTransform = ctx?.agent?.transform;
  if (typeof agentTransform !== 'function') return;
  try {
    await agentTransform.call(ctx.agent, (editor) => {
      const append = (agent) => {
        if (!agent) return;
        const current = typeof agent.system === 'string' ? agent.system : '';
        if (current.includes(BOOTSTRAP_MARKER)) return;
        agent.system = current
          ? `${current}\n\n${BOOTSTRAP_INSTRUCTION}`
          : BOOTSTRAP_INSTRUCTION;
      };
      const list = typeof editor?.list === 'function' ? editor.list() : [];
      if (Array.isArray(list) && list.length > 0) {
        for (const agent of list) {
          if (agent && agent.mode === 'primary' && !agent.hidden) append(agent);
        }
      } else if (typeof editor?.get === 'function') {
        append(editor.get('build'));
      }
    });
  } catch {
    // Bootstrap is guidance, never a gate failure.
  }
}

export default {
  id: 'scopegrain.gate',
  async setup(ctx) {
    await registerBootstrap(ctx);
    const permissionHook = ctx?.permission?.hook;
    let permissionError = null;
    if (typeof permissionHook === 'function') {
      try {
        await permissionHook.call(ctx.permission, 'evaluate', (event) => {
          try {
            if (isUngatedClass(event.action, event.tool)) return;
            const decision = bridgeDecision({
              action: event.action,
              tool: event.tool ?? event.action,
              resources: event.resources ?? [],
              input: event.input ?? null,
              command: event.command ?? null,
              sessionID: event.sessionID,
            });
          // A gate denial/error is absolute. A gate allow does not weaken the
          // host's own posture: an already-resolved `ask` stays an operator
          // prompt. require-gate is represented as `ask`, never silent allow.
            if (decision.decision === 'deny') {
              event.effect = 'deny';
              event.message = decision.reason || 'scopegrain task gate denied the edit';
            } else if (decision.decision === 'ask' && event.effect !== 'deny') {
              // require-gate tightens allow to ask, but never weakens a host deny.
              event.effect = 'ask';
              event.message = decision.reason || 'scopegrain task gate requires review';
            }
          } catch (error) {
            event.effect = 'deny';
            event.message = `scopegrain gate: ${error?.message ?? error}`;
          }
        });
        return;
      } catch (error) {
        permissionError = error;
      }
    }

    // Compatibility fallback for a host build without permission.evaluate or
    // with a rejecting registration hook: execute.before is the last pre-edit
    // interception point and fails closed.
    const toolHook = ctx?.tool?.hook;
    if (typeof toolHook === 'function') {
      try {
        await toolHook.call(ctx.tool, 'execute.before', (event) => {
          const toolClass = classifyHookTool(event.tool);
          if (toolClass === 'read' || toolClass === 'host') return;
          const decision = bridgeDecision({ tool: event.tool, input: event.input });
          if (decision.decision !== 'allow') {
            throw new Error(decision.reason || 'scopegrain task gate denied the edit');
          }
        });
        return;
      } catch (error) {
        const detail = error?.message ?? error;
        const prior = permissionError ? `; permission.evaluate also failed: ${permissionError?.message ?? permissionError}` : '';
        throw new Error(`scopegrain gate: OpenCode hook registration failed: ${detail}${prior}`);
      }
    }
    if (permissionError) {
      throw new Error(`scopegrain gate: OpenCode permission.evaluate registration failed and execute.before is unavailable: ${permissionError?.message ?? permissionError}`);
    }
    throw new Error('scopegrain gate: OpenCode permission/tool hook surface unavailable');
  },
};
