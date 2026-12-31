// SPDX-License-Identifier: Apache-2.0
// OpenCode native session bootstrap (prototype, opencode v2.7).
//
// Contract inspected in the installed host (read-only):
//   - `opencode --version` -> opencode v2.7.0.
//   - `@opencode/plugin` 2.0.15 `dist/promise/plugin.d.ts`: a plugin is
//     `{ id, setup(ctx) }` (or `Plugin.define`), with domains `session`,
//     `permission`, `tool`, `agent`, `skill`, `command`, `event`, ...
//   - `dist/promise/session.d.ts` `SessionHooks` exposes `context` (and
//     `prompt`, `compaction`, `generate`, `title`, `model.request`,
//     `http.request`, `http.response`, websocket and retry hooks).
//     `SessionContext.system` is `Array<SystemPart>` and `SystemPart` is
//     `{ type: "text", text: string }` (@opencode/ai schema). Pushing a part
//     there adds it to the model request system prompt, matching the
//     verified v2 plugin pattern (`ctx.session.hook("context", cb)`).
//   - `dist/promise/agent.d.ts` exposes `agent.transform(editor)` with
//     `editor.list()/get(id)` and a mutable `Agent.Info.system` field.
//   - There is NO `session.start` / `session.created` plugin hook and no
//     hook that mutates instruction files before a session begins. The
//     `context` hook is the earliest prompt-injection point and runs for
//     every model request; `tool.hook("execute.before")` and
//     `permission.hook("evaluate")` run at tool-call time, too late to
//     bootstrap the session before the first read.
//
// This module owns the compact bootstrap instruction and the surface
// declaration. `renderGateArtifacts` embeds both into the existing generated
// OpenCode plugin (`.opencode/plugins/scopegrain-gate.js`), so no extra
// plugin surface, MCP tool or owner config override is introduced.

export const OPENCODE_BOOTSTRAP_MARKER = '[SCOPEGRAIN_BOOTSTRAP_V1]';

export const OPENCODE_PLUGIN_API_V2_7 = Object.freeze({
  opencodeVersion: '2.7.0',
  pluginPackage: '@opencode/plugin',
  pluginPackageVersion: '2.0.15',
  pluginShape: Object.freeze({
    id: 'string',
    setup: '(ctx) => void | Cleanup',
  }),
  hooks: Object.freeze({
    sessionContext:
      'ctx.session.hook("context", cb): event.system is a mutable '
      + 'Array<{type:"text",text}> before each model request',
    sessionPrompt:
      'ctx.session.hook("prompt", cb): mutable SessionPrompt before inbox '
      + 'delivery',
    agentTransform:
      'ctx.agent.transform(editor): editor.list()/get(id)/update(), '
      + 'mutable Agent.Info.system',
    permissionEvaluate:
      'ctx.permission.hook("evaluate", cb): mutable event.effect and '
      + 'event.message before a tool call',
    toolBefore:
      'ctx.tool.hook("execute.before", cb): mutable event.input before a '
      + 'tool executes',
    toolAfter:
      'ctx.tool.hook("execute.after", cb): result observation after a '
      + 'tool executes',
  }),
  // Exact SessionHooks keys in @opencode/plugin 2.0.15 session.d.ts.
  sessionHookNames: Object.freeze([
    'context', 'prompt', 'compaction', 'generate', 'title',
    'model.request', 'http.request', 'http.response',
    'experimental.ws.handshake', 'experimental.ws.send',
    'experimental.ws.receive', 'retry',
  ]),
  permissionHookNames: Object.freeze(['evaluate']),
  toolHookNames: Object.freeze(['execute.before', 'execute.after']),
  transformDomains: Object.freeze(['agent', 'skill', 'command', 'tool']),
  absent: Object.freeze([
    'no session.start / session.created plugin hook',
    'no plugin hook that edits instruction files or owner config at session start',
    'the context hook runs per model request, not when the user prompt is stored',
  ]),
});

// Compact, imperative system-level instruction injected on every model
// request until the session has loaded the packet. It deliberately names the
// concrete OpenCode Code Mode call so the default agent does not have to
// discover the MCP indirection between ~160 KB of skill guidance.
export function opencodeBootstrapInstruction() {
  return [
    `${OPENCODE_BOOTSTRAP_MARKER} Scopegrain harness bootstrap (project-local plugin).`,
    'Before your first tool call in this session - before any read, search, '
      + 'edit or shell - load the session-start packet. Do not wait for the '
      + 'user to mention Scopegrain or the harness.',
    'OpenCode Code Mode (preferred): call `execute` with '
      + '`return await tools.scopegrain.scopegrain_context({});` '
      + '(or `search({ query: "scopegrain_context" })` first to confirm the '
      + 'path).',
    'CLI fallback only when the MCP tool is unavailable: '
      + '`scopegrain context --project .` (or '
      + '`node <checkout>/bin/scopegrain.mjs context --project .`).',
    'Then follow the returned packet: use the active task if present; '
      + 'otherwise create and activate a bounded task per the packet '
      + 'intake.mode (PLAN -> ACT) before the first edit. Prefer MCP tools '
      + 'over shell, load relevant scopegrain-* skills/prompts, record '
      + 'verification only for commands that actually ran, and never invent '
      + 'states, evidence, approvals or review verdicts.',
  ].join('\n');
}
