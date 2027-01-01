import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type GraphFiles,
  type GraphTaskNode,
  type MalformedEntry,
  type TaskSummary,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache, setApiCache } from '@/lib/useApi';
import { GraphView } from './GraphView';

const TASK_MALFORMED: MalformedEntry = {
  file: 'broken-task.json',
  error: { code: 'MALFORMED_NAME', message: 'filename is not a valid id' },
};

const PLAN_MALFORMED: MalformedEntry = {
  file: 'broken-plan.json',
  error: { code: 'MALFORMED_NAME', message: 'filename is not a valid id' },
};

function graphFiles(
  progressMalformed = 0,
  activityMalformed = 0,
  malformed: MalformedEntry[] = [],
  tasks: GraphTaskNode[] = [],
  truncated = false,
  goals: GraphFiles['goals'] = [],
  tasksTotal?: number,
): GraphFiles {
  return {
    schemaVersion: 1,
    index: { present: true },
    goals,
    plans: [],
    worklogTail: {
      progress: { tail: 1000, truncated: false, malformed: progressMalformed },
      activity: { tail: 1000, truncated: false, malformed: activityMalformed },
    },
    tasks,
    tasksTotal: tasksTotal ?? tasks.length,
    truncated,
    malformed,
  };
}

function mockGraphApis({
  tasksMalformed = [],
  plansMalformed = [],
  progressMalformed = 0,
  activityMalformed = 0,
  graphMalformed = [],
}: {
  tasksMalformed?: MalformedEntry[];
  plansMalformed?: MalformedEntry[];
  progressMalformed?: number;
  activityMalformed?: number;
  graphMalformed?: MalformedEntry[];
} = {}) {
  vi.spyOn(api, 'tasks').mockResolvedValue({
    tasks: [], malformed: tasksMalformed, truncated: false,
  });
  vi.spyOn(api, 'plans').mockResolvedValue({
    plans: [], malformed: plansMalformed,
  });
  vi.spyOn(api, 'graphFiles').mockResolvedValue(
    graphFiles(progressMalformed, activityMalformed, graphMalformed),
  );
  vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
    suggestions: [], tasksTotal: 0,
  });
}

function renderGraph() {
  return render(
    <TooltipProvider>
      <GraphView />
    </TooltipProvider>,
  );
}

describe('GraphView malformed surfacing', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
  });

  it('marks the DAG total open-ended on scan truncation alone (BC-VI-017)', async () => {
    mockGraphApis();
    const a = {
      id: 'a'.repeat(64), title: 'Alpha', state: 'ACT',
      dependsOn: ['b'.repeat(64)], relations: {},
    } as unknown as TaskSummary;
    const b = {
      id: 'b'.repeat(64), title: 'Beta', state: 'PLAN',
      dependsOn: [], relations: {},
    } as unknown as TaskSummary;
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [a, b], malformed: [], truncated: false, scanTruncated: true,
    } as never);
    // Exact total from link-suggest wins over the open-ended page count.
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 7,
    });
    renderGraph();

    expect(await screen.findByText(/of 7 tasks linked/))
      .toBeInTheDocument();
  });

  it('counts edges dropped outside the loaded page and marks the total (BC-VI-017)', async () => {
    mockGraphApis();
    const a = {
      id: 'a'.repeat(64), title: 'Alpha', state: 'ACT',
      dependsOn: ['b'.repeat(64), 'c'.repeat(64)], relations: {},
    } as unknown as TaskSummary;
    const b = {
      id: 'b'.repeat(64), title: 'Beta', state: 'PLAN',
      dependsOn: [], relations: {},
    } as unknown as TaskSummary;
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [a, b], malformed: [], truncated: true,
    });
    renderGraph();

    // Internal edge drawn; the edge to c… (outside the page) is counted.
    expect(await screen.findByText(/dependency edges point to tasks outside/))
      .toBeInTheDocument();
    expect(screen.getByText(/1 dependency edges point/)).toBeInTheDocument();
    // Total is page-scoped and marked open-ended while truncated.
    expect(screen.getByText(/2\+ tasks linked/)).toBeInTheDocument();
  });

  it('notes plan readiness errors in the DAG context (BC-VI-019)', async () => {
    mockGraphApis();
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [{
        key: 'broken-plan',
        tasks: [], done: 0, total: 0,
        readinessError: { code: 'TASK_MALFORMED', message: 'member broken' },
      }, {
        key: 'broken-two',
        tasks: [], done: 0, total: 0,
        readinessError: { code: 'TASK_MALFORMED', message: 'member broken' },
      }],
      malformed: [],
    } as never);
    renderGraph();

    expect(await screen.findByText(/2 × readiness unavailable: broken-plan TASK_MALFORMED · broken-two TASK_MALFORMED/))
      .toBeInTheDocument();
  });

  it('counts relations outside the page, plan-key drops, and excludes plan-drawn pairs (BC-VI-017)', async () => {
    mockGraphApis();
    const a = {
      id: 'a'.repeat(64), title: 'Alpha', state: 'ACT',
      dependsOn: ['b'.repeat(64)], relations: { blocks: ['c'.repeat(64)] },
    } as unknown as TaskSummary;
    // b is NOT in the loaded task page: it only exists as a plan member.
    // a.dependsOn b is drawn by the plan DAG (planPairs), so it must not
    // count as dropped even though b is outside the page — removing the
    // plan-pair skip would raise the count to 3 and fail this test.
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [a], malformed: [], truncated: false,
    });
    // Plan DAG already draws b->a; a's dependsOn b mirrors it and must
    // NOT count as dropped. The plan also declares a dep on a missing
    // key, which counts once.
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [{
        key: 'p1', title: 'Plan One', done: 0, total: 1,
        tasks: [
          { key: 'ta', id: 'a'.repeat(64), dependsOn: ['tb', 'missing'], title: 'Alpha', state: 'ACT', disposition: null, triage: null, triageReason: null },
          { key: 'tb', id: 'b'.repeat(64), dependsOn: [], title: 'Beta', state: 'PLAN', disposition: null, triage: null, triageReason: null },
        ],
        readiness: [],
      }],
      malformed: [],
    } as never);
    renderGraph();

    // Dropped: 1 relation (a -> outside) + 1 plan dep (missing key) = 2.
    // The plan-drawn b->a pair is excluded, not dropped.
    expect(await screen.findByText(/2 dependency edges point to tasks outside/))
      .toBeInTheDocument();
  });

  it('surfaces task and plan malformed entries in the DAG section when no valid nodes exist', async () => {
    mockGraphApis({
      tasksMalformed: [TASK_MALFORMED],
      plansMalformed: [PLAN_MALFORMED],
    });
    renderGraph();

    expect(await screen.findByText('No dependencies or relations recorded yet.'))
      .toBeInTheDocument();
    expect(screen.getByText(/2 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-task.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
    expect(screen.getByText('broken-plan.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
  });

  it('surfaces worklog tail malformed counts by origin log in the file impact section', async () => {
    mockGraphApis({ progressMalformed: 2, activityMalformed: 1 });
    renderGraph();

    expect(await screen.findByText('progress: 2')).toBeInTheDocument();
    expect(screen.getByText('activity: 1')).toBeInTheDocument();
    expect(screen.getByText(/3 malformed entries/)).toBeInTheDocument();
    // The DAG section itself has nothing malformed in this payload.
    expect(screen.queryByText(/2 malformed entries/))
      .not.toBeInTheDocument();
  });

  it('surfaces each malformed entry exactly once across DAG and file impact', async () => {
    const goalEntry: MalformedEntry = {
      file: 'goals.jsonl', code: 'MALFORMED', line: '{broken',
    };
    mockGraphApis({
      tasksMalformed: [TASK_MALFORMED],
      plansMalformed: [PLAN_MALFORMED],
      graphMalformed: [TASK_MALFORMED, PLAN_MALFORMED, goalEntry],
    });
    renderGraph();

    expect(await screen.findByText('broken-task.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
    expect(screen.getAllByText('broken-task.json: MALFORMED_NAME filename is not a valid id'))
      .toHaveLength(1);
    expect(screen.getAllByText('broken-plan.json: MALFORMED_NAME filename is not a valid id'))
      .toHaveLength(1);
    expect(screen.getAllByText(/goals\.jsonl: MALFORMED/)).toHaveLength(1);
  });

  // 366 (4): goal malformed is selected by the payload origin marker,
  // not only by the exact 'goals.jsonl' file literal — an entry carrying
  // origin:'goals' surfaces in file impact even under another file name,
  // and still exactly once (no-duplication anchor above).
  it('selects goal malformed by origin marker, not only the file literal (366)', async () => {
    const goalEntry: MalformedEntry = {
      file: 'renamed-log.jsonl', origin: 'goals',
      code: 'MALFORMED', line: '{broken',
    };
    const alienEntry: MalformedEntry = {
      file: 'goals.jsonl', origin: 'tasks',
      code: 'MALFORMED', line: '{alien',
    };
    mockGraphApis({ graphMalformed: [goalEntry, alienEntry] });
    renderGraph();

    expect(await screen.findByText(/renamed-log\.jsonl: MALFORMED/))
      .toBeInTheDocument();
    expect(screen.queryByText(/\{alien/)).toBeNull();
  });

  it('labels capped scope samples with +N more (BC-VI-017)', async () => {
    const node: GraphTaskNode = {
      id: 'a'.repeat(64),
      title: 'Scoped task',
      state: 'ACT',
      planKey: null,
      goalIds: null,
      scope: [{
        region: 'src',
        matched: 12,
        sample: Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`),
      }],
      files: [{ path: 'src/f0.ts', via: ['progress'], indexed: null }],
      filesTruncated: false,
    };
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(
      graphFiles(0, 0, [], [node]),
    );
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 1,
    });
    renderGraph();

    expect(await screen.findByText('+2 more')).toBeInTheDocument();
  });

  it('labels a partial scope sample as a sample of the matched total (488)', async () => {
    const node: GraphTaskNode = {
      id: 'a'.repeat(64),
      title: 'Scoped task',
      state: 'ACT',
      planKey: null,
      goalIds: null,
      scope: [{
        region: 'src',
        matched: 12,
        sample: Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`),
      }],
      files: [{ path: 'src/f0.ts', via: ['progress'], indexed: null }],
      filesTruncated: false,
    };
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(
      graphFiles(0, 0, [], [node]),
    );
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 1,
    });
    renderGraph();

    // matched (12) > sample.length (10): the listed paths are a partial
    // sample, never readable as the exhaustive region listing.
    expect(await screen.findByText('sample of 12')).toBeInTheDocument();
    expect(screen.getByText('+2 more')).toBeInTheDocument();
  });

  it('does not label a complete scope listing as a sample (488)', async () => {
    const node: GraphTaskNode = {
      id: 'b'.repeat(64),
      title: 'Complete scope task',
      state: 'ACT',
      planKey: null,
      goalIds: null,
      scope: [{
        region: 'src',
        matched: 2,
        sample: ['src/only0.ts', 'src/only1.ts'],
      }],
      files: [{ path: 'src/other.ts', via: ['progress'], indexed: null }],
      filesTruncated: false,
    };
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(
      graphFiles(0, 0, [], [node]),
    );
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 1,
    });
    renderGraph();

    expect(await screen.findByText('src/only0.ts')).toBeInTheDocument();
    expect(screen.getByText(/2 indexed/)).toBeInTheDocument();
    // matched == sample.length: every matched path fits, no sample label.
    expect(screen.queryByText(/sample of/)).toBeNull();
    expect(screen.queryByText(/more$/)).toBeNull();
  });

  it('paginates file impact task nodes by offset on Load more', async () => {
    const goalEntry: MalformedEntry = {
      file: 'goals.jsonl', code: 'MALFORMED', line: '{broken',
    };
    const node = (id: string, title: string): GraphTaskNode => ({
      id,
      title,
      state: 'IN_PROGRESS',
      planKey: null,
      goalIds: null,
      scope: [],
      files: [{ path: `src/${id}.ts`, via: ['progress'], indexed: null }],
      filesTruncated: false,
    });
    const goals: GraphFiles['goals'] = [{
      id: 'goal-1', title: 'Goal one', status: 'active', linkedPlanKeys: null,
    }];
    mockGraphApis();
    const graphFilesSpy = vi.mocked(api.graphFiles)
      .mockImplementation(async (_limit, offset) => {
        if (offset === 0) {
          return graphFiles(0, 0, [goalEntry],
            [node('task-1', 'Task one'), node('task-2', 'Task two')],
            true, goals, 3);
        }
        if (offset === 500) {
          return graphFiles(0, 0, [goalEntry],
            [node('task-3', 'Task three')], false, goals, 3);
        }
        throw new Error(`unexpected graphFiles offset ${offset}`);
      });
    const user = userEvent.setup();
    renderGraph();

    expect(await screen.findByText('Task one')).toBeInTheDocument();
    expect(screen.getByText('Task two')).toBeInTheDocument();
    expect(screen.queryByText('Task three')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load more/ }));

    expect(await screen.findByText('Task three')).toBeInTheDocument();
    expect(screen.getAllByText('Task one')).toHaveLength(1);
    expect(screen.getAllByText('Task two')).toHaveLength(1);
    expect(screen.getAllByText('Task three')).toHaveLength(1);
    // Combined malformed repeats on every page; rendered once.
    expect(screen.getAllByText(/goals\.jsonl: MALFORMED/)).toHaveLength(1);
    expect(graphFilesSpy.mock.calls[1]).toEqual([500, 500]);
    expect(screen.queryByRole('button', { name: /Load more/ }))
      .not.toBeInTheDocument();
  });

  it('degrades only the DAG section when tasks fails', async () => {
    mockGraphApis();
    vi.mocked(api.tasks).mockRejectedValue(new Error('tasks down'));
    renderGraph();

    expect(await screen.findByText('tasks down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/ }))
      .toBeInTheDocument();
    expect(screen.getByText('File impact')).toBeInTheDocument();
  });

  it('degrades only file impact when graphFiles fails', async () => {
    mockGraphApis();
    vi.mocked(api.graphFiles)
      .mockRejectedValue(new Error('graph files down'));
    renderGraph();

    expect(await screen.findByText('graph files down'))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/ }))
      .toBeInTheDocument();
    expect(screen.getByText('No dependencies or relations recorded yet.'))
      .toBeInTheDocument();
    // Negative control: an uncapped index shows no capped-index note.
    expect(screen.queryByText(/structure index capped/)).toBeNull();
  });

  it('contains a broken-shape plans payload in the DAG boundary only', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGraphApis();
    // The API casts `body as T` without runtime validation, so a 200 with a
    // null plan entry reaches DagSection and throws on `p.tasks` there.
    vi.mocked(api.plans).mockResolvedValue({
      plans: [null], malformed: [],
    } as unknown as Awaited<ReturnType<typeof api.plans>>);
    renderGraph();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveTextContent('Dependency map');
    expect(alert).toHaveTextContent(/tasks/);
    // The rest of the view survives: file impact renders its empty state.
    expect(screen.getByText('File impact')).toBeInTheDocument();
    expect(await screen.findByText('No declared or recorded file paths yet.'))
      .toBeInTheDocument();
  });

  it('keeps the malformed note visible in the DAG error branch', async () => {
    mockGraphApis({ tasksMalformed: [TASK_MALFORMED] });
    vi.mocked(api.plans).mockRejectedValue(new Error('plans down'));
    renderGraph();

    expect(await screen.findByText('plans down')).toBeInTheDocument();
    expect(screen.getByText(/1 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-task.json: MALFORMED_NAME filename is not a valid id'))
      .toBeInTheDocument();
  });

  it('shows both DAG layer errors when tasks and plans both fail (475-1)', async () => {
    mockGraphApis();
    vi.mocked(api.tasks).mockRejectedValue(new Error('tasks down'));
    vi.mocked(api.plans).mockRejectedValue(new Error('plans down'));
    renderGraph();

    expect(await screen.findByText('tasks down')).toBeInTheDocument();
    expect(await screen.findByText('plans down')).toBeInTheDocument();
  });

  it('keeps the rendered task layer when plans fails (475-1)', async () => {
    mockGraphApis();
    const a = {
      id: 'a'.repeat(64), title: 'Alpha', state: 'ACT',
      dependsOn: ['b'.repeat(64)], relations: {},
    } as unknown as TaskSummary;
    const b = {
      id: 'b'.repeat(64), title: 'Beta', state: 'PLAN',
      dependsOn: [], relations: {},
    } as unknown as TaskSummary;
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [a, b], malformed: [], truncated: false,
    });
    vi.mocked(api.plans).mockRejectedValue(new Error('plans down'));
    renderGraph();

    expect(await screen.findByText('plans down')).toBeInTheDocument();
    // Per-layer degradation: the tasks layer still draws inside the DAG
    // section instead of being discarded by the plans failure.
    expect(await screen.findByText('Declared task links'))
      .toBeInTheDocument();
  });

  it('excludes archived plan members from the linked task count and explains them (ec1a52b3/e6221965)', async () => {
    mockGraphApis();
    const activeId = 'a'.repeat(64);
    const archivedId = 'b'.repeat(64);
    const active = {
      id: activeId, title: 'Active member', state: 'ACT',
      dependsOn: [], relations: {},
    } as unknown as TaskSummary;
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [active], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({
      plans: [{
        key: 'archived-plan', title: 'Archived plan', done: 1, total: 2,
        tasks: [
          { key: 'arch', id: archivedId, dependsOn: ['act'],
            title: 'Archived member', state: 'CLOSE', disposition: null,
            triage: null, triageReason: null, archived: true, error: null },
          { key: 'act', id: activeId, dependsOn: [],
            title: 'Active member', state: 'ACT', disposition: null,
            triage: null, triageReason: null, error: null },
        ],
        readiness: [
          { key: 'arch', id: archivedId, state: 'CLOSE', status: 'closed', blockedBy: [] },
          { key: 'act', id: activeId, state: 'ACT', status: 'active', blockedBy: [] },
        ],
      }],
      malformed: [],
    } as never);
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 1,
    });
    renderGraph();

    // Only the active member counts: 1 of 1 active tasks linked, not 2 of 1.
    expect(await screen.findByText(/1 of 1 tasks linked/))
      .toBeInTheDocument();
    expect(screen.getByText(/1 archived plan member\(s\) shown/))
      .toBeInTheDocument();
  });

  it('shows the external-only resolution bias in file impact (707)', async () => {
    mockGraphApis();
    vi.mocked(api.graphFiles).mockImplementation(async () => {
      const payload = graphFiles();
      payload.index.graph = {
        languages: {
          csharp: { importResolution: 'external-only' },
          javascript: { importResolution: 'relative-path' },
        },
        unresolvedLanguages: ['csharp'],
      };
      return payload;
    });
    renderGraph();

    expect(await screen.findByText(/csharp: external-only/))
      .toBeInTheDocument();
    // Resolved languages are not declared unresolved.
    expect(screen.queryByText(/javascript: relative-path/)).toBeNull();
  });

  // 509 (2): DAG node labels are truncated in the SVG (18 chars); the
  // full label must be visible text reachable by keyboard in the graph
  // surface, not only in the linked href / SVG <title> / aria-label.
  it('shows full DAG node labels and ids visibly beyond the truncated SVG label (509)', async () => {
    mockGraphApis();
    const a = {
      id: 'a'.repeat(64), title: 'Alpha long dependency title', state: 'ACT',
      dependsOn: ['b'.repeat(64)], relations: {},
    } as unknown as TaskSummary;
    const b = {
      id: 'b'.repeat(64), title: '', state: 'PLAN',
      dependsOn: [], relations: {},
    } as unknown as TaskSummary;
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [a, b], malformed: [], truncated: false,
    } as never);
    renderGraph();

    // Full long title as visible link text (the DAG link's accessible
    // name carries the state suffix; the detail list link does not).
    expect(await screen.findByRole('link', { name: 'Alpha long dependency title' }))
      .toBeInTheDocument();
    // Untitled node: its full 64-char id is visible text, not only the
    // href target / 8-char slice drawn in the SVG.
    expect(screen.getByText('b'.repeat(64))).toBeInTheDocument();
  });

  it('notes a capped structure index in file impact (BC-VD-006)', async () => {
    mockGraphApis();
    vi.mocked(api.graphFiles).mockImplementation(async () => {
      const payload = graphFiles();
      payload.index.filesTruncated = true;
      return payload;
    });
    renderGraph();

    expect(await screen.findByText(/structure index capped/))
      .toBeInTheDocument();
  });
});

// 742: the progressive mount (727) is transiently partial, so AT must know
// it is incomplete while batches are pending and hear the final count once
// when it completes. The SWR store is pre-filled so the first render already
// has the payload to stage: the intermediate state is asserted without
// racing the API promises.
describe('GraphView staged mount accessibility (742)', () => {
  beforeEach(() => {
    clearApiCache();
    setLocale('en', { persist: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearApiCache();
    vi.useRealTimers();
  });

  const impactNode = (i: number): GraphTaskNode => ({
    id: `task-${i}`,
    title: `Task ${i}`,
    state: 'ACT',
    planKey: null,
    goalIds: null,
    scope: [],
    files: [{ path: `src/task-${i}.ts`, via: ['progress'], indexed: null }],
    filesTruncated: false,
  });

  const planWithEdge = (key: string, title: string) => ({
    key,
    title,
    done: 0,
    total: 1,
    tasks: [
      {
        key: `${key}-a`, id: `${key}-a-id`, dependsOn: [`${key}-b`],
        title: `${title} member`, state: 'ACT', disposition: null,
        triage: null, triageReason: null,
      },
      {
        key: `${key}-b`, id: `${key}-b-id`, dependsOn: [],
        title: `${title} dep`, state: 'PLAN', disposition: null,
        triage: null, triageReason: null,
      },
    ],
    readiness: [],
  });

  it('marks file impact busy while rows stage and announces the count once', () => {
    vi.useFakeTimers();
    const nodes = Array.from({ length: 7 }, (_, i) => impactNode(i));
    const payload = graphFiles(0, 0, [], nodes);
    setApiCache('paged:graph-files', JSON.stringify({
      pages: 1, items: nodes, malformed: [], truncated: false,
      scanTruncated: false, meta: payload,
    }));
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(payload);
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 0,
    });
    renderGraph();

    // First batch of 6 rows: container busy, nothing spoken yet.
    expect(screen.getByText('Task 0')).toBeInTheDocument();
    expect(screen.queryByText('Task 6')).toBeNull();
    const list = screen.getByText('Task 0').closest('[aria-busy]');
    expect(list).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(/File impact complete/)).toBeNull();

    // Next macrotask mounts the rest; the count is announced exactly once.
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByText('Task 6')).toBeInTheDocument();
    expect(list).toHaveAttribute('aria-busy', 'false');
    expect(screen.getAllByText('File impact complete: 7 entries shown.'))
      .toHaveLength(1);
  });

  it('marks the DAG block busy while plan DAGs stage and announces once', () => {
    vi.useFakeTimers();
    const plans = [
      planWithEdge('plan-one', 'Plan One'),
      planWithEdge('plan-two', 'Plan Two'),
    ];
    setApiCache('tasks:500', JSON.stringify({
      tasks: [], malformed: [], truncated: false,
    }));
    setApiCache('plans', JSON.stringify({ plans, malformed: [] }));
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans, malformed: [] } as never);
    vi.spyOn(api, 'graphFiles').mockResolvedValue(graphFiles());
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 0,
    });
    renderGraph();

    // One DAG per macrotask: the second is still pending, AT sees busy.
    expect(screen.getByText('Plan One')).toBeInTheDocument();
    expect(screen.queryByText('Plan Two')).toBeNull();
    const dagBox = screen.getByText('Plan One').closest('[aria-busy]');
    expect(dagBox).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(/Dependency map complete/)).toBeNull();

    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByText('Plan Two')).toBeInTheDocument();
    expect(dagBox).toHaveAttribute('aria-busy', 'false');
    expect(screen.getAllByText('Dependency map complete: 2 plan DAGs shown.'))
      .toHaveLength(1);
  });

  it('stays silent when the lists mount in one pass', async () => {
    const nodes = [impactNode(0), impactNode(1)];
    vi.spyOn(api, 'tasks').mockResolvedValue({
      tasks: [], malformed: [], truncated: false,
    });
    vi.spyOn(api, 'plans').mockResolvedValue({ plans: [], malformed: [] });
    vi.spyOn(api, 'graphFiles').mockResolvedValue(graphFiles(0, 0, [], nodes));
    vi.spyOn(api, 'taskLinkSuggestions').mockResolvedValue({
      suggestions: [], tasksTotal: 2,
    });
    renderGraph();

    expect(await screen.findByText('Task 0')).toBeInTheDocument();
    expect(screen.getByText('Task 1')).toBeInTheDocument();
    // Two rows are under the batch size: never busy, never announced.
    expect(screen.getByText('Task 0').closest('[aria-busy]'))
      .toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByText(/impact complete/)).toBeNull();
  });
});
