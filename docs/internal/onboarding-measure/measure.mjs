// SPDX-License-Identifier: Apache-2.0
// Scripted first-session onboarding measurement (tasks f37ebb5b / 0ff34a7f).
//
// Measures the REAL product flow in a disposable fixture under TEMP with an
// isolated SCOPEGRAIN_HOME and SCOPEGRAIN_USER_CONFIG=none (hermetic: never
// reads or writes the operator's global Scopegrain state):
//   init -> doctor -> context -> workspace init -> first light task -> CLOSE
//
// It does NOT simulate a human. It produces the reproducible "before/after"
// numbers (wall time, CLI invocations, command steps, output sizes, novice
// error surfaces, progressive-disclosure inventory) that a human session is
// later contrasted against. Human comprehension/hesitation is NOT measured.
//
// Usage (from the worktree root, after `npm install`):
//   node docs/internal/onboarding-measure/measure.mjs --label before
//   node docs/internal/onboarding-measure/measure.mjs --label after
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const WORKTREE = process.cwd();
const CLI = path.join(WORKTREE, 'bin', 'scopegrain.mjs');
const OUT_DIR = path.join(WORKTREE, 'docs', 'internal', 'onboarding-measure');
const argLabel = (() => {
  const i = process.argv.indexOf('--label');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : 'run';
})();
if (!/^[a-z0-9-]+$/.test(argLabel)) {
  throw new Error('--label must match ^[a-z0-9-]+$');
}
const OUT_FILE = path.join(OUT_DIR, `result-${argLabel}.json`);
const TEMP_ROOT = path.join(process.env.TEMP || os.tmpdir(), 'opencode');
const REPETITIONS = 3;

const rel = (p) => path.relative(WORKTREE, p).split(path.sep).join('/') || '.';

function dirStats(dir) {
  let files = 0;
  let bytes = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { files += 1; bytes += fs.statSync(p).size; }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return { files, bytes };
}

const ctxSummary = (j) => (j?.error
  ? { error: j.error.code, message: j.error.message }
  : {
    wire: j?.tokenEstimate?.wire ?? null,
    totalExcludingSelf: j?.tokenEstimate?.total ?? null,
    intake: j?.intake ?? null,
    tasks: j?.tasks ? {
      total: j.tasks.total, open: j.tasks.open,
      readyTotal: j.tasks.readyTotal, readyShown: (j.tasks.ready ?? []).length,
    } : null,
    workspace: j?.workspace
      ? { enrolled: j.workspace.enrolled, reason: j.workspace.reason ?? null }
      : null,
    warnings: j?.warnings ?? null,
  });

const transitionSummary = (j) => (j?.error
  ? { error: j.error.code, message: j.error.message }
  : { state: j?.state, revision: j?.revision });

function runOnce(runIndex) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runRoot = path.join(TEMP_ROOT, `sg-onboarding-measure-${argLabel}-${stamp}-${runIndex}`);
  const fixture = path.join(runRoot, 'project');
  const sgHome = path.join(runRoot, 'home');
  if (!sgHome || path.resolve(sgHome) === path.resolve(os.homedir())) {
    throw new Error('refusing to run: SCOPEGRAIN_HOME resolves to the real home');
  }
  const env = {
    ...process.env,
    SCOPEGRAIN_HOME: sgHome,
    SCOPEGRAIN_USER_CONFIG: 'none',
  };
  const steps = [];
  const started = performance.now();

  function step(name, args, summarize, opts = {}) {
    const cwd = opts.cwd ?? WORKTREE;
    const t0 = performance.now();
    const r = spawnSync(process.execPath, [CLI, ...args], {
      cwd, env, encoding: 'utf8', timeout: 120000,
    });
    const elapsedMs = performance.now() - t0;
    let json = null;
    let stderrJson = null;
    try { json = JSON.parse(r.stdout); } catch { /* non-JSON stays raw */ }
    try { stderrJson = JSON.parse(r.stderr); } catch { /* raw */ }
    const rec = {
      name,
      command: `node ${rel(CLI)} ${args.map((a) => (a === fixture ? '<project>' : a === sgHome ? '<home>' : a)).join(' ')}`,
      cwd: rel(cwd),
      elapsedMs: Math.round(elapsedMs),
      exitCode: r.status,
      stdoutBytes: Buffer.byteLength(r.stdout ?? '', 'utf8'),
      stdoutLines: (r.stdout ?? '').split(/\r?\n/).length,
      stderr: (r.stderr ?? '').trim().slice(0, 400) || null,
      summary: summarize ? summarize(json ?? stderrJson, r) : undefined,
    };
    steps.push(rec);
    return { json, rec, status: r.status };
  }

  try {
    fs.mkdirSync(fixture, { recursive: true });
    fs.mkdirSync(sgHome, { recursive: true });
    fs.mkdirSync(path.join(fixture, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(fixture, 'docs', 'quickstart.md'),
      '# Quickstart del fixture\n\nBienvenido a Scopegrain.\n');

    // 1. init (the literal quickstart command)
    step('01-init', ['init', '--project', fixture, '--defaults',
      '--install-hooks', '--apply'], (j) => ({
      mode: j?.mode, applied: j?.applied,
      answerGroups: Object.keys(j?.answers ?? {}),
      hosts: j?.answers?.hosts,
      methodology: j?.answers?.methodology,
      nextSteps: Array.isArray(j?.nextSteps)
        ? { count: j.nextSteps.length, steps: j.nextSteps.map((s) => s.step ?? s.command ?? null) }
        : null,
    }));
    const afterInit = dirStats(fixture);

    // 2. doctor right after init (what the novice sees next)
    step('02-doctor-after-init', ['doctor', '--project', fixture], (j) => ({
      status: j?.status, summary: j?.summary,
      nonOk: (j?.checks ?? []).filter((c) => !c.ok).map((c) => ({
        name: c.name, severity: c.severity ?? 'failure',
        hasFix: typeof c.fix === 'string' && c.fix.length > 0,
        fix: c.fix ?? null,
      })),
      topLevelNextSteps: Array.isArray(j?.nextSteps)
        ? { count: j.nextSteps.length, steps: j.nextSteps.map((s) => s.check ?? s.step ?? null) }
        : null,
    }));

    // 3. session-start packet before any workspace enrollment
    step('03-context-before-workspace', ['context', '--project', fixture], ctxSummary);

    // 4. workspace enrollment (optional for the light task flow)
    step('04-workspace-init', ['workspace', 'init', '--project', fixture, '--apply'],
      (j) => ({ mode: j?.mode, areas: (j?.workspace?.areas ?? []).map((a) => a.key) }));

    // 5. session-start packet, empty project
    step('05-context-empty-workspace', ['context', '--project', fixture], ctxSummary);

    // 6. first LIGHT task (quickstart task.json: risk contained, auto route)
    const taskInput = {
      title: 'Primera tarea del quickstart',
      contract: 'La tarea se cierra con verificacion y review aprobados',
      authorContext: 'quickstart',
      scope: ['docs/quickstart.md'],
      methodology: {
        schemaVersion: 1,
        request: 'Primera tarea del quickstart',
        intent: 'change',
        authorization: { status: 'authorized', actor: 'owner', reference: 'quickstart' },
        understanding: 'sufficient',
        uncertainty: 'resolved',
        risk: 'contained',
        riskCategories: [],
        continuity: 'diff-sufficient',
        evidence: ['docs/quickstart.md'],
        preferredRoute: 'auto',
      },
    };
    const taskJson = path.join(fixture, 'task.json');
    fs.writeFileSync(taskJson, JSON.stringify(taskInput, null, 2));
    const create = step('06-task-create', ['task', 'create', '--project', fixture,
      '--input', taskJson, '--apply'], (j) => ({
      mode: j?.mode, state: j?.task?.state, revision: j?.task?.revision,
      id: j?.task?.id, slug: j?.task?.slug,
    }));
    const taskId = create.json?.task?.id;

    // 7. session-start packet when the first task exists
    step('07-context-first-task', ['context', '--project', fixture], ctxSummary);

    // 8. PLAN -> ACT
    step('08-transition-ACT', ['task', 'transition', '--project', fixture,
      taskId, 'ACT', '--revision', '0', '--apply'], transitionSummary);

    // 9. the user edit the task scope allows
    const editStart = performance.now();
    fs.appendFileSync(path.join(fixture, 'docs', 'quickstart.md'), 'Primera tarea completada.\n');
    const editMs = Math.round(performance.now() - editStart);

    // 10. real verification check, run before being declared
    const checkSrc = "const t=require('fs').readFileSync('docs/quickstart.md','utf8');"
      + " if(!t.includes('Primera tarea completada')) process.exit(1);";
    const checkStart = performance.now();
    const check = spawnSync(process.execPath, ['-e', checkSrc],
      { cwd: fixture, env, encoding: 'utf8' });
    const checkMs = Math.round(performance.now() - checkStart);
    if (check.status !== 0) {
      throw new Error('verification check failed; refusing to declare pass');
    }
    const evidence = {
      verification: {
        schemaVersion: 1,
        checks: [{
          command: `node -e "${checkSrc}"`,
          cwd: '.',
          status: 'pass',
          evidence: 'exit 0: docs/quickstart.md contiene la linea editada',
        }],
      },
      review: {
        mode: 'fresh',
        reviewer: 'independent-reviewer',
        authorContext: 'quickstart',
        reviewerContext: 'fresh-review-session',
        verdict: 'approve',
      },
    };
    const evidencePath = path.join(fixture, 'evidence.json');
    fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));

    // 11. simulated novice errors (fail-closed surfaces, no state change)
    const novice1 = step('09-novice-ACCEPT-from-ACT', ['task', 'transition',
      '--project', fixture, taskId, 'ACCEPT', '--revision', '1', '--apply'],
    transitionSummary);
    const novice2 = step('10-novice-VERIFY-stale-revision', ['task', 'transition',
      '--project', fixture, taskId, 'VERIFY', '--revision', '0',
      '--evidence', evidencePath, '--apply'], transitionSummary);
    if (novice1.status === 0 || novice2.status === 0) {
      throw new Error('novice error simulation unexpectedly succeeded');
    }

    // 12. the happy path to CLOSE
    step('11-transition-VERIFY', ['task', 'transition', '--project', fixture,
      taskId, 'VERIFY', '--revision', '1', '--evidence', evidencePath, '--apply'],
    transitionSummary);
    step('12-transition-EVALUATE', ['task', 'transition', '--project', fixture,
      taskId, 'EVALUATE', '--revision', '2', '--apply'], transitionSummary);
    step('13-transition-REVIEW', ['task', 'transition', '--project', fixture,
      taskId, 'REVIEW', '--revision', '3', '--apply'], transitionSummary);
    step('14-transition-ACCEPT', ['task', 'transition', '--project', fixture,
      taskId, 'ACCEPT', '--revision', '4', '--apply'], transitionSummary);
    step('15-transition-CLOSE', ['task', 'transition', '--project', fixture,
      taskId, 'CLOSE', '--revision', '5', '--apply'], transitionSummary);

    // 13. final surfaces
    step('16-doctor-final', ['doctor', '--project', fixture], (j) => ({
      status: j?.status, summary: j?.summary,
      nonOk: (j?.checks ?? []).filter((c) => !c.ok).map((c) => ({
        name: c.name, severity: c.severity ?? 'failure',
      })),
      topLevelNextSteps: Array.isArray(j?.nextSteps) ? j.nextSteps.length : null,
    }));
    const finalTask = step('17-task-show-final', ['task', 'show', '--project',
      fixture, taskId], (j) => ({
      state: j?.state, revision: j?.revision,
      verification: j?.verification !== null, review: j?.review !== null,
    }));
    // Guard the happy path: every non-novice invocation must exit 0.
    const happyFailures = steps.filter((s) => !s.name.includes('novice')
      && s.exitCode !== 0).map((s) => s.name);
    if (happyFailures.length > 0) {
      throw new Error(`happy-path step(s) exited non-zero: ${happyFailures.join(', ')}`);
    }

    return {
      wallMs: Math.round(performance.now() - started),
      cliMs: steps.reduce((a, s) => a + s.elapsedMs, 0),
      invocations: steps.length,
      nonNoviceInvocations: steps.filter((s) => !s.name.includes('novice')).length,
      happyPathMinimumCommands: 8,
      happyPathWithMeasuredProbes: steps.filter((s) => !s.name.includes('novice')).length,
      steps,
      manualSteps: [
        { name: 'user-edit-scoped-file', elapsedMs: editMs },
        { name: 'run-verification-check', elapsedMs: checkMs, exitCode: check.status },
      ],
      finalState: finalTask.json?.state ?? null,
      finalRevision: finalTask.json?.revision ?? null,
      projectWeight: { afterInit, atEnd: dirStats(fixture) },
    };
  } finally {
    fs.rmSync(runRoot, { recursive: true, force: true });
  }
}

// Static progressive-disclosure inventory (source of truth at this HEAD).
function staticInventory() {
  const serverSrc = fs.readFileSync(path.join(WORKTREE, 'src', 'mcp', 'server.mjs'), 'utf8');
  const fullTools = serverSrc.split(/\r?\n/)
    .filter((l) => /^ {6}name: 'scopegrain_/.test(l)).length;
  const coreBlock = /export const CORE_TOOL_NAMES = \[([\s\S]*?)\];/.exec(serverSrc);
  const coreTools = coreBlock
    ? coreBlock[1].split(/\r?\n/).filter((l) => /'scopegrain_\w+'/.test(l)).length
    : null;
  const viewFiles = fs.readdirSync(path.join(WORKTREE, 'viewer', 'src', 'views'))
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'));
  const quickstart = fs.readFileSync(path.join(WORKTREE, 'docs', 'quickstart.md'), 'utf8');
  const quickstartEn = fs.readFileSync(path.join(WORKTREE, 'docs', 'en', 'quickstart.md'), 'utf8');
  const uuidPlaceholders = (quickstart.match(/<UUID>/g) ?? []).length;
  return {
    mcp: {
      fullToolsAtHead: fullTools,
      coreToolsAtHead: coreTools,
      coreAdvertisedAtHead: coreTools === null ? null : coreTools + 1,
      discoveryTool: 'scopegrain_find_tool',
      note: 'source inventory at HEAD (not a live tools/list call); core = CORE_TOOL_NAMES + find_tool',
    },
    viewer: {
      viewComponentFiles: viewFiles.length,
      defaultVisibleViews: 18,
      experimentalViews: 1,
      experimentalView: 'Repo (github) gated by experimental.viewer.repo',
      note: 'docs/viewer.md: 18 default views, experimental Repo hidden unless opt-in',
    },
    quickstartDisclosure: {
      mentionsCoreProfile: quickstart.includes('--tools core'),
      mentionsCoreProfileEn: quickstartEn.includes('--tools core'),
      uuidPlaceholders,
      quickstartManualUuidInsertions: uuidPlaceholders,
      quickstartTaskTransitionLines: (quickstart.match(/task transition/g) ?? []).length,
      nextStepsMentioned: quickstart.includes('nextSteps'),
    },
  };
}

const runs = [];
for (let i = 1; i <= REPETITIONS; i += 1) runs.push(runOnce(i));
const walls = runs.map((r) => r.wallMs).sort((a, b) => a - b);
const clis = runs.map((r) => r.cliMs).sort((a, b) => a - b);
const median = (sorted) => sorted[Math.floor(sorted.length / 2)];
const representative = runs[0];

const result = {
  schemaVersion: 2,
  label: argLabel,
  task: 'f37ebb5b + 0ff34a7f onboarding scripted measurement',
  kind: 'scripted-measurement (human session NOT simulated)',
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
    cwd: rel(WORKTREE),
    cli: rel(CLI),
    gitHead: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
    gitDirty: (spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout.trim() !== ''),
    isolation: 'fixture under TEMP/opencode; SCOPEGRAIN_HOME isolated; SCOPEGRAIN_USER_CONFIG=none; deleted in finally',
    repetitions: REPETITIONS,
  },
  flow: 'init -> doctor -> context -> workspace init -> first light task -> CLOSE',
  totals: {
    wallMs: { runs: runs.map((r) => r.wallMs), median: median(walls) },
    cliMs: { runs: runs.map((r) => r.cliMs), median: median(clis) },
    invocationsPerRun: representative.invocations,
    nonNoviceInvocationsPerRun: representative.nonNoviceInvocations,
    happyPathMinimumCommands: representative.happyPathMinimumCommands,
    interactivePrompts: 0,
    simulatedNoviceErrors: 2,
    transitionsToClose: 6,
  },
  contours: {
    initAppliedFields: Object.keys(
      representative.steps.find((s) => s.name === '01-init')?.summary ?? {}),
    initNextSteps: representative.steps.find((s) => s.name === '01-init')
      ?.summary?.nextSteps ?? null,
    doctorAfterInitNextSteps: representative.steps
      .find((s) => s.name === '02-doctor-after-init')?.summary?.topLevelNextSteps ?? null,
    doctorAfterInitNonOk: representative.steps
      .find((s) => s.name === '02-doctor-after-init')?.summary?.nonOk ?? [],
    doctorFinalNextSteps: representative.steps
      .find((s) => s.name === '16-doctor-final')?.summary?.topLevelNextSteps ?? null,
  },
  runs: runs.map((r) => ({
    wallMs: r.wallMs, cliMs: r.cliMs, invocations: r.invocations,
    finalState: r.finalState, finalRevision: r.finalRevision,
    projectWeight: r.projectWeight,
  })),
  steps: representative.steps,
  manualSteps: representative.manualSteps,
  staticInventory: staticInventory(),
  verdict: {
    measurementKind: 'scripted: a script driving the real CLI is not a human; it does not measure comprehension, hesitation or recovery',
    quickstartUnder10Min: {
      humanThresholdMs: 600000,
      scriptedMedianWallMs: median(walls),
      scriptedWithinBudget: median(walls) < 600000,
      human: 'not-measured: requires a human session per docs/internal/onboarding-human-protocol.md',
    },
    humanProtocol: 'docs/internal/onboarding-human-protocol.md',
  },
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  out: rel(OUT_FILE),
  label: argLabel,
  wallMedianMs: median(walls),
  wallRunsMs: runs.map((r) => r.wallMs),
  cliMedianMs: median(clis),
  invocations: representative.invocations,
  finalState: representative.finalState,
  finalRevision: representative.finalRevision,
}, null, 2));
