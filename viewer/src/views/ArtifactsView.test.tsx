import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type ArtifactList,
  type ArtifactSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { ArtifactsView } from './ArtifactsView';

const VALID_ARTIFACT: ArtifactSummary = {
  id: '11111111-2222-3333-4444-555555555555',
  kind: 'spec',
  schemaVersion: 1,
  title: 'Valid spec',
  body: '# Valid spec',
  bodyTruncated: false,
  references: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  data: null,
};

const SECOND_ARTIFACT: ArtifactSummary = {
  ...VALID_ARTIFACT,
  id: '22222222-3333-4444-5555-666666666666',
  title: 'Second spec',
};

const MALFORMED: ArtifactList['malformed'] = [
  {
    file: 'specs/broken.json',
    error: { code: 'ARTIFACT_INVALID', message: 'bad artifact' },
  },
];

function mockArtifacts(artifacts: ArtifactSummary[]) {
  vi.spyOn(api, 'artifacts').mockResolvedValue({
    kind: 'spec',
    artifacts,
    malformed: MALFORMED,
    truncated: false,
  });
  vi.spyOn(api, 'artifactDocs').mockResolvedValue({
    kind: 'spec',
    docs: [],
  });
}

function renderArtifacts() {
  return render(
    <TooltipProvider>
      <ArtifactsView />
    </TooltipProvider>,
  );
}

describe('ArtifactsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows the empty box and the malformed note when only malformed artifacts exist', async () => {
    mockArtifacts([]);
    renderArtifacts();

    expect(
      await screen.findByText('No artifacts of this kind.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('specs/broken.json: ARTIFACT_INVALID'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
  });

  it('loads the next page on Load more without duplicating items', async () => {
    const artifactsSpy = vi.spyOn(api, 'artifacts').mockImplementation(
      async (_kind, _limit, offset) => (offset === 0
        ? {
          kind: 'spec', artifacts: [VALID_ARTIFACT], malformed: MALFORMED, truncated: true,
        }
        : {
          kind: 'spec',
          artifacts: [SECOND_ARTIFACT, VALID_ARTIFACT],
          malformed: MALFORMED,
          truncated: false,
        }),
    );
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [],
    });
    const user = userEvent.setup();
    renderArtifacts();

    expect(await screen.findByText('Valid spec')).toBeInTheDocument();
    expect(screen.queryByText('Second spec')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Second spec')).toBeInTheDocument();
    expect(screen.getAllByText('Valid spec')).toHaveLength(1);
    expect(screen.getAllByText('Second spec')).toHaveLength(1);
    expect(artifactsSpy.mock.calls.some(([, , offset]) => offset === 200))
      .toBe(true);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
  });

  it('shows the malformed note below valid artifacts', async () => {
    mockArtifacts([VALID_ARTIFACT]);
    renderArtifacts();

    expect(await screen.findByText('Valid spec')).toBeInTheDocument();
    expect(
      screen.getByText('specs/broken.json: ARTIFACT_INVALID'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No artifacts of this kind.'),
    ).not.toBeInTheDocument();
  });
});

describe('ArtifactsView structured data (BC-VD-008)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('shows decision data generically in the detail panel', async () => {
    const decision: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '33333333-4444-5555-6666-777777777777',
      kind: 'decision',
      title: 'Ship it decision',
      data: {
        decision: 'ship',
        rationale: 'fast feedback loop',
        reversible: true,
      },
    };
    mockArtifacts([decision]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: decision });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Ship it decision'));

    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    expect(screen.getByText('rationale')).toBeInTheDocument();
    // createdAt reachable in the panel header (sr-only label + title).
    expect(screen.getByText(/Created:/)).toBeInTheDocument();
    expect(screen.getByText('fast feedback loop')).toBeInTheDocument();
    expect(screen.getByText('ship')).toBeInTheDocument();
  });

  it('shows review data with nested findings as JSON', async () => {
    const review: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '44444444-5555-6666-7777-888888888888',
      kind: 'review',
      title: 'Release review',
      data: {
        verdict: 'approve',
        findings: [{ severity: 'high', note: 'watch flaky test' }],
      },
    };
    mockArtifacts([review]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: review });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Release review'));

    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    expect(screen.getByText('approve')).toBeInTheDocument();
    expect(screen.getByText(/"severity": "high"/)).toBeInTheDocument();
  });

  it('keeps the design binding render without duplicating its keys generically', async () => {
    const design: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '55555555-6666-7777-8888-999999999999',
      kind: 'design',
      title: 'Design doc',
      data: {
        specId: 'spec-123',
        specDigest: 'a'.repeat(64),
        chosenOption: 'option-b',
      },
    };
    mockArtifacts([design]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: design });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Design doc'));

    // Specific binding stays…
    expect(await screen.findByText(/Spec binding/)).toBeInTheDocument();
    expect(screen.getByText(/specId spec-123/)).toBeInTheDocument();
    // …and the generic section only carries the remaining key: no raw
    // `specId` term row (the binding paragraph is the only mention).
    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    expect(screen.getByText('chosenOption')).toBeInTheDocument();
    expect(screen.getByText('option-b')).toBeInTheDocument();
    expect(screen.queryByText('specId')).toBeNull();
  });

  it('shows no structured-data section when data is null', async () => {
    mockArtifacts([VALID_ARTIFACT]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: VALID_ARTIFACT });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Valid spec'));

    expect(
      await screen.findByRole('heading', { name: 'Valid spec' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Structured data')).toBeNull();
  });

  it('shows non-object data as JSON and starts expanded', async () => {
    const lesson: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '66666666-7777-8888-9999-000000000000',
      kind: 'lesson',
      title: 'Array data lesson',
      data: ['alpha', 'beta'] as unknown,
    };
    mockArtifacts([lesson]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: lesson });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Array data lesson'));

    const trigger = await screen.findByRole('button', { name: 'Structured data' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/"alpha"/)).toBeInTheDocument();
  });

  it('renders only the binding for a canonical design (no generic section)', async () => {
    const design: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '77777777-8888-9999-0000-111111111111',
      kind: 'design',
      title: 'Canonical design',
      data: { specId: 'spec-9', specDigest: 'b'.repeat(64) },
    };
    mockArtifacts([design]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: design });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Canonical design'));

    expect(await screen.findByText(/Spec binding/)).toBeInTheDocument();
    expect(screen.queryByText('Structured data')).toBeNull();
  });
});

describe('ArtifactsView per-section degradation (BC-VD-001)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('degrades only the list card when the artifacts endpoint fails', async () => {
    vi.spyOn(api, 'artifacts').mockRejectedValue(
      new Error('artifacts endpoint down'),
    );
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({ kind: 'spec', docs: [] });
    renderArtifacts();

    expect(
      await screen.findByText('artifacts endpoint down'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(
      screen.queryByText('No artifacts of this kind.'),
    ).not.toBeInTheDocument();
    // The docs card keeps rendering its own empty state.
    expect(screen.getByText('No documents for this kind.')).toBeInTheDocument();
  });

  it('declares a capped docs scan next to the doc count (BC-VD-010)', async () => {
    mockArtifacts([VALID_ARTIFACT]);
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec', docs: [], truncated: true, total: 502,
    });
    renderArtifacts();

    expect(await screen.findByText(/truncated by API/))
      .toBeInTheDocument();
  });

  it('shows no truncation notice when the docs scan is whole (BC-VD-010 negative)', async () => {
    mockArtifacts([VALID_ARTIFACT]);
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec', docs: [], truncated: false, total: 0,
    });
    renderArtifacts();

    expect(await screen.findByText('Valid spec')).toBeInTheDocument();
    expect(screen.queryByText(/truncated by API/)).toBeNull();
  });

  it('degrades only the docs card when the artifact-docs endpoint fails', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [VALID_ARTIFACT], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockRejectedValue(
      new Error('docs endpoint down'),
    );
    renderArtifacts();

    expect(await screen.findByText('Valid spec')).toBeInTheDocument();
    expect(await screen.findByText('docs endpoint down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(
      screen.queryByText('No documents for this kind.'),
    ).not.toBeInTheDocument();
  });
});

describe('ArtifactsView detail focus (BC-VI-009)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('moves focus to the artifact detail on selection and back to its row on Escape', async () => {
    mockArtifacts([VALID_ARTIFACT]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: VALID_ARTIFACT });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Valid spec'));

    expect(
      await screen.findByRole('heading', { name: 'Valid spec' }),
    ).toBeInTheDocument();
    const detail = document.getElementById('artifact-detail');
    expect(detail).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(detail));
    const row = document.getElementById(`artifact-row-${VALID_ARTIFACT.id}`);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveAttribute('aria-controls', 'artifact-detail');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Valid spec' }),
      ).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it('moves focus into the doc detail on selection and back to its row on Escape', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [{
        name: 'notes.md', dir: 'specs', title: 'Artifact notes',
        bytes: 20, updatedAt: '2026-01-01T00:00:00.000Z',
      }],
    });
    vi.spyOn(api, 'artifactDoc').mockResolvedValue({
      kind: 'spec', name: 'notes.md', dir: 'specs',
      doc: '# Artifact notes body', bytes: 20,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const user = userEvent.setup();
    renderArtifacts();

    const row = await screen.findByRole('button', { name: /Artifact notes/ });
    expect(row).toHaveAttribute('id', 'artifact-doc-row-notes.md');
    expect(row).toHaveAttribute('aria-expanded', 'false');

    await user.click(row);

    expect(
      await screen.findByRole('heading', { name: 'Artifact notes body' }),
    ).toBeInTheDocument();
    const panel = document.getElementById('artifact-doc-detail');
    expect(panel).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(panel));
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveAttribute('aria-controls', 'artifact-doc-detail');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.getElementById('artifact-doc-detail')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  // 506 P2-1: arrow selection in the artifact table from no selection
  // opens the detail data but must not steal focus into it.
  it('arrowing the artifact table selects without stealing focus to the detail (506)', async () => {
    mockArtifacts([VALID_ARTIFACT, SECOND_ARTIFACT]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: SECOND_ARTIFACT });
    const user = userEvent.setup();
    renderArtifacts();

    expect(await screen.findByText('Valid spec')).toBeInTheDocument();
    const firstRow = document.getElementById(
      `artifact-row-${VALID_ARTIFACT.id}`)!;
    const secondRow = document.getElementById(
      `artifact-row-${SECOND_ARTIFACT.id}`)!;
    firstRow.focus();

    await user.keyboard('{ArrowDown}');
    // Selection roved to the second artifact: expanded row + detail
    // region named after it (the panel body has no title heading).
    await waitFor(() =>
      expect(secondRow).toHaveAttribute('aria-expanded', 'true'));
    expect(screen.getByRole('region', { name: /Second spec/ }))
      .toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(secondRow));
    expect(document.activeElement).not.toBe(
      document.getElementById('artifact-detail'));
  });

  // 506 P3 + P2-1: DocListItem (artifact docs) keyboard contract —
  // ArrowDown/ArrowUp/Home/End rove selection+focus between doc rows
  // and never steal focus into the doc panel.
  it('DocListItem arrows/Home/End rove without stealing focus to the doc panel (506)', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [], malformed: [], truncated: false,
    });
    const docRow = (name: string, title: string) => ({
      name, dir: 'specs', title, bytes: 20,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [
        docRow('one.md', 'First doc'),
        docRow('two.md', 'Second doc'),
        docRow('three.md', 'Third doc'),
      ],
    });
    vi.spyOn(api, 'artifactDoc').mockImplementation(
      async (_kind, name: string) => ({
        kind: 'spec', name, dir: 'specs',
        doc: `# Body of ${name}`, bytes: 20,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    const user = userEvent.setup();
    renderArtifacts();

    const first = await screen.findByRole('button', { name: /First doc/ });
    const second = await screen.findByRole('button', { name: /Second doc/ });
    const third = await screen.findByRole('button', { name: /Third doc/ });
    first.focus();

    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(second).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(document.activeElement).not.toBe(
      document.getElementById('artifact-doc-detail'));

    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(first).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(first));

    await user.keyboard('{End}');
    await waitFor(() => expect(third).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(third));

    await user.keyboard('{Home}');
    await waitFor(() => expect(first).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect(document.activeElement).not.toBe(
      document.getElementById('artifact-doc-detail'));
  });

  it('recovers the first-row tab stop when a reload removes the selected artifact (345)', async () => {
    let current = [VALID_ARTIFACT, SECOND_ARTIFACT];
    vi.spyOn(api, 'artifacts').mockImplementation(async () => ({
      kind: 'spec', artifacts: current, malformed: [], truncated: false,
    }));
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec', docs: [],
    });
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: VALID_ARTIFACT });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Second spec'));
    expect(
      await screen.findByRole('heading', { name: 'Valid spec' }),
    ).toBeInTheDocument();

    current = [VALID_ARTIFACT];
    fireEvent(window, new Event('sg:api-reload'));

    await waitFor(() => expect(
      document.querySelectorAll('[data-slot="selectable-row"]'),
    ).toHaveLength(1));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-slot="selectable-row"]'));
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[0].id).toBe(`artifact-row-${VALID_ARTIFACT.id}`);
    expect(rows[0]).toHaveAttribute('aria-expanded', 'false');
    for (const el of document.querySelectorAll('[aria-controls]')) {
      expect(document.getElementById(el.getAttribute('aria-controls') as string))
        .not.toBeNull();
    }
  });

  it('returns focus to the origin doc row when closing the doc panel with X (345)', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [{
        name: 'notes.md', dir: 'specs', title: 'Artifact notes',
        bytes: 20, updatedAt: '2026-01-01T00:00:00.000Z',
      }],
    });
    vi.spyOn(api, 'artifactDoc').mockResolvedValue({
      kind: 'spec', name: 'notes.md', dir: 'specs',
      doc: '# Artifact notes body', bytes: 20,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const user = userEvent.setup();
    renderArtifacts();

    const row = await screen.findByRole('button', { name: /Artifact notes/ });
    await user.click(row);

    expect(
      await screen.findByRole('heading', { name: 'Artifact notes body' }),
    ).toBeInTheDocument();
    // aria-controls references the complete DocPanel aside.
    const panel = document.getElementById('artifact-doc-detail');
    expect(panel?.tagName).toBe('ASIDE');
    expect(row).toHaveAttribute('aria-controls', 'artifact-doc-detail');

    await user.click(screen.getByRole('button', { name: /Close/ }));

    await waitFor(() =>
      expect(document.getElementById('artifact-doc-detail')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(row));
  });
});
