import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api, type Health, type WorkspaceSummary } from './lib/api';
import { setLocale } from './lib/i18n';
import { setTheme } from './lib/theme';
import { clearApiCache } from './lib/useApi';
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
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).toHaveTextContent('Board');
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

// 711: a dirty catalog draft that storage refused to persist lives only
// in memory. Leaving the catalog view (sidebar tab, which unmounts the
// panel) or switching locale (which resets/remounts the panel) must arm
// the same two-step discard confirmation at App scope instead of
// silently losing the text; with healthy storage nothing changes.
describe('App unpersisted draft guard (711)', () => {
  const PIN = 'a'.repeat(64);

  function installWorkingLocalStorage() {
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
      },
    });
  }

  function installFailingLocalStorageWrites() {
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
      },
    });
  }

  async function openDirtyCatalogEditor(
    user: ReturnType<typeof userEvent.setup>,
    text: string,
  ) {
    window.location.hash = '#/catalog';
    render(<App />);
    await screen.findByText('API connected');
    // First lazy CatalogView chunk load can exceed the 1 s findBy default.
    await user.click(await screen.findByRole(
      'radio', { name: /Prompts/ }, { timeout: 10000 }));
    await user.click(await screen.findByText('demo-prompt'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, text);
    return area;
  }

  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'health').mockResolvedValue(HEALTH_OK);
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE_STUB);
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 1 },
        entries: {
          prompt: [{
            id: 'demo-prompt',
            description: 'Demo prompt',
            path: 'prompts/demo-prompt.md',
          }],
        },
        aliases: [],
      },
    } as never);
    vi.spyOn(api, 'catalogDoc').mockResolvedValue({
      doc: {
        kind: 'prompt',
        id: 'demo-prompt',
        path: 'prompts/demo-prompt.md',
        sha256: PIN,
        writable: true,
        body: 'hello\n',
        bytes: 6,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    } as never);
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: { items: [], malformed: [] },
    } as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
    window.location.hash = '';
    setLocale('en', { persist: false });
    installWorkingLocalStorage();
  });

  it('changing view with a memory-only dirty draft arms a discard confirmation (711)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    await openDirtyCatalogEditor(user, 'app-level memory draft');
    // Persistent warning names the memory-only state and the one
    // navigation it cannot intercept (browser back/forward).
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();
    expect(screen.getByText(/back\/forward/)).toBeInTheDocument();

    // First sidebar switch only arms: still on Catalog, text intact.
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('app-level memory draft');
    expect(screen.getByRole('heading', { level: 2, name: 'Catalog' }))
      .toBeInTheDocument();
    expect(screen.getByText(/Discard the unsaved draft\?/))
      .toBeInTheDocument();

    // Keeping editing disarms; the draft survives untouched.
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('app-level memory draft');

    // Re-attempt + explicit confirmation performs the switch for real.
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(await screen.findByText('workspace-content'))
      .toBeInTheDocument();
    expect(screen.queryByLabelText('Catalog document editor'))
      .toBeNull();
  });

  it('changing locale with a memory-only dirty draft arms a discard confirmation (711)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    await openDirtyCatalogEditor(user, 'locale-guard memory draft');
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();
    // Radix Select pointer APIs jsdom lacks (TasksView.test pattern).
    if (!Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }
    if (!Element.prototype.releasePointerCapture) {
      Element.prototype.releasePointerCapture = () => {};
    }
    HTMLElement.prototype.scrollIntoView = () => {};

    const pickSpanish = async () => {
      const trigger = screen.getByLabelText('Language');
      trigger.focus();
      await user.keyboard('{ArrowDown}');
      await user.click(
        await screen.findByRole('option', { name: 'Español' }));
    };

    // First locale change only arms: still English, editor + text intact.
    await pickSpanish();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('locale-guard memory draft');
    expect(document.documentElement.lang).toBe('en');
    expect(screen.getByText(/Discard the unsaved draft\?/))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('locale-guard memory draft');

    // Re-attempt + confirmation applies the locale and discards openly:
    // the editor (English payload) is gone, the shell lang flips to es.
    await pickSpanish();
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await waitFor(() =>
      expect(document.documentElement.lang).toBe('es'));
    await waitFor(() =>
      expect(document.querySelector('textarea')).toBeNull());
  });

  it('with healthy storage, changing view stays immediate and the draft restores (711 healthy path)', async () => {
    installWorkingLocalStorage();
    const user = userEvent.setup();
    await openDirtyCatalogEditor(user, 'stored app draft');
    expect(screen.queryByText(/kept only in memory/)).toBeNull();

    // No arming: one tab click switches straight away.
    await user.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(await screen.findByText('workspace-content'))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm discard' }))
      .toBeNull();

    // Back on Catalog the stored draft restores on Edit (the remounted
    // view starts on the default kind, so re-select Prompts first).
    await user.click(screen.getByRole('tab', { name: 'Catalog' }));
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));
    await user.click(await screen.findByText('demo-prompt'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('stored app draft');
  });
});
