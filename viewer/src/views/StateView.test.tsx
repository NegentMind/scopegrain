import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { api } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { StateView } from './StateView';

// BC-VI-006: checklist malformed entries surface as file: code via the
// common MalformedNote; zero valid checklists plus malformed still shows
// the honest empty box next to the note.
describe('StateView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'activeTask').mockResolvedValue({ task: null, source: null });
    vi.spyOn(api, 'constitution').mockResolvedValue({ constitution: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the empty box plus file: code when no checklist parsed', async () => {
    vi.spyOn(api, 'checklists').mockResolvedValue({
      checklists: [],
      malformed: [
        {
          file: '.scopegrain/tasks/T-1/checklist.json',
          error: { code: 'INVALID_JSON', message: 'parse failed' },
        },
      ],
      truncated: false,
    });
    render(<StateView />);

    expect(
      await screen.findByText('No checklists recorded.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('.scopegrain/tasks/T-1/checklist.json: INVALID_JSON'),
    ).toBeInTheDocument();
  });
});
