// SPDX-License-Identifier: Apache-2.0
// Compatibility facade for the task-capability suggest heuristic. The
// implementation remains in task-suggest.mjs, the import path already used
// by CLI/MCP/workflow callers; this module gives the catalog-tier contract a
// stable core/suggest.mjs surface without duplicating logic.
export {
  ACTION_SELECTION_MAP, planSelectionRecord, planSkillRecord,
  resolveTaskAction, suggestActionSelection, suggestCapabilities,
} from './task-suggest.mjs';
