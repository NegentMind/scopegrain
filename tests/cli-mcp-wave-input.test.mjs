// SPDX-License-Identifier: Apache-2.0
// CLI friction wave: stdin/--data/--print-template, positioned JSON parse
// errors, structured CAS refusal, nextSteps consistency, verify evidence
// exception documentation and alignment of docs with the real surface.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.mjs';
import { createTask, getTask } from '../src/core/tasks.mjs';
import { prepareWorkspace } from '../src/core/workspaces.mjs';
import { applyPlan } from '../src/core/bootstrap.mjs';
import {
  applyAddCommand, applyApproveCommand,
} from '../src/core/verify-commands.mjs';
import {
  DEFAULT_ANSWERS, bootstrappedMiniCtx, cleanup, fakeIO, writeFile,
} from './helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = path.join(ROOT, 'bin', 'scopegrain.mjs');

const lastJson = (io) => JSON.parse(io.out.stdout[io.out.stdout.length - 1]);
const lastErr = (io) =>
  JSON.parse(io.out.stderr[io.out.stderr.length - 1]).error;

function assessment() {
  return {
    schemaVersion: 1, request: 'do the thing', intent: 'change',
    authorization: { status: 'authorized', actor: 'owner',
      reference: 'decision-1' },
    understanding: 'sufficient', uncertainty: 'resolved', risk: 'contained',
    riskCategories: [], continuity: 'diff-sufficient',
    evidence: ['fixture evidence'], preferredRoute: 'auto',
  };
}

test('task create --print-template under organic-sdd emits a ready assessment template', async () => {
  const { dir } = bootstrappedMiniCtx({
    ...DEFAULT_ANSWERS, hosts: ['claude'], methodology: 'organic-sdd',
  });
  try {
    const io = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--print-template'], io), 0);
    const out = lastJson(io);
    assert.equal(out.command, 'task create');
    assert.equal(out.methodology, 'organic-sdd');
    assert.equal(out.template.methodology.schemaVersion, 1);
    assert.equal(out.template.methodology.authorization.status, 'authorized');
    assert.ok(Array.isArray(out.template.scope));
    assert.ok(out.notes.some((n) => n.includes('--input -')));
    // A flag-only create still fails closed with a pointer to the template.
    const bad = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--title', 'T', '--contract', 'C', '--author', 'a'], bad), 1);
    const error = lastErr(bad);
    assert.equal(error.code, 'METHODOLOGY_REQUIRED');
    assert.match(error.message, /--print-template/);
    assert.match(error.message, /--input FILE/);
  } finally { cleanup(dir); }
});

test('--data creates a task inline and --print-template is exclusive with input flags', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const doc = { title: 'Inline', contract: 'C', authorContext: 'a',
      scope: ['src/x'] };
    const io = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--data', JSON.stringify(doc), '--apply'], io), 0);
    const created = lastJson(io);
    assert.equal(created.mode, 'applied');
    assert.equal(created.task.title, 'Inline');
    const conflict = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--data', JSON.stringify(doc), '--input', 'x.json'], conflict), 2);
    assert.equal(lastErr(conflict).code, 'INVALID_ARGS');
    const mixed = fakeIO();
    assert.equal(await run(['task', 'create', '--project', dir,
      '--print-template', '--data', JSON.stringify(doc)], mixed), 2);
    assert.equal(lastErr(mixed).code, 'INVALID_ARGS');
  } finally { cleanup(dir); }
});

test('--input - reads the JSON document from stdin', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const doc = { title: 'From stdin', contract: 'C', authorContext: 'a',
      scope: ['src/x'] };
    const out = spawnSync(process.execPath, [BIN, 'task', 'create',
      '--project', dir, '--input', '-', '--apply'], {
      input: JSON.stringify(doc), encoding: 'utf8',
    });
    assert.equal(out.status, 0, out.stderr);
    const payload = JSON.parse(out.stdout.trim());
    assert.equal(payload.mode, 'applied');
    assert.equal(payload.task.title, 'From stdin');
  } finally { cleanup(dir); }
});

test('MALFORMED_JSON reports line, column and position', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const io = fakeIO();
    const code = await run(['task', 'create', '--project', dir,
      '--data', '{\n  "title": "x",\n  broken\n}'], io);
    assert.equal(code, 1);
    const error = lastErr(io);
    assert.equal(error.code, 'MALFORMED_JSON');
    assert.equal(error.line, 3);
    assert.ok(Number.isInteger(error.column) && error.column > 0);
    assert.ok(Number.isInteger(error.position));
    assert.match(error.message, /line 3 column \d+/);
  } finally { cleanup(dir); }
});

test('nextSteps in task show and context matches check-action', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const task = createTask(ctx, { title: 'T', contract: 'C',
      authorContext: 'a', scope: ['src/x'] });
    const showIo = fakeIO();
    assert.equal(await run(['task', 'show', '--project', dir, task.id],
      showIo), 0);
    const shown = lastJson(showIo);
    assert.equal(shown.id, task.id);
    assert.equal(shown.nextSteps.taskId, task.id);
    assert.equal(shown.nextSteps.state, 'PLAN');
    assert.equal(shown.nextSteps.revision, 0);
    assert.ok(shown.nextSteps.nextStates.includes('ACT'));
    assert.equal(shown.nextSteps.suggestedNextState, 'ACT');
    const checkIo = fakeIO();
    assert.equal(await run(['task', 'check-action', '--project', dir,
      task.id, 'read'], checkIo), 0);
    const check = lastJson(checkIo);
    assert.deepEqual(shown.nextSteps.permittedActions, check.permitted);
    // Bind the active task and confirm the context block agrees.
    const actIo = fakeIO();
    assert.equal(await run(['task', 'activate', '--project', dir,
      task.id, '--apply'], actIo), 0);
    const ctxIo = fakeIO();
    assert.equal(await run(['context', '--project', dir, '--no-vantadb',
      '--no-structure'], ctxIo), 0);
    const packet = lastJson(ctxIo);
    assert.equal(packet.nextSteps.taskId, task.id);
    assert.equal(packet.nextSteps.state, shown.nextSteps.state);
    assert.equal(packet.nextSteps.revision, shown.nextSteps.revision);
    assert.deepEqual(packet.nextSteps.nextStates, shown.nextSteps.nextStates);
    assert.equal(packet.mcpParity.profile, 'full');
    assert.ok(Array.isArray(packet.mcpParity.cliOnly));
  } finally { cleanup(dir); }
});

test('verify run --evidence is a documented preview/apply exception', async () => {
  const { dir, ctx } = bootstrappedMiniCtx();
  try {
    const prepared = prepareWorkspace(ctx,
      { areas: [{ key: 'p', name: 'P' }] });
    applyPlan(dir, [prepared.file]);
    writeFile(dir, 'scripts/ok.mjs', "console.log('ok');\n");
    const { record } = applyAddCommand(ctx, { command: 'node scripts/ok.mjs' });
    applyApproveCommand(ctx, record.id);
    const evidence = path.join(dir, 'evidence.json');
    assert.equal(fs.existsSync(evidence), false);
    // Plain run writes nothing.
    const plain = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, record.id],
      plain), 0);
    assert.equal(fs.existsSync(evidence), false);
    // --evidence writes without --apply (documented exception).
    const withEvidence = fakeIO();
    assert.equal(await run(['verify', 'run', '--project', dir, record.id,
      '--evidence', evidence], withEvidence), 0);
    assert.ok(fs.existsSync(evidence));
    const doc = JSON.parse(fs.readFileSync(evidence, 'utf8'));
    assert.equal(doc.verification.schemaVersion, 2);
    // The exception is visibly documented in the CLI notes.
    const helpIo = fakeIO();
    assert.equal(await run(['--help', '--full'], helpIo), 0);
    const help = lastJson(helpIo);
    assert.ok(help.notes.some((n) => n.includes('--evidence')
      && n.includes('excepcion') || (n.includes('documented preview/apply')
        && n.includes('--evidence'))));
  } finally { cleanup(dir); }
});

test('docs align with CLI surface: no escaped backticks, flags documented', () => {
  for (const rel of ['docs/cli-reference.md', 'docs/en/cli-reference.md']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!text.includes('\\`'), `${rel} still has escaped backticks`);
    for (const token of ['--input -', '--data', '--print-template',
      '--summary', 'mcpParity', 'workflow-status']) {
      assert.ok(text.includes(token), `${rel} omits ${token}`);
    }
    assert.ok(!text.includes('scopegrain_task_show'),
      `${rel} cites nonexistent scopegrain_task_show`);
  }
  const es = fs.readFileSync(path.join(ROOT, 'docs/cli-reference.md'), 'utf8');
  const prose = es.replace(/`[^`\n]*`/g, '');
  assert.ok(!/\breadiness\b(?!\{)|\bdisponibilidad\b/i.test(prose),
    'ES cli-reference keeps readiness/disponibilidad in prose');
  const quick = fs.readFileSync(
    path.join(ROOT, 'docs/opencode-quickstart.md'), 'utf8');
  const quickEn = fs.readFileSync(
    path.join(ROOT, 'docs/en/opencode-quickstart.md'), 'utf8');
  for (const [name, text] of [['ES', quick], ['EN', quickEn]]) {
    assert.ok(text.includes('.opencode/opencode.json'),
      `${name} quickstart omits the generated .opencode/opencode.json`);
    assert.ok(!text.includes('scopegrain_task_show'),
      `${name} quickstart cites scopegrain_task_show`);
    assert.ok(text.includes('26 tools') || text.includes('26 tools'),
      `${name} quickstart must name the 26 advertised core tools`);
  }
});

test('show routing is uniform: --owned selects owned store for all three families', async () => {
  const { dir } = bootstrappedMiniCtx();
  try {
    const unknown = '01234567-89ab-4cde-8fab-0123456789ab';
    for (const family of ['specification', 'design', 'outcome']) {
      const typed = fakeIO();
      const typedCode = await run([family, 'show', unknown, '--project', dir],
        typed);
      assert.equal(typedCode, 1, `${family} typed show`);
      assert.equal(lastErr(typed).code, 'ARTIFACT_NOT_FOUND',
        `${family} typed show must read the typed artifact store`);
      const owned = fakeIO();
      const ownedCode = await run([family, 'show', unknown, '--project', dir,
        '--owned'], owned);
      assert.equal(ownedCode, 1, `${family} owned show`);
      assert.equal(lastErr(owned).code, 'WORKSPACE_NOT_FOUND',
        `${family} --owned show must select the owned store`);
    }
  } finally { cleanup(dir); }
});
