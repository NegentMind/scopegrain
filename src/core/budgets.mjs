// SPDX-License-Identifier: Apache-2.0
// Journaled operational-budget accounting. The ledger is deliberately a
// journal record, not a process-local counter: every consumption is one
// committed create/update operation whose post-image and pre-image stay
// auditable. Counting is limited to explicitly registered harness
// operations; native host tool calls are outside the honest measurement
// boundary declared by operation-limits.budgetMeasures.
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from './errors.mjs';
import { decodeUtf8Strict, lstatOrNull, readFileLimited } from './fsx.mjs';
import { resolveInside } from './paths.mjs';
import { BUDGET_LIMIT_KEYS, loadLimits } from './policy.mjs';
import { getTask } from './tasks.mjs';
import { getPlan } from './plans.mjs';
import {
  applyJournaledRecordCreation, applyJournaledRecordUpdate,
  getJournalOperation, readJournalSnapshot,
} from './journal.mjs';
import { bindWorkspace, getWorkspace } from './workspaces.mjs';

export const BUDGET_OPERATION_KINDS = Object.freeze([
  'task_transition', 'check_action', 'verify_run', 'plan_member_dispatch',
]);
const LEDGER_KEYS = new Set([
  'schemaVersion', 'taskId', 'revision', 'tipOperationId',
  'createdAt', 'updatedAt', 'events',
]);
const EVENT_KEYS = new Set([
  'operation', 'result', 'at', 'journalOperationId', 'planKey', 'sessionId',
]);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isCanon = (v) => typeof v === 'string'
  && Number.isFinite(Date.parse(v))
  && new Date(Date.parse(v)).toISOString() === v;
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

export function budgetLedgerRel(ctx, taskId) {
  return `${ctx.config.paths.state}/budgets/tasks/${String(taskId).toLowerCase()}.json`;
}

function validateLedger(value, label = 'budget ledger') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw err('BUDGET_LEDGER_MALFORMED', `${label} is not an object`);
  }
  for (const k of Object.keys(value)) {
    if (!LEDGER_KEYS.has(k)) {
      throw err('BUDGET_LEDGER_MALFORMED', `${label} has unknown key '${k}'`);
    }
  }
  if (value.schemaVersion !== 1 || !UUID_RE.test(value.taskId || '')
      || !Number.isSafeInteger(value.revision) || value.revision < 0
      || !UUID_RE.test(value.tipOperationId || '')
      || !isCanon(value.createdAt) || !isCanon(value.updatedAt)
      || !Array.isArray(value.events)
      || value.events.length !== value.revision) {
    throw err('BUDGET_LEDGER_MALFORMED', `${label} has invalid fields`);
  }
  for (const ev of value.events) {
    if (ev === null || typeof ev !== 'object' || Array.isArray(ev)
        || Object.keys(ev).some((k) => !EVENT_KEYS.has(k))
        || !BUDGET_OPERATION_KINDS.includes(ev.operation)
        || !isCanon(ev.at) || !UUID_RE.test(ev.journalOperationId || '')
        || (ev.result !== undefined && !['pass', 'fail', 'error'].includes(ev.result))) {
      throw err('BUDGET_LEDGER_MALFORMED', `${label} has an invalid event`);
    }
  }
  return value;
}

function ledgerPath(ctx, rel) {
  return resolveInside(ctx.projectRoot, rel, 'budget ledger');
}

function readLedgerBytes(ctx, rel) {
  const abs = ledgerPath(ctx, rel);
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger is not a regular file');
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', 'budget ledger exceeds document limit');
  }
  return limited.content;
}

function parseLedger(bytes, taskId) {
  let parsed;
  try {
    parsed = JSON.parse(decodeUtf8Strict(
      bytes, 'BUDGET_LEDGER_MALFORMED', 'budget ledger'));
  } catch (e) {
    if (e && e.code === 'BUDGET_LEDGER_MALFORMED') throw e;
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger is not valid JSON');
  }
  const ledger = validateLedger(parsed);
  if (ledger.taskId.toLowerCase() !== String(taskId).toLowerCase()) {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger task id mismatch');
  }
  return ledger;
}

function bindAllAreas(ctx) {
  const workspace = getWorkspace(ctx);
  const areaIds = workspace.areas.map((area) => area.id);
  return { bound: bindWorkspace(ctx, { areaIds }), areaIds };
}

// Current bytes are trusted only when the ledger tip names a committed
// journal operation whose post-image snapshot is byte-identical. A manual
// edit therefore fails closed instead of silently resetting consumption.
function readVerifiedLedger(ctx, bound, taskId) {
  const rel = budgetLedgerRel(ctx, taskId);
  const bytes = readLedgerBytes(ctx, rel);
  if (bytes === null) return null;
  const ledger = parseLedger(bytes, taskId);
  const op = getJournalOperation(bound, ledger.tipOperationId);
  if (op.state !== 'committed') {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger tip is not committed');
  }
  const event = op.intent.events.find((item) =>
    item.sourceKind === 'budget-ledger'
      && item.recordId.toLowerCase() === String(taskId).toLowerCase());
  if (!event) {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger tip does not prove the record');
  }
  const snapshot = readJournalSnapshot(bound, ledger.tipOperationId, event.eventId);
  if (!snapshot.equals(bytes)) {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger differs from its journal tip');
  }
  return { ledger, bytes, rel };
}

function overlayBudget(base, override) {
  const out = { ...base };
  for (const key of BUDGET_LIMIT_KEYS) {
    if (override && Object.hasOwn(override, key)) out[key] = override[key];
  }
  return out;
}

export function effectiveBudgetLimits(task, { plan = null, sessionLimit = null } = {}) {
  let limits = overlayBudget(loadLimits().budgetDefaults ?? {}, task?.budget);
  limits = overlayBudget(limits, plan?.budget);
  if (Number.isInteger(sessionLimit) && sessionLimit > 0) {
    const current = limits.maxRecordedOperations;
    limits.maxRecordedOperations = current === null || current === undefined
      ? sessionLimit : Math.min(current, sessionLimit);
  }
  return limits;
}

export function budgetUsage(ledger, now = new Date().toISOString()) {
  const events = ledger?.events ?? [];
  let consecutiveFails = 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].result === 'fail' || events[i].result === 'error') {
      consecutiveFails += 1;
    } else if (events[i].result === 'pass') break;
    else break;
  }
  const started = ledger ? Date.parse(ledger.createdAt) : Date.parse(now);
  return {
    maxIterations: events.length,
    maxRecordedOperations: events.length,
    maxSubAgentDispatches: events.filter((ev) =>
      ev.operation === 'plan_member_dispatch').length,
    maxConsecutiveFails: consecutiveFails,
    maxDurationMinutes: Math.max(0, Date.parse(now) - started) / 60000,
  };
}

export function exhaustedBudgetMeasures(limits, usage) {
  return BUDGET_LIMIT_KEYS.filter((key) =>
    Number.isSafeInteger(limits[key]) && usage[key] >= limits[key]);
}

export function budgetStatus(ctx, taskId, { planKey = null, sessionLimit = null,
    now = new Date().toISOString() } = {}) {
  const task = getTask(ctx, taskId);
  let plan = null;
  const key = planKey ?? task.planKey ?? null;
  if (key) {
    try { plan = getPlan(ctx, key); } catch { plan = null; }
  }
  const limits = effectiveBudgetLimits(task, { plan, sessionLimit });
  let ledger = null;
  let journaled = false;
  try {
    const { bound } = bindAllAreas(ctx);
    ledger = readVerifiedLedger(ctx, bound, taskId)?.ledger ?? null;
    journaled = ledger !== null;
  } catch (e) {
    if (e.code !== 'WORKSPACE_NOT_FOUND') throw e;
  }
  const usage = budgetUsage(ledger, now);
  const exhausted = exhaustedBudgetMeasures(limits, usage);
  return {
    taskId: task.id, journaled, revision: ledger?.revision ?? 0,
    limits, usage, exhausted,
    measures: loadLimits().budgetMeasures,
  };
}

function validateConsumptionInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_BUDGET_INPUT', 'budget consumption input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!['taskId', 'operation', 'result', 'planKey', 'sessionId', 'sessionLimit']
      .includes(key)) {
      throw err('UNKNOWN_KEY', `budget consumption received unknown key '${key}'`);
    }
  }
  if (!UUID_RE.test(input.taskId || '')) {
    throw err('INVALID_ID', 'budget consumption taskId must be a UUID');
  }
  if (!BUDGET_OPERATION_KINDS.includes(input.operation)) {
    throw err('INVALID_VALUE',
      `operation must be one of ${BUDGET_OPERATION_KINDS.join('|')}`);
  }
  if (input.result !== undefined
      && !['pass', 'fail', 'error'].includes(input.result)) {
    throw err('INVALID_VALUE', 'result must be pass|fail|error');
  }
}

function serializeLedger(ledger) {
  const bytes = Buffer.from(JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  if (bytes.length > loadLimits().maxDocumentBytes) {
    throw err('DOCUMENT_TOO_LARGE', 'budget ledger exceeds document limit');
  }
  return bytes;
}

// Consume one explicitly registered operation before the operation's own
// effect. If consumption succeeds and the caller later crashes, the ledger
// can over-count but never under-count: the safe direction for a budget.
// The pre-image/post-image pair is retained by the journal update seam.
export function consumeBudgetOperation(ctx, input) {
  validateConsumptionInput(input);
  const task = getTask(ctx, input.taskId);
  const { bound, areaIds } = bindAllAreas(ctx);
  const current = readVerifiedLedger(ctx, bound, task.id);
  const key = input.planKey ?? task.planKey ?? null;
  let plan = null;
  if (key) {
    try { plan = getPlan(ctx, key); } catch { plan = null; }
  }
  const limits = effectiveBudgetLimits(task, {
    plan, sessionLimit: input.sessionLimit ?? null,
  });
  const priorUsage = budgetUsage(current?.ledger ?? null);
  const priorExhausted = exhaustedBudgetMeasures(limits, priorUsage);
  if (priorExhausted.length > 0) {
    throw err('BUDGET_EXHAUSTED',
      `budget exhausted for task ${task.id}: ${priorExhausted.join(', ')}`);
  }

  let built = null;
  const eventFor = (identity) => ({
    operation: input.operation,
    ...(input.result !== undefined ? { result: input.result } : {}),
    at: identity.createdAt,
    journalOperationId: identity.operationId,
    ...(key ? { planKey: key } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
  });
  let journal;
  if (current === null) {
    journal = applyJournaledRecordCreation(bound, (identity) => {
      const ledger = validateLedger({
        schemaVersion: 1,
        taskId: task.id,
        revision: 1,
        tipOperationId: identity.operationId,
        createdAt: identity.createdAt,
        updatedAt: identity.createdAt,
        events: [eventFor(identity)],
      });
      const content = serializeLedger(ledger);
      built = ledger;
      return [{
        sourceKind: 'budget-ledger', recordId: task.id, sourceRevision: 0,
        areaIds: [...areaIds],
        file: { rel: budgetLedgerRel(ctx, task.id), content },
      }];
    });
  } else {
    journal = applyJournaledRecordUpdate(bound, (identity) => {
      const ledger = validateLedger({
        ...current.ledger,
        revision: current.ledger.revision + 1,
        tipOperationId: identity.operationId,
        updatedAt: identity.createdAt,
        events: [...current.ledger.events, eventFor(identity)],
      });
      const content = serializeLedger(ledger);
      built = ledger;
      return [{
        sourceKind: 'budget-ledger', recordId: task.id,
        sourceRevision: current.ledger.revision,
        previousHash: sha256(current.bytes),
        areaIds: [...areaIds],
        file: { rel: current.rel, content },
      }];
    });
  }
  if (journal.status === 'unconfirmed') {
    return { mode: 'unconfirmed', ledger: null, journal,
      cause: journal.cause ?? null };
  }
  return {
    mode: 'applied', ledger: built, journal,
    status: budgetStatus(ctx, task.id, {
      planKey: key, sessionLimit: input.sessionLimit ?? null,
    }),
  };
}

// Null-object variant for legacy unenrolled projects: operations that are
// not journal-registered cannot honestly consume a journaled budget, so
// they remain outside the measured set instead of failing legacy flows.
export function consumeBudgetOperationIfEnrolled(ctx, input) {
  try {
    return consumeBudgetOperation(ctx, input);
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
    throw e;
  }
}

export function budgetLedgerAbs(ctx, taskId) {
  return path.normalize(ledgerPath(ctx, budgetLedgerRel(ctx, taskId)));
}
