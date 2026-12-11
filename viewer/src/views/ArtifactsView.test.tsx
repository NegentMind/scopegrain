import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
