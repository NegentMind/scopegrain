// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag } from './args.mjs';

// Session-start context packet: one bounded read assembling everything a
// host needs at the top of a new session — project instructions pointer,
// workspace identity, task distribution, ready work, recent progress,
// open goals, pending journal events and the latest session record.
// Read-only; the host reads, Scopegrain never injects or executes.
export async function cmdContext(flags) {
  const { assembleContextPacket } =
    await import('../core/context-packet.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  return assembleContextPacket(ctx, {
    tail: flags['--tail'] !== undefined
      ? decimalInt(flags['--tail'], '--tail') : undefined,
    timeoutMs: flags['--timeout'] !== undefined
      ? decimalInt(flags['--timeout'], '--timeout') : undefined,
    noVantadb: flags['--no-vantadb'] === true,
    noStructure: flags['--no-structure'] === true,
    structureDebounceMs: flags['--structure-debounce'] !== undefined
      ? decimalInt(flags['--structure-debounce'], '--structure-debounce')
      : undefined,
    tokenBudget: flags['--token-budget'] !== undefined
      ? decimalInt(flags['--token-budget'], '--token-budget') : undefined,
    explain: flags['--explain'] === true,
    fields: flags['--fields'],
    compact: flags['--compact'] === true,
  });
}
