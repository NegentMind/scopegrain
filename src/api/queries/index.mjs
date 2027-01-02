// SPDX-License-Identifier: Apache-2.0
// Read-only query facade for the local JSON API. Wraps the core getters and
// store locations with hard response bounds: capped directory listings,
// per-item error surfacing and string-field truncation. No writes, no
// dynamic filesystem access outside the configured Scopegrain stores.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err, toErrorPayload } from '../../core/errors.mjs';
import {
  decodeUtf8Strict, lstatOrNull, readDirBounded, readFileLimited,
  readJsonFile, removeIfExists, writeFileExclusive,
  renameSyncWithRetry } from '../../core/fsx.mjs';
import { loadJournalPolicy, loadLimits } from '../../core/policy.mjs';
import {
  isUUID, listGoals, readWorklog, taskMetrics,
} from '../../core/worklog.mjs';
import {
  configRel, resolveInside, resolveOperationalForContext,
} from '../../core/paths.mjs';
import { getTask, listTasks } from '../../core/tasks.mjs';
import {
  archiveLayout, createArchivedTaskResolver, getArchivedTaskInfo,
} from '../../core/archive.mjs';
import { suggestTaskLinks } from '../../core/link-suggest.mjs';
import {
  readStructureIndex, structureGraphDeclaration, structureIndexRel,
} from '../../discovery/structure.mjs';
import { srcStamp } from '../stamp.mjs';
import { createScanCache, fingerprintPaths } from '../scan-cache.mjs';
import { getChecklist } from '../../core/checklists.mjs';
import { getConstitution } from '../../core/constitution.mjs';
import { getActiveTask } from '../../core/active.mjs';
import {
  derivePlanStatus, getPlan, goalRollup, isFinishedPlanMember, listPlans,
  nextPlanTasks, planRunState, planStatus, planWaves,
} from '../../core/plans.mjs';
import {
  artifactDirRel, getArtifact, isCanonicalTime, listArtifacts,
} from '../../core/artifacts.mjs';
import {
  getJournalEvent, getJournalOperation, getJournalOperations,
  listJournalPending, readJournalSnapshot,
} from '../../core/journal.mjs';
import { bindWorkspace, getWorkspace } from '../../core/workspaces.mjs';
import { createCaptureStore } from '../../core/captures.mjs';
import { createNoteStore } from '../../core/notes.mjs';
import { classifyWork } from '../../core/methodology-data.mjs';
import { getSession, sessionsDirAbs } from '../../core/sessions.mjs';
import { getApproval } from '../../core/approvals.mjs';
import { summarizeApprovalTelemetry } from '../../core/approval-telemetry.mjs';
import {
  getResource, INSTALL_ROOT, loadWorkspaceCatalog,
} from '../../core/catalog.mjs';
import {
  listVerifyCommands, MAX_COMMANDS, validateCommandRecord, verifyStoreRel,
} from '../../core/verify-commands.mjs';
import { SECRET_CONTENT_RES } from '../../core/secret-patterns.mjs';
import {
  GH_LIMIT_DEFAULT, GH_LIMIT_MAX, repoStatus,
} from '../../core/repo-status.mjs';
import { loadPolicy } from '../../core/policy.mjs';
import {
  applyConfigEdit, configEditCatalog, prepareConfigEdit,
} from '../../core/config-edit.mjs';
import {
  DATA_EDIT_EXCLUDED, DATA_EDIT_FIELDS,
  applyDataEdit, dataEditCatalog, prepareDataEdit,
} from '../../core/data-edit.mjs';
import {
  applyGlobalConfigEdit, globalConfigEditCatalog,
  prepareGlobalConfigEdit,
} from '../../core/global-config-edit.mjs';
import { vantaDBStatus } from '../../integrations/vantadb-runtime.mjs';
import {
  outcomeMetrics, retentionSignals, verifyRunMetrics,
} from '../../core/metrics.mjs';
import { surfaceUsageReport } from '../../core/surface-usage.mjs';
import { aggregateSessionUsage } from '../../telemetry/sessions.mjs';

export const ARTIFACT_KINDS = Object.freeze(
  ['spec', 'design', 'migration', 'report', 'research', 'decision', 'lesson',
    'handoff', 'review']);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Hard response bounds. LIST_LIMIT is the maximum items any endpoint
// returns per request; the directory scan ceiling (for the listings that
// still cap their scan: planDocs, journal operation dirs, reports) is one
// page higher so a truncated flag can be reported honestly.
export const LIMITS = Object.freeze({
  defaultListLimit: 200,
  maxListLimit: 500,
  dirScanCap: 501,
  maxBodyChars: 16384,
  maxSummaryChars: 4096,
  maxFieldChars: 2048,
  // 527: declared byte cap for journal snapshot content. Past it the
  // endpoint serves a prefix with truncated:true and the real totals —
  // never a silent cut.
  maxSnapshotBytes: 262144,
});

const TRUNCATED_MARKER = '\n[truncated by api]';

const MEMORY_LOGS = new Set(['lessons', 'outcomes', 'progress', 'goals',
  'activity']);
// `report save` stamps are canonical ISO instants with ':'/'.' → '-'
// (src/cli/report.mjs), e.g. 2026-01-01T00-00-00-000Z-status.json.
// Only that exact fixed-width shape — and only stamps that round-trip
// to a real canonical instant — is a snapshot (504): name order is
// then chronological by construction, and any other *-status.json
// name is malformed, never ordered.
const REPORT_NAME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-status\.json$/;

function isReportName(name) {
  const m = REPORT_NAME_RE.exec(name);
  if (!m) return false;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`;
  return isCanonicalTime(iso);
}

function boundedInt(raw, fallback, { min, max, label }) {
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw err('INVALID_QUERY', `${label} must be a non-negative integer`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw err('INVALID_QUERY', `${label} must be an integer ${min}..${max}`);
  }
  return value;
}

export function parseListOptions(url) {
  const orderRaw = url.searchParams.get('order');
  if (orderRaw !== null && orderRaw !== 'asc' && orderRaw !== 'desc') {
    throw err('INVALID_QUERY', `order must be 'asc' or 'desc'`);
  }
  return {
    limit: boundedInt(url.searchParams.get('limit'), LIMITS.defaultListLimit,
      { min: 1, max: LIMITS.maxListLimit, label: 'limit' }),
    offset: boundedInt(url.searchParams.get('offset'), 0,
      { min: 0, max: Number.MAX_SAFE_INTEGER - 1, label: 'offset' }),
    // 'desc' = most recent first (BC-VI-012 default for date-ordered lists).
    order: orderRaw ?? 'desc',
    // Cursor for sequence-ordered feeds (journal pending, BC-VI-027).
    afterSequence: boundedInt(url.searchParams.get('afterSequence'), 0,
      { min: 0, max: Number.MAX_SAFE_INTEGER - 1, label: 'afterSequence' }),
  };
}

export function requireUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw err('INVALID_ID', `${label} must be a UUID, got: ${String(value)}`);
  }
  return value.toLowerCase();
}

function truncateString(value, max) {
  if (typeof value !== 'string' || value.length <= max) {
    return { value, truncated: false };
  }
  return {
    value: `${value.slice(0, max)}${TRUNCATED_MARKER}`,
    truncated: true,
  };
}

// 705: capture summaries are clean at the origin — the capped prefix
// carries no embedded marker (of any format) and `summaryTruncated` is
// the sole truncation signal, so consumers render a single marker from
// the flag instead of stripping a literal (contract pinned by
// tests/api-captures.test.mjs). Other fields keep truncateString above.
function truncateSummary(value, max) {
  if (typeof value !== 'string' || value.length <= max) {
    return { value, truncated: false };
  }
  return { value: value.slice(0, max), truncated: true };
}

// 714: malformed entries are rendered by the viewer from error.message
// (malformedDetail's truncated suffix, 366), and core messages can embed
// hand-edited record data verbatim — verify argv/exe/cwd/unknown keys are
// the cited case. Run every malformed message this facade emits through
// the shared 446 secret-pattern catalog (core/secret-patterns.mjs, the
// ingest catalog — not the wider FP2 provenance profile) at this
// API->viewer boundary, replacing each match with a neutral marker.
// Shape is unchanged: only the message content is sanitized, and a
// message with no secret shape is returned byte-identical. The catalog
// regexes are non-global detectors, so global clones drive the replace.
// 715: the same boundary treatment extends to the two surfaces 714 left
// verbatim — the raw {line} tail of worklog-shaped malformed entries
// (memory/goals/graph maps below; the core emitters in worklog.mjs stay
// raw for their CLI consumers, the facade is the boundary) and every
// non-malformed error channel this facade builds (readinessError /
// wavesError / runStateError, per-item errors, activeTask, vantadb),
// plus the thrown-error envelope in server.mjs that feeds ErrorBox.
const SECRET_REDACTED_MARKER = '[redacted]';
const SECRET_CONTENT_RES_GLOBAL = Object.freeze(
  SECRET_CONTENT_RES.map((re) => new RegExp(
    re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)));

function redactSecretShapes(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const re of SECRET_CONTENT_RES_GLOBAL) {
    out = out.replace(re, SECRET_REDACTED_MARKER);
  }
  return out;
}

// Exported for server.mjs: the thrown-error envelope (ErrorBox channel)
// is built there, so it sanitizes through this same helper (715).
export function sanitizedErrorPayload(e) {
  const payload = toErrorPayload(e);
  /** @type {Record<string, any>} */
  const next = { ...payload, message: redactSecretShapes(payload.message) };
  if (typeof payload.detail === 'string') {
    next.detail = redactSecretShapes(payload.detail);
  }
  return next;
}

// Passthrough malformed entries (core listers in plans/graph) keep their
// shape; only an object error.message (or string error) is sanitized.
// 715: a string `line` tail on the same entry is raw log content rendered
// by malformedDetail, so it goes through the same redaction.
function redactMalformedEntry(entry) {
  if (entry === null || typeof entry !== 'object') return entry;
  let next = entry;
  if (typeof entry.line === 'string') {
    next = { ...next, line: redactSecretShapes(entry.line) };
  }
  if (typeof entry.error === 'string') {
    return { ...next, error: redactSecretShapes(entry.error) };
  }
  if (entry.error !== null && typeof entry.error === 'object'
      && typeof entry.error.message === 'string') {
    const error = {
      ...entry.error,
      message: redactSecretShapes(entry.error.message),
    };
    if (typeof entry.error.detail === 'string') {
      error.detail = redactSecretShapes(entry.error.detail);
    }
    return { ...next, error };
  }
  return next;
}

function redactMalformedEntries(entries) {
  return entries.map(redactMalformedEntry);
}

// Lists `<dirAbs>` JSON documents boundedly, reading each through `read`.
// Mirrors listTasks/listArtifacts semantics: malformed entries surface,
// non-UUID stems are malformed, symlinks/non-files are skipped.
// Sort collected summaries by a date key (BC-VI-012): ISO strings compare
// lexicographically; missing keys ('') sort LAST in both directions (an
// undated entry is neither newest nor oldest). Ties break by id ascending
// so paging is stable across requests.
function sortByDateKey(items, sortKey, order, idOf) {
  const dir = order === 'asc' ? 1 : -1;
  items.sort((a, b) => {
    const ka = sortKey(a) ?? '';
    const kb = sortKey(b) ?? '';
    if (ka === '' && kb !== '') return 1;
    if (kb === '' && ka !== '') return -1;
    if (ka !== kb) return (ka < kb ? -1 : 1) * dir;
    const ia = idOf(a) ?? '';
    const ib = idOf(b) ?? '';
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

function listStoreDir(dirAbs, read, limit, offset, idPattern = UUID_RE,
  options = {}) {
  const out = {
    items: [], malformed: [], total: 0, truncated: false, scanTruncated: false,
  };
  const st = lstatOrNull(dirAbs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', `store path is not a real directory`);
  }
  // Enumerate record files only, over the whole store — never a mixed
  // entry window. The previous readDirBounded(dir, dirScanCap) counted
  // every entry (json records AND .md companions) toward the cap, so in a
  // mixed store records beyond the first 501 entries were unreachable by
  // offset while `truncated` still read false (543). Semantics now match
  // listTasks/listPlans: enumerate, filter to .json records, read and
  // sort once, then paginate over the full list. The hard response bound
  // remains the page limit (LIMITS.maxListLimit); the scan is not capped,
  // so `scanTruncated` stays false and `truncated` is exactly "a next
  // page is reachable via limit/offset". `total` mirrors plans: valid
  // records available to paginate (malformed entries stay separate).
  const names = fs.readdirSync(dirAbs, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) return out;
  const all = [];
  for (const name of names) {
    const stem = name.slice(0, -'.json'.length);
    if (!idPattern.test(stem)) {
      out.malformed.push({
        file: name,
        error: { code: 'MALFORMED_NAME', message: 'filename is not a valid id' },
      });
      continue;
    }
    try {
      all.push(read(stem));
    } catch (e) {
      out.malformed.push({
        file: name,
        error: sanitizedErrorPayload(e),
      });
    }
  }
  // Date order is applied to the whole store before paging so
  // page 1 holds the most recent entries (BC-VI-012); without a sortKey
  // the filename order above is kept for legacy consumers.
  if (options.sortKey) {
    sortByDateKey(all, options.sortKey, options.order,
      (x) => x?.id);
  }
  out.total = all.length;
  const off = offset ?? 0;
  const lim = limit ?? all.length;
  out.items = all.slice(off, off + lim);
  if (off + out.items.length < all.length) out.truncated = true;
  return out;
}

// Same bounded contract for directories of UUID-named entries (journal
// operations are folders, not files).
function listUuidDirs(dirAbs, read, limit, offset, options = {}) {
  const out = { items: [], malformed: [], truncated: false, scanTruncated: false };
  const st = lstatOrNull(dirAbs);
  if (!st) return out;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_PATH', 'store path is not a real directory');
  }
  const scanned = readDirBounded(dirAbs, LIMITS.dirScanCap);
  out.scanTruncated = scanned.truncated;
  const names = scanned.entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  const ids = [];
  for (const name of names) {
    if (!UUID_RE.test(name)) {
      out.malformed.push({
        file: `${name}/`,
        error: { code: 'MALFORMED_NAME', message: 'dirname is not a UUID' },
      });
      continue;
    }
    ids.push(name);
  }
  // Optional batch reader: one call resolves/authorizes every id at once
  // (avoids per-item workspace revalidation and re-reads the journal head
  // once); the per-item error bucket below is unchanged.
  const prefetched = typeof options.loadMany === 'function'
    ? options.loadMany(ids) : null;
  const all = [];
  for (const name of ids) {
    try {
      if (prefetched !== null) {
        const item = prefetched.get(name);
        if (item === undefined) {
          throw err('INTERNAL', `prefetched entry missing for ${name}`);
        }
        if (item.error !== undefined) throw item.error;
        all.push(item.value);
      } else {
        all.push(read(name));
      }
    } catch (e) {
      out.malformed.push({ file: `${name}/`, error: sanitizedErrorPayload(e) });
    }
  }
  if (options.sortKey) {
    sortByDateKey(all, options.sortKey, options.order,
      (x) => x?.operationId ?? x?.id);
  }
  const off = offset ?? 0;
  const lim = limit ?? all.length;
  out.items = all.slice(off, off + lim);
  if (off + out.items.length < all.length) out.truncated = true;
  return out;
}

// V2/V3 formal refs mean the SDD route; a stored assessment classifies on
// the fly (pure function); V1 manual tasks carry no route signal.
function taskRoute(task) {
  if (task.schemaVersion !== 2 && task.schemaVersion !== 3) return null;
  if (task.specId !== null && task.designId !== null) return 'sdd';
  if (task.methodology === null || task.methodology === undefined) return null;
  try {
    return classifyWork(task.methodology).route;
  } catch {
    return null;
  }
}

// verificationStatus is derived, never stored: the stored verification
// record has no status key (src/core/evidence.mjs VERIFICATION_KEYS).
// Rule (492): null when the task carries no checks; 'pass' when every
// declared check is 'pass'; 'fail' when any check is not 'pass'
// (fail|error collapse in this coarse summary — task detail keeps the
// exact per-check statuses). Schema-2 verify-run binding resolution
// stays an ACCEPT/CLOSE gate; derivation reads the declared statuses
// alike for legacy (grandfathered) and bound checks.
function derivedVerificationStatus(task) {
  const checks = task.verification?.checks;
  if (!Array.isArray(checks) || checks.length === 0) return null;
  return checks.every((c) => c?.status === 'pass') ? 'pass' : 'fail';
}

function taskSummary(task) {
  const title = truncateString(task.title, LIMITS.maxFieldChars);
  return {
    id: task.id,
    schemaVersion: task.schemaVersion,
    title: title.value,
    titleTruncated: title.truncated,
    state: task.state,
    revision: task.revision,
    scopeCount: task.scope.length,
    methodologyRoute: taskRoute(task),
    specId: task.specId ?? null,
    designId: task.designId ?? null,
    planKey: task.planKey ?? null,
    scenarioRefCount: Array.isArray(task.scenarioRefs)
      ? task.scenarioRefs.length : 0,
    verificationStatus: derivedVerificationStatus(task),
    reviewVerdict: task.review?.verdict ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    // V3 semantic layer (null/absent on V1/V2 records).
    backlog: task.backlog ?? null,
    disposition: task.disposition ?? null,
    priority: task.priority ?? null,
    type: task.type ?? null,
    effort: task.effort ?? null,
    source: task.source ?? null,
    dependsOn: Array.isArray(task.dependsOn) ? task.dependsOn : [],
    relations: task.relations ?? {},
    goalIds: Array.isArray(task.goalIds) ? task.goalIds : [],
    stepsTotal: Array.isArray(task.steps) ? task.steps.length : 0,
    stepsDone: Array.isArray(task.steps)
      ? task.steps.filter((s) => s.status === 'done').length : 0,
    uncertainty: task.uncertainty ?? null,
    tags: Array.isArray(task.tags) ? task.tags : null,
    blastRadius: task.blastRadius ?? null,
    allowedTools: Array.isArray(task.allowedTools) ? task.allowedTools : null,
    requiredCapabilities: Array.isArray(task.requiredCapabilities)
      ? task.requiredCapabilities : null,
    agentRole: task.agentRole ?? null,
    expectedOutputs: Array.isArray(task.expectedOutputs)
      ? task.expectedOutputs : null,
    sideEffects: task.sideEffects ?? null,
    executionType: task.executionType ?? null,
    outputContract: task.outputContract ?? null,
    reviewRubric: task.reviewRubric ?? null,
    fallback: task.fallback ?? null,
    contextInheritance: task.contextInheritance ?? null,
    modelTier: task.modelTier ?? null,
    directives: task.directives ?? null,
    sharedContext: task.sharedContext ?? null,
    dataClassification: task.dataClassification ?? null,
  };
}

function taskDetail(task) {
  const contract = truncateString(task.contract, LIMITS.maxFieldChars);
  const author = truncateString(task.authorContext, LIMITS.maxFieldChars);
  return {
    ...task,
    contract: contract.value,
    contractTruncated: contract.truncated,
    authorContext: author.value,
    authorContextTruncated: author.truncated,
  };
}

function artifactSummary(a) {
  const body = truncateString(a.body, LIMITS.maxBodyChars);
  return {
    id: a.id,
    kind: a.kind,
    schemaVersion: a.schemaVersion,
    title: a.title,
    body: body.value,
    bodyTruncated: body.truncated,
    references: a.references,
    createdAt: a.createdAt,
    data: a.data === undefined ? null : a.data,
  };
}

function operationSummary(loaded, operationId) {
  const events = loaded.intent.events;
  return {
    operationId,
    state: loaded.state,
    intentDigest: loaded.intentDigest,
    createdAt: loaded.intent.createdAt,
    eventCount: events.length,
    sourceKinds: [...new Set(events.map((e) => e.sourceKind))],
    recordIds: events.map((e) => `${e.sourceKind}/${e.recordId}`),
    hasRecovery: loaded.recovery !== null,
  };
}

function captureStatus(e) {
  switch (e && e.code) {
    case 'CAPTURE_SOURCE_CHANGED': return 'drifted';
    case 'CAPTURE_NOT_COMMITTED': return 'unconfirmed';
    case 'CAPTURE_NOT_FOUND': return 'unproved';
    case 'CAPTURE_MALFORMED': return 'malformed';
    default: return 'error';
  }
}

// The API facade holds one resolved context and, when the project is
// enrolled, one all-areas binding - the same grants the local CLI uses.
// `options.allowWrite` opts the instance into the bounded catalog-doc
// mutation channel (PUT /api/catalog/:kind/:id),
// `options.allowConfigWrite` into the governed project-config editor
// (PUT /api/config) and `options.allowDataWrite` into the governed
// project-data editor (PUT /api/data); without them the facade is strictly
// read-only.
export function createApiQueries(ctx, options = {}) {
  const allowWrite = options.allowWrite === true;
  // Config writes are a SEPARATE opt-in (view --allow-config-write): the
  // bounded project-config edit route exists only when the server was
  // created with it, exactly like the catalog channel above.
  const allowConfigWrite = options.allowConfigWrite === true;
  // Data writes are their own opt-in too (view --allow-data-write): the
  // governed context.md/note/task-field editor route exists only then.
  const allowDataWrite = options.allowDataWrite === true;
  // Global user-config writes are a fourth independent opt-in
  // (view --allow-global-config-write): onboarding defaults of the user,
  // never a workspace config.
  const allowGlobalConfigWrite = options.allowGlobalConfigWrite === true;
  // Environment used to resolve the global user-config path; injectable
  // for tests and embedders, process.env by default.
  const userEnv = options.env ?? process.env;
  // Per-startup write token (BAJA-1), minted by the server layer and
  // handed out same-origin at GET /api/write-token; null when writes
  // are disabled.
  const writeToken = (allowWrite || allowConfigWrite || allowDataWrite
    || allowGlobalConfigWrite)
    && typeof options.writeToken === 'string'
    && options.writeToken !== '' ? options.writeToken : null;
  // Surface catalog ({cli, mcp} name lists) handed over by the CLI layer
  // (src/cli/view.mjs). Absent for embedders and raw createApiServer
  // callers: /api/metrics then keeps its previous payload shape.
  const surfaceCatalog = options.surfaceCatalog ?? null;
  // Installation root used to resolve harness-owned read-only assets that
  // are not projected into the project (i18n catalog doc variants). The
  // project root never carries resources/i18n in an installed project.
  const installRoot = typeof options.installRoot === 'string'
    && options.installRoot !== '' ? options.installRoot : INSTALL_ROOT;
  // Optional timing-baseline override for verify-run budget deviation
  // (verification task ed44afc3): defaults to the install-root baseline.
  const verifyTimingBaseline = options.verifyTimingBaseline ?? null;
  // GitHub status reader (f1-pr-issues): the real read-only gh spawn by
  // default, injectable for tests exactly like surfaceCatalog above.
  const repoStatusImpl = typeof options.repoStatusImpl === 'function'
    ? options.repoStatusImpl : repoStatus;
  const workspaceOrNull = () => {
    try {
      return getWorkspace(ctx);
    } catch (e) {
      if (e && e.code === 'WORKSPACE_NOT_FOUND') return null;
      throw e;
    }
  };

  // Lazily built shared handles: the all-areas binding and a capture store
  // scoped to every enrolled area (mirrors cli.mjs).
  let bound = null;
  let captureStore = null;
  const boundOrThrow = () => {
    if (!bound) {
      const wsRecord = getWorkspace(ctx); // throws WORKSPACE_NOT_FOUND
      bound = bindWorkspace(ctx, {
        areaIds: wsRecord.areas.map((area) => area.id),
      });
    }
    return bound;
  };
  const capturesOrThrow = () => {
    if (!captureStore) {
      const wsRecord = getWorkspace(ctx);
      captureStore = createCaptureStore(ctx, {
        areaIds: wsRecord.areas.map((area) => area.id),
        origin: 'api-viewer',
      });
    }
    return captureStore;
  };
  // Notes are the owned-record sibling of captures: the same all-areas
  // workspace binding, the same proven-read store. The API only ever calls
  // its read half (list/search); creation stays with the CLI/MCP.
  let noteStore = null;
  const notesOrThrow = () => {
    if (!noteStore) {
      const wsRecord = getWorkspace(ctx);
      noteStore = createNoteStore(ctx, {
        areaIds: wsRecord.areas.map((area) => area.id),
        origin: 'api-viewer',
      });
    }
    return noteStore;
  };

  // Scan cache (549): repeated viewer polls of the same endpoint reuse
  // one coalesced store scan while the directory fingerprint of its
  // inputs (dir mtimes + entry names, see scan-cache.mjs) is unchanged
  // and the entry is younger than the TTL. Creating, deleting or
  // renaming a record in a covered store rescans at once; an in-place
  // edit surfaces when the TTL expires. `options.cacheTtlMs` overrides
  // the TTL (0 disables the cache); shapes are unchanged.
  const scanCache = createScanCache({ ttlMs: options.cacheTtlMs });
  const fingerprint = (specs) => {
    try {
      return fingerprintPaths(specs);
    } catch {
      // A fingerprint failure must degrade to periodic rescans (TTL
      // still applies on the constant key), never fail the read.
      return '';
    }
  };
  const tasksDirAbs = () =>
    resolveInside(ctx.projectRoot, ctx.config.paths.tasks, 'paths.tasks');
  const plansDirAbs = () =>
    resolveInside(ctx.projectRoot, ctx.config.paths.plans, 'paths.plans');
  const memoryDirAbs = () =>
    resolveInside(ctx.projectRoot, ctx.config.paths.memory, 'paths.memory');

  // 743: the four endpoints GraphView polls every 10 s derive from these
  // stores. Records are persisted by atomic rename, so the directory
  // fingerprint (mtime + entry names) sees every record write at once;
  // worklogs are appended in place, so their files are statted directly;
  // the structure index is one file.
  const tasksSpec = () => ({ dir: tasksDirAbs(), exts: ['.json'] });
  const plansSpec = () => ({ dir: plansDirAbs(), exts: ['.json'] });
  const graphFileSpecs = () => {
    const memoryAbs = memoryDirAbs();
    return [
      tasksSpec(),
      plansSpec(),
      // goals is read whole (active + archive segments); progress and
      // activity by tail. The dirs catch creates/rotations, the file stats
      // catch in-place appends.
      { dir: memoryAbs, exts: ['.jsonl'] },
      { dir: path.join(memoryAbs, 'archive'), exts: ['.jsonl'] },
      { file: path.join(memoryAbs, 'goals.jsonl') },
      { file: path.join(memoryAbs, 'progress.jsonl') },
      { file: path.join(memoryAbs, 'activity.jsonl') },
      { file: resolveInside(stateRootAbs(), structureIndexRel(ctx),
        'structure index') },
    ];
  };

  const stateDirRel = (rel) =>
    `${ctx.config.paths.state}/${rel}`;

  // Operational root (724): every paths.state read below (journal dirs,
  // workspace descriptor, commit records, verify store salvage) resolves
  // under the operational root; project-tree stores (tasks, plans,
  // artifacts, memory, reports) keep resolving under the project root.
  // Read-only surface: under diverged arbitration the primitive's
  // declared local fallback applies (rootAbs is the project root).
  const stateRootAbs = () => resolveOperationalForContext(ctx).rootAbs;

  const journalOpsDirAbs = () =>
    resolveInside(stateRootAbs(),
      stateDirRel('journal/operations'), 'journal operations');

  const journalArchiveOpsDirAbs = () =>
    resolveInside(stateRootAbs(),
      stateDirRel('journal/archive/operations'), 'journal archive operations');

  const journalOutboxDirAbs = () =>
    resolveInside(stateRootAbs(),
      stateDirRel('journal/outbox'), 'journal outbox');

  const journalHeadAbs = () =>
    resolveInside(stateRootAbs(),
      stateDirRel('journal/head.json'), 'journal head');

  const capturesDirAbs = () =>
    resolveInside(ctx.projectRoot,
      `${ctx.config.paths.memory}/captures`, 'captures');

  // Freshness contract for the viewer: `stamp` fingerprints the src
  // tree each request; `stale` means the tree changed since THIS
  // process loaded its modules — under a manual (non-supervised)
  // server that is a real "the code you're talking to is old" signal.
  // A supervised server respawns before the viewer's next poll, so a
  // `reloadMode:'supervised'` server reports it but viewers should
  // only treat an unsupervised stale as actionable.
  const bootedAt = new Date().toISOString();
  const bootStamp = srcStamp().stamp;
  function health() {
    const live = srcStamp();
    return {
      status: 'ok',
      api: 'scopegrain-viewer',
      schemaVersion: 1,
      serverTime: new Date().toISOString(),
      startedAt: bootedAt,
      stamp: live.stamp,
      stale: live.stamp !== bootStamp,
      reloadMode: options.reloadMode ?? 'manual',
    };
  }

  function workspaceScan() {
    const ws = workspaceOrNull();
    const { tasks: taskList, malformed: malformedTasks } = listTasks(ctx);
    const { plans: planList } = listPlans(ctx);
    const byState = {};
    for (const t of taskList) byState[t.state] = (byState[t.state] ?? 0) + 1;
    const artifactCounts = {};
    const artifactCache = new Map();
    for (const kind of ARTIFACT_KINDS) {
      try {
        artifactCounts[kind] =
          listArtifacts(ctx, kind, { artifactCache }).artifacts.length;
      } catch {
        artifactCounts[kind] = null;
      }
    }
    let captureCount = null;
    let operationCount = null;
    if (ws) {
      try {
        const scanned = readDirBounded(capturesDirAbs(), LIMITS.dirScanCap);
        captureCount = scanned.entries.filter(
          (e) => e.isFile() && e.name.endsWith('.json')).length;
        if (scanned.truncated) captureCount = `${captureCount}+`;
      } catch { captureCount = null; }
      try {
        const st = lstatOrNull(journalOpsDirAbs());
        if (st && st.isDirectory() && !st.isSymbolicLink()) {
          const scanned = readDirBounded(journalOpsDirAbs(), LIMITS.dirScanCap);
          operationCount = scanned.entries.filter((e) => e.isDirectory()
            && UUID_RE.test(e.name)).length;
          if (scanned.truncated) operationCount = `${operationCount}+`;
        } else {
          operationCount = 0;
        }
      } catch { operationCount = null; }
    }
    return {
      project: {
        name: ctx.config.project.name,
        configPath: ctx.configPath,
        methodology: ctx.config.methodology ?? 'manual',
        locale: ctx.config.locale,
        hosts: ctx.config.hosts,
        paths: ctx.config.paths,
        // Experimental opt-ins the viewer needs to decide hidden views.
        // Closed flags, default false; the project file stays authoritative.
        experimental: {
          viewer: { repo: ctx.config.experimental?.viewer?.repo === true },
        },
      },
      workspace: ws && {
        workspaceId: ws.workspaceId,
        projectId: ws.projectId,
        repositoryId: ws.repositoryId,
        revision: ws.revision,
        createdAt: ws.createdAt,
        updatedAt: ws.updatedAt,
        areas: ws.areas.map((a) => ({ id: a.id, key: a.key, name: a.name })),
      },
      counts: {
        tasks: taskList.length,
        tasksByState: byState,
        malformedTasks: malformedTasks.length,
        plans: planList.length,
        artifacts: artifactCounts,
        captures: captureCount,
        journalOperations: operationCount,
      },
    };
  }

  // Workspace counts derive from the task/plan stores, every artifact
  // kind store, the captures and journal-operations directories (only
  // when enrolled) and the workspace descriptor itself.
  function workspace() {
    const specs = [
      { dir: tasksDirAbs(), exts: ['.json'] },
      { dir: plansDirAbs(), exts: ['.json'] },
      ...ARTIFACT_KINDS.map((kind) => ({
        dir: resolveInside(ctx.projectRoot, artifactDirRel(ctx, kind),
          'artifact dir'),
        exts: ['.json'],
      })),
      { dir: capturesDirAbs(), exts: ['.json'] },
      { dir: journalOpsDirAbs() },
      {
        file: resolveInside(stateRootAbs(),
          `${ctx.config.paths.state}/workspace.json`, 'workspace file'),
      },
    ];
    return scanCache.getOrCompute('workspace', fingerprint(specs),
      workspaceScan);
  }

  function tasks({ limit, offset, order }) {
    const dir = tasksDirAbs();
    // Cache the whole sorted scan (the 543 full-store semantics), then
    // paginate over the cached copy: every page of a stable store is
    // served from the one coalesced scan instead of re-reading the
    // store per page. The response shape is unchanged.
    const scan = scanCache.getOrCompute(`tasks:${order}`,
      fingerprint([{ dir, exts: ['.json'] }]), () => listStoreDir(
        dir, (id) => taskSummary(getTask(ctx, id)), undefined, undefined,
        UUID_RE, { sortKey: (t) => t.updatedAt ?? t.createdAt, order }));
    const off = offset ?? 0;
    const lim = limit ?? scan.items.length;
    const items = scan.items.slice(off, off + lim);
    return {
      tasks: items,
      malformed: scan.malformed,
      total: scan.total,
      truncated: off + items.length < scan.items.length,
      scanTruncated: scan.scanTruncated,
    };
  }

  // `GET /api/tasks/link-suggest`: candidate edges the registry does not
  // record — read-only hints for `task link --apply` (see
  // src/core/link-suggest.mjs for the heuristic contract).
  function linkSuggestions() {
    // 743: polled by GraphView; the pair of store scans is coalesced.
    return scanCache.getOrCompute('link-suggest',
      fingerprint([tasksSpec(), plansSpec()]), linkSuggestionsScan);
  }

  function linkSuggestionsScan() {
    const { tasks: all } = listTasks(ctx);
    const { plans: allPlans } = listPlans(ctx);
    const suggestions = suggestTaskLinks({ tasks: all, plans: allPlans });
    const meta = new Map(
      all.map((t) => [t.id, { title: t.title, revision: t.revision }]));
    return {
      suggestions: suggestions.map((s) => ({
        ...s,
        // sourceRevision lets a UI render the exact `task link` command —
        // suggestions stay read-only but applying one is one paste away.
        sourceRevision: meta.get(s.sourceId)?.revision ?? null,
        sourceTitle: meta.get(s.sourceId)?.title ?? null,
        targetTitle: meta.get(s.targetId)?.title ?? null,
      })),
      tasksTotal: all.length,
    };
  }

  function task(id) {
    const uuid = requireUuid(id, 'task id');
    try {
      return { task: taskDetail(getTask(ctx, uuid)) };
    } catch (e) {
      if (!e || e.code !== 'TASK_NOT_FOUND') throw e;
      const { task: archivedTask, entry } = getArchivedTaskInfo(ctx, uuid);
      return {
        task: taskDetail(archivedTask),
        archived: true,
        archivedAt: entry?.archivedAt ?? null,
      };
    }
  }

  // Rendered task document (<tasksDir>/<uuid>.md) produced by `task doc`.
  // Read-only bounded file fetch - null doc when the task file does not
  // exist yet (the JSON record stays authoritative). Archived tasks read
  // their document from the archive store instead.
  function taskDoc(id) {
    const uuid = requireUuid(id, 'task id');
    let archived = false;
    try {
      getTask(ctx, uuid); // 404s on missing/malformed records first
    } catch (e) {
      if (!e || e.code !== 'TASK_NOT_FOUND') throw e;
      getArchivedTaskInfo(ctx, uuid);
      archived = true;
    }
    const dir = archived
      ? resolveInside(ctx.projectRoot,
        archiveLayout(ctx).archiveTasksRel, 'archive tasks')
      : resolveInside(ctx.projectRoot,
        ctx.config.paths.tasks, 'paths.tasks');
    const file = resolveInside(dir, `${uuid}.md`, 'task doc');
    const st = lstatOrNull(file);
    if (!st) {
      return { id: uuid, doc: null, ...(archived ? { archived: true } : {}) };
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw err('SYMLINK_REJECTED', `task doc may not be a link: ${uuid}`);
    }
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    const text = decodeUtf8Strict(limited.content, 'MALFORMED', 'task doc');
    const cut = truncateString(text, LIMITS.maxBodyChars);
    return {
      id: uuid,
      doc: cut.value,
      docTruncated: cut.truncated || limited.exceeded || null,
      bytes: st.size,
      updatedAt: st.mtime.toISOString(),
      ...(archived ? { archived: true } : {}),
    };
  }

  // Plan documents (<plansDir>/*.md): human-readable plan files, listed
  // alongside the semantic plan records. Names are filename slugs only -
  // resolved inside the plans dir, never arbitrary paths.
  const PLAN_DOC_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.md$/;

  /**
   * @param {{ limit?: number, offset?: number }} [options]
   */
  function planDocs({ limit, offset } = {}) {
    const dir = resolveInside(ctx.projectRoot,
      ctx.config.paths.plans, 'paths.plans');
    const st = lstatOrNull(dir);
    const out = { docs: [], total: 0, truncated: false, scanTruncated: false };
    if (!st) return out;
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw err('INVALID_PATH', 'plans path is not a real directory');
    }
    const names = fs.readdirSync(dir).sort()
      .filter((n) => PLAN_DOC_RE.test(n));
    const scannedNames = names.slice(0, LIMITS.dirScanCap);
    // Filter to readable files BEFORE paginating (405 P8): slicing raw
    // names first let a page of symlinks/directories surface as 0 docs
    // with truncated:true, which clients treat as exhausted — hiding
    // every real doc behind it. The per-file guard in the loop below
    // stays as the race net; total/scanTruncated keep name semantics.
    const candidates = scannedNames.filter((name) => {
      const fst = lstatOrNull(resolveInside(dir, name, 'plan doc'));
      return fst !== null && !fst.isSymbolicLink() && fst.isFile();
    });
    const pageNames = limit === undefined
      ? candidates : candidates.slice(offset, offset + limit);
    for (const name of pageNames) {
      const file = resolveInside(dir, name, 'plan doc');
      const fst = lstatOrNull(file);
      if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
      const fm = frontmatterSummary(file);
      const generated = name.endsWith('.plan.md') && fm.kind === 'plan';
      out.docs.push({
        name,
        title: fm.title ?? name.replace(/\.md$/, ''),
        status: fm.status ?? null,
        kind: fm.kind ?? null,
        generated: generated || null,
        planKey: generated ? name.slice(0, -'.plan.md'.length) : null,
        date: fm.date ?? (/^(\d{4}-\d{2}-\d{2})/.exec(name)?.[1] ?? null),
        bytes: fst.size,
        updatedAt: fst.mtime.toISOString(),
      });
    }
    out.scanTruncated = names.length > LIMITS.dirScanCap;
    out.truncated = limit !== undefined
      && offset + pageNames.length < candidates.length;
    out.total = names.length;
    return out;
  }

  // Minimal scalar frontmatter peek (bounded head of file): only flat
  // `key: value` lines, never full YAML. Used for listing metadata.
  function frontmatterSummary(file) {
    const limited = readFileLimited(file, 8192);
    let text;
    try {
      text = decodeUtf8Strict(
        limited.content, 'MALFORMED', 'frontmatter');
    } catch {
      return {};
    }
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!m) return {};
    const out = {};
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line);
      if (!kv) continue;
      const v = kv[2].trim().replace(/^["']|["']$/g, '');
      if (v !== '') out[kv[1]] = v.slice(0, 300);
    }
    return out;
  }

  // Loose artifact documents (*.md) inside the canonical artifact dir and
  // legacy flat dirs (`.scopegrain/<kind>/`, `.scopegrain/<kind>s/`) that
  // predate the formal UUID-keyed artifact store. Listing is read-only;
  // registered artifacts still come from `artifacts()`/`artifact()`.
  const DOC_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(md|markdown)$/;
  // f2-folders declared workspace dirs that correspond to an artifact kind:
  // they join the loose-document listing in addition to (never instead of)
  // the canonical artifact dir and the legacy flat dirs, so pre-extension
  // documents stay listed.
  const KIND_DECLARED_PATH = { spec: 'specs', review: 'reviews' };

  function artifactDocDirs(kind) {
    if (!ARTIFACT_KINDS.includes(kind)) {
      throw err('INVALID_KIND', `unknown artifact kind '${kind}'`);
    }
    const dirs = [artifactDirRel(ctx, kind)];
    const stateRoot = path.posix.dirname(
      ctx.config.paths.decisions.replaceAll('\\', '/'));
    for (const flat of [`${stateRoot}/${kind}`, `${stateRoot}/${kind}s`]) {
      if (!dirs.includes(flat)) dirs.push(flat);
    }
    // Appended last: with the default config it is already one of the
    // legacy flat dirs, so the listing order is unchanged; with custom
    // core paths it adds the declared workspace dir instead of dropping
    // it.
    const declaredKey = KIND_DECLARED_PATH[kind];
    const declared = declaredKey === undefined
      ? undefined : ctx.config.paths[declaredKey];
    if (typeof declared === 'string' && declared !== ''
        && !dirs.includes(declared)) {
      dirs.push(declared);
    }
    return dirs;
  }

  function artifactDocs(kind) {
    const out = { kind, docs: [], truncated: false, total: 0 };
    for (const dirRel of artifactDocDirs(kind)) {
      const dir = resolveInside(ctx.projectRoot, dirRel, 'artifact doc dir');
      const st = lstatOrNull(dir);
      if (!st) continue;
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw err('INVALID_PATH', `${dirRel} is not a real directory`);
      }
      const names = fs.readdirSync(dir).sort()
        .filter((n) => DOC_RE.test(n));
      // Scan-cap honesty (BC-VD-010): a directory whose matching names
      // exceed dirScanCap caps the listing — mark truncated:true (this
      // endpoint is unpaginated; planDocs instead separates has-next-page
      // truncated from scanTruncated) and keep the real total visible.
      out.total += names.length;
      if (names.length > LIMITS.dirScanCap) out.truncated = true;
      for (const name of names.slice(0, LIMITS.dirScanCap)) {
        const file = resolveInside(dir, name, 'artifact doc');
        const fst = lstatOrNull(file);
        if (!fst || fst.isSymbolicLink() || !fst.isFile()) continue;
        const fm = frontmatterSummary(file);
        out.docs.push({
          name,
          dir: dirRel,
          title: fm.title ?? name.replace(/\.(md|markdown)$/, ''),
          status: fm.status ?? null,
          date: fm.date
            ?? (/^(\d{4}-\d{2}-\d{2})/.exec(name)?.[1] ?? null),
          bytes: fst.size,
          updatedAt: fst.mtime.toISOString(),
        });
      }
    }
    return out;
  }

  // 499: optional `dir` disambiguates same-name docs across the
  // canonical/legacy dirs (the list payload already carries dir per
  // doc). It is whitelisted against artifactDocDirs(kind) — never
  // resolved as a caller-supplied path — and an explicit dir never
  // falls back to another dir. Omitting it preserves the legacy
  // first-match resolution.
  function artifactDoc(kind, name, dir) {
    if (typeof name !== 'string' || !DOC_RE.test(name)) {
      throw err('INVALID_VALUE',
        'artifact doc name must be a markdown filename slug');
    }
    const dirs = artifactDocDirs(kind);
    let candidates = dirs;
    if (dir !== undefined && dir !== null && dir !== '') {
      if (typeof dir !== 'string' || !dirs.includes(dir)) {
        throw err('INVALID_VALUE',
          'artifact doc dir must be one of the kind\'s doc dirs');
      }
      candidates = [dir];
    }
    for (const dirRel of candidates) {
      const dirAbs = resolveInside(ctx.projectRoot, dirRel, 'artifact doc dir');
      const file = resolveInside(dirAbs, name, 'artifact doc');
      const st = lstatOrNull(file);
      if (!st) continue;
      if (st.isSymbolicLink() || !st.isFile()) {
        throw err('SYMLINK_REJECTED', `artifact doc may not be a link: ${name}`);
      }
      const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
      const text = decodeUtf8Strict(
        limited.content, 'MALFORMED', 'artifact doc');
      const cut = truncateString(text, LIMITS.maxBodyChars);
      return {
        kind, name, dir: dirRel,
        doc: cut.value,
        docTruncated: cut.truncated || limited.exceeded || null,
        bytes: st.size,
        updatedAt: st.mtime.toISOString(),
      };
    }
    throw err('ARTIFACT_DOC_NOT_FOUND', `artifact doc not found: ${name}`);
  }

  function planDoc(name) {
    if (typeof name !== 'string' || !PLAN_DOC_RE.test(name)) {
      throw err('INVALID_VALUE',
        'plan doc name must be a markdown filename slug');
    }
    const dir = resolveInside(ctx.projectRoot,
      ctx.config.paths.plans, 'paths.plans');
    const file = resolveInside(dir, name, 'plan doc');
    const st = lstatOrNull(file);
    if (!st) {
      throw err('PLAN_DOC_NOT_FOUND', `plan doc not found: ${name}`);
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw err('SYMLINK_REJECTED', `plan doc may not be a link: ${name}`);
    }
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    const text = decodeUtf8Strict(limited.content, 'MALFORMED', 'plan doc');
    const cut = truncateString(text, LIMITS.maxBodyChars);
    return {
      name,
      doc: cut.value,
      docTruncated: cut.truncated || limited.exceeded || null,
      bytes: st.size,
      updatedAt: st.mtime.toISOString(),
    };
  }

  // Member tasks of a plan joined with their live records: state,
  // disposition and title per entry, plus derived done/open counts,
  // progress ratio and a coarse status for the whole plan.
  // Done/progress uses the ONE finished definition (isFinishedPlanMember,
  // task 735): CLOSE; a terminal disposition on a non-ABANDON member
  // (task 256); on ABANDON only discarded/cancelled (task 726) — never
  // ABANDON+icebox/future/deferred. It measures finished share, not
  // success: derivedStatus still reports any ABANDON plan as 'failed'.
  const PLAN_ACTIVE = new Set(
    ['ACT', 'VERIFY', 'COLLATERAL', 'EVALUATE', 'REVIEW', 'ACCEPT']);

  function planTaskBreakdown(p, archivedResolver = null) {
    const resolver = archivedResolver ?? createArchivedTaskResolver(ctx);
    const members = p.tasks.map((t) => {
      let rec = null;
      let error = null;
      let archived = false;
      try {
        rec = getTask(ctx, t.id);
      } catch (e) {
        if (!e || e.code !== 'TASK_NOT_FOUND') {
          error = sanitizedErrorPayload(e);
        } else {
          // Terminal members move to archive/tasks; resolve them there so
          // progress and DAGs keep the member's recorded state instead of
          // reporting TASK_NOT_FOUND. A truly missing id still surfaces
          // its typed error below.
          try {
            ({ task: rec } = resolver.resolve(t.id));
            archived = true;
          } catch (e2) {
            error = sanitizedErrorPayload(e2);
          }
        }
      }
      return {
        key: t.key, id: t.id, dependsOn: t.dependsOn,
        title: rec?.title ?? null, state: rec?.state ?? null,
        disposition: rec?.disposition ?? null,
        triage: t.triage ?? null, triageReason: t.triageReason ?? null,
        rationale: t.rationale ?? null, error,
        ...(archived ? { archived: true } : {}),
      };
    });
    const done = members.filter((t) => isFinishedPlanMember(t)).length;
    const active = members.filter((t) => PLAN_ACTIVE.has(t.state)).length;
    const status = members.length === 0 ? 'empty'
      : done === members.length ? 'completed'
      : active > 0 ? 'in_progress'
      : 'pending';
    return {
      tasks: members, done, total: members.length, active,
      progress: members.length === 0 ? null
        : Math.round((done / members.length) * 100),
      status,
      // Richer taxonomy (plan status verb): failed/blocked/active/
      // partial/draft on top of the coarse `status` kept for compat.
      derivedStatus: derivePlanStatus(members),
    };
  }

  function plans(listOptions = {}) {
    // 743: polled by GraphView. The response (readiness + member breakdown
    // per page) is derived from the plan and task stores, so one cached
    // scan serves every poll until either store changes.
    const key = `plans:${listOptions.limit ?? 'all'}:${listOptions.offset ?? 0}`;
    return scanCache.getOrCompute(key,
      fingerprint([tasksSpec(), plansSpec()]), () => plansPage(listOptions));
  }

  /**
   * @param {{ limit?: number, offset?: number }} [options]
   */
  function plansPage({ limit, offset } = {}) {
    const { plans: found, malformed } = listPlans(ctx);
    const archivedResolver = createArchivedTaskResolver(ctx);
    const page = limit === undefined
      ? found : found.slice(offset, offset + limit);
    return {
      plans: page.map((p) => {
        let readiness = null;
        let readinessError = null;
        try {
          readiness = nextPlanTasks(ctx, p.key);
        } catch (e) {
          readinessError = sanitizedErrorPayload(e);
        }
        return {
          key: p.key,
          schemaVersion: p.schemaVersion,
          title: p.title,
          authorContext: p.authorContext,
          inputDigest: p.inputDigest,
          createdAt: p.createdAt,
          specId: p.specId ?? null,
          designId: p.designId ?? null,
          request: p.request ?? null,
          planType: p.planType ?? null,
          trigger: p.trigger ?? null,
          acceptanceCriteria: p.acceptanceCriteria ?? null,
          deliverables: p.deliverables ?? null,
          synthesisStrategy: p.synthesisStrategy ?? null,
          replanPolicy: p.replanPolicy ?? null,
          executiveSummary: p.executiveSummary ?? null,
          autonomyPolicy: p.autonomyPolicy ?? null,
          concurrencyPolicy: p.concurrencyPolicy ?? null,
          ttlSeconds: p.ttlSeconds ?? null,
          supersedes: p.supersedes ?? null,
          version: p.version ?? null,
          createKey: p.createKey ?? null,
          ioBindings: p.ioBindings ?? null,
          directives: p.directives ?? null,
          sharedContext: p.sharedContext ?? null,
          dataClassification: p.dataClassification ?? null,
          taskCount: p.tasks.length,
          readiness,
          readinessError,
          ...planTaskBreakdown(p, archivedResolver),
        };
      }),
      malformed: redactMalformedEntries(malformed),
      total: found.length,
      truncated: limit !== undefined
        && offset + page.length < found.length,
      // listPlans has no scan cap; the field exists for shape parity.
      scanTruncated: false,
    };
  }

  function plan(key) {
    if (typeof key !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)) {
      throw err('INVALID_VALUE', 'plan key must be a slug');
    }
    const p = getPlan(ctx, key);
    let waves = null;
    let wavesError = null;
    let runState = null;
    let runStateError = null;
    // Derived-data failures surface per section instead of failing the
    // whole detail (BC-VI-019): readiness [] keeps members rendering from
    // the plan breakdown; runState null only accompanies runStateError.
    let readiness = [];
    let readinessError = null;
    try {
      readiness = nextPlanTasks(ctx, key);
    } catch (e) {
      readinessError = sanitizedErrorPayload(e);
    }
    try { waves = planWaves(ctx, key); } catch (e) {
      wavesError = sanitizedErrorPayload(e);
    }
    try { runState = planRunState(ctx, key); } catch (e) {
      runStateError = sanitizedErrorPayload(e);
    }
    return {
      plan: p,
      readiness, readinessError,
      waves, wavesError, runState, runStateError,
      ...planTaskBreakdown(p, createArchivedTaskResolver(ctx)),
    };
  }

  function artifacts(url, { limit, offset, order }) {
    const kind = url.searchParams.get('kind');
    if (kind === null) {
      throw err('INVALID_QUERY',
        `artifacts requires ?kind= (${ARTIFACT_KINDS.join(', ')})`);
    }
    if (!ARTIFACT_KINDS.includes(kind)) {
      throw err('INVALID_KIND', `unknown artifact kind '${kind}'`);
    }
    const dir = resolveInside(ctx.projectRoot, artifactDirRel(ctx, kind),
      'artifact dir');
    const { items, malformed, truncated, scanTruncated } = listStoreDir(
      dir, (id) => artifactSummary(getArtifact(ctx, kind, id)),
      limit, offset, UUID_RE,
      { sortKey: (a) => a.updatedAt ?? a.createdAt, order });
    return { kind, artifacts: items, malformed, truncated, scanTruncated };
  }

  function artifact(kind, id) {
    if (!ARTIFACT_KINDS.includes(kind)) {
      throw err('INVALID_KIND', `unknown artifact kind '${kind}'`);
    }
    const a = getArtifact(ctx, kind, requireUuid(id, 'artifact id'));
    return { artifact: artifactSummary(a) };
  }

  function journalOperations({ limit, offset, order, archived }) {
    if (archived !== null && archived !== undefined
      && archived !== '0' && archived !== '1') {
      throw err('INVALID_QUERY', `archived must be '0' or '1'`);
    }
    const archivedFlag = archived === '1';
    const dir = archivedFlag ? journalArchiveOpsDirAbs() : journalOpsDirAbs();
    const key = `journal-ops:${archivedFlag ? 'a' : 'l'}:${limit ?? 'all'}`
      + `:${offset ?? 0}:${order ?? 'desc'}`;
    return scanCache.getOrCompute(key,
      fingerprint([{ dir, depth: 1 }]),
      () => {
        const boundNow = boundOrThrow();
        const { items, malformed, truncated, scanTruncated } = listUuidDirs(
          dir, null, limit, offset, {
            sortKey: (o) => o.createdAt,
            order,
            loadMany: (ids) => {
              if (ids.length === 0) return new Map();
              const results = getJournalOperations(boundNow, ids);
              const out = new Map();
              for (const [id, result] of results) {
                out.set(id, result.error !== undefined
                  ? { error: result.error }
                  : { value: operationSummary(result.loaded, id) });
              }
              return out;
            },
          });
        return { operations: items, malformed, truncated, scanTruncated };
      });
  }

  // Unacknowledged committed/prepared events awaiting remote ack
  // (BC-VI-027): cursor-paged by journalSequence over the core outbox.
  // Review P1: parseListOptions defaults limit to the generic list
  // default (200), above the journal policy maxPageSize (100) — the
  // absent-vs-explicit distinction arrives as limitRaw from the route
  // so a bare GET uses the core defaultPageSize and an explicit limit
  // over the journal cap fails as INVALID_QUERY here, not as a core
  // INVALID_JOURNAL_INPUT leaking through the facade.
  function journalPending({ limit, limitRaw, afterSequence }) {
    const policy = loadJournalPolicy();
    let effectiveLimit;
    if (limitRaw !== null && limitRaw !== undefined) {
      if (limit > policy.maxPageSize) {
        throw err('INVALID_QUERY',
          `limit must be <= ${policy.maxPageSize} for journal pending`);
      }
      effectiveLimit = limit;
    }
    const key = `journal-pending:${effectiveLimit ?? 'default'}`
      + `:${afterSequence ?? 0}`;
    // Pending state derives from the outbox, the head and each pending
    // operation's intent/commit/recovery/acks; depth 2 walks operations ->
    // operation dir -> acks dir names so acknowledgement creation changes
    // the fingerprint immediately, and the TTL stays the in-place backstop.
    const specs = [
      { dir: journalOpsDirAbs(), depth: 2 },
      { dir: journalOutboxDirAbs(), exts: ['.json'] },
      { file: journalHeadAbs() },
    ];
    return scanCache.getOrCompute(key, fingerprint(specs), () => {
      const { items, nextAfterSequence } = listJournalPending(
        boundOrThrow(), {
          afterSequence,
          ...(effectiveLimit === undefined ? {} : { limit: effectiveLimit }),
        });
      return {
        pending: items.map((it) => ({
          operationId: it.operationId,
          eventId: it.event.eventId,
          journalSequence: it.event.journalSequence,
          state: it.state,
          intentDigest: it.intentDigest,
          sourceKind: it.event.sourceKind,
          recordId: it.event.recordId,
          operation: it.event.operation,
        })),
        nextAfterSequence,
      };
    });
  }

  function journalOperation(id) {
    const operationId = requireUuid(id, 'operation id');
    const loaded = getJournalOperation(boundOrThrow(), operationId);
    // commit.confirmedAt (BC-VI-027): the core validates the commit
    // record during load and discards the timestamp; re-read it here
    // (live location first, archive fallback like operationBase).
    let commitConfirmedAt = null;
    for (const base of [`journal/operations/${operationId}`,
      `journal/archive/operations/${operationId}`]) {
      try {
        const abs = resolveInside(
          stateRootAbs(), stateDirRel(`${base}/commit.json`), 'journal commit');
        // Bounded, strict-UTF8 read (review P3), and only accept the
        // timestamp when the record identity matches the loaded
        // operation — a parseable record for another operation (or
        // without a string confirmedAt) falls through to the next
        // location instead of ending the search.
        const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
        const raw = JSON.parse(decodeUtf8Strict(
          limited.content, 'MALFORMED', 'journal commit'));
        if (typeof raw?.confirmedAt === 'string'
          && raw.operationId === operationId
          && raw.intentDigest === loaded.intentDigest) {
          commitConfirmedAt = raw.confirmedAt;
          break;
        }
      } catch { /* absent in this location: try the next one */ }
    }
    return {
      operationId,
      state: loaded.state,
      intentDigest: loaded.intentDigest,
      intent: loaded.intent,
      recovery: loaded.recovery,
      commitConfirmedAt,
    };
  }

  // 527: bounded journal snapshot content. Addressing is only
  // (operationId, eventId) — never a caller-supplied path or snapshotRef —
  // and resolution stays inside the journal through the core primitive
  // (readJournalSnapshot: scope-authorized, hash-verified). The event's
  // stored ref must still carry the canonical
  // `/journal/snapshots/<sourceHash>.blob` suffix (the same rule the core
  // validates on intent load); anything else is a typed rejection, not a
  // filesystem lookup. Responses declare the byte cap, the real totals
  // and whether truncation happened, plus the honest content-type and
  // encoding of the served bytes: JSON documents and other roundtrippable
  // UTF-8 serve as utf8 text (a truncated prefix always degrades to
  // text/plain, never application/json); binary serves base64 octet-stream.
  function journalSnapshot(operationIdRaw, eventIdRaw) {
    const operationId = requireUuid(operationIdRaw, 'operation id');
    const eventId = requireUuid(eventIdRaw, 'event id');
    const boundNow = boundOrThrow();
    const { event } = getJournalEvent(boundNow, operationId, eventId);
    if (typeof event.snapshotRef !== 'string'
      || !event.snapshotRef.endsWith(
        `/journal/snapshots/${event.sourceHash}.blob`)
      || event.snapshotRef.split('/').includes('..')) {
      throw err('JOURNAL_SNAPSHOT_REF_INVALID',
        'journal snapshot ref is outside the journal snapshots');
    }
    const bytes = readJournalSnapshot(boundNow, operationId, eventId);
    const maxBytes = LIMITS.maxSnapshotBytes;
    const truncated = bytes.length > maxBytes;
    const served = truncated ? bytes.subarray(0, maxBytes) : bytes;
    let text = null;
    try {
      text = decodeUtf8Strict(served, 'MALFORMED', 'journal snapshot');
    } catch {
      try {
        // A byte cut through a multibyte character fails strict decode of
        // the prefix even when the full snapshot is text: classify from
        // the full bytes, then serve the prefix lossily (the truncated
        // flag already declares the cut).
        decodeUtf8Strict(bytes, 'MALFORMED', 'journal snapshot');
        text = new TextDecoder().decode(served);
      } catch { text = null; }
    }
    const base = {
      operationId,
      eventId,
      snapshotRef: event.snapshotRef,
      sourceHash: event.sourceHash,
      truncated,
      bytes: bytes.length,
      servedBytes: served.length,
      maxBytes,
    };
    if (text === null) {
      return {
        ...base,
        contentType: 'application/octet-stream',
        encoding: 'base64',
        content: served.toString('base64'),
      };
    }
    // A truncated prefix is never served as JSON: cut mid-token it is not
    // parseable, whatever its first character suggests. Only an
    // untruncated document that actually parses earns application/json.
    let isJson = false;
    if (!truncated) {
      try { JSON.parse(text); isJson = true; } catch { isJson = false; }
    }
    return {
      ...base,
      contentType: isJson
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8',
      encoding: 'utf8',
      content: text,
    };
  }

  function captures({ limit, offset, order }) {
    const store = capturesOrThrow();
    const { items, malformed, truncated, scanTruncated } = listStoreDir(
      capturesDirAbs(), (id) => {
        try {
          const got = store.get(id);
          const summary = truncateSummary(
            got.record.summary, LIMITS.maxSummaryChars);
          return {
            id,
            status: 'proved',
            ownershipConfirmed: true,
            record: {
              kind: got.record.kind,
              revision: got.record.revision,
              category: got.record.category,
              title: got.record.title,
              summary: summary.value,
              summaryTruncated: summary.truncated,
              subjectId: got.record.subjectId,
              supersedes: got.record.supersedes,
              capturedAt: got.record.capturedAt,
              provenance: got.record.provenance,
            },
            scope: { areaIds: got.ownership.scope.areaIds },
            locator: got.locator,
          };
        } catch (e) {
          return {
            id,
            status: captureStatus(e),
            ownershipConfirmed: false,
            record: null,
            scope: null,
            locator: null,
            error: sanitizedErrorPayload(e),
          };
        }
      }, limit, offset, UUID_RE,
      { sortKey: (c) => c.record?.capturedAt, order });
    return { captures: items, malformed, truncated, scanTruncated };
  }

  // `GET /api/notes?q=&limit=`: the project's proven notes, newest first,
  // through the same core reader the CLI uses (createNoteStore). `q` keeps
  // the core's case-insensitive title/body/tag match; a blank query is a
  // malformed parameter, never a silent full list. `limit` bounds the page
  // (default 200, max 500) and `truncated` declares the cut. The body is
  // capped like artifact bodies (maxBodyChars) with `bodyTruncated` as the
  // sole truncation signal; malformed entries are surfaced, never dropped.
  // Read-only: no note is created, updated or adopted here.
  function notes(url) {
    const q = url.searchParams.get('q');
    if (q !== null && q.trim() === '') {
      throw err('INVALID_QUERY', 'q must be a nonblank search string');
    }
    const limit = boundedInt(url.searchParams.get('limit'),
      LIMITS.defaultListLimit,
      { min: 1, max: LIMITS.maxListLimit, label: 'limit' });
    const store = notesOrThrow();
    const { notes: listed, malformed } = q === null
      ? store.list() : store.search(q);
    const page = listed.slice(0, limit);
    return {
      notes: page.map(({ record, ownership }) => {
        const body = truncateString(record.body, LIMITS.maxBodyChars);
        return {
          id: record.id,
          title: record.title,
          body: body.value,
          bodyTruncated: body.truncated,
          tags: [...record.tags],
          createdAt: record.createdAt,
          scope: { areaIds: [...ownership.scope.areaIds] },
        };
      }),
      malformed: redactMalformedEntries(malformed),
      truncated: listed.length > page.length,
    };
  }

  function memory(url) {
    const log = url.searchParams.get('log');
    if (log === null || !MEMORY_LOGS.has(log)) {
      throw err('INVALID_QUERY',
        `memory requires ?log= (${[...MEMORY_LOGS].join(', ')})`);
    }
    const tail = boundedInt(url.searchParams.get('tail'),
      LIMITS.defaultListLimit, { min: 1, max: 1000, label: 'tail' });
    const archivesRaw = url.searchParams.get('archives');
    if (archivesRaw !== null && archivesRaw !== '0' && archivesRaw !== '1') {
      throw err('INVALID_QUERY', `archives must be '0' or '1'`);
    }
    const { entries, malformed, truncated, tail: servedTail } =
      readWorklog(ctx, log, { tail, archives: archivesRaw === '1' });
    return {
      log, entries, truncated, tail: servedTail,
      malformed: malformed.map((m) => ({
        file: `${log}.jsonl`, code: 'MALFORMED',
        line: redactSecretShapes(m.line) })),
    };
  }

  // Goals enriched with their linked tasks (task.goalIds -> goal.id)
  // and derived progress: total/done counts and a completion ratio.
  function goals() {
    const base = listGoals(ctx);
    base.malformed = base.malformed.map((m) => ({
      file: 'goals.jsonl', code: 'MALFORMED',
      line: redactSecretShapes(m.line) }));
    const taskDir = resolveInside(ctx.projectRoot,
      ctx.config.paths.tasks, 'paths.tasks');
    const linked = new Map();
    // planKey lives on plan membership, not reliably on the task record:
    // derive taskId -> plan key from the plans (BC-VI-020). Best-effort
    // enrichment: a broken plans dir degrades planKey to null rather
    // than failing the goals list; on multi-membership the last plan in
    // file order wins (nominal model is one plan per task; the record's
    // own planKey, when present, takes precedence below).
    const planKeyByTask = new Map();
    try {
      for (const p of listPlans(ctx).plans) {
        for (const t of p.tasks ?? []) {
          if (typeof t?.id === 'string') {
            planKeyByTask.set(t.id.toLowerCase(), p.key);
          }
        }
      }
    } catch { /* membership is best-effort enrichment only */ }
    const st = lstatOrNull(taskDir);
    if (st && !st.isSymbolicLink() && st.isDirectory()) {
      for (const name of fs.readdirSync(taskDir).sort()) {
        if (!name.endsWith('.json')) continue;
        const id = name.slice(0, -'.json'.length);
        if (!UUID_RE.test(id)) continue;
        let rec;
        try { rec = getTask(ctx, id); } catch { continue; }
        for (const gid of rec.goalIds ?? []) {
          if (typeof gid !== 'string') continue;
          if (!linked.has(gid)) linked.set(gid, []);
          linked.get(gid).push({
            id: rec.id, title: rec.title, state: rec.state,
            disposition: rec.disposition ?? null,
            priority: rec.priority ?? null, type: rec.type ?? null,
            planKey: rec.planKey
              ?? planKeyByTask.get(rec.id.toLowerCase()) ?? null,
          });
        }
      }
    }
    // Same finished definition as the plans breakdown (isFinishedPlanMember,
    // task 735): no second done/progress variant per API surface.
    base.goals = base.goals.map((g) => {
      const linkedTasks = linked.get(g.id) ?? [];
      const done = linkedTasks.filter(
        (tk) => isFinishedPlanMember(tk)).length;
      return {
        ...g,
        tasks: linkedTasks,
        taskCount: linkedTasks.length,
        tasksDone: done,
        progress: linkedTasks.length === 0 ? null
          : Math.round((done / linkedTasks.length) * 100),
      };
    });
    return base;
  }

  function metricsScan() {
    // 872: one session scan serves both the list summary and the usage
    // aggregate - the previous double read (sessions() summaries, then
    // getSession per item) is gone because the cached scan keeps the full
    // record beside its summary. The converted window mirrors the old
    // sessions({limit: maxListLimit}) page (malformed entries excluded).
    const scan = sessionsScan(undefined);
    const windowed = scan.items.slice(0, LIMITS.maxListLimit);
    const records = windowed.map((item) => item.record);
    const sessionsTruncated = scan.items.length > LIMITS.maxListLimit
      || scan.scanTruncated === true;
    const outcomes = outcomeMetrics(ctx);
    const sessionConsumption = {
      ...aggregateSessionUsage(records),
      // Same dual-flag honesty as the sessions list (BC-VD-010 P3-2):
      // a scan-capped directory makes the aggregate partial even when
      // the valid-record window fits in one page.
      sessionsTruncated,
    };
    /** @type {Record<string, any>} */
    const payload = {
      ...taskMetrics(ctx),
      outcomes,
      verifyRuns: verifyRunMetrics(ctx, { baseline: verifyTimingBaseline }),
      sessionConsumption,
    };
    // Surface usage (f1-progress-activity): same report as
    // `metrics --usage` (default window), derived only from already
    // recorded signals. Only when the CLI handed the catalog over.
    if (surfaceCatalog !== null) {
      payload.surfaceUsage = surfaceUsageReport(ctx, {
        catalog: surfaceCatalog,
      });
    }
    // Local retention signals (task dd8f1293): derived on read from
    // recorded state only, reusing the aggregates just computed above so
    // the extra work is one live-task scan plus the gate-decisions read.
    payload.retentionSignals = retentionSignals(ctx, {
      outcomes,
      sessionConsumption,
      ...(payload.surfaceUsage ? { surfaceUsage: payload.surfaceUsage } : {}),
    });
    return payload;
  }

  // Metrics inputs: the session store (consumption), the task store
  // (taskMetrics), the journal operations (outcome snapshots, one level
  // deep) and the outcomes worklog (live file + archive segments).
  function metrics() {
    const memoryAbs = memoryDirAbs();
    const specs = [
      { dir: tasksDirAbs(), exts: ['.json'] },
      { dir: sessionsDirAbs(ctx), exts: ['.json'] },
      { dir: journalOpsDirAbs(), depth: 1 },
      { dir: journalArchiveOpsDirAbs(), depth: 1 },
      { dir: memoryAbs, namePrefix: 'outcomes' },
      { dir: path.join(memoryAbs, 'archive'), namePrefix: 'outcomes' },
      { dir: resolveInside(stateRootAbs(), stateDirRel('verify-runs'),
        'verify runs'), exts: ['.json'] },
      { file: resolveInside(stateRootAbs(),
        stateDirRel('verify-commands.json'), 'verify store') },
      // Retention signals read the host-tagged gate-decision log (live +
      // archived segments): fold both into the cache fingerprint.
      { file: resolveInside(stateRootAbs(),
        stateDirRel('gate-decisions.jsonl'), 'gate decisions') },
      { dir: resolveInside(stateRootAbs(),
        stateDirRel('gate-decisions/archive'), 'gate decisions archive') },
    ];
    return scanCache.getOrCompute('metrics', fingerprint(specs), metricsScan);
  }

  function checklistSummary(c) {
    const title = truncateString(c.title, LIMITS.maxFieldChars);
    const counts = { pending: 0, pass: 0, fail: 0, na: 0 };
    const items = c.items.map((it) => {
      const text = truncateString(it.text ?? '', LIMITS.maxFieldChars);
      counts[it.status] = (counts[it.status] ?? 0) + 1;
      return {
        id: it.id, status: it.status,
        text: text.value, textTruncated: text.truncated,
        note: it.note ?? null,
      };
    });
    return {
      id: c.id, taskId: c.taskId,
      title: title.value, titleTruncated: title.truncated,
      revision: c.revision, createdAt: c.createdAt, updatedAt: c.updatedAt,
      items, counts,
    };
  }

  function checklists({ limit, offset, order }) {
    const dir = resolveInside(ctx.projectRoot,
      configRel(ctx, 'checklists'), 'checklists');
    const { items, malformed, truncated, scanTruncated } = listStoreDir(
      dir, (id) => checklistSummary(getChecklist(ctx, id)), limit, offset,
      UUID_RE, { sortKey: (c) => c.updatedAt ?? c.createdAt, order });
    return { checklists: items, malformed, truncated, scanTruncated };
  }

  function constitution() {
    return { constitution: getConstitution(ctx) };
  }

  function activeTask() {
    try {
      const { task: active, source } = getActiveTask(ctx);
      return { task: active ? taskSummary(active) : null, source };
    } catch (e) {
      return { task: null, source: null, error: sanitizedErrorPayload(e) };
    }
  }

  const reportsDirAbs = () =>
    resolveInside(ctx.projectRoot, ctx.config.paths.reports, 'paths.reports');

  function reports({ limit, offset, order }) {
    const out = { reports: [], malformed: [], foreignCount: 0,
      truncated: false, scanTruncated: false };
    const dir = reportsDirAbs();
    const st = lstatOrNull(dir);
    if (!st) return out;
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw err('INVALID_PATH', 'reports path is not a real directory');
    }
    const scanned = readDirBounded(dir, LIMITS.dirScanCap);
    out.scanTruncated = scanned.truncated;
    const names = [];
    // The reports dir legitimately co-hosts two writers: `report save`
    // snapshots (<stamp>-status.json, this endpoint's subject) and
    // kind=report artifacts (<uuid>.json via artifactDirRel), plus ad-hoc
    // evidence dumps agents drop there. Only *-status.json candidates are
    // snapshots; every other .json file is foreign noise counted in
    // foreignCount, never malformed. Malformed is reserved for real
    // corruption of an intended snapshot: a *-status.json entry that is
    // not a regular file, whose name fails REPORT_NAME_RE, or whose JSON
    // cannot be read. Non-.json entries stay outside the scan entirely.
    for (const entry of scanned.entries) {
      if (!entry.name.endsWith('.json')) continue;
      const isStatusName = entry.name.endsWith('-status.json');
      if (!entry.isFile() || entry.isSymbolicLink()) {
        if (isStatusName) {
          out.malformed.push({ file: entry.name, error: {
            code: 'INVALID_PATH',
            message: 'report entry is not a regular file' } });
        } else {
          out.foreignCount += 1;
        }
        continue;
      }
      if (!isStatusName) {
        out.foreignCount += 1;
        continue;
      }
      if (!isReportName(entry.name)) {
        out.malformed.push({ file: entry.name, error: {
          code: 'MALFORMED_NAME',
          message: 'report filename does not match <stamp>-status.json' } });
        continue;
      }
      try {
        readJsonFile(path.join(dir, entry.name), 'report file',
          loadLimits().maxDocumentBytes);
      } catch (e) {
        out.malformed.push({ file: entry.name,
          error: sanitizedErrorPayload(e) });
        continue;
      }
      names.push(entry.name);
    }
    names.sort();
    // The stamp prefix is a canonical instant in fixed-width form, so
    // name order IS chronological by construction (504): desc (newest
    // first) is the declared default (BC-VI-012); asc reverses it.
    if (order !== 'asc') names.reverse();
    out.reports = names.slice(offset, offset + limit);
    if (offset + out.reports.length < names.length) out.truncated = true;
    return out;
  }

  function report(name) {
    if (!isReportName(name)) {
      throw err('INVALID_VALUE',
        'report name must match <stamp>-status.json');
    }
    const abs = resolveInside(reportsDirAbs(), name, 'report file');
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      throw err('NOT_FOUND', `report '${name}' not found`);
    }
    return {
      name,
      report: readJsonFile(abs, 'report file', loadLimits().maxDocumentBytes),
    };
  }

  const approvalsDirAbs = () =>
    resolveInside(ctx.projectRoot,
      `${ctx.config.paths.decisions}/approvals`, 'approvals');

  const SHA_RE = /^[0-9a-f]{64}$/;

  // 872: sessions are polled every 10 s by SessionsView/DomainsView; the
  // full-store scan is coalesced in the scan cache (directory fingerprint
  // + TTL) and every page/order is sliced from it. Each entry keeps the
  // summary next to the full record so metrics() reuses the same read
  // instead of parsing every session file a second time.
  const sessionsSpec = () => ({ dir: sessionsDirAbs(ctx), exts: ['.json'] });
  function sessionsScan(order) {
    return scanCache.getOrCompute(
      `sessions:${order ?? 'default'}`,
      fingerprint([sessionsSpec()]),
      () => listStoreDir(
        sessionsDirAbs(ctx),
        (id) => {
          const s = getSession(ctx, id);
          return {
            id: s.id,
            summary: {
              id: s.id, taskId: s.taskId, limit: s.limit, used: s.used,
              revision: s.revision, createdAt: s.createdAt,
              updatedAt: s.updatedAt, events: s.events.length,
            },
            record: s,
          };
        }, undefined, undefined, UUID_RE,
        { sortKey: (x) => x.summary.updatedAt ?? x.summary.createdAt, order }));
  }

  function sessions({ limit, offset, order }) {
    const scan = sessionsScan(order);
    const off = offset ?? 0;
    const lim = limit ?? scan.items.length;
    const page = scan.items.slice(off, off + lim);
    return {
      sessions: page.map((item) => ({ ...item.summary })),
      malformed: scan.malformed,
      truncated: off + page.length < scan.items.length,
      scanTruncated: scan.scanTruncated === true,
    };
  }

  function session(id) {
    const s = getSession(ctx, requireUuid(id, 'session id'));
    let taskInfo = null;
    try {
      const t = getTask(ctx, s.taskId);
      taskInfo = {
        id: t.id,
        title: truncateString(t.title, 256).value,
        state: t.state,
        revision: t.revision,
        scope: Array.isArray(t.scope) ? t.scope : [],
        planKey: t.planKey ?? null,
        specId: t.specId ?? null,
        designId: t.designId ?? null,
        goalIds: Array.isArray(t.goalIds) ? t.goalIds : [],
      };
    } catch {
      taskInfo = null;
    }
    const remaining = Math.max(0, s.limit - s.used);
    const pct = s.limit > 0 ? Math.min(100, Math.round((s.used / s.limit) * 100)) : 0;
    // Self-reported token accounting, separated by posture exactly like
    // the core tokenUsageSummary (task 287/704): `reported` keeps its
    // historical key but counts declared-posture tokens only, so
    // remaining/percent track the declared budget and an estimated event
    // never loads it nor is presented as declared. Legacy events without
    // a stated posture imply declared (with tokens) or unavailable
    // (without); percent stays null when no tokenLimit was declared.
    const declared = { prompt: 0, completion: 0, total: 0, events: 0 };
    const estimated = { prompt: 0, completion: 0, total: 0, events: 0 };
    let unavailableEvents = 0;
    for (const ev of s.events) {
      const posture = ev.tokenPosture !== undefined
        ? ev.tokenPosture
        : (ev.tokens ? 'declared' : 'unavailable');
      const bucket = posture === 'declared' && ev.tokens ? declared
        : posture === 'estimated' && ev.tokens ? estimated
        : null;
      if (bucket === null) {
        unavailableEvents += 1;
        continue;
      }
      bucket.prompt += ev.tokens.prompt;
      bucket.completion += ev.tokens.completion;
      bucket.total += ev.tokens.total;
      bucket.events += 1;
    }
    const reported = declared.total;
    const tokenPosture = declared.events > 0 && estimated.events > 0
      ? 'mixed'
      : declared.events > 0 ? 'declared'
      : estimated.events > 0 ? 'estimated'
      : 'unavailable';
    const tokenLimit = s.tokenLimit ?? null;
    const tokenPct = tokenLimit === null || tokenLimit === 0
      ? null : Math.min(100, Math.round((reported / tokenLimit) * 100));
    return {
      session: s,
      resumeContext: {
        task: taskInfo,
        budget: { used: s.used, limit: s.limit, remaining, percent: pct },
        tokenUsage: {
          reported,
          declared,
          estimated,
          unavailableEvents,
          posture: tokenPosture,
          limit: tokenLimit,
          remaining: tokenLimit === null
            ? null : Math.max(0, tokenLimit - reported),
          percent: tokenPct,
          measures: loadLimits().tokenMeasures,
        },
        lastEvent: s.events.length > 0 ? s.events[s.events.length - 1] : null,
        resumeCommand: `scopegrain session resume --project . ${s.id}`,
      },
    };
  }

  // Stored approval records carry no top-level `specId` or `answers`:
  // answers live in `history` (history[0] is the `created` event; every
  // later entry is an `answered` event with actor/answer/comment), and a
  // spec binding exists only when the target is a spec artifact.
  const approvalAnswered = (a) => (Array.isArray(a.history)
    ? a.history.filter((h) => h && h.event === 'answered')
    : []);
  const approvalSpecId = (a) => (a.target?.kind === 'artifact'
    && a.target?.artifactKind === 'spec' ? a.target.id : null);

  // 872: approvals poll every 10 s (ApprovalsView/DomainsView); wrap the
  // full-store scan in the same scan cache so an unchanged store serves
  // repeated polls without re-reading every JSON record. Pages are sliced
  // from the cached sorted list; shapes are unchanged.
  const approvalsSpec = () => ({ dir: approvalsDirAbs(), exts: ['.json'] });
  function approvalsScan(order) {
    return scanCache.getOrCompute(
      `approvals:${order ?? 'default'}`,
      fingerprint([approvalsSpec()]),
      () => listStoreDir(
        approvalsDirAbs(),
        (id) => {
          const a = getApproval(ctx, id);
          const answered = approvalAnswered(a);
          return {
            id: a.id,
            summary: {
              id: a.id, status: a.status,
              target: a.target,
              specId: approvalSpecId(a),
              revision: a.revision,
              createdAt: a.createdAt, updatedAt: a.updatedAt,
              // `answers` stays the numeric count for existing list
              // consumers; `answersCount` is the same honest derived count.
              answers: answered.length,
              answersCount: answered.length,
            },
            record: a,
          };
        }, undefined, undefined, SHA_RE,
        { sortKey: (x) => x.summary.updatedAt ?? x.summary.createdAt, order }));
  }

  function approvals({ limit, offset, order }) {
    const scan = approvalsScan(order);
    const off = offset ?? 0;
    const lim = limit ?? scan.items.length;
    const page = scan.items.slice(off, off + lim);
    // Aggregate decision-checkpoint telemetry rides along additively with
    // the list (same records, already parsed by the scan cache): local,
    // aggregate-only, no actors/comments/target content copied out.
    const telemetry = summarizeApprovalTelemetry(
      scan.items.map((item) => item.record),
      {
        malformed: scan.malformed.length,
        truncated: scan.scanTruncated === true,
        nowMs: Date.now(),
      });
    return {
      approvals: page.map((item) => ({ ...item.summary })),
      malformed: scan.malformed,
      truncated: off + page.length < scan.items.length,
      scanTruncated: scan.scanTruncated === true,
      telemetry,
    };
  }

  function approval(id) {
    if (!SHA_RE.test(id)) {
      throw err('INVALID_ID', 'approval id must be a sha256 digest');
    }
    const a = getApproval(ctx, id);
    const answered = approvalAnswered(a);
    return { approval: { ...a,
      specId: approvalSpecId(a),
      answers: answered,
      answersCount: answered.length,
    } };
  }

  // Manifest dependency keys surfaced verbatim so the viewer can render
  // bindings (e.g. command -> prompts) without re-reading the catalog.
  const CATALOG_DEP_KEYS = Object.freeze(
    ['agents', 'skills', 'rules', 'references', 'prompts', 'mcps']);

  function catalog() {
    const c = loadWorkspaceCatalog(ctx);
    const byKind = {};
    const totals = {};
    let dropped = 0;
    for (const e of c.entries ?? []) {
      totals[e.kind] = (totals[e.kind] ?? 0) + 1;
      const list = byKind[e.kind] ?? (byKind[e.kind] = []);
      if (list.length >= LIMITS.maxListLimit) {
        dropped += 1;
        continue;
      }
      const desc = truncateString(e.description ?? '', LIMITS.maxFieldChars);
      const item = { id: e.id, description: desc.value, path: e.path ?? null };
      if (Array.isArray(e.modes)) item.modes = e.modes;
      for (const dk of CATALOG_DEP_KEYS) {
        if (Array.isArray(e[dk]) && e[dk].length > 0) item[dk] = e[dk];
      }
      list.push(item);
    }
    return { catalog: { counts: totals, entries: byKind,
      truncated: dropped > 0 || null, aliases: c.aliases ?? {} } };
  }

  // Rules index: every `kind=rule` entry (canonical + mounted + local
  // overlay) with the lifecycle metadata hydrated from its own bytes.
  // `getResource` re-hashes pinned content before parsing frontmatter —
  // an entry that fails closed at serve time (meta parse or hash
  // re-check) can never fabricate a status: it lands in `malformed`
  // with its code instead.
  function rulesIndex() {
    const c = loadWorkspaceCatalog(ctx);
    const items = [];
    const malformed = [];
    let dropped = 0;
    for (const e of c.entries ?? []) {
      if (e.kind !== 'rule') continue;
      if (items.length >= LIMITS.maxListLimit) {
        dropped += 1;
        continue;
      }
      try {
        const r = getResource('rule', e.id, { catalog: c });
        const meta = r.meta ?? {};
        items.push({
          id: e.id,
          status: meta.status ?? null,
          origin: meta.origin?.source ?? null,
          category: meta.category ?? null,
          activation: meta.activation ?? null,
          enforcement: meta.enforcement ?? null,
          path: e.path ?? null,
          ...(e.overlay === 'local' ? { overlay: 'local' } : {}),
        });
      } catch (ex) {
        malformed.push({ id: e.id, code: ex?.code ?? 'INTERNAL' });
      }
    }
    return { rules: { items,
      truncated: dropped > 0 || null,
      malformed: malformed.length > 0 ? malformed : null } };
  }

  const CATALOG_ID_RE = /^[a-z0-9][a-z0-9-]{0,120}$/;

  // Alias-aware entry resolution shared by the read and write paths: the
  // canonical id wins; otherwise a same-kind alias resolves to its target.
  function catalogDocEntry(c, kind, id) {
    const entries = c.entries ?? [];
    let entry = entries.find((e) => e.kind === kind && e.id === id);
    if (!entry) {
      const alias = (c.aliases ?? []).find(
        (a) => a.kind === kind && a.id === id && a.target);
      if (alias) {
        entry = entries.find(
          (e) => e.kind === kind && e.id === alias.target);
      }
    }
    return entry ?? null;
  }

  const catalogConfigDir = () => (ctx.configDir === '.'
    ? ctx.projectRoot
    : resolveInside(ctx.projectRoot, ctx.configDir, 'config directory'));

  // Body of a catalog entry's projected file (configDir/<entry.path>). The
  // served bytes are the hash-pinned projection, not the canonical source.
  // `writable` reports whether this server accepts the PUT channel for the
  // doc right now: write opt-in plus a pinned sha256 the client can CAS
  // against (legacy unpinned snapshots stay read-only).
  // Locale variant of a catalog doc lives in the canonical source tree,
  // not in the projection: resources/i18n/<locale>/<entry.path>. The
  // projected (hash-pinned) English file stays the writable canonical;
  // variants are read-only display copies. Falling back to the canonical
  // English projection is explicit via doc.locale.
  const LOCALE_DOC_RE = /^[a-z]{2}$/;

  function catalogDoc(kind, id, locale) {
    if (!CATALOG_ID_RE.test(id)) {
      throw err('INVALID_ID', 'catalog entry id must be a lowercase slug');
    }
    const c = loadWorkspaceCatalog(ctx);
    const entry = catalogDocEntry(c, kind, id);
    if (!entry?.path) {
      throw err('NOT_FOUND', `catalog entry not found: ${kind}/${id}`);
    }
    const ov = c.overridesByKey?.get(`${entry.kind}/${entry.id}`.toLowerCase())
      ?? null;
    const configDir = catalogConfigDir();
    let file = resolveInside(configDir, ov ? ov.overridePath : entry.path, 'catalog doc');
    let servedLocale = 'en';
    if (!ov && LOCALE_DOC_RE.test(locale ?? '') && locale !== 'en') {
      // Translation bodies live in the harness installation (or a project
      // that vendors resources/i18n). Resolve against installRoot first;
      // the project root is only a fallback, never the sole source.
      const rel = `resources/i18n/${locale}/${entry.path}`;
      const roots = [installRoot];
      const resolvedProject = path.resolve(ctx.projectRoot);
      if (resolvedProject !== path.resolve(installRoot)) {
        roots.push(ctx.projectRoot);
      }
      for (const root of roots) {
        let variant;
        try {
          variant = resolveInside(root, rel, 'catalog doc locale');
        } catch {
          continue;
        }
        const vst = lstatOrNull(variant);
        if (vst && !vst.isSymbolicLink() && vst.isFile()) {
          file = variant;
          servedLocale = locale;
          break;
        }
      }
    }
    const st = lstatOrNull(file);
    if (!st) {
      return { doc: null,
        entry: { kind, id: entry.id, path: entry.path } };
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw err('SYMLINK_REJECTED',
        `catalog doc may not be a link: ${kind}/${id}`);
    }
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    const text = decodeUtf8Strict(
      limited.content, 'MALFORMED', 'catalog doc');
    const cut = truncateString(text, LIMITS.maxBodyChars);
    return {
      doc: {
        kind, id: entry.id,
        path: ov ? ov.overridePath : entry.path,
        sha256: ov ? ov.sha256 : (entry.sha256 ?? null),
        ...(ov ? { overlay: 'override', overriddenFrom: entry.path } : {}),
        locale: servedLocale,
        writable: !ov && servedLocale === 'en' && allowWrite
          && typeof entry.sha256 === 'string',
        body: cut.value,
        truncated: cut.truncated || limited.exceeded || null,
        bytes: st.size,
        updatedAt: st.mtime.toISOString(),
      },
    };
  }

  // Bounded catalog-doc mutation — reachable only when the server was
  // started with the write opt-in (view --allow-write → allowWrite).
  //
  // NOT journaled, by design: the owned-record journal
  // (applyJournaledRecordUpdate) covers workspace records authorized by
  // area scope — tasks, captures, the workspace descriptor — and requires
  // an enrolled workspace binding. A catalog projection under configDir is
  // a harness-owned generated file, not an area-scoped record, and this
  // endpoint must also answer on unenrolled projects where no binding
  // exists. The honest boundary is therefore the snapshot's own integrity
  // model: the write is atomic (exclusive temp + fsync + rename), CAS
  // checked against live bytes, and the manifest pin is updated so the
  // snapshot stays internally consistent. A later `update` still reports
  // the file as diverged from the install catalog — edits are never
  // silently reverted; `update --reconcile` is the owner's explicit
  // revert.
  const CATALOG_DOC_WRITE_KEYS = new Set(['content', 'expectedSha256']);

  // Handout for the PUT gate (BAJA-1): the token only exists when the
  // write opt-in is on; without it this is the same typed refusal the
  // PUT itself answers.
  function writeTokenHandout() {
    if (!allowWrite && !allowConfigWrite && !allowDataWrite
        && !allowGlobalConfigWrite) {
      throw err('WRITE_DISABLED',
        'writes require an opt-in (--allow-write, --allow-config-write, '
        + '--allow-data-write or --allow-global-config-write)');
    }
    return { writeToken };
  }

  function catalogDocWrite(kind, id, body) {
    if (!allowWrite) {
      throw err('WRITE_DISABLED',
        'catalog doc writes require the write opt-in (--allow-write)');
    }
    if (!CATALOG_ID_RE.test(id)) {
      throw err('INVALID_ID', 'catalog entry id must be a lowercase slug');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw err('INVALID_BODY', 'catalog doc write requires a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (!CATALOG_DOC_WRITE_KEYS.has(key)) {
        throw err('INVALID_BODY',
          `catalog doc write has unknown key '${key}'`);
      }
    }
    if (typeof body.content !== 'string') {
      throw err('INVALID_BODY', 'catalog doc write requires content: string');
    }
    if (typeof body.expectedSha256 !== 'string'
        || !SHA_RE.test(body.expectedSha256)) {
      throw err('INVALID_BODY',
        'expectedSha256 must be a sha256 hex digest');
    }
    // Same byte cap the read path enforces on documents.
    const content = Buffer.from(body.content, 'utf8');
    if (content.length > loadLimits().maxDocumentBytes) {
      throw err('DOCUMENT_TOO_LARGE',
        'catalog doc content exceeds document limit');
    }
    const c = loadWorkspaceCatalog(ctx);
    const entry = catalogDocEntry(c, kind, id);
    if (!entry?.path) {
      throw err('NOT_FOUND', `catalog entry not found: ${kind}/${id}`);
    }
    if (c.overridesByKey?.has(`${entry.kind}/${entry.id}`.toLowerCase())) {
      throw err('WRITE_CONFLICT',
        `catalog doc is served from a local override and is read-only: ${kind}/${id}`);
    }
    const configDir = catalogConfigDir();
    const file = resolveInside(configDir, entry.path, 'catalog doc');
    const st = lstatOrNull(file);
    if (!st) {
      throw err('NOT_FOUND',
        `catalog doc not found on disk: ${kind}/${id}`);
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw err('SYMLINK_REJECTED',
        `catalog doc may not be a link: ${kind}/${id}`);
    }
    // CAS: the live bytes must hash to expectedSha256. On a verified V2
    // snapshot this equals the pin, but the check still matters — another
    // writer can land between the catalog load above and the rename.
    const limited = readFileLimited(file, loadLimits().maxDocumentBytes);
    if (limited.exceeded) {
      throw err('DOCUMENT_TOO_LARGE',
        'catalog doc exceeds document limit');
    }
    const currentSha = crypto.createHash('sha256')
      .update(limited.content).digest('hex');
    if (currentSha !== body.expectedSha256.toLowerCase()) {
      throw err('WRITE_CONFLICT',
        `catalog doc changed since the read: ${kind}/${id} — reload and retry`);
    }
    const newSha = crypto.createHash('sha256').update(content).digest('hex');
    // Re-lstat immediately before replacing to narrow the symlink-swap
    // window; the residual TOCTOU caveat is the one already documented for
    // reads.
    const before = lstatOrNull(file);
    if (!before || before.isSymbolicLink() || !before.isFile()) {
      throw err('WRITE_CONFLICT',
        `catalog doc changed since the read: ${kind}/${id} — reload and retry`);
    }
    // Atomic replace: exclusive temp in the same directory (same volume as
    // the rename target), fsync, then rename. A failed write removes only
    // the temp we own.
    const tmp = `${file}.tmp-${crypto.randomBytes(8).toString('hex')}`;
    writeFileExclusive(tmp, content);
    try {
      renameSyncWithRetry(tmp, file);
    } catch (e) {
      removeIfExists(tmp);
      throw err('WRITE_FAILED',
        `catalog doc rename failed: ${kind}/${id} (${e.code ?? e})`);
    }
    // Pin update: snapshot entries live in catalog.json, mounted bundle
    // entries in mounted-catalog.json. The manifest is fresh-read NOW (it
    // may have changed since the catalog load), exactly one entry's sha256
    // is updated, and the manifest is replaced atomically. If the pin
    // cannot be updated, the pre-edit bytes are restored best-effort so
    // file and manifest never sit diverged longer than needed — and any
    // residual divergence is reported, never hidden.
    const manifestAbs = resolveInside(configDir,
      entry.bundle ? 'mounted-catalog.json' : 'catalog.json',
      'catalog manifest');
    try {
      const manifest = readJsonFile(manifestAbs, 'catalog manifest');
      if (manifest === null || typeof manifest !== 'object'
          || Array.isArray(manifest) || !Array.isArray(manifest.entries)) {
        throw err('CATALOG_MALFORMED', 'catalog manifest lost its entries');
      }
      const target = manifest.entries.find(
        (e) => e && e.kind === entry.kind && e.id === entry.id);
      if (!target) {
        throw err('WRITE_PIN_FAILED',
          `catalog manifest no longer lists ${entry.kind}/${entry.id}`);
      }
      target.sha256 = newSha;
      const mtmp =
        `${manifestAbs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
      writeFileExclusive(mtmp,
        Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
      try {
        renameSyncWithRetry(mtmp, manifestAbs);
      } catch (e) {
        removeIfExists(mtmp);
        throw e;
      }
    } catch (pinErr) {
      let rolledBack = false;
      try {
        const rtmp = `${file}.tmp-${crypto.randomBytes(8).toString('hex')}`;
        writeFileExclusive(rtmp, limited.content);
        renameSyncWithRetry(rtmp, file);
        rolledBack = true;
      } catch { /* best effort: residual divergence is reported below */ }
      const base = pinErr && typeof pinErr.message === 'string'
        ? pinErr.message : 'pin update failed';
      throw err('WRITE_PIN_FAILED',
        `${base}; file rollback ${rolledBack ? 'applied'
          : 'FAILED — the edit is still on disk'} `
        + '(recover with `update --reconcile`)');
    }
    return {
      kind, id: entry.id, path: entry.path, sha256: newSha, applied: true,
    };
  }

  // Governed project-config editing (f3-project-settings). The route is
  // one PUT with a CLOSED body: {field, value} previews (dry run) and
  // {field, value, expectedDigest} applies under CAS. The field catalog,
  // validation, backup and atomic write live in core/config-edit.mjs;
  // this facade only bounds the envelope and gates the opt-in.
  const CONFIG_WRITE_KEYS = new Set(['field', 'value', 'expectedDigest']);

  function configState() {
    const view = configEditCatalog(ctx);
    return { config: { ...view, writable: allowConfigWrite } };
  }

  function configWrite(body) {
    if (!allowConfigWrite) {
      throw err('WRITE_DISABLED',
        'config writes require the opt-in (view --allow-config-write)');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw err('INVALID_BODY', 'config write requires a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (!CONFIG_WRITE_KEYS.has(key)) {
        throw err('INVALID_BODY', `config write has unknown key '${key}'`);
      }
    }
    if (!Object.hasOwn(body, 'field') || !Object.hasOwn(body, 'value')) {
      throw err('INVALID_BODY', 'config write requires field and value');
    }
    // No expectedDigest = preview (the same closed shape minus the CAS
    // token); with it, the edit is applied only if the file still hashes
    // to that digest.
    if (body.expectedDigest === undefined) {
      return { ...prepareConfigEdit(ctx,
        { field: body.field, value: body.value }), writable: true };
    }
    if (typeof body.expectedDigest !== 'string') {
      throw err('INVALID_BODY', 'expectedDigest must be a sha256 hex digest');
    }
    return applyConfigEdit(ctx, {
      field: body.field, value: body.value,
      expectedDigest: body.expectedDigest,
    });
  }

  // Governed manual data editing (f3-project-data-edit). Same one-PUT shape
  // as the config editor: a CLOSED body {field, target?, value} previews
  // (dry run) and the same body plus ONE CAS token applies -
  // expectedDigest for context.md/the superseding note, expectedRevision for
  // task fields. The catalog, per-field validators and mechanisms live in
  // core/data-edit.mjs; this facade only bounds the envelope and gates the
  // opt-in.
  const DATA_WRITE_KEYS = new Set(
    ['field', 'target', 'value', 'expectedDigest', 'expectedRevision']);

  // 878 (W-04): an unreadable owner context.md (invalid UTF-8, oversized,
  // symlink or non-file) used to fail the whole GET /api/data with 422,
  // hiding the note/task editors too. Degrade per field instead: only the
  // context-md field carries the read error; every other catalog field
  // stays operative. Writes to context-md still fail through the core
  // validator (render/preview/apply unchanged).
  const CONTEXT_READ_ERROR_CODES = new Set([
    'MALFORMED_UTF8', 'DOCUMENT_TOO_LARGE', 'SYMLINK_REJECTED', 'DATA_NOT_FILE',
  ]);

  function degradedDataCatalog(errorPayload) {
    const contextRel = configRel(ctx, 'context.md');
    let exists = false;
    let bytes = 0;
    try {
      const st = lstatOrNull(resolveInside(ctx.projectRoot, contextRel,
        'context.md'));
      if (st) {
        exists = true;
        if (st.isFile() && !st.isSymbolicLink()) bytes = st.size;
      }
    } catch { /* existence is best-effort metadata only */ }
    const fields = DATA_EDIT_FIELDS.map((spec) => {
      const base = {
        id: spec.id,
        target: spec.target ?? 'none',
        mechanism: spec.mechanism,
        kind: spec.kind,
      };
      if (spec.options) base.options = [...spec.options];
      if (spec.nullable) base.nullable = true;
      if (spec.keys) {
        base.keys = spec.keys.map((k) => ({
          id: k.id, kind: k.kind,
          ...(k.options ? { options: [...k.options] } : {}),
          ...(k.nullable ? { nullable: true } : {}),
        }));
      }
      if (spec.id === 'context-md') {
        base.path = contextRel;
        base.maxBytes = loadLimits().maxDocumentBytes;
        base.current = {
          exists,
          bytes,
          digest: null,
          content: '',
          error: errorPayload,
        };
      }
      return base;
    });
    return {
      fields,
      excluded: DATA_EDIT_EXCLUDED.map((entry) => ({ ...entry })),
    };
  }

  function dataState() {
    let dataCatalog;
    try {
      dataCatalog = dataEditCatalog(ctx);
    } catch (e) {
      const payload = sanitizedErrorPayload(e);
      if (!CONTEXT_READ_ERROR_CODES.has(payload.code)) throw e;
      dataCatalog = degradedDataCatalog(payload);
    }
    return { data: { ...dataCatalog, writable: allowDataWrite } };
  }

  function dataWrite(body) {
    if (!allowDataWrite) {
      throw err('WRITE_DISABLED',
        'data writes require the opt-in (view --allow-data-write)');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw err('INVALID_BODY', 'data write requires a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (!DATA_WRITE_KEYS.has(key)) {
        throw err('INVALID_BODY', `data write has unknown key '${key}'`);
      }
    }
    if (!Object.hasOwn(body, 'field') || !Object.hasOwn(body, 'value')) {
      throw err('INVALID_BODY', 'data write requires field and value');
    }
    if (body.expectedDigest !== undefined
        && body.expectedRevision !== undefined) {
      throw err('INVALID_BODY',
        'data write takes one CAS token: expectedDigest or expectedRevision');
    }
    if (body.expectedDigest === undefined
        && body.expectedRevision === undefined) {
      return {
        ...prepareDataEdit(ctx, {
          field: body.field, target: body.target, value: body.value,
        }),
        writable: true,
      };
    }
    return applyDataEdit(ctx, {
      field: body.field, target: body.target, value: body.value,
      expectedDigest: body.expectedDigest,
      expectedRevision: body.expectedRevision,
    });
  }

  // Governed global user-config editing (f3-global-settings). Same closed
  // one-PUT envelope as the project config editor, but this channel only
  // touches the user-level onboarding defaults (~/.config/scopegrain or
  // SCOPEGRAIN_USER_CONFIG): workspace config files are never read or
  // written here. The catalog, validators and atomic CAS write live in
  // core/global-config-edit.mjs.
  const GLOBAL_CONFIG_WRITE_KEYS = new Set(
    ['field', 'value', 'expectedDigest']);

  function globalConfigState() {
    const view = globalConfigEditCatalog(userEnv);
    return {
      globalConfig: { ...view, writable: allowGlobalConfigWrite },
    };
  }

  function globalConfigWrite(body) {
    if (!allowGlobalConfigWrite) {
      throw err('WRITE_DISABLED',
        'global config writes require the opt-in '
        + '(view --allow-global-config-write)');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw err('INVALID_BODY',
        'global config write requires a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (!GLOBAL_CONFIG_WRITE_KEYS.has(key)) {
        throw err('INVALID_BODY',
          `global config write has unknown key '${key}'`);
      }
    }
    if (!Object.hasOwn(body, 'field') || !Object.hasOwn(body, 'value')) {
      throw err('INVALID_BODY',
        'global config write requires field and value');
    }
    if (body.expectedDigest === undefined) {
      return {
        ...prepareGlobalConfigEdit(
          { field: body.field, value: body.value }, { env: userEnv }),
        writable: true,
      };
    }
    if (typeof body.expectedDigest !== 'string') {
      throw err('INVALID_BODY',
        'expectedDigest must be a sha256 hex digest');
    }
    const stateAbs = resolveInside(
      ctx.projectRoot, ctx.config.paths.state, 'paths.state');
    return applyGlobalConfigEdit({
      field: body.field, value: body.value,
      expectedDigest: body.expectedDigest,
    }, {
      env: userEnv,
      backupDir: path.join(stateAbs, 'global-config-backups'),
      backupBase: ctx.projectRoot,
    });
  }

  function verifyCommands() {
    try {
      const { store, commands } = listVerifyCommands(ctx);
      const page = commands.slice(0, LIMITS.maxListLimit);
      return { store, commands: page, malformed: [],
        truncated: commands.length > page.length };
    } catch (e) {
      if (!e || e.code !== 'VERIFY_STORE_MALFORMED') throw e;
      // Salvage pass (BC-VI-006 inverse case): one invalid entry must not
      // tank the whole section — surface invalid entries as malformed and
      // keep the valid commands readable.
      const store = verifyStoreRel(ctx);
      const malformed = [];
      const commands = [];
      try {
        // 366 (3): bounded re-read with the same discipline as the core
        // store reader (readStoreDoc): refuse links/non-files, cap bytes
        // at the document limit, strict UTF-8 — never an unbounded
        // readFileSync that would follow a swapped-in link.
        const abs = resolveInside(stateRootAbs(), store, 'verify store');
        const st = lstatOrNull(abs);
        if (!st || st.isSymbolicLink() || !st.isFile()) {
          throw err('SYMLINK_REJECTED',
            'verify store must be a regular file, never a link');
        }
        const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (limited.exceeded) {
          throw err('DOCUMENT_TOO_LARGE',
            'verify store exceeds document limit');
        }
        const raw = JSON.parse(decodeUtf8Strict(
          limited.content, 'VERIFY_STORE_MALFORMED', 'verify store'));
        if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)
            && Array.isArray(raw.commands)) {
          // Envelope violations surface as their own malformed entry while
          // per-record salvage continues (schema, unknown keys, oversize).
          const envelopeIssues = [];
          if (raw.schemaVersion !== 1) {
            envelopeIssues.push('schemaVersion is not 1');
          }
          for (const k of Object.keys(raw)) {
            if (k !== 'schemaVersion' && k !== 'commands') {
              envelopeIssues.push(`unknown key '${k}'`);
            }
          }
          if (raw.commands.length > MAX_COMMANDS) {
            envelopeIssues.push(
              `commands exceeds ${MAX_COMMANDS} entries (${raw.commands.length})`);
          }
          if (envelopeIssues.length > 0) {
            malformed.push({ file: store, error: {
              code: 'VERIFY_STORE_MALFORMED',
              message: redactSecretShapes(
                `verify store envelope invalid: ${envelopeIssues.join('; ')}`) } });
          }
          const seen = new Set();
          for (const rec of raw.commands) {
            try {
              validateCommandRecord(rec);
              if (seen.has(rec.id)) {
                throw err('VERIFY_STORE_MALFORMED',
                  `duplicate command id '${rec.id}'`);
              }
              seen.add(rec.id);
              commands.push({ ...rec, argv: [...rec.argv] });
            } catch (ex) {
              malformed.push({ file: store,
                id: typeof rec?.id === 'string' ? rec.id : null,
                error: sanitizedErrorPayload(ex) });
            }
          }
        } else {
          malformed.push({ file: store, error: sanitizedErrorPayload(e) });
        }
      } catch (ex) {
        // Bounded-read refusals (link/oversize/non-UTF8) carry their own
        // TaskError codes; a plain JSON SyntaxError keeps the original
        // VERIFY_STORE_MALFORMED payload instead of an INTERNAL stub.
        const payload = ex && typeof ex === 'object'
          && typeof ex.code === 'string'
          ? sanitizedErrorPayload(ex) : sanitizedErrorPayload(e);
        malformed.push({ file: store, error: payload });
      }
      // 366 (3): salvage never returns more than the core store cap,
      // however many valid records a hand-edited oversize store holds.
      const page = commands.slice(0, MAX_COMMANDS);
      return { store, commands: page, malformed,
        truncated: commands.length > page.length };
    }
  }

  function vantadb() {
    // Status reads the vantadb config plus one bounded pending page; the
    // pending scan is the dominant cost, so cache the combined payload on
    // the same journal fingerprint as journalPending plus the config file.
    const specs = [
      { dir: journalOpsDirAbs(), depth: 2 },
      { dir: journalOutboxDirAbs(), exts: ['.json'] },
      { file: journalHeadAbs() },
      { file: resolveInside(ctx.projectRoot,
        configRel(ctx, 'vantadb.json'), 'vantadb config') },
    ];
    try {
      return scanCache.getOrCompute('vantadb', fingerprint(specs), () => {
        let boundNow = null;
        try {
          boundNow = boundOrThrow();
        } catch { /* unenrolled workspace: status still reports config */ }
        return { vantadb: vantaDBStatus({ ctx, bound: boundNow }) };
      });
    } catch (e) {
      return { vantadb: { configured: false,
        error: sanitizedErrorPayload(e) } };
    }
  }

  function workflow() {
    return { workflow: loadPolicy() };
  }

  // `GET /api/repo`: read-only GitHub status (PRs, issues, workflow runs,
  // aggregate). The limit is the only input; it is bounded here and again
  // in the core reader, and no write verb exists on this route.
  function repo(url) {
    const limit = boundedInt(url.searchParams.get('limit'), GH_LIMIT_DEFAULT,
      { min: 1, max: GH_LIMIT_MAX, label: 'limit' });
    return repoStatusImpl(ctx, { limit });
  }

  // `GET /api/graph/files`: the Meta -> Plan -> Task graph crossed with
  // the structure index and the recorded file paths — what each node
  // touches or promises to touch. File impact sources are declared
  // (task.scope regions, steps[].files) and recorded (progress/activity
  // `files` per taskId). Every path is resolved against the structure
  // index tuples [rel,lang,bytes,lines,...]; a path absent from the
  // index reports `indexed: null`, never invented metadata. Without an
  // index the whole section degrades: `index.present:false` and every
  // `matched`/`indexed` is null.
  const FILES_PER_TASK_CAP = 200;
  const SCOPE_SAMPLE_CAP = 10;
  function graphFiles(listOptions) {
    // 743: polled by GraphView (one page of 500). Everything the page
    // derives from - task/plan records, worklogs, goals and the structure
    // index - is in the fingerprint, so a poll after a store change is
    // fresh and an idle poll is a hit.
    const key = `graph-files:${listOptions.limit}:${listOptions.offset}`;
    return scanCache.getOrCompute(key,
      fingerprint(graphFileSpecs()), () => graphFilesScan(listOptions));
  }

  function graphFilesScan({ limit, offset }) {
    let index = null;
    try {
      index = readStructureIndex(ctx);
    } catch { index = null; }
    // readStructureIndex validates the envelope, not the `files` tuple
    // shape — a corrupt cache must degrade to `present:false`, not 500.
    const rows = new Map();
    try {
      for (const t of index?.files ?? []) {
        if (!Array.isArray(t) || typeof t[0] !== 'string') {
          throw err('INVALID_PATH', 'malformed structure index tuple');
        }
        rows.set(t[0], { lang: t[1], bytes: t[2], lines: t[3] });
      }
    } catch { index = null; rows.clear(); }
    const rels = [...rows.keys()];
    const indexed = (rel) => rows.get(rel) ?? null;

    // taskId -> path -> via set, from the recorded logs. The tail
    // bound is surfaced: `worklogTail[log].truncated:true` means older
    // recorded paths exist that this view did not read. Since BC-VI-008
    // readWorklog flags that directly (older lines outside the finite
    // tail), the full-tail check below is a redundant-but-harmless guard.
    const WORKLOG_TAIL = 1000;
    const recorded = new Map();
    const worklogTail = {};
    for (const log of ['progress', 'activity']) {
      const r = readWorklog(ctx, log, { tail: WORKLOG_TAIL });
      worklogTail[log] = {
        tail: WORKLOG_TAIL,
        truncated: r.truncated
          || (r.entries.length + r.malformed.length) >= WORKLOG_TAIL,
        malformed: r.malformed.length,
      };
      for (const e of r.entries) {
        if (!e || typeof e.taskId !== 'string' || !isUUID(e.taskId)
            || !Array.isArray(e.files)) continue;
        for (const f of e.files) {
          if (typeof f !== 'string' || f === '') continue;
          const key = e.taskId.toLowerCase();
          if (!recorded.has(key)) recorded.set(key, new Map());
          const m = recorded.get(key);
          if (!m.has(f)) m.set(f, new Set());
          m.get(f).add(log);
        }
      }
    }

    const { tasks: all, malformed: taskMalformed } = listTasks(ctx);
    const page = all.slice(offset, offset + limit);
    const nodes = page.map((taskRec) => {
      const via = new Map();
      const addPath = (p, label) => {
        if (typeof p !== 'string' || p === '') return;
        if (!via.has(p)) via.set(p, new Set());
        via.get(p).add(label);
      };
      for (const s of taskRec.steps ?? []) {
        // tasks.mjs validates step keys, not value types — guard.
        if (!Array.isArray(s.files)) continue;
        for (const f of s.files) addPath(f, 'step');
      }
      for (const [f, vs] of recorded.get(taskRec.id.toLowerCase()) ?? []) {
        for (const v of vs) addPath(f, v);
      }
      const files = [...via.entries()].sort(([a], [b]) => a.localeCompare(b))
        .slice(0, FILES_PER_TASK_CAP)
        .map(([p, vs]) => ({
          path: p, via: [...vs].sort(), indexed: indexed(p),
        }));
      const scope = (taskRec.scope ?? []).map((region) => {
        const matched = index === null ? null
          : rels.filter((r) => r === region || r.startsWith(`${region}/`))
            .length;
        return { region, matched,
          sample: index === null ? [] : rels
            .filter((r) => r === region || r.startsWith(`${region}/`))
            .sort().slice(0, SCOPE_SAMPLE_CAP) };
      });
      return {
        id: taskRec.id, title: taskRec.title, state: taskRec.state,
        planKey: taskRec.planKey ?? null, goalIds: taskRec.goalIds ?? null,
        scope, files, filesTruncated: via.size > FILES_PER_TASK_CAP,
      };
    });

    const { goals: goalList, malformed: goalMalformed } = listGoals(ctx);
    const { plans: planList, malformed: planMalformed } = listPlans(ctx);
    return {
      schemaVersion: 1,
      index: index === null ? { present: false } : {
        present: true, generatedAt: index.generatedAt,
        statOnly: index.statOnly ?? null,
        filesTruncated: index.filesTruncated ?? false,
        // 707: persisted import-resolution bias, copied faithfully
        // (never recomputed) so external-only languages are visible
        // where the graph is read. Legacy indexes expose empty lists.
        graph: structureGraphDeclaration(index),
      },
      goals: goalList.map((g) => ({
        id: g.id, title: g.title, status: g.status,
        linkedPlanKeys: Array.isArray(g.linkedPlanKeys)
          ? g.linkedPlanKeys : null,
      })),
      plans: planList.map((p) => ({
        key: p.key, title: p.title,
        members: p.tasks.map((t) => ({ key: t.key, id: t.id })),
      })),
      worklogTail,
      malformed: [
        ...redactMalformedEntries(taskMalformed),
        ...redactMalformedEntries(planMalformed),
        // 366 (4): additive origin marker — the payload declares goal
        // provenance so the viewer need not couple to the file literal.
        ...goalMalformed.map((m) => ({
          file: 'goals.jsonl', code: 'MALFORMED',
          line: redactSecretShapes(m.line),
          origin: 'goals' })),
      ],
      tasks: nodes,
      tasksTotal: all.length,
      truncated: offset + nodes.length < all.length,
      // listTasks has no scan cap; the field exists for shape parity
      // with plans (405 P5), so consumers can key off either flag pair.
      scanTruncated: false,
    };
  }

  // `GET /api/plans/:key/status`: the derived lifecycle view — richer
  // taxonomy than the coarse `status` field, plus per-state counts,
  // in-flight members and the bounded run-state checkpoints.
  function planStatusDetail(key) {
    const st = planStatus(ctx, key);
    let runState = null;
    let runStateError = null;
    try {
      runState = planRunState(ctx, key);
    } catch (e) {
      runStateError = sanitizedErrorPayload(e);
    }
    return { ...st, runState, runStateError };
  }

  return Object.freeze({
    health, workspace, tasks, task, taskDoc, plans, plan,
    planStatus: planStatusDetail,
    planDocs, planDoc, artifactDocs, artifactDoc,
    artifacts, artifact, journalOperations, journalOperation, journalPending,
    journalSnapshot, captures, notes,
    memory, goals, goal: (id) => goalRollup(ctx, id), metrics, reports,
    report,
    sessions, session, approvals, approval, catalog, catalogDoc,
    catalogDocWrite, config: configState, configWrite,
    data: dataState, dataWrite,
    globalConfig: globalConfigState, globalConfigWrite,
    writeToken: writeTokenHandout, verifyCommands,
    vantadb, workflow, checklists, constitution, activeTask,
    graphFiles, rulesIndex, linkSuggestions, repo,
    // Diagnostics only (not routed): the 743 tests assert cache hits.
    cacheStats: () => ({
      size: scanCache.size, hits: scanCache.hits, misses: scanCache.misses,
    }),
  });
}
