// SPDX-License-Identifier: Apache-2.0
import path from 'node:path';
import fs from 'node:fs';
import { err } from '../core/errors.mjs';
import { detectProjectRoot } from '../core/paths.mjs';
import { readFileLimited } from '../core/fsx.mjs';
import { loadLimits } from '../core/policy.mjs';

export function requireFlag(flags, name) {
  if (!flags[name]) throw err('INVALID_ARGS', `${name} is required`);
  return flags[name];
}

// --project default: explicit flag always wins; otherwise the nearest
// ancestor directory (cwd included, up to 10 ascents) holding
// .scopegrain/config.json is bound. With no marker, the error is the
// same INVALID_ARGS an explicit-but-missing flag produced before.
// init is the one verb that keeps requiring the flag explicitly: it
// names the directory to initialize, not a project to bind.
export function projectFlag(flags) {
  return flags['--project'] ?? detectProjectRoot(process.cwd())
    ?? requireFlag(flags, '--project');
}

// CLI JSON inputs are bounded by the authored document limit.
export function readInputFile(file, label) {
  const abs = path.resolve(file);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      throw err('INPUT_NOT_FOUND', `${label} not found: ${abs}`);
    }
    throw e;
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    throw err('READ_FAILED', `${label} is not a regular file: ${abs}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('INPUT_TOO_LARGE',
      `${label} exceeds ${loadLimits().maxDocumentBytes} bytes`);
  }
  try {
    const text = limited.content.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(limited.content)) {
      throw err('MALFORMED_JSON', `malformed JSON in ${label}: ${abs}`);
    }
    return JSON.parse(text);
  } catch {
    throw err('MALFORMED_JSON', `malformed JSON in ${label}: ${abs}`);
  }
}

export function validateEvidenceArg(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('INVALID_EVIDENCE', 'evidence file must contain a JSON object');
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'verification' && key !== 'review') {
      throw err('INVALID_EVIDENCE',
        `evidence file may only contain verification/review, got '${key}'`);
    }
  }
  return raw;
}

// Strict non-negative decimal parsing for CLI integer flags.
export function decimalInt(value, label) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    throw err('INVALID_ARGS', `${label} must be a non-negative decimal integer`);
  }
  return Number(value);
}
