// SPDX-License-Identifier: Apache-2.0
// Selective capture producers: pure, deterministic mapping from recorded
// harness activity (committed journal operations, explicit init answers)
// to capture PROPOSALS for opt-in review - never captures themselves.
// Producers read only journal metadata, hash-verified journal snapshots
// and the supplied answers object: no conversation interception, no
// project-file scanning, no memory backend. Approve preserves
// the statement basis; only an explicit operator edit re-marks declared.
// The only write surface is persistProposalDecision: review decisions
// recorded by an explicit caller into the append-only decisions log so a
// rejected proposal stops reappearing in later emissions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  renameSyncWithRetry } from './fsx.mjs';
import { canonicalDigest } from './digests.mjs';
import { loadJournalPolicy } from './policy.mjs';
import { assertOperationalWritable, resolveInside } from './paths.mjs';
import { VERSIONING_KEYS, validateAnswers } from './config.mjs';
import { normalizeCaptureInput, validateCaptureNote } from './capture-data.mjs';
import {
  getJournalOperation, listJournalPending, readJournalSnapshot,
} from './journal.mjs';
import {
  assertRecordObject, cloneRecordJSON, isRecordUUID,
} from './record-ownership-data.mjs';
import {
  bindWorkspace, getWorkspace, resolveWorkspaceState,
} from './workspaces.mjs';
import {
  LEARNING_APPROVAL_LEVELS, LEARNING_GATE_LOG, LEARNING_LOG, appendWorklog,
  eccDeclarativeValues, readWorklog, validateEccMemoryEntry,
  validateLearningEntry, validateLearningGateEntry,
} from './worklog.mjs';

const CODE = 'INVALID_PROPOSAL';
const SEED_PREFIX = 'scopegrain:capture-proposal:v1:';
const KIND = /^[a-z][a-z0-9-]{0,63}$/;
// Journal record ids are wider than UUIDs (any lowercase slug); provenance
// accepts both forms.
const RECORD_ID = /^[a-z0-9][a-z0-9-]{0,127}$/;
const CATEGORIES = ['decision', 'event', 'attempt', 'discard', 'preference',
  'tool', 'skill', 'stack', 'lesson', 'rule'];
const PRODUCERS = ['journal', 'init-answers', 'memory-rules'];
const PROPOSAL_KEYS = ['schemaVersion', 'proposalId', 'category', 'statement',
  'provenance', 'suggestedAreaIds', 'suggestedSubjectId', 'evidence'];
const STATEMENT_KEYS = ['kind', 'title', 'text', 'inference'];
const PROVENANCE_KEYS = ['producer', 'operationId', 'eventId', 'sourceKind',
  'recordId'];
const JOURNAL_OPTION_KEYS = ['sinceOperationId', 'sinceSequence', 'limit'];
const ANSWER_OPTION_KEYS = ['areaIds', 'subjectId'];
const DECISION_KEYS = ['action', 'reason', 'changes'];
const CHANGE_KEYS = ['title', 'summary', 'category', 'subjectId', 'areaIds',
  'supersedes'];
const COMPANION_KIND = 'record-ownership';
const DEFAULT_INFERENCE = 'harness-default';
const DECISIONS_REL = 'capture-proposal-decisions.jsonl';
const DECISION_KEYS_STORED = ['schemaVersion', 'proposalId', 'proposalHash',
  'action', 'reason', 'decidedAt'];
const DECISION_ACTIONS = ['approve', 'reject', 'edit'];
const DECISIONS_MAX_BYTES = 1024 * 1024;
const DECISION_LINE_MAX = 16 * 1024;
const HASH_RE = /^[0-9a-f]{64}$/;

function nonblank(value) {
  return typeof value === 'string' && value.trim() !== '';
}

// Deterministic name-based UUID: sha256 of a namespaced seed rendered with
// version-5/variant bits. An identifier, never randomness or identity proof.
function uuidFromSeed(prefix, seed) {
  const h = crypto.createHash('sha256')
    .update(prefix + seed, 'utf8').digest('hex');
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}`
    + `-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function digestUUID(seed) {
  return uuidFromSeed(SEED_PREFIX, seed);
}

// Dense array of distinct canonical UUIDs; empties allowed (init answers
// may predate workspace enrollment). No sorting - caller chooses order.
function idArray(value, code, label) {
  if (!Array.isArray(value)
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1) {
    throw err(code, `${label} must be a dense array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) {
      throw err(code, `${label} must contain only values`);
    }
  }
  if (!value.every(isRecordUUID) || new Set(value).size !== value.length) {
    throw err(code, `${label} entries must be distinct UUIDs`);
  }
  return [...value];
}

function nonblankArray(value, code, label) {
  if (!Array.isArray(value) || !value.length
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1
      || !value.every(nonblank)) {
    throw err(code, `${label} must be a non-empty dense array of nonblank strings`);
  }
  return [...value];
}

// Closed proposal contract. Returns an independent JSON-safe clone.
export function validateProposal(value) {
  assertRecordObject(value, PROPOSAL_KEYS, PROPOSAL_KEYS, CODE,
    'capture proposal');
  if (value.schemaVersion !== 1 || !isRecordUUID(value.proposalId)
      || !CATEGORIES.includes(value.category)) {
    throw err(CODE, 'capture proposal has invalid fields');
  }
  assertRecordObject(value.statement, STATEMENT_KEYS, STATEMENT_KEYS, CODE,
    'proposal statement');
  const st = value.statement;
  if (!['declared', 'inferred'].includes(st.kind) || !nonblank(st.title)
      || !nonblank(st.text)
      || (st.kind === 'inferred' ? !nonblank(st.inference)
        : st.inference !== null)) {
    throw err(CODE, 'proposal statement has invalid fields');
  }
  assertRecordObject(value.provenance, PROVENANCE_KEYS, PROVENANCE_KEYS, CODE,
    'proposal provenance');
  const pv = value.provenance;
  if (!PRODUCERS.includes(pv.producer)
      || (pv.operationId !== null && !isRecordUUID(pv.operationId))
      || (pv.eventId !== null && !isRecordUUID(pv.eventId))
      || (pv.recordId !== null && (typeof pv.recordId !== 'string'
        || !RECORD_ID.test(pv.recordId)))
      || (pv.sourceKind !== null
        && (typeof pv.sourceKind !== 'string' || !KIND.test(pv.sourceKind)))) {
    throw err(CODE, 'proposal provenance has invalid fields');
  }
  idArray(value.suggestedAreaIds, CODE, 'proposal suggestedAreaIds');
  if (value.suggestedSubjectId !== null && !nonblank(value.suggestedSubjectId)) {
    throw err(CODE, 'proposal suggestedSubjectId must be null or nonblank');
  }
  nonblankArray(value.evidence, CODE, 'proposal evidence');
  return cloneRecordJSON(value);
}

function proposal(seed, category, statement, provenance, suggestedAreaIds,
    suggestedSubjectId, evidence) {
  return validateProposal({
    schemaVersion: 1, proposalId: digestUUID(seed), category, statement,
    provenance, suggestedAreaIds, suggestedSubjectId, evidence,
  });
}

function resolveBound(target) {
  if (target === null || typeof target !== 'object' || Array.isArray(target)) {
    throw err(CODE, 'journal producer requires a bound workspace or resolved context');
  }
  if (typeof target.workspaceId === 'string'
      && typeof target.projectId === 'string'
      && typeof target.repositoryId === 'string'
      && Array.isArray(target.areaIds)) {
    return target; // authenticity is enforced by the journal calls below
  }
  if (typeof target.projectRoot === 'string'
      && target.config !== null && typeof target.config === 'object') {
    const workspace = getWorkspace(target);
    return bindWorkspace(target,
      { areaIds: workspace.areas.map((area) => area.id) });
  }
  throw err(CODE, 'journal producer requires a bound workspace or resolved context');
}

function journalOptions(options) {
  assertRecordObject(options, JOURNAL_OPTION_KEYS, [], CODE,
    'journal proposal options');
  const policy = loadJournalPolicy();
  const hasSeq = Object.hasOwn(options, 'sinceSequence');
  const hasOp = Object.hasOwn(options, 'sinceOperationId');
  if (hasSeq && hasOp) {
    throw err(CODE, 'sinceSequence and sinceOperationId are mutually exclusive');
  }
  let sinceSequence = null;
  let sinceOperationId = null;
  if (hasSeq) {
    if (!Number.isSafeInteger(options.sinceSequence) || options.sinceSequence < 0) {
      throw err(CODE, 'sinceSequence must be a non-negative safe integer');
    }
    sinceSequence = options.sinceSequence;
  }
  if (hasOp) {
    if (!isRecordUUID(options.sinceOperationId)) {
      throw err(CODE, 'sinceOperationId must be a UUID');
    }
    sinceOperationId = options.sinceOperationId;
  }
  let limit = policy.defaultPageSize;
  if (Object.hasOwn(options, 'limit')) {
    if (!Number.isSafeInteger(options.limit) || options.limit <= 0
        || options.limit > policy.maxPageSize) {
      throw err(CODE, 'limit must be a positive safe integer within policy');
    }
    limit = options.limit;
  }
  return { sinceSequence, sinceOperationId, limit };
}

// Verified snapshot bytes are recorded facts: when they parse as a capture
// note, its declared title/category enrich the statement. Any read or
// parse failure degrades to event-metadata text, never a hard failure for
// a single event.
function captureNote(bound, item) {
  try {
    const bytes = readJournalSnapshot(
      bound, item.operationId, item.event.eventId);
    // Hash-verified snapshot bytes may still carry non-roundtrippable
    // UTF-8: the strict decode keeps a corrupt note from degrading into
    // silently different proposal text (the catch below degrades to the
    // generic event-metadata statement, which is the documented outcome).
    return validateCaptureNote(JSON.parse(
      decodeUtf8Strict(bytes, 'CAPTURE_MALFORMED', 'capture note')));
  } catch {
    return null;
  }
}

function eventProposal(bound, item) {
  const event = item.event;
  if (event.sourceKind === COMPANION_KIND) return null; // companion metadata
  let title = `${event.sourceKind} record created`;
  let text = `A ${event.sourceKind} record ${event.recordId}`
    + ` was created at ${event.sourceRel}.`;
  if (event.sourceKind === 'capture') {
    const note = captureNote(bound, item);
    if (note) {
      title = 'capture note recorded';
      text = `Capture note ${event.recordId} (${note.category}) was created`
        + ` at ${event.sourceRel}: ${note.title}`;
    }
  }
  return proposal(`journal:${item.operationId}:${event.journalSequence}`,
    'event',
    { kind: 'declared', title, text, inference: null },
    { producer: 'journal', operationId: item.operationId,
      eventId: event.eventId, sourceKind: event.sourceKind,
      recordId: event.recordId },
    [...event.areaIds].sort(), null,
    [`journal-operation:${item.operationId}`,
      `journal-event:${event.eventId}`,
      `journal-sequence:${event.journalSequence}`,
      `source:${event.sourceRel}`, `snapshot:${event.sourceHash}`]);
}

function recoveryProposal(operationId, group, recovery) {
  const areas = [...new Set(
    group.flatMap((item) => item.event.areaIds))].sort();
  return proposal(`journal:${operationId}:recovery`, 'decision',
    { kind: 'declared', title: 'journal recovery decision',
      text: `Operation ${operationId} was resolved with action`
        + ` '${recovery.action}': ${recovery.reason}`,
      inference: null },
    { producer: 'journal', operationId, eventId: null,
      sourceKind: null, recordId: null },
    areas, null,
    [`journal-operation:${operationId}`,
      `journal-recovery:${recovery.action}`]);
}

// Proposals from committed journal operations. The only committed listing
// the journal exposes is the outbox (unacked events); fully acked or
// index-removed operations are invisible - proposals are review material,
// not an audit trail. A journal needing recovery fails closed. No writes.
export function proposeFromJournal(target, options = {}) {
  const bound = resolveBound(target);
  const opts = journalOptions(options);
  let after = 0;
  if (opts.sinceSequence !== null) {
    after = opts.sinceSequence;
  } else if (opts.sinceOperationId !== null) {
    const loaded = getJournalOperation(bound, opts.sinceOperationId);
    after = Math.max(
      ...loaded.intent.events.map((event) => event.journalSequence));
  }
  const items = [];
  for (;;) {
    const page = listJournalPending(bound, { afterSequence: after, limit: opts.limit });
    items.push(...page.items);
    if (page.nextAfterSequence === null) break;
    after = page.nextAfterSequence;
  }
  const groups = new Map();
  for (const item of items) {
    if (item.state !== 'committed') continue;
    if (!groups.has(item.operationId)) groups.set(item.operationId, []);
    groups.get(item.operationId).push(item);
  }
  const proposals = [];
  for (const [operationId, group] of groups) {
    group.sort((x, y) => x.event.journalSequence - y.event.journalSequence);
    let loaded = null;
    try {
      loaded = getJournalOperation(bound, operationId);
    } catch (e) {
      if (e.code !== 'SCOPE_DENIED') throw e; // event items already authorized
    }
    for (const item of group) {
      const built = eventProposal(bound, item);
      if (built) proposals.push(built);
    }
    if (loaded !== null && loaded.recovery) {
      proposals.push(recoveryProposal(operationId, group, loaded.recovery));
    }
  }
  return filterRejectedProposals(
    proposals, listProposalDecisions(bound).decisions);
}

// Preference proposals from explicit owner answers. Every emitted proposal
// is 'declared' when it derives from an answered field; absent
// methodology/versioning fields emit 'inferred' proposals naming the
// harness-default derivation - validator defaults are never re-labeled as
// answers. Pure: no config file is read here; the caller supplies the data.
// The subject of each preference is the answered setting itself: an
// explicit options.subjectId wins, otherwise the answer key is the stable
// subject label so a system-generated proposal approves verbatim and a
// later preference on the same setting can supersede it.
export function proposeFromInitAnswers(answers, options = {}) {
  assertRecordObject(options, ANSWER_OPTION_KEYS, [], CODE,
    'init-answers proposal options');
  let areaIds = [];
  if (Object.hasOwn(options, 'areaIds')) {
    areaIds = idArray(options.areaIds, CODE, 'init-answers options.areaIds');
  }
  let subjectId = null;
  if (Object.hasOwn(options, 'subjectId')) {
    if (options.subjectId !== null && !nonblank(options.subjectId)) {
      throw err(CODE, 'init-answers options.subjectId must be null or nonblank');
    }
    subjectId = options.subjectId;
  }
  const validated = validateAnswers(answers); // domain codes propagate
  const seed = `init-answers:${canonicalDigest(answers)}`;
  const areas = [...areaIds].sort();
  const proposals = [];
  const add = (field, kind, title, text, inference) => {
    proposals.push(proposal(`${seed}:${field}`, 'preference',
      { kind, title, text, inference },
      { producer: 'init-answers', operationId: null, eventId: null,
        sourceKind: null, recordId: null },
      areas, subjectId ?? field, [`answers:${field}`]));
  };
  add('locale', 'declared', 'preferred locale',
    `The project locale was answered as '${validated.locale}'.`, null);
  add('hosts', 'declared', 'preferred hosts',
    `The answered hosts are: ${validated.hosts.join(', ')}.`, null);
  if (Object.hasOwn(answers, 'methodology')) {
    add('methodology', 'declared', 'preferred methodology',
      `The methodology was answered as '${validated.methodology}'.`, null);
  } else {
    add('methodology', 'inferred', 'methodology default',
      `No methodology was answered; the harness legacy default`
        + ` '${validated.methodology}' applies.`,
      DEFAULT_INFERENCE);
  }
  if (Object.hasOwn(answers, 'versioning')) {
    for (const key of VERSIONING_KEYS) {
      add(`versioning.${key}`, 'declared', `versioning preference: ${key}`,
        `Versioning for '${key}' was answered as ${validated.versioning[key]}.`,
        null);
    }
  } else {
    add('versioning', 'inferred', 'versioning defaults',
      'No versioning preferences were answered; all eight categories'
        + ' default to disabled.',
      DEFAULT_INFERENCE);
  }
  return proposals;
}

// --- memory-rules bridge -----------------------------------------------------
// Pure mapper: promote-kind proposals from memory-rules.proposeMemoryRules
// become 'rule' capture proposals for the shared review gate (approve /
// reject / edit + decisions log). 'merge' suggestions stay advisory on
// the `memory proposals` surface — approving one would require editing a
// pinned canonical file, which the gate must never do. The memory
// proposalId is reused verbatim: one memory proposal = one gate
// proposal, so reject/edit decisions suppress the same recurring signal.

const MEMORY_OPTION_KEYS = ['areaIds'];

export function ruleProposalsFromMemory(memoryResult, options = {}) {
  assertRecordObject(options, MEMORY_OPTION_KEYS, [], CODE,
    'memory rule proposal options');
  const areaIds = Object.hasOwn(options, 'areaIds')
    ? idArray(options.areaIds, CODE, 'memory rule options.areaIds') : [];
  const source = memoryResult === null || typeof memoryResult !== 'object'
    || Array.isArray(memoryResult)
    ? null : memoryResult;
  if (source === null || !Array.isArray(source.proposals)) {
    throw err(CODE, 'memory result must be a proposals result object');
  }
  const out = [];
  for (const mp of source.proposals) {
    if (mp === null || typeof mp !== 'object' || mp.kind !== 'promote'
        || mp.suggestedRule === null
        || typeof mp.suggestedRule !== 'object') continue;
    const { id, content } = mp.suggestedRule;
    if (typeof id !== 'string' || !RECORD_ID.test(id)
        || !nonblank(content)) continue;
    const base = proposal(`memory-rules:${mp.proposalId}`, 'rule',
      { kind: 'inferred',
        title: `rule candidate: ${id}`,
        text: content,
        inference: `recurrent-lessons:${mp.count}` },
      { producer: 'memory-rules', operationId: null, eventId: null,
        sourceKind: 'lessons', recordId: id },
      areaIds, id,
      [`memory-proposal:${mp.proposalId}`,
        `lessons-count:${mp.count}`,
        ...(mp.topic ? [`lesson-topic:${mp.topic}`] : [])]);
    // Reuse the memory proposalId verbatim so the gate's decision log
    // addresses the same deterministic signal the surface emitted.
    out.push(validateProposal({ ...base, proposalId: mp.proposalId }));
  }
  return out;
}

function reviewChanges(changes) {
  assertRecordObject(changes, CHANGE_KEYS, [], CODE, 'review changes');
  return cloneRecordJSON(changes);
}

// Pure review gate. Reject produces nothing. Approve/edit compose the
// wrapped capture DTO {areaIds, capture:{...}} and validate it through the
// existing capture input contract; an incomplete proposal fails closed.
// Approve preserves the statement basis (inferred never promotes); edit
// re-marks basis 'declared' because the text is now operator-authored.
export function reviewProposal(proposalValue, decision) {
  const p = validateProposal(proposalValue);
  assertRecordObject(decision, DECISION_KEYS, ['action'], CODE,
    'review decision');
  if (!['approve', 'reject', 'edit'].includes(decision.action)) {
    throw err(CODE, 'review decision action must be approve, reject or edit');
  }
  if (Object.hasOwn(decision, 'reason') && !nonblank(decision.reason)) {
    throw err(CODE, 'review decision reason must be a nonblank string');
  }
  const hasChanges = Object.hasOwn(decision, 'changes');
  if (decision.action === 'edit' && !hasChanges) {
    throw err(CODE, 'edit decision requires changes');
  }
  if (decision.action !== 'edit' && hasChanges) {
    throw err(CODE, 'changes are only allowed for edit decisions');
  }
  if (decision.action === 'reject') return { status: 'rejected' };
  const changes = decision.action === 'edit'
    ? reviewChanges(decision.changes) : {};
  const pick = (key, fallback) =>
    (Object.hasOwn(changes, key) ? changes[key] : fallback);
  const normalized = normalizeCaptureInput({
    category: pick('category', p.category),
    title: pick('title', p.statement.title),
    summary: pick('summary', p.statement.text),
    areaIds: pick('areaIds', p.suggestedAreaIds),
    basis: decision.action === 'edit' ? 'declared' : p.statement.kind,
    subjectId: pick('subjectId', p.suggestedSubjectId),
    supersedes: pick('supersedes', null),
  });
  return {
    status: 'approved',
    input: {
      areaIds: normalized.areaIds,
      capture: {
        category: normalized.category, title: normalized.title,
        summary: normalized.summary, basis: normalized.basis,
        subjectId: normalized.subjectId, supersedes: normalized.supersedes,
      },
    },
  };
}

// Deterministic capture identity for an approved review (task 334).
// The seed binds the proposal hash, the action and reason, and the
// RESOLVED capture DTO (so an edit with different changes never collides
// with a plain approve). Capture review creates the capture under this
// id: a retry after a post-capture failure (rule draft or decision
// append) proves and adopts that exact record instead of minting a
// second, unlinked one. Name-based UUID like proposal ids — an
// identifier derived from reviewed content, never a random identity.
export function proposalCaptureRecordId(proposalValue, decision) {
  const p = validateProposal(proposalValue);
  const review = reviewProposal(p, decision);
  if (review.status !== 'approved') {
    throw err(CODE,
      'deterministic capture recordId requires an approved review');
  }
  const seed = 'capture-review:' + canonicalDigest({
    proposalHash: canonicalDigest(p),
    action: decision.action,
    reason: Object.hasOwn(decision, 'reason') ? decision.reason : null,
    areaIds: review.input.areaIds,
    capture: review.input.capture,
  });
  return digestUUID(seed);
}

// --- Review-decision store ---------------------------------------------------
//
// Persisted decisions live in an append-only JSONL log owned by the
// project under <paths.state>/capture-proposal-decisions.jsonl — same
// store family as the bounded worklog logs: one record per line, latest
// record per proposalId wins, bounded read, malformed lines reported
// rather than trusted. Each record carries the canonical digest of the
// reviewed proposal so a rejection suppresses only that exact proposal:
// a materially different proposal reusing the deterministic id is never
// silenced by a stale decision.
function decisionsAbs(target) {
  const bound = resolveBound(target);
  // Operational root (723): the decisions log lives under paths.state, so
  // it resolves under operationalRootAbs with the same resolveInside
  // containment as the local root (716 primitive; no env = local).
  const ws = resolveWorkspaceState(bound);
  return resolveInside(ws.operationalRootAbs,
    `${ws.stateRel}/${DECISIONS_REL}`, 'capture decisions log');
}

function validateDecisionRecord(value) {
  assertRecordObject(value, DECISION_KEYS_STORED, DECISION_KEYS_STORED,
    CODE, 'proposal decision record');
  if (value.schemaVersion !== 1 || !isRecordUUID(value.proposalId)
      || typeof value.proposalHash !== 'string' || !HASH_RE.test(value.proposalHash)
      || !DECISION_ACTIONS.includes(value.action)
      || (value.reason !== null && !nonblank(value.reason))
      || typeof value.decidedAt !== 'string' || value.decidedAt === '') {
    throw err(CODE, 'proposal decision record has invalid fields');
  }
  return cloneRecordJSON(value);
}

// Bounded read of every stored decision; absent log means no decisions.
export function listProposalDecisions(target) {
  const out = { decisions: [], malformed: [] };
  const abs = decisionsAbs(target);
  const st = lstatOrNull(abs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', 'capture decisions log is not a real file');
  }
  const limited = readFileLimited(abs, DECISIONS_MAX_BYTES);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE', 'capture decisions log exceeds bound');
  }
  const text = decodeUtf8Strict(
    limited.content, 'DECISIONS_MALFORMED', 'capture decisions log');
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      out.decisions.push(validateDecisionRecord(JSON.parse(line)));
    } catch {
      out.malformed.push({ line: line.slice(0, 120) });
    }
  }
  return out;
}

// The log is read WHOLE on every listing, so it must never cross
// DECISIONS_MAX_BYTES: one oversized record would make every read — and
// proposeFromJournal with it — fail closed forever. Before an append that
// would cross the bound the log is compacted to the latest record per
// proposalId. Latest-wins is exactly the rule filterRejectedProposals
// applies, so rejection semantics (proposalId + proposalHash) survive
// compaction; only superseded history is dropped.
function compactDecisionsLog(abs, reserveBytes) {
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isFile()) return;
  const limited = readFileLimited(abs, DECISIONS_MAX_BYTES);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      'capture decisions log exceeds bound and cannot be compacted');
  }
  const latest = new Map();
  const text = decodeUtf8Strict(
    limited.content, 'DECISIONS_MALFORMED', 'capture decisions log');
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let record;
    try {
      record = validateDecisionRecord(JSON.parse(line));
    } catch { continue; } // unreadable lines are not suppression state
    latest.delete(record.proposalId); // re-insert to keep append order
    latest.set(record.proposalId, record);
  }
  const body = [...latest.values()]
    .map((record) => JSON.stringify(record) + '\n').join('');
  if (Buffer.byteLength(body, 'utf8') + reserveBytes > DECISIONS_MAX_BYTES) {
    throw err('DOCUMENT_TOO_LARGE',
      'capture decisions log is full: compaction cannot free room for '
      + 'another decision');
  }
  const tmp = `${abs}.compacting`;
  try {
    fs.writeFileSync(tmp, body, 'utf8');
    renameSyncWithRetry(tmp, abs);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw e;
  }
}

// Persisted review: the pure gate runs first (an invalid proposal or
// decision never writes), then the decision record is appended.
// Returns {review, decision} — review is the same outcome reviewProposal
// produces, decision is the stored record.
// assertProposalNotReviewed is the read-only half: callers that must run
// side effects BEFORE persisting (capture review creating the capture and
// rule draft first) precheck with it so a duplicate decision never leaves
// orphan effects behind.
export function assertProposalNotReviewed(target, proposalValue, decision) {
  const bound = resolveBound(target);
  const p = validateProposal(proposalValue);
  const review = reviewProposal(p, decision);
  const record = validateDecisionRecord({
    schemaVersion: 1, proposalId: p.proposalId,
    proposalHash: canonicalDigest(p), action: decision.action,
    reason: Object.hasOwn(decision, 'reason') ? decision.reason : null,
    decidedAt: new Date().toISOString(),
  });
  // A proposal is reviewed once per (hash, action, reason). Repeating the
  // exact decision used to append a duplicate record and, on approval, a
  // second capture (plus a durable rule draft followed by a superficial
  // error). Refuse before any write; a different action or a new proposal
  // revision remains legitimate review history.
  const prior = listProposalDecisions(bound).decisions;
  const latest = [...prior].reverse()
    .find((d) => d.proposalId === record.proposalId);
  if (latest && latest.proposalHash === record.proposalHash
      && latest.action === record.action
      && (latest.reason ?? null) === (record.reason ?? null)) {
    throw err('PROPOSAL_ALREADY_REVIEWED',
      `proposal ${record.proposalId} already has this decision recorded at `
      + `${latest.decidedAt}; nothing was written (use a different action `
      + 'or a new proposal revision)');
  }
  // Write-feasibility, same precheck contract as the capacity bound below
  // (723): callers run side effects BETWEEN this precheck and persist, so
  // both-sides divergence / a malformed global home must fail typed HERE,
  // before any effect — never strand a created capture whose decision
  // record then cannot be appended. persistProposalDecision delegates to
  // this precheck, so the guard covers the direct writer too.
  assertOperationalWritable(resolveWorkspaceState(bound),
    'capture proposal decisions log');
  // Deterministic write-feasibility (BC-CORE-007 review): the line bound
  // and log capacity are checked HERE, in the precheck, so a decision that
  // persist would reject can never strand already-created effects. Decided
  // timestamps are fixed-length ISO, so the serialized line is exact.
  const line = JSON.stringify(record) + '\n';
  const lineBytes = Buffer.byteLength(line, 'utf8');
  if (lineBytes > DECISION_LINE_MAX) {
    throw err(CODE, 'proposal decision record exceeds line bound');
  }
  const abs = decisionsAbs(bound);
  const st = lstatOrNull(abs);
  if (st && st.isFile() && Number(st.size) + lineBytes > DECISIONS_MAX_BYTES) {
    // Mirror compactDecisionsLog: only the compacted body plus this line
    // must fit; if even that overflows, fail before any effect.
    const latestById = new Map();
    for (const d of prior) {
      latestById.delete(d.proposalId);
      latestById.set(d.proposalId, d);
    }
    const body = [...latestById.values()]
      .map((d) => JSON.stringify(d) + '\n').join('');
    if (Buffer.byteLength(body, 'utf8') + lineBytes > DECISIONS_MAX_BYTES) {
      throw err('DOCUMENT_TOO_LARGE',
        'capture decisions log is full: compaction cannot free room for '
        + 'another decision');
    }
  }
  return { bound, proposal: p, review, record };
}

export function persistProposalDecision(target, proposalValue, decision) {
  const { bound, review, record } = assertProposalNotReviewed(
    target, proposalValue, decision);
  const line = JSON.stringify(record) + '\n';
  if (Buffer.byteLength(line, 'utf8') > DECISION_LINE_MAX) {
    throw err(CODE, 'proposal decision record exceeds line bound');
  }
  const abs = decisionsAbs(bound);
  mkdirpSync(path.dirname(abs));
  const lineBytes = Buffer.byteLength(line, 'utf8');
  const st = lstatOrNull(abs);
  if (st && st.isFile() && Number(st.size) + lineBytes > DECISIONS_MAX_BYTES) {
    compactDecisionsLog(abs, lineBytes);
  }
  fs.appendFileSync(abs, line, 'utf8');
  return { review, decision: record };
}

// Pure filter: drop proposals whose latest decision is a hash-matching
// 'reject'. Approve/edit decisions stay visible — they are review
// history, not suppression; only an explicit rejection silences
// re-emission. Takes the plain decisions array from
// listProposalDecisions so pure producers (init answers) apply the same
// rule wherever a caller can supply the store.
export function filterRejectedProposals(proposals, decisions) {
  const latest = new Map();
  for (const d of decisions) latest.set(d.proposalId, d);
  return proposals.filter((p) => {
    const d = latest.get(p.proposalId);
    return !(d && d.action === 'reject'
      && d.proposalHash === canonicalDigest(p));
  });
}

// --- Continuous learning cycle (task 610) -----------------------------------
//
// The capture gate decides WHAT a recorded signal means; this cycle decides
// whether a learning may become ACTIVE and records that declaration in the
// append-only `learnings` ledger (worklog.mjs). The ledger is
// latest-entry-per-id: review, promotion, rejection and expiration append a
// new state line for the same learningId, and a rollback appends a NEW
// lineage whose rollbackOf names the active learning it reverts. Nothing here
// authenticates an actor: an approval is a declared gate outcome, and the
// only thing it proves is that the configured level accepted it.
//
// The automation level belongs to the owner decision (task 609, recorded
// 2026-12-15): level (a) `proposals-only` — activation needs an explicit
// approve decision in the capture-proposal decisions log, bound to the
// proposal by hash. The level in force is read from the persisted
// `learning-gate` record (latest entry wins, see recordLearningGate); a
// caller-supplied level is a request, never the record, and absent any
// record the fail-closed `proposals-only` level applies. Levels (b)/(c)
// only ever relax the approve check when a persisted gate record says so;
// they never bypass recording the approval and its evidence.

export const LEARNING_GATE_LEVELS = LEARNING_APPROVAL_LEVELS;
export const DEFAULT_LEARNING_GATE = 'proposals-only';
export const LEARNING_ACTIONS = Object.freeze([
  'review', 'promote', 'reject', 'expire', 'rollback',
]);
// The rule lifecycle each learning state maps to (documented in
// resources/core/references/rules-format.md). Draft and In review both stay
// 'proposed'; Deprecated and Expired archive the rule, never reactivate it.
export const LEARNING_RULE_STATUS = Object.freeze({
  draft: 'proposed',
  'in-review': 'proposed',
  active: 'active',
  deprecated: 'archived',
  expired: 'archived',
});

const LEARNING_SEED_PREFIX = 'scopegrain:learning:v1:';
const LEARNING_DAY_MS = 24 * 60 * 60 * 1000;
const LEARNING_DEFAULT_TTL_DAYS = 30;
const LEARNING_MAX_TTL_DAYS = 365;
const LEARNING_MIN_COUNT = 2;
const LEARNING_MAX_PROPOSALS = 50;
const LEARNING_FROM_OPTION_KEYS = ['now', 'ttlDays', 'risk', 'ruleId'];
const LEARNING_PROPOSE_OPTION_KEYS = ['tail', 'minCount', 'now', 'ttlDays',
  'risk', 'gateLevel'];
const LEARNING_TRANSITION_OPTION_KEYS = ['gateLevel', 'persistedGateLevel',
  'decisions', 'now', 'actor'];
const LEARNING_GATE_RECORD_OPTION_KEYS = ['level', 'actor', 'reason'];
const PROPOSAL_HASH_PREFIX = 'proposal-hash:';
const LEARNING_TRANSITION_KEYS = ['action', 'reason', 'evidence'];

function learningUUID(seed) {
  return uuidFromSeed(LEARNING_SEED_PREFIX, seed);
}

const normLearningText = (s) => String(s ?? '').toLowerCase()
  .replace(/\s+/g, ' ').trim();

function learningNow(now) {
  if (now === undefined) return new Date().toISOString();
  if (now instanceof Date) {
    if (!Number.isFinite(now.getTime())) {
      throw err('INVALID_VALUE', 'now must be a valid Date');
    }
    return now.toISOString();
  }
  if (typeof now === 'string' && Number.isFinite(Date.parse(now))
      && new Date(Date.parse(now)).toISOString() === now) {
    return now;
  }
  throw err('INVALID_VALUE',
    'now must be a canonical ISO-8601 UTC timestamp or a Date');
}

function learningExpiry(nowIso, ttlDays) {
  const days = ttlDays ?? LEARNING_DEFAULT_TTL_DAYS;
  if (!Number.isSafeInteger(days) || days < 1 || days > LEARNING_MAX_TTL_DAYS) {
    throw err('INVALID_VALUE',
      `ttlDays must be an integer in 1..${LEARNING_MAX_TTL_DAYS}`);
  }
  return new Date(Date.parse(nowIso) + days * LEARNING_DAY_MS).toISOString();
}

// The level is always explicit in the returned object, and `decided` states
// whether a persisted gate record backs it. A caller-supplied `level` is
// only a request: it is vocabulary-checked and then set aside unless a
// persisted record (`persistedLevel`, read from the `learning-gate` log by
// the apply/propose surfaces) names the same enforcement. Without that
// record the fail-closed default applies — decided:false, never silently
// upgraded by the caller.
export function resolveLearningGate(level, persistedLevel) {
  if (level !== undefined && !LEARNING_GATE_LEVELS.includes(level)) {
    throw err('INVALID_LEARNING_GATE',
      `unknown learning automation level '${String(level)}': the owner `
      + `decision (task 609) records one of ${LEARNING_GATE_LEVELS.join(', ')}`);
  }
  if (persistedLevel !== undefined && persistedLevel !== null) {
    if (!LEARNING_GATE_LEVELS.includes(persistedLevel)) {
      throw err('INVALID_LEARNING_GATE',
        `unknown persisted learning automation level `
        + `'${String(persistedLevel)}': expected one of `
        + `${LEARNING_GATE_LEVELS.join(', ')}`);
    }
    return { level: persistedLevel, decided: true };
  }
  return { level: DEFAULT_LEARNING_GATE, decided: false };
}

// Persisted gate registry: latest valid `learning-gate` entry wins. A
// truncated or malformed log cannot prove any level, so surfaces that
// decide fail closed on it (the reported flags travel with the result).
export function readLearningGate(target) {
  const read = readWorklog(target, LEARNING_GATE_LOG, {
    tail: Infinity, archives: true,
  });
  const malformed = [...read.malformed];
  let latest = null;
  let records = 0;
  for (const entry of read.entries) {
    try {
      latest = validateLearningGateEntry(entry);
      records += 1;
    } catch (e) {
      malformed.push({ code: e.code ?? 'INTERNAL', message: String(e.message ?? e) });
    }
  }
  return {
    path: `${target.config.paths.memory}/${LEARNING_GATE_LOG}.jsonl`,
    level: latest?.level ?? null,
    decided: latest !== null,
    record: latest,
    records,
    malformed,
    truncated: read.truncated,
  };
}

// Record the automation level in force. This is an explicit declaration,
// separate from any promotion: recording a level never promotes a learning,
// and promoting never records a level. The recorded owner decision (task
// 609) is `proposals-only`; absent any record the same level applies by
// default, fail-closed.
export function recordLearningGate(target, options = {}) {
  assertRecordObject(options, LEARNING_GATE_RECORD_OPTION_KEYS, ['level'],
    CODE, 'learning gate record options');
  if (!LEARNING_GATE_LEVELS.includes(options.level)) {
    throw err('INVALID_LEARNING_GATE',
      `unknown learning automation level '${String(options.level)}': `
      + `expected one of ${LEARNING_GATE_LEVELS.join(', ')}`);
  }
  return appendWorklog(target, LEARNING_GATE_LOG, {
    schemaVersion: 1,
    level: options.level,
    actor: Object.hasOwn(options, 'actor') ? options.actor : null,
    reason: Object.hasOwn(options, 'reason') ? options.reason : null,
  });
}

function learningRisk(risk) {
  if (!['low', 'normal', 'high'].includes(risk)) {
    throw err('INVALID_VALUE', 'risk must be low, normal or high');
  }
  return risk;
}

function learningEvidence(base, extra) {
  const out = [];
  for (const ref of [...base, ...extra]) {
    if (!out.includes(ref)) out.push(ref);
  }
  if (out.length > 16) {
    throw err('INVALID_VALUE',
      'learning evidence would exceed 16 entries; drop stale refs first');
  }
  return out;
}

// Draft learning from an existing capture proposal (journal or memory-rules):
// the gate proposal is the source of truth for statement, provenance and
// evidence, and its proposalId keys the approval decision. The canonical
// proposal digest is recorded as `proposal-hash:<digest>` evidence so the
// promotion gate can bind the latest approve decision to this exact
// proposal revision. No promotion.
export function learningFromProposal(proposalValue, options = {}) {
  const p = validateProposal(proposalValue);
  assertRecordObject(options, LEARNING_FROM_OPTION_KEYS, [], CODE,
    'learning proposal options');
  const nowIso = learningNow(options.now);
  const producer = p.provenance.producer === 'journal' ? 'journal'
    : p.provenance.producer === 'memory-rules' ? 'lessons' : 'manual';
  const ruleId = Object.hasOwn(options, 'ruleId')
    ? options.ruleId
    : (p.category === 'rule' ? p.suggestedSubjectId : null);
  return validateLearningEntry({
    schemaVersion: 1,
    learningId: learningUUID(`proposal:${p.proposalId}`),
    proposalId: p.proposalId,
    statement: p.statement.text,
    status: 'draft',
    source: {
      producer,
      ref: p.provenance.recordId ?? p.provenance.operationId ?? null,
    },
    ruleId,
    risk: learningRisk(options.risk ?? 'normal'),
    evidence: learningEvidence(p.evidence,
      [`proposal:${p.proposalId}`, `${PROPOSAL_HASH_PREFIX}${canonicalDigest(p)}`]),
    approval: null,
    reason: null,
    expiresAt: learningExpiry(nowIso, options.ttlDays),
    supersedes: null,
    rollbackOf: null,
  }, { label: 'learning from proposal' });
}

// Draft learning from an imported ECC vault record: only the declarative
// 'learning' kind, addressed by its ECC id and content digest. The ECC scope
// stays foreign metadata (it is not in the learning shape) and nothing is
// promoted: the record enters the same review cycle as local learnings.
export function learningFromEccEntry(entry, options = {}) {
  const e = validateEccMemoryEntry(entry, { label: 'ECC memory entry' });
  if (e.eccKind !== 'learning') {
    throw err('INVALID_KIND',
      'only ECC learning records become learning proposals');
  }
  assertRecordObject(options, LEARNING_FROM_OPTION_KEYS, [], CODE,
    'learning proposal options');
  const nowIso = learningNow(options.now);
  return validateLearningEntry({
    schemaVersion: 1,
    learningId: learningUUID(`ecc-memory:${e.eccId}:${e.contentSha256}`),
    proposalId: null,
    statement: e.text,
    status: 'draft',
    source: { producer: 'ecc-memory', ref: e.eccId },
    ruleId: Object.hasOwn(options, 'ruleId') ? options.ruleId : null,
    risk: learningRisk(options.risk ?? 'normal'),
    evidence: [`ecc-memory:${e.eccId}`, `content:${e.contentSha256}`],
    approval: null,
    reason: null,
    expiresAt: learningExpiry(nowIso, options.ttlDays),
    supersedes: null,
    rollbackOf: null,
  }, { label: 'learning from ECC entry' });
}

// Effective state of the ledger: newest line per learningId, with the
// rollback lineage applied as a derived deprecation (history is never
// rewritten). Superseded ids keep their own state but name the replacement.
export function deriveEffectiveLearnings(records) {
  if (!Array.isArray(records)) {
    throw err('INVALID_VALUE', 'learning records must be an array');
  }
  const clean = records.map(
    (record) => validateLearningEntry(record, { label: 'learning record' }));
  const latest = new Map();
  for (const record of clean) latest.set(record.learningId, record);
  const revertedBy = new Map();
  const supersededBy = new Map();
  for (const record of clean) {
    if (record.rollbackOf !== null) revertedBy.set(record.rollbackOf, record.learningId);
    if (record.supersedes !== null) supersededBy.set(record.supersedes, record.learningId);
  }
  return [...latest.values()].map((record) => {
    const rolledBackBy = revertedBy.get(record.learningId) ?? null;
    return {
      ...record,
      effectiveStatus: rolledBackBy !== null ? 'deprecated' : record.status,
      rolledBackBy,
      supersededBy: supersededBy.get(record.learningId) ?? null,
    };
  });
}

// Bounded whole-ledger read. Malformed lines are reported, never trusted;
// `truncated` means dedupe/state cannot be proven and callers that decide
// must fail closed.
export function listLearnings(target, options = {}) {
  assertRecordObject(options, [], [], CODE, 'learning list options');
  const read = readWorklog(target, LEARNING_LOG, {
    tail: Infinity, archives: true,
  });
  const records = [];
  const malformed = [...read.malformed];
  for (const entry of read.entries) {
    try {
      records.push(validateLearningEntry(entry));
    } catch (e) {
      malformed.push({ code: e.code ?? 'INTERNAL', message: String(e.message ?? e) });
    }
  }
  return {
    path: `${target.config.paths.memory}/${LEARNING_LOG}.jsonl`,
    records,
    effective: deriveEffectiveLearnings(records),
    malformed,
    truncated: read.truncated,
  };
}

// Deterministic draft proposals from recorded worklog signals (lessons and
// imported ECC learnings). Pure: it never writes, never promotes and never
// invents an approval. A statement already recorded in the ledger is
// suppressed; an EXPIRED one is not, so recurrence reopens a fresh cycle.
export function proposeLearnings(target, options = {}) {
  assertRecordObject(options, LEARNING_PROPOSE_OPTION_KEYS, [], CODE,
    'learning proposal options');
  const nowIso = learningNow(options.now);
  const minCount = options.minCount ?? LEARNING_MIN_COUNT;
  if (!Number.isSafeInteger(minCount) || minCount < 1) {
    throw err('INVALID_VALUE', 'minCount must be a positive safe integer');
  }
  const risk = learningRisk(options.risk ?? 'normal');
  const ttlDays = options.ttlDays;
  const tail = options.tail ?? 1000;
  if (!Number.isSafeInteger(tail) || tail < 0 || tail > 1000) {
    throw err('INVALID_VALUE', 'tail must be 0..1000');
  }
  const lessons = readWorklog(target, 'lessons', { tail, archives: true });
  const ledger = listLearnings(target);
  if (ledger.truncated || ledger.malformed.length > 0) {
    throw err('INVALID_STATE',
      'learning ledger cannot prove dedupe (truncated or malformed); '
      + 'repair it before proposing');
  }
  // The reported gate is the persisted one; a caller-requested level is
  // vocabulary-checked by resolveLearningGate but never trusted as the
  // record. An unreadable gate log fails closed like the ledger.
  const persistedGate = readLearningGate(target);
  if (persistedGate.truncated || persistedGate.malformed.length > 0) {
    throw err('INVALID_STATE',
      'learning gate record cannot prove the level in force (truncated '
      + 'or malformed); repair it before proposing');
  }
  const gate = resolveLearningGate(options.gateLevel, persistedGate.level ?? undefined);
  const known = new Map(
    ledger.effective.map((record) => [record.learningId, record]));
  const proposals = [];
  const suppressed = [];
  const push = (candidate) => {
    const prior = known.get(candidate.learningId);
    if (prior !== undefined && prior.effectiveStatus !== 'expired') {
      suppressed.push({
        statement: candidate.statement.slice(0, 120),
        reason: `already recorded as ${prior.effectiveStatus}`,
      });
      return;
    }
    if (proposals.length >= LEARNING_MAX_PROPOSALS) {
      suppressed.push({
        statement: candidate.statement.slice(0, 120),
        reason: `proposal cap ${LEARNING_MAX_PROPOSALS} reached`,
      });
      return;
    }
    proposals.push(candidate);
  };
  const groups = new Map();
  let skipped = 0;
  for (const entry of lessons.entries) {
    if (entry === null || typeof entry !== 'object'
        || typeof entry.text !== 'string' || entry.text.trim() === '') {
      skipped += 1;
      continue;
    }
    const key = normLearningText(entry.text);
    if (!groups.has(key)) {
      groups.set(key, {
        text: entry.text,
        topic: typeof entry.topic === 'string' ? entry.topic : null,
        count: 0,
      });
    }
    groups.get(key).count += 1;
  }
  for (const [key, group] of [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))) {
    if (group.count < minCount) {
      suppressed.push({
        statement: group.text.slice(0, 120),
        reason: `below minCount ${minCount}`,
      });
      continue;
    }
    push(validateLearningEntry({
      schemaVersion: 1,
      learningId: learningUUID(`lessons:${key}`),
      proposalId: null,
      statement: group.text,
      status: 'draft',
      source: { producer: 'lessons', ref: group.topic },
      ruleId: null,
      risk,
      evidence: ['worklog:lessons', `lessons-count:${group.count}`,
        ...(group.topic !== null ? [`lesson-topic:${group.topic}`] : [])],
      approval: null,
      reason: null,
      expiresAt: learningExpiry(nowIso, ttlDays),
      supersedes: null,
      rollbackOf: null,
    }, { label: 'learning proposal' }));
  }
  // Imported ECC learnings are declared data: the bridge validates the stored
  // shape and maps only the 'learning' kind. Malformed lines are counted and
  // skipped, never guessed at.
  const ecc = readWorklog(target, 'ecc-memory', {
    tail: Infinity, archives: true,
  });
  let eccMalformed = ecc.malformed.length;
  for (const entry of ecc.entries) {
    let valid;
    try {
      valid = validateEccMemoryEntry(entry);
    } catch {
      eccMalformed += 1;
      continue;
    }
    if (valid.eccKind !== 'learning') continue;
    push(learningFromEccEntry(valid, { now: nowIso, ttlDays, risk }));
  }
  return {
    schemaVersion: 1,
    mode: 'suggestions',
    gate: { level: gate.level, decided: gate.decided },
    source: {
      lessons: {
        entries: lessons.entries.length, skipped,
        malformed: lessons.malformed.length, truncated: lessons.truncated,
      },
      eccMemory: {
        entries: ecc.entries.length, malformed: eccMalformed,
        truncated: ecc.truncated,
      },
      learnings: {
        records: ledger.records.length,
        effective: ledger.effective.length,
      },
    },
    proposals,
    suppressed,
  };
}

// The proposal hash bound to this learning at creation: exactly one
// well-formed `proposal-hash:<64-hex>` evidence ref, or null when the
// learning carries none (or an ambiguous/malformed set). Null fails closed:
// without the bound digest no approve decision can be matched to this exact
// proposal revision.
function proposalHashOf(learning) {
  const hits = learning.evidence.filter(
    (ref) => typeof ref === 'string' && ref.startsWith(PROPOSAL_HASH_PREFIX));
  if (hits.length !== 1) return null;
  const digest = hits[0].slice(PROPOSAL_HASH_PREFIX.length);
  return HASH_RE.test(digest) ? digest : null;
}

function promotionGate(learning, gate, decisions) {
  // Levels (b)/(c) authorize only when a persisted gate record backs them
  // (gate.decided); a caller-requested level resolves to proposals-only
  // before reaching here, so this branch is unreachable on caller assertion.
  if (gate.decided && gate.level === 'auto-activate') {
    return { allowed: true, reason: null };
  }
  if (gate.decided && gate.level === 'low-risk-audit'
      && learning.risk === 'low') {
    return { allowed: true, reason: null };
  }
  const required = 'an explicit approve decision for this proposal is '
    + 'required before a rule may become active';
  if (learning.proposalId === null) {
    return {
      allowed: false,
      reason: `proposals-only: ${required}; this learning names no `
        + 'proposal to approve (owner decision 609 selects proposals-only)',
    };
  }
  // Latest decision per proposalId wins — the same reduction the decisions
  // log compaction and filterRejectedProposals apply. Every supplied record
  // is shape-validated first: a malformed record cannot be skipped over to
  // reach an older approve.
  const validated = decisions.map(
    (record) => validateDecisionRecord(record));
  let latest = null;
  for (const record of validated) {
    if (record.proposalId === learning.proposalId) latest = record;
  }
  if (latest === null) {
    return {
      allowed: false,
      reason: `proposals-only: ${required} (no decision recorded for `
        + 'this proposal)',
    };
  }
  if (latest.action !== 'approve') {
    return {
      allowed: false,
      reason: `proposals-only: ${required}; the latest decision for this `
        + `proposal is '${latest.action}', not 'approve' (latest wins)`,
    };
  }
  const storedHash = proposalHashOf(learning);
  if (storedHash === null) {
    return {
      allowed: false,
      reason: 'proposals-only: this learning carries no single '
        + 'proposal-hash evidence ref; the approve decision cannot be '
        + `bound to its proposal revision (${required})`,
    };
  }
  if (latest.proposalHash !== storedHash) {
    return {
      allowed: false,
      reason: 'proposals-only: the latest approve decision hash does not '
        + 'match the proposal-hash recorded in this learning; it approved '
        + `a different proposal revision (${required})`,
    };
  }
  return { allowed: true, reason: null };
}

// Pure transition plan for one learning. `allowed:false` means nothing may be
// appended: apply refuses instead of writing a state the gate did not accept.
// `ruleStatus` is the rule lifecycle the resulting state maps to; this module
// never writes a rule file (rule approve remains the separate write surface).
export function planLearningTransition(learning, transition, options = {}) {
  const current = validateLearningEntry(learning);
  // The ledger record carries its append timestamp; the next state line gets
  // a fresh one from appendWorklog, so it is never copied forward.
  const { at: _recordedAt, ...base } = current;
  assertRecordObject(transition, LEARNING_TRANSITION_KEYS, ['action'], CODE,
    'learning transition');
  assertRecordObject(options, LEARNING_TRANSITION_OPTION_KEYS, [], CODE,
    'learning transition options');
  const action = transition.action;
  if (!LEARNING_ACTIONS.includes(action)) {
    throw err('INVALID_VALUE',
      `learning action must be one of ${LEARNING_ACTIONS.join(', ')}`);
  }
  // `gateLevel` is the caller's request; `persistedGateLevel` is registry
  // evidence (read from disk by applyLearningTransition). Only the latter
  // can back a level beyond proposals-only.
  const gate = resolveLearningGate(options.gateLevel,
    options.persistedGateLevel);
  const nowIso = learningNow(options.now);
  const nowMs = Date.parse(nowIso);
  const decisions = options.decisions ?? [];
  if (!Array.isArray(decisions)) {
    throw err('INVALID_VALUE', 'decisions must be an array of decision records');
  }
  let reason = null;
  if (transition.reason !== undefined && transition.reason !== null) {
    if (typeof transition.reason !== 'string'
        || transition.reason.trim() === ''
        || transition.reason.length > 2000) {
      throw err('INVALID_VALUE',
        'transition reason must be a non-empty string of at most 2000 chars');
    }
    reason = transition.reason;
  }
  const extraEvidence = transition.evidence === undefined ? []
    : eccDeclarativeValues(transition.evidence, 'transition evidence');
  const evidence = learningEvidence(current.evidence, extraEvidence);

  const refuse = (why) => ({
    schemaVersion: 1, action,
    from: current.status, to: current.status,
    allowed: false, reason: why,
    gate: { level: gate.level, decided: gate.decided },
    approval: null,
    ruleStatus: LEARNING_RULE_STATUS[current.status],
    fields: null,
  });

  const expired = current.expiresAt !== null
    && nowMs >= Date.parse(current.expiresAt);
  if (expired && !['reject', 'expire', 'rollback'].includes(action)) {
    return refuse(`learning expired at ${current.expiresAt}; run the expire `
      + 'action and let recurrence re-propose it');
  }

  let to;
  let approval = null;
  let fields;
  if (action === 'review') {
    if (current.status !== 'draft') {
      return refuse(`review requires status draft, found '${current.status}'`);
    }
    to = 'in-review';
    fields = { ...base, status: to, reason, evidence };
  } else if (action === 'promote') {
    if (!['draft', 'in-review'].includes(current.status)) {
      return refuse(`promote requires draft or in-review, found `
        + `'${current.status}'`);
    }
    const verdict = promotionGate(current, gate, decisions);
    if (!verdict.allowed) return refuse(verdict.reason);
    to = 'active';
    approval = { level: gate.level, actor: options.actor ?? null };
    fields = {
      ...base, status: to, approval, reason,
      evidence: learningEvidence(evidence, [`gate:${gate.level}`]),
    };
  } else if (action === 'reject') {
    if (!['draft', 'in-review'].includes(current.status)) {
      return refuse(`reject requires draft or in-review, found `
        + `'${current.status}'`
        + (current.status === 'active' ? ' (use rollback)' : ''));
    }
    if (reason === null) return refuse('reject requires a reason');
    to = 'deprecated';
    fields = { ...base, status: to, approval: null, reason, evidence };
  } else if (action === 'expire') {
    if (!['draft', 'in-review'].includes(current.status)) {
      return refuse(`expire requires draft or in-review, found `
        + `'${current.status}'`);
    }
    if (!expired) {
      return refuse(current.expiresAt === null
        ? 'learning has no expiresAt'
        : `learning does not expire before ${current.expiresAt}`);
    }
    to = 'expired';
    fields = { ...base, status: to, approval: null, reason, evidence };
  } else { // rollback
    if (current.status !== 'active') {
      return refuse(`rollback requires an active learning, found `
        + `'${current.status}'`);
    }
    if (reason === null) return refuse('rollback requires a reason');
    if (extraEvidence.length === 0) {
      return refuse('rollback requires evidence of the reverted promotion');
    }
    to = 'deprecated';
    const lineage = learningUUID(
      `rollback:${current.learningId}:${reason}`);
    fields = {
      ...base,
      learningId: lineage,
      status: to,
      approval: null,
      reason,
      evidence: learningEvidence(evidence, [`rollback-of:${current.learningId}`]),
      expiresAt: null,
      supersedes: current.learningId,
      rollbackOf: current.learningId,
    };
  }
  const validated = validateLearningEntry(fields,
    { allowAt: false, label: 'planned learning' });
  return {
    schemaVersion: 1, action,
    from: current.status, to,
    allowed: true, reason: null,
    gate: { level: gate.level, decided: gate.decided },
    approval,
    ruleStatus: LEARNING_RULE_STATUS[to],
    fields: validated,
  };
}

// Apply one plan against the ledger, never against the caller's snapshot:
// the effective record for the snapshot's learningId is re-read whole
// (truncated or malformed logs fail closed) and planning runs on it, so a
// stale or tampered snapshot cannot resurrect a rejected/expired learning
// or smuggle altered fields into the next state line. The snapshot supplies
// only the learningId. On promote, the persisted gate record is read from
// disk (a caller-requested level never substitutes for it) and the
// decisions log is loaded whole — malformed lines fail closed instead of
// being ignored. `target` is a resolved context (the ledger lives under
// paths.memory); the decisions log resolves through the bound workspace
// exactly like the capture gate.
/**
 * @param {any} target
 * @param {any} learning
 * @param {any} transition
 * @param {Record<string, any>} [options]
 */
export function applyLearningTransition(target, learning, transition,
    options = {}) {
  const snapshot = validateLearningEntry(learning);
  const ledger = listLearnings(target);
  if (ledger.truncated || ledger.malformed.length > 0) {
    throw err('INVALID_STATE',
      'learning ledger cannot prove state (truncated or malformed); '
      + 'repair it before transitioning');
  }
  const effectiveRow = ledger.effective.find(
    (record) => record.learningId === snapshot.learningId);
  if (effectiveRow === undefined) {
    throw err('LEARNING_NOT_FOUND',
      `learning ${snapshot.learningId} is not recorded in the ledger; `
      + 'refusing to transition a caller-supplied snapshot');
  }
  if (transition?.action === 'rollback' && effectiveRow.rolledBackBy) {
    throw err('INVALID_STATE',
      `learning ${snapshot.learningId} already rolled back by `
      + `${effectiveRow.rolledBackBy}; refusing a second rollback`);
  }
  const { effectiveStatus: _status, rolledBackBy: _by,
    supersededBy: _s, ...core } = effectiveRow;
  const effective = validateLearningEntry(core);
  const opts = { ...options };
  if (transition?.action === 'promote') {
    const persistedGate = readLearningGate(target);
    if (persistedGate.truncated || persistedGate.malformed.length > 0) {
      throw err('INVALID_STATE',
        'learning gate record cannot prove the level in force (truncated '
        + 'or malformed); repair it before promoting');
    }
    opts.persistedGateLevel = persistedGate.level ?? undefined;
    // opts.decisions/persistedGateLevel inyectados por el caller son evidencia
    // de caller confiable local (no hay superficie CLI/MCP que los exponga);
    // sin inyección, ambos se cargan de disco y mandan ellos.
    if (!Object.hasOwn(opts, 'decisions')) {
      const loaded = listProposalDecisions(resolveBound(target));
      if (loaded.malformed.length > 0) {
        throw err('INVALID_STATE',
          'capture-proposal decisions log contains malformed lines; '
          + 'the approval cannot be proven — repair it before promoting');
      }
      opts.decisions = loaded.decisions;
    }
  }
  const plan = planLearningTransition(effective, transition, opts);
  if (!plan.allowed) {
    throw err('LEARNING_TRANSITION_REFUSED', plan.reason);
  }
  const record = appendWorklog(target, LEARNING_LOG, plan.fields);
  return { plan, record };
}
