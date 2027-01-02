// SPDX-License-Identifier: Apache-2.0
// Pure validator for outcome report V2 data — bindings computed by the
// runtime, never free operator parameters. See schemas/outcome-data.schema.json.
import { err } from './errors.mjs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{64}$/;
const KEYS = new Set([
  'schemaVersion', 'taskId', 'taskRevision', 'taskDigest', 'specId',
  'specDigest', 'designDigest', 'planDigest', 'verificationDigest',
]);

export function validateOutcomeData(data, label = 'outcome data') {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw err('OUTCOME_DATA_MALFORMED', `${label} must be an object`);
  }
  for (const k of Object.keys(data)) {
    if (!KEYS.has(k)) {
      throw err('OUTCOME_DATA_MALFORMED', `${label} has unknown key '${k}'`);
    }
  }
  const digest = (v, k) => {
    if (typeof v !== 'string' || !SHA_RE.test(v)) {
      throw err('OUTCOME_DATA_MALFORMED',
        `${label}.${k} must be a sha256 hex digest`);
    }
    return v;
  };
  if (data.schemaVersion !== 1) {
    throw err('OUTCOME_DATA_MALFORMED', `${label}.schemaVersion must be 1`);
  }
  if (typeof data.taskId !== 'string' || !UUID_RE.test(data.taskId)) {
    throw err('OUTCOME_DATA_MALFORMED', `${label}.taskId must be a UUID`);
  }
  if (!Number.isSafeInteger(data.taskRevision) || data.taskRevision < 0) {
    throw err('OUTCOME_DATA_MALFORMED',
      `${label}.taskRevision must be a non-negative safe integer`);
  }
  // Formal outcomes bind the current spec/design digests; light outcomes
  // (allowed only under a plan closeContract requiring outcome) have no
  // spec/design bindings and MUST declare all three as null rather than
  // forging values that no gate could validate. Mixed null/present shapes
  // are malformed, so the mode is always unambiguous from the bytes.
  const formalFields = [data.specId, data.specDigest, data.designDigest];
  const allNull = formalFields.every((v) => v === null);
  const allPresent = formalFields.every((v) => v !== null && v !== undefined);
  if (!allNull && !allPresent) {
    throw err('OUTCOME_DATA_MALFORMED',
      `${label}.specId/specDigest/designDigest must be all null (light `
      + 'outcome) or all typed spec/design bindings');
  }
  if (allPresent) {
    if (typeof data.specId !== 'string' || !UUID_RE.test(data.specId)) {
      throw err('OUTCOME_DATA_MALFORMED', `${label}.specId must be a UUID`);
    }
    digest(data.specDigest, 'specDigest');
    digest(data.designDigest, 'designDigest');
  }
  if (data.planDigest !== null
      && (typeof data.planDigest !== 'string' || !SHA_RE.test(data.planDigest))) {
    throw err('OUTCOME_DATA_MALFORMED',
      `${label}.planDigest must be null or a sha256 hex digest`);
  }
  return {
    schemaVersion: 1,
    taskId: data.taskId,
    taskRevision: data.taskRevision,
    taskDigest: digest(data.taskDigest, 'taskDigest'),
    specId: data.specId,
    specDigest: allPresent ? digest(data.specDigest, 'specDigest') : null,
    designDigest: allPresent ? digest(data.designDigest, 'designDigest') : null,
    planDigest: data.planDigest,
    verificationDigest: digest(data.verificationDigest, 'verificationDigest'),
  };
}
