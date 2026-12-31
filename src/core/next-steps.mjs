// SPDX-License-Identifier: Apache-2.0
// Read-only next-step guidance for a task: current revision, permitted
// actions from the same predicate check-action uses, legal transitions from
// workflow policy, and which evidence ACCEPT still needs. Shared by task show
// and the session context packet so both stay consistent with check-action.
import { isTransitionAllowed, knownStates } from './policy.mjs';
import { evaluateTaskActions } from './methodology.mjs';

const LIFECYCLE_SUCCESSOR = Object.freeze({
  PLAN: 'ACT',
  ACT: 'VERIFY',
  VERIFY: 'EVALUATE',
  EVALUATE: 'REVIEW',
  REVIEW: 'ACCEPT',
});

export function taskNextSteps(ctx, task) {
  const evaluated = evaluateTaskActions(ctx, task);
  const nextStates = knownStates().filter(
    (s) => s !== task.state && isTransitionAllowed(task.state, s));
  const preferred = LIFECYCLE_SUCCESSOR[task.state];
  const suggestedNextState = preferred && nextStates.includes(preferred)
    ? preferred : (nextStates[0] ?? null);
  const hasVerification = task.verification !== null
    && task.verification !== undefined;
  const hasReview = task.review !== null && task.review !== undefined;
  const missing = [];
  if ((nextStates.includes('ACCEPT') || task.state === 'REVIEW')) {
    if (!hasVerification) missing.push('verification');
    if (!hasReview) missing.push('review');
  }
  return {
    taskId: task.id,
    state: task.state,
    revision: task.revision,
    permittedActions: [...evaluated.permitted],
    nextStates,
    suggestedNextState,
    evidence: {
      hasVerification,
      hasReview,
      requiredForAccept: ['verification', 'review'],
      missing,
    },
    transitionCommand: suggestedNextState === null ? null
      : `scopegrain task transition --project . ${task.id} `
        + `${suggestedNextState} --revision ${task.revision} --apply`,
  };
}
