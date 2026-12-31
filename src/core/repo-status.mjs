// SPDX-License-Identifier: Apache-2.0
// GitHub repository status for the viewer (f1-pr-issues): pull requests,
// issues, workflow runs and an aggregate derived from them, read through the
// `gh` CLI.
//
// Read-only by construction: every invocation is a fixed argv list of `gh`
// read verbs (`repo view`, `pr list`, `issue list`, `run list`), spawned with
// an args array (never a shell string, never shell:true), a controlled child
// environment (verify-commands controlledSpawnEnv: no token-bearing parent
// variables are inherited), a bounded timeout, a bounded output buffer and
// windowsHide. No `gh api`, no write flags and no token ever travels through
// argv or env.
//
// Failures are DECLARED, not thrown: a missing gh reports
// available:false + GH_NOT_AVAILABLE, and a command that exits non-zero (no
// auth, no git remote, ...) reports available:true with an errors[] entry and
// its section left empty. Every string that comes from gh output passes
// through the shared secret-pattern catalog (secret-patterns.mjs) BEFORE it is
// bounded, so a truncated token can never slip past the detector, and the
// token itself is never read, logged or returned.
import { spawnSync } from 'node:child_process';
import { controlledSpawnEnv } from './verify-commands.mjs';
import { SECRET_CONTENT_RES } from './secret-patterns.mjs';

// Per-command wall clock, and the total for the four sequential commands:
// the API request timeout is 30 s (server.mjs SERVER_REQUEST_TIMEOUT_MS), so
// the whole read must finish well inside it or the client sees a dropped
// socket instead of a declared error.
export const GH_TIMEOUT_MS = 15000;
export const GH_TOTAL_BUDGET_MS = 25000;
export const GH_MAX_BUFFER = 1024 * 1024;
export const GH_LIMIT_DEFAULT = 30;
export const GH_LIMIT_MAX = 100;

// Per-field caps: the payload is a viewer summary, never a mirror of gh.
const MAX_TITLE = 300;
const MAX_LOGIN = 100;
const MAX_BRANCH = 200;
const MAX_URL = 500;
// GitHub enum values (OPEN, in_progress) and ISO timestamps.
const MAX_SHORT = 40;
const MAX_LABEL = 60;
const MAX_LABELS = 10;
const MAX_DETAIL = 500;

const REDACTED = '[redacted]';

// The catalog regexes are non-global detectors; global clones drive replace().
const SECRET_RES_GLOBAL = Object.freeze(
  SECRET_CONTENT_RES.map((re) => new RegExp(
    re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)));

// Single redaction path for gh stdout/stderr and every string mapped out of
// the parsed payload. Applied to the FULL text before any slicing.
export function redactSecrets(text) {
  if (typeof text !== 'string' || text === '') return '';
  let out = text;
  for (const re of SECRET_RES_GLOBAL) out = out.replace(re, REDACTED);
  return out;
}

function bounded(value, max) {
  if (typeof value !== 'string') return '';
  return value.length > max ? value.slice(0, max) : value;
}

// Redact first, then bound: bounding first could cut a credential below the
// detector's minimum length and leak the prefix.
function safeString(value, max) {
  if (typeof value !== 'string') return '';
  return bounded(redactSecrets(value), max);
}

function oneLine(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function safeDetail(text) {
  return oneLine(redactSecrets(String(text ?? '')), MAX_DETAIL);
}

function loginOf(author) {
  if (author === null || typeof author !== 'object') return '';
  return safeString(author.login, MAX_LOGIN);
}

function numberOrNull(value) {
  return Number.isSafeInteger(value) ? value : null;
}

function labelsOf(labels) {
  if (!Array.isArray(labels)) return [];
  const out = [];
  for (const label of labels.slice(0, MAX_LABELS)) {
    const name = label !== null && typeof label === 'object'
      ? label.name : label;
    if (typeof name === 'string' && name !== '') {
      out.push(safeString(name, MAX_LABEL));
    }
  }
  return out;
}

const PR_FIELDS = 'number,title,state,isDraft,author,headRefName,'
  + 'baseRefName,updatedAt,url';
const ISSUE_FIELDS = 'number,title,state,labels,author,updatedAt,url';
const RUN_FIELDS = 'databaseId,name,workflowName,status,conclusion,'
  + 'headBranch,event,createdAt,url';
const REPO_FIELDS = 'nameWithOwner,defaultBranchRef';

// Fixed read-only argv. The only variable slot is the page size, an integer
// clamped by normalizeLimit below.
function ghCommands(pageSize) {
  const n = String(pageSize);
  return [
    { label: 'repo view', section: 'repo', code: 'GH_REPO_VIEW_FAILED',
      args: ['repo', 'view', '--json', REPO_FIELDS] },
    { label: 'pr list', section: 'pullRequests', code: 'GH_PR_LIST_FAILED',
      args: ['pr', 'list', '--json', PR_FIELDS, '--limit', n] },
    { label: 'issue list', section: 'issues', code: 'GH_ISSUE_LIST_FAILED',
      args: ['issue', 'list', '--json', ISSUE_FIELDS, '--limit', n] },
    { label: 'run list', section: 'workflowRuns', code: 'GH_RUN_LIST_FAILED',
      args: ['run', 'list', '--json', RUN_FIELDS, '--limit', n] },
  ];
}

// Bounded page size: a bad limit never becomes argv. 1..100, default 30.
export function normalizeLimit(limit) {
  const n = Number(limit);
  if (limit === undefined || limit === null || limit === ''
      || !Number.isFinite(n)) {
    return GH_LIMIT_DEFAULT;
  }
  return Math.min(GH_LIMIT_MAX, Math.max(1, Math.trunc(n)));
}

const FAIL_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled']);
const PROGRESS_STATUSES = new Set(['in_progress', 'queued']);

function aggregateOf(pullRequests, issues, workflowRuns, limit) {
  return {
    prsOpen: pullRequests.filter((p) => p.state === 'OPEN').length,
    issuesOpen: issues.filter((i) => i.state === 'OPEN').length,
    runsFailing: workflowRuns
      .filter((r) => FAIL_CONCLUSIONS.has(r.conclusion)).length,
    runsInProgress: workflowRuns
      .filter((r) => PROGRESS_STATUSES.has(r.status)).length,
    // gh run list answers newest first; the last run is the head entry.
    lastRun: workflowRuns[0] ?? null,
    // Counts cover at most the first `limit` entries per section: they are
    // honest about the loaded window, never a claim about the whole repo.
    limit,
  };
}

function mapPullRequest(pr) {
  return {
    number: numberOrNull(pr?.number),
    title: safeString(pr?.title, MAX_TITLE),
    state: safeString(pr?.state, MAX_SHORT),
    isDraft: pr?.isDraft === true,
    author: loginOf(pr?.author),
    headRefName: safeString(pr?.headRefName, MAX_BRANCH),
    baseRefName: safeString(pr?.baseRefName, MAX_BRANCH),
    updatedAt: safeString(pr?.updatedAt, MAX_SHORT),
    url: safeString(pr?.url, MAX_URL),
  };
}

function mapIssue(issue) {
  return {
    number: numberOrNull(issue?.number),
    title: safeString(issue?.title, MAX_TITLE),
    state: safeString(issue?.state, MAX_SHORT),
    labels: labelsOf(issue?.labels),
    author: loginOf(issue?.author),
    updatedAt: safeString(issue?.updatedAt, MAX_SHORT),
    url: safeString(issue?.url, MAX_URL),
  };
}

function mapWorkflowRun(run) {
  return {
    databaseId: numberOrNull(run?.databaseId),
    name: safeString(run?.name, MAX_TITLE),
    workflowName: safeString(run?.workflowName, MAX_TITLE),
    status: safeString(run?.status, MAX_SHORT),
    // gh --json conclusion reports "" (not null) for a run that has not
    // finished; normalize it so the viewer has one absent value.
    conclusion: typeof run?.conclusion === 'string' && run.conclusion !== ''
      ? safeString(run.conclusion, MAX_SHORT) : null,
    headBranch: safeString(run?.headBranch, MAX_BRANCH),
    event: safeString(run?.event, MAX_SHORT),
    createdAt: safeString(run?.createdAt, MAX_SHORT),
    url: safeString(run?.url, MAX_URL),
  };
}

// One read-only gh invocation. Returns the stdout string on success, or null
// after recording the declared failure in `errors`. A missing gh flips the
// outer availability flag exactly once.
/**
 * @param {any} ctx
 * @param {{ spawnImpl?: any, limit?: number }} [options]
 */
export function repoStatus(ctx, { spawnImpl = spawnSync, limit } = {}) {
  const pageSize = normalizeLimit(limit);
  const cwd = typeof ctx?.projectRoot === 'string' ? ctx.projectRoot : undefined;
  const errors = [];
  let available = true;
  const deadline = Date.now() + GH_TOTAL_BUDGET_MS;

  const run = (command) => {
    if (!available) return null;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errors.push({
        code: 'GH_TIME_BUDGET_EXHAUSTED',
        detail: `${command.label}: skipped after ${GH_TOTAL_BUDGET_MS} ms`,
      });
      return null;
    }
    let result;
    try {
      result = spawnImpl('gh', [...command.args], {
        ...(cwd === undefined ? {} : { cwd }),
        shell: false,
        windowsHide: true,
        encoding: 'utf8',
        timeout: Math.min(GH_TIMEOUT_MS, remaining),
        maxBuffer: GH_MAX_BUFFER,
        env: controlledSpawnEnv(),
      });
    } catch (e) {
      errors.push({
        code: 'GH_SPAWN_FAILED',
        detail: `${command.label}: ${safeDetail(e?.message ?? e)}`,
      });
      return null;
    }
    const errorCode = result?.error?.code;
    if (errorCode === 'ENOENT') {
      available = false;
      errors.push({
        code: 'GH_NOT_AVAILABLE',
        detail: 'the gh CLI was not found on PATH',
      });
      return null;
    }
    if (errorCode === 'ETIMEDOUT') {
      errors.push({
        code: 'GH_TIMEOUT',
        detail: `${command.label}: gh did not answer in time`,
      });
      return null;
    }
    if (errorCode === 'ENOBUFS') {
      errors.push({
        code: 'GH_OUTPUT_TOO_LARGE',
        detail: `${command.label}: output exceeded ${GH_MAX_BUFFER} bytes`,
      });
      return null;
    }
    if (result?.error) {
      errors.push({
        code: 'GH_SPAWN_FAILED',
        detail: `${command.label}: ${safeDetail(result.error.message)}`,
      });
      return null;
    }
    if (result?.status !== 0) {
      const detail = safeDetail(result?.stderr || result?.stdout);
      errors.push({
        code: command.code,
        detail: `${command.label}: ${detail
          || `gh exited with status ${String(result?.status)}`}`,
      });
      return null;
    }
    return typeof result?.stdout === 'string' ? result.stdout : '';
  };

  const parse = (command, stdout) => {
    if (stdout === null) return { ok: false };
    try {
      return { ok: true, value: JSON.parse(stdout) };
    } catch {
      errors.push({
        code: 'GH_OUTPUT_MALFORMED',
        detail: `${command.label}: gh returned invalid JSON`
          + (stdout.trim() === '' ? ' (empty output)'
            : `: ${safeDetail(stdout)}`),
      });
      return { ok: false };
    }
  };

  const commands = ghCommands(pageSize);
  let repo = null;
  const sections = { pullRequests: [], issues: [], workflowRuns: [] };

  for (const command of commands) {
    const stdout = run(command);
    if (stdout === null) continue;
    const parsed = parse(command, stdout);
    if (!parsed.ok) continue;
    const value = parsed.value;
    if (command.section === 'repo') {
      if (value === null || typeof value !== 'object'
          || typeof value.nameWithOwner !== 'string') {
        errors.push({
          code: 'GH_OUTPUT_MALFORMED',
          detail: `${command.label}: expected {nameWithOwner, defaultBranchRef}`,
        });
        continue;
      }
      repo = {
        nameWithOwner: safeString(value.nameWithOwner, MAX_BRANCH),
        defaultBranch: safeString(value.defaultBranchRef?.name, MAX_BRANCH),
      };
      continue;
    }
    if (!Array.isArray(value)) {
      errors.push({
        code: 'GH_OUTPUT_MALFORMED',
        detail: `${command.label}: expected a JSON array`,
      });
      continue;
    }
    if (command.section === 'pullRequests') {
      sections.pullRequests = value.map(mapPullRequest);
    } else if (command.section === 'issues') {
      sections.issues = value.map(mapIssue);
    } else if (command.section === 'workflowRuns') {
      sections.workflowRuns = value.map(mapWorkflowRun);
    }
  }

  return {
    available,
    repo,
    pullRequests: sections.pullRequests,
    issues: sections.issues,
    workflowRuns: sections.workflowRuns,
    aggregate: aggregateOf(sections.pullRequests, sections.issues,
      sections.workflowRuns, pageSize),
    errors,
  };
}
