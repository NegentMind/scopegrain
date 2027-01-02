// SPDX-License-Identifier: Apache-2.0
// docs-cli-drift: verb-table extraction, doc scanning and doctor wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDoctor } from '../src/core/doctor.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { applyPlan, prepareInit } from '../src/core/bootstrap.mjs';
import { loadCatalog } from '../src/core/catalog.mjs';
import {
  catalogCommandVerbs, checkDocsCliDrift, docFilesFor, extractApiRoutes,
  extractCliVerbs, isSurfaceDoc, scanDocLinks, scanDocSurface, scanDocText,
} from '../src/core/docs-cli-drift.mjs';
import {
  VALID_ANSWERS, cleanup, makeTempDir, writeFile,
} from './helpers.mjs';

const INSTALL_ROOT = fileURLToPath(new URL('..', import.meta.url));

function bootstrapped() {
  const dir = makeTempDir('drift');
  applyPlan(dir, prepareInit({ projectRoot: dir,
    configRel: '.scopegrain/config.json', answers: VALID_ANSWERS }).files);
  return { dir, ctx: resolveContext({ project: dir }) };
}

const driftCheck = (report) =>
  report.checks.find((c) => c.name === 'docs-cli-drift');

const CAPABILITY_CLI_SRC = [
  "const VALUE_FLAGS = new Set(['--project']);",
  'const COMMANDS = {',
  "  init: { flags: ['--project'], pos: 0,",
  "    usage: 'init --project PATH' },",
  "  doctor: { flags: ['--project'], pos: 0,",
  "    usage: 'doctor --project PATH' },",
  "  'verify run': { flags: ['--project'], pos: 1,",
  "    usage: 'verify run ID --project PATH' },",
  '};',
].join('\n');

const CAPABILITY_MCP_SRC = [
  'const tools = [',
  "  { name: 'scopegrain_alpha' },",
  "  { name: 'scopegrain_beta' },",
  '];',
].join('\n');

const CAPABILITY_API_SRC = [
  'export const ROUTES = [',
  "  { pattern: ['api', 'health'], query: [],",
  '    handler: (q) => q.health() },',
  "  { pattern: ['api', 'tasks', ':id'], query: [],",
  '    handler: (q, _url, p) => q.task(p.id) },',
  '];',
].join('\n');

function capabilityInstall() {
  const root = makeTempDir('drift-capability-install');
  writeFile(root, 'src/cli.mjs', CAPABILITY_CLI_SRC);
  writeFile(root, 'src/mcp/server.mjs', CAPABILITY_MCP_SRC);
  writeFile(root, 'src/api/server.mjs', CAPABILITY_API_SRC);
  return root;
}

function capabilityCatalog() {
  return {
    entries: [
      { kind: 'command', id: 'run', path: 'resources/commands/run.md' },
      { kind: 'skill', id: 'x', path: 'resources/skills/x/SKILL.md' },
    ],
    byKey: new Map([
      ['command/run', { kind: 'command', id: 'run' }],
      ['skill/x', { kind: 'skill', id: 'x' }],
    ]),
    aliases: [{ kind: 'command', id: 'run-alias', target: 'run' }],
  };
}

function writeCapabilityDocs(root, n) {
  const aliasWord = n.aliases === 1 ? 'alias' : 'aliases';
  const invocations = [
    '`scopegrain init --project PATH`',
    '`scopegrain doctor --project PATH`',
    '`scopegrain verify run ID --project PATH`',
    '`scopegrain run`',
    '`scopegrain run-alias`',
  ].join('\n');
  writeFile(root, 'docs/capability-map.md', [
    '# Mapa de capacidades',
    invocations,
    `| CLI \`bin/scopegrain.mjs\` | ${n.cli} subcomandos registrados |`,
    `| MCP \`src/mcp/server.mjs\` | ${n.mcp} tools \`scopegrain_*\` |`,
    `| API local \`src/api/server.mjs\` | ${n.api} rutas GET \`/api/*\` |`,
    `| Catálogo \`resources/manifest.json\` | ${n.entries} entradas + ${n.aliases} ${aliasWord} |`,
    `\`resources/\` — ${n.commands} commands · ${n.skills} skills`,
  ].join('\n'));
  writeFile(root, 'docs/en/capability-map.md', [
    '# Capability map',
    invocations,
    `| CLI \`bin/scopegrain.mjs\` | ${n.cli} registered subcommands |`,
    `| MCP \`src/mcp/server.mjs\` | ${n.mcp} \`scopegrain_*\` tools |`,
    `| Local API \`src/api/server.mjs\` | ${n.api} GET routes |`,
    `| Catalog \`resources/manifest.json\` | ${n.entries} entries + ${n.aliases} ${aliasWord} |`,
    `\`resources/\` — ${n.commands} commands · ${n.skills} skills`,
  ].join('\n'));
}

const CAPABILITY_GOOD = {
  cli: 3, mcp: 2, api: 2, entries: 2, aliases: 1, commands: 1, skills: 1,
};
const CAPABILITY_BAD = {
  cli: 4, mcp: 3, api: 3, entries: 3, aliases: 2, commands: 2, skills: 2,
};

test('extractCliVerbs reads the real COMMANDS table', () => {
  const src = fs.readFileSync(
    path.join(INSTALL_ROOT, 'src', 'cli.mjs'), 'utf8');
  const verbs = extractCliVerbs(src);
  assert.equal(verbs.length, 213);
  for (const v of ['doctor', 'init', 'task create', 'task check-action',
    'catalog legacy-show', 'verify run', 'view', 'mcp']) {
    assert.ok(verbs.includes(v), `missing verb ${v}`);
  }
  assert.equal(extractCliVerbs('const OTHER = { a: 1 };'), null);
  assert.equal(extractCliVerbs(''), null);
});

test('extractApiRoutes scans ROUTES patterns without importing the API server', () => {
  const src = [
    'export const ROUTES = [',
    "  // { pattern: ['api', 'commented'] },",
    "  { pattern: ['api', 'health'],",
    "    handler: () => ({ text: '{not-a-close' }) },",
    "  { pattern: ['api', 'tasks', ':id'],",
    '    handler: (q, _url, p) => q.task(p.id) },',
    '];',
  ].join('\n');
  assert.deepEqual(extractApiRoutes(src), [
    '/api/health', '/api/tasks/:id',
  ]);
  assert.deepEqual(extractApiRoutes([
    "// const ROUTES = [{ pattern: ['api', 'decoy'] }];",
    "function nested() { const ROUTES = [{ pattern: ['api', 'decoy'] }]; }",
    src,
  ].join('\n')), [
    '/api/health', '/api/tasks/:id',
  ]);
  const real = extractApiRoutes(fs.readFileSync(
    path.join(INSTALL_ROOT, 'src', 'api', 'server.mjs'), 'utf8'));
  assert.equal(real.length, 46);
  assert.ok(real.includes('/api/journal/pending'));
  assert.ok(real.includes('/api/journal/operations/:id/events/:eventId/snapshot'));
  assert.ok(real.includes('/api/health'));
  assert.ok(real.includes('/api/tasks/:id'));
  assert.ok(real.includes('/api/catalog/:kind/:id'));
  assert.ok(real.includes('/api/config'));
  assert.ok(real.includes('/api/global-config'));
  assert.ok(real.includes('/api/data'));
  assert.ok(real.includes('/api/write-token'));
  assert.equal(extractApiRoutes('const OTHER = [];'), null);
  assert.equal(
    extractApiRoutes('export const ROUTES = [{ handler: () => 1 }];'), null);
});

test('capability count scanner reads markdown-wrapped bilingual counts', () => {
  const s = scanDocSurface([
    'catálogo `142` entradas',
    'MCP — 43 `scopegrain_*` tools',
    '**145 entries** + 32 aliases',
    'Local API — 38 GET routes',
    'CLI — 175 registered subcommands',
  ].join('\n'), { capabilityMap: true });
  assert.deepEqual(s.counts.map((c) => [c.n, c.unit]), [
    [142, 'entradas'],
    [43, 'tools'],
    [145, 'entries'],
    [32, 'aliases'],
    [38, 'routes'],
    [175, 'subcommands'],
  ]);
});

test('the real catalog exposes the manifest-derived counts', () => {
  const catalog = loadCatalog({});
  const kinds = {};
  for (const entry of catalog.entries) {
    kinds[entry.kind] = (kinds[entry.kind] || 0) + 1;
  }
  assert.equal(catalog.entries.length, 731);
  assert.equal(catalog.aliases.length, 37);
  assert.deepEqual(kinds, {
    command: 132, agent: 82, prompt: 14, rule: 138, skill: 316,
    mcp: 1, reference: 43, profile: 5,
  });
});

test('capability-map count gate accepts counts matching code and catalog', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-capability-good');
  try {
    writeCapabilityDocs(proj, CAPABILITY_GOOD);
    const r = checkDocsCliDrift({
      projectRoot: proj, installRoot: inst, catalog: capabilityCatalog(),
    });
    assert.deepEqual(r.counts, []);
    assert.equal(r.ok, true, JSON.stringify(r));
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('capability-map count gate covers every catalog resource kind', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-capability-kinds');
  const writeKindDocs = (references) => {
    for (const rel of ['docs/capability-map.md', 'docs/en/capability-map.md']) {
      writeFile(proj, rel, [
        '`resources/` — 1 commands · 1 skills · 1 agents · 1 rules · '
          + `${references} references`,
        '`manifest.json` — 1 prompts · 1 profiles · 1 mcp',
      ].join('\n'));
    }
  };
  try {
    const kinds = [
      'command', 'skill', 'agent', 'rule', 'reference', 'prompt', 'profile', 'mcp',
    ];
    const entries = kinds.map((kind) => ({
      kind, id: `${kind}-one`, path: `resources/${kind}s/${kind}-one.md`,
    }));
    const catalog = {
      entries,
      byKey: new Map(entries.map((entry) => [`${entry.kind}/${entry.id}`, entry])),
      aliases: [],
    };
    writeKindDocs(1);
    const good = checkDocsCliDrift({
      projectRoot: proj, installRoot: inst, catalog,
    });
    assert.deepEqual(good.counts, []);
    writeKindDocs(2);
    const bad = checkDocsCliDrift({
      projectRoot: proj, installRoot: inst, catalog,
    });
    assert.deepEqual(bad.counts, [
      'docs/capability-map.md: claimed 2 references, code has 1',
      'docs/en/capability-map.md: claimed 2 references, code has 1',
    ]);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('capability-map count gate rejects falsified surface counts', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-capability-bad');
  try {
    writeCapabilityDocs(proj, CAPABILITY_BAD);
    const r = checkDocsCliDrift({
      projectRoot: proj, installRoot: inst, catalog: capabilityCatalog(),
    });
    assert.equal(r.ok, false);
    assert.equal(r.counts.length, 14);
    for (const fragment of [
      'docs/capability-map.md: claimed 4 subcomandos, code has 3',
      'docs/capability-map.md: claimed 3 tools, code has 2',
      'docs/capability-map.md: claimed 3 rutas, code has 2',
      'docs/capability-map.md: claimed 3 entradas, code has 2',
      'docs/capability-map.md: claimed 2 aliases, code has 1',
      'docs/capability-map.md: claimed 2 commands, code has 1',
      'docs/capability-map.md: claimed 2 skills, code has 1',
      'docs/en/capability-map.md: claimed 4 subcommands, code has 3',
      'docs/en/capability-map.md: claimed 3 tools, code has 2',
      'docs/en/capability-map.md: claimed 3 routes, code has 2',
      'docs/en/capability-map.md: claimed 3 entries, code has 2',
      'docs/en/capability-map.md: claimed 2 aliases, code has 1',
      'docs/en/capability-map.md: claimed 2 commands, code has 1',
      'docs/en/capability-map.md: claimed 2 skills, code has 1',
    ]) {
      assert.ok(r.counts.includes(fragment), `missing count drift: ${fragment}`);
    }
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('catalogCommandVerbs collects command ids and command aliases', () => {
  const catalog = loadCatalog({});
  const verbs = catalogCommandVerbs(catalog);
  assert.ok(verbs.includes('plan-work'));
  assert.ok(verbs.includes('pipeline'));
  assert.ok(!verbs.includes('progreso')); // skill alias, not a command
  assert.deepEqual(catalogCommandVerbs(null), []);
});

test('scanDocText flags stale invocations and credits real verbs', () => {
  const verbs = new Set(['init', 'doctor', 'capture create', 'capture show',
    'journal show', 'journal recover', 'pipeline']);
  const doc = [
    'node ./bin/scopegrain.mjs init --project "C:\\x"',
    'node ./bin/scopegrain.mjs capture list --project "C:\\x"',
    '```text',
    'scopegrain journal show OPERATION --project PATH',
    '```',
    'See `capture create` and `journal idle` for details.',
    'bin/scopegrain.mjs        Binary entry point; delegates to src/cli.mjs',
    '`scopegrain doctor --project PATH` is also an invocation.',
    'node ./bin/scopegrain.mjs pipeline --project "C:\\x" --mode plan',
  ].join('\n');
  const { referenced, stale } = scanDocText(doc, verbs);
  assert.ok(stale.has('capture list'));
  assert.equal(stale.size, 1); // 'journal idle' and file refs are not claims
  for (const v of ['init', 'capture create', 'journal show', 'doctor',
    'pipeline']) {
    assert.ok(referenced.has(v), `expected referenced ${v}`);
  }
  assert.ok(!referenced.has('journal idle'));
});

test('scanDocText ignores placeholders and flag-only invocations', () => {
  const verbs = new Set(['task list']);
  const { stale } = scanDocText([
    'scopegrain --help',
    'scopegrain TASK LIST',
    'scopegrain <verb> --project PATH',
  ].join('\n'), verbs);
  assert.equal(stale.size, 0);
});

test('doctor skips the drift check when a project has no docs', () => {
  const { dir, ctx } = bootstrapped();
  try {
    // Init renders instruction and contribution documents; the scan set
    // includes them, so the skip path needs a project with no markdown at
    // all. Removing only AGENTS.md/CLAUDE.md would leave CONTRIBUTING.md.
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.md')) fs.rmSync(path.join(dir, name), { force: true });
    }
    const report = runDoctor(ctx, { docsCliDrift: true });
    const check = driftCheck(report);
    assert.equal(check.ok, true);
    assert.ok(check.detail.startsWith('skipped:'));
    // The overall status is intentionally not asserted: deleting the
    // harness-owned instruction files is itself a failure for the
    // generated-files check, which is a different invariant.
  } finally { cleanup(dir); }
});

test('generated instruction files are scanned without coverage debt', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const report = runDoctor(ctx, { docsCliDrift: true });
    const check = driftCheck(report);
    // AGENTS.md + CLAUDE.md are scanned (init renders both) but they are
    // context documents: they never report 160-odd undocumented verbs.
    assert.equal(check.scannedDocs, 2);
    assert.deepEqual(check.undocumented, []);
    assert.deepEqual(check.stale, []);
    assert.equal(check.ok, true, JSON.stringify(check));
    assert.match(check.detail, /2 docs scanned; no drift/);
    assert.equal(report.status, 'ready');
  } finally { cleanup(dir); }
});

test('doctor reports documented-but-nonexistent verbs as warning-level', () => {
  const { dir, ctx } = bootstrapped();
  try {
    writeFile(dir, 'README.md', [
      '# fixture',
      'node ./bin/scopegrain.mjs capture list --project "C:\\x"',
      'node ./bin/scopegrain.mjs capture get 6666 --project "C:\\x"',
      'node ./bin/scopegrain.mjs init --project "C:\\x"',
    ].join('\n'));
    const report = runDoctor(ctx, { docsCliDrift: true });
    const check = driftCheck(report);
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.deepEqual(check.stale, ['capture get', 'capture list']);
    assert.ok(check.undocumented.length > 0);
    // Warning-level: attention without a failure count.
    assert.equal(report.status, 'needs-attention');
    assert.equal(report.summary.failures, 0);
    assert.ok(report.summary.warnings >= 1);
    assert.ok(report.warnings.some((w) => w.startsWith('docs-cli-drift')));
  } finally { cleanup(dir); }
});

test('doctor skips the drift check when the CLI source is unavailable', () => {
  const { dir, ctx } = bootstrapped();
  const fakeRoot = makeTempDir('drift-noroot');
  try {
    writeFile(dir, 'README.md',
      'node ./bin/scopegrain.mjs capture list --project "C:\\x"\n');
    const report = runDoctor(ctx, { installRoot: fakeRoot, docsCliDrift: true });
    assert.equal(driftCheck(report).ok, true);
    assert.ok(driftCheck(report).detail.startsWith('skipped:'));
  } finally { cleanup(dir); cleanup(fakeRoot); }
});

test('summary partitions checks into ok/warnings/failures', () => {
  const { dir, ctx } = bootstrapped();
  try {
    const ready = runDoctor(ctx);
    assert.equal(ready.summary.warnings, 0);
    assert.equal(ready.summary.failures, 0);
    assert.equal(ready.summary.ok,
      ready.checks.filter((c) => c.ok).length);
    writeFile(dir, '.scopegrain/discovery.json', '{corrupt');
    const bad = runDoctor(ctx);
    assert.equal(bad.status, 'needs-attention');
    assert.equal(bad.summary.failures,
      bad.checks.filter((c) => !c.ok && c.severity !== 'warning').length);
    assert.ok(bad.summary.failures >= 1);
    assert.equal(bad.summary.ok + bad.summary.failures
      + bad.checks.filter((c) => !c.ok && c.severity === 'warning').length,
    bad.checks.length);
  } finally { cleanup(dir); }
});

// --- amplified scan set --------------------------------------------------

const docRels = (root) => docFilesFor(root)
  .map((abs) => path.relative(root, abs).split(path.sep).join('/'));

test('docFilesFor scans root context docs and resources READMEs', () => {
  const dir = makeTempDir('drift-docs');
  try {
    for (const rel of ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md',
      'CHANGELOG.md', 'README.md', 'README.en.md', 'resources/README.md',
      'resources/i18n/es/README.md', 'resources/core/skills/x/README.md',
      'docs/b.md', 'docs/a.md', 'docs/en/a.md', 'notes.md']) {
      writeFile(dir, rel, '# doc\n');
    }
    // Fixed priority order: instruction/release docs, root README, bundle
    // READMEs, docs, docs/en — sorted by name inside every group.
    assert.deepEqual(docRels(dir), [
      'AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'CHANGELOG.md',
      'README.en.md', 'README.md',
      'resources/README.md', 'resources/core/skills/x/README.md',
      'resources/i18n/es/README.md',
      'docs/a.md', 'docs/b.md', 'docs/en/a.md',
    ]);
    // Deterministic across calls, and unlisted markdown stays out.
    assert.deepEqual(docFilesFor(dir), docFilesFor(dir));
    assert.ok(!docRels(dir).includes('notes.md'));
  } finally { cleanup(dir); }
});

test('docFilesFor keeps the 256-file cap with the priority order', () => {
  const dir = makeTempDir('drift-doc-cap');
  try {
    writeFile(dir, 'AGENTS.md', '# a\n');
    for (let i = 0; i < 262; i += 1) {
      writeFile(dir, `docs/doc-${String(i).padStart(3, '0')}.md`, '# d\n');
    }
    const rels = docRels(dir);
    assert.equal(rels.length, 256);
    assert.equal(rels[0], 'AGENTS.md');
    assert.equal(rels.at(-1), 'docs/doc-254.md');
  } finally { cleanup(dir); }
});

test('checkDocsCliDrift enumerates resource listings beyond MAX_DIR_ENTRIES', () => {
  const inst = capabilityInstall();
  const dir = makeTempDir('drift-resource-many');
  try {
    writeFile(dir, 'README.md', [
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'));
    for (let i = 0; i < 260; i += 1) {
      const sub = `resources/advanced/skills/skill-${String(i).padStart(3, '0')}`;
      writeFile(dir, `${sub}/README.md`, '# skill\n');
    }
    const r = checkDocsCliDrift({ projectRoot: dir, installRoot: inst });
    // README + 260 resource READMEs = 261 candidates: the walk must read
    // past the 256-entry directory cap; the 128-doc content cap still applies.
    assert.equal(r.docCandidates, 261);
    assert.equal(r.scannedDocs, 256);
    assert.equal(r.docScanTruncated, true);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.detail,
      /256 docs scanned \(cap 256 of 261 candidates; 5 not scanned\); no drift/);
  } finally {
    cleanup(inst);
    cleanup(dir);
  }
});

test('isSurfaceDoc separates documentation from context documents', () => {
  for (const rel of ['README.md', 'README.en.md', 'docs/viewer.md',
    'docs/en/viewer.md']) {
    assert.equal(isSurfaceDoc(rel), true, `${rel} is surface documentation`);
  }
  for (const rel of ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md',
    'CHANGELOG.md', 'resources/README.md', 'resources/i18n/es/README.md']) {
    assert.equal(isSurfaceDoc(rel), false, `${rel} is a context document`);
  }
});

test('context documents surface drift but never coverage debt', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-context-only');
  try {
    writeFile(proj, 'resources/README.md', [
      '# Bundle',
      'node ./bin/scopegrain.mjs bogus --project PATH',
      '`scopegrain init --project PATH`',
    ].join('\n'));
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.deepEqual(r.undocumented, []);
    assert.deepEqual(r.stale, ['bogus']);
    assert.equal(r.ok, false);
    assert.match(r.detail, /documented-but-nonexistent: bogus/);
    assert.doesNotMatch(r.detail, /never referenced/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

// --- snapshot markers ----------------------------------------------------

test('count claims are exempt only with an explicit snapshot marker', () => {
  const s = scanDocSurface([
    'Piloto 2026-11-23: 33 tools.',
    '',
    'Al 2026-11-24: 33 tools.',
    '',
    '2026-11-24 inventory: 33 tools.',
    '',
    'Observados (2026-11-23): 33 tools.',
  ].join('\n'));
  // A bare date is not a marker: the paragraph keeps its claim checked.
  assert.deepEqual(s.counts.map((c) => c.dated), [false, true, true, true]);
});

test('a dated paragraph without a marker still reports count drift', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-snapshot');
  try {
    writeFile(proj, 'README.md', [
      '# fixture',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
      '',
      'Pilot session 2026-11-23: the MCP had 33 tools.',
      '',
      'Inventario al 2026-11-24: el MCP ofrecia 33 tools.',
    ].join('\n'));
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.deepEqual(r.counts, [
      'README.md: claimed 33 tools, code has 2',
    ]);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

// --- foreign argv vocabulary + scan cap declaration (309) ----------------

test('bare mentions of flags documented as foreign argv are not Scopegrain flag claims (309)', () => {
  const s = scanDocSurface([
    'Threshold: `--test-coverage-lines=79`, applied in the CI step.',
    '',
    '| CI | `node --test --experimental-test-coverage --test-coverage-lines=79 tests/*.test.mjs` |',
    '',
    '`scopegrain init --test-coverage-lines` claims a Scopegrain flag.',
    '',
    '`node ./bin/scopegrain.mjs init --spectral` is the Scopegrain entrypoint.',
    '',
    'Use `--phantom` for nothing.',
    'Use `--spectral` bare too.',
  ].join('\n'));
  // The bare threshold mention documents the Node test runner flag that
  // the table row invokes; it is not a claim about the Scopegrain CLI.
  assert.ok(!s.flags.get('--test-coverage-lines')?.has('span'),
    `flags: ${JSON.stringify([...s.flags].map(([f, v]) => [f, [...v]]))}`);
  // A Scopegrain invocation still claims its argv, even when the same flag
  // is foreign vocabulary elsewhere in the document.
  assert.ok(s.flags.get('--test-coverage-lines')?.has('invoke'));
  assert.ok(s.flags.get('--phantom')?.has('span'));
  // The `node bin/scopegrain.mjs` entrypoint is Scopegrain, not foreign:
  // its argv stays claimed by both the invocation and the bare mention.
  assert.ok(s.flags.get('--spectral')?.has('invoke'));
  assert.ok(s.flags.get('--spectral')?.has('span'));
});

test('checkDocsCliDrift declares when the 256-doc scan cap truncates candidates (309)', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-doc-cap-declared');
  try {
    writeFile(proj, 'README.md', [
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'));
    for (let i = 0; i < 130; i += 1) {
      const name = `doc-${String(i).padStart(3, '0')}.md`;
      writeFile(proj, `docs/${name}`, '# Guia\n');
      writeFile(proj, `docs/en/${name}`, '# Guide\n');
    }
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    // 261 candidates (README + 130 ES/EN pairs); the scan stays capped.
    assert.equal(r.scannedDocs, 256);
    assert.equal(r.docCandidates, 261);
    assert.equal(r.docScanTruncated, true);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.detail,
      /256 docs scanned \(cap 256 of 261 candidates; 5 not scanned\); no drift/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('scanner ignores escaped backticks, qualified counts and negated flags', () => {
  // Escaped backticks inside prose are not inline-code invocations.
  const verbs = new Set(['doctor', 'task list']);
  const escaped = scanDocText(
    'run \\`scopegrain doctor\\` or restart the host', verbs);
  assert.equal(escaped.stale.size, 0);
  assert.ok(!escaped.referenced.has('doctor'));
  // Qualified counts describe a subset, not the whole surface.
  const qualified = scanDocSurface([
    '**30 herramientas MCP mutantes de Scopegrain**',
    '(49 de 79 tools); its 30 local write tools mutate only',
    '.agents/mcp_config.json (22 herramientas de solo lectura) e invoco',
    '79 tools are advertised here',
  ].join('\n'));
  assert.deepEqual(qualified.counts.map((c) => c.n), [79]);
  // Negated flag mentions document absence, not a claim.
  const negated = scanDocSurface([
    'En esta porcion no se expone el flag `--min-risk` en la capa CLI.',
    '',
    'No existe un flag',
    '`--refresh-existing` en esta porcion; usa `--entry`.',
    '',
    'El flag `--active-flag` si se expone.',
  ].join('\n'));
  const flagNames = [...negated.flags.keys()];
  assert.ok(!flagNames.includes('--min-risk'), flagNames.join(','));
  assert.ok(!flagNames.includes('--refresh-existing'), flagNames.join(','));
  assert.ok(flagNames.includes('--active-flag'), flagNames.join(','));
});

// --- internal links ------------------------------------------------------

test('scanDocLinks keeps relative targets and drops non-path claims', () => {
  assert.deepEqual(scanDocLinks([
    'See [guide](guide.md) and [section](#local) and [web](https://x.test/a).',
    'Image ![shot](assets/shot.png) and [anchored](../README.md#inicio).',
    '```',
    '[fenced](nope.md)',
    '```',
    '[site](/api/health) [proto](//cdn.test/x) [mail](mailto:a@b.test)',
  ].join('\n')), ['guide.md', 'assets/shot.png', '../README.md']);
});

test('drift reports broken internal links and accepts resolvable ones', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-links');
  try {
    writeFile(proj, 'README.md', '# fixture\n');
    writeFile(proj, 'docs/guide.md', [
      '# Guia',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
      '',
      '[ok](../README.md) [ancla](#seccion) [roto](missing.md)',
    ].join('\n'));
    writeFile(proj, 'docs/en/guide.md', '# Guide\n');
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.deepEqual(r.links, ["docs/guide.md: broken link 'missing.md'"]);
    assert.equal(r.ok, false);
    assert.match(r.detail, /broken links: docs\/guide\.md/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('broken-link findings are capped and marked', () => {
  const inst = capabilityInstall();
  const proj = makeTempDir('drift-links-cap');
  try {
    const lines = [
      '# fixture',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ];
    for (let i = 0; i < 22; i += 1) {
      lines.push(`[x](missing-${String(i).padStart(2, '0')}.md)`);
    }
    writeFile(proj, 'README.md', lines.join('\n'));
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.equal(r.links.length, 21);
    assert.equal(r.links.at(-1), '+2 more broken links');
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});
