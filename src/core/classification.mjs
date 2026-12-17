// SPDX-License-Identifier: Apache-2.0
// Ordered data-classification ladder (task 761). Single source of truth for
// both the stored enum and its monotonic order: `public` is the least
// sensitive level, `pii` the most. The order is explicit here (array
// position), never derived from Set insertion or lexicographic sorting, so
// every consumer (task meta guard, methodology hooks) ranks levels the
// same way.
export const DATA_CLASSIFICATION_ORDER = Object.freeze([
  'public', 'internal', 'confidential', 'pii',
]);
export const DATA_CLASSIFICATIONS = new Set(DATA_CLASSIFICATION_ORDER);

// Rank of a declared level; null/undefined (no declaration) ranks below
// every concrete level. Unknown values rank -1 like an absent declaration:
// every caller validates membership first (task/plan shape validation), so
// an unknown value never reaches a comparison from stored data.
export function dataClassificationRank(value) {
  if (value === null || value === undefined) return -1;
  return DATA_CLASSIFICATION_ORDER.indexOf(value);
}

// True when `after` exposes data at a lower level than `before`, including
// clearing a declaration (null) and setting one below an inherited level.
export function isDataClassificationDowngrade(before, after) {
  return dataClassificationRank(after) < dataClassificationRank(before);
}
