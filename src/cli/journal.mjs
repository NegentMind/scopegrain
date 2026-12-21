// SPDX-License-Identifier: Apache-2.0
import { resolveContext } from '../core/context.mjs';
import { err } from '../core/errors.mjs';
import { decimalInt, projectFlag, readInputFile, requireFlag } from './args.mjs';

export async function cmdJournal(sub, positional, flags, io) {
  if (sub === 'verify-anchor') {
    const { verifyJournalAnchorArtifact } =
      await import('../core/journal.mjs');
    const input = readInputFile(positional[0], 'journal anchor');
    const result = verifyJournalAnchorArtifact(input);
    if (flags['--project'] !== undefined || flags['--config'] !== undefined) {
      const { bindWorkspace: bindAnchorWorkspace, getWorkspace: getAnchorWorkspace } =
        await import('../core/workspaces.mjs');
      const { journalCheckpointPublicKey, verifyJournalIntegrity } =
        await import('../core/integrity/checkpoints.mjs');
      const anchorCtx = resolveContext({
        project: projectFlag(flags), config: flags['--config'],
      });
      const anchorWorkspace = getAnchorWorkspace(anchorCtx);
      const anchorBound = bindAnchorWorkspace(anchorCtx, {
        areaIds: anchorWorkspace.areas.map((area) => area.id) });
      const embeddedKeyId = input !== null && typeof input === 'object'
        && !Array.isArray(input) && input.publicKey !== null
        && typeof input.publicKey === 'object' && !Array.isArray(input.publicKey)
        && typeof input.publicKey.keyId === 'string'
        && /^[0-9a-f]{16}$/.test(input.publicKey.keyId) ? input.publicKey.keyId : null;
      const local = embeddedKeyId === null ? null
        : journalCheckpointPublicKey(anchorBound, embeddedKeyId);
      const embeddedPem = input !== null && typeof input === 'object'
        && !Array.isArray(input) && input.publicKey !== null
        && typeof input.publicKey === 'object' && !Array.isArray(input.publicKey)
        && typeof input.publicKey.pem === 'string' ? input.publicKey.pem : null;
      const matches = local !== null && embeddedPem !== null
        && local.pem === embeddedPem;
      const artifactOk = result.ok;
      result.checks.push({ name: 'local-public-key', ok: matches,
        detail: { keyId: local === null ? null : local.keyId } });
      // Task 442: cross-check the bound local journal against the anchor
      // (prefix comparison at the anchor's checkpointSeq). A rewrite
      // that keeps the same keypair passes local-public-key and every
      // local signature check; only the anchored digest/chainHead
      // exposes it. An invalid artifact never reaches the cross-check
      // and fails closed here too.
      let crossOk = false;
      let crossDetail = { reason: 'anchor artifact invalid; cross-check not run' };
      if (artifactOk) {
        const ref = {
          checkpointDigest: input.checkpointDigest,
          checkpointSeq: input.checkpoint.checkpointSeq,
          chainHead: input.checkpoint.chainHead,
          headSequence: input.checkpoint.headSequence,
          keyId: input.publicKey.keyId,
        };
        try {
          const localIntegrity = verifyJournalIntegrity(anchorBound, {
            externalAnchor: ref, skipChainScan: true,
          });
          const cross = localIntegrity.checks.find(
            (check) => check.name === 'external-anchor');
          crossOk = cross !== undefined && cross.ok === true;
          crossDetail = cross === undefined
            ? { checkpointSeq: ref.checkpointSeq, expected: ref, actual: null }
            : cross.detail;
        } catch {
          crossDetail = {
            checkpointSeq: ref.checkpointSeq,
            expected: ref,
            actual: null,
            reason: 'local journal could not be cross-checked',
          };
        }
      }
      result.checks.push({ name: 'external-anchor', ok: crossOk,
        detail: crossDetail });
      result.ok = result.checks.every((check) => check.ok);
    }
    if (flags['--fail-on-error'] === true && !result.ok) io.exitCode = 1;
    return result;
  }
  if (sub === 'verify-telemetry') {
    const { verifyPilotTelemetryArtifact } =
      await import('../core/journal.mjs');
    const input = readInputFile(positional[0], 'journal telemetry');
    const result = verifyPilotTelemetryArtifact(input);
    if (flags['--fail-on-error'] === true && !result.ok) io.exitCode = 1;
    return result;
  }
  const { bindWorkspace, getWorkspace } = await import('../core/workspaces.mjs');
  const { getJournalOperation, listJournalPending, prepareJournalRecovery, recoverJournalOperation, compactJournal, countJournalPending, previewJournalCompaction, getJournalLegalHold, listJournalLegalHolds, placeJournalLegalHold, releaseJournalLegalHold } = await import('../core/journal.mjs');
  const ctx = resolveContext({
    project: projectFlag(flags), config: flags['--config'],
  });
  let workspace;
  let bound;
  try {
    workspace = getWorkspace(ctx);
    bound = bindWorkspace(ctx, { areaIds: workspace.areas.map((area) => area.id) });
  } catch (e) {
    // Task 448 review fix: the standalone programmed form mirrors the
    // combined doctor --programmed handling — an enrollment/bind
    // failure is recorded in the programmed state (never a stale ok),
    // while usage errors keep the legacy INVALID_ARGS exit-2 surface.
    if (sub !== 'verify' || flags['--programmed'] !== true
        || e?.code === 'INVALID_ARGS') throw e;
    const { recordJournalProgrammed } =
      await import('./programmed.mjs');
    return recordJournalProgrammed(ctx, { error: e }, io);
  }
  if (sub === 'checkpoint') {
    const { createJournalCheckpoint } =
      await import('../core/integrity/checkpoints.mjs');
    if (!flags['--apply']) {
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'journal checkpoint',
          pendingOperations: countJournalPending(bound) },
      };
    }
    return createJournalCheckpoint(bound);
  }
  if (sub === 'rotate-key') {
    const { prepareJournalKeyRotation, rotateJournalSigningKey } =
      await import('../core/integrity/checkpoints.mjs');
    return flags['--apply']
      ? rotateJournalSigningKey(bound)
      : prepareJournalKeyRotation(bound);
  }
  if (sub === 'export-anchor') {
    const { prepareJournalAnchorExport, writeJournalAnchorExport } =
      await import('../core/journal.mjs');
    if (!flags['--apply']) {
      const prepared = prepareJournalAnchorExport(bound);
      return {
        mode: 'dry-run', applied: false,
        plan: {
          verb: 'journal export-anchor',
          path: prepared.path,
          bytes: prepared.bytes.length,
          createOnly: true,
        },
        artifact: prepared.artifact,
      };
    }
    const written = writeJournalAnchorExport(bound);
    return {
      mode: 'applied', applied: true,
      path: written.path,
      bytes: written.bytes,
      created: written.created,
      artifact: written.artifact,
    };
  }
  if (sub === 'export-telemetry') {
    const { resolvePersonalPreferences } =
      await import('../core/personal-policy.mjs');
    const telemetryChoice = resolvePersonalPreferences(ctx).telemetry;
    if (telemetryChoice === 'off') {
      throw err('PERSONAL_TELEMETRY_OFF',
        'journal export-telemetry is disabled by config.personal.telemetry=off');
    }
    if (telemetryChoice === 'signed-export') {
      throw err('PERSONAL_TELEMETRY_SIGNING_UNIMPLEMENTED',
        'config.personal.telemetry=signed-export requires release signing, '
        + 'which this runtime does not implement; use local-derived');
    }
    const { preparePilotTelemetryExport, writePilotTelemetryExport } =
      await import('../core/journal.mjs');
    if (!flags['--apply']) {
      const prepared = preparePilotTelemetryExport(ctx, bound);
      return {
        mode: 'dry-run', applied: false,
        plan: {
          verb: 'journal export-telemetry',
          path: prepared.path,
          bytes: prepared.bytes.length,
          createOnly: true,
          readOnly: true,
        },
        artifact: prepared.artifact,
      };
    }
    const written = writePilotTelemetryExport(ctx, bound);
    return {
      mode: 'applied', applied: true,
      path: written.path,
      bytes: written.bytes,
      created: written.created,
      artifact: written.artifact,
    };
  }
  if (sub === 'export-siem') {
    const { prepareJournalSiemExport, writeJournalSiemExport } =
      await import('../core/journal.mjs');
    const options = {};
    if (flags['--format'] !== undefined) options.format = flags['--format'];
    if (flags['--from-sequence'] !== undefined) {
      options.fromSequence = decimalInt(
        flags['--from-sequence'], '--from-sequence');
    }
    if (flags['--to-sequence'] !== undefined) {
      options.toSequence = decimalInt(
        flags['--to-sequence'], '--to-sequence');
    }
    if (!flags['--apply']) {
      const prepared = prepareJournalSiemExport(bound, options);
      return {
        mode: 'dry-run', applied: false,
        plan: {
          verb: 'journal export-siem',
          path: prepared.path,
          bytes: prepared.bytes.length,
          createOnly: true,
          format: prepared.artifact.format,
          fromSequence: prepared.artifact.range.fromSequence,
          toSequence: prepared.artifact.range.toSequence,
        },
        artifact: prepared.artifact,
        content: prepared.text,
      };
    }
    const written = writeJournalSiemExport(bound, options);
    return {
      mode: 'applied', applied: true,
      path: written.path,
      bytes: written.bytes,
      created: written.created,
      artifact: written.artifact,
      content: written.text,
    };
  }
  if (sub === 'verify') {
    const { verifyJournalIntegrity } =
      await import('../core/integrity/checkpoints.mjs');
    let result;
    try {
      result = verifyJournalIntegrity(bound, {
        expectDigest: flags['--expect-digest'],
        skipChainScan: flags['--skip-chain-scan'] === true,
      });
    } catch (e) {
      // Programmed mode still leaves a recorded error envelope; the
      // legacy surface keeps propagating the typed error unchanged.
      if (flags['--programmed'] !== true) throw e;
      const { recordJournalProgrammed } =
        await import('./programmed.mjs');
      return recordJournalProgrammed(ctx, { error: e }, io);
    }
    if (flags['--programmed'] === true) {
      const { recordJournalProgrammed } =
        await import('./programmed.mjs');
      return recordJournalProgrammed(ctx, result, io);
    }
    if (flags['--fail-on-error'] === true && !result.ok) io.exitCode = 1;
    return result;
  }
  if (sub === 'list') {
    const options = {};
    if (flags['--since-sequence'] !== undefined) {
      options.afterSequence = decimalInt(
        flags['--since-sequence'], '--since-sequence');
    }
    if (flags['--limit'] !== undefined) {
      options.limit = decimalInt(flags['--limit'], '--limit');
    }
    return listJournalPending(bound, options);
  }
  if (sub === 'show') return getJournalOperation(bound, positional[0]);
  if (sub === 'compact') {
    const retirePending = flags['--retire-pending'] === true;
    const reason = flags['--reason'];
    if (reason !== undefined && !retirePending) {
      throw err('INVALID_ARGS', '--reason requires --retire-pending');
    }
    if (retirePending && (typeof reason !== 'string' || reason.trim() === '')) {
      throw err('INVALID_ARGS', '--reason TEXT is required with --retire-pending');
    }
    if (!flags['--apply']) {
      const preview = previewJournalCompaction(bound, { retirePending });
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'journal compact',
          validation: preview.validation,
          pendingOperations: preview.pendingOperations,
          retirePending,
          eligiblePending: retirePending ? preview.eligiblePending : null,
          held: preview.held ?? 0,
          archivable: preview.archivable },
      };
    }
    return { mode: 'applied', applied: true,
      ...compactJournal(bound, { retirePending, reason: reason ?? null }) };
  }
  // Legal hold operator surface (task 680) over the task-444 core API:
  // validation stays in the core (typed JOURNAL_LEGAL_HOLD_* errors);
  // the dry-run previews below only read current state through
  // getJournalLegalHold and never write.
  if (sub === 'legal-hold list') return listJournalLegalHolds(bound);
  if (sub === 'legal-hold place' || sub === 'legal-hold release') {
    const operationId = positional[0];
    const owner = requireFlag(flags, '--owner');
    const reference = requireFlag(flags, '--reference');
    const reason = requireFlag(flags, '--reason');
    if (sub === 'legal-hold place') {
      if (!flags['--apply']) {
        if (getJournalLegalHold(bound, operationId)) {
          throw err('JOURNAL_LEGAL_HOLD_EXISTS',
            'operation already has a legal hold');
        }
        return {
          mode: 'dry-run', applied: false,
          plan: { verb: 'journal legal-hold place', operationId,
            owner, reference, reason },
        };
      }
      return { mode: 'applied', applied: true,
        ...placeJournalLegalHold(bound, operationId,
          { owner, reference, reason }) };
    }
    const expectedHoldDigest = requireFlag(flags, '--expected-hold-digest');
    if (!flags['--apply']) {
      const existing = getJournalLegalHold(bound, operationId);
      if (!existing) {
        throw err('JOURNAL_LEGAL_HOLD_NOT_FOUND',
          'operation has no legal hold to release');
      }
      if (existing.holdDigest !== expectedHoldDigest) {
        throw err('JOURNAL_LEGAL_HOLD_CONFLICT',
          'legal hold digest mismatch; hold remains in force');
      }
      return {
        mode: 'dry-run', applied: false,
        plan: { verb: 'journal legal-hold release', operationId,
          owner, reference, reason, expectedHoldDigest },
      };
    }
    return { mode: 'applied', applied: true,
      ...releaseJournalLegalHold(bound, operationId,
        { owner, reference, reason, expectedHoldDigest }) };
  }
  const input = readInputFile(requireFlag(flags, '--input'), 'journal recovery input');
  return flags['--apply']
    ? recoverJournalOperation(bound, positional[0], input)
    : prepareJournalRecovery(bound, positional[0], input);
}
