// SPDX-License-Identifier: Apache-2.0
import { err } from '../core/errors.mjs';
import { resolveContext } from '../core/context.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdCapture(sub, positional, flags) {
  const { getWorkspace } = await import('../core/workspaces.mjs');
  const { createCaptureStore } = await import('../core/captures.mjs');
  const project = projectFlag(flags);
  if (sub === 'proposals') return await cmdCaptureProposals(project, flags);
  if (sub === 'review') return await cmdCaptureReview(project, flags);
  // The bounded input is read before context/workspace resolution so a
  // malformed payload is reported as itself, never masked or trusted.
  const input = sub === 'create'
    ? readInputFile(requireFlag(flags, '--input'), 'capture input') : null;
  const ctx = resolveContext({ project, config: flags['--config'] });
  const workspace = getWorkspace(ctx);
  const store = createCaptureStore(ctx, {
    areaIds: workspace.areas.map((area) => area.id), origin: 'local-cli',
  });
  if (sub === 'show') return store.get(positional[0]);
  return flags['--apply'] ? store.create(input) : store.prepare(input);
}

// Review material, not an audit trail: committed journal operations plus
// the persisted init answers, bound to every enrolled area like the other
// capture CLI paths.
async function cmdCaptureProposals(project, flags) {
  const { getWorkspace } = await import('../core/workspaces.mjs');
  const { filterRejectedProposals, listProposalDecisions, proposeFromInitAnswers, proposeFromJournal, ruleProposalsFromMemory } = await import('../core/capture-proposals.mjs');
  const { proposeMemoryRules } = await import('../core/memory-rules.mjs');
  const options = {};
  if (Object.hasOwn(flags, '--since-sequence')) {
    options.sinceSequence = decimalInt(
      flags['--since-sequence'], '--since-sequence');
  }
  const ctx = resolveContext({ project, config: flags['--config'] });
  const workspace = getWorkspace(ctx);
  const areaIds = workspace.areas.map((area) => area.id);
  const config = ctx.config;
  // The persisted config carries the fields init answers carried; both
  // optional keys are stored, so these proposals are declared.
  const answers = {
    name: config.project.name, locale: config.locale, hosts: config.hosts,
    paths: config.paths, versioning: config.versioning,
    methodology: config.methodology,
  };
  const { decisions } = listProposalDecisions(ctx);
  return {
    proposals: [
      ...proposeFromJournal(ctx, options),
      ...filterRejectedProposals(
        proposeFromInitAnswers(answers, { areaIds }), decisions),
      ...filterRejectedProposals(
        ruleProposalsFromMemory(proposeMemoryRules(ctx), { areaIds }),
        decisions),
    ],
  };
}

// Pure review gate: the resolved decision is returned as-is; only an
// approved decision with --apply feeds the flattened DTO to the store.
async function cmdCaptureReview(project, flags) {
  const { getWorkspace } = await import('../core/workspaces.mjs');
  const { createCaptureStore } = await import('../core/captures.mjs');
  const { persistProposalDecision, reviewProposal } = await import('../core/capture-proposals.mjs');
  const input = readInputFile(
    requireFlag(flags, '--input'), 'capture review input');
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_ARGS', 'capture review input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!['proposal', 'action', 'reason', 'changes'].includes(key)) {
      throw err('INVALID_ARGS',
        `capture review input has unknown key '${key}'`
          + `; expected one of: action, changes, proposal, reason`);
    }
  }
  const decision = { action: input.action };
  if (Object.hasOwn(input, 'reason')) decision.reason = input.reason;
  if (Object.hasOwn(input, 'changes')) decision.changes = input.changes;
  const review = reviewProposal(input.proposal, decision);
  if (!flags['--apply']) return { mode: 'dry-run', review };
  const ctx = resolveContext({ project, config: flags['--config'] });
  const persisted = persistProposalDecision(ctx, input.proposal, decision);
  if (persisted.review.status !== 'approved') {
    return { mode: 'applied', applied: true,
      review: persisted.review, decision: persisted.decision };
  }
  const workspace = getWorkspace(ctx);
  const store = createCaptureStore(ctx, {
    areaIds: workspace.areas.map((area) => area.id), origin: 'local-cli',
  });
  const created = store.create(
    { ...persisted.review.input.capture, areaIds: persisted.review.input.areaIds });
  // A 'rule'-category approval additionally writes the proposed draft
  // into the local overlay — status:proposed, journaled, never active
  // without a separate `rule approve`.
  if (persisted.review.input.capture.category === 'rule') {
    const { applyRuleProposalDraft } =
      await import('../core/rules.mjs');
    const cap = persisted.review.input.capture;
    const draft = applyRuleProposalDraft(ctx,
      { id: cap.subjectId ?? cap.title, content: cap.summary });
    return { ...created, draft, review: { status: persisted.review.status },
      decision: persisted.decision };
  }
  return { ...created, review: { status: persisted.review.status },
    decision: persisted.decision };
}
