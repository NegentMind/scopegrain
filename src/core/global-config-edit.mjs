// SPDX-License-Identifier: Apache-2.0
// Governed edits of the GLOBAL user configuration (f3-global-settings).
//
// The viewer section shows the user-level onboarding defaults
// (~/.config/scopegrain/config.json or SCOPEGRAIN_USER_CONFIG) and edits
// only a CLOSED catalog of safe fields through the existing user-config
// validators. Workspace configuration is a separate file and is NEVER read
// or written here: the user config is a fallback for future onboarding,
// existing workspaces keep their own config.
//
// Mutation discipline mirrors the project config editor:
//   - CAS on the sha256 of the current global file bytes (sha256 of empty
//     bytes when the file does not exist yet),
//   - an exclusive verified lock around read/check/write,
//   - a backup of the previous user-config bytes under the project's state
//     backups directory,
//   - an exclusive temp file + rename inside the user config directory.
//
// Anything outside the catalog fails typed and writes nothing. Versioning,
// the analytics project registry, the schema version and every key that is
// not allowed in the global user config are excluded and declared.
import crypto from 'node:crypto';
import path from 'node:path';
import { err } from './errors.mjs';
import {
  KNOWN_HOSTS, LOCALES,
} from './config.mjs';
import { loadLimits, loadMethodologyPolicy } from './policy.mjs';
import {
  decodeUtf8Strict, lstatOrNull, mkdirpSync, readFileLimited,
  removeIfExists, renameSyncWithRetry, writeFileExclusive,
} from './fsx.mjs';
import { acquireVerifiedLock, releaseVerifiedLock } from './locks.mjs';
import {
  resolveUserConfigPath, validateUserConfig,
} from './user-config.mjs';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SHA256_EMPTY = crypto.createHash('sha256')
  .update(Buffer.alloc(0)).digest('hex');

const digestOf = (bytes) => crypto.createHash('sha256')
  .update(bytes).digest('hex');

function methodologyModes() {
  return [...loadMethodologyPolicy().modes];
}

/** @type {ReadonlyArray<{ id: string, kind: string, options?: readonly string[], key?: string, get: (config: any) => any }>} */
const FIELD_SPECS = Object.freeze([
  Object.freeze({
    id: 'locale', kind: 'enum',
    options: Object.freeze([...LOCALES]),
    get: (config) => (typeof config?.locale === 'string'
      ? config.locale : null),
  }),
  Object.freeze({
    id: 'hosts', kind: 'list',
    options: Object.freeze([...KNOWN_HOSTS]),
    get: (config) => (Array.isArray(config?.hosts)
      ? [...config.hosts] : []),
  }),
  Object.freeze({
    id: 'methodology', kind: 'enum',
    options: Object.freeze(methodologyModes()),
    get: (config) => (typeof config?.methodology === 'string'
      ? config.methodology : null),
  }),
  Object.freeze({
    id: 'preferences.style', kind: 'text',
    get: (config) => (typeof config?.preferences?.style === 'string'
      ? config.preferences.style : null),
  }),
  Object.freeze({
    id: 'preferences.model', kind: 'text',
    get: (config) => (typeof config?.preferences?.model === 'string'
      ? config.preferences.model : null),
  }),
]);

export const GLOBAL_CONFIG_EDIT_FIELDS = FIELD_SPECS;

// Declared exclusions: every global-config key the viewer refuses to edit,
// with the reason. The catalog check is by absence, so this list can never
// widen what is writable - it documents and feeds the viewer.
export const GLOBAL_CONFIG_EDIT_EXCLUDED = Object.freeze([
  Object.freeze({ id: 'schemaVersion',
    reason: 'global config format version (fixed at 1)' }),
  Object.freeze({ id: 'versioning',
    reason: 'per-category commit defaults affect future projects; edit via '
      + '`scopegrain config set`, not from the viewer' }),
  Object.freeze({ id: 'analytics.projects',
    reason: 'cross-project registry of absolute roots; not a scalar default '
      + 'and not edited from the viewer' }),
  Object.freeze({ id: 'workspace/paths',
    reason: 'project paths live in the workspace config; global config only '
      + 'holds onboarding defaults and never overrides a workspace' }),
  Object.freeze({ id: 'verification/approvals/journal/catalog/personal',
    reason: 'not allowed in the global user config by contract; those '
      + 'surfaces have their own governed channels' }),
]);

/** @type {Map<string, any>} */
const FIELD_BY_ID = new Map(FIELD_SPECS.map((spec) => [spec.id, spec]));

function specOf(field) {
  const spec = typeof field === 'string' ? FIELD_BY_ID.get(field) : undefined;
  if (!spec) {
    throw err('INVALID_FIELD',
      `unknown global config field '${String(field)}'; editable: `
      + FIELD_SPECS.map((s) => s.id).join(', '));
  }
  return spec;
}

function effectiveValue(normalized, spec) {
  if (!normalized) return spec.id === 'hosts' ? [] : null;
  return spec.get(normalized);
}

function userConfigState(env) {
  const { path: cfgPath, source } = resolveUserConfigPath(env);
  if (!cfgPath) {
    return { available: false, path: null, source, exists: false,
      bytes: Buffer.alloc(0), normalized: null, digest: null };
  }
  const st = lstatOrNull(cfgPath);
  if (!st) {
    return { available: true, path: cfgPath, source, exists: false,
      bytes: Buffer.alloc(0), normalized: null, digest: SHA256_EMPTY };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw err('USER_CONFIG_MALFORMED',
      `global user config path is not a regular file: ${cfgPath}`);
  }
  const limits = loadLimits();
  const limited = readFileLimited(cfgPath, limits.maxDocumentBytes);
  if (limited.exceeded) {
    throw err('DOCUMENT_TOO_LARGE',
      `global user config exceeds ${limits.maxDocumentBytes} bytes: ${cfgPath}`);
  }
  const text = decodeUtf8Strict(limited.content,
    'USER_CONFIG_MALFORMED', cfgPath);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw err('USER_CONFIG_MALFORMED',
      `global user config is not valid JSON: ${cfgPath}`);
  }
  const normalized = validateUserConfig(raw);
  return { available: true, path: cfgPath, source, exists: true,
    bytes: limited.content, normalized, digest: digestOf(limited.content) };
}

function assertValueShape(spec, value) {
  if (spec.id === 'hosts') {
    if (!Array.isArray(value)
        || !value.every((v) => typeof v === 'string')) {
      throw err('INVALID_VALUE',
        'hosts value must be an array of host ids');
    }
    return [...value];
  }
  if (typeof value !== 'string') {
    throw err('INVALID_VALUE', `${spec.id} value must be a string`);
  }
  return value;
}

function withField(normalized, spec, value) {
  const base = normalized
    ? structuredClone(normalized)
    : { schemaVersion: 1 };
  if (spec.id === 'locale') base.locale = value;
  else if (spec.id === 'hosts') base.hosts = [...value];
  else if (spec.id === 'methodology') base.methodology = value;
  else if (spec.id.startsWith('preferences.')) {
    const key = spec.id.slice('preferences.'.length);
    base.preferences = { ...(base.preferences ?? {}), [key]: value };
  } else {
    throw err('INVALID_FIELD', `unhandled global config field ${spec.id}`);
  }
  try {
    return validateUserConfig(base);
  } catch (e) {
    if (e && e.code === 'USER_CONFIG_INVALID') {
      throw err('INVALID_VALUE', e.message);
    }
    throw e;
  }
}

function sameDocument(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function writeBackup(backupDirAbs, bytes, backupBase) {
  mkdirpSync(backupDirAbs);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `global-config.${stamp}.${crypto.randomBytes(4).toString('hex')}.json`;
  const abs = path.join(backupDirAbs, name);
  writeFileExclusive(abs, bytes);
  if (typeof backupBase === 'string' && backupBase !== '') {
    return path.relative(backupBase, abs).split(path.sep).join('/');
  }
  return abs;
}

// Read-only catalog for the viewer: declared fields with their current
// value plus the declared exclusions and the current digest. When the user
// config is disabled via SCOPEGRAIN_USER_CONFIG=none/'' the catalog stays
// visible with available:false and digest null.
export function globalConfigEditCatalog(env = process.env) {
  const state = userConfigState(env);
  return {
    path: state.path,
    source: state.source,
    available: state.available,
    exists: state.exists,
    digest: state.digest,
    fields: FIELD_SPECS.map((spec) => ({
      id: spec.id,
      kind: spec.kind,
      ...(spec.options ? { options: [...spec.options] } : {}),
      value: effectiveValue(state.normalized, spec),
    })),
    excluded: GLOBAL_CONFIG_EDIT_EXCLUDED.map((entry) => ({ ...entry })),
  };
}

// Dry run: validates the value through the real user-config validator and
// reports current -> proposed plus the digest the later apply must present.
/**
 * @param {{ field?: string, value?: any }} [input]
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
export function prepareGlobalConfigEdit({ field, value } = {},
  { env = process.env } = {}) {
  const spec = specOf(field);
  const state = userConfigState(env);
  if (!state.available) {
    throw err('USER_CONFIG_DISABLED',
      'global user config is disabled via SCOPEGRAIN_USER_CONFIG');
  }
  const shaped = assertValueShape(spec, value);
  const proposed = withField(state.normalized, spec, shaped);
  const current = effectiveValue(state.normalized, spec);
  const computed = effectiveValue(proposed, spec);
  return {
    mode: 'dry-run',
    path: state.path,
    source: state.source,
    exists: state.exists,
    field: spec.id,
    current,
    proposed: computed,
    value: computed,
    changed: !sameDocument(proposed, state.normalized),
    digest: state.digest,
  };
}

// CAS-checked apply of one global config field. expectedDigest must match
// sha256 of the current file bytes; for a missing file the digest is the
// sha256 of empty bytes (documented in the GET catalog). Writes atomically
// and never touches any workspace config.
/**
 * @param {{ field?: string, value?: any, expectedDigest?: string }} [input]
 * @param {{ env?: NodeJS.ProcessEnv, backupDir?: string | null, backupBase?: string | null }} [options]
 */
export function applyGlobalConfigEdit({
  field, value, expectedDigest,
} = {}, { env = process.env, backupDir = null, backupBase = null } = {}) {
  const spec = specOf(field);
  if (typeof expectedDigest !== 'string'
      || !SHA256_HEX_RE.test(expectedDigest.toLowerCase())) {
    throw err('INVALID_VALUE',
      'expectedDigest must be the sha256 hex digest from the preview');
  }
  const shaped = assertValueShape(spec, value);
  const initialState = userConfigState(env);
  if (!initialState.available) {
    throw err('USER_CONFIG_DISABLED',
      'global user config is disabled via SCOPEGRAIN_USER_CONFIG');
  }
  // Validate before creating directories or locking: an invalid value
  // never has a filesystem side effect.
  withField(initialState.normalized, spec, shaped);
  const abs = initialState.path;
  mkdirpSync(path.dirname(abs));
  const lock = acquireVerifiedLock(`${abs}.lock`, 'WRITE_CONFLICT',
    'global user config is locked by another writer; retry after it finishes');
  try {
    const state = userConfigState(env);
    if (!state.available) {
      throw err('USER_CONFIG_DISABLED',
        'global user config is disabled via SCOPEGRAIN_USER_CONFIG');
    }
    if (state.digest !== expectedDigest.toLowerCase()) {
      throw err('WRITE_CONFLICT',
        'global user config changed since the preview; reload and retry');
    }
    const proposed = withField(state.normalized, spec, shaped);
    const previous = effectiveValue(state.normalized, spec);
    const current = effectiveValue(proposed, spec);
    const result = {
      mode: 'applied',
      path: abs,
      field: spec.id,
      previous,
      current,
      value: current,
    };
    if (sameDocument(proposed, state.normalized)) {
      return { ...result, changed: false, digest: state.digest,
        backup: null, exists: state.exists };
    }
    let backup = null;
    if (backupDir !== null && state.exists) {
      backup = writeBackup(backupDir, state.bytes, backupBase);
    }
    const bytes = Buffer.from(`${JSON.stringify(proposed, null, 2)}\n`,
      'utf8');
    const tmp = `${abs}.tmp-${crypto.randomBytes(8).toString('hex')}`;
    writeFileExclusive(tmp, bytes);
    try {
      renameSyncWithRetry(tmp, abs, 20, () => {
        const now = lstatOrNull(abs);
        if (!state.exists) {
          if (now !== null) {
            throw err('WRITE_CONFLICT',
              'global user config appeared since the read; reload and retry');
          }
          return;
        }
        if (!now || now.isSymbolicLink() || !now.isFile()) {
          throw err('WRITE_CONFLICT',
            'global user config changed on disk since the read; reload and retry');
        }
        const live = readFileLimited(abs, loadLimits().maxDocumentBytes);
        if (live.exceeded || digestOf(live.content) !== state.digest) {
          throw err('WRITE_CONFLICT',
            'global user config changed on disk since the read; reload and retry');
        }
      });
    } catch (e) {
      removeIfExists(tmp);
      if (e && e.code === 'WRITE_CONFLICT') throw e;
      throw err('WRITE_FAILED',
        `global user config rename failed (${e && e.code ? e.code : e})`);
    }
    return { ...result, changed: true, digest: digestOf(bytes),
      backup, exists: true };
  } finally {
    releaseVerifiedLock(lock);
  }
}
