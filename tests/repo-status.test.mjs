// SPDX-License-Identifier: Apache-2.0
// f1-pr-issues: read-only GitHub status through gh. The spawn is always
// stubbed here: no test touches a network or a real gh install, and the
// token-never-logged contract is asserted on injected stderr/stdout.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GH_LIMIT_DEFAULT, GH_LIMIT_MAX, GH_MAX_BUFFER, GH_TIMEOUT_MS,
  normalizeLimit, redactSecrets, repoStatus,
} from '../src/core/repo-status.mjs';

const REPO = {
  nameWithOwner: 'NegentMind/scopegrain',
  defaultBranchRef: { name: 'develop' },
};
const PRS = [
  {
    number: 12, title: 'Add the repo view', state: 'OPEN', isDraft: false,
    author: { login: 'ness-e' }, headRefName: 'sg/repoview',
    baseRefName: 'develop', updatedAt: '2026-12-20T10:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/12',
  },
  {
    number: 7, title: 'Fix nav', state: 'MERGED', isDraft: false,
    author: { login: 'someone' }, headRefName: 'fix/nav',
    baseRefName: 'main', updatedAt: '2026-12-18T09:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/7',
  },
];
const ISSUES = [
  {
    number: 31, title: 'Viewer: repo status', state: 'OPEN',
    labels: [{ name: 'viewer' }, { name: 'f1' }], author: { login: 'ness-e' },
    updatedAt: '2026-12-19T12:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/issues/31',
  },
  {
    number: 30, title: 'Closed thing', state: 'CLOSED',
    labels: [], author: { login: 'someone' },
    updatedAt: '2026-12-17T12:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/issues/30',
  },
];
const RUNS = [
  {
    databaseId: 901, name: 'tests', workflowName: 'CI', status: 'in_progress',
    conclusion: null, headBranch: 'sg/repoview', event: 'pull_request',
    createdAt: '2026-12-20T11:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/actions/runs/901',
  },
  {
    databaseId: 900, name: 'tests', workflowName: 'CI', status: 'completed',
    conclusion: 'failure', headBranch: 'develop', event: 'push',
    createdAt: '2026-12-20T08:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/actions/runs/900',
  },
  {
    databaseId: 899, name: 'docs', workflowName: 'Docs', status: 'queued',
    conclusion: null, headBranch: 'develop', event: 'push',
    createdAt: '2026-12-20T07:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/actions/runs/899',
  },
];

const ok = (stdout) => ({ status: 0, stdout, stderr: '' });
const fail = (stderr, status = 1) => ({ status, stdout: '', stderr });

// Dispatches by the first two argv elements ('repo view', 'pr list', ...)
// and records every call for argv/env assertions.
function fakeSpawn(table) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    calls.push({ command, args, options });
    const key = args.slice(0, 2).join(' ');
    const entry = table[key];
    if (entry === undefined) throw new Error(`unexpected gh call: ${key}`);
    return typeof entry === 'function' ? entry(args, options) : entry;
  };
  return { spawnImpl, calls };
}

const successTable = () => ({
  'repo view': ok(JSON.stringify(REPO)),
  'pr list': ok(JSON.stringify(PRS)),
  'issue list': ok(JSON.stringify(ISSUES)),
  'run list': ok(JSON.stringify(RUNS)),
});

const CTX = { projectRoot: process.cwd() };

test('reads the four fixed read-only gh commands and maps the payload', () => {
  const { spawnImpl, calls } = fakeSpawn(successTable());
  const status = repoStatus(CTX, { spawnImpl, limit: 5 });

  assert.equal(status.available, true);
  assert.deepEqual(status.errors, []);
  assert.deepEqual(status.repo, {
    nameWithOwner: 'NegentMind/scopegrain', defaultBranch: 'develop',
  });
  assert.equal(status.pullRequests.length, 2);
  assert.deepEqual(status.pullRequests[0], {
    number: 12, title: 'Add the repo view', state: 'OPEN', isDraft: false,
    author: 'ness-e', headRefName: 'sg/repoview', baseRefName: 'develop',
    updatedAt: '2026-12-20T10:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/12',
  });
  assert.deepEqual(status.issues[0].labels, ['viewer', 'f1']);
  assert.equal(status.issues[1].labels.length, 0);
  assert.equal(status.workflowRuns.length, 3);
  assert.equal(status.workflowRuns[0].conclusion, null);
  assert.deepEqual(status.aggregate, {
    prsOpen: 1,
    issuesOpen: 1,
    runsFailing: 1,
    runsInProgress: 2,
    lastRun: status.workflowRuns[0],
    limit: 5,
  });

  // Exact argv contract: fixed fields, bounded limit, one call each.
  assert.deepEqual(calls.map((c) => c.args), [
    ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'],
    ['pr', 'list', '--json',
      'number,title,state,isDraft,author,headRefName,baseRefName,updatedAt,url',
      '--limit', '5'],
    ['issue', 'list', '--json',
      'number,title,state,labels,author,updatedAt,url', '--limit', '5'],
    ['run', 'list', '--json',
      'databaseId,name,workflowName,status,conclusion,headBranch,event,createdAt,url',
      '--limit', '5'],
  ]);
  for (const call of calls) assert.equal(call.command, 'gh');
});

test('spawns without a shell, hidden, bounded and with a controlled env', () => {
  const { spawnImpl, calls } = fakeSpawn(successTable());
  const saved = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'ghp_should_never_be_inherited_0000000000';
  try {
    repoStatus(CTX, { spawnImpl });
  } finally {
    if (saved === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = saved;
  }
  for (const { options } of calls) {
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.equal(options.encoding, 'utf8');
    assert.equal(options.cwd, CTX.projectRoot);
    assert.equal(options.maxBuffer, GH_MAX_BUFFER);
    assert.ok(options.timeout > 0 && options.timeout <= GH_TIMEOUT_MS);
    assert.equal(options.env.GH_TOKEN, undefined);
    assert.equal(options.env.GITHUB_TOKEN, undefined);
  }
});

test('a missing gh is declared, not thrown, and stops further spawns', () => {
  const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
  const { spawnImpl, calls } = fakeSpawn({
    'repo view': { error: enoent, status: null, stdout: '', stderr: '' },
  });
  const status = repoStatus(CTX, { spawnImpl });
  assert.equal(status.available, false);
  assert.equal(status.repo, null);
  assert.deepEqual(status.pullRequests, []);
  assert.deepEqual(status.issues, []);
  assert.deepEqual(status.workflowRuns, []);
  assert.equal(status.aggregate.lastRun, null);
  assert.equal(status.errors.length, 1);
  assert.equal(status.errors[0].code, 'GH_NOT_AVAILABLE');
  assert.equal(calls.length, 1);
});

test('an unauthenticated gh stays available and declares each failed section', () => {
  const auth = fail('To get started with GitHub CLI, please run: gh auth login', 4);
  const { spawnImpl } = fakeSpawn({
    'repo view': auth, 'pr list': auth, 'issue list': auth, 'run list': auth,
  });
  const status = repoStatus(CTX, { spawnImpl });
  assert.equal(status.available, true);
  assert.equal(status.repo, null);
  assert.deepEqual(status.pullRequests, []);
  assert.deepEqual(status.issues, []);
  assert.deepEqual(status.workflowRuns, []);
  assert.deepEqual(status.errors.map((e) => e.code), [
    'GH_REPO_VIEW_FAILED', 'GH_PR_LIST_FAILED',
    'GH_ISSUE_LIST_FAILED', 'GH_RUN_LIST_FAILED',
  ]);
  assert.match(status.errors[0].detail, /gh auth login/);
});

test('invalid JSON and non-array payloads are declared malformed', () => {
  const { spawnImpl } = fakeSpawn({
    'repo view': ok(JSON.stringify(REPO)),
    'pr list': ok('this is not json'),
    'issue list': ok(JSON.stringify({ not: 'an array' })),
    'run list': ok(JSON.stringify(RUNS)),
  });
  const status = repoStatus(CTX, { spawnImpl });
  assert.deepEqual(status.pullRequests, []);
  assert.deepEqual(status.issues, []);
  assert.equal(status.workflowRuns.length, 3);
  assert.deepEqual(status.errors.map((e) => e.code),
    ['GH_OUTPUT_MALFORMED', 'GH_OUTPUT_MALFORMED']);
  assert.match(status.errors[0].detail, /pr list: gh returned invalid JSON/);
  assert.match(status.errors[1].detail, /issue list: expected a JSON array/);
});

test('limit is clamped to 1..100 with a default of 30', () => {
  assert.equal(normalizeLimit(undefined), GH_LIMIT_DEFAULT);
  assert.equal(normalizeLimit('nope'), GH_LIMIT_DEFAULT);
  assert.equal(normalizeLimit(0), 1);
  assert.equal(normalizeLimit(-5), 1);
  assert.equal(normalizeLimit(1000), GH_LIMIT_MAX);
  assert.equal(normalizeLimit(7.9), 7);
  const { spawnImpl, calls } = fakeSpawn(successTable());
  repoStatus(CTX, { spawnImpl, limit: 1e6 });
  assert.deepEqual(calls[1].args.slice(-2), ['--limit', String(GH_LIMIT_MAX)]);
});

test('credential-shaped output is redacted before it is bounded', () => {
  const ghToken = `ghp_${'A'.repeat(36)}`;
  const pat = `github_pat_${'b'.repeat(22)}`;
  // The token straddles the 500-char detail cap on purpose: bounding first
  // would leave a `ghp_AAAA…` prefix too short for the detector, so the
  // assertion below fails unless redaction runs on the full text.
  const stderr = `${'x'.repeat(480)} ${ghToken}\nmore`;
  const { spawnImpl } = fakeSpawn({
    'repo view': fail(stderr),
    'pr list': ok(`not json ${pat}`),
    'issue list': ok(JSON.stringify(ISSUES)),
    'run list': ok(JSON.stringify(RUNS)),
  });
  const status = repoStatus(CTX, { spawnImpl });
  const details = status.errors.map((e) => e.detail).join('\n');
  assert.ok(!details.includes('ghp_'), 'gh token prefix leaked into the payload');
  assert.ok(!details.includes(ghToken), 'gh token leaked into the payload');
  assert.ok(!details.includes(pat), 'github_pat leaked into the payload');
  assert.match(details, /\[redacted\]/);
  // Direct helper contract: non-strings never become output.
  assert.equal(redactSecrets(`x ${ghToken} y`), 'x [redacted] y');
  assert.equal(redactSecrets(42), '');
});

test('long fields are bounded and the array stays at the gh page size', () => {
  const longTitle = 'T'.repeat(1000);
  const { spawnImpl } = fakeSpawn({
    'repo view': ok(JSON.stringify(REPO)),
    'pr list': ok(JSON.stringify([{
      ...PRS[0], title: longTitle, url: `https://x.test/${'u'.repeat(900)}`,
    }])),
    'issue list': ok(JSON.stringify(ISSUES)),
    'run list': ok(JSON.stringify(RUNS)),
  });
  const status = repoStatus(CTX, { spawnImpl });
  assert.equal(status.pullRequests[0].title.length, 300);
  assert.equal(status.pullRequests[0].url.length, 500);
  assert.equal(status.repo.nameWithOwner, 'NegentMind/scopegrain');
  // Hostile shapes degrade to empty fields instead of throwing.
  const hostile = fakeSpawn({
    'repo view': ok(JSON.stringify({ nameWithOwner: 42 })),
    'pr list': ok(JSON.stringify([null, { number: 'x', author: 'nope' }])),
    'issue list': ok(JSON.stringify([{ labels: 'nope' }])),
    'run list': ok('[]'),
  });
  const degraded = repoStatus(CTX, { spawnImpl: hostile.spawnImpl });
  assert.equal(degraded.repo, null);
  assert.equal(degraded.pullRequests[0].number, null);
  assert.equal(degraded.pullRequests[1].title, '');
  assert.equal(degraded.issues[0].labels.length, 0);
  assert.equal(degraded.aggregate.lastRun, null);
});
