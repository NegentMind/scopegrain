// SPDX-License-Identifier: Apache-2.0
// Check expiring declared exceptions (policy/exceptions.json).
//
// An exception is only valid when it is bounded and owned: id, kind,
// scope, approvedBy, until (YYYY-MM-DD), reason and removalCondition are
// all required. A missing field, an invalid date, a duplicate id or an
// expired `until` fails the gate. Inventory observations (known
// eslint-disable comments and platform/conditional test skips) are kept
// separately and never count as approved exceptions; they are reported
// without inventing an approver or date.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCEPTION_KINDS = Object.freeze([
  'coverage-threshold',
  'audit-advisory',
  'import-allowlist',
  'eslint-disable',
  'test-skip',
]);

export const REQUIRED_FIELDS = Object.freeze([
  'id', 'kind', 'scope', 'approvedBy', 'until', 'reason', 'removalCondition',
]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

export function evaluateExceptions(doc, {
  now = new Date().toISOString().slice(0, 10),
} = {}) {
  const errors = [];
  const expired = [];
  const invalid = [];
  const active = [];
  // Accept a bare array as a shorthand for {schemaVersion:1, exceptions: []}
  // so a caller can validate a minimal list without wrapping it.
  if (Array.isArray(doc)) doc = { schemaVersion: 1, exceptions: doc };
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return {
      ok: false, active, expired, invalid,
      errors: ['policy/exceptions.json must be a JSON object'],
      inventory: [],
      today: now,
    };
  }
  if (doc.schemaVersion !== 1) {
    errors.push('schemaVersion must be 1');
  }
  if (!Array.isArray(doc.exceptions)) {
    errors.push('exceptions must be an array');
  }
  if (doc.inventory !== undefined && !Array.isArray(doc.inventory)
      && (typeof doc.inventory !== 'object' || doc.inventory === null)) {
    errors.push('inventory must be an array or object');
  }
  const seen = new Set();
  const entries = Array.isArray(doc.exceptions) ? doc.exceptions : [];
  entries.forEach((entry, index) => {
    const label = entry && typeof entry.id === 'string' && entry.id
      ? entry.id : `exceptions[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      invalid.push({ id: label, problems: ['entry must be an object'] });
      return;
    }
    const problems = [];
    for (const field of REQUIRED_FIELDS) {
      if (!nonEmptyString(entry[field])) {
        problems.push(`missing ${field}`);
      }
    }
    if (nonEmptyString(entry.id)) {
      if (seen.has(entry.id)) problems.push('duplicate id');
      seen.add(entry.id);
    }
    if (nonEmptyString(entry.kind) && !EXCEPTION_KINDS.includes(entry.kind)) {
      problems.push(`unknown kind '${entry.kind}'`);
    }
    if (nonEmptyString(entry.until) && !isIsoDate(entry.until)) {
      problems.push('until must be a real YYYY-MM-DD date');
    }
    if (problems.length > 0) {
      invalid.push({ id: label, problems });
      return;
    }
    if (entry.until < now) {
      expired.push({
        id: entry.id, kind: entry.kind, scope: entry.scope,
        approvedBy: entry.approvedBy, until: entry.until,
        reason: entry.reason, removalCondition: entry.removalCondition,
        daysExpired: null,
      });
      return;
    }
    active.push({
      id: entry.id, kind: entry.kind, scope: entry.scope,
      approvedBy: entry.approvedBy, until: entry.until,
      reason: entry.reason, removalCondition: entry.removalCondition,
    });
  });
  if (invalid.length > 0) {
    for (const item of invalid) {
      errors.push(`${item.id}: ${item.problems.join('; ')}`);
    }
  }
  if (expired.length > 0) {
    for (const item of expired) {
      errors.push(`${item.id}: expired on ${item.until}`);
    }
  }
  const inventory = collectInventory(doc);
  return {
    ok: errors.length === 0,
    active, expired, invalid, errors, inventory, today: now,
  };
}

export function collectInventory(doc) {
  const raw = doc.inventory;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.items)) return raw.items;
    if (Array.isArray(raw.entries)) return raw.entries;
  }
  return [];
}

export function formatReport(result) {
  const lines = [];
  lines.push(`exceptions check (${result.today}): ${result.active.length} active, `
    + `${result.expired.length} expired, ${result.invalid.length} invalid, `
    + `${result.inventory.length} inventory observation(s)`);
  for (const item of result.active) {
    lines.push(`  active ${item.id} [${item.kind}] until ${item.until} `
      + `approvedBy ${item.approvedBy}: ${item.scope}`);
  }
  for (const item of result.inventory) {
    if (item === null || typeof item !== 'object') continue;
    const owner = nonEmptyString(item.approvedBy) ? item.approvedBy : 'unassigned';
    const until = nonEmptyString(item.until) ? item.until : 'unassigned';
    lines.push(`  inventory ${item.id ?? '(no id)'} [${item.kind ?? 'unknown'}] `
      + `approvedBy ${owner} until ${until}: ${item.scope ?? '(no scope)'}`);
  }
  for (const error of result.errors) lines.push(`  error: ${error}`);
  return lines.join('\n');
}

export function loadExceptionsFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text);
}

function parseArgs(argv) {
  const args = {
    file: path.resolve(process.cwd(), 'policy/exceptions.json'),
    now: new Date().toISOString().slice(0, 10),
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--file') { args.file = argv[++i] ?? args.file; continue; }
    if (argv[i] === '--now') { args.now = argv[++i] ?? args.now; continue; }
    if (argv[i] === '--json') { args.json = true; continue; }
    throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  let doc;
  try {
    doc = loadExceptionsFile(args.file);
  } catch (e) {
    console.error(`cannot read ${args.file}: ${e.message}`);
    process.exit(1);
  }
  const result = evaluateExceptions(doc, { now: args.now });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatReport(result));
  }
  if (!result.ok) process.exit(1);
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
