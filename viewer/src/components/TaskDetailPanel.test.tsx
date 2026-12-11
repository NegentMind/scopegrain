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
});
