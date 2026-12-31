// SPDX-License-Identifier: Apache-2.0
// Bound capture store: typed, scoped, immutable capture notes plus their
// ownership companion, created in one recoverable journal operation.
// A note is a supplied assertion — not proof of activity, an authenticated
// identity or an authorization. The creation protocol lives in
// owned-store.mjs; this module declares capture domain rules: note shape,
// provenance and supersession.
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { canonicalJSON } from './digests.mjs';
import { assertDestination } from './paths.mjs';
import {
  normalizeCaptureInput, validateCaptureNote, validateCaptureOwnership,
  validateCaptureStoreOptions,
} from './capture-data.mjs';
import { isRecordUUID } from './record-ownership-data.mjs';
import { createOwnedRecordStore } from './owned-store.mjs';
import { validateEccMemoryRecord, validateLearningEntry } from './worklog.mjs';

const PROOF_CODES = { missing: 'CAPTURE_NOT_FOUND',
  malformed: 'CAPTURE_MALFORMED', notCommitted: 'CAPTURE_NOT_COMMITTED',
  sourceChanged: 'CAPTURE_SOURCE_CHANGED' };

function malformed(message) {
  throw err('CAPTURE_MALFORMED', message);
}

// Capture review needs a retry-safe identity (task 334): an explicit
// deterministic `recordId` store option names the record a retry must
// adopt instead of creating a second one. Only an enumerable plain value
// is peeled off — accessors, sparse or decorated options keep the closed
// validation's original rejection, and the peeled copy preserves every
// other descriptor so the base validator judges it exactly as before.
function validateCaptureStoreOptionsWithRecordId(options) {
  const recordIdDesc = options !== null && typeof options === 'object'
    && !Array.isArray(options)
    ? Object.getOwnPropertyDescriptor(options, 'recordId') : undefined;
  if (!recordIdDesc || !recordIdDesc.enumerable
      || !Object.hasOwn(recordIdDesc, 'value')) {
    return validateCaptureStoreOptions(options);
  }
  if (!isRecordUUID(recordIdDesc.value)) {
    throw err('INVALID_CAPTURE_INPUT',
      'capture store options recordId must be a UUID');
  }
  const rest = {};
  for (const key of Reflect.ownKeys(options)) {
    if (key === 'recordId') continue;
    Object.defineProperty(rest, key,
      Object.getOwnPropertyDescriptor(options, key));
  }
  return { ...validateCaptureStoreOptions(rest),
    recordId: recordIdDesc.value };
}

const SPEC = {
  storeLabel: 'capture',
  inputCode: 'INVALID_CAPTURE_INPUT',
  malformedCode: 'CAPTURE_MALFORMED',
  proofCodes: PROOF_CODES,
  sourceKind: 'capture',
  sourceLabel: 'capture',
  idLabel: 'capture recordId',
  validateOptions: validateCaptureStoreOptionsWithRecordId,
  normalizeInput: normalizeCaptureInput,
  sourceDirRel: (ctx) =>
    `${assertDestination(ctx.config.paths.memory, 'paths.memory')}/captures`,
  validateOwnership: validateCaptureOwnership,
  decodeRecord: (_ctx, parsed) => validateCaptureNote(parsed),
  checkRecord(_ctx, record, owned, recordId) {
    if (record.id !== recordId || record.capturedAt !== owned.createdAt
        || canonicalJSON(record.scope) !== canonicalJSON(owned.scope)) {
      malformed('capture note does not match its proof');
    }
  },
  // Supersession: predecessor must be a proven current record of the same
  // category, subject and exact area set; an inferred preference can never
  // supersede a declared one. The old files are never altered.
  precheck(normalized, get) {
    if (normalized.supersedes === null) return;
    const prior = get(normalized.supersedes).record;
    const sameAreas = prior.scope.areaIds.length === normalized.areaIds.length
      && prior.scope.areaIds.every((id, i) => id === normalized.areaIds[i]);
    if (prior.category !== normalized.category
        || prior.subjectId !== normalized.subjectId || !sameAreas) {
      throw err('CAPTURE_SUPERSESSION_CONFLICT',
        'capture predecessor does not match category, subject or areas');
    }
    if (prior.category === 'preference' && prior.provenance.basis === 'declared'
        && normalized.basis === 'inferred') {
      throw err('CAPTURE_SUPERSESSION_CONFLICT',
        'an inferred preference cannot supersede a declared one');
    }
  },
  buildSource(_ctx, normalized, identity, h) {
    // A store built with a deterministic recordId (capture review retry
    // identity) always builds that exact id; every other store keeps
    // the randomUUID identity. Adoption of an already-proven record at
    // that id is the caller's decision (a proven get + content match),
    // never this builder's: a blind second create still fails closed in
    // the journal creation preflight (existing destination).
    const recordId = h.opts.recordId ?? crypto.randomUUID();
    const record = validateCaptureNote({
      schemaVersion: 1, kind: 'scopegrain.capture', id: recordId, revision: 0,
      category: normalized.category, title: normalized.title,
      summary: normalized.summary, scope: h.scope(normalized.areaIds),
      provenance: { basis: normalized.basis, origin: h.opts.origin },
      subjectId: normalized.subjectId, supersedes: normalized.supersedes,
      capturedAt: identity.createdAt,
    });
    const sourceBytes = h.documentBytes(record, 'capture source');
    return { record, sourceRel: h.sourceRelFor(recordId), sourceBytes };
  },
};

export function createCaptureStore(ctx, options) {
  return createOwnedRecordStore(ctx, options, SPEC);
}

// ---------------------------------------------------------------------------
// ECC memory -> capture input (task 608): a declarative ECC vault record is
// classified by its DECLARED ECC kind (never by its text) and projected onto
// the existing capture input contract. This is a pure mapping: nothing is
// written and nothing is promoted. The caller must still submit the input to
// an explicit store.create, and should build that store with origin
// ECC_CAPTURE_ORIGIN so the persisted note's provenance names the import
// instead of pretending the note was locally authored. ECC scope
// (project|team|user) is metadata of the foreign store and is never mapped
// onto Scopegrain areaIds: areas come from the enrolled workspace only.
// ---------------------------------------------------------------------------

export const ECC_CAPTURE_ORIGIN = 'ecc-import';

const ECC_CAPTURE_CATEGORY = Object.freeze({
  memory: 'event', learning: 'lesson', decision: 'decision',
});

/**
 * @param {any} value
 * @param {{ areaIds?: string[] }} [options]
 */
export function eccMemoryCaptureInput(value, { areaIds } = {}) {
  const record = validateEccMemoryRecord(value);
  return normalizeCaptureInput({
    category: ECC_CAPTURE_CATEGORY[record.kind],
    title: record.title,
    summary: record.text,
    areaIds,
    basis: 'declared',
    subjectId: null,
    supersedes: null,
  });
}

// ---------------------------------------------------------------------------
// Learning -> capture input (task 610): only a TERMINAL learning state is
// worth a durable capture note - an active learning (the promotion evidence)
// or a deprecated one (the rollback/rejection evidence). Drafts and
// in-review states stay in the bounded ledger; expiring them needs no note.
// This is a pure mapping: the caller still submits it to an explicit
// store.create, and the note is a supplied assertion, never proof that the
// gate ran or that an actor approved anything.
// ---------------------------------------------------------------------------

const LEARNING_CAPTURE_STATUSES = new Set(['active', 'deprecated']);

/**
 * @param {any} value
 * @param {{ areaIds?: string[] }} [options]
 */
export function learningCaptureInput(value, { areaIds } = {}) {
  const record = validateLearningEntry(value);
  if (!LEARNING_CAPTURE_STATUSES.has(record.status)) {
    throw err('INVALID_CAPTURE_INPUT',
      'learning capture requires an active or deprecated learning record');
  }
  return normalizeCaptureInput({
    category: record.ruleId === null ? 'lesson' : 'rule',
    title: `Learning ${record.status}: ${record.ruleId ?? record.source.producer}`,
    summary: record.statement,
    areaIds,
    basis: 'declared',
    subjectId: record.ruleId,
    supersedes: null,
  });
}
