// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local OpenCode gate plugin; regenerate per machine.
// OpenCode v2 auto-discovers this project-local plugin from .opencode/plugins/.
import { spawnSync } from 'node:child_process';

const BRIDGE_PATH = "{{bridgePath}}";
const NODE_PATH = "{{nodePath}}";
const TIMEOUT_MS = 12000;
const EDIT_TOOLS = new Set(['edit', 'write', 'patch']);
// Task 370 (opt-in, rendered per machine): when true, bash-class surfaces
// are additionally forwarded to the bridge for deterministic risk scoring.
// When false (the default render) this plugin behaves exactly as before:
// edit-class tools only, shell execution out of scope.
const RISK_HOLD_ENABLED = {{riskHoldEnabled}};
const RISK_SHELL_TOOLS = new Set(['bash', 'shell']);
const RISK_EVALUATE_ACTIONS = new Set(['bash']);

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

export default {
  id: 'scopegrain.gate',
  async setup(ctx) {
    const permissionHook = ctx?.permission?.hook;
    let permissionError = null;
    if (typeof permissionHook === 'function') {
      try {
        await permissionHook.call(ctx.permission, 'evaluate', (event) => {
          try {
            if (event.action !== 'edit'
                && !(RISK_HOLD_ENABLED && RISK_EVALUATE_ACTIONS.has(event.action))) return;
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
          if (!EDIT_TOOLS.has(event.tool)
              && !(RISK_HOLD_ENABLED && RISK_SHELL_TOOLS.has(event.tool))) return;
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
