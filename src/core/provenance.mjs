// SPDX-License-Identifier: Apache-2.0
// Resource provenance, bundle manifests, tamper detection and Python
// packaging guard. Read-only: no network, no execution, no writes.
//
// - resources/provenance.json: per-entry origin/owner/license/sha256 and
//   bundle assignment for every canonical catalog entry.
// - resources/bundles/<id>.json: optional bundle manifest with its own
//   source pin, license and pinned file/support hashes.
// - provenance/ecc-pin.json (optional): active upstream pin checked against
//   the ECC bundle.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { err } from './errors.mjs';
import { lstatOrNull, readFileLimited } from './fsx.mjs';
import { toCanonicalRelative } from './paths.mjs';
import { loadLimits } from './policy.mjs';

export const INSTALL_ROOT_PROVENANCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const KINDS = new Set([
  'command', 'agent', 'skill', 'rule', 'reference', 'profile',
  'prompt', 'mcp',
]);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const PIN_RE = /^[0-9a-f]{40}$/;
const BUNDLE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SAFE_REL_RE = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/;
const MAX_PROVENANCE_BYTES = 8 * 1024 * 1024;
const MAX_WALK_FILES = 20000;

const BUNDLE_KEYS = new Set([
  'schemaVersion', 'id', 'title', 'description', 'optional', 'source',
  'owner', 'license', 'entries', 'counts',
]);
const BUNDLE_SOURCE_KEYS = new Set(['repository', 'pinnedSha', 'license']);
const BUNDLE_ENTRY_KEYS = new Set([
  'kind', 'id', 'path', 'sha256', 'sourcePath', 'sourceSha256',
  'licenseState', 'supportFiles',
]);

export function sha256Bytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedRead(abs, maxBytes = MAX_PROVENANCE_BYTES) {
  const st = lstatOrNull(abs);
  if (!st) return { status: 'missing', bytes: null };
  if (st.isSymbolicLink() || !st.isFile()) {
    return { status: 'not-regular', bytes: null };
  }
  let limited;
  try {
    limited = readFileLimited(abs, maxBytes);
  } catch (error) {
    return { status: 'unreadable', bytes: null, error: error?.code ?? 'READ_FAILED' };
  }
  if (limited.exceeded) return { status: 'oversized', bytes: null };
  return { status: 'ok', bytes: limited.content };
}

function parseJson(bytes, label, code) {
  let doc;
  try {
    doc = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw err(code, `${label} is not valid JSON`);
  }
  return doc;
}

function safeResourcePath(rel, label, code) {
  let canonical;
  try {
    canonical = toCanonicalRelative(rel, label);
  } catch (error) {
    throw err(code, `${label} path is invalid: ${error?.message ?? 'invalid'}`);
  }
  if (!canonical.startsWith('resources/')) {
    throw err(code, `${label} path must stay under resources/: ${rel}`);
  }
  return canonical;
}

function validateSupportFiles(list, label, code) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    throw err(code, `${label} supportFiles must be an array`);
  }
  return list.map((item, index) => {
    const where = `${label} supportFiles[${index}]`;
    if (!isPlainObject(item)) throw err(code, `${where} must be an object`);
    for (const key of Object.keys(item)) {
      if (key !== 'rel' && key !== 'sha256') {
        throw err(code, `${where} has unknown key '${key}'`);
      }
    }
    if (typeof item.rel !== 'string' || !SAFE_REL_RE.test(item.rel)
        || item.rel.split('/').some((seg) => seg === '..' || seg === '.')) {
      throw err(code, `${where}.rel must be a safe relative path`);
    }
    if (typeof item.sha256 !== 'string' || !SHA_RE.test(item.sha256)) {
      throw err(code, `${where}.sha256 must be 64 lowercase hex`);
    }
    return { rel: item.rel, sha256: item.sha256 };
  });
}

export function validateBundleManifest(doc, label = 'bundle') {
  const code = 'CATALOG_MALFORMED';
  if (!isPlainObject(doc)) throw err(code, `${label} must be an object`);
  for (const key of Object.keys(doc)) {
    if (!BUNDLE_KEYS.has(key)) {
      throw err(code, `${label} has unknown key '${key}'`);
    }
  }
  if (doc.schemaVersion !== 1) {
    throw err(code, `${label}.schemaVersion must be 1`);
  }
  if (typeof doc.id !== 'string' || !BUNDLE_ID_RE.test(doc.id)) {
    throw err(code, `${label}.id must match ${BUNDLE_ID_RE}`);
  }
  for (const field of ['title', 'description', 'owner', 'license']) {
    if (typeof doc[field] !== 'string' || doc[field].trim() === '') {
      throw err(code, `${label}.${field} must be a non-empty string`);
    }
  }
  if (doc.optional !== undefined && typeof doc.optional !== 'boolean') {
    throw err(code, `${label}.optional must be boolean`);
  }
  if (!isPlainObject(doc.source)) {
    throw err(code, `${label}.source must be an object`);
  }
  for (const key of Object.keys(doc.source)) {
    if (!BUNDLE_SOURCE_KEYS.has(key)) {
      throw err(code, `${label}.source has unknown key '${key}'`);
    }
  }
  if (typeof doc.source.repository !== 'string'
      || doc.source.repository.trim() === '') {
    throw err(code, `${label}.source.repository must be a non-empty string`);
  }
  if (typeof doc.source.pinnedSha !== 'string'
      || !PIN_RE.test(doc.source.pinnedSha)) {
    throw err(code, `${label}.source.pinnedSha must be 40 lowercase hex`);
  }
  if (typeof doc.source.license !== 'string'
      || doc.source.license.trim() === '') {
    throw err(code, `${label}.source.license must be a non-empty string`);
  }
  if (!Array.isArray(doc.entries) || doc.entries.length === 0) {
    throw err(code, `${label}.entries must be a non-empty array`);
  }
  const seen = new Set();
  const entries = doc.entries.map((raw, index) => {
    const where = `${label}.entries[${index}]`;
    if (!isPlainObject(raw)) throw err(code, `${where} must be an object`);
    for (const key of Object.keys(raw)) {
      if (!BUNDLE_ENTRY_KEYS.has(key)) {
        throw err(code, `${where} has unknown key '${key}'`);
      }
    }
    if (!KINDS.has(raw.kind)) {
      throw err(code, `${where} has unknown kind '${raw.kind}'`);
    }
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
      throw err(code, `${where} has invalid id`);
    }
    const key = `${raw.kind}/${raw.id}`.toLowerCase();
    if (seen.has(key)) throw err(code, `${where} duplicates ${key}`);
    seen.add(key);
    const rel = safeResourcePath(raw.path, where, code);
    if (typeof raw.sha256 !== 'string' || !SHA_RE.test(raw.sha256)) {
      throw err(code, `${where}.sha256 must be 64 lowercase hex`);
    }
    if (raw.sourcePath !== undefined
        && (typeof raw.sourcePath !== 'string' || raw.sourcePath === '')) {
      throw err(code, `${where}.sourcePath must be a non-empty string`);
    }
    if (raw.sourceSha256 !== undefined
        && (typeof raw.sourceSha256 !== 'string'
          || !SHA_RE.test(raw.sourceSha256))) {
      throw err(code, `${where}.sourceSha256 must be 64 lowercase hex`);
    }
    if (raw.licenseState !== undefined
        && (typeof raw.licenseState !== 'string'
          || !['incluida', 'incluida-condicionada-NOTICE'].includes(
            raw.licenseState))) {
      throw err(code,
        `${where}.licenseState must be an included license state`);
    }
    return {
      kind: raw.kind,
      id: raw.id,
      path: rel,
      sha256: raw.sha256,
      ...(raw.sourcePath !== undefined ? { sourcePath: raw.sourcePath } : {}),
      ...(raw.sourceSha256 !== undefined
        ? { sourceSha256: raw.sourceSha256 } : {}),
      ...(raw.licenseState !== undefined
        ? { licenseState: raw.licenseState } : {}),
      supportFiles: validateSupportFiles(raw.supportFiles, where, code),
    };
  });
  return {
    schemaVersion: 1,
    id: doc.id,
    title: doc.title,
    description: doc.description,
    optional: doc.optional !== false,
    source: {
      repository: doc.source.repository,
      pinnedSha: doc.source.pinnedSha,
      license: doc.source.license,
    },
    owner: doc.owner,
    license: doc.license,
    counts: {
      entries: entries.length,
      supportFiles: entries.reduce((n, e) => n + e.supportFiles.length, 0),
    },
    entries,
  };
}

export function bundlesDirRel() {
  return 'resources/bundles';
}

export function provenanceDocRel() {
  return 'resources/provenance.json';
}

export function loadResourceBundles({
  installRoot = INSTALL_ROOT_PROVENANCE,
} = {}) {
  const bundles = new Map();
  const bundleByKey = new Map();
  const dirAbs = path.join(installRoot, 'resources', 'bundles');
  const st = lstatOrNull(dirAbs);
  if (!st) return { bundles, bundleByKey };
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw err('CATALOG_MALFORMED',
      'resources/bundles must be a real directory');
  }
  const names = fs.readdirSync(dirAbs)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort();
  for (const name of names) {
    const abs = path.join(dirAbs, name);
    const fileSt = lstatOrNull(abs);
    if (!fileSt || fileSt.isSymbolicLink() || !fileSt.isFile()) {
      throw err('CATALOG_MALFORMED',
        `bundle manifest resources/bundles/${name} must be a regular file`);
    }
    const read = boundedRead(abs);
    if (read.status !== 'ok') {
      throw err('CATALOG_MALFORMED',
        `cannot read bundle manifest resources/bundles/${name}`);
    }
    const doc = parseJson(read.bytes,
      `resources/bundles/${name}`, 'CATALOG_MALFORMED');
    const bundle = validateBundleManifest(doc, `resources/bundles/${name}`);
    if (bundle.id !== name.replace(/\.json$/i, '')) {
      throw err('CATALOG_MALFORMED',
        `bundle id '${bundle.id}' must match file name '${name}'`);
    }
    if (bundles.has(bundle.id)) {
      throw err('CATALOG_DUPLICATE', `duplicate bundle '${bundle.id}'`);
    }
    bundles.set(bundle.id, bundle);
    for (const entry of bundle.entries) {
      const key = `${entry.kind}/${entry.id}`.toLowerCase();
      if (bundleByKey.has(key)) {
        throw err('CATALOG_DUPLICATE',
          `entry ${entry.kind}/${entry.id} belongs to two bundles`);
      }
      bundleByKey.set(key, bundle.id);
    }
  }
  return { bundles, bundleByKey };
}

export function loadProvenanceDoc({
  installRoot = INSTALL_ROOT_PROVENANCE,
} = {}) {
  const rel = provenanceDocRel();
  const abs = path.join(installRoot, ...rel.split('/'));
  const read = boundedRead(abs);
  if (read.status === 'missing') return { exists: false, doc: null, error: null };
  if (read.status !== 'ok') {
    return { exists: true, doc: null,
      error: `provenance metadata is ${read.status}` };
  }
  let doc;
  try {
    doc = JSON.parse(read.bytes.toString('utf8'));
  } catch {
    return { exists: true, doc: null,
      error: 'provenance metadata is not valid JSON' };
  }
  return { exists: true, doc, error: null };
}

// Minimal Python packaging guard: a pyproject.toml under resources/ that
// declares package metadata/entry points or pytest paths must have real
// Python sources behind it. 0 .py files under resources/ is a packaging
// promise with no implementation.
export function scanPythonPackageMetadata({
  installRoot = INSTALL_ROOT_PROVENANCE,
} = {}) {
  const findings = [];
  const resourcesAbs = path.join(installRoot, 'resources');
  const st = lstatOrNull(resourcesAbs);
  if (!st || !st.isDirectory()) return findings;
  let visited = 0;
  const walk = (dirAbs, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => (
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (visited >= MAX_WALK_FILES) return;
      visited += 1;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childAbs = path.join(dirAbs, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(childAbs, childRel);
        continue;
      }
      if (!entry.isFile() || entry.name !== 'pyproject.toml') continue;
      const pyFiles = [];
      collectPythonFiles(path.dirname(childAbs), '', pyFiles);
      const read = boundedRead(childAbs, 512 * 1024);
      const text = read.status === 'ok' ? read.bytes.toString('utf8') : '';
      const hasProjectMetadata = /^\s*\[(?:project|build-system|tool\.pytest[^\]]*)\]/mu
        .test(text);
      if (!hasProjectMetadata) continue;
      const scripts = [...text.matchAll(
        /([A-Za-z0-9_.-]+)\s*=\s*"([A-Za-z0-9_.]+):([A-Za-z0-9_]+)"/gu)]
        .map((m) => ({ name: m[1], module: m[2], func: m[3] }));
      const testpaths = [...text.matchAll(/^\s*testpaths\s*=\s*\[([^\]]*)\]/gmu)]
        .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/gu)]
          .map((x) => x[1]));
      if (pyFiles.length === 0) {
        findings.push({
          code: 'PYPROJECT_WITHOUT_PYTHON',
          path: `resources/${childRel}`,
          message: 'pyproject.toml declares package metadata but the '
            + 'resource tree contains no .py sources',
        });
      } else {
        for (const script of scripts) {
          const moduleRel = script.module.split('.').join('/');
          const moduleFound = pyFiles.some((file) => (
            file.endsWith(`${moduleRel}.py`)
            || file.endsWith(`${moduleRel}/__init__.py`)));
          if (!moduleFound) {
            findings.push({
              code: 'PYPROJECT_ENTRY_POINT_MISSING',
              path: `resources/${childRel}`,
              message: `entry point '${script.name}' targets missing module `
                + `'${script.module}'`,
            });
          }
        }
        for (const testPath of testpaths) {
          const normalized = testPath.replace(/\/+$/u, '');
          const dirFound = pyFiles.some((file) => (
            file === `${normalized}.py` || file.startsWith(`${normalized}/`)));
          if (!dirFound) {
            findings.push({
              code: 'PYPROJECT_TESTPATH_MISSING',
              path: `resources/${childRel}`,
              message: `testpaths declares '${testPath}' but no Python `
                + 'sources exist there',
            });
          }
        }
      }
    }
  };
  const collectPythonFiles = (dirAbs, rel, out) => {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const childAbs = path.join(dirAbs, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) collectPythonFiles(childAbs, childRel, out);
      else if (entry.isFile() && entry.name.endsWith('.py')) out.push(childRel);
    }
  };
  walk(resourcesAbs, '');
  return findings;
}

function entryKey(kind, id) {
  return `${kind}/${id}`.toLowerCase();
}

function loadEccPinRegistry(installRoot) {
  const rel = 'provenance/ecc-pin.json';
  const abs = path.join(installRoot, ...rel.split('/'));
  const read = boundedRead(abs);
  if (read.status === 'missing') return { rel, exists: false, active: null };
  if (read.status !== 'ok') return { rel, exists: true, active: null,
    error: `pin registry is ${read.status}` };
  try {
    const doc = JSON.parse(read.bytes.toString('utf8'));
    if (!isPlainObject(doc) || doc.schemaVersion !== 1
        || typeof doc.active !== 'string' || !PIN_RE.test(doc.active)) {
      return { rel, exists: true, active: null,
        error: 'pin registry has invalid shape' };
    }
    return { rel, exists: true, active: doc.active };
  } catch {
    return { rel, exists: true, active: null,
      error: 'pin registry is not valid JSON' };
  }
}

// Full provenance/integrity audit. Never throws on findings; returns a
// deterministic report used by scripts/provenance-audit.mjs and tests.
export function auditResourceProvenance({
  installRoot = INSTALL_ROOT_PROVENANCE,
} = {}) {
  const findings = [];
  const add = (code, where, message) => {
    findings.push({ code, path: where, message });
  };
  const manifestRel = 'resources/manifest.json';
  const manifestAbs = path.join(installRoot, 'resources', 'manifest.json');
  const manifestRead = boundedRead(manifestAbs);
  let manifest = null;
  if (manifestRead.status !== 'ok') {
    add('MANIFEST_UNREADABLE', manifestRel,
      `manifest is ${manifestRead.status}`);
  } else {
    try {
      manifest = JSON.parse(manifestRead.bytes.toString('utf8'));
    } catch {
      add('MANIFEST_MALFORMED', manifestRel, 'manifest is not valid JSON');
    }
  }
  if (manifest !== null && (!isPlainObject(manifest)
      || !Array.isArray(manifest.entries))) {
    add('MANIFEST_MALFORMED', manifestRel,
      'manifest must be an object with entries[]');
    manifest = null;
  }

  let bundles = new Map();
  let bundleByKey = new Map();
  try {
    const loaded = loadResourceBundles({ installRoot });
    bundles = loaded.bundles;
    bundleByKey = loaded.bundleByKey;
  } catch (error) {
    add('BUNDLE_MANIFEST_MALFORMED', 'resources/bundles',
      error?.message ?? 'bundle manifests are malformed');
  }

  const provRead = loadProvenanceDoc({ installRoot });
  let entries = [];
  if (!provRead.exists) {
    add('PROVENANCE_DOC_MISSING', provenanceDocRel(),
      'resources/provenance.json is missing');
  } else if (provRead.error !== null) {
    add('PROVENANCE_DOC_MALFORMED', provenanceDocRel(), provRead.error);
  } else if (!isPlainObject(provRead.doc)
      || provRead.doc.schemaVersion !== 1
      || !Array.isArray(provRead.doc.entries)) {
    add('PROVENANCE_DOC_MALFORMED', provenanceDocRel(),
      'provenance metadata must be {schemaVersion:1, entries:[]}');
  } else {
    entries = provRead.doc.entries;
  }

  const manifestByKey = new Map();
  if (manifest !== null) {
    for (const e of manifest.entries) {
      if (!isPlainObject(e) || typeof e.kind !== 'string'
          || typeof e.id !== 'string') continue;
      manifestByKey.set(entryKey(e.kind, e.id), e);
    }
  }

  const provByKey = new Map();
  for (const [index, raw] of entries.entries()) {
    const where = `resources/provenance.json#entries[${index}]`;
    if (!isPlainObject(raw)) {
      add('PROVENANCE_ENTRY_MALFORMED', where, 'entry must be an object');
      continue;
    }
    if (!KINDS.has(raw.kind)
        || typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
      add('PROVENANCE_ENTRY_MALFORMED', where, 'entry has invalid kind/id');
      continue;
    }
    const key = entryKey(raw.kind, raw.id);
    if (provByKey.has(key)) {
      add('PROVENANCE_DUPLICATE', where, `duplicate entry ${key}`);
      continue;
    }
    provByKey.set(key, raw);
    for (const field of ['origin', 'owner', 'license']) {
      if (typeof raw[field] !== 'string' || raw[field].trim() === '') {
        add('PROVENANCE_FIELD_MISSING', `${raw.kind}/${raw.id}`,
          `missing ${field}`);
      }
    }
    if (typeof raw.path !== 'string') {
      add('PROVENANCE_FIELD_MISSING', `${raw.kind}/${raw.id}`,
        'missing path');
    }
    if (typeof raw.sha256 !== 'string' || !SHA_RE.test(raw.sha256)) {
      add('PROVENANCE_HASH_MALFORMED', `${raw.kind}/${raw.id}`,
        'sha256 must be 64 lowercase hex');
    }
    if (typeof raw.bundle !== 'string' || raw.bundle === '') {
      add('PROVENANCE_FIELD_MISSING', `${raw.kind}/${raw.id}`,
        'missing bundle');
    } else if (raw.bundle !== 'base' && !bundles.has(raw.bundle)) {
      add('PROVENANCE_UNKNOWN_BUNDLE', `${raw.kind}/${raw.id}`,
        `bundle '${raw.bundle}' has no resources/bundles manifest`);
    }
    const manifestEntry = manifestByKey.get(key);
    if (manifest !== null && !manifestEntry) {
      add('PROVENANCE_UNKNOWN_ENTRY', `${raw.kind}/${raw.id}`,
        'entry is not declared in resources/manifest.json');
    } else if (manifestEntry !== undefined) {
      if (raw.path !== manifestEntry.path) {
        add('PROVENANCE_PATH_MISMATCH', `${raw.kind}/${raw.id}`,
          `provenance path ${raw.path} != manifest path ${manifestEntry.path}`);
      }
      if (manifestEntry.sha256 !== undefined
          && String(manifestEntry.sha256).toLowerCase()
            !== String(raw.sha256).toLowerCase()) {
        add('PROVENANCE_HASH_MISMATCH', `${raw.kind}/${raw.id}`,
          'manifest sha256 differs from provenance sha256');
      }
    }
    const dep = bundleByKey.get(key);
    if (dep !== undefined && raw.bundle !== dep) {
      add('PROVENANCE_BUNDLE_MISMATCH', `${raw.kind}/${raw.id}`,
        `entry assigned to '${raw.bundle}' but bundle '${dep}' lists it`);
    }
    if (dep === undefined && raw.bundle !== 'base') {
      add('PROVENANCE_BUNDLE_MISMATCH', `${raw.kind}/${raw.id}`,
        `entry assigned to '${raw.bundle}' but no bundle manifest lists it`);
    }
    if (typeof raw.path === 'string') {
      const fileAbs = path.join(installRoot, ...raw.path.split('/'));
      const fileSt = lstatOrNull(fileAbs);
      if (!fileSt || fileSt.isSymbolicLink() || !fileSt.isFile()) {
        add('PROVENANCE_FILE_MISSING', raw.path,
          'resource file is missing or not a regular file');
      } else {
        const read = boundedRead(fileAbs,
          loadLimits().maxDocumentBytes);
        if (read.status !== 'ok') {
          add('PROVENANCE_FILE_UNREADABLE', raw.path,
            `resource file is ${read.status}`);
        } else {
          const actual = sha256Bytes(read.bytes);
          if (actual !== raw.sha256) {
            add('PROVENANCE_HASH_MISMATCH', raw.path,
              `content sha256 ${actual} != provenance ${raw.sha256}`);
          }
        }
      }
    }
  }

  if (manifest !== null) {
    for (const key of manifestByKey.keys()) {
      if (!provByKey.has(key)) {
        add('PROVENANCE_MISSING', key,
          'manifest entry has no resources/provenance.json metadata');
      }
    }
  }

  const bundleReports = [];
  for (const [id, bundle] of [...bundles].sort(
    (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const listed = new Set();
    for (const entry of bundle.entries) {
      const key = entryKey(entry.kind, entry.id);
      listed.add(key);
      const prov = provByKey.get(key);
      if (!prov) {
        add('BUNDLE_ENTRY_MISSING_PROVENANCE', key,
          `bundle '${id}' lists an entry with no provenance metadata`);
        continue;
      }
      if (prov.bundle !== id) {
        add('BUNDLE_ENTRY_PROVENANCE_MISMATCH', key,
          `bundle '${id}' lists entry assigned to '${prov.bundle}'`);
      }
      if (prov.path !== entry.path) {
        add('BUNDLE_ENTRY_PATH_MISMATCH', key,
          `bundle path ${entry.path} != provenance path ${prov.path}`);
      }
      if (String(prov.sha256).toLowerCase()
          !== entry.sha256.toLowerCase()) {
        add('BUNDLE_ENTRY_HASH_MISMATCH', key,
          'bundle sha256 differs from provenance sha256');
      }
      if (isPlainObject(prov.source)) {
        if (prov.source.pinnedSha !== bundle.source.pinnedSha) {
          add('PROVENANCE_PIN_MISMATCH', key,
            'entry source pin differs from bundle source pin');
        }
      }
      const skillDir = path.posix.dirname(entry.path);
      const supportRels = new Set(['SKILL.md']);
      for (const support of entry.supportFiles) {
        supportRels.add(support.rel);
        const rel = `${skillDir}/${support.rel}`;
        const abs = path.join(installRoot, ...rel.split('/'));
        const st = lstatOrNull(abs);
        if (!st || st.isSymbolicLink() || !st.isFile()) {
          add('BUNDLE_SUPPORT_MISSING', rel,
            'support file is missing or not a regular file');
          continue;
        }
        const read = boundedRead(abs, loadLimits().maxDocumentBytes);
        if (read.status !== 'ok') {
          add('BUNDLE_SUPPORT_UNREADABLE', rel,
            `support file is ${read.status}`);
          continue;
        }
        const actual = sha256Bytes(read.bytes);
        if (actual !== support.sha256) {
          add('BUNDLE_SUPPORT_HASH_MISMATCH', rel,
            `support sha256 ${actual} != bundle ${support.sha256}`);
        }
      }
      // Imported skill directories must contain only declared support files.
      if (entry.kind === 'skill') {
        const dirAbs = path.join(installRoot, ...skillDir.split('/'));
        const st = lstatOrNull(dirAbs);
        if (st && st.isDirectory() && !st.isSymbolicLink()) {
          const walk = (abs, rel) => {
            for (const child of fs.readdirSync(abs, { withFileTypes: true })) {
              const childRel = rel ? `${rel}/${child.name}` : child.name;
              const childAbs = path.join(abs, child.name);
              if (child.isSymbolicLink()) {
                add('BUNDLE_UNDECLARED_FILE', `${skillDir}/${childRel}`,
                  'symlink inside imported skill directory');
              } else if (child.isDirectory()) {
                walk(childAbs, childRel);
              } else if (!supportRels.has(childRel)) {
                add('BUNDLE_UNDECLARED_FILE', `${skillDir}/${childRel}`,
                  'file inside imported skill directory is not declared in '
                  + 'the bundle supportFiles list');
              }
            }
          };
          walk(dirAbs, '');
        }
      }
    }
    for (const [key, prov] of provByKey) {
      if (prov.bundle === id && !listed.has(key)) {
        add('BUNDLE_ENTRY_UNLISTED', key,
          `provenance assigns entry to bundle '${id}' but the bundle `
          + 'manifest does not list it');
      }
    }
    if (bundle.source.license !== bundle.license) {
      add('BUNDLE_LICENSE_MISMATCH', `resources/bundles/${id}.json`,
        'source license differs from bundle license');
    }
    bundleReports.push({
      id, optional: bundle.optional, source: bundle.source,
      license: bundle.license, owner: bundle.owner,
      entries: bundle.entries.length,
      supportFiles: bundle.counts.supportFiles,
    });
  }

  const pinRegistry = loadEccPinRegistry(installRoot);
  if (pinRegistry.error) {
    add('ECC_PIN_INVALID', pinRegistry.rel, pinRegistry.error);
  }
  if (pinRegistry.exists && pinRegistry.active) {
    const ecc = bundles.get('ecc-integration');
    if (!ecc) {
      add('ECC_PIN_ORPHAN', pinRegistry.rel,
        'active ECC pin declared but no ecc-integration bundle exists');
    } else if (ecc.source.pinnedSha !== pinRegistry.active) {
      add('ECC_PIN_MISMATCH', pinRegistry.rel,
        `active pin ${pinRegistry.active} != bundle pin `
        + `${ecc.source.pinnedSha}`);
    }
  }

  for (const finding of scanPythonPackageMetadata({ installRoot })) {
    add(finding.code, finding.path, finding.message);
  }

  findings.sort((a, b) => (
    a.path < b.path ? -1 : a.path > b.path ? 1
      : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return {
    ok: findings.length === 0,
    schemaVersion: 1,
    summary: {
      manifestEntries: manifestByKey.size,
      provenanceEntries: provByKey.size,
      bundles: bundles.size,
      bundleEntries: bundleReports.reduce((n, b) => n + b.entries, 0),
      bundleSupportFiles:
        bundleReports.reduce((n, b) => n + b.supportFiles, 0),
      findings: findings.length,
    },
    bundles: bundleReports,
    pin: pinRegistry,
    findings,
  };
}
