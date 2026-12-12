import { beforeEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import axe from 'axe-core';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import { ShortId } from './StatusBits';
import { PlanMemberDirectionBadges } from './PlanDirection';
import { setLocale } from '@/lib/i18n';

// 509 (1): reproducible axe harness. The BC-VI-014 criterion "axe with
// no violations" was manual-only; this renders a table carrying the
// surfaces that review touched — ShortId (truncated id + tooltip) and
// direction badges (residual/owner-decision, long-token reflow) — and
// asserts zero critical/serious violations from the suite itself.
describe('axe harness (509)', () => {
  beforeEach(() => setLocale('en', { persist: false }));

  it('table with ShortId + direction badges has zero critical/serious violations', async () => {
    const { container } = render(
      <TooltipProvider>
        <table>
          <thead>
            <tr>
              <th scope="col">Id</th>
              <th scope="col">Direction</th>
              <th scope="col">Ref</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <ShortId id={'a'.repeat(64)} />
              </td>
              <td>
                <PlanMemberDirectionBadges
                  member={{
                    wave: 'W16',
                    lane: 'backend',
                    origin: {
                      kind: 'residual',
                      cause: 'corrupt legacy index discovered during execution',
                      discoveredAt: '2026-11-26',
                    },
                    blocking: {
                      class: 'owner-decision',
                      reason: 'Gate D design decision required',
                      since: '2026-11-26',
                      decisionRef: 'decision-gate-d',
                      status: 'pending',
                      resolution: null,
                    },
                  }}
                />
              </td>
              <td>
                <Badge
                  variant="outline"
                  className="h-auto whitespace-normal break-all font-mono"
                >
                  {'long-token-'.repeat(4)}ref
                </Badge>
              </td>
            </tr>
          </tbody>
        </table>
      </TooltipProvider>,
    );

    const results = await axe.run(container, { resultTypes: ['violations'] });
    const blocking = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(blocking).toEqual([]);
  });
});
