// SPDX-License-Identifier: Apache-2.0
// Plan file paths and the exclusive creation lock.
import path from 'node:path';
import { mkdirpSync } from '../fsx.mjs';
import { acquireVerifiedLock } from '../locks.mjs';
import { resolveInside } from '../paths.mjs';

export function plansDirAbs(ctx) {
  return resolveInside(ctx.projectRoot, ctx.config.paths.plans, 'paths.plans');
}

export function planFileAbs(ctx, key) {
  return path.join(plansDirAbs(ctx), `${key}.json`);
}

// Bounded creation lock (task 261): one verified token lock per plans
// directory serializes plan createKey check + file writes across
// processes (legacy CLI apply and the owned store alike). Live holders
// are never reclaimed; contenders fail fast with typed PLAN_LOCKED and
// write nothing. Not a .json record, so listings never see it.
export function planCreationLockPath(ctx) {
  return path.join(plansDirAbs(ctx), '.create.lock');
}

export function acquirePlanCreationLock(ctx) {
  mkdirpSync(plansDirAbs(ctx));
  return acquireVerifiedLock(planCreationLockPath(ctx), 'PLAN_LOCKED',
    'another live plan creation holds the creation lock');
}
