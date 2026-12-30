import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { api, type Health, type WorkspaceSummary } from './lib/api';
import { clearApiCache } from './lib/useApi';
import { setLocale } from './lib/i18n';
import App from './App';

// 872 (W-07): the shell and the active view mount the same shared
// queries; one GET each for /api/workspace and /api/approvals per view.
vi.mock('@/views/WorkspaceView', async () => {
  const { useApi: useSharedApi } = await import('./lib/useApi');
  const { api: client } = await import('./lib/api');
  return {
    WorkspaceView: function FakeWorkspaceView() {
      useSharedApi(() => client.workspace(), [], 'workspace');
      useSharedApi(() => client.approvals(), [], 'approvals');
      return <div>workspace-view-content</div>;
    },
  };
});

const HEALTH_OK: Health = {
  status: 'ok',
  api: 'scopegrain',
  schemaVersion: 1,
  serverTime: '2026-01-01T00:00:00.000Z',
};

const WORKSPACE_STUB: WorkspaceSummary = {
  project: {
    name: 'scopegrain',
    configPath: '.scopegrain/config.json',
    methodology: 'manual',
    locale: 'en',
    hosts: [],
    paths: {},
  },
  workspace: null,
  counts: {
    tasks: 0,
    tasksByState: {},
    malformedTasks: 0,
    plans: 0,
    artifacts: {},
    captures: 0,
    journalOperations: 0,
  },
};

describe('App shell shared queries (872)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'health').mockResolvedValue(HEALTH_OK);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('fetches workspace and approvals once across shell and view', async () => {
    const workspaceSpy = vi.spyOn(api, 'workspace')
      .mockResolvedValue(WORKSPACE_STUB);
    const approvalsSpy = vi.spyOn(api, 'approvals').mockResolvedValue({
      approvals: [], malformed: [], truncated: false,
    });
    render(<App />);

    expect(await screen.findByText('workspace-view-content'))
      .toBeInTheDocument();
    await waitFor(() => {
      expect(workspaceSpy).toHaveBeenCalledTimes(1);
      expect(approvalsSpy).toHaveBeenCalledTimes(1);
    });
  });
});
