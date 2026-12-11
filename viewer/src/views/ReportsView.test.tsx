import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type MalformedEntry,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ReportsView } from './ReportsView';

const MALFORMED: MalformedEntry = {
  file: 'broken-status.json',
  error: { code: 'INVALID_JSON', message: 'report file is not valid JSON' },
};

function renderReports() {
  return render(
    <TooltipProvider>
      <ReportsView />
    </TooltipProvider>,
  );
}

describe('ReportsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the empty state plus the malformed note when only malformed reports exist', async () => {
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: [], malformed: [MALFORMED], truncated: false,
    });
    renderReports();

    expect(await screen.findByText('No saved reports'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-status.json: INVALID_JSON'))
      .toBeInTheDocument();
  });

  it('shows malformed alongside valid reports without the empty state', async () => {
    vi.spyOn(api, 'reports').mockResolvedValue({
      reports: ['2026-01-01T00-00-00-status.json'],
      malformed: [MALFORMED],
      truncated: false,
    });
    renderReports();

    expect(await screen.findByText('2026-01-01T00-00-00-status.json'))
      .toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-status.json: INVALID_JSON'))
      .toBeInTheDocument();
    expect(screen.queryByText('No saved reports'))
      .not.toBeInTheDocument();
  });
});
