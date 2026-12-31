// SPDX-License-Identifier: Apache-2.0
// Performance wave (tasks c358c131 / P-02): per-process installation catalog
// content memoization, snapshot delivery freshness preserved, no duplicate
// native-adapter resource read, and doctor reusing the stored structure index.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getResource, loadCatalog, loadWorkspaceCatalog,
} from '../src/core/catalog.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import { scanStructure, writeStructureIndex } from '../src/discovery/structure.mjs';
import {
  cleanup, makeTempDir, writeFile, writeJson,
} from './helpers.mjs';
import {
  bootstrappedMiniCtx, destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

function makeInstallFixture() {
  const dir = makeTempDir('perf-install-catalog');
  writeFile(dir, 'resources/commands/alpha.md', '# alpha one\n');
  writeFile(dir, 'resources/commands/beta.md', '# beta one\n');
  writeJson(dir, 'resources/manifest.json', {
    schemaVersion: 1,
    entries: [
      { kind: 'command', id: 'alpha',
        path: 'resources/commands/alpha.md',
        description: 'Alpha command', modes: ['default'] },
      { kind: 'command', id: 'beta',
        path: 'resources/commands/beta.md',
        description: 'Beta command', modes: ['default'] },
    ],
  });
  return dir;
}

function countOpensOn(target, fn) {
  const wanted = path.resolve(target);
  let opens = 0;
  const original = fs.openSync;
  fs.openSync = function patchedOpen(targetPath, ...args) {
    if (path.resolve(String(targetPath)) === wanted) opens += 1;
    return original.call(this, targetPath, ...args);
  };
  try {
    return { value: fn(), opens: () => opens };
  } finally {
    fs.openSync = original;
  }
}

test('installation catalog content is memoized per process and invalidated by stat signature', () => {
  const dir = makeInstallFixture();
  try {
    const alpha = path.join(dir, 'resources', 'commands', 'alpha.md');
    const first = countOpensOn(alpha, () => loadCatalog({ installRoot: dir }));
    assert.equal(first.value.entries.length, 2);
    assert.equal(first.opens(), 1);
    const second = countOpensOn(alpha, () => loadCatalog({ installRoot: dir }));
    assert.equal(second.opens(), 0, 'second load must reuse the memoized content');

    const cached = getResource('command', 'alpha', { catalog: first.value });
    assert.equal(cached.content.toString('utf8'), '# alpha one\n');
    // A same-process change moves the stat tuple and forces a fresh read.
    fs.writeFileSync(alpha, '# alpha changed content\n');
    const after = countOpensOn(alpha,
      () => getResource('command', 'alpha', { catalog: first.value }));
    assert.equal(after.opens(), 1);
    assert.equal(after.value.content.toString('utf8'),
      '# alpha changed content\n');
  } finally { cleanup(dir); }
});

test('snapshot getResource still reads fresh bytes per delivery', () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const catalog = loadWorkspaceCatalog(ctx);
    const command = path.join(dir, '.scopegrain', 'commands', 'plan-work.md');
    const probe = countOpensOn(command, () => {
      getResource('command', 'plan-work', { catalog });
      getResource('command', 'plan-work', { catalog });
    });
    assert.equal(probe.opens(), 2,
      'snapshot delivery must re-read and re-hash every served byte');
  } finally { cleanup(dir); }
});

test('renderNativeAdapters reads each skill/command resource once', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const catalog = loadWorkspaceCatalog(ctx);
    const command = path.join(dir, '.scopegrain', 'commands', 'plan-work.md');
    const probe = countOpensOn(command, () => renderNativeAdapters(
      ctx.config, {
        configRel: '.scopegrain/config.json',
        projectRoot: dir,
        installRoot,
        catalog,
      }));
    assert.equal(probe.opens(), 1,
      'description gate and bridge emission must share one read');
  } finally { cleanup(dir); }
});

test('doctor reuses the persisted structure index instead of rescanning source bodies', () => {
  const { dir, ctx, installRoot } = bootstrappedMiniCtx();
  try {
    const sourceFile = writeFile(dir, 'src/kernel.mjs',
      'export function kernel() { return 1; }\n');
    const index = scanStructure(dir);
    writeStructureIndex(ctx, index);
    const probe = countOpensOn(sourceFile,
      () => runDoctor(ctx, { installRoot }));
    assert.equal(probe.value.checks.find((c) => c.name === 'structure-index').ok,
      true);
    assert.equal(probe.opens(), 0,
      'doctor must pass the stored index to inspectProject instead of walking source bodies');
  } finally { cleanup(dir); }
});
