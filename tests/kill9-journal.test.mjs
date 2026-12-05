// SPDX-License-Identifier: Apache-2.0
// Kill -9 durability: a REAL child process runs journaled creations and
// records each committed operation in a synchronous control log before
// starting the next one. The parent kills it with SIGKILL while the child
// is stopped at an explicit seam inside the next operation. On reopen:
//
//   * every announced operation is durable: committed on disk, source
//     file bytes identical to its content-addressed snapshot
//   * at most ONE un-announced operation exists (the in-flight one), and
//     it is fully consistent — valid intent, complete snapshots — or a
//     reserved-but-unwritten intent recoverable via 'abandon-prepared'
//   * no ghosts: every file under kill9/records is referenced by a
//     persisted intent (sources are written only after the intent is
//     durable), and a committed op's sources match snapshots exactly
//   * a wedged head (activeOperation != null) is resolvable through the
//     structured recovery path, after which the journal is healthy
//
// Platform-honest synchronization: stdout pipes are diagnostics, never the
// control plane. Node's pipe stdio is platform-dependent (synchronous on
// Windows, asynchronous on POSIX), and parent wakeup/batching is a scheduler
// race in either implementation. A wall-clock sleep after observing a line
// can therefore kill before the next operation reaches the journal write
// path on one machine and inside persistIntent on another.
// That was the Windows CI flake class. Instead the child writes complete
// control lines with writeSync and blocks inside its own process either
// immediately before opening the victim operation's staged intent temp or
// after writing a strict prefix of it. The parent waits for the seam FILE,
// then kills. The kill is still a real
// external SIGKILL in the product write path, but the chosen crash point is
// deterministic on POSIX and Windows.
//
// Windows note: process.kill with any signal maps to TerminateProcess —
// SIGKILL is not distinguishable from SIGTERM there, but termination is
// still immediate and untrappable, which is the semantics under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import {
  countJournalPending, getJournalOperation, listJournalPending,
  prepareJournalRecovery, readJournalSnapshot, recoverJournalOperation,
} from '../src/core/journal.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';
import {
  hardKill, sleep, spawnNode,
} from './eval/lib/child-procs.mjs';

const CHILD = fileURLToPath(new URL(
  './eval/lib/kill9-journal-child.mjs', import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fixture() {
  const dir = makeTempDir('kill9');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a] = prepared.workspace.areas.map((area) => area.id);
  return {
    dir, ctx, a,
    bound: bindWorkspace(ctx, { areaIds: [a] }),
    journal: path.join(dir, '.scopegrain/state', 'journal'),
  };
}

function controlFixture() {
  const dir = makeTempDir('kill9-control');
  const announcements = path.join(dir, 'announcements.log');
  fs.writeFileSync(announcements, '');
  return {
    dir,
    announcements,
    seam: path.join(dir, 'intent-seam.json'),
    seamReady: path.join(dir, 'intent-seam.ready'),
  };
}

// Only newline-terminated control lines are decoded. If SIGKILL lands in
// the middle of a control append, the trailing partial bytes are evidence
// of the kill, never a false operation announcement.
function completeControlLines(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8');
  const end = text.lastIndexOf('\n') + 1;
  if (!end) return [];
  return text.slice(0, end).split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0);
}

function readAnnouncements(file) {
  const lines = completeControlLines(file);
  const announced = new Map();
  const failures = [];
  for (const line of lines) {
    const m = /^(DONE|PENDING) ([0-9a-f-]{36}) (\S+)$/.exec(line);
    if (m) announced.set(m[2], { rel: m[3], done: m[1] === 'DONE' });
    if (line.startsWith('FAILED ')) failures.push(line);
  }
  return { lines, announced, failures };
}

async function waitForControlFile(file, child, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (fs.statSync(file).size > 0) return true;
    } catch (e) {
      // Windows filter drivers can transiently deny a stat while scanning a
      // just-closed control file. The bounded wait treats those like absence;
      // every unexpected error remains fatal.
      if (!['ENOENT', 'EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
    }
    if (child.exitCode !== null || child.killed) return false;
    await sleep(5);
  }
  return false;
}

// Runs a real child to the deterministic persistIntent seam, verifies that
// it is still alive there, then SIGKILLs it. All control data is copied to
// memory before the temporary control directory is removed.
async function killAtIntentSeam(f, { ops, victimIndex, mode = 'before' }) {
  const control = controlFixture();
  const seamFlag = mode === 'during' ? '--pause-during-intent' : '--pause-before-intent';
  let child = null;
  try {
    child = spawnNode(CHILD, [
      '--project', f.dir, '--config', '.scopegrain/config.json',
      '--ops', String(ops),
      '--control-dir', control.dir,
      seamFlag, String(victimIndex),
    ], { timeoutMs: 120_000 });
    const reached = await waitForControlFile(control.seamReady, child);
    assert.ok(reached,
      `child never reached the intent seam; stderr: ${child.stderrText}`);
    assert.equal(child.exitCode, null,
      'child exited before the external SIGKILL');
    hardKill(child);
    const exit = await child.exited;
    assert.notEqual(exit.timedOut, true, 'child timed out');
    const seam = JSON.parse(fs.readFileSync(control.seam, 'utf8'));
    const log = readAnnouncements(control.announcements);
    return { exit, seam, log };
  } finally {
    if (child && child.exitCode === null) {
      hardKill(child);
      await child.exited;
    }
    cleanup(control.dir);
  }
}

async function verifyJournal(f, announced) {
  const { bound, dir, journal } = f;
  const head = JSON.parse(
    fs.readFileSync(path.join(journal, 'head.json'), 'utf8'));
  // 1. Every DONE op is durable: committed, source bytes == snapshot.
  //    A PENDING announce means the apply failed after the intent was
  //    durable — the op is consistent 'prepared', never 'committed'.
  const consistent = (opId, { committed }) => {
    const loaded = getJournalOperation(bound, opId);
    if (committed) {
      assert.equal(loaded.state, 'committed',
        `announced op ${opId} is not committed`);
    } else {
      assert.ok(['prepared', 'abandoned'].includes(loaded.state),
        `unconfirmed op ${opId} in unexpected state ${loaded.state}`);
    }
    for (const ev of loaded.intent.events) {
      // A persisted intent implies complete snapshots by write order.
      const snapshot = readJournalSnapshot(bound, opId, ev.eventId);
      if (committed) {
        const abs = path.join(dir, ...ev.sourceRel.split('/'));
        assert.ok(fs.existsSync(abs),
          `committed source missing: ${ev.sourceRel}`);
        assert.ok(fs.readFileSync(abs).equals(snapshot),
          `committed source diverged from snapshot: ${ev.sourceRel}`);
      }
    }
    return loaded;
  };
  const ghostOk = new Set();
  for (const [operationId, info] of announced) {
    const loaded = consistent(operationId, { committed: info.done });
    for (const ev of loaded.intent.events) ghostOk.add(ev.sourceRel);
    if (info.done) {
      assert.ok(fs.existsSync(path.join(dir, ...info.rel.split('/'))),
        `announced source missing: ${info.rel}`);
    }
  }
  // 2. Persisted ops beyond the announced set: at most one (sequential
  // writer). It is either a complete operation or the designed reserved-
  // but-unwritten intent left by a crash inside persistIntent. A missing
  // intent is not corruption by itself: head.activeOperation carries the
  // digest needed to abandon it, and the recovery path validates the rest.
  const opsDir = path.join(journal, 'operations');
  const persisted = fs.existsSync(opsDir)
    ? fs.readdirSync(opsDir).filter((n) => UUID.test(n)) : [];
  const extra = persisted.filter((id) => !announced.has(id));
  assert.ok(extra.length <= 1,
    `more than one un-announced operation persisted: ${extra.join(',')}`);
  const missingIntents = [];
  for (const opId of extra) {
    let loaded;
    try {
      loaded = getJournalOperation(bound, opId); // must validate when present
    } catch (e) {
      assert.equal(e.code, 'JOURNAL_NOT_FOUND',
        `un-announced op ${opId} failed with ${e.code}, not missing intent`);
      assert.equal(head.activeOperation?.operationId, opId,
        `missing intent ${opId} is not the reserved active operation`);
      assert.deepEqual(fs.readdirSync(path.join(opsDir, opId)), [],
        `missing intent ${opId} has unexpected operation artifacts`);
      missingIntents.push(opId);
      continue;
    }
    assert.ok(['prepared', 'committed'].includes(loaded.state),
      `un-announced op ${opId} in unexpected state ${loaded.state}`);
    for (const ev of loaded.intent.events) {
      readJournalSnapshot(bound, opId, ev.eventId);
      ghostOk.add(ev.sourceRel);
    }
    if (loaded.state === 'committed') {
      for (const ev of loaded.intent.events) {
        const abs = path.join(dir, ...ev.sourceRel.split('/'));
        assert.ok(fs.existsSync(abs) && fs.readFileSync(abs).equals(
          readJournalSnapshot(bound, opId, ev.eventId)),
        `un-announced committed source diverged: ${ev.sourceRel}`);
      }
    }
  }
  // 3. No ghosts: every materialized record file is referenced by a
  // persisted intent (committed or prepared/abandoned — a killed
  // applyPlan may leave preserved sources for an unconfirmed op, and
  // they may be truncated, but they are always accounted for).
  const recordsDir = path.join(dir, 'kill9', 'records');
  const materialized = fs.existsSync(recordsDir)
    ? fs.readdirSync(recordsDir).filter((n) => n.endsWith('.json')) : [];
  for (const name of materialized) {
    assert.ok(ghostOk.has(`kill9/records/${name}`),
      `ghost file with no persisted intent: ${name}`);
  }
  // 4. Head: parseable, sequence covers every announced op plus at most
  // one reservation for the in-flight op (one event per child op).
  assert.ok(head.lastSequence >= announced.size,
    `head.lastSequence ${head.lastSequence} < announced ${announced.size}`);
  assert.ok(head.lastSequence <= announced.size + 1,
    `head.lastSequence ${head.lastSequence} skipped ahead of writes`);
  // 5. A wedged reservation resolves through structured recovery.
  if (head.activeOperation !== null) {
    const opId = head.activeOperation.operationId;
    let action = 'abandon-prepared';
    let digest = head.activeOperation.intentDigest;
    try {
      const loaded = getJournalOperation(bound, opId);
      digest = loaded.intentDigest;
      action = loaded.state === 'committed'
        ? 'finalize-committed' : 'abandon-prepared';
    } catch (e) {
      // Intent never persisted: the reserved digest in head is the proof.
      assert.equal(e.code, 'JOURNAL_NOT_FOUND',
        `unexpected op-read failure for wedged op: ${e.code}`);
    }
    const opts = { action, expectedIntentDigest: digest,
      reason: 'kill9 durability test' };
    const dry = prepareJournalRecovery(bound, opId, opts);
    assert.equal(dry.mode, 'dry-run');
    const applied = recoverJournalOperation(bound, opId, opts);
    assert.equal(applied.mode, 'applied');
    const headAfter = JSON.parse(
      fs.readFileSync(path.join(journal, 'head.json'), 'utf8'));
    assert.equal(headAfter.activeOperation, null);
  }
  // 6. Post-condition: the journal answers its normal reads.
  listJournalPending(bound);
  assert.equal(typeof countJournalPending(bound), 'number');
  return { extra, missingIntents };
}

test('SIGKILL mid-run: announced ops durable, un-announced never corrupt', async () => {
  const f = fixture();
  const OPS = 6;
  try {
    // No wall-clock jitter and no fixed-seed pseudo-randomness: exactly three
    // confirmed operations precede the victim. Three is enough to exercise
    // ordered durability of multiple committed operations while keeping the
    // Windows CI cost bounded; victim zero is covered by the second test.
    const killAfter = 3;
    const run = await killAtIntentSeam(f, { ops: OPS, victimIndex: killAfter });
    assert.deepEqual(run.log.failures, []);
    assert.equal(run.log.announced.size, killAfter,
      'control log does not contain exactly the pre-victim operations');
    for (const info of run.log.announced.values()) {
      assert.ok(info.done, 'pre-victim operation was not confirmed');
    }
    assert.equal(run.log.lines.includes('ALLDONE'), false,
      'child completed despite the external SIGKILL');
    const verification = await verifyJournal(f, run.log.announced);
    assert.deepEqual(verification.extra, [run.seam.operationId],
      'the victim operation is not the only un-announced operation');
    assert.deepEqual(verification.missingIntents, [run.seam.operationId],
      'the victim did not die in the intended missing-intent window');
  } finally {
    cleanup(f.dir);
  }
});

test('SIGKILL inside first op: first reservation is recoverable', async () => {
  const f = fixture();
  try {
    // Same live kill, but with an initially empty journal: the first head
    // reservation is the only history and must still be recoverable.
    const run = await killAtIntentSeam(f, { ops: 30, victimIndex: 0 });
    assert.deepEqual(run.log.lines, ['READY']);
    assert.equal(run.log.announced.size, 0);
    const verification = await verifyJournal(f, run.log.announced);
    assert.deepEqual(verification.extra, [run.seam.operationId]);
    assert.deepEqual(verification.missingIntents, [run.seam.operationId]);
  } finally {
    cleanup(f.dir);
  }
});

test('SIGKILL during intent staging leaves no partial final intent', async () => {
  const f = fixture();
  try {
    const run = await killAtIntentSeam(f, {
      ops: 1, victimIndex: 0, mode: 'during',
    });
    assert.equal(run.seam.phase, 'during-intent-write');
    assert.deepEqual(run.log.lines, ['READY']);
    const victim = run.seam.operationId;
    const finalIntent = path.join(
      f.journal, 'operations', victim, 'intent.json');
    assert.equal(fs.existsSync(finalIntent), false,
      'killed staging write published a final intent');
    const temps = fs.readdirSync(f.journal)
      .filter((name) => name.startsWith(`.intent-${victim}-`) && name.endsWith('.tmp'));
    assert.equal(temps.length, 1, 'expected exactly one owned staging temp residue');
    const tempBytes = fs.readFileSync(path.join(f.journal, temps[0]));
    assert.ok(tempBytes.length > 0, 'staging temp is empty; seam did not write a prefix');
    assert.throws(() => JSON.parse(tempBytes.toString('utf8')),
      'staging temp is complete JSON; seam did not exercise a partial write');
    const verification = await verifyJournal(f, run.log.announced);
    assert.deepEqual(verification.extra, [victim]);
    assert.deepEqual(verification.missingIntents, [victim]);
  } finally {
    cleanup(f.dir);
  }
});
