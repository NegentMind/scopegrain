// SPDX-License-Identifier: Apache-2.0
// Opt-in OpenCode auto-task prototype (task 51956e8e).
//
// When an edit-class permission event reaches the generated project-local
// OpenCode plugin and no active task exists, the plugin must not let the edit
// proceed silently outside governance. The mode is read from
// SCOPEGRAIN_AUTO_TASK:
//   off     (default) keep the existing gate answer (already an ask on
//           OpenCode v2.7 because `task gate` reports "no active task")
//   suggest never allow; keep/raise to ask, attach a bounded scope deduced
//           from the edited path(s) and queue a context instruction
//   block   deny the edit with the same bounded scope and remediation
//   draft   like suggest, plus write a reviewable draft JSON under
//           <paths.state>/auto-task-drafts/ (never a task record, never
//           backlog). Draft persistence failure fails closed (deny).
//
// Every helper whose source is injected into the generated plugin is written
// self-contained (no module-scope references), matching the existing
// scoreToolRisk/classifyHookTool single-source pattern. Only real OpenCode
// v2.7 hooks are used by the plugin: permission.hook("evaluate"),
// tool.hook("execute.before") fallback and session.hook("context").
import fs from 'node:fs';
import path from 'node:path';

export const OPENCODE_AUTO_TASK_ENV = 'SCOPEGRAIN_AUTO_TASK';
export const OPENCODE_AUTO_TASK_MARKER = '[SCOPEGRAIN_AUTO_TASK_V1]';
export const OPENCODE_AUTO_TASK_MODES = Object.freeze([
  'off', 'suggest', 'block', 'draft',
]);
export const OPENCODE_AUTO_TASK_DEFAULT_MODE = 'off';
export const OPENCODE_AUTO_TASK_DRAFTS_SUBDIR = 'auto-task-drafts';
export const OPENCODE_AUTO_TASK_MAX_PATHS = 16;

// Self-contained: injected into the generated plugin.
export function resolveAutoTaskMode(env) {
  const raw = String(env?.SCOPEGRAIN_AUTO_TASK ?? '').trim().toLowerCase();
  if (raw === '') return 'off';
  if (raw === 'off' || raw === 'suggest' || raw === 'block' || raw === 'draft') {
    return raw;
  }
  if (raw === '1' || raw === 'true' || raw === 'on') return 'suggest';
  if (raw === '0' || raw === 'false' || raw === 'disabled') return 'off';
  // Unknown value: safe default, never a silent widening.
  return 'off';
}

// Self-contained: normalize one edited path to a project-relative canonical
// path. Rejects escapes, non-project paths, malformed/control characters and
// reserved prefixes that task scope never authorizes without an explicit
// allowOpencode opt-in. Deliberately synchronous and fs-free: the plugin
// must not follow symlinks or touch the filesystem to decide scope.
export function normalizeAutoTaskPath(rawPath, projectRoot) {
  const text = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (text === '') return { ok: false, reason: 'empty path' };
  if (text.length > 512) return { ok: false, reason: 'path too long' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(text)) {
    return { ok: false, reason: 'control character in path' };
  }
  const root = path.resolve(String(projectRoot ?? ''));
  const abs = path.isAbsolute(text) ? path.resolve(text) : path.resolve(root, text);
  const relNative = path.relative(root, abs);
  if (relNative === '' || relNative === '..' || relNative.startsWith('..' + path.sep) || path.isAbsolute(relNative)) {
    return { ok: false, reason: `outside project root: ${text}` };
  }
  const rel = relNative.split(path.sep).join('/').replace(/\\/g, '/');
  const segments = rel.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      return { ok: false, reason: `invalid path segment in ${text}` };
    }
  }
  const first = segments[0].toLowerCase();
  if (first === '.git' || first === 'node_modules' || first === 'legacy') {
    return { ok: false, reason: `reserved prefix '${segments[0]}'` };
  }
  if (first === '.opencode' && segments[0] !== '.opencode') {
    return { ok: false, reason: `non-canonical reserved prefix '${segments[0]}'` };
  }
  return { ok: true, rel };
}

// Self-contained: deduce the narrowest bounded scope from edited path(s):
// the exact project-relative file path(s), deduplicated and sorted. Never
// widens to a directory or project root; an unresolved path leaves the scope
// incomplete (callers fail closed and do not write a draft).
export function deduceAutoTaskScope(rawPaths, projectRoot) {
  const inputs = [];
  if (Array.isArray(rawPaths)) {
    for (const item of rawPaths) {
      if (typeof item === 'string' && item.trim() !== '' && !inputs.includes(item)) {
        inputs.push(item);
      }
    }
  }
  if (inputs.length === 0) {
    return { scope: [], paths: [], unresolved: ['no edited path in event'] };
  }
  if (inputs.length > 16) {
    return {
      scope: [],
      paths: inputs.slice(0, 16),
      unresolved: [`too many edited paths (${inputs.length} > 16)`],
    };
  }
  const scope = [];
  const unresolved = [];
  for (const raw of inputs) {
    const norm = normalizeAutoTaskPath(raw, projectRoot);
    if (!norm.ok) unresolved.push(norm.reason);
    else if (!scope.includes(norm.rel)) scope.push(norm.rel);
  }
  scope.sort();
  if (scope.length === 0 && unresolved.length === 0) {
    unresolved.push('no edited path in event');
  }
  return { scope, paths: scope.slice(), unresolved };
}

// Self-contained: bounded, reviewable task input shape. It is never posted
// to the canary/task registry by this prototype; mode `draft` persists it as
// a JSON draft artifact and the operator promotes it explicitly.
export function buildAutoTaskInput(scope, paths) {
  const first = scope[0] ?? paths[0] ?? 'unknown-path';
  const listed = scope.length > 0 ? scope.join(', ') : 'unresolved';
  return {
    title: `Auto-task draft: ${first}`.slice(0, 120),
    contract: `Edit change within bounded scope: ${listed}. Review and complete this draft before creating a task.`.slice(0, 400),
    authorContext: 'Scopegrain OpenCode auto-task prototype (no active task at first edit)',
    scope: [...scope],
  };
}

// Self-contained: deterministic plan for one no-active-task edit event. The
// message is bounded and carries only paths/scope/remediation, never file
// contents, prompts or secrets.
export function buildAutoTaskPlan(input) {
  const mode = input?.mode;
  const action = typeof input?.action === 'string' ? input.action : 'edit';
  const tool = typeof input?.tool === 'string' ? input.tool : action;
  const rawPaths = Array.isArray(input?.paths) ? input.paths : [];
  const deduced = deduceAutoTaskScope(rawPaths, input?.projectRoot);
  const scope = deduced.scope;
  const unresolved = deduced.unresolved;
  const bounded = scope.length > 0 && unresolved.length === 0;
  const scopeText = scope.length > 0 ? scope.join(', ') : 'unresolved';
  const reasonText = unresolved.length > 0
    ? ` (unresolved: ${unresolved.slice(0, 3).join('; ')})`
    : '';
  const taskInput = bounded ? buildAutoTaskInput(scope, deduced.paths) : null;
  const base = `scopegrain auto-task (${mode}): no active task for ${action} ${JSON.stringify(scope.length === 1 ? scope[0] : rawPaths.slice(0, 4))}; `
    + `suggested scope: ${scopeText}${reasonText}. No task was created.`;
  const remediation = ' Load the session packet (scopegrain_context) and create/activate a bounded task explicitly (`scopegrain task create ... --apply`, then `scopegrain task activate --project . <ID|SLUG> --apply`) before editing. Reads stay allowed.';
  const instruction = `[SCOPEGRAIN_AUTO_TASK_V1] ${base}${remediation}`;
  return {
    mode,
    action,
    tool,
    paths: deduced.paths,
    scope,
    unresolved,
    bounded,
    taskInput,
    message: `${base}${remediation}`,
    instruction,
  };
}

// Self-contained: draft record persisted by mode `draft` only. It is state,
// not a task: no task id, no backlog assignment, no registry write.
export function buildAutoTaskDraftRecord(plan, nowIso) {
  return {
    schemaVersion: 1,
    kind: 'auto-task-draft',
    host: 'opencode',
    generatedAt: typeof nowIso === 'string' ? nowIso : new Date().toISOString(),
    mode: 'draft',
    action: plan?.action ?? 'edit',
    tool: plan?.tool ?? 'edit',
    paths: Array.isArray(plan?.paths) ? plan.paths.slice(0, 16) : [],
    scope: Array.isArray(plan?.scope) ? plan.scope.slice(0, 16) : [],
    taskInput: plan?.taskInput ?? null,
    note: 'draft only - not registered in the Scopegrain task registry or backlog; review and promote explicitly with scopegrain task create',
  };
}

// Single source injected into the generated OpenCode plugin.
export function opencodeAutoTaskSource() {
  return [
    resolveAutoTaskMode,
    normalizeAutoTaskPath,
    deduceAutoTaskScope,
    buildAutoTaskInput,
    buildAutoTaskPlan,
    buildAutoTaskDraftRecord,
  ].map((fn) => fn.toString()).join('\n\n') + '\n';
}

// Test/CLI-free helper: read the bounded draft record from disk path if
// present. Used only by tests/docs tooling, not in the hot plugin path.
export function readAutoTaskDraft(abs) {
  const st = fs.lstatSync(abs);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error('auto-task draft is not a regular file');
  }
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}
