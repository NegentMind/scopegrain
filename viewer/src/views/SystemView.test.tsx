import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { api, type VerifyResponse, type WorkspaceSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { SystemView } from './SystemView';

// BC-VI-006 (viewer side of VW-SYS-014): when the verify payload carries a
// `malformed` array, the verify section surfaces it as file: code next to
// the honest empty state instead of dropping it. VerifyResponse.malformed
// is typed in api.ts (366 (5) removed the stale defensive cast).
describe('SystemView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    // The project-config section mounts with the view; keep it inert here
    // (its own behavior is covered by ProjectConfigEditor.test.tsx).
    vi.spyOn(api, 'config').mockResolvedValue({
      config: {
        path: '.scopegrain/config.json', digest: 'a'.repeat(64),
        writable: false, fields: [], excluded: [],
      },
    });
    // Same for the global user-config section (covered in
    // GlobalConfigEditor.test.tsx).
    vi.spyOn(api, 'globalConfig').mockResolvedValue({
      globalConfig: {
        path: '~/.config/scopegrain/config.json', source: 'default',
        available: true, exists: false, digest: 'b'.repeat(64),
        writable: false, fields: [], excluded: [],
      },
    });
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
    const verifyPayload: VerifyResponse = {
      store: 'verify-store.json',
      commands: [],
      truncated: false,
      malformed: [
        {
          file: 'verify-store.json',
          error: { code: 'INVALID_ENTRY', message: 'bad entry' },
        },
      ],
    };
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
      screen.getByText('verify-store.json: INVALID_ENTRY bad entry'),
    ).toBeInTheDocument();
  });

  it('annotates the pending count when it is one bounded page (BC-VI-008)', async () => {
    vi.spyOn(api, 'vantadb').mockResolvedValue({
      vantadb: {
        configured: true,
        config: {
          backendId: 'vantadb', version: '1.2.3',
          binaryPath: '/bin/vantadb', storagePath: '/data/vantadb',
        },
        binaryPresent: true,
        storagePresent: true,
        pendingCommittedEvents: 500,
        pendingCommittedEventsCap: 500,
        pendingTruncated: true,
      },
    });
    vi.spyOn(api, 'workflow').mockResolvedValue({
      workflow: {
        schemaVersion: 1,
        initial: 'PLAN',
        transitions: { PLAN: ['ACT'], ACT: ['CLOSE'], CLOSE: [] },
        actions: {},
      },
    });
    vi.spyOn(api, 'verify').mockResolvedValue({
      store: 'verify-store.json', commands: [], truncated: false,
      malformed: [],
    });
    vi.spyOn(api, 'workspace').mockResolvedValue({
      project: {
        name: 'scopegrain', configPath: '.scopegrain/config.json',
        methodology: 'organic-sdd', locale: 'en', hosts: ['devin'],
        paths: {},
      },
      workspace: null,
      counts: {
        tasks: 0, tasksByState: {}, malformedTasks: 0, plans: 0,
        artifacts: {}, captures: 0, journalOperations: 0,
      },
    } as unknown as WorkspaceSummary);

    render(<SystemView />);

    expect(await screen.findByText(/pending events: 500\+/))
      .toBeInTheDocument();
    expect(screen.getByText(/more may exist beyond the cap \(500\)/))
      .toBeInTheDocument();
  });

  it('degrades only the VantDB section when its endpoint fails (BC-VD-001)', async () => {
    vi.spyOn(api, 'vantadb').mockRejectedValue(new Error('vantadb down'));
    // The data editor shares this view: keep its stores resolved so the only
    // degraded section under test is VantaDB.
    vi.spyOn(api, 'notes').mockResolvedValue({
      notes: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false, scanTruncated: false,
    });
    vi.spyOn(api, 'data').mockResolvedValue({
      data: { writable: false, fields: [], excluded: [] },
    });
    vi.spyOn(api, 'writeToken').mockResolvedValue({ writeToken: 'test-token' });
    vi.spyOn(api, 'workflow').mockResolvedValue({
      workflow: {
        schemaVersion: 1,
        initial: 'PLAN',
        transitions: { PLAN: ['ACT'], ACT: ['CLOSE'], CLOSE: [] },
        actions: {},
      },
    });
    vi.spyOn(api, 'verify').mockResolvedValue({
      store: 'verify-store.json', commands: [], truncated: false,
    });
    vi.spyOn(api, 'workspace').mockResolvedValue({
      project: {
        name: 'scopegrain', configPath: '.scopegrain/config.json',
        methodology: 'organic-sdd', locale: 'en', hosts: ['devin'],
        paths: {},
      },
      workspace: null,
      counts: {
        tasks: 0, tasksByState: {}, malformedTasks: 0, plans: 0,
        artifacts: {}, captures: 0, journalOperations: 0,
      },
    } as unknown as WorkspaceSummary);

    render(<SystemView />);

    expect(await screen.findByText('vantadb down')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /retry/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('For the human operator')).toBeInTheDocument();
    expect(screen.getByText('Lifecycle')).toBeInTheDocument();
    expect(await screen.findByText('Global configuration')).toBeInTheDocument();
    expect(screen.getByText('Verified commands')).toBeInTheDocument();
    expect(
      screen.getByText('No verified commands registered.'),
    ).toBeInTheDocument();
  });
});
