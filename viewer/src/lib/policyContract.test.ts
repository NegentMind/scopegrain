import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LIFECYCLE_STATES } from './board';
import { PIPELINE_ORDER, SIDE_STATES } from '@/components/viz';
import { TERMINAL_STATES } from '@/components/DaySummary';

// B-01: viewer-side state orders must never drift from the canonical workflow
// policy. The viewer cannot import src/core at runtime, so this contract test
// pins its duplicated lists to policy/workflow.json.
const policy = JSON.parse(
  readFileSync(resolve(__dirname, '../../../policy/workflow.json'), 'utf8'),
) as {
  initial: string;
  transitions: Record<string, string[]>;
};
const policyStates = Object.keys(policy.transitions);

describe('viewer lifecycle state contract (B-01)', () => {
  it('LIFECYCLE_STATES mirrors every policy state exactly', () => {
    expect([...LIFECYCLE_STATES].sort()).toEqual([...policyStates].sort());
    expect(LIFECYCLE_STATES).toContain(policy.initial);
  });

  it('PIPELINE_ORDER is the policy order without side states', () => {
    const pipelineSet = new Set<string>(PIPELINE_ORDER);
    const sideSet = new Set<string>(SIDE_STATES);
    expect(PIPELINE_ORDER).toEqual(policyStates.filter((s) => pipelineSet.has(s)));
    expect(SIDE_STATES).toEqual(policyStates.filter((s) => sideSet.has(s)));
    expect([...PIPELINE_ORDER, ...SIDE_STATES].sort())
      .toEqual([...policyStates].sort());
    expect(PIPELINE_ORDER.filter((s) => sideSet.has(s))).toEqual([]);
  });

  it('TERMINAL_STATES equals the states with no outgoing policy edge', () => {
    const terminal = policyStates
      .filter((s) => (policy.transitions[s] ?? []).length === 0)
      .sort();
    expect([...TERMINAL_STATES].sort()).toEqual(terminal);
  });
});
