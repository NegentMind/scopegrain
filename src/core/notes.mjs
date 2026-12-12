// SPDX-License-Identifier: Apache-2.0
// Bound note store (task 292): typed free-text notes plus their ownership
// companion, created in one recoverable journal operation — the sibling
// of captures.mjs over the shared owned-store protocol. List/search/
// links only ever surface records proven through the owned-store get
// path; unproven files in the notes directory are reported malformed,
// never adopted. Semantic search stays out of v1 (vantadb sync owns it).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { err, toErrorPayload } from './errors.mjs';
import { canonicalJSON } from './digests.mjs';
import { lstatOrNull } from './fsx.mjs';
import { assertDestination, resolveInside } from './paths.mjs';
import {
  normalizeNoteInput, validateNote, validateNoteOwnership,
  validateNoteStoreOptions,
} from './note-data.mjs';
import { isRecordUUID } from './record-ownership-data.mjs';
import { createOwnedRecordStore } from './owned-store.mjs';

const PROOF_CODES = { missing: 'NOTE_NOT_FOUND',
  malformed: 'NOTE_MALFORMED', notCommitted: 'NOTE_NOT_COMMITTED',
  sourceChanged: 'NOTE_SOURCE_CHANGED' };

function malformed(message) {
  throw err('NOTE_MALFORMED', message);
}

const SPEC = {
  storeLabel: 'note',
  inputCode: 'INVALID_NOTE_INPUT',
  malformedCode: 'NOTE_MALFORMED',
  proofCodes: PROOF_CODES,
  sourceKind: 'note',
  sourceLabel: 'note',
  idLabel: 'note id',
  validateOptions: validateNoteStoreOptions,
  normalizeInput: normalizeNoteInput,
  sourceDirRel: (ctx) =>
    `${assertDestination(ctx.config.paths.memory, 'paths.memory')}/notes`,
  validateOwnership: validateNoteOwnership,
  decodeRecord: (_ctx, parsed) => validateNote(parsed),
  checkRecord(_ctx, record, owned, recordId) {
    if (record.id !== recordId || record.createdAt !== owned.createdAt
        || canonicalJSON(record.scope) !== canonicalJSON(owned.scope)) {
      malformed('note does not match its proof');
    }
  },
  // Every link target must be a proven current note (capture's
  // supersedes precheck pattern): a dangling or unproven target fails
  // closed in prepare and create alike.
  precheck(normalized, get) {
    for (const link of normalized.links) get(link.id);
  },
  buildSource(_ctx, normalized, identity, h) {
    const recordId = crypto.randomUUID();
    const record = validateNote({
      schemaVersion: 1, kind: 'scopegrain.note', id: recordId, revision: 0,
      title: normalized.title, body: normalized.body,
      tags: normalized.tags, links: normalized.links,
      scope: h.scope(normalized.areaIds),
      provenance: { origin: h.opts.origin },
      createdAt: identity.createdAt,
    });
    const sourceBytes = h.documentBytes(record, 'note source');
    return { record, sourceRel: h.sourceRelFor(recordId), sourceBytes };
  },
};

export function createNoteStore(ctx, options) {
  const base = createOwnedRecordStore(ctx, options, SPEC);
  // Captured at construction (like the owned store's cloned config), so
  // later ctx mutation cannot redirect enumeration.
  const notesDirRel = SPEC.sourceDirRel(ctx);
  const notesDirAbs = resolveInside(ctx.projectRoot, notesDirRel, 'notes dir');

  function list() {
    const st = lstatOrNull(notesDirAbs);
    if (!st) return { notes: [], malformed: [] };
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw err('INVALID_PATH', 'notes store path is not a real directory');
    }
    const names = fs.readdirSync(notesDirAbs, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
    const notes = [];
    const malformedEntries = [];
    for (const name of names) {
      const stem = name.slice(0, -'.json'.length);
      if (!isRecordUUID(stem)) {
        malformedEntries.push({ file: name,
          error: { code: 'MALFORMED_NAME',
            message: 'filename is not a valid id' } });
        continue;
      }
      try {
        const got = base.get(stem);
        notes.push({ record: got.record, ownership: got.ownership,
          locator: got.locator, isCurrentSource: got.isCurrentSource,
          memoryConsulted: got.memoryConsulted,
          sourceRel: `${notesDirRel}/${name}` });
      } catch (e) {
        malformedEntries.push({ file: name, error: toErrorPayload(e) });
      }
    }
    // Newest first (createdAt desc); ties break by id ascending so
    // paging over a same-timestamp batch is stable.
    notes.sort((x, y) => {
      if (x.record.createdAt !== y.record.createdAt) {
        return x.record.createdAt < y.record.createdAt ? 1 : -1;
      }
      return x.record.id < y.record.id ? -1 : x.record.id > y.record.id ? 1 : 0;
    });
    return { notes, malformed: malformedEntries };
  }

  function search(query) {
    if (typeof query !== 'string' || query.trim() === '') {
      throw err('INVALID_NOTE_INPUT',
        'note search query must be a nonblank string');
    }
    const needle = query.trim().toLowerCase();
    const { notes, malformed: malformedEntries } = list();
    const hits = notes.filter(({ record }) =>
      record.title.toLowerCase().includes(needle)
      || record.body.toLowerCase().includes(needle)
      || record.tags.some((tag) => tag.toLowerCase().includes(needle)));
    return { query, notes: hits, malformed: malformedEntries };
  }

  function summarize(record) {
    return { id: record.id, title: record.title,
      createdAt: record.createdAt, tags: [...record.tags] };
  }

  function links(recordId) {
    const self = base.get(recordId);
    const outbound = [];
    const unresolved = [];
    for (const link of self.record.links) {
      try {
        outbound.push({ kind: link.kind,
          target: summarize(base.get(link.id).record) });
      } catch (e) {
        unresolved.push({ kind: link.kind, id: link.id,
          error: toErrorPayload(e) });
      }
    }
    const inbound = [];
    for (const { record } of list().notes) {
      for (const link of record.links) {
        if (link.id === recordId) {
          inbound.push({ kind: link.kind, from: summarize(record) });
        }
      }
    }
    inbound.sort((x, y) => (x.from.id < y.from.id ? -1
      : x.from.id > y.from.id ? 1 : 0));
    return { id: recordId, outbound, inbound, unresolved };
  }

  return Object.freeze({
    prepare: base.prepare, create: base.create, get: base.get,
    list, search, links,
  });
}
