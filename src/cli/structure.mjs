// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag } from './args.mjs';

export async function cmdStructure(sub, flags) {
  const {
    readStructureIndex, refreshStructureIndex, scanStructure,
    structureStatus, writeStructureIndex,
  } = await import('../discovery/structure.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'status') return structureStatus(ctx);
  if (sub === 'refresh') {
    return refreshStructureIndex(ctx, { apply: !!flags['--apply'] });
  }
  if (sub === 'show') {
    const idx = readStructureIndex(ctx);
    if (idx === null) {
      throw err('NOT_FOUND', 'no structure index; run structure scan');
    }
    return idx;
  }
  // scan: rebuild + persist the index. Writes harness-owned cache data
  // only; still gated behind --apply like every other mutating verb.
  const index = scanStructure(ctx.projectRoot);
  if (!flags['--apply']) {
    const { files: _files, ...preview } = index;
    return { mode: 'preview', index: preview };
  }
  const rel = writeStructureIndex(ctx, index);
  const { files: _files, ...summary } = index;
  return { mode: 'applied', index: summary, written: rel };
}
