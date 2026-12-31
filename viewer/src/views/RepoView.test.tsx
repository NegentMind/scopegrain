import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, ApiError, type RepoStatus } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { RepoView } from './RepoView';

const STATUS: RepoStatus = {
  available: true,
  repo: { nameWithOwner: 'NegentMind/scopegrain', defaultBranch: 'develop' },
  pullRequests: [{
    number: 12, title: 'Add the repo view', state: 'OPEN', isDraft: true,
    author: 'ness-e', headRefName: 'sg/repoview', baseRefName: 'develop',
    updatedAt: '2026-12-20T10:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/pull/12',
  }],
  issues: [{
    number: 31, title: 'Viewer: repo status', state: 'OPEN',
    labels: ['viewer', 'f1'], author: 'ness-e',
    updatedAt: '2026-12-19T12:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/issues/31',
  }],
  workflowRuns: [{
    databaseId: 901, name: 'tests', workflowName: 'CI', status: 'completed',
    conclusion: 'failure', headBranch: 'sg/repoview', event: 'pull_request',
    createdAt: '2026-12-20T11:00:00Z',
    url: 'https://github.com/NegentMind/scopegrain/actions/runs/901',
  }],
  aggregate: {
    prsOpen: 1, issuesOpen: 1, runsFailing: 1, runsInProgress: 0,
    lastRun: {
      databaseId: 901, name: 'tests', workflowName: 'CI', status: 'completed',
      conclusion: 'failure', headBranch: 'sg/repoview', event: 'pull_request',
      createdAt: '2026-12-20T11:00:00Z',
      url: 'https://github.com/NegentMind/scopegrain/actions/runs/901',
    },
    limit: 30,
  },
  errors: [],
};

function renderRepo() {
  return render(
    <TooltipProvider>
      <RepoView />
    </TooltipProvider>,
  );
}

describe('RepoView', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders the repo summary, PRs, issues and workflow runs', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue(STATUS);
    renderRepo();

    expect(await screen.findByText('NegentMind/scopegrain')).toBeInTheDocument();
    // Experimental view declares its status and config opt-in.
    expect(screen.getByRole('note')).toHaveTextContent(/Experimental view/);
    expect(screen.getByRole('note')).toHaveTextContent(/experimental\.viewer\.repo/);
    expect(screen.getByText(/default branch/)).toHaveTextContent('develop');
    // Aggregate tiles (labels) and the loaded-window declaration.
    expect(screen.getByText('open PRs')).toBeInTheDocument();
    expect(screen.getByText('open issues')).toBeInTheDocument();
    expect(screen.getByText('failing runs')).toBeInTheDocument();
    expect(screen.getByText(/Counts cover the first 30 entries/))
      .toBeInTheDocument();
    // Sections.
    expect(screen.getByText('Add the repo view')).toBeInTheDocument();
    expect(screen.getByText('Viewer: repo status')).toBeInTheDocument();
    expect(screen.getByText('viewer')).toBeInTheDocument();
    // CI appears twice: once as the aggregate's last run, once in the table.
    expect(screen.getAllByText('CI')).toHaveLength(2);
    expect(screen.getByText('draft')).toBeInTheDocument();
    const failures = screen.getAllByText('failure');
    expect(failures).toHaveLength(2);
    for (const failure of failures) {
      expect(failure.closest('[data-slot="badge"]')).not.toBeNull();
    }
  });

  it('opens every external link in a new tab with rel noopener', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue(STATUS);
    renderRepo();

    const links = await screen.findAllByRole('link', { name: /Open on GitHub/ });
    expect(links.length).toBe(3);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(link.getAttribute('href')).toMatch(/^https:\/\/github\.com\//);
    }
  });

  it('declares each empty section without hiding the summary', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue({
      ...STATUS, pullRequests: [], issues: [], workflowRuns: [],
      aggregate: { ...STATUS.aggregate, lastRun: null },
    });
    renderRepo();

    expect(await screen.findByText('NegentMind/scopegrain')).toBeInTheDocument();
    expect(screen.getByText('No pull requests in the loaded window.'))
      .toBeInTheDocument();
    expect(screen.getByText('No issues in the loaded window.'))
      .toBeInTheDocument();
    expect(screen.getByText('No workflow runs in the loaded window.'))
      .toBeInTheDocument();
    expect(screen.queryByText('Last run')).not.toBeInTheDocument();
  });

  it('shows the gh-unavailable state with its declared code', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue({
      available: false, repo: null, pullRequests: [], issues: [],
      workflowRuns: [],
      aggregate: {
        prsOpen: 0, issuesOpen: 0, runsFailing: 0, runsInProgress: 0,
        lastRun: null, limit: 30,
      },
      errors: [{
        code: 'GH_NOT_AVAILABLE',
        detail: 'the gh CLI was not found on PATH',
      }],
    });
    renderRepo();

    expect(await screen.findByText('The GitHub CLI (gh) is not available'))
      .toBeInTheDocument();
    expect(screen.getByText('GH_NOT_AVAILABLE')).toBeInTheDocument();
    expect(screen.getByText(/gh auth login/)).toBeInTheDocument();
  });

  it('surfaces declared section errors next to the data', async () => {
    vi.spyOn(api, 'repo').mockResolvedValue({
      ...STATUS,
      issues: [],
      errors: [{
        code: 'GH_ISSUE_LIST_FAILED', detail: 'issue list: gh auth login required',
      }],
    });
    renderRepo();

    expect(await screen.findByText('GH_ISSUE_LIST_FAILED')).toBeInTheDocument();
    expect(screen.getByText(/gh auth login required/)).toBeInTheDocument();
    expect(screen.getByText('Add the repo view')).toBeInTheDocument();
  });

  it('renders the error state and retries through the reload button', async () => {
    const spy = vi.spyOn(api, 'repo')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'boom'))
      .mockResolvedValue(STATUS);
    const user = userEvent.setup();
    renderRepo();

    expect(await screen.findByText(/INTERNAL_ERROR/)).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry request' }));

    expect(await screen.findByText('NegentMind/scopegrain')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
