// SPDX-License-Identifier: Apache-2.0
// Factory for immutable migration artifacts. This slice intentionally stops
// at artifact preparation: it does not load/mutate task records and does not
// implement the governed create/apply lifecycle owned by the next slice.
import { err } from './errors.mjs';
import { prepareArtifact } from './artifacts.mjs';
import { buildMigrationData, renderMigration } from './migration-data.mjs';

const INPUT_KEYS = new Set([
  'title', 'references', 'operation', 'task', 'binding', 'methodology',
  'areaIds', 'reason',
]);

// Read-only preparation of a schemaVersion-2 migration artifact. The input
// is the reviewed semantic payload plus artifact presentation metadata;
// migrationKey and before/after static digests are derived, never accepted.
// Foreign existence/current-state validation is deliberately minimal here:
// shape and internal consistency are enforced, while task/spec/design live
// validation belongs to the dedicated create/apply implementation.
export function prepareMigrationArtifact(ctx, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw err('INVALID_ARTIFACT', 'migration input must be an object');
  }
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.has(key)) {
      throw err('UNKNOWN_KEY', `migration input has unknown key '${key}'`);
    }
  }
  const data = buildMigrationData({
    operation: input.operation,
    task: input.task,
    binding: input.binding,
    methodology: input.methodology,
    areaIds: input.areaIds,
    reason: input.reason,
  }, 'migration input');
  const body = renderMigration(input.title, data);
  return prepareArtifact(ctx, 'migration', {
    title: input.title,
    body,
    references: input.references,
  }, { data });
}
