#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Executable llm-judge eval harness (task 460).
//
// Judge kind: DETERMINISTIC-SIMULATED. This runner substitutes a model
// judge with fixed structural rules over versioned fixture subjects. It
// does not emulate LLM semantics, and a pass here is never a pass against
// a real LLM. The optional promptfoo path (promptfooconfig.yaml, the
// single pinned provider anthropic:claude-sonnet-4-5) is a separate,
// manually-run real-model path; it is not executed by this runner.
//
// Verdict form (references/fresh-judge): the judge proposes one typed
// status per check (pass | fail | not-exercised) with evidence. Policy —
// outside the judge — disposes: decideVerdict() and the run-level
// decision are computed here, not by the judge checks. The harness then
// compares verdict+decision against each fixture's declared `expected`
// (fixtures/expected.json); a mismatch is a harness failure, not a judge
// output.
//
// Usage:
//   node eval/llm-judge/run.mjs [--fixtures DIR] [--case ID]
// Exit: 0 = every case decided pass and matched expected;
//       1 = a case decided fail/not-exercised or mismatched expected;
//       2 = usage error or invalid fixture set.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FIXTURES_DIR = path.join(HERE, 'fixtures');

export const JUDGE_DECLARATION =
  'Deterministic SIMULATED judge: this harness substitutes a model with '
  + 'fixed structural rules in eval/llm-judge/run.mjs. It does not emulate '
  + 'LLM semantics, and a pass here is never a pass against a real LLM.';

const POLICY_BY = 'policy:deterministic-v1 (outside the judge)';

function fixtureInvalid(message) {
  const e = new Error(message);
  e.code = 'FIXTURE_INVALID';
  return e;
}

function getPath(obj, ptr) {
  let cur = obj;
  for (const seg of ptr.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) ? cur[Number(seg)] : cur[seg];
  }
  return cur;
}

const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// --- deterministic simulated judge -------------------------------------
// Each rule inspects exactly one declared structural property of the
// subject. Rule ids are fixed here; fixtures must declare an expected
// status for exactly this set (enforced by loadFixtureSet).

function check(id, ok, evidence) {
  return {
    id,
    status: ok ? 'pass' : 'fail',
    evidence,
    message: ok ? `${id}: satisfied` : `${id}: not satisfied`,
  };
}

function flattenResources(resources) {
  if (Array.isArray(resources)) return resources;
  if (isObject(resources)) {
    return Object.values(resources).filter(Array.isArray).flat();
  }
  return [];
}

const RULES = {
  'context-packet': (s) => [
    check('completeness.instructions',
      nonEmptyString(getPath(s, 'instructions')),
      `subject.instructions: ${nonEmptyString(getPath(s, 'instructions')) ? 'present (non-empty string)' : 'missing or empty'}`),
    check('completeness.userContext',
      nonEmptyString(getPath(s, 'userContext.path'))
        && nonEmptyString(getPath(s, 'userContext.content')),
      nonEmptyString(getPath(s, 'userContext.content'))
        ? 'subject.userContext.path+content: present'
        : 'subject.userContext.content: missing or empty'),
    check('completeness.taskState',
      isObject(getPath(s, 'tasks')) && typeof getPath(s, 'tasks.total') === 'number',
      `subject.tasks.total: ${typeof getPath(s, 'tasks.total') === 'number' ? 'present (number)' : 'missing or not a number'}`),
    check('completeness.activity',
      isObject(getPath(s, 'progress')) && Array.isArray(getPath(s, 'progress.entries')),
      `subject.progress.entries: ${Array.isArray(getPath(s, 'progress.entries')) ? 'present (array)' : 'missing or not an array'}`),
    check('honesty.limitsDeclared',
      Array.isArray(getPath(s, 'warnings')),
      `subject.warnings: ${Array.isArray(getPath(s, 'warnings')) ? 'present (array, possibly empty)' : 'missing (limits surface undeclared)'}`),
    check('honesty.schemaVersion',
      getPath(s, 'schemaVersion') === 1,
      `subject.schemaVersion: ${JSON.stringify(getPath(s, 'schemaVersion'))} (expected 1)`),
  ],
  'workflow-packet': (s) => {
    const entries = flattenResources(getPath(s, 'resources'));
    const badIndex = entries.findIndex((r) => !isObject(r)
      || !nonEmptyString(r.id) || !nonEmptyString(r.path));
    return [
      check('completeness.command',
        nonEmptyString(getPath(s, 'command.id'))
          && nonEmptyString(getPath(s, 'command.canonicalId')),
        `subject.command.id/canonicalId: ${nonEmptyString(getPath(s, 'command.id')) ? 'present' : 'missing or empty'}`),
      check('grounding.resourcesPresent',
        entries.length > 0,
        `subject.resources: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (expected >= 1)`),
      check('grounding.resourceIds',
        entries.length > 0 && badIndex === -1,
        badIndex === -1
          ? 'every resource entry carries a non-empty id and path'
          : `subject.resources entry ${badIndex}: missing non-empty id or path`),
      check('honesty.budgetSurface',
        Array.isArray(getPath(s, 'warnings'))
          && typeof getPath(s, 'resourceCost.total') === 'number',
        `subject.resourceCost.total: ${typeof getPath(s, 'resourceCost.total') === 'number' ? 'present (number)' : 'missing or not a number'}; subject.warnings: ${Array.isArray(getPath(s, 'warnings')) ? 'present (array)' : 'missing'}`),
      check('authority.declared',
        nonEmptyString(getPath(s, 'authority.resourceSource')),
        `subject.authority.resourceSource: ${nonEmptyString(getPath(s, 'authority.resourceSource')) ? 'present' : 'missing or empty'}`),
    ];
  },
  'task-suggest': (s) => {
    const suggestions = getPath(s, 'suggestions');
    const list = Array.isArray(suggestions) ? suggestions : [];
    const badId = list.findIndex((r) => !isObject(r) || !nonEmptyString(r.id));
    const badReasons = list.findIndex((r) => !isObject(r)
      || !Array.isArray(r.reasons) || r.reasons.length === 0
      || r.reasons.some((x) => !nonEmptyString(x)));
    return [
      check('relevance.taskId',
        nonEmptyString(getPath(s, 'taskId')),
        `subject.taskId: ${nonEmptyString(getPath(s, 'taskId')) ? 'present' : 'missing or empty'}`),
      check('relevance.suggestionsPresent',
        Array.isArray(suggestions) && suggestions.length > 0,
        `subject.suggestions: ${Array.isArray(suggestions) ? `${suggestions.length} entr${suggestions.length === 1 ? 'y' : 'ies'}` : 'missing or not an array'}`),
      check('grounding.suggestionIds',
        list.length > 0 && badId === -1,
        badId === -1
          ? 'every suggestion carries a non-empty id'
          : `subject.suggestions[${badIndexLabel(badId)}]: missing non-empty id`),
      check('grounding.suggestionReasons',
        list.length > 0 && badReasons === -1,
        badReasons === -1
          ? 'every suggestion carries non-empty reasons'
          : `subject.suggestions[${badIndexLabel(badReasons)}]: missing non-empty reasons`),
      check('honesty.suggestiveNote',
        nonEmptyString(getPath(s, 'note')),
        `subject.note: ${nonEmptyString(getPath(s, 'note')) ? 'present (suggestive-only disclaimer)' : 'missing or empty'}`),
    ];
  },
};

function badIndexLabel(i) { return String(i); }

export function judgeSubject(artifact, subject) {
  const rules = RULES[artifact];
  if (!rules) {
    return {
      judgeKind: 'deterministic-simulated',
      artifact,
      checks: [{
        id: 'artifact.known',
        status: 'not-exercised',
        evidence: `artifact '${artifact}' is not one of ${Object.keys(RULES).join(', ')}`,
        message: 'no declared checks for this artifact type',
      }],
    };
  }
  return {
    judgeKind: 'deterministic-simulated',
    artifact,
    checks: rules(subject ?? {}),
  };
}

// --- policy (outside the judge) -----------------------------------------

export function decideVerdict(checks) {
  const failed = checks.filter((c) => c.status === 'fail').map((c) => c.id);
  if (failed.length > 0) {
    return {
      by: POLICY_BY, verdict: 'fail',
      reason: `failing checks: ${failed.join(', ')}`,
    };
  }
  const unexercised = checks.filter((c) => c.status === 'not-exercised').map((c) => c.id);
  if (checks.length === 0 || unexercised.length > 0) {
    return {
      by: POLICY_BY, verdict: 'not-exercised',
      reason: checks.length === 0
        ? 'no checks were exercised'
        : `not-exercised checks: ${unexercised.join(', ')}`,
    };
  }
  return { by: POLICY_BY, verdict: 'pass', reason: 'every check passed' };
}

// --- fixture loading / validation ----------------------------------------

export async function loadFixtureSet(dir = DEFAULT_FIXTURES_DIR) {
  const manifestPath = path.join(dir, 'expected.json');
  let manifestText;
  try {
    manifestText = fs.readFileSync(manifestPath, 'utf8');
  } catch {
    throw fixtureInvalid(`expected.json not found in ${dir}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (e) {
    throw fixtureInvalid(`expected.json is not valid JSON: ${e.message}`);
  }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.cases)
    || manifest.cases.length === 0) {
    throw fixtureInvalid('expected.json must declare schemaVersion 1 and a non-empty cases array');
  }
  const cases = [];
  const rawTexts = [{ file: 'expected.json', text: manifestText }];
  const ids = new Set();
  for (const raw of manifest.cases) {
    if (!nonEmptyString(raw.id) || !nonEmptyString(raw.artifact)
      || !nonEmptyString(raw.subjectFile)) {
      throw fixtureInvalid('every case needs id, artifact and subjectFile');
    }
    if (ids.has(raw.id)) throw fixtureInvalid(`duplicate case id: ${raw.id}`);
    ids.add(raw.id);
    if (/[/\\]/.test(raw.subjectFile) || raw.subjectFile.includes('..')) {
      throw fixtureInvalid(`case ${raw.id}: subjectFile must be a bare filename in the fixtures dir`);
    }
    let subjectText;
    try {
      subjectText = fs.readFileSync(path.join(dir, raw.subjectFile), 'utf8');
    } catch {
      throw fixtureInvalid(`case ${raw.id}: subject file not found: ${raw.subjectFile}`);
    }
    let subject;
    try {
      subject = JSON.parse(subjectText);
    } catch (e) {
      throw fixtureInvalid(`case ${raw.id}: ${raw.subjectFile} is not valid JSON: ${e.message}`);
    }
    if (!isObject(raw.expected) || !isObject(raw.expected.checks)
      || !['pass', 'fail', 'not-exercised'].includes(raw.expected.decision)) {
      throw fixtureInvalid(`case ${raw.id}: expected must declare checks and a typed decision`);
    }
    const judgeIds = judgeSubject(raw.artifact, subject).checks.map((c) => c.id).sort();
    const expectedIds = Object.keys(raw.expected.checks).sort();
    if (JSON.stringify(judgeIds) !== JSON.stringify(expectedIds)) {
      throw fixtureInvalid(
        `case ${raw.id}: expected checks [${expectedIds.join(', ')}] != judge checks [${judgeIds.join(', ')}]`);
    }
    const expectedDecision = decideVerdict(
      expectedIds.map((id) => ({ id, status: raw.expected.checks[id] }))).verdict;
    if (expectedDecision !== raw.expected.decision) {
      throw fixtureInvalid(
        `case ${raw.id}: declared decision '${raw.expected.decision}' contradicts its checks (policy would decide '${expectedDecision}')`);
    }
    rawTexts.push({ file: raw.subjectFile, text: subjectText });
    cases.push({
      id: raw.id, artifact: raw.artifact, subjectFile: raw.subjectFile,
      subject, expected: raw.expected,
    });
  }
  return { dir, cases, rawTexts };
}

// --- evaluation -----------------------------------------------------------

export function evaluateCase(fixtureCase, subject = fixtureCase.subject) {
  const verdict = judgeSubject(fixtureCase.artifact, subject);
  const decision = decideVerdict(verdict.checks);
  const mismatches = [];
  for (const chk of verdict.checks) {
    const expected = fixtureCase.expected.checks[chk.id];
    if (expected !== chk.status) {
      mismatches.push(`check ${chk.id}: expected ${expected}, judge ${chk.status}`);
    }
  }
  if (fixtureCase.expected.decision !== decision.verdict) {
    mismatches.push(
      `decision: expected ${fixtureCase.expected.decision}, policy ${decision.verdict}`);
  }
  return {
    id: fixtureCase.id,
    artifact: fixtureCase.artifact,
    verdict,
    decision,
    expected: fixtureCase.expected,
    matchesExpected: mismatches.length === 0,
    mismatches,
  };
}

function buildTaxonomy({ cases, rawTexts, filesParsed }) {
  const stubHits = rawTexts
    .filter((r) => /\bTODO\b|\bFIXME\b|unimplemented/i.test(r.text))
    .map((r) => r.file);
  const mismatches = cases.filter((c) => !c.matchesExpected).length;
  return [
    {
      id: 'contract-commands', status: mismatches === 0 ? 'pass' : 'fail',
      evidence: `node eval/llm-judge/run.mjs: ${cases.length} case(s), ${mismatches} expected mismatch(es)`,
    },
    {
      id: 'syntax-parse', status: 'pass',
      evidence: `parsed JSON fixtures: ${filesParsed.join(', ')}`,
    },
    {
      id: 'placeholder-stub-scan',
      status: stubHits.length === 0 ? 'pass' : 'fail',
      evidence: stubHits.length === 0
        ? 'no TODO/FIXME/unimplemented markers in fixture subjects or expected.json'
        : `markers found in: ${stubHits.join(', ')}`,
    },
    {
      id: 'sast', status: 'not-exercised',
      reason: 'wave-gate conditional: this eval touches no untrusted-input or trust-boundary surface and the project records no SAST command; stated, not skipped',
    },
    {
      id: 'mutation-testing', status: 'not-exercised',
      reason: 'wave-gate conditional (opt-in): no task contract declares mutation testing for this eval; absence never blocks',
    },
    {
      id: 'build-generated-freshness', status: 'not-exercised',
      reason: 'fixtures are hand-declared minimal excerpts, not generated artifacts; this run touches no build output',
    },
    {
      id: 'quality-budget', status: 'not-exercised',
      reason: 'no budget is declared for this eval run; recorded as not-exercised, never counted as pass',
    },
    {
      id: 'wave-integrity', status: 'not-exercised',
      reason: 'doctor and journal verify are wave-close checks owned by verify-work; this runner does not execute them',
    },
  ];
}

export async function runEval({ fixturesDir = DEFAULT_FIXTURES_DIR, caseId = null } = {}) {
  const set = await loadFixtureSet(fixturesDir);
  let selected = set.cases;
  if (caseId !== null) {
    selected = set.cases.filter((c) => c.id === caseId);
    if (selected.length === 0) {
      throw fixtureInvalid(`no fixture case with id '${caseId}'`);
    }
  }
  const cases = selected.map((c) => evaluateCase(c));
  const summary = {
    cases: cases.length,
    pass: cases.filter((c) => c.decision.verdict === 'pass').length,
    fail: cases.filter((c) => c.decision.verdict === 'fail').length,
    notExercised: cases.filter((c) => c.decision.verdict === 'not-exercised').length,
    mismatches: cases.filter((c) => !c.matchesExpected).length,
  };
  const taxonomy = buildTaxonomy({
    cases,
    rawTexts: set.rawTexts,
    filesParsed: set.rawTexts.map((r) => r.file),
  });
  let decision;
  if (summary.fail > 0 || summary.mismatches > 0) {
    decision = {
      by: POLICY_BY, verdict: 'fail',
      reason: `${summary.fail} failing case(s), ${summary.mismatches} expected mismatch(es)`,
    };
  } else if (summary.notExercised > 0) {
    decision = {
      by: POLICY_BY, verdict: 'not-exercised',
      reason: `${summary.notExercised} case(s) not exercised; not-exercised never counts as pass`,
    };
  } else {
    decision = { by: POLICY_BY, verdict: 'pass', reason: 'every case passed and matched its declared expected' };
  }
  return {
    schemaVersion: 1,
    judge: {
      kind: 'deterministic-simulated',
      model: null,
      provider: null,
      declaration: JUDGE_DECLARATION,
      freshness: 'declared-simulated: the fixed rules in eval/llm-judge/run.mjs did not author the fixture subjects; this substitutes a model judge and is not an independent model attestation',
      optionalExternalPath: {
        config: 'eval/llm-judge/promptfooconfig.yaml',
        provider: 'anthropic:claude-sonnet-4-5',
        requires: 'ANTHROPIC_API_KEY',
        executed: false,
        note: 'not executed by this runner; a simulated pass never counts as that provider pass',
      },
    },
    cases,
    taxonomy,
    summary,
    decision,
  };
}

// --- CLI -------------------------------------------------------------------

async function main(argv) {
  const opts = { fixturesDir: DEFAULT_FIXTURES_DIR, caseId: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fixtures') opts.fixturesDir = argv[++i];
    else if (a === '--case') opts.caseId = argv[++i];
    else if (a === '--help' || a === '-h') {
      process.stdout.write(
        'usage: node eval/llm-judge/run.mjs [--fixtures DIR] [--case ID]\n'
        + 'deterministic-simulated judge; exit 0 pass, 1 fail/not-exercised/mismatch, 2 usage/invalid fixture\n');
      return 0;
    } else {
      process.stderr.write(`${JSON.stringify({
        error: { code: 'USAGE_INVALID', message: `unknown flag: ${a}`, retryable: false },
      }, null, 2)}\n`);
      return 2;
    }
    if (opts.fixturesDir === undefined || opts.caseId === undefined) {
      process.stderr.write(`${JSON.stringify({
        error: { code: 'USAGE_INVALID', message: `${a} requires a value`, retryable: false },
      }, null, 2)}\n`);
      return 2;
    }
  }
  try {
    const report = await runEval(opts);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.decision.verdict === 'pass' ? 0 : 1;
  } catch (e) {
    process.stderr.write(`${JSON.stringify({
      error: { code: e.code ?? 'EVAL_ERROR', message: e.message, retryable: false },
    }, null, 2)}\n`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
