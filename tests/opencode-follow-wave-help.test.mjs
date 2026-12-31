// SPDX-License-Identifier: Apache-2.0
// Task 4f9bdead: CLI help is brief bounded by default and --full shows the
// enriched payload under a documented token budget. Size pins for every
// command/family and ES/EN documentation parity of the declared budgets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import { COMMAND_SPECS, HELP_BUDGETS } from '../src/cli/surface.mjs';
import { TOKEN_ESTIMATOR } from '../src/core/tokens.mjs';
import { fakeIO } from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const prettyTokens = (value) => Math.ceil(
  Buffer.byteLength(JSON.stringify(value, null, 2), 'utf8') / 4);

test('help budgets are exported, documented and estimator-consistent', async () => {
  assert.deepEqual(HELP_BUDGETS, {
    briefVerb: 300,
    briefFamily: 300,
    fullVerb: 1500,
    fullFamily: 4000,
    briefGlobal: 800,
    fullGlobal: 20000,
  });
  for (const rel of ['docs/cli-reference.md', 'docs/en/cli-reference.md']) {
    const doc = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(doc, /--brief/, `${rel}: --brief undocumented`);
    assert.match(doc, /--full/, `${rel}: --full undocumented`);
    for (const value of Object.values(HELP_BUDGETS)) {
      assert.ok(doc.includes(String(value)),
        `${rel}: budget ${value} undocumented`);
    }
    assert.ok(doc.includes(TOKEN_ESTIMATOR),
      `${rel}: estimator ${TOKEN_ESTIMATOR} undocumented`);
  }
});

test('every verb --help is brief by default within the documented budget',
  async () => {
    for (const key of Object.keys(COMMAND_SPECS)) {
      const io = fakeIO();
      assert.equal(await run([...key.split(' '), '--help'], io), 0, key);
      const help = lastJson(io);
      assert.equal(help.command, key);
      assert.equal(help.mode, 'brief', key);
      assert.equal(help.budget.estimator, TOKEN_ESTIMATOR, key);
      assert.equal(help.budget.maxEstimatedTokens, HELP_BUDGETS.briefVerb, key);
      assert.equal(help.flagDetails, undefined, key);
      assert.equal(help.inputSchema, undefined, key);
      assert.equal(help.example, undefined, key);
      assert.ok(prettyTokens(help) <= HELP_BUDGETS.briefVerb,
        `${key}: brief help ${prettyTokens(help)} estimates exceeds ${HELP_BUDGETS.briefVerb}`);
    }
  });

test('every verb --help --full stays within the documented full budget',
  async () => {
    for (const key of Object.keys(COMMAND_SPECS)) {
      const io = fakeIO();
      assert.equal(await run([...key.split(' '), '--help', '--full'], io), 0, key);
      const help = lastJson(io);
      assert.equal(help.mode, 'full', key);
      assert.equal(help.budget.maxEstimatedTokens, HELP_BUDGETS.fullVerb, key);
      assert.ok(help.flagDetails !== undefined, key);
      assert.ok(prettyTokens(help) <= HELP_BUDGETS.fullVerb,
        `${key}: full help ${prettyTokens(help)} estimates exceeds ${HELP_BUDGETS.fullVerb}`);
    }
  });

test('families --help are brief by default and --full stays bounded', async () => {
  const families = [...new Set(Object.keys(COMMAND_SPECS)
    .filter((key) => key.includes(' '))
    .map((key) => key.split(' ')[0]))];
  for (const family of families) {
    const briefIo = fakeIO();
    assert.equal(await run([family, '--help'], briefIo), 0, family);
    const brief = lastJson(briefIo);
    assert.equal(brief.mode, 'brief', family);
    assert.equal(brief.budget.maxEstimatedTokens, HELP_BUDGETS.briefFamily);
    assert.ok(Array.isArray(brief.subcommandNames), family);
    assert.equal(brief.subcommands, undefined, family);
    assert.ok(prettyTokens(brief) <= HELP_BUDGETS.briefFamily,
      `${family}: brief family ${prettyTokens(brief)} exceeds ${HELP_BUDGETS.briefFamily}`);

    const fullIo = fakeIO();
    assert.equal(await run([family, '--help', '--full'], fullIo), 0, family);
    const full = lastJson(fullIo);
    assert.equal(full.mode, 'full', family);
    assert.equal(full.budget.maxEstimatedTokens, HELP_BUDGETS.fullFamily);
    assert.ok(Array.isArray(full.subcommands), family);
    assert.ok(prettyTokens(full) <= HELP_BUDGETS.fullFamily,
      `${family}: full family ${prettyTokens(full)} exceeds ${HELP_BUDGETS.fullFamily}`);
  }
});

test('--brief is the explicit default; --brief with --full is INVALID_ARGS',
  async () => {
    const io = fakeIO();
    assert.equal(await run(['task', 'list', '--help', '--brief'], io), 0);
    const help = lastJson(io);
    assert.equal(help.mode, 'brief');
    assert.equal(help.command, 'task list');

    const bad = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--help', '--brief', '--full'], bad), 2);
    const err = JSON.parse(bad.out.stderr.at(-1)).error;
    assert.equal(err.code, 'INVALID_ARGS');
    assert.match(err.message, /--brief and --full are mutually exclusive/);
  });

test('global --help is brief by default and --full returns the complete table', async () => {
  const briefIo = fakeIO();
  assert.equal(await run(['--help'], briefIo), 0);
  const brief = lastJson(briefIo);
  assert.equal(brief.mode, 'brief');
  assert.equal(brief.budget.maxEstimatedTokens, HELP_BUDGETS.briefGlobal);
  assert.ok(Array.isArray(brief.families));
  assert.equal(brief.commands, undefined);
  assert.ok(prettyTokens(brief) <= HELP_BUDGETS.briefGlobal,
    `brief global help ${prettyTokens(brief)} exceeds ${HELP_BUDGETS.briefGlobal}`);

  const fullIo = fakeIO();
  assert.equal(await run(['--help', '--full'], fullIo), 0);
  const full = lastJson(fullIo);
  assert.equal(full.mode, 'full');
  assert.equal(full.budget.maxEstimatedTokens, HELP_BUDGETS.fullGlobal);
  assert.ok(Array.isArray(full.commands) && full.commands.length > 0);
  assert.ok(prettyTokens(full) <= HELP_BUDGETS.fullGlobal,
    `full global help ${prettyTokens(full)} exceeds ${HELP_BUDGETS.fullGlobal}`);

  const bad = fakeIO();
  assert.equal(await run(['--help', '--brief', '--full'], bad), 2);
});
