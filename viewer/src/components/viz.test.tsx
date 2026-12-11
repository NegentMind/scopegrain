import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { TaskDag } from './viz';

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
