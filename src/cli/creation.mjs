// SPDX-License-Identifier: Apache-2.0

// Create-only records use exclusive bootstrap writes. Mutable approval
// answers deliberately do NOT go through this helper.
export async function finishCreation(ctx, key, record, file, flags) {
  const { applyPlan, preflightPlan } = await import('../core/bootstrap.mjs');
  const planned = preflightPlan(ctx.projectRoot, [file]);
  if (!flags['--apply']) {
    return {
      mode: 'dry-run', applied: false, [key]: record,
      files: planned.map((f) => ({ path: f.rel, action: f.action })),
    };
  }
  const result = applyPlan(ctx.projectRoot, planned);
  // The readable task document is derived from the authoritative JSON and
  // is regenerated on demand; emitting it right after creation keeps the
  // record immediately readable without making it a second source of truth.
  if (key === 'task') {
    try {
      const { writeTaskDoc } = await import('../core/taskdoc.mjs');
      const doc = writeTaskDoc(ctx, record.id);
      return {
        mode: 'applied', applied: true, [key]: record, ...result,
        document: { path: doc.path, changed: doc.changed },
      };
    } catch (e) {
      // The task JSON already committed: never fail the creation because
      // the derived document could not be rendered.
      return {
        mode: 'applied', applied: true, [key]: record, ...result,
        document: { error: { code: e.code ?? 'INTERNAL',
          message: String(e.message ?? e) } },
      };
    }
  }
  return { mode: 'applied', applied: true, [key]: record, ...result };
}
