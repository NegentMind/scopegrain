import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type SessionSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { SessionsView } from './SessionsView';

const SESSION_ID = 'a'.repeat(64);
const TASK_ID = 'b'.repeat(64);

const SESSION: SessionSummary = {
  id: SESSION_ID,
  taskId: TASK_ID,
  limit: 20,
  used: 3,
  revision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  events: 3,
};

const MALFORMED = {
  file: 'sessions/corrupt-session.json',
  error: {
    code: 'SESSION_MALFORMED',
    message: 'stored session is not valid JSON',
  },
};

function renderSessions() {
  return render(
    <TooltipProvider>
      <SessionsView />
    </TooltipProvider>,
  );
}

describe('SessionsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the honest empty state plus the malformed note when only malformed entries exist', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [], malformed: [MALFORMED], truncated: false,
    });
    renderSessions();

    expect(await screen.findByText('No sessions recorded.'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries \(surfaced, not dropped\)/))
      .toBeInTheDocument();
    expect(
      screen.getByText('sessions/corrupt-session.json: SESSION_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows valid sessions and the malformed note together in the mixed case', async () => {
    vi.spyOn(api, 'sessions').mockResolvedValue({
      sessions: [SESSION], malformed: [MALFORMED], truncated: false,
    });
    renderSessions();

    expect(await screen.findByText(SESSION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(
      screen.getByText('sessions/corrupt-session.json: SESSION_MALFORMED'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No sessions recorded.'))
      .not.toBeInTheDocument();
  });

  it('accumulates the next page on Load more without duplicates', async () => {
    const second: SessionSummary = { ...SESSION, id: 'c'.repeat(64) };
    const third: SessionSummary = { ...SESSION, id: 'd'.repeat(64) };
    vi.spyOn(api, 'sessions').mockImplementation(async (_limit, offset) =>
      (offset === 0
        ? { sessions: [SESSION, second], malformed: [], truncated: true }
        : { sessions: [third], malformed: [], truncated: false }));
    const user = userEvent.setup();
    renderSessions();

    expect(await screen.findByText(SESSION_ID.slice(0, 8)))
      .toBeInTheDocument();
    expect(screen.getByText('c'.repeat(8))).toBeInTheDocument();
    expect(screen.queryByText('d'.repeat(8))).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load more (2)' }));

    expect(await screen.findByText('d'.repeat(8))).toBeInTheDocument();
    expect(screen.getAllByText(SESSION_ID.slice(0, 8))).toHaveLength(1);
    expect(screen.getAllByText('c'.repeat(8))).toHaveLength(1);
    expect(screen.getAllByText('d'.repeat(8))).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /Load more/ }),
    ).not.toBeInTheDocument();
  });
});
