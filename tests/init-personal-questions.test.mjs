// SPDX-License-Identifier: Apache-2.0
// f4-questions + f4-task-system: guided personal onboarding questions. Pins
// the contract: eight explained families with a recommended default derived
// from authored policy; six config families persist in config.personal, two
// policy families in policy/personal.json, and the append-only JSONL record
// under paths.decisions stays as audit provenance; --defaults never opts in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import {
  PERSONAL_QUESTIONS, parsePersonalRecord, personalDefaults, personalPrompt,
  renderPersonalRecord, resolvePersonalReply, validatePersonalAnswers,
} from '../src/core/personal-decisions.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, fakeIO, makeTempDir,
  readJson, withEnv, writeJson,
} from './helpers.mjs';
import { snapshot } from './helpers/lifecycle-fixture.mjs';

const NO_USER_CFG = { SCOPEGRAIN_USER_CONFIG: 'none' };
const RECORD = '.scopegrain/decisions/onboarding-personal.jsonl';
const CONFIRM = 'Aplicar esta configuracion guiada? (yes/no)';

const recordAbs = (dir) => path.join(dir, ...RECORD.split('/'));
const readRecord = (dir) => fs.readFileSync(recordAbs(dir), 'utf8')
  .trim().split('\n').map((line) => JSON.parse(line));

function lastJson(io) {
  return JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
}

function lastError(io) {
  return JSON.parse(io.out.stderr.at(-1)).error;
}

// fakeIO with per-label reply queues: lets one question be answered with an
// invalid value first and a valid one on the retry.
function scriptedIO({ tty = true, script = {} } = {}) {
  const base = fakeIO({ tty });
  const queues = new Map(
    Object.entries(script).map(([label, replies]) => [label, [...replies]]));
  return {
    ...base,
    ask: async (label, def) => {
      base.out.asked.push({ label, def });
      const queue = queues.get(label);
      return queue && queue.length > 0 ? queue.shift() : (def || '');
    },
  };
}

const guidedArgs = (dir, extra = []) => [
  'init', '--project', dir, '--guided', '--hosts', 'claude',
  '--scope', 'project', '--hook-profile', 'off', ...extra,
];

const promptFor = (family) => personalPrompt(family, 'es');

test('personal catalog: eight families, 2-4 explained options, one recommendation each', () => {
  assert.equal(PERSONAL_QUESTIONS.length, 8);
  const families = PERSONAL_QUESTIONS.map((q) => q.family);
  assert.deepEqual(families, [
    'roster-permissions', 'model-pins', 'plugins-style', 'sandbox',
    'skill-scoring', 'memory-rotation', 'pipeline-checkpoints', 'telemetry',
  ]);
  assert.equal(new Set(families).size, 8);
  for (const q of PERSONAL_QUESTIONS) {
    assert.ok(q.options.length >= 2 && q.options.length <= 4, q.family);
    assert.equal(q.options.filter((o) => o.recommended).length, 1, q.family);
    for (const o of q.options) {
      assert.ok(o.text.es.length > 20, `${q.family}/${o.id} es explanation`);
      assert.ok(o.text.en.length > 20, `${q.family}/${o.id} en explanation`);
    }
    const prompt = promptFor(q.family);
    assert.match(prompt, new RegExp(q.title.es));
    assert.match(prompt, /\(recomendado\)/);
    assert.match(prompt, /Elegir opcion/);
  }
  assert.deepEqual(personalDefaults(), {
    rosterPermissions: 'owner-led',
    modelPins: 'tiered-escalation',
    pluginsStyle: 'scopegrain-only',
    sandbox: 'read-only-specialists',
    skillScoring: 'declared-tiers',
    memoryRotation: 'bounded-archive',
    pipelineCheckpoints: 'every-transition',
    telemetry: 'local-derived',
  });
});

test('every declared option resolves by id and by 1-based number', () => {
  for (const q of PERSONAL_QUESTIONS) {
    q.options.forEach((o, i) => {
      assert.equal(resolvePersonalReply(q.family, o.id), o.id);
      assert.equal(resolvePersonalReply(q.family, String(i + 1)), o.id);
      assert.equal(resolvePersonalReply(q.family, `  ${o.id}  `), o.id);
    });
    assert.equal(resolvePersonalReply(q.family, ''), undefined,
      'empty reply keeps the proposal');
    assert.equal(resolvePersonalReply(q.family, 'not-an-option'), null);
    assert.equal(resolvePersonalReply(q.family, '99'), null);
  }
});

test('the record is deterministic JSONL with source, date and provenance', () => {
  const text = renderPersonalRecord(personalDefaults(),
    { source: 'guided', date: '2026-12-21' });
  const lines = text.trim().split('\n');
  assert.equal(lines.length, 8);
  assert.deepEqual(JSON.parse(lines[0]), {
    family: 'roster-permissions',
    choice: 'owner-led',
    default: 'owner-led',
    provenance: 'default',
    source: 'guided',
    date: '2026-12-21',
  });
  assert.equal(
    renderPersonalRecord(personalDefaults(),
      { source: 'guided', date: '2026-12-21' }),
    text, 'same input, same bytes');
  const explicit = renderPersonalRecord(
    { ...personalDefaults(), sandbox: 'workspace-write' },
    { source: 'answers', date: '2026-12-21' });
  const sandbox = JSON.parse(explicit.trim().split('\n')[3]);
  assert.equal(sandbox.family, 'sandbox');
  assert.equal(sandbox.choice, 'workspace-write');
  assert.equal(sandbox.default, 'read-only-specialists');
  assert.equal(sandbox.provenance, 'explicit');
  assert.equal(sandbox.source, 'answers');
  assert.throws(() => renderPersonalRecord(personalDefaults(),
    { source: 'wizard', date: '2026-12-21' }), { code: 'INVALID_VALUE' });
  assert.throws(() => renderPersonalRecord(personalDefaults(),
    { source: 'guided', date: '21/12/2026' }), { code: 'INVALID_VALUE' });
});

test('parsePersonalRecord round-trips and fails closed on malformed records', () => {
  const text = renderPersonalRecord(
    { ...personalDefaults(), telemetry: 'off' },
    { source: 'guided', date: '2026-12-21' });
  const parsed = parsePersonalRecord(text);
  assert.equal(parsed.entries.length, 8);
  assert.equal(parsed.choices.telemetry, 'off');
  assert.equal(parsed.choices.modelPins, 'tiered-escalation');

  const lines = text.trim().split('\n');
  assert.throws(() => parsePersonalRecord('{not json\n'),
    { code: 'INIT_CONFLICT' });
  assert.throws(() => parsePersonalRecord(lines.slice(0, 7).join('\n')),
    { code: 'INIT_CONFLICT' }), 'partial record';
  assert.throws(() => parsePersonalRecord([...lines, lines[0]].join('\n')),
    { code: 'INIT_CONFLICT' }), 'duplicate family';
  const unknown = { ...JSON.parse(lines[0]), family: 'future-family' };
  assert.throws(() => parsePersonalRecord(
    [JSON.stringify(unknown), ...lines.slice(1)].join('\n')),
  { code: 'INIT_CONFLICT' });
  const wrongDefault = { ...JSON.parse(lines[0]), default: 'shared-surface' };
  assert.throws(() => parsePersonalRecord(
    [JSON.stringify(wrongDefault), ...lines.slice(1)].join('\n')),
  { code: 'INIT_CONFLICT' });
});

test('validatePersonalAnswers: optional whole, closed and complete when present', () => {
  assert.equal(validatePersonalAnswers(undefined), undefined);
  assert.deepEqual(validatePersonalAnswers(personalDefaults()),
    personalDefaults());
  const missing = { ...personalDefaults() };
  delete missing.telemetry;
  assert.throws(() => validatePersonalAnswers(missing),
    { code: 'INVALID_VALUE' });
  assert.throws(() => validatePersonalAnswers(
    { ...personalDefaults(), extra: 'x' }), { code: 'UNKNOWN_KEY' });
  assert.throws(() => validatePersonalAnswers(
    { ...personalDefaults(), sandbox: 'yolo' }), { code: 'INVALID_VALUE' });
});

test('guided --personal non-interactive records the recommended defaults', async () => {
  const dir = makeTempDir('personal-defaults');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']), io), 0);
      const applied = lastJson(io);
      assert.equal(applied.mode, 'applied');
      assert.equal(applied.personal.requested, true);
      assert.equal(applied.personal.destination, RECORD);
      assert.equal(applied.personal.action, 'create');
      assert.equal(applied.personal.decisions.length, 8);
      assert.ok(applied.notices.some((n) => /recorded as decisions/.test(n)));

      const entries = readRecord(dir);
      assert.equal(entries.length, 8);
      assert.deepEqual(entries.map((e) => e.choice),
        Object.values(personalDefaults()));
      assert.ok(entries.every((e) => e.provenance === 'default'
        && e.source === 'guided' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)));
      // Config families persist as validated config.personal; policy
      // families persist in the project policy file; the JSONL record stays
      // as append-only provenance.
      const config = readJson(dir, '.scopegrain/config.json');
      const defaults = personalDefaults();
      assert.deepEqual(config.personal, {
        rosterPermissions: defaults.rosterPermissions,
        modelPins: defaults.modelPins,
        pluginsStyle: defaults.pluginsStyle,
        sandbox: defaults.sandbox,
        skillScoring: defaults.skillScoring,
        telemetry: defaults.telemetry,
      });
      assert.equal(readJson(dir, '.scopegrain/policy/personal.json')
        .memoryRotation, defaults.memoryRotation);
      assert.equal(readJson(dir, '.scopegrain/policy/personal.json')
        .pipelineCheckpoints, defaults.pipelineCheckpoints);
      assert.equal(applied.personal.policyDestination,
        '.scopegrain/policy/personal.json');
    });
  } finally { cleanup(dir); }
});

test('a re-run replays the record as a noop and never rewrites it', async () => {
  const dir = makeTempDir('personal-noop');
  try {
    await withEnv(NO_USER_CFG, async () => {
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']),
        fakeIO()), 0);
      const before = fs.readFileSync(recordAbs(dir));
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']), io), 0);
      const again = lastJson(io);
      assert.equal(again.applied, false);
      assert.equal(again.createdTotal, 0);
      assert.equal(again.personal.action, 'kept');
      assert.ok(fs.readFileSync(recordAbs(dir)).equals(before));
    });
  } finally { cleanup(dir); }
});

test('a disagreeing answers file is an explicit conflict, never a rewrite', async () => {
  const dir = makeTempDir('personal-conflict');
  try {
    await withEnv(NO_USER_CFG, async () => {
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']),
        fakeIO()), 0);
      const before = fs.readFileSync(recordAbs(dir));
      const config = readJson(dir, '.scopegrain/config.json');
      writeJson(dir, 'answers.json', {
        name: config.project.name,
        locale: config.locale,
        hosts: config.hosts,
        paths: config.paths,
        versioning: config.versioning,
        methodology: config.methodology,
        personal: { ...personalDefaults(), rosterPermissions: 'domain-scoped' },
      });
      const io = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--answers',
        path.join(dir, 'answers.json'), '--apply'], io), 1);
      const error = lastError(io);
      assert.equal(error.code, 'INIT_CONFLICT');
      assert.match(error.message, /existing config differs from the supplied answers/);
      assert.ok(fs.readFileSync(recordAbs(dir)).equals(before),
        'the recorded decision is never rewritten');
    });
  } finally { cleanup(dir); }
});

test('re-init over an existing project without config.personal conflicts without partial writes', async () => {
  const dir = makeTempDir('personal-legacy-config');
  try {
    await withEnv(NO_USER_CFG, async () => {
      // Project initialized before personal decisions had config fields.
      assert.equal(await run(['init', '--project', dir, '--defaults',
        '--apply'], fakeIO()), 0);
      const config = readJson(dir, '.scopegrain/config.json');
      assert.equal(Object.hasOwn(config, 'personal'), false);
      writeJson(dir, 'answers.json', {
        name: config.project.name, locale: config.locale,
        hosts: config.hosts, paths: config.paths,
        versioning: config.versioning, methodology: config.methodology,
        personal: personalDefaults(),
      });
      const io = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--answers',
        path.join(dir, 'answers.json'), '--apply'], io), 1);
      const error = lastError(io);
      assert.equal(error.code, 'INIT_CONFLICT');
      assert.match(error.message, /existing config differs from the supplied answers/);
      assert.equal(exists(dir, RECORD), false,
        'no provenance record was written by the failed init');
      assert.equal(exists(dir, '.scopegrain/policy/personal.json'), false,
        'no policy file was written by the failed init');
    });
  } finally { cleanup(dir); }
});

test('an answers file can supply personal decisions; --defaults never does', async () => {
  const dir = makeTempDir('personal-answers');
  const plain = makeTempDir('personal-plain');
  try {
    await withEnv(NO_USER_CFG, async () => {
      writeJson(dir, 'answers.json', {
        ...DEFAULT_ANSWERS,
        personal: { ...personalDefaults(), telemetry: 'off' },
      });
      const io = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--answers',
        path.join(dir, 'answers.json'), '--apply'], io), 0);
      const entries = readRecord(dir);
      assert.equal(entries.find((e) => e.family === 'telemetry').choice, 'off');
      assert.ok(entries.every((e) => e.source === 'answers'));
      assert.equal(readJson(dir, '.scopegrain/config.json')
        .personal.telemetry, 'off');

      const plainIo = fakeIO();
      assert.equal(await run(['init', '--project', plain, '--defaults',
        '--apply'], plainIo), 0);
      assert.equal(exists(plain, RECORD), false,
        '--defaults never opts into personal decisions');
    });
  } finally { cleanup(dir); cleanup(plain); }
});

test('guided --personal interactive accepts every family: id, number and empty keep', async () => {
  const dir = makeTempDir('personal-interactive');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const picks = {};
      const script = { [CONFIRM]: ['yes'] };
      PERSONAL_QUESTIONS.forEach((q, i) => {
        if (i === 0) {
          // Empty reply keeps the proposed default.
          script[promptFor(q.family)] = [''];
          picks[q.field] = personalDefaults()[q.field];
          return;
        }
        const target = q.options.find((o) => !o.recommended);
        // Alternate between the option id and its 1-based number.
        script[promptFor(q.family)] = [i % 2 === 0
          ? String(q.options.indexOf(target) + 1) : target.id];
        picks[q.field] = target.id;
      });
      const io = scriptedIO({ script });
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']), io), 0);
      assert.equal(lastJson(io).mode, 'applied');
      const entries = readRecord(dir);
      for (const q of PERSONAL_QUESTIONS) {
        const entry = entries.find((e) => e.family === q.family);
        assert.equal(entry.choice, picks[q.field], q.family);
        assert.equal(entry.provenance,
          picks[q.field] === entry.default ? 'default' : 'explicit', q.family);
      }
      assert.equal(io.out.asked.filter((a) => a.label === CONFIRM).length, 1);
    });
  } finally { cleanup(dir); }
});

test('an invalid personal reply re-asks instead of aborting', async () => {
  const dir = makeTempDir('personal-invalid');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const label = promptFor('roster-permissions');
      const io = scriptedIO({
        script: { [label]: ['nope', '2'], [CONFIRM]: ['yes'] },
      });
      assert.equal(await run(guidedArgs(dir, ['--personal', '--apply']), io), 0);
      assert.ok(io.out.stderr.some((s) => /Opcion invalida/.test(s)));
      assert.equal(io.out.asked.filter((a) => a.label === label).length, 2,
        'the question is repeated after the invalid reply');
      assert.equal(readRecord(dir)
        .find((e) => e.family === 'roster-permissions').choice,
      'domain-scoped');
    });
  } finally { cleanup(dir); }
});

test('guided --personal dry-run writes nothing', async () => {
  const dir = makeTempDir('personal-dry');
  try {
    const before = snapshot(dir);
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(guidedArgs(dir, ['--personal']), io), 0);
      const plan = lastJson(io);
      assert.equal(plan.mode, 'dry-run');
      assert.equal(plan.personal.action, 'create');
      assert.ok(plan.scaffold.files.some((f) => f.path === RECORD));
    });
    assert.deepEqual(snapshot(dir), before);
  } finally { cleanup(dir); }
});

test('--personal is guided-only and requires scope project', async () => {
  const dir = makeTempDir('personal-argv');
  try {
    await withEnv(NO_USER_CFG, async () => {
      const io = fakeIO();
      assert.equal(await run(['init', '--project', dir, '--personal'], io), 2);
      assert.equal(lastError(io).code, 'INVALID_ARGS');
      assert.ok(!exists(dir, '.scopegrain/config.json'));

      assert.equal(await run(guidedArgs(dir, ['--apply']), fakeIO()), 0);
      const local = fakeIO();
      assert.equal(await run(guidedArgs(dir,
        ['--personal', '--scope', 'local', '--apply']), local), 2);
      assert.equal(lastError(local).code, 'INVALID_ARGS');
      assert.equal(exists(dir, RECORD), false);
    });
  } finally { cleanup(dir); }
});
