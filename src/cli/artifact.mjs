// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { projectFlag, readJsonInput } from './args.mjs';
import { finishCreation } from './creation.mjs';

// `artifact add report` stays compatible but is a deprecated alias
// (owner decision 2026-12-31): typed report V2 produced by `outcome create`
// is canonical. The CLI result declares the deprecation; no schema changes.
const ARTIFACT_REPORT_DEPRECATION = Object.freeze({
  deprecated: true,
  alias: 'artifact add report',
  canonical: 'outcome create',
  message: 'artifact add report writes a legacy free-form report; use '
    + '`outcome create` (typed report V2 bound to a formal task) as canonical.',
});

export async function cmdArtifact(sub, positional, flags) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const { getArtifact, listArtifacts, prepareArtifact } = await import('../core/artifacts.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags),
    config: flags['--config'],
  });
  if (sub === 'add') {
    const input = readJsonInput(flags, 'artifact input');
    const prepared = prepareArtifact(ctx, positional[0], input);
    const deprecation = positional[0] === 'report'
      ? { deprecation: ARTIFACT_REPORT_DEPRECATION } : {};
    const planned = preflightPlan(ctx.projectRoot, [prepared.file]);
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false, artifact: prepared.artifact,
        files: planned.map((f) => ({ path: f.rel, action: f.action })),
        ...deprecation,
      };
    }
    const result = applyPlan(ctx.projectRoot, planned);
    return {
      mode: 'applied', applied: true, artifact: prepared.artifact, ...result,
      ...deprecation,
    };
  }
  if (sub === 'list') return listArtifacts(ctx, positional[0]);
  if (sub === 'show') return getArtifact(ctx, positional[0], positional[1]);
  throw err('INVALID_ARGS', `unknown artifact subcommand '${sub}'`);
}

export async function cmdOwnedSpecification(sub, positional, flags) {
  const { createOwnedSpecificationStore } = await import('../core/owned-specifications.mjs');
  const { getWorkspace } = await import('../core/workspaces.mjs');
  const project = projectFlag(flags);
  const input = sub === 'create'
    ? readJsonInput(flags, 'owned specification input')
    : null;
  const ctx = resolveContext({ project, config: flags['--config'] });
  const workspace = getWorkspace(ctx);
  const store = createOwnedSpecificationStore(ctx, {
    areaIds: workspace.areas.map((area) => area.id),
  });
  if (sub === 'show') return store.get(positional[0]);
  return flags['--apply'] ? store.create(input) : store.prepare(input);
}

export async function cmdOwnedFormalArtifact(family, sub, positional, flags) {
  const { createOwnedDesignStore } = await import('../core/owned-designs.mjs');
  const { createOwnedOutcomeStore } = await import('../core/owned-outcomes.mjs');
  const { getWorkspace } = await import('../core/workspaces.mjs');
  if (!flags['--owned']) {
    throw err('INVALID_ARGS',
      `${family} show requires --owned; use artifact show for structural reads`);
  }
  const project = projectFlag(flags);
  const input = sub === 'create'
    ? readJsonInput(flags, `owned ${family} input`)
    : null;
  const ctx = resolveContext({ project, config: flags['--config'] });
  const workspace = getWorkspace(ctx);
  const factory = family === 'design'
    ? createOwnedDesignStore : createOwnedOutcomeStore;
  const store = factory(ctx, {
    areaIds: workspace.areas.map((area) => area.id),
  });
  if (sub === 'show') return store.get(positional[0]);
  return flags['--apply'] ? store.create(input) : store.prepare(input);
}

export async function cmdTypedArtifact(family, sub, positional, flags) {
  const { getSpecification, prepareDesign, prepareSpecification } = await import('../core/specifications.mjs');
  const { getArtifact } = await import('../core/artifacts.mjs');
  const { prepareOutcomeEvidence } = await import('../core/outcomes.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'show') {
    if (family === 'specification') return getSpecification(ctx, positional[0]);
    // Typed design artifacts live under kind 'design'; typed outcome
    // evidence is stored as a structured 'report' artifact.
    return getArtifact(ctx,
      family === 'outcome' ? 'report' : family, positional[0]);
  }
  if (family === 'specification' && sub === 'clarify') {
    const { prepareClarification } = await import('../core/clarify.mjs');
    const input = readJsonInput(flags, 'clarification input');
    const prepared = prepareClarification(ctx, input);
    return await finishCreation(
      ctx, 'clarification', prepared.record, prepared.file, flags);
  }
  const input = readJsonInput(flags, `${family} input`);
  const prepare = {
    specification: prepareSpecification,
    design: prepareDesign,
    outcome: prepareOutcomeEvidence,
  }[family];
  const prepared = prepare(ctx, input);
  return await finishCreation(ctx, 'artifact', prepared.artifact, prepared.file, flags);
}

export async function cmdConstitution(sub, flags) {
  const { getConstitution, setConstitution } =
    await import('../core/constitution.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  if (sub === 'show') {
    const c = getConstitution(ctx);
    return c ?? { constitution: null,
      note: 'no constitution; create with constitution set --input FILE' };
  }
  if (sub === 'set') {
    const input = readJsonInput(flags, 'constitution input');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'constitution set', input },
      };
    }
    return setConstitution(ctx, input);
  }
  throw err('INVALID_ARGS', `unknown constitution subcommand '${sub}'`);
}

export async function cmdApproval(sub, positional, flags) {
  const { answerApproval, answerApprovalBatch, approvalCheckpointSummary, describeApprovalTarget, getApproval, prepareApproval, prepareApprovalAnswer, prepareApprovalBatch } = await import('../core/approvals.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  const owned = flags['--owned'] === true;
  if (sub === 'show') {
    // Read-only aggregate decision telemetry. The positional slot normally
    // holds a sha256 digest; 'summary' cannot collide with one and exposes
    // the local, aggregate-only report without adding a CLI verb.
    if (positional[0] === 'summary') {
      if (owned) {
        throw err('INVALID_ARGS',
          'approval show summary reads the legacy approval ledger and does '
          + 'not support --owned');
      }
      const { approvalTelemetry } =
        await import('../core/approval-telemetry.mjs');
      return approvalTelemetry(ctx);
    }
    if (owned) {
      const { createOwnedFlowForWorkspace } =
        await import('../core/owned-flow.mjs');
      const result = createOwnedFlowForWorkspace(ctx).approval.get(positional[0]);
      return result && typeof result === 'object'
        && result.record && typeof result.record === 'object'
        ? { ...result, checkpoint: approvalCheckpointSummary(result.record) }
        : result;
    }
    const record = getApproval(ctx, positional[0]);
    return { ...record, checkpoint: approvalCheckpointSummary(record) };
  }
  const input = readJsonInput(flags, 'approval input');
  if (sub === 'target') return describeApprovalTarget(ctx, input);
  if (sub === 'create') {
    if (owned) {
      const { createOwnedFlowForWorkspace } =
        await import('../core/owned-flow.mjs');
      const flow = createOwnedFlowForWorkspace(ctx);
      return flags['--apply']
        ? flow.approval.create(input) : flow.approval.prepare(input);
    }
    const prepared = prepareApproval(ctx, input);
    return await finishCreation(ctx, 'approval', prepared.approval, prepared.file, flags);
  }
  if (sub === 'answer') {
    // Batch mode: input carries {match|ids, answer, actor, comment}.
    // Bounded by policy/auto-approve.json — only targets covered by an
    // explicitly enumerated rule are answered; everything else is
    // reported `skipped` with its reason (fail-closed).
    // Non-objects must reach the single-answer validator: on a string,
    // `.match` resolves to String.prototype.match and would misroute;
    // on null it throws a TypeError that surfaces as INTERNAL.
    const isBatch = input !== null && typeof input === 'object'
      && !Array.isArray(input)
      && (input.match !== undefined || input.ids !== undefined);
    if (owned) {
      if (isBatch) {
        throw err('INVALID_ARGS',
          'approval answer --owned supports one single answer only; '
          + 'batch answering stays on the legacy policy path without --owned');
      }
      if (!flags['--apply']) {
        throw err('INVALID_ARGS',
          'approval answer --owned requires --apply: the owned store has no '
          + 'non-writing preview; dry-run stays on the legacy path');
      }
      const { createOwnedFlowForWorkspace } =
        await import('../core/owned-flow.mjs');
      return createOwnedFlowForWorkspace(ctx).approval.answer(input);
    }
    if (isBatch) {
      if (flags['--apply']) {
        const result = answerApprovalBatch(ctx, input);
        return { mode: 'applied', applied: true, batch: result };
      }
      const preview = prepareApprovalBatch(ctx, input);
      return {
        mode: 'dry-run', applied: false, batch: preview,
        files: preview.items
          .filter((i) => i.disposition === 'answer')
          .map((i) => ({ path: i.file, action: 'update' })),
      };
    }
    if (flags['--apply']) {
      // Core revalidates CAS against current content under its own lock.
      const approval = answerApproval(ctx, input);
      return { mode: 'applied', applied: true, approval };
    }
    const { previous, next, file } = prepareApprovalAnswer(ctx, input);
    return {
      mode: 'dry-run', applied: false, approval: next,
      previousRevision: previous.revision,
      files: [{ path: file.rel, action: 'update' }],
    };
  }
  throw err('INVALID_ARGS', `unknown approval subcommand '${sub}'`);
}
