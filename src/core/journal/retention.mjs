// SPDX-License-Identifier: Apache-2.0
// Journal-retention eligibility (task 444, ecosistema-orquestacion).
//
// Pure helpers only: no filesystem, no clock of its own (callers inject
// `now`). The closed declarative policy itself is validated by the
// policy loader (src/core/policy.mjs — see validateJournalRetentionPolicy
// there; the domain-packages boundary allows entering this package only
// through index.mjs, and the kernel already imports that loader), and
// is re-exported below so journal consumers and tests have one import
// surface for everything retention-shaped.
//
// Closed design carried from earlier waves — retention here can only
// HARDEN keeping data, never loosen it:
// - The records journal is archived intact and is NEVER deleted by
//   retention configuration. Compaction moves terminal operations from
//   operations/ to archive/operations/ whole (evidence preserved), and
//   verify (signed hash chain) keeps passing over the retained history.
// - Retention bands that purge (task 427) govern DERIVED telemetry only
//   (the external plugin database), never records. Nothing here reads,
//   folds or deletes that database, and no TTL declared here purges
//   journal snapshots or worklogs (the loader rejects non-null TTLs for
//   them): evidence is retained forever by design.
// - Defaults preserve the historical behaviour byte for byte: without a
//   configured block (or with null TTLs), terminal operations are
//   compaction-eligible immediately, exactly as before this policy
//   existed. A non-null terminalOperationTtlDays only DELAYS eligibility
//   until the operation is that old — it never makes anything eligible
//   sooner and never deletes anything at any age.
// - There is deliberately no switch in this block that disables legal
//   holds: a hold recorded by the kernel (index.mjs in this package)
//   always blocks compaction/retirement/deindexing of its operation,
//   whatever this policy says, and only the digest-bound release path
//   lifts it.
import { err } from '../errors.mjs';

export {
  JOURNAL_RETENTION_DEFAULTS, JOURNAL_RETENTION_KEYS,
  validateJournalRetentionPolicy,
  // Derived-artifact GC policy (task 290): validated by the same loader
  // lane; consumed by the GC pass in index.mjs. Re-exported here so
  // journal consumers keep one import surface for retention-shaped
  // policy. It governs regenerable derived artifacts only — never
  // records, snapshots, worklogs or checkpoints (see policy.mjs).
  DERIVED_GC_DEFAULTS, DERIVED_GC_KEYS, validateDerivedGcPolicy,
} from '../policy.mjs';

const DAY_MS = 86400000;

function canonicalTimeMs(value, label) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))
      || new Date(Date.parse(value)).toISOString() !== value) {
    throw err('INVALID_JOURNAL_INPUT', `${label} must be a canonical ISO timestamp`);
  }
  return Date.parse(value);
}

/**
 * Whether an operation created at `createdAt` has aged past the declared
 * terminal-operation TTL at instant `now`. A null TTL (the default) is
 * always eligible — the historical immediate-archival behaviour. A
 * future-dated `createdAt` (clock skew) is never eligible under a finite
 * TTL: hardening only.
 */
export function journalOperationRetentionEligible(createdAt, ttlDays, now) {
  if (ttlDays !== null && ttlDays !== undefined
      && (!Number.isSafeInteger(ttlDays) || ttlDays < 0)) {
    throw err('INVALID_JOURNAL_INPUT',
      'terminalOperationTtlDays must be a non-negative integer or null');
  }
  const createdMs = canonicalTimeMs(createdAt, 'createdAt');
  const nowMs = canonicalTimeMs(now, 'now');
  if (ttlDays === null || ttlDays === undefined || ttlDays === 0) return true;
  return nowMs - createdMs >= ttlDays * DAY_MS;
}
