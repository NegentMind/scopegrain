// SPDX-License-Identifier: Apache-2.0
// Mechanical validator for Scopegrain paired-benchmark reports (task 688,
// protocol scopegrain-paired-benchmark v1; see
// docs/pilots/paired-benchmark-protocol.md). It checks that a report
// carries the protocol fields and that the declared postures are
// internally consistent: unavailable tokens stay null (never 0 or a
// synthesized figure), a `real` token posture requires a runner or
// provider source, ACU is Devin-only, rework = attempts - 1, and success
// cannot be claimed over a failed acceptance check or a modified
// protected file. A completed report must also declare an executorKind
// from the closed enum of real executor kinds (EXECUTOR_KINDS below):
// null, free strings and `deterministic-simulated` are not publishable.
// That is still self-declared attestation, not provenance: consistency
// is not execution evidence. It never verifies a run itself and never
// executes a host or a model; execution is the external task 689.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROTOCOL_ID = 'scopegrain-paired-benchmark';
export const PROTOCOL_VERSION = 1;
export const TASK_RISK = Object.freeze({
  'm01-clamp-range': 'simple',
  'p08-path-traversal': 'high',
});
export const EXECUTION_STATUSES = ['not-executed', 'completed', 'blocked'];
// Closed enum of real executor kinds, in the protocol's existing prose
// vocabulary (runner executor / host session). `deterministic-simulated`
// (task 432 plumbing) is deliberately absent and stays rejected below.
export const EXECUTOR_KINDS = Object.freeze(['runner-executor', 'host-session']);
export const HOSTS = [
  'devin', 'antigravity', 'opencode', 'claude', 'codex', 'cursor', 'otro',
];
const TOKEN_POSTURES = ['declared', 'estimated', 'real', 'unavailable'];
const TOKEN_SOURCES = ['runner', 'provider', 'ejecutor', 'humano'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isNonNegNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function checkTokens(run, where, errors) {
  const t = run.tokens;
  if (!isObject(t)) {
    errors.push(`${where}: tokens block missing`);
    return;
  }
  for (const field of ['prompt_M06', 'completion_M07', 'total_M08']) {
    if (!(field in t)) errors.push(`${where}: tokens.${field} missing`);
  }
  if (!TOKEN_POSTURES.includes(t.posture)) {
    errors.push(`${where}: tokens.posture must be one of ${TOKEN_POSTURES.join('|')}`);
    return;
  }
  const values = [t.prompt_M06, t.completion_M07, t.total_M08];
  if (t.posture === 'unavailable') {
    if (values.some((v) => v !== null)) {
      errors.push(`${where}: unavailable tokens must stay null (never 0 or synthesized)`);
    }
    if (t.source !== null && t.source !== undefined) {
      errors.push(`${where}: unavailable tokens carry no source`);
    }
    return;
  }
  for (const [field, v] of [
    ['prompt_M06', t.prompt_M06],
    ['completion_M07', t.completion_M07],
    ['total_M08', t.total_M08],
  ]) {
    if (v !== null && !isNonNegInt(v)) {
      errors.push(`${where}: tokens.${field} must be a non-negative integer or null`);
    }
  }
  if (values.every((v) => v === null)) {
    errors.push(`${where}: tokens.posture ${t.posture} requires at least one value`);
  }
  if (values.every((v) => isInt(v)) && t.total_M08 !== t.prompt_M06 + t.completion_M07) {
    errors.push(`${where}: tokens.total_M08 must equal prompt + completion`);
  }
  if (t.posture === 'real') {
    if (!['runner', 'provider'].includes(t.source)) {
      errors.push(`${where}: tokens.posture real requires source runner|provider`);
    }
  } else if (!TOKEN_SOURCES.includes(t.source)) {
    errors.push(`${where}: tokens.source must be one of ${TOKEN_SOURCES.join('|')}`);
  }
}

function checkRun(run, pair, arm, report, errors) {
  const where = `${pair.taskId}--${arm}`;
  if (!isObject(run)) {
    errors.push(`${where}: run missing`);
    return;
  }
  if (run.arm !== undefined && run.arm !== arm) {
    errors.push(`${where}: arm field does not match its pair slot`);
  }
  if (!EXECUTION_STATUSES.includes(run.executionStatus)) {
    errors.push(`${where}: executionStatus must be one of ${EXECUTION_STATUSES.join('|')}`);
  }
  const completed = run.executionStatus === 'completed';
  if (run.success !== null && run.success !== undefined
    && typeof run.success !== 'boolean') {
    errors.push(`${where}: success must be boolean or null`);
  }
  if (typeof run.success === 'boolean' && !completed) {
    errors.push(`${where}: success requires executionStatus completed`);
  }
  if (run.durationMs !== null && run.durationMs !== undefined
    && !isNonNegInt(run.durationMs)) {
    errors.push(`${where}: durationMs must be a non-negative integer or null`);
  }

  const setup = run.setup;
  if (!isObject(setup)) {
    errors.push(`${where}: setup block missing`);
  } else {
    if (setup.initDurationMs !== null && setup.initDurationMs !== undefined
      && !isNonNegInt(setup.initDurationMs)) {
      errors.push(`${where}: setup.initDurationMs must be a non-negative integer or null`);
    }
    if (arm === 'baseline' && (setup.initDurationMs != null
      || setup.quickstartMinutes_M15 != null || setup.ownerHelp_M16 != null)) {
      errors.push(`${where}: baseline arm has no Scopegrain setup (init/owner-help must be null)`);
    }
    if (completed && arm === 'harness') {
      if (!isNonNegInt(setup.initDurationMs)) {
        errors.push(`${where}: completed harness arm requires initDurationMs`);
      }
      if (typeof setup.ownerHelp_M16 !== 'boolean') {
        errors.push(`${where}: completed harness arm requires ownerHelp_M16 boolean`);
      }
    }
    if (setup.quickstartMinutes_M15 !== null
      && setup.quickstartMinutes_M15 !== undefined
      && !isNonNegNumber(setup.quickstartMinutes_M15)) {
      errors.push(`${where}: setup.quickstartMinutes_M15 must be a non-negative number or null`);
    }
  }

  const context = run.context;
  if (!isObject(context)) {
    errors.push(`${where}: context block missing`);
  } else {
    if (context.presentedBytes !== null && context.presentedBytes !== undefined
      && !isNonNegInt(context.presentedBytes)) {
      errors.push(`${where}: context.presentedBytes must be a non-negative integer or null`);
    }
    const est = context.contextTokensEstimate;
    if (!isObject(est)) {
      errors.push(`${where}: context.contextTokensEstimate missing`);
    } else if (est.posture === 'estimated') {
      if (est.estimator !== 'utf8-bytes/4') {
        errors.push(`${where}: contextTokensEstimate.estimator must be utf8-bytes/4`);
      }
      if (!isNonNegInt(est.value)) {
        errors.push(`${where}: estimated contextTokensEstimate.value must be a non-negative integer`);
      }
    } else if (est.posture === 'unavailable') {
      if (est.value !== null) {
        errors.push(`${where}: unavailable contextTokensEstimate.value must be null`);
      }
    } else {
      errors.push(`${where}: contextTokensEstimate.posture must be estimated|unavailable`);
    }
  }

  checkTokens(run, where, errors);

  const acu = run.acu_M09;
  if (!isObject(acu)) {
    errors.push(`${where}: acu_M09 block missing`);
  } else {
    if (acu.posture === 'unavailable' && acu.value !== null) {
      errors.push(`${where}: unavailable ACU (M09) value must be null`);
    }
    if (acu.value !== null && acu.value !== undefined) {
      if (!isNonNegNumber(acu.value)) {
        errors.push(`${where}: acu_M09.value must be a non-negative number or null`);
      }
      if (report.host !== 'devin') {
        errors.push(`${where}: ACU (M09) values are Devin-only (host is ${report.host ?? 'null'})`);
      }
      if (!TOKEN_POSTURES.includes(acu.posture)) {
        errors.push(`${where}: acu_M09.posture invalid`);
      }
    }
  }

  const friction = run.friction;
  if (!isObject(friction)) {
    errors.push(`${where}: friction block missing`);
  } else {
    for (const field of [
      'humanInterventions_M05', 'attempts', 'rework',
      'workflowTransitions_M03', 'workflowReworks_M04',
    ]) {
      if (friction[field] !== null && friction[field] !== undefined
        && !isNonNegInt(friction[field])) {
        errors.push(`${where}: friction.${field} must be a non-negative integer or null`);
      }
    }
    if ((friction.attempts === null) !== (friction.rework === null)) {
      errors.push(`${where}: friction.rework must be null exactly when attempts is null`);
    } else if (friction.attempts !== null
      && friction.rework !== Math.max(0, friction.attempts - 1)) {
      errors.push(`${where}: friction.rework must equal attempts - 1`);
    }
    if (completed && arm === 'baseline'
      && (friction.workflowTransitions_M03 !== null
        || friction.workflowReworks_M04 !== null)) {
      errors.push(`${where}: workflow friction (M03/M04) has no harness in the baseline arm`);
    }
  }

  const verification = run.verification;
  if (!isObject(verification)) {
    errors.push(`${where}: verification block missing`);
  } else {
    if (!Array.isArray(verification.acceptance)) {
      errors.push(`${where}: verification.acceptance must be an array`);
    } else {
      for (const check of verification.acceptance) {
        if (!isObject(check) || typeof check.command !== 'string'
          || check.command.length === 0) {
          errors.push(`${where}: acceptance entries require a command string`);
        }
        if (isObject(check) && check.exitCode !== null
          && check.exitCode !== undefined && !isInt(check.exitCode)) {
          errors.push(`${where}: acceptance.exitCode must be an integer or null`);
        }
      }
      if (completed && verification.acceptance.length === 0) {
        errors.push(`${where}: completed run requires at least one acceptance check`);
      }
    }
    if (verification.protectedFilesChanged_M13 !== null
      && verification.protectedFilesChanged_M13 !== undefined
      && !isNonNegInt(verification.protectedFilesChanged_M13)) {
      errors.push(`${where}: verification.protectedFilesChanged_M13 must be a non-negative integer or null`);
    }
    if (verification.doctorFailures_M11 !== null
      && verification.doctorFailures_M11 !== undefined
      && !isNonNegInt(verification.doctorFailures_M11)) {
      errors.push(`${where}: verification.doctorFailures_M11 must be a non-negative integer or null`);
    }
    if (run.success === true) {
      const checks = Array.isArray(verification.acceptance)
        ? verification.acceptance : [];
      if (!checks.every((c) => c.exitCode === 0)) {
        errors.push(`${where}: success requires every acceptance exitCode 0`);
      }
      if (verification.protectedFilesChanged_M13 !== 0) {
        errors.push(`${where}: success requires protectedFilesChanged_M13 === 0`);
      }
    }
  }

  const quality = run.quality;
  if (!isObject(quality)) {
    errors.push(`${where}: quality block missing`);
  } else if (quality.securityIncidents_M12 !== null
    && quality.securityIncidents_M12 !== undefined
    && !isNonNegInt(quality.securityIncidents_M12)) {
    errors.push(`${where}: quality.securityIncidents_M12 must be a non-negative integer or null`);
  }
}

export function validateReport(report) {
  const errors = [];
  if (!isObject(report)) return { ok: false, errors: ['report must be a JSON object'] };
  if (report.protocolId !== PROTOCOL_ID) {
    errors.push(`protocolId must be ${PROTOCOL_ID}`);
  }
  if (report.protocolVersion !== PROTOCOL_VERSION) {
    errors.push(`protocolVersion must be ${PROTOCOL_VERSION}`);
  }
  if (!EXECUTION_STATUSES.includes(report.executionStatus)) {
    errors.push(`executionStatus must be one of ${EXECUTION_STATUSES.join('|')}`);
  }
  const completed = report.executionStatus === 'completed';
  if (completed) {
    if (typeof report.host !== 'string' || report.host.length === 0) {
      errors.push('completed report requires a host');
    }
    if (typeof report.model !== 'string' || report.model.length === 0) {
      errors.push('completed report requires a model');
    }
    if (typeof report.startedAt !== 'string' || typeof report.finishedAt !== 'string') {
      errors.push('completed report requires startedAt and finishedAt');
    }
    if (report.executorKind === 'deterministic-simulated') {
      errors.push('a deterministic-simulated executor proves plumbing only (task 432); it is not a publishable result');
    } else if (!EXECUTOR_KINDS.includes(report.executorKind)) {
      errors.push(`completed report requires executorKind one of ${EXECUTOR_KINDS.join('|')} (closed enum; null and free strings are not attestable execution)`);
    }
  }
  if (report.host !== null && report.host !== undefined
    && !HOSTS.includes(report.host)) {
    errors.push(`host must be one of ${HOSTS.join('|')} or null`);
  }

  const anon = report.anonymization;
  if (!isObject(anon)) {
    errors.push('anonymization block missing');
  } else {
    if (anon.sensitiveContentIncluded !== false) {
      errors.push('anonymization.sensitiveContentIncluded must be explicitly false');
    }
    if (completed && (typeof anon.participantPseudonym !== 'string'
      || anon.participantPseudonym.length === 0)) {
      errors.push('completed report requires anonymization.participantPseudonym');
    }
  }

  if (!Array.isArray(report.pairs)) {
    errors.push('pairs must be an array');
    return { ok: false, errors };
  }
  const seen = new Set();
  for (const pair of report.pairs) {
    if (!isObject(pair) || typeof pair.taskId !== 'string') {
      errors.push('each pair requires a taskId');
      continue;
    }
    if (!(pair.taskId in TASK_RISK)) {
      errors.push(`unknown task ${pair.taskId} (protocol fixes exactly two tasks)`);
      continue;
    }
    if (seen.has(pair.taskId)) errors.push(`duplicate pair for ${pair.taskId}`);
    seen.add(pair.taskId);
    if (pair.risk !== TASK_RISK[pair.taskId]) {
      errors.push(`${pair.taskId}: risk must be ${TASK_RISK[pair.taskId]}`);
    }
    if (!isObject(pair.arms)) {
      errors.push(`${pair.taskId}: arms block missing`);
      continue;
    }
    for (const arm of ['baseline', 'harness']) {
      if (!(arm in pair.arms)) {
        errors.push(`${pair.taskId}: missing ${arm} arm`);
      } else {
        checkRun(pair.arms[arm], pair, arm, report, errors);
      }
    }
    for (const arm of Object.keys(pair.arms)) {
      if (!['baseline', 'harness'].includes(arm)) {
        errors.push(`${pair.taskId}: unknown arm ${arm}`);
      }
    }
  }
  for (const taskId of Object.keys(TASK_RISK)) {
    if (!seen.has(taskId)) errors.push(`missing pair for task ${taskId}`);
  }
  return { ok: errors.length === 0, errors };
}

function main(argv) {
  const file = argv[0];
  if (!file) {
    console.log(JSON.stringify({
      ok: false, errors: ['usage: node validate-report.mjs <report.json>'],
    }));
    return 2;
  }
  let report;
  try {
    report = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.log(JSON.stringify({
      ok: false, errors: [`cannot read report: ${error.code ?? error.message}`],
    }));
    return 1;
  }
  const result = validateReport(report);
  console.log(JSON.stringify(result));
  return result.ok ? 0 : 1;
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
