// SPDX-License-Identifier: Apache-2.0
// Workflow constraints shared by the transition gate and the readiness
// predicate: the authored policy guards edges cannot express (terminal
// dispositions, stall threshold) and the derived stall counter.
import { err } from './errors.mjs';
import { loadPolicy } from './policy.mjs';

// Progress targets reuse the methodology's downstream-state definition plus
// terminal CLOSE: reaching one proves the work advanced out of a no-progress
// loop. STALL -> PLAN is only a reset when it carries the explicit owner
// clearance, otherwise it preserves the count.
export const STALL_PROGRESS_TARGETS = new Set([
  'VERIFY', 'COLLATERAL', 'EVALUATE', 'REVIEW', 'ACCEPT', 'CLOSE',
]);

// The canonical policy's `constraints` block declares the content guards
// edges cannot express (terminal dispositions, ->CLOSE methodology
// revalidation, the PLAN -> ACT spec contract lock sections). The runtime
// reads them here and pins them to the authored values: a missing or
// divergent block fails closed with POLICY_INVALID instead of silently
// weakening a gate.
const CONSTRAINT_KEYS = [
  'terminalDispositions', 'terminalDispositionTarget',
  'methodologyRevalidatedTargets', 'consecutiveStallThreshold',
  'specLockFromState', 'specLockToState', 'specLockRequiredSections',
];

export function workflowConstraints() {
  const c = loadPolicy().constraints;
  const exact = (v, want) => Array.isArray(v) && v.length === want.length
    && v.every((x) => want.includes(x));
  if (c === null || typeof c !== 'object' || Array.isArray(c)
      || Object.keys(c).length !== CONSTRAINT_KEYS.length
      || !CONSTRAINT_KEYS.every((key) => Object.hasOwn(c, key))
      || !exact(c.terminalDispositions, ['discarded', 'cancelled'])
      || c.terminalDispositionTarget !== 'ABANDON'
      || !exact(c.methodologyRevalidatedTargets, ['ACT', 'ACCEPT', 'CLOSE'])
      || c.consecutiveStallThreshold !== 2
      || c.specLockFromState !== 'PLAN'
      || c.specLockToState !== 'ACT'
      || !exact(c.specLockRequiredSections, [
        'purpose', 'scope', 'acceptanceCriteria', 'risksDependencies',
        'verification'])) {
    throw err('POLICY_INVALID',
      'policy/workflow.json constraints diverge from the authored gates');
  }
  return c;
}

// Pre-feature records have no counter field. Deriving the count from the
// authoritative transition history keeps them fail-closed instead of
// granting a free bypass; once written, the explicit record field is the
// current value and history remains audit evidence.
export function consecutiveStallsFor(task) {
  if (task.consecutiveStalls !== undefined) return task.consecutiveStalls;
  let count = 0;
  for (const h of Array.isArray(task.history) ? task.history : []) {
    if (h?.event !== 'transition') continue;
    if (h.to === 'STALL') count += 1;
    else if (STALL_PROGRESS_TARGETS.has(h.to)
        || (h.from === 'STALL' && h.to === 'PLAN' && h.stallClearance)) {
      count = 0;
    }
  }
  return count;
}
