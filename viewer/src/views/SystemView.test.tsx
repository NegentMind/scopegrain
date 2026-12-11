import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { api, type VerifyResponse, type WorkspaceSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { SystemView } from './SystemView';

// BC-VI-006 (viewer side of VW-SYS-014): when the verify payload carries a
// `malformed` array (API second wave), the verify section surfaces it as
// file: code next to the honest empty state instead of dropping it. The
// cast mirrors the defensive read — VerifyResponse has no malformed field
// in api.ts yet.
describe('SystemView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('surfaces verify malformed as file: code beside the empty state', async () => {
    vi.spyOn(api, 'vantadb').mockResolvedValue({
      vantadb: { configured: false },
    });
    vi.spyOn(api, 'workflow').mockResolvedValue({
      workflow: {
        schemaVersion: 1,
        initial: 'PLAN',
        transitions: { PLAN: ['ACT'], ACT: ['CLOSE'], CLOSE: [] },
        actions: {},
      },
    });
    const verifyPayload = {
      store: 'verify-store.json',
      commands: [],
      truncated: false,
      malformed: [
        {
          file: 'verify-store.json',
          error: { code: 'INVALID_ENTRY', message: 'bad entry' },
        },
      ],
    } as unknown as VerifyResponse;
    vi.spyOn(api, 'verify').mockResolvedValue(verifyPayload);
    const workspacePayload = {
      project: {
        name: 'scopegrain',
        configPath: '.scopegrain/config.json',
        methodology: 'organic-sdd',
        locale: 'en',
        hosts: ['devin'],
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
    } as unknown as WorkspaceSummary;
    vi.spyOn(api, 'workspace').mockResolvedValue(workspacePayload);

    render(<SystemView />);

    expect(
      await screen.findByText('No verified commands registered.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('verify-store.json: INVALID_ENTRY'),
    ).toBeInTheDocument();
  });
});
