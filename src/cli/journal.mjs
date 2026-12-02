// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdJournal(sub, positional, flags, io) {
  const { bindWorkspace, getWorkspace } = await import('../core/workspaces.mjs');
  const { getJournalOperation, listJournalPending, prepareJournalRecovery, recoverJournalOperation, compactJournal, countJournalPending } = await import('../core/journal.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  const workspace = getWorkspace(ctx);
  const bound = bindWorkspace(ctx, { areaIds: workspace.areas.map((area) => area.id) });
  if (sub === 'checkpoint') {
    const { createJournalCheckpoint } =
      await import('../core/integrity/checkpoints.mjs');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'journal checkpoint',
          pendingOperations: countJournalPending(bound) },
      };
    }
    return createJournalCheckpoint(bound);
  }
  if (sub === 'verify') {
    const { verifyJournalIntegrity } =
      await import('../core/integrity/checkpoints.mjs');
    const result = verifyJournalIntegrity(bound, {
      expectDigest: flags['--expect-digest'],
      skipChainScan: flags['--skip-chain-scan'] === true,
    });
    if (flags['--fail-on-error'] === true && !result.ok) io.exitCode = 1;
    return result;
  }
  if (sub === 'list') {
    const options = {};
    if (flags['--since-sequence'] !== undefined) {
      options.afterSequence = decimalInt(
        flags['--since-sequence'], '--since-sequence');
    }
    if (flags['--limit'] !== undefined) {
      options.limit = decimalInt(flags['--limit'], '--limit');
    }
    return listJournalPending(bound, options);
  }
  if (sub === 'show') return getJournalOperation(bound, positional[0]);
  if (sub === 'compact') {
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'journal compact',
          pendingOperations: countJournalPending(bound) },
      };
    }
    return { mode: 'applied', applied: true, ...compactJournal(bound) };
  }
  const input = readInputFile(requireFlag(flags, '--input'), 'journal recovery input');
  return flags['--apply']
    ? recoverJournalOperation(bound, positional[0], input)
    : prepareJournalRecovery(bound, positional[0], input);
}
