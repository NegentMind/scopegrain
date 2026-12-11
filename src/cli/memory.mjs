// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

// Append-only operational memory: lessons, skill outcomes and the
// progress archive live as bounded JSONL under paths.memory.
export async function cmdMemory(sub, flags) {
  const { appendWorklog, readWorklog } = await import('../core/worklog.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'add') {
    const input = readInputFile(
      requireFlag(flags, '--input'), 'memory input');
    const log = requireFlag(flags, '--log');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'memory add', log, input },
      };
    }
    return appendWorklog(ctx, log, input);
  }
  if (sub === 'list') {
    const tail = flags['--tail'] !== undefined
      ? decimalInt(flags['--tail'], '--tail') : 50;
    const log = requireFlag(flags, '--log');
    // gate-decisions is the dedicated gate audit log in paths.state
    // (task 553), read through this existing surface instead of a new
    // verb; it is system-written only (`memory add` rejects it via the
    // closed worklog names).
    if (log === 'gate-decisions') {
      const { readGateDecisions } =
        await import('../core/gate-decisions.mjs');
      return readGateDecisions(ctx, { tail });
    }
    return readWorklog(ctx, log, { tail });
  }
  if (sub === 'proposals') {
    const { proposeMemoryRules } =
      await import('../core/memory-rules.mjs');
    return proposeMemoryRules(ctx, {
      ...(flags['--min'] !== undefined
        ? { minCount: decimalInt(flags['--min'], '--min') } : {}),
      ...(flags['--tail'] !== undefined
        ? { tail: decimalInt(flags['--tail'], '--tail') } : {}),
    });
  }
  throw err('INVALID_ARGS', `unknown memory subcommand '${sub}'`);
}
