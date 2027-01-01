// SPDX-License-Identifier: Apache-2.0
// Session-start context packet: one bounded read assembling everything a
// host needs at the top of a new session — project instructions pointer,
// workspace identity, task distribution, ready work, recent progress,
// open goals, pending journal events and the latest session record.
// Read-only; the host reads, Scopegrain never injects or executes.
// Shared by the CLI 'context' command and the scopegrain_context MCP tool
// so both hosts always see the same packet shape.
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import { configRel, resolveInside } from './paths.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
} from './fsx.mjs';
import {
  loadJournalPolicy, loadLimits as loadOperationLimits,
} from './policy.mjs';
import { readProjectSummary } from '../discovery/summary.mjs';
import {
  readStructureIndex, storedStructureStatus, structureStatus,
} from '../discovery/structure.mjs';
import { personalPacketBlock } from './personal-policy.mjs';
import { taskDocMatches } from './taskdoc.mjs';
import { estimateJson, estimateTokens, TOKEN_ESTIMATOR }
  from './tokens.mjs';

// Shared read-only structure freshness probe for doctor/context. Stat-only,
// never writes (debounce 0): stale:true tells the caller to propose the
// generated `recommendedCommand` (structure refresh --apply) to the owner.
export function inspectStructureStatus(ctx) {
  return structureStatus(ctx, { debounceMs: 0 });
}

const TASK_DOC_SCAN_CAP = 500;

// Derived task markdown docs are projections of the authoritative JSON:
// stale state/revision headers degrade trust in the readable surface. Bounded
// read-only scan, returns counts + sample ids; never mutates.
export function inspectTaskDocs(ctx, tasks, locale) {
  const out = { checked: 0, stale: [], missing: [], truncated: false };
  let dirAbs;
  try {
    dirAbs = resolveInside(ctx.projectRoot, ctx.config.paths.tasks,
      'doctor:task-docs');
  } catch {
    return out;
  }
  const st = lstatOrNull(dirAbs);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return out;
  let entries;
  try {
    entries = readDirBounded(dirAbs, TASK_DOC_SCAN_CAP).entries;
  } catch {
    return out;
  }
  const byId = new Map(
    (Array.isArray(tasks) ? tasks : [])
      .filter((t) => t && typeof t.id === 'string')
      .map((t) => [t.id.toLowerCase(), t]));
  const md = entries
    .filter((e) => e.isFile() && !e.isSymbolicLink()
      && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort();
  if (entries.length > TASK_DOC_SCAN_CAP) out.truncated = true;
  for (const name of md) {
    if (out.checked >= TASK_DOC_SCAN_CAP) {
      out.truncated = true;
      break;
    }
    const id = name.slice(0, -3);
    const task = byId.get(id.toLowerCase());
    if (!task) continue;
    const abs = path.join(dirAbs, name);
    let limited;
    try {
      limited = readFileLimited(abs, loadOperationLimits().maxDocumentBytes);
    } catch {
      continue;
    }
    if (limited.exceeded) continue;
    out.checked += 1;
    let text;
    try {
      text = decodeUtf8Strict(limited.content, 'MALFORMED_UTF8', name);
    } catch {
      out.stale.push(task.id);
      continue;
    }
    if (!taskDocMatches(text, task, locale)) out.stale.push(task.id);
  }
  return out;
}

// Apply the documented operational-debt warning threshold: 1% of the journal
// pending capacity (>=1), overridable by the caller for focused diagnostics.
export function outboxWarningThreshold(maxPendingOperations,
  override = undefined) {
  if (Number.isSafeInteger(override) && override > 0) return override;
  const max = Number.isSafeInteger(maxPendingOperations)
    && maxPendingOperations > 0 ? maxPendingOperations : 1;
  return Math.max(1, Math.ceil(max * 0.01));
}

export const OUTBOX_DEFAULT_MAX_AGE_DAYS = 7;

// Second operational trigger (M-07): an old pending index ages out even when
// its count is below the percentage threshold. Age alone never mutates.
export function outboxAgeExceeded(oldestIso, maxAgeDays = undefined,
  nowMs = Date.now()) {
  if (typeof oldestIso !== 'string' || oldestIso === '') return false;
  const at = Date.parse(oldestIso);
  if (!Number.isFinite(at)) return false;
  const days = Number.isFinite(maxAgeDays) && maxAgeDays > 0
    ? maxAgeDays : OUTBOX_DEFAULT_MAX_AGE_DAYS;
  return nowMs - at > days * 24 * 3600 * 1000;
}

// Oldest pending outbox index mtime: cheap lstat over a bounded outbox listing
// (same cap as the journal policy). Never follows symlinks and never writes.
function oldestOutboxIndex(bound, resolveWorkspaceState, policy) {
  try {
    const state = resolveWorkspaceState(bound);
    const outboxAbs = resolveInside(state.operationalRootAbs,
      `${state.stateRel}/journal/outbox`, 'journal outbox');
    const st = lstatOrNull(outboxAbs);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return null;
    const entries = readDirBounded(outboxAbs,
      policy.maxPendingOperations).entries;
    let min = null;
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()
          || !entry.name.endsWith('.json')) continue;
      const s = lstatOrNull(path.join(outboxAbs, entry.name));
      if (s && s.isFile() && (min === null || s.mtimeMs < min)) {
        min = s.mtimeMs;
      }
    }
    return min === null ? null : new Date(min).toISOString();
  } catch {
    return null; // age is advisory; the count remains authoritative
  }
}

const CONTEXT_MD_MAX = 32 * 1024;
const SESSION_CAP = 3;
// Default bounded freshness window for the structure status cache in the
// session-start packet (P-03): repeated session starts inside the window
// serve the stat-only status without re-walking the tree. Callers can
// override with structureDebounceMs (0 disables the cache) and
// --no-structure bypasses it entirely.
const DEFAULT_STRUCTURE_DEBOUNCE_MS = 30_000;
// Default-packet structural caps for the two unbounded task lists (694):
// without them a grown state inflates the session-start packet past the
// advisory packetBudgetTokens ceiling (16000 estTok) — blocked rows repeat
// a task title per open plan dependency, so a few hundred blocked tasks
// alone dwarf every mandatory section. The caps keep the existing entry
// shapes and order (ready stays priority/age order, blocked keeps
// candidate order) and declare the untrimmed totals beside the truncated
// lists (readyTotal/blockedTotal + readyTruncated/blockedTruncated), so
// omission is explicit, never silent; hosts needing the full lists use
// the task/plan list surfaces. The totals byState/open/total are never
// capped.
const TASKS_READY_CAP = 25;
const TASKS_BLOCKED_CAP = 20;

// Documented defaults for the usable-context budget and opt-in worklog
// compression. Kept beside their pure helpers so callers, scripts and docs
// cite one source instead of repeating magic numbers.
export const USABLE_BUDGET_DEFAULT_RESERVE_TOKENS = 2048;
export const USABLE_BUDGET_DEFAULT_RATIO = 0.6;
export const COMPRESS_LOG_DEFAULT_MAX_ENTRIES = 6;

// Usable-context budget: a host's usable working budget is not the raw
// context window. Reserve output/host overhead first, then take a declared
// fraction of what remains. Pure and fail-closed (INVALID_ARGS); only
// invoked when a caller explicitly declares `contextWindowTokens`.
/**
 * @param {{ contextWindowTokens?: number, reserveTokens?: number, ratio?: number }} [options]
 */
export function usableTokenBudget({
  contextWindowTokens,
  reserveTokens = USABLE_BUDGET_DEFAULT_RESERVE_TOKENS,
  ratio = USABLE_BUDGET_DEFAULT_RATIO,
} = {}) {
  if (!Number.isSafeInteger(contextWindowTokens) || contextWindowTokens <= 0) {
    throw err('INVALID_ARGS',
      'contextWindowTokens must be a positive integer');
  }
  if (!Number.isSafeInteger(reserveTokens) || reserveTokens < 0) {
    throw err('INVALID_ARGS',
      'reserveTokens must be a non-negative integer');
  }
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)
      || ratio <= 0 || ratio > 1) {
    throw err('INVALID_ARGS', 'ratio must be a number in (0, 1]');
  }
  if (reserveTokens >= contextWindowTokens) {
    throw err('INVALID_ARGS',
      'reserveTokens must leave room inside contextWindowTokens');
  }
  const available = contextWindowTokens - reserveTokens;
  return Math.max(1, Math.floor(available * ratio));
}

// Opt-in deterministic compression for a worklog tail: keep the first and
// last entries plus evenly spaced interior samples. Lossy by design and
// always declared in the returned `compressed` block; never applied unless
// the caller passes `compress: true`.
export function compressLogEntries(entries,
  maxEntries = COMPRESS_LOG_DEFAULT_MAX_ENTRIES) {
  if (!Array.isArray(entries)) return { entries, compressed: null };
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 2) {
    throw err('INVALID_ARGS', 'maxEntries must be an integer >= 2');
  }
  if (entries.length <= maxEntries) return { entries, compressed: null };
  const picked = [];
  const last = entries.length - 1;
  for (let i = 0; i < maxEntries; i += 1) {
    const index = Math.round((i * last) / (maxEntries - 1));
    if (picked.at(-1) !== index) picked.push(index);
  }
  return {
    entries: picked.map((index) => entries[index]),
    compressed: {
      strategy: 'evenly-spaced-head-tail',
      read: entries.length,
      kept: picked.length,
      maxEntries,
    },
  };
}

/**
 * @param {any} ctx
 * @param {{ tail?: number, timeoutMs?: number, noVantadb?: boolean,
 *   noStructure?: boolean, structureDebounceMs?: number,
 *   explain?: boolean, fields?: string, compact?: boolean,
 *   tokenBudget?: number, contextWindowTokens?: number,
 *   reserveTokens?: number, budgetRatio?: number, compress?: boolean,
 *   outboxMaxAgeDays?: number, outboxWarnThreshold?: number,
 *   catalogBudget?: { profile?: string, with?: string[], tokens?: number } | null }} [opts]
 */
export async function assembleContextPacket(ctx, opts = {}) {
  // Resolve the effective packet budget once: explicit tokenBudget wins;
  // otherwise a declared context window derives a usable budget. Both rules
  // fail closed on malformed inputs before any section is assembled.
  let effectiveTokenBudget = opts.tokenBudget;
  let usableContext = null;
  if (opts.contextWindowTokens !== undefined) {
    const reserveTokens = opts.reserveTokens
      ?? USABLE_BUDGET_DEFAULT_RESERVE_TOKENS;
    const budgetRatio = opts.budgetRatio ?? USABLE_BUDGET_DEFAULT_RATIO;
    const fitted = usableTokenBudget({
      contextWindowTokens: opts.contextWindowTokens,
      reserveTokens, ratio: budgetRatio,
    });
    usableContext = {
      contextWindowTokens: opts.contextWindowTokens,
      reserveTokens,
      ratio: budgetRatio,
      usableTokens: fitted,
    };
    if (effectiveTokenBudget === undefined) effectiveTokenBudget = fitted;
  }
  const noVantadb = opts.noVantadb === true;
  const noStructure = opts.noStructure === true;
  const structureDebounceMs = opts.structureDebounceMs === undefined
    ? DEFAULT_STRUCTURE_DEBOUNCE_MS : opts.structureDebounceMs;
  const timeoutMs = opts.timeoutMs;
  const { listTasks } = await import('./tasks.mjs');
  const { readWorklog, listGoals, isGoalOpen } = await import('./worklog.mjs');
  const { getSession, sessionsDirAbs } = await import('./sessions.mjs');
  const { bindWorkspace, getWorkspace, resolveWorkspaceState } =
    await import('./workspaces.mjs');
  const { countJournalPending } = await import('./journal.mjs');
  const { buildPlanRegistry } = await import('./plans.mjs');
  const { readiness, compareTaskOrder } = await import('./readiness.mjs');
  const { terminalStates } = await import('./policy.mjs');
  // Workspace identity is degradable like the savepoint below: `init`
  // never creates the descriptor and AGENTS.md orders `context` at session
  // start, so a freshly initialized project must still get a usable
  // packet. Only declared absence degrades; a malformed, unreadable or
  // oversized descriptor keeps failing with its own code.
  let workspace = null;
  try {
    workspace = getWorkspace(ctx);
  } catch (e) {
    if (!e || e.code !== 'WORKSPACE_NOT_FOUND') throw e;
  }
  const { tasks } = listTasks(ctx);
  const taskDocs = inspectTaskDocs(ctx, tasks, ctx.config.locale ?? 'en');
  const byState = {};
  for (const t of tasks) byState[t.state] = (byState[t.state] ?? 0) + 1;
  const terminal = new Set(terminalStates());
  const open = tasks.filter((t) => !terminal.has(t.state));
  const tail = opts.tail ?? 5;
  let pendingJournal = 0;
  let pendingJournalOldest = null;
  let pendingJournalError = null;
  // One authenticated binding per packet: the journal count and the
  // savepoint read share it instead of re-reading workspace.json and
  // re-statting the root a second time (every journal read still
  // revalidates the descriptor through the binding, so freshness and the
  // tamper checks are unchanged).
  let workspaceBound = null;
  const journalPolicy = loadJournalPolicy();
  const journalWarnThreshold = outboxWarningThreshold(
    journalPolicy.maxPendingOperations, opts.outboxWarnThreshold);
  if (workspace === null) {
    // No workspace, no journal to read. Keep the historical numeric field
    // at 0 but declare the reason, so a host never mistakes it for
    // "nothing pending".
    pendingJournalError = {
      code: 'WORKSPACE_NOT_FOUND',
      message: 'journal is unavailable without an enrolled workspace; '
        + 'run `scopegrain workspace init --project . --apply`',
    };
  } else {
    try {
      const bound = bindWorkspace(ctx,
        { areaIds: workspace.areas.map((a) => a.id) });
      workspaceBound = bound;
      pendingJournal = countJournalPending(bound);
      if (pendingJournal > 0) {
        pendingJournalOldest = oldestOutboxIndex(
          bound, resolveWorkspaceState, journalPolicy);
      }
    } catch (e) {
      // An unreadable journal is not "nothing pending": it can be the very
      // state that blocks every write. Keep the historical numeric field at
      // 0 but declare the degradation explicitly instead of hiding it.
      pendingJournalError = {
        code: e.code ?? 'INTERNAL', message: String(e.message ?? e),
      };
    }
  }
  // User-owned session-start knowledge: .scopegrain/context.md, bounded.
  const contextMdPath = configRel(ctx, `context.md`);
  let userContext = null;
  try {
    const raw = fs.readFileSync(
      resolveInside(ctx.projectRoot, contextMdPath, 'context.md'), 'utf8');
    userContext = {
      path: contextMdPath, bytes: Buffer.byteLength(raw, 'utf8'),
      truncated: raw.length > CONTEXT_MD_MAX,
      content: raw.length > CONTEXT_MD_MAX
        ? raw.slice(0, CONTEXT_MD_MAX) : raw,
    };
  } catch { /* absent or unreadable — packet carries null */ }
  let sessions = [];
  try {
    const dir = sessionsDirAbs(ctx);
    // P-12: pick the newest SESSION_CAP session files by mtime first and
    // parse only those; older session records are never opened.
    const candidates = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.isSymbolicLink()
        && e.name.endsWith('.json'))
      .map((e) => {
        const file = path.join(dir, e.name);
        const st = lstatOrNull(file);
        return st && st.isFile() && !st.isSymbolicLink()
          ? { name: e.name, mtimeMs: st.mtimeMs } : null;
      })
      .filter(Boolean)
      .sort((a, b) => (b.mtimeMs - a.mtimeMs)
        || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, SESSION_CAP);
    sessions = candidates
      .map((c) => {
        try { return getSession(ctx, c.name.slice(0, -5)); } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      .map((s) => ({ id: s.id, taskId: s.taskId, used: s.used,
        limit: s.limit, revision: s.revision, updatedAt: s.updatedAt }));
  } catch { /* sessions dir absent — empty list */ }
  // Open goals are read from a bounded window: when that window does not
  // cover the whole log an open goal can be missing, so completeness is
  // declared in the packet instead of assumed by the reader.
  let openGoals = [];
  let goalsTruncated = false;
  try {
    const listed = listGoals(ctx);
    goalsTruncated = listed.truncated === true;
    openGoals = listed.goals.filter((g) => isGoalOpen(g.status))
      .map((g) => ({ id: g.id, title: g.title, status: g.status }));
  } catch { /* goals log absent or unreadable — empty list */ }
  // Active-task pointer read once: the packet section and the structure
  // slice both consume it (env SCOPEGRAIN_TASK overrides the persisted
  // <configDir>/active-task file). A dangling pointer degrades to a
  // structured error, never aborts the session-start packet.
  let activeTask = null;
  let activeTaskRecord = null;
  let activeScope = [];
  try {
    const { getActiveTask } = await import('./active.mjs');
    const found = getActiveTask(ctx);
    if (found.task) {
      activeTaskRecord = found.task;
      activeTask = { id: found.task.id, slug: found.task.slug ?? null,
        title: found.task.title, state: found.task.state,
        source: found.source };
      activeScope = Array.isArray(found.task.scope) ? found.task.scope : [];
    }
  } catch (e) {
    activeTask = { error: { code: e.code ?? 'INTERNAL',
      message: String(e.message ?? e) } };
  }
  // Next-step block for the active task (same predicate as check-action):
  // null when no active task is bound, structured error otherwise so a
  // degraded task record never aborts the session-start packet.
  let nextSteps = null;
  if (activeTaskRecord !== null) {
    try {
      const { taskNextSteps } = await import('./next-steps.mjs');
      nextSteps = taskNextSteps(ctx, activeTaskRecord);
    } catch (e) {
      nextSteps = { error: { code: e.code ?? 'INTERNAL',
        message: String(e.message ?? e) } };
    }
  }
  let personalBlock = {};
  try {
    const block = personalPacketBlock(ctx);
    if (block !== null) personalBlock = { personal: block };
  } catch (e) {
    personalBlock = { personal: { error: {
      code: e.code ?? 'INTERNAL', message: String(e.message ?? e) } } };
  }
  /** @type {Record<string, any>} */
  const packet = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    instructions: configRel(ctx, `instructions.md`),
    config: configRel(ctx, `config.json`),
    methodology: ctx.config.methodology,
    intake: ctx.config.intake,
    ...personalBlock,
    // Preferred user language: generated operational artifacts and
    // interactive surfaces follow it (see templates Language policy).
    locale: ctx.config.locale ?? 'en',
    userContext, sessions,
    // Identity only: the absolute root would hand the host (and every
    // MCP client) the operator's filesystem layout. `root` is the
    // basename; `rootAbsolute` says so explicitly.
    project: { name: ctx.projectName ?? null,
      root: path.basename(ctx.projectRoot), rootAbsolute: false },
    // Enrolled identity keeps its historical shape; absence is a declared
    // marker (never invented data) carrying the one repair command.
    workspace: workspace === null
      ? {
        enrolled: false, reason: 'WORKSPACE_NOT_FOUND',
        fix: 'scopegrain workspace init --project . --apply',
      }
      : {
        revision: workspace.revision, areas: workspace.areas.length,
        areaKeys: workspace.areas.map((a) => a.key),
      },
    activeTask,
    nextSteps,
    // Structured context save point: the journaled working-state snapshot
    // (active task, open hypotheses, pending decisions, next step) left by
    // the previous session. Read through its journal proof — a tampered or
    // uncommitted tip degrades to a structured error, never aborts the
    // packet and is never silently adopted as resume state.
    savepoint: await (async () => {
      // No enrolled workspace means no journaled save point can exist:
      // null is the honest answer, not degradation.
      if (workspace === null) return null;
      try {
        const { readVerifiedSavepoint } = await import('./savepoints.mjs');
        const bound = workspaceBound ?? bindWorkspace(ctx,
          { areaIds: workspace.areas.map((a) => a.id) });
        const current = readVerifiedSavepoint(ctx, bound);
        return current === null ? null : current.savepoint;
      } catch (e) {
        // A descriptor removed between the read above and this bind is
        // still declared absence (no save point can exist), not
        // degradation. Every other failure (missing proof for existing
        // bytes, tamper, malformed store) IS degradation and surfaces as a
        // structured error marker.
        if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
        return { error: { code: e.code ?? 'INTERNAL',
          message: String(e.message ?? e) } };
      }
    })(),
    tasks: (() => {
      // V1 records omit disposition entirely — absent == not disposed.
      const candidates = open.filter(
        (t) => t.state === 'PLAN' && t.disposition == null);
      // "Ready" means the ACT gate would let it through: the ONE readiness
      // predicate (readiness.mjs) applies plan membership (transitive
      // dependencies and pending owner decisions), direct dependencies, the
      // stall gate and the methodology gate (spec lock, approvals, formal
      // bindings). If the plan registry cannot be read, readiness cannot be
      // proven: declare the error and claim nothing as ready (fail-closed,
      // same posture as the transition gate).
      const blocked = [];
      let planGovernanceError = null;
      if (candidates.length > 0) {
        // One plan pass and one task index shared by every candidate.
        let planRegistry = null;
        let tasksById = null;
        try {
          planRegistry = buildPlanRegistry(ctx);
          tasksById = new Map(tasks.map((t) => [t.id.toLowerCase(), t]));
        } catch (e) {
          planGovernanceError = {
            code: e.code ?? 'INTERNAL', message: String(e.message ?? e),
          };
        }
        for (const t of candidates) {
          if (planGovernanceError !== null) break;
          try {
            const r = readiness(ctx, t.id,
              { task: t, planRegistry, tasksById });
            const governance = r.reasons.find(
              (x) => x.source === 'governance');
            if (governance !== undefined) {
              // Same fail-closed contract as before: an unprovable membership
              // is a declared registry error, never a silently skipped task.
              planGovernanceError = {
                code: governance.code,
                message: String(governance.detail ?? ''),
              };
              break;
            }
            for (const reason of r.reasons) {
              if (reason.source === 'state') continue;
              blocked.push({
                id: t.id, title: t.title, code: reason.code,
                ...(reason.planKey !== undefined
                  ? { planKey: reason.planKey } : {}),
                ...(reason.memberKey !== undefined
                  ? { memberKey: reason.memberKey } : {}),
                ...(reason.dependencyKey !== undefined
                  ? { dependencyKey: reason.dependencyKey,
                    state: reason.state } : {}),
                ...(reason.dependencyKey === undefined
                    && reason.dependencyId !== undefined
                  ? { dependencyId: reason.dependencyId,
                    state: reason.state } : {}),
                ...(reason.decisionRef !== undefined
                  ? { decisionRef: reason.decisionRef } : {}),
                ...(reason.triage !== undefined
                  ? { triage: reason.triage } : {}),
                ...(reason.source !== 'plan'
                  ? { detail: String(reason.detail ?? '').slice(0, 200) }
                  : {}),
              });
            }
          } catch (e) {
            planGovernanceError = {
              code: e.code ?? 'INTERNAL', message: String(e.message ?? e),
            };
            break;
          }
        }
      }
      const blockedIds = new Set(blocked.map((b) => b.id));
      // Ready work is ordered by what the ACT gate would pick first:
      // priority rank, then oldest first. Unknown/absent priority sorts
      // last rather than first, so a declared priority always wins.
      const readyAll = (planGovernanceError ? [] : candidates)
        .filter((t) => !blockedIds.has(t.id))
        .sort(compareTaskOrder)
        .map((t) => ({ id: t.id, title: t.title,
          priority: t.priority ?? null, backlog: t.backlog ?? null }));
      return {
        total: tasks.length, open: open.length, byState,
        ready: readyAll.slice(0, TASKS_READY_CAP),
        readyTotal: readyAll.length,
        readyTruncated: readyAll.length > TASKS_READY_CAP,
        blocked: blocked.slice(0, TASKS_BLOCKED_CAP),
        blockedTotal: blocked.length,
        blockedTruncated: blocked.length > TASKS_BLOCKED_CAP,
        ...(planGovernanceError ? { planGovernanceError } : {}),
      };
    })(),
    // Session start must survive an unreadable or oversized log: read
    // bounded, degrade to an error marker, never throw the packet.
    progress: (() => {
      try {
        const log = readWorklog(ctx, 'progress', { tail });
        const base = log.truncated
          ? { truncated: true, entries: log.entries }
          : { truncated: false, entries: log.entries };
        if (opts.compress !== true) return base;
        const { entries, compressed } = compressLogEntries(base.entries);
        return compressed === null ? base : { ...base, entries, compressed };
      } catch (e) {
        return { truncated: false, entries: [],
          error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) } };
      }
    })(),
    // Retroactive activity evidence (commits outside the task loop)
    // surfaces alongside progress so session start sees recent work.
    activity: (() => {
      try {
        const log = readWorklog(ctx, 'activity', { tail });
        const base = log.truncated
          ? { truncated: true, entries: log.entries }
          : { truncated: false, entries: log.entries };
        if (opts.compress !== true) return base;
        const { entries, compressed } = compressLogEntries(base.entries);
        return compressed === null ? base : { ...base, entries, compressed };
      } catch (e) {
        return { truncated: false, entries: [],
          error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) } };
      }
    })(),
    goals: openGoals,
    goalsTruncated,
    pendingJournalOperations: pendingJournal,
    pendingJournalError,
    // Advisory warnings (e.g. packetBudgetTokens exceeded) — declared in
    // the packet itself, never silent. Populated after tokenEstimate.
    warnings: [],
    // Structural index freshness: stat-only rescan, never reads contents.
    // stale:true tells the agent to run `structure scan` before relying on
    // cached structure instead of re-analyzing the tree itself.
    // noStructure opts out of the live rescan entirely (stored-index view
    // only, checked:false); structureDebounceMs opts into a time-window
    // cache so repeated session starts skip the O(n) stat walk.
    structure: (() => {
      try {
        const status = noStructure
          ? storedStructureStatus(ctx)
          : structureStatus(ctx, { debounceMs: structureDebounceMs });
        const stale = status.stale === true;
        // Relevant slice: with an active task, carry only the indexed
        // files under its declared scope instead of the whole tree.
        // Bounded (200 rows) and degradable: an unreadable index stays a
        // structured note, never aborts the packet.
        let relevant = null;
        if (activeTask && !activeTask.error && activeScope.length > 0) {
          try {
            const index = readStructureIndex(ctx);
            if (index !== null) {
              const inScope = (rel) => activeScope.some((s) => {
                const norm = String(s).replace(/\\/g, '/').replace(/\/+$/, '');
                if (norm === '' || norm === '.') return true;
                return rel === norm || rel.startsWith(`${norm}/`);
              });
              const scoped = index.files.filter((row) => inScope(row[0]));
              // Stale-index compaction: rows from an outdated index are
              // untrustworthy and dominated the session packet (~23 KB for
              // a 200-row slice observed on VantaDB). When the fingerprint
              // check proved the index stale, keep only counts/state and
              // the recommended refresh command, so the packet stays small
              // and points at the fix. The full slice returns once the
              // index is refreshed (or when status is unchecked, e.g.
              // --no-structure).
              if (stale) {
                relevant = {
                  activeTaskId: activeTask.id, scope: activeScope,
                  matched: scoped.length, total: index.files.length,
                  files: [],
                  filesOmitted: true,
                  filesOmittedReason: 'structure-index-stale',
                };
              } else {
                const rows = scoped
                  .map(([p, lang, bytes, lines, functions, complexity]) =>
                    ({ path: p, lang, bytes, lines, functions, complexity }));
                relevant = {
                  activeTaskId: activeTask.id, scope: activeScope,
                  matched: rows.length, total: index.files.length,
                  files: rows.slice(0, 200),
                };
              }
            }
          } catch (e) {
            relevant = { error: { code: e.code ?? 'INTERNAL' } };
          }
        }
        return relevant === null ? status : { ...status, relevant };
      } catch {
        return { indexed: false, stale: null, summary: null };
      }
    })(),
    // Persisted discovery summary (<configDir>/discovery.json
    // projectSummary, written by init / inspect --save): languages with
    // exactly ONE main language, the detected goal/spec and representative
    // modules. Tolerant of old documents: a discovery.json without the
    // section degrades to available:false with an explicit reason, never a
    // throw and never invented data.
    discovery: (() => {
      const rel = configRel(ctx, 'discovery.json');
      try {
        const abs = resolveInside(ctx.projectRoot, rel, 'discovery');
        const st = lstatOrNull(abs);
        if (!st || !st.isFile() || st.isSymbolicLink()) {
          return { available: false, reason: 'DISCOVERY_NOT_FOUND', path: rel };
        }
        const limited = readFileLimited(
          abs, loadOperationLimits().maxDocumentBytes);
        if (limited.exceeded) {
          return { available: false, reason: 'DISCOVERY_TOO_LARGE', path: rel };
        }
        let doc;
        try {
          doc = JSON.parse(
            decodeUtf8Strict(limited.content, 'MALFORMED_JSON', rel));
        } catch {
          return { available: false, reason: 'DISCOVERY_MALFORMED', path: rel };
        }
        const summary = readProjectSummary(doc);
        if (summary === null) {
          return { available: false, reason: 'DISCOVERY_SUMMARY_ABSENT',
            path: rel };
        }
        return { available: true, path: rel, ...summary };
      } catch (e) {
        return { available: false, reason: e.code ?? 'INTERNAL', path: rel };
      }
    })(),
    // Automatic project-level rehydration: one bounded memory_search
    // over the project's own l1/sg-<projectHash> namespace when a
    // VantaDB backend is enrolled — project-scoped, never the global
    // L1 recall pool. Degradable like the rest of the packet.
    vantadb: await (async () => {
      if (noVantadb === true) {
        return { enrolled: null, recall: null, skipped: true };
      }
      try {
        const { projectRehydration } = await import(
          '../integrations/vantadb-rehydrate.mjs');
        return await projectRehydration({
          ctx, timeoutMs,
        });
      } catch (e) {
        return { enrolled: null, recall: null,
          error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) } };
      }
    })(),
    // Opt-in catalog package budget (612): with a large ECC catalog mounted,
    // the eager index a host discovers is the injected context cost while
    // resource bodies stay on-demand material (744's available-vs-injected
    // split). The section carries the bounded summary only - never the index
    // rows themselves - so it scales with the catalog, not with the packet.
    // Absent by default: this is strictly opt-in like tokenBudget.
    ...(opts.catalogBudget === undefined ? {} : {
      catalogBudget: await (async () => {
        const req = opts.catalogBudget;
        if (req === null || typeof req !== 'object' || Array.isArray(req)) {
          throw err('INVALID_ARGS', 'catalogBudget must be an object');
        }
        try {
          const { loadWorkspaceCatalog, resolveEccSelection } =
            await import('./catalog.mjs');
          const { loadLimits } = await import('./policy.mjs');
          const catalog = loadWorkspaceCatalog(ctx,
            { requireSelection: true });
          // One budget number across the packet: an explicit request wins,
          // then the shared --token-budget opt-in (306), then the advisory
          // packetBudgetTokens ceiling from policy.
          const shared = Number.isInteger(effectiveTokenBudget)
              && effectiveTokenBudget > 0 ? effectiveTokenBudget : undefined;
          const tokens = req.tokens ?? shared
            ?? loadLimits().packetBudgetTokens;
          const sel = resolveEccSelection(catalog, {
            profile: req.profile,
            with: req.with ?? [],
            budgetTokens: tokens,
          });
          return {
            profile: sel.profile,
            capabilities: sel.capabilities,
            entries: {
              total: sel.totals.entries,
              kept: sel.counts.total,
              truncated: sel.truncated.entries,
            },
            index: {
              estimatedTokens: sel.budget.estimatedTokens,
              requestedTokens: sel.budget.requestedTokens,
              estimator: sel.budget.estimator,
              basis: sel.budget.basis,
              withinBudget: sel.budget.withinBudget,
            },
            // Bodies are material available on disk, not injected context.
            bodies: { bytes: sel.totals.bytes, onDemand: true },
            byKind: sel.summary.byKind,
            byTier: sel.summary.byTier,
            warnings: sel.warnings,
          };
        } catch (e) {
          // A malformed request stays a caller error; an unreadable catalog
          // degrades to a declared marker like the rest of the packet.
          if (e.code === 'INVALID_ARGS') throw e;
          return { error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) } };
        }
      })(),
    }),
  };
  // Actionable operational-debt warnings (non-blocking, declared in the
  // packet itself): the operator decides whether to drain the outbox, refresh
  // the structure index or regenerate stale derived task docs. Counts and
  // oldest index are included so the warning is self-sufficient.
  if (pendingJournalError === null && pendingJournal > 0
      && (pendingJournal >= journalWarnThreshold
        || outboxAgeExceeded(pendingJournalOldest, opts.outboxMaxAgeDays))) {
    const atCapacity = pendingJournal >= journalPolicy.maxPendingOperations;
    const aged = outboxAgeExceeded(pendingJournalOldest, opts.outboxMaxAgeDays);
    const ageDays = Number.isFinite(opts.outboxMaxAgeDays)
      && opts.outboxMaxAgeDays > 0
      ? opts.outboxMaxAgeDays : OUTBOX_DEFAULT_MAX_AGE_DAYS;
    const reason = atCapacity
      ? ` at pending capacity (${journalPolicy.maxPendingOperations})`
      : pendingJournal >= journalWarnThreshold
        ? ` above warning threshold ${journalWarnThreshold}`
          + ` (1% of ${journalPolicy.maxPendingOperations})`
        : ` oldest index older than ${ageDays} day(s)`;
    packet.warnings.push(
      `journal outbox: ${pendingJournal} pending projection(s)`
        + (pendingJournalOldest
          ? `, oldest index ${pendingJournalOldest}` : '')
        + reason + (aged && !atCapacity
          && pendingJournal >= journalWarnThreshold
          ? `; oldest index also older than ${ageDays} day(s)` : '')
        + '; decide: `scopegrain vantadb sync --project . --apply` to drain'
        + ' or `scopegrain journal compact --project . --retire-pending'
        + ' --reason TEXT --apply` to retire pending projections');
  }
  if (packet.structure?.indexed === true && packet.structure.stale === true) {
    packet.warnings.push(
      'structure index stale'
        + (packet.structure.recommendedCommand
          ? `; run \`${packet.structure.recommendedCommand}\``
          : '; run `scopegrain structure refresh --project . --apply`'));
  }
  if (taskDocs.stale.length > 0) {
    const first = taskDocs.stale[0];
    packet.warnings.push(
      `task docs stale: ${taskDocs.stale.length} of ${taskDocs.checked}`
        + ' derived markdown doc(s) no longer match task JSON'
        + ' (state/revision drift); regenerate with `scopegrain task doc'
        + ' --project . ' + first + ' --apply` (and the other stale ids)');
  }
  // Adaptive trim (opt-in via tokenBudget, or derived from a declared usable
  // context window): shed the lowest-value payload until the rough estimate
  // fits, then the block below reports the exact result. Sections are
  // dropped in ascending value: shared-memory rehydration, the opt-in
  // catalog summary (per-kind rows first, then the whole section), worklog
  // tails, then session records. Every drop is declared in the packet, never
  // silent; what cannot be dropped (tasks, workspace identity) stays and is
  // reported as over budget. An explicit tokenBudget always wins over the
  // window-derived figure; both are reported when a window is declared.
  if (Number.isInteger(effectiveTokenBudget) && effectiveTokenBudget > 0) {
    packet.budget = { requestedTokens: effectiveTokenBudget };
    if (usableContext !== null) {
      packet.budget.usableContext = usableContext;
      packet.budget.derivedFromUsableContext = opts.tokenBudget === undefined;
    }
    // P-06: track the serialized size incrementally. Section-level drops
    // (a handful) re-estimate; per-entry pops subtract the exact JSON
    // contribution of the removed item (comma + JSON.stringify(item))
    // instead of re-serializing the whole packet for every pop.
    let current = estimateJson(packet);
    const over = () => current.estimatedTokens > effectiveTokenBudget;
    const resync = () => { current = estimateJson(packet); };
    if (over() && packet.vantadb) {
      packet.vantadb = { enrolled: packet.vantadb.enrolled ?? null,
        recall: null, skipped: true, droppedForBudget: true };
      resync();
    }
    if (over() && packet.catalogBudget?.index !== undefined) {
      if (packet.catalogBudget.byKind !== undefined) {
        delete packet.catalogBudget.byKind;
        packet.catalogBudget.byKindDroppedForBudget = true;
        resync();
      }
      if (over()) {
        packet.catalogBudget = {
          ...(packet.catalogBudget.byKindDroppedForBudget
            ? { byKindDroppedForBudget: true } : {}),
          droppedForBudget: true,
          entries: packet.catalogBudget.entries,
          index: packet.catalogBudget.index,
        };
        resync();
      }
    }
    for (const key of ['activity', 'progress']) {
      const section = packet[key];
      if (!Array.isArray(section?.entries)) continue;
      const read = section.entries.length;
      // Keep at least one entry before dropping it: one recent item plus a
      // declared summary carries more history per token than an empty list.
      while (over() && section.entries.length > 1) {
        const removed = section.entries.pop();
        const removedBytes = Buffer.byteLength(JSON.stringify(removed), 'utf8');
        const bytes = Math.max(0, current.bytes - removedBytes - 1);
        current = {
          estimatedTokens: Math.ceil(bytes / 4),
          estimator: TOKEN_ESTIMATOR,
          bytes,
        };
      }
      if (section.entries.length < read) {
        section.droppedForBudget = true;
        section.summary = {
          read, kept: section.entries.length,
          firstAt: section.entries[0]?.at ?? null,
          lastAt: section.entries.at(-1)?.at ?? null,
        };
        resync();
      }
    }
    if (over() && Array.isArray(packet.sessions) && packet.sessions.length) {
      packet.sessions = [];
      packet.sessionsDroppedForBudget = true;
      resync();
    }
    packet.budget.withinBudget = !over();
    if (packet.budget.withinBudget === false) {
      // Visible alert: the budget block alone is not a warning surface. This
      // runs before tokenEstimate so the warning's own bytes are part of the
      // declared figures, and it fires for both explicit --token-budget and
      // window-derived budgets even when other warnings already exist.
      packet.warnings.push(
        `context packet exceeds ${opts.tokenBudget === undefined
          ? 'usable-window' : 'requested'} budget=${effectiveTokenBudget} `
        + `estTok (estimator ${TOKEN_ESTIMATOR}) after trim; irreducible `
        + 'sections remain');
    }
  }
  // Local token estimate (heuristic, never the host's real tokenizer):
  // per-section costs over the assembled packet plus two packet figures.
  // userContext is measured on the returned content — post 32 KiB cap —
  // and flagged when that content only covers a truncated file. Advisory
  // and degradable like the rest: a failure yields null, not an abort.
  //
  // `total` keeps its historical contract: the estimate of the packet
  // WITHOUT the tokenEstimate block (declared via excludesSelf). `wire`
  // is the honest self-inclusive figure — the serialized packet including
  // the block itself. The figure lives inside the block it measures, so
  // it is iterated to a fixed point: digit-width changes stabilize in a
  // few passes, after which wire === estimateJson(packet) exactly.
  try {
    const { loadLimits } = await import('./policy.mjs');
    const budget = loadLimits().packetBudgetTokens;
    // Two passes: when the wire figure exceeds the advisory budget a
    // warning is pushed and the block is recomputed once so the declared
    // figures already include the warning's own bytes. The pushed flag is
    // specific to this warning: another unrelated warning must never
    // suppress the budget alert (regression covered by the context wave).
    let budgetWarningPushed = false;
    for (let pass = 0; pass < 2; pass++) {
      delete packet.tokenEstimate;
      const sections = {};
      for (const [key, value] of Object.entries(packet)) {
        if (key === 'userContext') {
          const est = value !== null && typeof value === 'object'
              && typeof value.content === 'string'
            ? estimateTokens(value.content)
            : estimateJson(value);
          sections[key] = { ...est,
            coversTruncatedContent: value?.truncated === true };
        } else {
          sections[key] = estimateJson(value);
        }
      }
      const total = estimateJson(packet).estimatedTokens;
      packet.tokenEstimate = {
        estimator: TOKEN_ESTIMATOR,
        excludesSelf: true,
        total,
        wire: null,
        sections,
      };
      // P-06: the wire figure only changes the tokenEstimate.wire block;
      // one full serialization gives the packet bytes with wire:null, and
      // each fixed-point step updates the size arithmetically from the
      // wire block's own JSON length instead of re-serializing the whole
      // packet (up to 8 times).
      const nullBytes = estimateJson(packet).bytes;
      let prev = null;
      for (let i = 0; i < 8; i++) {
        let m;
        if (packet.tokenEstimate.wire === null) {
          m = { estimatedTokens: Math.ceil(nullBytes / 4),
            estimator: TOKEN_ESTIMATOR, bytes: nullBytes };
        } else {
          const wireLen = Buffer.byteLength(
            JSON.stringify(packet.tokenEstimate.wire), 'utf8');
          const bytes = nullBytes + wireLen - 4;
          m = { estimatedTokens: Math.ceil(bytes / 4),
            estimator: TOKEN_ESTIMATOR, bytes };
        }
        if (prev !== null && m.estimatedTokens === prev.estimatedTokens
            && m.bytes === prev.bytes) break;
        prev = m;
        packet.tokenEstimate.wire = m;
      }
      const exceeded = Number.isInteger(budget) && budget > 0
        && packet.tokenEstimate.wire.estimatedTokens > budget;
      if (!exceeded || budgetWarningPushed) break;
      packet.warnings.push(
        `context packet is ~${packet.tokenEstimate.wire.estimatedTokens} `
          + `estTok (estimator ${TOKEN_ESTIMATOR}), over advisory `
          + `packetBudgetTokens=${budget}`);
      budgetWarningPushed = true;
    }
  } catch {
    packet.tokenEstimate = null;
  }
  if (opts.explain === true) {
    packet.explain = explainPacket(ctx, packet, opts);
  }
  return packet;
}

// X-ray layer (opt-in via opts.explain): per-section provenance of the
// assembled packet — where each section's data came from, the selection
// rule that included it and what degraded or was skipped by flags.
// Pure projection over the packet plus declared opts; it runs after
// tokenEstimate, so the estimate figures never cover this block.
// Unknown future keys degrade to a generic entry rather than going
// undocumented.
/**
 * @param {any} ctx
 * @param {any} packet
 * @param {any} opts
 */
function explainPacket(ctx, packet, opts) {
  const sections = {};
  const push = (k, source, basis, notes = []) => {
    sections[k] = {
      source, basis,
      estimatedTokens:
        packet.tokenEstimate?.sections?.[k]?.estimatedTokens ?? null,
      ...(notes.length ? { notes } : {}),
    };
  };
  const memory = ctx.config.paths.memory;
  const state = ctx.config.paths.state;
  const tail = opts.tail ?? 5;
  for (const k of Object.keys(packet)) {
    if (k === 'explain') continue;
    switch (k) {
      case 'schemaVersion':
        push(k, 'packet contract', 'shape marker'); break;
      case 'generatedAt':
        push(k, 'runtime clock', 'assembly timestamp'); break;
      case 'instructions':
        push(k, packet.instructions,
          'pointer to the project instructions file'); break;
      case 'config':
        push(k, packet.config, 'pointer to the project config'); break;
      case 'methodology':
        push(k, 'config.methodology', 'workflow mode'); break;
      case 'intake':
        push(k, 'config.intake', 'request intake mode'); break;
      case 'locale':
        push(k, 'config.locale', 'operational-artifact language'); break;
      case 'userContext': {
        const notes = [];
        if (packet.userContext === null) {
          notes.push('file absent or unreadable — null');
        } else if (packet.userContext.truncated === true) {
          notes.push(`content truncated at the ${CONTEXT_MD_MAX / 1024} KiB cap`);
        }
        push(k, configRel(ctx, 'context.md'),
          `owner session knowledge, bounded ${CONTEXT_MD_MAX / 1024} KiB`,
          notes);
        break;
      }
      case 'sessions':
        push(k, `${state}/sessions`,
          `${packet.sessions.length} most recent by updatedAt `
            + `(cap ${SESSION_CAP})`);
        break;
      case 'project':
        push(k, 'project.root', 'project identity'); break;
      case 'workspace':
        if (packet.workspace.enrolled === false) {
          push(k, `${state}/workspace.json`, 'workspace identity (not enrolled)',
            [`absent: ${packet.workspace.reason}`,
              `fix: ${packet.workspace.fix}`]);
        } else {
          push(k, `${state}/workspace.json`,
            `${packet.workspace.areas} area(s), revision `
              + `${packet.workspace.revision}`);
        }
        break;
      case 'nextSteps': {
        push(k, 'active-task pointer + workflow policy',
          packet.nextSteps === null
            ? 'no active task bound'
            : 'permitted actions, legal next states and missing ACCEPT evidence');
        break;
      }
      case 'activeTask': {
        const notes = [];
        if (packet.activeTask?.error) {
          notes.push(`dangling pointer: ${packet.activeTask.error.code}`);
        } else if (packet.activeTask === null) {
          notes.push('no active task pointer');
        }
        push(k, 'env SCOPEGRAIN_TASK or <configDir>/active-task',
          'active task pointer', notes);
        break;
      }
      case 'savepoint': {
        const notes = [];
        if (packet.savepoint?.error) {
          notes.push(`degraded: ${packet.savepoint.error.code}`);
        } else if (packet.savepoint === null) {
          notes.push('no save point recorded (or no journaled workspace)');
        } else {
          notes.push(`revision ${packet.savepoint.revision}, updated `
            + `${packet.savepoint.updatedAt}`);
        }
        push(k, `${state}/savepoint.json`,
          'journaled structured context save point (verified tip)', notes);
        break;
      }
      case 'tasks': {
        const notes = packet.tasks.readyTruncated === true
            || packet.tasks.blockedTruncated === true
          ? ['ready/blocked lists capped for the default packet — '
            + 'untrimmed totals in readyTotal/blockedTotal']
          : [];
        push(k, ctx.config.paths.tasks,
          'ready = the ONE ACT-gate readiness predicate '
            + `(readiness.mjs: state PLAN, no disposition, no plan/owner/stall/`
            + `methodology blocker) (${packet.tasks.readyTotal ?? packet.tasks.ready.length} ready, `
            + `${packet.tasks.ready.length} shown)`, notes);
        break;
      }
      case 'progress':
      case 'activity': {
        // BC-VI-008 residual (464): truncated:true is the NORMAL case for
        // any log exceeding the tail, not a degradation. Say so in words
        // ('older entries beyond tail') so a host does not misread it,
        // and keep it distinct from a genuine read error.
        const section = packet[k];
        const notes = section?.error
          ? [`read error: ${section.error.code}`]
          : section?.truncated === true
            ? ['older entries beyond tail — tail window only, '
              + 'not a read degradation']
            : [];
        push(k, `${memory}/${k}.jsonl`, `tail ${tail}`, notes);
        break;
      }
      case 'goals':
        push(k, `${memory}/goals.jsonl`, 'non-terminal status (isGoalOpen)',
          packet.goals.length === 0 ? ['no open goals'] : []);
        break;
      case 'goalsTruncated':
        push(k, `${memory}/goals.jsonl`,
          'goals window completeness (bounded read)',
          packet.goalsTruncated
            ? ['goals log truncated — open goals may be missing']
            : []);
        break;
      case 'pendingJournalOperations':
        push(k, 'journal outbox', 'pending operations count'); break;
      case 'pendingJournalError':
        push(k, 'journal outbox', 'journal readability (degradation marker)',
          packet.pendingJournalError
            ? [`journal unreadable: ${packet.pendingJournalError.code}`]
            : ['journal readable']);
        break;
      case 'warnings':
        push(k, 'assembly', 'advisory warnings emitted this packet',
          packet.warnings.length === 0 ? ['none'] : []);
        break;
      case 'structure': {
        const notes = [];
        if (opts.noStructure === true) {
          notes.push('--no-structure: stored-index view, no live rescan');
        } else if (opts.structureDebounceMs !== undefined) {
          notes.push(`debounce window ${opts.structureDebounceMs} ms`);
        }
        if (packet.structure?.stale === true) {
          notes.push('index stale — run structure refresh');
        }
        push(k, `${state}/cache/structure-index.json`,
          'structural code index freshness (stat-only)', notes);
        break;
      }
      case 'discovery': {
        const notes = [];
        if (packet.discovery.available === false) {
          notes.push(`unavailable: ${packet.discovery.reason}`);
        } else {
          notes.push(`${packet.discovery.languages.length} language(s), main `
            + `${packet.discovery.mainLanguage ?? 'none'} `
            + `(${packet.discovery.languageSource})`);
          if (packet.discovery.goal) {
            notes.push(`goal from ${packet.discovery.goal.source} `
              + `(${packet.discovery.goal.confidence})`);
          } else {
            notes.push('no goal detected');
          }
          if (packet.discovery.truncated) {
            notes.push('summary truncated by scan limits');
          }
        }
        push(k, configRel(ctx, 'discovery.json'),
          'persisted project summary (languages/goal/modules), bounded and tolerant',
          notes);
        break;
      }
      case 'vantadb': {
        const notes = [];
        if (opts.noVantadb === true) {
          notes.push('excluded by --no-vantadb');
        }
        if (packet.vantadb?.error) {
          notes.push(`rehydration error: ${packet.vantadb.error.code}`);
        }
        if (packet.vantadb?.enrolled === false) {
          notes.push('backend not enrolled');
        }
        push(k, 'src/integrations/vantadb-rehydrate.mjs',
          'project-scoped memory rehydration (optional backend)', notes);
        break;
      }
      case 'catalogBudget': {
        const notes = [];
        if (packet.catalogBudget.error) {
          notes.push(`degraded: ${packet.catalogBudget.error.code}`);
        } else {
          notes.push(`${packet.catalogBudget.entries.kept} of `
            + `${packet.catalogBudget.entries.total} entries kept, `
            + `${packet.catalogBudget.index.estimatedTokens} estTok eager `
            + 'index (bodies on demand)');
          if (packet.catalogBudget.entries.truncated) {
            notes.push('truncated by budgetTokens — untrimmed totals declared');
          }
          if (packet.catalogBudget.index.withinBudget === false) {
            notes.push('still over budget after truncation');
          }
        }
        if (packet.catalogBudget.byKindDroppedForBudget) {
          notes.push('per-kind summary dropped by --token-budget');
        }
        if (packet.catalogBudget.droppedForBudget) {
          notes.push('section trimmed by --token-budget');
        }
        push(k, 'workspace catalog + resolveEccSelection',
          'projected-index budget: injected metadata vs on-demand bodies',
          notes);
        break;
      }
      case 'budget': {
        const notes = [packet.budget.withinBudget
          ? 'fits after trim'
          : 'still over budget: irreducible sections remain'];
        if (packet.budget.derivedFromUsableContext === true) {
          notes.push('budget derived from usable context window '
            + `(${packet.budget.usableContext.contextWindowTokens} - `
            + `${packet.budget.usableContext.reserveTokens} = usable `
            + `${packet.budget.usableContext.usableTokens} estTok)`);
        }
        if (packet.vantadb?.droppedForBudget) notes.push('vantadb rehydration dropped');
        if (packet.sessionsDroppedForBudget) notes.push('sessions dropped');
        if (packet.progress?.droppedForBudget
            || packet.activity?.droppedForBudget) notes.push('worklog tail trimmed');
        if (packet.catalogBudget?.droppedForBudget) {
          notes.push('catalog summary trimmed');
        }
        push(k, opts.tokenBudget !== undefined
          ? '--token-budget' : 'contextWindowTokens',
        'opt-in adaptive trim, declared drops', notes);
        break;
      }
      case 'tokenEstimate':
        push(k, 'tokens.mjs estimator',
          'per-section and wire figures; excludes the explain block',
          packet.tokenEstimate === null
            ? ['estimation unavailable — degraded packet'] : []);
        break;
      default:
        push(k, 'packet', 'section without registered provenance',
          ['unknown key: add an explain case when the section is introduced']);
    }
  }
  const explain = {
    schemaVersion: 1,
    estimator: TOKEN_ESTIMATOR,
    note: 'debug provenance layer; tokenEstimate figures exclude '
      + 'this block',
    flags: {
      tail,
      timeoutMs: opts.timeoutMs ?? null,
      noVantadb: opts.noVantadb === true,
      noStructure: opts.noStructure === true,
      structureDebounceMs: opts.structureDebounceMs ?? null,
      fields: opts.fields ?? null,
      compact: opts.compact === true,
      compress: opts.compress === true,
      tokenBudget: opts.tokenBudget ?? null,
      contextWindowTokens: opts.contextWindowTokens ?? null,
    },
    sections,
  };
  // --fields projects top-level keys downstream of assembly; the layer
  // reports the requested set, which names actually exist and which the
  // projection will silently drop (typo surface).
  if (typeof opts.fields === 'string') {
    const requested = opts.fields.split(',')
      .map((s) => s.trim()).filter(Boolean);
    explain.projection = {
      appliedAfter: 'assembly',
      requested,
      matched: requested.filter((k) => Object.hasOwn(packet, k)
        || k === 'explain'),
      unknown: requested.filter((k) => !Object.hasOwn(packet, k)
        && k !== 'explain'),
    };
  }
  return explain;
}
