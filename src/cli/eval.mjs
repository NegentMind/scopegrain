// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { err } from '../core/errors.mjs';
import { projectFlag, readJsonInput, requireFlag } from './args.mjs';

// Local deterministic eval promotion registry: record immutable
// content-addressed candidates, activate the first baseline, gate
// promotions on paired-seed thresholds and a recorded health assertion,
// roll back with evidence and read the verified registry. Mutations
// preview by default and write only with --apply; nothing here executes
// an evaluator or promotes into a runtime.
export async function cmdEval(sub, positional, flags) {
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  const core = await import('../core/eval-promotion.mjs');
  if (sub === 'record') {
    const input = readJsonInput(flags, 'eval record input');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...core.prepareRecordCandidate(ctx, input),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...core.applyRecordCandidate(ctx, input),
    };
  }
  if (sub === 'activate') {
    const candidateId = positional[0];
    if (typeof candidateId !== 'string' || candidateId === '') {
      throw err('INVALID_ARGS',
        'eval activate requires a CANDIDATE sha256 id positional');
    }
    const evidenceRef = requireFlag(flags, '--evidence-ref');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...core.prepareActivateCandidate(ctx, candidateId, evidenceRef),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...core.applyActivateCandidate(ctx, candidateId, evidenceRef),
    };
  }
  if (sub === 'promote') {
    const input = readJsonInput(flags, 'eval promotion input');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...core.preparePromote(ctx, input),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...core.applyPromote(ctx, input),
    };
  }
  if (sub === 'rollback') {
    const evidenceRef = requireFlag(flags, '--evidence-ref');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        ...core.prepareRollback(ctx, evidenceRef),
      };
    }
    return {
      mode: 'applied', applied: true,
      ...core.applyRollback(ctx, evidenceRef),
    };
  }
  if (sub === 'registry') return core.readEvalRegistry(ctx);
  throw err('INVALID_ARGS', `unknown eval subcommand '${sub}'`);
}
