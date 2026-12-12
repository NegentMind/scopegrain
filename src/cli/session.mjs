// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdSession(sub, positional, flags) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const { ensureSessionsDir, getSession, prepareSession, prepareSessionRecord, recordSession, resumeSession } = await import('../core/sessions.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'create') {
    const prepared = prepareSession(ctx, {
      taskId: requireFlag(flags, '--task'),
      limit: decimalInt(requireFlag(flags, '--limit'), '--limit'),
      ...(Object.hasOwn(flags, '--token-limit')
        ? { tokenLimit: decimalInt(flags['--token-limit'], '--token-limit') }
        : {}),
    });
    const planned = preflightPlan(ctx.projectRoot, [prepared.file]);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false, session: prepared.session,
        files: planned.map((f) => ({ path: f.rel, action: f.action })),
      };
    }
    ensureSessionsDir(ctx);
    const result = applyPlan(ctx.projectRoot, planned);
    return {
      mode: 'applied', applied: true, session: prepared.session, ...result,
    };
  }
  if (sub === 'show') return getSession(ctx, positional[0]);
  if (sub === 'record') {
    const input = readInputFile(requireFlag(flags, '--input'), 'record input');
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw err('INVALID_SESSION', 'record input must be an object');
    }
    for (const k of Object.keys(input)) {
      if (!['action', 'evidence', 'context', 'tokens', 'tokenPosture']
        .includes(k)) {
        throw err('UNKNOWN_KEY', `record input has unknown key '${k}'`);
      }
    }
    const recordInput = {
      id: positional[0],
      expectedRevision: decimalInt(
        requireFlag(flags, '--revision'), '--revision'),
      action: input.action,
      evidence: input.evidence,
      context: input.context,
      ...(input.tokens !== undefined ? { tokens: input.tokens } : {}),
      // Posture passes through verbatim; the core record validation
      // (prepareSessionRecord/recordSession below) owns the same closed
      // form it enforces for direct callers: declared|estimated with
      // tokens, unavailable without, and 'real' never registrable.
      ...(input.tokenPosture !== undefined
        ? { tokenPosture: input.tokenPosture } : {}),
    };
    // Dry-run validates against CURRENT state exactly like apply does.
    const prep = prepareSessionRecord(ctx, recordInput);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        session: { id: prep.session.id, used: prep.session.used,
          limit: prep.session.limit, revision: prep.session.revision },
        tokenUsage: prep.tokenUsage,
      };
    }
    return recordSession(ctx, recordInput);
  }
  if (sub === 'resume') {
    const result = resumeSession(ctx, positional[0]);
    // Automatic record-level rehydration: scan projected sg-formal-v1-*
    // namespaces for journal events naming this task. Read-only, bounded,
    // degradable; --no-vantadb skips the backend spawn entirely.
    if (flags['--no-vantadb'] === true) {
      return { ...result, vantadb: { enrolled: null, context: null,
        skipped: true } };
    }
    const { recordRehydration } = await import(
      '../integrations/vantadb-rehydrate.mjs');
    return {
      ...result,
      vantadb: await recordRehydration({
        ctx, recordId: result.task.id,
        timeoutMs: flags['--timeout'] !== undefined
          ? decimalInt(flags['--timeout'], '--timeout') : undefined,
      }),
    };
  }
  throw err('INVALID_ARGS', `unknown session subcommand '${sub}'`);
}
