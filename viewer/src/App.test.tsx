import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type Health, type WorkspaceSummary } from './lib/api';
import { setLocale } from './lib/i18n';
import { setTheme } from './lib/theme';
import App from './App';

let throwInTasks = false;

vi.mock('@/views/WorkspaceView', () => ({
  WorkspaceView: () => <div>workspace-content</div>,
}));
vi.mock('@/views/TasksView', () => ({
  TasksView: () => {
    if (throwInTasks) throw new Error('tasks crash');
    return <div>tasks-content</div>;
  },
}));
vi.mock('@/views/PlansView', () => ({
  PlansView: () => <div>plans-content</div>,
}));
vi.mock('@/views/BoardView', () => ({
  BoardView: () => <div>board-content</div>,
}));
vi.mock('@/views/SystemView', () => ({
  SystemView: () => <div>system-content</div>,
}));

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

describe('App shell navigation', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    throwInTasks = false;
    setLocale('en', { persist: false });
    vi.spyOn(api, 'health').mockResolvedValue(HEALTH_OK);
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE_STUB);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setTheme('dark', { persist: false });
  });

  // The hash router adds a sync navigate() + re-render per tab switch;
  // five sequential userEvent clicks land just past the 5 s default.
  it('keeps a single section header when switching sidebar tabs repeatedly', { timeout: 15000 }, async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    const assertSingleHeader = (title: string) => {
      const headings = screen.getAllByRole('heading', { level: 2 });
      expect(headings).toHaveLength(1);
      expect(headings[0]).toHaveTextContent(title);
    };

    assertSingleHeader('Summary');

    const sequence = ['Tasks', 'Plans', 'System', 'Summary', 'Tasks'];
    for (const label of sequence) {
      await user.click(screen.getByRole('tab', { name: label }));
      assertSingleHeader(label);
    }

    const dupKeyErrors = errorSpy.mock.calls.filter((args: unknown[]) =>
      args.some((a: unknown) => typeof a === 'string' && a.includes('same key')),
    );
    expect(dupKeyErrors).toHaveLength(0);
  });

  it('moves focus to the view heading after activating a tab (BC-VD-002)', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    await user.click(screen.getByRole('tab', { name: 'Plans' }));

    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).toHaveTextContent('Plans');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('tab', { name: 'Plans' }))
      .toHaveAttribute('aria-current', 'page');
  });

  it('moves focus to the view heading after keyboard tab activation (BC-VD-002)', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    screen.getByRole('tab', { name: 'Tasks' }).focus();
    await user.keyboard('{ArrowDown}');

    // 420: Board sits between Tasks and Plans in the Today section,
    // so the first ArrowDown from Tasks now activates Board.
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Board');
    });
    const heading = screen.getByRole('heading', { level: 2 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('does not move focus on a plain initial load without a route (BC-VD-002)', async () => {
    render(<App />);
    await screen.findByText('API connected');

    const heading = screen.getByRole('heading', { level: 2 });
    await waitFor(() => expect(heading).toBeInTheDocument());
    expect(document.activeElement).not.toBe(heading);
  });

  it('focuses the view heading on deep-link entry (BC-VD-002)', async () => {
    window.location.hash = '#/plans';
    try {
      render(<App />);
      await screen.findByText('API connected');

      const heading = await screen.findByRole('heading', { level: 2 });
      expect(heading).toHaveTextContent('Plans');
      await waitFor(() => expect(document.activeElement).toBe(heading));
    } finally {
      window.location.hash = '';
    }
  });

  it('resets ErrorBoundary when switching to another sidebar tab', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    throwInTasks = true;
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tasks crash');

    throwInTasks = false;
    await user.click(screen.getByRole('tab', { name: 'Plans' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('plans-content')).toBeInTheDocument();
  });

  it('filters sidebar navigation by localized label (nav filter)', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    const filters = screen.getAllByLabelText('Filter navigation');
    await user.type(filters[0], 'plan');
    expect(screen.getByRole('tab', { name: 'Plans' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'System' })).toBeNull();
  });

  it('registers the derived kanban board as a work view (420)', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    await user.click(screen.getByRole('tab', { name: 'Board' }));
    expect(await screen.findByText('board-content')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 }))
      .toHaveTextContent('Board');
  });

  it('hides the experimental GitHub repo view from the default sidebar', async () => {
    render(<App />);
    await screen.findByText('API connected');

    expect(screen.queryByRole('tab', { name: 'GitHub' })).toBeNull();
  });

  it('treats a hidden experimental deep link as unknown and falls back to Summary', async () => {
    window.location.hash = '#/repo';
    try {
      render(<App />);
      await screen.findByText('API connected');

      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Summary');
      expect(screen.queryByRole('tab', { name: 'GitHub' })).toBeNull();
    } finally {
      window.location.hash = '';
    }
  });

  it('enables the experimental GitHub repo view through project config', async () => {
    vi.spyOn(api, 'workspace').mockResolvedValue({
      ...WORKSPACE_STUB,
      project: {
        ...WORKSPACE_STUB.project,
        experimental: { viewer: { repo: true } },
      },
    });
    render(<App />);
    await screen.findByText('API connected');

    expect(await screen.findByRole('tab', { name: 'GitHub' })).toBeInTheDocument();
  });

  it('exposes the theme switcher with an accessible name and applies the choice', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('API connected');

    const trigger = screen.getByLabelText('Theme');
    expect(trigger).toHaveAttribute('role', 'combobox');

    // Radix Select pointer APIs jsdom lacks (TasksView.test pattern).
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    HTMLElement.prototype.scrollIntoView = () => {};

    await user.click(trigger);
    expect(await screen.findByRole('option', { name: 'Light' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Dark' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'System' })).toBeInTheDocument();

    // Picking «Light» reaches the token layer: the dark class is removed.
    await user.click(screen.getByRole('option', { name: 'Light' }));
    expect(document.documentElement).not.toHaveClass('dark');
  });
});
