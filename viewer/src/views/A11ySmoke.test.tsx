import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { TooltipProvider } from '@/components/ui/tooltip';
import { api, type Metrics, type TaskList, type WorkspaceSummary } from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
import { BoardView } from './BoardView';
import { CapturesView } from './CapturesView';
import { MetricsView } from './MetricsView';

// W-10: smoke axe over one representative view per navigation group
// (Today: Board, Log: Captures, System: Metrics). The harness asserts zero
// critical/serious violations; it complements, never replaces, the
// per-view unit tests.
async function expectNoBlockingViolations(container: HTMLElement) {
  const results = await axe.run(container, { resultTypes: ['violations'] });
  const blocking = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(blocking.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

const WORKFLOW = {
  workflow: {
    schemaVersion: 1,
    initial: 'PLAN',
    transitions: {
      PLAN: ['ACT', 'STALL', 'ABANDON'],
      ACT: ['VERIFY', 'STALL', 'ABANDON'],
      VERIFY: ['ACT', 'STALL', 'ABANDON'],
      STALL: ['PLAN', 'ABANDON'],
      ABANDON: [],
    },
    actions: {},
  },
} as Awaited<ReturnType<typeof api.workflow>>;

const EMPTY_TASKS: TaskList = { tasks: [], malformed: [], truncated: false };

const WORKSPACE = {
  project: {
    name: 'demo', configPath: '.scopegrain/config.json',
    methodology: 'organic-sdd', locale: 'en', hosts: [], paths: {},
  },
  workspace: null,
  counts: {
    tasks: 0, tasksByState: {}, malformedTasks: 0, plans: 0,
    artifacts: {}, captures: 0, journalOperations: 0,
  },
} as unknown as WorkspaceSummary;

const METRICS: Metrics = {
  schemaVersion: 1,
  tasks: {
    total: 0, byState: {}, byBacklog: {}, byType: {},
    byPriority: {}, byDisposition: {},
  },
  verification: {
    checksTotal: 0, checksPassed: 0, passRate: null,
    firstTryTotal: 0, firstTryPass: 0, firstTryRate: null,
  },
  durationMs: { p50: null, p95: null, p99: null },
  skillOutcomes: {},
  malformed: [],
};

describe('viewer axe smoke per navigation group (W-10)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('Board view (Today group) has no critical/serious violations', async () => {
    vi.spyOn(api, 'workflow').mockResolvedValue(WORKFLOW);
    vi.spyOn(api, 'tasks').mockResolvedValue(EMPTY_TASKS);
    const { container } = render(
      <TooltipProvider><BoardView /></TooltipProvider>,
    );
    await screen.findByText('No tasks recorded yet.');
    await expectNoBlockingViolations(container);
  });

  it('Captures/Proposals view (Log group) has no critical/serious violations', async () => {
    vi.spyOn(api, 'workspace').mockResolvedValue(WORKSPACE);
    vi.spyOn(api, 'captures').mockResolvedValue({
      captures: [], malformed: [], truncated: false,
    });
    const { container } = render(
      <TooltipProvider><CapturesView /></TooltipProvider>,
    );
    await screen.findByText('No captures recorded.');
    await expectNoBlockingViolations(container);
  });

  it('Metrics view (System group) has no critical/serious violations', async () => {
    vi.spyOn(api, 'metrics').mockResolvedValue(METRICS);
    const { container } = render(<MetricsView />);
    await screen.findByText('Durations');
    await expectNoBlockingViolations(container);
  });
});
