// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile } from './args.mjs';

export async function cmdResource(sub, rest, flags) {
  const { applyResourceRestore, diagnoseResource, findResources, prepareResourceRestore } = await import('../core/resource-recovery.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'search') {
    return findResources(ctx, { kind: rest[0], query: flags['--query'] });
  }
  if (sub === 'diagnose') {
    return diagnoseResource(ctx, { kind: rest[0], id: rest[1] });
  }
  if (!flags['--input']) {
    throw err('INVALID_ARGS', `${sub} requires --input FILE`);
  }
  const input = readInputFile(flags['--input'], 'resource input');
  if (sub === 'restore-plan') {
    return prepareResourceRestore(ctx, input);
  }
  if (sub === 'restore') {
    if (flags['--apply'] !== true) {
      return { mode: 'dry-run', ...prepareResourceRestore(ctx, input) };
    }
    return { mode: 'apply', ...applyResourceRestore(ctx, input) };
  }
  throw err('INVALID_ARGS', `unknown resource subcommand '${sub}'`);
}
