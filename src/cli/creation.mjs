// SPDX-License-Identifier: Apache-2.0

// Create-only records use exclusive bootstrap writes. Mutable approval
// answers deliberately do NOT go through this helper.
export async function finishCreation(ctx, key, record, file, flags) {
  // Task 261: a prepared task's createKey check ran before this helper,
  // outside any lock — a concurrent creator could commit the same key
  // in between. On the apply path, hold the task creation lock and
  // re-run the check (excluding this record) before writing, so the
  // loser gets the typed TASK_CONFLICT and writes nothing. Dry-runs
  // stay lock-free and write nothing.
  if (key === 'task' && flags['--apply']) {
    const { acquireTaskCreationLock, assertTaskCreateKeyAvailable } =
      await import('../core/tasks.mjs');
    const { releaseVerifiedLock } = await import('../core/locks.mjs');
    const lock = acquireTaskCreationLock(ctx);
    let result;
    let failure;
    try {
      assertTaskCreateKeyAvailable(ctx, record.createKey, record.id);
      result = await applyCreation(ctx, key, record, file, flags);
    } catch (e) {
      failure = e;
    } finally {
      try {
        releaseVerifiedLock(lock);
      } catch (e) {
        if (!failure) failure = e;
      }
    }
    if (failure) throw failure;
    return result;
  }
  return applyCreation(ctx, key, record, file, flags);
}

async function applyCreation(ctx, key, record, file, flags) {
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
