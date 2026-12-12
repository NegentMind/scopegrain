import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type TaskDetail } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { TaskDetailPanel } from './TaskDetailPanel';

const DETAIL = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  schemaVersion: 1,
  title: 'Panel fixture',
  contract: 'contract text',
  contractTruncated: true,
  authorContext: 'tester',
  authorContextTruncated: true,
  scope: [],
  state: 'ACT',
  revision: 1,
  verification: null,
  review: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  history: [],
  titleTruncated: true,
  steps: [
    { name: 'First step', status: 'done' },
    { name: 'Second step', status: 'skipped' },
    { name: 'Third step', status: 'pending' },
    { name: 'Mystery step', status: 'blocked' },
  ],
} as unknown as TaskDetail;

describe('TaskDetailPanel step status (not color alone)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'taskDoc').mockResolvedValue(
      { doc: '' } as unknown as Awaited<ReturnType<typeof api.taskDoc>>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders full history transitions, meta fields, verifyRun and derived fields (BC-VI-016)', () => {
    const task = {
      ...DETAIL,
      scope: ['src/a.ts'],
      verification: {
        schemaVersion: 2,
        checks: [{
          command: 'npm test', cwd: '.', status: 'pass', evidence: 'ok',
          verifyRun: {
            runId: 'run-1', commandId: 'cmd-1',
            operationId: 'op-1234567890', eventId: 'ev-1234567890',
            sourceHash: 'f'.repeat(64),
          },
        }],
        coverage: [],
      },
      review: { schemaVersion: 2, verdict: 'approve' },
      history: [
        {
          at: '2026-01-01T00:00:00.000Z', event: 'created',
          state: 'PLAN', revision: 0,
        },
        {
          at: '2026-01-02T00:00:00.000Z', event: 'transition',
          from: 'PLAN', to: 'ACT', revision: 1, runId: 'run-abc',
        },
        {
          at: '2026-01-03T00:00:00.000Z', event: 'transition',
          from: 'STALL', to: 'PLAN', revision: 2, runId: 'run-stall',
          stallClearance: { by: 'owner-ana', reason: 'unblocked' },
        },
        {
          at: '2026-01-04T00:00:00.000Z', event: 'meta-update',
          fields: ['title', 'priority'], revision: 3, runId: 'run-def',
        },
        {
          at: '2026-01-05T00:00:00.000Z', event: 'evidence-repair',
          fields: ['verification'], actor: 'owner-ana',
          reason: 'stale evidence', revision: 4, runId: 'run-ghi',
        },
      ],
    } as unknown as TaskDetail;
    render(
      <TooltipProvider>
        <TaskDetailPanel task={task} onSelect={() => {}} />
      </TooltipProvider>,
    );

    // Transition renders from -> to (both state badges), not just event.
    expect(screen.getAllByText('To do').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/→/).length).toBeGreaterThan(0);
    // Meta-update and repair fields/actor/reason survive.
    expect(screen.getByText(/fields: title, priority/)).toBeInTheDocument();
    expect(screen.getByText(/fields: verification/)).toBeInTheDocument();
    expect(screen.getAllByText(/owner-ana/).length).toBeGreaterThan(1);
    expect(screen.getByText(/stale evidence/)).toBeInTheDocument();
    expect(screen.getByText(/stallClearance: owner-ana — unblocked/))
      .toBeInTheDocument();
    expect(screen.getByText(/runId: run-abc/)).toBeInTheDocument();
    // verifyRun rendered complete.
    expect(screen.getByText(/operationId: op-1234567890/))
      .toBeInTheDocument();
    expect(screen.getByText(/eventId: ev-1234567890/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp('f'.repeat(64)))).toBeInTheDocument();
    // Derived counts shown from the real lists.
    expect(screen.getByText('scopeCount')).toBeInTheDocument();
    // schemaVersion surfaces for both verification and review.
    expect(screen.getAllByText(/schemaVersion/).length).toBeGreaterThan(0);
    // cwd '.' (project root) is shown, not suppressed.
    expect(screen.getByText('@.')).toBeInTheDocument();
  });

  it('announces each step status in text and renders a distinct icon', () => {
    render(
      <TooltipProvider>
        <TaskDetailPanel task={DETAIL} onSelect={() => {}} />
      </TooltipProvider>,
    );

    // SR-only status word is bound to its own row, before the step name;
    // an unknown status falls back to the raw word instead of silence.
    const expected: Array<[string, string]> = [
      ['First step', '(done)'],
      ['Second step', '(skipped)'],
      ['Third step', '(pending)'],
      ['Mystery step', '(blocked)'],
    ];
    const iconShapes = new Set<string>();
    for (const [name, word] of expected) {
      const row = screen.getByText(name).closest('li');
      expect(row).not.toBeNull();
      expect(within(row as HTMLElement).getByText(word)).toBeInTheDocument();
      const svg = row?.querySelector('svg');
      expect(svg).not.toBeNull();
      iconShapes.add(svg?.innerHTML ?? '');
    }
    // done/skipped/pending have distinct shapes; the unknown-status
    // fallback may share the neutral shape with one of them.
    expect(iconShapes.size).toBeGreaterThanOrEqual(3);
  });

  it('marks truncated title, contract and author context (BC-VD-006)', () => {
    render(
      <TooltipProvider>
        <TaskDetailPanel task={DETAIL} onSelect={() => {}} />
      </TooltipProvider>,
    );
    // One notice per truncated field: title (inline), contract, author.
    expect(screen.getAllByText(/truncated by API/)).toHaveLength(3);
  });

  it('shows no truncation notices when every flag is false (BC-VD-006 negative)', () => {
    const whole = {
      ...DETAIL,
      titleTruncated: false,
      contractTruncated: false,
      authorContextTruncated: false,
    } as unknown as TaskDetail;
    render(
      <TooltipProvider>
        <TaskDetailPanel task={whole} onSelect={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.queryByText(/truncated by API/)).toBeNull();
  });

  it('renders the V3 execution contract without local casts (BC-VD-013)', () => {
    const v3 = {
      ...DETAIL,
      agentRole: 'implementer',
      allowedTools: ['edit', 'shell'],
      requiredCapabilities: ['testing'],
      modelTier: 'standard',
      executionType: 'atomic',
      sideEffects: 'reversible',
      dataClassification: 'internal',
      contextInheritance: 'summary',
      expectedOutputs: [{ path: 'src/x.ts', mustExist: true, mustBeNonEmpty: true }],
      directives: ['keep changes small'],
      sharedContext: { ticket: 'BC-1' },
      outputContract: 'report summary',
      reviewRubric: 'correctness first',
      fallback: { onFail: 'stall', note: 'retry once' },
      budget: { turns: 3 },
      verification: {
        checks: [
          {
            command: 'npm test',
            cwd: 'packages/api',
            status: 'pass',
            evidence: 'ok',
            verifyRun: {
              runId: '33333333-3333-4333-8333-333333333333',
              commandId: 'vc0123456789ab',
              operationId: '44444444-4444-4444-8444-444444444444',
              eventId: '55555555-5555-4555-8555-555555555555',
              sourceHash: 'f'.repeat(64),
            },
          },
        ],
        coverage: [
          { requirementId: 'REQ-1', scenarioId: 'SC-1', checkIndexes: [0] },
        ],
        outcomeEvidenceId: '12345678-1234-4234-8234-123456789abc',
      },
      review: {
        schemaVersion: 2,
        mode: 'fresh',
        verdict: 'approve',
        reviewer: 'rev-1',
        authorContext: 'tester',
        reviewerContext: 'reviewer-ctx',
        authorContextId: '11111111-1111-4111-8111-111111111111',
        reviewerContextId: '22222222-2222-4222-8222-222222222222',
      },
      analysis: {
        blastRadius: 'contained',
        invariants: ['no public API break'],
        novelKey: 'novel-value',
        nested: { a: 1 },
      },
    } as unknown as TaskDetail;
    render(
      <TooltipProvider>
        <TaskDetailPanel task={v3} onSelect={() => {}} />
      </TooltipProvider>,
    );

    // Execution & capabilities section: every V3 field surfaces.
    expect(screen.getByText('Execution & capabilities')).toBeInTheDocument();
    expect(screen.getByText('implementer')).toBeInTheDocument();
    expect(screen.getByText('edit, shell')).toBeInTheDocument();
    expect(screen.getByText('testing')).toBeInTheDocument();
    expect(screen.getByText('standard')).toBeInTheDocument();
    expect(screen.getByText('atomic')).toBeInTheDocument();
    expect(screen.getByText('reversible')).toBeInTheDocument();
    expect(screen.getByText('internal')).toBeInTheDocument();
    expect(screen.getByText('summary')).toBeInTheDocument();
    expect(screen.getByText(/src\/x\.ts/)).toBeInTheDocument();
    expect(screen.getByText(/\(mustExist\)/)).toBeInTheDocument();
    expect(screen.getByText(/\(mustBeNonEmpty\)/)).toBeInTheDocument();
    expect(screen.getByText('keep changes small')).toBeInTheDocument();
    expect(screen.getByText(/ticket: BC-1/)).toBeInTheDocument();
    expect(screen.getByText('report summary')).toBeInTheDocument();
    expect(screen.getByText('correctness first')).toBeInTheDocument();
    expect(screen.getByText(/stall — retry once/)).toBeInTheDocument();
    expect(screen.getByText(/"turns": 3/)).toBeInTheDocument();
    // Verification coverage + outcome evidence binding.
    expect(screen.getByText(/REQ-1\/SC-1.*\[0\]/)).toBeInTheDocument();
    expect(screen.getByText(/@packages\/api/)).toBeInTheDocument();
    expect(screen.getByText(/verifyRun: vc0123456789ab/)).toBeInTheDocument();
    expect(screen.getByText(/12345678-1234-4234-8234-123456789abc/))
      .toBeInTheDocument();
    // Review context fields (author appears in its own field and review).
    expect(screen.getByText('rev-1')).toBeInTheDocument();
    expect(screen.getByText('reviewer-ctx')).toBeInTheDocument();
    expect(screen.getAllByText('tester')).toHaveLength(2);
    expect(screen.getByText(
      '11111111-1111-4111-8111-111111111111')).toBeInTheDocument();
    expect(screen.getByText(
      '22222222-2222-4222-8222-222222222222')).toBeInTheDocument();
    expect(screen.getByText('no public API break')).toBeInTheDocument();
    // Unknown analysis keys are rendered (skew-defensive), not dropped.
    expect(screen.getByText('novel-value')).toBeInTheDocument();
    expect(screen.getByText(/"a":1/)).toBeInTheDocument();
    // Created timestamp is labeled in the context field.
    expect(screen.getByText('Created')).toBeInTheDocument();
    expect(screen.getByText('Updated')).toBeInTheDocument();
  });

  it('renders string-form uncertainty defensively (BC-VD-013)', () => {
    const legacy = {
      ...DETAIL,
      uncertainty: 'unknown territory',
    } as unknown as TaskDetail;
    render(
      <TooltipProvider>
        <TaskDetailPanel task={legacy} onSelect={() => {}} />
      </TooltipProvider>,
    );
    expect(screen.getByText(/unknown territory/)).toBeInTheDocument();
  });

  it('names the document collapsible trigger after its section heading (660)', async () => {
    vi.mocked(api.taskDoc).mockResolvedValue({
      doc: '# Hello',
      bytes: 1677,
      updatedAt: '2026-01-01T00:00:00.000Z',
      docTruncated: false,
    } as unknown as Awaited<ReturnType<typeof api.taskDoc>>);
    render(
      <TooltipProvider>
        <TaskDetailPanel task={DETAIL} onSelect={() => {}} />
      </TooltipProvider>,
    );

    // Accessible name is the section heading (tasks.doc), never the
    // cryptic visible "1677 B · date" metadata.
    const trigger = await screen.findByRole('button', { name: 'Task file' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger.textContent).toContain('1677 B');
    // 681: visible focus of the house pattern (DocListItem / raw buttons
    // unified in 660), without disturbing the name or aria-expanded.
    expect(trigger.className).toContain('focus-visible:outline-2');
    expect(trigger.className).toContain('focus-visible:outline-ring');
  });
});

// 519 (BC-VI-021 residual P3-1): the methodology Field title reached the
// visible heading and the section aria-label (via Field) with the
// hardcoded English fragment ' — methodology' even under locale es.
describe('TaskDetailPanel methodology title locale (519)', () => {
  const WITH_METHODOLOGY = {
    ...DETAIL,
    methodology: { request: 'methodology request text' },
  } as unknown as TaskDetail;

  beforeEach(() => {
    clearApiCache();
    vi.spyOn(api, 'taskDoc').mockResolvedValue(
      { doc: '' } as unknown as Awaited<ReturnType<typeof api.taskDoc>>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
    setLocale('en', { persist: false });
  });

  it('renders the methodology title in Spanish with locale es, never in English', () => {
    setLocale('es', { persist: false });
    const { container } = render(
      <TooltipProvider>
        <TaskDetailPanel task={WITH_METHODOLOGY} onSelect={() => {}} />
      </TooltipProvider>,
    );
    expect(
      container.querySelector('section[aria-label="Contexto de la tarea — metodología"]'),
    ).not.toBeNull();
    expect(screen.getByText('Contexto de la tarea — metodología'))
      .toBeInTheDocument();
    expect(screen.queryByText(/— methodology/)).toBeNull();
    expect(container.querySelector('[aria-label="Task context — methodology"]'))
      .toBeNull();
  });

  it('keeps the methodology title in English with locale en', () => {
    setLocale('en', { persist: false });
    const { container } = render(
      <TooltipProvider>
        <TaskDetailPanel task={WITH_METHODOLOGY} onSelect={() => {}} />
      </TooltipProvider>,
    );
    expect(
      container.querySelector('section[aria-label="Task context — methodology"]'),
    ).not.toBeNull();
    expect(screen.getByText('Task context — methodology')).toBeInTheDocument();
  });
});
