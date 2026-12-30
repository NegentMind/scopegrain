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
      screen.getByText('specs/broken.json: ARTIFACT_INVALID bad artifact'),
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
      screen.getByText('specs/broken.json: ARTIFACT_INVALID bad artifact'),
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

  // 509 (5): the full specDigest is visible text in the binding —
  // not sr-only + title-attr only with the visible part aria-hidden.
  it('shows the full specDigest visibly in the design binding (509)', async () => {
    const design: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '88888888-9999-0000-1111-222222222222',
      kind: 'design',
      title: 'Digest design',
      data: { specId: 'spec-9', specDigest: 'a'.repeat(64) },
    };
    mockArtifacts([design]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: design });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Digest design'));

    const digest = await screen.findByText('a'.repeat(64));
    expect(digest.closest('.sr-only')).toBeNull();
    expect(digest.closest('[aria-hidden="true"]')).toBeNull();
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
    // 734: expansion lives on the row's disclosure button, never on the
    // <tr> (axe aria-conditional-attr).
    const disclosure = row?.querySelector('[data-slot="row-disclosure"]');
    expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    expect(disclosure).toHaveAttribute('aria-controls', 'artifact-detail');
    expect(row).not.toHaveAttribute('aria-expanded');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Valid spec' }),
      ).not.toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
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
    // 499: the row id carries dir+name, not name alone.
    expect(row).toHaveAttribute('id', 'artifact-doc-row-specs/notes.md');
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
    // 734: the expansion is on the row's disclosure button.
    await waitFor(() => expect(
      secondRow.querySelector('[data-slot="row-disclosure"]'),
    ).toHaveAttribute('aria-expanded', 'true'));
    expect(secondRow).not.toHaveAttribute('aria-expanded');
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
    // 734: no aria-expanded on the <tr>; the disclosure button carries it.
    expect(rows[0]).not.toHaveAttribute('aria-expanded');
    expect(rows[0].querySelector('[data-slot="row-disclosure"]'))
      .toHaveAttribute('aria-expanded', 'false');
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

  // 499 point (2): two docs with the same name in different dirs
  // (canonical vs legacy) must not collide in row id, selection,
  // tab stop, detail fetch or focus return. The list payload carries
  // `dir` per doc (ArtifactDocSummary.dir); identity is dir+name.
  it('distinguishes same-name docs in different dirs by dir+name identity (499)', async () => {
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [], malformed: [], truncated: false,
    });
    const docRow = (dir: string, title: string) => ({
      name: 'shared.md', dir, title, bytes: 20,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [
        docRow('a-dir', 'Canonical shared'),
        docRow('b-dir', 'Legacy shared'),
      ],
    });
    const docSpy = vi.spyOn(api, 'artifactDoc').mockImplementation(
      async (_kind, name: string, dir?: string) => ({
        kind: 'spec', name, dir: dir ?? 'a-dir',
        doc: `# Body of ${dir ?? 'a-dir'} ${name}`, bytes: 20,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    const user = userEvent.setup();
    renderArtifacts();

    const first = await screen.findByRole('button', { name: /Canonical shared/ });
    const second = await screen.findByRole('button', { name: /Legacy shared/ });
    // Distinct, dir-carrying row ids (name-only ids would duplicate).
    expect(first).toHaveAttribute('id', 'artifact-doc-row-a-dir/shared.md');
    expect(second).toHaveAttribute('id', 'artifact-doc-row-b-dir/shared.md');
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'false');

    await user.click(second);

    // The detail fetch is disambiguated by dir, and only the selected
    // (second) row expands / takes the tab stop.
    await waitFor(() =>
      expect(docSpy).toHaveBeenCalledWith('spec', 'shared.md', 'b-dir'));
    expect(
      await screen.findByRole('heading', { name: 'Body of b-dir shared.md' }),
    ).toBeInTheDocument();
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    expect(first.tabIndex).toBe(-1);
    expect(second.tabIndex).toBe(0);

    // Closing returns focus to the origin (second) row, not the first
    // same-name row (345/436 contract, now dir-aware).
    await user.click(screen.getByRole('button', { name: /Close/ }));
    await waitFor(() =>
      expect(document.getElementById('artifact-doc-detail')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(second).toHaveAttribute('aria-expanded', 'false');
  });
});

// 484: fixtures below mirror the production typed-data shapes pinned
// server-side in tests/api-viewer-contract.test.mjs (prepareSpecification
// / prepareOutcomeEvidence / prepareMigrationArtifact). The generic
// ArtifactPanel render must surface every top-level key: a server-side
// key rename breaks the contract test there and this view test here.
describe('ArtifactsView real production shapes (484)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders every production spec data key generically', async () => {
    const spec: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '88888888-9999-0000-1111-222222222222',
      kind: 'spec',
      schemaVersion: 2,
      title: 'Production spec',
      data: {
        schemaVersion: 1,
        originalRequest: 'verbatim production request',
        outcome: { statement: 'o', evidencePlan: 'e' },
        requirements: [{
          id: 'REQ-1', statement: 's',
          scenarios: [{ id: 'SC-1', given: 'g', when: 'w', then: 't' }],
        }],
        scope: ['src/a'],
        constraints: ['no new deps'],
        nonGoals: ['redesign'],
        openQuestions: [],
      },
    };
    mockArtifacts([spec]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: spec });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Production spec'));

    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    for (const key of ['schemaVersion', 'originalRequest', 'outcome',
      'requirements', 'scope', 'constraints', 'nonGoals', 'openQuestions']) {
      expect(screen.getByText(key)).toBeInTheDocument();
    }
    expect(screen.getByText('verbatim production request'))
      .toBeInTheDocument();
    expect(screen.getByText(/"statement": "o"/)).toBeInTheDocument();
    expect(screen.getByText(/"id": "REQ-1"/)).toBeInTheDocument();
  });

  it('renders every production report data key generically', async () => {
    const report: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '99999999-0000-1111-2222-333333333333',
      kind: 'report',
      schemaVersion: 2,
      title: 'Production report',
      data: {
        schemaVersion: 1,
        taskId: '11111111-1111-4111-8111-111111111111',
        taskRevision: 3,
        taskDigest: 'a'.repeat(64),
        specId: '22222222-2222-4222-8222-222222222222',
        specDigest: 'b'.repeat(64),
        designDigest: 'c'.repeat(64),
        planDigest: null,
        verificationDigest: 'd'.repeat(64),
      },
    };
    mockArtifacts([report]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: report });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Production report'));

    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    for (const key of ['taskId', 'taskRevision', 'taskDigest', 'specId',
      'specDigest', 'designDigest', 'planDigest', 'verificationDigest']) {
      expect(screen.getByText(key)).toBeInTheDocument();
    }
    expect(screen.getByText('a'.repeat(64))).toBeInTheDocument();
  });

  it('renders every production migration data key generically', async () => {
    const assessmentShape = {
      schemaVersion: 1, request: 'r', intent: 'change',
      authorization: { status: 'authorized', actor: 'a', reference: 'ref' },
      understanding: 'sufficient', uncertainty: 'resolved',
      risk: 'contained', riskCategories: [],
      continuity: 'diff-sufficient', evidence: ['e'],
      preferredRoute: 'sdd',
    };
    const migration: ArtifactSummary = {
      ...VALID_ARTIFACT,
      id: '00000000-1111-2222-3333-444444444444',
      kind: 'migration',
      schemaVersion: 2,
      title: 'Production migration',
      data: {
        schemaVersion: 1,
        operation: 'bind-formal-task',
        migrationKey: 'e'.repeat(64),
        task: {
          id: '11111111-1111-4111-8111-111111111111', title: 't',
          contract: 'c', authorContext: 'a', scope: ['src/a'],
          createdAt: '2026-01-01T00:00:00.000Z', observedRevision: 0,
          beforeStaticDigest: 'f'.repeat(64),
        },
        binding: {
          specId: '22222222-2222-4222-8222-222222222222',
          specDigest: 'a'.repeat(64),
          designId: '33333333-3333-4333-8333-333333333333',
          designDigest: 'b'.repeat(64),
          planKey: null,
          scenarioRefs: [{ requirementId: 'R1', scenarioId: 'S1' }],
        },
        methodology: {
          change: 'replace', before: assessmentShape,
          after: assessmentShape,
        },
        areaIds: ['44444444-4444-4444-8444-444444444444'],
        afterStaticDigest: 'c'.repeat(64),
        reason: 'contract fixture migration',
      },
    };
    mockArtifacts([migration]);
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact: migration });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Production migration'));

    expect(await screen.findByText('Structured data')).toBeInTheDocument();
    for (const key of ['operation', 'migrationKey', 'task', 'binding',
      'methodology', 'areaIds', 'afterStaticDigest', 'reason']) {
      expect(screen.getByText(key)).toBeInTheDocument();
    }
    expect(screen.getByText('bind-formal-task')).toBeInTheDocument();
    expect(screen.getByText(/"beforeStaticDigest"/)).toBeInTheDocument();
    expect(screen.getByText(/"scenarioRefs"/)).toBeInTheDocument();
  });
});

describe('ArtifactsView internal markdown links (W-01)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
    window.location.hash = '';
  });

  it('keeps the route and artifact doc open when a relative link is clicked', async () => {
    window.location.hash = '#/artifacts';
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec',
      docs: [
        {
          name: 'alpha.md', dir: 'specs', title: 'Alpha artifact doc',
          bytes: 10, updatedAt: '2026-12-01T10:00:00.000Z',
        },
        {
          name: 'beta.md', dir: 'specs', title: 'Beta artifact doc',
          bytes: 10, updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    });
    vi.spyOn(api, 'artifactDoc').mockImplementation(
      async (_kind, name) => ({
        kind: 'spec' as const, name, dir: 'specs',
        doc: name === 'alpha.md'
          ? '# Alpha artifact\n\n[Go beta](beta.md)'
          : '# Beta artifact',
        bytes: 20,
        updatedAt: '2026-12-01T10:00:00.000Z',
      }),
    );
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByRole('button', {
      name: /Alpha artifact doc/,
    }));
    await user.click(await screen.findByRole('link', { name: 'Go beta' }));

    expect(await screen.findByRole('heading', { name: 'Beta artifact' }))
      .toBeInTheDocument();
    expect(window.location.hash).toBe('#/artifacts');
    expect(document.getElementById('artifact-doc-detail')).not.toBeNull();
  });

  it('keeps the route and artifact detail open when a body relative link is clicked', async () => {
    window.location.hash = '#/artifacts';
    const artifact: ArtifactSummary = {
      ...VALID_ARTIFACT,
      body: '# Valid spec\n\n[Missing](missing.md)',
    };
    vi.spyOn(api, 'artifacts').mockResolvedValue({
      kind: 'spec', artifacts: [artifact], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'artifactDocs').mockResolvedValue({
      kind: 'spec', docs: [],
    });
    vi.spyOn(api, 'artifact').mockResolvedValue({ artifact });
    const user = userEvent.setup();
    renderArtifacts();

    await user.click(await screen.findByText('Valid spec'));
    await user.click(await screen.findByRole('link', { name: 'Missing' }));

    expect(window.location.hash).toBe('#/artifacts');
    expect(document.getElementById('artifact-detail')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Valid spec' }))
      .toBeInTheDocument();
  });
});
