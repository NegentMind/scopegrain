import { describe, expect, it } from 'vitest';
import {
  BOARD_COLUMN_RENDER_CAP,
  groupTasksByState,
  isAllowedTransition,
  proposeMove,
  type BoardTaskLike,
} from './board';

function t(id: string, state: string): BoardTaskLike {
  return { id, title: `Task ${id}`, state, priority: null, revision: 0 };
}

describe('board derivation (420)', () => {
  it('groups by lifecycle state in canonical order with empty columns present', () => {
    const cols = groupTasksByState([
      t('a', 'CLOSE'),
      t('b', 'PLAN'),
      t('c', 'STALL'),
    ]);
    expect(cols.map((c) => c.state)).toEqual([
      'PLAN', 'ACT', 'VERIFY', 'COLLATERAL', 'RESEARCH', 'EVALUATE',
      'REVIEW', 'ACCEPT', 'CLOSE', 'STALL', 'ABANDON',
    ]);
    expect(cols.find((c) => c.state === 'PLAN')?.tasks.map((x) => x.id)).toEqual(['b']);
    expect(cols.find((c) => c.state === 'CLOSE')?.tasks.map((x) => x.id)).toEqual(['a']);
    expect(cols.find((c) => c.state === 'ACT')?.tasks).toEqual([]);
  });

  it('appends unknown states instead of dropping their tasks', () => {
    const cols = groupTasksByState([t('x', 'CUSTOM'), t('y', 'PLAN')]);
    const custom = cols.find((c) => c.state === 'CUSTOM');
    expect(custom?.tasks.map((x) => x.id)).toEqual(['x']);
    expect(cols[cols.length - 1].state).toBe('CUSTOM');
    expect(cols.reduce((n, c) => n + c.tasks.length, 0)).toBe(2);
  });

  it('proposeMove returns null for a same-column drop and a proposal otherwise', () => {
    const task = { ...t('a', 'PLAN'), revision: 3 };
    expect(proposeMove(task, 'PLAN')).toBeNull();
    expect(proposeMove(task, 'CLOSE')).toEqual({
      taskId: 'a', fromState: 'PLAN', toState: 'CLOSE', revision: 3,
    });
  });

  it('isAllowedTransition mirrors workflow edges and reports unknown policy', () => {
    const transitions = { PLAN: ['ACT', 'STALL'], ACT: ['VERIFY'] };
    expect(isAllowedTransition(transitions, 'PLAN', 'ACT')).toBe(true);
    expect(isAllowedTransition(transitions, 'PLAN', 'CLOSE')).toBe(false);
    expect(isAllowedTransition(null, 'PLAN', 'ACT')).toBeNull();
    expect(isAllowedTransition(undefined, 'PLAN', 'ACT')).toBeNull();
  });

  it('declares a bounded per-column render cap', () => {
    expect(BOARD_COLUMN_RENDER_CAP).toBeGreaterThan(0);
    expect(BOARD_COLUMN_RENDER_CAP).toBeLessThanOrEqual(100);
  });
});
