// SPDX-License-Identifier: Apache-2.0
// Pins the core dependency-boundary lint (ADR 0003): every existing
// cross-surface or child_process import in src/core is explicitly
// allowlisted, the no-restricted-imports rule is present, and synthetic
// boundary violations are reported by ESLint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config, {
  CORE_CHILD_PROCESS_ALLOWLIST, CORE_SURFACE_ALLOWLIST, CORE_SURFACES,
} from '../eslint.config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'src', 'core');

function coreFiles(dir = CORE, rel = 'src/core') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const childRel = `${rel}/${entry.name}`;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...coreFiles(abs, childRel));
    else if (entry.name.endsWith('.mjs')) out.push(childRel);
  }
  return out;
}

function importsOf(rel) {
  const source = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
  const specs = [];
  for (const match of source.matchAll(
    /(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)) {
    specs.push(match[1]);
  }
  return specs;
}

test('core child_process allowlist equals the actual importing modules', () => {
  const actual = [];
  for (const rel of coreFiles()) {
    if (importsOf(rel).some((spec) => spec === 'node:child_process')) {
      actual.push(rel);
    }
  }
  assert.deepEqual(actual.sort(), [...CORE_CHILD_PROCESS_ALLOWLIST].sort());
});

test('core surface allowlist equals the actual cross-surface imports', () => {
  const actual = {};
  for (const rel of coreFiles()) {
    const cross = importsOf(rel).filter((spec) => {
      const match = /^(?:\.\.\/)+(hosts|adapters|mcp|api|cli|integrations|discovery|telemetry)\//.exec(spec);
      return match !== null;
    });
    if (cross.length > 0) actual[rel] = [...new Set(cross)].sort();
  }
  const expected = {};
  for (const [file, specs] of Object.entries(CORE_SURFACE_ALLOWLIST)) {
    expected[file] = [...specs].sort();
  }
  assert.deepEqual(actual, expected);
  assert.ok(CORE_SURFACES.includes('hosts'));
  assert.ok(CORE_SURFACES.includes('integrations'));
});

test('eslint config carries no-restricted-imports for src/core and allowlisted overrides', () => {
  const coreBlock = config.find((block) =>
    Array.isArray(block.files) && block.files.includes('src/core/**/*.mjs')
      && block.rules && block.rules['no-restricted-imports']);
  assert.ok(coreBlock, 'missing src/core no-restricted-imports block');
  const rule = coreBlock.rules['no-restricted-imports'];
  const patterns = rule[1].patterns;
  const regexes = patterns.map((p) => p.regex).join('\n');
  assert.match(regexes, /node:/);
  assert.match(regexes, /child_process/);
  assert.match(regexes, /hosts\|adapters\|mcp\|api\|cli\|integrations/);
  for (const file of [
    ...CORE_CHILD_PROCESS_ALLOWLIST, ...Object.keys(CORE_SURFACE_ALLOWLIST),
  ]) {
    const override = config.find((block) =>
      Array.isArray(block.files) && block.files.includes(file)
        && block.rules && block.rules['no-restricted-imports']);
    assert.ok(override, `missing allowlist override for ${file}`);
  }
});

test('ESLint rejects synthetic boundary violations but accepts allowed imports', async (t) => {
  let ESLint;
  try {
    ({ ESLint } = await import('eslint'));
  } catch {
    t.skip('eslint is not installed');
    return;
  }
  const eslint = new ESLint({ cwd: ROOT });
  const cases = [
    ['src/core/__probe_external__.mjs', "import x from 'zod';\nexport default x;\n"],
    ['src/core/__probe_child__.mjs', "import { spawn } from 'node:child_process';\nexport default spawn;\n"],
    ['src/core/__probe_surface__.mjs', "import '../hosts/home.mjs';\n"],
  ];
  for (const [filePath, code] of cases) {
    const [result] = await eslint.lintText(code, { filePath });
    assert.ok(result.messages.some((m) => m.ruleId === 'no-restricted-imports'),
      `expected boundary error for ${filePath}`);
  }
  const [ok] = await eslint.lintText("import fs from 'node:fs';\nexport default fs;\n",
    { filePath: 'src/core/__probe_allowed__.mjs' });
  assert.equal(ok.messages.filter((m) => m.ruleId === 'no-restricted-imports').length, 0);
});
