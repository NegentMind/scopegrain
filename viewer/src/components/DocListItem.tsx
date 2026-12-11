import * as React from 'react';
import { handleRovingKeys } from '@/components/SelectableRow';
import { cn } from '@/lib/utils';

// Selectable list-row button for document lists (plan docs, artifact docs):
// title + mono subtitle on the left, optional status badge and a trailing
// metadata slot (usually a date). Selected state is painted via data-state
// so it matches SelectableRow's visual contract.
export function DocListItem({
  selected,
  onSelect,
  title,
  subtitle,
  badge,
  meta,
  className,
  id,
  expanded,
  controlsId,
  tabIndex,
}: {
  selected: boolean;
  onSelect: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  meta?: React.ReactNode;
  className?: string;
  id?: string;
  expanded?: boolean;
  controlsId?: string;
  /** Roving tab stop managed by the parent list (BC-VI-013). */
  tabIndex?: number;
}) {
  return (
    <button
      type="button"
      data-slot="roving-row"
      tabIndex={tabIndex}
      onKeyDown={(e) => handleRovingKeys(e, '[data-slot="roving-row"]')}
      id={id}
      aria-expanded={expanded}
      aria-controls={controlsId}
      data-state={selected ? 'selected' : undefined}
      aria-pressed={expanded === undefined ? selected : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors',
        'hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring data-[state=selected]:bg-accent',
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {subtitle ? (
          <span className="block truncate font-mono text-2xs text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </span>
      {badge}
      {meta ? (
        <span className="shrink-0 text-xs text-muted-foreground">{meta}</span>
      ) : null}
    </button>
  );
}
