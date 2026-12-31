// SPDX-License-Identifier: Apache-2.0
// Lazy access to the published JSON Schemas under schemas/. Nothing here runs
// on CLI/MCP/API startup: import this module only at a boundary that has
// chosen to schema-validate an untrusted or persisted payload. The bounded
// evaluator itself lives in schema-subset.mjs and stays dependency-free.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorsFor } from './schema-subset.mjs';

const SCHEMA_DIR = fileURLToPath(new URL('../../schemas/', import.meta.url));
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const cache = new Map();

export function schemaFile(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new Error(`invalid schema name '${String(name)}'`);
  }
  return path.join(SCHEMA_DIR, `${name}.schema.json`);
}

export function loadSchema(name) {
  if (cache.has(name)) return cache.get(name);
  const file = schemaFile(name);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  cache.set(name, doc);
  return doc;
}

export function schemaErrorsFor(name, value) {
  const doc = loadSchema(name);
  return errorsFor(doc, value, doc.$defs ?? {});
}

export function validateSchemaValue(name, value) {
  const errors = schemaErrorsFor(name, value);
  return { ok: errors.length === 0, errors };
}
