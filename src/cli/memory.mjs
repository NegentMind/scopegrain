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
    return readWorklog(ctx, requireFlag(flags, '--log'), { tail });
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
