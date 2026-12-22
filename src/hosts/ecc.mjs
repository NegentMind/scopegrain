// SPDX-License-Identifier: Apache-2.0
// ECC lifecycle bridge (task 599).
//
// Boundary consumed from the ECC integration chain, never reopened here:
//  - 560(a) / 562: Scopegrain is the ONLY writer. ECC content enters through
//    the existing bundle layers (installBundle -> mountBundle -> host
//    activate) and leaves through the existing uninstall authority; no
//    second registry and no second cycle is created by this module.
//  - 562 §4: an ECC install-state (`ecc.install.v1`) is FOREIGN state. It is
//    never adopted, migrated, transcribed or written: this module only
//    DIAGNOSES it read-only, bounded, without following links, and without
//    reading the request/consent block at all.
//  - 562 §5: stacked double installation is prohibited. ECC-declared
//    ownership is reported as untrusted evidence, never mapped onto
//    Scopegrain's own whole/partial/shared classification.
//  - 566: ECC-derived resources are identified by the converter's fixed
//    bundle id (`ecc-integration`, src/core/ecc-converter.mjs).
//
// Everything read here is disk data: bounded reads, strict decoding, closed
// projections. No function writes to disk or executes ECC content.

import path from 'node:path';
import crypto from 'node:crypto';
import { err } from '../core/errors.mjs';
import {
  configRel, isInside, resolveInside,
} from '../core/paths.mjs';
import {
  lstatOrNull, readDirBounded, readFileLimited,
} from '../core/fsx.mjs';
import { decodeHostText } from './host-text.mjs';
import { loadLimits } from '../core/policy.mjs';
import { loadMounted } from '../core/distribution.mjs';

export const ECC_BUNDLE_ID = 'ecc-integration';
export const ECC_INSTALL_STATE_FORMAT = 'ecc.install.v1';

// What the chain decided about ECC state. Every report carries it so a
// consumer never has to infer adoption from silence.
export const ECC_AUTHORITY = Object.freeze({
  writer: 'scopegrain',
  installState: 'read-only-evidence',
  adoption: 'never',
  migration: 're-import-through-bundle-layers',
});

const SHA = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{7,64}$/i;
const INSTALL_STATE_BASENAME = 'install-state.json';
const MAX_WALK_DEPTH = 8;
const MAX_WALK_ENTRIES = 20000;
const MAX_STATE_OPERATIONS = 2000;
const MAX_STATES = 8;
const MAX_STRING = 512;
const SKIP_WALK_DIRS = new Set(['.git', 'node_modules']);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedString(value, max = MAX_STRING) {
  if (typeof value !== 'string') return null;
  const text = value.length > max ? value.slice(0, max) : value;
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || null;
}

function posixRel(rootAbs, abs) {
  return path.relative(rootAbs, abs).split(path.sep).join('/');
}

// Bounded, link-refusing read of one project-relative file. Never throws on
// disk conditions: the caller classifies the status.
/**
 * @returns {{abs: string, status: string, content?: Buffer,
 *   sha256?: string, bytes?: number, size?: number, error?: string}}
 */
function boundedFile(rootAbs, rel, label) {
  const abs = resolveInside(rootAbs, rel, label);
  const st = lstatOrNull(abs);
  if (!st) return { abs, status: 'absent' };
  if (st.isSymbolicLink() || !st.isFile()) {
    return { abs, status: 'not-regular' };
  }
  let limited;
  try {
    limited = readFileLimited(abs, loadLimits().maxDocumentBytes);
  } catch (e) {
    return { abs, status: 'unreadable', error: e.code ?? 'READ_FAILED' };
  }
  if (limited.exceeded) {
    return { abs, status: 'oversized', size: limited.size };
  }
  return {
    abs, status: 'file', content: limited.content,
    sha256: sha256(limited.content), bytes: limited.content.length,
  };
}

/**
 * @returns {{ok: boolean, doc?: any, reason?: string, error?: any}}
 */
function parseJsonFile(file, label) {
  if (file.status !== 'file') {
    return { ok: false, reason: file.status,
      ...(file.error ? { error: file.error } : {}) };
  }
  try {
    const text = decodeHostText(file.content, 'ECC_STATE_MALFORMED', label);
    return { ok: true, doc: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'malformed-json' };
  }
}

// ---- ECC install-state diagnosis (read-only, never adopted) -------------

// The only fields this module consumes. `request` (profiles, modules,
// hookConsent, trust, consentMcp) is deliberately never read: ECC consents
// are not Scopegrain consents (562 §4.4) and the diagnosis does not need
// them.
/**
 * @returns {{ok: boolean, reason?: string, marker?: string}}
 */
function eccStateShape(doc) {
  if (!isPlainObject(doc)) return { ok: false, reason: 'not-an-object' };
  const target = doc.target;
  if (!isPlainObject(target)
      || (target.kind !== 'home' && target.kind !== 'project')) {
    return { ok: false, reason: 'no-ecc-target' };
  }
  if (!Array.isArray(doc.operations)) {
    return { ok: false, reason: 'no-ecc-operations' };
  }
  let marker = null;
  for (const key of ['format', 'schemaVersion', 'version', '$schema', 'id']) {
    const value = doc[key];
    if (typeof value === 'string'
        && value.toLowerCase().includes('ecc.install')) {
      marker = `${key}=${boundedString(value) ?? ''}`;
      break;
    }
  }
  if (marker === null && typeof target.installStatePath === 'string'
      && isPlainObject(doc.source)
      && (typeof doc.source.repoCommit === 'string'
        || typeof doc.source.repoUrl === 'string')) {
    marker = 'inferred:target+source';
  }
  if (marker === null) return { ok: false, reason: 'not-ecc-install-state' };
  return { ok: true, marker };
}

// Classify one operation destination against the project boundary. Outside
// the project the path is reported but NEVER resolved further or read:
// project authority ends at the project root.
/**
 * @returns {{scope: string, rel?: string}}
 */
function classifyDestination(rootAbs, destinationPath, declaredRoot) {
  if (typeof destinationPath !== 'string' || destinationPath === ''
      || destinationPath.length > 4096) {
    return { scope: 'invalid' };
  }
  let abs;
  try {
    if (path.isAbsolute(destinationPath)) {
      abs = path.resolve(destinationPath);
    } else if (typeof declaredRoot === 'string'
        && path.isAbsolute(declaredRoot)) {
      abs = path.resolve(declaredRoot, destinationPath);
    } else {
      return { scope: 'unresolved' };
    }
  } catch {
    return { scope: 'unresolved' };
  }
  if (!isInside(rootAbs, abs)) return { scope: 'outside-project' };
  const rel = posixRel(rootAbs, abs);
  if (rel === '') return { scope: 'invalid' };
  return { scope: 'project', rel };
}

/**
 * Diagnose one `ecc.install.v1` document. Read-only: the state file and every
 * declared destination are read, never written, and the ECC document's own
 * ownership/consent fields are reported as untrusted evidence only.
 */
export function diagnoseEccInstallState(projectRoot, stateRel, {
  maxOperations = MAX_STATE_OPERATIONS,
} = {}) {
  if (typeof projectRoot !== 'string' || projectRoot === '') {
    throw err('INVALID_VALUE', 'projectRoot must be a non-empty string');
  }
  const rootAbs = path.resolve(projectRoot);
  const rel = resolveInside(rootAbs, stateRel, 'ECC install-state');
  const relCanonical = posixRel(rootAbs, rel);
  const file = boundedFile(rootAbs, relCanonical, 'ECC install-state');
  const base = {
    format: ECC_INSTALL_STATE_FORMAT,
    stateRel: relCanonical,
    authority: 'read-only',
    adoption: 'never',
    consents: 'not-read',
    migration: ECC_AUTHORITY.migration,
  };
  if (file.status !== 'file') {
    return Object.freeze({ ...base, status: file.status,
      stateSha256: null, stateBytes: null, target: null, source: null,
      operations: [], counts: {
        operations: 0, insideProject: 0, outsideProject: 0,
        identical: 0, diverged: 0, absent: 0, hashUndeclared: 0,
        linkOrNonFile: 0, unreadable: 0,
      }, issues: file.error
        ? [{ code: file.error, message: `state file is ${file.status}` }]
        : [] });
  }
  const parsed = parseJsonFile(file, relCanonical);
  const issues = [];
  if (!parsed.ok) {
    return Object.freeze({ ...base, status: 'malformed',
      stateSha256: file.sha256, stateBytes: file.bytes, target: null,
      source: null, operations: [], counts: {
        operations: 0, insideProject: 0, outsideProject: 0,
        identical: 0, diverged: 0, absent: 0, hashUndeclared: 0,
        linkOrNonFile: 0, unreadable: 0,
      }, issues: [{ code: 'ECC_STATE_MALFORMED',
        message: `install-state is ${parsed.reason}` }] });
  }
  const shape = eccStateShape(parsed.doc);
  if (!shape.ok) {
    return Object.freeze({ ...base, status: 'not-ecc-install-state',
      reason: shape.reason, stateSha256: file.sha256, stateBytes: file.bytes,
      target: null, source: null, operations: [], counts: {
        operations: 0, insideProject: 0, outsideProject: 0,
        identical: 0, diverged: 0, absent: 0, hashUndeclared: 0,
        linkOrNonFile: 0, unreadable: 0,
      }, issues: [{ code: 'ECC_STATE_UNRECOGNIZED',
        message: `install-state is not ${ECC_INSTALL_STATE_FORMAT}: ${shape.reason}` }] });
  }
  const doc = parsed.doc;
  const targetRoot = typeof doc.target.root === 'string'
    ? doc.target.root : null;
  const targetRootScope = targetRoot === null ? 'undeclared'
    : !path.isAbsolute(targetRoot) ? 'relative-undeclared'
      : isInside(rootAbs, path.resolve(targetRoot))
        ? 'project' : 'outside-project';
  if (targetRootScope === 'outside-project') {
    issues.push({ code: 'ECC_TARGET_OUTSIDE_PROJECT',
      message: 'ECC target root is outside this project; destinations are '
        + 'reported, never read' });
  }
  const repoCommit = typeof doc.source?.repoCommit === 'string'
    && COMMIT.test(doc.source.repoCommit)
    ? doc.source.repoCommit.toLowerCase() : null;
  const repoUrl = typeof doc.source?.repoUrl === 'string'
    ? boundedString(doc.source.repoUrl) : null;
  const ops = doc.operations.slice(0, maxOperations);
  if (doc.operations.length > maxOperations) {
    issues.push({ code: 'ECC_STATE_OPERATIONS_TRUNCATED',
      message: `only the first ${maxOperations} of `
        + `${doc.operations.length} operations were diagnosed` });
  }
  const counts = {
    operations: ops.length, insideProject: 0, outsideProject: 0,
    identical: 0, diverged: 0, absent: 0, hashUndeclared: 0,
    linkOrNonFile: 0, unreadable: 0,
  };
  const operations = ops.map((op, index) => {
    const info = isPlainObject(op) ? op : {};
    const declaredSha = typeof info.contentSha256 === 'string'
      && SHA.test(info.contentSha256.toLowerCase())
      ? info.contentSha256.toLowerCase() : null;
    const dest = classifyDestination(rootAbs, info.destinationPath,
      targetRoot);
    /** @type {any} */
    const row = {
      index,
      kind: boundedString(info.kind, 80),
      scope: dest.scope,
      destinationRel: dest.rel ?? null,
      // ECC's own ownership label, quoted as untrusted evidence. It is
      // never translated to Scopegrain's whole/partial/shared.
      eccDeclaredOwnership: boundedString(info.ownership, 80),
      declaredSha256: declaredSha,
      actualSha256: null,
      bytes: null,
      status: dest.scope,
    };
    if (dest.scope !== 'project') {
      if (dest.scope === 'outside-project') counts.outsideProject += 1;
      return row;
    }
    counts.insideProject += 1;
    let destFile;
    try {
      destFile = boundedFile(rootAbs, dest.rel, 'ECC destination');
    } catch {
      row.status = 'unsafe-path';
      counts.unreadable += 1;
      return row;
    }
    if (destFile.status === 'absent') {
      row.status = 'absent';
      counts.absent += 1;
      return row;
    }
    if (destFile.status !== 'file') {
      row.status = destFile.status === 'not-regular'
        ? 'link-or-non-file' : 'unreadable';
      if (row.status === 'link-or-non-file') counts.linkOrNonFile += 1;
      else counts.unreadable += 1;
      return row;
    }
    row.actualSha256 = destFile.sha256;
    row.bytes = destFile.bytes;
    if (declaredSha === null) {
      row.status = 'hash-undeclared';
      counts.hashUndeclared += 1;
    } else if (destFile.sha256 === declaredSha) {
      row.status = 'identical';
      counts.identical += 1;
    } else {
      row.status = 'diverged';
      counts.diverged += 1;
    }
    return row;
  });
  return Object.freeze({
    ...base,
    status: 'diagnosed',
    marker: shape.marker,
    stateSha256: file.sha256,
    stateBytes: file.bytes,
    target: {
      kind: doc.target.kind,
      id: boundedString(doc.target.id, 120),
      rootScope: targetRootScope,
    },
    source: { repoCommit, repoUrl },
    operations,
    counts,
    issues,
  });
}

// Bounded walk for files literally named install-state.json. Links are never
// followed, .git/node_modules are skipped and the budget is reported when it
// runs out.
export function discoverEccInstallStates(projectRoot, {
  maxEntries = MAX_WALK_ENTRIES, maxDepth = MAX_WALK_DEPTH,
} = {}) {
  if (typeof projectRoot !== 'string' || projectRoot === '') {
    throw err('INVALID_VALUE', 'projectRoot must be a non-empty string');
  }
  const rootAbs = path.resolve(projectRoot);
  const states = [];
  const ignored = [];
  let seen = 0;
  let truncated = false;
  const stack = [{ abs: rootAbs, rel: '', depth: 0 }];
  while (stack.length > 0 && !truncated) {
    const dir = stack.pop();
    let listing;
    try {
      listing = readDirBounded(dir.abs, maxEntries);
    } catch (e) {
      ignored.push({ rel: dir.rel || '.',
        reason: `unreadable-directory:${e.code ?? 'ERROR'}` });
      continue;
    }
    if (listing.truncated) truncated = true;
    for (const ent of listing.entries) {
      if (seen >= maxEntries) { truncated = true; break; }
      seen += 1;
      const rel = dir.rel === '' ? ent.name : `${dir.rel}/${ent.name}`;
      if (ent.isSymbolicLink()) continue; // never followed
      if (ent.isDirectory()) {
        if (SKIP_WALK_DIRS.has(ent.name)) continue;
        if (dir.depth + 1 > maxDepth) { truncated = true; continue; }
        stack.push({ abs: path.join(dir.abs, ent.name), rel,
          depth: dir.depth + 1 });
        continue;
      }
      if (!ent.isFile() || ent.name !== INSTALL_STATE_BASENAME) continue;
      let file;
      try {
        file = boundedFile(rootAbs, rel, 'ECC install-state');
      } catch (e) {
        ignored.push({ rel, reason: `unsafe-path:${e.code ?? 'ERROR'}` });
        continue;
      }
      if (file.status !== 'file') {
        ignored.push({ rel, reason: file.status });
        continue;
      }
      const parsed = parseJsonFile(file, rel);
      if (!parsed.ok) {
        ignored.push({ rel, reason: parsed.reason });
        continue;
      }
      const shape = eccStateShape(parsed.doc);
      if (!shape.ok) {
        ignored.push({ rel, reason: shape.reason });
        continue;
      }
      states.push({ rel, sha256: file.sha256, bytes: file.bytes,
        marker: shape.marker });
    }
  }
  states.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { states, ignored, truncated, entriesSeen: seen };
}

// Project-wide read-only ECC installation report. Home-level ECC state is
// outside the project authority and is declared, not inspected.
export function diagnoseEccInstallation(projectRoot, {
  maxStates = MAX_STATES, ...discovery
} = {}) {
  const found = discoverEccInstallStates(projectRoot, discovery);
  const selected = found.states.slice(0, maxStates);
  const states = selected.map(
    (s) => diagnoseEccInstallState(projectRoot, s.rel));
  const counts = {
    states: states.length,
    truncated: found.states.length > maxStates,
    operations: 0, insideProject: 0, outsideProject: 0, identical: 0,
    diverged: 0, absent: 0, hashUndeclared: 0, linkOrNonFile: 0,
    unreadable: 0,
  };
  for (const s of states) {
    for (const key of ['operations', 'insideProject', 'outsideProject',
      'identical', 'diverged', 'absent', 'hashUndeclared', 'linkOrNonFile',
      'unreadable']) {
      counts[key] += s.counts[key] ?? 0;
    }
  }
  return Object.freeze({
    format: ECC_INSTALL_STATE_FORMAT,
    authority: 'read-only',
    adoption: 'never',
    homeState: 'not-inspected: outside project authority',
    states,
    ignored: found.ignored,
    truncated: found.truncated || counts.truncated,
    counts,
  });
}

// ---- Governed ECC content in Scopegrain's own planes --------------------

// One provenance file entry, confined to its own bundle directory. A
// tampered provenance pointing outside must never make a later retirement
// delete unrelated files, so confinement is checked here as well.
/**
 * @returns {{ok: boolean, reason?: string, rel?: string, sha256?: string}}
 */
function provenanceFileEntry(rootAbs, bundleAbs, rel, sha) {
  if (typeof rel !== 'string' || rel === '' || typeof sha !== 'string'
      || !SHA.test(sha.toLowerCase())) {
    return { ok: false, reason: 'provenance entry has invalid fields' };
  }
  let abs;
  try {
    abs = resolveInside(rootAbs, rel, 'bundle file');
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  if (!isInside(bundleAbs, abs)) {
    return { ok: false, reason: 'provenance file outside bundle dir' };
  }
  return { ok: true, rel: posixRel(rootAbs, abs), sha256: sha.toLowerCase() };
}

// Every regular file under the bundle dir that provenance does not pin is
// foreign: reported, never retired.
function foreignBundleFiles(rootAbs, bundleAbs, bundleRel, owned, maxEntries) {
  const out = [];
  let count = 0;
  const stack = [{ abs: bundleAbs, rel: bundleRel, depth: 0 }];
  while (stack.length > 0) {
    const dir = stack.pop();
    let listing;
    try {
      listing = readDirBounded(dir.abs, maxEntries);
    } catch (e) {
      out.push({ rel: dir.rel, reason: `unreadable-directory:${e.code ?? 'ERROR'}` });
      continue;
    }
    for (const ent of listing.entries) {
      count += 1;
      if (count > maxEntries) {
        out.push({ rel: dir.rel, reason: 'bundle tree exceeds entry bound' });
        return out;
      }
      const abs = path.join(dir.abs, ent.name);
      const rel = `${dir.rel}/${ent.name}`;
      if (ent.isSymbolicLink()) {
        out.push({ rel, reason: 'link' });
      } else if (ent.isDirectory()) {
        stack.push({ abs, rel, depth: dir.depth + 1 });
      } else if (!ent.isFile()) {
        out.push({ rel, reason: 'non-regular' });
      } else if (!owned.has(rel.toLowerCase())) {
        out.push({ rel, reason: 'not-in-provenance' });
      }
    }
  }
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

/**
 * Detect ECC content that already lives in Scopegrain's own planes and
 * verify it against the ownership manifest (bundle provenance) and the
 * mounted catalog layer. Read-only; a divergence is a CONFLICT reported
 * here, never overwritten or re-registered.
 */
export function detectGovernedEccContent(ctx, {
  bundleId = ECC_BUNDLE_ID, maxEntries = 10000,
} = {}) {
  if (!isPlainObject(ctx) || typeof ctx.projectRoot !== 'string'
      || typeof ctx.configDir !== 'string') {
    throw err('INVALID_VALUE',
      'ctx with projectRoot and configDir is required');
  }
  if (typeof bundleId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(bundleId)) {
    throw err('INVALID_VALUE', 'bundleId must be a safe id');
  }
  const rootAbs = path.resolve(ctx.projectRoot);
  const bundleRel = configRel(ctx, `bundles/${bundleId}`);
  const bundleAbs = resolveInside(rootAbs, bundleRel, 'bundle dir');
  const provRel = `${bundleRel}/provenance.json`;
  const files = [];
  const foreign = [];
  const conflicts = [];
  const issues = [];
  const mounted = [];
  const orphanMounted = [];
  /** @type {any} */
  let provenance = null;

  const provFile = boundedFile(rootAbs, provRel, 'bundle provenance');
  let provDoc = null;
  if (provFile.status === 'absent') {
    // not installed -- but a mounted-catalog entry pointing here would be an
    // orphan, checked below.
  } else if (provFile.status !== 'file') {
    conflicts.push({ path: provRel, code: 'ECC_PROVENANCE_UNREADABLE',
      reason: `provenance is ${provFile.status}` });
  } else {
    const parsed = parseJsonFile(provFile, provRel);
    if (!parsed.ok) {
      conflicts.push({ path: provRel, code: 'ECC_PROVENANCE_MALFORMED',
        reason: `provenance is ${parsed.reason}` });
    } else if (!isPlainObject(parsed.doc)
        || !Array.isArray(parsed.doc.files)) {
      conflicts.push({ path: provRel, code: 'ECC_PROVENANCE_MALFORMED',
        reason: 'provenance has no files[]' });
    } else {
      provDoc = parsed.doc;
      provenance = {
        rel: provRel, sha256: provFile.sha256, bytes: provFile.bytes,
        id: boundedString(parsed.doc.id, 120),
        version: boundedString(parsed.doc.version, 120),
        entries: Array.isArray(parsed.doc.entries)
          ? parsed.doc.entries.length : 0,
        files: parsed.doc.files.length,
      };
      if (provenance.id !== null && provenance.id !== bundleId) {
        conflicts.push({ path: provRel, code: 'ECC_PROVENANCE_ID_MISMATCH',
          reason: `provenance id '${provenance.id}' does not match `
            + `bundle directory '${bundleId}'` });
      }
    }
  }

  // Case-insensitive key (portable comparison) -> the canonical rel as
  // pinned. The pinned rel is what is read: lowercasing a path would point
  // elsewhere on a case-sensitive filesystem.
  const owned = new Map();
  if (provDoc !== null) {
    for (const [i, entry] of provDoc.files.entries()) {
      const e = isPlainObject(entry) ? entry : {};
      const checked = provenanceFileEntry(rootAbs, bundleAbs, e.rel,
        typeof e.sha256 === 'string' ? e.sha256 : '');
      if (!checked.ok) {
        conflicts.push({ path: provRel, code: 'ECC_PROVENANCE_INVALID',
          reason: `files[${i}]: ${checked.reason}` });
        continue;
      }
      const key = checked.rel.toLowerCase();
      if (owned.has(key)) {
        conflicts.push({ path: checked.rel, code: 'ECC_PROVENANCE_DUPLICATE',
          reason: 'duplicate provenance file entry' });
        continue;
      }
      owned.set(key, { rel: checked.rel, sha256: checked.sha256 });
    }
  }
  for (const pin of [...owned.values()].sort(
    (a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
    const disk = boundedFile(rootAbs, pin.rel, 'bundle file');
    let status;
    if (disk.status === 'absent') status = 'missing';
    else if (disk.status === 'not-regular') status = 'link-or-non-file';
    else if (disk.status !== 'file') status = 'unreadable';
    else if (disk.sha256 === pin.sha256) status = 'owned';
    else status = 'diverged';
    files.push({ rel: pin.rel,
      sha256: disk.status === 'file' ? disk.sha256 : null,
      pinnedSha256: pin.sha256,
      bytes: disk.status === 'file' ? disk.bytes : null, status });
    if (status !== 'owned') {
      conflicts.push({ path: pin.rel,
        code: status === 'missing' ? 'ECC_BUNDLE_MISSING'
          : `ECC_BUNDLE_${status.toUpperCase().replace(/-/g, '_')}`,
        reason: status === 'diverged'
          ? 'bundle file diverges from provenance sha256'
          : status === 'missing'
            ? 'bundle file recorded in provenance is missing'
            : `bundle file is ${status}` });
    }
  }
  // Foreign files under the bundle dir: never retired, only reported.
  const bundleSt = lstatOrNull(bundleAbs);
  if (bundleSt && bundleSt.isDirectory() && !bundleSt.isSymbolicLink()) {
    const ownedRels = new Set([...owned.values()].map((p) => p.rel.toLowerCase()));
    ownedRels.add(provRel.toLowerCase());
    foreign.push(...foreignBundleFiles(rootAbs, bundleAbs, bundleRel,
      ownedRels, maxEntries));
    for (const f of foreign) {
      issues.push({ code: 'ECC_FOREIGN_FILE', rel: f.rel,
        message: `not pinned by provenance (${f.reason}); left untouched` });
    }
  } else if (bundleSt) {
    conflicts.push({ path: bundleRel, code: 'ECC_BUNDLE_NOT_DIR',
      reason: 'bundle path is a link or non-directory' });
  }

  // Mounted layer: every entry of this bundle must still match both its
  // mounted pin and the provenance pin. Entries whose bundle is gone are
  // orphans the lifecycle must see before it deletes anything.
  let mountedDoc = null;
  try {
    mountedDoc = loadMounted(ctx);
  } catch (e) {
    conflicts.push({ path: configRel(ctx, 'mounted-catalog.json'),
      code: 'ECC_MOUNTED_MALFORMED', reason: e.message });
  }
  if (mountedDoc !== null) {
    for (const [i, entry] of mountedDoc.entries.entries()) {
      if (!isPlainObject(entry)) {
        conflicts.push({ path: configRel(ctx, 'mounted-catalog.json'),
          code: 'ECC_MOUNTED_MALFORMED', reason: `entries[${i}] is not an object` });
        continue;
      }
      const entryBundle = boundedString(entry.bundle, 80);
      if (entryBundle !== bundleId) continue;
      const key = `${boundedString(entry.kind, 40) ?? '?'}/`
        + `${boundedString(entry.id, 120) ?? '?'}`;
      let fileRel = null;
      try {
        if (typeof entry.path !== 'string' || entry.path === '') {
          throw err('ECC_MOUNTED_PATH_INVALID',
            `mounted entry ${key} has no path`);
        }
        // Mounted entry paths are configDir-relative (mergeMounted reads
        // them under the config dir), never project-relative.
        const mountedRel = ctx.configDir === '.'
          ? entry.path : `${ctx.configDir}/${entry.path}`;
        fileRel = posixRel(rootAbs, resolveInside(rootAbs,
          mountedRel, 'mounted resource'));
      } catch (e) {
        conflicts.push({ path: key, code: 'ECC_MOUNTED_PATH_INVALID',
          reason: e.message });
        continue;
      }
      const pinned = typeof entry.sha256 === 'string'
        && SHA.test(entry.sha256.toLowerCase())
        ? entry.sha256.toLowerCase() : null;
      const disk = boundedFile(rootAbs, fileRel, 'mounted resource');
      const provPin = owned.get(fileRel.toLowerCase())?.sha256 ?? null;
      let status = 'verified';
      if (pinned === null) status = 'unpinned';
      else if (disk.status !== 'file') status = `file-${disk.status}`;
      else if (disk.sha256 !== pinned) status = 'mounted-sha-mismatch';
      else if (provPin !== null && provPin !== pinned) {
        status = 'provenance-sha-mismatch';
      }
      mounted.push({ kind: entry.kind ?? null, id: entry.id ?? null,
        file: fileRel, sha256: pinned, status });
      if (status !== 'verified') {
        conflicts.push({ path: key, code: 'ECC_MOUNTED_CONFLICT',
          reason: `mounted entry ${key}: ${status}` });
      }
    }
  }
  // Orphan mounted entries (this bundle's files gone from disk) are a
  // conflict for the lifecycle, never silently unmounted here.
  if (mountedDoc !== null && provDoc === null) {
    for (const entry of mountedDoc.entries) {
      if (isPlainObject(entry) && entry.bundle === bundleId) {
        orphanMounted.push({ kind: entry.kind ?? null, id: entry.id ?? null,
          file: boundedString(entry.path, MAX_STRING) });
      }
    }
    if (orphanMounted.length > 0) {
      conflicts.push({ path: configRel(ctx, 'mounted-catalog.json'),
        code: 'ECC_MOUNTED_ORPHAN',
        reason: `${orphanMounted.length} mounted entr(ies) reference `
          + `bundle '${bundleId}' with no provenance` });
    }
  }

  const installed = provDoc !== null;
  const counts = {
    files: files.length,
    owned: files.filter((f) => f.status === 'owned').length,
    diverged: files.filter((f) => f.status === 'diverged').length,
    missing: files.filter((f) => f.status === 'missing').length,
    foreign: foreign.length,
    mounted: mounted.length,
    mountedConflicts: mounted.filter((m) => m.status !== 'verified').length,
    orphanMounted: orphanMounted.length,
    conflicts: conflicts.length,
  };
  return Object.freeze({
    bundleId,
    authority: ECC_AUTHORITY,
    installed,
    status: conflicts.length > 0 ? 'conflict'
      : installed ? 'governed' : 'absent',
    provenance,
    files,
    foreign,
    mounted,
    orphanMounted,
    conflicts,
    issues,
    counts,
  });
}

// Single read-only report every lifecycle verb can carry: the governed ECC
// content in the bundle/mounted layers plus any preexisting ECC install-state.
export function eccLifecycleReport(ctx, opts = {}) {
  return Object.freeze({
    authority: ECC_AUTHORITY,
    governed: detectGovernedEccContent(ctx, opts),
    installation: diagnoseEccInstallation(ctx.projectRoot, opts),
  });
}

// One-line warnings shared by init/update so an ECC projection or a foreign
// ECC install-state is never silent. Conflicting content is named per path.
export function eccWarnings(ecc) {
  const out = [];
  const g = ecc.governed;
  if (g.installed) {
    out.push(`ECC content is governed by bundle '${g.bundleId}' `
      + `(${g.counts.owned}/${g.counts.files} files verified, `
      + `${g.counts.mounted} mounted entries); no second registry is created`);
  }
  for (const c of g.conflicts) {
    out.push(`ECC bundle conflict at ${c.path}: ${c.reason}`);
  }
  const n = ecc.installation.states.length;
  if (n > 0) {
    out.push(`preexisting ECC installation state detected in ${n} file(s); `
      + 'diagnosed read-only, never adopted (Scopegrain is the only writer)');
  }
  return out;
}
