import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type JournalOperationSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { JournalView } from './JournalView';

const OPERATION_ID = 'c'.repeat(64);

const OPERATION: JournalOperationSummary = {
  operationId: OPERATION_ID,
  state: 'committed',
  intentDigest: 'd'.repeat(64),
  createdAt: '2026-01-01T00:00:00.000Z',
  eventCount: 2,
  sourceKinds: ['task'],
  recordIds: ['e'.repeat(64)],
  hasRecovery: false,
};

const MALFORMED = {
  file: 'journal/corrupt-op/intent.json',
  error: {
    code: 'JOURNAL_MALFORMED',
    message: 'stored journal operation is not valid JSON',
  },
};

function renderJournal() {
  return render(
    <TooltipProvider>
      <JournalView />
    </TooltipProvider>,
  );
}

describe('JournalView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the empty state plus the malformed note when only malformed entries exist', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [], malformed: [MALFORMED], truncated: false,
    });
    renderJournal();

    expect(await screen.findByText(/1 malformed entries \(surfaced, not dropped\)/))
      .toBeInTheDocument();
    expect(
      screen.getByText('journal/corrupt-op/intent.json: JOURNAL_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.getByText('No journal operations.')).toBeInTheDocument();
    expect(document.querySelector('table')).toBeNull();
  });

  it('paginates via Load more, dedupes repeated operations, and requests the next offset', async () => {
    const op = (operationId: string): JournalOperationSummary => ({
      ...OPERATION,
      operationId,
    });
    const op2 = op('a'.repeat(64));
    const op3 = op('b'.repeat(64));
    const spy = vi.spyOn(api, 'journalOperations')
      .mockImplementation(async (_limit?: number, offset?: number) =>
        offset === 0
          ? { operations: [OPERATION, op2], malformed: [], truncated: true }
          : { operations: [op3, OPERATION], malformed: [], truncated: false });
    const user = userEvent.setup();
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByText(op2.operationId.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load more \(2\)/ }))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText(op3.operationId.slice(0, 8)))
      .toBeInTheDocument();
    // Duplicate OPERATION from page 2 must not render twice.
    expect(screen.getAllByText(OPERATION_ID.slice(0, 8))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1]).toEqual([200, 200]);
  });

  it('shows valid operations and the malformed note together in the mixed case', async () => {
    vi.spyOn(api, 'journalOperations').mockResolvedValue({
      operations: [OPERATION], malformed: [MALFORMED], truncated: false,
    });
    renderJournal();

    expect(await screen.findByText(OPERATION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(
      screen.getByText('journal/corrupt-op/intent.json: JOURNAL_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No journal operations.'))
      .not.toBeInTheDocument();
  });
});
