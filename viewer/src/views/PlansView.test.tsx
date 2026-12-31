import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type PlanDetail,
  type PlanDocSummary,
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
  closed: number; abandoned: number; triaged: number; residual: number;
  ownerDecision: number;
}>) {
  return {
    total: 0, ready: 0, blocked: 0, active: 0, closed: 0, abandoned: 0,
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
    // Direction badges are non-interactive spans now (no nested inert
    // buttons from the tooltip trigger); their full detail text is
    // present sr-only (BC-VI-014).
    expect(screen.getAllByText(/Gate D design decision required/).length)
      .toBeGreaterThan(0);
    expect(screen.getAllByText(/corrupt legacy index discovered/).length)
      .toBeGreaterThan(0);
    expect(screen.getAllByText('W16').length).toBeGreaterThan(0);
    expect(screen.getAllByText('owner decision ×1').length).toBeGreaterThan(0);
  });

  it('surfaces readiness/waves/runState errors per section (BC-VI-019)', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...LEGACY_DETAIL,
      readiness: [],
      readinessError: { code: 'TASK_MALFORMED', message: 'member record broken' },
      waves: null,
      wavesError: { code: 'WAVES_BAD', message: 'wave derivation failed' },
      runState: null,
      runStateError: { code: 'RUN_BAD', message: 'run record unreadable' },
    };
    mockPlansApis(
      {
        ...LEGACY_SUMMARY,
        readiness: null,
        readinessError: { code: 'TASK_MALFORMED', message: 'member record broken' },
      },
      detail,
    );
    renderPlans();

    // List row carries the readiness error instead of silent emptiness.
    expect(await screen.findByText(/readiness unavailable: TASK_MALFORMED/))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /legacy-plan/i }));

    // Detail stays open with members; each derived failure is visible in
    // its own section, runState error distinct from not-persisted.
    expect(await screen.findByText('Legacy task')).toBeInTheDocument();
    // List row + detail notice both carry it now.
    expect(screen.getAllByText(/readiness unavailable: TASK_MALFORMED/).length)
      .toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Waves unavailable')).toBeInTheDocument();
    expect(screen.getByText(/WAVES_BAD/)).toBeInTheDocument();
    expect(screen.getByText('Run tracking unavailable')).toBeInTheDocument();
    expect(screen.getByText(/RUN_BAD/)).toBeInTheDocument();
    expect(screen.queryByText(/not persisted/i)).toBeNull();
  });

  it('dedupes runState error when it is the waves failure (BC-VI-019)', async () => {
    const user = userEvent.setup();
    const shared = { code: 'TASK_MALFORMED', message: 'member record broken' };
    mockPlansApis(LEGACY_SUMMARY, {
      ...LEGACY_DETAIL,
      waves: null,
      wavesError: shared,
      runState: null,
      runStateError: shared,
    });
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /legacy-plan/i }));

    expect(await screen.findByText('Waves unavailable')).toBeInTheDocument();
    expect(screen.getByText(/because the wave derivation failed/))
      .toBeInTheDocument();
    // No second, misattributed run-tracking alarm for the same cause.
    expect(screen.queryByText('Run tracking unavailable')).toBeNull();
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
    // V1 policy (BC-VI-018): universal header (title + derived status),
    // but no V3 document section is invented for legacy plans.
    expect(screen.getByRole('heading', { name: 'Legacy rollout' }))
      .toBeInTheDocument();
    expect(screen.getByText(/Derived status: Draft/)).toBeInTheDocument();
    expect(screen.queryByText('Plan document')).not.toBeInTheDocument();
  });

  it('shows plan title, derived status, V3 document fields and authorizations (BC-VI-018)', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...DIRECTION_DETAIL,
      plan: {
        ...DIRECTION_DETAIL.plan,
        request: 'Ship the directional release',
        planType: 'static',
        executiveSummary: 'Executive summary text',
        acceptanceCriteria: ['tests green', 'docs updated'],
        premortem: 'rollback pain if the migration cannot roll back',
        riskRegister: [{
          risk: 'data loss', likelihood: 'low', impact: 'high',
          mitigation: 'snapshot before migrate', trigger: 'migration start',
        }],
        triage: { api: { decision: 'do', reason: 'critical path' } },
        trigger: { kind: 'scheduled', ref: 'weekly' },
        deliverables: [{ path: 'dist/out', mustExist: true }],
        synthesisStrategy: 'aggregate',
        directives: ['ship on Fridays'],
        sharedContext: { team: 'release' },
        dataClassification: 'internal' as const,
        ioBindings: [{ to: 'api', input: 'schema', from: 'base', output: 'ddl' }],
        version: 1,
        standingAuthorizations: [{
          id: 'auth-main', actor: 'owner', reference: 'owner session',
          approvalId: 'f'.repeat(64), scope: 'plan',
          issuedAt: '2026-11-26', expiresAt: '2027-01-01',
          note: 'standing note',
        }],
      },
    };
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /direction-plan/i }));

    // Readable title as heading + derived status badge (list status is
    // still 'pending'; derived 'partial' must not hide behind it).
    expect(screen.getByRole('heading', { name: 'Directional release' }))
      .toBeInTheDocument();
    expect(screen.getByText(/Derived status: Partial/)).toBeInTheDocument();
    // V3 document section renders declared fields only.
    expect(screen.getByText('Plan document')).toBeInTheDocument();
    expect(screen.getByText('Ship the directional release'))
      .toBeInTheDocument();
    expect(screen.getByText('static')).toBeInTheDocument();
    expect(screen.getByText('Executive summary text')).toBeInTheDocument();
    expect(screen.getByText('tests green')).toBeInTheDocument();
    expect(screen.getByText('docs updated')).toBeInTheDocument();
    expect(screen.getByText('Wave order')).toBeInTheDocument();
    // Required V3 keys + ext keys render when declared.
    expect(screen.getByText(/rollback pain/)).toBeInTheDocument();
    expect(screen.getByText(/data loss/)).toBeInTheDocument();
    expect(screen.getByText(/api: do — critical path/)).toBeInTheDocument();
    expect(screen.getByText(/"kind": "scheduled"/)).toBeInTheDocument();
    expect(screen.getByText(/dist\/out/)).toBeInTheDocument();
    expect(screen.getByText('aggregate')).toBeInTheDocument();
    expect(screen.getByText('ship on Fridays')).toBeInTheDocument();
    expect(screen.getByText(/team: release/)).toBeInTheDocument();
    expect(screen.getByText('internal')).toBeInTheDocument();
    expect(screen.getByText(/"to": "api"/)).toBeInTheDocument();
    expect(screen.getByText(/"output": "ddl"/)).toBeInTheDocument();
    // version:1 is the server default, not declared content: no row.
    expect(screen.queryByText('Version')).toBeNull();
    // Standing authorizations listed, not only counted.
    expect(screen.getByText(/owner session/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp('f'.repeat(64)))).toBeInTheDocument();
    expect(screen.getByText(/2027-01-01/)).toBeInTheDocument();
    expect(screen.getByText('standing note')).toBeInTheDocument();
  });

  it('shows member disposition/error, wave lanes/status and run-state detail (BC-VI-018)', async () => {
    const user = userEvent.setup();
    const checkpoint = {
      at: '2026-01-02T00:00:00.000Z', waveCount: 1,
      closed: ['base'], remaining: ['api'],
      completedTasks: 1, totalTasks: 3, percent: 33,
    };
    const detail = {
      ...DIRECTION_DETAIL,
      readiness: DIRECTION_DETAIL.readiness.filter(
        (r) => r.key !== 'residual',
      ),
      tasks: DIRECTION_DETAIL.tasks.map((task, i) => (i === 0
        ? {
          ...task,
          disposition: { kind: 'deferred' },
          error: { code: 'TASK_ORPHAN', message: 'record missing' },
          rationale: 'foundation first',
        }
        : i === 2
          ? { ...task, triage: 'defer', triageReason: 'waiting on vendor' }
          : task)),
      waves: {
        plan: { key: 'direction-plan', title: 'Directional release' },
        closed: ['base'],
        unscheduled: ['residual'],
        triaged: [{ key: 'residual', triage: 'defer', reason: 'waiting on vendor' }],
        waves: [{
          wave: 1,
          parallel: true,
          laneParallelWidth: 2,
          lanes: [{
            lane: 'backend', laneMode: 'parallel', tasks: ['base'],
          }],
          tasks: [{
            key: 'base', id: 'task-base', state: 'CLOSE',
            status: 'closed', triage: 'do',
          }],
        }],
        waveReadiness: null,
        wavesError: null,
      },
      runState: {
        persisted: true,
        path: '.scopegrain/runs/direction-plan.json',
        run: {
          schemaVersion: 1, planKey: 'direction-plan', revision: 2,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-02T00:00:00.000Z',
          checkpoints: [checkpoint],
          latest: checkpoint,
        },
        resume: {
          totalTasks: 3, completedTasks: 1,
          remainingTasks: ['api', 'residual'],
          remainingWaves: 2, percent: 33,
          completedSinceLastCheckpoint: [],
          complete: false,
        },
      },
    } as unknown as PlanDetail;
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /direction-plan/i }));

    // Member disposition + error surface in the members table.
    expect(screen.getAllByText('deferred').length).toBeGreaterThan(0);
    expect(screen.getByText(/TASK_ORPHAN: record missing/))
      .toBeInTheDocument();
    expect(screen.getByText('foundation first')).toBeInTheDocument();
    // Triaged member without readiness shows triage + reason.
    expect(screen.getByText('waiting on vendor')).toBeInTheDocument();
    // Legacy waves: lanes + parallel width + chip status/triage.
    expect(screen.getByText(/backend.*×2/)).toBeInTheDocument();
    expect(screen.getAllByText(/· closed/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('do').length).toBeGreaterThan(0);
    // runState: remaining task keys + checkpoint lines.
    expect(screen.getByText(/Remaining tasks/)).toBeInTheDocument();
    expect(screen.getByText(/api, residual/)).toBeInTheDocument();
    expect(screen.getByText(/33% · 1\/3/)).toBeInTheDocument();
    expect(screen.getAllByText(/closed: base/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Unscheduled: residual/)).toBeInTheDocument();
    expect(screen.getAllByText(/residual: defer/).length)
      .toBeGreaterThan(0);
  });

  it('renders per-member brief/ext fields from plan.tasks when present (515)', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...DIRECTION_DETAIL,
      plan: {
        ...DIRECTION_DETAIL.plan,
        tasks: DIRECTION_DETAIL.plan.tasks.map((task, i) => (i === 1
          ? {
            ...task,
            premortem: 'member premortem: rollback may strand api',
            stopConditions: ['stop if api migration stalls'],
            cynefin: 'chaotic' as const,
            riskRegister: [{
              risk: 'member risk: data loss',
              likelihood: 'medium' as const,
              impact: 'high' as const,
              mitigation: 'snapshot first',
              trigger: 'disk pressure',
            }],
            gateJustification: 'member gate justification text',
            verifiedEvidence: 'member verified evidence text',
            isItNow: 'member is-it-now text',
            parameterOverrides: { retries: 3, mode: 'strict' },
            instructionPatches: ['member patch: run migrations serially'],
          }
          : task)),
      },
    };
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /direction-plan/i }));

    expect(await screen.findByText(/member premortem/)).toBeInTheDocument();
    expect(screen.getByText(/stop if api migration stalls/)).toBeInTheDocument();
    expect(screen.getByText(/chaotic/)).toBeInTheDocument();
    expect(screen.getByText(/member risk: data loss/)).toBeInTheDocument();
    expect(screen.getByText(/snapshot first/)).toBeInTheDocument();
    expect(screen.getByText(/member gate justification text/)).toBeInTheDocument();
    expect(screen.getByText(/member verified evidence text/)).toBeInTheDocument();
    expect(screen.getByText(/member is-it-now text/)).toBeInTheDocument();
    expect(screen.getByText(/retries=3/)).toBeInTheDocument();
    expect(screen.getByText(/mode=strict/)).toBeInTheDocument();
    expect(screen.getByText(/run migrations serially/)).toBeInTheDocument();
    // Only the carrying member shows the brief line.
    expect(screen.getAllByText(/member premortem/).length).toBe(1);
  });

  it('shows remainingTasks in the non-persisted runState branch (515)', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...DIRECTION_DETAIL,
      runState: {
        persisted: false,
        path: '.scopegrain/runs/direction-plan.json',
        run: null,
        resume: {
          totalTasks: 3, completedTasks: 1,
          remainingTasks: ['api', 'residual'],
          remainingWaves: 2, percent: 33,
          completedSinceLastCheckpoint: [],
          complete: false,
        },
      },
    };
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /direction-plan/i }));

    expect(await screen.findByText(/No persisted run checkpoint yet/))
      .toBeInTheDocument();
    expect(screen.getByText(/Remaining tasks/)).toBeInTheDocument();
    expect(screen.getAllByText(/api, residual/).length).toBeGreaterThan(0);
  });

  it('shows the version row when version > 1 (515)', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...DIRECTION_DETAIL,
      plan: { ...DIRECTION_DETAIL.plan, version: 2 },
    };
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /direction-plan/i }));

    expect(await screen.findByText('Version')).toBeInTheDocument();
    expect(screen.getByText('Version').parentElement?.textContent)
      .toContain('2');
  });
});

describe('PlansView derived status in list rows (545)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows derived partial and failed in rows, not the legacy pending status', async () => {
    // DIRECTION_SUMMARY is the partial fixture: legacy 'pending' with
    // derivedStatus 'partial' (the product-validation-roadmap divergence).
    const failed: PlanSummary = {
      ...LEGACY_SUMMARY, key: 'failed-plan', derivedStatus: 'failed',
    };
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [DIRECTION_SUMMARY, failed], malformed: [],
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    renderPlans();

    const partialRow = await screen.findByRole(
      'button', { name: /direction-plan/i });
    expect(partialRow.textContent).toContain('Partial');
    expect(partialRow.textContent).not.toContain('Pending');

    const failedRow = screen.getByRole('button', { name: /failed-plan/i });
    expect(failedRow.textContent).toContain('Failed');
    expect(failedRow.textContent).not.toContain('Pending');
  });

  it('falls back to the legacy status only when derivedStatus is absent', async () => {
    const cached: PlanSummary = {
      ...LEGACY_SUMMARY, key: 'cached-plan', derivedStatus: undefined,
    };
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [cached], malformed: [],
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    renderPlans();

    const row = await screen.findByRole('button', { name: /cached-plan/i });
    expect(row.textContent).toContain('Pending');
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
      screen.getByText('broken-plan.json: PLAN_INVALID bad plan'),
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
      screen.getByText('broken-plan.json: PLAN_INVALID bad plan'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No plans recorded.'),
    ).not.toBeInTheDocument();
  });

  it('arrows move selection between plan buttons with one tab stop (BC-VI-013)', async () => {
    const second: PlanSummary = { ...LEGACY_SUMMARY, key: 'second-plan' };
    mockPlansList([LEGACY_SUMMARY, second], []);
    vi.spyOn(api, 'plan').mockResolvedValue(LEGACY_DETAIL);
    const user = userEvent.setup();
    renderPlans();

    const first = await screen.findByRole('button', { name: /legacy-plan/i });
    const secondBtn = await screen.findByRole('button', { name: /second-plan/i });
    const stops = () => Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="roving-row"]'),
    ).filter((el) => el.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(first);

    first.focus();
    await user.keyboard('{ArrowDown}');

    await waitFor(() =>
      expect(secondBtn).toHaveAttribute('aria-expanded', 'true'));
    // 506 P2-1: arrow selection from no selection must not steal focus
    // into the detail panel — focus stays on the roved-to row with no
    // Escape cycle needed.
    await waitFor(() => expect(document.activeElement).toBe(secondBtn));
    expect(document.activeElement).not.toBe(
      document.getElementById('plan-detail'));
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(secondBtn);
  });

  // 506 P3 + P2-1: DocRow (plan documents) keyboard contract —
  // ArrowDown/ArrowUp/Home/End rove selection+focus between doc rows
  // and never steal focus into the detail panel.
  it('DocRow arrows/Home/End rove without stealing focus to the detail (506)', async () => {
    const doc = (name: string, title: string): PlanDocSummary => ({
      name, title, bytes: 10, updatedAt: '2026-12-01T10:00:00.000Z',
    });
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [LEGACY_SUMMARY], malformed: [], truncated: false, total: 1,
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({
      docs: [
        doc('alpha.md', 'Alpha doc'),
        doc('beta.md', 'Beta doc'),
        doc('gamma.md', 'Gamma doc'),
      ],
      truncated: false,
      total: 3,
    });
    vi.spyOn(api, 'planDoc').mockImplementation(async (name: string) => ({
      name, doc: `body of ${name}`, bytes: 12,
      updatedAt: '2026-12-01T10:00:00.000Z',
    }));
    const user = userEvent.setup();
    renderPlans();

    const alpha = await screen.findByRole('button', { name: /Alpha doc/ });
    const beta = await screen.findByRole('button', { name: /Beta doc/ });
    const gamma = await screen.findByRole('button', { name: /Gamma doc/ });
    const detail = document.getElementById('plan-detail');
    expect(detail).not.toBeNull();

    alpha.focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(beta).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(beta));
    expect(document.activeElement).not.toBe(detail);

    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(alpha).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(alpha));
    expect(document.activeElement).not.toBe(detail);

    await user.keyboard('{End}');
    await waitFor(() => expect(gamma).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(gamma));
    expect(document.activeElement).not.toBe(detail);

    await user.keyboard('{Home}');
    await waitFor(() => expect(alpha).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(alpha));
    expect(document.activeElement).not.toBe(detail);
  });
});

describe('PlansView pagination', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('accumulates the next page on Load more without duplicating keys', async () => {
    const user = userEvent.setup();
    const plansSpy = vi.spyOn(api, 'plans').mockImplementation(
      async (_limit?: number, offset = 0) => (offset === 0
        ? { plans: [LEGACY_SUMMARY], malformed: [], truncated: true, total: 2 }
        : {
          // Page 2 repeats legacy-plan on purpose: accumulation must dedupe by key.
          plans: [LEGACY_SUMMARY, DIRECTION_SUMMARY],
          malformed: [],
          truncated: false,
          total: 2,
        }),
    );
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    renderPlans();

    expect(await screen.findByText('legacy-plan')).toBeInTheDocument();
    expect(screen.queryByText('direction-plan')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /load more \(1\)/i }));

    expect(await screen.findByText('direction-plan')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /legacy-plan/i }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('button', { name: /direction-plan/i }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /load more/i }),
    ).not.toBeInTheDocument();
    expect(plansSpy).toHaveBeenCalledWith(200, 0);
    expect(plansSpy).toHaveBeenCalledWith(200, 200);
  });

  it('accumulates plan-docs pages independently on their own Load more', async () => {
    const user = userEvent.setup();
    const doc = (name: string, title: string): PlanDocSummary => ({
      name, title, bytes: 10, updatedAt: '2026-12-01T10:00:00.000Z',
    });
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [LEGACY_SUMMARY], malformed: [], truncated: false, total: 1,
    });
    const docsSpy = vi.spyOn(api, 'planDocs').mockImplementation(
      async (_limit?: number, offset = 0) => (offset === 0
        ? {
          docs: [doc('alpha.md', 'Alpha doc')], truncated: true, total: 2,
        }
        : {
          // Page 2 repeats alpha.md on purpose: dedupe by name.
          docs: [doc('alpha.md', 'Alpha doc'), doc('beta.md', 'Beta doc')],
          truncated: false,
          total: 2,
        }),
    );
    renderPlans();

    expect(await screen.findByText('Alpha doc')).toBeInTheDocument();
    expect(screen.queryByText('Beta doc')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /load more \(1\)/i }));

    expect(await screen.findByText('Beta doc')).toBeInTheDocument();
    expect(screen.getAllByText('Alpha doc')).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /load more/i }),
    ).not.toBeInTheDocument();
    expect(docsSpy).toHaveBeenCalledWith(200, 0);
    expect(docsSpy).toHaveBeenCalledWith(200, 200);
  });
});

describe('PlansView per-section degradation (BC-VD-001)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('degrades only the semantic section when the plans endpoint fails', async () => {
    vi.spyOn(api, 'plans').mockRejectedValue(new Error('plans endpoint down'));
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    renderPlans();

    expect(await screen.findByText('plans endpoint down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByText('Semantic plans')).toBeInTheDocument();
    expect(screen.queryByText('No plans recorded.')).not.toBeInTheDocument();
    // The docs section keeps rendering its own empty state.
    expect(screen.getByText('Plan files')).toBeInTheDocument();
    expect(screen.getByText('No plan files recorded.')).toBeInTheDocument();
  });

  it('keeps the empty state plus an inline error when a reload fails after an empty successful load (405 P4)', async () => {
    let fail = false;
    vi.spyOn(api, 'plans').mockImplementation(async () => {
      if (fail) throw new Error('plans reload down');
      return { plans: [], malformed: [], truncated: false, total: 0 };
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({ docs: [], truncated: false });
    renderPlans();

    expect(await screen.findByText('No plans recorded.')).toBeInTheDocument();

    fail = true;
    act(() => {
      window.dispatchEvent(new Event('sg:api-reload'));
    });
    expect(await screen.findByText(/plans reload down/)).toBeInTheDocument();
    // Empty-but-loaded: the semantic section keeps its empty state with
    // the error inline below it (never a full-section ErrorBox swap),
    // and the docs section is not blanked either.
    expect(screen.getByText('No plans recorded.')).toBeInTheDocument();
    expect(screen.getByText('No plan files recorded.')).toBeInTheDocument();
  });
});

describe('PlansView detail focus (BC-VI-009)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('moves focus into the detail on selection and returns it to the plan row on Escape', async () => {
    const user = userEvent.setup();
    mockPlansApis(LEGACY_SUMMARY, LEGACY_DETAIL);
    renderPlans();

    const row = await screen.findByRole('button', { name: /legacy-plan/i });
    expect(row).toHaveAttribute('id', 'plan-row-legacy-plan');
    expect(row).toHaveAttribute('aria-expanded', 'false');

    await user.click(row);

    expect(await screen.findByText('Legacy task')).toBeInTheDocument();
    const panel = document.getElementById('plan-detail');
    expect(panel).not.toBeNull();
    expect(panel?.tagName).toBe('ASIDE');
    // Height cap only at xl: below it the stacked panel is one scroll
    // axis with the page (BC-VI-010).
    expect(panel?.className).toContain('xl:max-h-[36rem]');
    expect(panel).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(document.activeElement).toBe(panel));
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveAttribute('aria-controls', 'plan-detail');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByText('Legacy task')).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('PlansView unified focus class (660)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('gives plan and doc row buttons the outline-2 focus pattern', async () => {
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [LEGACY_SUMMARY], malformed: [],
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({
      docs: [{
        name: 'alpha.md', title: 'Alpha doc', bytes: 10,
        updatedAt: '2026-12-01T10:00:00.000Z',
      }],
      truncated: false,
    });
    vi.spyOn(api, 'plan').mockResolvedValue(LEGACY_DETAIL);
    renderPlans();

    const planRow = await screen.findByRole(
      'button', { name: /legacy-plan/i });
    expect(planRow.className).toContain('focus-visible:outline-2');
    expect(planRow.className).toContain('focus-visible:outline-ring');

    const docRow = document.getElementById('doc-row-alpha.md');
    expect(docRow).not.toBeNull();
    expect(docRow?.className).toContain('focus-visible:outline-2');
    expect(docRow?.className).toContain('focus-visible:outline-ring');
  });
});

describe('PlansView internal markdown links (W-01)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
    window.location.hash = '';
  });

  it('keeps the route and plan doc open when a relative markdown link is clicked', async () => {
    window.location.hash = '#/plans';
    const user = userEvent.setup();
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [LEGACY_SUMMARY], malformed: [],
    });
    vi.spyOn(api, 'planDocs').mockResolvedValue({
      docs: [
        {
          name: 'alpha.md', title: 'Alpha doc', bytes: 10,
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
        {
          name: 'beta.md', title: 'Beta doc', bytes: 10,
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      truncated: false,
    });
    vi.spyOn(api, 'planDoc').mockImplementation(async (name: string) => ({
      name,
      doc: name === 'alpha.md'
        ? '# Alpha body\n\n[Go beta](beta.md) [Missing](missing.md)'
        : '# Beta body',
      bytes: 20,
      updatedAt: '2026-12-01T10:00:00.000Z',
    }));
    renderPlans();

    await user.click(await screen.findByRole('button', { name: /Alpha doc/ }));
    expect(await screen.findByRole('link', { name: 'Go beta' }))
      .toBeInTheDocument();

    // Resolved relative link switches docs in place, never the router hash.
    await user.click(screen.getByRole('link', { name: 'Go beta' }));
    expect(await screen.findByRole('heading', { name: 'Beta body' }))
      .toBeInTheDocument();
    expect(window.location.hash).toBe('#/plans');
    expect(document.getElementById('plan-detail')?.textContent)
      .toContain('Beta body');

    // An unresolvable relative link is handled inert in the same view.
    await user.click(screen.getByRole('button', { name: /Alpha doc/ }));
    await user.click(await screen.findByRole('link', { name: 'Missing' }));
    expect(window.location.hash).toBe('#/plans');
    expect(await screen.findByRole('heading', { name: 'Alpha body' }))
      .toBeInTheDocument();
  });
});

// W-09: Spanish plan detail/member labels use human names, not raw keys.
describe('PlansView Spanish field labels (W-09)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('es', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders localized plan document and member brief labels', async () => {
    const user = userEvent.setup();
    const detail: PlanDetail = {
      ...DIRECTION_DETAIL,
      plan: {
        ...DIRECTION_DETAIL.plan,
        request: 'Solicitud de ejemplo',
        trigger: { kind: 'scheduled', ref: 'weekly' },
        premortem: 'riesgo documentado',
        stopConditions: ['detener si falla'],
        riskRegister: [{ risk: 'pérdida de datos', trigger: 'inicio' }],
      },
    };
    mockPlansApis(DIRECTION_SUMMARY, detail);
    renderPlans();
    const button = await screen.findByRole('button', { name: /direction-plan/i });
    await user.click(button);

    await screen.findByText('Documento del plan');
    expect(screen.getByText('Orden de olas')).toBeInTheDocument();
    expect(screen.getByText('Solicitud')).toBeInTheDocument();
    expect(screen.getByText('Disparador')).toBeInTheDocument();
    expect(screen.getByText('Registro de riesgos')).toBeInTheDocument();
    expect(screen.getByText('Premortem')).toBeInTheDocument();
    expect(screen.getByText('Condiciones de parada')).toBeInTheDocument();
    expect(screen.queryByText('waveOrder')).toBeNull();
    expect(screen.queryByText('premortem')).toBeNull();
    expect(screen.queryByText('stopConditions')).toBeNull();
    expect(screen.queryByText(/trigger:/)).toBeNull();
  });
});
