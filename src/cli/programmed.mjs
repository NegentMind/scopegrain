// SPDX-License-Identifier: Apache-2.0
// Programmed monitoring (task 448): one-shot, scheduler-invokable forms of
// doctor and journal verify. No daemon, no network, no registration with
// any OS scheduler — the operator's Task Scheduler/cron (or a manual
// invocation) calls the verb; the verb prints a single stable structured
// envelope on stdout, appends that same envelope as one JSON line to
// <paths.state>/programmed/programmed.jsonl, overwrites the per-verb
// last-run record beside it, and maps the verdict to an exit code an
// alert rule can consume: level 'error' (doctor failures or a failed
// journal verify) exits 1, everything else exits 0. Grandfathered legacy
// warnings only lower the verdict to 'needs-attention' at level 'warn';
// they never alert. The legacy read-only doctor/journal surfaces are
// untouched — writing state is scoped to this explicit mode.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { lstatOrNull } from '../core/fsx.mjs';
import {
  assertOperationalWritable, resolveInside, resolveOperationalForContext,
} from '../core/paths.mjs';
import { classifyDoctorFindings, runDoctor } from '../core/doctor.mjs';

const LAST_RUN_FILES = {
  doctor: 'doctor.json',
  'journal verify': 'journal-verify.json',
};
export const PROGRAMMED_LOG_NAME = 'programmed.jsonl';

export function programmedDirRel(ctx) {
  return `${ctx.config.paths.state}/programmed`;
}

function stateError(message, cause) {
  const suffix = cause && cause.message ? `: ${cause.message}` : '';
  return err('PROGRAMMED_STATE_WRITE_FAILED', `${message}${suffix}`);
}

function assertWritableDir(abs) {
  const st = lstatOrNull(abs);
  if (st && (!st.isDirectory() || st.isSymbolicLink())) {
    throw stateError(`programmed state path is not a plain directory: ${abs}`);
  }
}

function assertWritableFile(abs) {
  const st = lstatOrNull(abs);
  if (st && (!st.isFile() || st.isSymbolicLink())) {
    throw stateError(`programmed state path is not a plain file: ${abs}`);
  }
}

// Persists one envelope as the per-verb last-run record (atomic replace)
// plus one appended log line, both under <paths.state>/programmed/.
// Returns the project-relative record paths the envelope itself carries.
export function writeProgrammedRecord(ctx, envelope) {
  const dirRel = programmedDirRel(ctx);
  const lastRunName = LAST_RUN_FILES[envelope.verb];
  if (lastRunName === undefined) {
    throw err('PROGRAMMED_STATE_WRITE_FAILED',
      `unknown programmed verb '${envelope.verb}'`);
  }
  const lastRunRel = `${dirRel}/${lastRunName}`;
  const logRel = `${dirRel}/${PROGRAMMED_LOG_NAME}`;
  envelope.state = { lastRun: lastRunRel, log: logRel };
  // Operational root (724): programmed records live under paths.state.
  // The guard runs BEFORE the try so divergence surfaces typed
  // (GLOBAL_STATE_DIVERGED), not wrapped as a write failure. The rels
  // carried in the envelope stay the public project-relative strings.
  const op = resolveOperationalForContext(ctx);
  assertOperationalWritable(op, 'programmed record');
  try {
    const dirAbs = resolveInside(op.rootAbs, dirRel, 'paths.state');
    assertWritableDir(dirAbs);
    fs.mkdirSync(dirAbs, { recursive: true });
    assertWritableDir(dirAbs);
    const lastAbs = path.join(dirAbs, lastRunName);
    const logAbs = path.join(dirAbs, PROGRAMMED_LOG_NAME);
    assertWritableFile(lastAbs);
    assertWritableFile(logAbs);
    const tmpAbs = path.join(dirAbs,
      `.${lastRunName}.tmp-${process.pid}-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(tmpAbs, `${JSON.stringify(envelope, null, 2)}\n`);
      fs.renameSync(tmpAbs, lastAbs);
    } catch (e) {
      try { fs.rmSync(tmpAbs, { force: true }); } catch { /* best effort */ }
      throw e;
    }
    fs.appendFileSync(logAbs, `${JSON.stringify(envelope)}\n`);
  } catch (e) {
    if (e && e.code === 'PROGRAMMED_STATE_WRITE_FAILED') throw e;
    throw stateError('could not record the programmed run under '
      + `${dirRel} (last-run record ${lastRunRel})`, e);
  }
  return envelope;
}

function journalSection(result) {
  const checks = result !== null && typeof result === 'object'
    && Array.isArray(result.checks) ? result.checks : [];
  return {
    ok: result !== null && typeof result === 'object'
      && result.ok === true,
    signed: result !== null && typeof result === 'object'
      && result.signed === true,
    checks: checks.length,
    failedChecks: checks
      .filter((check) => check !== null && typeof check === 'object'
        && check.ok !== true)
      .map((check) => String(check.name)),
  };
}

function journalErrorSection(e) {
  return {
    ok: false,
    signed: false,
    checks: 0,
    failedChecks: ['journal-verify-error'],
    error: {
      code: typeof e?.code === 'string' ? e.code : 'JOURNAL_VERIFY_ERROR',
      message: typeof e?.message === 'string' ? e.message : String(e),
    },
  };
}

function finish(env, ctx, io) {
  writeProgrammedRecord(ctx, env);
  io.exitCode = env.exitCode;
  return env;
}

// Standalone form: `journal verify --programmed`. Accepts the already
// computed verify result, or a thrown verify error as {error} so a
// scheduler run still leaves evidence instead of only a stderr payload.
export function journalProgrammedEnvelope(resultOrError) {
  const failure = resultOrError !== null
    && typeof resultOrError === 'object' && 'error' in resultOrError;
  const journal = failure
    ? journalErrorSection(resultOrError.error)
    : journalSection(resultOrError);
  const ok = journal.ok;
  return {
    schemaVersion: 1,
    mode: 'programmed',
    verb: 'journal verify',
    level: ok ? 'info' : 'error',
    verdict: ok ? 'ok' : 'needs-attention',
    exitCode: ok ? 0 : 1,
    at: new Date().toISOString(),
    journal,
  };
}

export function recordJournalProgrammed(ctx, resultOrError, io) {
  return finish(journalProgrammedEnvelope(resultOrError), ctx, io);
}

// Combined single invocation: `doctor --programmed` runs the full doctor
// report (including the CLI backup-encryption check) and a full journal
// integrity verify over the enrolled workspace, then folds both into one
// typed verdict. Doctor failures and journal failures are attributed in
// separate sections; grandfathered legacy warnings are named separately
// from the remaining warnings and never raise level 'error' by
// themselves.
export async function runDoctorProgrammed(ctx, io) {
  const { withBackupDoctorCheck } = await import('./backup-crypto.mjs');
  const report = withBackupDoctorCheck(runDoctor(ctx), ctx);
  let journal;
  try {
    const { verifyJournalIntegrity } =
      await import('../core/integrity/checkpoints.mjs');
    const { bindWorkspace, getWorkspace } =
      await import('../core/workspaces.mjs');
    const workspace = getWorkspace(ctx);
    const bound = bindWorkspace(ctx,
      { areaIds: workspace.areas.map((area) => area.id) });
    journal = journalSection(verifyJournalIntegrity(bound, {}));
  } catch (e) {
    journal = journalErrorSection(e);
  }
  const classified = classifyDoctorFindings(report);
  const hasFailure = classified.failures.length > 0 || !journal.ok;
  const hasWarning = classified.warnings.length > 0
    || report.summary.warnings > 0;
  const level = hasFailure ? 'error' : hasWarning ? 'warn' : 'info';
  const env = {
    schemaVersion: 1,
    mode: 'programmed',
    verb: 'doctor',
    level,
    verdict: level === 'info' ? 'ok' : 'needs-attention',
    exitCode: level === 'error' ? 1 : 0,
    at: new Date().toISOString(),
    doctor: {
      status: report.status,
      summary: report.summary,
      // Check names repeat per file (e.g. one `generated` check per
      // projected file); the envelope lists each name once, in first-
      // appearance order — exact counts live in `summary` above.
      failures: [...new Set(classified.failures.map((check) => check.name))],
      warnings: [...new Set(classified.warnings.map((check) => check.name))],
      grandfatheredWarnings: [...new Set(
        classified.grandfatheredWarnings.map((check) => check.name))],
      informationalWarnings: [...new Set(
        classified.informationalWarnings.map((check) => check.name))],
    },
    journal,
  };
  return finish(env, ctx, io);
}
