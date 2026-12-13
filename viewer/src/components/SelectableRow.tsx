import * as React from 'react';
import { TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

// Roving intent signal (506 P2-1): when handleRovingKeys activates a
// neighbour by click, it stamps the time on the list container (the
// tbody/ul the view already holds via useRovingTabindex's ref). A
// view's BC-VI-009 fresh-open gate (null -> selection focus steal into
// the detail) consults hasRecentRovingIntent(container) and stands
// down: arrow selection is continuous navigation, not deliberate
// activation. Click/Enter carry no stamp, so the gate still fires for
// them. The stamp is a pure read (no consumption during render) with
// a short window covering the selection commit/effect lag; the gate
// only ever applies to the null -> selection transition, so a stale
// stamp can at most defer one deliberate focus move, never suppress
// switching between already-open details.
const rovingIntentAt = new WeakMap<Element, number>();

export function hasRecentRovingIntent(
  container: Element | null | undefined,
  maxAgeMs = 1000,
): boolean {
  if (!container) return false;
  const at = rovingIntentAt.get(container);
  return at !== undefined && Date.now() - at <= maxAgeMs;
}

// Shared roving-tabindex keyboard handling for selectable rows (table
// rows and button rows alike, BC-VI-013): ArrowDown/ArrowUp move focus
// AND selection to the neighbouring item, Home/End jump to the first/
// last. Selection follows focus by clicking the target item, whose own
// onSelect/onClick then runs the view's selection logic (including
// toggle-close semantics for a different row). With {focusOnly} the
// keys move focus without clicking — for toggle/action surfaces where
// activation must stay deliberate (CatalogView row toggles, 506 P2-2).
// Returns true when the key was handled. The current item is found via
// `selector` inside the closest tbody/ul (falling back to the parent).
export function handleRovingKeys(
  e: React.KeyboardEvent,
  selector = '[data-slot="selectable-row"]',
  options?: { focusOnly?: boolean },
): boolean {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp'
    && e.key !== 'Home' && e.key !== 'End') {
    return false;
  }
  const current = e.currentTarget as HTMLElement;
  const container = current.closest('tbody, ul') ?? current.parentElement;
  if (!container) return false;
  const items = Array.from(
    container.querySelectorAll<HTMLElement>(selector),
  );
  const index = items.indexOf(current);
  if (index === -1 || items.length === 0) return false;
  e.preventDefault();
  e.stopPropagation();
  const target = e.key === 'Home'
    ? items[0]
    : e.key === 'End'
      ? items[items.length - 1]
      : items[index + (e.key === 'ArrowDown' ? 1 : -1)];
  if (target && target !== current) {
    target.focus();
    if (!options?.focusOnly) {
      // Stamp BEFORE the synchronous click dispatch so the view's
      // selection commit/effect sees the roving intent (506 P2-1).
      rovingIntentAt.set(container, Date.now());
      target.click();
    }
  }
  return true;
}

// Selectable table row with the roving-tabindex contract: exactly one
// row carries the tab stop (tabIndex={0}) — the selected row when it is
// present in the rendered list, otherwise the first row, so the table
// stays keyboard-reachable when the selection is filtered out (views
// compute that stop index; see BC-VI-013). Selection state is announced
// via data-state="selected" (which also paints the selected background
// through TableRow's own styles) plus aria-expanded/aria-controls from
// the view; aria-selected is deliberately NOT used because a bare <tr>
// outside a grid has no row-selection semantics to attach it to.
// NOTE (729, H1 de la 710): forwarding aria-expanded onto this <tr>
// violates axe aria-conditional-attr — aria-expanded is supported on
// treegrid rows, not on table rows. TasksView therefore exposes the
// expansion on a real button in its first cell (tabIndex -1, so the
// roving stop stays on the row) instead of passing aria-expanded here;
// new views should follow that pattern rather than forwarding it.
// Enter/Space activate; arrows move focus and selection together (see
// handleRovingKeys) and are handled here so button rows can share them.
export function SelectableRow({
  selected,
  onSelect,
  className,
  onClick,
  onKeyDown,
  tabIndex,
  ...props
}: React.ComponentProps<'tr'> & {
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <TableRow
      data-slot="selectable-row"
      data-state={selected ? 'selected' : undefined}
      tabIndex={tabIndex ?? (selected ? 0 : -1)}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onSelect();
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (handleRovingKeys(e)) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault(); // Space must not scroll the page
          onSelect();
        }
      }}
      className={cn(
        'cursor-pointer focus-visible:outline-2 focus-visible:outline-ring',
        className,
      )}
      {...props}
    />
  );
}

// Roving-tabindex stop management for a list of selectable items
// (SelectableRow <tr>s or button rows marked with the same selector).
// Attach to the <tbody>/<ul> container: when an item takes focus it
// becomes the single tab stop and the others drop to -1, so Tab returns
// to the last-focused item instead of restarting at the first. Arrow
// navigation itself lives in handleRovingKeys on each item.
export function useRovingTabindex<T extends HTMLElement>(
  selector = '[data-slot="selectable-row"]',
) {
  const ref = React.useRef<T>(null);

  const onFocus = React.useCallback((e: React.FocusEvent<T>) => {
    const target = e.target as HTMLElement;
    if (!target.matches(selector)) return;
    ref.current
      ?.querySelectorAll<HTMLElement>(selector)
      .forEach((row) => {
        row.tabIndex = row === target ? 0 : -1;
      });
  }, [selector]);

  return { ref, onFocus };
}
