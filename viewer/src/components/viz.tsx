// Shared read-only visualizations: C0 lifecycle funnel, task dependency
// DAG and a polling hook. Pure SVG — no chart dependency.
/* eslint-disable jsx-a11y/no-noninteractive-tabindex --
   axe scrollable-region-focusable (WCAG 2.1.1) requires keyboard focus on
   the funnel (and display-only DAG) scroll regions; the lint rule cannot
   see the overflow. Linked DAGs take their single Tab stop from the
   roving node link instead (659). */
import {
  memo, useEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { WorkflowPolicy } from '@/lib/api';
import { t, useLocale, useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Ordered pipeline for display; side states shown separately.
export const PIPELINE_ORDER = [
  'PLAN', 'ACT', 'VERIFY', 'COLLATERAL', 'EVALUATE', 'REVIEW', 'ACCEPT', 'CLOSE',
];
export const SIDE_STATES = ['RESEARCH', 'STALL', 'ABANDON'];

// Poll a revalidate fn every `ms` while the tab is visible, plus an
// immediate run on focus/visibility regain.
// Convention: views backed by fast-moving stores poll at the default 10 s
// (tasks, sessions, approvals, plans, graph, system). Views over static or
// read-derived data (workspace, journal, artifacts, captures, memory,
// goals, metrics, reports, catalog) do not poll; the API health check in
// App polls slower (15 s). Keep new views consistent with that split.
export function usePoll(fn: () => void, ms = 10000) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) ref.current();
    }, ms);
    const onWake = () => {
      if (!document.hidden) ref.current();
    };
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [ms]);
}

// Progressive mount state (742): how many units are on screen, how many the
// caller asked for, and whether later batches are still waiting for their
// macrotask. A list at or under `step` resolves in one pass with pending
// false, so callers can keep the synchronous case free of announcements.
export interface StagedCount {
  count: number;
  total: number;
  pending: boolean;
}

// Mount a large read-only list progressively: the first `step` units render
// synchronously with the view, then `step` more per macrotask until all are
// mounted. Yielding between chunks keeps every task short instead of one
// long mount task (727 profile: the impact list alone was a 204 ms task).
// Lists at or under `step` units render in one pass, so small payloads
// (and tests) keep their exact synchronous behavior.
export function useStagedCount(total: number, step: number): StagedCount {
  const [count, setCount] = useState(() => Math.min(total, step));
  useEffect(() => {
    if (count >= total) return;
    const id = setTimeout(() => {
      setCount((c) => Math.min(total, c + step));
    }, 0);
    return () => clearTimeout(id);
  }, [count, total, step]);
  // A list that was empty at mount (data still loading) shows its first
  // batch as soon as it appears instead of one empty frame; the effect
  // above then takes over from the stored count.
  const shown = Math.min(
    count === 0 && total > 0 ? Math.min(total, step) : count,
    total,
  );
  return { count: shown, total, pending: shown < total };
}

// AT state for a progressively mounted list (742): while batches are still
// pending the container carries aria-busy and this region stays silent (no
// per-batch chatter); when the mount completes it speaks the final count
// exactly once. A list that mounted in one pass never announces anything.
// The message is cleared at the start of a new staging cycle, so a later
// completion is a fresh insertion the live region announces again.
export function StagedStatus({
  staged, labelKey,
}: {
  staged: StagedCount;
  /** Localized message key with an {n} placeholder for the final count. */
  labelKey: string;
}) {
  const locale = useLocale();
  const [message, setMessage] = useState('');
  const stagedRef = useRef(false);
  useEffect(() => {
    if (staged.pending) {
      stagedRef.current = true;
      setMessage('');
      return;
    }
    if (!stagedRef.current) return;
    stagedRef.current = false;
    setMessage(t(locale, labelKey).replace('{n}', String(staged.total)));
  }, [staged.pending, staged.total, labelKey, locale]);
  return (
    <span role="status" className="sr-only">{message}</span>
  );
}

export function LifecycleFunnel({
  workflow,
  counts,
  labels,
}: {
  workflow: WorkflowPolicy;
  counts: Record<string, number>;
  labels: { pipeline: string; side: string };
}) {
  const t = useT();
  const order = [
    ...PIPELINE_ORDER.filter((s) => workflow.transitions[s] !== undefined),
    ...Object.keys(workflow.transitions).filter(
      (s) => !PIPELINE_ORDER.includes(s) && !SIDE_STATES.includes(s)),
  ];
  const W = 112;
  const H = 44;
  const GAP = 34;
  const totalW = order.length * (W + GAP) - GAP;
  // Data summary for screen readers (SC 1.1.1): state names + counts.
  const summary = [...order, ...SIDE_STATES]
    .map((s) => `${s} ${counts[s] ?? 0}`)
    .join(', ');
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">{labels.pipeline}</div>
      <div
        className="overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label={t('viz.funnel')}
      >
        <svg width={totalW + 8} height={H + 30} role="img"
          aria-label={labels.pipeline}>
          <title>{t('viz.funnel')}</title>
          <desc>{summary}</desc>
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted-foreground" />
            </marker>
          </defs>
          {order.map((s, i) => {
            const x = i * (W + GAP) + 4;
            const c = counts[s] ?? 0;
            return (
              <g key={s}>
                <rect x={x} y={14} width={W} height={H} rx={8}
                  className={c > 0
                    ? 'fill-primary/15 stroke-primary/50'
                    : 'fill-muted/40 stroke-border'}
                  strokeWidth={1.5} />
                <text x={x + W / 2} y={34} textAnchor="middle"
                  className="fill-foreground text-2xs font-semibold">{s}</text>
                <text x={x + W / 2} y={50} textAnchor="middle"
                  className="fill-muted-foreground text-2xs">{c}</text>
                {i < order.length - 1 && (
                  <line x1={x + W} y1={14 + H / 2} x2={x + W + GAP} y2={14 + H / 2}
                    className="stroke-muted-foreground" strokeWidth={1.5}
                    markerEnd="url(#arrow)" />
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-1 flex gap-3 text-xs text-muted-foreground">
        <span>{labels.side}:</span>
        {SIDE_STATES.map((s) => {
          const c = counts[s] ?? 0;
          // ABANDON is the pipeline health signal: only a nonzero count
          // earns the error tone; zeros stay quiet.
          return (
            <span key={s}>{s}:{' '}
              <b className={cn('font-semibold',
                s === 'ABANDON' && c > 0 ? 'text-err' : 'text-foreground')}>
                {c}
              </b>
            </span>
          );
        })}
      </div>
    </div>
  );
}

// Node tone from readiness status (plan members) or raw state (task links):
// ready = actionable accent, blocked = warn, closed = ok, abandoned = err,
// active = soft accent, everything else neutral.
const NODE_TONE: Record<string, string> = {
  ready: 'fill-primary/15 stroke-primary/60',
  blocked: 'fill-warn/10 stroke-warn/60',
  closed: 'fill-ok/10 stroke-ok/50',
  CLOSE: 'fill-ok/10 stroke-ok/50',
  ABANDON: 'fill-err/10 stroke-err/50',
  active: 'fill-primary/5 stroke-primary/30',
  triaged: 'fill-muted/40 stroke-border',
};
const nodeTone = (n: { state?: string; status?: string }) =>
  (n.status && NODE_TONE[n.status]) || (n.state && NODE_TONE[n.state])
  || 'fill-card stroke-border';

const edgeStroke = (kind: string) =>
  kind === 'dependsOn'
    ? 'stroke-primary/60'
    : kind === 'blocks'
      ? 'stroke-err/50'
      : 'stroke-muted-foreground/60';

// Simple topologically-layered DAG for task dependsOn/relations edges.
//
// Keyboard pattern (659, smoke 434: one Tab stop per node — 224 in the
// real corpus): roving tabindex over the node LINKS, not a grid/listbox
// widget. The layout is a layered 2D diagram (x = dependency depth
// column, y = row within the layer) with irregular layer sizes, so it
// has no rectangular cell structure for role="grid" to describe, and its
// items are links (navigation), not options — role="listbox" would
// misdescribe them. Instead exactly one link carries the Tab stop and
// arrows move focus spatially, mirroring the drawn positions:
//   ArrowDown/ArrowUp    next/previous node in the same layer (row ±1)
//   ArrowRight/ArrowLeft adjacent layer at the nearest y. (Layers
//                        share the row pitch from y=0, so an exact tie
//                        cannot occur — the origin's own row is always
//                        a candidate at distance 0; the strict-<
//                        first-visual scan is a defensive tie-break.)
//   Home/End             first/last node in visual order (x, then y)
// Boundaries stop instead of wrapping, as in the house roving rows
// (handleRovingKeys, BC-VI-013). Enter/Space open the focused node
// (house activation vocabulary; Space is preventDefaulted so it does
// not scroll). Every node stays reachable: within-layer arrows walk a
// column and left/right arrows always reach an adjacent layer, whose
// nearest-y node then walks its own column. Escape does not apply here:
// opening a node navigates (hash route), there is no in-DAG panel to
// dismiss — BC-VI-009 Escape/focus-return lives in the destination
// detail panel. Without nodeHref the nodes are display-only <g>s (never
// interactive), stay non-focusable, and the scroll region keeps its stop.
function TaskDagInner({
  nodes,
  edges,
  labels,
  nodeHref,
}: {
  nodes: { id: string; label: string; state?: string; status?: string }[];
  edges: { from: string; to: string; kind: string }[];
  labels: { empty: string; dag: string };
  nodeHref?: (id: string) => string;
}) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [stopId, setStopId] = useState<string | null>(null);
  // Layout is a pure function of the node/edge sets: memoized so a parent
  // re-render (poll revalidate, staged mount) never redoes the Kahn
  // layering + barycenter sweep. Profiled cost (727): <=0.3 ms even for
  // the 88-node/203-edge DAG, so this buys repeated passes, not the
  // first mount.
  const layout = useMemo(() => {
    if (nodes.length === 0) return null;
    const idSet = new Set(nodes.map((n) => n.id));
    // Adjacency precomputed once, then Kahn layering in O(V+E) instead of
    // rescanning every edge per node per pass (BC-VI-024).
    const preds = new Map<string, string[]>();
    const succs = new Map<string, string[]>();
    const pushTo = (m: Map<string, string[]>, k: string, v: string) => {
      const list = m.get(k);
      if (list) list.push(v);
      else m.set(k, [v]);
    };
    for (const e of edges) {
      if (!idSet.has(e.from) || !idSet.has(e.to)) continue;
      pushTo(preds, e.to, e.from);
      pushTo(succs, e.from, e.to);
    }
    const depth = new Map<string, number>();
    const indeg = new Map<string, number>(
      nodes.map((n) => [n.id, (preds.get(n.id) ?? []).length]),
    );
    const queue = nodes
      .filter((n) => indeg.get(n.id) === 0)
      .map((n) => n.id);
    const processed = new Set<string>();
    for (let head = 0; head < queue.length; head += 1) {
      const id = queue[head];
      processed.add(id);
      const d = depth.get(id) ?? 0;
      for (const succ of succs.get(id) ?? []) {
        depth.set(succ, Math.max(depth.get(succ) ?? 0, d + 1));
        const left = (indeg.get(succ) ?? 0) - 1;
        indeg.set(succ, left);
        if (left === 0) queue.push(succ);
      }
    }
    // Unprocessed (cyclic) nodes land at layer 0 — including ones that
    // received a tentative depth from an acyclic predecessor.
    for (const n of nodes) {
      if (!processed.has(n.id)) depth.set(n.id, 0);
    }
    const layers = new Map<number, string[]>();
    for (const n of nodes) {
      const d = depth.get(n.id) ?? 0;
      const l = layers.get(d) ?? [];
      l.push(n.id);
      layers.set(d, l);
    }
    const maxLayer = Math.max(...depth.values());
    // Barycenter ordering within each layer (one forward sweep): order by
    // the mean position of predecessors in the previous layer, ties keep
    // input order — deterministic and crossing-reducing.
    for (let d = 1; d <= maxLayer; d += 1) {
      const layer = layers.get(d);
      const prev = layers.get(d - 1);
      if (!layer || !prev) continue;
      const prevIndex = new Map(prev.map((id, i) => [id, i] as const));
      const bary = (id: string): number => {
        const ps = (preds.get(id) ?? []).filter((p) => prevIndex.has(p));
        if (ps.length === 0) return Number.POSITIVE_INFINITY;
        return ps.reduce((a, p) => a + prevIndex.get(p)!, 0) / ps.length;
      };
      const decorated = layer.map((id, i) => ({ id, i, b: bary(id) }));
      decorated.sort((x, y) => (x.b === y.b ? x.i - y.i : x.b - y.b));
      layers.set(d, decorated.map((x) => x.id));
    }
    const W = 150;
    const H = 40;
    const GX = 40;
    const GY = 22;
    const pos = new Map<string, { x: number; y: number }>();
    for (let d = 0; d <= maxLayer; d += 1) {
      (layers.get(d) ?? []).forEach((id, i) => {
        pos.set(id, { x: d * (W + GX), y: i * (H + GY) });
      });
    }
    const svgH = Math.max(60, ...[...pos.values()].map((p) => p.y + H)) + 10;
    const svgW = (maxLayer + 1) * (W + GX) + 10;
    // Declared visual order for Home/End and the initial stop: by column
    // (depth x), then by row (y) — the order the diagram is drawn in.
    const visualOrder = [...pos.entries()]
      .sort((a, b) => (a[1].x - b[1].x) || (a[1].y - b[1].y))
      .map(([id]) => id);
    return { pos, depth, layers, visualOrder, svgW, svgH, W, H };
  }, [nodes, edges]);
  if (layout === null) {
    return <div className="text-sm text-muted-foreground">{labels.empty}</div>;
  }
  const { pos, depth, layers, visualOrder, svgW, svgH, W, H } = layout;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const stop = stopId && pos.has(stopId) ? stopId : visualOrder[0];
  const focusNode = (id: string) => {
    setStopId(id);
    containerRef.current
      ?.querySelectorAll<SVGAElement>('a[data-dag-node]')
      .forEach((el) => {
        if (el.getAttribute('data-dag-node') === id) el.focus();
      });
  };
  const onNodeKeyDown = (e: ReactKeyboardEvent<HTMLElement>, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const el = e.currentTarget as unknown as HTMLElement;
      if (typeof el.click === 'function') el.click();
      else {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp'
      && e.key !== 'ArrowRight' && e.key !== 'ArrowLeft'
      && e.key !== 'Home' && e.key !== 'End') return;
    const p = pos.get(id);
    if (!p) return;
    const d = depth.get(id) ?? 0;
    let target: string | undefined;
    if (e.key === 'Home') {
      target = visualOrder[0];
    } else if (e.key === 'End') {
      target = visualOrder[visualOrder.length - 1];
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const layer = layers.get(d) ?? [];
      target = layer[layer.indexOf(id) + (e.key === 'ArrowDown' ? 1 : -1)];
    } else {
      const candidates = layers.get(d + (e.key === 'ArrowRight' ? 1 : -1)) ?? [];
      let bestDist = Number.POSITIVE_INFINITY;
      for (const cand of candidates) {
        const dist = Math.abs((pos.get(cand)?.y ?? 0) - p.y);
        if (dist < bestDist) {
          bestDist = dist;
          target = cand;
        }
      }
    }
    // Consume the key even at a boundary so the page/scroll region does
    // not drift (no wrapping — see pattern note above).
    e.preventDefault();
    if (target && target !== id) focusNode(target);
  };
  return (
    <div
      ref={containerRef}
      className="overflow-x-auto"
      {...(nodeHref ? {} : { tabIndex: 0 })}
      role="region"
      aria-label={t('viz.dag')}
    >
      <svg width={svgW} height={svgH} role="img" aria-label={labels.dag}>
        <title>{t('viz.dag')}</title>
        <desc>
          {t('viz.dagSummary')
            .replace('{n}', String(nodes.length))
            .replace('{m}', String(edges.length))}
        </desc>
        <defs>
          <marker id="darrow" viewBox="0 0 10 10" refX="9" refY="5"
            markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className="fill-muted-foreground" />
          </marker>
        </defs>
        {edges.filter((e) => pos.has(e.from) && pos.has(e.to)).map((e, i) => {
          const a = pos.get(e.from)!;
          const b = pos.get(e.to)!;
          return (
            <line key={i} x1={a.x + W} y1={a.y + H / 2} x2={b.x} y2={b.y + H / 2}
              className={edgeStroke(e.kind)}
              strokeWidth={1.4} strokeDasharray={e.kind === 'dependsOn' ? '' : '4 3'}
              markerEnd="url(#darrow)" />
          );
        })}
        {[...pos.entries()].map(([id, p]) => {
          const n = byId.get(id)!;
          const short = n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label;
          const sub = n.status ?? n.state ?? id.slice(0, 8);
          const name = `${n.label} — ${[n.state, n.status].filter(Boolean).join(' · ')}`;
          const node = (
            <g key={id}>
              <title>{name}</title>
              <rect x={p.x} y={p.y} width={W} height={H} rx={7}
                className={nodeTone(n)} strokeWidth={1.4} />
              <text x={p.x + W / 2} y={p.y + 17} textAnchor="middle"
                className="fill-foreground text-2xs font-medium">{short}</text>
              <text x={p.x + W / 2} y={p.y + 32} textAnchor="middle"
                className="fill-muted-foreground text-2xs">{sub}</text>
            </g>
          );
          return nodeHref ? (
            <a
              key={id}
              href={nodeHref(id)}
              className="cursor-pointer"
              data-dag-node={id}
              // Full label (not the 18-char truncation) as the link name,
              // matching the <title> tooltip.
              aria-label={name}
              tabIndex={id === stop ? 0 : -1}
              onFocus={() => setStopId(id)}
              onKeyDown={(e) => onNodeKeyDown(e, id)}
            >
              {node}
            </a>
          ) : node;
        })}
      </svg>
    </div>
  );
}

// Memoized on the data that actually shapes the drawing. `labels` is
// compared by value because callers build the object inline each render
// (t() returns a fresh function per render, so a useMemo keyed on it would
// never hit), and nodeHref is expected to be a stable function reference
// from the caller (GraphView hoists it). A parent re-render with the same
// payload therefore skips the whole SVG subtree.
export const TaskDag = memo(TaskDagInner, (a, b) =>
  a.nodes === b.nodes
  && a.edges === b.edges
  && a.nodeHref === b.nodeHref
  && a.labels.empty === b.labels.empty
  && a.labels.dag === b.labels.dag);
