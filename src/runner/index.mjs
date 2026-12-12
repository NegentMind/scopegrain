// SPDX-License-Identifier: Apache-2.0
// Runner sandbox surface (task 372): provider-neutral job interface,
// the real local OS-process provider, and declared stub providers for
// remote/docker substrates behind the same contract.
export * from './sandbox.mjs';
export { createLocalSandboxProvider } from './local-provider.mjs';
export {
  createDockerSandboxProvider, createRemoteSandboxProvider,
} from './stub-providers.mjs';
export {
  BACKEND_PROVIDER_NAMES, BACKEND_ROUTING_BACKENDS, BACKEND_ROUTING_ERROR_CODES,
  BackendRoutingError, DEFAULT_BACKEND, createSandboxForTask, extractBackendRule,
  normalizeBackendRule, resolveBackendForTask, runJobForTask,
} from './backend-routing.mjs';
export {
  evaluateVerifierPolicy, collectArtifactEvidence, VERIFIER_CHECKS,
  VERIFIER_DECISIONS, VERIFIER_POLICY_VERSION,
} from './verifier-policy.mjs';
export {
  DEFAULT_SEED_MAX_BYTES, DEFAULT_SEED_MAX_FILES, DEFAULT_SYNC_MAX_BYTES,
  DEFAULT_SYNC_MAX_FILES, SEED_EXCLUSION_REASONS, applySeed, applySync,
  isSameOrInside, planSeed, planSync, resolveExistingDirectory,
  validateSeedOptions, validateSyncOptions,
} from './workspace-sync.mjs';
export {
  SESSION_GOAL_VERSION, SESSION_GOAL_STORE_FILE, SESSION_GOAL_ERROR_CODES,
  SessionGoalError, registerSessionGoal, readSessionGoal, listSessionGoals,
  listSessionGoalChecks, buildSessionGoalVerifierInput, evaluateSessionGoalTurn,
} from './session-goals.mjs';
