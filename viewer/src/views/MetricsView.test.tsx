import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  api, type Metrics, type OutcomeMetrics, type RetentionSignals,
  type SessionConsumption, type SurfaceUsage, type SurfaceUsageSection,
  type VerifyRunMetrics,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { MetricsView } from './MetricsView';

const BASE: Metrics = {
  schemaVersion: 1,
  tasks: {
    total: 0,
    byState: {},
    byBacklog: {},
    byType: {},
    byPriority: {},
    byDisposition: {},
  },
  verification: {
    checksTotal: 0,
    checksPassed: 0,
    passRate: null,
    firstTryTotal: 0,
    firstTryPass: 0,
    firstTryRate: null,
  },
  durationMs: { p50: null, p95: null, p99: null },
  skillOutcomes: {},
  malformed: [],
};

function sc(overrides: Partial<SessionConsumption>): SessionConsumption {
  return {
    posture: 'real',
    provider: 'devin',
    sessionId: 's1',
    acu: { used: 3, limit: 20 },
    tokens: { prompt: 4, completion: 6, total: 10 },
    source: 'api',
    estimator: null,
    fetchedAt: '2026-01-01T00:00:00.000Z',
    reason: null,
    ...overrides,
  };
}

function mockMetrics(m: Metrics) {
  vi.spyOn(api, 'metrics').mockResolvedValue(m);
}

describe('MetricsView session consumption', () => {
  beforeEach(() => {
    setLocale('en', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides the section when sessionConsumption is absent', async () => {
    mockMetrics(BASE);
    render(<MetricsView />);
    await screen.findByText('Durations');
    expect(screen.queryByText('Session consumption')).toBeNull();
  });

  it('renders real posture with ACU and tokens', async () => {
    mockMetrics({ ...BASE, sessionConsumption: sc({}) });
    render(<MetricsView />);
    await screen.findByText('Session consumption');
    expect(screen.getByTestId('posture-badge')).toHaveTextContent('real');
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('4/6/10')).toBeInTheDocument();
  });

  it('renders estimated posture with estimator id', async () => {
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({
        posture: 'estimated',
        acu: null,
        tokens: { prompt: 10, completion: 0, total: 10 },
        source: 'estimator',
        estimator: 'utf8-bytes/4',
      }),
    });
    render(<MetricsView />);
    await screen.findByText('Session consumption');
    expect(screen.getByTestId('posture-badge')).toHaveTextContent('estimated');
    expect(screen.getByText('utf8-bytes/4')).toBeInTheDocument();
  });

  it('renders declared posture badge', async () => {
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({ posture: 'declared', acu: null, source: 'none' }),
    });
    render(<MetricsView />);
    await screen.findByText('Session consumption');
    expect(screen.getByTestId('posture-badge')).toHaveTextContent('declared');
  });

  it('renders unavailable with dashes and reason posture', async () => {
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({
        posture: 'unavailable',
        acu: null,
        tokens: null,
        reason: 'no_credentials',
      }),
    });
    render(<MetricsView />);
    await screen.findByText('Session consumption');
    expect(screen.getByTestId('posture-badge')).toHaveTextContent('unavailable');
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
  });

  it('renders the verification rate from checksPassed/checksTotal (contract)', async () => {
    // Regression for BC-VI-004: the API emits checksPassed/checksTotal; the
    // old passed/checks reads rendered '-' and 0/0 with real data.
    mockMetrics({
      ...BASE,
      verification: {
        checksTotal: 4, checksPassed: 3, passRate: 0.75,
        firstTryTotal: 0, firstTryPass: 0, firstTryRate: null,
      },
    });
    render(<MetricsView />);
    expect(await screen.findByText('75.0%')).toBeInTheDocument();
    expect(screen.getByText('3/4')).toBeInTheDocument();
  });

  it('localizes posture badges in Spanish', async () => {
    setLocale('es', { persist: false });
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({ posture: 'estimated', acu: null,
        source: 'estimator', estimator: 'utf8-bytes/4' }),
    });
    render(<MetricsView />);
    await screen.findByText('Consumo de sesión');
    expect(screen.getByTestId('posture-badge')).toHaveTextContent('estimado');
  });
});

// BC-VI-006: Metrics.malformed must surface (file: code), never drop silently.
describe('MetricsView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders malformed entries as file: code under the content', async () => {
    mockMetrics({
      ...BASE,
      tasks: { ...BASE.tasks, total: 2 },
      malformed: [
        {
          file: '.scopegrain/tasks/T-9/task.json',
          error: { code: 'INVALID_JSON', message: 'parse failed' },
        },
      ],
    });
    render(<MetricsView />);
    expect(
      await screen.findByText(/malformed entries \(surfaced, not dropped\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('.scopegrain/tasks/T-9/task.json: INVALID_JSON parse failed'),
    ).toBeInTheDocument();
  });

  // 366 (6): the tasks section owns its empty box (tasks.empty) when
  // total===0; it must not conflate with the skillOutcomes empty box
  // (memory.empty, 'No entries yet') further down the card.
  it('shows its own tasks empty box when tasks.total is 0 (366)', async () => {
    mockMetrics({ ...BASE });
    render(<MetricsView />);

    expect(await screen.findByText('No tasks recorded yet.'))
      .toBeInTheDocument();
    // The skill-outcomes section keeps its own, distinct empty text.
    expect(screen.getByText('No entries yet')).toBeInTheDocument();
  });

  it('shows an honest empty box plus the note when nothing valid parsed', async () => {
    mockMetrics({
      ...BASE,
      malformed: [
        {
          file: '.scopegrain/tasks/T-9/task.json',
          error: { code: 'INVALID_JSON', message: 'parse failed' },
        },
      ],
    });
    render(<MetricsView />);
    expect(await screen.findByText('No entries yet')).toBeInTheDocument();
    expect(
      screen.getByText('.scopegrain/tasks/T-9/task.json: INVALID_JSON parse failed'),
    ).toBeInTheDocument();
  });
});

describe('MetricsView outcomes and session tokens (BC-VD-009)', () => {
  beforeEach(() => {
    setLocale('en', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders outcomes and session tokens when the payload carries them', async () => {
    mockMetrics({
      ...BASE,
      outcomes: {
        count: 10,
        byTerminalState: { CLOSE: 7, ABANDON: 3 },
        coverage: { full: 6, partial: 3, unavailable: 1 },
        transiciones: { total: 42, media: 4.2 },
        reworks: { total: 5, tasa: 0.5 },
        duracionMs: { p50: 60_000, p95: 180_000, p99: null },
        estTok: { total: 12000, p50: 900 },
        intervenciones: { total: 8, media: 0.8 },
        tokens: { realTotal: 3000, realCoverage: 0.4 },
      },
      sessionTokens: { prompt: 100, completion: 50, total: 150 },
    });
    render(<MetricsView />);

    expect(await screen.findByText('Outcomes')).toBeInTheDocument();
    expect(screen.getByText(/By terminal state: CLOSE/)).toBeInTheDocument();
    expect(screen.getByText('42 · 4.20')).toBeInTheDocument();
    expect(screen.getByText('5 · 0.50')).toBeInTheDocument();
    expect(screen.getByText('12000')).toBeInTheDocument();
    expect(screen.getByText('3000')).toBeInTheDocument();
    expect(screen.getByText('40.0%')).toBeInTheDocument();
    expect(screen.getByText(/not observed consumption/)).toBeInTheDocument();
    expect(screen.getByText('100/50/150')).toBeInTheDocument();
  });

  it('hides outcomes when the payload carries none', async () => {
    mockMetrics(BASE);
    render(<MetricsView />);
    await screen.findByText('Durations');
    expect(screen.queryByText('Outcomes')).toBeNull();
    expect(screen.queryByText(/Session tokens/)).toBeNull();
  });

  it('does not declare truncation when the sessions window is whole (BC-VD-010 negative)', async () => {
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({ sessions: 10, sessionsTruncated: false }),
    });
    render(<MetricsView />);

    expect(await screen.findByText('Session consumption'))
      .toBeInTheDocument();
    expect(screen.getByText(/Sessions/)).toBeInTheDocument();
    expect(screen.queryByText(/truncated by API/)).toBeNull();
  });

  it('declares a truncated sessions window in the consumption section (BC-VD-010)', async () => {
    mockMetrics({
      ...BASE,
      sessionConsumption: sc({ sessions: 500, sessionsTruncated: true }),
    });
    render(<MetricsView />);

    expect(await screen.findByText(/500/)).toBeInTheDocument();
    // Sessions, ACU and token rows all derive from the capped window.
    expect(screen.getAllByText(/truncated by API/).length)
      .toBeGreaterThanOrEqual(3);
  });

  it('renders session tokens even without outcomes, and null real tokens honestly', async () => {
    mockMetrics({
      ...BASE,
      sessionTokens: { prompt: 1, completion: 2, total: 3 },
    });
    const first = render(<MetricsView />);
    expect(await screen.findByText('1/2/3')).toBeInTheDocument();
    expect(screen.queryByText('Outcomes')).toBeNull();
    first.unmount();

    mockMetrics({
      ...BASE,
      outcomes: {
        count: 2,
        byTerminalState: { CLOSE: 2 },
        coverage: { full: 0, partial: 0, unavailable: 2 },
        transiciones: { total: 0, media: null },
        reworks: { total: 0, tasa: null },
        duracionMs: { p50: null, p95: null, p99: null },
        estTok: { total: null, p50: null },
        intervenciones: { total: 0, media: null },
        tokens: { realTotal: null, realCoverage: 0 },
      },
    });
    render(<MetricsView />);
    expect(await screen.findByText('Outcomes')).toBeInTheDocument();
    // No provider on the HTTP path: real total stays an honest dash.
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.getByText('0.0%')).toBeInTheDocument();
    expect(screen.queryByText(/Session tokens/)).toBeNull();
  });
});

// 660: every Metrics table is data (label -> value under a titled section),
// so each data row carries a real row header (th scope=row) instead of an
// invented Metric/Value column row or a presentation role. The skill table
// keeps its real column headers (th scope=col via TableHead).
describe('MetricsView table headers (660)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('heads every table: row headers on label/value tables, col headers on skills', async () => {
    mockMetrics({
      ...BASE,
      tasks: {
        total: 6,
        byState: { 'state-a': 2 },
        byBacklog: { 'backlog-a': 1 },
        byType: { 'type-a': 1 },
        byPriority: { 'prio-a': 1 },
        byDisposition: { 'disp-a': 1 },
      },
      verification: {
        checksTotal: 4, checksPassed: 3, passRate: 0.75,
        firstTryTotal: 2, firstTryPass: 1, firstTryRate: 0.5,
      },
      skillOutcomes: { 'skill-a': { ok: 2, fail: 1 } },
      sessionConsumption: sc({ sessions: 5, estimator: 'utf8-bytes/4' }),
      sessionTokens: { prompt: 100, completion: 50, total: 150 },
      outcomes: {
        count: 10,
        byTerminalState: { CLOSE: 7 },
        coverage: { full: 6, partial: 3, unavailable: 1 },
        transiciones: { total: 42, media: 4.2 },
        reworks: { total: 5, tasa: 0.5 },
        duracionMs: { p50: 60_000, p95: 180_000, p99: null },
        estTok: { total: 12000, p50: 900 },
        intervenciones: { total: 8, media: 0.8 },
        tokens: { realTotal: 3000, realCoverage: 0.4 },
      },
    });
    const { container } = render(<MetricsView />);
    expect(await screen.findByText('state-a')).toBeInTheDocument();

    // Sweep replica: no table without any header cell, none demoted to
    // presentation (all of them carry label/value data).
    const tables = container.querySelectorAll('table');
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      expect(table.querySelectorAll('th').length).toBeGreaterThan(0);
    }
    expect(container.querySelectorAll('table[role="presentation"]'))
      .toHaveLength(0);

    // Row headers: first cell of every label/value row, scope=row.
    const rowHeaders = screen.getAllByRole('rowheader');
    expect(rowHeaders.length).toBeGreaterThan(0);
    for (const th of rowHeaders) {
      expect(th).toHaveAttribute('scope', 'row');
    }
    for (const label of [
      'state-a', 'backlog-a', 'type-a', 'prio-a', 'disp-a',
      'Pass rate', 'First-try rate', 'p50', 'ACU used',
      'Terminal outcomes', 'prompt/completion/total',
    ]) {
      const cell = screen.getByText(label);
      expect(cell.tagName).toBe('TH');
      expect(cell).toHaveAttribute('scope', 'row');
    }
    // Outcomes group row spans both columns as a row header too.
    const coverage = screen.getByText('Coverage');
    expect(coverage.tagName).toBe('TH');
    expect(coverage).toHaveAttribute('scope', 'row');
    expect(coverage).toHaveAttribute('colspan', '2');

    // Skills is a real column table and keeps its column headers.
    const colHeaders = screen.getAllByRole('columnheader');
    expect(colHeaders).toHaveLength(3);
    expect(colHeaders[0]).toHaveTextContent('Skill');
    for (const th of colHeaders) {
      expect(th).toHaveAttribute('scope', 'col');
    }
  });
});

// 486 (BC-VD-009 P3): the diagnostic counts inside
// outcomes.skillOutcomeCoverage must be visible with their magnitude
// under the skills table, not only the truncatedByApi flag on the heading.
describe('MetricsView skill outcome coverage (486)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  function outcomesWith(
    coverage: OutcomeMetrics['skillOutcomeCoverage'],
  ): OutcomeMetrics {
    return {
      count: 10,
      byTerminalState: { CLOSE: 10 },
      coverage: { full: 10, partial: 0, unavailable: 0 },
      transiciones: { total: 0, media: 0 },
      reworks: { total: 0, tasa: 0 },
      duracionMs: { p50: null, p95: null, p99: null },
      estTok: { total: null, p50: null },
      intervenciones: { total: 0, media: 0 },
      tokens: { realTotal: null, realCoverage: 0 },
      skillOutcomeCoverage: coverage,
    };
  }

  it('shows entries/skipped/malformed under the skills table when coverage is present', async () => {
    mockMetrics({
      ...BASE,
      skillOutcomes: { 'skill-a': { ok: 2, fail: 1 } },
      outcomes: outcomesWith({
        entries: 12, skipped: 3, malformed: 4, truncated: true,
      }),
    });
    render(<MetricsView />);

    const line = await screen.findByText(/12 entries · 3 skipped · 4 malformed/);
    expect(line).toHaveClass('text-muted-foreground');
    // The heading truncation annotation from BC-VD-009 is conserved.
    expect(screen.getByText(/Skill outcomes \(truncated by API\)/))
      .toBeInTheDocument();
  });

  it('shows the counts even when not truncated, and no line when coverage is absent', async () => {
    mockMetrics({
      ...BASE,
      skillOutcomes: { 'skill-a': { ok: 2, fail: 1 } },
      outcomes: outcomesWith({
        entries: 7, skipped: 0, malformed: 1, truncated: false,
      }),
    });
    const first = render(<MetricsView />);
    expect(await screen.findByText(/7 entries · 0 skipped · 1 malformed/))
      .toBeInTheDocument();
    expect(screen.queryByText(/truncated by API/)).toBeNull();
    first.unmount();

    clearApiCache();
    mockMetrics({
      ...BASE,
      skillOutcomes: { 'skill-a': { ok: 2, fail: 1 } },
      outcomes: outcomesWith(undefined),
    });
    render(<MetricsView />);
    expect(await screen.findByText('Outcomes')).toBeInTheDocument();
    expect(screen.queryByText(/entries · .* skipped · .* malformed/))
      .toBeNull();
  });

  it('localizes the coverage line in Spanish', async () => {
    setLocale('es', { persist: false });
    mockMetrics({
      ...BASE,
      skillOutcomes: { 'skill-a': { ok: 2, fail: 1 } },
      outcomes: outcomesWith({
        entries: 12, skipped: 3, malformed: 4, truncated: true,
      }),
    });
    render(<MetricsView />);

    expect(
      await screen.findByText(/12 entradas · 3 omitidas · 4 malformadas/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Outcomes por skill \(truncado por la API\)/))
      .toBeInTheDocument();
  });
});

function surfaceSection(
  overrides: Partial<SurfaceUsageSection> = {},
): SurfaceUsageSection {
  return {
    catalogSize: 3,
    usedCount: 0,
    neverCount: 3,
    byClass: { core: 0, occasional: 0, never: 3 },
    top: [],
    neverUsed: [],
    criticalNeverUsed: [],
    orphans: [],
    ...overrides,
  };
}

function surfaceUsage(overrides: Partial<SurfaceUsage> = {}): SurfaceUsage {
  return {
    schemaVersion: 1,
    window: {
      mode: 'bounded',
      now: '2026-12-20T00:00:00.000Z',
      from: '2026-11-20T00:00:00.000Z',
      days: 30,
      tail: null,
    },
    thresholds: { coreMinUses: 10, coreMinActiveDays: 3 },
    coverage: {
      eventsTotal: 2,
      skippedMalformed: 0,
      afterNow: 0,
      beforeWindow: 0,
      droppedByTail: 0,
      inWindow: 2,
      signals: { 'worklog-activity': 2 },
    },
    cli: surfaceSection(),
    mcp: surfaceSection({ catalogSize: 51, neverCount: 51 }),
    unknown: { bucketCount: 0, buckets: [] },
    reader: {
      logs: {},
      gateDecisions: { count: 0, entries: 0, malformed: 0, truncated: false },
      journal: {
        status: 'unavailable',
        reasonCode: 'WORKSPACE_NOT_FOUND',
        operations: 0,
        committedOperations: 0,
        skippedNonCommittedOperations: 0,
        events: 0,
      },
    },
    limits: [],
    ...overrides,
  };
}

// f1-progress-activity: the reviewer gap was "metrics (incl. --usage)
// readable in CLI and viewer". The viewer shows the same report read-only
// when the server received the CLI catalog, and renders nothing otherwise.
describe('MetricsView surface usage', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders catalog counts and the used-command table when present', async () => {
    mockMetrics({
      ...BASE,
      surfaceUsage: surfaceUsage({
        cli: surfaceSection({
          usedCount: 1,
          neverCount: 2,
          byClass: { core: 0, occasional: 1, never: 2 },
          top: [
            {
              name: 'activity record',
              uses: 2,
              activeDays: 1,
              firstAt: '2026-12-01T00:00:00.000Z',
              lastAt: '2026-12-01T00:00:00.000Z',
              classification: 'occasional',
              criticality: 'undeclared',
              signals: ['worklog-activity'],
            },
          ],
          criticalNeverUsed: ['init'],
        }),
        unknown: { bucketCount: 1, buckets: [] },
      }),
    });
    render(<MetricsView />);

    expect(await screen.findByText('Surface usage')).toBeInTheDocument();
    expect(screen.getByText(/30-day window/)).toBeInTheDocument();
    expect(screen.getByText(/Catalog: 3/)).toBeInTheDocument();
    expect(screen.getByText(/Catalog: 51/)).toBeInTheDocument();
    expect(screen.getByText('activity record')).toBeInTheDocument();
    expect(screen.getByText('occasional')).toBeInTheDocument();
    expect(screen.getByText(/Declared-critical, never attributed/))
      .toHaveTextContent('init');
    expect(screen.getByText(/Unknown-origin buckets: 1/)).toBeInTheDocument();
  });

  it('does not render the section when surfaceUsage is absent', async () => {
    mockMetrics(BASE);
    render(<MetricsView />);
    await screen.findByText('Durations');
    expect(screen.queryByText('Surface usage')).toBeNull();
  });

  it('localizes the section in Spanish', async () => {
    setLocale('es', { persist: false });
    mockMetrics({
      ...BASE,
      surfaceUsage: surfaceUsage({
        cli: surfaceSection({
          usedCount: 1,
          neverCount: 2,
          top: [
            {
              name: 'activity record',
              uses: 2,
              activeDays: 1,
              firstAt: '2026-12-01T00:00:00.000Z',
              lastAt: '2026-12-01T00:00:00.000Z',
              classification: 'occasional',
              criticality: 'undeclared',
              signals: ['worklog-activity'],
            },
          ],
        }),
      }),
    });
    render(<MetricsView />);

    expect(await screen.findByText('Uso de superficie')).toBeInTheDocument();
    expect(screen.getByText(/ventana de 30 días/)).toBeInTheDocument();
    expect(screen.getByText(/Catálogo: 3/)).toBeInTheDocument();
    expect(screen.getByText('ocasional')).toBeInTheDocument();
  });
});

function verifyRuns(
  overrides: Partial<VerifyRunMetrics> = {},
): VerifyRunMetrics {
  return {
    schemaVersion: 1,
    baseline: {
      declared: true,
      source: 'scripts/verify-timing-baseline.json',
      threshold: { multiplier: 1.5, minSlackMs: 750 },
      commandsDeclared: 1,
    },
    coverage: {
      approvedCommands: 2,
      commandsWithRuns: 1,
      commandsWithoutRuns: 1,
      artifactsScanned: 2,
      validArtifacts: 2,
      malformedArtifacts: 0,
      unmatchedArtifacts: 0,
      truncated: false,
    },
    commands: [{
      commandId: 'vc111111111111',
      command: 'npm test',
      cwd: '.',
      samples: 2,
      durationMs: { p50: 400, p95: 9000, last: 9000 },
      results: { pass: 1, fail: 1, error: 0 },
      budget: {
        declared: true,
        baselineMs: 5000,
        thresholdMs: 7500,
        status: 'regression',
        regressed: true,
        lastOverBudget: true,
        p95OverBudget: true,
        deltaMs: 4000,
        ratio: 1.8,
      },
    }],
    undeclaredBudgetCommands: 0,
    ...overrides,
  };
}

describe('MetricsView verification runs (ed44afc3)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('renders verify-run samples, percentiles, coverage and budget status', async () => {
    mockMetrics({ ...BASE, verifyRuns: verifyRuns() });
    render(<MetricsView />);

    expect(await screen.findByText('Verification runs')).toBeInTheDocument();
    expect(screen.getByText(/Approved commands: 2 · with runs: 1 · without runs: 1/))
      .toBeInTheDocument();
    expect(screen.getByText('npm test')).toBeInTheDocument();
    expect(screen.getByText('400 ms')).toBeInTheDocument();
    expect(screen.getAllByText('9.0 s').length).toBeGreaterThan(0);
    expect(screen.getByText('7.5 s')).toBeInTheDocument();
    expect(screen.getByText('over budget')).toBeInTheDocument();
    // The p50/p95 estimated-token labels are localized, never raw "(total)".
    expect(screen.queryByText(/\(total\)/)).toBeNull();
  });

  it('localizes verify-run labels and metrics in Spanish without raw keys', async () => {
    setLocale('es', { persist: false });
    mockMetrics({
      ...BASE,
      outcomes: {
        count: 0,
        byTerminalState: {},
        coverage: { full: 0, partial: 0, unavailable: 0 },
        transiciones: { total: 0, media: null },
        reworks: { total: 0, tasa: null },
        duracionMs: { p50: null, p95: null, p99: null },
        estTok: { total: null, p50: null },
        intervenciones: { total: 0, media: null },
        tokens: { realTotal: null, realCoverage: null },
      },
      verifyRuns: verifyRuns({
        commands: [{
          ...verifyRuns().commands[0],
          budget: {
            ...verifyRuns().commands[0].budget,
            status: 'ok',
            regressed: false,
          },
        }],
      }),
    });
    render(<MetricsView />);

    expect(await screen.findByText('Ejecuciones de verificación')).toBeInTheDocument();
    expect(screen.getByText('Comando')).toBeInTheDocument();
    expect(screen.getByText('Muestras')).toBeInTheDocument();
    expect(screen.getByText('Última')).toBeInTheDocument();
    expect(screen.getByText('dentro del presupuesto')).toBeInTheDocument();
    expect(screen.getByText('Total de tokens estimados')).toBeInTheDocument();
    expect(screen.getByText('Percentil 50 de tokens estimados')).toBeInTheDocument();
    expect(screen.queryByText(/\(total\)/)).toBeNull();
    expect(screen.queryByText(/\(p50\)/)).toBeNull();
  });

  it('hides the verification runs section when the payload carries none', async () => {
    mockMetrics(BASE);
    render(<MetricsView />);
    await screen.findByText('Durations');
    expect(screen.queryByText('Verification runs')).toBeNull();
  });
});

function retention(
  overrides: Partial<RetentionSignals> = {},
): RetentionSignals {
  return {
    schemaVersion: 1,
    privacy: {
      localOnly: true, externalTelemetry: false, automaticUpload: false,
      aggregateOnly: true, recordedDataOnly: true,
    },
    conversion: {
      status: 'ok', issues: 10, results: 4, resultsFail: 2, inProgress: 3,
      abandoned: 1, conversionRate: 0.4, outcomeRate: 2 / 3,
      coverage: { tasksConsidered: 10 }, limits: ['live-tasks-only'],
    },
    repeatedTeams: {
      status: 'ok', contexts: 3, recurringContexts: 1, repeatRate: 1 / 3,
      tasks: 10, tasksWithDistinctReviewer: 2,
      coverage: { tasks: 10, withAuthorContext: 10 },
      limits: ['free-text-contexts'],
    },
    hosts: {
      status: 'ok', configured: ['opencode'],
      recorded: [
        {
          host: 'opencode', configured: true, decisions: 4, activeDays: 2,
          returning: true, firstAt: '2026-12-01T00:00:00.000Z',
          lastAt: '2026-12-02T00:00:00.000Z',
        },
        {
          host: 'claude', configured: true, decisions: 0, activeDays: 0,
          returning: false, firstAt: null, lastAt: null,
        },
      ],
      untaggedDecisions: 1,
      coverage: {
        decisionsRead: 5, totalDecisions: 5, malformed: 0,
        truncated: false, segments: 1,
      },
      thresholds: { returningMinActiveDays: 2 },
      retentionRate: 0.5,
      limits: ['gate-decisions-only'],
    },
    defaultCost: {
      status: 'ok', posture: 'declared', estimator: 'utf8-bytes/4',
      outcomeSnapshots: {
        outcomes: 7, estimatedTokensTotal: 8000, estimatedTokensP50: 500,
        coverage: { full: 5, partial: 2, unavailable: 0 },
      },
      sessionTokens: {
        sessions: 2, posture: 'declared',
        declared: { prompt: 10, completion: 5, total: 15, events: 1 },
        estimated: { prompt: 40, completion: 10, total: 50, events: 1 },
        unavailableEvents: 0, truncated: false,
      },
      contextBytes: {
        available: true, requests: 2, bytesTotal: 2048, bytesMax: 1024,
      },
      limits: ['no-observed-metering'],
    },
    limits: ['no-external-telemetry', 'no-automatic-upload'],
    ...overrides,
  };
}

describe('MetricsView local retention signals', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('hides the panel when the payload carries no retentionSignals', async () => {
    mockMetrics(BASE);
    render(<MetricsView />);
    await screen.findByText('Durations');
    expect(screen.queryByText('Local retention signals')).toBeNull();
  });

  it('renders conversion, repeated teams, hosts and default cost', async () => {
    mockMetrics({ ...BASE, retentionSignals: retention() });
    render(<MetricsView />);

    expect(await screen.findByText('Local retention signals'))
      .toBeInTheDocument();
    expect(screen.getByText('Issues → results conversion')).toBeInTheDocument();
    expect(screen.getByText('40.0%')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();
    expect(screen.getByText('Repeated teams (context proxy)'))
      .toBeInTheDocument();
    expect(screen.getByText('Retention by host')).toBeInTheDocument();
    expect(screen.getByText('opencode')).toBeInTheDocument();
    expect(screen.getByText('returning')).toBeInTheDocument();
    expect(screen.getByText('no recorded activity')).toBeInTheDocument();
    expect(screen.getByText('Measured default cost')).toBeInTheDocument();
    expect(screen.getByText('8000')).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
    expect(screen.getByText('50')).toBeInTheDocument();
    expect(screen.getByText('2048 B (max 1024 B)')).toBeInTheDocument();
    expect(screen.getByText('1 gate decision(s) have no host token.'))
      .toBeInTheDocument();
    expect(screen.getByText('No external telemetry is collected or sent.'))
      .toBeInTheDocument();
  });

  it('shows explicit empty states when a signal has no recorded data', async () => {
    mockMetrics({
      ...BASE,
      retentionSignals: retention({
        conversion: {
          status: 'empty', issues: 0, results: 0, resultsFail: 0,
          inProgress: 0, abandoned: 0, conversionRate: null,
          outcomeRate: null, coverage: { tasksConsidered: 0 },
          limits: ['live-tasks-only'],
        },
        repeatedTeams: {
          status: 'empty', contexts: 0, recurringContexts: 0,
          repeatRate: null, tasks: 0, tasksWithDistinctReviewer: 0,
          coverage: { tasks: 0, withAuthorContext: 0 },
          limits: ['free-text-contexts'],
        },
        hosts: {
          status: 'empty', configured: ['opencode'], recorded: [],
          untaggedDecisions: 0,
          coverage: {
            decisionsRead: 0, totalDecisions: 0, malformed: 0,
            truncated: false, segments: 0,
          },
          thresholds: { returningMinActiveDays: 2 },
          retentionRate: null, limits: ['gate-decisions-only'],
        },
        defaultCost: {
          status: 'empty', posture: 'unavailable', estimator: 'utf8-bytes/4',
          outcomeSnapshots: {
            outcomes: 0, estimatedTokensTotal: null, estimatedTokensP50: null,
            coverage: { full: 0, partial: 0, unavailable: 0 },
          },
          sessionTokens: {
            sessions: 0, posture: 'unavailable',
            declared: { prompt: 0, completion: 0, total: 0, events: 0 },
            estimated: { prompt: 0, completion: 0, total: 0, events: 0 },
            unavailableEvents: 0, truncated: false,
          },
          contextBytes: {
            available: false, requests: 0, bytesTotal: 0, bytesMax: 0,
          },
          limits: ['no-observed-metering'],
        },
      }),
    });
    render(<MetricsView />);

    expect(await screen.findByText('Local retention signals'))
      .toBeInTheDocument();
    expect(screen.getByText(
      'No tasks recorded yet, so there is no conversion to derive.',
    )).toBeInTheDocument();
    expect(screen.getByText(
      'No author contexts recorded; repeated teams cannot be derived.',
    )).toBeInTheDocument();
    expect(screen.getByText(
      'No host-tagged gate decisions recorded yet.',
    )).toBeInTheDocument();
    expect(screen.getByText(
      'No recorded token estimate, declared session tokens or context bytes yet.',
    )).toBeInTheDocument();
  });

  it('localizes the panel in Spanish', async () => {
    setLocale('es', { persist: false });
    mockMetrics({ ...BASE, retentionSignals: retention() });
    render(<MetricsView />);

    expect(await screen.findByText('Señales locales de retención'))
      .toBeInTheDocument();
    expect(screen.getByText('Conversión issues → resultados'))
      .toBeInTheDocument();
    expect(screen.getByText('Equipos repetidos (proxy de contexto)'))
      .toBeInTheDocument();
    expect(screen.getByText('Retención por host')).toBeInTheDocument();
    expect(screen.getByText('Coste por defecto medido')).toBeInTheDocument();
    expect(screen.getByText('No se recoge ni envía telemetría externa.'))
      .toBeInTheDocument();
  });
});
