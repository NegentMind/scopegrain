// SPDX-License-Identifier: Apache-2.0
// Thin grouped CLI over createNoteStore (task 292), mirroring capture:
// create reads its bounded input before context resolution, previews by
// default and only --apply writes; show/list/links/search are proven
// reads over the same store.
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdNote(sub, positional, flags) {
  const { getWorkspace } = await import('../core/workspaces.mjs');
  const { createNoteStore } = await import('../core/notes.mjs');
  const project = projectFlag(flags);
  // The bounded input is read before context/workspace resolution so a
  // malformed payload is reported as itself, never masked or trusted.
  const input = sub === 'create'
    ? readInputFile(requireFlag(flags, '--input'), 'note input') : null;
  const ctx = resolveContext({ project, config: flags['--config'] });
  const workspace = getWorkspace(ctx);
  const store = createNoteStore(ctx, {
    areaIds: workspace.areas.map((area) => area.id), origin: 'local-cli',
  });
  if (sub === 'show') return store.get(positional[0]);
  if (sub === 'list') return store.list();
  if (sub === 'search') return store.search(positional[0]);
  if (sub === 'links') return store.links(positional[0]);
  return flags['--apply'] ? store.create(input) : store.prepare(input);
}
