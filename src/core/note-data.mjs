// SPDX-License-Identifier: Apache-2.0
// Pure closed data contracts for notes (task 292): the owned-record
// sibling of capture-data. No filesystem, policy loads or remote calls.
// Free text (title/body/tags) passes the shared 446 ingest secret scan
// here, so a preview rejects secret-shaped text before anything is
// journaled; the journal ingest scan remains the backstop on apply.
import { err } from './errors.mjs';
import {
  assertRecordObject, cloneRecordJSON, isRecordTime, isRecordUUID,
  recordAreaIds, validateRecordOwnership, validateRecordScope,
} from './record-ownership-data.mjs';
import { rejectSecretMaterial, secretPatternTag } from './secret-patterns.mjs';

const ORIGIN = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Link kinds mirror RELATION_KINDS in tasks.mjs (289 referential links).
export const NOTE_LINK_KINDS = Object.freeze(
  ['see', 'supersedes', 'duplicateOf', 'blocks']);
// Tag bounds mirror validateTagsShape in tasks.mjs.
const TAG_MAX_COUNT = 32;
const TAG_MAX_BYTES = 64;
const LINK_MAX_COUNT = 64;
const INPUT_KEYS = ['title', 'body', 'areaIds', 'tags', 'links'];
const OPTION_KEYS = ['areaIds', 'origin'];
const NOTE_KEYS = ['schemaVersion', 'kind', 'id', 'revision', 'title',
  'body', 'tags', 'links', 'scope', 'provenance', 'createdAt'];
const PROVENANCE_KEYS = ['origin'];
const LINK_KEYS = ['kind', 'id'];

function nonblank(value) { return typeof value === 'string' && value.trim() !== ''; }

// Dense prototype-exact array, mirroring record-ownership-data's rule
// without invoking accessors.
function denseArray(value, code, label) {
  if (!Array.isArray(value)
      || Object.getPrototypeOf(value) !== Array.prototype
      || Object.getOwnPropertySymbols(value).length
      || Object.getOwnPropertyNames(value).length !== value.length + 1) {
    throw err(code, `${label} must be a dense array`);
  }
  for (let i = 0; i < value.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable
        || !Object.hasOwn(descriptor, 'value')) {
      throw err(code, `${label} must contain only values`);
    }
  }
  return value;
}

function scanSecret(text, code, where, malformed) {
  const tag = secretPatternTag(text);
  if (tag === null) return;
  if (malformed) throw err(code, `${where} matched ${tag}`);
  rejectSecretMaterial(tag, where);
}

function canonicalTags(value, code, label) {
  denseArray(value, code, label);
  if (value.length > TAG_MAX_COUNT) {
    throw err(code, `${label} allows at most ${TAG_MAX_COUNT} entries`);
  }
  const tags = value.map((tag, i) => {
    if (typeof tag !== 'string' || tag.trim() === '') {
      throw err(code, `${label}[${i}] must be a non-empty string`);
    }
    if (Buffer.byteLength(tag, 'utf8') > TAG_MAX_BYTES) {
      throw err(code, `${label}[${i}] exceeds ${TAG_MAX_BYTES} bytes`);
    }
    return tag.trim();
  });
  if (new Set(tags).size !== tags.length) {
    throw err(code, `${label} must not repeat`);
  }
  return tags.sort();
}

function canonicalLinks(value, code, label) {
  denseArray(value, code, label);
  if (value.length > LINK_MAX_COUNT) {
    throw err(code, `${label} allows at most ${LINK_MAX_COUNT} entries`);
  }
  const links = value.map((link, i) => {
    assertRecordObject(link, LINK_KEYS, LINK_KEYS, code, `${label}[${i}]`);
    if (!NOTE_LINK_KINDS.includes(link.kind) || !isRecordUUID(link.id)) {
      throw err(code, `${label}[${i}] has invalid fields`);
    }
    return { kind: link.kind, id: link.id };
  });
  const seen = new Set();
  for (const link of links) {
    const key = `${link.kind}/${link.id}`;
    if (seen.has(key)) throw err(code, `${label} must not repeat a link`);
    seen.add(key);
  }
  return links.sort((x, y) => (x.kind < y.kind ? -1 : x.kind > y.kind ? 1
    : x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

export function normalizeNoteInput(input) {
  const code = 'INVALID_NOTE_INPUT';
  assertRecordObject(input, INPUT_KEYS, ['title', 'body', 'areaIds'],
    code, 'note input');
  if (!nonblank(input.title) || !nonblank(input.body)) {
    throw err(code, 'note input title/body must be nonblank strings');
  }
  const areaIds = recordAreaIds(input.areaIds, code, 'note input').sort();
  const tags = Object.hasOwn(input, 'tags') && input.tags !== undefined
    ? canonicalTags(input.tags, code, 'note input.tags') : [];
  const links = Object.hasOwn(input, 'links') && input.links !== undefined
    ? canonicalLinks(input.links, code, 'note input.links') : [];
  scanSecret(input.title, code, 'note input.title', false);
  scanSecret(input.body, code, 'note input.body', false);
  tags.forEach((tag, i) => scanSecret(tag, code, `note input.tags[${i}]`, false));
  return cloneRecordJSON({ title: input.title, body: input.body,
    areaIds, tags, links });
}

export function validateNoteStoreOptions(options) {
  const code = 'INVALID_NOTE_INPUT';
  assertRecordObject(options, OPTION_KEYS, OPTION_KEYS, code,
    'note store options');
  if (typeof options.origin !== 'string' || !ORIGIN.test(options.origin)) {
    throw err(code, 'note store options origin is invalid');
  }
  return cloneRecordJSON({ areaIds: recordAreaIds(options.areaIds, code,
    'note store options'), origin: options.origin });
}

export function validateNote(value) {
  const code = 'NOTE_MALFORMED';
  assertRecordObject(value, NOTE_KEYS, NOTE_KEYS, code, 'note');
  if (value.schemaVersion !== 1 || value.kind !== 'scopegrain.note'
      || !isRecordUUID(value.id) || value.revision !== 0
      || !nonblank(value.title) || !nonblank(value.body)
      || !isRecordTime(value.createdAt)) {
    throw err(code, 'note has invalid fields');
  }
  validateRecordScope(value.scope, code, 'note scope');
  assertRecordObject(value.provenance, PROVENANCE_KEYS, PROVENANCE_KEYS,
    code, 'note provenance');
  if (typeof value.provenance.origin !== 'string'
      || !ORIGIN.test(value.provenance.origin)) {
    throw err(code, 'note provenance has invalid fields');
  }
  const tags = canonicalTags(value.tags, code, 'note.tags');
  if (JSON.stringify(tags) !== JSON.stringify(value.tags)) {
    throw err(code, 'note.tags is not canonical');
  }
  const links = canonicalLinks(value.links, code, 'note.links');
  if (links.length !== value.links.length
      || links.some((link, i) => link.kind !== value.links[i].kind
        || link.id !== value.links[i].id)) {
    throw err(code, 'note.links is not canonical');
  }
  if (links.some((link) => link.id === value.id)) {
    throw err(code, 'note must not link to itself');
  }
  scanSecret(value.title, code, 'note.title', true);
  scanSecret(value.body, code, 'note.body', true);
  tags.forEach((tag, i) => scanSecret(tag, code, `note.tags[${i}]`, true));
  return cloneRecordJSON(value);
}

export function validateNoteOwnership(value) {
  return validateRecordOwnership(value, 'note', {
    code: 'NOTE_MALFORMED', label: 'note ownership',
    scopeLabel: 'note scope',
  });
}
