// SPDX-License-Identifier: Apache-2.0
// Plan records: atomic creation of a dependency DAG plus its task files.
// preparePlan is read-only; applyPlan (bootstrap) performs exclusive writes.
// Stored plans and tasks are validated on every read; dependency readiness
// is computed from actual task state, never cached.
//
// Public facade (task 298): implementation lives in sibling modules split
// by subdomain; this index is the only entry point (domain-package
// boundary) and re-exports exactly the public names below. Sibling imports
// are one-way down the list (acyclic; no sibling imports this index),
// mirroring core/journal/retention.mjs. Sibling-internal exports are not
// part of the public surface: do not re-export them here.
//
// Maintainer map (subdomain -> responsibility):
//   validation.mjs   plan shape/V3 constants + pure validators
//                    (validatePlanShape, validateDag, member ext/brief)
//   paths.mjs        plan file paths + creation lock
//   read.mjs         getPlan/listPlans, membership mirrors, member
//                    predicates/blockers, nextPlanTasks readiness
//   creation.mjs     validatePlanInput + preparePlan (read-only prep)
//   owned-store.mjs  createOwnedPlanStore (journaled owned writes)
//   waves.mjs        planWaves / planWaveReadiness scheduling
//   status.mjs       derivePlanStatus/planStatus/listPlansWithDerivedStatus
//                    + goalRollup (derived reads, never persisted)
//   inspect.mjs      previewPlan + validatePlan (stored-plan inspection)
//   conclude.mjs     planConclusionRel + concludePlan records
//   plan-run.mjs     planRunRel/planRunState/recordPlanRun checkpoints
//   continuation.mjs planContinuationRel/planContinue between-turn driver
export {
  OWNER_DECISION_BLOCKING_CLASS, validateDag, validatePlanShape,
} from './validation.mjs';
export {
  plansDirAbs, planFileAbs, planCreationLockPath, acquirePlanCreationLock,
} from './paths.mjs';
export {
  getPlan, isFinishedPlanMember, listPlans, planMembershipsForTask,
  planMemberBlockers, planBlockersForTask, nextPlanTasks, buildPlanRegistry,
} from './read.mjs';
export { validatePlanInput, preparePlan } from './creation.mjs';
export { createOwnedPlanStore } from './owned-store.mjs';
export { planWaves, planWaveReadiness } from './waves.mjs';
export {
  derivePlanStatus, planStatus, listPlansWithDerivedStatus, goalRollup,
} from './status.mjs';
export { previewPlan, validatePlan } from './inspect.mjs';
export { planConclusionRel, concludePlan } from './conclude.mjs';
export { planRunRel, planRunState, recordPlanRun } from './plan-run.mjs';
export {
  planContinuationRel, planContinue,
} from './continuation.mjs';
