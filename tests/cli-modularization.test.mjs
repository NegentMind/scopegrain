// SPDX-License-Identifier: Apache-2.0
// CLI modularization boundary: cli.mjs remains the thin dispatcher while
// command handlers live in cohesive src/cli/ modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractCliVerbs } from '../src/core/docs-cli-drift.mjs';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI_DIR = path.join(ROOT, 'src', 'cli');

const EXPECTED_HANDLERS = [
  'cmdActivity', 'cmdAdopt', 'cmdApproval', 'cmdArtifact', 'cmdAssess',
  'cmdBackup', 'cmdCapture', 'cmdCatalog', 'cmdConstitution', 'cmdContext',
  'cmdDist', 'cmdGoal', 'cmdHelper', 'cmdHooks', 'cmdHost', 'cmdInit',
  'cmdInvestigate', 'cmdJournal', 'cmdMemory', 'cmdMethodology', 'cmdMetrics',
  'cmdMigration',
  'cmdNote', 'cmdSkills',
  'cmdOwnedFormalArtifact', 'cmdOwnedSpecification', 'cmdPlan', 'cmdReport',
  'cmdResource', 'cmdRestore', 'cmdRule', 'cmdSavepoint', 'cmdSession', 'cmdStructure',
  'cmdEval', 'cmdTask', 'cmdTypedArtifact', 'cmdUninstall', 'cmdUpdate', 'cmdUserConfig',
  'cmdVantaDB', 'cmdVerify', 'cmdView', 'cmdWorkflow', 'cmdWorkspace',
  'cmdWorktree', 'cmdTools',
];

test('cli.mjs is a thin dispatcher with no command handler definitions', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'cli.mjs'), 'utf8');
  // Grows only with the canonical surface it dispatches (the skills family
  // added five verbs; earlier the tools family and opt-in flags did). The
  // bound keeps handlers out of the dispatcher. Count content lines only:
  // the trailing newline is not an extra line.
  const contentLines = source.replace(/\n$/, '').split('\n').length;
  assert.ok(contentLines <= 737,
    `cli.mjs grew to ${contentLines} content lines (cap 737)`);
  assert.equal(/^(?:export\s+)?(?:async\s+)?function\s+cmd\w+/m.test(source), false);
  for (const marker of ['const VALUE_FLAGS', 'const BOOL_FLAGS',
    'const REJECTED_FLAGS', 'function parseArgs']) {
    assert.ok(source.includes(marker), `dispatcher missing ${marker}`);
  }
});

test('the dispatcher shim and canonical command specs expose identical verbs', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src', 'cli.mjs'), 'utf8');
  const shimVerbs = extractCliVerbs(source);
  assert.ok(shimVerbs !== null);
  assert.deepEqual(shimVerbs, Object.keys(COMMAND_SPECS));
  assert.equal(shimVerbs.length, 213);
});

test('all command handlers are exported from cli modules without a cycle to cli.mjs', () => {
  const files = fs.readdirSync(CLI_DIR).filter((name) => name.endsWith('.mjs'));
  const exported = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(CLI_DIR, file), 'utf8');
    assert.equal(/from\s+['"](?:\.\.\/)?cli\.mjs['"]/.test(source), false,
      `${file} imports cli.mjs`);
    for (const match of source.matchAll(/^export\s+async\s+function\s+(cmd\w+)/gm)) {
      exported.push(match[1]);
    }
  }
  assert.deepEqual(exported.sort(), EXPECTED_HANDLERS.sort());
});
