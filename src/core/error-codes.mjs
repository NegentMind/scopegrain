// SPDX-License-Identifier: Apache-2.0
// Single source of truth for the error-code taxonomy shared by the error
// serializers, the MCP operation descriptors and the generated error-code
// documentation. Only codes actually emitted by src/ belong in
// OPERATION_ERROR_CODES; the parity test scans src/ and fails if a declared
// descriptor code is not live.

// Retryable codes come from concurrency or transient fs behavior; callers
// may re-attempt after refreshing state. Semantic rejections are final.
export const RETRYABLE_CODES = Object.freeze([
  'CAS_MISMATCH', 'REVISION_MISMATCH', 'STATE_CONFLICT', 'WRITE_FAILED',
  'JOURNAL_BUSY', 'LOCKED', 'ETIMEDOUT', 'EBUSY', 'EAGAIN',
]);

// Operation descriptors (src/core/operations.mjs) advertise the error codes
// a transport caller may observe for an operation. Base codes apply to every
// tool; local-write codes extend them for mutating tools. The list is
// deliberately restricted to codes emitted via err()/helpers in src/.
export const OPERATION_BASE_ERROR_CODES = Object.freeze([
  'INVALID_ARGS',
  'INVALID_VALUE',
  'INVALID_STATE',
  'MALFORMED',
  'MALFORMED_JSON',
  'NOT_FOUND',
  'TASK_NOT_FOUND',
  'TASK_MALFORMED',
  'CATALOG_UNKNOWN_KIND',
  'METHODOLOGY_REQUIRED',
  'METHODOLOGY_BLOCKED',
  'UNKNOWN_KEY',
]);

export const OPERATION_WRITE_ERROR_CODES = Object.freeze([
  'REVISION_MISMATCH',
  'WRITE_FAILED',
  'TASK_CONFLICT',
  'INVALID_TRANSITION',
  'INVALID_EVIDENCE',
  'OWNED_TASK_REPAIR_UNSUPPORTED',
  'VERIFY_COMMAND_NOT_FOUND',
  'VERIFY_COMMAND_NOT_APPROVED',
]);
