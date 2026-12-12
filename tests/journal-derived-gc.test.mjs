// SPDX-License-Identifier: Apache-2.0
// Derived-artifact retention / GC (task 290, audit-2026-12), under the
// closed design of tasks 444/427:
// - the records journal is NEVER deleted by configuration (compaction
//   archives intact; verify keeps passing) — GC here never enumerates
//   operations, snapshots, worklogs or checkpoints;
// - retention bands that purge (task 427) govern derived telemetry only;
//   this lane governs DERIVED local artifacts: the regenerable state
//   caches, SIEM export copies and orphaned harness staging temps;
// - defaults are disabled (null TTLs): with no derivedGc policy nothing
//   is eligible, exactly the historical behaviour;
// - a malformed derivedGc block fails closed in the policy loader
//   (POLICY_MALFORMED) before anything is previewed for apply or deleted:
//   invalid config has zero effects;
// - legal hold: GC never touches an operation, held or not; a held
//   operation's bytes are byte-identical after a GC pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { loadLimits, resetPolicyCaches } from '../src/core/policy.mjs';
import {
  applyJournaledCreation, gcDerivedArtifacts, getJournalOperation,
  placeJournalLegalHold, previewDerivedGc,
} from '../src/core/journal.mjs';
import {
  createJournalCheckpoint, verifyJournalIntegrity,
} from '../src/core/integrity/checkpoints.mjs';
import { validateDerivedGcPolicy } from '../src/core/journal/retention.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import { VALID_ANSWERS, cleanup, makeTempDir, writeJson } from './helpers.mjs';

const REAL_LIMITS = fileURLToPath(
  new URL('../policy/operation-limits.json', import.meta.url));
const NOW = '2026-02-15T00:00:00.000Z';
const DAY_MS = 86400000;
const OLD = new Date(Date.parse(NOW) - 40 * DAY_MS);
const YOUNG = new Date(Date.parse(NOW) - 1 * DAY_MS);
const FUTURE = new Date(Date.parse(NOW) + 10 * DAY_MS);

function fixture() {
  const dir = makeTempDir('journal-derived-gc');
  writeJson(dir, '.scopegrain/config.json', createConfig(dir, VALID_ANSWERS, {}));
  writeJson(dir, '.scopegrain/vantadb.json', { schemaVersion: 1 });
  const ctx = resolveContext({ project: dir, config: '.scopegrain/config.json' });
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  const state = path.join(dir, '.scopegrain/state');
  return {
    dir, ctx, a, b,
    bound: bindWorkspace(ctx, { areaIds: [a, b] }),
    state,
    journal: path.join(state, 'journal'),
    cache: path.join(state, 'cache'),
    integrity: path.join(state, 'integrity'),
  };
}

function plant(f, rel, content, mtime) {
  const abs = path.join(f.dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  if (mtime) fs.utimesSync(abs, mtime, mtime);
  return abs;
}

function tree(dir) {
  const result = {};
  const visit = (abs, rel = '') => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[name] = 'directory';
        visit(path.join(abs, entry.name), name);
      } else {
        result[name] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  };
  visit(dir);
  return result;
}

// Same openSync seam as journal-retention.test.mjs: production journal
// code reads loadLimits() with no policyDir, so the mutated canonical
// copy is substituted at the read seam.
function withLimitsOverride(mutate, fn) {
  const dir = makeTempDir('journal-derived-gc-limits');
  const fixtureFile = path.join(dir, 'operation-limits.json');
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  mutate(doc);
  fs.writeFileSync(fixtureFile, JSON.stringify(doc));
  const open = fs.openSync;
  try {
    fs.openSync = function (file, flags, ...args) {
      return open.call(this,
        String(file).endsWith(`${path.sep}policy${path.sep}operation-limits.json`)
          ? fixtureFile : file,
        flags, ...args);
    };
    resetPolicyCaches();
    return fn();
  } finally {
    fs.openSync = open;
    resetPolicyCaches();
    cleanup(dir);
  }
}

const GC_POLICY = {
  structureCacheTtlDays: 30,
  siemExportTtlDays: 30,
  orphanTempTtlDays: 7,
};

test('canonical derivedGc defaults are disabled (all null), absence tolerated', () => {
  resetPolicyCaches();
  assert.deepEqual(loadLimits().derivedGc, {
    structureCacheTtlDays: null,
    siemExportTtlDays: null,
    orphanTempTtlDays: null,
  });
  assert.deepEqual(validateDerivedGcPolicy(undefined), {
    structureCacheTtlDays: null,
    siemExportTtlDays: null,
    orphanTempTtlDays: null,
  });
});

test('operation-limits derivedGc is closed and fails closed typed', () => {
  const dir = makeTempDir('journal-derived-gc-policy');
  const policyDir = path.join(dir, 'policy');
  fs.mkdirSync(policyDir, { recursive: true });
  const doc = JSON.parse(fs.readFileSync(REAL_LIMITS, 'utf8'));
  const write = (mut) => {
    const d = JSON.parse(JSON.stringify(doc));
    mut(d);
    fs.writeFileSync(path.join(policyDir, 'operation-limits.json'),
      JSON.stringify(d));
    resetPolicyCaches();
  };
  try {
    write((d) => { delete d.derivedGc; });
    assert.equal(loadLimits({ policyDir }).derivedGc, undefined,
      'absent derivedGc stays a supported legacy shape');
    write((d) => { d.derivedGc = { structureCacheTtlDays: 0 }; });
    assert.equal(loadLimits({ policyDir }).derivedGc.structureCacheTtlDays, 0);
    for (const bad of [
      { structureCacheTtlDays: -1 },
      { siemExportTtlDays: 1.5 },
      { orphanTempTtlDays: '7' },
      { orphanTempTtlDays: true },
      { unknownKey: 1 },
      [],
      'garbage',
      null,
    ]) {
      write((d) => { d.derivedGc = bad; });
      assert.throws(() => loadLimits({ policyDir }),
        (e) => e.code === 'POLICY_MALFORMED',
        `derivedGc ${JSON.stringify(bad)} must fail closed`);
    }
    resetPolicyCaches();
    assert.equal(loadLimits().derivedGc.structureCacheTtlDays, null);
  } finally {
    resetPolicyCaches();
    cleanup(dir);
  }
});

test('GC deletes only aged derived artifacts; records, keys and held ops untouched', () => {
  const f = fixture();
  try {
    const r = applyJournaledCreation(f.bound, [{
      sourceKind: 'task', recordId: 'held-item', sourceRevision: 0,
      areaIds: [f.a], file: { rel: 'records/held-item', content: 'evidence' },
    }]);
    assert.equal(r.status, 'committed');
    placeJournalLegalHold(f.bound, r.operationId, {
      owner: 'owner', reference: 'case-290', reason: 'preserve evidence' });
    createJournalCheckpoint(f.bound);

    // Derived artifacts: aged vs young vs future-dated.
    plant(f, '.scopegrain/state/cache/structure-index.json', '{}', OLD);
    plant(f, '.scopegrain/state/cache/structure-status.json', '{}', OLD);
    plant(f, '.scopegrain/state/cache/catalog-fingerprint.json', '{}', YOUNG);
    plant(f, '.scopegrain/state/cache/future-cache.json', '{}', FUTURE);
    plant(f, '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.jsonl', 'SIEM', OLD);
    plant(f, '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.cef', 'CEF', YOUNG);
    plant(f, '.scopegrain/state/integrity/journal-ed25519.key', 'KEY-MATERIAL', OLD);
    plant(f, '.scopegrain/state/journal/.head-01234567-89ab-cdef-0123-456789abcdef.tmp', 'tmp', OLD);
    plant(f, '.scopegrain/state/journal/.intent-x.tmp', 'tmp', OLD);
    plant(f, '.scopegrain/state/cache/structure-index.json.tmp-4242', 'tmp', OLD);
    const before = tree(f.dir);

    withLimitsOverride((doc) => { doc.derivedGc = GC_POLICY; }, () => {
      // Preview is read-only and exact about the candidate set.
      const preview = previewDerivedGc(f.bound, { now: NOW });
      assert.equal(preview.applied, false);
      assert.deepEqual(preview.eligible.structureCache.map((e) => e.rel).sort(), [
        '.scopegrain/state/cache/structure-index.json',
        '.scopegrain/state/cache/structure-status.json',
      ]);
      assert.deepEqual(preview.eligible.siemExport.map((e) => e.rel), [
        '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.jsonl',
      ]);
      assert.equal(preview.eligible.orphanTemp.length, 3);
      assert.ok(preview.eligible.orphanTemp.every((e) => e.bytes > 0));
      assert.deepEqual(tree(f.dir), before, 'preview mutates nothing');

      const out = gcDerivedArtifacts(f.bound, { now: NOW, apply: true });
      assert.equal(out.applied, true);
      assert.equal(out.deleted.structureCache.length, 2);
      assert.equal(out.deleted.siemExport.length, 1);
      assert.equal(out.deleted.orphanTemp.length, 3);
      assert.deepEqual(out.failed, []);
    });

    // Deleted set is exactly the aged derived artifacts; everything else
    // — records, snapshots, checkpoints, signing keys, young/future
    // derived files and the held operation — is byte-identical.
    const expectedGone = new Set([
      '.scopegrain/state/cache/structure-index.json',
      '.scopegrain/state/cache/structure-status.json',
      '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.jsonl',
      '.scopegrain/state/journal/.head-01234567-89ab-cdef-0123-456789abcdef.tmp',
      '.scopegrain/state/journal/.intent-x.tmp',
      '.scopegrain/state/cache/structure-index.json.tmp-4242',
    ]);
    const after = tree(f.dir);
    for (const [rel, value] of Object.entries(before)) {
      const osRel = rel.split('/').join(path.sep);
      if (expectedGone.has(rel)) {
        assert.equal(after[rel], undefined, `${rel} deleted`);
      } else {
        assert.deepEqual(after[rel], value, `${rel} untouched (${osRel})`);
      }
    }
    assert.equal(getJournalOperation(f.bound, r.operationId).state, 'committed');
    const verify = verifyJournalIntegrity(f.bound);
    assert.equal(verify.ok, true, 'journal verify still green after GC');
  } finally { cleanup(f.dir); }
});

test('without derivedGc policy (null TTLs) nothing is eligible, however old', () => {
  const f = fixture();
  try {
    plant(f, '.scopegrain/state/cache/structure-index.json', '{}', OLD);
    plant(f, '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.jsonl', 'SIEM', OLD);
    plant(f, '.scopegrain/state/journal/.head-x.tmp', 'tmp', OLD);
    const before = tree(f.dir);
    const preview = previewDerivedGc(f.bound, { now: NOW });
    assert.equal(preview.eligible.structureCache.length, 0);
    assert.equal(preview.eligible.siemExport.length, 0);
    assert.equal(preview.eligible.orphanTemp.length, 0);
    const out = gcDerivedArtifacts(f.bound, { now: NOW, apply: true });
    assert.equal(out.deleted.structureCache.length, 0);
    assert.deepEqual(tree(f.dir), before);
  } finally { cleanup(f.dir); }
});

test('invalid derivedGc config fails typed on preview and apply with zero effects', () => {
  const f = fixture();
  try {
    plant(f, '.scopegrain/state/cache/structure-index.json', '{}', OLD);
    plant(f, '.scopegrain/state/integrity/siem-0-9-0123456789abcdef.jsonl', 'SIEM', OLD);
    const before = tree(f.dir);
    withLimitsOverride((doc) => { doc.derivedGc = { orphanTempTtlDays: -1 }; }, () => {
      assert.throws(() => previewDerivedGc(f.bound, { now: NOW }),
        (e) => e.code === 'POLICY_MALFORMED');
      assert.throws(() => gcDerivedArtifacts(f.bound, { now: NOW, apply: true }),
        (e) => e.code === 'POLICY_MALFORMED');
    });
    assert.deepEqual(tree(f.dir), before,
      'a malformed derivedGc policy mutates nothing');
  } finally { cleanup(f.dir); }
});
