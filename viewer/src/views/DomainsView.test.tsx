import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
import { DomainsView } from './DomainsView';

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

function mockDomainApis() {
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

describe('DomainsView', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    mockDomainApis();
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
    render(<DomainsView />);

    const badge = await screen.findByText(/3\/20/, undefined, { timeout: 5000 });
    expect(badge.textContent).toContain('Used');
  });

  it('qualifies a capped checklist count in the Governance card (BC-VI-017)', async () => {
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: Array.from({ length: 200 }, (_, i) => ({
        id: `id-${i}`,
      } as never)),
      malformed: [],
      truncated: true,
      scanTruncated: false,
    } as never);
    render(<DomainsView />);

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
    render(<DomainsView />);

    // scanTruncated alone must bound the count ('1+') and suppress the
    // latest-session badge: records beyond the scan cap are unreachable,
    // so neither figure may claim completeness.
    expect(await screen.findByText('1+')).toBeInTheDocument();
    expect(screen.queryByText(/3\/20/)).toBeNull();
  });

  it('renders the complete domain overview from real payloads', async () => {
    render(<DomainsView />);

    expect(await screen.findByText('Domain overview')).toBeInTheDocument();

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

  it('renders the domain overview copy in Spanish', async () => {
    setLocale('es', { persist: false });
    render(<DomainsView />);

    expect(await screen.findByText('Resumen por dominios')).toBeInTheDocument();
    expect(screen.getByText('Gobierno')).toBeInTheDocument();
    expect(screen.getByText('Propuestas')).toBeInTheDocument();
  });

  it('shows derived plan status counts in domain cards, not legacy pending (545)', async () => {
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
    render(<TooltipProvider><DomainsView /></TooltipProvider>);

    // The domain card aggregates by the same display status as the cards.
    expect(await screen.findByText(/1 Partial/)).toBeInTheDocument();
    expect(screen.getByText(/1 Failed/)).toBeInTheDocument();
    expect(screen.getByText(/1 Pending/)).toBeInTheDocument();
  });
});

describe('DomainsView lazy viewport loading (872)', () => {
  const originalIO = globalThis.IntersectionObserver;
  let observed: Map<Element, IntersectionObserverCallback>;

  class FakeIntersectionObserver {
    private readonly cb: IntersectionObserverCallback;
    constructor(cb: IntersectionObserverCallback) { this.cb = cb; }
    observe(el: Element) { observed.set(el, this.cb); }
    unobserve(el: Element) { observed.delete(el); }
    disconnect() { /* no-op */ }
    takeRecords() { return []; }
  }

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    observed = new Map();
    globalThis.IntersectionObserver = (
      FakeIntersectionObserver as unknown as typeof IntersectionObserver
    );
    mockDomainApis();
  });

  afterEach(() => {
    globalThis.IntersectionObserver = originalIO;
    vi.restoreAllMocks();
  });

  it('limits mount calls and loads a domain card only when it enters the viewport', async () => {
    const spies = [
      api.workspace, api.plans, api.goals, api.activeTask, api.constitution,
      api.checklists, api.sessions, api.approvals, api.journalOperations,
      api.captures, api.memory, api.reports, api.graphFiles, api.metrics,
      api.catalog, api.vantadb, api.verify, api.workflow,
    ];
    const calls = () => spies.reduce(
      (sum, fn) => sum + vi.mocked(fn).mock.calls.length, 0);

    render(<DomainsView />);
    await screen.findByText('Domain overview');
    await waitFor(() => expect(vi.mocked(api.workspace)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(vi.mocked(api.plans)).toHaveBeenCalledTimes(1));

    // Only the summary-derived cards are eager: workspace + plans (<= 5).
    expect(calls()).toBeLessThanOrEqual(5);
    expect(vi.mocked(api.goals)).not.toHaveBeenCalled();
    expect(vi.mocked(api.sessions)).not.toHaveBeenCalled();
    expect(vi.mocked(api.memory)).not.toHaveBeenCalled();
    expect(observed.size).toBeGreaterThan(0);

    const goalsEntry = [...observed.entries()].find(([el]) =>
      el.textContent?.includes('Goals'));
    expect(goalsEntry).toBeDefined();
    const [goalsEl, goalsCb] = goalsEntry!;
    act(() => {
      goalsCb(
        [{ target: goalsEl, isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    await waitFor(() => expect(vi.mocked(api.goals)).toHaveBeenCalledTimes(1));
    expect(calls()).toBeLessThanOrEqual(5);
    // Off-screen cards stay unloaded until they intersect too.
    expect(vi.mocked(api.sessions)).not.toHaveBeenCalled();
    expect(vi.mocked(api.memory)).not.toHaveBeenCalled();
  });
});
