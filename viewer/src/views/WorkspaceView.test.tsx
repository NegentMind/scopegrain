import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type GraphFiles,
  type Metrics,
  type PlanList,
  type WorkspaceSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { WorkspaceView } from './WorkspaceView';

const WORKSPACE: WorkspaceSummary = {
  project: {
    name: 'scopegrain',
    configPath: '.scopegrain/config.json',
    methodology: 'organic-sdd',
    locale: 'en',
    hosts: ['devin'],
    paths: {},
  },
  workspace: {
    workspaceId: 'workspace-1',
    projectId: 'project-1',
    repositoryId: 'repo-1',
    revision: 7,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    areas: [
      { id: 'area-1', key: 'project', name: 'Project root' },
    ],
  },
  counts: {
    tasks: 2,
    tasksByState: { PLAN: 1, CLOSE: 1 },
    malformedTasks: 0,
    plans: 1,
    artifacts: { spec: 1, design: 1 },
    captures: 0,
    journalOperations: 0,
  },
};

const PLANS: PlanList = {
  malformed: [],
  plans: [
    {
      key: 'release-plan',
      schemaVersion: 1,
      title: 'Release rollout',
      authorContext: '',
      inputDigest: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      specId: null,
      designId: null,
      taskCount: 2,
      readiness: [
        {
          key: 'T1', id: 'task-1', state: 'ACT', status: 'active', blockedBy: [],
        },
        {
          key: 'T2', id: 'task-2', state: 'CLOSE', status: 'closed', blockedBy: [],
        },
      ],
      readinessError: null,
      tasks: [
        {
          key: 'T1',
          id: 'task-1',
          dependsOn: ['T2'],
          title: 'Implement API contract',
          state: 'ACT',
          disposition: null,
          triage: null,
          triageReason: null,
        },
        {
          key: 'T2',
          id: 'task-2',
          dependsOn: [],
          title: 'Record plan',
          state: 'CLOSE',
          disposition: null,
          triage: null,
          triageReason: null,
        },
      ],
      done: 1,
      total: 2,
      active: 1,
      progress: 50,
      status: 'in_progress',
      derivedStatus: 'active',
    },
  ],
};

const GRAPH: GraphFiles = {
  schemaVersion: 1,
  index: { present: true },
  goals: [],
  plans: [],
  worklogTail: {
    progress: { tail: 0, truncated: false, malformed: 0 },
    activity: { tail: 0, truncated: false, malformed: 0 },
  },
  tasks: [],
  tasksTotal: 0,
  truncated: false,
  malformed: [
    { file: 'tasks/broken.json', error: { code: 'TASK_MALFORMED', message: 'x' } },
    { file: 'broken-plan.json', error: { code: 'PLAN_INVALID', message: 'y' } },
  ],
};

const METRICS: Metrics = {
  schemaVersion: 1,
  tasks: {
    total: 0,
    byState: {},
    byBacklog: {},
    byType: {},
    byPriority: {},
    byDisposition: {},
  },
  verification: {
    checksTotal: 4,
    checksPassed: 3,
    passRate: 0.75,
    firstTryTotal: 0,
    firstTryPass: 0,
    firstTryRate: null,
  },
  durationMs: { p50: null, p95: null, p99: null },
  skillOutcomes: {},
  malformed: [{ file: 'metrics/broken.json', error: { code: 'METRICS_BAD', message: 'x' } }],
};

function mockWorkspaceApis() {
  vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
  vi.spyOn(api, 'plans').mockResolvedValue(PLANS);
  vi.spyOn(api, 'goals').mockResolvedValue({ goals: [], malformed: [] });
  vi.spyOn(api, 'activeTask').mockResolvedValue({ task: null, source: null });
  vi.spyOn(api, 'constitution').mockResolvedValue({ constitution: null });
  vi.spyOn(api, 'checklists').mockResolvedValue({
    checklists: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'sessions').mockResolvedValue({
    sessions: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'approvals').mockResolvedValue({
    approvals: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'journalOperations').mockResolvedValue({
    operations: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'captures').mockResolvedValue({
    captures: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'memory').mockImplementation((log) => Promise.resolve({
    log, entries: [], malformed: [],
  }));
  vi.spyOn(api, 'reports').mockResolvedValue({
    reports: [], malformed: [], truncated: false,
  });
  vi.spyOn(api, 'graphFiles').mockResolvedValue(GRAPH);
  vi.spyOn(api, 'metrics').mockResolvedValue(METRICS);
  vi.spyOn(api, 'catalog').mockResolvedValue({
    catalog: { counts: {}, entries: {}, aliases: [] },
  });
  vi.spyOn(api, 'vantadb').mockResolvedValue({
    vantadb: { configured: false },
  });
  vi.spyOn(api, 'verify').mockResolvedValue({
    store: 'verify', commands: [], truncated: false,
  });
  vi.spyOn(api, 'workflow').mockResolvedValue({
    workflow: {
      schemaVersion: 1,
      initial: 'PLAN',
      transitions: {
        PLAN: ['ACT'],
        ACT: ['CLOSE'],
        CLOSE: [],
      },
      actions: {},
    },
  });
}

describe('WorkspaceView', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    mockWorkspaceApis();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('labels the used/limit badge with its unit for AT (BC-VI-025)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [{
        id: 's'.repeat(64), taskId: 't'.repeat(64), limit: 20, used: 3,
        revision: 1, createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z', events: 2,
      }],
      malformed: [], truncated: false,
    } as never);
    render(<WorkspaceView />);

    const badge = await screen.findByText(/3\/20/);
    expect(badge.textContent).toContain('Used');
  });

  it('qualifies a capped checklist count in the State card (BC-VI-017)', async () => {
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: Array.from({ length: 200 }, (_, i) => ({
        id: `id-${i}`,
      } as never)),
      malformed: [],
      truncated: true,
      scanTruncated: false,
    } as never);
    render(<WorkspaceView />);

    expect(await screen.findByText(/200\+ Checklists/)).toBeInTheDocument();
  });

  it('qualifies the count and suppresses latest when only scanTruncated is set (405 P1)', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [{
        id: 's'.repeat(64), taskId: 't'.repeat(64), limit: 20, used: 3,
        revision: 1, createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z', events: 2,
      }],
      malformed: [], truncated: false, scanTruncated: true,
    } as never);
    render(<WorkspaceView />);

    // scanTruncated alone must bound the count ('1+') and suppress the
    // latest-session badge: records beyond the scan cap are unreachable,
    // so neither figure may claim completeness.
    expect(await screen.findByText('1+')).toBeInTheDocument();
    expect(screen.queryByText(/3\/20/)).toBeNull();
  });

  it('renders one unified project snapshot and the complete domain overview', async () => {
    render(<WorkspaceView />);

    await screen.findByText('scopegrain');
    expect(screen.getByText('Store snapshot')).toBeInTheDocument();
    expect(screen.getByText('Enrolled areas')).toBeInTheDocument();
    expect(screen.getByText('project')).toBeInTheDocument();
    expect(screen.getByText('Domain overview')).toBeInTheDocument();

    for (const label of [
      'Tasks', 'Plans', 'Goals', 'Governance', 'Sessions', 'Approvals',
      'Journal', 'Artifacts', 'Proposals', 'Memory', 'Reports',
      'Map', 'Metrics', 'Catalog', 'System',
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    expect(await screen.findByText('No goals recorded')).toBeInTheDocument();
    expect(await screen.findByText('No sessions recorded.')).toBeInTheDocument();
    expect(await screen.findByText('No saved reports')).toBeInTheDocument();
    expect(await screen.findByText('1 open tasks')).toBeInTheDocument();
    // BC-VI-004: the grid reads checksPassed/checksTotal from the real payload.
    expect((await screen.findAllByText('75.0%')).length).toBeGreaterThan(0);
    expect(screen.getByText('3/4 Checks')).toBeInTheDocument();
    // BC-VI-006: metrics and graph malformed badges surface on the cards.
    expect(screen.getByText('1 malformed')).toBeInTheDocument();
    expect(screen.getByText('2 malformed')).toBeInTheDocument();
  });

  it('renders the day summary widgets from existing endpoints (slice 1)', async () => {
    render(<WorkspaceView />);

    // Abiertas por estado: el stub trae PLAN 1 + CLOSE 1 -> abiertas = 1.
    expect(await screen.findByText('Open tasks')).toBeInTheDocument();
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument();
    expect(screen.getByText('Health')).toBeInTheDocument();
    expect(screen.getByText('Recent activity')).toBeInTheDocument();
    expect(await screen.findByText('No recent activity recorded.')).toBeInTheDocument();
  });

  it('breaks down only open states and declares the top-4 cut (viewer polish)', async () => {
    vi.spyOn(api, 'workspace').mockResolvedValue({
      ...WORKSPACE,
      counts: {
        ...WORKSPACE.counts,
        tasksByState: {
          PLAN: 2, ACT: 1, VERIFY: 1, REVIEW: 1, STALL: 1, CLOSE: 9, ABANDON: 7,
        },
      },
    });
    render(<WorkspaceView />);

    const openCard = (await screen.findByText('Open tasks'))
      .closest('[data-slot="card"]') as HTMLElement;
    expect(within(openCard).getByText('6')).toBeInTheDocument();
    expect(within(openCard).getByText('By state (top states)')).toBeInTheDocument();
    expect(within(openCard).queryByText('Closed')).toBeNull();
    expect(within(openCard).queryByText('Abandoned')).toBeNull();
    expect(openCard.textContent).not.toContain('×9');
    expect(openCard.textContent).not.toContain('×7');
  });

  it('shows 0+ and the pending badge when approvals are truncated at zero (viewer polish)', async () => {
    vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [], malformed: [], truncated: true,
    });
    render(<WorkspaceView />);

    const approvalsCard = (await screen.findByText('Awaiting approval'))
      .closest('[data-slot="card"]') as HTMLElement;
    expect(await within(approvalsCard).findByText('0+')).toBeInTheDocument();
    expect(within(approvalsCard).getByText('0+ pending approvals')).toBeInTheDocument();
    expect(within(approvalsCard).getByText('pending')).toBeInTheDocument();
  });

  it('renders the workspace copy in Spanish', async () => {
    setLocale('es', { persist: false });
    render(<WorkspaceView />);

    expect(await screen.findByText('Resumen por dominios')).toBeInTheDocument();
    expect(screen.getByText('Estado de almacenes')).toBeInTheDocument();
    expect(screen.getByText('Inscripción')).toBeInTheDocument();
    expect(
      await screen.findByText(/Grafos de ejecución desplegables/),
    ).toBeInTheDocument();
  });

  it('keeps plan tasks collapsed and expands them into a state table', async () => {
    const user = userEvent.setup();
    render(<WorkspaceView />);

    await screen.findByText('Release rollout');
    expect(screen.queryByText('Implement API contract')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /release-plan/i }),
    );

    expect(await screen.findByText('Implement API contract')).toBeInTheDocument();
    expect(screen.getByText('Record plan')).toBeInTheDocument();
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getAllByText('T2').length).toBeGreaterThan(0);
  });

  it('shows derived plan status (partial/failed) in workspace cards and domain counts, not legacy pending (545)', async () => {
    const base = PLANS.plans[0];
    // Neutral titles: status words can only come from the badges.
    const plans: PlanList = {
      malformed: [],
      plans: [
        {
          ...base, key: 'partial-plan', title: 'Alpha rollout',
          status: 'pending', derivedStatus: 'partial',
        },
        {
          ...base, key: 'failed-plan', title: 'Beta rollout',
          status: 'pending', derivedStatus: 'failed',
        },
        {
          ...base, key: 'cached-plan', title: 'Gamma rollout',
          status: 'pending', derivedStatus: undefined,
        },
      ],
    };
    vi.mocked(api.plans).mockResolvedValue(plans);
    render(<TooltipProvider><WorkspaceView /></TooltipProvider>);

    await screen.findByText('Alpha rollout');

    const partialCard = screen.getByRole('button', { name: /partial-plan/i });
    expect(partialCard.textContent).toContain('Partial');
    expect(partialCard.textContent).not.toContain('Pending');

    const failedCard = screen.getByRole('button', { name: /failed-plan/i });
    expect(failedCard.textContent).toContain('Failed');
    expect(failedCard.textContent).not.toContain('Pending');

    // Legacy status is only the visible fallback when derivedStatus is
    // absent (stale cache payloads), never the preferred source.
    const cachedCard = screen.getByRole('button', { name: /cached-plan/i });
    expect(cachedCard.textContent).toContain('Pending');

    // The Workspace domain card aggregates by the same display status.
    expect(screen.getByText(/1 Partial/)).toBeInTheDocument();
    expect(screen.getByText(/1 Failed/)).toBeInTheDocument();
    expect(screen.getByText(/1 Pending/)).toBeInTheDocument();
  });

  it('shows direction metadata in workspace plan rows without changing their collapse flow', async () => {
    const user = userEvent.setup();
    const directed: PlanList = {
      ...PLANS,
      plans: [{
        ...PLANS.plans[0],
        readiness: [
          {
            key: 'T1', id: 'task-1', state: 'ACT', status: 'active',
            blockedBy: [], wave: 'W15', lane: 'backend',
            origin: { kind: 'original' },
            blocking: {
              class: 'owner-decision', reason: 'Choose rollout gate',
              since: '2026-01-01', decisionRef: 'decision-rollout',
              status: 'pending', resolution: null,
            },
          },
          {
            key: 'T2', id: 'task-2', state: 'CLOSE', status: 'closed',
            blockedBy: [], wave: 'W16', lane: null,
            origin: {
              kind: 'residual', cause: 'late index corruption',
              discoveredAt: '2026-01-02',
            },
            blocking: null,
          },
        ],
      }],
    };
    vi.mocked(api.plans).mockResolvedValue(directed);
    render(<TooltipProvider><WorkspaceView /></TooltipProvider>);

    await screen.findByText('Release rollout');
    expect(screen.getByText('waves ×2')).toBeInTheDocument();
    expect(screen.getByText('residual ×1')).toBeInTheDocument();
    expect(screen.getByText('owner decision ×1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /release-plan/i }));

    expect(await screen.findByText('wave W15')).toBeInTheDocument();
    expect(screen.getByText('lane backend')).toBeInTheDocument();
    expect(screen.getByText('owner decision pending')).toBeInTheDocument();
    expect(screen.getAllByText(/Choose rollout gate/).length)
      .toBeGreaterThan(0);
    expect(screen.getByText('residual')).toBeInTheDocument();
    expect(screen.getAllByText(/late index corruption/).length)
      .toBeGreaterThan(0);
  });
});
