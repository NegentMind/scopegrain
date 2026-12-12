// SPDX-License-Identifier: Apache-2.0
// Task lifecycle cases (contract cases 11-12 plus stored-data gates).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  createTask, getTask, getTaskForRepair, listTasks, prepareTask, taskFilePath,
} from '../src/core/tasks.mjs';
import {
  checkAction, evaluateTaskRepair, repairTaskEvidence, transitionTask,
  updateTaskMeta,
} from '../src/core/transition.mjs';
import { applyPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { getPlan, nextPlanTasks, preparePlan } from '../src/core/plans.mjs';
import {
  checklistFindings, createChecklist, getChecklist, listChecklists,
  listChecklistsDetailed, markChecklistItem,
} from '../src/core/checklists.mjs';
import { cmdTask } from '../src/cli/task.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from '../src/core/locks.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, trySymlink, writeJson,
} from './helpers.mjs';

function setup() {
  const dir = makeTempDir('tasks');
  const config = createConfig(dir, VALID_ANSWERS, {});
  writeJson(dir, '.scopegrain/config.json', config);
  const ctx = resolveContext({ project: dir });
  const task = createTask(ctx, {
    title: 'T', contract: 'C', authorContext: 'author-ctx', scope: ['src/x'],
  });
  return { dir, ctx, task };
}

function step(ctx, id, to, rev, evidence = {}) {
  return transitionTask(ctx, { id, to, expectedRevision: rev, ...evidence });
}

const VERIFY_OK = {
  checks: [{ command: 'npm test', cwd: '.', status: 'pass', evidence: 'log:1' }],
};
const FRESH_REVIEW = {
  mode: 'fresh', reviewer: 'rev', authorContext: 'author-ctx',
  reviewerContext: 'reviewer-ctx', verdict: 'approve',
};

function toReview(ctx, task) {
  step(ctx, task.id, 'ACT', 0);
  step(ctx, task.id, 'VERIFY', 1);
  step(ctx, task.id, 'EVALUATE', 2);
  return step(ctx, task.id, 'REVIEW', 3);
}

test('create writes JSON with PLAN state and revision 0', () => {
  const { dir, ctx, task } = setup();
  try {
    assert.equal(task.state, 'PLAN');
    assert.equal(task.revision, 0);
    assert.ok(fs.existsSync(taskFilePath(ctx, task.id)));
    assert.throws(
      () => createTask(ctx, { title: 't', contract: 'c', authorContext: 'a', bogus: 1 }),
      (e) => e.code === 'UNKNOWN_KEY');
    assert.throws(
      () => createTask(ctx, { title: '', contract: 'c', authorContext: 'a' }),
      (e) => e.code === 'INVALID_VALUE');
    assert.throws(
      () => createTask(ctx, { title: 't', contract: 'c', authorContext: 'a', scope: ['../x'] }),
      (e) => e.code === 'INVALID_PATH' || e.code === 'RESERVED_PATH');
  } finally { cleanup(dir); }
});

test('duplicate scope entries are deduplicated at create', () => {
  const { dir, ctx } = setup();
  try {
    const dup = createTask(ctx, {
      title: 'T2', contract: 'C', authorContext: 'a',
      scope: ['src/a', 'src/b', 'src/a'],
    });
    assert.deepEqual(dup.scope, ['src/a', 'src/b']);
    // A stored record that already carries duplicates stays readable —
    // canonicalization happens at create, not as a read-time migration.
    const file = taskFilePath(ctx, dup.id);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.scope = ['src/a', 'src/a'];
    fs.writeFileSync(file, JSON.stringify(data));
    assert.deepEqual(getTask(ctx, dup.id).scope, ['src/a', 'src/a']);
  } finally { cleanup(dir); }
});

test('history events carry runId; stored events without it stay valid', () => {
  const { dir, ctx, task } = setup();
  try {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    assert.match(task.history[0].runId, UUID);
    const moved = step(ctx, task.id, 'ACT', 0);
    const ev = moved.history.at(-1);
    assert.equal(ev.event, 'transition');
    assert.match(ev.runId, UUID);
    assert.notEqual(ev.runId, task.history[0].runId);
    // Stored records written before the field existed stay readable.
    const file = taskFilePath(ctx, task.id);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const h of data.history) delete h.runId;
    fs.writeFileSync(file, JSON.stringify(data));
    assert.ok(getTask(ctx, task.id));
    // A malformed runId fails the stored shape.
    data.history[0].runId = 'not-a-uuid';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('createKey dedups active records; terminal outcomes free the key', () => {
  const { dir, ctx } = setup();
  try {
    const a = createTask(ctx, { title: 'K1', contract: 'C',
      authorContext: 'a', createKey: 'key-1' });
    assert.equal(a.createKey, 'key-1');
    // Retried creation with the same key is an explicit conflict —
    // never a silent return of the existing record.
    for (const fn of [createTask, prepareTask]) {
      assert.throws(() => fn(ctx, { title: 'K1b', contract: 'C',
        authorContext: 'a', createKey: 'key-1' }),
        (e) => e.code === 'TASK_CONFLICT');
    }
    // A different key is unaffected.
    createTask(ctx, { title: 'K2', contract: 'C', authorContext: 'a',
      createKey: 'key-2' });
    // ABANDON frees the key.
    step(ctx, a.id, 'ABANDON', 0);
    const b = createTask(ctx, { title: 'K1 retry', contract: 'C',
      authorContext: 'a', createKey: 'key-1' });
    assert.equal(b.createKey, 'key-1');
    // cancelled disposition frees it too.
    const c = createTask(ctx, { title: 'K3', contract: 'C',
      authorContext: 'a', createKey: 'key-3' });
    updateTaskMeta(ctx, { id: c.id, expectedRevision: 0,
      disposition: { kind: 'cancelled', reason: 'superseded' } });
    assert.throws(() => createTask(ctx, { title: 'X', contract: 'C',
      authorContext: 'a', createKey: 'key-2' }),
      (e) => e.code === 'TASK_CONFLICT');
    createTask(ctx, { title: 'K3 retry', contract: 'C',
      authorContext: 'a', createKey: 'key-3' });
    // Shape: stored createKey must be a non-empty string.
    const file = taskFilePath(ctx, b.id);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.createKey = '  ';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => getTask(ctx, b.id),
      (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('valid/invalid transitions, UUID traversal, stale revision', () => {
  const { dir, ctx, task } = setup();
  try {
    const next = step(ctx, task.id, 'ACT', 0);
    assert.equal(next.state, 'ACT');
    assert.equal(next.revision, 1);
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 1),
      (e) => e.code === 'INVALID_TRANSITION');
    assert.throws(() => step(ctx, task.id, 'VERIFY', 0),
      (e) => e.code === 'REVISION_MISMATCH');
    assert.throws(() => getTask(ctx, '../../etc/passwd'),
      (e) => e.code === 'INVALID_ID');
    assert.throws(() => step(ctx, task.id, 'NOWHERE', 1),
      (e) => e.code === 'INVALID_STATE');
    assert.throws(
      () => transitionTask(ctx, { id: task.id, to: 'STALL', expectedRevision: 1, bogus: 1 }),
      (e) => e.code === 'UNKNOWN_KEY');
  } finally { cleanup(dir); }
});

test('an existing lock is a conflict, never recovered', () => {
  const { dir, ctx, task } = setup();
  try {
    const lock = taskFilePath(ctx, task.id) + '.lock';
    fs.writeFileSync(lock, 'held', { flag: 'wx' });
    assert.throws(() => step(ctx, task.id, 'ACT', 0),
      (e) => e.code === 'TASK_LOCKED');
    fs.rmSync(lock);
    const after = step(ctx, task.id, 'ACT', 0);
    assert.equal(after.state, 'ACT');
    assert.ok(!fs.existsSync(lock));
  } finally { cleanup(dir); }
});

test('corrupt task files surface; non-UUID names are malformed', () => {
  const { dir, ctx, task } = setup();
  try {
    fs.writeFileSync(taskFilePath(ctx, task.id), '{broken json');
    writeJson(dir, 'docs/agent/tasks/not-a-uuid.json', { hello: 1 });
    const listed = listTasks(ctx);
    assert.equal(listed.tasks.length, 0);
    assert.equal(listed.malformed.length, 2);
    assert.ok(listed.malformed.every((m) => m.error.code === 'TASK_MALFORMED'));
    assert.throws(() => getTask(ctx, task.id), (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('stored id that disagrees with filename is malformed', () => {
  const { dir, ctx, task } = setup();
  try {
    const file = taskFilePath(ctx, task.id);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.id = '11111111-1111-4111-8111-111111111111';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');
  } finally { cleanup(dir); }
});

test('malformed history, scope and stored evidence are rejected', () => {
  const { dir, ctx, task } = setup();
  try {
    const file = taskFilePath(ctx, task.id);
    const bytes = fs.readFileSync(file);
    const data = JSON.parse(bytes.toString('utf8'));
    data.history = 'oops';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => getTask(ctx, task.id), (e) => e.code === 'TASK_MALFORMED');
    const d2 = JSON.parse(bytes.toString('utf8'));
    d2.scope = ['a/../b'];
    fs.writeFileSync(file, JSON.stringify(d2));
    assert.throws(() => getTask(ctx, task.id), (e) => e.code === 'TASK_MALFORMED');
    const d3 = JSON.parse(bytes.toString('utf8'));
    d3.verification = { checks: [{ command: 'x', cwd: '.', status: 'bogus', evidence: 'e' }] };
    fs.writeFileSync(file, JSON.stringify(d3));
    assert.throws(() => getTask(ctx, task.id), (e) => e.code === 'TASK_MALFORMED');
    // 'fail'/'error' are honest recordable statuses, not malformed data.
    const d4 = JSON.parse(bytes.toString('utf8'));
    d4.verification = { checks: [{ command: 'x', cwd: '.', status: 'fail', evidence: 'e' }] };
    fs.writeFileSync(file, JSON.stringify(d4));
    assert.equal(getTask(ctx, task.id).verification.checks[0].status, 'fail');
    fs.writeFileSync(file, bytes); // restore valid bytes
    assert.equal(getTask(ctx, task.id).state, 'PLAN');
  } finally { cleanup(dir); }
});

test('scope entries that cross a symlink are rejected at create', (t) => {
  const dir = makeTempDir('tasks-link');
  try {
    const config = createConfig(dir, VALID_ANSWERS, {});
    writeJson(dir, '.scopegrain/config.json', config);
    writeJson(dir, 'real/package.json', { name: 'x' });
    const ctx = resolveContext({ project: dir });
    let made = false;
    try {
      fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'), 'junction');
      made = true;
    } catch (e) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(e.code)) {
        t.skip(`symlink creation unavailable: ${e.code}`);
        return;
      }
      throw e;
    }
    if (made) {
      assert.throws(
        () => createTask(ctx, {
          title: 'T', contract: 'C', authorContext: 'a', scope: ['link/package.json'],
        }),
        (e) => e.code === 'SYMLINK_REJECTED');
    }
  } finally { cleanup(dir); }
});

test('ACCEPT requires valid evidence; failures leave state unchanged', () => {
  const { dir, ctx, task } = setup();
  try {
    toReview(ctx, task);
    const before = fs.readFileSync(taskFilePath(ctx, task.id));
    const bad = [
      {},
      { verification: { checks: [{ command: 'x', cwd: '.', status: 'fail', evidence: 'e' }] }, review: FRESH_REVIEW },
      { verification: VERIFY_OK, review: { ...FRESH_REVIEW, reviewerContext: 'author-ctx' } },
      { verification: VERIFY_OK, review: { ...FRESH_REVIEW, authorContext: 'other' } },
      { verification: VERIFY_OK, review: { mode: 'waived', verdict: 'approve', owner: 'o' } },
    ];
    for (const ev of bad) {
      assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, ev));
      const after = fs.readFileSync(taskFilePath(ctx, task.id));
      assert.ok(after.equals(before), 'failed transition must not alter bytes');
    }
    const accepted = step(ctx, task.id, 'ACCEPT', 4, {
      verification: VERIFY_OK, review: FRESH_REVIEW,
    });
    assert.equal(accepted.state, 'ACCEPT');
    assert.equal(accepted.revision, 5);
  } finally { cleanup(dir); }
});

test('open or failed checklist items block REVIEW -> ACCEPT', () => {
  const { dir, ctx, task } = setup();
  try {
    const evidence = { verification: VERIFY_OK, review: FRESH_REVIEW };
    // pending blocks.
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate',
      items: [{ text: 'docs updated' }, { text: 'owner sign-off' }] });
    toReview(ctx, task);
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, evidence),
      (e) => e.code === 'ACCEPT_CHECKLIST_OPEN');
    assert.equal(getTask(ctx, task.id).state, 'REVIEW');
    // 'na' does not block but 'fail' does.
    markChecklistItem(ctx, chk.id, 'CHK001', { status: 'na' });
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, evidence),
      (e) => e.code === 'ACCEPT_CHECKLIST_OPEN');
    markChecklistItem(ctx, chk.id, 'CHK002', { status: 'fail' });
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, evidence),
      (e) => e.code === 'ACCEPT_CHECKLIST_OPEN');
    // All resolved -> ACCEPT proceeds.
    markChecklistItem(ctx, chk.id, 'CHK002', { status: 'pass' });
    assert.equal(step(ctx, task.id, 'ACCEPT', 4, evidence).state, 'ACCEPT');
    // A task without checklists is unaffected (same evidence path as the
    // existing ACCEPT test).
  } finally { cleanup(dir); }
});

test('concurrent checklist marks serialize: lock blocks, stale CAS loses nothing', () => {
  const { dir, ctx, task } = setup();
  try {
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate',
      items: [{ text: 'first' }, { text: 'second' }] });
    const file = path.join(dir, '.scopegrain', 'checklists', `${chk.id}.json`);
    // A live marker holding the lock: a second reviewer is refused, never
    // silently overwrites (the lost-update the lock prevents).
    const held = acquireVerifiedLock(`${file}.lock`, 'CHECKLIST_LOCKED',
      'held by test');
    try {
      assert.throws(
        () => markChecklistItem(ctx, chk.id, 'CHK001', { status: 'fail' }),
        (e) => e.code === 'CHECKLIST_LOCKED');
    } finally { releaseVerifiedLock(held); }
    assert.equal(getChecklist(ctx, chk.id).items[0].status, 'pending');
    // Serialized CAS: both reviewers read revision 0; the second's stale
    // expectation conflicts instead of clobbering the first mark.
    const first = markChecklistItem(ctx, chk.id, 'CHK001',
      { status: 'fail', expectedRevision: 0 });
    assert.equal(first.revision, 1);
    assert.throws(() => markChecklistItem(ctx, chk.id, 'CHK002',
      { status: 'pass', expectedRevision: 0 }),
      (e) => e.code === 'REVISION_MISMATCH');
    const stored = getChecklist(ctx, chk.id);
    assert.equal(stored.items[0].status, 'fail'); // first mark preserved
    assert.equal(stored.items[1].status, 'pending'); // stale mark not applied
    // Atomic write leaves no temporaries or lock behind.
    const names = fs.readdirSync(path.dirname(file));
    assert.deepEqual(names.filter((n) => n.includes('.tmp-')), []);
    assert.equal(names.includes(`${chk.id}.json.lock`), false);
  } finally { cleanup(dir); }
});

// 340: mark must publish a complete write or nothing. A short writeSync
// (partial write) used to be ignored, publishing truncated JSON; the
// exclusive-write loop must complete the document instead.
test('checklist mark completes a partial write instead of publishing truncated JSON (340)', () => {
  const { dir, ctx, task } = setup();
  try {
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    const origWrite = fs.writeSync;
    let truncated = false;
    fs.writeSync = function (fd, data, offset, length, position) {
      if (!truncated && typeof data === 'string' && data.length > 200) {
        truncated = true;
        return origWrite.call(fs, fd, data.slice(0, 100));
      }
      if (!truncated && Buffer.isBuffer(data) && data.length > 200) {
        truncated = true;
        return origWrite.call(fs, fd, data, offset ?? 0, 100, position);
      }
      return arguments.length > 2
        ? origWrite.call(fs, fd, data, offset, length, position)
        : origWrite.call(fs, fd, data);
    };
    let marked;
    try {
      marked = markChecklistItem(ctx, chk.id, 'CHK001', { status: 'pass' });
    } finally { fs.writeSync = origWrite; }
    assert.equal(truncated, true);
    assert.equal(marked.items[0].status, 'pass');
    const stored = getChecklist(ctx, chk.id); // parses: not truncated
    assert.equal(stored.items[0].status, 'pass');
    assert.equal(stored.revision, 1);
  } finally { cleanup(dir); }
});

// 340: a failed rename publishes nothing — destination bytes intact, no
// temporaries left, no lock held.
test('checklist mark failed rename leaves destination intact, no temp or lock (340)', () => {
  const { dir, ctx, task } = setup();
  try {
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    const file = path.join(dir, '.scopegrain', 'checklists', `${chk.id}.json`);
    const before = fs.readFileSync(file);
    const origRename = fs.renameSync;
    fs.renameSync = function (from, to, ...args) {
      if (String(to).endsWith(`${chk.id.toLowerCase()}.json`)) {
        throw Object.assign(new Error('ENOENT injected'), { code: 'ENOENT' });
      }
      return origRename.call(fs, from, to, ...args);
    };
    try {
      assert.throws(
        () => markChecklistItem(ctx, chk.id, 'CHK001', { status: 'pass' }),
        (e) => e.code === 'ENOENT');
    } finally { fs.renameSync = origRename; }
    assert.ok(fs.readFileSync(file).equals(before),
      'failed rename must not alter destination bytes');
    const names = fs.readdirSync(path.dirname(file));
    assert.deepEqual(names.filter((n) => n.includes('.tmp-')), []);
    assert.equal(names.includes(`${chk.id}.json.lock`), false);
  } finally { cleanup(dir); }
});

// 340: when the exclusive temp open loses (foreign file at the temp path),
// the error propagates and the foreign file is never deleted — only a
// temp whose exclusive write succeeded is owned (updateTaskMeta pattern).
test('checklist mark never deletes a foreign temp it failed to open exclusively (340)', () => {
  const { dir, ctx, task } = setup();
  try {
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    const file = path.join(dir, '.scopegrain', 'checklists', `${chk.id}.json`);
    const before = fs.readFileSync(file);
    const suffix = Buffer.from([0xde, 0xad, 0xbe, 0xef]).toString('hex');
    const foreign = `${file}.tmp-${process.pid}-${suffix}`;
    fs.writeFileSync(foreign, 'FOREIGN\n');
    const origRandom = crypto.randomBytes;
    crypto.randomBytes = () => Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    try {
      assert.throws(
        () => markChecklistItem(ctx, chk.id, 'CHK001', { status: 'pass' }));
    } finally { crypto.randomBytes = origRandom; }
    assert.equal(fs.readFileSync(foreign, 'utf8'), 'FOREIGN\n');
    assert.ok(fs.readFileSync(file).equals(before),
      'failed exclusive open must not alter destination bytes');
    const names = fs.readdirSync(path.dirname(file))
      .filter((n) => n !== path.basename(foreign));
    assert.deepEqual(names.filter((n) => n.includes('.tmp-')), []);
    assert.equal(names.includes(`${chk.id}.json.lock`), false);
  } finally { cleanup(dir); }
});

// 340: with no checklists directory yet, mark surfaces the semantic
// NOT_FOUND of getChecklist, never a raw ENOENT from the lock open.
test('checklist mark without checklists directory throws NOT_FOUND, no raw ENOENT (340)', () => {
  const { dir, ctx } = setup();
  try {
    assert.equal(
      fs.existsSync(path.join(dir, '.scopegrain', 'checklists')), false);
    assert.throws(
      () => markChecklistItem(ctx, crypto.randomUUID(), 'CHK001',
        { status: 'pass' }),
      (e) => e.code === 'NOT_FOUND');
    const names = fs.readdirSync(path.join(dir, '.scopegrain', 'checklists'));
    assert.deepEqual(names.filter((n) => n.includes('.tmp-') || n.endsWith('.lock')), []);
  } finally { cleanup(dir); }
});

test('an unreadable checklist blocks ACCEPT instead of disappearing', () => {
  const { dir, ctx, task } = setup();
  try {
    const evidence = { verification: VERIFY_OK, review: FRESH_REVIEW };
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    toReview(ctx, task);
    // Mark the item fail BEFORE corrupting the file (317 point 6): the
    // blocker after corruption must be the MALFORMED finding, not a
    // stale fail read from the pre-corruption bytes.
    markChecklistItem(ctx, chk.id, 'CHK001',
      { status: 'fail', expectedRevision: 0 });
    // A corrupt record used to be swallowed by listChecklists, so the
    // ACCEPT gate saw no checklist at all and passed.
    const file = path.join(dir, '.scopegrain', 'checklists', `${chk.id}.json`);
    fs.writeFileSync(file, '{ not json');
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, evidence),
      (e) => e.code === 'ACCEPT_CHECKLIST_OPEN'
        && /checklist finding\(s\)/.test(e.message)
        && /CHECKLIST_MALFORMED/.test(e.message)
        && !/item\(s\)/.test(e.message)
        && !/CHECKLIST_FAIL/.test(e.message));
    assert.equal(getTask(ctx, task.id).state, 'REVIEW');
    assert.equal(getTask(ctx, task.id).revision, 4);
  } finally { cleanup(dir); }
});

test('a parseable checklist without a valid taskId blocks ACCEPT as MALFORMED (317)', () => {
  const { dir, ctx, task } = setup();
  try {
    const evidence = { verification: VERIFY_OK, review: FRESH_REVIEW };
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    const dirChk = path.join(dir, '.scopegrain', 'checklists');
    const file = path.join(dirChk, `${chk.id}.json`);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    // id/taskId/title are identity fields: a parseable record missing or
    // mistyping any of them is MALFORMED, never silently unattributable.
    for (const mutate of [
      (r) => { delete r.taskId; },
      (r) => { r.taskId = 'not-a-uuid'; },
      (r) => { delete r.id; },
      (r) => { r.id = 'nope'; },
      (r) => { delete r.title; },
      (r) => { r.title = '  '; },
    ]) {
      const variant = structuredClone(stored);
      mutate(variant);
      fs.writeFileSync(file, JSON.stringify(variant, null, 2) + '\n');
      assert.throws(() => getChecklist(ctx, chk.id),
        (e) => e.code === 'MALFORMED');
    }
    // Without a valid taskId the record matches no task: before 317 it
    // was filtered out of every task's findings and ACCEPT passed.
    const noTaskId = structuredClone(stored);
    delete noTaskId.taskId;
    fs.writeFileSync(file, JSON.stringify(noTaskId, null, 2) + '\n');
    const findings = checklistFindings(ctx, task.id);
    assert.ok(findings.some((f) => f.code === 'CHECKLIST_MALFORMED'
      && f.severity === 'blocking'));
    toReview(ctx, task);
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 4, evidence),
      (e) => e.code === 'ACCEPT_CHECKLIST_OPEN'
        && /CHECKLIST_MALFORMED/.test(e.message));
    assert.equal(getTask(ctx, task.id).state, 'REVIEW');
    assert.equal(getTask(ctx, task.id).revision, 4);
  } finally { cleanup(dir); }
});

test('checklist with a non-canonical timestamp is MALFORMED, never date-ordered (504)', () => {
  const { dir, ctx, task } = setup();
  try {
    const chk = createChecklist(ctx, { taskId: task.id,
      title: 'Reviewer gate', items: [{ text: 'must pass' }] });
    const dirChk = path.join(dir, '.scopegrain', 'checklists');
    const file = path.join(dirChk, `${chk.id}.json`);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Canonical ...sssZ is the only form date-ordered lists may compare
    // lexicographically (the tasks/sessions round-trip rule). An offset
    // or millis-less stamp parses fine but is not canonical: it must
    // fall to malformed[] instead of sorting by its local-time digits —
    // e.g. 2026-01-01T13:00:00.000+02:00 is 11:00Z, yet its digits sort
    // AFTER a true 12:00Z record (504).
    for (const mutate of [
      (r) => { r.createdAt = '2026-01-01T13:00:00.000+02:00'; },
      (r) => { r.updatedAt = '2026-01-01T13:00:00.000+02:00'; },
      (r) => { r.updatedAt = '2026-01-01T00:00:00Z'; },
      (r) => { delete r.updatedAt; },
    ]) {
      const variant = structuredClone(stored);
      mutate(variant);
      fs.writeFileSync(file, JSON.stringify(variant, null, 2) + '\n');
      assert.throws(() => getChecklist(ctx, chk.id),
        (e) => e.code === 'MALFORMED');
    }
    // Routing: the detailed listing surfaces it as malformed and the
    // findings gate blocks on it; the valid-only list never carries it.
    const offset = structuredClone(stored);
    offset.updatedAt = '2026-01-01T13:00:00.000+02:00';
    fs.writeFileSync(file, JSON.stringify(offset, null, 2) + '\n');
    const detailed = listChecklistsDetailed(ctx);
    assert.deepEqual(detailed.checklists, []);
    assert.deepEqual(detailed.malformed.map((m) => m.file),
      [`${chk.id}.json`]);
    assert.ok(checklistFindings(ctx, task.id).some(
      (fd) => fd.code === 'CHECKLIST_MALFORMED'
        && fd.severity === 'blocking'));
    // Control: the untouched canonical record loads and lists.
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    assert.equal(getChecklist(ctx, chk.id).id, chk.id);
    assert.deepEqual(listChecklists(ctx).map((c) => c.id), [chk.id]);
  } finally { cleanup(dir); }
});

test('CLI checklist listing shows malformed files in deterministic order (317)', async () => {
  const { dir, ctx, task } = setup();
  try {
    const dirChk = path.join(dir, '.scopegrain', 'checklists');
    fs.mkdirSync(dirChk, { recursive: true });
    // Fixed-UUID neighbours: 000… is corrupt, 888… is valid/pending,
    // fff… is parseable but unattributable. Sorted filename order is
    // the contract for both `first:` and the listed entries.
    const corruptId = '00000000-0000-4000-8000-000000000001';
    const validId = '88888888-8888-4888-8888-888888888888';
    const orphanId = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
    const at = '2026-01-01T00:00:00.000Z';
    const valid = {
      schemaVersion: 1, id: validId, taskId: task.id,
      title: 'Reviewer gate',
      items: [{ id: 'CHK001', text: 'must pass', status: 'pending',
        note: null }],
      revision: 0, createdAt: at, updatedAt: at,
    };
    fs.writeFileSync(path.join(dirChk, `${corruptId}.json`), '{ not json');
    fs.writeFileSync(path.join(dirChk, `${validId}.json`),
      JSON.stringify(valid, null, 2) + '\n');
    const orphan = { ...valid, id: orphanId };
    delete orphan.taskId;
    fs.writeFileSync(path.join(dirChk, `${orphanId}.json`),
      JSON.stringify(orphan, null, 2) + '\n');
    // Core + backward-compatible plain list (valid only, sorted).
    const detailed = listChecklistsDetailed(ctx);
    assert.deepEqual(detailed.checklists.map((c) => c.id), [validId]);
    assert.deepEqual(detailed.malformed.map((m) => m.file),
      [`${corruptId}.json`, `${orphanId}.json`]);
    assert.ok(detailed.malformed.every((m) => typeof m.error.code === 'string'
      && typeof m.error.message === 'string'));
    assert.deepEqual(listChecklists(ctx).map((c) => c.id), [validId]);
    // Findings walk the same sorted order, so `first:` is stable.
    const findings = checklistFindings(ctx, task.id);
    assert.deepEqual(findings.map((f) => f.code),
      ['CHECKLIST_MALFORMED', 'CHECKLIST_OPEN', 'CHECKLIST_MALFORMED']);
    assert.match(findings[0].detail, new RegExp(`^${corruptId}\\.json:`));
    // CLI surface mirrors the API: malformed is shown, never hidden
    // behind an empty-looking list while the operator is blocked.
    const listed = await cmdTask('checklist', [], { '--project': dir }, {});
    assert.deepEqual(listed.checklists.map((c) => c.id), [validId]);
    assert.deepEqual(listed.malformed.map((m) => m.file),
      [`${corruptId}.json`, `${orphanId}.json`]);
  } finally { cleanup(dir); }
});

test('task repair clears only invalid stored evidence with CAS and audit', () => {
  const { dir, ctx, task } = setup();
  try {
    const file = taskFilePath(ctx, task.id);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    stored.review = FRESH_REVIEW; // valid: repair must preserve it
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    assert.throws(() => getTask(ctx, task.id),
      (e) => e.code === 'TASK_MALFORMED');
    const input = (over = {}) => ({
      id: task.id, expectedRevision: task.revision,
      clear: ['verification'], reason: 'corrupt evidence',
      actor: 'owner', ...over,
    });
    // CAS: a stale revision never repairs.
    assert.throws(() => repairTaskEvidence(ctx, input({ expectedRevision: 99 })),
      (e) => e.code === 'REVISION_MISMATCH');
    // Valid evidence is never cleared: explicit error, zero bytes written.
    const before = fs.readFileSync(file);
    assert.throws(() => repairTaskEvidence(ctx, input({ clear: ['review'] })),
      (e) => e.code === 'INVALID_VALUE');
    assert.ok(fs.readFileSync(file).equals(before));
    const repaired = repairTaskEvidence(ctx, input());
    assert.equal(repaired.revision, task.revision + 1);
    assert.equal(repaired.verification, null);
    assert.deepEqual(repaired.review, FRESH_REVIEW); // partial repair kept it
    const last = repaired.history.at(-1);
    assert.equal(last.event, 'evidence-repair');
    assert.deepEqual(last.fields, ['verification']);
    assert.equal(last.reason, 'corrupt evidence');
    assert.equal(last.actor, 'owner');
    // The record reads again and the repair is audited.
    const reread = getTask(ctx, task.id);
    assert.equal(reread.revision, repaired.revision);
    assert.equal(reread.history.at(-1).event, 'evidence-repair');
    // Nothing left to clear -> explicit error, never a silent no-op.
    assert.throws(() => repairTaskEvidence(ctx, input({
      expectedRevision: repaired.revision })),
      (e) => e.code === 'INVALID_VALUE');
  } finally { cleanup(dir); }
});

test('repair clears verification and review in one call, in clear order', () => {
  const { dir, ctx, task } = setup();
  try {
    const file = taskFilePath(ctx, task.id);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    stored.review = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    // One mixed clear (one corrupt, one valid) refuses whole: no partial
    // writes, the record stays byte-identical for a corrected retry.
    stored.review = FRESH_REVIEW;
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    const mixedBefore = fs.readFileSync(file);
    assert.throws(() => repairTaskEvidence(ctx, {
      id: task.id, expectedRevision: task.revision,
      clear: ['verification', 'review'], reason: 'corrupt evidence',
      actor: 'owner',
    }), (e) => e.code === 'INVALID_VALUE');
    assert.ok(fs.readFileSync(file).equals(mixedBefore));
    // Both corrupt: a single call clears both, and the audit entry keeps
    // the caller's clear order (review first here, not a canonical sort).
    const both = JSON.parse(fs.readFileSync(file, 'utf8'));
    both.review = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(both, null, 2) + '\n');
    const repaired = repairTaskEvidence(ctx, {
      id: task.id, expectedRevision: task.revision,
      clear: ['review', 'verification'], reason: 'corrupt evidence',
      actor: 'owner',
    });
    assert.equal(repaired.revision, task.revision + 1);
    assert.equal(repaired.verification, null);
    assert.equal(repaired.review, null);
    const last = repaired.history.at(-1);
    assert.equal(last.event, 'evidence-repair');
    assert.deepEqual(last.fields, ['review', 'verification']);
    assert.equal(getTask(ctx, task.id).revision, repaired.revision);
  } finally { cleanup(dir); }
});

test('repair fails closed on owned-store tasks without touching any byte', () => {
  const { dir, ctx, task } = setup();
  try {
    const file = taskFilePath(ctx, task.id);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    // An owned-store record carries its ownership sidecar: the legacy
    // tmp+rename writer must never rewrite it behind the chain's back.
    const sidecarRel =
      `${ctx.config.paths.state}/record-ownership/task/${task.id}.json`;
    writeJson(dir, sidecarRel, { marker: 'ownership metadata exists' });
    const taskBefore = fs.readFileSync(file);
    const sidecarBefore =
      fs.readFileSync(path.join(dir, ...sidecarRel.split('/')), 'utf8');
    const input = {
      id: task.id, expectedRevision: task.revision,
      clear: ['verification'], reason: 'corrupt evidence', actor: 'owner',
    };
    // Preview (the evaluate path CLI/MCP share) refuses exactly like apply.
    assert.throws(
      () => evaluateTaskRepair(ctx, getTaskForRepair(ctx, task.id), input),
      (e) => e.code === 'OWNED_TASK_REPAIR_UNSUPPORTED');
    assert.throws(() => repairTaskEvidence(ctx, input),
      (e) => e.code === 'OWNED_TASK_REPAIR_UNSUPPORTED');
    assert.ok(fs.readFileSync(file).equals(taskBefore));
    assert.equal(
      fs.readFileSync(path.join(dir, ...sidecarRel.split('/')), 'utf8'),
      sidecarBefore);
  } finally { cleanup(dir); }
});

test('repair unblocks a plan whose member record is malformed', () => {
  const { dir, ctx } = setup();
  try {
    const prepared = preparePlan(ctx, {
      key: 'rel-r', title: 'R', authorContext: 'author-ctx',
      tasks: [{ key: 'm', title: 'M', contract: 'c', scope: [],
        dependsOn: [] }],
    });
    applyPlan(dir, preflightPlan(dir, prepared.files));
    const memberId = getPlan(ctx, 'rel-r').tasks[0].id;
    const file = taskFilePath(ctx, memberId);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    stored.verification = { bogus: true };
    fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
    // A malformed member blocks reading the whole plan...
    assert.throws(() => nextPlanTasks(ctx, 'rel-r'),
      (e) => e.code === 'TASK_MALFORMED');
    repairTaskEvidence(ctx, {
      id: memberId, expectedRevision: stored.revision,
      clear: ['verification'], reason: 'corrupt evidence', actor: 'owner',
    });
    // ...and the plan lists again after the repair.
    assert.equal(nextPlanTasks(ctx, 'rel-r').length, 1);
  } finally { cleanup(dir); }
});

test('REVIEW -> REVIEW attaches evidence; other self-loops are rejected', () => {
  const { dir, ctx, task } = setup();
  try {
    toReview(ctx, task); // state REVIEW, revision 4
    const file = taskFilePath(ctx, task.id);
    const before = fs.readFileSync(file);
    // An evidence-less self-loop is a no-op revision bump: rejected.
    assert.throws(() => step(ctx, task.id, 'REVIEW', 4),
      (e) => e.code === 'INVALID_TRANSITION');
    // CAS still applies to the evidence-attach path.
    assert.throws(() => step(ctx, task.id, 'REVIEW', 3, { review: FRESH_REVIEW }),
      (e) => e.code === 'REVISION_MISMATCH');
    assert.ok(fs.readFileSync(file).equals(before),
      'rejected self-loops must not alter bytes');
    // Attach verification while parked: state stays, revision advances.
    const withVerify = step(ctx, task.id, 'REVIEW', 4, {
      verification: VERIFY_OK,
    });
    assert.equal(withVerify.state, 'REVIEW');
    assert.equal(withVerify.revision, 5);
    assert.deepEqual(withVerify.verification, VERIFY_OK);
    // Attach review on a second self-loop: verification is preserved.
    const withReview = step(ctx, task.id, 'REVIEW', 5, {
      review: FRESH_REVIEW,
    });
    assert.equal(withReview.state, 'REVIEW');
    assert.equal(withReview.revision, 6);
    assert.deepEqual(withReview.review, FRESH_REVIEW);
    assert.deepEqual(withReview.verification, VERIFY_OK);
    // Evidence accumulated while parked satisfies the ACCEPT gates.
    const accepted = step(ctx, task.id, 'ACCEPT', 6);
    assert.equal(accepted.state, 'ACCEPT');
    // Self-loops on any other state stay invalid.
    assert.throws(() => step(ctx, task.id, 'ACCEPT', 7, { review: FRESH_REVIEW }),
      (e) => e.code === 'INVALID_TRANSITION');
  } finally { cleanup(dir); }
});

test('waiver requires owner, reference and reason; ACT voids evidence', () => {
  const { dir, ctx, task } = setup();
  try {
    toReview(ctx, task);
    const accepted = step(ctx, task.id, 'ACCEPT', 4, {
      verification: VERIFY_OK,
      review: { mode: 'waived', owner: 'o', reference: 'w-1', reason: 'r', verdict: 'approve' },
    });
    assert.equal(accepted.state, 'ACCEPT');
    const back = step(ctx, task.id, 'ACT', 5);
    assert.equal(back.verification, null);
    assert.equal(back.review, null);
  } finally { cleanup(dir); }
});

test('checkAction reports policy allowance for the stored state', () => {
  const { dir, ctx, task } = setup();
  try {
    assert.equal(checkAction(ctx, task.id, 'edit').allowed, false);
    step(ctx, task.id, 'ACT', 0);
    assert.equal(checkAction(ctx, task.id, 'edit').allowed, true);
    assert.throws(() => checkAction(ctx, task.id, 'frobnicate'),
      (e) => e.code === 'INVALID_ACTION');
  } finally { cleanup(dir); }
});
