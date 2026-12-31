// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import {
  assertOperationalWritable, resolveOperationalForContext,
} from '../core/paths.mjs';
import { decimalInt, projectFlag, readJsonInput, requireFlag } from './args.mjs';

export async function cmdSession(sub, positional, flags) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const { ensureSessionsDir, getSession, prepareSession, prepareSessionRecord, recordSession, resumeSession } = await import('../core/sessions.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  const owned = flags['--owned'] === true;
  const ownedFlow = async () => {
    const { createOwnedFlowForWorkspace } = await import('../core/owned-flow.mjs');
    return createOwnedFlowForWorkspace(ctx);
  };
  if (sub === 'create') {
    const sessionInput = {
      taskId: requireFlag(flags, '--task'),
      limit: decimalInt(requireFlag(flags, '--limit'), '--limit'),
      ...(Object.hasOwn(flags, '--token-limit')
        ? { tokenLimit: decimalInt(flags['--token-limit'], '--token-limit') }
        : {}),
    };
    if (owned) {
      const flow = await ownedFlow();
      const input = { areaIds: [...flow.areaIds], session: sessionInput };
      return flags['--apply']
        ? flow.session.create(input) : flow.session.prepare(input);
    }
    const prepared = prepareSession(ctx, sessionInput);
    // Creation seam (724, same split as cli/creation.mjs in 723): the
    // session file lives under paths.state, so preflight and apply run
    // under the operational root; diverged/malformed arbitration fails
    // closed typed before anything is written. No env = local root.
    const rootAbs = resolveOperationalForContext(ctx).rootAbs;
    const planned = preflightPlan(rootAbs, [prepared.file]);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false, session: prepared.session,
        files: planned.map((f) => ({ path: f.rel, action: f.action })),
      };
    }
    assertOperationalWritable(resolveOperationalForContext(ctx),
      'session creation');
    ensureSessionsDir(ctx);
    const result = applyPlan(rootAbs, planned);
    return {
      mode: 'applied', applied: true, session: prepared.session, ...result,
    };
  }
  if (sub === 'show') {
    if (owned) {
      const flow = await ownedFlow();
      return flow.session.get(positional[0]);
    }
    return getSession(ctx, positional[0]);
  }
  if (sub === 'record') {
    const input = readJsonInput(flags, 'record input');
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
    if (owned) {
      const flow = await ownedFlow();
      // The owned claim must equal the proven sidecar scope, never a wide
      // local grant: get() re-proves the chain and authorizes the record.
      const proof = flow.session.get(recordInput.id);
      const ownedInput = {
        areaIds: [...proof.ownership.scope.areaIds],
        record: recordInput,
      };
      return flags['--apply']
        ? flow.session.record(ownedInput)
        : flow.session.prepareRecord(ownedInput);
    }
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
    const result = owned
      ? (await ownedFlow()).session.resume(positional[0])
      : resumeSession(ctx, positional[0]);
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
