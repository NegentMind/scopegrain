// SPDX-License-Identifier: Apache-2.0
// UX surface fixes: per-command help, GNU flag forms, --project
// autodetection, INVALID_ARGS exit code, --fields/--compact projection,
// wizard prompts on stderr, strict token/--version contracts and the
// family subcommand listing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  COMMAND_SPECS, DAILY_FAVORITES, INTENTIONS, advancedCommands,
  describeCommand, intentionHelpResult, isAdvancedCommand, isMutatingCommand,
} from '../src/cli/surface.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  bootstrappedMiniCtx, cleanup, fakeIO, makeTempDir,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const errPayload = (io) => JSON.parse(io.out.stderr[io.out.stderr.length - 1]);

function enrolled() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx: resolveContext({ project: dir }) };
}

// cwd outside any project tree (os tmp, never the repo): autodetection
// must find no marker so the legacy missing-flag error is preserved.
function outsideDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ux-outside-'));
}

async function chdir(dir, fn) {
  const prev = process.cwd();
  process.chdir(dir);
  try { return await fn(); } finally { process.chdir(prev); }
}

test('per-command --help and -h print the command entry', async () => {
  for (const args of [
    ['task', 'list', '--help'], ['task', 'show', '-h'],
    ['init', '--help'], ['context', '-h'],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 0, JSON.stringify(args));
    const help = lastJson(io);
    assert.equal(help.command, args.slice(0, args[0] === 'task' ? 2 : 1).join(' '));
    assert.match(help.usage, /^scopegrain /);
    assert.ok(Array.isArray(help.flags));
    assert.equal(typeof help.description, 'string');
    assert.notEqual(help.description, help.command);
    assert.deepEqual(io.out.stderr, []);
  }
  // Unknown command + --help falls back to the global table.
  const io = fakeIO();
  assert.equal(await run(['frobnicate', '--help', '--full'], io), 0);
  assert.ok(Array.isArray(lastJson(io).commands));
});

test('global help carries real family descriptions, not echo names', async () => {
  const io = fakeIO();
  assert.equal(await run(['--help', '--full'], io), 0);
  const help = lastJson(io);
  const byUsage = new Map(help.commands.map((c) => [c.command, c.description]));
  assert.equal(
    byUsage.get(COMMAND_SPECS['task list'].usage),
    'task lifecycle records (create, meta, transition, gate...)');
  for (const c of help.commands) {
    assert.ok(c.description && c.description.length > 0);
    assert.notEqual(c.description, c.command.split(' ')[0]);
  }
});

test('GNU --flag=value and the -- separator', async () => {
  const { dir } = enrolled();
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'list', `--project=${dir}`], io), 0);
    assert.ok(Array.isArray(lastJson(io).tasks));
    // -- ends flag parsing: --apply lands in positionals.
    const sep = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--', '--apply'], sep), 2);
    assert.equal(errPayload(sep).error.code, 'INVALID_ARGS');
    // A boolean flag never takes a value.
    const bv = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--apply=x'], bv), 2);
    assert.equal(errPayload(bv).error.code, 'INVALID_ARGS');
    assert.match(errPayload(bv).error.message, /does not take a value/);
    // Unknown and rejected flags keep failing in the = form.
    for (const a of ['--bogus=x', '--yes=true']) {
      const e = fakeIO();
      assert.equal(await run(
        ['task', 'list', '--project', dir, a], e), 2, a);
      assert.equal(errPayload(e).error.code, 'INVALID_ARGS');
    }
  } finally { cleanup(dir); }
});

test('--project autodetects upward; explicit flag wins; init stays explicit', async () => {
  const { dir } = enrolled();
  const nested = path.join(dir, 'deep', 'nest');
  try {
    fs.mkdirSync(nested, { recursive: true });
    await chdir(nested, async () => {
      const io = fakeIO();
      assert.equal(await run(['task', 'list'], io), 0);
      assert.ok(Array.isArray(lastJson(io).tasks));
      // init names the directory to initialize — never inferred.
      const ioInit = fakeIO({ tty: false });
      assert.equal(await run(['init'], ioInit), 2);
      assert.equal(errPayload(ioInit).error.code, 'INVALID_ARGS');
      // Explicit --project always wins over the detected ancestor.
      const other = outsideDir();
      try {
        const io2 = fakeIO();
        assert.equal(await run(['inspect', '--project', other], io2), 0);
      } finally { cleanup(other); }
    });
  } finally { cleanup(dir); }
});

test('mutating verbs without --project show the ancestor-bound root (SEC-06)', async () => {
  // Classification: preview/apply verbs (spec declares --apply) plus the
  // unconditional local-registry mutators; purely read-only verbs and
  // --save/--record-gated verbs without their mutating flag stay out.
  assert.equal(isMutatingCommand('task create', {}), true);
  assert.equal(isMutatingCommand('report save', { '--apply': true }), true);
  assert.equal(isMutatingCommand('dist extension-register', {}), true);
  assert.equal(isMutatingCommand('dist bundle-mount', {}), true);
  assert.equal(isMutatingCommand('investigate', {}), false);
  assert.equal(isMutatingCommand('investigate', { '--save': true }), true);
  assert.equal(isMutatingCommand('task converge', {}), false);
  assert.equal(isMutatingCommand('task converge', { '--record': true }), true);
  assert.equal(isMutatingCommand('view', {}), false);
  assert.equal(isMutatingCommand('view', { '--allow-write': true }), true);
  assert.equal(isMutatingCommand('view', { '--allow-config-write': true }), true);
  assert.equal(isMutatingCommand('view', { '--allow-data-write': true }), true);
  assert.equal(isMutatingCommand(
    'view', { '--allow-global-config-write': true }), true);
  assert.equal(isMutatingCommand('task list', {}), false);
  assert.equal(isMutatingCommand('context', {}), false);
  assert.equal(isMutatingCommand('config set', { '--apply': true }), false);
  assert.equal(isMutatingCommand('no-such-verb', {}), false);

  const { dir } = enrolled();
  const nested = path.join(dir, 'deep', 'nest');
  const root = fs.realpathSync(dir);
  try {
    fs.mkdirSync(nested, { recursive: true });
    await chdir(nested, async () => {
      // Preview (dry-run) from a nested cwd without --project: the bound
      // ancestor root and its provenance are visible before applying.
      const preview = fakeIO();
      assert.equal(await run(['report', 'save'], preview), 0);
      const pv = lastJson(preview);
      assert.equal(pv.mode, 'dry-run');
      assert.equal(pv.projectRoot, root);
      assert.equal(pv.projectRootSource, 'ancestor');
      // Applied output carries the same bound root + marker.
      const applied = fakeIO();
      assert.equal(await run(['report', 'save', '--apply'], applied), 0);
      const ap = lastJson(applied);
      assert.equal(ap.mode, 'applied');
      assert.equal(ap.projectRoot, root);
      assert.equal(ap.projectRootSource, 'ancestor');
      // Unconditional mutator (no --apply gate): same disclosure.
      const extInput = path.join(dir, 'ext-sec06.json');
      fs.writeFileSync(extInput, JSON.stringify({
        id: 'ext-sec06', version: '1.0.0', contributes: [],
      }));
      const dist = fakeIO();
      assert.equal(await run(
        ['dist', 'extension-register', '--input', extInput], dist), 0);
      assert.equal(lastJson(dist).projectRoot, root);
      assert.equal(lastJson(dist).projectRootSource, 'ancestor');
      // Explicit --project: no ancestor marker and no injected root field.
      const explicit = fakeIO();
      assert.equal(await run(
        ['report', 'save', '--project', dir], explicit), 0);
      const ex = lastJson(explicit);
      assert.equal(ex.mode, 'dry-run');
      assert.equal(Object.hasOwn(ex, 'projectRoot'), false);
      assert.equal(Object.hasOwn(ex, 'projectRootSource'), false);
      // Read-only verb without --project: shape unchanged, no marker.
      const ro = fakeIO();
      assert.equal(await run(['task', 'list'], ro), 0);
      assert.equal(Object.hasOwn(lastJson(ro), 'projectRootSource'), false);
    });
  } finally { cleanup(dir); }
});

test('without any ancestor config the error is the legacy INVALID_ARGS', async () => {
  const dir = outsideDir();
  try {
    await chdir(dir, async () => {
      const io = fakeIO();
      assert.equal(await run(['task', 'list'], io), 2);
      assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
      assert.match(errPayload(io).error.message, /--project is required/);
    });
  } finally { cleanup(dir); }
});

test('usage errors exit 2; other failures stay at exit 1', async () => {
  const { dir } = enrolled();
  try {
    for (const args of [
      ['frobnicate'],
      ['task', 'list', '--project', dir, '--apply'],
      ['task', 'show', '--project', dir],
      ['inspect', '--project', '--config'],
    ]) {
      const io = fakeIO();
      assert.equal(await run(args, io), 2, JSON.stringify(args));
      assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
    }
    const io = fakeIO();
    assert.equal(await run(
      ['task', 'show', '--project', dir,
        '00000000-0000-4000-8000-000000000000'], io), 1);
    assert.match(errPayload(io).error.code, /NOT_FOUND|INVALID/);
  } finally { cleanup(dir); }
});

test('context honors --fields top-level projection and --compact', async () => {
  const { dir } = enrolled();
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['context', '--project', dir, '--no-vantadb',
        '--fields', 'project,methodology'], io), 0);
    const out = lastJson(io);
    assert.deepEqual(Object.keys(out).sort(),
      ['methodology', 'project']);
    // --compact emits a single-line JSON document.
    const io2 = fakeIO();
    assert.equal(await run(
      ['context', '--project', dir, '--no-vantadb', '--compact'], io2), 0);
    const raw = io2.out.stdout.at(-1);
    assert.ok(!raw.includes('\n'));
    assert.equal(JSON.parse(raw).schemaVersion, 1);
    // Flags are whitelisted per command: --fields/--compact are packet
    // projections, not global modifiers.
    const bad = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--compact'], bad), 2);
    assert.equal(errPayload(bad).error.code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('dist registry verbs mutate immediately (documented exception)', async () => {
  const { dir } = enrolled();
  const input = `${dir}-ext.json`;
  try {
    fs.writeFileSync(input, JSON.stringify({
      id: 'ext-1', version: '1.0.0', contributes: [],
    }));
    const io = fakeIO();
    assert.equal(await run(
      ['dist', 'extension-register', '--project', dir,
        '--input', input], io), 0);
    // No --apply needed: register is a bounded local-registry append
    // (CONFLICT on duplicates), not a file-tree mutation.
    const io2 = fakeIO();
    assert.equal(await run(
      ['dist', 'extension-list', '--project', dir], io2), 0);
    assert.equal(lastJson(io2).extensions[0].state, 'registered');
    const io3 = fakeIO();
    assert.equal(await run(
      ['dist', 'extension-activate', '--project', dir, 'ext-1'], io3), 0);
    assert.equal(lastJson(io3).state, 'active');
  } finally { cleanup(dir); cleanup(input); }
});

test('unknown single-dash flags fail instead of becoming positionals', async () => {
  const { dir } = enrolled();
  try {
    for (const args of [
      ['task', 'show', '-x', '--project', dir],
      ['task', 'show', '--project', dir, '-x'],
      ['task', 'list', '-p', dir],
      ['-x'],
    ]) {
      const io = fakeIO();
      assert.equal(await run(args, io), 2, JSON.stringify(args));
      assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
      assert.match(errPayload(io).error.message, /unknown flag -/);
    }
    // A bare -- still ends flag parsing, so the token becomes a positional
    // and the positional-count gate rejects it. No verb declares a
    // leading-dash positional today; -- is the documented escape hatch.
    const sep = fakeIO();
    assert.equal(await run(
      ['task', 'list', '--project', dir, '--', '-x'], sep), 2);
    assert.equal(errPayload(sep).error.code, 'INVALID_ARGS');
    assert.match(errPayload(sep).error.message, /wrong argument count/);
    // Only tokens in flag position are rejected: a value may start with a
    // dash and still reaches its validator.
    const neg = fakeIO();
    assert.equal(await run(
      ['journal', 'list', '--project', dir, '--since-sequence', '-1'], neg), 2);
    assert.equal(errPayload(neg).error.code, 'INVALID_ARGS');
    assert.match(errPayload(neg).error.message, /non-negative decimal integer/);
  } finally { cleanup(dir); }
});

test('per-verb --help wins over unknown and inapplicable flags', async () => {
  for (const [args, command] of [
    [['task', 'list', '--help', '--apply'], 'task list'],
    [['task', 'list', '--help', '--bogus'], 'task list'],
    [['task', 'list', '--help', '--compact'], 'task list'],
    [['task', 'show', '-h', '-x'], 'task show'],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 0, JSON.stringify(args));
    assert.equal(lastJson(io).command, command);
    assert.deepEqual(io.out.stderr, []);
  }
  // A malformed command line is never masked by --help: a value flag
  // without its value, an empty value and --yes/--force all still fail.
  for (const args of [
    ['task', 'list', '--help', '--project'],
    ['task', 'list', '--help', '--project='],
    ['task', 'list', '--help', '--yes'],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 2, JSON.stringify(args));
    assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
  }
});

test('--version takes no arguments; an empty --project is rejected', async () => {
  for (const args of [['--version', 'junk'], ['-v', 'junk'], ['-V', '--help']]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 2, JSON.stringify(args));
    assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
    assert.match(errPayload(io).error.message, /--version takes no arguments/);
  }
  const ok = fakeIO();
  assert.equal(await run(['--version'], ok), 0);
  assert.match(lastJson(ok).version, /^\d+\.\d+\.\d+/);
  // The value form stays vantadb setup's (--version X), not a global flag.
  for (const args of [
    ['task', 'list', '--project='], ['task', 'list', '--project', ''],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 2, JSON.stringify(args));
    assert.equal(errPayload(io).error.code, 'INVALID_ARGS');
    assert.match(errPayload(io).error.message, /non-empty path/);
  }
});

test('a family without a subcommand lists its subcommands', async () => {
  for (const family of ['task', 'journal', 'dist', 'eval']) {
    const io = fakeIO();
    assert.equal(await run([family], io), 2);
    const payload = errPayload(io).error;
    assert.equal(payload.code, 'INVALID_ARGS');
    assert.match(payload.message,
      new RegExp(`${family} requires a subcommand`));
    // The list is derived from the canonical table, never hand-written.
    const subs = Object.keys(COMMAND_SPECS)
      .filter((key) => key.startsWith(`${family} `))
      .map((key) => key.slice(family.length + 1));
    assert.ok(subs.length > 0, family);
    for (const sub of subs) {
      assert.ok(payload.message.includes(sub), `${family}: ${sub} missing`);
    }
  }
  // An unknown subcommand names the family and its valid set.
  const bad = fakeIO();
  assert.equal(await run(['vantadb', 'pending'], bad), 2);
  const unknown = errPayload(bad).error;
  assert.equal(unknown.code, 'INVALID_ARGS');
  assert.match(unknown.message, /unknown subcommand 'pending' for vantadb/);
  assert.match(unknown.message, /setup/);
  // Family --help (brief by default) prints the family's subcommand names,
  // never the global table; --full adds the enriched subcommand entries.
  for (const family of ['task', 'journal', 'dist']) {
    const help = fakeIO();
    assert.equal(await run([family, '--help'], help), 0, family);
    const payload = lastJson(help);
    assert.equal(payload.family, family, family);
    assert.equal(payload.mode, 'brief', family);
    const expected = Object.keys(COMMAND_SPECS)
      .filter((key) => key.startsWith(`${family} `))
      .map((key) => key.slice(family.length + 1));
    assert.deepEqual(payload.subcommandNames, expected, family);
    assert.equal(payload.subcommands, undefined, family);
    const full = fakeIO();
    assert.equal(await run([family, '--help', '--full'], full), 0, family);
    const expanded = lastJson(full);
    assert.ok(Array.isArray(expanded.subcommands), family);
    assert.ok(expanded.subcommands.every(
      (entry) => entry.command.startsWith(`${family} `)), family);
    assert.ok(!Array.isArray(expanded.commands)
      || expanded.commands.length === expected.length, family);
  }
  // Unknown command + --help keeps the documented global-table fallback.
  const fallback = fakeIO();
  assert.equal(await run(['frobnicate', '--help', '--full'], fallback), 0);
  assert.ok(Array.isArray(lastJson(fallback).commands));
  assert.equal(lastJson(fallback).commands.length,
    Object.keys(COMMAND_SPECS).length);
});

test('every canonical command spec is dispatchable', async () => {
  const keys = Object.keys(COMMAND_SPECS);
  assert.ok(keys.length > 0);
  for (const key of keys) {
    const io = fakeIO();
    assert.equal(await run([...key.split(' '), '--help'], io), 0, key);
    assert.equal(lastJson(io).command, key, key);
    assert.deepEqual(io.out.stderr, [], key);
  }
  // Resolution reads COMMAND_SPECS, not a hand copy: a spec key added at
  // runtime is dispatchable without editing the dispatcher.
  const PROBE = 'zz-probe';
  try {
    COMMAND_SPECS[PROBE] = { flags: ['--project'], pos: 0,
      usage: `${PROBE} --project PATH` };
    const io = fakeIO();
    assert.equal(await run([PROBE, '--help'], io), 0);
    assert.equal(lastJson(io).command, PROBE);
  } finally { delete COMMAND_SPECS[PROBE]; }
  assert.equal(Object.hasOwn(COMMAND_SPECS, PROBE), false);
});

// --- intention guide: `scopegrain help [words...]` -------------------------
// Discovery layer over the unchanged 205-verb surface: daily favorites,
// intent-to-exact-command mapping, and advanced marks. `help` is a guide
// handled by the dispatcher, never a COMMAND_SPECS verb.

const guideCommandNames = (guide) =>
  guide.intentions.flatMap((i) => i.commands.map((c) => c.command));

test('help prints daily favorites and every intention with exact commands', async () => {
  const io = fakeIO();
  assert.equal(await run(['help'], io), 0);
  assert.deepEqual(io.out.stderr, []);
  const guide = lastJson(io);
  assert.equal(guide.query, null);
  assert.deepEqual(
    guide.dailyFavorites.map((f) => f.command),
    DAILY_FAVORITES.map((f) => f.command));
  for (const name of ['context', 'doctor', 'task list', 'task create',
    'task transition', 'verify run', 'init']) {
    assert.ok(guide.dailyFavorites.some((f) => f.command === name),
      `daily favorite missing: ${name}`);
  }
  assert.equal(guide.intentions.length, INTENTIONS.length);
  const byIntent = new Map(guide.intentions.map((i) => [i.intent, i.commands]));
  assert.deepEqual(
    byIntent.get('Set up a new project').map((c) => c.command),
    ['inspect', 'init']);
  assert.deepEqual(
    byIntent.get('Check project health').map((c) => c.command),
    ['doctor', 'structure status']);
  assert.deepEqual(
    byIntent.get('Assemble or mount a distribution pack')
      .map((c) => c.command),
    ['dist pack', 'dist bundle-validate', 'dist bundle-mount',
      'dist mounted-list']);
  // An unmatched query keeps the favorites and says so instead of failing.
  const miss = fakeIO();
  assert.equal(await run(['help', 'zzzz'], miss), 0);
  const missGuide = lastJson(miss);
  assert.deepEqual(missGuide.intentions, []);
  assert.equal(missGuide.dailyFavorites.length, DAILY_FAVORITES.length);
  assert.match(missGuide.hint, /no intention matches "zzzz"/);
});

test('help filters intentions by words in English and Spanish', async () => {
  const cases = [
    [['help', 'crear', 'proyecto'], 'init'],
    [['help', 'new', 'project'], 'init'],
    [['help', 'salud'], 'doctor'],
    [['help', 'health'], 'doctor'],
    [['help', 'pack'], 'dist pack'],
    [['help', 'sesión'], 'context'],
    [['help', 'journal'], 'journal verify'],
    [['help', 'workspace', 'register'], 'workspace register'],
  ];
  for (const [args, verb] of cases) {
    const io = fakeIO();
    assert.equal(await run(args, io), 0, JSON.stringify(args));
    assert.ok(guideCommandNames(lastJson(io)).includes(verb),
      `${args.join(' ')} should map to ${verb}: `
      + `${guideCommandNames(lastJson(io)).join(', ')}`);
  }
  // Token matching: `pack` must not land on the catalog "packet" intention.
  const io = fakeIO();
  assert.equal(await run(['help', 'pack'], io), 0);
  const guide = lastJson(io);
  assert.equal(guide.intentions.length, 1);
  assert.equal(guide.intentions[0].intent,
    'Assemble or mount a distribution pack');
});

test('guide data references only real verbs, favorites stay non-advanced', () => {
  const referenced = new Set([
    ...DAILY_FAVORITES.map((f) => f.command),
    ...INTENTIONS.flatMap((i) => i.commands),
  ]);
  for (const name of referenced) {
    assert.ok(Object.hasOwn(COMMAND_SPECS, name),
      `guide references unknown verb: ${name}`);
  }
  assert.equal(new Set(DAILY_FAVORITES.map((f) => f.command)).size,
    DAILY_FAVORITES.length);
  for (const { command } of DAILY_FAVORITES) {
    assert.equal(isAdvancedCommand(command), false,
      `daily favorite must not be advanced: ${command}`);
  }
  for (const { intent, commands } of INTENTIONS) {
    assert.ok(commands.length > 0, `empty intention: ${intent}`);
  }
  // Every rendered guide entry agrees with the classifier.
  const guide = intentionHelpResult([]);
  for (const entry of [...guide.dailyFavorites,
    ...guide.intentions.flatMap((i) => i.commands)]) {
    assert.equal(entry.advanced, isAdvancedCommand(entry.command), entry.command);
    assert.equal(entry.usage, COMMAND_SPECS[entry.command].usage, entry.command);
    assert.equal(entry.description, describeCommand(entry.command), entry.command);
  }
});

test('advanced marks plumbing/expert verbs and stays visible, never hidden', async () => {
  // Criterion: outside the daily task lifecycle (journal integrity, dist
  // packs, host/catalog plumbing, optional backends, formal records...).
  for (const name of ['dist pack', 'journal verify', 'journal list',
    'vantadb recall', 'host activate', 'workspace register', 'eval replay',
    'catalog legacy', 'resource ecc-convert', 'verify discover']) {
    assert.equal(isAdvancedCommand(name), true, name);
  }
  for (const name of ['doctor', 'context', 'task list', 'task create',
    'init', 'inspect', 'catalog list', 'verify run', 'workspace show',
    'workspace init', 'no-such-verb']) {
    assert.equal(isAdvancedCommand(name), false, name);
  }
  const advanced = advancedCommands();
  assert.equal(advanced.length, 92);
  assert.equal(new Set(advanced).size, advanced.length);
  for (const entry of intentionHelpResult(['pack']).intentions[0].commands) {
    assert.equal(entry.advanced, true, entry.command);
  }
  // The mark also rides per-verb --help; the verb itself is unaffected.
  for (const [args, expected] of [
    [['dist', 'pack', '--help'], true],
    [['journal', 'verify', '--help'], true],
    [['doctor', '--help'], false],
    [['task', 'list', '--help'], false],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 0, JSON.stringify(args));
    assert.equal(lastJson(io).advanced, expected, JSON.stringify(args));
  }
});

test('full --help list matches COMMAND_SPECS exactly; guide sections are additive', async () => {
  const io = fakeIO();
  assert.equal(await run(['--help', '--full'], io), 0);
  const help = lastJson(io);
  assert.equal(help.commands.length, Object.keys(COMMAND_SPECS).length);
  assert.deepEqual(help.commands.map((c) => c.command),
    Object.values(COMMAND_SPECS).map((s) => s.usage));
  for (const entry of help.commands) {
    assert.deepEqual(Object.keys(entry).sort(), ['command', 'description']);
  }
  // Additive sections reuse the exact guide builders, so the two views
  // can never drift apart.
  const guide = intentionHelpResult([]);
  assert.deepEqual(help.dailyFavorites, guide.dailyFavorites);
  assert.deepEqual(help.intentions, guide.intentions);
  assert.deepEqual(help.advancedCommands, advancedCommands());
  assert.ok(help.advancedCommands.includes('dist pack'));
  assert.ok(!help.advancedCommands.includes('doctor'));
  // Advanced verbs remain in the flat list, unhidden.
  const usages = new Set(help.commands.map((c) => c.command));
  for (const name of help.advancedCommands) {
    assert.ok(usages.has(COMMAND_SPECS[name].usage), name);
  }
});

test('workspace show/init/register carry distinct honest descriptions', async () => {
  const show = describeCommand('workspace show');
  const initDesc = describeCommand('workspace init');
  const register = describeCommand('workspace register');
  assert.equal(new Set([show, initDesc, register]).size, 3);
  for (const d of [show, initDesc, register]) {
    assert.notEqual(d, 'workspace enrollment records');
  }
  // Read from the handlers (src/cli/workspace.mjs): show reads the local
  // descriptor and writes nothing; init creates it (preview unless
  // --apply); register mirrors into SCOPEGRAIN_HOME and fails closed
  // without it.
  assert.match(show, /read the local workspace enrollment descriptor/);
  assert.match(show, /writes nothing/);
  assert.match(initDesc, /create the local workspace enrollment descriptor/);
  assert.match(initDesc, /preview unless --apply/);
  assert.match(register, /global state home \(SCOPEGRAIN_HOME\)/);
  assert.match(register, /mirror/);
  assert.match(register, /fails closed/);
  // The same texts surface in per-verb help and in the flat list.
  for (const [args, expected] of [
    [['workspace', 'show', '--help'], show],
    [['workspace', 'init', '--help'], initDesc],
    [['workspace', 'register', '--help'], register],
  ]) {
    const io = fakeIO();
    assert.equal(await run(args, io), 0, JSON.stringify(args));
    assert.equal(lastJson(io).description, expected, JSON.stringify(args));
  }
  const io = fakeIO();
  assert.equal(await run(['--help', '--full'], io), 0);
  const byUsage = new Map(lastJson(io).commands
    .map((c) => [c.command, c.description]));
  assert.equal(byUsage.get(COMMAND_SPECS['workspace show'].usage), show);
  assert.equal(byUsage.get(COMMAND_SPECS['workspace init'].usage), initDesc);
  assert.equal(byUsage.get(COMMAND_SPECS['workspace register'].usage), register);
});
