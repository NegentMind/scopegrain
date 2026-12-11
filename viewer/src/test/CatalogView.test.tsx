import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
  type CatalogDocResponse,
  type CatalogResponse,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache, reloadAllApis } from '@/lib/useApi';
import { CatalogView } from '@/views/CatalogView';

// Regression coverage for P0 BC-VI-001: the catalog editor must anchor its
// edit base (sha256 at start) so a locale switch or a background
// revalidation can never round-trip a draft onto the wrong payload.

const PIN = 'a'.repeat(64);
const FRESH_PIN = 'c'.repeat(64);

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
  await user.click(await screen.findByRole('radio', { name: /Prompts/ }));
  await user.click(await screen.findByText('demo-prompt'));
}

describe('CatalogView editor base anchoring (BC-VI-001)', () => {
  beforeEach(() => {
    setLocale('en', { persist: false });
    clearApiCache();
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('discards the active edit when the locale changes', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(doc());
    render(<CatalogView />);
    await openDocPanel(user);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const area = screen.getByLabelText('Catalog document editor');
    await user.clear(area);
    await user.type(area, 'draft from en');
    act(() => setLocale('es', { persist: false }));
    // Wait for the ES payload to render (past the loading skeleton): the
    // editor must be gone because the draft was dropped, not because the
    // panel was momentarily loading.
    await screen.findByText(/sha256:aaaa/);
    expect(
      screen.queryByLabelText('Catalog document editor'),
    ).not.toBeInTheDocument();
    // Back to EN: a new edit starts from the document, not the old draft.
    act(() => setLocale('en', { persist: false }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Catalog document editor')).toHaveValue(
      'hello\n',
    );
  });

  it('saves with the sha256 anchored at edit start, not the latest render', async () => {
    const user = userEvent.setup();
    const docMock = vi.spyOn(api, 'catalogDoc')
      .mockResolvedValueOnce(doc())
      .mockResolvedValue(doc({ sha256: FRESH_PIN, body: 'fresher\n' }));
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
    await user.type(area, 'x');
    // A supervised API restart revalidates every mounted query; the open
    // document is refetched with a newer sha.
    await act(async () => {
      reloadAllApis();
    });
    await waitFor(() => expect(docMock).toHaveBeenCalledTimes(2));
    // The header keeps showing the anchored sha while editing, not the
    // revalidated one.
    expect(screen.getByText(/sha256:aaaa/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'prompt', 'demo-prompt', expect.stringContaining('x'), PIN));
  });
});
