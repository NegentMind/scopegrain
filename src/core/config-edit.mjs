// SPDX-License-Identifier: Apache-2.0
// Governed edits of the project configuration (f3-project-settings).
//
// The editor the viewer exposes is NOT a free-form JSON editor: this module
// owns a CLOSED catalog of safe config fields, applies values through the
// same validators a full config load uses, and writes with the repository's
// mutation discipline:
//   - CAS on the sha256 of the CURRENT file bytes (a stale digest conflicts,
//     it never clobbers a concurrent edit),
//   - an exclusive verified lock around read/check/write,
//   - a backup copy of the previous bytes (never overwritten),
//   - an exclusive temp file + fsync + rename inside the config directory.
//
// Anything outside the catalog fails with a typed error and writes nothing:
// hosts/integrations, versioning, methodology, verification, discovery,
// project identity and the catalog preset selection are excluded and
// declared in CONFIG_EDIT_EXCLUDED.
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  ALL_PATH_KEYS,
  INTAKE_MODES,
  LOCALES,
  assertNoCollisions,
  validateConfigObject,
  validateIntake,
  validateLocale,
} from './config.mjs';
import {
  decodeUtf8Strict,
  lstatOrNull,
  mkdirpSync,
  readFileLimited,
  removeIfExists,
  renameSyncWithRetry,
  writeFileExclusive,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import { assertDestination, resolveInside } from './paths.mjs';
import { loadLimits } from './policy.mjs';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

// The closed catalog. `enum` fields offer a fixed option set; `path` fields
// are project-relative destinations validated by the existing path rules
// (canonical relative form, reserved prefixes, containment, non-overlap).
/** @type {ReadonlyArray<{ id: string, kind: string, options?: readonly string[], key?: string }>} */
const FIELD_SPECS = Object.freeze([
  Object.freeze({ id: 'locale', kind: 'enum', options: Object.freeze([...LOCALES]) }),
  Object.freeze({ id: 'intake.mode', kind: 'enum', options: Object.freeze([...INTAKE_MODES]) }),
  ...ALL_PATH_KEYS.map((key) => Object.freeze({
    id: `paths.${key}`, kind: 'path', key,
  })),
]);

export const CONFIG_EDIT_FIELDS = FIELD_SPECS;

// Declared exclusions: every config key the viewer editor refuses to touch,
// with the reason. The catalog check is by absence, so this list is
// documentation plus the API payload the viewer renders - it can never
// widen what is writable.
export const CONFIG_EDIT_EXCLUDED = Object.freeze([
  Object.freeze({ id: 'hosts',
    reason: 'host/integration activation is a separate governed operation' }),
  Object.freeze({ id: 'methodology',
    reason: 'the methodology mode drives gates and transitions' }),
  Object.freeze({ id: 'versioning',
    reason: 'changes what is committed per artifact category' }),
  Object.freeze({ id: 'verification',
    reason: 'the approved-command store decides which commands run' }),
  Object.freeze({ id: 'discovery',
    reason: 'derived from the source tree, not authored by hand' }),
  Object.freeze({ id: 'project.name',
    reason: 'project identity is fixed at init' }),
  Object.freeze({ id: 'project.root',
    reason: 'the config is relocatable; root is always "."' }),
  Object.freeze({ id: 'catalog.selection',
    reason: 'a preset/profile must be resolved against the mounted catalog '
      + 'before it is safe to persist' }),
  Object.freeze({ id: 'schemaVersion',
    reason: 'config format version' }),
  Object.freeze({ id: 'workspace',
    reason: 'not a config.json field; the workspace descriptor is managed '
      + 'by the workspace commands' }),
  Object.freeze({ id: 'journal/integrity',
    reason: 'not config.json fields; journal and integrity keys have their '
      + 'own governed commands' }),
]);

/** @type {Map<string, any>} */
const FIELD_BY_ID = new Map(FIELD_SPECS.map((spec) => [spec.id, spec]));

function specOf(field) {
  const spec = typeof field === 'string' ? FIELD_BY_ID.get(field) : undefined;
  if (!spec) {
    throw err('INVALID_FIELD',
      `unknown config field '${String(field)}'; editable: `
      + FIELD_SPECS.map((s) => s.id).join(', '));
  }
  return spec;
}

function configAbs(ctx) {
  return resolveInside(ctx.projectRoot, ctx.configPath, 'config');
}

function digestOf(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// Full validation identical to loadConfig: object schema, then the
// path/collision/containment checks that need the project root.
function validateWhole(ctx, raw) {
  const normalized = validateConfigObject(structuredClone(raw));
  assertNoCollisions(normalized.paths, ctx.configPath, normalized.hosts);
  for (const key of ALL_PATH_KEYS) {
    resolveInside(ctx.projectRoot, normalized.paths[key], `paths.${key}`);
  }
  return normalized;
}

// Fresh read of the config file: bytes, parsed object, digest and the
// fully validated view. A malformed or invalid file fails typed and is
// never touched.
function readConfigState(ctx) {
  const abs = configAbs(ctx);
  const st = lstatOrNull(abs);
  if (!st) throw err('CONFIG_NOT_FOUND', `config not found: ${ctx.configPath}`);
  if (st.isSymbolicLink()) {
    throw err('SYMLINK_REJECTED',
      `config file may not be a symlink: ${ctx.configPath}`);
  }
  if (!st.isFile()) {
    throw err('CONFIG_NOT_FILE',
      `config path is not a file: ${ctx.configPath}`);
  }
  const limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `config exceeds document limit: ${ctx.configPath}`);
  }
  const text = decodeUtf8Strict(
    limited.content, 'MALFORMED_JSON', `config: ${ctx.configPath}`);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw err('MALFORMED_JSON', `malformed JSON in config: ${ctx.configPath}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw err('INVALID_VALUE', `config must be a JSON object: ${ctx.configPath}`);
  }
  const normalized = validateWhole(ctx, raw);
  return { abs, bytes: limited.content, raw, normalized,
    digest: digestOf(limited.content) };
}

function effectiveValue(normalized, spec) {
  if (spec.id === 'locale') return normalized.locale;
  if (spec.id === 'intake.mode') return normalized.intake.mode;
  return normalized.paths[spec.key];
}

// Value normalization through the REAL config validators: locale enum,
// intake enum and the destination rules paths already obey. Anything else
// is a typed rejection.
function normalizeValue(spec, value) {
  if (typeof value !== 'string') {
    throw err('INVALID_VALUE', `${spec.id} value must be a string`);
  }
  if (spec.id === 'locale') return validateLocale(value);
  if (spec.id === 'intake.mode') return validateIntake({ mode: value }).mode;
  return assertDestination(value, spec.id);
}

function withField(raw, spec, value) {
  const next = structuredClone(raw);
  if (spec.id === 'locale') {
    next.locale = value;
  } else if (spec.id === 'intake.mode') {
    next.intake = { ...(next.intake ?? {}), mode: value };
  } else {
    next.paths = { ...(next.paths ?? {}), [spec.key]: value };
  }
  return next;
}

// Canonical serialization: the same shape init writes (2-space JSON plus a
// trailing newline), UTF-8.
function serialize(raw) {
  return Buffer.from(`${JSON.stringify(raw, null, 2)}\n`, 'utf8');
}

function sameDocument(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Backup of the previous bytes under <paths.state>/config-backups. Exclusive
// create: an existing backup is never overwritten. stateRel comes from the
// FRESH validated file (not the server's startup snapshot), so an edit that
// moves paths.state still backs up into the currently declared root.
function writeBackup(ctx, stateRel, bytes) {
  const stateAbs = resolveInside(
    ctx.projectRoot, stateRel, 'paths.state');
  const dirAbs = path.join(stateAbs, 'config-backups');
  mkdirpSync(dirAbs);
  const dirRel = path.relative(ctx.projectRoot, dirAbs)
    .split(path.sep).join('/');
  resolveInside(ctx.projectRoot, dirRel, 'config backups');
  const base = path.basename(ctx.configPath).replace(/\.json$/i, '');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${base}.${stamp}.${crypto.randomBytes(4).toString('hex')}.json`;
  const rel = `${dirRel}/${name}`;
  const abs = resolveInside(ctx.projectRoot, rel, 'config backup');
  writeFileExclusive(abs, bytes);
  return rel;
}

function writeAtomic(abs, content, expectedDigest) {
  const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  writeFileExclusive(tmp, content);
  try {
    // Re-check right before the replace: the destination must still be the
    // same regular file AND still hash to the digest the caller presented.
    // A config swapped for a symlink, removed or edited between the read and
    // the rename aborts the publication (the CAS window is closed to the
    // last possible moment).
    renameSyncWithRetry(tmp, abs, 20, () => {
      const now = lstatOrNull(abs);
      if (!now || now.isSymbolicLink() || !now.isFile()) {
        throw err('WRITE_CONFLICT',
          'config changed on disk since the read; reload and retry');
      }
      const live = readFileLimited(abs, loadLimits().maxDocumentBytes);
      if (live.exceeded
          || digestOf(live.content) !== expectedDigest.toLowerCase()) {
        throw err('WRITE_CONFLICT',
          'config changed on disk since the read; reload and retry');
      }
    });
  } catch (e) {
    removeIfExists(tmp);
    if (e && e.code === 'WRITE_CONFLICT') throw e;
    throw err('WRITE_FAILED',
      `config rename failed (${e && e.code ? e.code : e})`);
  }
}

// Read-only catalog for the viewer: the editable fields with their current
// effective values plus the declared exclusions and the current digest.
export function configEditCatalog(ctx) {
  const state = readConfigState(ctx);
  return {
    path: ctx.configPath,
    digest: state.digest,
    fields: CONFIG_EDIT_FIELDS.map((spec) => ({
      id: spec.id,
      kind: spec.kind,
      ...(spec.options ? { options: [...spec.options] } : {}),
      value: effectiveValue(state.normalized, spec),
    })),
    excluded: CONFIG_EDIT_EXCLUDED.map((entry) => ({ ...entry })),
  };
}

// Dry run: validates the value against the whole config contract and
// reports current -> proposed plus the digest the later apply must present.
// Writes nothing.
/**
 * @param {any} ctx
 * @param {{ field?: string, value?: string }} [options]
 */
export function prepareConfigEdit(ctx, { field, value } = {}) {
  const spec = specOf(field);
  const state = readConfigState(ctx);
  const normalized = normalizeValue(spec, value);
  const proposedRaw = withField(state.raw, spec, normalized);
  const proposedNormalized = validateWhole(ctx, proposedRaw);
  return {
    mode: 'dry-run',
    path: ctx.configPath,
    field: spec.id,
    current: effectiveValue(state.normalized, spec),
    proposed: effectiveValue(proposedNormalized, spec),
    value: normalized,
    changed: !sameDocument(proposedRaw, state.raw),
    digest: state.digest,
  };
}

// CAS-checked apply. expectedDigest is the digest returned by the preview
// (sha256 hex of the current file bytes); a mismatch is WRITE_CONFLICT and
// nothing is written.
/**
 * @param {any} ctx
 * @param {{ field?: string, value?: string, expectedDigest?: string }} [options]
 */
export function applyConfigEdit(ctx, { field, value, expectedDigest } = {}) {
  const spec = specOf(field);
  if (typeof expectedDigest !== 'string'
      || !SHA256_HEX_RE.test(expectedDigest.toLowerCase())) {
    throw err('INVALID_VALUE',
      'expectedDigest must be the sha256 hex digest from the preview');
  }
  const normalized = normalizeValue(spec, value);
  const abs = configAbs(ctx);
  const lock = acquireVerifiedLock(`${abs}.lock`, 'CONFIG_CONFLICT',
    'config is locked by another writer; retry after it finishes');
  try {
    const state = readConfigState(ctx);
    if (state.digest !== expectedDigest.toLowerCase()) {
      throw err('WRITE_CONFLICT',
        'config changed since the preview; reload and retry');
    }
    const proposedRaw = withField(state.raw, spec, normalized);
    const proposedNormalized = validateWhole(ctx, proposedRaw);
    const result = {
      mode: 'applied',
      path: ctx.configPath,
      field: spec.id,
      previous: effectiveValue(state.normalized, spec),
      current: effectiveValue(proposedNormalized, spec),
      value: normalized,
    };
    if (sameDocument(proposedRaw, state.raw)) {
      return { ...result, changed: false, digest: state.digest, backup: null };
    }
    const backup = writeBackup(ctx, state.normalized.paths.state, state.bytes);
    const content = serialize(proposedRaw);
    writeAtomic(abs, content, state.digest);
    return { ...result, changed: true, digest: digestOf(content), backup };
  } finally {
    releaseVerifiedLock(lock);
  }
}
