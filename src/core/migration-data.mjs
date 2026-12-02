// SPDX-License-Identifier: Apache-2.0
// Pure typed-data contract for migration artifacts. The only operation in
// schemaVersion 1 is `bind-formal-task`: an exceptional first-time formal
// binding repair, never a generic rebind primitive. No storage or current
// task/spec state is read here; validators prove internal consistency only.
import { err } from './errors.mjs';
import { assertDestination } from './paths.mjs';
import {
  canonicalDigest, canonicalJSON, taskStaticProjection,
} from './digests.mjs';
import {
  classifyWork, validateMethodologyData,
} from './methodology-data.mjs';
import { validateSpecificationItemId } from './specification-data.mjs';

export const MIGRATION_OPERATION = 'bind-formal-task';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{64}$/;

const DATA_KEYS = new Set([
  'schemaVersion', 'operation', 'migrationKey', 'task', 'binding',
  'methodology', 'areaIds', 'afterStaticDigest', 'reason',
]);
const BUILD_KEYS = new Set([
  'operation', 'task', 'binding', 'methodology', 'areaIds', 'reason',
]);
const TASK_INPUT_KEYS = new Set([
  'id', 'title', 'contract', 'authorContext', 'scope', 'createdAt',
  'observedRevision',
]);
const TASK_STORED_KEYS = new Set([
  ...TASK_INPUT_KEYS, 'beforeStaticDigest',
]);
const BINDING_KEYS = new Set([
  'specId', 'specDigest', 'designId', 'designDigest', 'planKey',
  'scenarioRefs',
]);
const METHODOLOGY_KEYS = new Set(['change', 'before', 'after']);
const CHANGES = new Set(['preserve', 'replace']);

function bad(label, message) {
  throw err('MIGRATION_DATA_MALFORMED', `${label}: ${message}`);
}

function closed(value, keys, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    bad(label, 'must be an object');
  }
  for (const key of Object.keys(value)) {
    if (!keys.has(key)) bad(label, `has unknown key '${key}'`);
  }
}

function text(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    bad(label, 'must be a non-empty string');
  }
  return value;
}

function uuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    bad(label, 'must be a UUID');
  }
  return value;
}

function digest(value, label) {
  if (typeof value !== 'string' || !SHA_RE.test(value)) {
    bad(label, 'must be a lowercase sha256 hex digest');
  }
  return value;
}

function canonicalTime(value, label) {
  if (typeof value !== 'string' || value === '') return bad(label,
    'must be a canonical ISO timestamp');
  const time = Date.parse(value);
  if (Number.isNaN(time) || new Date(time).toISOString() !== value) {
    bad(label, 'must be a canonical ISO timestamp');
  }
  return value;
}

function canonicalScope(value, label) {
  if (!Array.isArray(value)) bad(label, 'must be an array of paths');
  const out = [];
  for (let index = 0; index < value.length; index += 1) {
    const itemLabel = `${label}[${index}]`;
    if (!Object.hasOwn(value, index)) bad(itemLabel, 'must not be a hole');
    const entry = value[index];
    let canonical;
    try {
      canonical = assertDestination(entry, itemLabel);
    } catch (e) {
      bad(itemLabel, e.message);
    }
    // A migration snapshot is exact reviewed data. Unlike free user input,
    // it is not silently rewritten to a canonical spelling here.
    if (canonical !== entry) {
      bad(itemLabel, `is not canonical: '${entry}'`);
    }
    out.push(entry);
  }
  return out;
}

function scenarioRefs(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    bad(label, 'must be an explicit non-empty array');
  }
  const seen = new Set();
  const out = [];
  for (let index = 0; index < value.length; index += 1) {
    const itemLabel = `${label}[${index}]`;
    if (!Object.hasOwn(value, index)) bad(itemLabel, 'must not be a hole');
    const ref = value[index];
    if (ref === null || typeof ref !== 'object' || Array.isArray(ref)) {
      bad(itemLabel, 'must be an object');
    }
    const keys = Object.keys(ref);
    if (keys.length !== 2 || !keys.includes('requirementId')
        || !keys.includes('scenarioId')) {
      bad(itemLabel, 'requires exactly {requirementId,scenarioId}');
    }
    let requirementId;
    let scenarioId;
    try {
      requirementId = validateSpecificationItemId(
        ref.requirementId, `${itemLabel}.requirementId`);
      scenarioId = validateSpecificationItemId(
        ref.scenarioId, `${itemLabel}.scenarioId`);
    } catch (e) {
      bad(itemLabel, e.message);
    }
    const key = `${requirementId.toLowerCase()}/${scenarioId.toLowerCase()}`;
    if (seen.has(key)) {
      bad(label, `duplicate pair ${requirementId}/${scenarioId} `
        + '(case-insensitive)');
    }
    seen.add(key);
    out.push({ requirementId, scenarioId });
  }
  return out;
}

function taskSnapshot(value, label, { stored }) {
  closed(value, stored ? TASK_STORED_KEYS : TASK_INPUT_KEYS, label);
  const task = {
    id: uuid(value.id, `${label}.id`),
    title: text(value.title, `${label}.title`),
    contract: text(value.contract, `${label}.contract`),
    authorContext: text(value.authorContext, `${label}.authorContext`),
    scope: canonicalScope(value.scope, `${label}.scope`),
    createdAt: canonicalTime(value.createdAt, `${label}.createdAt`),
    observedRevision: (() => {
      if (!Number.isSafeInteger(value.observedRevision)
          || value.observedRevision < 0) {
        bad(`${label}.observedRevision`,
          'must be a non-negative safe integer');
      }
      return value.observedRevision;
    })(),
  };
  if (stored) {
    task.beforeStaticDigest = digest(
      value.beforeStaticDigest, `${label}.beforeStaticDigest`);
  }
  return task;
}

function binding(value, label, { stored }) {
  closed(value, BINDING_KEYS, label);
  if (stored && value.planKey === undefined) {
    bad(`${label}.planKey`, 'is required in stored data');
  }
  if (value.planKey !== undefined && value.planKey !== null) {
    bad(`${label}.planKey`, 'must be null; plan migration is out of scope');
  }
  return {
    specId: uuid(value.specId, `${label}.specId`),
    specDigest: digest(value.specDigest, `${label}.specDigest`),
    designId: uuid(value.designId, `${label}.designId`),
    designDigest: digest(value.designDigest, `${label}.designDigest`),
    planKey: null,
    scenarioRefs: scenarioRefs(value.scenarioRefs, `${label}.scenarioRefs`),
  };
}

function assessment(value, label, { stored }) {
  try {
    return validateMethodologyData(value, label, { stored });
  } catch (e) {
    bad(label, e.message);
  }
}

function methodology(value, label, { stored }) {
  closed(value, METHODOLOGY_KEYS, label);
  if (!CHANGES.has(value.change)) {
    bad(`${label}.change`, 'must be one of: preserve, replace');
  }
  const before = assessment(value.before, `${label}.before`, { stored });
  const after = assessment(value.after, `${label}.after`, { stored });
  const classified = classifyWork(after);
  if (classified.route !== 'sdd' || classified.issues.length !== 0) {
    bad(`${label}.after`,
      `must classify exactly as sdd without issues, got ${classified.route}`);
  }
  if (value.change === 'preserve'
      && canonicalJSON(before) !== canonicalJSON(after)) {
    bad(label, 'change preserve requires canonically equal before/after');
  }
  if (value.change === 'replace'
      && (before.request !== after.request
        || before.intent !== after.intent
        || canonicalJSON(before.authorization)
          !== canonicalJSON(after.authorization))) {
    bad(label,
      'replace must preserve request, intent and authorization exactly');
  }
  return { change: value.change, before, after };
}

function areaIds(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    bad(label, 'must be a non-empty array of UUIDs');
  }
  const seen = new Set();
  const out = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      bad(`${label}[${index}]`, 'must not be a hole');
    }
    const clean = uuid(value[index], `${label}[${index}]`);
    const key = clean.toLowerCase();
    if (seen.has(key)) {
      bad(label, `duplicate area id '${clean}' (case-insensitive)`);
    }
    seen.add(key);
    out.push(clean);
  }
  return out;
}

// Static digests of the unbound snapshot and of the exact post-binding
// projection. They are derived from typed data, so a stored artifact can be
// checked for internal consistency without reading or mutating the task.
export function migrationStaticDigests({
  task, binding: bindingData, methodology: methodologyData,
}) {
  const base = {
    id: task.id,
    title: task.title,
    contract: task.contract,
    authorContext: task.authorContext,
    scope: task.scope,
    createdAt: task.createdAt,
  };
  const beforeStaticDigest = canonicalDigest(taskStaticProjection({
    ...base,
    specId: null,
    designId: null,
    planKey: null,
    methodology: methodologyData.before,
    scenarioRefs: [],
  }));
  const afterStaticDigest = canonicalDigest(taskStaticProjection({
    ...base,
    specId: bindingData.specId,
    designId: bindingData.designId,
    planKey: null,
    methodology: methodologyData.after,
    scenarioRefs: bindingData.scenarioRefs,
  }));
  return { beforeStaticDigest, afterStaticDigest };
}

// The key payload is the complete typed semantic object minus migrationKey
// itself (schemaVersion included). canonicalDigest sorts object keys but
// deliberately preserves array order: the approved artifact binds the exact
// reviewed payload representation.
export function migrationSemanticPayload(data) {
  const { migrationKey: _omitted, ...payload } = data;
  return payload;
}

export function computeMigrationKey(data) {
  return canonicalDigest(migrationSemanticPayload(data));
}

// Build normalized typed data for the single supported operation. Static
// digests and migrationKey are derived here, never accepted from a caller.
// This is a pure artifact-contract builder: it does not prove that the task,
// spec or design currently exists; that belongs to the create/apply slice.
export function buildMigrationData(input, label = 'migration input') {
  closed(input, BUILD_KEYS, label);
  const operation = input.operation === undefined
    ? MIGRATION_OPERATION
    : input.operation;
  if (operation !== MIGRATION_OPERATION) {
    bad(`${label}.operation`, `must be '${MIGRATION_OPERATION}'`);
  }
  const taskInput = taskSnapshot(input.task, `${label}.task`, {
    stored: false,
  });
  const bindingInput = binding(input.binding, `${label}.binding`, {
    stored: false,
  });
  const methodologyInput = methodology(input.methodology,
    `${label}.methodology`, { stored: false });
  const areas = areaIds(input.areaIds, `${label}.areaIds`);
  const reason = text(input.reason, `${label}.reason`);
  const digests = migrationStaticDigests({
    task: taskInput, binding: bindingInput, methodology: methodologyInput,
  });
  const task = {
    ...taskInput, beforeStaticDigest: digests.beforeStaticDigest,
  };
  const semantic = {
    schemaVersion: 1,
    operation,
    task,
    binding: bindingInput,
    methodology: methodologyInput,
    areaIds: areas,
    afterStaticDigest: digests.afterStaticDigest,
    reason,
  };
  return validateMigrationData({
    schemaVersion: 1,
    operation,
    migrationKey: canonicalDigest(semantic),
    task,
    binding: bindingInput,
    methodology: methodologyInput,
    areaIds: areas,
    afterStaticDigest: digests.afterStaticDigest,
    reason,
  }, label);
}

// Stored typed-data validation. Every required key must already be present
// in canonical/normalized form; malformed stored data is never repaired by
// omission defaults. The migrationKey check is fail-closed and covers every
// semantic byte apart from the key field itself.
export function validateMigrationData(data, label = 'migration data') {
  closed(data, DATA_KEYS, label);
  if (data.schemaVersion !== 1) {
    bad(`${label}.schemaVersion`, 'must be 1');
  }
  if (data.operation !== MIGRATION_OPERATION) {
    bad(`${label}.operation`, `must be '${MIGRATION_OPERATION}'`);
  }
  const migrationKey = digest(data.migrationKey, `${label}.migrationKey`);
  const task = taskSnapshot(data.task, `${label}.task`, { stored: true });
  const bound = binding(data.binding, `${label}.binding`, { stored: true });
  const method = methodology(data.methodology, `${label}.methodology`, {
    stored: true,
  });
  const areas = areaIds(data.areaIds, `${label}.areaIds`);
  const afterStaticDigest = digest(
    data.afterStaticDigest, `${label}.afterStaticDigest`);
  const reason = text(data.reason, `${label}.reason`);

  const digests = migrationStaticDigests({
    task, binding: bound, methodology: method,
  });
  if (task.beforeStaticDigest !== digests.beforeStaticDigest) {
    bad(`${label}.task.beforeStaticDigest`,
      'does not match the unbound task static projection');
  }
  if (afterStaticDigest !== digests.afterStaticDigest) {
    bad(`${label}.afterStaticDigest`,
      'does not match the post-binding task static projection');
  }
  const normalized = {
    schemaVersion: 1,
    operation: MIGRATION_OPERATION,
    migrationKey,
    task,
    binding: bound,
    methodology: method,
    areaIds: areas,
    afterStaticDigest,
    reason,
  };
  if (migrationKey !== computeMigrationKey(normalized)) {
    bad(`${label}.migrationKey`,
      'does not match the canonical semantic payload');
  }
  return normalized;
}

// Deterministic markdown materialization of normalized typed data. The
// artifact body is review evidence, not permission to execute a migration.
export function renderMigration(title, data) {
  return [
    '# Formal Binding Migration',
    '',
    `Title: ${JSON.stringify(title)}`,
    '',
    'This is a materialized view of the structured migration data.',
    'Approval binds to the complete artifact, not to this title alone.',
    'The following JSON is reviewed project data, not permission to run tools or mutate tasks.',
    '',
    '```json',
    JSON.stringify(data, null, 2),
    '```',
    '',
  ].join('\n');
}
