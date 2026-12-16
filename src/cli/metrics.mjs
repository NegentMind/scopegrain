// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag } from './args.mjs';
import { COMMAND_SPECS } from './surface.mjs';

// `metrics` (task metrics) plus the opt-in surface-usage section
// (task 3ebdd6df): derived only from already-recorded signals, with no
// new telemetry written. The catalog is assembled here because core
// must not import the CLI/MCP surfaces. --days/--tail are meaningless
// without --usage and fail closed instead of silently widening the
// window the operator asked to bound.
export async function cmdMetrics(flags) {
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  const { taskMetrics } = await import('../core/worklog.mjs');
  const base = taskMetrics(ctx);
  if (flags['--usage'] !== true) {
    if (flags['--days'] !== undefined || flags['--tail'] !== undefined) {
      throw err('INVALID_ARGS',
        '--days and --tail require --usage on metrics');
    }
    return base;
  }
  const { surfaceUsageReport } =
    await import('../core/surface-usage.mjs');
  const { createMCPTools } = await import('../mcp/server.mjs');
  const { z } = await import('zod');
  return {
    ...base,
    surfaceUsage: surfaceUsageReport(ctx, {
      catalog: {
        cli: Object.keys(COMMAND_SPECS),
        mcp: createMCPTools(ctx, z, { allowWrite: false, profile: 'full' })
          .map((tool) => tool.name),
      },
      days: flags['--days'] !== undefined
        ? decimalInt(flags['--days'], '--days') : undefined,
      tail: flags['--tail'] !== undefined
        ? decimalInt(flags['--tail'], '--tail') : undefined,
    }),
  };
}
