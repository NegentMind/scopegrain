// SPDX-License-Identifier: Apache-2.0
// ENOSPC fail-closed regression for the journal. docs/verification.md
// records a host ENOSPC on 2026-11-26 with no root cause and no test.
// LIMITATION: real ENOSPC is SIMULATED, not reproduced — forcing it would
// require filling the host filesystem (privileged and destructive). The
// fault is injected at fs.writeSync, the syscall that returns ENOSPC,
// which is deterministic, synchronous and needs no privileges.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  applyJournaledCreation, getJournalOperation, prepareJournalRecovery,
  recoverJournalOperation,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

const enospc = () => Object.assign(
  new Error('ENOSPC: no space left on device, write'),
  { code: 'ENOSPC', errno: -28, syscall: 'write' });

function fixture() {
  const dir = makeTempDir('enospc');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, area: a, bound: bindWorkspace(ctx, { areaIds: [a] }),
    journal: path.join(dir, '.scopegrain/state/journal'),
    record: path.join(dir, 'records', 'item'),
  };
}

function change(areaIds) {
  return { sourceKind: 'task', recordId: 'item', sourceRevision: 0,
    areaIds, file: { rel: 'records/item', content: 'content-item' } };
}

function readHead(f) {
  return JSON.parse(fs.readFileSync(path.join(f.journal, 'head.json'), 'utf8'));
}

// fd -> path tracking keeps the injected fault on ONE artifact: the lock
// write (same fs.writeSync) and the source publish must keep working.
function failWrites(match) {
  const open = fs.openSync;
  const write = fs.writeSync;
  const close = fs.closeSync;
  const paths = new Map();
  fs.openSync = function (file, flags, ...rest) {
    const fd = open.call(this, file, flags, ...rest);
    if (typeof file === 'string') paths.set(fd, file);
    return fd;
  };
  fs.closeSync = function (fd) {
    paths.delete(fd);
    return close.call(this, fd);
  };
  fs.writeSync = function (fd, ...rest) {
    const file = paths.get(fd);
    if (file && match(String(file).split(path.sep).join('/'))) throw enospc();
    return write.call(this, fd, ...rest);
  };
  return () => { fs.openSync = open; fs.writeSync = write; fs.closeSync = close; };
}

test('ENOSPC on the head reservation persists nothing', () => {
  const f = fixture();
  try {
    const restore = failWrites((file) =>
      /\/journal\/\.head-[0-9a-f-]+\.tmp$/.test(file));
    try {
      assert.throws(() => applyJournaledCreation(f.bound, [change([f.area])]),
        (e) => e.code === 'ENOSPC');
    } finally { restore(); }
    // Fail closed: no head, no intent, no outbox entry, no source, no temp.
    assert.equal(fs.existsSync(path.join(f.journal, 'head.json')), false);
    assert.equal(fs.existsSync(path.join(f.journal, 'operations')), false);
    assert.equal(fs.existsSync(path.join(f.journal, 'outbox')), false);
    assert.equal(fs.existsSync(f.record), false);
    assert.deepEqual(
      fs.readdirSync(f.journal).filter((n) => n.endsWith('.tmp')), []);
    // The lock was released: the retry commits exactly one operation.
    const r = applyJournaledCreation(f.bound, [change([f.area])]);
    assert.equal(r.status, 'committed');
    assert.equal(r.journalState, 'confirmed');
    const head = readHead(f);
    assert.equal(head.lastSequence, 1);
    assert.equal(head.activeOperation, null);
  } finally { cleanup(f.dir); }
});

test('ENOSPC on the intent write leaves a readable head and blocks writes', () => {
  const f = fixture();
  try {
    const restore = failWrites((file) =>
      /\/journal\/operations\/[0-9a-f-]+\/intent\.json$/.test(file));
    try {
      assert.throws(() => applyJournaledCreation(f.bound, [change([f.area])]),
        (e) => e.code === 'ENOSPC');
    } finally { restore(); }
    const head = readHead(f);
    assert.equal(head.lastSequence, 1);
    const operationId = head.activeOperation.operationId;
    assert.match(head.activeOperation.intentDigest, /^[0-9a-f]{64}$/);
    // Reserved but never committed: no commit marker, no outbox index, and
    // the source was never published (applyPlan runs after persistIntent).
    assert.equal(fs.existsSync(
      path.join(f.journal, 'operations', operationId, 'commit.json')), false);
    assert.equal(fs.existsSync(
      path.join(f.journal, 'outbox', `${operationId}.json`)), false);
    assert.equal(fs.existsSync(f.record), false);
    // Fail closed: the wedged reservation refuses every further write.
    assert.throws(
      () => applyJournaledCreation(f.bound, [change([f.area])]),
      (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');
    // Only an explicit abandon resolves it; the sequence never rewinds.
    const opts = { action: 'abandon-prepared', reason: 'enospc test',
      expectedIntentDigest: head.activeOperation.intentDigest };
    assert.equal(prepareJournalRecovery(f.bound, operationId, opts).mode,
      'dry-run');
    assert.equal(recoverJournalOperation(f.bound, operationId, opts).state,
      'abandoned');
    const clean = readHead(f);
    assert.equal(clean.activeOperation, null);
    assert.equal(clean.lastSequence, 1);
    assert.equal(clean.pendingOperations, 0);
    const next = applyJournaledCreation(f.bound, [change([f.area])]);
    assert.equal(next.journalState, 'confirmed');
    assert.equal(readHead(f).lastSequence, 2);
    assert.equal(getJournalOperation(f.bound, next.operationId).state,
      'committed');
  } finally { cleanup(f.dir); }
});

test('ENOSPC on the source publish leaves no committed operation', () => {
  const f = fixture();
  try {
    // applyPlan stages `<dest>.scopegrain-tmp-*.tmp` and publishes by link.
    const restore = failWrites((file) =>
      /\/records\/item(\.scopegrain-tmp-[^/]*\.tmp)?$/.test(file));
    let result;
    try {
      result = applyJournaledCreation(f.bound, [change([f.area])]);
    } finally { restore(); }
    assert.equal(result.status, 'unconfirmed');
    assert.equal(result.journalState, 'prepared');
    assert.ok(result.cause);
    assert.equal(fs.existsSync(f.record), false);
    assert.deepEqual(fs.readdirSync(path.join(f.dir, 'records')), []);
    const head = readHead(f);
    assert.equal(head.activeOperation.operationId, result.operationId);
    assert.throws(
      () => applyJournaledCreation(f.bound, [change([f.area])]),
      (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');
    const recovered = recoverJournalOperation(f.bound, result.operationId,
      { action: 'abandon-prepared', reason: 'enospc test',
        expectedIntentDigest: head.activeOperation.intentDigest });
    assert.equal(recovered.state, 'abandoned');
    assert.equal(readHead(f).activeOperation, null);
    assert.equal(fs.existsSync(f.record), false);
  } finally { cleanup(f.dir); }
});

test('ENOSPC on the commit marker never half-commits silently', () => {
  const f = fixture();
  try {
    const restore = failWrites((file) =>
      /\/journal\/operations\/[0-9a-f-]+\/commit\.json$/.test(file));
    let result;
    try {
      result = applyJournaledCreation(f.bound, [change([f.area])]);
    } finally { restore(); }
    // The source is applied but unconfirmed: the head pointer stays active,
    // so the journal demands recovery instead of accepting new writes.
    assert.equal(result.status, 'committed');
    assert.equal(result.journalState, 'pending-finalization');
    assert.ok(result.cause);
    assert.equal(fs.existsSync(f.record), true);
    assert.equal(fs.existsSync(path.join(
      f.journal, 'operations', result.operationId, 'commit.json')), false);
    const head = readHead(f);
    assert.equal(head.activeOperation.operationId, result.operationId);
    // A new source (not a noop, not a conflicting rewrite) must be refused:
    // the active pointer blocks any journaled write until recovery.
    const fresh = { sourceKind: 'task', recordId: 'item2', sourceRevision: 0,
      areaIds: [f.area], file: { rel: 'records/item2', content: 'other' } };
    assert.throws(
      () => applyJournaledCreation(f.bound, [fresh]),
      (e) => e.code === 'JOURNAL_RECOVERY_REQUIRED');
    // Without a commit marker the operation reads as 'prepared', so the only
    // accepted decision is abandon (which preserves the applied source);
    // finalize-committed is refused for a marker that never landed.
    const digest = head.activeOperation.intentDigest;
    assert.throws(() => prepareJournalRecovery(f.bound, result.operationId,
      { action: 'finalize-committed', reason: 'enospc test',
        expectedIntentDigest: digest }),
    (e) => e.code === 'JOURNAL_RECOVERY_CONFLICT');
    recoverJournalOperation(f.bound, result.operationId,
      { action: 'abandon-prepared', reason: 'enospc test',
        expectedIntentDigest: digest });
    assert.equal(readHead(f).activeOperation, null);
    assert.equal(fs.existsSync(f.record), true); // preservesSources
  } finally { cleanup(f.dir); }
});
