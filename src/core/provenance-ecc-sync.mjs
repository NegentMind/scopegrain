// SPDX-License-Identifier: Apache-2.0
// ECC re-pin/sync rehearsal tooling (task 7abeed09). Offline only: two
// local snapshot trees and two 40-hex pins are compared, changed paths are
// audited (license closed lists, secrets, executable/nature/supply-chain),
// the converter is re-run on the new pin and a reversible pin state is
// staged in a disposable target directory.
//
// No network, no automatic upstream update, no host activation, no
// execution of snapshot content.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { err } from './errors.mjs';
import { lstatOrNull, readFileLimited } from './fsx.mjs';
import { classifyEccNature, convertEccSnapshot, eccLicenseState } from './ecc-converter.mjs';
import { secretPatternTag } from './secret-patterns.mjs';

export const ECC_SYNC_SCHEMA = 1;
const PIN_RE = /^[0-9a-f]{40}$/;
const MAX_FILES = 20000;
const MAX_FILE_BYTES = 1024 * 1024;
const EXEC_EXT = /\.(?:c?js|mjs|ts|tsx|jsx|py|rb|sh|bash|ps1|psm1|bat|cmd|rs|go|swift|lua|php|pl|exe|dll|so|dylib|jar)$/i;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function assertPin(pin, label) {
  if (typeof pin !== 'string' || !PIN_RE.test(pin)) {
    throw err('INVALID_VALUE', `${label} must be a 40-hex commit SHA`);
  }
}

function assertRoot(root, label) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw err('INVALID_VALUE', `${label} directory is required`);
  }
  const abs = path.resolve(root);
  const st = lstatOrNull(abs);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    throw err('INVALID_VALUE', `${label} must be a real directory: ${root}`);
  }
  return abs;
}

// Bounded deterministic snapshot inventory (regular files only; symlinks
// are skipped and reported).
export function hashSnapshotTree(root) {
  const abs = assertRoot(root, 'snapshot');
  const files = new Map();
  const skippedLinks = [];
  let visited = 0;
  const walk = (dirAbs, rel) => {
    const names = fs.readdirSync(dirAbs)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const childAbs = path.join(dirAbs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      const st = lstatOrNull(childAbs);
      if (!st) continue;
      if (st.isSymbolicLink()) { skippedLinks.push(childRel); continue; }
      if (st.isDirectory()) { walk(childAbs, childRel); continue; }
      if (!st.isFile()) continue;
      visited += 1;
      if (visited > MAX_FILES) {
        throw err('ECC_SNAPSHOT_TOO_LARGE',
          `snapshot exceeds ${MAX_FILES} files`);
      }
      const read = readFileLimited(childAbs, MAX_FILE_BYTES);
      if (read.exceeded) {
        throw err('ECC_FILE_TOO_LARGE',
          `${childRel} exceeds ${MAX_FILE_BYTES} bytes`);
      }
      files.set(childRel, {
        sha256: sha256(read.content),
        bytes: read.size,
      });
    }
  };
  walk(abs, '');
  return { root: abs, files, skippedLinks };
}

export function diffSnapshots(oldRoot, newRoot) {
  const before = hashSnapshotTree(oldRoot);
  const after = hashSnapshotTree(newRoot);
  const added = [];
  const removed = [];
  const changed = [];
  for (const [rel, meta] of after.files) {
    const prev = before.files.get(rel);
    if (!prev) added.push({ path: rel, sha256: meta.sha256, bytes: meta.bytes });
    else if (prev.sha256 !== meta.sha256) {
      changed.push({
        path: rel, beforeSha256: prev.sha256,
        sha256: meta.sha256, bytes: meta.bytes,
      });
    }
  }
  for (const [rel, meta] of before.files) {
    if (!after.files.has(rel)) {
      removed.push({ path: rel, sha256: meta.sha256, bytes: meta.bytes });
    }
  }
  return {
    before, after, added, removed, changed,
    summary: {
      beforeFiles: before.files.size,
      afterFiles: after.files.size,
      added: added.length,
      removed: removed.length,
      changed: changed.length,
    },
  };
}

// Re-audit only what changed: license closed lists, secret gate, executable
// payload / nature, and supply-chain-sensitive extensions.
export function auditChangedPaths({ diff }) {
  const afterRoot = diff.after.root;
  const findings = [];
  const changedRels = [
    ...diff.added.map((x) => ({ path: x.path, kind: 'added' })),
    ...diff.changed.map((x) => ({ path: x.path, kind: 'changed' })),
  ];
  for (const item of changedRels) {
    const rel = item.path;
    const licenseState = eccLicenseState(rel);
    if (licenseState === 'excluida') {
      findings.push({
        code: 'ECC_LICENSE_EXCLUDED', path: rel, severity: 'blocker',
        message: 'changed path is in the 558 excluded license list',
      });
    } else if (licenseState === 'incluida-condicionada-NOTICE') {
      findings.push({
        code: 'ECC_LICENSE_CONDITIONED', path: rel, severity: 'warning',
        message: 'changed path is conditioned on a NOTICE row',
      });
    }
    if (EXEC_EXT.test(rel)) {
      findings.push({
        code: 'ECC_EXECUTABLE_EXTENSION', path: rel, severity: 'blocker',
        message: 'changed path has an executable/supply-chain-sensitive extension',
      });
    }
    const abs = path.join(afterRoot, ...rel.split('/'));
    const st = lstatOrNull(abs);
    if (st && st.isFile()) {
      const read = readFileLimited(abs, MAX_FILE_BYTES);
      if (!read.exceeded) {
        const bytes = read.content;
        const text = bytes.toString('utf8');
        const tag = secretPatternTag(text, rel);
        if (tag !== null) {
          findings.push({
            code: 'ECC_SECRET_PATTERN', path: rel, severity: 'blocker',
            message: `secret gate matched ${tag}`,
          });
        }
        if (bytes.subarray(0, 2).equals(Buffer.from('#!'))) {
          findings.push({
            code: 'ECC_SHEBANG_PAYLOAD', path: rel, severity: 'blocker',
            message: 'changed file starts with a shebang (executable payload)',
          });
        }
        if (rel.endsWith('.md') || rel.endsWith('.json')) {
          const nature = classifyEccNature(rel);
          if (nature !== 'declarativo') {
            findings.push({
              code: 'ECC_NON_DECLARATIVE_NATURE', path: rel,
              severity: 'blocker',
              message: `changed path classifies as '${nature}', not declarative`,
            });
          }
          if (/\{\{/u.test(text)) {
            findings.push({
              code: 'ECC_UNRESOLVED_PLACEHOLDER', path: rel,
              severity: 'warning',
              message: 'changed path still contains {{ placeholders',
            });
          }
        }
      }
    }
  }
  findings.sort((a, b) => (
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const blockers = findings.filter((f) => f.severity === 'blocker').length;
  return {
    ok: blockers === 0,
    blockers,
    warnings: findings.length - blockers,
    changedPaths: changedRels.length,
    findings,
  };
}

function stableEntryView(plan) {
  const entries = (plan.entries ?? []).map((e) => ({
    kind: e.kind, id: e.id, path: e.path, sha256: e.sha256,
  })).sort((a, b) => {
    const ka = `${a.kind}/${a.id}`;
    const kb = `${b.kind}/${b.id}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return { entries, counts: plan.counts ?? null, source: plan.source ?? null };
}

export function diffConvertedPlans(previous, next) {
  const prevMap = new Map((previous.entries ?? []).map(
    (e) => [`${e.kind}/${e.id}`, e]));
  const nextMap = new Map((next.entries ?? []).map(
    (e) => [`${e.kind}/${e.id}`, e]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [key, e] of nextMap) {
    const prev = prevMap.get(key);
    if (!prev) added.push(key);
    else if (prev.sha256 !== e.sha256 || prev.path !== e.path) changed.push(key);
  }
  for (const key of prevMap.keys()) {
    if (!nextMap.has(key)) removed.push(key);
  }
  added.sort();
  removed.sort();
  changed.sort();
  return { added, removed, changed };
}

// Pure sync plan: diff + changed-only audit + converter on the new pin.
/**
 * @param {{ oldSnapshot?: string, newSnapshot?: string, oldPin?: string,
 *   newPin?: string, catalog?: any, convertedOnNew?: any,
 *   convertedOnOld?: any }} [options]
 */
export function planEccResync({
  oldSnapshot, newSnapshot, oldPin, newPin, catalog = null,
  convertedOnNew = null, convertedOnOld = null,
} = {}) {
  assertPin(oldPin, 'oldPin');
  assertPin(newPin, 'newPin');
  if (oldPin === newPin) {
    throw err('INVALID_VALUE', 'oldPin and newPin must differ for a re-pin');
  }
  const diff = diffSnapshots(oldSnapshot, newSnapshot);
  const audit = auditChangedPaths({ diff });
  const nextConverted = convertedOnNew ?? convertEccSnapshot({
    sourceRoot: newSnapshot,
    catalog: catalog ?? { entries: [], aliases: [] },
    pinnedSha: newPin,
    noticeGroups: [],
  });
  const previousConverted = convertedOnOld ?? convertEccSnapshot({
    sourceRoot: oldSnapshot,
    catalog: catalog ?? { entries: [], aliases: [] },
    pinnedSha: oldPin,
    noticeGroups: [],
  });
  const entryDiff = previousConverted
    ? diffConvertedPlans(previousConverted, nextConverted)
    : { added: nextConverted.entries.map((e) => `${e.kind}/${e.id}`).sort(),
      removed: [], changed: [] };
  return {
    schemaVersion: ECC_SYNC_SCHEMA,
    oldPin,
    newPin,
    diff: diff.summary,
    diffDetail: {
      added: diff.added, removed: diff.removed, changed: diff.changed,
    },
    audit,
    entries: {
      count: nextConverted.entries.length,
      diff: entryDiff,
      converted: stableEntryView(nextConverted),
    },
    ok: audit.ok,
  };
}

function writeJsonAbs(abs, doc) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(doc, null, 2)}\n`);
}

function copyTree(srcAbs, destAbs) {
  fs.mkdirSync(destAbs, { recursive: true });
  for (const ent of fs.readdirSync(srcAbs, { withFileTypes: true })) {
    const src = path.join(srcAbs, ent.name);
    const dest = path.join(destAbs, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) copyTree(src, dest);
    else if (ent.isFile()) fs.copyFileSync(src, dest);
  }
}

function removeTree(abs) {
  if (!fs.existsSync(abs)) return;
  fs.rmSync(abs, { recursive: true, force: true });
}

function treeDigest(rootAbs) {
  const files = hashSnapshotTree(rootAbs).files;
  const pairs = [...files.entries()]
    .map(([rel, meta]) => `${rel}:${meta.sha256}`)
    .sort();
  return sha256(Buffer.from(pairs.join('\n'), 'utf8'));
}

// Apply a sync into a disposable target directory with a verified rollback
// snapshot. The target holds only sync state (pin, plan, previous backup),
// never ECC content execution; rollback restores the exact prior bytes.
/**
 * @param {{ oldSnapshot?: string, newSnapshot?: string, oldPin?: string,
 *   newPin?: string, targetDir?: string, catalog?: any,
 *   convertedOnOld?: any }} [options]
 */
export function applyEccResync({
  oldSnapshot, newSnapshot, oldPin, newPin, targetDir, catalog = null,
  convertedOnOld = null,
} = {}) {
  if (typeof targetDir !== 'string' || targetDir.trim() === '') {
    throw err('INVALID_VALUE', 'targetDir is required for apply');
  }
  const targetAbs = path.resolve(targetDir);
  const plan = planEccResync({
    oldSnapshot, newSnapshot, oldPin, newPin, catalog, convertedOnOld,
  });
  if (!plan.ok) {
    return { mode: 'apply', applied: false, rolledBack: false, plan,
      reason: 'audit-blockers' };
  }
  const stateAbs = path.join(targetAbs, 'state');
  const backupAbs = path.join(targetAbs, 'backup');
  const existing = lstatOrNull(stateAbs);
  if (existing !== null && (!existing.isDirectory() || existing.isSymbolicLink())) {
    throw err('INVALID_PATH', 'target state path must be a real directory');
  }
  if (existing !== null) {
    removeTree(backupAbs);
    copyTree(stateAbs, backupAbs);
  } else {
    fs.mkdirSync(targetAbs, { recursive: true });
    writeJsonAbs(path.join(stateAbs, 'pin.json'), {
      schemaVersion: 1, active: oldPin, rollback: null,
    });
    fs.mkdirSync(backupAbs, { recursive: true });
    writeJsonAbs(path.join(backupAbs, 'pin.json'), {
      schemaVersion: 1, active: oldPin, rollback: null,
    });
  }
  const beforeDigest = treeDigest(stateAbs);
  writeJsonAbs(path.join(stateAbs, 'pin.json'), {
    schemaVersion: ECC_SYNC_SCHEMA,
    active: newPin,
    rollback: oldPin,
  });
  writeJsonAbs(path.join(stateAbs, 'last-sync.json'), plan);
  const afterDigest = treeDigest(stateAbs);
  return {
    mode: 'apply',
    applied: true,
    rolledBack: false,
    target: targetAbs,
    beforeDigest,
    afterDigest,
    backupDigest: treeDigest(backupAbs),
    plan,
  };
}

/**
 * @param {{ targetDir?: string }} [options]
 */
export function rollbackEccResync({ targetDir } = {}) {
  if (typeof targetDir !== 'string' || targetDir.trim() === '') {
    throw err('INVALID_VALUE', 'targetDir is required for rollback');
  }
  const targetAbs = path.resolve(targetDir);
  const stateAbs = path.join(targetAbs, 'state');
  const backupAbs = path.join(targetAbs, 'backup');
  if (!fs.existsSync(backupAbs)) {
    throw err('NOT_FOUND', 'no backup state to roll back to');
  }
  const backupDigest = treeDigest(backupAbs);
  removeTree(stateAbs);
  copyTree(backupAbs, stateAbs);
  const restoredDigest = treeDigest(stateAbs);
  return {
    mode: 'rollback',
    rolledBack: true,
    target: targetAbs,
    restoredDigest,
    backupDigest,
    ok: restoredDigest === backupDigest,
  };
}
