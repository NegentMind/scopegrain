// SPDX-License-Identifier: Apache-2.0
// Task 639 dogfood: end-to-end multi-host exercise in a disposable
// fixture project (created under os.tmpdir(), SCOPEGRAIN_HOME pointed at
// a sibling temp dir, both removed in finally — never the real state).
//
// Contract surface exercised literally: synthetic file:// pack
// install/mount/uninstall, host activation for claude+codex+opencode,
// formal plan DAG readiness, TDD RED->GREEN through the supervised
// verify executor, task lifecycle PLAN->ACT->VERIFY->EVALUATE->REVIEW->
// ACCEPT->CLOSE, memory add/list, savepoint save/read-back (resume),
// risk assess on the fixture diff, doctor, and harness uninstall with
// user/diverged files preserved.
//
// Honest gaps pinned here (record 639 leaves them undecided; this test
// does NOT decide them): no AgentShield/security-scan verb exists (task
// 615 PLAN — assess+doctor are available evidence, not a substitute
// claim); the mounted pack is synthetic and authored in-test (the real
// ECC pin is task 600 chain, PLAN, and this slice has no network); the
// fixture host set is test surface, not a pilot order; the in-fixture
// fresh review is a synthesized attestation for the lifecycle gate, not
// an independent review of this change.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/cli.mjs';
import { applyPlan, buildInitPlan, preflightPlan } from '../src/core/bootstrap.mjs';
import { createConfig, KNOWN_HOSTS } from '../src/core/config.mjs';
import { resolveContext } from '../src/core/context.mjs';
import { runDoctor } from '../src/core/doctor.mjs';
import {
  installBundle, loadMounted, mountBundle, uninstallBundle,
} from '../src/core/distribution.mjs';
import { loadWorkspaceCatalog } from '../src/core/catalog.mjs';
import { inspectProject } from '../src/discovery/inspect.mjs';
import { classifyRisk, parseUnifiedDiff } from '../src/discovery/risk-assess.mjs';
import { applyActivation } from '../src/hosts/activation.mjs';
import { hostManifest } from '../src/hosts/host-manifest.mjs';
import { applyUninstall, prepareUninstall } from '../src/core/lifecycle.mjs';
import { getPlan, nextPlanTasks, preparePlan } from '../src/core/plans.mjs';
import { readVerifiedSavepoint, saveSavepoint } from '../src/core/savepoints.mjs';
import { getTask } from '../src/core/tasks.mjs';
import { transitionTask } from '../src/core/transition.mjs';
import {
  applyAddCommand, applyApproveCommand,
} from '../src/core/verify-commands.mjs';
import { bindWorkspace, prepareWorkspace } from '../src/core/workspaces.mjs';
import {
  cleanup, exists, fakeIO, readJson, withEnv, writeFile, writeJson,
  DEFAULT_ANSWERS,
} from './helpers.mjs';
import {
  destroyLifecycleInstall, lifecycleInstallRoot, snapshot,
} from './helpers/lifecycle-fixture.mjs';

after(() => destroyLifecycleInstall());

const FIXTURE_HOSTS = ['claude', 'codex', 'opencode'];
const GAPS = [
  'AGENTSHIELD_ABSENT: no security-scan/AgentShield verb in CLI (pinned '
    + 'in test 2 below); task 615 PLAN. assess+doctor exercised as '
    + 'available evidence, not claimed as AgentShield.',
  'ECC_PACK_SYNTHETIC: mounted pack is synthetic, authored in-test '
    + '(id sg639-synthetic-pack); real ECC pin undecided (600/585/586/'
    + '588 PLAN), no network in this slice, no ECC code executed.',
  'HOSTS_UNDECIDED: fixture hosts claude/codex/opencode are test '
    + 'surface only; record 639 fixes no host class or pilot order.',
  'REVIEW_SYNTHETIC: in-fixture fresh review is a synthesized '
    + 'attestation for the lifecycle gate; independent review of 639 '
    + 'itself is external (lead/reviewer), not this test.',
];

function fixtureDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sg639-fixture-'));
}

// Tier-B init (mini install root) cloned from helpers/lifecycle-fixture,
// but the project itself lives under os.tmpdir() per the 639 isolation
// protocol instead of tests/.tmp.
function dogfoodFixture() {
  const dir = fixtureDir();
  const configRel = '.scopegrain/config.json';
  const answers = { ...DEFAULT_ANSWERS, hosts: FIXTURE_HOSTS };
  const discovery = inspectProject(dir);
  const config = createConfig(dir, answers, discovery);
  const installRoot = lifecycleInstallRoot();
  const plan = buildInitPlan({
    projectRoot: dir,
    configRel,
    config,
    configContent: JSON.stringify(config, null, 2) + '\n',
    discovery,
    discoveryContent: JSON.stringify(discovery, null, 2) + '\n',
    installRoot,
    templatesDir: path.join(installRoot, 'templates'),
  });
  applyPlan(dir, plan.files);
  const ctx = resolveContext({ project: dir });
  const ws = prepareWorkspace(ctx, { areas: [{ key: 'p', name: 'P' }] });
  applyPlan(dir, [ws.file]);
  const bound = bindWorkspace(ctx, {
    areaIds: ws.workspace.areas.map((a) => a.id),
  });
  return { dir, ctx, bound, installRoot };
}

async function cli(args) {
  const io = fakeIO();
  const code = await run(args, io);
  const out = code === 0
    ? JSON.parse(io.out.stdout.at(-1))
    : JSON.parse(io.out.stderr.at(-1)).error;
  return { code, out, io };
}

test('639 gap pins: CLI has no AgentShield/security-scan verb', async () => {
  const io = fakeIO();
  assert.equal(await run(['--help'], io), 0);
  const usages = JSON.parse(io.out.stdout.at(-1)).commands
    .map((c) => c.command).join('\n');
  assert.ok(!/agentshield/i.test(usages),
    'AgentShield verb must stay absent until task 615 decides it');
  assert.ok(!/security-scan/i.test(usages));
  for (const host of FIXTURE_HOSTS) {
    assert.ok(KNOWN_HOSTS.includes(host), `${host} must be a known host`);
  }
});

test('639 dogfood: disposable multi-host end-to-end flow', async () => {
  const sgHome = fixtureDir();
  const steps = [];
  const evidence = {};
  let dir = null;
  try {
    await withEnv({ SCOPEGRAIN_HOME: sgHome }, async () => {
      const step = async (name, fn) => {
        const t0 = Date.now();
        const detail = await fn();
        steps.push({ name, ms: Date.now() - t0, ok: true });
        return detail;
      };

      // 1. init fixture (multi-host config) + workspace enrollment.
      const fx = await step('init-fixture', () => {
        const made = dogfoodFixture();
        dir = made.dir;
        assert.deepEqual(made.ctx.config.hosts, FIXTURE_HOSTS);
        assert.ok(exists(dir, '.scopegrain/config.json'));
        assert.ok(exists(dir, '.scopegrain/catalog.json'));
        return made;
      });
      const { ctx, bound, installRoot } = fx;
      const act = (opts) => ({ installRoot, ...opts });

      // 2. Synthetic pack: file:// bounded install (sha-pinned), mount.
      await step('pack-install-mount', () => {
        const body = '---\ndescription: sg639 synthetic pack command\n---\nbody';
        const sha = crypto.createHash('sha256').update(body).digest('hex');
        writeFile(dir, 'pack/cmd.md', body);
        writeJson(dir, 'cats/pack-cat.json', {
          entries: [{
            id: 'sg639-entry', kind: 'command', modes: ['default'],
            description: 'sg639 synthetic pack command',
            source: { uri: 'file://pack/cmd.md' },
          }],
        });
        const input = {
          bundle: {
            id: 'sg639-synthetic-pack', version: '1.0.0',
            requires: [{ id: 'sg639-entry', sha256: sha }],
          },
          sources: [{ uri: 'file://cats/pack-cat.json' }],
        };
        const dry = installBundle(ctx, input.bundle, input.sources);
        assert.equal(dry.mode, 'dry-run');
        const done = installBundle(ctx, input.bundle, input.sources,
          { apply: true });
        assert.equal(done.applied, true);
        const prov = readJson(dir,
          '.scopegrain/bundles/sg639-synthetic-pack/provenance.json');
        assert.equal(prov.files[0].sha256, sha);
        const mounted = mountBundle(ctx, 'sg639-synthetic-pack');
        assert.deepEqual(mounted.mounted, ['command/sg639-entry']);
        const cat = loadWorkspaceCatalog(ctx);
        assert.ok(cat.byKey.has('command/sg639-entry'));
        evidence.pack = { sha256: sha, mounted: mounted.mounted };
      });

      // 3. Host activation x3 (project-local only) + CLI preview/parity.
      await step('host-activate-claude-codex-opencode', async () => {
        const preview = await cli(['host', 'activate', '--project', dir,
          '--host', 'claude']);
        assert.equal(preview.code, 0);
        assert.equal(preview.out.mode, 'dry-run');

        for (const host of FIXTURE_HOSTS) {
          const res = applyActivation(ctx, act({ host }));
          assert.equal(res.mode, 'applied', host);
          assert.ok(res.applied > 0, `${host} must create destinations`);
          const again = applyActivation(ctx, act({ host }));
          assert.equal(again.applied, 0, `${host} re-apply must be noop`);
        }
        assert.ok(exists(dir, '.claude/skills'));
        assert.ok(exists(dir, '.codex/agents/scopegrain-reviewer.toml'));
        const codexToml = fs.readFileSync(
          path.join(dir, '.codex', 'config.toml'), 'utf8');
        assert.ok(codexToml.includes('[mcp_servers.scopegrain]'));
        assert.ok(exists(dir, '.opencode/agents/scopegrain-reviewer.md'));
        // OpenCode MCP fragment: manual merge only, never written.
        assert.ok(!exists(dir, 'opencode.jsonc'));
        const manifest = hostManifest(ctx, act({ host: 'opencode' }));
        assert.equal(manifest.shared.length, 1);
        assert.equal(manifest.shared[0].destination, 'opencode.jsonc');

        const parity = await cli(['host', 'parity', '--project', dir,
          '--hosts', FIXTURE_HOSTS.join(',')]);
        assert.equal(parity.code, 0);
        const gate = await cli(['host', 'gate', '--project', dir,
          '--host', 'claude']);
        assert.equal(gate.code, 0);
        evidence.hosts = [...FIXTURE_HOSTS];
      });

      // 4. Formal plan DAG: base -> api -> docs, readiness by real state.
      const planFx = await step('plan-dag', () => {
        const prepared = preparePlan(ctx, {
          key: 'sg639-plan',
          title: 'SG639 dogfood plan',
          authorContext: 'sg639-author',
          tasks: [
            { key: 'base', title: 'Base', contract: 'sg639 base', scope: [], dependsOn: [] },
            { key: 'api', title: 'API', contract: 'sg639 api', scope: [], dependsOn: ['base'] },
            { key: 'docs', title: 'Docs', contract: 'sg639 docs', scope: [], dependsOn: ['api'] },
          ],
        });
        applyPlan(dir, preflightPlan(dir, prepared.files));
        const next = nextPlanTasks(ctx, 'sg639-plan');
        const st = Object.fromEntries(next.map((t) => [t.key, t.status]));
        assert.deepEqual(st, { base: 'ready', api: 'blocked', docs: 'blocked' });
        evidence.dag = st;
        const plan = getPlan(ctx, 'sg639-plan');
        const entry = plan.tasks.find((t) => t.key === 'base');
        return { plan, base: getTask(ctx, entry.id) };
      });

      // 5. TDD in ACT through the supervised verify executor.
      let task = planFx.base;
      const verifyId = await step('tdd-red-then-green', async () => {
        task = transitionTask(ctx, {
          id: task.id, to: 'ACT', expectedRevision: task.revision,
        });
        writeFile(dir, 'scripts/check.mjs', [
          "import assert from 'node:assert/strict';",
          "const { greet } = await import(new URL('../src/greet.mjs', import.meta.url));",
          "assert.equal(greet('mundo'), 'Hola, mundo');",
          "console.log('sg639-ok');",
          '',
        ].join('\n'));
        writeFile(dir, 'src/greet.mjs', 'export function greet() { return \'\'; }\n');
        const add = applyAddCommand(ctx, { command: 'node scripts/check.mjs' });
        applyApproveCommand(ctx, add.record.id);

        const red = await cli(['verify', 'run', '--project', dir,
          add.record.id]);
        assert.equal(red.code, 0, 'verify run itself succeeds as a command');
        assert.equal(red.out.code, 1, 'RED: fixture check must fail');
        assert.equal(red.out.status, 'exit');
        evidence.red = { code: red.out.code, durationMs: red.out.durationMs };

        writeFile(dir, 'src/greet.mjs',
          "export function greet(name) { return 'Hola, ' + name; }\n");
        const green = await cli(['verify', 'run', '--project', dir,
          add.record.id]);
        assert.equal(green.out.code, 0, 'GREEN: fixture check must pass');
        assert.ok(green.out.stdout.includes('sg639-ok'));
        evidence.green = { code: green.out.code, durationMs: green.out.durationMs };
        return add.record.id;
      });
      evidence.verifyCommandId = verifyId;

      // 6. Lifecycle VERIFY -> EVALUATE -> REVIEW (evidence at ACCEPT).
      task = await step('lifecycle-to-review', () => {
        let t = transitionTask(ctx, {
          id: task.id, to: 'VERIFY', expectedRevision: task.revision,
        });
        t = transitionTask(ctx, {
          id: t.id, to: 'EVALUATE', expectedRevision: t.revision,
        });
        t = transitionTask(ctx, {
          id: t.id, to: 'REVIEW', expectedRevision: t.revision,
        });
        assert.equal(t.state, 'REVIEW');
        return t;
      });

      // 7. Memory + savepoint (save/resume read-back).
      await step('memory-and-savepoint', async () => {
        writeJson(dir, 'sg639-memory-input.json',
          { text: 'sg639 lesson: verify-run RED before GREEN' });
        const added = await cli(['memory', 'add', '--project', dir,
          '--log', 'lessons', '--input',
          path.join(dir, 'sg639-memory-input.json'), '--apply']);
        assert.equal(added.code, 0);
        const listed = await cli(['memory', 'list', '--project', dir,
          '--log', 'lessons']);
        assert.equal(listed.code, 0);
        assert.ok(JSON.stringify(listed.out).includes('sg639 lesson'));

        const saved = saveSavepoint(ctx, {
          activeTask: task.id,
          hypotheses: ['sg639 fixture verify executor gates GREEN'],
          pendingDecisions: GAPS,
          nextStep: 'run doctor, then uninstall pack + harness',
        });
        assert.equal(saved.mode, 'applied');
        const resumed = readVerifiedSavepoint(ctx, bound);
        assert.equal(resumed.savepoint.id, saved.savepoint.id);
        assert.equal(resumed.savepoint.activeTask, task.id);
        evidence.savepointRevision = resumed.savepoint.revision;
      });

      // 8. Risk assess on the fixture diff (available evidence; the
      //    AgentShield gap stays pinned in GAPS / test 2).
      await step('risk-assess', () => {
        const diff = [
          'diff --git a/src/greet.mjs b/src/greet.mjs',
          '--- /dev/null',
          '+++ b/src/greet.mjs',
          '@@ -0,0 +1 @@',
          "+export function greet(name) { return 'Hola, ' + name; }",
          '',
        ].join('\n');
        const result = classifyRisk(parseUnifiedDiff(diff));
        assert.ok(['passive', 'medium', 'high'].includes(result.risk));
        assert.ok(result.changed_paths.some((p) => p.includes('greet.mjs')));
        evidence.assess = {
          risk: result.risk,
          changed_paths: result.changed_paths,
          changed_lines: result.changed_lines,
        };
      });

      // 9. ACCEPT with verify evidence + synthesized fresh review, CLOSE.
      task = await step('accept-close', () => {
        let t = transitionTask(ctx, {
          id: task.id,
          to: 'ACCEPT',
          expectedRevision: task.revision,
          verification: {
            checks: [{
              command: 'node scripts/check.mjs',
              cwd: '.',
              status: 'pass',
              evidence: 'sg639 verify-run GREEN exit 0 stdout sg639-ok',
            }],
          },
          review: {
            mode: 'fresh',
            reviewer: 'sg639-fixture-reviewer',
            authorContext: task.authorContext,
            reviewerContext: 'sg639-fixture-reviewer-context',
            verdict: 'approve',
          },
        });
        assert.equal(t.state, 'ACCEPT');
        t = transitionTask(ctx, {
          id: t.id, to: 'CLOSE', expectedRevision: t.revision,
        });
        assert.equal(t.state, 'CLOSE');
        return t;
      });
      evidence.task = { id: task.id, state: task.state, revision: task.revision };

      // 10. Doctor on the exercised fixture (mini install generation).
      await step('doctor', () => {
        const report = runDoctor(ctx, { installRoot });
        evidence.doctor = {
          status: report.status,
          summary: report.summary,
        };
        assert.equal(report.summary.failures, 0,
          `doctor failures: ${JSON.stringify(report.summary)}`);
      });

      // 11. Pack uninstall: clean removal of the synthetic bundle.
      await step('pack-uninstall', () => {
        const res = uninstallBundle(ctx, 'sg639-synthetic-pack');
        assert.equal(res.unmounted, 1);
        assert.deepEqual(res.leftBehind, []);
        assert.ok(res.deleted.includes(
          '.scopegrain/bundles/sg639-synthetic-pack/sg639-entry'));
        assert.ok(res.deleted.includes(
          '.scopegrain/bundles/sg639-synthetic-pack/provenance.json'));
        // Pinned current behavior: uninstallBundle removes every bundle
        // file but leaves the now-empty bundle directory behind.
        const bundleAbs = path.join(dir,
          '.scopegrain/bundles/sg639-synthetic-pack');
        const residual = fs.existsSync(bundleAbs)
          ? fs.readdirSync(bundleAbs) : [];
        assert.deepEqual(residual, [],
          'no bundle files may remain after clean uninstall');
        assert.equal(loadMounted(ctx).entries.length, 0);
        evidence.packUninstall = {
          deleted: res.deleted,
          residualEmptyDir: fs.existsSync(bundleAbs),
        };
      });

      // 12. Harness uninstall: preview read-only, apply deletes only
      //     provably harness files; user + diverged files survive.
      await step('harness-uninstall', () => {
        // Scratch inputs are fixture-authored product-adjacent files;
        // remove them so leftBehind below names only real survivors.
        for (const rel of ['sg639-memory-input.json']) {
          fs.rmSync(path.join(dir, rel), { force: true });
        }
        cleanup(path.join(dir, 'pack'));
        cleanup(path.join(dir, 'cats'));
        writeFile(dir, '.scopegrain/plans/user-note.json', '{}\n');
        const contractAbs = path.join(dir, '.scopegrain/task-contract.md');
        fs.appendFileSync(contractAbs, '\nuser edit\n');

        const before = snapshot(dir);
        const preview = prepareUninstall(ctx, { installRoot });
        assert.deepEqual(snapshot(dir), before, 'preview must be read-only');
        const planned = preview.candidates.map((c) => c.rel);
        assert.ok(planned.includes('.scopegrain/config.json'));
        assert.ok(planned.includes('CLAUDE.md'));
        assert.ok(!planned.includes('.scopegrain/plans/user-note.json'));
        assert.ok(preview.leftBehind.some(
          (l) => l.rel === '.scopegrain/task-contract.md'));

        const res = applyUninstall(ctx, { installRoot });
        assert.equal(res.mode, 'applied');
        assert.ok(res.deleted.includes('.scopegrain/config.json'));
        assert.ok(res.deleted.includes('CLAUDE.md'));
        assert.ok(!exists(dir, '.scopegrain/config.json'));
        assert.ok(!exists(dir, 'CLAUDE.md'));
        // User + diverged bytes survive byte-identical.
        assert.equal(fs.readFileSync(
          path.join(dir, '.scopegrain/plans/user-note.json'), 'utf8'), '{}\n');
        assert.ok(fs.readFileSync(contractAbs, 'utf8')
          .endsWith('\nuser edit\n'));
        evidence.uninstall = {
          deletedCount: res.deleted.length,
          leftBehind: res.leftBehind.map((l) => l.rel),
        };
      });
    });

    // Optional literal run report for the 639 acceptance report.
    if (process.env.SG639_REPORT) {
      fs.writeFileSync(process.env.SG639_REPORT, JSON.stringify({
        task: '639-dogfood-end-to-end-multi-host-en-fixture',
        generatedAt: new Date().toISOString(),
        hosts: FIXTURE_HOSTS,
        steps,
        evidence,
        gaps: GAPS,
      }, null, 2) + '\n');
    }
  } finally {
    if (dir) cleanup(dir);
    cleanup(sgHome);
  }
  assert.ok(!dir || !fs.existsSync(dir), 'fixture project must be removed');
  assert.ok(!fs.existsSync(sgHome), 'SCOPEGRAIN_HOME fixture must be removed');
});
