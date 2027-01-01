import {
  memo, useMemo, type ReactNode,
} from 'react';
import {
  api,
  type ApiError,
  type GraphFiles,
  type GraphTaskNode,
  type LinkSuggestions,
  type MalformedEntry,
  type PlanList,
  type TaskList,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useLocale, useT } from '@/lib/i18n';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ViewSection } from '@/components/ViewSection';
import {
  StagedStatus, TaskDag, usePoll, useStagedCount,
} from '@/components/viz';

// One stable href builder shared by every section: TaskDag is memoized and
// compares nodeHref by reference, so an inline closure per render would
// defeat the memo.
const taskHref = (id: string) => `#/tasks/${encodeURIComponent(id)}`;

interface DagModel {
  nodes: {
    id: string; label: string; state?: string; status?: string;
    archived?: boolean;
  }[];
  edges: { from: string; to: string; kind: string }[];
}

export function GraphView() {
  const t = useT();
  const locale = useLocale();
  // Two dependency layers, deliberately kept separate:
  //  - plan DAGs: key-based edges stored on the plan; the ACT gate
  //    enforces them (hard constraint). Materialized plan tasks also
  //    mirror them into task.dependsOn — filtered out below.
  //  - task links: id-based dependsOn/relations on the record itself
  //    (declared, informational). Shown only when not already drawn by
  //    a plan DAG.
  const tasksApi = useApi(() => api.tasks(500), [], 'tasks:500');
  const plansApi = useApi(() => api.plans(200, 0), [], 'plans');
  // graphFiles paginates only the task nodes; goals/plans/index/
  // worklogTail/malformed ride along complete on every page. The last
  // committed page's payload is the meta source — committed atomically
  // with the items by the hook (no setState side effect in fetchPage).
  const paged = usePagedList<GraphTaskNode, MalformedEntry, GraphFiles>({
    pageSize: 500,
    getKey: (n) => n.id,
    cacheKey: 'paged:graph-files',
    fetchPage: async (limit, offset) => {
      const r = await api.graphFiles(limit, offset);
      return {
        items: r.tasks, malformed: r.malformed, truncated: r.truncated,
        scanTruncated: r.scanTruncated === true, meta: r,
      };
    },
  });
  const suggestApi = useApi(
    () => api.taskLinkSuggestions(), [], 'link-suggest');
  usePoll(tasksApi.reload);
  usePoll(plansApi.reload);
  usePoll(paged.reload);
  usePoll(suggestApi.reload);

  return (
    <div className="space-y-6">
      <ErrorBoundary compact region={t('graph.dag')} locale={locale}>
        <DagSection
          tasksData={tasksApi.data}
          plansData={plansApi.data}
          loading={tasksApi.loading || plansApi.loading}
          tasksError={tasksApi.error}
          plansError={plansApi.error}
          refreshing={tasksApi.refreshing || plansApi.refreshing}
          truncated={tasksApi.data?.truncated === true
            || tasksApi.data?.scanTruncated === true}
          totalHint={suggestApi.data?.tasksTotal}
          onRetry={() => { tasksApi.reload(); plansApi.reload(); }}
        />
      </ErrorBoundary>
      <ErrorBoundary compact region={t('graph.impact')} locale={locale}>
        <FileImpactSection
          nodes={paged.items}
          meta={paged.meta}
          malformed={paged.malformed}
          truncated={paged.truncated}
          scanTruncated={paged.scanTruncated}
          loading={paged.loading}
          loadingMore={paged.loadingMore}
          loadMore={paged.loadMore}
          refreshing={paged.refreshing}
          error={paged.error}
          onRetry={paged.reload}
        />
      </ErrorBoundary>
      <ErrorBoundary
        compact region={t('graph.suggest.title')} locale={locale}>
        <LinkSuggestSection
          data={suggestApi.data ?? undefined}
          refreshing={suggestApi.refreshing}
          loading={suggestApi.loading}
          error={suggestApi.error}
          onRetry={suggestApi.reload}
        />
      </ErrorBoundary>
    </div>
  );
}

// DAG derivation + render (BC-VD-001): a child component so a broken-shape
// payload throwing in the memos below (the API casts `body as T` and does not
// validate at runtime) is caught by the compact boundary in GraphView instead
// of blanking the whole view.
function DagSection({
  tasksData, plansData, loading, tasksError, plansError, refreshing, truncated,
  totalHint, onRetry,
}: {
  tasksData: TaskList | null;
  plansData: PlanList | null;
  loading: boolean;
  tasksError: ApiError | Error | null;
  plansError: ApiError | Error | null;
  refreshing: boolean;
  truncated: boolean;
  totalHint?: number;
  onRetry: () => void;
}) {
  const t = useT();

  const planDags = useMemo(() => {
    const out: ({ key: string; title: string; done: number; total: number }
      & DagModel)[] = [];
    for (const p of plansData?.plans ?? []) {
      const byKey = new Map(p.tasks.map((x) => [x.key, x]));
      const edges: DagModel['edges'] = [];
      const involved = new Set<string>();
      for (const task of p.tasks) {
        for (const dep of task.dependsOn) {
          const d = byKey.get(dep);
          if (!d) continue;
          edges.push({ from: d.id, to: task.id, kind: 'dependsOn' });
          involved.add(d.id);
          involved.add(task.id);
        }
      }
      if (edges.length === 0) continue;
      const statusByKey = new Map(
        (p.readiness ?? []).map((r) => [r.key, r.status]),
      );
      const nodes = p.tasks
        .filter((x) => involved.has(x.id))
        .map((x) => ({
          id: x.id,
          label: x.title || x.key,
          state: x.state ?? undefined,
          status: statusByKey.get(x.key),
          ...(x.archived === true ? { archived: true } : {}),
        }));
      out.push({
        key: p.key, title: p.title, done: p.done, total: p.total,
        nodes, edges,
      });
    }
    return out;
  }, [plansData]);
  // DAG diagrams mount one per macrotask: the whole DAG block was a 91 ms
  // task on its own (727 profile), and plan DAGs vary from 2 to 88 nodes,
  // so the largest one alone stays a bounded commit. The staging state also
  // feeds the AT contract (742): aria-busy on the container while batches
  // are pending, one completion announcement at the end.
  const stagedDags = useStagedCount(planDags.length, 1);
  const shownDags = stagedDags.count;

  const taskGraph = useMemo<DagModel & { dropped: number }>(() => {
    const tasks = tasksData?.tasks ?? [];
    const ids = new Set(tasks.map((x) => x.id));
    // dependsOn edges already rendered inside a plan DAG are skipped so
    // plan-propagated record deps do not draw the same edge twice.
    const planPairs = new Set(
      planDags.flatMap((d) => d.edges.map((e) => `${e.from}>${e.to}`)),
    );
    const edges: DagModel['edges'] = [];
    const involved = new Set<string>();
    // Edges pointing outside the loaded page are counted, not silently
    // discarded (BC-VI-017): plan-DAG pairs are drawn elsewhere, so they
    // are not dropped.
    let dropped = 0;
    for (const task of tasks) {
      for (const dep of task.dependsOn ?? []) {
        if (planPairs.has(`${dep}>${task.id}`)) continue;
        if (!ids.has(dep)) { dropped += 1; continue; }
        edges.push({ from: dep, to: task.id, kind: 'dependsOn' });
        involved.add(dep);
        involved.add(task.id);
      }
      for (const [relKind, targets] of Object.entries(task.relations ?? {})) {
        for (const target of targets as string[]) {
          if (!ids.has(target)) { dropped += 1; continue; }
          edges.push({ from: task.id, to: target, kind: relKind });
          involved.add(task.id);
          involved.add(target);
        }
      }
    }
    const nodes = tasks.filter((x) => involved.has(x.id)).map((x) => ({
      id: x.id,
      label: x.title || x.id.slice(0, 8),
      state: x.state,
    }));
    return { nodes, edges, dropped };
  }, [tasksData, planDags]);

  const planDropped = useMemo(() => (plansData?.plans ?? []).reduce(
    (acc, p) => {
      const keys = new Set(p.tasks.map((x) => x.key));
      return acc + p.tasks.reduce(
        (a, task) => a + task.dependsOn.filter((d) => !keys.has(d)).length,
        0,
      );
    },
    0,
  ), [plansData]);
  const droppedEdges = planDropped + taskGraph.dropped;

  const totalTasks = tasksData?.tasks.length ?? 0;
  // The denominator counts active tasks; archived plan members rendered in
  // a plan DAG are reported separately and never inflate the linked count
  // (253 of 48 was an impossible ratio). A member whose record could not
  // be resolved (no state) is drawn but not counted as linked either.
  const archivedPlanIds = new Set(
    planDags.flatMap((d) => d.nodes
      .filter((n) => n.archived === true)
      .map((n) => n.id)),
  );
  const linkedIds = new Set([
    ...planDags.flatMap((d) => d.nodes
      .filter((n) => n.archived !== true && n.state != null)
      .map((n) => n.id)),
    ...taskGraph.nodes.map((n) => n.id),
  ]);
  const totalEdges =
    planDags.reduce((a, d) => a + d.edges.length, 0) + taskGraph.edges.length;
  const empty = planDags.length === 0 && taskGraph.nodes.length === 0;
  // Single source per entry: the DAG section surfaces tasks+plans malformed
  // from the payloads this view already fetches; graphFiles.malformed
  // (tasks+plans+goals combined) is filtered to goals-only in FileImpact
  // so no entry renders twice. Computed defensively so the error branch can
  // still surface entries from payloads that did resolve (BC-VI-006).
  const dagMalformed = [
    ...(tasksData?.malformed ?? []),
    ...(plansData?.malformed ?? []),
  ];
  const plansReadinessErrors = (plansData?.plans ?? [])
    .filter((p) => p.readinessError);
  const readinessNote = plansReadinessErrors.length > 0 ? (
    <p className="font-mono text-xs text-err break-all">
      {plansReadinessErrors.length} × {t('plans.readinessUnavailable')}{' '}
      {plansReadinessErrors
        .map((p) => `${p.key} ${p.readinessError!.code}`).join(' · ')}
    </p>
  ) : null;
  // Per-layer degradation (475): each layer's error surfaces on its own
  // and the surviving layer still renders; the combined context counts
  // and the empty state only claim completeness when both layers loaded.
  // onRetry reloads both layers, so either Retry button recovers both.
  const hasDagError = tasksError !== null || plansError !== null;

  return (
    <ViewSection
      title={t('graph.dag')}
      description={t('graph.dagDesc')}
      refreshing={refreshing}
      truncated={truncated}
    >
      {loading ? (
        <ListSkeleton label={t('common.loading')} />
      ) : (
        <>
          {tasksError ? (
            <ErrorBox error={tasksError} onRetry={onRetry} />
          ) : null}
          {plansError ? (
            <ErrorBox error={plansError} onRetry={onRetry} />
          ) : null}
          {!hasDagError ? (
            <>
              <p className="text-sm text-muted-foreground">
                {t('graph.context')
                  .replace('{linked}', String(linkedIds.size))
                  .replace('{total}', truncated
                    ? (totalHint != null && totalHint >= totalTasks
                      ? String(totalHint)
                      : `${totalTasks}+`)
                    : String(totalTasks))
                  .replace('{plans}', String(planDags.length))
                  .replace('{edges}', String(totalEdges))}
              </p>
              {archivedPlanIds.size > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('graph.archivedMembers')
                    .replace('{n}', String(archivedPlanIds.size))}
                </p>
              ) : null}
              {droppedEdges > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('graph.droppedEdges').replace('{n}', String(droppedEdges))}
                </p>
              ) : null}
            </>
          ) : null}
          {readinessNote}
          {empty ? (
            !hasDagError ? <EmptyBox hint={t('graph.emptyHint')}>{t('graph.empty')}</EmptyBox> : null
          ) : (
            <>
              <div className="space-y-6" aria-busy={stagedDags.pending}>
                {planDags.slice(0, shownDags).map((dag) => (
                  <section key={dag.key}>
                    <h4 className="mb-1 text-sm font-medium">{dag.title}</h4>
                    <p className="mb-2 font-mono text-xs text-muted-foreground">
                      {dag.key} · {dag.done}/{dag.total}
                    </p>
                    <TaskDag
                      nodes={dag.nodes}
                      edges={dag.edges}
                      labels={{ empty: t('graph.empty'), dag: t('graph.dag') }}
                      nodeHref={taskHref}
                    />
                    <DagNodeDetailList nodes={dag.nodes} nodeHref={taskHref} />
                  </section>
                ))}
                {/* Transversal layer mounts after every plan DAG so it never
                    joins the first (largest) commit. */}
                {shownDags >= planDags.length && taskGraph.nodes.length > 0 ? (
                  <section>
                    <h4 className="mb-2 text-sm font-medium">
                      {t('graph.taskLinks')}
                    </h4>
                    <TaskDag
                      nodes={taskGraph.nodes}
                      edges={taskGraph.edges}
                      labels={{ empty: t('graph.empty'), dag: t('graph.dag') }}
                      nodeHref={taskHref}
                    />
                    <DagNodeDetailList nodes={taskGraph.nodes} nodeHref={taskHref} />
                  </section>
                ) : null}
                <DagLegend />
              </div>
              <StagedStatus staged={stagedDags} labelKey="graph.stagedDags" />
            </>
          )}
          <MalformedNote
            count={dagMalformed.length}
            details={dagMalformed.map(malformedDetail)}
          />
        </>
      )}
    </ViewSection>
  );
}

// 509 (2): TaskDag draws labels truncated at 18 chars (full label only
// in the SVG <title>/aria-label and the full id only in the href). When
// any node in a DAG is truncated, render the full labels and ids as
// visible, keyboard-reachable links under the diagram — the node detail
// surface for sighted keyboard users. Short-label DAGs render nothing
// extra (nothing is truncated there).
// Memoized: the node array is owned by the DAG memos above and nodeHref is
// the module-level taskHref, so parent re-renders (poll, staged mount) skip
// this list entirely.
const DagNodeDetailList = memo(function DagNodeDetailList({
  nodes, nodeHref,
}: {
  nodes: DagModel['nodes'];
  nodeHref: (id: string) => string;
}) {
  if (!nodes.some((n) => n.label.length > 18)) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {nodes.map((n) => {
        const meta = [n.state, n.status].filter(Boolean).join(' · ');
        return (
          <li key={n.id} className="flex flex-wrap items-baseline gap-x-2">
            <a
              href={nodeHref(n.id)}
              className="break-words font-medium hover:text-primary hover:underline"
            >
              {n.label}
            </a>
            <span className="break-all font-mono text-xs text-muted-foreground">
              {n.id}
            </span>
            {meta ? (
              <span className="font-mono text-xs text-muted-foreground">
                {meta}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
});

// Candidate edges the registry does not record yet (plan DAG gaps,
// similar titles against ABANDONED tasks). The API only suggests —
// nothing here writes; each row renders the exact `task link` command
// so applying is a paste away, revision included.
function LinkSuggestSection({
  data, refreshing, loading, error, onRetry,
}: {
  data: LinkSuggestions | undefined;
  refreshing: boolean;
  loading: boolean;
  error: ApiError | Error | null;
  onRetry: () => void;
}) {
  const t = useT();
  const items = data?.suggestions ?? [];
  const cmd = (s: LinkSuggestions['suggestions'][number]) =>
    `scopegrain task link ${s.sourceId} ${s.targetId}` +
    ` --revision ${s.sourceRevision ?? 'N'}` +
    (s.kind === 'dependsOn' ? '' : ` --kind ${s.kind}`) + ' --apply';

  return (
    <ViewSection
      title={t('graph.suggest.title')}
      description={t('graph.suggest.desc')}
      refreshing={refreshing}
    >
      {loading && data === undefined ? (
        <ListSkeleton label={t('common.loading')} />
      ) : error ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : items.length === 0 ? (
        <EmptyBox>{t('graph.suggest.empty')}</EmptyBox>
      ) : (
        <ul className="space-y-2">
          {items.map((s) => (
            <li
              key={`${s.sourceId}${s.targetId}${s.kind}`}
              className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm"
            >
              {/* 509 (2): full title/id as visible wrapping text — no
                  truncate + title-attr-only complete label. */}
              <a
                href={taskHref(s.sourceId)}
                className="min-w-0 break-all font-medium hover:text-primary hover:underline"
              >
                {s.sourceTitle ?? s.sourceId}
              </a>
              <Badge variant="outline" className="font-mono text-2xs">
                {s.kind}
              </Badge>
              <a
                href={taskHref(s.targetId)}
                className="min-w-0 break-all font-medium hover:text-primary hover:underline"
              >
                {s.targetTitle ?? s.targetId}
              </a>
              <span className="font-mono text-2xs text-muted-foreground">
                {t(`graph.suggest.reason.${s.reason}`)}
                {typeof s.evidence.similarity === 'number'
                  ? ` · ${s.evidence.similarity}`
                  : ''}
              </span>
              <code className="ml-auto select-all rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                {cmd(s)}
              </code>
            </li>
          ))}
        </ul>
      )}
    </ViewSection>
  );
}

function DagLegend() {
  const t = useT();
  const Item = ({ children }: { children: ReactNode }) => (
    <span className="inline-flex items-center gap-1.5">{children}</span>
  );
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-3 text-xs text-muted-foreground"
      role="note"
    >
      <Item>
        <svg width="26" height="8" aria-hidden>
          <line x1="0" y1="4" x2="26" y2="4" className="stroke-primary/60"
            strokeWidth="1.4" />
        </svg>
        {t('graph.legend.dep')}
      </Item>
      <Item>
        <svg width="26" height="8" aria-hidden>
          <line x1="0" y1="4" x2="26" y2="4"
            className="stroke-muted-foreground/60" strokeWidth="1.4"
            strokeDasharray="4 3" />
        </svg>
        {t('graph.legend.rel')}
      </Item>
      <Item>
        <svg width="26" height="8" aria-hidden>
          <line x1="0" y1="4" x2="26" y2="4" className="stroke-err/50"
            strokeWidth="1.4" strokeDasharray="4 3" />
        </svg>
        {t('graph.legend.blocks')}
      </Item>
      <span className="ml-auto inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Item>
          <span className="inline-block size-2.5 rounded-sm bg-primary/60" />
          {t('plans.ready')}
        </Item>
        <Item>
          <span className="inline-block size-2.5 rounded-sm bg-warn/60" />
          {t('plans.blocked')}
        </Item>
        <Item>
          <span className="inline-block size-2.5 rounded-sm bg-ok/50" />
          {t('plans.closed')}
        </Item>
        <Item>
          <span className="inline-block size-2.5 rounded-sm bg-err/50" />
          ABANDON
        </Item>
      </span>
    </div>
  );
}

// File impact per node: declared (scope regions, step files) and
// recorded (progress/activity `files`) paths crossed with the structure
// index. `indexed:null` and `matched:null` are surfaced as absent data —
// never invented metadata. When the index itself is missing the whole
// section says so instead of implying zero coverage.
function FileImpactSection({
  nodes, meta, malformed, truncated, scanTruncated, loading, loadingMore,
  loadMore, refreshing, error, onRetry,
}: {
  nodes: GraphTaskNode[];
  meta: GraphFiles | null;
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated: boolean;
  loading: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  refreshing: boolean;
  error: ApiError | Error | null;
  onRetry: () => void;
}) {
  const t = useT();
  const fileNodes = useMemo(
    () => nodes.filter((n) => n.files.length > 0 || n.scope.length > 0),
    [nodes],
  );
  // This list is the single heaviest mount of the view (727 profile:
  // 10.8k DOM elements / 204 ms task for the first page of 500 tasks), so
  // rows mount in bounded batches instead of one blocking commit. The
  // staging state also feeds the AT contract (742): aria-busy on the list
  // while batches are pending, one completion announcement at the end.
  const stagedFiles = useStagedCount(fileNodes.length, 6);
  const visibleFiles = stagedFiles.count;
  const indexPresent = meta?.index.present === true;
  const viaLabel = (v: string) => t(`graph.via.${v}`);
  // worklogTail carries counts only, never the malformed lines: surface
  // the total through MalformedNote with the origin log as the detail,
  // instead of a summed muted paragraph that loses which log failed.
  const worklogMalformed = meta
    ? meta.worklogTail.progress.malformed
      + meta.worklogTail.activity.malformed
    : 0;
  const worklogMalformedDetails = meta
    ? [
        ...(meta.worklogTail.progress.malformed > 0
          ? [`progress: ${meta.worklogTail.progress.malformed}`]
          : []),
        ...(meta.worklogTail.activity.malformed > 0
          ? [`activity: ${meta.worklogTail.activity.malformed}`]
          : []),
      ]
    : [];
  // The hook dedupes the combined malformed repeated on every page;
  // tasks/plans entries are already surfaced in the DAG section.
  // 366 (4): select by the payload origin marker when present; the
  // 'goals.jsonl' literal remains only as the legacy fallback for
  // payloads minted before the marker existed.
  const goalMalformed = malformed.filter(
    (m) => m.origin !== undefined
      ? m.origin === 'goals'
      : m.file === 'goals.jsonl');

  if (loading && meta === null && nodes.length === 0) {
    return (
      <ViewSection
        title={t('graph.impact')}
        description={t('graph.impactDesc')}
        refreshing={refreshing}
        truncated={truncated || scanTruncated}
      >
        <ListSkeleton label={t('common.loading')} />
      </ViewSection>
    );
  }
  if (error && nodes.length === 0 && meta === null) {
    return (
      <ViewSection
        title={t('graph.impact')}
        description={t('graph.impactDesc')}
        refreshing={refreshing}
        truncated={truncated || scanTruncated}
      >
        <ErrorBox error={error} onRetry={onRetry} />
      </ViewSection>
    );
  }

  return (
    <ViewSection
      title={t('graph.impact')}
      description={t('graph.impactDesc')}
      refreshing={refreshing}
      truncated={truncated || scanTruncated}
    >
      {!indexPresent && meta !== null ? (
        <EmptyBox>{t('graph.indexAbsent')}</EmptyBox>
      ) : null}
      {indexPresent && meta?.index.filesTruncated ? (
        <p className="text-xs text-muted-foreground">
          {t('graph.indexFilesTruncated')}
        </p>
      ) : null}
      {indexPresent
      && (meta?.index.graph?.unresolvedLanguages ?? []).length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('graph.unresolvedLanguages').replace('{langs}',
            (meta?.index.graph?.unresolvedLanguages ?? []).map((lang) => {
              const mode = meta?.index.graph?.languages[lang]
                ?.importResolution;
              return mode ? `${lang}: ${mode}` : lang;
            }).join(', '))}
        </p>
      ) : null}
      {meta !== null
      && (meta.worklogTail.progress.truncated
        || meta.worklogTail.activity.truncated) ? (
          <p className="text-xs text-muted-foreground">
            {t('graph.logTruncated')}
          </p>
        ) : null}
      <MalformedNote
        count={worklogMalformed}
        details={worklogMalformedDetails}
      />
      {/* graphFiles.malformed combines tasks+plans+goals; tasks/plans are
          already surfaced in the DAG section, so only goals render here. */}
      <MalformedNote
        count={goalMalformed.length}
        details={goalMalformed.map(malformedDetail)}
      />
      {fileNodes.length === 0 ? (
        <EmptyBox>{t('graph.impactEmpty')}</EmptyBox>
      ) : (
        <ul className="space-y-3" aria-busy={stagedFiles.pending}>
          {fileNodes.slice(0, visibleFiles).map((n: GraphTaskNode) => (
            <li key={n.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <a
                  href={`#/tasks/${encodeURIComponent(n.id)}`}
                  className="font-medium hover:underline"
                >
                  {n.title || n.id.slice(0, 8)}
                </a>
                <span className="font-mono text-xs text-muted-foreground">
                  {n.state}
                </span>
                {n.planKey ? (
                  <span className="font-mono text-xs text-muted-foreground">
                    {n.planKey}
                  </span>
                ) : null}
              </div>
              {n.scope.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {n.scope.map((s) => (
                    <li key={s.region}
                      className="font-mono text-xs text-muted-foreground">
                      {s.region}
                      {s.matched === null ? (
                        <> · {t('graph.notIndexed')}</>
                      ) : (
                        <>
                          {' · '}
                          {t('graph.matched')
                            .replace('{n}', String(s.matched))}
                        </>
                      )}
                      {s.sample.length > 0 ? (
                        <ul className="ml-4 mt-0.5 space-y-0.5">
                          {s.matched !== null && s.sample.length < s.matched ? (
                            <li className="text-muted-foreground">
                              {t('graph.sampleOf')
                                .replace('{n}', String(s.matched))}
                            </li>
                          ) : null}
                          {s.sample.map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                          {s.matched !== null && s.matched > s.sample.length ? (
                            <li className="text-muted-foreground">
                              +{s.matched - s.sample.length} {t('graph.moreFiles')}
                            </li>
                          ) : null}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {n.files.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {n.files.map((f) => (
                    <li key={f.path}
                      className="flex flex-wrap items-baseline gap-x-2 font-mono text-xs">
                      <span>{f.path}</span>
                      <span className="text-muted-foreground">
                        {f.via.map(viaLabel).join(', ')}
                      </span>
                      {f.indexed ? (
                        <span className="text-muted-foreground">
                          {[
                            f.indexed.lang !== '-' ? f.indexed.lang : null,
                            f.indexed.lines >= 0
                              ? `${f.indexed.lines} L` : null,
                          ].filter(Boolean).join(' · ')
                            || t('graph.indexedNoMeta')}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          {t('graph.notIndexed')}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              {n.filesTruncated ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('graph.filesTruncated')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {fileNodes.length > 0 ? (
        <StagedStatus staged={stagedFiles} labelKey="graph.stagedFiles" />
      ) : null}
      {truncated ? (
        <div className="pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore
              ? t('common.loading')
              : t('common.loadMore') + ' (' + nodes.length + ')'}
          </Button>
        </div>
      ) : null}
      {error ? (
        <div className="pt-3">
          <ErrorBox error={error} onRetry={onRetry} />
        </div>
      ) : null}
    </ViewSection>
  );
}
