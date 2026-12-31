// SPDX-License-Identifier: Apache-2.0
// CLI wave-2 surface: lifecycle verbs (adopt/update/backup/restore/
// uninstall), investigate + --save, host activate, capture proposals/
// review, view server and the readInputFile ENOENT taxonomy fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { buildArchive, parseArchive } from '../src/cli/backup-crypto.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { ALL_PATH_KEYS, createConfig } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { renderNativeAdapters } from '../src/hosts/native.mjs';
import {
  DEFAULT_ANSWERS, cleanup, enrollVantaDBFixture, exists, fakeIO, makeTempDir,
  readJson, writeJson,
} from './helpers.mjs';

const CONFIG_REL = '.scopegrain/config.json';
const MISSING_DIR = path.join('definitely', 'not', 'a-project-xyz');

async function call(args) {
  const io = fakeIO();
  const code = await run(args, io);
  return { code, io,
    output: code === 0 ? JSON.parse(io.out.stdout.at(-1))
      : JSON.parse(io.out.stderr.at(-1)).error };
}

// Lightweight fixture: a validated config only (no bootstrap plan).
function configFixture({ hosts } = {}) {
  const dir = makeTempDir('cli-w2');
  const answers = hosts ? { ...DEFAULT_ANSWERS, hosts } : DEFAULT_ANSWERS;
  writeJson(dir, CONFIG_REL, createConfig(dir, answers, {}));
  const ctx = resolveContext({ project: dir, config: CONFIG_REL });
  return { dir, ctx };
}

// Config + enrolled two-area workspace (still no generated plan).
function enrolledFixture() {
  const { dir, ctx } = configFixture();
  // VantaDB enrollment too (BC-CORE-006): without vantadb.json capture
  // journal writes carry a no-projection marker and no outbox index, so
  // `capture proposals` legitimately lists no journal event (tarea 530).
  enrollVantaDBFixture(dir, CONFIG_REL);
  const prepared = prepareWorkspace(ctx, {
    areas: [{ key: 'alpha', name: 'Alpha' }, { key: 'beta', name: 'Beta' }],
  });
  applyPlan(dir, [prepared.file]);
  const [a, b] = prepared.workspace.areas.map((area) => area.id);
  return { dir, ctx, a, b };
}

function tree(dir) {
  const result = {};
  function visit(abs, rel = '') {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        result[next] = 'directory';
        visit(path.join(abs, entry.name), next);
      } else {
        result[next] = fs.readFileSync(path.join(abs, entry.name));
      }
    }
  }
  if (fs.existsSync(dir)) visit(dir);
  return result;
}

// ---------- help surface ----------

test('help lists the new wave-2 commands with exact usages', async () => {
  const result = await call(['--help', '--full']);
  assert.equal(result.code, 0);
  const usages = result.output.commands.map((command) => command.command);
  for (const usage of [
    'adopt --project PATH [--config REL] [--apply]',
    'update --project PATH [--config REL] [--reconcile] [--diff] [--apply]',
    'backup --project PATH --to REL [--config REL] [--encrypt --recipient PUB[,PUB]] [--encrypt-file SRC] [--apply]',
    'restore --project PATH --from REL [--key PRIV] [--decrypt-file REL] [--apply]',
    'uninstall --project PATH [--config REL] [--apply]',
    'investigate --project PATH [--config REL] [--save] [--diff]',
    'host activate --project PATH --host NAME [--surface X] [--gate-only] [--entry X] [--min-risk medium|high|critical] [--apply]',
    'capture proposals --project PATH [--config REL] [--since-sequence N]',
    'capture review --project PATH --input FILE [--apply]',
    'view --project PATH [--config REL] [--port N] [--host ADDR] [--allow-write] [--allow-config-write] [--allow-data-write] [--allow-global-config-write] [--no-reload]',
  ]) {
    assert.ok(usages.includes(usage), `missing usage: ${usage}`);
  }
  const notes = result.output.notes.join('\n');
  assert.match(notes, /adopt/);
  assert.match(notes, /investigate/);
  assert.match(notes, /host activate/);
  assert.match(notes, /capture proposals/);
  assert.match(notes, /Ctrl\+C/);
});

// ---------- flag validation pre-IO ----------

test('new commands reject bad flags and missing required flags pre-IO', async () => {
  const missing = MISSING_DIR;
  for (const args of [
    ['adopt', '--project', missing, '--bogus', 'x'],
    ['adopt', '--project', missing, 'extra'],
    ['adopt', '--project', missing, '--yes'],
    ['update', '--project', missing, '--to', 'x'],
    ['update', '--project', missing, '--force'],
    ['backup', '--project', missing], // missing --to
    ['backup', '--project', missing, '--from', 'x'],
    ['restore', '--project', missing], // missing --from
    ['restore', '--project', missing, '--to', 'x'],
    ['uninstall', '--project', missing, '--input', 'f'],
    ['investigate', '--project', missing, '--apply'],
    ['investigate', '--project', missing, '--port', '1'],
    ['host', 'activate', '--project', missing], // missing --host
    ['host', 'activate', '--project', missing, '--host', 'claude', '--input', 'f'],
    ['host', 'bogus', '--project', missing],
    ['capture', 'proposals', '--project', missing, '--apply'],
    ['capture', 'proposals', '--project', missing, '--input', 'f'],
    ['capture', 'proposals', '--project', missing, '--since-sequence', 'abc'],
    ['capture', 'review', '--project', missing], // missing --input
    ['capture', 'review', '--project', missing, '--input', 'x', 'extra'],
    ['view', '--project', missing, '--apply'],
    ['view', '--project', missing, '--port', 'abc'],
    ['view', '--project', missing, '--save'],
  ]) {
    const result = await call(args);
    assert.equal(result.code, 2, JSON.stringify(args));
    assert.equal(result.output.code, 'INVALID_ARGS', JSON.stringify(args));
  }
});

// ---------- ENOENT taxonomy regression ----------

test('a missing --input file reports INPUT_NOT_FOUND, never INTERNAL', async () => {
  const f = enrolledFixture();
  try {
    const missing = path.join(f.dir, 'absent-input.json');
    for (const args of [
      ['capture', 'create', '--project', f.dir, '--input', missing],
      ['capture', 'review', '--project', f.dir, '--input', missing],
      ['task', 'create', '--project', f.dir, '--input', missing],
    ]) {
      const result = await call(args);
      assert.equal(result.code, 1, JSON.stringify(args));
      assert.equal(result.output.code, 'INPUT_NOT_FOUND', JSON.stringify(args));
    }
  } finally { cleanup(f.dir); }
});

// ---------- adopt ----------

test('adopt previews bindings, then --apply enrolls the workspace only', async () => {
  const f = configFixture();
  try {
    const before = tree(f.dir);
    const dry = await call(['adopt', '--project', f.dir]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.status, 'adoptable');
    assert.equal(dry.output.configRel, CONFIG_REL);
    assert.equal(dry.output.workspace, null);
    assert.equal(dry.output.journalState, 'absent');
    assert.deepEqual(tree(f.dir), before); // preview writes nothing

    const applied = await call(['adopt', '--project', f.dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.applied, true);
    assert.deepEqual(applied.output.actions.map((a) => a.action),
      ['workspace-enrollment']);
    assert.ok(exists(f.dir, '.scopegrain/state/workspace.json'));

    // Already enrolled: nothing left to bind.
    const again = await call(['adopt', '--project', f.dir, '--apply']);
    assert.equal(again.code, 0);
    assert.equal(again.output.applied, false);
    assert.deepEqual(again.output.actions, []);
    // Enrollment no longer invents an area: areas are opt-in.
    assert.equal(again.output.workspace.areas, 0);
  } finally { cleanup(f.dir); }
});

test('adopt on an uninitialized project reports attention and never writes', async () => {
  const dir = makeTempDir('cli-w2-empty');
  try {
    const dry = await call(['adopt', '--project', dir]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.status, 'attention');
    assert.equal(dry.output.configRel, null);
    assert.ok(dry.output.issues.some((i) => i.code === 'CONFIG_NOT_FOUND'));
    const applied = await call(['adopt', '--project', dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.applied, false);
    assert.deepEqual(applied.output.actions, []);
    assert.deepEqual(tree(dir), {}); // nothing created, no reinit
  } finally { cleanup(dir); }
});

test('adopt honors an explicit --config path', async () => {
  const dir = makeTempDir('cli-w2-adoptcfg');
  try {
    writeJson(dir, 'custom/cfg.json', createConfig(dir, DEFAULT_ANSWERS, {}));
    const result = await call(
      ['adopt', '--project', dir, '--config', 'custom/cfg.json']);
    assert.equal(result.code, 0);
    assert.equal(result.output.configRel, 'custom/cfg.json');
    assert.equal(result.output.status, 'adoptable');
  } finally { cleanup(dir); }
});

// ---------- update ----------

test('update previews then creates harness files only, never config', async () => {
  const f = configFixture();
  try {
    const before = tree(f.dir);
    const dry = await call(['update', '--project', f.dir]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.ok(dry.output.counts.create > 0);
    assert.equal(dry.output.counts.conflict, 0);
    assert.deepEqual(tree(f.dir), before);

    const applied = await call(['update', '--project', f.dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.ok(applied.output.created > 0);
    assert.ok(exists(f.dir, '.scopegrain/instructions.md'));
    assert.ok(!applied.output.files.includes(CONFIG_REL));

    const after = await call(['update', '--project', f.dir]);
    assert.equal(after.output.counts.create, 0);
    assert.equal(after.output.counts.conflict, 0);
  } finally { cleanup(f.dir); }
});

test('update --reconcile rewrites a diverged generated file via CLI', async () => {
  const f = configFixture({ hosts: ['claude'] });
  try {
    await call(['update', '--project', f.dir, '--apply']);
    const before = fs.readFileSync(
      path.join(f.dir, '.scopegrain/instructions.md'), 'utf8');
    fs.writeFileSync(path.join(f.dir, '.scopegrain/instructions.md'),
      'user edited');
    fs.writeFileSync(path.join(f.dir, 'CLAUDE.md'), 'foreign edit');

    const dry = await call(
      ['update', '--project', f.dir, '--reconcile']);
    assert.equal(dry.code, 0);
    const marks = Object.fromEntries(
      dry.output.conflicts.map((c) => [c.path, c.reconcile]));
    assert.equal(marks['.scopegrain/instructions.md'], true);
    assert.equal(marks['CLAUDE.md'], false);

    const applied = await call(
      ['update', '--project', f.dir, '--reconcile', '--apply']);
    assert.equal(applied.code, 0);
    assert.ok(applied.output.reconciled.some(
      (r) => r.path === '.scopegrain/instructions.md'));
    assert.ok(applied.output.conflicts.some((c) => c.path === 'CLAUDE.md'));
    assert.equal(fs.readFileSync(
      path.join(f.dir, '.scopegrain/instructions.md'), 'utf8'), before);
    assert.equal(fs.readFileSync(path.join(f.dir, 'CLAUDE.md'), 'utf8'),
      'foreign edit');
  } finally { cleanup(f.dir); }
});

// ---------- backup -> restore ----------

test('backup --apply exports a manifest bundle; restore recreates only missing files', async () => {
  const f = configFixture();
  try {
    writeJson(f.dir, '.scopegrain/plans/p1.json', { key: 'p1' });
    writeJson(f.dir, '.scopegrain/state/note.json', { n: 1 });
    const overlap = await call(
      ['backup', '--project', f.dir, '--to', '.scopegrain/state/inside']);
    assert.equal(overlap.code, 1);
    assert.equal(overlap.output.code, 'BACKUP_DESTINATION_OVERLAP');

    const dry = await call(['backup', '--project', f.dir, '--to', 'backups/b1']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.status, 'absent');
    const rels = dry.output.entries.map((e) => e.rel);
    assert.ok(rels.includes(CONFIG_REL));
    assert.ok(rels.includes('.scopegrain/plans/p1.json'));
    assert.ok(!exists(f.dir, 'backups/b1')); // preview writes nothing

    const applied = await call(
      ['backup', '--project', f.dir, '--to', 'backups/b1', '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.ok(exists(f.dir, 'backups/b1/manifest.json'));
    assert.ok(exists(f.dir, 'backups/b1/files/.scopegrain/plans/p1.json'));

    // Remove one source; restore must classify it create and rebuild it.
    fs.unlinkSync(path.join(f.dir, '.scopegrain/plans/p1.json'));
    const rdry = await call(
      ['restore', '--project', f.dir, '--from', 'backups/b1']);
    assert.equal(rdry.code, 0);
    assert.equal(rdry.output.mode, 'dry-run');
    const entry = rdry.output.entries
      .find((e) => e.rel === '.scopegrain/plans/p1.json');
    assert.equal(entry.action, 'create');
    assert.ok(rdry.output.entries.some((e) => e.action === 'skip'
      && e.reason === 'identical'));
    assert.ok(!exists(f.dir, '.scopegrain/plans/p1.json'));

    const rapplied = await call(
      ['restore', '--project', f.dir, '--from', 'backups/b1', '--apply']);
    assert.equal(rapplied.code, 0);
    assert.ok(rapplied.output.restored.includes('.scopegrain/plans/p1.json'));
    assert.deepEqual(readJson(f.dir, '.scopegrain/plans/p1.json'), { key: 'p1' });
  } finally { cleanup(f.dir); }
});

// ---------- encrypted backup -> restore (task 445) ----------

const SECRET_MARKER = 'SECRET-MARKER-445-do-not-leak-in-cleartext';

function recipientKeys(tag) {
  const dir = makeTempDir(`cli-enc445-${tag}`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubPath = path.join(dir, 'recipient.pub.pem');
  const privPath = path.join(dir, 'recipient.key.pem');
  fs.writeFileSync(pubPath, pub);
  fs.writeFileSync(privPath, priv, { mode: 0o600 });
  const fingerprint = crypto.createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  return { dir, pubPath, privPath, fingerprint };
}

test('encrypted backup round-trips, rejects wrong key + tamper, custody file works', async () => {
  const f = configFixture();
  const k = recipientKeys('main');
  const wrong = recipientKeys('wrong');
  try {
    writeJson(f.dir, '.scopegrain/plans/p1.json', { key: 'p1', note: SECRET_MARKER });

    // Preview: declares recipients by fingerprint, writes nothing.
    const dry = await call(['backup', '--project', f.dir, '--to', 'backups/enc.sgbackup',
      '--encrypt', '--recipient', k.pubPath]);
    assert.equal(dry.code, 0, JSON.stringify(dry.output));
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.encrypted, true);
    assert.deepEqual(dry.output.recipients, [k.fingerprint]);
    assert.ok(dry.output.counts.entries > 0);
    assert.ok(!exists(f.dir, 'backups/enc.sgbackup'));

    const applied = await call(['backup', '--project', f.dir, '--to', 'backups/enc.sgbackup',
      '--encrypt', '--recipient', k.pubPath, '--apply']);
    assert.equal(applied.code, 0, JSON.stringify(applied.output));
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.encrypted, true);
    const artifact = fs.readFileSync(path.join(f.dir, 'backups/enc.sgbackup'));
    const artifactText = artifact.toString('latin1');
    assert.ok(!artifactText.includes(SECRET_MARKER), 'cleartext value leaked');
    assert.ok(!artifactText.includes('.scopegrain/plans/p1.json'), 'cleartext path leaked');
    assert.ok(!exists(f.dir, 'backups/enc.sgbackup.staging')); // staging cleaned

    // Wrong recipient key: rejected, nothing written.
    fs.unlinkSync(path.join(f.dir, '.scopegrain/plans/p1.json'));
    const wrongKey = await call(['restore', '--project', f.dir,
      '--from', 'backups/enc.sgbackup', '--key', wrong.privPath, '--apply']);
    assert.equal(wrongKey.code, 1);
    assert.equal(wrongKey.output.code, 'BACKUP_RECIPIENT_MISMATCH');
    assert.ok(!exists(f.dir, '.scopegrain/plans/p1.json'));

    // Tampered ciphertext: rejected before any write.
    const tampered = Buffer.from(artifact);
    tampered[tampered.length - 1] ^= 0xff;
    fs.writeFileSync(path.join(f.dir, 'backups/tampered.sgbackup'), tampered);
    const bad = await call(['restore', '--project', f.dir,
      '--from', 'backups/tampered.sgbackup', '--key', k.privPath, '--apply']);
    assert.equal(bad.code, 1);
    assert.ok(['BACKUP_TAMPERED', 'BACKUP_DECRYPT_FAILED', 'BACKUP_ARTIFACT_MALFORMED']
      .includes(bad.output.code), bad.output.code);
    assert.ok(!exists(f.dir, '.scopegrain/plans/p1.json'));

    // Correct key: preview classifies, apply restores identical bytes.
    const rdry = await call(['restore', '--project', f.dir,
      '--from', 'backups/enc.sgbackup', '--key', k.privPath]);
    assert.equal(rdry.code, 0, JSON.stringify(rdry.output));
    assert.equal(rdry.output.encrypted, true);
    assert.ok(rdry.output.counts.create >= 1);
    assert.ok(!exists(f.dir, '.scopegrain/plans/p1.json'));
    const rapplied = await call(['restore', '--project', f.dir,
      '--from', 'backups/enc.sgbackup', '--key', k.privPath, '--apply']);
    assert.equal(rapplied.code, 0, JSON.stringify(rapplied.output));
    assert.deepEqual(readJson(f.dir, '.scopegrain/plans/p1.json'),
      { key: 'p1', note: SECRET_MARKER });

    // Standalone custody: encrypt one file, decrypt it back byte-identical.
    writeJson(f.dir, '.scopegrain/state/integrity-fake.key', { fake: SECRET_MARKER });
    const custody = await call(['backup', '--project', f.dir,
      '--to', 'backups/custody.sgbackup', '--encrypt', '--encrypt-file',
      '.scopegrain/state/integrity-fake.key', '--recipient', k.pubPath, '--apply']);
    assert.equal(custody.code, 0, JSON.stringify(custody.output));
    const custodyBytes = fs.readFileSync(path.join(f.dir, 'backups/custody.sgbackup'));
    assert.ok(!custodyBytes.toString('latin1').includes(SECRET_MARKER));
    const recovered = await call(['restore', '--project', f.dir,
      '--from', 'backups/custody.sgbackup', '--key', k.privPath,
      '--decrypt-file', 'recovered/fake.key', '--apply']);
    assert.equal(recovered.code, 0, JSON.stringify(recovered.output));
    assert.deepEqual(readJson(f.dir, 'recovered/fake.key'), { fake: SECRET_MARKER });
  } finally {
    cleanup(f.dir); cleanup(k.dir); cleanup(wrong.dir);
  }
});

test('bundle archive header bound admits a full-size manifest (task 445 drill regression)', () => {
  // The drill on the real state (~1790 entries) produced a manifest header
  // larger than the artifact-header bound; the archive bound must admit it.
  const emptySha = crypto.createHash('sha256').update('').digest('hex');
  const entries = Array.from({ length: 3000 }, (_, i) => ({
    rel: `dir/file-${i}.txt`, sha256: emptySha, bytes: 0,
  }));
  const manifest = {
    schemaVersion: 1, kind: 'scopegrain-backup',
    createdAt: '2026-12-12T00:00:00.000Z', source: { configRel: '.scopegrain/config.json' },
    entries,
  };
  const headerJsonBytes = Buffer.byteLength(JSON.stringify({ kind: 'bundle', manifest }));
  assert.ok(headerJsonBytes > 128 * 1024, `header unexpectedly small: ${headerJsonBytes}`);
  const archive = buildArchive({ kind: 'bundle', manifest }, entries.map(() => Buffer.alloc(0)));
  const parsed = parseArchive(archive);
  assert.equal(parsed.kind, 'bundle');
  assert.equal(parsed.files.length, 3000);
});

test('doctor warns when the most recent backup artifact is plain (task 445)', async () => {
  const f = configFixture();
  const k = recipientKeys('doctor');
  try {
    const enc = await call(['backup', '--project', f.dir, '--to', '.scopegrain/backups/enc.sgbackup',
      '--encrypt', '--recipient', k.pubPath, '--apply']);
    assert.equal(enc.code, 0, JSON.stringify(enc.output));
    let doc = await call(['doctor', '--project', f.dir]);
    assert.equal(doc.code, 0);
    let check = doc.output.checks.find((c) => c.name === 'backup-encryption');
    assert.ok(check, 'backup-encryption check present');
    assert.equal(check.ok, true);
    assert.equal(check.kind, 'encrypted');

    const plain = await call(['backup', '--project', f.dir, '--to', '.scopegrain/backups/plain1', '--apply']);
    assert.equal(plain.code, 0, JSON.stringify(plain.output));
    // Make the plain bundle deterministically the most recent artifact.
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(f.dir, '.scopegrain/backups/plain1/manifest.json'), future, future);
    doc = await call(['doctor', '--project', f.dir]);
    check = doc.output.checks.find((c) => c.name === 'backup-encryption');
    assert.ok(check, 'backup-encryption check present');
    assert.equal(check.ok, false);
    assert.equal(check.severity, 'warning');
    assert.equal(check.kind, 'plain');
  } finally { cleanup(f.dir); cleanup(k.dir); }
});

// ---------- uninstall ----------

test('uninstall deletes harness bytes and leaves tampered files behind', async () => {
  const f = configFixture();
  try {
    // Materialize the generated tree via update --apply first.
    const up = await call(['update', '--project', f.dir, '--apply']);
    assert.equal(up.code, 0);
    writeJson(f.dir, '.scopegrain/plans/user-plan.json', { key: 'mine' });
    fs.writeFileSync(path.join(f.dir, '.scopegrain/instructions.md'),
      'user edited');

    const dry = await call(['uninstall', '--project', f.dir]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    const candRels = dry.output.candidates.map((c) => c.rel);
    assert.ok(candRels.includes(CONFIG_REL));
    assert.ok(!candRels.includes('.scopegrain/plans/user-plan.json'));
    assert.ok(dry.output.leftBehind
      .some((l) => l.rel === '.scopegrain/instructions.md'));

    const applied = await call(['uninstall', '--project', f.dir, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.ok(applied.output.deleted.includes(CONFIG_REL));
    assert.ok(applied.output.leftBehind
      .some((l) => l.rel === '.scopegrain/instructions.md'));
    // Tampered and user files survive untouched.
    assert.equal(fs.readFileSync(
      path.join(f.dir, '.scopegrain/instructions.md'), 'utf8'), 'user edited');
    assert.ok(exists(f.dir, '.scopegrain/plans/user-plan.json'));
    assert.ok(!exists(f.dir, CONFIG_REL));
  } finally { cleanup(f.dir); }
});

// ---------- investigate ----------

test('investigate reports suggestions; --save writes the record create-only', async () => {
  const f = configFixture();
  try {
    writeJson(f.dir, 'package.json', { name: 'probe-project' });
    const dry = await call(['investigate', '--project', f.dir]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.investigation.schemaVersion, 1);
    assert.equal(dry.output.investigation.harness.configured, true);
    assert.equal(
      Object.keys(dry.output.investigation.harness.artifactDirs).length,
      ALL_PATH_KEYS.length);
    assert.equal(dry.output.suggestions.name.value, 'probe-project');

    const saved = await call(
      ['investigate', '--project', f.dir, '--save']);
    assert.equal(saved.code, 0);
    assert.equal(saved.output.research.saved, true);
    assert.match(saved.output.research.path,
      /^\.scopegrain\/research\/semantic-[0-9a-f]{16}\.json$/);
    const record = readJson(f.dir, saved.output.research.path);
    assert.equal(record.schemaVersion, 1);
    assert.equal(record.suggestions.name.value, 'probe-project');

    // Deterministic record: a second save is a noop, never a conflict.
    const again = await call(['investigate', '--project', f.dir, '--save']);
    assert.equal(again.code, 0);
    assert.equal(again.output.research.created, 0);
  } finally { cleanup(f.dir); }
});

test('investigate --save without a config emits the record and writes nothing', async () => {
  const dir = makeTempDir('cli-w2-inv');
  try {
    writeJson(dir, 'package.json', { name: 'bare' });
    const result = await call(['investigate', '--project', dir, '--save']);
    assert.equal(result.code, 0);
    assert.equal(result.output.investigation.harness.configured, false);
    assert.equal(result.output.research.saved, false);
    assert.match(result.output.research.suggestedPath,
      /^semantic-[0-9a-f]{16}\.json$/);
    assert.equal(result.output.research.record.schemaVersion, 1);
    assert.deepEqual(Object.keys(tree(dir)), ['package.json']);
  } finally { cleanup(dir); }
});

// ---------- host activate ----------

test('host activate previews and applies a documented host', async () => {
  const f = configFixture({ hosts: ['claude'] });
  try {
    const dry = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'claude']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.host, 'claude');
    assert.ok(dry.output.files.every((x) => x.action === 'create'));
    assert.ok(!exists(f.dir, '.claude'));

    const applied = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'claude', '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.ok(applied.output.applied > 0);
    assert.ok(exists(f.dir, '.claude/skills'));

    const bad = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'gpt']);
    assert.equal(bad.code, 1);
    assert.equal(bad.output.code, 'UNKNOWN_HOST');
    const unselected = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'codex']);
    assert.equal(unselected.code, 1);
    assert.equal(unselected.output.code, 'HOST_NOT_SELECTED');
  } finally { cleanup(f.dir); }
});

test('host activate hermes is provisional and never writes global paths', async () => {
  const f = configFixture({ hosts: ['hermes'] });
  try {
    // Put the generated hermes proposals on disk so destinations classify
    // as noop, exactly like the module-level fixture.
    const native = renderNativeAdapters(f.ctx.config,
      { configRel: CONFIG_REL, projectRoot: f.dir });
    applyPlan(f.dir, native.files.map((x) => ({ rel: x.rel, content: x.content })));

    const dry = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'hermes']);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.format, 'provisional');
    assert.ok(dry.output.skipped
      .some((s) => String(s.destination).startsWith('~')));

    const applied = await call(
      ['host', 'activate', '--project', f.dir, '--host', 'hermes', '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.applied, 0);
    assert.ok(!exists(f.dir, '.hermes'));
    assert.ok(!exists(f.dir, '~'));
  } finally { cleanup(f.dir); }
});

// ---------- capture proposals / review ----------

test('capture proposals lists journal events and init-answer preferences', async () => {
  const f = enrolledFixture();
  try {
    const input = path.join(f.dir, 'cap.json');
    fs.writeFileSync(input, JSON.stringify({
      category: 'decision', title: 'Chose X', summary: 'Because Y',
      areaIds: [f.a, f.b], basis: 'declared' }));
    const created = await call(['capture', 'create', '--project', f.dir,
      '--input', input, '--apply']);
    assert.equal(created.code, 0);

    const listed = await call(['capture', 'proposals', '--project', f.dir]);
    assert.equal(listed.code, 0);
    const proposals = listed.output.proposals;
    const event = proposals.find((p) => p.provenance.producer === 'journal');
    assert.ok(event);
    assert.equal(event.provenance.recordId, created.output.record.id);
    assert.equal(event.category, 'event');
    assert.equal(event.statement.kind, 'declared');
    const prefs = proposals
      .filter((p) => p.provenance.producer === 'init-answers');
    assert.ok(prefs.length > 0);
    assert.ok(prefs.every((p) => p.category === 'preference'));
    assert.deepEqual(prefs[0].suggestedAreaIds, [f.a, f.b].sort());

    // --since-sequence filters journal proposals only.
    const filtered = await call(['capture', 'proposals', '--project', f.dir,
      '--since-sequence', '999999']);
    assert.equal(filtered.code, 0);
    assert.ok(!filtered.output.proposals
      .some((p) => p.provenance.producer === 'journal'));
    assert.ok(filtered.output.proposals
      .some((p) => p.provenance.producer === 'init-answers'));
  } finally { cleanup(f.dir); }
});

test('capture review resolves decisions and --apply creates an owned capture', async () => {
  const f = enrolledFixture();
  try {
    const input = path.join(f.dir, 'cap.json');
    fs.writeFileSync(input, JSON.stringify({
      category: 'decision', title: 'Chose X', summary: 'Because Y',
      areaIds: [f.a, f.b], basis: 'declared' }));
    const created = await call(['capture', 'create', '--project', f.dir,
      '--input', input, '--apply']);
    assert.equal(created.code, 0);
    const listed = await call(['capture', 'proposals', '--project', f.dir]);
    const proposal = listed.output.proposals
      .find((p) => p.provenance.producer === 'journal');

    const reviewFile = path.join(f.dir, 'review.json');
    fs.writeFileSync(reviewFile, JSON.stringify(
      { proposal, action: 'approve' }));
    const dry = await call(['capture', 'review', '--project', f.dir,
      '--input', reviewFile]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.review.status, 'approved');
    assert.deepEqual(dry.output.review.input.areaIds, [f.a, f.b].sort());

    const applied = await call(['capture', 'review', '--project', f.dir,
      '--input', reviewFile, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.mode, 'applied');
    assert.equal(applied.output.journal.status, 'committed');
    assert.ok(exists(f.dir, applied.output.sourceRel));
    // The approved proposal became a new capture record (distinct id).
    assert.notEqual(applied.output.record.id, created.output.record.id);
    assert.equal(applied.output.record.category, 'event');

    const rejectFile = path.join(f.dir, 'reject.json');
    fs.writeFileSync(rejectFile, JSON.stringify(
      { proposal, action: 'reject', reason: 'not worth it' }));
    const rejected = await call(['capture', 'review', '--project', f.dir,
      '--input', rejectFile, '--apply']);
    assert.equal(rejected.code, 0);
    assert.equal(rejected.output.applied, true);
    assert.equal(rejected.output.review.status, 'rejected');
    assert.equal(rejected.output.decision.action, 'reject');
    // The persisted rejection keeps the proposal out of future listings.
    const relisted = await call(['capture', 'proposals', '--project', f.dir]);
    assert.ok(!relisted.output.proposals
      .some((p) => p.proposalId === proposal.proposalId));

    const badFile = path.join(f.dir, 'badreview.json');
    fs.writeFileSync(badFile, JSON.stringify(
      { proposal, action: 'maybe' }));
    const bad = await call(['capture', 'review', '--project', f.dir,
      '--input', badFile]);
    assert.equal(bad.code, 1);
    assert.equal(bad.output.code, 'INVALID_PROPOSAL');
  } finally { cleanup(f.dir); }
});

// ---------- helper install ----------

test('helper install previews the copy plan; --apply copies and registers', async () => {
  const f = configFixture();
  try {
    fs.writeFileSync(path.join(f.dir, 'probe.js'), 'console.log(1)\n');
    const input = path.join(f.dir, 'helper.json');
    fs.writeFileSync(input, JSON.stringify(
      { id: 'probe', source: 'probe.js', runtime: 'node' }));
    const before = tree(f.dir);

    const dry = await call(['helper', 'install', '--project', f.dir,
      '--input', input]);
    assert.equal(dry.code, 0);
    assert.equal(dry.output.mode, 'dry-run');
    assert.equal(dry.output.applied, false);
    assert.equal(dry.output.plan.id, 'probe');
    assert.equal(dry.output.plan.file, '.scopegrain/helpers/probe-probe.js');
    assert.match(dry.output.plan.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(tree(f.dir), before); // preview writes nothing

    const applied = await call(['helper', 'install', '--project', f.dir,
      '--input', input, '--apply']);
    assert.equal(applied.code, 0);
    assert.equal(applied.output.id, 'probe');
    assert.equal(applied.output.sha256, dry.output.plan.sha256);
    assert.ok(exists(f.dir, '.scopegrain/helpers/probe-probe.js'));
    const listed = await call(['helper', 'list', '--project', f.dir]);
    assert.equal(listed.output.helpers.length, 1);
    assert.equal(listed.output.helpers[0].status, 'ok');

    // Duplicate installs stay CONFLICT on both paths.
    const conflict = await call(['helper', 'install', '--project', f.dir,
      '--input', input]);
    assert.equal(conflict.code, 1);
    assert.equal(conflict.output.code, 'CONFLICT');
    const conflictApply = await call(['helper', 'install', '--project', f.dir,
      '--input', input, '--apply']);
    assert.equal(conflictApply.code, 1);
    assert.equal(conflictApply.output.code, 'CONFLICT');
  } finally { cleanup(f.dir); }
});

// ---------- view ----------

test('view binds loopback, serves health and stays up until closed', async () => {
  const f = configFixture();
  try {
    const result = await call(
      ['view', '--project', f.dir, '--port', '0']);
    assert.equal(result.code, 0);
    assert.equal(result.output.host, '127.0.0.1');
    assert.ok(Number.isInteger(result.output.port) && result.output.port > 0);
    assert.match(result.output.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(result.io.viewServer, 'io.viewServer must expose the handle');
    const res = await fetch(`${result.output.url}api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.api, 'scopegrain-viewer');
    await result.io.viewServer.close();
  } finally { cleanup(f.dir); }
});

test('view rejects non-loopback hosts and bad ports', async () => {
  const f = configFixture();
  try {
    const bad = await call(
      ['view', '--project', f.dir, '--host', '0.0.0.0']);
    assert.equal(bad.code, 1);
    assert.equal(bad.output.code, 'INVALID_HOST');
    assert.equal(bad.io.viewServer, undefined);
  } finally { cleanup(f.dir); }
});
