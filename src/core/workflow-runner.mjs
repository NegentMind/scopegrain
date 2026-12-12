// SPDX-License-Identifier: Apache-2.0
// Declarative workflow runner (spec-kit workflow parity, restricted): a
// workflow document lists steps naming ONLY whitelisted harness
// primitives — never arbitrary shell or third-party code. Run state
// persists under <configDir>/workflow-runs/ so a stopped run resumes at
// the first incomplete step. Every step executes through the same core
// functions the CLI uses; nothing bypasses gates or CAS.

import fs from 'node:fs';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { assertSafeId } from './identifiers.mjs';
import { configRel, resolveInside } from './paths.mjs';
import { lstatOrNull, readFileLimited, decodeUtf8Strict, renameSyncWithRetry } from './fsx.mjs';
import { loadLimits } from './policy.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { getTask } from './tasks.mjs';
import { transitionTask } from './transition.mjs';
import { evaluateConvergence, recordConvergence } from './converge.mjs';
import { analyzeTask } from './analyze.mjs';
import { evaluateMethodology } from './methodology.mjs';
import { markChecklistItem, checklistFindings, getChecklist } from './checklists.mjs';

const RUN_DIR = (ctx) => configRel(ctx, `workflow-runs`);

// Whitelisted step operations — the trust boundary. New ops must map to
// existing core functions; 'shell' or arbitrary commands are rejected at
// document validation, before any state exists.
const OPS = {
  // 'evidence' is a legacy alias for 'verification' (the transition DTO
  // key); both present is ambiguous and rejected at document validation.
  'task.transition': (ctx, a) => transitionTask(ctx, {
    id: a.taskId, to: a.to, expectedRevision: a.expectedRevision,
    ...(a.verification !== undefined
      ? { verification: a.verification }
      : a.evidence !== undefined ? { verification: a.evidence } : {}),
    ...(a.review !== undefined ? { review: a.review } : {}),
  }),
  'methodology.check': (ctx, a) => evaluateMethodology(ctx,
    getTask(ctx, a.taskId), { to: a.to ?? 'ACT' }),
  'converge.evaluate': (ctx, a) => evaluateConvergence(ctx,
    getTask(ctx, a.taskId)),
  'converge.record': (ctx, a) => recordConvergence(ctx, a.taskId),
  'analyze.task': (ctx, a) => analyzeTask(ctx, a.taskId),
  'checklist.mark': (ctx, a) => markChecklistItem(ctx, a.checklistId,
    a.itemId, { status: a.status, note: a.note,
      expectedRevision: a.expectedRevision }),
  'checklist.findings': (ctx, a) => ({
    findings: checklistFindings(ctx, a.taskId),
  }),
  'noop': () => ({ skipped: false }),
};

// Closed per-op args contract: an unknown key is rejected at document
// validation instead of being silently dropped — a misspelled evidence
// arg must never degrade to an evidence-less transition.
const OP_ARGS = {
  'task.transition': new Set(
    ['taskId', 'to', 'expectedRevision', 'verification', 'review',
      'evidence']),
  'methodology.check': new Set(['taskId', 'to']),
  'converge.evaluate': new Set(['taskId']),
  'converge.record': new Set(['taskId']),
  'analyze.task': new Set(['taskId']),
  'checklist.mark': new Set(
    ['checklistId', 'itemId', 'status', 'note', 'expectedRevision']),
  'checklist.findings': new Set(['taskId']),
  'noop': new Set(),
};

function validateWorkflow(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    throw err('INVALID_VALUE', 'workflow document must be an object');
  }
  for (const k of Object.keys(doc)) {
    if (!['schemaVersion', 'id', 'steps'].includes(k)) {
      throw err('UNKNOWN_KEY', `workflow has unknown key '${k}'`);
    }
  }
  if (doc.schemaVersion !== 1
      || !Array.isArray(doc.steps) || doc.steps.length === 0
      || doc.steps.length > 100) {
    throw err('INVALID_VALUE',
      'workflow requires schemaVersion 1, slug id and 1-100 steps');
  }
  assertSafeId(doc.id, 'workflow.id');
  const seen = new Set();
  doc.steps.forEach((s, i) => {
    if (s === null || typeof s !== 'object' || Array.isArray(s)
        || typeof s.op !== 'string') {
      throw err('INVALID_VALUE', `steps[${i}] requires {id, op}`);
    }
    assertSafeId(s.id, `steps[${i}].id`);
    if (!(s.op in OPS)) {
      throw err('INVALID_OP',
        `steps[${i}].op '${s.op}' is not a whitelisted harness primitive`);
    }
    for (const k of Object.keys(s)) {
      if (!['id', 'op', 'args'].includes(k)) {
        throw err('UNKNOWN_KEY', `steps[${i}] has unknown key '${k}'`);
      }
    }
    if (s.args !== undefined) {
      if (s.args === null || typeof s.args !== 'object'
          || Array.isArray(s.args)) {
        throw err('INVALID_VALUE', `steps[${i}].args must be an object`);
      }
      for (const k of Object.keys(s.args)) {
        if (!OP_ARGS[s.op].has(k)) {
          throw err('UNKNOWN_KEY',
            `steps[${i}].args has unknown key '${k}' for op '${s.op}'`);
        }
      }
      if (s.op === 'task.transition'
          && s.args.evidence !== undefined
          && s.args.verification !== undefined) {
        throw err('INVALID_VALUE',
          `steps[${i}].args: 'evidence' aliases 'verification'; supply one`);
      }
    }
    if (seen.has(s.id)) throw err('INVALID_VALUE', `duplicate step '${s.id}'`);
    seen.add(s.id);
  });
  return doc;
}

const runRel = (ctx, id) => `${RUN_DIR(ctx)}/${id}.json`;

export function loadRun(ctx, id) {
  const rel = runRel(ctx, id);
  const abs = resolveInside(ctx.projectRoot, rel, 'workflow run');
  const st = lstatOrNull(abs);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('INVALID_PATH', `${rel} is not a regular file`);
  }
  const l = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (l.exceeded) throw err('DOCUMENT_TOO_LARGE', rel);
  return JSON.parse(decodeUtf8Strict(l.content, 'MALFORMED', rel));
}

function saveRun(ctx, run) {
  const abs = resolveInside(
    ctx.projectRoot, runRel(ctx, run.id), 'workflow run');
  fs.mkdirSync(resolveInside(
    ctx.projectRoot, RUN_DIR(ctx), 'workflow runs'), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(run, null, 2) + '\n', { flag: 'wx' });
  try { renameSyncWithRetry(tmp, abs); }
  catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw e;
  }
}

// --- Crash-window reconciliation (255) ------------------------------------
// A step's effect and its checkpoint cannot be one filesystem operation, so
// an effectful step first persists an intent record (step id + idempotency
// key over workflow/step/op/args) in the same run file, then executes, then
// completion and intent-clearing land in a single saveRun. A crash between
// effect and completion checkpoint leaves a dangling intent; on resume the
// step's postcondition decides, per op:
//   applied     -> completion declared reconciled, effect NOT repeated
//   not applied -> execute exactly once, under the retained intent
//   unprovable  -> WORKFLOW_STEP_AMBIGUOUS: fail closed, intent retained so
//                  every later resume fails the same way instead of guessing
// Pure ops (methodology.check, converge.evaluate, analyze.task,
// checklist.findings, noop) write nothing and need no intent: re-running a
// read-only computation after a crash is harmless. Legacy run files
// (schemaVersion 1, no intent) keep the old semantics: completed steps are
// skipped, the rest execute. The checkpoint format gains only the optional
// intent field, so prior files remain readable unchanged.
const EFFECTFUL_OPS = new Set(['task.transition', 'converge.record',
  'checklist.mark']);

function stableStringify(v) {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  return `{${Object.keys(v).sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

const stepKey = (workflowId, step) => crypto.createHash('sha256')
  .update(stableStringify({ args: step.args ?? {}, op: step.op,
    step: step.id, workflow: workflowId })).digest('hex');

// converge.record appends a create-only record, so its pre-state must be
// snapshotted in the intent: which record indices already existed, and the
// task revision/state the new record will embed.
function convergenceProbe(ctx, taskId) {
  try {
    const task = getTask(ctx, taskId);
    const dirAbs = resolveInside(ctx.projectRoot,
      configRel(ctx, 'convergence'), 'convergence dir');
    let maxIndex = 0;
    if (lstatOrNull(dirAbs)) {
      for (const name of fs.readdirSync(dirAbs)) {
        const m = name.match(/^([0-9]{3})-/);
        if (m) maxIndex = Math.max(maxIndex, parseInt(m[1], 10));
      }
    }
    return { taskId, taskRevision: task.revision, taskState: task.state,
      maxIndex };
  } catch { return null; }
}

function captureProbe(ctx, step) {
  return step.op === 'converge.record'
    ? convergenceProbe(ctx, step.args?.taskId) : null;
}

// Decide a dangling intent's outcome from the effect's postcondition.
// Returns { outcome: 'applied', result } | { outcome: 'not-applied' }
//       | { outcome: 'ambiguous', reason }.
function reconcileStep(ctx, step, intent) {
  const a = step.args ?? {};
  const base = { reconciled: true, stepId: step.id, op: step.op,
    key: intent.key };
  const ambiguous = (reason) => ({ outcome: 'ambiguous', reason });
  if (step.op === 'task.transition') {
    if (!Number.isSafeInteger(a.expectedRevision)) {
      return ambiguous(`step '${step.id}': no expectedRevision CAS to prove `
        + 'the postcondition; refusing to repeat the effect blindly');
    }
    let task;
    try { task = getTask(ctx, a.taskId); }
    catch (e) {
      return ambiguous(`step '${step.id}': outcome unprovable, task `
        + `unreadable (${e.code ?? 'INTERNAL'})`);
    }
    if (task.revision === a.expectedRevision + 1 && task.state === a.to) {
      return { outcome: 'applied', result: { ...base, taskId: a.taskId,
        state: task.state, revision: task.revision } };
    }
    if (task.revision === a.expectedRevision) return { outcome: 'not-applied' };
    return ambiguous(`step '${step.id}': outcome unprovable, task at `
      + `revision ${task.revision} state '${task.state}', expected `
      + `pre-effect revision ${a.expectedRevision} or post-effect `
      + `${a.expectedRevision + 1}/'${a.to}'`);
  }
  if (step.op === 'checklist.mark') {
    if (!Number.isSafeInteger(a.expectedRevision)) {
      return ambiguous(`step '${step.id}': no expectedRevision CAS to prove `
        + 'the postcondition; refusing to repeat the effect blindly');
    }
    let cl;
    try { cl = getChecklist(ctx, a.checklistId); }
    catch (e) {
      return ambiguous(`step '${step.id}': outcome unprovable, checklist `
        + `unreadable (${e.code ?? 'INTERNAL'})`);
    }
    const item = cl.items.find((i) => i.id === a.itemId);
    if (cl.revision === a.expectedRevision + 1 && item
        && item.status === a.status
        && (a.note === undefined || item.note === a.note)) {
      return { outcome: 'applied', result: { ...base,
        checklistId: a.checklistId, itemId: a.itemId,
        revision: cl.revision } };
    }
    if (cl.revision === a.expectedRevision) return { outcome: 'not-applied' };
    return ambiguous(`step '${step.id}': outcome unprovable, checklist at `
      + `revision ${cl.revision}, expected pre-effect revision `
      + `${a.expectedRevision} or post-effect ${a.expectedRevision + 1}`);
  }
  if (step.op === 'converge.record') {
    const probe = intent.probe;
    if (!probe || probe.taskId !== a.taskId
        || !Number.isSafeInteger(probe.maxIndex)
        || !Number.isSafeInteger(probe.taskRevision)
        || typeof probe.taskState !== 'string') {
      return ambiguous(`step '${step.id}': intent carries no usable `
        + 'pre-effect snapshot; refusing to guess which record is ours');
    }
    const dirRel = configRel(ctx, 'convergence');
    const dirAbs = resolveInside(ctx.projectRoot, dirRel, 'convergence dir');
    let names = [];
    try { names = fs.readdirSync(dirAbs); } catch { names = []; }
    const fresh = [];
    for (const name of names.sort()) {
      const m = name.match(/^([0-9]{3})-(.+)\.json$/);
      if (!m || parseInt(m[1], 10) <= probe.maxIndex
          || m[2] !== probe.taskId) continue;
      fresh.push(`${dirRel}/${name}`);
    }
    for (const rel of fresh) {
      const abs = resolveInside(ctx.projectRoot, rel, 'convergence record');
      const st = lstatOrNull(abs);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        return ambiguous(`step '${step.id}': new record ${rel} is not a `
          + 'regular file; outcome unprovable');
      }
      let record;
      try {
        record = JSON.parse(fs.readFileSync(abs, 'utf8'));
      } catch {
        return ambiguous(`step '${step.id}': new record ${rel} unreadable; `
          + 'outcome unprovable');
      }
      if (record && typeof record === 'object'
          && record.taskId === probe.taskId
          && record.revision === probe.taskRevision
          && record.state === probe.taskState) {
        return { outcome: 'applied', result: { ...base, record: rel } };
      }
    }
    if (fresh.length === 0) return { outcome: 'not-applied' };
    return ambiguous(`step '${step.id}': new convergence record(s) `
      + `${fresh.join(', ')} do not match the intent snapshot (task `
      + `revision ${probe.taskRevision} state '${probe.taskState}')`);
  }
  return ambiguous(`step '${step.id}': op '${step.op}' has no reconciler`);
}

// Execute pending steps in order, persisting progress after each one.
// Resume is idempotent: completed steps are never re-run, and a step
// interrupted between effect and checkpoint is reconciled (see above)
// instead of being repeated.
export function runWorkflow(ctx, doc, { resume = true } = {}) {
  const workflow = validateWorkflow(doc);
  // One writer per workflow run: two concurrent `dist run` invocations of the
  // same document would execute the same steps and race the checkpoint file
  // (last write wins). The lock uses the verified-lock stale policy, so a
  // crashed run is reclaimable and cannot wedge the workflow forever.
  fs.mkdirSync(resolveInside(
    ctx.projectRoot, RUN_DIR(ctx), 'workflow runs'), { recursive: true });
  const lock = acquireVerifiedLock(
    resolveInside(ctx.projectRoot, `${runRel(ctx, workflow.id)}.lock`,
      'workflow run lock'),
    'WORKFLOW_RUN_LOCKED',
    `workflow '${workflow.id}' is already running in another process`);
  try {
    let run = resume ? loadRun(ctx, workflow.id) : null;
    if (!run) {
      run = {
        schemaVersion: 1, id: workflow.id,
        status: 'running',
        completed: [], results: {},
        startedAt: new Date().toISOString(),
      };
    }
    const failAmbiguous = (step, reason) => {
      run.results[step.id] = { ok: false,
        error: { code: 'WORKFLOW_STEP_AMBIGUOUS', message: reason } };
      run.status = 'failed';
      run.failedStep = step.id;
      // Intent retained on purpose: every later resume re-derives the same
      // ambiguity and fails closed, never repeating the effect.
      saveRun(ctx, run);
      throw err('WORKFLOW_STEP_AMBIGUOUS', reason);
    };
    for (const step of workflow.steps) {
      if (run.completed.includes(step.id)) continue;
      // Completion and intent-clearing share one saveRun below, so a
      // completed intent step is only possible in a hand-edited file.
      if (run.intent && run.completed.includes(run.intent.stepId)) {
        delete run.intent;
      }
      const effectful = EFFECTFUL_OPS.has(step.op);
      if (effectful && run.intent) {
        const intent = run.intent;
        if (intent.stepId !== step.id || intent.op !== step.op
            || intent.key !== stepKey(workflow.id, step)) {
          failAmbiguous(step, `step '${step.id}': dangling intent for `
            + `step '${intent.stepId}' does not match this step's `
            + 'definition; refusing to execute blindly');
        }
        const rec = reconcileStep(ctx, step, intent);
        if (rec.outcome === 'applied') {
          run.results[step.id] = { ok: true, result: rec.result };
          run.completed.push(step.id);
          delete run.intent; // same checkpoint as the completion
          saveRun(ctx, run);
          continue;
        }
        if (rec.outcome === 'ambiguous') failAmbiguous(step, rec.reason);
        // 'not-applied': the crash preceded the effect; fall through and
        // execute exactly once under the retained intent.
      }
      if (effectful && !run.intent) {
        const probe = captureProbe(ctx, step);
        run.intent = { stepId: step.id, op: step.op,
          key: stepKey(workflow.id, step), at: new Date().toISOString(),
          ...(probe ? { probe } : {}) };
        saveRun(ctx, run); // intent checkpoint BEFORE the effect
      }
      try {
        const result = OPS[step.op](ctx, step.args ?? {});
        run.results[step.id] = { ok: true, result };
        run.completed.push(step.id);
      } catch (e) {
        run.results[step.id] = {
          ok: false,
          error: { code: e.code ?? 'INTERNAL',
            message: String(e.message ?? e) },
        };
        run.status = 'failed';
        run.failedStep = step.id;
        // The op returned/threw in-process, so its outcome is KNOWN here:
        // clearing the intent is safe. Only a crash (this catch never
        // runs) leaves a dangling intent for the next resume to reconcile.
        // If this saveRun itself fails, the pre-effect intent stays on
        // disk and the next resume still reconciles fail-closed.
        if (effectful) delete run.intent;
        saveRun(ctx, run);
        return Object.freeze({ run, workflow: { id: workflow.id,
          steps: workflow.steps.length } });
      }
      if (effectful) delete run.intent;
      saveRun(ctx, run); // resumable checkpoint after every step
    }
    run.status = 'completed';
    saveRun(ctx, run);
    return Object.freeze({ run, workflow: { id: workflow.id,
      steps: workflow.steps.length } });
  } finally {
    releaseVerifiedLock(lock);
  }
}
