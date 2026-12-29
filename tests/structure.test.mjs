// SPDX-License-Identifier: Apache-2.0
// Structural index: inventory, metrics heuristics, dependency edges,
// fingerprint change detection and persistence under state/cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  readStructureIndex, scanStructure, storedStructureStatus,
  structureStatus, writeStructureIndex,
} from '../src/discovery/structure.mjs';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMetaCtx, cleanup, exists, fakeIO, makeTempDir,
  writeFile,
} from './helpers.mjs';

function codeProject() {
  const dir = makeTempDir('structure');
  writeFile(dir, 'package.json', JSON.stringify({ name: 'demo' }));
  writeFile(dir, 'src/index.js',
    'import { a } from "./lib/a.js";\nimport express from "express";\n'
    + '// entry point\n\nexport function main() {\n'
    + '  if (a) { return a(); }\n  return null;\n}\n');
  writeFile(dir, 'src/lib/a.js',
    'export function a() {\n  for (let i = 0; i < 3; i++) {}\n  return 1;\n}\n');
  writeFile(dir, 'src/lib/unused.js', 'export const dead = true;\n');
  writeFile(dir, 'pkg/tool.py', 'import os\nfrom . import helper\n\ndef run():\n'
    + '    pass\n');
  writeFile(dir, 'node_modules/skip/ignored.js', 'should never appear\n');
  writeFile(dir, 'assets/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFile(dir, '.env', 'SECRET=x\n');
  return dir;
}

test('scanStructure inventories code, skips dependencies and binaries', () => {
  const dir = codeProject();
  try {
    const idx = scanStructure(dir);
    const rels = idx.files.map((f) => f[0]);
    assert.ok(rels.includes('src/index.js'));
    assert.ok(!rels.some((r) => r.includes('node_modules')));
    assert.ok(!rels.some((r) => r.startsWith('.')));
    // PNG inventoried but never opened for metrics; .env skipped entirely.
    const png = idx.files.find((f) => f[0] === 'assets/logo.png');
    assert.ok(png);
    assert.equal(png[3], -1); // lines: not metricized
    assert.ok(!rels.some((r) => r === '.env'));
    assert.ok(idx.totals.files >= 5);
    assert.equal(idx.statOnly, false);
    assert.equal(typeof idx.fingerprint, 'string');
    assert.equal(idx.fingerprint.length, 64);
  } finally { cleanup(dir); }
});

test('scanStructure skips non-portable filesystem names instead of aborting', (t) => {
  const dir = codeProject();
  const weird = path.join(dir, 'nul');
  try {
    try {
      // On Windows reserved device names require the extended-length prefix;
      // on POSIX the literal file is legal but still outside the portable
      // stored-path grammar.
      fs.writeFileSync(
        process.platform === 'win32' ? `\\\\?\\${weird}` : weird, 'not indexed\n');
    } catch {
      t.skip('cannot create a reserved-name fixture on this host');
      return;
    }
    const idx = scanStructure(dir);
    assert.ok(!idx.files.some((f) => f[0] === 'nul'));
    assert.ok(idx.warnings.some((w) => w.code === 'SCAN_BAD_NAME'));
    assert.ok(idx.files.some((f) => f[0] === 'src/index.js'));
  } finally {
    try {
      fs.rmSync(
        process.platform === 'win32' ? `\\\\?\\${weird}` : weird,
        { force: true });
    } catch { /* best effort */ }
    cleanup(dir);
  }
});

test('per-language metrics: lines, comments, functions, complexity', () => {
  const dir = codeProject();
  try {
    const idx = scanStructure(dir);
    const js = idx.languages.javascript;
    assert.ok(js.files >= 3);
    assert.ok(js.lines >= 10);
    assert.ok(js.functions >= 2); // main + a
    const indexRow = idx.files.find((f) => f[0] === 'src/index.js');
    assert.ok(indexRow[3] >= 8);    // lines
    assert.ok(indexRow[4] >= 6);    // code (comments/blanks excluded)
    assert.ok(indexRow[6] >= 1);    // complexity: one `if`
    const py = idx.languages.python;
    assert.ok(py);
    assert.ok(py.functions >= 1);
  } finally { cleanup(dir); }
});

test('internal edges resolve to files; bare specifiers are external', () => {
  const dir = codeProject();
  try {
    const idx = scanStructure(dir);
    assert.ok(idx.edges.internal >= 1);
    assert.ok(idx.edges.external.includes('express'));
    const fanIn = idx.top.fanIn.find((f) => f.rel === 'src/lib/a.js');
    assert.ok(fanIn && fanIn.importedBy >= 1);
  } finally { cleanup(dir); }
});

test('statOnly rescan detects change via fingerprint without reads', () => {
  const dir = codeProject();
  try {
    const a = scanStructure(dir, { statOnly: true });
    assert.equal(a.files, null);
    const b = scanStructure(dir, { statOnly: true });
    assert.equal(a.fingerprint, b.fingerprint);
    writeFile(dir, 'src/newfile.js', 'export const n = 1;\n');
    const c = scanStructure(dir, { statOnly: true });
    assert.notEqual(a.fingerprint, c.fingerprint);
  } finally { cleanup(dir); }
});

test('index persists under state/cache and round-trips', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const idx = scanStructure(dir);
    const rel = writeStructureIndex(ctx, idx);
    assert.equal(rel, '.scopegrain/state/cache/structure-index.json');
    assert.ok(exists(dir, rel));
    const back = readStructureIndex(ctx);
    assert.equal(back.fingerprint, idx.fingerprint);
    assert.equal(back.totals.files, idx.totals.files);
    // stat-only rescan right after write -> fresh.
    const status = structureStatus(ctx);
    assert.equal(status.indexed, true);
    assert.equal(status.stale, false);
    assert.equal(status.summary.files, idx.totals.files);
    // A file write flips staleness.
    writeFile(dir, 'new-src.js', 'export {};\n');
    assert.equal(structureStatus(ctx).stale, true);
  } finally { cleanup(dir); }
});

test('status summaries expose the persisted resolution bias (707)', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    writeFile(dir, 'csapp/Program.cs',
      'using System;\nclass Program {}\n');
    const idx = scanStructure(dir);
    writeStructureIndex(ctx, idx);
    assert.equal(idx.graph.languages.csharp.importResolution,
      'external-only');
    // Both the live status (context packet default path) and the
    // stored-index status (--no-structure path) carry the declaration
    // verbatim — context-packet projects this summary unchanged.
    for (const status of [structureStatus(ctx), storedStructureStatus(ctx)]) {
      assert.deepEqual(status.summary.graph, idx.graph);
      assert.equal(
        status.summary.graph.languages.csharp.importResolution,
        'external-only');
      assert.ok(status.summary.graph.unresolvedLanguages.includes('csharp'));
    }
  } finally { cleanup(dir); }
});

test('malformed index fails closed', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    writeFile(dir, '.scopegrain/state/cache/structure-index.json', '{bad');
    assert.throws(() => readStructureIndex(ctx),
      (e) => e.code === 'STRUCTURE_MALFORMED');
  } finally { cleanup(dir); }
});

test('CLI: scan previews, --apply persists, status reports freshness', async () => {
  const { dir } = bootstrappedMetaCtx();
  try {
    const io1 = fakeIO();
    assert.equal(await run(['structure', 'scan', '--project', dir], io1), 0);
    const preview = JSON.parse(io1.out.stdout.at(-1));
    assert.equal(preview.mode, 'preview');
    assert.equal(exists(dir, '.scopegrain/state/cache/structure-index.json'), false);

    const io2 = fakeIO();
    assert.equal(await run(
      ['structure', 'scan', '--project', dir, '--apply'], io2), 0);
    const applied = JSON.parse(io2.out.stdout.at(-1));
    assert.equal(applied.mode, 'applied');
    assert.ok(exists(dir, '.scopegrain/state/cache/structure-index.json'));

    const io3 = fakeIO();
    assert.equal(await run(['structure', 'status', '--project', dir], io3), 0);
    assert.equal(JSON.parse(io3.out.stdout.at(-1)).stale, false);
  } finally { cleanup(dir); }
});

test('CLI: context packet surfaces index freshness read-only', async () => {
  const { dir } = bootstrappedMetaCtx();
  try {
    // Enroll a workspace so the packet also exercises workspace-bound
    // sections (context itself tolerates its absence).
    const ioWs = fakeIO();
    assert.equal(await run(
      ['workspace', 'init', '--project', dir, '--apply'], ioWs), 0);
    const io0 = fakeIO();
    assert.equal(await run(['context', '--project', dir], io0), 0);
    const before = JSON.parse(io0.out.stdout.at(-1));
    assert.equal(before.structure.indexed, false);

    const io1 = fakeIO();
    await run(['structure', 'scan', '--project', dir, '--apply'], io1);

    const io2 = fakeIO();
    assert.equal(await run(['context', '--project', dir], io2), 0);
    const packet = JSON.parse(io2.out.stdout.at(-1));
    assert.equal(packet.structure.indexed, true);
    assert.equal(packet.structure.stale, false);
    assert.equal(packet.structure.refreshPolicy, 'explicit');
    assert.equal(packet.structure.recommendedCommand, null);
    assert.equal(typeof packet.structure.summary.files, 'number');
  } finally { cleanup(dir); }
});

test('CLI: structure refresh is noop when fresh and bounded preview/apply when stale', async () => {
  const { dir } = bootstrappedMetaCtx();
  try {
    const ioPreview = fakeIO();
    assert.equal(await run(['structure', 'refresh', '--project', dir], ioPreview), 0);
    const p = JSON.parse(ioPreview.out.stdout.at(-1));
    assert.equal(p.mode, 'preview');
    assert.equal(p.refreshed, false);
    assert.equal(p.reason, 'missing');
    assert.equal(p.status.refreshPolicy, 'explicit');
    assert.ok(p.status.recommendedCommand);

    const ioApply = fakeIO();
    assert.equal(await run(['structure', 'refresh', '--project', dir, '--apply'], ioApply), 0);
    const a = JSON.parse(ioApply.out.stdout.at(-1));
    assert.equal(a.mode, 'applied');
    assert.equal(a.refreshed, true);
    assert.equal(a.status.stale, false);

    // Calling refresh again without tree changes is a stat-only noop.
    const ioNoop = fakeIO();
    assert.equal(await run(['structure', 'refresh', '--project', dir, '--apply'], ioNoop), 0);
    const n = JSON.parse(ioNoop.out.stdout.at(-1));
    assert.equal(n.mode, 'noop');
    assert.equal(n.refreshed, false);
    assert.equal(n.reason, 'fresh');

    // Adding a file makes it stale again; refresh updates it.
    writeFile(dir, 'src/added.js', 'export const x = 1;\n');
    const ioAgain = fakeIO();
    assert.equal(await run(['structure', 'refresh', '--project', dir, '--apply'], ioAgain), 0);
    const r = JSON.parse(ioAgain.out.stdout.at(-1));
    assert.equal(r.mode, 'applied');
    assert.equal(r.refreshed, true);
  } finally { cleanup(dir); }
});

test('secret-adjacent files are inventoried but never opened', () => {
  const dir = codeProject();
  try {
    const idx = scanStructure(dir);
    const env = idx.files.find((f) => f[0] === '.env' || f[0].endsWith('.env'));
    // .env may be skipped at the dotfile level or inventoried without
    // metrics — either way its content never produced a metrics row.
    if (env) assert.equal(env[3], -1);
    assert.equal(idx.warnings.filter((w) => w.code === 'SCAN_READ').length, 0);
  } finally { cleanup(dir); }
});

// Audit regression: a full-scale index (8192 rows, realistic path
// lengths) serializes above the old 1MiB read limit — the read cap and
// the writer bound must agree so a written index always re-reads.
test('index at MAX_INDEX_FILES scale round-trips through the read cap', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const rows = Array.from({ length: 8192 }, (_, i) => [
      `src/${'m'.repeat(120)}/module-${i}.js`,
      'javascript', 1000, 20, 15, 2, 4, 1,
    ]);
    const idx = { schemaVersion: 1, fingerprint: 'f'.repeat(64),
      generatedAt: 't', files: rows };
    writeStructureIndex(ctx, idx);
    const back = readStructureIndex(ctx);
    assert.equal(back.files.length, 8192);
  } finally { cleanup(dir); }
});

test('index beyond the document limit still fails closed', () => {
  const { dir, ctx } = bootstrappedMetaCtx();
  try {
    const idx = { schemaVersion: 1,
      files: [['x'.repeat(4 * 1024 * 1024 + 1024)]] };
    writeStructureIndex(ctx, idx);
    assert.throws(() => readStructureIndex(ctx),
      (e) => e.code === 'STRUCTURE_MALFORMED');
  } finally { cleanup(dir); }
});

// 277 (F14): dependency/build dirs of Elixir/Haskell/Zig/bower ecosystems
// must not be indexed as source.
test('277: deps/_build/dist-newstyle/.stack-work/bower/zig dirs are skipped', () => {
  const dir = makeTempDir('structure-skip277');
  try {
    writeFile(dir, 'src/main.js', 'export const x = 1;\n');
    for (const d of ['deps', '_build', 'dist-newstyle', '.stack-work',
      'bower_components', 'zig-cache', 'zig-out']) {
      writeFile(dir, `${d}/inner.js`, 'should never appear\n');
      writeFile(dir, `${d}/inner.ex`, 'should never appear\n');
    }
    const idx = scanStructure(dir);
    const rels = idx.files.map((f) => f[0]);
    assert.ok(rels.includes('src/main.js'));
    for (const d of ['deps', '_build', 'dist-newstyle', '.stack-work',
      'bower_components', 'zig-cache', 'zig-out']) {
      assert.ok(!rels.some((r) => r.startsWith(`${d}/`)),
        `${d}/ must not be indexed`);
    }
  } finally { cleanup(dir); }
});

// 281 (F19): .h C/C++ and .m ObjC/MATLAB/Mathematica by content markers;
// undecidable files land in an explicit ambiguous bucket, never asserted.
test('281: .h/.m language heuristics with ambiguous fallback', () => {
  const dir = makeTempDir('structure-lang281');
  try {
    writeFile(dir, 'capi/util.h',
      '#pragma once\n#include <stdio.h>\n#include <stdlib.h>\n'
      + 'int util_add(int a, int b);\n');
    writeFile(dir, 'cppapi/widget.h',
      '#pragma once\n#include <string>\n#include <vector>\n'
      + 'namespace demo {\ntemplate <typename T>\nclass Widget {\n'
      + 'public:\n  std::string name;\n};\n}\n');
    writeFile(dir, 'plainapi/plain.h',
      '#pragma once\nint plain_decl(int x);\n');
    writeFile(dir, 'bare/only.h',
      '#pragma once\nvoid bare_fn(void);\n');
    writeFile(dir, 'bare/only.cpp', '#include "only.h"\nvoid bare_fn() {}\n');
    writeFile(dir, 'objc/Foo.m',
      '#import <Foundation/Foundation.h>\n'
      + '@implementation Foo\n- (void)run { NSLog(@"hi"); }\n@end\n');
    writeFile(dir, 'matlab/compute.m',
      '% compute something\nfunction y = compute(x)\n'
      + 'y = zeros(size(x));\ndisp(y);\nend\n');
    writeFile(dir, 'math/notebook.m',
      '(* Mathematica notebook *)\nfoo[x_] := x^2\nBeginPackage["Demo`"]\n');
    writeFile(dir, 'ambig/mystery.m', 'x = 1;\n');
    const idx = scanStructure(dir);
    const langOfRow = (rel) => idx.files.find((f) => f[0] === rel)?.[1];
    assert.equal(langOfRow('capi/util.h'), 'c');
    assert.equal(langOfRow('cppapi/widget.h'), 'cpp');
    // Adjacent .cpp sibling tips an otherwise marker-less header to C++.
    assert.equal(langOfRow('bare/only.h'), 'cpp');
    // No markers, no deciding sibling: declared ambiguous, not asserted C.
    assert.equal(langOfRow('plainapi/plain.h'), 'c-cpp-ambiguous');
    assert.equal(langOfRow('objc/Foo.m'), 'objc');
    assert.equal(langOfRow('matlab/compute.m'), 'matlab');
    assert.equal(langOfRow('math/notebook.m'), 'mathematica');
    assert.equal(langOfRow('ambig/mystery.m'), 'objc-matlab-ambiguous');
    assert.ok(idx.languages.matlab && idx.languages.matlab.files >= 1);
    assert.ok(idx.languages.cpp && idx.languages.cpp.files >= 1);
  } finally { cleanup(dir); }
});

// 276 (F13): mechanical per-language import resolution (Rust crate paths,
// Go module paths, Java package paths) plus declared graph.languages bias.
test('276: rust/go/java imports resolve internally; graph.languages declares bias', () => {
  const dir = makeTempDir('structure-res276');
  try {
    writeFile(dir, 'rustapp/Cargo.toml', '[package]\nname = "demo"\n');
    writeFile(dir, 'rustapp/src/lib.rs',
      'pub mod util;\npub fn entry() {}\n');
    writeFile(dir, 'rustapp/src/util.rs',
      'pub fn helper() {}\n');
    writeFile(dir, 'rustapp/src/sub/mod.rs', 'pub mod deep;\n');
    writeFile(dir, 'rustapp/src/sub/deep.rs',
      'use super::util;\nuse crate::util::helper;\npub fn go() { helper(); }\n');
    writeFile(dir, 'goapp/go.mod', 'module example.com/demo\n\ngo 1.22\n');
    writeFile(dir, 'goapp/main.go',
      'package main\n\nimport (\n\t"fmt"\n\t"example.com/demo/pkg/foo"\n)\n');
    writeFile(dir, 'goapp/pkg/foo/foo.go',
      'package foo\n\nfunc Bar() {}\n');
    writeFile(dir, 'javaapp/src/main/java/com/example/App.java',
      'package com.example;\n\nimport com.example.Foo;\n'
      + 'public class App { Foo f; }\n');
    writeFile(dir, 'javaapp/src/main/java/com/example/Foo.java',
      'package com.example;\n\npublic class Foo {}\n');
    writeFile(dir, 'csapp/Program.cs',
      'using System;\nusing Demo.Core;\nclass Program {}\n');
    const idx = scanStructure(dir);
    const fanInRels = idx.top.fanIn.map((f) => f.rel);
    assert.ok(fanInRels.includes('rustapp/src/util.rs'),
      `rust fan-in missing: ${fanInRels.join(',')}`);
    assert.ok(fanInRels.includes('goapp/pkg/foo'),
      `go fan-in missing: ${fanInRels.join(',')}`);
    assert.ok(fanInRels.some((r) => r.endsWith('com/example/Foo.java')),
      `java fan-in missing: ${fanInRels.join(',')}`);
    assert.ok(idx.edges.external.includes('fmt'));
    assert.ok(idx.graph.languages.rust.importResolution.includes('crate'));
    assert.ok(idx.graph.languages.go.importResolution.includes('module'));
    assert.ok(idx.graph.languages.java.importResolution.includes('package'));
    assert.equal(idx.graph.languages.csharp.importResolution, 'external-only');
    assert.ok(idx.graph.unresolvedLanguages.includes('csharp'));
  } finally { cleanup(dir); }
});

test('init --apply seeds the structural index', async () => {
  const dir = makeTempDir('init-struct');
  try {
    writeFile(dir, 'package.json', JSON.stringify({ name: 'seeded' }));
    writeFile(dir, 'src/x.js', 'export const x = 1;\n');
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--defaults', '--apply'], io), 0);
    const out = JSON.parse(io.out.stdout.at(-1));
    assert.equal(out.applied, true);
    assert.ok(out.structureIndex.written);
    assert.ok(fs.existsSync(
      path.join(dir, ...out.structureIndex.written.split('/'))));
  } finally { cleanup(dir); }
});
