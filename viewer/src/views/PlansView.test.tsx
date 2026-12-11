import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type PlanDetail,
  type PlanList,
  type PlanSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { PlansView } from './PlansView';

function renderPlans(ui: ReactElement = <PlansView />) {
  return render(<TooltipProvider>{ui}</TooltipProvider>);
}

const LEGACY_SUMMARY: PlanSummary = {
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
  done: 0,
  total: 1,
  active: 0,
  progress: 0,
  status: 'pending',
  derivedStatus: 'draft',
};

const LEGACY_DETAIL: PlanDetail = {
  tasks: LEGACY_SUMMARY.tasks,
  done: 0,
  total: 1,
  active: 0,
  progress: 0,
  status: 'pending',
  derivedStatus: 'draft',
  plan: {
    schemaVersion: 1,
    key: 'legacy-plan',
    title: 'Legacy rollout',
    authorContext: 'tests',
    inputDigest: 'a'.repeat(64),
    tasks: [{ key: 'base', id: 'task-base', dependsOn: [] }],
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  readiness: LEGACY_SUMMARY.readiness ?? [],
  waves: {
    plan: { key: 'legacy-plan', title: 'Legacy rollout' },
    waves: [],
    waveReadiness: null,
  },
  wavesError: null,
  runState: null,
};

const DIRECTION_READINESS = [
  {
    key: 'base', id: 'task-base', state: 'CLOSE', status: 'closed' as const,
    blockedBy: [], wave: 'W15', lane: 'backend',
    origin: { kind: 'original' as const }, blocking: null,
  },
  {
    key: 'api', id: 'task-api', state: 'PLAN', status: 'blocked' as const,
    blockedBy: [], wave: 'W16', lane: 'backend',
    origin: { kind: 'original' as const },
    blocking: {
      class: 'owner-decision' as const,
      reason: 'Gate D design decision required',
      since: '2026-11-26',
      decisionRef: 'decision-gate-d',
      status: 'pending' as const,
      resolution: null,
    },
  },
  {
    key: 'residual', id: 'task-residual', state: 'PLAN', status: 'blocked' as const,
    blockedBy: ['api'], wave: 'W17', lane: 'backend',
    origin: {
      kind: 'residual' as const,
      cause: 'corrupt legacy index discovered during execution',
      discoveredAt: '2026-11-26',
    },
    blocking: null,
  },
];

const DIRECTION_TASKS = [
  {
    key: 'base', id: 'task-base', dependsOn: [], title: 'Base schema',
    state: 'CLOSE', disposition: null, triage: null, triageReason: null,
  },
  {
    key: 'api', id: 'task-api', dependsOn: ['base'], title: 'API migration',
    state: 'PLAN', disposition: null, triage: null, triageReason: null,
  },
  {
    key: 'residual', id: 'task-residual', dependsOn: ['api'],
    title: 'Residual index repair', state: 'PLAN', disposition: null,
    triage: null, triageReason: null,
  },
];

const DIRECTION_SUMMARY: PlanSummary = {
  key: 'direction-plan',
  schemaVersion: 3,
  title: 'Directional release',
  authorContext: 'tests',
  inputDigest: 'b'.repeat(64),
  createdAt: '2026-01-01T00:00:00.000Z',
  specId: null,
  designId: null,
  taskCount: 3,
  readiness: DIRECTION_READINESS,
  readinessError: null,
  tasks: DIRECTION_TASKS,
  done: 1,
  total: 3,
  active: 0,
  progress: 33,
  status: 'pending',
  derivedStatus: 'partial',
};

function waveCounts(overrides: Partial<{
  total: number; ready: number; blocked: number; active: number;
  closed: number; triaged: number; residual: number; ownerDecision: number;
}>) {
  return {
    total: 0, ready: 0, blocked: 0, active: 0, closed: 0,
    triaged: 0, residual: 0, ownerDecision: 0,
    ...overrides,
  };
}

const DIRECTION_DETAIL: PlanDetail = {
  tasks: DIRECTION_TASKS,
  done: 1,
  total: 3,
  active: 0,
  progress: 33,
  status: 'pending',
  derivedStatus: 'partial',
  plan: {
    schemaVersion: 3,
    key: 'direction-plan',
    title: 'Directional release',
    authorContext: 'tests',
    inputDigest: 'b'.repeat(64),
    tasks: [
      {
        key: 'base', id: 'task-base', dependsOn: [], wave: 'W15',
        lane: 'backend', origin: { kind: 'original' }, blocking: null,
      },
      {
        key: 'api', id: 'task-api', dependsOn: ['base'], wave: 'W16',
        lane: 'backend', origin: { kind: 'original' },
        blocking: {
          class: 'owner-decision',
          reason: 'Gate D design decision required',
          since: '2026-11-26',
          decisionRef: 'decision-gate-d',
          status: 'pending',
          resolution: null,
        },
      },
      {
        key: 'residual', id: 'task-residual', dependsOn: ['api'], wave: 'W17',
        lane: 'backend',
        origin: {
          kind: 'residual',
          cause: 'corrupt legacy index discovered during execution',
          discoveredAt: '2026-11-26',
        },
        blocking: null,
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    waveOrder: ['W15', 'W16', 'W17'],
    aggregateRisk: {
      level: 'high',
      rationale: 'interacting migration and rollback risks compound',
      assessedAt: '2026-11-26',
      assessedBy: 'owner',
    },
    closeContract: {
      appliesTo: 'all-members',
      verification: 'required',
      review: 'owner-waiver-allowed',
      outcome: 'required',
      requirements: ['verification evidence linked'],
      notes: null,
    },
    standingAuthorizations: [{
      id: 'auth-main', actor: 'owner', reference: 'owner session',
      approvalId: null, scope: 'plan', issuedAt: '2026-11-26',
      expiresAt: null, note: null,
    }],
    budget: { turns: null, notes: null, maxIterations: 4 },
  },
  readiness: DIRECTION_READINESS,
  waves: {
    plan: { key: 'direction-plan', title: 'Directional release' },
    waves: [],
    waveReadiness: {
      semantics: 'declared-cohorts-complement-derived-dag-waves',
      ordering: ['W15', 'W16', 'W17'],
      waves: [
        {
          wave: 'W15',
          counts: waveCounts({ total: 1, closed: 1 }),
          lanes: [],
          tasks: [],
        },
        {
          wave: 'W16',
          counts: waveCounts({ total: 1, blocked: 1, ownerDecision: 1 }),
          lanes: [{
            lane: 'backend', laneMode: 'serial-within-lane', tasks: ['api'],
            counts: waveCounts({ total: 1, blocked: 1, ownerDecision: 1 }),
          }],
          tasks: [],
        },
        {
          wave: 'W17',
          counts: waveCounts({ total: 1, blocked: 1, residual: 1 }),
          lanes: [],
          tasks: [],
        },
      ],
      unassigned: {
        wave: null,
        counts: waveCounts({}),
        lanes: [],
        tasks: [],
      },
      counts: waveCounts({
        total: 3, blocked: 2, closed: 1, residual: 1, ownerDecision: 1,
      }),
    },
  },
  wavesError: null,
  runState: null,
};

function mockPlansApis(summary: PlanSummary, detail: PlanDetail) {
  const list: PlanList = { plans: [summary], malformed: [] };
  vi.spyOn(api, 'plans').mockResolvedValue(list);
  vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
  vi.spyOn(api, 'plan').mockResolvedValue(detail);
}

describe('PlansView direction metadata', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders direction badges in the list and governance/wave detail panels', async () => {
    const user = userEvent.setup();
    mockPlansApis(DIRECTION_SUMMARY, DIRECTION_DETAIL);
    renderPlans();

    expect(await screen.findByText('waves ×3')).toBeInTheDocument();
    expect(screen.getByText('residual ×1')).toBeInTheDocument();
    expect(screen.getByText('owner decision ×1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /direction-plan/i }));

    expect(await screen.findByText('Plan governance')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText(/interacting migration/)).toBeInTheDocument();
    expect(screen.getByText('1 standing authorizations')).toBeInTheDocument();
    expect(screen.getByText('Declared wave readiness')).toBeInTheDocument();
    expect(screen.getByText('Direction')).toBeInTheDocument();
    expect(screen.getByText('wave W15')).toBeInTheDocument();
    expect(screen.getAllByText('lane backend').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', {
      name: 'owner decision pending: Gate D design decision required',
    })).toBeInTheDocument();
    expect(screen.getByRole('button', {
      name: 'residual: corrupt legacy index discovered during execution',
    })).toBeInTheDocument();
    expect(screen.getByText('W16')).toBeInTheDocument();
    expect(screen.getAllByText('owner decision ×1').length).toBeGreaterThan(0);
  });

  it('keeps legacy plans free of direction-only chrome', async () => {
    const user = userEvent.setup();
    mockPlansApis(LEGACY_SUMMARY, LEGACY_DETAIL);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /legacy-plan/i }));

    expect(await screen.findByText('Legacy task')).toBeInTheDocument();
    expect(screen.queryByText('Direction')).not.toBeInTheDocument();
    expect(screen.queryByText('Plan governance')).not.toBeInTheDocument();
    expect(screen.queryByText('Declared wave readiness')).not.toBeInTheDocument();
    expect(screen.queryByText(/residual ×/)).not.toBeInTheDocument();
    expect(screen.queryByText(/owner decision ×/)).not.toBeInTheDocument();
  });
});

describe('PlansView malformed surfacing', () => {
  const MALFORMED = [
    { file: 'broken-plan.json', error: { code: 'PLAN_INVALID', message: 'bad plan' } },
  ];

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  function mockPlansList(plans: PlanSummary[], malformed: PlanList['malformed']) {
    vi.spyOn(api, 'plans').mockResolvedValue({ plans, malformed });
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
  }

  it('shows the empty box and the malformed note when only malformed plans exist', async () => {
    mockPlansList([], MALFORMED);
    renderPlans();

    expect(await screen.findByText('No plans recorded.')).toBeInTheDocument();
    expect(
      screen.getByText('broken-plan.json: PLAN_INVALID'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
  });

  it('shows the malformed note below valid plans', async () => {
    mockPlansList([LEGACY_SUMMARY], MALFORMED);
    renderPlans();

    expect(await screen.findByText('legacy-plan')).toBeInTheDocument();
    expect(
      screen.getByText('broken-plan.json: PLAN_INVALID'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No plans recorded.'),
    ).not.toBeInTheDocument();
  });
});
