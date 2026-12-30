// SPDX-License-Identifier: Apache-2.0
// Shared tarball validation module used by verify.yml and release.yml.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FORBIDDEN_ENTRIES, REQUIRED_ENTRIES, normalizeTarListing, validateEntries,
  validateReleaseTag, validateTarballFile,
} from '../scripts/verify-tarball.mjs';
import { cleanup, makeTempDir } from './helpers.mjs';

const goodEntries = [
  'package/bin/scopegrain.mjs',
  'package/server.json',
  'package/viewer/dist/index.html',
  'package/policy/workflow.json',
  'package/schemas/a.json',
  'package/templates/a.md',
  'package/resources/i18n/en/a.md',
];

test('tar listings are normalized and required/forbidden asserted', () => {
  const entries = normalizeTarListing(goodEntries.join('\r\n'));
  assert.ok(entries.includes('bin/scopegrain.mjs'));
  const result = validateEntries(entries,
    { shebang: '#!/usr/bin/env node\n' });
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  assert.equal(result.count, entries.length);
});

test('missing required entries and leaked forbidden entries fail together', () => {
  const entries = normalizeTarListing([
    'package/server.json',
    'package/tests/leak.test.mjs',
    'package/.github/workflows/verify.yml',
  ].join('\n'));
  const result = validateEntries(entries, { shebang: '#!/usr/bin/env node\n' });
  assert.equal(result.ok, false);
  assert.ok(result.missing.includes('bin/scopegrain.mjs'));
  assert.ok(result.missing.includes('viewer/dist/index.html'));
  assert.ok(result.leaked.includes('tests/'));
  assert.ok(result.leaked.includes('.github/'));
  assert.ok(FORBIDDEN_ENTRIES.includes('legacy/'));
  assert.ok(REQUIRED_ENTRIES.includes('schemas/'));
});

test('empty listing and broken shebang are rejected', () => {
  assert.equal(validateEntries([], { shebang: '#!/usr/bin/env node' }).ok, false);
  const result = validateEntries(
    normalizeTarListing(goodEntries.join('\n')),
    { shebang: 'node bin' });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes('shebang')));
});

test('release tag validation compares package.json and server.json', () => {
  const good = validateReleaseTag({
    tag: 'v1.2.3',
    pkg: { version: '1.2.3' },
    server: { version: '1.2.3', packages: [{ version: '1.2.3' }] },
  });
  assert.equal(good.ok, true);
  const bad = validateReleaseTag({
    tag: 'v1.2.3',
    pkg: { version: '1.2.4' },
    server: { version: '1.2.0', packages: [{ version: '1.2.3' }] },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.problems.length, 2);
  assert.equal(validateReleaseTag({ tag: '', pkg: {}, server: {} }).ok, false);
});

test('validateTarballFile checks listing, shebang, metadata and tag', () => {
  const dir = makeTempDir('verify-tarball');
  try {
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bin', 'scopegrain.mjs'),
      '#!/usr/bin/env node\nconsole.log(1);\n');
    fs.writeFileSync(path.join(dir, 'package.json'),
      JSON.stringify({ version: '2.0.0' }));
    fs.writeFileSync(path.join(dir, 'server.json'),
      JSON.stringify({ version: '2.0.0', packages: [{ version: '2.0.0' }] }));
    const list = path.join(dir, 'list.txt');
    fs.writeFileSync(list, goodEntries.map((e) => e.replace('package/', './package/')).join('\n'));
    const ok = validateTarballFile({ listPath: list, root: dir, tag: 'v2.0.0' });
    assert.equal(ok.ok, true, JSON.stringify(ok.problems));
    const badTag = validateTarballFile({ listPath: list, root: dir, tag: 'v9.9.9' });
    assert.equal(badTag.ok, false);
    assert.ok(badTag.problems.some((p) => p.includes('package.json')));
  } finally { cleanup(dir); }
});
