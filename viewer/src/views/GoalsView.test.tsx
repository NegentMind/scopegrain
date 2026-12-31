import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type Goal, type GoalList } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { GoalsView } from './GoalsView';

// BC-VI-006: malformed details render defensively — `file: code` when the
// (enriched) payload carries file + error.code, the raw line otherwise;
// zero valid goals plus malformed still shows the honest empty box.
describe('GoalsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the raw line when the entry only carries {line}', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [],
      malformed: [{ line: '{broken json line' }],
    });
    render(<GoalsView />);

    expect(await screen.findByText('No goals recorded')).toBeInTheDocument();
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('{broken json line')).toBeInTheDocument();
  });

  it('renders file: error.code when the enriched payload carries it', async () => {
    const payload = {
      goals: [],
      malformed: [
        {
          file: '.scopegrain/goals.jsonl',
          error: { code: 'PARSE_ERROR', message: 'invalid JSON' },
        },
      ],
    } as unknown as GoalList;
    vi.spyOn(api, 'goals').mockResolvedValue(payload);
    render(<GoalsView />);

    expect(await screen.findByText('No goals recorded')).toBeInTheDocument();
    expect(
      await screen.findByText('.scopegrain/goals.jsonl: PARSE_ERROR invalid JSON'),
    ).toBeInTheDocument();
  });

  it('renders V2 fields and linked type/plan badges (BC-VI-020)', async () => {
    const parentId = '11111111-1111-4111-8111-111111111111';
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'V2 goal',
        description: null,
        status: 'open',
        horizon: null,
        metrics: 'weekly active teams',
        priority: 'p1',
        deadline: '2020-01-01',
        modality: 'milestone',
        parentGoalId: parentId,
        linkedPlanKeys: ['release-plan'],
        successMetrics: [
          { name: 'teams', operator: 'gte', target: 10, current: 4 },
        ],
        guardrails: ['no regressions', { name: 'errors', operator: 'lt', target: 5 }],
        notes: 'review monthly',
        tasks: [{
          id: '33333333-3333-4333-8333-333333333333',
          title: 'Linked task',
          state: 'ACT',
          disposition: null,
          priority: null,
          type: 'implementation',
          planKey: 'release-plan',
        }],
        taskCount: 1, tasksDone: 0, progress: 0,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    expect(await screen.findByText('V2 goal')).toBeInTheDocument();
    expect(screen.getByText(/Priority: p1/)).toBeInTheDocument();
    expect(screen.getByText(/Deadline/)).toBeInTheDocument();
    expect(screen.getByText(/2020-01-01 \(overdue\)/)).toBeInTheDocument();
    expect(screen.getByText(parentId)).toBeInTheDocument();
    expect(screen.getAllByText('release-plan').length).toBeGreaterThan(0);
    expect(screen.getByText('milestone')).toBeInTheDocument();
    expect(screen.getByText('weekly active teams')).toBeInTheDocument();
    expect(screen.getByText(/teams gte 10 \(current: 4\)/))
      .toBeInTheDocument();
    expect(screen.getByText(/no regressions/)).toBeInTheDocument();
    expect(screen.getByText(/errors lt 5/)).toBeInTheDocument();
    expect(screen.getByText('review monthly')).toBeInTheDocument();
    // Linked task chips: type + plan.
    expect(screen.getByText('implementation')).toBeInTheDocument();
    expect(screen.getAllByText('release-plan').length).toBeGreaterThanOrEqual(2);
  });

  it('shows linked plans even when it is the only V2 field (BC-VI-020)', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Linked only',
        description: null,
        status: 'open',
        horizon: null,
        metrics: null,
        linkedPlanKeys: ['solo-plan'],
        tasks: [],
        taskCount: 0, tasksDone: 0, progress: null,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    expect(await screen.findByText('Linked only')).toBeInTheDocument();
    expect(screen.getByText('Linked plans')).toBeInTheDocument();
    expect(screen.getByText('solo-plan')).toBeInTheDocument();
  });

  it('marks overdue for live V2 statuses too (BC-VI-020)', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Active overdue',
        description: null,
        status: 'active',
        horizon: null,
        metrics: null,
        deadline: '2020-01-01',
        tasks: [],
        taskCount: 0, tasksDone: 0, progress: null,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    expect(await screen.findByText(/2020-01-01 \(overdue\)/))
      .toBeInTheDocument();
  });

  it('invents no V2 fields for a V1 goal (BC-VI-020)', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'V1 goal',
        description: null,
        status: 'open',
        horizon: null,
        metrics: null,
        // Explicit nulls are the real legacy shape (writer re-appends).
        priority: null,
        deadline: null,
        modality: null,
        parentGoalId: null,
        linkedPlanKeys: [],
        successMetrics: [],
        guardrails: [],
        notes: null,
        tasks: [],
        taskCount: 0, tasksDone: 0, progress: null,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    expect(await screen.findByText('V1 goal')).toBeInTheDocument();
    expect(screen.queryByText(/Deadline/)).toBeNull();
    expect(screen.queryByText(/Parent goal/)).toBeNull();
    expect(screen.queryByText(/Priority:/)).toBeNull();
    expect(screen.queryByText(/Success metrics/)).toBeNull();
  });

  it('highlights the deep-linked goal card (BC-VI-023)', async () => {
    const goalId = '22222222-2222-4222-8222-222222222222';
    window.location.hash = `#/goals/${goalId}`;
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: goalId,
        title: 'Linked goal',
        description: null,
        status: 'open',
        horizon: null,
        metrics: null,
        tasks: [],
        taskCount: 0, tasksDone: 0, progress: null,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    const title = await screen.findByText('Linked goal');
    const card = title.closest('[data-slot="card"]');
    expect(card?.className).toContain('ring-2');
    window.location.hash = '#/goals';
  });

  it('collapses linked tasks to 8 with show-all (BC-VI-024)', async () => {
    const tasks = Array.from({ length: 20 }, (_, i) => ({
      id: `task-${i}`,
      title: `Task ${i}`,
      state: 'ACT',
      disposition: null,
      priority: null,
      type: null,
      planKey: null,
    }));
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Many tasks',
        description: null,
        status: 'open',
        horizon: null,
        metrics: null,
        tasks,
        taskCount: 20, tasksDone: 0, progress: 0,
      }],
      malformed: [],
    } as never);
    const user = userEvent.setup();
    render(<GoalsView />);

    expect(await screen.findByText('Task 0')).toBeInTheDocument();
    expect(screen.getByText('Task 7')).toBeInTheDocument();
    expect(screen.queryByText('Task 8')).toBeNull();

    const showAll = screen.getByRole('button', { name: /Show all tasks \(\+12\)/ });
    // Unified visible-focus pattern (660): raw buttons carry outline-2.
    expect(showAll.className).toContain('focus-visible:outline-2');
    expect(showAll.className).toContain('focus-visible:outline-ring');
    await user.click(showAll);
    expect(screen.getByText('Task 19')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText('Task 19')).toBeNull();
  });

  it('warns when the goals read window is truncated (BC-VI-008)', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [], malformed: [], truncated: true, tail: 1000,
    });
    render(<GoalsView />);

    expect(await screen.findByText(/Read window truncated/))
      .toBeInTheDocument();
  });

  // 342: Goal.status carries the nine core GOAL_STATUSES literals
  // (src/core/worklog.mjs) and every visible status has a deliberate
  // STATUS_TONE — the six V2 statuses must not fall through to the
  // neutral fallback. Expected tone per status (house vocabulary in
  // lib/tones.ts): legacy open=info/achieved=ok/dropped=neutral stay;
  // proposed/active=info (live set, cf. rule proposed / plan active),
  // at-risk/verifying/stalled=warn (risk / pending outcome / STALL),
  // abandoned=err (ABANDON precedent). Typed as Goal[] so the nine
  // literals are checked against Goal['status'] by tsc, not cast away.
  it('tones all nine goal statuses deliberately (342)', async () => {
    const statuses = [
      'open', 'achieved', 'dropped', 'proposed', 'active', 'at-risk',
      'verifying', 'stalled', 'abandoned',
    ] as const;
    const goals: Goal[] = statuses.map((status, i) => ({
      id: `00000000-0000-4000-8000-00000000000${i}`,
      title: `Goal ${status}`,
      description: null,
      status,
      horizon: null,
      metrics: null,
      tasks: [],
      taskCount: 0,
      tasksDone: 0,
      progress: null,
    }));
    vi.spyOn(api, 'goals').mockResolvedValue({ goals, malformed: [] });
    render(<GoalsView />);

    const label: Record<(typeof statuses)[number], string> = {
      open: 'Open',
      achieved: 'Achieved',
      dropped: 'Dropped',
      proposed: 'Proposed',
      active: 'Active',
      'at-risk': 'At risk',
      verifying: 'Verifying',
      stalled: 'Stalled',
      abandoned: 'Abandoned',
    };
    // Badge-class fragment per deliberate tone (tones.ts TONES[*].badge).
    const fragment: Record<(typeof statuses)[number], string> = {
      open: 'text-primary',
      achieved: 'text-ok',
      dropped: 'text-muted-foreground',
      proposed: 'text-primary',
      active: 'text-primary',
      'at-risk': 'text-warn',
      verifying: 'text-warn',
      stalled: 'text-warn',
      abandoned: 'text-err',
    };
    const toned: Record<string, boolean> = {};
    for (const status of statuses) {
      const badge = await screen.findByText(label[status]);
      toned[status] = badge.className.includes(fragment[status]);
    }
    expect(toned).toEqual({
      open: true,
      achieved: true,
      dropped: true,
      proposed: true,
      active: true,
      'at-risk': true,
      verifying: true,
      stalled: true,
      abandoned: true,
    });
  });

  // 523(2): the linked-tasks toggle exposes aria-expanded and each goal
  // collapses/expands independently of the others.
  it('exposes aria-expanded and collapses goals independently (523)', async () => {
    const makeTasks = (prefix: string) => Array.from({ length: 12 }, (_, i) => ({
      id: `${prefix}-${i}`,
      title: `${prefix} task ${i}`,
      state: 'ACT',
      disposition: null,
      priority: null,
      type: null,
      planKey: null,
    }));
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          title: 'Alpha goal',
          description: null,
          status: 'open',
          horizon: null,
          metrics: null,
          tasks: makeTasks('Alpha'),
          taskCount: 12, tasksDone: 0, progress: 0,
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          title: 'Beta goal',
          description: null,
          status: 'open',
          horizon: null,
          metrics: null,
          tasks: makeTasks('Beta'),
          taskCount: 12, tasksDone: 0, progress: 0,
        },
      ],
      malformed: [],
    } as never);
    const user = userEvent.setup();
    render(<GoalsView />);

    const alphaCard = (await screen.findByText('Alpha goal'))
      .closest('[data-slot="card"]') as HTMLElement;
    const betaCard = (await screen.findByText('Beta goal'))
      .closest('[data-slot="card"]') as HTMLElement;
    const alphaToggle = () => within(alphaCard)
      .getByRole('button', { name: /Show (?:all tasks|fewer)/ });
    const betaToggle = () => within(betaCard)
      .getByRole('button', { name: /Show (?:all tasks|fewer)/ });

    // Both start collapsed: aria-expanded=false, tasks past 8 hidden.
    expect(alphaToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(betaToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Alpha task 11')).toBeNull();
    expect(screen.queryByText('Beta task 11')).toBeNull();

    // Expanding Alpha leaves Beta untouched.
    await user.click(alphaToggle());
    expect(alphaToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Alpha task 11')).toBeInTheDocument();
    expect(betaToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Beta task 11')).toBeNull();

    // Expanding Beta leaves Alpha expanded.
    await user.click(betaToggle());
    expect(betaToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Beta task 11')).toBeInTheDocument();
    expect(alphaToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Alpha task 11')).toBeInTheDocument();

    // Collapsing Alpha leaves Beta expanded.
    await user.click(alphaToggle());
    expect(alphaToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Alpha task 11')).toBeNull();
    expect(betaToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Beta task 11')).toBeInTheDocument();
  });
});

// W-09: Spanish UI carries no English current-value literal or raw keys.
describe('GoalsView Spanish terminology (W-09)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('es', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the localized current-value label in Spanish', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [{
        id: '22222222-2222-4222-8222-222222222222',
        title: 'Meta V2',
        description: null,
        status: 'open',
        horizon: null,
        metrics: null,
        successMetrics: [
          { name: 'teams', operator: 'gte', target: 10, current: 4 },
        ],
        tasks: [],
        taskCount: 0, tasksDone: 0, progress: null,
      }],
      malformed: [],
    } as never);
    render(<GoalsView />);

    expect(await screen.findByText('teams gte 10 (actual: 4)'))
      .toBeInTheDocument();
    expect(screen.queryByText(/\(current:/)).toBeNull();
  });
});
