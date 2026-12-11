// SPDX-License-Identifier: Apache-2.0
// SEC-04 / task 533: every project-bound verb that reads a caller-supplied
// document through --input/--baseline/--answers/--evidence (or the
// journal verify-anchor positional FILE) emits INPUT_OUTSIDE_PROJECT on
// stderr BEFORE dispatch when the document resolves outside the resolved
// project root. Advisory only: outside (e.g. TEMP tooling) inputs keep
// working; inside inputs stay silent. Operator-toolchain and
// project-relative contained reads are the documented exceptions
// (docs/security.md, "External input paths").
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  VALID_ANSWERS, bootstrappedCtx, bootstrappedMiniCtx, cleanup, fakeIO,
  makeTempDir, writeJson,
} from './helpers.mjs';

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const warnings = (io) => io.out.stderr
  .map((s) => { try { return JSON.parse(s); } catch { return null; } })
  .filter((p) => p && p.warning && p.warning.code === 'INPUT_OUTSIDE_PROJECT');

function enrolled() {
  const { dir, ctx } = bootstrappedMiniCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  return { dir, ctx: resolveContext({ project: dir }) };
}

// ---------- --input family (memory add representative) ----------

test('memory add --input outside warns before dispatch, even on failure; inside is silent', async () => {
  const { dir } = enrolled();
  const outside = `${dir}-outside-input.json`;
  try {
    // Success path: warning present, dry-run result unchanged.
    fs.writeFileSync(outside, JSON.stringify({ text: 'lesson' }));
    const io = fakeIO();
    assert.equal(await run(
      ['memory', 'add', '--project', dir, '--log', 'lessons',
        '--input', outside], io), 0);
    assert.equal(warnings(io).length, 1);
    assert.match(warnings(io)[0].warning.message,
      /^--input resolves outside the project root: /);
    assert.equal(lastJson(io).mode, 'dry-run');

    // Inside-root input: no warning at all.
    fs.writeFileSync(path.join(dir, 'in.json'),
      JSON.stringify({ text: 'lesson' }));
    const io2 = fakeIO();
    assert.equal(await run(
      ['memory', 'add', '--project', dir, '--log', 'lessons',
        '--input', path.join(dir, 'in.json')], io2), 0);
    assert.deepEqual(io2.out.stderr, []);

    // Pre-dispatch proof: malformed outside input warns FIRST, then the
    // dispatch error follows on stderr. Exit code is still the error's.
    fs.writeFileSync(outside, '{broken');
    const io3 = fakeIO();
    assert.equal(await run(
      ['memory', 'add', '--project', dir, '--log', 'lessons',
        '--input', outside], io3), 1);
    assert.equal(io3.out.stderr.length, 2);
    assert.equal(JSON.parse(io3.out.stderr[0]).warning.code,
      'INPUT_OUTSIDE_PROJECT');
    assert.equal(JSON.parse(io3.out.stderr[1]).error.code, 'MALFORMED_JSON');
  } finally { cleanup(dir); cleanup(outside); }
});

// ---------- --answers family (init) ----------

test('init --answers outside the target dir warns; inside is silent', async () => {
  const dir = makeTempDir('input-outside-init-out');
  const dirIn = makeTempDir('input-outside-init-in');
  const outsideAnswers = `${dir}-answers.json`;
  try {
    fs.writeFileSync(outsideAnswers, JSON.stringify(VALID_ANSWERS));
    const io = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', outsideAnswers], io), 0);
    assert.equal(warnings(io).length, 1);
    assert.match(warnings(io)[0].warning.message,
      /^--answers resolves outside the project root: /);
    assert.equal(lastJson(io).mode, 'dry-run');

    const inside = writeJson(dirIn, 'answers.json', VALID_ANSWERS);
    const io2 = fakeIO();
    assert.equal(await run(
      ['init', '--project', dirIn, '--answers', inside], io2), 0);
    assert.deepEqual(io2.out.stderr, []);
  } finally {
    cleanup(dir); cleanup(dirIn); cleanup(outsideAnswers);
  }
});

// ---------- --evidence family (task transition) ----------

test('task transition --evidence outside warns and still applies; inside is silent', async () => {
  const dir = makeTempDir('input-outside-evidence');
  const answersFile = writeJson(dir, 'answers.json', VALID_ANSWERS);
  const evidence = {
    verification: {
      checks: [{ command: 'npm test', cwd: '.', status: 'pass', evidence: 'x' }],
    },
    review: {
      mode: 'fresh', reviewer: 'r', authorContext: 'ctx-a',
      reviewerContext: 'ctx-b', verdict: 'approve',
    },
  };
  const outsideEvidence = `${dir}-evidence.json`;
  try {
    fs.writeFileSync(outsideEvidence, JSON.stringify(evidence));
    const ioInit = fakeIO();
    assert.equal(await run(
      ['init', '--project', dir, '--answers', answersFile, '--apply'], ioInit), 0);
    assert.deepEqual(ioInit.out.stderr, []);
    const ioC = fakeIO();
    assert.equal(await run(
      ['task', 'create', '--project', dir, '--title', 'T', '--contract', 'C',
        '--author', 'ctx-a', '--scope', 'src/x', '--apply'], ioC), 0);
    const task = lastJson(ioC).task ?? lastJson(ioC);
    const ioA = fakeIO();
    assert.equal(await run(
      ['task', 'transition', '--project', dir, task.id, 'ACT',
        '--revision', '0', '--apply'], ioA), 0);

    const ioOut = fakeIO();
    assert.equal(await run(
      ['task', 'transition', '--project', dir, task.id, 'VERIFY',
        '--revision', '1', '--evidence', outsideEvidence, '--apply'], ioOut), 0);
    assert.equal(warnings(ioOut).length, 1);
    assert.match(warnings(ioOut)[0].warning.message,
      /^--evidence resolves outside the project root: /);
    assert.equal((lastJson(ioOut).task ?? lastJson(ioOut)).state, 'VERIFY');

    const insideEvidence = writeJson(dir, 'evidence-in.json', evidence);
    const ioIn = fakeIO();
    assert.equal(await run(
      ['task', 'transition', '--project', dir, task.id, 'EVALUATE',
        '--revision', '2', '--evidence', insideEvidence, '--apply'], ioIn), 0);
    assert.deepEqual(ioIn.out.stderr, []);
  } finally { cleanup(dir); cleanup(outsideEvidence); }
});

// ---------- --baseline family (eval replay) ----------

test('eval replay --baseline outside warns; inside is silent', async () => {
  const { dir, ctx } = bootstrappedCtx();
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const fixture = {
    schemaVersion: 1, id: 'f',
    cases: [{
      id: 'ctx-default', compile: { kind: 'context' },
      expect: [{ path: 'tasks', op: 'exists' }],
    }],
  };
  const baseline = {
    schemaVersion: 1, kind: 'eval-replay',
    cases: [{ id: 'ctx-default', satisfied: 0, total: 1 }],
    summary: { satisfied: 0, total: 1, errors: 0 },
  };
  const outsideBaseline = `${dir}-baseline.json`;
  try {
    const inputInside = writeJson(dir, 'fixture.json', fixture);
    fs.writeFileSync(outsideBaseline, JSON.stringify(baseline));
    const io = fakeIO();
    assert.equal(await run(
      ['eval', 'replay', '--project', dir, '--input', inputInside,
        '--baseline', outsideBaseline], io), 0);
    assert.equal(warnings(io).length, 1);
    assert.match(warnings(io)[0].warning.message,
      /^--baseline resolves outside the project root: /);

    const baselineInside = writeJson(dir, 'baseline.json', baseline);
    const io2 = fakeIO();
    assert.equal(await run(
      ['eval', 'replay', '--project', dir, '--input', inputInside,
        '--baseline', baselineInside], io2), 0);
    assert.deepEqual(io2.out.stderr, []);
  } finally { cleanup(dir); cleanup(outsideBaseline); }
});

// ---------- positional FILE family (journal verify-anchor) ----------

test('journal verify-anchor FILE outside warns when --project is bound or only --config binds; inside and unbound are silent', async () => {
  const { dir } = enrolled();
  const outside = `${dir}-anchor.json`;
  try {
    fs.writeFileSync(outside, JSON.stringify({}));
    const io = fakeIO();
    assert.equal(await run(
      ['journal', 'verify-anchor', outside, '--project', dir], io), 0);
    assert.equal(warnings(io).length, 1);
    assert.match(warnings(io)[0].warning.message,
      /^FILE resolves outside the project root: /);

    const inside = writeJson(dir, 'anchor.json', {});
    const io2 = fakeIO();
    assert.equal(await run(
      ['journal', 'verify-anchor', inside, '--project', dir], io2), 0);
    assert.deepEqual(io2.out.stderr, []);

    // Only --config (no --project): the handler still binds a project
    // (projectFlag() detects the fixture root from cwd), so the same
    // warning must fire. chdir into the fixture so detection resolves
    // the same root the handler binds.
    const prevCwd = process.cwd();
    process.chdir(dir);
    try {
      const ioConfig = fakeIO();
      assert.equal(await run(
        ['journal', 'verify-anchor', outside,
          '--config', '.scopegrain/config.json'], ioConfig), 0);
      assert.equal(warnings(ioConfig).length, 1);
      assert.match(warnings(ioConfig)[0].warning.message,
        /^FILE resolves outside the project root: /);

      const ioConfigInside = fakeIO();
      assert.equal(await run(
        ['journal', 'verify-anchor', inside,
          '--config', '.scopegrain/config.json'], ioConfigInside), 0);
      assert.deepEqual(ioConfigInside.out.stderr, []);
    } finally { process.chdir(prevCwd); }

    // --config alone with no resolvable project: the handler cannot
    // bind (projectFlag() requires --project), so no warning fires.
    // (os.tmpdir(), not makeTempDir: the latter lives under tests/.tmp,
    // inside this repo's own project tree, so detection would find it.)
    const noProj = fs.mkdtempSync(
      path.join(os.tmpdir(), 'sg-input-outside-noproj-'));
    try {
      process.chdir(noProj);
      const ioUnresolved = fakeIO();
      assert.equal(await run(
        ['journal', 'verify-anchor', outside,
          '--config', '.scopegrain/config.json'], ioUnresolved), 2);
      assert.equal(warnings(ioUnresolved).length, 0);
      assert.equal(JSON.parse(ioUnresolved.out.stderr.at(-1)).error.code,
        'INVALID_ARGS');
    } finally { process.chdir(prevCwd); cleanup(noProj); }

    // No --project: the verb binds no project, so there is no referent
    // for the warning (documented exception).
    const io3 = fakeIO();
    assert.equal(await run(
      ['journal', 'verify-anchor', outside], io3), 0);
    assert.deepEqual(io3.out.stderr, []);
  } finally { cleanup(dir); cleanup(outside); }
});

// ---------- documented exceptions: no warning ----------

test('operator toolchain paths do not warn (vantadb setup --binary preview)', async () => {
  const { dir } = enrolled();
  const outsideBinary = `${dir}-vantadb-bin`;
  try {
    const io = fakeIO();
    assert.equal(await run(
      ['vantadb', 'setup', '--project', dir, '--binary', outsideBinary], io), 0);
    assert.equal(lastJson(io).preview, true);
    assert.deepEqual(io.out.stderr, []);
  } finally { cleanup(dir); cleanup(outsideBinary); }
});

test('assess binds no project: --input/--assessment outside stay silent', async () => {
  const dir = makeTempDir('input-outside-assess-proj');
  const outsideDiff = `${dir}-change.patch`;
  const outsideAssessment = `${dir}-assessment.json`;
  try {
    fs.writeFileSync(outsideDiff,
      '--- a/src/x.mjs\n+++ b/src/x.mjs\n@@ -1 +1 @@\n-a\n+b\n');
    fs.writeFileSync(outsideAssessment,
      JSON.stringify({ methodology: { risk: 'contained' } }));
    const io = fakeIO();
    assert.equal(await run(
      ['assess', '--input', outsideDiff,
        '--assessment', outsideAssessment], io), 0);
    assert.deepEqual(io.out.stderr, []);
  } finally { cleanup(dir); cleanup(outsideDiff); cleanup(outsideAssessment); }
});

test('rule propose --input is core-contained: outside is rejected, never silently read or warned', async () => {
  const { dir } = enrolled();
  const outside = `${dir}-rule.md`;
  try {
    fs.writeFileSync(outside,
      '---\nstatus: active\n---\n# Outside rule\n');
    const io = fakeIO();
    const code = await run(
      ['rule', 'propose', '--project', dir, '--input', outside,
        '--id', 'zz-outside-rule'], io);
    assert.equal(code, 1);
    assert.equal(warnings(io).length, 0);
    assert.equal(JSON.parse(io.out.stderr.at(-1)).error.code, 'INVALID_PATH');
  } finally { cleanup(dir); cleanup(outside); }
});
