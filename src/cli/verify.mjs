// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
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
