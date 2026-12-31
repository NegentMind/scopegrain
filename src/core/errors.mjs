// SPDX-License-Identifier: Apache-2.0
// Scopegrain error primitive: {code, message} carried on Error instances.
import { RETRYABLE_CODES } from './error-codes.mjs';

export class TaskError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TaskError';
    this.code = code;
    /** @type {{ status?: string, operationId?: string } | undefined} */
    this.journal = undefined;
  }
}

export function err(code, message) {
  return new TaskError(code, message);
}

// Structured CAS refusal: machine consumers read expectedRevision /
// actualRevision from the error payload instead of parsing the message.
export function revisionMismatch(expectedRevision, actualRevision, message) {
  const error = err('REVISION_MISMATCH', message
    ?? `expected revision ${expectedRevision} but stored ${actualRevision}`);
  if (expectedRevision !== undefined) {
    /** @type {any} */ (error).expectedRevision = expectedRevision;
  }
  if (actualRevision !== undefined) {
    /** @type {any} */ (error).actualRevision = actualRevision;
  }
  return error;
}

export function isTaskError(e) {
  return e instanceof TaskError;
}

const RETRYABLE_SET = new Set(RETRYABLE_CODES);

export function isRetryable(code) {
  return RETRYABLE_SET.has(code);
}

// Structured fields a typed error may attach for machine consumers
// (REVISION_MISMATCH carries expected/actual revision, MALFORMED_JSON carries
// line/column/position, gate errors carry their plan blocking, ...). Only
// these fields cross the error envelope; everything else stays internal.
export const ERROR_STRUCTURED_FIELDS = Object.freeze([
  'expectedRevision', 'actualRevision', 'line', 'column', 'position',
  'issues', 'result', 'planKey', 'memberKey', 'decisionRef', 'blocking',
  'details',
]);

// INTERNAL keeps a stable message: a raw exception message can carry absolute
// paths or implementation detail. SCOPEGRAIN_DEBUG=1 opts into the raw text in
// a separate `detail` field for local diagnosis; the envelope never changes.
const INTERNAL_MESSAGE = 'internal error';

/**
 * @param {any} e
 * @returns {{ code: string, message: string, retryable: boolean, [key: string]: any }}
 */
export function toErrorPayload(e) {
  if (isTaskError(e)) {
    const payload = {
      code: e.code, message: e.message, retryable: isRetryable(e.code),
    };
    for (const field of ERROR_STRUCTURED_FIELDS) {
      if (e[field] !== undefined) payload[field] = e[field];
    }
    return payload;
  }
  const payload = {
    code: 'INTERNAL', message: INTERNAL_MESSAGE, retryable: false,
  };
  if (process.env.SCOPEGRAIN_DEBUG === '1' && e && e.message) {
    payload.detail = String(e.message);
  }
  return payload;
}
