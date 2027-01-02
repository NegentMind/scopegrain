// SPDX-License-Identifier: Apache-2.0
// Provenance/integrity audit (task 2ff16064): real repo passes, tampering,
// missing metadata, bundle pin/license drift and the Python packaging guard
// are detected without network or writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  auditResourceProvenance, scanPythonPackageMetadata,
} from '../src/core/provenance.mjs';
import { cleanup, makeTempDir, writeFile, writeJson } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function fixture() {
  const dir = makeTempDir('provenance-audit');
  const content = '# Base rule\n';
  const eccContent = '# ECC skill\n';
  const supportContent = '# Support\n';
  writeFile(dir, 'resources/core/rules/base.md', content);
  writeFile(dir, 'resources/advanced/skills/ecc-skill/SKILL.md', eccContent);
  writeFile(dir, 'resources/advanced/skills/ecc-skill/notes/ref.md',
    supportContent);
  writeJson(dir, 'resources/manifest.json', {
    schemaVersion: 1,
    version: '1.0.0',
    entries: [
      { kind: 'rule', id: 'base', tier: 'core',
        path: 'resources/core/rules/base.md', description: 'Base rule' },
      { kind: 'skill', id: 'ecc-skill', tier: 'advanced',
        path: 'resources/advanced/skills/ecc-skill/SKILL.md',
        description: 'ECC skill' },
    ],
    aliases: [],
  });
  writeJson(dir, 'resources/provenance.json', {
    schemaVersion: 1,
    entries: [
      { kind: 'rule', id: 'base', bundle: 'base', origin: 'scopegrain',
        owner: 'The Negent Mind Authors', license: 'Apache-2.0',
        path: 'resources/core/rules/base.md', sha256: sha(Buffer.from(content)) },
      { kind: 'skill', id: 'ecc-skill', bundle: 'ecc-integration',
        origin: 'ecc', owner: 'Affaan Mustafa / ECC contributors',
        license: 'MIT-ECC-AFFAAN',
        path: 'resources/advanced/skills/ecc-skill/SKILL.md',
        sha256: sha(Buffer.from(eccContent)),
        source: { repository: 'affaan-m/ECC', pinnedSha: 'a'.repeat(40),
          path: 'skills/ecc-skill/SKILL.md', sha256: 'b'.repeat(64) } },
    ],
  });
  writeJson(dir, 'resources/bundles/ecc-integration.json', {
    schemaVersion: 1,
    id: 'ecc-integration',
    title: 'ECC',
    description: 'Optional ECC bundle',
    optional: true,
    source: { repository: 'affaan-m/ECC', pinnedSha: 'a'.repeat(40),
      license: 'MIT-ECC-AFFAAN' },
    owner: 'Affaan Mustafa / ECC contributors',
    license: 'MIT-ECC-AFFAAN',
    counts: { entries: 1, supportFiles: 1 },
    entries: [
      { kind: 'skill', id: 'ecc-skill',
        path: 'resources/advanced/skills/ecc-skill/SKILL.md',
        sha256: sha(Buffer.from(eccContent)),
        sourcePath: 'skills/ecc-skill/SKILL.md',
        sourceSha256: 'b'.repeat(64),
        licenseState: 'incluida',
        supportFiles: [{ rel: 'notes/ref.md',
          sha256: sha(Buffer.from(supportContent)) }] },
    ],
  });
  writeJson(dir, 'provenance/ecc-pin.json', {
    schemaVersion: 1, active: 'a'.repeat(40),
  });
  return dir;
}

test('real repository passes the provenance audit with zero findings', () => {
  const report = auditResourceProvenance({ installRoot: ROOT });
  assert.deepEqual(report.findings, []);
  assert.equal(report.ok, true);
  assert.equal(report.summary.manifestEntries, 731);
  assert.equal(report.summary.provenanceEntries, 731);
  assert.equal(report.summary.bundleEntries, 562);
  assert.equal(report.summary.bundleSupportFiles, 130);
  assert.equal(report.pin.active, '4adeee6732a12d1540f49a4d50a38ce8c97f9a53');
});

test('fixture passes and tampering each layer is reported', () => {
  const dir = fixture();
  try {
    const ok = auditResourceProvenance({ installRoot: dir });
    assert.deepEqual(ok.findings, []);

    // Tamper a base entry: hash mismatch.
    writeFile(dir, 'resources/core/rules/base.md', '# Tampered\n');
    let report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'PROVENANCE_HASH_MISMATCH'
        && f.path === 'resources/core/rules/base.md'));
    writeFile(dir, 'resources/core/rules/base.md', '# Base rule\n');

    // Tamper a bundled support file.
    writeFile(dir, 'resources/advanced/skills/ecc-skill/notes/ref.md',
      '# Changed support\n');
    report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'BUNDLE_SUPPORT_HASH_MISMATCH'
        && f.path === 'resources/advanced/skills/ecc-skill/notes/ref.md'));
    writeFile(dir, 'resources/advanced/skills/ecc-skill/notes/ref.md',
      '# Support\n');

    // Undeclared extra file inside an imported skill dir.
    writeFile(dir, 'resources/advanced/skills/ecc-skill/extra.txt', 'x');
    report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'BUNDLE_UNDECLARED_FILE'));
    fs.rmSync(path.join(dir, 'resources/advanced/skills/ecc-skill/extra.txt'));

    // Pin registry drift from bundle source pin.
    writeJson(dir, 'provenance/ecc-pin.json', {
      schemaVersion: 1, active: 'c'.repeat(40),
    });
    report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some((f) => f.code === 'ECC_PIN_MISMATCH'));
  } finally { cleanup(dir); }
});

test('missing provenance/license fields and malformed bundle fail closed', () => {
  const dir = fixture();
  try {
    const prov = JSON.parse(fs.readFileSync(
      path.join(dir, 'resources/provenance.json'), 'utf8'));
    delete prov.entries[0].license;
    writeJson(dir, 'resources/provenance.json', prov);
    let report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'PROVENANCE_FIELD_MISSING'
        && /missing license/.test(f.message)));

    fs.rmSync(path.join(dir, 'resources/provenance.json'));
    report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'PROVENANCE_DOC_MISSING'));

    writeJson(dir, 'resources/bundles/ecc-integration.json',
      { schemaVersion: 1, id: 'ecc-integration' });
    report = auditResourceProvenance({ installRoot: dir });
    assert.ok(report.findings.some(
      (f) => f.code === 'BUNDLE_MANIFEST_MALFORMED'));
  } finally { cleanup(dir); }
});

test('Python packaging guard detects pyproject without real sources', () => {
  const dir = fixture();
  try {
    assert.deepEqual(scanPythonPackageMetadata({ installRoot: dir }), []);
    writeFile(dir, 'resources/advanced/skills/ecc-skill/scripts/pyproject.toml',
      '[project]\nname = "x"\nversion = "0.1.0"\n'
      + '[project.scripts]\nx = "x.cli:main"\n');
    const findings = scanPythonPackageMetadata({ installRoot: dir });
    assert.ok(findings.some((f) => f.code === 'PYPROJECT_WITHOUT_PYTHON'));
    assert.ok(auditResourceProvenance({ installRoot: dir }).findings
      .some((f) => f.code === 'PYPROJECT_WITHOUT_PYTHON'));

    // With a Python source but missing entry-point module still fails.
    writeFile(dir, 'resources/advanced/skills/ecc-skill/scripts/other.py',
      'x = 1\n');
    const entry = scanPythonPackageMetadata({ installRoot: dir });
    assert.ok(entry.some((f) => f.code === 'PYPROJECT_ENTRY_POINT_MISSING'));
    // With the real module and testpath present it passes.
    writeFile(dir, 'resources/advanced/skills/ecc-skill/scripts/x.py',
      'def main():\n    pass\n');
    writeFile(dir, 'resources/advanced/skills/ecc-skill/scripts/tests/t.py',
      'pass\n');
    writeFile(dir, 'resources/advanced/skills/ecc-skill/scripts/pyproject.toml',
      '[project]\nname = "x"\nversion = "0.1.0"\n'
      + '[project.scripts]\nx = "x:main"\n'
      + '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n');
    assert.deepEqual(scanPythonPackageMetadata({ installRoot: dir }), []);
  } finally { cleanup(dir); }
});

test('real resources tree has no unbacked pyproject.toml metadata', () => {
  assert.deepEqual(scanPythonPackageMetadata({ installRoot: ROOT }), []);
  assert.equal(fs.existsSync(path.join(ROOT,
    'resources/advanced/skills/skill-comply/pyproject.toml')), false);
  assert.equal(fs.existsSync(path.join(ROOT,
    'resources/advanced/skills/taste-application/scripts/pyproject.toml')),
  false);
});
