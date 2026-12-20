// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { err } from '../core/errors.mjs';
import { renameSyncWithRetry } from '../core/fsx.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, requireFlag } from './args.mjs';

// Supervised verification commands (debt B6). add/approve preview
// first like the other mutating verbs; discover reads candidates from
// the semantic layer and stores them inferred + unapproved; run is the
// only executor and requires an explicitly approved record — the
// harness still never executes project commands on its own initiative.
export async function cmdVerify(sub, positional, flags, io) {
  const { investigateProject } = await import('../discovery/semantic.mjs');
  const { applyAddCommand, applyApproveCommand, applyApproveDiscoveredCommands, applyImportCommands, listVerifyCommands, prepareAddCommand, prepareApproveCommand, prepareApproveDiscoveredCommands, prepareImportCommands, runVerifyCommand } = await import('../core/verify-commands.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'list') return listVerifyCommands(ctx);
  if (sub === 'add') {
    const options = { command: requireFlag(flags, '--command') };
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...prepareAddCommand(ctx, options) };
    }
    return { mode: 'applied', applied: true,
      ...applyAddCommand(ctx, options) };
  }
  if (sub === 'approve') {
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...prepareApproveCommand(ctx, positional[0]) };
    }
    return { mode: 'applied', applied: true,
      ...applyApproveCommand(ctx, positional[0]) };
  }
  if (sub === 'discover') {
    const inv = investigateProject(ctx.projectRoot, { config: ctx.config });
    const options = { commands: inv.commands };
    const prepare = flags['--approve']
      ? prepareApproveDiscoveredCommands : prepareImportCommands;
    const apply = flags['--approve']
      ? applyApproveDiscoveredCommands : applyImportCommands;
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false, ...prepare(ctx, options) };
    }
    return { mode: 'applied', applied: true, ...apply(ctx, options) };
  }
  if (sub === 'approve-discovered') {
    const options = { all: flags['--all'] === true };
    if (!flags['--apply']) {
      return { mode: 'dry-run', applied: false,
        ...prepareApproveDiscoveredCommands(ctx, options) };
    }
    return { mode: 'applied', applied: true,
      ...applyApproveDiscoveredCommands(ctx, options) };
  }
  if (sub === 'run') {
    const options = {};
    if (Object.hasOwn(flags, '--timeout')) {
      options.timeoutMs = decimalInt(flags['--timeout'], '--timeout');
    }
    // Structured output asserts: recorded evidence in the result JSON,
    // never silent. --fail-on-error propagates an assert failure as exit 1.
    const asserts = {};
    if (Object.hasOwn(flags, '--expect-exit')) {
      asserts.expectExit = decimalInt(flags['--expect-exit'], '--expect-exit');
    }
    if (flags['--expect-stdout'] !== undefined) {
      asserts.expectStdout = flags['--expect-stdout'];
    }
    if (flags['--expect-stderr'] !== undefined) {
      asserts.expectStderr = flags['--expect-stderr'];
    }
    if (Object.keys(asserts).length > 0) options.asserts = asserts;
    const result = await runVerifyCommand(ctx, positional[0], options);
    // Opt-in evidence output: the strict v2 check is derived from the run
    // record and its journaled reference, never hand-copied.
    if (flags['--evidence'] !== undefined) {
      writeEvidenceCheck(result, flags['--evidence']);
    }
    // Opt-in CI mode: the result JSON is still printed on stdout, but a
    // run that is not a clean exit-0 (non-zero code, timeout or signal)
    // or a declared assert that failed propagates as a non-zero process
    // exit. The child code is preserved when it exists; timeout/signal
    // terminations and assert failures map to 1. run() reads io.exitCode
    // like cmdView's io.viewServer handle.
    if (flags['--fail-on-error']
        && (!(result.status === 'exit' && result.code === 0)
            || (result.asserts && !result.asserts.passed))) {
      io.exitCode = result.status === 'exit'
          && Number.isInteger(result.code) && result.code > 0
        ? result.code : 1;
    }
    return result;
  }
  throw err('INVALID_ARGS', `unknown verify subcommand '${sub}'`);
}

// `verify run --evidence FILE` closes the copy-paste gap between a real run
// and the strict evidence a task transition needs: the check is derived from
// the stored run record and its journaled reference, never hand-typed. An
// existing v2 evidence file is extended (one check per run) instead of
// replaced, so several runs accumulate for one transition; an unconfirmed
// run fails closed because there is no committed reference to bind.
export function writeEvidenceCheck(result, file) {
  if (typeof file !== 'string' || file.trim() === '') {
    throw err('INVALID_ARGS', '--evidence requires a file path');
  }
  const evidence = result.runEvidence;
  if (evidence?.state !== 'journaled' || !evidence.reference) {
    throw err('VERIFY_RUN_NOT_JOURNALED',
      'evidence needs a journaled verify run; this run is '
      + `${evidence?.state ?? 'not journaled'}`);
  }
  const ref = evidence.reference;
  // Mirrors the run artifact's own resultOf(): a timeout or signal is
  // `error`, asserts decide when present, otherwise exit 0 is `pass`.
  const status = result.status !== 'exit' ? 'error'
    : result.asserts ? (result.asserts.passed ? 'pass' : 'fail')
      : result.code === 0 ? 'pass' : 'fail';
  const check = {
    command: result.command,
    cwd: result.cwd,
    status,
    evidence: `verify run ${ref.runId} (${result.status}`
      + `${Number.isInteger(result.code) ? ` ${result.code}` : ''}) `
      + `of command ${ref.commandId}`,
    verifyRun: ref,
  };
  const abs = path.resolve(file);
  let doc = { verification: { schemaVersion: 2, checks: [] } };
  if (fs.existsSync(abs)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch {
      throw err('INVALID_EVIDENCE_FILE', `${file} is not JSON`);
    }
    const v = parsed?.verification;
    if (!v || v.schemaVersion !== 2 || !Array.isArray(v.checks)) {
      throw err('INVALID_EVIDENCE_FILE',
        `${file} must hold {verification:{schemaVersion:2,checks:[...]}}`);
    }
    doc = parsed;
  }
  if (!doc.verification.checks
    .some((c) => c?.verifyRun?.runId === ref.runId)) {
    doc.verification.checks.push(check);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  // Same-directory temp + rename: a reader never sees a half-written file.
  const tmp = `${abs}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  renameSyncWithRetry(tmp, abs);
}
