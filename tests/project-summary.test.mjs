// SPDX-License-Identifier: Apache-2.0
// Persisted project summary (f2-discovery): languages with exactly ONE main
// language, goal/spec detection with provenance, representative modules,
// declared truncation, tolerant reading of old discovery.json documents and
// persistence through inspect --save.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildProjectSummary, detectGoal, readProjectSummary,
} from '../src/discovery/summary.mjs';
import { inspectProject } from '../src/discovery/inspect.mjs';
import { scanStructure } from '../src/discovery/structure.mjs';
import { prepareInit } from '../src/core/bootstrap.mjs';
import { assembleContextPacket } from '../src/core/context-packet.mjs';
import { resetPolicyCaches } from '../src/core/policy.mjs';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir,
  writeFile, writeJson,
} from './helpers.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REAL_LIMITS = new URL('../policy/operation-limits.json', import.meta.url);

// Same seam as discovery.test.mjs: summary/structure read loadLimits() with no
// policyDir, so a mutated canonical copy is substituted at the read seam.
function withLimitsOverride(mutate, fn) {
  const dir = makeTempDir('summary-limits');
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

function oneMain(summary) {
  return summary.languages.filter((l) => l.main).length;
}

test('multi-language fixture: main is the greatest LOC with one main flag', () => {
  const dir = makeTempDir('summary-multi');
  try {
    writeFile(dir, 'app.ts', Array.from({ length: 10 },
      (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
    writeFile(dir, 'lib.rs', 'fn a() {}\nfn b() {}\n');
    writeFile(dir, 'tool.py', 'x = 1\n');
    writeFile(dir, 'NOTES.md', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    const s = buildProjectSummary(dir);
    assert.equal(s.schemaVersion, 1);
    assert.equal(s.languageSource, 'bounded-walk');
    assert.equal(s.mainLanguage, 'typescript');
    assert.equal(s.languages[0].name, 'typescript');
    assert.equal(oneMain(s), 1);
    for (const name of ['typescript', 'rust', 'python', 'markdown']) {
      assert.ok(s.languages.some((l) => l.name === name), name);
    }
    const locs = s.languages.map((l) => l.loc);
    assert.deepEqual(locs, [...locs].sort((a, b) => b - a));
    // Exactly one main in the record, and the flag is on the first entry.
    assert.deepEqual(s.languages.map((l) => l.main),
      s.languages.map((_, i) => i === 0));
  } finally { cleanup(dir); }
});

test('tie on LOC breaks by declared deterministic order (name)', () => {
  const dir = makeTempDir('summary-tie');
  try {
    writeFile(dir, 'a.py', 'x\nx\nx\n');
    writeFile(dir, 'b.rs', 'y\ny\ny\n');
    const s = buildProjectSummary(dir);
    assert.equal(s.languages[0].loc, s.languages[1].loc);
    assert.equal(s.mainLanguage, 'python'); // 'python' < 'rust'
    assert.deepEqual(s.languages.map((l) => l.name), ['python', 'rust']);
  } finally { cleanup(dir); }
});

test('bounded walk declares truncation and depth instead of inventing', () => {
  const dir = makeTempDir('summary-trunc');
  try {
    for (let i = 0; i < 6; i += 1) {
      writeFile(dir, `f${i}.ts`, 'const x = 1;\n');
    }
    withLimitsOverride(
      (d) => { d.discoveryScan = { maxDepth: 4, maxEntries: 3 }; },
      () => {
        const s = buildProjectSummary(dir);
        assert.equal(s.truncated, true);
        assert.ok(s.warnings.some((w) => w.code === 'SCAN_TRUNCATED'));
        const seen = s.languages.reduce((n, l) => n + l.files, 0);
        assert.ok(seen <= 3, `walk must stay within the entry cap, saw ${seen}`);
        const inspected = inspectProject(dir);
        assert.ok(inspected.warnings.some((w) => w.code === 'SCAN_TRUNCATED'));
        assert.equal(inspected.projectSummary.truncated, true);
        assert.ok(inspected.projectSummary.warnings
          .some((w) => w.code === 'SCAN_TRUNCATED'));
      });
    const deep = makeTempDir('summary-deep');
    try {
      writeFile(deep, 'a/b/c.ts', 'const x = 1;\n');
      withLimitsOverride(
        (d) => { d.discoveryScan = { maxDepth: 1, maxEntries: 1000 }; },
        () => {
          const s = buildProjectSummary(deep);
          assert.equal(s.partialDepth, true);
          assert.ok(s.warnings.some((w) => w.code === 'SCAN_PARTIAL_DEPTH'));
          assert.equal(s.languages.length, 0);
        });
    } finally { cleanup(deep); }
    // scanStructure accepts a NARROWED walk and reports its own truncation.
    withLimitsOverride(
      (d) => { d.discoveryScan = { maxDepth: 1, maxEntries: 2 }; },
      () => {
        const idx = scanStructure(dir, { maxDepth: 1, maxEntries: 2 });
        const codes = idx.warnings.map((w) => w.code);
        assert.ok(codes.includes('SCAN_BUDGET') || codes.includes('SCAN_DEPTH'),
          `declared truncation expected, got ${codes.join(',')}`);
      });
  } finally { cleanup(dir); }
});

test('goal: declared statement with source, heading-only derived, absent null', () => {
  const dir = makeTempDir('summary-goal');
  try {
    assert.equal(detectGoal(dir), null);
    writeFile(dir, 'README.md',
      '# Title\n\n<!-- comment -->\n\n<div align="center">\n\n**Real goal sentence.**\n');
    assert.deepEqual(detectGoal(dir), {
      text: 'Real goal sentence.', source: 'README.md', confidence: 'declared',
    });
    // README outranks PRODUCT in the declared source order.
    writeFile(dir, 'PRODUCT.md', 'Product goal.\n');
    assert.equal(detectGoal(dir).source, 'README.md');
    // A heading-only document yields a derived goal, never an invented one.
    writeFile(dir, 'README.md', '# Only a title\n');
    assert.deepEqual(detectGoal(dir), {
      text: 'Only a title', source: 'README.md', confidence: 'derived',
    });
    // Without usable README text the next declared source is tried.
    writeFile(dir, 'README.md', '<!-- just a comment -->\n\n[![badge](x.png)](y)\n');
    assert.deepEqual(detectGoal(dir), {
      text: 'Product goal.', source: 'PRODUCT.md', confidence: 'declared',
    });
    // No declared source with text at all -> null.
    fs.rmSync(path.join(dir, 'PRODUCT.md'));
    assert.equal(detectGoal(dir), null);
    // instructions.md joins the source list only when configDir is known.
    const cfg = makeTempDir('summary-goal-cfg');
    try {
      writeFile(cfg, '.scopegrain/instructions.md', 'Instruction goal.\n');
      assert.equal(detectGoal(cfg), null);
      assert.deepEqual(detectGoal(cfg, { configDir: '.scopegrain' }), {
        text: 'Instruction goal.',
        source: '.scopegrain/instructions.md',
        confidence: 'declared',
      });
    } finally { cleanup(cfg); }
  } finally { cleanup(dir); }
});

test('real repository fixture: node main, python secondary, README goal, modules', () => {
  const index = scanStructure(REPO_ROOT);
  const fromIndex = buildProjectSummary(REPO_ROOT, {
    structureIndex: index, configDir: '.scopegrain',
  });
  assert.equal(fromIndex.languageSource, 'structure-index');
  assert.equal(fromIndex.mainLanguage, 'javascript');
  assert.equal(oneMain(fromIndex), 1);
  const byName = new Map(fromIndex.languages.map((l) => [l.name, l]));
  assert.ok(byName.has('python'), 'python is detected as a secondary language');
  assert.equal(byName.get('javascript').main, true);
  assert.ok(byName.get('javascript').loc > byName.get('python').loc);
  assert.equal(fromIndex.goal.source, 'README.md');
  assert.match(fromIndex.goal.text, /harness/i);
  const areas = new Set(fromIndex.modules.areas.map((a) => a.path));
  for (const area of ['src', 'docs', 'viewer', 'resources']) {
    assert.ok(areas.has(area), `area ${area}`);
  }
  assert.ok(fromIndex.modules.sections.some((s) => s.path.startsWith('src/')),
    'src/<sub> sections are represented');
  assert.ok(fromIndex.modules.areas.find((a) => a.path === 'tests')?.role
    === 'tests');
  // The bounded walk (no stored index) still finds the same main language.
  const walked = buildProjectSummary(REPO_ROOT);
  assert.equal(walked.languageSource, 'bounded-walk');
  assert.equal(walked.mainLanguage, 'javascript');
});

test('old discovery.json without the section keeps loading (tolerant reader)', () => {
  const legacy = {
    schemaVersion: 1, stacks: [], evidence: [], commands: [],
    fingerprint: 'a'.repeat(64), warnings: [],
  };
  assert.equal(readProjectSummary(legacy), null);
  assert.equal(readProjectSummary(null), null);
  assert.equal(readProjectSummary([]), null);
  assert.equal(readProjectSummary({ projectSummary: { schemaVersion: 2 } }), null);
  // Malformed entries are dropped and duplicate main flags normalized,
  // never thrown.
  const sanitized = readProjectSummary({ projectSummary: {
    schemaVersion: 1,
    goal: { text: 'g', source: 'README.md', confidence: 'declared' },
    languages: [
      { name: 'a', files: 1, loc: 1, main: true },
      { name: 'b', files: 1, loc: 2, main: true },
      { bad: true },
    ],
    modules: {
      areas: [{ path: 'src', files: 3, role: 'code' }, { nope: 1 }],
      sections: [{ path: 'src/core', files: 2, role: 'not-a-role' }],
    },
  } });
  assert.equal(sanitized.languages.length, 2);
  assert.equal(sanitized.mainLanguage, 'b');
  assert.equal(oneMain(sanitized), 1);
  assert.equal(sanitized.modules.areas.length, 1);
  assert.equal(sanitized.modules.sections[0].role, 'data');
});

test('context includes the summary and tolerates an old discovery.json', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    writeJson(dir, '.scopegrain/discovery.json', {
      schemaVersion: 1, stacks: [], evidence: [], commands: [],
      fingerprint: 'x', warnings: [],
    });
    const oldPacket = await assembleContextPacket(
      ctx, { noVantadb: true, noStructure: true });
    assert.equal(oldPacket.discovery.available, false);
    assert.equal(oldPacket.discovery.reason, 'DISCOVERY_SUMMARY_ABSENT');

    const summary = buildProjectSummary(dir);
    writeJson(dir, '.scopegrain/discovery.json',
      { schemaVersion: 1, projectSummary: summary });
    const packet = await assembleContextPacket(
      ctx, { noVantadb: true, noStructure: true, explain: true });
    assert.equal(packet.discovery.available, true);
    assert.equal(packet.discovery.mainLanguage, summary.mainLanguage);
    assert.ok(packet.explain.sections.discovery);
  } finally { cleanup(dir); }
});

test('init plan seeds the summary into discovery.json', () => {
  const dir = makeTempDir('summary-init');
  try {
    writeFile(dir, 'src/index.ts', Array.from({ length: 8 },
      (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
    writeFile(dir, 'README.md', '# Demo\n\nA demo project.\n');
    const prepared = prepareInit({
      projectRoot: dir,
      configRel: '.scopegrain/config.json',
      answers: DEFAULT_ANSWERS,
    });
    assert.ok(prepared.discovery.projectSummary);
    const planned = prepared.files.find(
      (f) => f.rel.endsWith('discovery.json'));
    assert.ok(planned);
    const doc = JSON.parse(planned.content.toString('utf8'));
    assert.equal(doc.schemaVersion, 1);
    assert.equal(doc.projectSummary.mainLanguage, 'typescript');
    assert.equal(doc.projectSummary.goal.source, 'README.md');
  } finally { cleanup(dir); }
});

test('CLI inspect --save previews, --apply persists, second run is noop', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    writeFile(dir, 'src/index.ts', Array.from({ length: 8 },
      (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
    writeFile(dir, 'README.md', '# Demo\n\nDemo goal sentence.\n');
    const discoveryRel = '.scopegrain/discovery.json';
    const previewIo = fakeIO();
    assert.equal(await run(['inspect', '--project', dir, '--save'],
      previewIo), 0);
    const preview = JSON.parse(previewIo.out.stdout.at(-1));
    assert.equal(preview.repin, 'preview');
    assert.equal(preview.summary.mainLanguage, 'typescript');
    assert.equal(fs.existsSync(path.join(dir, discoveryRel)), false);

    const applyIo = fakeIO();
    assert.equal(await run(['inspect', '--project', dir, '--save', '--apply'],
      applyIo), 0);
    assert.equal(JSON.parse(applyIo.out.stdout.at(-1)).repin, 'applied');
    const stored = JSON.parse(fs.readFileSync(path.join(dir, discoveryRel),
      'utf8'));
    assert.equal(stored.projectSummary.mainLanguage, 'typescript');
    assert.equal(stored.projectSummary.goal.source, 'README.md');

    const noopIo = fakeIO();
    assert.equal(await run(['inspect', '--project', dir, '--save', '--apply'],
      noopIo), 0);
    assert.equal(JSON.parse(noopIo.out.stdout.at(-1)).repin, 'noop');

    // --apply without --save is malformed argv (usage error exit 2).
    const badIo = fakeIO();
    assert.equal(await run(['inspect', '--project', dir, '--apply'], badIo), 2);
    const badCfgIo = fakeIO();
    assert.equal(await run(['inspect', '--project', dir,
      '--config', '.scopegrain/config.json'], badCfgIo), 2);
  } finally { cleanup(dir); }
});
