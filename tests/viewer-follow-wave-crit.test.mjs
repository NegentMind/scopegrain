// SPDX-License-Identifier: Apache-2.0
// Crit adapter disposition (task 79c53287, ADR 0009): the module lives
// under src/experimental with a recorded ADR, has no production importer,
// and doctor stays coherent when discipline breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectExperimentalModules } from '../src/core/doctor.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MODULE_REL = 'src/experimental/crit-adapter.mjs';

test('crit-adapter disposition: experimental module, ADR recorded, no production importers', () => {
  assert.equal(fs.existsSync(path.join(ROOT, MODULE_REL)), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'core', 'crit-adapter.mjs')),
    false, 'the old core path must not remain as a duplicate/orphan');
  const adrPath = path.join(ROOT, 'docs', 'adr', '0009-crit-adapter-experimental.md');
  const adr = fs.readFileSync(adrPath, 'utf8');
  assert.match(adr, /Status: accepted/);
  assert.ok(adr.includes(MODULE_REL));
  const index = fs.readFileSync(
    path.join(ROOT, 'docs', 'adr', 'README.md'), 'utf8');
  assert.match(index, /\[0009\]\(0009-crit-adapter-experimental\.md\)/);

  const report = inspectExperimentalModules(ROOT);
  assert.equal(report.ok, true, report.detail);
  assert.deepEqual(report.modules, [MODULE_REL]);
  assert.deepEqual(report.missingAdr, []);
  assert.deepEqual(report.productionImporters, []);
});

test('inspectExperimentalModules fails closed on missing ADR or production import', () => {
  const dir = makeTempDir('experimental-modules');
  try {
    writeFile(dir, 'src/experimental/demo.mjs', 'export const x = 1;\n');
    writeFile(dir, 'src/core/prod.mjs',
      "import { x } from '../experimental/demo.mjs';\nexport default x;\n");
    let report = inspectExperimentalModules(dir);
    assert.equal(report.ok, false);
    assert.deepEqual(report.modules, ['src/experimental/demo.mjs']);
    assert.deepEqual(report.missingAdr, ['src/experimental/demo.mjs']);
    assert.ok(report.productionImporters.some(
      (entry) => entry.startsWith('src/core/prod.mjs -> ')));

    writeFile(dir, 'docs/adr/0001-demo.md',
      '# ADR 0001\n\nRecords src/experimental/demo.mjs.\n');
    report = inspectExperimentalModules(dir);
    assert.equal(report.ok, false);
    assert.deepEqual(report.missingAdr, []);

    writeFile(dir, 'src/core/prod.mjs', 'export const y = 2;\n');
    report = inspectExperimentalModules(dir);
    assert.equal(report.ok, true, report.detail);
    assert.deepEqual(report.productionImporters, []);
  } finally {
    cleanup(dir);
  }
});

test('doctor reports the experimental-modules check', () => {
  const source = fs.readFileSync(
    path.join(ROOT, 'src', 'core', 'doctor.mjs'), 'utf8');
  assert.match(source, /push\('experimental-modules'/);
  assert.match(source, /inspectExperimentalModules\(installRoot\)/);
});
