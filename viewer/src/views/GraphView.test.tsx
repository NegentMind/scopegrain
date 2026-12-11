import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  api,
  type GraphFiles,
  type GraphTaskNode,
  type MalformedEntry,
} from '@/lib/api';
import { setLocale } from '@/lib/i18n';
import { clearApiCache } from '@/lib/useApi';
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

  it('surfaces task and plan malformed entries in the DAG section when no valid nodes exist', async () => {
    mockGraphApis({
      tasksMalformed: [TASK_MALFORMED],
      plansMalformed: [PLAN_MALFORMED],
    });
    renderGraph();

    expect(await screen.findByText('No dependencies or relations recorded yet.'))
      .toBeInTheDocument();
    expect(screen.getByText(/2 malformed entries/)).toBeInTheDocument();
    expect(screen.getByText('broken-task.json: MALFORMED_NAME'))
      .toBeInTheDocument();
    expect(screen.getByText('broken-plan.json: MALFORMED_NAME'))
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

    expect(await screen.findByText('broken-task.json: MALFORMED_NAME'))
      .toBeInTheDocument();
    expect(screen.getAllByText('broken-task.json: MALFORMED_NAME'))
      .toHaveLength(1);
    expect(screen.getAllByText('broken-plan.json: MALFORMED_NAME'))
      .toHaveLength(1);
    expect(screen.getAllByText(/goals\.jsonl: MALFORMED/)).toHaveLength(1);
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
    expect(alert).toHaveTextContent('Dependency graph');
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
    expect(screen.getByText('broken-task.json: MALFORMED_NAME'))
      .toBeInTheDocument();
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
