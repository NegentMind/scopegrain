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
  return { mode: 'applied', applied: true, [key]: record, ...result };
}
