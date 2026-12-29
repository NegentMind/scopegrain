// SPDX-License-Identifier: Apache-2.0
// docs-cli-drift surface checks (audit G13): documented --flags that no
// CLI literal declares, numeric count claims that diverge from code, and
// ES/EN section parity — all warning-level on synthetic fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkDocsCliDrift, extractCliFlags, extractMcpToolNames,
  headingSignature, scanDocSurface, scanDocText,
} from '../src/core/docs-cli-drift.mjs';
import { cleanup, makeTempDir, writeFile } from './helpers.mjs';

const INSTALL_ROOT = fileURLToPath(new URL('..', import.meta.url));

const CLI_SRC = [
  "const VALUE_FLAGS = new Set(['--project', '--config', '--timeout']);",
  "const BOOL_FLAGS = new Set(['--apply', '--help']);",
  "const REJECTED_FLAGS = new Set(['--yes', '--force']);",
  '// a --commented flag in prose is not a literal',
  'const COMMANDS = {',
  "  init: { flags: ['--project', '--apply'], pos: 0,",
  "    usage: 'init --project PATH [--apply]' },",
  "  doctor: { flags: ['--project'], pos: 0,",
  "    usage: 'doctor --project PATH' },",
  "  'verify run': { flags: ['--project', '--timeout'], pos: 1,",
  "    usage: 'verify run ID --project PATH [--timeout MS]' },",
  '};',
].join('\n');

const MCP_SRC = [
  'const tools = [',
  "  { name: 'scopegrain_alpha' },",
  "  { name: 'scopegrain_beta' },",
  "  { name: 'scopegrain_gamma' },",
  "  { name: 'scopegrain_alpha' },",
  "  { name: 'other_tool' },",
  '];',
].join('\n');

function install() {
  const root = makeTempDir('drift-install');
  writeFile(root, 'src/cli.mjs', CLI_SRC);
  writeFile(root, 'src/mcp/server.mjs', MCP_SRC);
  return root;
}

function project(files) {
  const root = makeTempDir('drift-proj');
  for (const [rel, text] of Object.entries(files)) {
    writeFile(root, rel, text);
  }
  return root;
}

test('extractCliFlags reads literals from sets, flag lists and usages', () => {
  const flags = extractCliFlags(CLI_SRC);
  for (const f of ['--project', '--config', '--timeout', '--apply',
    '--help', '--yes', '--force']) {
    assert.ok(flags.has(f), `missing ${f}`);
  }
  assert.ok(!flags.has('--commented'), 'comments are not literals');
  assert.ok(!flags.has('init'));
  const real = extractCliFlags(fs.readFileSync(
    path.join(INSTALL_ROOT, 'src', 'cli.mjs'), 'utf8'));
  for (const f of ['--project', '--apply', '--timeout', '--fail-on-error',
    '--yes', '--force', '--token-limit']) {
    assert.ok(real.has(f), `real cli.mjs missing ${f}`);
  }
});

test('extractMcpToolNames counts unique scopegrain_ tool literals', () => {
  const names = extractMcpToolNames(MCP_SRC);
  assert.equal(names.size, 3);
  assert.ok(!names.has('other_tool'));
  const real = extractMcpToolNames(fs.readFileSync(
    path.join(INSTALL_ROOT, 'src', 'mcp', 'server.mjs'), 'utf8'));
  assert.equal(real.size, 60);
});

test('scanDocSurface collects Scopegrain spans without foreign runtime leakage', () => {
  const s = scanDocSurface([
    '`scopegrain init --project PATH --bogus` runs setup.',
    'The `--phantom` flag is documented Scopegrain prose.',
    '`node --check src/example.mjs` validates a runtime file,',
    'then `--check` remains a foreign runtime flag in this wrapped item.',
    '`node scripts/generate-docs.mjs --check` is read-only; use it,',
    'then rerun `--check` after refreshing generated documentation.',
    '`node --test tests/x.test.mjs` runs tests,',
    'and `--test` is foreign here.',
    'The `--flag=value` placeholder is documentation metasyntax.',
    'The `--flag value` placeholder is documentation metasyntax.',
    'npm installs need `--no-audit` on this line.',
    '```text',
    'scopegrain verify run ID --timeout MS --gone',
    '```',
  ].join('\n'));
  assert.ok(s.flags.get('--bogus')?.has('invoke'));
  assert.ok(s.flags.get('--phantom')?.has('span'));
  assert.ok(s.flags.get('--gone')?.has('invoke'));
  assert.ok(s.flags.get('--project')?.has('invoke'));
  for (const foreign of ['--check', '--test', '--no-audit']) {
    assert.ok(!s.flags.has(foreign), `${foreign} is foreign-command argv`);
  }
  assert.ok(!s.flags.has('--flag'), 'exact --flag is a doc placeholder');
});

test('scanDocSurface captures numeric claims for later classification', () => {
  const s = scanDocSurface([
    'El servidor MCP ofrece 33 herramientas.',
    'La CLI expone 141 verbos.',
    'git necesita 2 comandos.',
    'Hay 3 pasos en la receta.',
  ].join('\n'));
  assert.equal(s.counts.length, 3);
  assert.deepEqual(
    s.counts.map((c) => c.unit),
    ['herramientas', 'verbos', 'comandos']);
});

test('headingSignature counts ATX levels and ignores fenced blocks', () => {
  assert.deepEqual(
    headingSignature('# A\n## B\n```\n# not a heading\n```\n### C\n'),
    [1, 2, 3]);
  assert.deepEqual(headingSignature('no headings\n'), []);
});

test('drift flags documented flags with no CLI literal (span + example)', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      '`scopegrain init --project PATH` works.',
      '`scopegrain doctor --project PATH` too.',
      'Use `--ghost` for nothing.',
      '```text',
      'scopegrain verify run ID --project PATH --timeout MS --spectral',
      '```',
    ].join('\n'),
  });
  try {
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.equal(r.ok, false);
    assert.ok(r.flags.includes('--ghost(span)'));
    assert.ok(r.flags.includes('--spectral(invoke)'));
    assert.deepEqual(r.stale, []);
    assert.deepEqual(r.undocumented, []);
    assert.match(r.detail, /--ghost/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('drift ignores exact --flag placeholder without hiding unknown flags', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      '`scopegrain init --project PATH --flag=value` documents values.',
      '`scopegrain doctor --project PATH --flag valor` documents values.',
      '`scopegrain verify run ID --project PATH --timeout MS` verifies.',
      'Use `--flag-other` for an unknown but real-looking flag.',
      'Use `--ghost` for nothing.',
      '```text',
      'scopegrain verify run ID --project PATH --timeout MS --spectral',
      '```',
    ].join('\n'),
  });
  try {
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.deepEqual(r.flags, [
      '--flag-other(span)',
      '--ghost(span)',
      '--spectral(invoke)',
    ]);
    assert.ok(!r.flags.some((flag) => flag.startsWith('--flag(')));
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('drift flags count claims that diverge from code, ignores unguarded', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      'El servidor MCP ofrece 33 herramientas.',
      'La CLI expone 3 verbos.',
      '`resources/` — 5 skills · 2 commands',
      'Una nota suelta: 9 tools sin contexto.',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'),
  });
  try {
    const r = checkDocsCliDrift(
      { projectRoot: proj, installRoot: inst, catalog: null });
    assert.deepEqual(r.counts, [
      'README.md: claimed 33 herramientas, code has 3',
    ]);
    assert.match(r.detail, /count drift/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('drift exempts count claims only under an explicit snapshot marker', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      'Pilot session 2026-11-23: the MCP had 33 tools and the CLI 3 verbos.',
      '',
      'Inventario al 2026-11-24: el MCP ofrecia 33 herramientas.',
      '',
      'El servidor MCP ofrece 33 herramientas.',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'),
  });
  try {
    const r = checkDocsCliDrift(
      { projectRoot: proj, installRoot: inst, catalog: null });
    // A bare date no longer exempts the paragraph (the pilot line is
    // reported); the "al 2026-11-24" snapshot marker still does, and the
    // undated current-state claim keeps diverging.
    assert.deepEqual(r.counts, [
      'README.md: claimed 33 herramientas, code has 3',
      'README.md: claimed 33 tools, code has 3',
    ]);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('drift compares catalog-anchored counts against the catalog', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      'resources/ — 7 commands · 2 skills',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'),
  });
  const catalog = {
    byKey: new Map([
      ['command/a', {}], ['command/b', {}], ['skill/x', {}], ['skill/y', {}],
    ]),
    aliases: [],
  };
  try {
    const r = checkDocsCliDrift(
      { projectRoot: proj, installRoot: inst, catalog });
    assert.equal(r.counts.length, 1);
    assert.match(r.counts[0], /claimed 7 commands, code has 2/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('drift reports ES/EN section parity gaps both directions', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH`',
    ].join('\n'),
    'docs/guide.md': '# Guia\n\n## Uso\n\n### Detalle\n',
    'docs/en/guide.md': '# Guide\n\n## Usage\n',
    'docs/solo-es.md': '# Solo\n',
    'docs/en/solo-en.md': '# Only\n',
  });
  try {
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.ok(r.parity.includes(
      'docs/guide.md vs docs/en/guide.md: h3: 1 vs 0'));
    assert.ok(r.parity.includes(
      'docs/solo-es.md: no docs/en/solo-es.md pair'));
    assert.ok(r.parity.includes(
      'docs/en/solo-en.md: no docs/solo-en.md pair'));
    assert.match(r.detail, /es\/en gaps/);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('a clean doc set reports no drift at all', () => {
  const inst = install();
  const proj = project({
    'README.md': [
      '# fixture',
      '`scopegrain init --project PATH`',
      '`scopegrain doctor --project PATH`',
      '`scopegrain verify run ID --project PATH --timeout MS`',
      'El MCP expone 3 tools.',
    ].join('\n'),
    'docs/guide.md': '# Guia\n\n## Uso\n',
    'docs/en/guide.md': '# Guide\n\n## Usage\n',
  });
  try {
    const r = checkDocsCliDrift({ projectRoot: proj, installRoot: inst });
    assert.equal(r.ok, true);
    assert.match(r.detail, /no drift/);
    assert.deepEqual(r.flags, []);
    assert.deepEqual(r.counts, []);
    assert.deepEqual(r.parity, []);
    assert.deepEqual(r.links, []);
  } finally {
    cleanup(inst);
    cleanup(proj);
  }
});

test('scanDocText longest-match credits three-token verbs with 2-token fallback (task 680)', () => {
  const verbs = new Set(['journal show', 'journal legal-hold place',
    'journal legal-hold list', 'journal legal-hold release']);
  const doc = [
    '```text',
    'scopegrain journal legal-hold place OPERATION --project PATH --apply',
    'scopegrain journal legal-hold list --project PATH',
    'scopegrain journal show 11111111-2222-4333-8444-555555555555 --project PATH',
    '```',
    'The `journal legal-hold release` verb lifts a mark.',
    'An invented third token: `scopegrain journal show inventedverb --project PATH`.',
  ].join('\n');
  const { referenced, stale } = scanDocText(doc, verbs);
  // Real three-token invocations credit the full verb, never stale 2-token.
  assert.ok(referenced.has('journal legal-hold place'), `referenced: ${[...referenced]}`);
  assert.ok(referenced.has('journal legal-hold list'), `referenced: ${[...referenced]}`);
  assert.ok(!stale.has('journal legal-hold'), `stale: ${[...stale]}`);
  // Prose span crediting: the bare three-token mention also credits.
  assert.ok(referenced.has('journal legal-hold release'), `referenced: ${[...referenced]}`);
  // Two-token verb with a positional falls back to the 2-token candidate.
  assert.ok(referenced.has('journal show'), `referenced: ${[...referenced]}`);
  assert.ok(!stale.has('journal show'), `stale: ${[...stale]}`);
  // An invented third token credits nothing beyond the real 2-token verb.
  assert.ok(!referenced.has('journal show inventedverb'));
  assert.ok(!stale.has('journal show inventedverb'), `stale: ${[...stale]}`);
});
