// SPDX-License-Identifier: Apache-2.0
// Experiment B of the offline ODD pilot (task 3f88fc6d, G16): route overhead
// between the light and formal ODD routes. Each frozen scenario runs twice in
// separate temporary workspaces with the same fixture payload: once through
// the light route and once through the formal route (task- or plan-shaped),
// driven through the REAL public CLI (`src/cli.mjs run()`) in process. No
// network, no model, no agent. Success is not self-declared: a run is valid
// only when status is completed and the persisted task reaches CLOSE.
//
// Metrics are literal measurements with their method declared per run:
//   steps            count of public CLI invocations in the frozen sequence
//                    (7 light / 25 formal by contract, asserted per run)
//   evidenceRecords  persisted evidence records (approvals + typed artifacts
//                    + plan documents + verify-runs + verification checks +
//                    review records), with the breakdown kept per run
//   durationMs       wall clock of the route sequence in process (excludes
//                    setup/cleanup and Node process startup)
//   stateBytesAdded  bytes of .scopegrain files created or hash-changed
//   stateFilesChanged number of those files
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { run } from '../../../src/cli.mjs';
import { createConfig } from '../../../src/core/config.mjs';
import { resolveContext } from '../../../src/core/context.mjs';
import { prepareWorkspace } from '../../../src/core/workspaces.mjs';
import { applyPlan } from '../../../src/core/bootstrap.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const DEFAULT_CORPUS = path.join(HERE, 'corpus.overhead.json');

export const SEED = 20270101;
export const PINNED_SCENARIOS = 12;
export const STEP_CONTRACT = Object.freeze({ light: 7, formal: 25 });
export const ARMS = Object.freeze(['light', 'formal']);
const TASK_SCOPE = Object.freeze(['src']);

export const ANSWERS = Object.freeze({
  name: 'odd-pilot',
  locale: 'en',
  hosts: ['claude'],
  methodology: 'organic-sdd',
  paths: {
    plans: '.scopegrain/plans',
    tasks: '.scopegrain/tasks',
    reports: '.scopegrain/reports',
    research: '.scopegrain/research',
    decisions: '.scopegrain/decisions',
    memory: '.scopegrain/memory',
    state: '.scopegrain/state',
  },
});

export const LIMITS = Object.freeze([
  'Offline fixtures, no model and no human: evidence payloads are synthetic '
    + 'fixture attestations, not proof that an agent executed anything.',
  'steps and evidenceRecords are contract-determined (7 vs 25 CLI calls), so '
    + 'their deltas have zero sampling variance by construction; durationMs '
    + 'is one in-process run per arm/scenario on one Windows machine and '
    + 'excludes Node process startup and model/agent time.',
  'Twelve scenarios (6 mini + d01-d06 of v2) reuse only fixture.files; plan '
    + 'shape is single-member with no dependencies, no STALL/RESEARCH/rework '
    + 'cycles, no manual/sdd mode and a single node --version verify check.',
  'The formal route executes node --version locally through verify run; '
    + 'nothing here measures code-task success, model quality or productivity.',
]);

const LIGHT_ASSESSMENT = Object.freeze({
  schemaVersion: 1,
  request: 'Contained fixture change for the offline ODD overhead pilot',
  intent: 'change',
  authorization: {
    status: 'authorized', actor: 'fixture-owner',
    reference: 'explicit fixture authorization',
  },
  understanding: 'sufficient',
  uncertainty: 'resolved',
  risk: 'contained',
  riskCategories: [],
  continuity: 'diff-sufficient',
  evidence: ['fixture attestation only'],
  preferredRoute: 'auto',
});

function fail(message) {
  throw new Error(message);
}

export function loadOverheadCorpus(file = DEFAULT_CORPUS) {
  const corpus = JSON.parse(fs.readFileSync(file, 'utf8'));
  validateOverheadCorpus(corpus);
  return corpus;
}

function loadSourceCorpus(rel, root = REPO) {
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(path.resolve(root) + path.sep)) {
    fail(`source corpus escapes repository: ${rel}`);
  }
  return JSON.parse(fs.readFileSync(abs, 'utf8'));
}

export function sourceScenarioOf(entry, root = REPO) {
  const corpus = loadSourceCorpus(entry.corpus, root);
  const scenario = corpus.scenarios.find((s) => s.id === entry.sourceId);
  if (!scenario) fail(`${entry.id}: source scenario ${entry.sourceId} not found`);
  if (!scenario.fixture?.files || Object.keys(scenario.fixture.files).length === 0) {
    fail(`${entry.id}: source scenario has no fixture.files`);
  }
  return scenario;
}

export function validateOverheadCorpus(corpus, opts = {}) {
  if (corpus?.schemaVersion !== 1) fail('overhead corpus schemaVersion must be 1');
  if (corpus.benchmark !== 'scopegrain-odd-overhead-pilot-2027-01-01') {
    fail('overhead corpus benchmark id is unexpected');
  }
  if (!Array.isArray(corpus.scenarios)
      || corpus.scenarios.length !== PINNED_SCENARIOS) {
    fail(`overhead corpus must contain exactly ${PINNED_SCENARIOS} scenarios`);
  }
  if (corpus.seed !== SEED) fail(`overhead corpus seed must be ${SEED}`);
  const ids = new Set();
  for (const s of corpus.scenarios) {
    if (typeof s.id !== 'string' || s.id.trim() === '') fail('scenario needs an id');
    if (ids.has(s.id)) fail(`duplicate overhead scenario ${s.id}`);
    ids.add(s.id);
    if (s.formalShape !== 'formal-task' && s.formalShape !== 'formal-plan') {
      fail(`${s.id} formalShape must be formal-task|formal-plan`);
    }
    const shape = s.specShape;
    if (!shape || !Number.isInteger(shape.requirements)
        || shape.requirements < 1 || shape.requirements > 2
        || !Number.isInteger(shape.scenariosPerRequirement)
        || shape.scenariosPerRequirement < 1
        || shape.scenariosPerRequirement > 2) {
      fail(`${s.id} specShape must be requirements/scenariosPerRequirement in 1..2`);
    }
    if (s.assignedScenario?.requirementId !== 'R1'
        || s.assignedScenario?.scenarioId !== 'S1') {
      fail(`${s.id} assignedScenario must be R1/S1`);
    }
    if (opts.resolveSources !== false) sourceScenarioOf(s, opts.root ?? REPO);
  }
  const taskShaped = corpus.scenarios.filter((s) => s.formalShape === 'formal-task').length;
  const planShaped = corpus.scenarios.filter((s) => s.formalShape === 'formal-plan').length;
  return {
    scenarios: corpus.scenarios.length,
    arms: ARMS.length,
    runs: corpus.scenarios.length * ARMS.length,
    formalShapes: { 'formal-task': taskShaped, 'formal-plan': planShaped },
    stepContract: { ...STEP_CONTRACT },
  };
}

function makeIO() {
  const out = { stdout: [], stderr: [] };
  return {
    isTTY: false,
    stdout: (s) => out.stdout.push(s),
    stderr: (s) => out.stderr.push(s),
    ask: async () => fail('unexpected interactive prompt in offline pilot'),
    out,
  };
}

function writeJson(root, rel, value) {
  const abs = path.join(root, ...rel.split('/'));
  const resolved = path.resolve(abs);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) {
    fail(`fixture path escapes workspace: ${rel}`);
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, JSON.stringify(value, null, 2) + '\n');
  return resolved;
}

function writeFixtureFiles(files, root) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(path.resolve(root) + path.sep)) {
      fail(`fixture path escapes workspace: ${rel}`);
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function snapshotState(dir) {
  const out = {};
  const root = path.join(dir, '.scopegrain');
  if (!fs.existsSync(root)) return out;
  const walk = (current, prefix = '') => {
    const entries = fs.readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) {
        out[rel] = { size: fs.statSync(abs).size, hash: hashFile(abs) };
      }
    }
  };
  walk(root);
  return out;
}

function diffState(before, after) {
  let files = 0;
  let bytes = 0;
  for (const [rel, meta] of Object.entries(after)) {
    const prior = before[rel];
    if (!prior || prior.hash !== meta.hash) {
      files += 1;
      bytes += meta.size;
    }
  }
  return { stateFilesChanged: files, stateBytesAdded: bytes };
}

function countJsonFiles(dir, { recursive = false } = {}) {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) count += countJsonFiles(abs, { recursive: true });
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      count += 1;
    }
  }
  return count;
}

function topLevelJsonFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.json')).length;
}

function goalStateOf(dir, ctx, taskId) {
  const file = path.join(dir, ctx.config.paths.tasks, `${taskId}.json`);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadTaskRecord(dir, ctx, taskId) {
  const task = goalStateOf(dir, ctx, taskId);
  if (!task) fail(`task record missing: ${taskId}`);
  return task;
}

function evidenceBreakdownOf(dir, ctx, task) {
  const approvals = countJsonFiles(path.join(dir, ctx.config.paths.decisions, 'approvals'));
  const specs = countJsonFiles(path.join(dir, ctx.config.paths.plans, 'specs'));
  const designs = countJsonFiles(path.join(dir, ctx.config.paths.plans, 'designs'));
  const reports = countJsonFiles(path.join(dir, ctx.config.paths.reports));
  const typedArtifacts = specs + designs + reports;
  const planDocuments = topLevelJsonFiles(path.join(dir, ctx.config.paths.plans));
  const verifyRuns = countJsonFiles(path.join(dir, ctx.config.paths.state, 'verify-runs'));
  const verificationChecks = Array.isArray(task?.verification?.checks)
    ? task.verification.checks.length : 0;
  const reviewRecords = task?.review ? 1 : 0;
  return {
    approvals,
    typedArtifacts,
    planDocuments,
    verifyRuns,
    verificationChecks,
    reviewRecords,
    evidenceRecords: approvals + typedArtifacts + planDocuments + verifyRuns
      + verificationChecks + reviewRecords,
  };
}

function freshReview(task) {
  return {
    mode: 'fresh',
    reviewer: 'fixture reviewer',
    authorContext: task.authorContext,
    reviewerContext: 'different-fixture-context',
    verdict: 'approve',
  };
}

function buildSpec(scenario, sourceScenario) {
  const requirements = [];
  for (let r = 1; r <= scenario.specShape.requirements; r += 1) {
    const scenarios = [];
    for (let s = 1; s <= scenario.specShape.scenariosPerRequirement; s += 1) {
      scenarios.push({
        id: `S${s}`, given: 'declared fixture state',
        when: 'declared fixture check', then: 'declared fixture result',
      });
    }
    requirements.push({
      id: `R${r}`, statement: `Requirement R${r} for ${scenario.id}`, scenarios,
    });
  }
  return {
    originalRequest: sourceScenario.prompt,
    title: `ODD pilot spec ${scenario.id}`,
    outcome: {
      statement: `Declared outcome for ${scenario.id}`,
      evidencePlan: 'Fixture verify check (node --version)',
    },
    requirements,
    scope: [...TASK_SCOPE],
    openQuestions: [],
    constraints: ['fixture declared risk/dependency: synthetic only'],
  };
}

// Scenario refs assigned to the executed task. A formal task may be assigned
// a subset (R1/S1); a formal plan must cover the union of the spec scenarios
// (real plan validation rejects an uncovered scenario), so its single member
// carries every pair generated by the pinned specShape.
function assignedRefsOf(scenario) {
  if (scenario.formalShape === 'formal-task') {
    return [{ ...scenario.assignedScenario }];
  }
  const refs = [];
  for (let r = 1; r <= scenario.specShape.requirements; r += 1) {
    for (let s = 1; s <= scenario.specShape.scenariosPerRequirement; s += 1) {
      refs.push({ requirementId: `R${r}`, scenarioId: `S${s}` });
    }
  }
  return refs;
}

function parseEnvelope(io, args) {
  const last = io.out.stdout.at(-1);
  if (last === undefined) return null;
  try {
    return JSON.parse(last);
  } catch {
    return fail(`CLI stdout is not JSON for ${args.join(' ')}`);
  }
}

async function runRoute(scenario, sourceScenario, arm, dir) {
  const state = { steps: 0 };
  async function cli(args) {
    const io = makeIO();
    state.steps += 1;
    const code = await run([...args, '--project', dir], io);
    if (code !== 0) {
      const details = io.out.stderr.at(-1) ?? io.out.stderr.join('\n');
      fail(`route ${arm} ${scenario.id}: CLI failed (${code}) `
        + `${args.join(' ')}: ${details}`);
    }
    if (io.out.stderr.length > 0) {
      fail(`route ${arm} ${scenario.id}: unexpected stderr for ${args.join(' ')}`);
    }
    return parseEnvelope(io, args);
  }
  async function approve(kind, id) {
    const targetDto = ['spec', 'design', 'report'].includes(kind)
      ? { kind: 'artifact', artifactKind: kind, id }
      : { kind, id };
    const desc = await cli(['approval', 'target', '--input',
      writeJson(dir, `.odd-pilot/in/target-${kind}.json`, targetDto)]);
    const created = await cli(['approval', 'create', '--input',
      writeJson(dir, `.odd-pilot/in/approval-${kind}.json`, { target: desc.target }),
      '--apply']);
    const approval = created.approval;
    await cli(['approval', 'answer', '--input',
      writeJson(dir, `.odd-pilot/in/answer-${kind}.json`, {
        id: approval.id,
        expectedRevision: approval.revision,
        expectedTargetDigest: approval.target.digest,
        answer: 'approve',
        actor: 'fixture-owner',
        comment: 'declared fixture answer',
      }), '--apply']);
  }

  let task;
  let designed = null;
  const ctx = resolveContext({ project: dir });

  async function advance(taskRef, to, evidenceFile) {
    const args = ['task', 'transition', taskRef.id, to,
      '--revision', String(taskRef.revision), '--apply'];
    if (evidenceFile) args.push('--evidence', evidenceFile);
    const result = await cli(args);
    return result.task;
  }

  if (arm === 'light') {
    const created = await cli(['task', 'create', '--input',
      writeJson(dir, '.odd-pilot/in/light-task.json', {
        title: `ODD light task ${scenario.id}`,
        contract: `Fixture contract for ${scenario.id}`,
        authorContext: 'fixture-author',
        scope: [...TASK_SCOPE],
        methodology: { ...LIGHT_ASSESSMENT, request: sourceScenario.prompt },
      }), '--apply']);
    task = created.task;
    task = await advance(task, 'ACT');
    const verifyFile = writeJson(dir, '.odd-pilot/in/light-verify.json', {
      verification: {
        checks: [{
          command: 'declared-fixture-check', cwd: '.', status: 'pass',
          evidence: 'declared fixture pass (synthetic attestation)',
        }],
      },
    });
    task = await advance(task, 'VERIFY', verifyFile);
    const reviewFile = writeJson(dir, '.odd-pilot/in/light-review.json', {
      review: freshReview(task),
    });
    task = await advance(task, 'EVALUATE', reviewFile);
    task = await advance(task, 'REVIEW');
    task = await advance(task, 'ACCEPT');
    task = await advance(task, 'CLOSE');
  } else {
    const spec = (await cli(['specification', 'create', '--input',
      writeJson(dir, '.odd-pilot/in/spec.json',
        buildSpec(scenario, sourceScenario)), '--apply'])).artifact;
    designed = { specId: spec.id };
    const design = (await cli(['design', 'create', '--input',
      writeJson(dir, '.odd-pilot/in/design.json', {
        specId: spec.id,
        title: `ODD pilot design ${scenario.id}`,
        body: 'Declared fixture design for the offline ODD overhead pilot.',
      }), '--apply'])).artifact;
    designed.designId = design.id;

    const title = `ODD formal task ${scenario.id}`;
    const contract = `Fixture contract for ${scenario.id}`;
    if (scenario.formalShape === 'formal-task') {
      const created = await cli(['task', 'create', '--input',
        writeJson(dir, '.odd-pilot/in/formal-task.json', {
          title,
          contract,
          authorContext: 'fixture-author',
          scope: [...TASK_SCOPE],
          specId: spec.id,
          designId: design.id,
          scenarioRefs: [scenario.assignedScenario],
        }), '--apply']);
      task = created.task;
    } else {
      const planKey = `odd-plan-${scenario.id.replace(/^odd-/, '')}`;
      const planResult = await cli(['plan', 'create', '--input',
        writeJson(dir, '.odd-pilot/in/plan.json', {
          key: planKey,
          title: `ODD pilot plan ${scenario.id}`,
          authorContext: 'fixture-author',
          specId: spec.id,
          designId: design.id,
          tasks: [{
            key: 'a',
            title,
            contract,
            scope: [...TASK_SCOPE],
            scenarioRefs: assignedRefsOf(scenario),
          }],
        }), '--apply']);
      designed.planKey = planKey;
      const childId = planResult.plan?.tasks?.[0]?.id;
      if (typeof childId !== 'string') fail('plan create returned no child task id');
      task = {
        id: childId, revision: 0, authorContext: 'fixture-author',
      };
    }
    // Approvals are created after the full formal chain exists (canonical
    // order, same as tests/methodology-fixtures): plan/artifact bytes are
    // final before their digest-bound approval is requested.
    await approve('spec', spec.id);
    await approve('design', design.id);
    if (scenario.formalShape === 'formal-task') await approve('task', task.id);
    else await approve('plan', designed.planKey);

    const add = await cli(['verify', 'add',
      '--command', 'node --version', '--apply']);
    const commandId = add.record?.id;
    if (typeof commandId !== 'string') fail('verify add returned no command id');
    await cli(['verify', 'approve', commandId, '--apply']);
    const evidenceFile = path.join(dir, '.odd-pilot/in/evidence.json');
    fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
    await cli(['verify', 'run', commandId, '--evidence', evidenceFile]);
    const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
    if (evidence?.verification?.schemaVersion !== 2) {
      fail('verify run --evidence did not produce schemaVersion 2 evidence');
    }
    const taskRefs = Array.isArray(task.scenarioRefs)
      ? task.scenarioRefs : assignedRefsOf(scenario);
    evidence.verification.coverage = taskRefs.map((ref) => ({
      requirementId: ref.requirementId,
      scenarioId: ref.scenarioId,
      checkIndexes: [0],
    }));
    fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2) + '\n');

    task = await advance(task, 'ACT');
    task = await advance(task, 'VERIFY', evidenceFile);
    const reviewFile = writeJson(dir, '.odd-pilot/in/review.json', {
      review: freshReview(task),
    });
    task = await advance(task, 'EVALUATE', reviewFile);
    task = await advance(task, 'REVIEW');

    const outcome = (await cli(['outcome', 'create', '--input',
      writeJson(dir, '.odd-pilot/in/outcome.json', {
        taskId: task.id,
        title: `ODD pilot outcome ${scenario.id}`,
        body: 'Declared fixture outcome attestation for the offline pilot.',
      }), '--apply'])).artifact;
    designed.reportId = outcome.id;
    await approve('report', outcome.id);

    const acceptEvidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
    acceptEvidence.verification.outcomeEvidenceId = outcome.id;
    acceptEvidence.review = freshReview(task);
    const acceptFile = path.join(dir, '.odd-pilot/in/accept.json');
    fs.writeFileSync(acceptFile, JSON.stringify(acceptEvidence, null, 2) + '\n');
    task = await advance(task, 'ACCEPT', acceptFile);
    task = await advance(task, 'CLOSE');
    task = loadTaskRecord(dir, ctx, task.id);
  }

  return {
    steps: state.steps,
    finalState: task.state,
    task,
    designed,
  };
}

function scrubEnvironment() {
  const saved = {};
  for (const key of Object.keys(process.env)) {
    if (/^(SCOPEGRAIN_|VANTADB_)/.test(key)) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  }
  return saved;
}

function restoreEnvironment(saved) {
  for (const [key, value] of Object.entries(saved)) process.env[key] = value;
}

export async function execute(corpus, opts = {}) {
  validateOverheadCorpus(corpus, {
    root: opts.root ?? REPO,
    resolveSources: opts.resolveSources !== false,
  });
  const scenarios = opts.scenario
    ? corpus.scenarios.filter((s) => s.id === opts.scenario)
    : corpus.scenarios;
  if (scenarios.length === 0) fail(`unknown scenario ${opts.scenario}`);
  const arms = opts.arm ? ARMS.filter((a) => a === opts.arm) : [...ARMS];
  if (arms.length === 0) fail(`unknown arm ${opts.arm}`);
  const startedAt = new Date().toISOString();
  const runs = [];
  const savedEnv = scrubEnvironment();
  try {
    for (const scenario of scenarios) {
      const sourceScenario = sourceScenarioOf(scenario, opts.root ?? REPO);
      for (const arm of arms) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-odd-pilot-'));
        try {
          writeFixtureFiles(sourceScenario.fixture.files, dir);
          const config = createConfig(dir, { ...ANSWERS, name: `odd-${scenario.id}` }, {});
          writeJson(dir, '.scopegrain/config.json', config);
          const ctx = resolveContext({ project: dir });
          const workspace = prepareWorkspace(ctx, {
            areas: [{ key: 'project', name: 'Project' }],
          });
          applyPlan(dir, [workspace.file]);
          const beforeState = snapshotState(dir);
          const t0 = performance.now();
          let outcome;
          try {
            outcome = await runRoute(scenario, sourceScenario, arm, dir);
          } catch (e) {
            runs.push({
              runId: `${scenario.id}--${arm}`,
              scenarioId: scenario.id,
              arm,
              formalShape: arm === 'formal' ? scenario.formalShape : null,
              status: 'failed',
              reason: e.message,
            });
            continue;
          }
          const durationMs = Math.round((performance.now() - t0) * 1000) / 1000;
          if (outcome.steps !== STEP_CONTRACT[arm]) {
            fail(`${scenario.id}--${arm}: expected ${STEP_CONTRACT[arm]} steps, `
              + `executed ${outcome.steps}`);
          }
          const afterState = snapshotState(dir);
          const stateDelta = diffState(beforeState, afterState);
          const task = loadTaskRecord(dir, ctx, outcome.task.id);
          const breakdown = evidenceBreakdownOf(dir, ctx, task);
          const valid = outcome.finalState === 'CLOSE';
          runs.push({
            runId: `${scenario.id}--${arm}`,
            scenarioId: scenario.id,
            arm,
            formalShape: arm === 'formal' ? scenario.formalShape : null,
            status: valid ? 'completed' : 'failed',
            reason: valid ? null : `final state ${outcome.finalState}, expected CLOSE`,
            finalState: outcome.finalState,
            steps: outcome.steps,
            durationMs,
            evidenceRecords: breakdown.evidenceRecords,
            breakdown,
            ...stateDelta,
          });
        } finally {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        }
      }
    }
  } finally {
    restoreEnvironment(savedEnv);
  }
  const completed = runs.filter((r) => r.status === 'completed').length;
  return {
    schemaVersion: 1,
    benchmark: corpus.benchmark,
    status: completed === runs.length && runs.length > 0 ? 'completed' : 'failed',
    startedAt,
    finishedAt: new Date().toISOString(),
    seed: corpus.seed,
    routeContract: {
      stepContract: { ...STEP_CONTRACT },
      stepUnit: 'one public CLI invocation through src/cli.mjs run()',
      setupExcluded: 'workspace config, workspace init and fixture files',
      executor: 'in-process public CLI run() (no model, no agent)',
    },
    declaration: 'Deterministic fixture-driven ODD route overhead; no model '
      + 'and no human were involved; evidence payloads are synthetic fixture '
      + 'attestations, not real execution.',
    limits: [...LIMITS],
    runs,
    summary: {
      total: runs.length,
      completed,
      failed: runs.length - completed,
      byArm: Object.fromEntries(ARMS.map((arm) => [arm, {
        runs: runs.filter((r) => r.arm === arm).length,
        completed: runs.filter((r) => r.arm === arm && r.status === 'completed').length,
      }])),
    },
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

export async function main(argv = []) {
  const cmd = argv[0] ?? 'validate';
  const corpus = loadOverheadCorpus(path.resolve(arg(argv, '--corpus') ?? DEFAULT_CORPUS));
  if (cmd === 'validate') {
    const info = validateOverheadCorpus(corpus);
    process.stdout.write(JSON.stringify({ status: 'ok', ...info }, null, 2) + '\n');
    return 0;
  }
  if (cmd === 'run') {
    const result = await execute(corpus, {
      scenario: arg(argv, '--scenario'),
      arm: arg(argv, '--arm'),
    });
    const text = JSON.stringify(result, null, 2) + '\n';
    const out = arg(argv, '--out');
    if (out) {
      const target = path.resolve(out);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
    }
    process.stdout.write(text);
    return result.status === 'completed' ? 0 : 3;
  }
  fail(`unknown command ${cmd}`);
  return 2;
}

if (process.argv[1]
    && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((e) => {
      console.error(JSON.stringify({ status: 'error', message: e.message }));
      process.exitCode = 2;
    });
}
