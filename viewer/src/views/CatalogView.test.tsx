import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
  ApiError,
  type CatalogDocResponse,
  type CatalogResponse,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { CatalogView } from './CatalogView';

const PIN = 'a'.repeat(64);

const CATALOG: CatalogResponse = {
  catalog: {
    counts: { prompt: 1 },
    entries: {
      prompt: [
        {
          id: 'demo-prompt',
          description: 'Demo prompt',
          path: 'prompts/demo-prompt.md',
        },
      ],
    },
    aliases: [],
  },
};

function doc(overrides: Partial<NonNullable<CatalogDocResponse['doc']>> = {}) {
  return {
    doc: {
      kind: 'prompt',
      id: 'demo-prompt',
      path: 'prompts/demo-prompt.md',
      sha256: PIN,
      writable: true,
      body: 'hello\n',
      bytes: 6,
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    },
  } satisfies CatalogDocResponse;
}

async function openDocPanel(user: ReturnType<typeof userEvent.setup>) {
  // The default kind tab is 'command'; the fixture only has prompt
  // entries, so switch kind first, then expand the row.
  await user.click(await screen.findByRole('radio', { name: /Prompts/ }));
  await user.click(await screen.findByText('demo-prompt'));
}

function ensureLocalStorage() {
  if (window.localStorage) return;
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

// 496: quota/permissions/private mode — every write throws, so a draft
// can only live in memory. Reads/removes stay harmless no-ops over an
// empty store, matching the "storage unavailable" failure mode.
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

describe('CatalogView doc editor', () => {
  beforeEach(() => {
    ensureLocalStorage();
    window.localStorage.clear();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // A 496 test may have replaced window.localStorage with a throwing
    // stub; always hand the next test a working in-memory storage.
    installWorkingLocalStorage();
  });

  it('shows no capped-listing note when the catalog is whole (BC-VD-010 negative)', async () => {
    render(<CatalogView />);

    expect(
      await screen.findByRole('radio', { name: /Prompts/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText('(truncated by API)')).toBeNull();
  });

  it('declares a capped catalog entry list instead of presenting it as whole (BC-VD-010)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: { ...CATALOG.catalog, truncated: true },
    });
    render(<CatalogView />);

    expect(
      await screen.findByText('(truncated by API)'),
    ).toBeInTheDocument();
  });

  it('marks capped kinds with loaded+ in the toggle badge (BC-VI-017)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 501 },
        entries: {
          prompt: [{
            id: 'demo-prompt', description: 'Demo', path: 'prompts/demo.md',
          }],
        },
        aliases: [],
      },
    } as never);
    const user = userEvent.setup();
    render(<CatalogView />);

    const toggle = await screen.findByRole('radio', { name: /Prompts/ });
    expect(toggle.textContent).toContain('1+');
    void user;
  });

  it('expands binding overflow from the +n button (BC-VI-025)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 1 },
        entries: {
          prompt: [{
            id: 'demo-prompt',
            description: 'Demo',
            path: 'prompts/demo.md',
            agents: ['a1', 'a2', 'a3', 'a4', 'a5'],
          }],
        },
        aliases: [],
      },
    } as never);
    const user = userEvent.setup();
    render(<CatalogView />);

    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));
    const chip = await screen.findByRole('button', { name: /\+2 agents/ });
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('a4')).toBeNull();

    await user.click(chip);
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    // Revealed bindings are real buttons, reachable in tab order.
    expect(screen.getByRole('button', { name: 'a4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'a5' })).toBeInTheDocument();
  });

  // 509 (3)+(6): binding overflow ids become visible text via keyboard
  // expansion of the +n button (never title/hover-only), and long-id
  // badges (entry + binding chips) carry the reflow classes so a full
  // id wraps at 320px instead of clipping under the badge base
  // h-5/overflow-hidden/whitespace-nowrap.
  it('reveals overflow binding ids by keyboard with reflowing long-id badges (509)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 1 },
        entries: {
          prompt: [{
            id: 'demo-prompt-with-a-rather-long-identifier',
            description: 'Demo',
            path: 'prompts/demo.md',
            agents: [
              'agent-one-overflow-binding',
              'agent-two-overflow-binding',
              'agent-three-overflow-binding',
              'agent-four-overflow-binding',
              'agent-five-overflow-binding',
            ],
          }],
        },
        aliases: [],
      },
    } as never);
    const user = userEvent.setup();
    render(<CatalogView />);

    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));
    const overflow = await screen.findByRole('button', { name: /\+2 agents/ });
    expect(screen.queryByText('agent-four-overflow-binding')).toBeNull();

    overflow.focus();
    await user.keyboard('{Enter}');
    expect(overflow).toHaveAttribute('aria-expanded', 'true');

    const revealed = await screen.findByText('agent-four-overflow-binding');
    expect(revealed).toBeInTheDocument();
    for (const cls of ['break-all', 'h-auto', 'whitespace-normal']) {
      expect(revealed.className).toContain(cls);
    }
    const entryBadge = screen.getByText('demo-prompt-with-a-rather-long-identifier');
    for (const cls of ['break-all', 'h-auto', 'whitespace-normal']) {
      expect(entryBadge.className).toContain(cls);
    }
  });

  it('shows a distinct no-match state and clears the catalog filter (BC-VI-011)', async () => {
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'zzzz-no-match');

    expect(await screen.findByText('No matches for this filter.'))
      .toBeInTheDocument();
    expect(screen.queryByText('No entries in this kind.')).toBeNull();
    // Icon clear by the input and the empty-state clear both reset.
    await user.click(screen.getAllByRole('button', { name: 'Clear' })[0]);
    expect(await screen.findByText('demo-prompt')).toBeInTheDocument();
  });

  it('counts matches and finds accented descriptions without accents (BC-VI-011)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 1 },
        entries: {
          prompt: [{
            id: 'demo-prompt',
            description: 'Edición especial',
            path: 'prompts/demo-prompt.md',
          }],
        },
        aliases: [],
      },
    });
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'edicion');

    expect(await screen.findByText('Edición especial'))
      .toBeInTheDocument();
    // getAllByText: the visible counter and the debounced live region
    // (502 P2-1) carry the same text once the debounce fires — a
    // singular query races that timing (unflaked under 506).
    expect(screen.getAllByText('1 / 1 matches').length)
      .toBeGreaterThan(0);
  });

  it('announces zero catalog matches to assistive technology (502 P2-1)', async () => {
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'zzzz-no-match');

    expect(await screen.findByText('No matches for this filter.'))
      .toBeInTheDocument();
    await waitFor(() => {
      const texts = screen.getAllByRole('status')
        .map((s) => s.textContent ?? '');
      expect(texts.some((x) => x.includes('No matches for this filter.')))
        .toBe(true);
      expect(texts.some((x) => x.includes('0 / 1'))).toBe(true);
    });
    expect(document.activeElement).toBe(filter);
  });

  it('declares loaded-only filter scope when the catalog is capped (502 P2-2)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: { ...CATALOG.catalog, truncated: true },
    });
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'zzzz-no-match');

    expect(await screen.findByText('No matches for this filter.'))
      .toBeInTheDocument();
    // Visible note next to the filter + the same scope sentence inside
    // the sr-only live announcement: at least one carrier must match.
    const carriers = await screen.findAllByText(/only to loaded entries/);
    expect(carriers.length).toBeGreaterThan(0);
  });

  it('does not declare loaded-only scope when the catalog is whole (502 P2-2 negative)', async () => {
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'zzzz-no-match');

    expect(await screen.findByText('No matches for this filter.'))
      .toBeInTheDocument();
    expect(screen.queryByText(/only to loaded entries/)).toBeNull();
  });

  it('hides the matches counter until a filter is typed (502 P3-3)', async () => {
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    expect(screen.queryByText('1 / 1 matches')).toBeNull();

    const filter = screen.getByLabelText('Filter by id or description…');
    await user.type(filter, 'demo');
    expect(await screen.findByText('1 / 1 matches')).toBeInTheDocument();
  });

  it('hides the edit affordance when the doc is not writable', async () => {
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc({ writable: false }));
    render(<CatalogView />);
    await openDocPanel(userEvent.setup());
    // The DocPanel loaded once its sha256 header line renders.
    await screen.findByText(/sha256:aaaa/);
    expect(
      screen.queryByRole('button', { name: 'Edit' }),
    ).not.toBeInTheDocument();
  });

  it('saves via PUT with the sha256 the GET returned (CAS)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    const write = vi.spyOn(api, 'catalogDocWrite').mockResolvedValue({
      kind: 'prompt',
      id: 'demo-prompt',
      path: 'prompts/demo-prompt.md',
      sha256: 'b'.repeat(64),
      applied: true,
    });
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'edited body');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'prompt', 'demo-prompt', 'edited body', PIN));
    await screen.findByText('Saved.');
  });

  it('a stale draft is offered explicitly, never discarded or re-based silently', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    const write = vi.spyOn(api, 'catalogDocWrite').mockResolvedValue({
      kind: 'prompt', id: 'demo-prompt', path: 'prompts/demo-prompt.md',
      sha256: 'b'.repeat(64), applied: true,
    });
    window.localStorage.setItem('sg-catalog-draft:prompt:demo-prompt',
      JSON.stringify({ draft: 'stale text', sha256: 'f'.repeat(64) }));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByText(/Unsaved draft from an older version/))
      .toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('stale text');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(
      screen.getByRole('button', { name: 'Use my draft on this version' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'prompt', 'demo-prompt', 'stale text', PIN));
  });

  it('discarding a stale draft returns to the current body', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    window.localStorage.setItem('sg-catalog-draft:prompt:demo-prompt',
      JSON.stringify({ draft: 'stale text', sha256: 'f'.repeat(64) }));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByText(/Unsaved draft from an older version/);
    await user.click(
      screen.getByRole('button', { name: 'Discard this draft' }));
    // Two-step like every destructive path (BC-VD-016 round 2): the
    // first click only arms, the stale text is still in the editor.
    expect(
      screen.getByRole('button', { name: 'Confirm discard' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('stale text');
    await user.click(
      screen.getByRole('button', { name: 'Confirm discard' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\n');
    expect(window.localStorage.getItem('sg-catalog-draft:prompt:demo-prompt'))
      .toBeNull();
  });

  it('survives switching kind away and back', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { command: 1, prompt: 1 },
        entries: {
          command: [{
            id: 'demo-command', description: 'Demo command',
            path: 'commands/demo-command.md',
          }],
          prompt: CATALOG.catalog.entries.prompt,
        },
        aliases: [],
      },
    } as CatalogResponse);
    vi.spyOn(api, 'catalogDoc').mockImplementation(
      async (kind: string, docId: string) =>
        doc({ kind, id: docId, path: `${kind}s/${docId}.md` }));
    render(<CatalogView />);
    await user.click(await screen.findByText('demo-command'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'command draft text');
    await user.click(screen.getByRole('radio', { name: /Prompts/ }));
    await user.click(screen.getByRole('radio', { name: /Commands/ }));
    // The row stayed open across the kind switch: the panel remounted
    // (key includes kind) showing the document, ready to edit again.
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('command draft text');
  });

  it('survives a full remount (reload)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    const first = render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'survives reload');
    first.unmount();
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('survives reload');
  });

  it('shows a conflict notice with reload on 409', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    vi.spyOn(api, 'catalogDocWrite').mockRejectedValue(
      new ApiError(409, 'WRITE_CONFLICT', 'catalog doc changed'));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.type(area, 'x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');
    expect(
      screen.getByRole('button', { name: 'Reload document' }),
    ).toBeInTheDocument();
    // Reloading discards the draft, so the first click only arms the
    // confirmation; the text is still in the editor.
    await user.click(screen.getByRole('button', { name: 'Reload document' }));
    expect(
      screen.getByRole('button', { name: 'Reload and discard draft?' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\nx');
    await user.click(
      screen.getByRole('button', { name: 'Reload and discard draft?' }));
    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
  });

  it('restores the draft after closing and reopening the document', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'my draft text');
    // Close the row (panel unmounts), reopen it, edit again: restored.
    await user.click(screen.getByText('demo-prompt'));
    await user.click(screen.getByText('demo-prompt'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('my draft text');
    expect(screen.getByText('Unsaved draft restored.')).toBeInTheDocument();
  });

  it('cancel keeps the draft; Discard draft clears it for good', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'keep me');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('keep me');
    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    // First click only arms the confirmation: the draft is untouched.
    expect(
      screen.getByRole('button', { name: 'Confirm discard' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('keep me');
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\n');
  });

  it('warns on unload only while the draft is dirty', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    const area = screen.getByLabelText('Catalog document editor');
    await user.type(area, 'x');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('locks the textarea while saving so typed text cannot be lost', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    let resolveWrite!: (v: {
      kind: string; id: string; path: string; sha256: string; applied: boolean;
    }) => void;
    const pending = new Promise<Parameters<typeof resolveWrite>[0]>(
      (res) => { resolveWrite = res; });
    vi.spyOn(api, 'catalogDocWrite').mockReturnValue(pending as never);
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor') as HTMLTextAreaElement;
    await user.type(area, 'x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(area.readOnly).toBe(true));
    expect(screen.getByRole('button', { name: 'Saving…' }))
      .toBeDisabled();
    resolveWrite({
      kind: 'prompt', id: 'demo-prompt', path: 'prompts/demo-prompt.md',
      sha256: 'b'.repeat(64), applied: true,
    });
    await screen.findByText('Saved.');
    expect(window.localStorage.getItem('sg-catalog-draft:prompt:demo-prompt'))
      .toBeNull();
  });

  it('on 409 keeps the draft, re-bases on the latest sha and retries', async () => {
    const user = userEvent.setup();
    const fresh = doc({ sha256: 'c'.repeat(64), body: 'server v2\n' });
    vi.spyOn(api, 'catalogDoc')
      .mockResolvedValueOnce(doc())
      .mockResolvedValue(fresh);
    const write = vi.spyOn(api, 'catalogDocWrite')
      .mockRejectedValueOnce(
        new ApiError(409, 'WRITE_CONFLICT', 'catalog doc changed'))
      .mockResolvedValue({
        kind: 'prompt', id: 'demo-prompt', path: 'prompts/demo-prompt.md',
        sha256: 'd'.repeat(64), applied: true,
      });
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'my preserved draft');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');
    expect(screen.getByText(/Your draft/)).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('my preserved draft');
    await user.click(
      screen.getByRole('button', { name: 'Reload latest and keep my draft' }));
    await screen.findByText(/Draft kept — save to apply/);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith(
        'prompt', 'demo-prompt', 'my preserved draft', 'c'.repeat(64)));
    await screen.findByText('Saved.');
  });

  it('copies the draft on conflict before any discard (BC-VD-016)', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (...args: [string]) => { void args; });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    vi.spyOn(api, 'catalogDocWrite').mockRejectedValue(
      new ApiError(409, 'WRITE_CONFLICT', 'catalog doc changed'));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'precious draft');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');

    await user.click(screen.getByRole('button', { name: 'Copy draft' }));

    expect(await screen.findByText('Draft copied to clipboard'))
      .toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('precious draft');
    // Copying never discards: the editor still holds the text.
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('precious draft');
  });

  it('does not carry an armed reload or copied notice into a second conflict (BC-VD-016)', async () => {
    const user = userEvent.setup();
    const fresh = doc({ sha256: 'c'.repeat(64), body: 'server v2\n' });
    vi.spyOn(api, 'catalogDoc')
      .mockResolvedValueOnce(doc())
      .mockResolvedValue(fresh);
    vi.spyOn(api, 'catalogDocWrite').mockRejectedValue(
      new ApiError(409, 'WRITE_CONFLICT', 'catalog doc changed'));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.type(area, 'x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');
    // Arm the destructive reload, then change course: keep the draft.
    await user.click(screen.getByRole('button', { name: 'Reload document' }));
    expect(
      screen.getByRole('button', { name: 'Reload and discard draft?' }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Reload latest and keep my draft' }));
    await screen.findByText(/Draft kept — save to apply/);
    await user.type(area, 'y');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');
    // Second conflict starts unarmed: first click only arms again.
    await user.click(screen.getByRole('button', { name: 'Reload document' }));
    expect(
      screen.getByRole('button', { name: 'Reload and discard draft?' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\nxy');
    await user.click(
      screen.getByRole('button', { name: 'Reload and discard draft?' }));
    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
  });

  it('discards a clean draft in one step (no dirt, no arming needed)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));

    await user.click(screen.getByRole('button', { name: 'Discard draft' }));

    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
  });

  it('resets the discard arming after Cancel', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.type(area, 'x');
    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(
      screen.getByRole('button', { name: 'Confirm discard' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    // Reopened editor starts unarmed: plain Discard, not the confirm.
    expect(
      screen.getByRole('button', { name: 'Discard draft' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirm discard' }),
    ).toBeNull();
  });

  it('claims no copy success when the clipboard rejects (BC-VD-016)', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (...args: [string]) => {
      void args;
      throw new Error('denied');
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText }, configurable: true,
    });
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    vi.spyOn(api, 'catalogDocWrite').mockRejectedValue(
      new ApiError(409, 'WRITE_CONFLICT', 'catalog doc changed'));
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.type(area, 'z');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Edit conflict');

    await user.click(screen.getByRole('button', { name: 'Copy draft' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Draft copied to clipboard')).toBeNull();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\nz');
  });

  it('Escape in the editor cancels, keeps the draft and returns focus to the row toggle (BC-VI-009)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await waitFor(() => expect(document.activeElement).toBe(area));
    await user.clear(area);
    await user.type(area, 'escape draft');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
    const toggle = document.getElementById('catalog-toggle-demo-prompt');
    expect(toggle).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(document.activeElement).toBe(toggle));

    // Cancel via Escape keeps the stored draft (BC-VI-005/016): reopening
    // Edit restores the typed text.
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('escape draft');
  });

  // 499 point (3), decided: Escape in READ mode folds the row and
  // returns focus to its toggle — the mirror of edit-mode Escape
  // (cancel + focus toggle) above, not a silent no-op.
  it('Escape in read mode folds the row and returns focus to its toggle (499)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);

    const toggle = document.getElementById('catalog-toggle-demo-prompt');
    expect(toggle).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // Read mode: no editor, the Edit affordance is present.
    const edit = await screen.findByRole('button', { name: 'Edit' });
    expect(screen.queryByLabelText('Catalog document editor')).toBeNull();

    // Focus inside the read panel, then Escape.
    edit.focus();
    expect(document.activeElement).toBe(edit);
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  // 496 (BC-VD-016 P3 follow-up): when localStorage writes fail, the
  // draft lives only in memory. The editor must say so persistently and
  // folding the row / switching kind must not silently drop the text —
  // the leave is armed first and only the explicit confirmation folds.
  it('without storage, folding the row arms a discard confirmation instead of losing the draft (496)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'memory-only draft');
    // Persistent visible warning while editing dirty without storage.
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();

    const toggle = document.getElementById('catalog-toggle-demo-prompt');
    await user.click(screen.getByText('demo-prompt'));
    // First fold attempt only arms: panel stays open, text intact.
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('memory-only draft');
    expect(screen.getByText(/leaving this panel will lose it|will lose it/))
      .toBeInTheDocument();

    // Keeping editing cancels the armed leave; the draft survives.
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('memory-only draft');
    expect(screen.getByText(/kept only in memory/)).toBeInTheDocument();

    // Folding again re-arms; only the explicit confirmation folds, and
    // the discarded text really is gone when reopening the editor.
    await user.click(screen.getByText('demo-prompt'));
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByText('demo-prompt'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\n');
  });

  it('without storage, switching kind arms a discard confirmation instead of losing the draft (496)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { command: 1, prompt: 1 },
        entries: {
          command: [{
            id: 'demo-command', description: 'Demo command',
            path: 'commands/demo-command.md',
          }],
          prompt: CATALOG.catalog.entries.prompt,
        },
        aliases: [],
      },
    } as CatalogResponse);
    vi.spyOn(api, 'catalogDoc').mockImplementation(
      async (kind: string, docId: string) =>
        doc({ kind, id: docId, path: `${kind}s/${docId}.md` }));
    render(<CatalogView />);
    await user.click(await screen.findByText('demo-command'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'command memory-only draft');
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();

    // Switching kind first only arms: still on Commands, text intact.
    await user.click(screen.getByRole('radio', { name: /Prompts/ }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('command memory-only draft');
    expect(screen.getByText('demo-command')).toBeInTheDocument();

    // Confirming the discard performs the switch for real.
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(await screen.findByText('demo-prompt')).toBeInTheDocument();
    expect(screen.queryByText('demo-command')).toBeNull();
    expect(
      screen.queryByLabelText('Catalog document editor'),
    ).not.toBeInTheDocument();
  });

  it('with storage available, folding stays immediate and restores without any warning (496 healthy path)', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'stored draft text');
    expect(screen.queryByText(/kept only in memory/)).toBeNull();

    // One click folds immediately — no arming, no banner.
    await user.click(screen.getByText('demo-prompt'));
    await waitFor(() =>
      expect(
        screen.queryByLabelText('Catalog document editor'),
      ).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Keep editing' })).toBeNull();

    await user.click(screen.getByText('demo-prompt'));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('stored draft text');
  });

  // 711: Cancel closes the editor but must not silently drop a draft
  // storage refused to persist. Reopening Edit restores the in-memory
  // text (startEdit only read storage before, so it fell back to the
  // document body); an explicit Discard still clears it for good.
  it('without storage, Cancel then reopening Edit keeps the in-memory draft (711)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'cancel-kept memory text');
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('cancel-kept memory text');
    // Restored and dirty again without storage: the warning returns.
    expect(screen.getByText(/kept only in memory/)).toBeInTheDocument();

    // Explicit discard after the reopen still clears the text for good —
    // the preserved snapshot must not resurrect it.
    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(
      screen.getByRole('button', { name: 'Confirm discard' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('cancel-kept memory text');
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('hello\n');
  });

  // 711: the rules panel's "Open Captures" button navigates away at App
  // scope (hash route), unmounting this panel just like a sidebar tab.
  // With a memory-only dirty draft the first click must only arm the
  // same two-step confirmation instead of navigating silently.
  it('without storage, Open Proposals arms a discard confirmation instead of navigating (711)', async () => {
    installFailingLocalStorageWrites();
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: { items: [], malformed: [] },
    } as never);
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'captures-guard draft');
    expect(await screen.findByText(/kept only in memory/))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open Proposals' }));
    // Armed only: no navigation yet, text intact, banner shown.
    expect(window.location.hash).not.toBe('#/captures');
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('captures-guard draft');
    expect(screen.getByText(/leaving this panel will lose it|will lose it/))
      .toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Catalog document editor'))
      .toHaveValue('captures-guard draft');

    await user.click(screen.getByRole('button', { name: 'Open Proposals' }));
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(window.location.hash).toBe('#/captures');
    window.location.hash = '';
  });
});

describe('CatalogView raw-button focus and toggle name (660)', () => {
  beforeEach(() => {
    ensureLocalStorage();
    window.localStorage.clear();
    clearApiCache();
    setLocale('en', { persist: false });
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('names the entry toggle by its action and gives it the outline-2 focus', async () => {
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const toggle = await screen.findByRole('button', {
      name: 'Toggle resource document: demo-prompt',
    });
    expect(toggle).toHaveAttribute('id', 'catalog-toggle-demo-prompt');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.className).toContain('focus-visible:outline-2');
    expect(toggle.className).toContain('focus-visible:outline-ring');
  });

  it('names the rules-index doc button by its action and gives it the outline-2 focus (681)', async () => {
    clearApiCache();
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: {
        items: [{
          id: 'demo-rule',
          status: 'active',
          origin: 'core',
          category: null,
          activation: null,
          enforcement: null,
          path: 'rules/demo.md',
        }],
      },
    });
    render(<CatalogView />);

    // 681: accessible name carries the action (catalog.viewDoc, same
    // pattern as the entry toggle above), not the bare id; the title
    // hint is retained.
    const button = await screen.findByRole('button', {
      name: 'Toggle resource document: demo-rule',
    });
    expect(button).toHaveAttribute('title', 'Toggle resource document');
    expect(button.className).toContain('focus-visible:outline-2');
    expect(button.className).toContain('focus-visible:outline-ring');
  });

  // 506 P2-2: the entry-toggle column is ONE roving stop per table —
  // ArrowDown/ArrowUp/Home/End move focus between row toggles without
  // expanding anything (expansion stays a deliberate Enter/click);
  // binding chips keep their own tab stops as the documented per-row
  // exception (distinct navigate actions, not row activation).
  it('entry toggles form one roving stop; arrows move focus only (506)', async () => {
    vi.spyOn(api, 'catalog').mockResolvedValue({
      catalog: {
        counts: { prompt: 3 },
        entries: {
          prompt: [
            {
              id: 'alpha-prompt', description: 'Alpha', path: 'p/alpha.md',
              skills: ['skill-a'],
            },
            { id: 'beta-prompt', description: 'Beta', path: 'p/beta.md' },
            { id: 'gamma-prompt', description: 'Gamma', path: 'p/gamma.md' },
          ],
        },
        aliases: [],
      },
    });
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: { items: [] },
    });
    const user = userEvent.setup();
    render(<CatalogView />);
    await user.click(await screen.findByRole('radio', { name: /Prompts/ }));

    const toggle = (id: string) => document.getElementById(
      `catalog-toggle-${id}`) as HTMLElement;
    const toggles = () => ['alpha-prompt', 'beta-prompt', 'gamma-prompt']
      .map(toggle);
    const stops = () => toggles().filter((t) => t.tabIndex === 0);
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(toggle('alpha-prompt'));

    // Documented exception pinned: the binding chip is its own stop.
    const chip = screen.getByRole('button', { name: /skill-a/ });
    expect(chip.tabIndex).toBe(0);

    toggle('alpha-prompt').focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(document.activeElement).toBe(toggle('beta-prompt')));
    // Focus-only roving: arrowing expanded nothing.
    expect(toggle('beta-prompt')).toHaveAttribute('aria-expanded', 'false');
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(toggle('beta-prompt'));

    await user.keyboard('{ArrowUp}');
    await waitFor(() =>
      expect(document.activeElement).toBe(toggle('alpha-prompt')));

    await user.keyboard('{End}');
    await waitFor(() =>
      expect(document.activeElement).toBe(toggle('gamma-prompt')));
    expect(toggle('gamma-prompt')).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Home}');
    await waitFor(() =>
      expect(document.activeElement).toBe(toggle('alpha-prompt')));
    expect(stops()).toHaveLength(1);

    // Deliberate activation (Enter on the native toggle button) expands.
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(toggle('alpha-prompt')).toHaveAttribute('aria-expanded', 'true'));
  });

  // 506 P2-2: RulesPanel id buttons get the same one-stop roving
  // surface (focus only; click still opens the rule doc).
  it('rules-index buttons form one roving stop (506)', async () => {
    vi.spyOn(api, 'rulesIndex').mockResolvedValue({
      rules: {
        items: [{
          id: 'rule-one', status: 'active', origin: 'core', category: null,
          activation: null, enforcement: null, path: 'rules/one.md',
        }, {
          id: 'rule-two', status: 'active', origin: 'core', category: null,
          activation: null, enforcement: null, path: 'rules/two.md',
        }],
      },
    });
    const user = userEvent.setup();
    render(<CatalogView />);

    const one = await screen.findByRole('button', {
      name: 'Toggle resource document: rule-one',
    });
    const two = await screen.findByRole('button', {
      name: 'Toggle resource document: rule-two',
    });
    const stops = () => [one, two].filter(
      (b) => (b as HTMLElement).tabIndex === 0);
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(one);

    (one as HTMLElement).focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toBe(two));
    expect(stops()).toHaveLength(1);
    expect(stops()[0]).toBe(two);

    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(document.activeElement).toBe(one));

    await user.keyboard('{End}');
    await waitFor(() => expect(document.activeElement).toBe(two));

    await user.keyboard('{Home}');
    await waitFor(() => expect(document.activeElement).toBe(one));
  });
});
