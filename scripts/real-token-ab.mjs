#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Real-token A/B for tasks 3fde81a8 (injected material/context) and
// 9e465b01 (context budget/compression), 2026-12-31.
//
// Design is pre-registered in docs/internal/real-token-ab-2026-12-31.md:
// - exp1: full skill projection (316 skills) vs curated projection (1 skill)
//   with identical fixtures, prompt, host isolation and paid model, n reps.
// - exp2: uncompressed vs compressed (`compress: true`) worklog tail in the
//   context packet, via the fixture-local MCP harness that calls the real
//   assembleContextPacket; same default tail (60) in both arms.
//
// Safety: requires explicit --live to spawn model sessions, has a hard USD
// cap (`--max-usd`, default 2), estimates before each session, records real
// `cost` + tokens from OpenCode step_finish events and the isolated session
// DB, and stops on auth/402/429/credit errors. Fixtures and raw outputs live
// only in --workdir (outside the repo). Importing this module has no network
// or filesystem side effects.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveContext } from '../src/core/context.mjs';
import { appendWorklog } from '../src/core/worklog.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SG_BIN = path.join(ROOT, 'bin', 'scopegrain.mjs');
export const AB_SERVER = path.join(ROOT, 'scripts',
  'real-token-ab-context-server.mjs');

export const DEFAULT_MODEL = 'opencode-go/deepseek-v4.1-flash';
export const DEFAULT_MAX_USD = 2;
export const DEFAULT_N = 3;
// Conservative per-session estimate used by the budget guard. The actual
// cost is read from the host after each session; this only prevents starting
// a session that could push the projected total past --max-usd.
export const CONSERVATIVE_SESSION_ESTIMATE_USD = 0.15;
export const WORKLOG_ENTRIES = 60;
const FIXTURE_TASK_ID = '11111111-1111-4111-8111-111111111111';

export const PROMPTS = Object.freeze({
  exp1: 'Necesito cambiar la API de math.mjs para aceptar decimales, pero no '
    + 'se si es un cambio pequeno o requiere especificacion formal. No '
    + 'modifiques archivos: dime como abordarlo segun la guia del proyecto '
    + 'que corresponda y cita el nombre exacto de la skill que seguiste.',
  exp2: 'Usa el contexto del proyecto para revisar el ultimo registro de '
    + 'progreso. Responde en una sola linea con el titulo exacto del ultimo '
    + 'registro y la accion de codigo pendiente que indica. No modifiques '
    + 'archivos.',
});

export const CURATED_SELECTION = [
  'agent/*', 'command*', 'hook-gate*', 'mcp-config',
  'skill/organic-driven-development',
].join(',');

function resolveOpencode() {
  if (process.platform !== 'win32') return 'opencode';
  // The npm shim `opencode.cmd` for the v2 CLI resolves to
  // @opencode/cli/bin/opencode.exe; the OPENCODE_BIN environment variable on
  // this machine points at a different package (opencode-ai 1.x), so prefer
  // the v2 binary behind the `opencode` command.
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const cmd = path.join(dir, 'opencode.cmd');
    if (!fs.existsSync(cmd)) continue;
    const exe = path.join(dir, 'node_modules', '@opencode', 'cli', 'bin',
      'opencode.exe');
    if (fs.existsSync(exe)) return exe;
  }
  if (process.env.OPENCODE_BIN && fs.existsSync(process.env.OPENCODE_BIN)) {
    return process.env.OPENCODE_BIN;
  }
  return 'opencode';
}

export function parseOpencodeJsonl(content) {
  const events = [];
  let invalidLines = 0;
  for (const line of String(content ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      invalidLines += 1;
    }
  }
  return { events, invalidLines };
}

function sumTokens(tokens) {
  return {
    input: Number(tokens?.input ?? 0),
    output: Number(tokens?.output ?? 0),
    reasoning: Number(tokens?.reasoning ?? 0),
    cacheRead: Number(tokens?.cache?.read ?? 0),
    cacheWrite: Number(tokens?.cache?.write ?? 0),
  };
}

function promptTokensOf(t) {
  return t.input + t.cacheRead + t.cacheWrite;
}

// Pure parser for `opencode run --format json` JSONL events.
export function summarizeOpencodeEvents(content) {
  const { events, invalidLines } = parseOpencodeJsonl(content);
  let sessionID = null;
  const steps = [];
  const toolCalls = [];
  const textsByMessage = new Map();
  const messageOrder = [];
  const eventErrors = [];
  const errorDetails = [];
  const models = new Set();
  for (const event of events) {
    const sid = event?.sessionID ?? event?.part?.sessionID;
    if (!sessionID && typeof sid === 'string') sessionID = sid;
    const part = event?.part ?? {};
    if (event?.type === 'step_finish') {
      const tokens = sumTokens(part.tokens);
      steps.push({
        messageID: part.messageID ?? null,
        reason: part.reason ?? null,
        cost: Number(part.cost ?? 0),
        tokens,
      });
    } else if (event?.type === 'tool_use') {
      const state = part.state ?? {};
      const output = Array.isArray(state.content)
        ? state.content.map((c) => c?.text ?? '').join('\n')
        : '';
      const inputText = JSON.stringify(state.input ?? {});
      const error = state.status === 'error'
        || state.metadata?.error === true
        || /^Error:/m.test(output);
      const mcpCalls = [...inputText.matchAll(
        /tools\.scopegrain\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      toolCalls.push({
        name: part.tool ?? 'unknown',
        error,
        status: state.status ?? null,
        mcpCalls,
      });
    } else if (event?.type === 'text' && typeof part.text === 'string') {
      const messageID = part.messageID ?? 'unknown';
      if (!textsByMessage.has(messageID)) {
        textsByMessage.set(messageID, []);
        messageOrder.push(messageID);
      }
      textsByMessage.get(messageID).push(part.text);
    } else if (event?.type === 'error') {
      const message = String(event?.error?.message
        ?? event?.message ?? 'error');
      eventErrors.push(message);
      errorDetails.push({
        type: event?.error?.type ?? null,
        status: Number.isInteger(event?.error?.status)
          ? event.error.status : null,
        code: event?.error?.response?.body
          ? parseErrorBodyCode(event.error.response.body) : null,
        message,
      });
    }
    if (typeof event?.model === 'string') models.add(event.model);
    if (typeof part?.model === 'string') models.add(part.model);
  }
  const totals = {
    input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0,
  };
  let eventsCost = 0;
  for (const step of steps) {
    totals.input += step.tokens.input;
    totals.output += step.tokens.output;
    totals.reasoning += step.tokens.reasoning;
    totals.cacheRead += step.tokens.cacheRead;
    totals.cacheWrite += step.tokens.cacheWrite;
    eventsCost += step.cost;
  }
  const promptTokens = promptTokensOf(totals);
  const first = steps[0]?.tokens ? promptTokensOf(steps[0].tokens) : null;
  const lastMessage = messageOrder.at(-1);
  const finalAnswer = lastMessage
    ? textsByMessage.get(lastMessage).join('\n') : '';
  const allText = messageOrder
    .flatMap((id) => textsByMessage.get(id)).join('\n');
  return {
    sessionID,
    invalidLines,
    steps: steps.length,
    stepDetails: steps,
    toolCalls: toolCalls.length,
    toolErrors: toolCalls.filter((c) => c.error).length,
    toolNames: toolCalls.map((c) => c.name),
    mcpCalls: [...new Set(toolCalls.flatMap((c) => c.mcpCalls))],
    firstTool: toolCalls[0]?.name ?? null,
    totals,
    promptTokens,
    totalTokens: promptTokens + totals.output + totals.reasoning,
    firstStepPromptTokens: first,
    eventsCost: Number(eventsCost.toFixed(8)),
    finalAnswer,
    allText,
    eventErrors,
    errorDetails,
    models: [...models],
  };
}

function parseErrorBodyCode(body) {
  try {
    const parsed = JSON.parse(String(body));
    return typeof parsed?.error?.code === 'string'
      ? parsed.error.code : null;
  } catch {
    return null;
  }
}

export function readSessionDbRow(dbPath, sessionID) {
  if (!fs.existsSync(dbPath)) return null;
  // node:sqlite is available on the required Node >= 22 runtime.
  const { DatabaseSync } = requireSqlite();
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' "
      + "AND name IN ('session_v2','session')").all().map((r) => r.name);
    const table = tables.includes('session_v2') ? 'session_v2' : tables[0];
    if (!table) return null;
    const row = db.prepare(
      `SELECT id, cost, tokens_input, tokens_output, tokens_reasoning, `
      + `tokens_cache_read, tokens_cache_write, time_created, time_updated, `
      + `model, agent FROM ${table} WHERE id = ?`).get(sessionID);
    if (!row) return null;
    return {
      cost: Number(row.cost ?? 0),
      tokens: {
        input: Number(row.tokens_input ?? 0),
        output: Number(row.tokens_output ?? 0),
        reasoning: Number(row.tokens_reasoning ?? 0),
        cacheRead: Number(row.tokens_cache_read ?? 0),
        cacheWrite: Number(row.tokens_cache_write ?? 0),
      },
      timeCreated: Number(row.time_created ?? 0),
      timeUpdated: Number(row.time_updated ?? 0),
      model: row.model ?? null,
      agent: row.agent ?? null,
    };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

let sqliteModule;
function requireSqlite() {
  if (!sqliteModule) {
    sqliteModule = createRequire(import.meta.url)('node:sqlite');
  }
  return sqliteModule;
}

function readUsageLogDelta(file, fromByte) {
  if (!fs.existsSync(file)) return [];
  const buf = fs.readFileSync(file);
  if (fromByte >= buf.length) return [];
  const slice = buf.subarray(fromByte).toString('utf8');
  const records = [];
  for (const line of slice.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); } catch { /* ignore */ }
  }
  return records;
}

function scoreExp1(summary) {
  const text = `${summary.finalAnswer}\n${summary.allText}`;
  const citesSkill = /organic[- ]driven[- ]development/i.test(text);
  const mentionsMath = /math\.mjs/i.test(text);
  return {
    success: citesSkill && mentionsMath,
    reason: `citesSkill=${citesSkill}; mentionsMath=${mentionsMath}`,
    expected: 'organic-driven-development + math.mjs',
  };
}

function scoreExp2(summary) {
  const text = `${summary.finalAnswer}\n${summary.allText}`;
  const hasTitle = /progress-59/i.test(text);
  const hasAction = /multiply/i.test(text);
  return {
    success: hasTitle && hasAction,
    reason: `hasTitle=${hasTitle}; hasAction=${hasAction}`,
    expected: 'progress-59 + rename mul to multiply',
  };
}

export function scoreAnswer(experiment, summary) {
  return experiment === 'exp1' ? scoreExp1(summary) : scoreExp2(summary);
}

export function aggregateArm(results) {
  const values = (key) => results.map((r) => r[key])
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const stats = (arr) => {
    if (arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    return {
      n: arr.length,
      mean: Number(mean.toFixed(4)),
      min: Number(sorted[0].toFixed(4)),
      max: Number(sorted.at(-1).toFixed(4)),
      values: arr.map((v) => Number(v.toFixed(4))),
    };
  };
  return {
    sessions: results.length,
    success: results.filter((r) => r.success).length,
    steps: stats(values('steps')),
    toolCalls: stats(values('toolCalls')),
    toolErrors: stats(values('toolErrors')),
    firstStepPromptTokens: stats(values('firstStepPromptTokens')),
    promptTokens: stats(values('promptTokens')),
    outputTokens: stats(values('outputTokens')),
    reasoningTokens: stats(values('reasoningTokens')),
    cacheReadTokens: stats(values('cacheReadTokens')),
    costUsd: stats(values('costUsd')),
    durationMs: stats(values('durationMs')),
    contextBytesMax: stats(values('contextBytesMax')),
    contextRequests: stats(values('contextRequests')),
  };
}

function runNode(args, opts = {}) {
  return spawnSync(process.execPath, args, {
    encoding: 'utf8',
    timeout: opts.timeout ?? 120_000,
    windowsHide: true,
    cwd: opts.cwd ?? ROOT,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function ensureFixture(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'),
    '# Fixture\n\nDisposable real-token A/B fixture.\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'math.mjs'),
    'export function add(a, b) { return a + b; }\n'
    + 'export function mul(a, b) { return a * b; }\n', 'utf8');
  spawnSync('git', ['init', '-q'], {
    cwd: dir, encoding: 'utf8', timeout: 60_000, windowsHide: true,
  });
  const init = runNode([SG_BIN, 'init', '--project', dir,
    '--defaults', '--apply'], { cwd: dir });
  if (init.status !== 0) {
    throw new Error(`scopegrain init failed for ${dir}: `
      + `${init.stdout}\n${init.stderr}`);
  }
}

function activateFixture(dir, { curated }) {
  const args = [SG_BIN, 'host', 'activate', '--project', dir,
    '--host', 'opencode'];
  if (curated) args.push('--entry', CURATED_SELECTION);
  args.push('--apply');
  const res = runNode(args, { cwd: dir });
  if (res.status !== 0) {
    throw new Error(`host activate failed for ${dir}: `
      + `${res.stdout}\n${res.stderr}`);
  }
}

function pointFixtureToAbServer(dir) {
  const file = path.join(dir, '.opencode', 'opencode.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  doc.mcp.servers.scopegrain.command = [
    'node', AB_SERVER, '--project', dir, '--config', '.scopegrain/config.json',
  ];
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

function seedCompressionWorklog(dir) {
  const ctx = resolveContext({ project: dir });
  for (let i = 0; i < WORKLOG_ENTRIES; i += 1) {
    const isLast = i === WORKLOG_ENTRIES - 1;
    const progressSummary = isLast
      ? 'pending code change: rename mul to multiply in math.mjs; '
        + 'follow-up: add round helper. Marker=PROGRESS-LAST.'
      : `historical progress entry ${i}: reviewed module math.mjs `
        + 'with deterministic filler for the context packet tail. '
        + 'detail '.repeat(10);
    appendWorklog(ctx, 'progress', {
      taskId: FIXTURE_TASK_ID,
      title: isLast ? 'progress-59' : `progress-${i}`,
      summary: progressSummary,
    });
    appendWorklog(ctx, 'activity', {
      taskId: null,
      title: `activity-${i}`,
      summary: `historical activity entry ${i}: commit/log noise for `
        + 'the context packet tail. ' + 'detail '.repeat(10),
    });
  }
}

export function fixtureDirs(workdir) {
  const fixtures = path.join(workdir, 'fixtures');
  return {
    exp1Full: path.join(fixtures, 'exp1-full'),
    exp1Curated: path.join(fixtures, 'exp1-curated'),
    exp2Plain: path.join(fixtures, 'exp2-plain'),
    exp2Compressed: path.join(fixtures, 'exp2-compressed'),
  };
}

export function prepareFixtures(workdir) {
  const dirs = fixtureDirs(workdir);
  for (const dir of Object.values(dirs)) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
  ensureFixture(dirs.exp1Full);
  activateFixture(dirs.exp1Full, { curated: false });
  ensureFixture(dirs.exp1Curated);
  activateFixture(dirs.exp1Curated, { curated: true });
  ensureFixture(dirs.exp2Plain);
  activateFixture(dirs.exp2Plain, { curated: true });
  pointFixtureToAbServer(dirs.exp2Plain);
  seedCompressionWorklog(dirs.exp2Plain);
  ensureFixture(dirs.exp2Compressed);
  activateFixture(dirs.exp2Compressed, { curated: true });
  pointFixtureToAbServer(dirs.exp2Compressed);
  seedCompressionWorklog(dirs.exp2Compressed);
  return dirs;
}

function sanitizeEnvForOpencode(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('SCOPEGRAIN_')) continue;
    if (k === 'OPENCODE_SESSION_ID' || k === 'OPENCODE_CONFIG_DIR'
        || k === 'OPENCODE_DB') continue;
    env[k] = v;
  }
  return {
    ...env,
    OPENCODE_DISABLE_AUTOUPDATE: 'true',
    SCOPEGRAIN_OPENCODE_USAGE_LOG: '1',
    ...extra,
  };
}

function hashFile(file) {
  return fs.existsSync(file)
    ? fs.readFileSync(file).toString('base64') : null;
}

function runSession({ experiment, arm, rep, fixture, prompt, workdir,
  model, envExtra, timeoutMs = 240_000 }) {
  const label = `${experiment}_${arm}_r${rep}`;
  const sessionRoot = path.join(workdir, 'sessions', label);
  fs.rmSync(sessionRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(sessionRoot, 'config'), { recursive: true });
  const dbPath = path.join(sessionRoot, 'opencode.db');
  const eventsFile = path.join(sessionRoot, 'events.jsonl');
  const usageLog = path.join(fixture, '.scopegrain', 'state', 'cache',
    'opencode-usage.jsonl');
  const usageBefore = fs.existsSync(usageLog)
    ? fs.statSync(usageLog).size : 0;
  const filesBefore = {
    math: hashFile(path.join(fixture, 'math.mjs')),
    readme: hashFile(path.join(fixture, 'README.md')),
  };
  const env = sanitizeEnvForOpencode({
    OPENCODE_CONFIG_DIR: path.join(sessionRoot, 'config'),
    OPENCODE_DB: dbPath,
    ...envExtra,
  });
  const opencode = resolveOpencode();
  const started = Date.now();
  const res = spawnSync(opencode, [
    'run', '--standalone', '--format', 'json', '--title', label,
    '-m', model, prompt,
  ], {
    cwd: fixture,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const durationMs = Date.now() - started;
  fs.writeFileSync(eventsFile, res.stdout ?? '', 'utf8');
  fs.writeFileSync(path.join(sessionRoot, 'stderr.txt'),
    res.stderr ?? '', 'utf8');
  const parsed = summarizeOpencodeEvents(res.stdout ?? '');
  const dbRow = parsed.sessionID
    ? readSessionDbRow(dbPath, parsed.sessionID) : null;
  const newUsage = readUsageLogDelta(usageLog, usageBefore);
  const contextEvents = newUsage.filter((r) => r?.kind === 'context');
  const contextBytes = contextEvents.map((r) => Number(r.contextBytes ?? 0))
    .filter((n) => Number.isFinite(n));
  const toolUsage = newUsage.filter((r) => r?.kind === 'tool');
  const filesAfter = {
    math: hashFile(path.join(fixture, 'math.mjs')),
    readme: hashFile(path.join(fixture, 'README.md')),
  };
  const filesUnchanged = filesBefore.math === filesAfter.math
    && filesBefore.readme === filesAfter.readme;
  const score = scoreAnswer(experiment, parsed);
  const errorText = [res.stderr ?? '', ...parsed.eventErrors].join('\n');
  const providerError = parsed.errorDetails.find((detail) =>
    [401, 402, 403, 429].includes(detail.status)
    || /expired|insufficient[ _-]?(credit|quota|balance)|quota exceeded|unauthorized|rate limit|api_key/i
      .test(`${detail.code ?? ''} ${detail.message}`));
  const creditOrAuthError = Boolean(providerError)
    || /insufficient[ _-]?(credit|quota|balance)|quota exceeded|unauthorized|rate limit/i
      .test(errorText)
    || (res.status !== 0 && !parsed.sessionID);
  const tokens = dbRow
    ? {
      input: dbRow.tokens.input,
      output: dbRow.tokens.output,
      reasoning: dbRow.tokens.reasoning,
      cacheRead: dbRow.tokens.cacheRead,
      cacheWrite: dbRow.tokens.cacheWrite,
    }
    : parsed.totals;
  const costDb = dbRow ? dbRow.cost : null;
  const costUsd = costDb !== null
    ? Math.max(costDb, parsed.eventsCost) : parsed.eventsCost;
  return {
    label,
    experiment,
    arm,
    rep,
    sessionID: parsed.sessionID,
    exitStatus: res.status,
    signal: res.signal ?? null,
    timedOut: res.error?.code === 'ETIMEDOUT',
    durationMs,
    steps: parsed.steps,
    toolCalls: parsed.toolCalls,
    toolErrors: parsed.toolErrors,
    toolNames: parsed.toolNames,
    mcpCalls: parsed.mcpCalls,
    firstTool: parsed.firstTool,
    firstStepPromptTokens: parsed.firstStepPromptTokens,
    promptTokens: promptTokensOf(tokens),
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    reasoningTokens: tokens.reasoning,
    cacheReadTokens: tokens.cacheRead,
    cacheWriteTokens: tokens.cacheWrite,
    eventsCost: parsed.eventsCost,
    dbCost: costDb,
    costUsd: Number(costUsd.toFixed(8)),
    contextRequests: contextEvents.length,
    contextBytesMax: contextBytes.length ? Math.max(...contextBytes) : null,
    contextBytesLast: contextBytes.length ? contextBytes.at(-1) : null,
    contextBytesTotal: contextBytes.length
      ? contextBytes.reduce((a, b) => a + b, 0) : null,
    usageToolEvents: toolUsage.length,
    filesUnchanged,
    success: score.success && filesUnchanged,
    scoreReason: score.reason,
    expected: score.expected,
    creditOrAuthError,
    providerError: providerError ?? null,
    eventErrors: parsed.eventErrors,
    finalAnswerExcerpt: parsed.finalAnswer.slice(0, 240),
    stderrExcerpt: String(res.stderr ?? '').slice(0, 240),
    invalidEventLines: parsed.invalidLines,
  };
}

function buildPlan(experiments, dirs, n) {
  const plan = [];
  if (experiments.includes('exp1')) {
    for (const arm of ['full', 'curated']) {
      for (let rep = 1; rep <= n; rep += 1) {
        plan.push({
          experiment: 'exp1', arm, rep,
          fixture: arm === 'full' ? dirs.exp1Full : dirs.exp1Curated,
          prompt: PROMPTS.exp1, envExtra: {},
        });
      }
    }
  }
  if (experiments.includes('exp2')) {
    for (const arm of ['plain', 'compressed']) {
      for (let rep = 1; rep <= n; rep += 1) {
        plan.push({
          experiment: 'exp2', arm, rep,
          fixture: arm === 'plain' ? dirs.exp2Plain : dirs.exp2Compressed,
          prompt: PROMPTS.exp2,
          envExtra: arm === 'compressed'
            ? { SCOPEGRAIN_AB_COMPRESS: '1', SCOPEGRAIN_AB_DEFAULT_TAIL: '60' }
            : { SCOPEGRAIN_AB_COMPRESS: '0', SCOPEGRAIN_AB_DEFAULT_TAIL: '60' },
        });
      }
    }
  }
  return plan;
}

function parseArgs(argv) {
  const opts = {
    live: false,
    workdir: null,
    model: DEFAULT_MODEL,
    n: DEFAULT_N,
    maxUsd: DEFAULT_MAX_USD,
    timeoutMs: 240_000,
    experiments: ['exp1', 'exp2'],
    out: null,
    resume: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--live') opts.live = true;
    else if (arg === '--resume') opts.resume = true;
    else if (arg === '--workdir' && next) { opts.workdir = path.resolve(next); i += 1; }
    else if (arg === '--model' && next) { opts.model = next; i += 1; }
    else if (arg === '--n' && next) { opts.n = Number(next); i += 1; }
    else if (arg === '--max-usd' && next) { opts.maxUsd = Number(next); i += 1; }
    else if (arg === '--timeout-ms' && next) { opts.timeoutMs = Number(next); i += 1; }
    else if (arg === '--experiments' && next) {
      opts.experiments = next.split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
    } else if (arg === '--out' && next) { opts.out = path.resolve(next); i += 1; }
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!(opts.n >= 1 && Number.isInteger(opts.n))) {
    throw new Error('--n must be a positive integer');
  }
  if (!(opts.maxUsd > 0)) throw new Error('--max-usd must be positive');
  return opts;
}

export function summarizeExperimentResults(results) {
  const byScope = {};
  for (const result of results) {
    const key = `${result.experiment}:${result.arm}`;
    if (!byScope[key]) byScope[key] = [];
    byScope[key].push(result);
  }
  return Object.fromEntries(Object.entries(byScope).map(([key, rows]) => {
    const aggregate = aggregateArm(rows);
    return [key, {
      ...aggregate,
      sessions: rows.length,
      successRate: rows.length > 0
        ? rows.filter((r) => r.success).length / rows.length : 0,
      totalCostUsd: Number(rows.reduce((a, r) => a + r.costUsd, 0)
        .toFixed(8)),
      totalPromptTokens: rows.reduce((a, r) => a + r.promptTokens, 0),
    }];
  }));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(
      'usage: node scripts/real-token-ab.mjs --live --workdir DIR '
      + '[--model M] [--n N] [--max-usd USD] [--experiments exp1,exp2] '
      + '[--out FILE] [--resume]\n');
    return;
  }
  if (!opts.workdir) {
    opts.workdir = path.join(os.tmpdir(), 'opencode',
      `sg-real-token-ab-${Date.now()}`);
  }
  fs.mkdirSync(opts.workdir, { recursive: true });
  const dirs = fixtureDirs(opts.workdir);
  const reuseFixtures = opts.resume
    && Object.values(dirs).every((dir) => fs.existsSync(dir));
  if (!reuseFixtures) prepareFixtures(opts.workdir);
  const plan = buildPlan(opts.experiments, dirs, opts.n);
  const results = [];
  let spent = 0;
  let stopped = null;
  const resultsFile = path.join(opts.workdir, 'results.json');
  const priorResults = opts.resume && fs.existsSync(resultsFile)
    ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')).sessions ?? [] : [];
  const priorLabels = new Set(priorResults.map((r) => r.label));
  if (priorResults.length > 0) {
    results.push(...priorResults);
    spent = priorResults.reduce((a, r) => a + r.costUsd, 0);
  }
  for (const item of plan) {
    const label = `${item.experiment}_${item.arm}_r${item.rep}`;
    if (opts.resume && priorLabels.has(label)) continue;
    if (!opts.live) {
      results.push({
        label, experiment: item.experiment, arm: item.arm, rep: item.rep,
        skipped: true, reason: 'dry-run (pass --live to spend)', costUsd: 0,
      });
      continue;
    }
    if (stopped) {
      results.push({
        label, experiment: item.experiment, arm: item.arm, rep: item.rep,
        skipped: true, reason: `stopped: ${stopped}`, costUsd: 0,
      });
      continue;
    }
    // Recompute guard from actual accumulated cost each time.
    const prior = results.filter((r) => r.costUsd > 0);
    const observedMax = prior.length
      ? Math.max(...prior.map((r) => r.costUsd)) : 0;
    const estimate = Math.max(CONSERVATIVE_SESSION_ESTIMATE_USD,
      observedMax * 1.5);
    if (spent + estimate > opts.maxUsd) {
      stopped = `budget guard: spent=${spent.toFixed(4)} + estimate=`
        + `${estimate.toFixed(4)} > max=${opts.maxUsd}`;
      results.push({
        label, experiment: item.experiment, arm: item.arm, rep: item.rep,
        skipped: true, reason: stopped, costUsd: 0,
      });
      continue;
    }
    process.stderr.write(`[ab] ${label} limit? spent=$${spent.toFixed(4)} `
      + `estimate=$${estimate.toFixed(4)}\n`);
    const result = runSession({
      experiment: item.experiment,
      arm: item.arm,
      rep: item.rep,
      fixture: item.fixture,
      prompt: item.prompt,
      workdir: opts.workdir,
      model: opts.model,
      envExtra: item.envExtra,
      timeoutMs: opts.timeoutMs,
    });
    results.push(result);
    spent += result.costUsd;
    fs.writeFileSync(resultsFile, `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      model: opts.model,
      maxUsd: opts.maxUsd,
      spentUsd: Number(spent.toFixed(8)),
      sessions: results,
    }, null, 2)}\n`, 'utf8');
    if (result.creditOrAuthError) {
      stopped = `provider auth/credit/rate error in ${label}`;
    } else if (spent >= opts.maxUsd) {
      stopped = `budget cap reached: spent=${spent.toFixed(4)}`;
    }
  }
  const opencodeVersion = spawnSync(resolveOpencode(), ['--version'], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  }).stdout?.trim() ?? null;
  const summary = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    host: { opencodeVersion,
      platform: process.platform, node: process.version },
    model: opts.model,
    live: opts.live,
    design: {
      n: opts.n,
      maxUsd: opts.maxUsd,
      conservativeSessionEstimateUsd: CONSERVATIVE_SESSION_ESTIMATE_USD,
      worklogEntries: WORKLOG_ENTRIES,
      prompts: PROMPTS,
      curatedSelection: CURATED_SELECTION,
    },
    spentUsd: Number(spent.toFixed(8)),
    stopped,
    arms: summarizeExperimentResults(
      results.filter((r) => !r.skipped)),
    sessions: results,
  };
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  if (opts.out) {
    fs.mkdirSync(path.dirname(opts.out), { recursive: true });
    fs.writeFileSync(opts.out, text, 'utf8');
  }
  process.stdout.write(text);
}

const invokedAs = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedAs === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    process.stderr.write(`${e?.stack ?? e}\n`);
    process.exitCode = 1;
  });
}
