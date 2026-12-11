import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { api, type GoalList } from '@/lib/api';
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
      await screen.findByText('.scopegrain/goals.jsonl: PARSE_ERROR'),
    ).toBeInTheDocument();
  });

  it('warns when the goals read window is truncated (BC-VI-008)', async () => {
    vi.spyOn(api, 'goals').mockResolvedValue({
      goals: [], malformed: [], truncated: true, tail: 1000,
    });
    render(<GoalsView />);

    expect(await screen.findByText(/Read window truncated/))
      .toBeInTheDocument();
  });
});
