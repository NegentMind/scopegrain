// SPDX-License-Identifier: Apache-2.0
// generated-by: scopegrain — machine-local OpenCode gate plugin; regenerate per machine.
// OpenCode v2 auto-discovers this project-local plugin from .opencode/plugins/.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BRIDGE_PATH = "{{bridgePath}}";
const NODE_PATH = "{{nodePath}}";

// Opt-in bounded OpenCode usage telemetry (worktree spike). Disabled by
// default: without SCOPEGRAIN_OPENCODE_USAGE_LOG=1 no telemetry hook is
// registered and no file is touched. The writer stores only bounded facts
// (timestamp, closed tool surface, tool name, active task UUID, duration ms
// and context bytes); never prompts, inputs, commands, outputs or secrets.
const USAGE_LOG_ENV = "{{usageLogEnv}}";
const USAGE_MAX_LINES = {{usageMaxLines}};
const USAGE_MAX_BYTES = {{usageMaxBytes}};
const USAGE_MAX_LINE_BYTES = {{usageMaxLineBytes}};
const USAGE_MAX_DURATION_MS = {{usageMaxDurationMs}};
const USAGE_MAX_CONTEXT_BYTES = {{usageMaxContextBytes}};
const USAGE_PROJECT_ROOT = "{{projectRoot}}";
const USAGE_CONFIG_REL = "{{configRel}}";
const USAGE_SAFE_RE = /^[A-Za-z0-9_.:-]{1,128}(?: [A-Za-z0-9_.:-]{1,64})?$/;
const USAGE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE_LOG_SUBPATH = ['cache', 'opencode-usage.jsonl'];
// OpenCode v2.7 native session bootstrap (prototype). Verified plugin API
// (@opencode/plugin 2.0.15): `ctx.session.hook("context", cb)` receives the
// mutable model-request context whose `system` array holds
// `{ type: "text", text }` parts; pushing a part injects it into the system
// prompt on every model request. There is no `session.start` plugin hook in
// this API, so `context` is the earliest prompt-injection point.
const BOOTSTRAP_MARKER = "{{bootstrapMarker}}";
const BOOTSTRAP_INSTRUCTION = "{{bootstrapInstruction}}";
// Opt-in OpenCode auto-task prototype (task 51956e8e): when an edit-class
// event arrives without an active task, the mode chosen by
// SCOPEGRAIN_AUTO_TASK (off|suggest|block|draft; default off) decides how the
// plugin attaches a bounded scope suggestion/draft to the permission answer.
// Helpers are injected verbatim from src/hosts/opencode-auto-task.mjs.
const AUTO_TASK_MARKER = "{{autoTaskMarker}}";
const AUTO_TASK_DRAFTS_SUBDIR = "{{autoTaskDraftsSubdir}}";
{{autoTaskSource}}
let pendingAutoTaskInstruction = null;
// Opt-in compact skills/prompts discovery index (spike/skills-discovery):
// bounded at render time (<= {{skillsIndexMaxBytes}} UTF-8 bytes, ids + real
// Scopegrain tool names only, never descriptions). Disabled unless
// SCOPEGRAIN_SKILLS_INDEX opts in; injected after the bootstrap on the same
// context hook, idempotently by marker, and a failure injecting it never
// affects the bootstrap, telemetry or the gate.
const SKILLS_INDEX_MARKER = "{{skillsIndexMarker}}";
const SKILLS_INDEX_TEXT = "{{skillsIndexText}}";
const SKILLS_INDEX_ENV = "{{skillsIndexEnv}}";
const SKILLS_INDEX_MAX_BYTES = {{skillsIndexMaxBytes}};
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

function usageEnabled() {
  const value = String(process.env[USAGE_LOG_ENV] ?? '')
    .trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on';
}

function usageSafeName(value) {
  return typeof value === 'string' && USAGE_SAFE_RE.test(value)
    ? value : null;
}

function usageConfigDir() {
  const idx = USAGE_CONFIG_REL.lastIndexOf('/');
  return idx === -1 ? '' : USAGE_CONFIG_REL.slice(0, idx);
}

function usageStateRel() {
  const fallback = usageConfigDir();
  try {
    const parts = USAGE_CONFIG_REL.split('/');
    const configAbs = path.join(USAGE_PROJECT_ROOT, ...parts);
    const st = fs.lstatSync(configAbs);
    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0
      || st.size > 65536) return fallback;
    const cfg = JSON.parse(fs.readFileSync(configAbs, 'utf8'));
    const candidate = cfg?.paths?.state;
    if (typeof candidate !== 'string' || candidate.length === 0
      || candidate.length > 200 || candidate.includes('\\')
      || /^([A-Za-z]:|[\\/])/.test(candidate)) return fallback;
    const segments = candidate.split('/');
    for (const segment of segments) {
      if (segment === '' || segment === '.' || segment === '..'
        || /[\u0000-\u001f]/.test(segment)) return fallback;
    }
    return candidate;
  } catch {
    return fallback;
  }
}

function usageLogAbs() {
  try {
    const root = path.resolve(USAGE_PROJECT_ROOT);
    const state = usageStateRel();
    const segments = state === '' ? [] : state.split('/');
    const abs = path.join(root, ...segments, ...USAGE_LOG_SUBPATH);
    const resolved = path.resolve(abs);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

function usageActiveTask() {
  try {
    const configDir = usageConfigDir();
    const prefix = configDir === '' ? [] : configDir.split('/');
    const pointer = path.join(USAGE_PROJECT_ROOT, ...prefix, 'active-task');
    const st = fs.lstatSync(pointer);
    if (st.isFile() && !st.isSymbolicLink() && st.size <= 256) {
      const id = fs.readFileSync(pointer, 'utf8').trim().toLowerCase();
      if (USAGE_UUID_RE.test(id)) return id;
    }
  } catch {
    // Missing/invalid pointer is simply no task attribution.
  }
  const env = String(process.env.SCOPEGRAIN_TASK ?? '').trim().toLowerCase();
  return USAGE_UUID_RE.test(env) ? env : null;
}

function autoTaskHasActiveTask() {
  if (String(process.env.SCOPEGRAIN_TASK ?? '').trim() !== '') return true;
  try {
    const configDir = usageConfigDir();
    const prefix = configDir === '' ? [] : configDir.split('/');
    const pointer = path.join(USAGE_PROJECT_ROOT, ...prefix, 'active-task');
    const st = fs.lstatSync(pointer);
    // Any existing pointer entry is left to the real gate (fail-closed on
    // an invalid pointer); only a genuinely absent pointer means no task.
    return !!st;
  } catch {
    return false;
  }
}

function stateSubpathAbs(parts) {
  try {
    const root = path.resolve(USAGE_PROJECT_ROOT);
    const state = usageStateRel();
    const segments = state === '' ? [] : state.split('/');
    const abs = path.join(root, ...segments, ...parts);
    const resolved = path.resolve(abs);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

function autoTaskExtractPaths(event) {
  const found = [];
  const add = (value) => {
    if (typeof value === 'string' && value.trim() !== ''
      && !found.includes(value)) found.push(value);
  };
  if (!event || typeof event !== 'object') return found;
  if (Array.isArray(event.resources)) {
    for (const resource of event.resources) add(resource);
  }
  const files = event?.metadata?.files;
  if (Array.isArray(files)) {
    for (const file of files) {
      if (typeof file === 'string') add(file);
      else if (file && typeof file === 'object') {
        for (const key of ['file', 'path', 'file_path', 'filePath']) add(file[key]);
      }
    }
  }
  if (event.input && typeof event.input === 'object') {
    for (const key of ['file_path', 'filePath', 'path', 'target_path',
      'targetPath', 'file']) add(event.input[key]);
    if (Array.isArray(event.input.files)) {
      for (const file of event.input.files) {
        if (typeof file === 'string') add(file);
        else if (file && typeof file === 'object') {
          for (const key of ['file', 'path', 'file_path', 'filePath']) add(file[key]);
        }
      }
    }
  }
  return found;
}

function autoTaskRemember(plan) {
  pendingAutoTaskInstruction = plan && typeof plan.instruction === 'string'
    ? { text: plan.instruction } : null;
}

function autoTaskClearPending() {
  pendingAutoTaskInstruction = null;
}

function autoTaskWriteDraft(plan) {
  try {
    if (!plan?.bounded || !plan.taskInput || !Array.isArray(plan.scope)
      || plan.scope.length === 0) {
      return { ok: false, error: 'cannot deduce a safe bounded scope; draft not written' };
    }
    const dir = stateSubpathAbs([AUTO_TASK_DRAFTS_SUBDIR]);
    if (!dir) return { ok: false, error: 'state directory escapes project root' };
    const root = path.resolve(USAGE_PROJECT_ROOT);
    const key = plan.scope.join('\n');
    const name = `${crypto.createHash('sha256').update(key, 'utf8')
      .digest('hex').slice(0, 16)}.json`;
    const abs = path.join(dir, name);
    if (abs !== root && !abs.startsWith(root + path.sep)) {
      return { ok: false, error: 'draft path escapes project root' };
    }
    fs.mkdirSync(dir, { recursive: true });
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile()) {
        return { ok: false, error: 'draft destination is not a regular file' };
      }
    } catch { /* absent is fine */ }
    const record = buildAutoTaskDraftRecord(plan, new Date().toISOString());
    const payload = `${JSON.stringify(record, null, 2)}\n`;
    if (Buffer.byteLength(payload, 'utf8') > 65536) {
      return { ok: false, error: 'draft exceeds the 64KiB bound' };
    }
    fs.writeFileSync(abs, payload, { encoding: 'utf8' });
    const rel = path.relative(root, abs).split(path.sep).join('/');
    return { ok: true, rel, abs };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

function autoTaskPlanFor(mode, action, tool, paths) {
  const plan = buildAutoTaskPlan({
    mode, action, tool, paths, projectRoot: USAGE_PROJECT_ROOT,
  });
  autoTaskRemember(plan);
  if (mode !== 'draft') return { message: plan.message, error: null };
  const draft = autoTaskWriteDraft(plan);
  if (!draft.ok) {
    return {
      message: `${plan.message} Draft could not be written: ${draft.error}. Failing closed.`,
      error: draft.error,
    };
  }
  plan.instruction = `${plan.instruction} Draft written: ${draft.rel} (not registered, not in backlog; review and create a task explicitly).`;
  autoTaskRemember(plan);
  return {
    message: `${plan.message} Draft written: ${draft.rel} (not registered, not in backlog; review and create a task explicitly).`,
    error: null,
  };
}

function applyAutoTaskPolicy(event, payload) {
  const mode = resolveAutoTaskMode(process.env);
  if (mode === 'off') { autoTaskClearPending(); return; }
  const toolClass = classifyHookTool(payload?.action ?? payload?.tool);
  if (toolClass !== 'edit') return;
  if (autoTaskHasActiveTask()) { autoTaskClearPending(); return; }
  const action = payload?.action ?? 'edit';
  const tool = payload?.tool ?? action;
  const paths = autoTaskExtractPaths(event);
  const planned = autoTaskPlanFor(mode, action, tool, paths);
  let message = planned.message;
  if (mode === 'draft' && planned.error) {
    event.effect = 'deny';
    event.message = message;
    return;
  }
  if (event.effect === 'deny' && typeof event.message === 'string'
    && event.message !== '' && !event.message.includes(message)) {
    message = `${event.message}; ${message}`;
  }
  if (mode === 'block') {
    event.effect = 'deny';
    event.message = message;
    return;
  }
  if (event.effect !== 'deny') event.effect = 'ask';
  event.message = message;
}

function autoTaskToolBeforeMessage(event) {
  const mode = resolveAutoTaskMode(process.env);
  if (mode === 'off') { autoTaskClearPending(); return null; }
  if (classifyHookTool(event?.tool) !== 'edit') return null;
  if (autoTaskHasActiveTask()) { autoTaskClearPending(); return null; }
  const paths = autoTaskExtractPaths(event);
  return autoTaskPlanFor(mode, 'edit', event?.tool ?? 'edit', paths).message;
}

function injectAutoTask(event) {
  if (!event || !Array.isArray(event.system)) return;
  const mode = resolveAutoTaskMode(process.env);
  if (mode === 'off') { autoTaskClearPending(); return; }
  if (autoTaskHasActiveTask()) { autoTaskClearPending(); return; }
  if (!pendingAutoTaskInstruction?.text) return;
  const text = pendingAutoTaskInstruction.text;
  const present = event.system.some((part) =>
    part && typeof part.text === 'string' && part.text === text);
  if (!present) event.system.push({ type: 'text', text });
}

function usageInputTexts(input) {
  const out = [];
  try {
    if (typeof input === 'string') {
      out.push(input.slice(0, 65536));
    } else if (input && typeof input === 'object') {
      for (const key of ['code', 'command', 'cmd', 'script', 'input']) {
        if (typeof input[key] === 'string') {
          out.push(input[key].slice(0, 65536));
        }
      }
    }
  } catch {
    // Never let input inspection touch the caller.
  }
  return out;
}

function usageExtractCliVerb(text) {
  const match = new RegExp(
    '(?:^|[\\s;&|("\\\'`])(?:[^\\s"\\\'`]*[\\\\/])?'
    + 'scopegrain(?:\\.mjs)?\\s+([a-z][a-z0-9-]*)'
    + '(?:\\s+([a-z][a-z0-9-]*))?').exec(text);
  if (!match) return null;
  const combined = match[2] ? `${match[1]} ${match[2]}` : match[1];
  return usageSafeName(combined);
}

function usageExtractCodeTool(text) {
  const re = /tools\.([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)/g;
  let match;
  let seen = 0;
  while ((match = re.exec(text)) !== null && seen < 16) {
    seen += 1;
    const namespace = match[1];
    const name = match[2];
    if (/^(scopegrain|mcp)/i.test(namespace)
      || /^scopegrain_/i.test(name)) {
      const safe = usageSafeName(name);
      if (safe) return safe;
    }
  }
  return null;
}

function usageClassifyTool(tool, input) {
  const raw = usageSafeName(typeof tool === 'string' ? tool : '');
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.startsWith('mcp__') || lower.startsWith('mcp.')) {
    const stripped = usageSafeName(raw.replace(/^mcp(__|\.)/i, ''));
    if (stripped) return { surface: 'mcp', tool: stripped };
  }
  if (lower.startsWith('scopegrain_')) {
    return { surface: 'mcp', tool: raw };
  }
  const texts = usageInputTexts(input);
  const execLike = lower === 'bash' || lower === 'shell' || lower === 'sh'
    || lower === 'exec' || lower === 'terminal'
    || lower.includes('shell') || lower.includes('bash');
  if (execLike) {
    for (const text of texts) {
      const verb = usageExtractCliVerb(text);
      if (verb) return { surface: 'cli', tool: verb };
    }
    return { surface: 'native', tool: raw };
  }
  for (const text of texts) {
    const mcpName = usageExtractCodeTool(text);
    if (mcpName) return { surface: 'mcp', tool: mcpName };
    const verb = usageExtractCliVerb(text);
    if (verb) return { surface: 'cli', tool: verb };
  }
  return { surface: 'native', tool: raw };
}

function usageByteSize(value) {
  try {
    return Buffer.byteLength(
      typeof value === 'string' ? value : JSON.stringify(value ?? null),
      'utf8');
  } catch {
    return 0;
  }
}

function usageContextBytes(event) {
  if (!event || typeof event !== 'object') return null;
  let measured = false;
  let total = 0;
  if (Array.isArray(event.system)) {
    measured = true;
    for (const part of event.system) {
      if (part && typeof part === 'object' && typeof part.text === 'string') {
        total += usageByteSize(part.text);
      } else {
        total += usageByteSize(part);
      }
    }
  }
  if (event.messages !== undefined) {
    measured = true;
    total += usageByteSize(event.messages);
  }
  if (event.tools !== undefined) {
    measured = true;
    total += usageByteSize(event.tools);
  }
  if (!measured || !Number.isFinite(total) || total < 0
    || total > USAGE_MAX_CONTEXT_BYTES) return null;
  return Math.floor(total);
}

function usageReadLines(abs) {
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink() || !st.isFile()) return [];
    const size = st.size;
    const limit = USAGE_MAX_BYTES + USAGE_MAX_LINE_BYTES;
    if (size <= limit) {
      return fs.readFileSync(abs, 'utf8').split('\n')
        .filter((line) => line.trim() !== '');
    }
    const fd = fs.openSync(abs, 'r');
    try {
      const window = USAGE_MAX_BYTES;
      const start = size - window;
      const buf = Buffer.alloc(window);
      let offset = 0;
      while (offset < window) {
        const count = fs.readSync(fd, buf, offset, window - offset,
          start + offset);
        if (count <= 0) break;
        offset += count;
      }
      const slice = buf.subarray(0, offset);
      const nl = slice.indexOf(0x0a);
      const text = (nl === -1 ? Buffer.alloc(0) : slice.subarray(nl + 1))
        .toString('utf8');
      return text.split('\n').filter((line) => line.trim() !== '');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function usageAppendRecord(record) {
  try {
    if (!usageEnabled()) return false;
    const line = `${JSON.stringify(record)}\n`;
    if (Buffer.byteLength(line, 'utf8') > USAGE_MAX_LINE_BYTES) return false;
    const abs = usageLogAbs();
    if (!abs) return false;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    let existing = null;
    try { existing = fs.lstatSync(abs); } catch { existing = null; }
    if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
      return false;
    }
    fs.appendFileSync(abs, line, { encoding: 'utf8' });
    const lines = usageReadLines(abs);
    const totalBytes = lines.length === 0
      ? 0 : Buffer.byteLength(`${lines.join('\n')}\n`, 'utf8');
    if (lines.length <= USAGE_MAX_LINES && totalBytes <= USAGE_MAX_BYTES) {
      return true;
    }
    const kept = [];
    let bytes = 0;
    for (let i = lines.length - 1; i >= 0 && kept.length < USAGE_MAX_LINES;
      i -= 1) {
      const size = Buffer.byteLength(`${lines[i]}\n`, 'utf8');
      if (bytes + size > USAGE_MAX_BYTES) break;
      bytes += size;
      kept.push(lines[i]);
    }
    kept.reverse();
    const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(tmp,
      kept.length === 0 ? '' : `${kept.join('\n')}\n`,
      { encoding: 'utf8', flag: 'wx' });
    try {
      fs.renameSync(tmp, abs);
    } catch {
      try { fs.copyFileSync(tmp, abs); } catch { /* best effort */ }
      try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    }
    return true;
  } catch {
    return false;
  }
}

function usageBuildToolRecord(event, durationMs) {
  const cls = usageClassifyTool(event?.tool, event?.input);
  if (!cls) return null;
  const record = {
    schemaVersion: 1,
    at: new Date().toISOString(),
    kind: 'tool',
    surface: cls.surface,
    tool: cls.tool,
    task: usageActiveTask(),
  };
  if (Number.isFinite(durationMs) && durationMs >= 0
    && durationMs <= USAGE_MAX_DURATION_MS) {
    record.durationMs = Math.floor(durationMs);
  }
  return record;
}

function usageRecordContextEvent(event) {
  try {
    if (!usageEnabled()) return;
    const bytes = usageContextBytes(event);
    if (bytes === null) return;
    usageAppendRecord({
      schemaVersion: 1,
      at: new Date().toISOString(),
      kind: 'context',
      task: usageActiveTask(),
      contextBytes: bytes,
    });
  } catch {
    // Telemetry is best effort and never touches the model request.
  }
}

async function registerUsageTelemetry(ctx) {
  if (!usageEnabled()) return;
  const starts = new Map();
  const maxPending = 256;
  const toolHook = ctx?.tool?.hook;
  if (typeof toolHook !== 'function') return;
  try {
    await toolHook.call(ctx.tool, 'execute.before', (event) => {
      try {
        if (!event || typeof event !== 'object') return;
        const key = event.id === undefined || event.id === null
          ? '' : String(event.id);
        if (key === '' || key.length > 128) return;
        if (starts.size >= maxPending) {
          const oldest = starts.keys().next().value;
          starts.delete(oldest);
        }
        starts.set(key, Date.now());
      } catch {
        // Telemetry observation must never affect the tool call.
      }
    });
  } catch {
    // Registration failure degrades to no duration signal.
  }
  try {
    await toolHook.call(ctx.tool, 'execute.after', (event) => {
      try {
        if (!event || typeof event !== 'object') return;
        const key = event.id === undefined || event.id === null
          ? '' : String(event.id);
        let durationMs;
        if (key !== '' && starts.has(key)) {
          durationMs = Date.now() - starts.get(key);
          starts.delete(key);
        }
        const record = usageBuildToolRecord(event, durationMs);
        if (record) usageAppendRecord(record);
      } catch {
        // Telemetry observation must never affect the tool result.
      }
    });
  } catch {
    // Registration failure degrades to no tool telemetry.
  }
}

function injectBootstrap(event) {
  if (!event || !Array.isArray(event.system)) return;
  const present = event.system.some((part) =>
    part && typeof part.text === 'string'
    && part.text.includes(BOOTSTRAP_MARKER));
  if (present) return;
  event.system.push({ type: 'text', text: BOOTSTRAP_INSTRUCTION });
}

function skillsIndexEnabled() {
  const value = String(process.env[SKILLS_INDEX_ENV] ?? '')
    .trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'on'
    || value === 'yes';
}

function skillsIndexReady() {
  try {
    if (!skillsIndexEnabled()) return false;
    if (typeof SKILLS_INDEX_TEXT !== 'string' || SKILLS_INDEX_TEXT === '') {
      return false;
    }
    if (!SKILLS_INDEX_TEXT.includes(SKILLS_INDEX_MARKER)) return false;
    const bytes = Buffer.byteLength(SKILLS_INDEX_TEXT, 'utf8');
    return bytes > 0 && bytes <= SKILLS_INDEX_MAX_BYTES;
  } catch {
    return false;
  }
}

function injectSkillsIndex(event) {
  if (!event || !Array.isArray(event.system)) return;
  if (!skillsIndexReady()) return;
  const present = event.system.some((part) =>
    part && typeof part.text === 'string'
    && part.text.includes(SKILLS_INDEX_MARKER));
  if (present) return;
  event.system.push({ type: 'text', text: SKILLS_INDEX_TEXT });
}

// Best effort: guidance injection and opt-in usage telemetry must never block
// or break the gate hook registration below. Primary surface is
// `session.hook("context")`; when a host build lacks it, append the
// instruction to the primary agents' in-memory `system` field through
// `agent.transform` instead of touching owner configuration files. Set
// SCOPEGRAIN_BOOTSTRAP=off to disable guidance; telemetry stays off unless
// SCOPEGRAIN_OPENCODE_USAGE_LOG=1 is set.
async function registerBootstrap(ctx) {
  const bootstrapOn = !bootstrapDisabled();
  const telemetryOn = usageEnabled();
  const autoTaskOn = resolveAutoTaskMode(process.env) !== 'off';
  if (!bootstrapOn && !telemetryOn && !autoTaskOn) return;
  const sessionHook = ctx?.session?.hook;
  if (typeof sessionHook === 'function') {
    try {
      await sessionHook.call(ctx.session, 'context', (event) => {
        if (telemetryOn) usageRecordContextEvent(event);
        try { injectAutoTask(event); } catch { /* guidance only */ }
        if (!bootstrapOn) return;
        try { injectBootstrap(event); } catch { /* guidance only */ }
        try { injectSkillsIndex(event); } catch { /* guidance only */ }
      });
      return;
    } catch {
      // Fall through to the in-memory agent prompt fallback.
    }
  }
  if (!bootstrapOn) return;
  const agentTransform = ctx?.agent?.transform;
  if (typeof agentTransform !== 'function') return;
  try {
    await agentTransform.call(ctx.agent, (editor) => {
      const append = (agent) => {
        if (!agent) return;
        let current = typeof agent.system === 'string' ? agent.system : '';
        if (!current.includes(BOOTSTRAP_MARKER)) {
          current = current
            ? `${current}\n\n${BOOTSTRAP_INSTRUCTION}`
            : BOOTSTRAP_INSTRUCTION;
        }
        if (skillsIndexReady() && !current.includes(SKILLS_INDEX_MARKER)) {
          current = current
            ? `${current}\n\n${SKILLS_INDEX_TEXT}`
            : SKILLS_INDEX_TEXT;
        }
        agent.system = current;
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
    try { await registerUsageTelemetry(ctx); } catch { /* best effort */ }
    const permissionHook = ctx?.permission?.hook;
    let permissionError = null;
    if (typeof permissionHook === 'function') {
      try {
        await permissionHook.call(ctx.permission, 'evaluate', (event) => {
          try {
            if (isUngatedClass(event.action, event.tool)) return;
            const payload = {
              action: event.action,
              tool: event.tool ?? event.action,
              resources: event.resources ?? [],
              input: event.input ?? null,
              command: event.command ?? null,
              sessionID: event.sessionID,
            };
            const decision = bridgeDecision(payload);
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
            // Opt-in auto-task overlay (task 51956e8e). Default off keeps
            // the legacy answer byte-for-byte. When enabled it only narrows
            // (ask/deny), never widens a gate decision into allow.
            applyAutoTaskPolicy(event, payload);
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
          const autoMessage = autoTaskToolBeforeMessage(event);
          const decision = bridgeDecision({ tool: event.tool, input: event.input });
          if (decision.decision !== 'allow') {
            throw new Error(autoMessage
              || decision.reason || 'scopegrain task gate denied the edit');
          }
          if (autoMessage) throw new Error(autoMessage);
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
