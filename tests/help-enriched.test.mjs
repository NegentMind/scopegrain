// SPDX-License-Identifier: Apache-2.0
// Task e6fd1d54 + 4f9bdead: family --help lists the family's subcommands
// (bounded), per-verb --help is brief by default and --full carries required
// flags, input schema, example, exit codes and output envelope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/cli.mjs';
import { COMMAND_SPECS } from '../src/cli/surface.mjs';
import { fakeIO } from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);

test('task --help lists task subcommands instead of the global table', async () => {
  const io = fakeIO();
  assert.equal(await run(['task', '--help'], io), 0);
  assert.deepEqual(io.out.stderr, []);
  const help = lastJson(io);
  const expected = Object.keys(COMMAND_SPECS)
    .filter((key) => key.startsWith('task '))
    .map((key) => key.slice('task '.length));
  assert.equal(help.family, 'task');
  assert.equal(help.mode, 'brief');
  assert.deepEqual(help.subcommandNames, expected);
  assert.ok(Buffer.byteLength(io.out.stdout.at(-1), 'utf8') < 10000,
    'brief family help must stay bounded, not the 64KB global table');
  // --full carries the enriched subcommand entries.
  const fullIo = fakeIO();
  assert.equal(await run(['task', '--help', '--full'], fullIo), 0);
  const full = lastJson(fullIo);
  assert.equal(full.mode, 'full');
  assert.ok(full.subcommands.some((s) => s.command === 'task list'));
  assert.ok(full.subcommands.some((s) => s.command === 'task create'));
  assert.ok(!full.subcommands.some((s) => s.command.startsWith('journal ')));
  // Other families resolve the same way.
  for (const family of ['journal', 'dist', 'eval']) {
    const f = fakeIO();
    assert.equal(await run([family, '--help', '--full'], f), 0, family);
    const payload = lastJson(f);
    assert.equal(payload.family, family);
    assert.ok(payload.subcommands.length > 0, family);
    assert.ok(payload.subcommands.every(
      (s) => s.command.startsWith(`${family} `)), family);
  }
});

test('task create --help documents required flags, input schema, example and output', async () => {
  const io = fakeIO();
  assert.equal(await run(['task', 'create', '--help', '--full'], io), 0);
  const help = lastJson(io);
  assert.equal(help.command, 'task create');
  assert.equal(help.mode, 'full');
  assert.ok(help.required.includes('--project'));
  assert.ok(help.required.includes('--input'));
  assert.deepEqual(help.requiredFlags, help.required);
  for (const field of ['title', 'contract', 'authorContext', 'scope',
    'methodology', 'priority', 'backlog']) {
    assert.ok(Object.hasOwn(help.inputSchema, field),
      `task create help omits input field ${field}`);
  }
  assert.equal(help.inputSchema.title.required, true);
  assert.equal(typeof help.example, 'string');
  assert.match(help.example, /^scopegrain task create /);
  assert.ok(help.example.includes('--project'));
  assert.equal(help.exitCodes['0'], 'success; JSON result on stdout');
  assert.match(help.exitCodes['1'], /error/);
  assert.match(help.exitCodes['2'], /INVALID_ARGS/);
  assert.equal(help.output.format, 'json-stdout');
  assert.match(help.output.envelope, /JSON/);
  assert.match(help.output.shape, /mode/);
  assert.equal(help.flagDetails['--input'].includes('JSON'), true);
});

test('task list --help exposes filters, summary and pagination metadata', async () => {
  const io = fakeIO();
  assert.equal(await run(['task', 'list', '--help', '--full'], io), 0);
  const help = lastJson(io);
  assert.equal(help.command, 'task list');
  for (const flag of ['--state', '--priority', '--backlog', '--limit',
    '--cursor', '--summary', '--fields']) {
    assert.ok(help.flags.includes(flag), `missing flag ${flag}`);
    assert.equal(typeof help.flagDetails[flag], 'string', flag);
  }
  assert.ok(help.required.includes('--project'));
  assert.match(help.example, /task list/);
  assert.match(help.example, /--state PLAN/);
  assert.match(help.output.shape, /summary/i);
  assert.ok(Array.isArray(help.notes) && help.notes.length > 0);
});

test('every canonical verb has bounded brief help by default', async () => {
  for (const key of Object.keys(COMMAND_SPECS)) {
    const io = fakeIO();
    assert.equal(await run([...key.split(' '), '--help'], io), 0, key);
    const help = lastJson(io);
    assert.equal(help.command, key, key);
    assert.equal(help.mode, 'brief', key);
    assert.ok(Array.isArray(help.required), key);
    assert.ok(help.required.every((f) => help.flags.includes(f)), key);
    assert.equal(help.inputSchema, undefined, key);
    assert.equal(help.flagDetails, undefined, key);
    assert.equal(typeof help.description, 'string', key);
    assert.ok(Buffer.byteLength(io.out.stdout.at(-1), 'utf8') < 20000,
      `${key} help exceeded 20KB`);
  }
});

test('every canonical verb has bounded enriched help metadata under --full', async () => {
  for (const key of Object.keys(COMMAND_SPECS)) {
    const io = fakeIO();
    assert.equal(await run([...key.split(' '), '--help', '--full'], io), 0, key);
    const help = lastJson(io);
    assert.equal(help.command, key, key);
    assert.equal(help.mode, 'full', key);
    assert.ok(Array.isArray(help.required), key);
    assert.ok(help.required.every((f) => help.flags.includes(f)), key);
    assert.ok(help.inputSchema === null
      || typeof help.inputSchema === 'object', key);
    assert.match(help.example, /^scopegrain /, key);
    assert.ok(help.exitCodes && help.output, key);
    assert.ok(Buffer.byteLength(io.out.stdout.at(-1), 'utf8') < 20000,
      `${key} help exceeded 20KB`);
  }
});
