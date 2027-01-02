// SPDX-License-Identifier: Apache-2.0
// Outcome evidence: structured report artifact bound to the CURRENT task,
// spec, design, plan and verification. Operator body is verbatim; hashes
// are computed here, never accepted from the caller.
import { readDirBounded } from './fsx.mjs';
import { err } from './errors.mjs';
import { getTask, listTasks } from './tasks.mjs';
import { getArchivedTask, listArchivedTasks } from './archive.mjs';
import { terminalStates } from './policy.mjs';
import { getJournalOperations, readJournalSnapshot } from './journal.mjs';
import { bindWorkspace, getWorkspace, resolveWorkspaceState }
  from './workspaces.mjs';
import { resolveInside } from './paths.mjs';
import { validateVerification } from './evidence.mjs';
import { canonicalDigest, taskStaticProjection } from './digests.mjs';
import { prepareArtifact } from './artifacts.mjs';
import { collectFormalBindings } from './formal-bindings.mjs';
import { planMembershipsForTask } from './plans.mjs';
import { assertDestination } from './paths.mjs';

const INPUT_KEYS = new Set(['taskId', 'title', 'body', 'references']);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Requires formal REVIEW, valid verification and healthy bindings.
// No approval required at prepare; ACCEPT gates enforce that later.
export function prepareOutcomeEvidence(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('OUTCOME_INVALID', 'outcome input must be an object');
  }
  for (const k of Object.keys(input)) {
    if (!INPUT_KEYS.has(k)) {
      throw err('UNKNOWN_KEY', `outcome input has unknown key '${k}'`);
    }
  }
  if (typeof input.taskId !== 'string' || !UUID_RE.test(input.taskId)) {
    throw err('INVALID_ID', 'taskId must be a UUID');
  }
  const task = getTask(ctx, input.taskId);
  const supportedV2V3 = task.schemaVersion === 2 || task.schemaVersion === 3;
  const absent = (v) => v === null || v === undefined;
  const formalTask = supportedV2V3
    && typeof task.specId === 'string' && typeof task.designId === 'string';
  const lightTask = supportedV2V3
    && absent(task.specId) && absent(task.designId);
  if (!formalTask && !lightTask) {
    throw err('OUTCOME_INVALID',
      `task ${input.taskId} is not a formal V2 or V3 task and has no `
      + 'applicable plan closeContract requiring typed outcome evidence');
  }
  // Light outcome V2 is only legitimate when the task is governed by a plan
  // closeContract that makes typed outcome mandatory (owner decision
  // 2027-01-01). Without that posture light tasks keep the prior route (no
  // outcome required and no light V2 factory). The check runs before the
  // state/verification checks so a bare V3 task is still reported as "not a
  // formal" instead of leaking a lifecycle-only error.
  let governing = [];
  if (lightTask) {
    governing = planMembershipsForTask(ctx, task.id, { task })
      .filter(({ plan }) => plan.closeContract?.appliesTo === 'all-members'
        && plan.closeContract?.outcome === 'required');
    if (governing.length === 0) {
      throw err('OUTCOME_INVALID',
        `task ${input.taskId} is not a formal V2 or V3 task and no `
        + 'applicable plan closeContract requires typed outcome evidence');
    }
  }
  if (task.state !== 'REVIEW') {
    throw err('OUTCOME_INVALID',
      `task ${input.taskId} must be in REVIEW to produce outcome evidence`);
  }
  if (task.verification === null) {
    throw err('OUTCOME_INVALID',
      `task ${input.taskId} has no verification to bind`);
  }
  let verification;
  try {
    verification = validateVerification(task.verification);
  } catch (e) {
    throw err('INVALID_EVIDENCE', `task verification: ${e.message}`);
  }
  const verificationDigest = canonicalDigest({
    checks: verification.checks,
    coverage: verification.coverage ?? [],
  });
  let data;
  let derivedRefs;
  if (formalTask) {
    const b = collectFormalBindings(ctx, task);
    if (b.issues.length > 0) {
      const e = err('OUTCOME_INVALID',
        `formal bindings are not healthy: ${b.issues[0].message}`);
      /** @type {any} */ (e).issues = b.issues;
      throw e;
    }
    data = {
      schemaVersion: 1,
      taskId: task.id,
      taskRevision: task.revision,
      taskDigest: b.taskDigest,
      specId: b.spec.id,
      specDigest: b.specDigest,
      designDigest: b.designDigest,
      planDigest: b.planDigest,
      verificationDigest,
    };
    derivedRefs = [`${ctx.config.paths.plans}/specs/${b.spec.id.toLowerCase()}.json`];
  } else {
    // Same nine typed fields with explicit null spec/design/plan bindings so
    // nothing formal is fabricated for a light task.
    data = {
      schemaVersion: 1,
      taskId: task.id,
      taskRevision: task.revision,
      taskDigest: canonicalDigest(taskStaticProjection(task)),
      specId: null,
      specDigest: null,
      designDigest: null,
      planDigest: null,
      verificationDigest,
    };
    derivedRefs = [...new Set(governing.map(({ plan }) =>
      `${ctx.config.paths.plans}/${plan.key}.json`))].sort();
  }
  // Canonical caller refs plus actual task JSON path and the formal spec JSON
  // path (formal task) or governing closeContract plan JSON paths (light).
  if (input.references !== undefined && !Array.isArray(input.references)) {
    throw err('INVALID_VALUE', 'references must be an array');
  }
  const refs = [];
  const seen = new Set();
  for (const r of [
    ...(input.references ?? []),
    `${ctx.config.paths.tasks}/${task.id.toLowerCase()}.json`,
    ...derivedRefs,
  ]) {
    const c = assertDestination(r, 'references');
    if (!seen.has(c)) { seen.add(c); refs.push(c); }
  }
  return prepareArtifact(ctx, 'report', {
    title: input.title, body: input.body, references: refs,
  }, { data });
}

// ---------------------------------------------------------------------------
// Task outcome telemetry (f3-task-telemetry)
//
// Pure derivations over recorded state: the task's own `history` plus the
// journal operations that served it. A journal operation "serves" a task
// when one of its committed events carries sourceKind 'task' and the
// task's recordId; operations live under operations/ or
// archive/operations/ and are deduped by operationId. Snapshot bytes are
// always hash-verified by the journal layer (readJournalSnapshot) before
// their size feeds the utf8-bytes/4 estimate. No title, contract, scope,
// evidence, context or any free text is copied into the outcome: only
// identifiers, states, timestamps and counts.
// ---------------------------------------------------------------------------

const REWORK_ORIGINS = new Set(['VERIFY', 'EVALUATE', 'REVIEW', 'ACCEPT',
  'COLLATERAL']);
const TOKEN_ESTIMATOR = 'utf8-bytes/4';
const MAX_JOURNAL_OPERATIONS = 10000;

function journalBase(ctx) {
  const workspace = getWorkspace(ctx); // throws WORKSPACE_NOT_FOUND
  const bound = bindWorkspace(ctx, {
    areaIds: workspace.areas.map((area) => area.id),
  });
  const ws = resolveWorkspaceState(bound);
  // Task 725: the operation scan enumerates under the arbitrated
  // operational root — the same root getJournalOperation and
  // readJournalSnapshot load from for this bound workspace (716
  // primitive, telemetry scanJournal pattern from 719). The project
  // root fallback is the no-explicit-global local root, so without
  // SCOPEGRAIN_HOME the scan resolves exactly where it always did;
  // under an explicit home the declared arbitration decides (global
  // subtree, or the declared local fallback on divergence).
  const rootAbs = typeof ws.operationalRootAbs === 'string'
    ? ws.operationalRootAbs : ws.projectRoot;
  return { bound, base: `${ws.stateRel}/journal`, rootAbs };
}

// One journal scan for all outcomes: committed task events grouped by
// recordId, deduped across live and archived operation directories.
// Directory overflow throws JOURNAL_CAPACITY upstream; here a bounded
// readdir keeps the read side usable, matching listJournalAcked's
// fail-open posture on saturated journals.
function journalIndex(ctx) {
  let bound;
  let base;
  let rootAbs;
  try {
    ({ bound, base, rootAbs } = journalBase(ctx));
  } catch (e) {
    if (e && e.code === 'WORKSPACE_NOT_FOUND') {
      return { byTask: new Map(), bound: null, noWorkspace: true };
    }
    throw e;
  }
  const operationIds = new Set();
  for (const sub of ['operations', 'archive/operations']) {
    const dir = resolveInside(rootAbs, base + '/' + sub, 'journal path');
    let scanned;
    try {
      scanned = readDirBounded(dir, MAX_JOURNAL_OPERATIONS);
    } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      throw e;
    }
    if (scanned.truncated) {
      throw err('JOURNAL_CAPACITY',
        'journal operations exceed the outcome scan limit');
    }
    for (const entry of scanned.entries) {
      if (entry.isDirectory() && UUID_RE.test(entry.name)) {
        operationIds.add(entry.name);
      }
    }
  }
  const byTask = new Map();
  const sorted = [...operationIds].sort();
  if (sorted.length > 0) {
    const loadedById = getJournalOperations(bound, sorted);
    for (const operationId of sorted) {
      const result = loadedById.get(operationId);
      if (result.error !== undefined) throw result.error;
      const loaded = result.loaded;
      if (loaded.state !== 'committed') continue;
      for (const event of loaded.intent.events) {
        if (event.sourceKind !== 'task') continue;
        const recordId = event.recordId.toLowerCase();
        if (!byTask.has(recordId)) byTask.set(recordId, []);
        byTask.get(recordId).push({ operationId, event });
      }
    }
  }
  for (const events of byTask.values()) {
    events.sort((a, b) => a.event.journalSequence - b.event.journalSequence);
  }
  return { byTask, bound, noWorkspace: false };
}

// tokenProvider(taskId) returns null or a validated self-reported
// {prompt, completion, total, source, reportedAt}. It is host-supplied:
// this layer performs no IO and imports no host SDK. Malformed output is
// rejected, never silently dropped.
function providedTokens(provider, taskId) {
  if (provider === undefined || provider === null) return null;
  const value = provider(taskId);
  if (value === null) return null;
  const iso = (v) => typeof v === 'string'
    && Number.isFinite(Date.parse(v));
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || !Number.isSafeInteger(value.prompt) || value.prompt < 0
      || !Number.isSafeInteger(value.completion) || value.completion < 0
      || !Number.isSafeInteger(value.total) || value.total < 0
      || value.total !== value.prompt + value.completion
      || typeof value.source !== 'string' || value.source.trim() === ''
      || !iso(value.reportedAt)) {
    throw err('OUTCOME_INVALID',
      'tokenProvider returned a malformed token report');
  }
  return {
    prompt: value.prompt, completion: value.completion,
    total: value.total, source: value.source,
    reportedAt: value.reportedAt,
  };
}

// Derive one outcome from an already-loaded task and its journal events.
// Pure with respect to recorded state; journal snapshot bytes are still
// hash-verified by readJournalSnapshot before they feed estTok.
function deriveFromTask(ctx, task, events, opts, noWorkspace, bound) {
  const issues = [];
  let journal = null;
  let packetsServidos = null;
  let estTok = null;
  if (events.length > 0) {
    const opIds = new Set(events.map((e) => e.operationId));
    const tip = events.at(-1);
    // Every event snapshots its whole source document, so N commits of the
    // SAME record would count that document's full size N times. estTok
    // therefore sums the NEWEST verified snapshot per document and reports
    // the superseded count: a conservative lower bound of the bytes served,
    // never an N-times inflated figure.
    const latestByDocument = new Map();
    for (const entry of events) {
      const documentKey = `${entry.event.sourceKind}:`
        + entry.event.recordId.toLowerCase();
      latestByDocument.set(documentKey, entry); // sequence-ordered
    }
    let snapshotBytes = 0;
    for (const entry of latestByDocument.values()) {
      snapshotBytes += readJournalSnapshot(
        bound, entry.operationId, entry.event.eventId).length;
    }
    journal = {
      events: events.length,
      operations: opIds.size,
      firstSequence: events[0].event.journalSequence,
      lastSequence: tip.event.journalSequence,
    };
    // Journal operations are the only honest proxy for packets served;
    // the basis is explicit so consumers never read it as MCP/CLI calls.
    packetsServidos = { value: opIds.size, basis: 'journal-operations' };
    estTok = {
      estimatedTokens: Math.ceil(snapshotBytes / 4),
      estimator: TOKEN_ESTIMATOR, basis: 'latest-snapshot-bytes',
      documents: latestByDocument.size,
      supersededSnapshots: events.length - latestByDocument.size,
    };
  } else {
    issues.push(noWorkspace
      ? { code: 'OUTCOME_NO_WORKSPACE',
        message: 'no workspace binding; journal-derived fields unavailable' }
      : { code: 'OUTCOME_NO_JOURNAL',
        message: 'no committed journal operations serve this task' });
  }

  const transitions = { total: 0, porPar: {} };
  const reworks = { total: 0, porOrigen: {} };
  let sessionEvents = 0;
  let approvals = 0;
  let metaUpdates = 0;
  let terminalAt = null;
  for (const h of task.history) {
    if (h.event === 'transition') {
      transitions.total += 1;
      const pair = `${h.from}->${h.to}`;
      transitions.porPar[pair] = (transitions.porPar[pair] ?? 0) + 1;
      if (h.to === 'ACT' && REWORK_ORIGINS.has(h.from)) {
        reworks.total += 1;
        reworks.porOrigen[h.from] = (reworks.porOrigen[h.from] ?? 0) + 1;
      }
      if (terminalStates().includes(h.to)) terminalAt = h.at;
    }
    if (h.runId !== undefined
        && h.event !== 'meta-update' && h.event !== 'authorized') {
      sessionEvents += 1;
    }
    if (h.event === 'authorized') approvals += 1;
    if (h.event === 'meta-update') metaUpdates += 1;
  }
  if (terminalAt === null) {
    issues.push({ code: 'OUTCOME_NO_TERMINAL_TRANSITION',
      message: 'terminal state has no recorded transition event' });
  }
  let duracion = null;
  if (terminalAt !== null) {
    const ms = Date.parse(terminalAt) - Date.parse(task.createdAt);
    if (Number.isFinite(ms) && ms >= 0) {
      duracion = { ms, basis: 'created-to-terminal' };
    } else {
      issues.push({ code: 'OUTCOME_INVALID_DURATION',
        message: 'terminal transition predates task creation' });
    }
  }

  return {
    taskId: task.id,
    terminalState: task.state,
    revision: task.revision,
    journal,
    packetsServidos,
    estTok,
    transiciones: transitions,
    reworks,
    duracion,
    intervenciones: {
      sessionEvents, approvals, metaUpdates,
      total: sessionEvents + approvals + metaUpdates,
    },
    tokens: { real: providedTokens(opts.tokenProvider, task.id) },
    coverage: journal === null ? 'partial' : 'full',
    issues,
  };
}

// Derive the telemetry outcome for ONE terminal task. Throws
// OUTCOME_INVALID for non-terminal tasks and propagates journal
// integrity errors (malformed ops, snapshot mismatches) unchanged.
export function deriveTaskOutcome(ctx, taskId, opts = {}) {
  let task;
  try {
    task = getTask(ctx, taskId);
  } catch (e) {
    if (!e || e.code !== 'TASK_NOT_FOUND') throw e;
    task = getArchivedTask(ctx, taskId);
  }
  if (!terminalStates().includes(task.state)) {
    throw err('OUTCOME_INVALID',
      `task ${taskId} is not in a terminal state (${task.state})`);
  }
  const index = journalIndex(ctx);
  return deriveFromTask(ctx, task, index.byTask.get(taskId.toLowerCase()) ?? [],
    opts, index.noWorkspace, index.bound);
}

// Outcomes for every terminal task served by committed journal
// operations, plus terminal on-disk tasks. Discovery walks the journal
// (the task source of truth for owned records) and falls back to the
// task directory for legacy records; a task reachable through both is
// derived once. Coverage 'unavailable' is reserved for tasks whose
// record cannot even be read — such reads throw before reaching here.
/**
 * @param {any} ctx
 * @param {{ tokenProvider?: any, includeArchived?: boolean }} [options]
 */
export function listTerminalTaskOutcomes(ctx,
    { tokenProvider, includeArchived = false } = {}) {
  const index = journalIndex(ctx);
  const tasks = new Map();
  const ordered = [];
  const readForOutcome = (id) => {
    try {
      return getTask(ctx, id);
    } catch (e) {
      if (!e || e.code !== 'TASK_NOT_FOUND') throw e;
      if (!includeArchived) return null;
      try {
        return getArchivedTask(ctx, id);
      } catch (e2) {
        if (e2 && e2.code === 'TASK_NOT_FOUND') return null;
        throw e2;
      }
    }
  };
  for (const id of [...index.byTask.keys()].sort()) {
    try {
      const task = readForOutcome(id);
      if (task === null) continue;
      tasks.set(task.id, task);
      if (terminalStates().includes(task.state)) ordered.push(task.id);
    } catch (e) {
      if (e && e.code === 'TASK_NOT_FOUND') continue;
      throw e;
    }
  }
  for (const task of listTasks(ctx).tasks) {
    if (!terminalStates().includes(task.state) || tasks.has(task.id)) continue;
    tasks.set(task.id, task);
    ordered.push(task.id);
  }
  if (includeArchived) {
    const archived = listArchivedTasks(ctx);
    for (const task of archived.tasks) {
      if (!terminalStates().includes(task.state) || tasks.has(task.id)) continue;
      tasks.set(task.id, task);
      ordered.push(task.id);
    }
  }
  return ordered.map((id) => deriveFromTask(
    ctx, tasks.get(id), index.byTask.get(id.toLowerCase()) ?? [],
    { tokenProvider }, index.noWorkspace, index.bound));
}
