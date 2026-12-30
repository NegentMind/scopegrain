// SPDX-License-Identifier: Apache-2.0
// Host activation curation selector: explicit id/kind/path glob filtering
// for preview and --apply, omitted-entry reporting, preservation of
// non-selected destinations (including divergent ones), gate-only
// composition and fail-closed invalid arguments.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyActivation as applyActivationImpl,
  prepareActivation as prepareActivationImpl,
} from '../src/hosts/activation.mjs';
import { createConfig } from '../src/core/config.mjs';
import { run } from '../src/cli.mjs';
import {
  DEFAULT_ANSWERS, cleanup, exists, fakeIO, makeTempDir, writeFile,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const CFG = '.scopegrain/config.json';
const HOST = 'opencode';

function withMini(opts) {
  return { installRoot: lifecycleInstallRoot(), ...opts };
}
function prepareActivation(ctx, opts) {
  return prepareActivationImpl(ctx, withMini(opts));
}
function applyActivation(ctx, opts) {
  return applyActivationImpl(ctx, withMini(opts));
}

function fixture(hosts = [HOST]) {
  const dir = makeTempDir('act-select');
  const config = createConfig(dir, { ...DEFAULT_ANSWERS, hosts }, {});
  return { dir, ctx: { projectRoot: dir, configPath: CFG, config } };
}

function relSet(items) {
  return new Set(items.map((item) => item.rel ?? item.destination).filter(Boolean));
}

test('default activation without a selector is unchanged', () => {
  const { dir, ctx } = fixture();
  try {
    const preview = prepareActivation(ctx, { host: HOST });
    assert.equal(preview.mode, 'dry-run');
    assert.ok(preview.files.length > 0);
    assert.ok(preview.files.every((f) => f.action === 'create'));
    assert.ok(preview.files.some(
      (f) => f.rel === '.opencode/skills/scopegrain-mini-skill/SKILL.md'));
    assert.ok(preview.files.some(
      (f) => f.rel === '.opencode/commands/scopegrain-pipeline.md'));
    assert.ok(!Object.hasOwn(preview, 'selection'));
    assert.ok(!Object.hasOwn(preview, 'omitted'));
    assert.ok(!exists(dir, '.opencode'));

    const applied = applyActivation(ctx, { host: HOST });
    assert.equal(applied.mode, 'applied');
    assert.ok(applied.applied > 0);
    assert.ok(exists(dir, '.opencode/commands/scopegrain-pipeline.md'));
    assert.ok(!Object.hasOwn(applied, 'selection'));
  } finally { cleanup(dir); }
});

test('positive globs select only matching entries and report omissions', () => {
  const { dir, ctx } = fixture();
  try {
    const baseline = prepareActivation(ctx, { host: HOST });
    const one = prepareActivation(ctx, {
      host: HOST, select: ['skill/mini-skill'],
    });
    assert.deepEqual(one.files.map((f) => f.rel),
      ['.opencode/skills/scopegrain-mini-skill/SKILL.md']);
    assert.equal(one.files[0].action, 'create');
    assert.deepEqual(one.selection, {
      patterns: ['skill/mini-skill'], selected: 1,
      omitted: baseline.files.length + baseline.skipped.length - 1,
    });
    assert.equal(one.omitted.length, one.selection.omitted);
    assert.ok(one.omitted.every(
      (entry) => entry.reason === 'not selected by activation selector'));
    assert.ok(one.omitted.some(
      (entry) => entry.kind === 'command-alias' && entry.id === 'pipeline'));
    assert.ok(one.omitted.some(
      (entry) => entry.destination === 'opencode.jsonc'));
    assert.ok(one.omitted.every(
      (entry) => !one.files.some((f) => f.rel === entry.destination)));
    assert.ok(one.warnings.some((w) => /activation selection omitted/.test(w)));

    const glob = prepareActivation(ctx, {
      host: HOST, select: 'skill/*,agent/reviewer',
    });
    assert.equal(glob.files.length, 4);
    assert.deepEqual(glob.files.map((f) => f.kind).sort(),
      ['agent', 'skill', 'skill', 'skill']);
    assert.ok(glob.files.every((f) => f.rel.startsWith('.opencode/skills/')
      || f.rel === '.opencode/agents/scopegrain-reviewer.md'));
    assert.ok(!glob.files.some((f) => f.rel.includes('plan-work')
      || f.rel.includes('pipeline')));

    // Patterns are case-insensitive and can target the destination path.
    const byPath = prepareActivation(ctx, {
      host: HOST, select: ['.opencode/agents/SCOPEGRAIN-REVIEWER.MD'],
    });
    assert.deepEqual(byPath.files.map((f) => f.rel),
      ['.opencode/agents/scopegrain-reviewer.md']);
  } finally { cleanup(dir); }
});

test('negated patterns start from the full plan and remove excluded entries', () => {
  const { dir, ctx } = fixture();
  try {
    const baseline = prepareActivation(ctx, { host: HOST });
    const excludedRels = new Set([
      '.opencode/commands/scopegrain-pipeline.md',
      '.opencode/scopegrain-gate-bridge.mjs',
      '.opencode/plugins/scopegrain-gate.js',
    ]);
    const preview = prepareActivation(ctx, {
      host: HOST, select: ['!command-alias/*', '!hook-gate*'],
    });
    assert.deepEqual(relSet(preview.files),
      relSet(baseline.files.filter((f) => !excludedRels.has(f.rel))));
    assert.equal(preview.selection.omitted, 3);
    assert.deepEqual(preview.omitted.map((o) => o.kind).sort(),
      ['command-alias', 'hook-gate', 'hook-gate-bridge']);
    assert.ok(!preview.files.some((f) => excludedRels.has(f.rel)));
  } finally { cleanup(dir); }
});

test('apply materializes only selected files and preserves unselected divergent files', () => {
  const { dir, ctx } = fixture();
  try {
    const userAgent = '.opencode/agents/scopegrain-reviewer.md';
    writeFile(dir, userAgent, 'user-curated agent\n');

    const preview = prepareActivation(ctx, {
      host: HOST, select: ['skill/mini-skill'],
    });
    assert.ok(!preview.files.some((f) => f.rel === userAgent));
    assert.ok(!preview.files.some((f) => f.action === 'conflict'));

    const applied = applyActivation(ctx, {
      host: HOST, select: ['skill/mini-skill'],
    });
    assert.equal(applied.applied, 1);
    assert.ok(exists(dir, '.opencode/skills/scopegrain-mini-skill/SKILL.md'));
    assert.equal(fs.readFileSync(path.join(dir, ...userAgent.split('/')), 'utf8'),
      'user-curated agent\n');
    assert.ok(!exists(dir, '.opencode/commands/scopegrain-pipeline.md'));
    assert.ok(!exists(dir, '.opencode/commands/scopegrain-plan-work.md'));
    assert.ok(!exists(dir, '.opencode/opencode.json'));
    assert.ok(!exists(dir, '.opencode/plugins/scopegrain-gate.js'));

    // Identical selected files stay noop, never rewritten.
    const second = applyActivation(ctx, {
      host: HOST, select: ['skill/mini-skill'],
    });
    assert.equal(second.applied, 0);
    assert.ok(second.files.every((f) => f.action === 'noop'));

    // A divergent file inside the selection still blocks with PLAN_CONFLICT.
    const userAlias = '.opencode/commands/scopegrain-pipeline.md';
    writeFile(dir, userAlias, 'user-curated alias\n');
    const conflict = prepareActivation(ctx, {
      host: HOST, select: ['command-alias/pipeline'],
    });
    assert.equal(conflict.files.find((f) => f.rel === userAlias).action,
      'conflict');
    assert.throws(
      () => applyActivation(ctx, { host: HOST, select: ['command-alias/pipeline'] }),
      (e) => e.code === 'PLAN_CONFLICT');
    assert.equal(fs.readFileSync(path.join(dir, ...userAlias.split('/')), 'utf8'),
      'user-curated alias\n');
  } finally { cleanup(dir); }
});

test('selector combines with --gate-only and rejects an empty intersection', () => {
  const { dir, ctx } = fixture(['devin']);
  try {
    const gate = prepareActivation(ctx, {
      host: 'devin', gateOnly: true, select: ['hook-gate-bridge/*'],
    });
    assert.equal(gate.gateOnly, true);
    assert.deepEqual(gate.files.map((f) => f.rel),
      ['.devin/scopegrain-gate-bridge.mjs']);
    assert.equal(gate.selection.selected, 1);
    assert.equal(gate.selection.omitted, 1);
    assert.ok(gate.omitted.some((o) => o.kind === 'hook-gate'));

    const applied = applyActivation(ctx, {
      host: 'devin', gateOnly: true, select: ['hook-gate-bridge/*'],
    });
    assert.equal(applied.applied, 1);
    assert.ok(exists(dir, '.devin/scopegrain-gate-bridge.mjs'));
    assert.ok(!exists(dir, '.devin/hooks.v1.json'));
    assert.ok(!exists(dir, '.devin/mcp_config.json'));

    assert.throws(
      () => prepareActivation(ctx, {
        host: 'devin', gateOnly: true, select: ['skill/*'],
      }),
      (e) => e.code === 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('invalid selector arguments fail closed before any write', async () => {
  const { dir, ctx } = fixture();
  try {
    const bad = [
      { select: '' },
      { select: [] },
      { select: [''] },
      { select: ['skill/*,,agent/*'] },
      { select: [42] },
      { select: ['!'] },
      { select: ['skill/\u0000x'] },
      { select: ['no-such-entry'] },
      { select: ['!*'] },
      { select: ['skill/*'], only: ['agent/*'] },
      { select: ['*'.repeat(257)] },
      { select: Array.from({ length: 65 }, (_, i) => `id-${i}`) },
    ];
    for (const options of bad) {
      assert.throws(
        () => prepareActivation(ctx, { host: HOST, ...options }),
        (e) => e.code === 'INVALID_ARGS',
        JSON.stringify(options));
      assert.throws(
        () => applyActivation(ctx, { host: HOST, ...options }),
        (e) => e.code === 'INVALID_ARGS',
        JSON.stringify(options));
    }
    assert.ok(!exists(dir, '.opencode'));

    // CLI exposes the flag and propagates the invalid-args failure.
    const io = fakeIO();
    writeFile(dir, CFG, JSON.stringify(ctx.config, null, 2) + '\n');
    assert.equal(await run([
      'host', 'activate', '--project', dir, '--host', HOST, '--entry', '',
    ], io), 2);
    const error = JSON.parse(io.out.stderr.join(''));
    assert.equal(error.error.code, 'INVALID_ARGS');
    assert.ok(!exists(dir, '.opencode'));
  } finally { cleanup(dir); }
});
