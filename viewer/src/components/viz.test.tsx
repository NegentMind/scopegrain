import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setLocale } from '@/lib/i18n';
import { StagedStatus, TaskDag, useStagedCount } from './viz';

// BC-VI-024: Kahn layering over precomputed adjacency + barycenter
// ordering. Rendering a generated 200-node chain must place every node,
// and crossing edges must reorder the deeper layer by predecessor mean.
describe('TaskDag layout', () => {
  it('lays out a generated 200-node chain completely', () => {
    const nodes = Array.from({ length: 200 }, (_, i) => ({
      id: `n${i}`, label: `node-${i}`,
    }));
    const edges = Array.from({ length: 199 }, (_, i) => ({
      from: `n${i}`, to: `n${i + 1}`, kind: 'dependsOn',
    }));
    const { container } = render(
      <TaskDag nodes={nodes} edges={edges} labels={{ empty: 'empty', dag: 'dag' }} />,
    );
    // Each node renders a label text + a sub text (state/id).
    const labels = Array.from(container.querySelectorAll('text'))
      .map((el) => el.textContent)
      .filter((x) => x?.startsWith('node-'));
    expect(labels).toHaveLength(200);
    expect(labels[0]).toBe('node-0');
    expect(labels[199]).toBe('node-199');
  });

  it('forces cyclic leftovers to layer 0 even when fed by acyclic nodes', () => {
    const nodes = [
      { id: 'A', label: 'Alpha' },
      { id: 'B', label: 'Beta' },
      { id: 'C', label: 'Gamma' },
    ];
    const edges = [
      { from: 'A', to: 'B', kind: 'dependsOn' },
      { from: 'B', to: 'C', kind: 'dependsOn' },
      { from: 'C', to: 'B', kind: 'dependsOn' },
    ];
    const { container } = render(
      <TaskDag nodes={nodes} edges={edges} labels={{ empty: 'empty', dag: 'dag' }} />,
    );
    const texts = Array.from(container.querySelectorAll('text'))
      .map((el) => el.textContent)
      .filter((x) => ['Alpha', 'Beta', 'Gamma'].includes(x ?? ''));
    // All layer 0 in input order; tentative depth from A must not
    // strand B in layer 1 (previous behavior) ahead of Gamma.
    expect(texts).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('orders a layer by predecessor barycenter', () => {
    const nodes = [
      { id: 'A', label: 'Alpha' },
      { id: 'B', label: 'Beta' },
      { id: 'X', label: 'Xray' },
      { id: 'Y', label: 'Yankee' },
    ];
    const edges = [
      { from: 'B', to: 'X', kind: 'dependsOn' },
      { from: 'A', to: 'Y', kind: 'dependsOn' },
    ];
    const { container } = render(
      <TaskDag nodes={nodes} edges={edges} labels={{ empty: 'empty', dag: 'dag' }} />,
    );
    const texts = Array.from(container.querySelectorAll('text'))
      .map((el) => el.textContent);
    // Input order X before Y; barycenter (Y←A@0, X←B@1) puts Yankee first.
    expect(texts.indexOf('Yankee')).toBeLessThan(texts.indexOf('Xray'));
  });
});

// 742: a progressively mounted list marks its container busy while batches
// are pending, stays silent to AT during staging, and speaks the final
// count exactly once at the end; a list that mounts in one pass is silent.
describe('useStagedCount + StagedStatus (742)', () => {
  function StagedHarness({ total, step }: { total: number; step: number }) {
    const staged = useStagedCount(total, step);
    return (
      <>
        <div data-testid="staged-container" aria-busy={staged.pending}>
          {Array.from({ length: staged.count }, (_, i) => (
            <span key={i}>{`row-${i}`}</span>
          ))}
        </div>
        <StagedStatus staged={staged} labelKey="graph.stagedFiles" />
      </>
    );
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is busy during staging and announces the final count once', () => {
    // El default del viewer es español (rediseño slice 1); este anuncio se
    // fija en inglés de forma explícita.
    setLocale('en', { persist: false });
    vi.useFakeTimers();
    const { getByTestId, getByRole } = render(
      <StagedHarness total={3} step={1} />);
    const box = getByTestId('staged-container');
    const status = getByRole('status');
    // First batch mounted synchronously; the rest still pending.
    expect(box.querySelectorAll('span')).toHaveLength(1);
    expect(box).toHaveAttribute('aria-busy', 'true');
    expect(status.textContent).toBe('');

    // Each macrotask mounts one more; AT hears nothing until the end.
    act(() => { vi.advanceTimersByTime(1); });
    expect(box.querySelectorAll('span')).toHaveLength(2);
    expect(box).toHaveAttribute('aria-busy', 'true');
    expect(status.textContent).toBe('');
    act(() => { vi.advanceTimersByTime(1); });
    expect(box.querySelectorAll('span')).toHaveLength(3);
    expect(box).toHaveAttribute('aria-busy', 'false');
    expect(status.textContent).toBe('File impact complete: 3 entries shown.');

    // Later frames do not repeat the announcement.
    act(() => { vi.advanceTimersByTime(1000); });
    expect(status.textContent).toBe('File impact complete: 3 entries shown.');
  });

  it('stays silent when the list mounts in one pass', () => {
    vi.useFakeTimers();
    const { getByTestId, getByRole } = render(
      <StagedHarness total={6} step={6} />);
    expect(getByTestId('staged-container'))
      .toHaveAttribute('aria-busy', 'false');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(getByRole('status').textContent).toBe('');
  });
});

// 659: keyboard traversal of the linked DAG. Declared rule (spatial
// roving tabindex over the node links, following the layered layout
// x=depth / y=row): ArrowDown/ArrowUp move within the same layer,
// ArrowRight/ArrowLeft move to the adjacent layer at the nearest y,
// Home/End jump to the first/last node in visual (x, then y) order,
// and every boundary stops instead of wrapping. Exactly one Tab stop
// enters the graph; Enter and Space open the focused node.
describe('TaskDag keyboard navigation (659)', () => {
  // Layer 0: Alpha, Beta. Layer 1: Gamma (deps Alpha), Delta (deps
  // Beta). Layer 2: Epsilon (deps Delta).
  const linkedNodes = [
    { id: 'A', label: 'Alpha', state: 'PLAN' },
    { id: 'B', label: 'Beta', state: 'ACT' },
    { id: 'C', label: 'Gamma', state: 'PLAN' },
    { id: 'D', label: 'Delta', state: 'ACT' },
    { id: 'E', label: 'Epsilon', state: 'PLAN' },
  ];
  const linkedEdges = [
    { from: 'A', to: 'C', kind: 'dependsOn' },
    { from: 'B', to: 'D', kind: 'dependsOn' },
    { from: 'D', to: 'E', kind: 'dependsOn' },
  ];
  const href = (id: string) => `#/tasks/${id}`;

  function renderLinked() {
    const rendered = render(
      <TaskDag
        nodes={linkedNodes}
        edges={linkedEdges}
        labels={{ empty: 'empty', dag: 'dag' }}
        nodeHref={href}
      />,
    );
    const linkFor = (label: string) => {
      const link = Array.from(rendered.container.querySelectorAll('a'))
        .find((el) => el.textContent?.includes(label));
      if (!link) throw new Error(`no DAG link for ${label}`);
      return link;
    };
    return { ...rendered, linkFor };
  }

  it('exposes a single Tab stop inside the DAG: the first node in visual order', async () => {
    const user = userEvent.setup();
    const { container, linkFor } = renderLinked();
    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(5);
    const tabStops = Array.from(
      container.querySelectorAll<HTMLElement>('[tabindex]'),
    ).filter((el) => el.tabIndex === 0);
    expect(tabStops).toEqual([linkFor('Alpha')]);
    expect(linkFor('Beta').tabIndex).toBe(-1);
    expect(linkFor('Epsilon').tabIndex).toBe(-1);
    // Tab from the page lands on that single stop, not on each node.
    await user.tab();
    expect(document.activeElement).toBe(linkFor('Alpha'));
  });

  it('moves focus spatially with arrows, stops at boundaries, and the stop follows focus', async () => {
    const user = userEvent.setup();
    const { linkFor } = renderLinked();
    await user.tab();
    expect(document.activeElement).toBe(linkFor('Alpha'));

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(linkFor('Beta'));
    // Bottom of the layer: stops, no wrap.
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(linkFor('Beta'));

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(linkFor('Alpha'));
    // Left of the first layer: stops, no wrap.
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(linkFor('Alpha'));

    // Adjacent layer at the nearest y.
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(linkFor('Gamma'));
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(linkFor('Delta'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(linkFor('Epsilon'));
    // Right of the last layer: stops, no wrap.
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(linkFor('Epsilon'));
    // Back left picks the nearest y in layer 1 again (Gamma, at y=0).
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(linkFor('Gamma'));

    // The roving stop followed focus: Gamma is now the only Tab stop.
    expect(linkFor('Gamma').tabIndex).toBe(0);
    expect(linkFor('Alpha').tabIndex).toBe(-1);
    expect(linkFor('Epsilon').tabIndex).toBe(-1);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(linkFor('Epsilon'));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(linkFor('Alpha'));
  });

  it('prefers the exact-y candidate over the equidistant pair around it (681)', async () => {
    // 681 finding (declared reframe, not a silent expectation change):
    // the literal tie case — two adjacent-layer candidates equidistant
    // in y from the origin, first visual winning via strict `<` — is
    // unreachable on this layout. Both layers share the row pitch
    // (H+GY) starting at y=0, so rows are contiguous integers in both
    // layers: equidistant above/below candidates bracket the candidate
    // on the origin's own row, which is always strictly nearer (dist
    // 0). The strict-`<` first-visual tie-break in viz.tsx is thus
    // defensive only. This test pins the reachable behavior in that
    // exact geometry instead of asserting the dead branch: Upper and
    // Lower sit 62px either side of Middle, Center shares Middle's y.
    const user = userEvent.setup();
    const nodes = [
      { id: 'A', label: 'Alpha' },
      { id: 'M', label: 'Middle' },
      { id: 'B', label: 'Beta' },
      { id: 'U', label: 'Upper' },
      { id: 'C', label: 'Center' },
      { id: 'L', label: 'Lower' },
    ];
    const edges = [
      { from: 'M', to: 'U', kind: 'dependsOn' },
      { from: 'M', to: 'C', kind: 'dependsOn' },
      { from: 'M', to: 'L', kind: 'dependsOn' },
    ];
    const rendered = render(
      <TaskDag nodes={nodes} edges={edges} labels={{ empty: 'empty', dag: 'dag' }} nodeHref={href} />,
    );
    const linkFor = (label: string) => {
      const link = Array.from(rendered.container.querySelectorAll('a'))
        .find((el) => el.textContent?.includes(label));
      if (!link) throw new Error(`no DAG link for ${label}`);
      return link;
    };
    await user.tab();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(linkFor('Middle'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(linkFor('Center'));
    // Symmetric: back left, the exact-y origin beats Alpha/Beta again.
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(linkFor('Middle'));
  });

  it('opens the focused node with Enter', async () => {
    const user = userEvent.setup();
    const { linkFor } = renderLinked();
    await user.tab();
    await user.keyboard('{ArrowDown}');
    const beta = linkFor('Beta');
    const onClick = vi.fn();
    beta.addEventListener('click', onClick);
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(beta.getAttribute('href')).toBe(href('B'));
  });

  it('opens the focused node with Space', async () => {
    const user = userEvent.setup();
    const { linkFor } = renderLinked();
    await user.tab();
    const alpha = linkFor('Alpha');
    const onClick = vi.fn();
    alpha.addEventListener('click', onClick);
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(alpha.getAttribute('href')).toBe(href('A'));
  });

  it('keeps a display-only DAG (no nodeHref) free of node stops', () => {
    const { container } = render(
      <TaskDag
        nodes={linkedNodes}
        edges={linkedEdges}
        labels={{ empty: 'empty', dag: 'dag' }}
      />,
    );
    expect(container.querySelectorAll('a')).toHaveLength(0);
    const region = container.querySelector('[role="region"]');
    // No links to carry the stop, so the scroll region keeps its own.
    expect(region?.getAttribute('tabindex')).toBe('0');
  });
});
