// SPDX-License-Identifier: Apache-2.0
// Pilot telemetry export. The exporter is a read model over task records
// and journal metadata; it never copies free text, source paths or direct
// identifiers into the artifact. The artifact is deterministic for identical
// input state so re-export is a create-only no-op.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalDigest, canonicalJSON } from '../digests.mjs';
import { err } from '../errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  removeIfExists, writeFileExclusive,
} from '../fsx.mjs';
import { mkdirpVerified, renameInsideVerified, resolveInside } from '../paths.mjs';
import { loadJournalPolicy, loadLimits, terminalStates } from '../policy.mjs';
import { isJournalOperation } from '../record-history.mjs';
import { listTasks } from '../tasks.mjs';
import { resolveWorkspaceState } from '../workspaces.mjs';

// The workspace enrolment uses lowercase UUIDs; be explicit rather than
// accepting mixed-case identities that would fragment the scan.
const STRICT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const KIND = /^[a-z][a-z0-9-]{0,63}$/;
const RECORD = /^[a-z0-9][a-z0-9-]{0,127}$/;
const HOUR_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:00:00\.000Z$/;
const STATE_NAME = /^[A-Z][A-Z0-9-]{0,31}$/;
const TRANSITION_PAIR = /^[A-Z][A-Z0-9-]{0,31}->[A-Z][A-Z0-9-]{0,31}$/;
const MAX_TELEMETRY_BYTES = 512 * 1024;
const MAX_JOURNAL_OPERATIONS = 10000;
const MAX_TASKS = 10000;
const MAX_HISTORY_EVENTS_PER_TASK = 1000;
const ARTIFACT_TYPE = 'scopegrain-pilot-telemetry';

const ARTIFACT_KEYS = ['schemaVersion', 'artifactType', 'contentDigest',
  'source', 'window', 'tasks', 'totals', 'schema', 'anonymization',
  'verification'];
const SOURCE_KEYS = ['exporter', 'projectKey', 'workspaceKey',
  'terminalStates', 'taskRecords', 'malformedTaskRecords',
  'journalOperations', 'journalEvents'];
const WINDOW_KEYS = ['start', 'end', 'timestampPrecision'];
const TASK_KEYS = ['taskKey', 'schemaVersion', 'state', 'terminal',
  'revision', 'createdAt', 'updatedAt', 'terminalAt',
  'timeToTerminalMinutes', 'historyEvents', 'transitionCount',
  'reworkCount', 'eventCounts', 'transitionsByPair', 'reworksByOrigin',
  'lifecycle'];
const EVENT_KEYS = ['sequence', 'event', 'at', 'offsetMinutes', 'from',
  'to', 'state', 'revision'];
const TOTALS_KEYS = ['tasks', 'lifecycleEvents', 'transitions', 'reworks',
  'journal'];
const TASK_TOTAL_KEYS = ['total', 'terminal', 'nonTerminal', 'byState'];
const COUNT_TOTAL_KEYS = ['total', 'byPair'];
const REWORK_TOTAL_KEYS = ['total', 'byOrigin'];
const JOURNAL_TOTAL_KEYS = ['operations', 'operationsByState', 'events',
  'eventsByOperation', 'eventsBySourceKind', 'firstSequence',
  'lastSequence'];

// Machine-checkable closed-shape declaration embedded in every artifact.
// It is data, not a promise that a consumer enforced it; the verifier
// compares this whole block byte-for-byte through canonical JSON.
const TELEMETRY_SCHEMA = Object.freeze({
  closed: true,
  artifactType: ARTIFACT_TYPE,
  artifactKeys: Object.freeze(ARTIFACT_KEYS),
  sourceKeys: Object.freeze(SOURCE_KEYS),
  windowKeys: Object.freeze(WINDOW_KEYS),
  taskKeys: Object.freeze(TASK_KEYS),
  lifecycleEventKeys: Object.freeze(EVENT_KEYS),
  totalsKeys: Object.freeze(TOTALS_KEYS),
  taskTotalsKeys: Object.freeze(TASK_TOTAL_KEYS),
  countTotalsKeys: Object.freeze(COUNT_TOTAL_KEYS),
  reworkTotalsKeys: Object.freeze(REWORK_TOTAL_KEYS),
  journalTotalsKeys: Object.freeze(JOURNAL_TOTAL_KEYS),
  taskHistoryEvents: Object.freeze([
    'created', 'transition', 'meta-update', 'authorized', 'reassessed', 'other',
  ]),
  journalOperations: Object.freeze(['create', 'update']),
});

const TELEMETRY_ANONYMIZATION = Object.freeze({
  contractVersion: 1,
  model: 'pseudonymous operational export; aggregation reduces direct exposure but small-n pilot data can remain re-identifiable',
  allowlist: Object.freeze({
    artifact: Object.freeze(ARTIFACT_KEYS),
    source: Object.freeze(SOURCE_KEYS),
    window: Object.freeze(WINDOW_KEYS),
    task: Object.freeze(TASK_KEYS),
    lifecycleEvent: Object.freeze(EVENT_KEYS),
    totals: Object.freeze(TOTALS_KEYS),
  }),
  transformations: Object.freeze([
    'workspace, project and task UUIDs are replaced by type-prefixed lowercase sha256 hex truncations (32 hex characters); no salt or raw UUID is exported',
    'timestamps are truncated to UTC hour buckets; lifecycle order is preserved by sequence and relative minute offsets',
    'durations are relative minute values and do not expose wall-clock precision beyond the hour bucket',
    'unknown task history event labels are collapsed to other; workflow state names and journal operation types are controlled vocabulary',
    'only counts, bounded enumerations, revisions, sequences, hashed keys, bucketed timestamps and relative offsets are emitted',
  ]),
  excluded: Object.freeze([
    'task titles, contracts, scope entries, notes, analysis, evidence, review text and methodology text',
    'file contents, code, prompts, command lines, credentials and journal snapshot bytes',
    'absolute paths, project-relative source paths, hostnames, machine names, usernames, actors and references',
    'raw workspace, project, repository, operation, event and task UUIDs',
    'worklog text, participant identifiers, host/model labels and any free-form journal recovery reason',
  ]),
  recipientObligations: Object.freeze([
    'review the artifact before sharing it',
    'do not combine it with raw .scopegrain/ backups or task exports',
    'treat small samples, unusual timings and public project rhythms as residual re-identification risk',
  ]),
});

const TELEMETRY_VERIFICATION = Object.freeze({
  canonicalization: 'jcs-rfc8785-compatible canonicalJSON',
  digestAlgorithm: 'sha256',
  digestInput: 'utf8(canonicalJSON({source,window,tasks,totals}))',
  offlineCommand: 'scopegrain journal verify-telemetry FILE [--fail-on-error]',
  trustModel: 'detects malformed or edited artifact content; it does not authenticate the exporter, the participant or the underlying project state',
  steps: Object.freeze([
    'parse the artifact as JSON and reject unknown or missing fields',
    'require the embedded schema and anonymization blocks to match the exporter contract exactly',
    'recompute sha256 over utf8(canonicalJSON({source,window,tasks,totals})) and compare contentDigest',
    'validate controlled vocabularies, hour-bucketed timestamps and closed nested objects before using the data',
  ]),
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function closed(value, keys, required, code, label) {
  if (!isPlainObject(value)) throw err(code, `${label} must be a plain object`);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw err(code, `${label} has invalid property '${key}'`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw err(code, `${label} is missing '${key}'`);
  }
}

function closedIssues(value, keys, required, label) {
  if (!isPlainObject(value)) return [`${label} must be a plain object`];
  const issues = [];
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) issues.push(`${label} has invalid property '${key}'`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) issues.push(`${label} is missing '${key}'`);
  }
  return issues;
}

function canonicalTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function hourBucket(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw err('PILOT_TELEMETRY_MALFORMED', 'timestamp cannot be bucketed');
  }
  const date = new Date(ms);
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

function minutes(ms) {
  return Math.round((ms / 60000) * 10) / 10;
}

function keyed(prefix, raw) {
  const digest = crypto.createHash('sha256')
    .update(`scopegrain-pilot-telemetry/${prefix}/${raw}`, 'utf8')
    .digest('hex').slice(0, 32);
  return `${prefix}-${digest}`;
}

function increment(object, key) {
  object[key] = (object[key] ?? 0) + 1;
}

function sortedObject(object) {
  return Object.fromEntries(Object.keys(object).sort()
    .map((key) => [key, object[key]]));
}

function syncDir(dirAbs) {
  let fd;
  try {
    fd = fs.openSync(dirAbs, 'r');
    fs.fsyncSync(fd);
  } catch { /* directory fsync unsupported or directory gone */ }
  finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* descriptor may be broken */ }
    }
  }
}

function readJsonAbs(abs, label) {
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', `${label} exceeds document limit`);
  }
  const text = decodeUtf8Strict(limited.content, 'JOURNAL_MALFORMED', label);
  try {
    return JSON.parse(text);
  } catch {
    throw err('JOURNAL_MALFORMED', `malformed journal JSON: ${label}`);
  }
}

function validateEventShape(event, operationId) {
  closed(event, ['schemaVersion', 'eventId', 'operationId', 'journalSequence',
    'workspaceId', 'projectId', 'repositoryId', 'areaIds', 'sourceKind',
    'recordId', 'sourceRevision', 'sourceRel', 'previousHash', 'sourceHash',
    'snapshotRef', 'operation', 'createdAt'],
  ['schemaVersion', 'eventId', 'operationId', 'journalSequence',
    'workspaceId', 'projectId', 'repositoryId', 'areaIds', 'sourceKind',
    'recordId', 'sourceRevision', 'sourceRel', 'previousHash', 'sourceHash',
    'snapshotRef', 'operation', 'createdAt'],
  'JOURNAL_MALFORMED', 'journal telemetry event');
  if (event.schemaVersion !== 1 || !STRICT_UUID.test(event.eventId)
      || event.operationId !== operationId
      || !Number.isSafeInteger(event.journalSequence) || event.journalSequence < 1
      || !STRICT_UUID.test(event.workspaceId)
      || !STRICT_UUID.test(event.projectId)
      || !STRICT_UUID.test(event.repositoryId)
      || !Array.isArray(event.areaIds)
      || !event.areaIds.every((id) => STRICT_UUID.test(id))
      || !KIND.test(event.sourceKind) || !RECORD.test(event.recordId)
      || (event.sourceRevision !== null
        && (!Number.isSafeInteger(event.sourceRevision) || event.sourceRevision < 0))
      || (event.previousHash !== null && !HASH.test(event.previousHash))
      || !HASH.test(event.sourceHash)
      || typeof event.snapshotRef !== 'string'
      || typeof event.sourceRel !== 'string'
      || !isJournalOperation(event.operation)
      || !canonicalTime(event.createdAt)) {
    throw err('JOURNAL_MALFORMED', 'journal telemetry event has invalid fields');
  }
}

function validateJournalIntent(intent, operationId) {
  closed(intent, ['schemaVersion', 'operationId', 'state', 'createdAt', 'events'],
    ['schemaVersion', 'operationId', 'state', 'createdAt', 'events'],
    'JOURNAL_MALFORMED', 'journal telemetry intent');
  if (intent.schemaVersion !== 1 || intent.operationId !== operationId
      || intent.state !== 'prepared' || !canonicalTime(intent.createdAt)
      || !Array.isArray(intent.events) || intent.events.length === 0) {
    throw err('JOURNAL_MALFORMED', 'journal telemetry intent has invalid fields');
  }
  for (const event of intent.events) validateEventShape(event, operationId);
  return intent;
}

function validateCommitShape(commit, operationId) {
  closed(commit, ['schemaVersion', 'operationId', 'intentDigest', 'state', 'confirmedAt'],
    ['schemaVersion', 'operationId', 'intentDigest', 'state', 'confirmedAt'],
    'JOURNAL_MALFORMED', 'journal telemetry commit');
  if (commit.schemaVersion !== 1 || commit.operationId !== operationId
      || !HASH.test(commit.intentDigest) || commit.state !== 'committed'
      || !canonicalTime(commit.confirmedAt)) {
    throw err('JOURNAL_MALFORMED', 'journal telemetry commit has invalid fields');
  }
}

function validateRecoveryShape(recovery, operationId) {
  closed(recovery, ['schemaVersion', 'operationId', 'intentDigest', 'action',
    'sourceOutcome', 'reason', 'decidedAt'],
  ['schemaVersion', 'operationId', 'intentDigest', 'action',
    'sourceOutcome', 'reason', 'decidedAt'],
  'JOURNAL_MALFORMED', 'journal telemetry recovery');
  if (recovery.schemaVersion !== 1 || recovery.operationId !== operationId
      || !HASH.test(recovery.intentDigest)
      || !['finalize-committed', 'abandon-prepared'].includes(recovery.action)
      || !['committed', 'unconfirmed'].includes(recovery.sourceOutcome)
      || typeof recovery.reason !== 'string' || recovery.reason.trim() === ''
      || !canonicalTime(recovery.decidedAt)) {
    throw err('JOURNAL_MALFORMED', 'journal telemetry recovery has invalid fields');
  }
}

function readOptionalJson(root, rel, label) {
  const abs = resolveInside(root, rel, label);
  const stat = lstatOrNull(abs);
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw err('JOURNAL_MALFORMED', `${label} is not a regular file`);
  }
  return readJsonAbs(abs, label);
}

// Operational export guard (task 719, primitive from 716): evidence
// exports fail closed typed under both-sides divergence or a malformed
// global home, mirroring assertOperationalWritable (journal kernel) and
// assertCheckpointWritable (718) for writes. Plain reads elsewhere keep
// the declared local fallback, but an export built from a fallback
// snapshot while the other root also diverged would be silently stale.
// Declared outside task 719 (reviewer map, not silently local):
// integrations/vantadb.mjs leasePath (projection lease still resolves
// under projectRoot) and core/lifecycle.mjs journalStatus (pre-binding
// adopt preview over (projectRoot, config) only) keep their local
// resolution until a follow-up threads the operational root through
// their callers; neither is an export scan or destination here.
function assertOperationalExportable(ws, surface) {
  if (ws.operationalReason === 'diverged-fallback-local') {
    const conflicts = ws.divergence?.conflicts ?? [];
    const named = conflicts.length > 0 ? conflicts
      : [...(ws.divergence?.localDiverged ?? []),
        ...(ws.divergence?.globalDiverged ?? [])];
    throw err('GLOBAL_STATE_DIVERGED',
      'local and global operational state have diverged from the mirror '
      + `baseline (${named.join(', ') || 'stateRel'}); ${surface} is `
      + 'suspended until the divergence is reconciled');
  }
  if (ws.operationalReason === 'global-state-malformed') {
    throw err('GLOBAL_STATE_MALFORMED',
      'global operational state is malformed '
      + `(${ws.operationalSource ?? 'unknown'}); ${surface} is `
      + 'suspended until the global home registry/baseline is repaired');
  }
}

function operationalStateRoot(ws) {
  return typeof ws.operationalRootAbs === 'string'
    ? ws.operationalRootAbs : ws.projectRoot;
}

// Bounded structural scan of live and archived operations. Snapshot bytes
// are deliberately never opened: telemetry needs event metadata only.
// Exported for the sibling SIEM read model (./siem.mjs), which shares this
// exact validated scan instead of duplicating intent/commit/recovery
// shape validation; it is not re-exported through the journal boundary.
// Since task 719 the scan resolves under the OPERATIONAL root
// (operationalRootAbs; the project root without an explicit home,
// byte-identical) instead of always under projectRoot.
export function scanJournal(bound) {
  const ws = resolveWorkspaceState(bound);
  assertOperationalExportable(ws, 'journal export scans');
  const { projectRoot, stateRel } = ws;
  const stateRootAbs = operationalStateRoot(ws);
  const base = `${stateRel}/journal`;
  const policy = loadJournalPolicy();
  const locations = new Map();
  let residueOperations = 0;
  for (const sub of ['operations', 'archive/operations']) {
    const rel = `${base}/${sub}`;
    const abs = resolveInside(stateRootAbs, rel, 'journal operations');
    const stat = lstatOrNull(abs);
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw err('JOURNAL_MALFORMED', 'journal operation root is not a real directory');
    }
    const listed = readDirBounded(abs, MAX_JOURNAL_OPERATIONS);
    if (listed.truncated) {
      throw err('JOURNAL_CAPACITY', 'journal operations exceed the telemetry scan limit');
    }
    for (const entry of listed.entries) {
      if (!entry.isDirectory() || !STRICT_UUID.test(entry.name)) continue;
      if (locations.has(entry.name)) {
        throw err('JOURNAL_MALFORMED', 'journal operation exists in live and archived trees');
      }
      locations.set(entry.name, `${sub}/${entry.name}`);
    }
  }
  const operations = [];
  for (const [operationId, relBase] of [...locations.entries()].sort()) {
    const intentRel = `${base}/${relBase}/intent.json`;
    const intentAbs = resolveInside(stateRootAbs, intentRel, 'journal intent');
    if (!lstatOrNull(intentAbs)) {
      residueOperations += 1;
      continue;
    }
    const intent = validateJournalIntent(
      readJsonAbs(intentAbs, 'journal telemetry intent'), operationId);
    const intentDigest = canonicalDigest(intent);
    if (intent.events.length > policy.maxOperationEvents) {
      throw err('JOURNAL_MALFORMED', 'journal telemetry operation exceeds event limit');
    }
    for (const event of intent.events) {
      if (event.workspaceId !== bound.workspaceId
          || event.projectId !== bound.projectId
          || event.repositoryId !== bound.repositoryId
          || !event.areaIds.every((areaId) => bound.areaIds.includes(areaId))) {
        throw err('SCOPE_DENIED', 'journal telemetry event is outside the authorized workspace scope');
      }
    }
    const commit = readOptionalJson(
      stateRootAbs, `${base}/${relBase}/commit.json`, 'journal telemetry commit');
    if (commit !== null) {
      validateCommitShape(commit, operationId);
      if (commit.intentDigest !== intentDigest) {
        throw err('JOURNAL_MALFORMED', 'journal telemetry commit digest mismatch');
      }
    }
    const recovery = readOptionalJson(
      stateRootAbs, `${base}/${relBase}/recovery.json`, 'journal telemetry recovery');
    if (recovery !== null) {
      validateRecoveryShape(recovery, operationId);
      if (recovery.intentDigest !== intentDigest) {
        throw err('JOURNAL_MALFORMED', 'journal telemetry recovery digest mismatch');
      }
    }
    let state = commit === null ? 'prepared' : 'committed';
    if (recovery?.action === 'abandon-prepared') {
      if (commit !== null) {
        throw err('JOURNAL_MALFORMED', 'committed operation cannot be abandoned');
      }
      state = 'abandoned';
    }
    operations.push({ operationId, intent, commit, recovery, state });
  }
  return {
    operations, residueOperations, projectRoot, stateRel, stateRootAbs,
    operationalSource: ws.operationalSource,
    operationalReason: ws.operationalReason,
  };
}

function normalizeHistoryEventType(value) {
  return ['created', 'transition', 'meta-update', 'authorized', 'reassessed']
    .includes(value) ? value : 'other';
}

function deriveTask(task) {
  const createdMs = Date.parse(task.createdAt);
  const updatedMs = Date.parse(task.updatedAt);
  const transitionsByPair = {};
  const reworksByOrigin = {};
  const eventCounts = {};
  const lifecycle = [];
  let terminalAt = null;
  let terminalMs = null;
  const terminals = terminalStates();
  const reworkOrigins = new Set(['VERIFY', 'EVALUATE', 'REVIEW', 'ACCEPT', 'COLLATERAL']);
  if (task.history.length > MAX_HISTORY_EVENTS_PER_TASK) {
    throw err('PILOT_TELEMETRY_TOO_LARGE',
      `task ${task.id} exceeds the telemetry lifecycle event bound`);
  }
  task.history.forEach((entry, index) => {
    const eventType = normalizeHistoryEventType(entry.event);
    increment(eventCounts, eventType);
    const atMs = Date.parse(entry.at);
    const item = {
      sequence: index + 1,
      event: eventType,
      at: hourBucket(entry.at),
      offsetMinutes: minutes(atMs - createdMs),
      from: null,
      to: null,
      state: typeof entry.state === 'string' ? entry.state : null,
      revision: Number.isSafeInteger(entry.revision) ? entry.revision : null,
    };
    if (eventType === 'transition') {
      item.from = typeof entry.from === 'string' ? entry.from : null;
      item.to = typeof entry.to === 'string' ? entry.to : null;
      if (item.from !== null && item.to !== null) {
        increment(transitionsByPair, `${item.from}->${item.to}`);
        if (item.to === 'ACT' && reworkOrigins.has(item.from)) {
          increment(reworksByOrigin, item.from);
        }
        if (terminals.includes(item.to)) {
          terminalAt = entry.at;
          terminalMs = atMs;
        }
      }
    }
    lifecycle.push(item);
  });
  const transitionCount = Object.values(transitionsByPair)
    .reduce((sum, count) => sum + count, 0);
  const reworkCount = Object.values(reworksByOrigin)
    .reduce((sum, count) => sum + count, 0);
  return {
    taskKey: keyed('task', task.id.toLowerCase()),
    schemaVersion: task.schemaVersion,
    state: task.state,
    terminal: terminals.includes(task.state),
    revision: task.revision,
    createdAt: hourBucket(task.createdAt),
    updatedAt: hourBucket(task.updatedAt),
    terminalAt: terminalAt === null ? null : hourBucket(terminalAt),
    timeToTerminalMinutes: terminalMs === null ? null : minutes(terminalMs - createdMs),
    historyEvents: task.history.length,
    transitionCount,
    reworkCount,
    eventCounts: sortedObject(eventCounts),
    transitionsByPair: sortedObject(transitionsByPair),
    reworksByOrigin: sortedObject(reworksByOrigin),
    lifecycle,
    _times: [createdMs, updatedMs, ...task.history.map((entry) => Date.parse(entry.at))],
  };
}

function countTaskTotals(tasks) {
  const byState = {};
  let terminal = 0;
  for (const task of tasks) {
    increment(byState, task.state);
    if (task.terminal) terminal += 1;
  }
  return {
    total: tasks.length,
    terminal,
    nonTerminal: tasks.length - terminal,
    byState: sortedObject(byState),
  };
}

function aggregate(tasks, journalScan) {
  const lifecycleEvents = { total: 0 };
  const transitions = { total: 0, byPair: {} };
  const reworks = { total: 0, byOrigin: {} };
  for (const task of tasks) {
    lifecycleEvents.total += task.historyEvents;
    for (const [event, count] of Object.entries(task.eventCounts)) {
      lifecycleEvents[event] = (lifecycleEvents[event] ?? 0) + count;
    }
    transitions.total += task.transitionCount;
    reworks.total += task.reworkCount;
    for (const [pair, count] of Object.entries(task.transitionsByPair)) {
      transitions.byPair[pair] = (transitions.byPair[pair] ?? 0) + count;
    }
    for (const [origin, count] of Object.entries(task.reworksByOrigin)) {
      reworks.byOrigin[origin] = (reworks.byOrigin[origin] ?? 0) + count;
    }
  }
  const operationsByState = {};
  const eventsByOperation = {};
  const eventsBySourceKind = {};
  let events = 0;
  let firstSequence = null;
  let lastSequence = null;
  for (const operation of journalScan.operations) {
    increment(operationsByState, operation.state);
    for (const event of operation.intent.events) {
      events += 1;
      increment(eventsByOperation, event.operation);
      increment(eventsBySourceKind, event.sourceKind);
      firstSequence = firstSequence === null
        ? event.journalSequence : Math.min(firstSequence, event.journalSequence);
      lastSequence = lastSequence === null
        ? event.journalSequence : Math.max(lastSequence, event.journalSequence);
    }
  }
  const orderedLifecycle = { total: lifecycleEvents.total };
  for (const eventType of Object.keys(lifecycleEvents)
    .filter((key) => key !== 'total').sort()) {
    orderedLifecycle[eventType] = lifecycleEvents[eventType];
  }
  return {
    tasks: countTaskTotals(tasks),
    lifecycleEvents: orderedLifecycle,
    transitions: {
      total: transitions.total,
      byPair: sortedObject(transitions.byPair),
    },
    reworks: {
      total: reworks.total,
      byOrigin: sortedObject(reworks.byOrigin),
    },
    journal: {
      operations: journalScan.operations.length,
      operationsByState: sortedObject(operationsByState),
      events,
      eventsByOperation: sortedObject(eventsByOperation),
      eventsBySourceKind: sortedObject(eventsBySourceKind),
      firstSequence,
      lastSequence,
    },
  };
}

function collectWindow(tasks, journalScan) {
  const times = [];
  for (const task of tasks) times.push(...task._times);
  for (const operation of journalScan.operations) {
    times.push(Date.parse(operation.intent.createdAt));
    if (operation.commit) times.push(Date.parse(operation.commit.confirmedAt));
    if (operation.recovery) times.push(Date.parse(operation.recovery.decidedAt));
  }
  const valid = times.filter((ms) => Number.isFinite(ms));
  if (valid.length === 0) {
    return { start: null, end: null, timestampPrecision: 'hour' };
  }
  return {
    start: hourBucket(new Date(Math.min(...valid)).toISOString()),
    end: hourBucket(new Date(Math.max(...valid)).toISOString()),
    timestampPrecision: 'hour',
  };
}

function stripInternalTimes(task) {
  const { _times, ...exported } = task;
  return exported;
}

export function buildPilotTelemetry(ctx, bound) {
  const listed = listTasks(ctx);
  if (listed.tasks.length > MAX_TASKS) {
    throw err('PILOT_TELEMETRY_TOO_LARGE', 'task count exceeds the telemetry export bound');
  }
  const journalScan = scanJournal(bound);
  const derived = listed.tasks.map(deriveTask)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
      || (a.taskKey < b.taskKey ? -1 : a.taskKey > b.taskKey ? 1 : 0));
  if (new Set(derived.map((task) => task.taskKey)).size !== derived.length) {
    throw err('PILOT_TELEMETRY_MALFORMED', 'task pseudonym collision detected');
  }
  const tasks = derived.map(stripInternalTimes);
  const totals = aggregate(derived, journalScan);
  const window = collectWindow(derived, journalScan);
  const source = {
    exporter: 'scopegrain journal export-telemetry',
    projectKey: keyed('project', bound.projectId),
    workspaceKey: keyed('workspace', bound.workspaceId),
    terminalStates: [...terminalStates()].sort(),
    taskRecords: listed.tasks.length,
    malformedTaskRecords: listed.malformed.length,
    journalOperations: journalScan.operations.length,
    journalEvents: totals.journal.events,
  };
  const content = { source, window, tasks, totals };
  const artifact = {
    schemaVersion: 1,
    artifactType: ARTIFACT_TYPE,
    contentDigest: canonicalDigest(content),
    ...content,
    schema: TELEMETRY_SCHEMA,
    anonymization: TELEMETRY_ANONYMIZATION,
    verification: TELEMETRY_VERIFICATION,
  };
  const selfCheck = verifyPilotTelemetryArtifact(artifact);
  if (!selfCheck.ok) {
    const failed = selfCheck.checks.find((check) => !check.ok);
    const issue = failed?.detail?.issues?.[0] ?? 'unknown validation failure';
    throw err('PILOT_TELEMETRY_MALFORMED',
      `exported pilot telemetry failed self-verification (${failed?.name}: ${issue})`);
  }
  return artifact;
}

function artifactBytes(artifact, maxBytes) {
  const bytes = Buffer.from(`${canonicalJSON(artifact)}\n`, 'utf8');
  if (bytes.length > maxBytes) {
    throw err('PILOT_TELEMETRY_TOO_LARGE',
      `pilot telemetry artifact exceeds ${maxBytes} bytes`);
  }
  return bytes;
}

function artifactFileName(artifact) {
  const stamp = artifact.window.end === null
    ? 'empty'
    : artifact.window.end.replaceAll(':', '-').replaceAll('.', '-');
  return `telemetry-${stamp}-${artifact.contentDigest.slice(0, 16)}.json`;
}

function validateOptions(options) {
  closed(options, ['maxBytes'], [], 'INVALID_PILOT_TELEMETRY_INPUT',
    'pilot telemetry export options');
  const maxBytes = options.maxBytes ?? MAX_TELEMETRY_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024
      || maxBytes > MAX_TELEMETRY_BYTES) {
    throw err('INVALID_PILOT_TELEMETRY_INPUT',
      `maxBytes must be an integer between 1024 and ${MAX_TELEMETRY_BYTES}`);
  }
  return { maxBytes };
}

// Read-only export plan. `abs` is internal execution detail; CLI output
// exposes only the project-relative `path`.
export function preparePilotTelemetryExport(ctx, bound, options = {}) {
  const { maxBytes } = validateOptions(options);
  const artifact = buildPilotTelemetry(ctx, bound);
  const { projectRoot } = resolveWorkspaceState(bound);
  // Export artifacts are reviewable payloads, not operational state. They
  // therefore live outside `.scopegrain/`; only `--apply` may create this
  // file, while aggregation itself never writes to the state tree.
  // Task 719 declaration: the journal scan above reads the OPERATIONAL
  // root, but this destination deliberately stays project-local
  // (pilot-export/ under projectRoot) by design — it is a shareable
  // pilot payload anchored to the checkout, not operational state, so
  // it does not follow operationalRootAbs.
  const rel = `pilot-export/${artifactFileName(artifact)}`;
  const abs = resolveInside(projectRoot, rel, 'pilot telemetry path');
  const bytes = artifactBytes(artifact, maxBytes);
  return { artifact, path: rel, abs, bytes };
}

function existingDestination(abs, bytes) {
  const existing = lstatOrNull(abs);
  if (!existing) return 'absent';
  if (existing.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED', 'pilot telemetry destination is a symlink');
  }
  if (existing.isFile()) {
    const limited = readFileLimited(abs, MAX_TELEMETRY_BYTES);
    if (!limited.exceeded && limited.content.equals(bytes)) return 'identical';
  }
  throw err('CONFLICT', 'pilot telemetry destination exists with different content');
}

// Create-only apply. Bytes are staged and fsynced before same-directory
// publication through the shared rename retry helper; a byte-identical
// destination is a no-op and a divergent one is never overwritten.
export function writePilotTelemetryExport(ctx, bound, options = {}) {
  const prepared = preparePilotTelemetryExport(ctx, bound, options);
  const { projectRoot } = resolveWorkspaceState(bound);
  mkdirpVerified(projectRoot, path.dirname(prepared.abs));
  if (existingDestination(prepared.abs, prepared.bytes) === 'identical') {
    return {
      artifact: prepared.artifact,
      path: prepared.path,
      bytes: prepared.bytes.length,
      created: false,
    };
  }
  const tmp = `${prepared.abs}.scopegrain-tmp-${process.pid}-${crypto.randomUUID()}.tmp`;
  try {
    writeFileExclusive(tmp, prepared.bytes);
    // Re-check immediately before publication so an export observed after
    // the dry-run never silently replaces an existing artifact.
    if (existingDestination(prepared.abs, prepared.bytes) === 'identical') {
      return {
        artifact: prepared.artifact,
        path: prepared.path,
        bytes: prepared.bytes.length,
        created: false,
      };
    }
    renameInsideVerified(projectRoot, tmp, prepared.abs);
    syncDir(path.dirname(prepared.abs));
  } finally {
    removeIfExists(tmp);
  }
  return {
    artifact: prepared.artifact,
    path: prepared.path,
    bytes: prepared.bytes.length,
    created: true,
  };
}

function countObjectIssues(value, label, { allowedKeys = null, keyPattern = null } = {}) {
  const issues = allowedKeys === null
    ? (isPlainObject(value) ? [] : [`${label} must be a plain object`])
    : closedIssues(value, allowedKeys, [], label);
  if (!isPlainObject(value)) return issues;
  for (const [key, count] of Object.entries(value)) {
    if (!Number.isSafeInteger(count) || count < 0) {
      issues.push(`${label}.${key} must be a non-negative integer count`);
    }
    if (keyPattern !== null && !keyPattern.test(key)) {
      issues.push(`${label}.${key} is not a controlled count key`);
    }
  }
  return issues;
}

function artifactShapeIssues(value) {
  const issues = closedIssues(value, ARTIFACT_KEYS, ARTIFACT_KEYS, 'pilot telemetry artifact');
  if (!isPlainObject(value)) return issues;
  if (value.schemaVersion !== 1) issues.push('schemaVersion must be 1');
  if (value.artifactType !== ARTIFACT_TYPE) {
    issues.push(`artifactType must be ${ARTIFACT_TYPE}`);
  }
  if (!HASH.test(value.contentDigest)) {
    issues.push('contentDigest must be a sha256 hex digest');
  }
  return issues;
}

function sourceIssues(value) {
  const issues = closedIssues(value, SOURCE_KEYS, SOURCE_KEYS, 'telemetry source');
  if (!isPlainObject(value)) return issues;
  if (value.exporter !== 'scopegrain journal export-telemetry') {
    issues.push('source.exporter does not match the export verb');
  }
  for (const key of ['projectKey', 'workspaceKey']) {
    if (typeof value[key] !== 'string'
        || !/^(project|workspace)-[0-9a-f]{32}$/.test(value[key])) {
      issues.push(`source.${key} must be a typed 32-hex pseudonym`);
    }
  }
  if (!Array.isArray(value.terminalStates)
      || !value.terminalStates.every((state) => /^[A-Z][A-Z0-9-]{0,31}$/.test(state))) {
    issues.push('source.terminalStates must be controlled state names');
  }
  for (const key of ['taskRecords', 'malformedTaskRecords',
    'journalOperations', 'journalEvents']) {
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) {
      issues.push(`source.${key} must be a non-negative integer`);
    }
  }
  return issues;
}

function windowIssues(value) {
  const issues = closedIssues(value, WINDOW_KEYS, WINDOW_KEYS, 'telemetry window');
  if (!isPlainObject(value)) return issues;
  for (const key of ['start', 'end']) {
    if (value[key] !== null && (typeof value[key] !== 'string' || !HOUR_ISO.test(value[key]))) {
      issues.push(`window.${key} must be null or a UTC hour bucket`);
    }
  }
  if ((value.start === null) !== (value.end === null)) {
    issues.push('window start/end must be null together');
  }
  if (value.start !== null && value.end !== null
      && Date.parse(value.start) > Date.parse(value.end)) {
    issues.push('window start must not exceed end');
  }
  if (value.timestampPrecision !== 'hour') {
    issues.push('window.timestampPrecision must be hour');
  }
  return issues;
}

function lifecycleIssues(value, taskLabel) {
  const issues = closedIssues(value, EVENT_KEYS, EVENT_KEYS, `${taskLabel} lifecycle event`);
  if (!isPlainObject(value)) return issues;
  if (!Number.isSafeInteger(value.sequence) || value.sequence < 1
      || !TELEMETRY_SCHEMA.taskHistoryEvents.includes(value.event)
      || typeof value.at !== 'string' || !HOUR_ISO.test(value.at)
      || typeof value.offsetMinutes !== 'number' || !Number.isFinite(value.offsetMinutes)
      || value.offsetMinutes < 0
      || (value.from !== null && !/^[A-Z][A-Z0-9-]{0,31}$/.test(value.from))
      || (value.to !== null && !/^[A-Z][A-Z0-9-]{0,31}$/.test(value.to))
      || (value.state !== null && !/^[A-Z][A-Z0-9-]{0,31}$/.test(value.state))
      || (value.revision !== null
        && (!Number.isSafeInteger(value.revision) || value.revision < 0))) {
    issues.push(`${taskLabel} lifecycle event has invalid fields`);
  }
  if (value.event === 'transition' && (value.from === null || value.to === null)) {
    issues.push(`${taskLabel} transition requires from/to`);
  }
  return issues;
}

function taskIssues(value, index) {
  const label = `tasks[${index}]`;
  const issues = closedIssues(value, TASK_KEYS, TASK_KEYS, label);
  if (!isPlainObject(value)) return issues;
  if (typeof value.taskKey !== 'string'
      || !/^task-[0-9a-f]{32}$/.test(value.taskKey)
      || ![1, 2, 3].includes(value.schemaVersion)
      || typeof value.state !== 'string' || !/^[A-Z][A-Z0-9-]{0,31}$/.test(value.state)
      || typeof value.terminal !== 'boolean'
      || !Number.isSafeInteger(value.revision) || value.revision < 0
      || typeof value.createdAt !== 'string' || !HOUR_ISO.test(value.createdAt)
      || typeof value.updatedAt !== 'string' || !HOUR_ISO.test(value.updatedAt)
      || (value.terminalAt !== null
        && (typeof value.terminalAt !== 'string' || !HOUR_ISO.test(value.terminalAt)))
      || (value.timeToTerminalMinutes !== null
        && (typeof value.timeToTerminalMinutes !== 'number'
          || !Number.isFinite(value.timeToTerminalMinutes)
          || value.timeToTerminalMinutes < 0))
      || !Number.isSafeInteger(value.historyEvents) || value.historyEvents < 0
      || !Number.isSafeInteger(value.transitionCount) || value.transitionCount < 0
      || !Number.isSafeInteger(value.reworkCount) || value.reworkCount < 0) {
    issues.push(`${label} has invalid scalar fields`);
  }
  issues.push(...countObjectIssues(value.eventCounts, `${label}.eventCounts`,
    { allowedKeys: TELEMETRY_SCHEMA.taskHistoryEvents }));
  issues.push(...countObjectIssues(value.transitionsByPair,
    `${label}.transitionsByPair`, { keyPattern: TRANSITION_PAIR }));
  issues.push(...countObjectIssues(value.reworksByOrigin,
    `${label}.reworksByOrigin`, { keyPattern: STATE_NAME }));
  if (!Array.isArray(value.lifecycle) || value.lifecycle.length !== value.historyEvents) {
    issues.push(`${label}.lifecycle must be an array matching historyEvents`);
  } else {
    value.lifecycle.forEach((event, eventIndex) => {
      issues.push(...lifecycleIssues(event, `${label}.lifecycle[${eventIndex}]`));
    });
  }
  return issues;
}

function totalsIssues(value) {
  const issues = closedIssues(value, TOTALS_KEYS, TOTALS_KEYS, 'telemetry totals');
  if (!isPlainObject(value)) return issues;
  issues.push(...closedIssues(value.tasks, TASK_TOTAL_KEYS, TASK_TOTAL_KEYS, 'totals.tasks'));
  issues.push(...countObjectIssues(value.tasks?.byState,
    'totals.tasks.byState', { keyPattern: STATE_NAME }));
  const lifecycleKeys = ['total', ...TELEMETRY_SCHEMA.taskHistoryEvents];
  issues.push(...countObjectIssues(value.lifecycleEvents,
    'totals.lifecycleEvents', { allowedKeys: lifecycleKeys }));
  issues.push(...closedIssues(value.transitions, COUNT_TOTAL_KEYS, COUNT_TOTAL_KEYS,
    'totals.transitions'));
  issues.push(...closedIssues(value.reworks, REWORK_TOTAL_KEYS, REWORK_TOTAL_KEYS,
    'totals.reworks'));
  issues.push(...countObjectIssues(value.transitions?.byPair,
    'totals.transitions.byPair', { keyPattern: TRANSITION_PAIR }));
  issues.push(...countObjectIssues(value.reworks?.byOrigin,
    'totals.reworks.byOrigin', { keyPattern: STATE_NAME }));
  issues.push(...closedIssues(value.journal, JOURNAL_TOTAL_KEYS, JOURNAL_TOTAL_KEYS, 'totals.journal'));
  issues.push(...countObjectIssues(value.journal?.operationsByState,
    'totals.journal.operationsByState', { keyPattern: /^(prepared|committed|abandoned)$/ }));
  issues.push(...countObjectIssues(value.journal?.eventsByOperation,
    'totals.journal.eventsByOperation', { allowedKeys: ['create', 'update'] }));
  issues.push(...countObjectIssues(value.journal?.eventsBySourceKind,
    'totals.journal.eventsBySourceKind', { keyPattern: KIND }));
  if (isPlainObject(value.tasks)
      && (!Number.isSafeInteger(value.tasks.total) || value.tasks.total < 0
        || !Number.isSafeInteger(value.tasks.terminal) || value.tasks.terminal < 0
        || !Number.isSafeInteger(value.tasks.nonTerminal) || value.tasks.nonTerminal < 0
        || value.tasks.terminal + value.tasks.nonTerminal !== value.tasks.total)) {
    issues.push('totals.tasks counts are incoherent');
  }
  if (isPlainObject(value.transitions)
      && (!Number.isSafeInteger(value.transitions.total) || value.transitions.total < 0)) {
    issues.push('totals.transitions.total must be a non-negative integer');
  }
  if (isPlainObject(value.reworks)
      && (!Number.isSafeInteger(value.reworks.total) || value.reworks.total < 0)) {
    issues.push('totals.reworks.total must be a non-negative integer');
  }
  if (isPlainObject(value.journal)
      && (!Number.isSafeInteger(value.journal.operations) || value.journal.operations < 0
        || !Number.isSafeInteger(value.journal.events) || value.journal.events < 0
        || (value.journal.firstSequence !== null
          && (!Number.isSafeInteger(value.journal.firstSequence) || value.journal.firstSequence < 1))
        || (value.journal.lastSequence !== null
          && (!Number.isSafeInteger(value.journal.lastSequence) || value.journal.lastSequence < 1)))) {
    issues.push('totals.journal has invalid scalar fields');
  }
  return issues;
}

function contractMatches(value, expected) {
  try {
    return canonicalJSON(value) === canonicalJSON(expected);
  } catch {
    return false;
  }
}

function withDetail(entry, issues) {
  if (issues.length > 0) entry.detail = { issues: issues.slice(0, 8) };
  return entry;
}

// Offline, pure validation of one parseable telemetry artifact. The digest
// is tamper evidence for the export file, not proof that the source state
// was honest or that the exporter was the genuine CLI.
export function verifyPilotTelemetryArtifact(value) {
  const checks = [];
  const push = (name, ok, issues = []) => {
    const entry = withDetail({ name, ok }, ok ? [] : issues);
    checks.push(entry);
    return ok;
  };
  const result = () => ({
    ok: checks.every((check) => check.ok),
    contentDigest: isPlainObject(value) && HASH.test(value.contentDigest)
      ? value.contentDigest : null,
    taskCount: isPlainObject(value) && Array.isArray(value.tasks)
      ? value.tasks.length : null,
    checks,
  });

  if (!isPlainObject(value)) {
    push('artifact-format', false, ['pilot telemetry artifact must be a plain object']);
    return result();
  }
  push('artifact-format', artifactShapeIssues(value).length === 0,
    artifactShapeIssues(value));
  push('schema-contract', contractMatches(value.schema, TELEMETRY_SCHEMA),
    ['schema block differs from the pilot telemetry schema']);
  push('anonymization-contract', contractMatches(value.anonymization, TELEMETRY_ANONYMIZATION),
    ['anonymization block differs from the pilot telemetry contract']);
  push('verification-instructions', contractMatches(value.verification, TELEMETRY_VERIFICATION),
    ['verification instructions differ from the telemetry schema']);
  push('source-format', sourceIssues(value.source).length === 0,
    sourceIssues(value.source));
  push('window-format', windowIssues(value.window).length === 0,
    windowIssues(value.window));
  const taskIssueList = Array.isArray(value.tasks)
    ? value.tasks.flatMap((task, index) => taskIssues(task, index))
    : ['tasks must be an array'];
  push('tasks-format', taskIssueList.length === 0, taskIssueList);
  push('totals-format', totalsIssues(value.totals).length === 0,
    totalsIssues(value.totals));

  let digest = null;
  if (isPlainObject(value)) {
    try {
      digest = canonicalDigest({
        source: value.source,
        window: value.window,
        tasks: value.tasks,
        totals: value.totals,
      });
    } catch {
      digest = null;
    }
  }
  push('content-digest', digest !== null && digest === value.contentDigest,
    ['contentDigest does not match sha256(canonicalJSON({source,window,tasks,totals}))']);
  return result();
}
