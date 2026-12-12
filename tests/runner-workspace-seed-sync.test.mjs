// SPDX-License-Identifier: Apache-2.0
// Task 416: seed/sync de workspace al sandbox local. Contrato: seed
// (repo+dependencias al entorno, con manifiesto) y sync unidireccional
// sandbox->host (el diff vuelve al host para verificacion; credenciales
// git nunca entran), mas medicion de arranque en frio registrada en el
// manifiesto. Aceptacion: seed->exec->sync->diff sin credenciales dentro.
// El provider local comparte filesystem con el host: seed copia un
// snapshot host-side al cwd declarado del job; exec corre en esa copia
// aislada y nunca toca el arbol fuente. Docker sigue stub declarado
// (task 656 lo cubrira); remote/docker rechazan seed/sync tipado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createLocalSandboxProvider,
  createRemoteSandboxProvider,
  createDockerSandboxProvider,
  SandboxError,
  DEFAULT_SEED_MAX_FILES,
  DEFAULT_SEED_MAX_BYTES,
  applySync,
  planSync,
  validateSyncOptions,
} from '../src/runner/index.mjs';

const NODE = process.execPath;

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg-seed416-'));
}

function write(base, rel, content) {
  const abs = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

function read(base, rel) {
  return fs.readFileSync(path.join(base, ...rel.split('/')), 'utf8');
}

function exists(base, rel) {
  return fs.existsSync(path.join(base, ...rel.split('/')));
}

function listRel(base) {
  const out = [];
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const childRel = rel ? `${rel}/${name}` : name;
      const abs = path.join(dir, name);
      if (fs.statSync(abs).isDirectory()) walk(abs, childRel);
      else out.push(childRel);
    }
  };
  walk(base, '');
  return out.sort();
}

function hasCode(code) {
  return (e) => e instanceof SandboxError && e.code === code;
}

// Fixture: host repo con codigo, dependencias, secretos y estado operativo.
function fixtureHost(root) {
  const host = path.join(root, 'host');
  fs.mkdirSync(host, { recursive: true });
  write(host, 'package.json', '{"name":"fixture"}\n');
  write(host, 'src/main.txt', 'hello-v1');
  write(host, 'obsolete.txt', 'delete-me-in-sandbox');
  write(host, 'node_modules/dep/index.js', 'dep-code');
  write(host, '.env', 'SECRET=do-not-copy\n');
  write(host, '.env.example', 'SECRET=\n');
  write(host, '.scopegrain/state.json', '{"operational":true}');
  write(host, '.git/config', '[credential]\n helper = leak\n');
  write(host, 'secret.pem', '-----BEGIN PRIVATE KEY-----\n');
  return host;
}

test('seed416: seed->exec->sync->diff sin credenciales dentro (aceptacion)', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const out = path.join(root, 'out');
    fs.mkdirSync(out, { recursive: true });
    // Host de destino precargado: la eliminacion NO debe aplicarse alli.
    write(out, 'obsolete.txt', 'old-host-copy');

    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });

    const manifest = await provider.seed(handle, {
      source: host,
      includeDependencies: true,
    });
    assert.equal(manifest.provider, 'local');
    assert.equal(manifest.handleId, handle.id);
    assert.equal(manifest.destination, fs.realpathSync(sandbox));
    assert.ok(Number.isInteger(manifest.fileCount) && manifest.fileCount >= 4);
    assert.ok(Number.isInteger(manifest.totalBytes) && manifest.totalBytes > 0);
    assert.ok(
      typeof manifest.coldStartMs === 'number' && manifest.coldStartMs >= 0,
      'cold-start metric must be registered in the manifest',
    );
    const seededPaths = manifest.files.map((f) => f.path);
    assert.deepEqual(seededPaths, [...seededPaths].sort(), 'manifest files are sorted');
    for (const p of ['package.json', 'src/main.txt', 'obsolete.txt', 'node_modules/dep/index.js', '.env.example']) {
      assert.ok(seededPaths.includes(p), `seeded ${p}`);
      const entry = manifest.files.find((f) => f.path === p);
      assert.equal(typeof entry.sha256, 'string');
      assert.ok(entry.sha256.length === 64);
    }
    // Exclusiones tipadas: nada de esto entra al sandbox.
    for (const p of ['.env', '.scopegrain/state.json', '.git/config', 'secret.pem']) {
      assert.ok(!seededPaths.includes(p), `not seeded ${p}`);
      // Directory exclusions are recorded once at the dir path (subtree
      // skipped); file exclusions at the file path.
      assert.ok(
        manifest.excluded.some((x) => (x.path === p || p.startsWith(`${x.path}/`)) && typeof x.reason === 'string' && x.reason !== ''),
        `excluded-typed ${p}`,
      );
      assert.ok(!exists(sandbox, p), `absent in sandbox ${p}`);
    }
    assert.ok(exists(sandbox, 'node_modules/dep/index.js'));

    // exec corre en la copia sembrada: lee la dependencia preinstalada,
    // modifica uno, crea un artefacto, siembra un .env propio y borra otro.
    const script = [
      "const fs = require('fs');",
      "process.stdout.write(fs.readFileSync('node_modules/dep/index.js', 'utf8'));",
      "fs.writeFileSync('src/main.txt', 'hello-v2');",
      "fs.writeFileSync('artifact.txt', 'artifact-body');",
      "fs.writeFileSync('.env', 'SANDBOX_SECRET=1');",
      "fs.unlinkSync('obsolete.txt');",
    ].join('\n');
    const r = await provider.exec(handle, { command: NODE, args: ['-e', script] });
    assert.equal(r.status, 'exited');
    assert.equal(r.code, 0);
    assert.equal(r.stdout, 'dep-code', 'job saw the preinstalled dependency snapshot');

    // El arbol fuente quedo intacto: el job escribio solo en la copia.
    assert.equal(read(host, 'src/main.txt'), 'hello-v1');
    assert.ok(exists(host, 'obsolete.txt'));
    assert.ok(!exists(host, 'artifact.txt'));

    const sync = await provider.sync(handle, {
      direction: 'from-sandbox',
      destination: out,
    });
    assert.equal(sync.direction, 'from-sandbox');
    assert.deepEqual(sync.added.map((f) => f.path), ['artifact.txt']);
    assert.deepEqual(sync.modified.map((f) => f.path), ['src/main.txt']);
    assert.deepEqual(sync.deleted, ['obsolete.txt']);
    assert.ok(sync.unchangedCount >= 2, `unchangedCount=${sync.unchangedCount}`);
    // El diff vuelve al host; el .env del sandbox NO vuelve.
    assert.equal(read(out, 'artifact.txt'), 'artifact-body');
    assert.equal(read(out, 'src/main.txt'), 'hello-v2');
    assert.ok(!exists(out, '.env'), 'sandbox secret never syncs back to host');
    // Deletion is reported in the diff, never applied to the host copy.
    assert.equal(read(out, 'obsolete.txt'), 'old-host-copy');
    // Lo excluido en seed tampoco existe en destino via sync.
    assert.ok(!exists(out, '.scopegrain/state.json'));
    assert.ok(!exists(out, 'secret.pem'));

    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: sin includeDependencies el snapshot excluye node_modules tipado', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });
    const manifest = await provider.seed(handle, { source: host });
    assert.ok(!manifest.files.some((f) => f.path.startsWith('node_modules/')));
    assert.ok(manifest.excluded.some((x) => x.path === 'node_modules' && x.reason === 'dependency-not-included'));
    assert.ok(!exists(sandbox, 'node_modules/dep/index.js'));
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: exclude del caller suma exclusiones tipadas caller-excluded', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });
    const manifest = await provider.seed(handle, {
      source: host,
      includeDependencies: true,
      exclude: ['src/main.txt'],
    });
    assert.ok(!exists(sandbox, 'src/main.txt'));
    assert.ok(manifest.excluded.some((x) => x.path === 'src/main.txt' && x.reason === 'caller-excluded'));
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: limites declarados fallan tipado sin efectos parciales visibles', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const provider = createLocalSandboxProvider();

    const sandbox1 = path.join(root, 'sandbox1');
    fs.mkdirSync(sandbox1, { recursive: true });
    const h1 = await provider.create({ cwd: sandbox1 });
    await assert.rejects(
      provider.seed(h1, { source: host, includeDependencies: true, maxFiles: 2 }),
      hasCode('SANDBOX_SEED_LIMIT_EXCEEDED'),
    );
    assert.deepEqual(listRel(sandbox1), [], 'count-limit failure left destination untouched');
    await provider.destroy(h1);

    const sandbox2 = path.join(root, 'sandbox2');
    fs.mkdirSync(sandbox2, { recursive: true });
    const h2 = await provider.create({ cwd: sandbox2 });
    await assert.rejects(
      provider.seed(h2, { source: host, includeDependencies: true, maxBytes: 8 }),
      hasCode('SANDBOX_SEED_LIMIT_EXCEEDED'),
    );
    assert.deepEqual(listRel(sandbox2), [], 'byte-limit failure left destination untouched');
    await provider.destroy(h2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: defaults de limites exportados y positivos', () => {
  assert.ok(Number.isInteger(DEFAULT_SEED_MAX_FILES) && DEFAULT_SEED_MAX_FILES > 0);
  assert.ok(Number.isInteger(DEFAULT_SEED_MAX_BYTES) && DEFAULT_SEED_MAX_BYTES > 0);
});

test('seed416: specs invalidas y solapes rechazan tipado sin copiar', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });

    await assert.rejects(provider.seed(handle, {}), hasCode('SANDBOX_SEED_INVALID_SPEC'));
    await assert.rejects(
      provider.seed(handle, { source: host, maxFiles: 0 }),
      hasCode('SANDBOX_SEED_INVALID_SPEC'),
    );
    await assert.rejects(
      provider.seed(handle, { source: host, bogusKey: true }),
      hasCode('SANDBOX_SEED_INVALID_SPEC'),
    );
    await assert.rejects(
      provider.seed(handle, { source: host, exclude: ['../escape'] }),
      hasCode('SANDBOX_SEED_INVALID_SPEC'),
    );
    await assert.rejects(
      provider.seed(handle, { source: path.join(root, 'nope') }),
      hasCode('SANDBOX_WORKSPACE_NOT_FOUND'),
    );
    // source == destino (solape total) y destino dentro de source.
    await assert.rejects(
      provider.seed(handle, { source: sandbox }),
      hasCode('SANDBOX_SEED_INVALID_SPEC'),
    );
    const inner = path.join(host, 'inner-sandbox');
    fs.mkdirSync(inner, { recursive: true });
    const hInner = await provider.create({ cwd: inner });
    await assert.rejects(
      provider.seed(hInner, { source: host }),
      hasCode('SANDBOX_SEED_INVALID_SPEC'),
    );
    await provider.destroy(hInner);
    assert.deepEqual(listRel(sandbox), [], 'invalid seeds copied nothing');
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: seed exige destino vacio (snapshot frio unico por sandbox)', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    write(sandbox, 'preexisting.txt', 'keep-me');
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });
    await assert.rejects(
      provider.seed(handle, { source: host }),
      hasCode('SANDBOX_SEED_DESTINATION_NOT_EMPTY'),
    );
    assert.equal(read(sandbox, 'preexisting.txt'), 'keep-me');
    assert.deepEqual(listRel(sandbox), ['preexisting.txt']);
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: sync sin seed, sin direction y con destinos invalidos rechaza tipado', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const out = path.join(root, 'out');
    fs.mkdirSync(out, { recursive: true });
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });

    await assert.rejects(
      provider.sync(handle, { direction: 'from-sandbox', destination: out }),
      hasCode('SANDBOX_SEED_REQUIRED'),
    );
    await assert.rejects(provider.sync(handle, {}), hasCode('SANDBOX_SYNC_INVALID_SPEC'));
    await assert.rejects(
      provider.sync(handle, { direction: 'to-sandbox', destination: out }),
      hasCode('SANDBOX_OPERATION_NOT_SUPPORTED'),
    );

    await provider.seed(handle, { source: host, includeDependencies: true });
    await assert.rejects(
      provider.sync(handle, { direction: 'from-sandbox', destination: path.join(root, 'nope') }),
      hasCode('SANDBOX_WORKSPACE_NOT_FOUND'),
    );
    await assert.rejects(
      provider.sync(handle, { direction: 'from-sandbox', destination: sandbox }),
      hasCode('SANDBOX_SYNC_INVALID_SPEC'),
    );
    await assert.rejects(
      provider.sync(handle, { direction: 'from-sandbox', destination: out, nope: 1 }),
      hasCode('SANDBOX_SYNC_INVALID_SPEC'),
    );
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: sync con limite excedido no toca el destino del host', async () => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const out = path.join(root, 'out');
    fs.mkdirSync(out, { recursive: true });
    write(out, 'marker.txt', 'untouched');
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });
    await provider.seed(handle, { source: host, includeDependencies: true });
    write(sandbox, 'src/main.txt', 'changed-1');
    write(sandbox, 'src/other.txt', 'changed-2');
    await assert.rejects(
      provider.sync(handle, {
        direction: 'from-sandbox', destination: out, maxFiles: 1,
      }),
      hasCode('SANDBOX_SYNC_LIMIT_EXCEEDED'),
    );
    assert.equal(read(out, 'marker.txt'), 'untouched');
    assert.ok(!exists(out, 'src/main.txt'), 'no partial sync reached host');
    assert.ok(!exists(out, 'src/other.txt'));
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: seed/sync en handle desconocido rechazan tipado', async () => {
  const provider = createLocalSandboxProvider();
  const fake = { id: 'no-such-handle', provider: 'local' };
  await assert.rejects(provider.seed(fake, { source: os.tmpdir() }), hasCode('SANDBOX_HANDLE_NOT_FOUND'));
  await assert.rejects(
    provider.sync(fake, { direction: 'from-sandbox', destination: os.tmpdir() }),
    hasCode('SANDBOX_HANDLE_NOT_FOUND'),
  );
});

test('seed416: symlink dentro de source no se sigue ni se copia (excluido tipado)', async (t) => {
  const root = tmpRoot();
  try {
    const host = fixtureHost(root);
    const outside = write(root, 'outside-secret.txt', 'outside-body');
    try {
      fs.symlinkSync(outside, path.join(host, 'linked.txt'));
    } catch {
      t.skip('symlink creation not permitted on this host');
      return;
    }
    const sandbox = path.join(root, 'sandbox');
    fs.mkdirSync(sandbox, { recursive: true });
    const provider = createLocalSandboxProvider();
    const handle = await provider.create({ cwd: sandbox });
    const manifest = await provider.seed(handle, { source: host, includeDependencies: true });
    assert.ok(!exists(sandbox, 'linked.txt'));
    assert.ok(manifest.excluded.some((x) => x.path === 'linked.txt' && x.reason === 'symlink'));
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Fixture para rollback de sync: siembra `seedFiles` desde host, deja
// `priors` en el destino host y aplica `changes` dentro del sandbox.
// Devuelve el plan de sync real (planSync) listo para applySync.
async function rollbackFixture(root, { seedFiles, priors, changes }) {
  const host = path.join(root, 'host');
  fs.mkdirSync(host, { recursive: true });
  for (const [rel, content] of Object.entries(seedFiles)) write(host, rel, content);
  const sandbox = path.join(root, 'sandbox');
  fs.mkdirSync(sandbox, { recursive: true });
  const out = path.join(root, 'out');
  fs.mkdirSync(out, { recursive: true });
  for (const [rel, content] of Object.entries(priors)) write(out, rel, content);
  const provider = createLocalSandboxProvider();
  const handle = await provider.create({ cwd: sandbox });
  const manifest = await provider.seed(handle, { source: host });
  for (const [rel, content] of Object.entries(changes)) write(sandbox, rel, content);
  const opts = validateSyncOptions({ direction: 'from-sandbox', destination: out });
  const seedMap = new Map(manifest.files.map((f) => [f.path, f]));
  const plan = await planSync(sandbox, seedMap, opts);
  return { provider, handle, sandbox, out, plan };
}

function syncResiduals(root) {
  return fs.readdirSync(root).filter((n) => n.includes('.sg-sync-'));
}

function enospc() {
  return Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
}

test('seed416-fix: fallo a mitad de copia deja el destino host byte-identico (rollback)', async () => {
  const root = tmpRoot();
  try {
    // Orden de commit (alfabetico): a-add.txt (anadido, commitea entero),
    // b-mod.txt (sobrescrito, FALLA a mitad tras escribir bytes parciales),
    // c-mod.txt (nunca se alcanza). Prior en destino != seed a proposito:
    // el rollback debe restaurar los bytes previos del HOST.
    const { provider, handle, out, plan } = await rollbackFixture(root, {
      seedFiles: { 'b-mod.txt': 'B-v1-seed', 'c-mod.txt': 'C-v1-seed' },
      priors: { 'b-mod.txt': 'B-prior-host', 'c-mod.txt': 'C-prior-host' },
      changes: {
        'a-add.txt': 'A-new-file',
        'b-mod.txt': 'B-v2-new-content',
        'c-mod.txt': 'C-v2-new-content',
      },
    });
    const seenPhases = [];
    const hooks = {
      copyFile: async (srcAbs, destAbs, file, phase) => {
        seenPhases.push(`${phase}:${file.path}`);
        if (phase === 'commit' && file.path === 'b-mod.txt') {
          // Copia interrumpida: bytes parciales ya escritos en destino.
          fs.writeFileSync(destAbs, 'B-PARTIAL-TRUNCATED');
          throw enospc();
        }
        await fs.promises.copyFile(srcAbs, destAbs);
      },
    };
    let caught;
    try {
      await applySync(plan, out, hooks);
      assert.fail('applySync must reject on mid-copy failure');
    } catch (e) {
      caught = e;
    }
    assert.ok(caught instanceof SandboxError, 'typed sync error');
    assert.equal(caught.code, 'SANDBOX_SYNC_COPY_FAILED');
    assert.equal(caught.cause?.code, 'ENOSPC', 'original failure chained as cause');
    // a-add rollback is a removal (no prior bytes), b-mod is a restore copy.
    assert.deepEqual(seenPhases, [
      'commit:a-add.txt',
      'commit:b-mod.txt',
      'rollback:b-mod.txt',
    ]);
    // Byte-identico al estado previo en AMBOS ficheros tocados:
    // b-mod (en curso al fallar) restaurado, a-add (ya commiteado) ausente.
    assert.equal(Buffer.compare(fs.readFileSync(path.join(out, 'b-mod.txt')), Buffer.from('B-prior-host')), 0);
    assert.equal(Buffer.compare(fs.readFileSync(path.join(out, 'c-mod.txt')), Buffer.from('C-prior-host')), 0);
    assert.ok(!exists(out, 'a-add.txt'), 'committed added file removed by rollback');
    assert.deepEqual(listRel(out), ['b-mod.txt', 'c-mod.txt']);
    assert.deepEqual(syncResiduals(root), [], 'no staging/backup residuals after successful rollback');
    assert.ok(!caught.rollbackErrors || caught.rollbackErrors.length === 0);
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416-fix: si la restauracion del rollback falla, el error tipado lo declara y retiene el backup', async () => {
  const root = tmpRoot();
  try {
    const { provider, handle, out, plan } = await rollbackFixture(root, {
      seedFiles: { 'a-mod.txt': 'A-v1-seed', 'b-mod.txt': 'B-v1-seed' },
      priors: { 'a-mod.txt': 'A-prior-host', 'b-mod.txt': 'B-prior-host' },
      changes: { 'a-mod.txt': 'A-v2-new-content', 'b-mod.txt': 'B-v2-new-content' },
    });
    const hooks = {
      copyFile: async (srcAbs, destAbs, file, phase) => {
        if (phase === 'commit' && file.path === 'b-mod.txt') {
          fs.writeFileSync(destAbs, 'B-PARTIAL-TRUNCATED');
          throw enospc();
        }
        if (phase === 'rollback' && file.path === 'a-mod.txt') {
          throw Object.assign(new Error('input/output error'), { code: 'EIO' });
        }
        await fs.promises.copyFile(srcAbs, destAbs);
      },
    };
    let caught;
    try {
      await applySync(plan, out, hooks);
      assert.fail('applySync must reject on mid-copy failure');
    } catch (e) {
      caught = e;
    }
    assert.ok(caught instanceof SandboxError);
    assert.equal(caught.code, 'SANDBOX_SYNC_COPY_FAILED');
    assert.equal(caught.cause?.code, 'ENOSPC');
    // El fallo de restauracion NO se traga: queda declarado en el error.
    assert.deepEqual(
      caught.rollbackErrors.map((x) => ({ path: x.path, code: x.code })),
      [{ path: 'a-mod.txt', code: 'EIO' }],
    );
    assert.match(caught.message, /rollback/i);
    // b-mod si se restauro; a-mod quedo con el contenido commiteado
    // porque su restauracion fallo — por eso el backup se retiene.
    assert.equal(read(out, 'b-mod.txt'), 'B-prior-host');
    assert.equal(read(out, 'a-mod.txt'), 'A-v2-new-content');
    assert.equal(typeof caught.rollbackBackupPath, 'string');
    assert.ok(fs.existsSync(caught.rollbackBackupPath), 'backup retained for manual recovery');
    assert.equal(
      Buffer.compare(
        fs.readFileSync(path.join(caught.rollbackBackupPath, 'a-mod.txt')),
        Buffer.from('A-prior-host'),
      ),
      0,
      'retained backup holds the prior bytes of the unrestored file',
    );
    await provider.destroy(handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('seed416: stubs remote/docker rechazan seed y sync tipado (sin impl. simulada)', async () => {
  for (const provider of [createRemoteSandboxProvider(), createDockerSandboxProvider()]) {
    assert.equal(typeof provider.seed, 'function', `${provider.name} declares seed`);
    await assert.rejects(
      provider.seed({ id: 'h' }, { source: os.tmpdir() }),
      hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'),
    );
    await assert.rejects(
      provider.sync({ id: 'h' }, { direction: 'from-sandbox', destination: os.tmpdir() }),
      hasCode('SANDBOX_PROVIDER_NOT_IMPLEMENTED'),
    );
  }
});
