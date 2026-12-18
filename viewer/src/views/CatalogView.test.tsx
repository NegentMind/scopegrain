import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  api,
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

describe('CatalogView doc viewer', () => {
  beforeEach(() => {
    setLocale('en', { persist: false });
    vi.spyOn(api, 'catalog').mockResolvedValue(CATALOG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  // 499 point (3), decided: Escape in READ mode folds the row and
  // returns focus to its toggle instead of a silent no-op.
  it('Escape in read mode folds the row and returns focus to its toggle (499)', async () => {
    const user = userEvent.setup();
    // A link is the natural focusable target inside the read panel.
    vi.spyOn(api, 'catalogDoc').mockResolvedValue(
      doc({ body: 'hello [Other](other)\n' }));
    render(<CatalogView />);
    await openDocPanel(user);

    const toggle = document.getElementById('catalog-toggle-demo-prompt');
    expect(toggle).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // Read-only panel: the document renders, no editor exists.
    expect(screen.queryByLabelText('Catalog document editor')).toBeNull();

    // Focus inside the read panel, then Escape.
    const link = await screen.findByRole('link', { name: 'Other' });
    link.focus();
    expect(document.activeElement).toBe(link);
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Other' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  // The catalog document panel is read-only (owner decision 2026-12-17):
  // no draft/leave barriers remain to test, and editing lives in the CLI.
});

describe('CatalogView raw-button focus and toggle name (660)', () => {
  beforeEach(() => {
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
