// SPDX-License-Identifier: Apache-2.0
// Kill-9 durability worker. Standalone child process: binds to an
// already workspace-enrolled project and runs N journaled creations.
// The durable control plane is a synchronous append-only log, not stdout.
// Node's pipe stdio is platform-dependent (synchronous on Windows,
// asynchronous on POSIX) and parent wakeup/batching is a scheduling race in
// either implementation, so a pipe line cannot define a deterministic crash
// point inside the child. Each complete control-log line reaches the kernel
// with writeSync BEFORE the next operation (process death cannot roll back
// an already-written file page):
//   READY                        -> workspace bound, first op starting
//   DONE  <operationId> <rel>    -> operation committed AND confirmed
//   PENDING <operationId> <rel>  -> apply returned unconfirmed
//   ALLDONE                      -> loop finished, clean exit
// stdout mirrors the same lines for diagnostics only.
//
// `--pause-before-intent <op-index>` and `--pause-during-intent <op-index>`
// are the deterministic crash seams used by the parent test. The worker
// monkey-patches fs inside ITS OWN process only and blocks either immediately
// before opening the victim operation's staged intent temp or after writing a
// strict prefix of it. At that point persistIntent has already reserved head
// and written snapshots, so an external SIGKILL exercises the designed
// missing-intent recovery window without any wall-clock or pipe-timing race.
// The seam is announced in intent-seam.json through the same synchronous
// control plane; the worker then waits for the parent to kill it.
import fs from 'node:fs';
import path from 'node:path';
import { resolveContext } from '../../../src/core/context.mjs';
import { applyJournaledCreation } from '../../../src/core/journal.mjs';
import { bindWorkspace, getWorkspace } from '../../../src/core/workspaces.mjs';

const flag = (name, fallback) => {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v !== undefined && !v.startsWith('--') ? v : fallback;
};

const project = flag('--project', null);
const config = flag('--config', '.scopegrain/config.json');
const ops = Number(flag('--ops', '20'));
const controlDir = flag('--control-dir', null);
const pauseBeforeIntent = Number(flag('--pause-before-intent', '-1'));
const pauseDuringIntent = Number(flag('--pause-during-intent', '-1'));

if (!project) {
  process.stderr.write('kill9-journal-child: --project is required\n');
  process.exit(2);
}
if ((pauseBeforeIntent >= 0 || pauseDuringIntent >= 0) && !controlDir) {
  process.stderr.write('kill9-journal-child: intent pause seams require --control-dir\n');
  process.exit(2);
}

const control = controlDir ? {
  announcements: path.join(controlDir, 'announcements.log'),
  seam: path.join(controlDir, 'intent-seam.json'),
  seamReady: path.join(controlDir, 'intent-seam.ready'),
} : null;

// Capture the primitive before the test-only patch below. Control writes
// must never recurse through the patched openSync.
const openSync = fs.openSync;
const writeSync = fs.writeSync;

function writeAllSync(fd, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const count = writeSync.call(fs, fd, bytes, offset, bytes.length - offset, offset);
    if (count <= 0) throw new Error('control-plane write made no progress');
    offset += count;
  }
}

function writeControlFile(file, text) {
  const fd = openSync.call(fs, file, 'w');
  try {
    writeAllSync(fd, Buffer.from(text, 'utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

let announcementsFd = null;
function appendControlLine(line) {
  if (announcementsFd === null) {
    announcementsFd = openSync.call(fs, control.announcements, 'a');
  }
  writeAllSync(announcementsFd, Buffer.from(`${line}\n`, 'utf8'));
}

function closeControlLog() {
  if (announcementsFd === null) return;
  try { fs.closeSync(announcementsFd); } catch { /* process exit closes it */ }
  announcementsFd = null;
}

function announce(line) {
  if (control) appendControlLine(line);
  process.stdout.write(`${line}\n`);
}

let pauseIntentArmed = false;
let pauseIntentFd = null;
let pauseIntentOperationId = null;
const seamSleeper = new Int32Array(new SharedArrayBuffer(4));

function waitAtIntentSeam(phase, operationId) {
  writeControlFile(control.seam, `${JSON.stringify({
    phase, operationId, pid: process.pid,
  })}\n`);
  // Publish readiness only after the JSON file is complete and closed;
  // the parent must never treat a freshly-created partial body as the
  // deterministic handshake.
  writeControlFile(control.seamReady, 'ready\n');
  // The parent is expected to SIGKILL this process while it is inside
  // the product write path. The bounded wait only prevents a forgotten
  // child from hanging forever if the parent itself fails.
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) Atomics.wait(seamSleeper, 0, 0, 25);
  throw new Error('kill9 control seam was not interrupted by SIGKILL');
}

if (control && (pauseBeforeIntent >= 0 || pauseDuringIntent >= 0)) {
  fs.openSync = function openSyncWithKill9Seam(file, flags, ...args) {
    const normalized = String(file).replaceAll('\\', '/');
    const intent = /\/\.intent-([0-9a-f-]{36})-[0-9a-f-]{36}\.tmp$/.exec(normalized);
    if (pauseIntentArmed && flags === 'wx' && intent) {
      if (pauseIntentArmed === 'before') {
        waitAtIntentSeam('before-intent-open', intent[1]);
      }
      const fd = openSync.call(this, file, flags, ...args);
      if (pauseIntentArmed === 'during') {
        pauseIntentFd = fd;
        pauseIntentOperationId = intent[1];
      }
      return fd;
    }
    return openSync.call(this, file, flags, ...args);
  };
  fs.writeSync = function writeSyncWithKill9Seam(fd, buffer, offset, length, position) {
    if (pauseIntentArmed === 'during' && fd === pauseIntentFd) {
      // Commit a strict prefix to the staging temp, then stop inside the
      // product write loop. SIGKILL here leaves a partial temp on disk;
      // the final intent path must still never appear.
      writeSync.call(this, fd, buffer, offset, Math.max(1, Math.floor(length / 2)), position);
      waitAtIntentSeam('during-intent-write', pauseIntentOperationId);
    }
    return writeSync.call(this, fd, buffer, offset, length, position);
  };
}

const ctx = resolveContext({ project, config });
const workspace = getWorkspace(ctx);
const areaIds = workspace.areas.map((area) => area.id);
const bound = bindWorkspace(ctx, { areaIds });

announce('READY');

for (let i = 0; i < ops; i += 1) {
  const rel = `kill9/records/rec-${i}.json`;
  const content = `${JSON.stringify({ i, recordId: `kill9-${i}`, pad: 'x'.repeat(64) })}\n`;
  pauseIntentArmed = false;
  if (i === pauseBeforeIntent) pauseIntentArmed = 'before';
  if (i === pauseDuringIntent) pauseIntentArmed = 'during';
  pauseIntentFd = null;
  pauseIntentOperationId = null;
  try {
    const result = applyJournaledCreation(bound, [{
      sourceKind: 'task',
      recordId: `kill9-${i}`,
      sourceRevision: 0,
      areaIds: [...areaIds],
      file: { rel, content },
    }]);
    if (result.status === 'committed' && result.journalState === 'confirmed') {
      announce(`DONE ${result.operationId} ${rel}`);
    } else {
      // Unconfirmed-but-consistent: the operation exists in the journal
      // in a recoverable state. The parent treats it like a DONE target.
      announce(`PENDING ${result.operationId} ${rel}`);
    }
  } catch (e) {
    announce(`FAILED ${e.code ?? 'INTERNAL'} ${rel}`);
  } finally {
    pauseIntentArmed = false;
    pauseIntentFd = null;
    pauseIntentOperationId = null;
  }
}
announce('ALLDONE');
closeControlLog();
