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
import { resolveInside, resolveOperationalForContext } from './paths.mjs';
import { BUDGET_LIMIT_KEYS, loadLimits } from './policy.mjs';
import { loadPersonalPolicy } from './personal-policy.mjs';
import { getTask } from './tasks.mjs';
import { getPlan, listPlans } from './plans.mjs';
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
      || value.events.length > value.revision) {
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
  // Operational root (723): the ledger lives under paths.state; writes go
  // through the journal kernel, which already routes state files under
  // operationalRootAbs (716) and fails closed on divergence — this read
  // resolution must name the same root or verified reads (tip snapshot
  // equality) would compare against the stale local copy. No env = local.
  return resolveInside(resolveOperationalForContext(ctx).rootAbs, rel,
    'budget ledger');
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

function bindBudgetAreas(ctx, areaIds = null) {
  if (areaIds === null) return bindAllAreas(ctx);
  const scoped = [...areaIds];
  return { bound: bindWorkspace(ctx, { areaIds: scoped }), areaIds: scoped };
}

function isBudgetConfig(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Enrollment is record-explicit: a budget object on the task or on its
// plan opts that task in. Policy budgetDefaults are only fallbacks for an
// enrolled record; by themselves they never enroll every legacy task.
function resolveBudgetEnrollment(ctx, task, planKey = null) {
  let key = planKey ?? task.planKey ?? null;
  let plan = null;
  if (key) {
    try { plan = getPlan(ctx, key); } catch { plan = null; }
  } else {
    // Light/organic plan members do not duplicate planKey on the task record
    // (only formal pairs do), so enrollment by plan needs the same bounded
    // reverse membership lookup used by inherited data classification.
    try {
      plan = listPlans(ctx).plans.find((candidate) =>
        candidate.tasks.some((member) => member.id === task.id)) ?? null;
      key = plan?.key ?? null;
    } catch { plan = null; }
  }
  return {
    key, plan,
    enrolled: isBudgetConfig(task.budget) || isBudgetConfig(plan?.budget),
  };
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

// Budget precedence (task 259, H-11), resolved HERE once for every
// consumer — budgetStatus, consumption and the transition composition all
// read limits through effectiveBudgetLimits:
//
// - Policy budgetDefaults are fallbacks for a measure nobody declared.
// - When the task and/or its plan declare a limit, the effective ceiling
//   is the MOST RESTRICTIVE declared value: the numeric minimum across
//   layers. An explicit null is unbounded for its own layer only; it never
//   erases the other layer's cap. Neither a lax plan nor a lax task can
//   widen the other's stricter declaration.
// - A present-but-invalid declaration fails closed with
//   BUDGET_CONFIG_INVALID instead of being silently ignored at enforcement
//   time (which would read as "no cap"). Stored records are shape-checked
//   on write and on read; this loader check covers every raw consumer.
function validateBudgetLimitsConfig(value, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw err('BUDGET_CONFIG_INVALID',
      `${label} must be an object or null`);
  }
  for (const k of Object.keys(value)) {
    if (!BUDGET_LIMIT_KEYS.includes(k) && k !== 'turns' && k !== 'notes') {
      throw err('BUDGET_CONFIG_INVALID',
        `${label} received unknown key '${k}'`);
    }
  }
  for (const k of BUDGET_LIMIT_KEYS) {
    if (Object.hasOwn(value, k) && value[k] !== null
        && (!Number.isSafeInteger(value[k]) || value[k] <= 0)) {
      throw err('BUDGET_CONFIG_INVALID',
        `${label}.${k} must be a positive integer or null`);
    }
  }
  return value;
}

export function effectiveBudgetLimits(task,
    { plan = null, sessionLimit = null, ctx = null } = {}) {
  const taskBudget = validateBudgetLimitsConfig(task?.budget, 'task budget');
  const planBudget = validateBudgetLimitsConfig(plan?.budget, 'plan budget');
  const projectDefaults = ctx === null ? {}
    : (loadPersonalPolicy(ctx).limits?.budgetDefaults ?? {});
  let limits = {
    ...(loadLimits().budgetDefaults ?? {}),
    ...projectDefaults,
  };
  for (const key of BUDGET_LIMIT_KEYS) {
    const declared = [];
    let anyDeclared = false;
    for (const layer of [taskBudget, planBudget]) {
      if (layer && Object.hasOwn(layer, key)) {
        anyDeclared = true;
        if (layer[key] !== null) declared.push(layer[key]);
      }
    }
    if (declared.length > 0) limits[key] = Math.min(...declared);
    else if (anyDeclared) limits[key] = null;
  }
  if (Number.isInteger(sessionLimit) && sessionLimit > 0) {
    const current = limits.maxRecordedOperations;
    limits.maxRecordedOperations = current === null || current === undefined
      ? sessionLimit : Math.min(current, sessionLimit);
  }
  return limits;
}

// No self-elevation (task 259, H-11): a task's own meta path may tighten
// or keep its effective ceilings but never raise any of them. Raising a
// limit, disabling a measure with null, or de-enrolling (budget: null)
// all raise the EFFECTIVE ceiling computed by the loader, so each is
// refused with BUDGET_SELF_ELEVATION and no effects. Legitimate elevation
// flows through the layers above the task executing the work: the plan
// budget (which the loader honors where the task declares no stricter
// cap) and the budget declared at creation/recreation time. Callers must
// invoke this BEFORE applying a task-record budget change.
export function assertTaskBudgetChangeNotElevating(ctx, currentTask, nextBudget) {
  const { plan } = resolveBudgetEnrollment(ctx, currentTask, null);
  const before = effectiveBudgetLimits(currentTask, { plan, ctx });
  const after = effectiveBudgetLimits({ budget: nextBudget }, { plan, ctx });
  const ceiling = (v) => (Number.isSafeInteger(v) ? v : Infinity);
  const raised = BUDGET_LIMIT_KEYS.filter((key) =>
    ceiling(after[key]) > ceiling(before[key]));
  if (raised.length > 0) {
    throw err('BUDGET_SELF_ELEVATION',
      'a task cannot raise its own effective budget limits via meta update '
      + `(${raised.join(', ')}); elevation requires the plan layer or a `
      + 'budget declared at creation');
  }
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
  const enrollment = resolveBudgetEnrollment(ctx, task, planKey);
  const limits = effectiveBudgetLimits(task, {
    plan: enrollment.plan, sessionLimit, ctx,
  });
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

function journalUnconfirmed(journal, message) {
  const failure = err('JOURNAL_SOURCE_UNCONFIRMED', message);
  failure.journal = journal;
  return failure;
}

function consumptionEvent(input, key, identity) {
  return {
    operation: input.operation,
    ...(input.result !== undefined ? { result: input.result } : {}),
    at: identity.createdAt,
    journalOperationId: identity.operationId,
    ...(key ? { planKey: key } : {}),
    ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
  };
}

function consumeWithBinding(ctx, input, bound, areaIds) {
  const task = getTask(ctx, input.taskId);
  const current = readVerifiedLedger(ctx, bound, task.id);
  const key = input.planKey ?? task.planKey ?? null;
  let plan = null;
  if (key) {
    try { plan = getPlan(ctx, key); } catch { plan = null; }
  }
  const limits = effectiveBudgetLimits(task, {
    plan, sessionLimit: input.sessionLimit ?? null, ctx,
  });
  const priorUsage = budgetUsage(current?.ledger ?? null);
  const priorExhausted = exhaustedBudgetMeasures(limits, priorUsage);
  if (priorExhausted.length > 0) {
    throw err('BUDGET_EXHAUSTED',
      `budget exhausted for task ${task.id}: ${priorExhausted.join(', ')}`);
  }

  let built = null;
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
        events: [consumptionEvent(input, key, identity)],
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
        events: [...current.ledger.events,
          consumptionEvent(input, key, identity)],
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

// Consume one explicitly registered operation before the operation's own
// effect. If consumption succeeds and the caller later crashes, the ledger
// can over-count but never under-count: the safe direction for a budget.
// The pre-image/post-image pair is retained by the journal update seam.
export function consumeBudgetOperation(ctx, input) {
  validateConsumptionInput(input);
  const { bound, areaIds } = bindAllAreas(ctx);
  return consumeWithBinding(ctx, input, bound, areaIds);
}

// Automatic-call variant: record-explicit enrollment is required, and a
// project without a journal workspace remains outside the measured set.
export function consumeBudgetOperationIfConfigured(ctx, input) {
  validateConsumptionInput(input);
  const task = getTask(ctx, input.taskId);
  const enrollment = resolveBudgetEnrollment(ctx, task, input.planKey ?? null);
  if (!enrollment.enrolled) return null;
  let binding;
  try {
    binding = bindAllAreas(ctx);
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
    throw e;
  }
  const resolvedInput = enrollment.key && input.planKey === undefined
    ? { ...input, planKey: enrollment.key }
    : input;
  return consumeWithBinding(ctx, resolvedInput, binding.bound, binding.areaIds);
}

function createEmptyLedger(ctx, bound, areaIds, task) {
  let created = null;
  const rel = budgetLedgerRel(ctx, task.id);
  const journal = applyJournaledRecordCreation(bound, (identity) => {
    const ledger = validateLedger({
      schemaVersion: 1,
      taskId: task.id,
      revision: 0,
      tipOperationId: identity.operationId,
      createdAt: identity.createdAt,
      updatedAt: identity.createdAt,
      events: [],
    });
    const content = serializeLedger(ledger);
    created = { ledger, bytes: content, rel };
    return [{
      sourceKind: 'budget-ledger', recordId: task.id, sourceRevision: 0,
      areaIds: [...areaIds], file: { rel, content },
    }];
  });
  if (journal.status !== 'committed' || created === null) {
    throw journalUnconfirmed(journal,
      'budget ledger enrollment is unconfirmed; recover the journal before mutating the task');
  }
  return { ...created, enrollmentJournal: journal };
}

// Prepare the ledger half of a composed mutation. Enrollment may create a
// zero-event ledger first; the returned change is then added to the caller's
// own journaled operation, so one committed operation carries both the budget
// decrement and the domain mutation. The caller must put this change first:
// if a crash interrupts multi-file apply, over-counting an attempted mutation
// is safe while applying the mutation without its decrement is not.
export function prepareComposedBudgetConsumption(ctx, input,
    { areaIds = null } = {}) {
  validateConsumptionInput(input);
  const task = getTask(ctx, input.taskId);
  const enrollment = resolveBudgetEnrollment(ctx, task, input.planKey ?? null);
  if (!enrollment.enrolled) return null;
  let binding;
  try {
    binding = bindBudgetAreas(ctx, areaIds);
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
    throw e;
  }
  let current = readVerifiedLedger(ctx, binding.bound, task.id);
  let enrollmentJournal = null;
  if (current === null) {
    const created = createEmptyLedger(
      ctx, binding.bound, binding.areaIds, task);
    current = { ledger: created.ledger, bytes: created.bytes, rel: created.rel };
    enrollmentJournal = created.enrollmentJournal;
  }
  const limits = effectiveBudgetLimits(task, {
    plan: enrollment.plan, sessionLimit: input.sessionLimit ?? null, ctx,
  });
  const priorUsage = budgetUsage(current.ledger);
  const priorExhausted = exhaustedBudgetMeasures(limits, priorUsage);
  if (priorExhausted.length > 0) {
    throw err('BUDGET_EXHAUSTED',
      `budget exhausted for task ${task.id}: ${priorExhausted.join(', ')}`);
  }
  return {
    task,
    key: enrollment.key,
    limits,
    priorUsage,
    enrollmentJournal,
    bound: binding.bound,
    areaIds: binding.areaIds,
    changeFor(identity) {
      const ledger = validateLedger({
        ...current.ledger,
        revision: current.ledger.revision + 1,
        tipOperationId: identity.operationId,
        updatedAt: identity.createdAt,
        events: [...current.ledger.events,
          consumptionEvent(input, enrollment.key, identity)],
      });
      const content = serializeLedger(ledger);
      return {
        ledger,
        change: {
          sourceKind: 'budget-ledger', recordId: task.id,
          sourceRevision: current.ledger.revision,
          previousHash: sha256(current.bytes),
          areaIds: [...binding.areaIds],
          file: { rel: current.rel, content },
        },
      };
    },
  };
}

// Correct the pessimistic result of a pre-executed operation (currently used
// by verify-run reservations) without adding a second consumption event. The
// ledger revision is therefore a mutation revision; events.length remains the
// consumption count. Journal pre/post-images preserve the correction itself.
export function annotateBudgetOperationResult(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_BUDGET_INPUT', 'budget result input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!['taskId', 'journalOperationId', 'result'].includes(key)) {
      throw err('UNKNOWN_KEY', `budget result received unknown key '${key}'`);
    }
  }
  if (!UUID_RE.test(input.taskId || '')
      || !UUID_RE.test(input.journalOperationId || '')
      || !['pass', 'fail', 'error'].includes(input.result)) {
    throw err('INVALID_BUDGET_INPUT',
      'budget result requires task/journal UUIDs and pass|fail|error');
  }
  const task = getTask(ctx, input.taskId);
  const { bound, areaIds } = bindAllAreas(ctx);
  const current = readVerifiedLedger(ctx, bound, task.id);
  if (current === null) {
    throw err('BUDGET_LEDGER_MALFORMED', 'budget ledger does not exist');
  }
  const index = current.ledger.events.findIndex((event) =>
    event.journalOperationId.toLowerCase()
      === input.journalOperationId.toLowerCase());
  if (index < 0) {
    throw err('INVALID_BUDGET_INPUT',
      'journal operation is not a budget consumption for this task');
  }
  if (current.ledger.events[index].result === input.result) {
    return { mode: 'unchanged', ledger: current.ledger, journal: null };
  }
  let built = null;
  const journal = applyJournaledRecordUpdate(bound, (identity) => {
    const events = current.ledger.events.map((event, i) =>
      i === index ? { ...event, result: input.result } : event);
    const ledger = validateLedger({
      ...current.ledger,
      revision: current.ledger.revision + 1,
      tipOperationId: identity.operationId,
      updatedAt: identity.createdAt,
      events,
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
  if (journal.status === 'unconfirmed') {
    return { mode: 'unconfirmed', ledger: null, journal,
      cause: journal.cause ?? null };
  }
  return { mode: 'applied', ledger: built, journal };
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
