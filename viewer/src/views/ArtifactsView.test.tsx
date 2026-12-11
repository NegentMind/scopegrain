import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
