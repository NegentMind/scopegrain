import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type ApprovalRecord,
  type ApprovalSummary,
  type ArtifactSummary,
  type CaptureItem,
  type CatalogResponse,
  type ChecklistSummary,
  type Constitution,
  type Goal,
  type GraphFiles,
  type JournalOperationSummary,
  type Metrics,
  type PlanDetail,
  type PlanList,
  type PlanSummary,
  type ReportDetail,
  type RepoStatus,
  type SessionSummary,
  type TaskList,
  type TaskSummary,
  type WorkspaceSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ApprovalsView } from './ApprovalsView';
import { ArtifactsView } from './ArtifactsView';
import { BoardView } from './BoardView';
import { CapturesView } from './CapturesView';
import { CatalogView } from './CatalogView';
import { DomainsView } from './DomainsView';
import { GoalsView } from './GoalsView';
import { GraphView } from './GraphView';
import { JournalView } from './JournalView';
import { MemoryView } from './MemoryView';
import { MetricsView } from './MetricsView';
import { PlansView } from './PlansView';
import { ReportsView } from './ReportsView';
import { RepoView } from './RepoView';
import { SessionsView } from './SessionsView';
import { StateView } from './StateView';
import { SystemView } from './SystemView';
import { TasksView } from './TasksView';
import { WorkspaceView } from './WorkspaceView';

// W-10: smoke axe over every one of the 19 views (task 8feec8c7). The
// harness asserts zero critical/serious violations per rendered view; it
// complements, never replaces, the per-view unit tests. Views are rendered
// with representative fixtures so tables, badges, tabs and document panels
// are present in the scanned tree, not only empty states.
async function expectNoBlockingViolations(container: HTMLElement) {
  const results = await axe.run(container, { resultTypes: ['violations'] });
  const blocking = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(blocking.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

function renderWithProviders(ui: React.ReactElement) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

const TASK_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const AREA_ID = '123e4567-e89b-42d3-a456-000000000001';
const GOAL_ID = '22222222-2222-4222-8222-222222222222';
const APPROVAL_ID = 'a'.repeat(64);
const OPERATION_ID = 'c'.repeat(64);
const SESSION_ID = 'a'.repeat(64);
const CAPTURE_ID = '223e4567-e89b-42d3-a456-000000000002';

const TASK: TaskSummary = {
  id: TASK_ID,
  schemaVersion: 3,
  title: 'Alpha task',
  titleTruncated: false,
  state: 'PLAN',
  revision: 2,
  scopeCount: 1,
  methodologyRoute: null,
  specId: null,
  designId: null,
  planKey: null,
  scenarioRefCount: 0,
  verificationStatus: null,
  reviewVerdict: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  backlog: null,
  disposition: null,
  priority: 'p1',
  type: 'feature',
  effort: 'day',
  source: null,
  dependsOn: [],
  relations: {},
  goalIds: [],
  stepsTotal: 0,
  stepsDone: 0,
  uncertainty: null,
  tags: ['ui'],
  blastRadius: null,
  allowedTools: null,
  requiredCapabilities: null,
  agentRole: null,
  expectedOutputs: null,
  sideEffects: null,
  executionType: null,
  outputContract: null,
  reviewRubric: null,
  fallback: null,
  contextInheritance: null,
  modelTier: null,
  directives: null,
  sharedContext: null,
  dataClassification: null,
};

const WORKFLOW = {
  workflow: {
    schemaVersion: 1,
    initial: 'PLAN',
    transitions: {
      PLAN: ['ACT', 'STALL', 'ABANDON'],
      ACT: ['VERIFY', 'STALL', 'ABANDON'],
      VERIFY: ['ACT', 'STALL', 'ABANDON'],
      STALL: ['PLAN', 'ABANDON'],
      ABANDON: [],
    },
    actions: {},
  },
} as Awaited<ReturnType<typeof api.workflow>>;

const EMPTY_TASKS: TaskList = {
  tasks: [], malformed: [], total: 0, truncated: false,
};

const WORKSPACE = {
  project: {
    name: 'demo', configPath: '.scopegrain/config.json',
    methodology: 'organic-sdd', locale: 'en', hosts: [], paths: {},
  },
  workspace: {
    workspaceId: 'workspace-1',
    projectId: 'project-1',
    repositoryId: 'repo-1',
    revision: 7,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    areas: [{ id: AREA_ID, key: 'project', name: 'Project root' }],
  },
  counts: {
    tasks: 1, tasksByState: { PLAN: 1 }, malformedTasks: 0, plans: 1,
    artifacts: { spec: 1 }, captures: 1, journalOperations: 1,
  },
} as WorkspaceSummary;

const PLANS: PlanList = {
  malformed: [],
  plans: [{
    key: 'legacy-plan',
    schemaVersion: 1,
    title: 'Legacy rollout',
    authorContext: 'tests',
    inputDigest: 'a'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    specId: null,
    designId: null,
    taskCount: 1,
    readiness: [{
      key: 'base', id: 'task-base', state: 'PLAN', status: 'ready', blockedBy: [],
    }],
    readinessError: null,
    tasks: [{
      key: 'base', id: 'task-base', dependsOn: [], title: 'Legacy task',
      state: 'PLAN', disposition: null, triage: null, triageReason: null,
    }],
    done: 0, total: 1, active: 0, progress: 0,
    status: 'pending', derivedStatus: 'draft',
  } satisfies PlanSummary],
};

const PLAN_DETAIL: PlanDetail = {
  tasks: PLANS.plans[0].tasks,
  done: 0, total: 1, active: 0, progress: 0,
  status: 'pending', derivedStatus: 'draft',
  plan: {
    schemaVersion: 1,
    key: 'legacy-plan',
    title: 'Legacy rollout',
    authorContext: 'tests',
    inputDigest: 'a'.repeat(64),
    tasks: [{ key: 'base', id: 'task-base', dependsOn: [] }],
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  readiness: PLANS.plans[0].readiness ?? [],
  waves: {
    plan: { key: 'legacy-plan', title: 'Legacy rollout' },
    waves: [],
    waveReadiness: null,
  },
  wavesError: null,
  runState: null,
};

const METRICS: Metrics = {
  schemaVersion: 1,
  tasks: {
    total: 1, byState: { PLAN: 1 }, byBacklog: {}, byType: {},
    byPriority: {}, byDisposition: {},
  },
  verification: {
    checksTotal: 0, checksPassed: 0, passRate: null,
    firstTryTotal: 0, firstTryPass: 0, firstTryRate: null,
  },
  durationMs: { p50: null, p95: null, p99: null },
  skillOutcomes: {},
  malformed: [],
};

const GOAL: Goal = {
  id: GOAL_ID,
  title: 'Release goal',
  description: 'Ship the viewer',
  status: 'active',
  horizon: null,
  metrics: null,
  priority: 'p1',
  deadline: '2030-01-01',
  modality: 'milestone',
  linkedPlanKeys: ['legacy-plan'],
  successMetrics: [{ name: 'coverage', operator: 'gte', target: 80, current: 70 }],
  guardrails: ['no regressions'],
  notes: 'Weekly review',
  tasks: [{
    id: TASK_ID, title: 'Alpha task', state: 'PLAN', disposition: null,
    priority: 'p1', type: 'feature', planKey: 'legacy-plan',
  }],
  taskCount: 1, tasksDone: 0, progress: 0,
};

const CHECKLIST: ChecklistSummary = {
  id: 'chk-status',
  taskId: TASK_ID,
  title: 'Status checklist',
  titleTruncated: false,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  items: [
    { id: 'item-a', status: 'pass', text: 'Alpha check', textTruncated: false, note: null },
    { id: 'item-b', status: 'fail', text: 'Beta check', textTruncated: false, note: 'note' },
  ],
  counts: { pass: 1, fail: 1, pending: 0, na: 0 },
};

const CONSTITUTION: Constitution = {
  schemaVersion: 1,
  version: '1.0.0',
  principles: [{
    id: 'P1', title: 'Evidence first', statement: 'Verify before claiming.',
  }],
  complexity: { principles: 1, historyEntries: 1, statementChars: 24 },
  history: [{
    version: '1.0.0', bump: 'major', at: '2026-01-01', summary: 'Initial',
  }],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const SESSION: SessionSummary = {
  id: SESSION_ID,
  taskId: TASK_ID,
  limit: 20,
  used: 3,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  events: 2,
};

const APPROVAL_SUMMARY: ApprovalSummary = {
  id: APPROVAL_ID,
  status: 'pending',
  target: {
    kind: 'artifact', artifactKind: 'spec', id: TASK_ID, digest: APPROVAL_ID,
  },
  specId: TASK_ID,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  answers: 0,
  answersCount: 0,
};

const APPROVAL_DETAIL: ApprovalRecord = {
  id: APPROVAL_ID,
  status: 'pending',
  target: APPROVAL_SUMMARY.target,
  specId: TASK_ID,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  answersCount: 0,
  schemaVersion: 1,
  question: 'Approve this spec?',
  notice: 'Declared answers only.',
  scope: { paths: ['src/x'], effects: ['permit-next-gate'] },
  options: [
    { id: 'approve', label: 'Approve', description: 'Permit the next gate.' },
    { id: 'reject', label: 'Reject', description: 'Block the next gate.' },
  ],
  history: [{
    at: '2026-01-01T00:00:00.000Z', event: 'created', revision: 0,
    status: 'pending', actor: null, answer: null, comment: null,
  }],
  answers: [],
};

const OPERATION: JournalOperationSummary = {
  operationId: OPERATION_ID,
  state: 'committed',
  intentDigest: 'd'.repeat(64),
  createdAt: '2026-01-01T00:00:00.000Z',
  eventCount: 2,
  sourceKinds: ['task'],
  recordIds: [TASK_ID],
  hasRecovery: false,
};

const ARTIFACT: ArtifactSummary = {
  id: '11111111-2222-3333-4444-555555555555',
  kind: 'spec',
  schemaVersion: 1,
  title: 'Valid spec',
  body: '# Valid spec',
  bodyTruncated: false,
  references: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  data: null,
};

const CAPTURE: CaptureItem = {
  id: CAPTURE_ID,
  status: 'proved',
  ownershipConfirmed: true,
  record: {
    kind: 'scopegrain.capture',
    revision: 0,
    category: 'preference',
    title: 'Locale preference',
    summary: 'Prefer Spanish answers.',
    summaryTruncated: false,
    subjectId: 'locale',
    supersedes: null,
    capturedAt: '2026-12-01T10:00:00.000Z',
    provenance: { basis: 'declared', origin: 'local-cli' },
  },
  scope: { areaIds: [AREA_ID] },
  locator: { operationId: OPERATION_ID, eventId: 'e'.repeat(64) },
};

const GRAPH: GraphFiles = {
  schemaVersion: 1,
  index: { present: true },
  goals: [],
  plans: [],
  worklogTail: {
    progress: { tail: 1000, truncated: false, malformed: 0 },
    activity: { tail: 1000, truncated: false, malformed: 0 },
  },
  tasks: [],
  tasksTotal: 0,
  truncated: false,
  malformed: [],
};

const REPORT_NAME = '2026-01-01T00-00-00-status.json';
const REPORT: ReportDetail = {
  name: REPORT_NAME,
  report: {
    schemaVersion: 1,
    status: 'ok',
    summary: { ok: 1, warnings: 0, failures: 1 },
    checks: [
      { name: 'database', ok: true, detail: 'reachable' },
      { name: 'disk', ok: false, detail: 'full' },
    ],
  },
};

const REPO: RepoStatus = {
  available: true,
  repo: { nameWithOwner: 'NegentMind/scopegrain', defaultBranch: 'develop' },
  pullRequests: [{
    number: 12, title: 'Add the repo view', state: 'OPEN', isDraft: true,
    author: 'ness-e', headRefName: 'sg/repoview', baseRefName: 'develop',
    updatedAt: '2026-12-20T10:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/12',
  }],
  issues: [{
    number: 31, title: 'Viewer: repo status', state: 'OPEN',
    labels: ['viewer'], author: 'ness-e',
    updatedAt: '2026-12-19T12:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/issues/31',
  }],
  workflowRuns: [{
    databaseId: 901, name: 'tests', workflowName: 'CI', status: 'completed',
    conclusion: 'failure', headBranch: 'sg/repoview', event: 'pull_request',
    createdAt: '2026-12-20T11:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/actions/runs/901',
  }],
  aggregate: {
    prsOpen: 1, issuesOpen: 1, runsFailing: 1, runsInProgress: 0,
    lastRun: {
      databaseId: 901, name: 'tests', workflowName: 'CI', status: 'completed',
      conclusion: 'failure', headBranch: 'sg/repoview', event: 'pull_request',
      createdAt: '2026-12-20T11:00:00Z',
      url: 'https://github.com/NegentMind/scopegrain/actions/runs/901',
    },
    limit: 30,
  },
  errors: [],
};

const CATALOG: CatalogResponse = {
  catalog: {
    counts: { prompt: 1 },
    entries: {
      prompt: [{
        id: 'demo-prompt',
        description: 'Demo prompt',
        path: 'prompts/demo-prompt.md',
      }],
    },
    aliases: [],
  },
};

function mockWorkspaceAndPlans() {
  vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
  vi.spyOn(api, 'plans').mockResolvedValue(PLANS);
  vi.spyOn(api, 'approvals').mockResolvedValue({
    approvals: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'metrics').mockResolvedValue(METRICS);
  vi.spyOn(api, 'memory').mockImplementation(async (log) => ({
    log, entries: [], malformed: [],
  }));
}

describe('viewer axe smoke across the 19 views (W-10 / 8feec8c7)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('Summary (Workspace) has no critical/serious violations', async () => {
    mockWorkspaceAndPlans();
    const { container } = renderWithProviders(<WorkspaceView />);
    await screen.findByText('Store snapshot');
    await expectNoBlockingViolations(container);
  });

  it('Domains has no critical/serious violations', async () => {
    mockWorkspaceAndPlans();
    vi.spyOn(api, 'goals').mockResolvedValue({ goals: [], malformed: [] });
    vi.spyOn(api, 'activeTask').mockResolvedValue({ task: null, source: null });
    vi.spyOn(api, 'constitution').mockResolvedValue({ constitution: null });
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(GRAPH);
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
    vi.spyOn(api, 'vantadb').mockResolvedValue({ vantadb: { configured: false } });
    vi.spyOn(api, 'verify').mockResolvedValue({
      store: 'verify', commands: [], truncated: false,
    });
    vi.spyOn(api, 'workflow').mockResolvedValue(WORKFLOW);
    const { container } = renderWithProviders(<DomainsView />);
    await screen.findByText('Domain overview');
    await screen.findByText('No sessions recorded.');
    await expectNoBlockingViolations(container);
  });

  it('Tasks has no critical/serious violations', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [TASK], malformed: [], total: 1, truncated: false,
    });
    vi.spyOn(api, 'activeTask').mockResolvedValue({ task: null, source: null });
    const { container } = renderWithProviders(<TasksView />);
    await screen.findByText('Alpha task');
    await expectNoBlockingViolations(container);
  });

  it('Board view (Today group) has no critical/serious violations', async () => {
    vi.spyOn(api, 'workflow').mockResolvedValue(WORKFLOW);
    vi.spyOn(api, 'tasks').mockResolvedValue(EMPTY_TASKS);
    const { container } = renderWithProviders(<BoardView />);
    await screen.findByText('No tasks recorded yet.');
    await expectNoBlockingViolations(container);
  });

  it('Plans has no critical/serious violations', async () => {
    vi.spyOn(api, 'plans').mockResolvedValue(PLANS);
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    vi.spyOn(api, 'plan').mockResolvedValue(PLAN_DETAIL);
    const { container } = renderWithProviders(<PlansView />);
    fireEvent.click(await screen.findByRole('button', { name: /legacy-plan/i }));
    await screen.findByText('Legacy task');
    await expectNoBlockingViolations(container);
  });

  it('Goals has no critical/serious violations', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [GOAL], malformed: [],
    });
    const { container } = renderWithProviders(<GoalsView />);
    await screen.findByText('Release goal');
    await expectNoBlockingViolations(container);
  });

  it('Governance (State) has no critical/serious violations', async () => {
    vi.spyOn(api, 'activeTask').mockResolvedValue({ task: TASK, source: 'file' });
    vi.spyOn(api, 'constitution').mockResolvedValue({
      constitution: CONSTITUTION,
    });
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [CHECKLIST], malformed: [], truncated: false,
    });
    const { container } = renderWithProviders(<StateView />);
    await screen.findByText('Status checklist');
    await expectNoBlockingViolations(container);
  });

  it('Sessions has no critical/serious violations', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [], truncated: false,
    });
    const { container } = renderWithProviders(<SessionsView />);
    await screen.findAllByText(SESSION_ID.slice(0, 8));
    await expectNoBlockingViolations(container);
  });

  it('Approvals has no critical/serious violations', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [APPROVAL_SUMMARY], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'approval').mockResolvedValue({ approval: APPROVAL_DETAIL });
    const { container } = renderWithProviders(<ApprovalsView />);
    await screen.findByText(APPROVAL_ID.slice(0, 8));
    await expectNoBlockingViolations(container);
  });

  it('GitHub (Repo) has no critical/serious violations', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue(REPO);
    const { container } = renderWithProviders(<RepoView />);
    await screen.findByText('NegentMind/scopegrain');
    await expectNoBlockingViolations(container);
  });

  it('Journal has no critical/serious violations', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'journalPending').mockResolvedValue({
      pending: [], nextAfterSequence: null,
    });
    const { container } = renderWithProviders(<JournalView />);
    await screen.findByText(OPERATION_ID.slice(0, 8));
    await expectNoBlockingViolations(container);
  });

  it('Artifacts has no critical/serious violations', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [ARTIFACT], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({ kind: 'spec', docs: [] });
    const { container } = renderWithProviders(<ArtifactsView />);
    await screen.findByText('Valid spec');
    await expectNoBlockingViolations(container);
  });

  it('Proposals (Captures) has no critical/serious violations', async () => {
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [CAPTURE], malformed: [], truncated: false,
    });
    const { container } = renderWithProviders(<CapturesView />);
    await screen.findByText('Locale preference');
    await expectNoBlockingViolations(container);
  });

  it('Memory has no critical/serious violations', async () => {
    vi.spyOn(api, 'memory').mockResolvedValue({
      log: 'lessons',
      entries: [{
        text: 'Lesson one', taskId: TASK_ID, at: '2026-01-01T00:00:00.000Z',
      }],
      malformed: [],
      tail: 200,
      truncated: false,
    });
    vi.spyOn(api, 'notes').mockResolvedValue({
      notes: [], malformed: [], truncated: false,
    });
    const { container } = renderWithProviders(<MemoryView />);
    await screen.findByText('Lesson one');
    await expectNoBlockingViolations(container);
  });

  it('Reports has no critical/serious violations', async () => {
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [REPORT_NAME], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'report').mockResolvedValue(REPORT);
    const { container } = renderWithProviders(<ReportsView />);
    fireEvent.click(await screen.findByText(REPORT_NAME));
    await screen.findByText('database');
    await expectNoBlockingViolations(container);
  });

  it('Map (Graph) has no critical/serious violations', async () => {
    vi.spyOn(api, 'tasks').mockResolvedValue(EMPTY_TASKS);
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(GRAPH);
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 0,
    });
    const { container } = renderWithProviders(<GraphView />);
    await screen.findByText('Dependency map');
    await expectNoBlockingViolations(container);
  });

  it('Metrics view (System group) has no critical/serious violations', async () => {
    vi.spyOn(api, 'metrics').mockResolvedValue(METRICS);
    const { container } = render(<MetricsView />);
    await screen.findByText('Durations');
    await expectNoBlockingViolations(container);
  });

  it('Catalog has no critical/serious violations', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: { items: [], truncated: false, malformed: null },
    });
    const { container } = renderWithProviders(<CatalogView />);
    fireEvent.click(await screen.findByRole('radio', { name: /Prompts/ }));
    await screen.findByText('demo-prompt');
    await expectNoBlockingViolations(container);
  });

  it('System has no critical/serious violations', async () => {
    vi.spyOn(api, 'vantadb').mockResolvedValue({ vantadb: { configured: false } });
    vi.spyOn(api, 'workflow').mockResolvedValue(WORKFLOW);
    vi.spyOn(api, 'verify').mockResolvedValue({
      store: 'verify-store.json', commands: [], truncated: false,
      malformed: [],
    });
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
    vi.spyOn(api, 'config').mockResolvedValue({
      config: {
        path: '.scopegrain/config.json', digest: 'a'.repeat(64),
        writable: false, fields: [], excluded: [],
      },
    });
    vi.spyOn(api, 'globalConfig').mockResolvedValue({
      globalConfig: {
        path: '~/.config/scopegrain/config.json', source: 'default',
        available: true, exists: false, digest: 'b'.repeat(64),
        writable: false, fields: [], excluded: [],
      },
    });
    vi.spyOn(api, 'data').mockResolvedValue({
      data: { writable: false, fields: [], excluded: [] },
    });
    vi.spyOn(api, 'notes').mockResolvedValue({
      notes: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'tasks').mockResolvedValue(EMPTY_TASKS);
    const { container } = renderWithProviders(<SystemView />);
    await screen.findByText('For the human operator');
    await expectNoBlockingViolations(container);
  });
});
