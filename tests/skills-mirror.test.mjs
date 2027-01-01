// SPDX-License-Identifier: Apache-2.0
// Deterministic tests for the skills mirror generator (option B artifact,
// local only: no network, no publication).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildMirror, inspectCoreSkills, writeMirror,
} from '../scripts/build-skills-mirror.mjs';
import { cleanup, makeTempDir, writeFile, writeJson } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('curated set selects only portable core skills', () => {
  const { selected, excluded, invalid } = inspectCoreSkills(ROOT);
  assert.deepEqual(invalid, []);
  assert.equal(selected.length, 15);
  assert.equal(excluded.length, 14);
  const ids = selected.map((skill) => skill.id);
  for (const expected of ['code-review-and-quality', 'systematic-debugging',
    'test-driven-development', 'documentation-and-adrs', 'security-and-hardening']) {
    assert.ok(ids.includes(expected), `missing portable skill ${expected}`);
  }
  for (const excludedId of ['project-onboarding', 'unified-review', 'contract-execution']) {
    assert.ok(!ids.includes(excludedId), `coupled skill leaked: ${excludedId}`);
    assert.ok(excluded.some((entry) => entry.id === excludedId));
  }
  for (const skill of selected) {
    assert.doesNotMatch(skill.source, /scopegrain|resources\/(?:core|advanced|experimental|references|rules|commands|skills)\b/i);
    assert.match(skill.mirrored, /^---\n/);
    assert.match(skill.mirrored, /^license: Apache-2\.0$/m);
    assert.doesNotMatch(skill.mirrored, /scopegrain/i);
  }
});

test('buildMirror emits a complete deterministic mirror tree', () => {
  const first = buildMirror({ root: ROOT, version: '0.3.0' });
  const second = buildMirror({ root: ROOT, version: '0.3.0' });
  assert.deepEqual([...first.files.keys()], [...second.files.keys()]);
  for (const [rel, content] of first.files.entries()) {
    const other = second.files.get(rel);
    if (Buffer.isBuffer(content)) assert.ok(content.equals(other), rel);
    else assert.equal(content, other, rel);
  }
  assert.equal(first.skills.length, 15);
  for (const skill of first.skills) {
    assert.ok(first.files.has(`skills/${skill.id}/SKILL.md`));
  }
  assert.ok(first.files.has('skills/discernment-nudge/LICENSE.txt'));
  for (const rel of ['README.md', 'LICENSE', 'NOTICE', 'AUTHORS',
    'scripts/validate-skills.mjs', '.github/workflows/validate.yml', '.gitignore']) {
    assert.ok(first.files.has(rel), `missing mirror file ${rel}`);
  }
  const readme = first.files.get('README.md');
  assert.match(readme, /package version 0\.3\.0/);
  assert.match(readme, /npx skills add NegentMind\/scopegrain-skills/);
  for (const skill of first.skills) {
    assert.match(readme, new RegExp(`\`${skill.id}\``));
  }
  assert.doesNotMatch(readme, /project-onboarding/);
  assert.ok(![...first.files.keys()].some((rel) => rel.includes('advanced')));
});

test('generated mirror validator passes and rejects license removal', () => {
  const dir = makeTempDir('skills-mirror');
  try {
    const result = buildMirror({ root: ROOT, version: '0.3.0' });
    const out = path.join(dir, 'mirror');
    writeMirror(result.files, out, dir);
    const validator = path.join(out, 'scripts', 'validate-skills.mjs');
    const ok = spawnSync(process.execPath, [validator], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /skills mirror ok: 15 skills/);
    assert.match(fs.readFileSync(path.join(out, 'skills', 'systematic-debugging', 'SKILL.md'), 'utf8'),
      /^license: Apache-2\.0$/m);

    const target = path.join(out, 'skills', 'systematic-debugging', 'SKILL.md');
    const content = fs.readFileSync(target, 'utf8').replace('license: Apache-2.0\n', '');
    fs.writeFileSync(target, content);
    const bad = spawnSync(process.execPath, [validator], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /license must be Apache-2\.0/);
  } finally { cleanup(dir); }
});

test('CLI --check and --out work without touching the repository', () => {
  const check = spawnSync(process.execPath,
    [path.join(ROOT, 'scripts', 'build-skills-mirror.mjs'), '--check'],
    { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /15 portable core skills, 14 excluded/);

  const dir = makeTempDir('skills-mirror-cli');
  try {
    const out = path.join(dir, 'out');
    const run = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'build-skills-mirror.mjs'),
      '--out', out, '--version', '9.9.9',
    ], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /15 skills, 14 excluded, version 9\.9\.9/);
    assert.match(fs.readFileSync(path.join(out, 'README.md'), 'utf8'), /package version 9\.9\.9/);
  } finally { cleanup(dir); }
});

test('invalid or coupled fixture skills are rejected/classified', () => {
  const dir = makeTempDir('skills-mirror-fixture');
  try {
    writeJson(dir, 'package.json', { name: 'fixture', version: '1.0.0' });
    writeFile(dir, 'resources/core/skills/portable/SKILL.md',
      '---\nname: portable\ndescription: Portable skill\n---\n# Portable\n');
    writeFile(dir, 'resources/core/skills/coupled/SKILL.md',
      '---\nname: coupled\ndescription: Coupled skill\n---\n\nRun `scopegrain doctor`.\n');
    writeFile(dir, 'resources/core/skills/bad/SKILL.md',
      '---\nname: wrong\ndescription: Bad name\n---\n# Bad\n');
    const inspected = inspectCoreSkills(dir);
    assert.deepEqual(inspected.selected.map((skill) => skill.id), ['portable']);
    assert.deepEqual(inspected.excluded.map((entry) => entry.id), ['coupled']);
    assert.equal(inspected.invalid.length, 1);
    assert.match(inspected.invalid[0], /does not match directory/);
    assert.throws(() => buildMirror({ root: dir }), /invalid core skill input/);
  } finally { cleanup(dir); }
});

test('runbook and eval document option B/C preparation and limits', () => {
  const runbook = fs.readFileSync(
    path.join(ROOT, 'docs', 'internal', 'distribution-runbook.md'), 'utf8');
  assert.match(runbook, /Opcion B/);
  assert.match(runbook, /Opcion C/);
  assert.match(runbook, /15 de 29 core/);
  assert.match(runbook, /no ejecutado|no se ha ejecutado/i);
  assert.match(runbook, /mcp-publisher/);
  assert.match(runbook, /awesome-opencode/);
  assert.match(runbook, /server\.json/);
  const evalDoc = fs.readFileSync(
    path.join(ROOT, 'docs', 'internal', 'skills-distribution-eval.md'), 'utf8');
  assert.match(evalDoc, /6\. Estado verificado 2026-12-31/);
  assert.match(evalDoc, /scripts\/build-skills-mirror\.mjs/);
  assert.match(evalDoc, /316/);
});
