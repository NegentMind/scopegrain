import * as React from 'react';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Silent revalidate indicator for polling views (motion audit §3.5):
// a 1.5px accent dot that pulses while a background fetch is in flight.
// Always rendered (opacity-0 when idle) so it never shifts layout.
//
// 499 announcement debounce (supersedes the plain 478 announce-on-
// active): polling views revalidate every ~10 s, so speaking
// "Refreshing…" through this single sr-only role="status" region on
// every poll is AT chatter. The first activation after mount still
// announces immediately (the 478 contract), but a later activation
// only announces once it has stayed active for
// REFRESH_ANNOUNCE_DELAY_MS — a sustained refresh, not a routine
// short poll. The visible dot is unaffected: it pulses on every
// active poll. Still exactly one live region (no double-announce,
// per the 478 note in TasksView).
export const REFRESH_ANNOUNCE_DELAY_MS = 1000;

export function RefreshDot({ active }: { active?: boolean }) {
  const t = useT();
  const [announced, setAnnounced] = React.useState(false);
  const announcedOnceRef = React.useRef(false);
  React.useEffect(() => {
    if (!active) {
      setAnnounced(false);
      return;
    }
    if (!announcedOnceRef.current) {
      announcedOnceRef.current = true;
      setAnnounced(true);
      return;
    }
    const id = setTimeout(() => setAnnounced(true), REFRESH_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(id);
  }, [active]);
  return (
    <>
      <span
        aria-hidden
        className={cn(
          'inline-block size-1.5 rounded-full bg-primary transition-opacity duration-300',
          active ? 'animate-pulse opacity-100' : 'opacity-0',
        )}
      />
      <span role="status" className="sr-only">
        {announced ? t('common.refreshing') : ''}
      </span>
    </>
  );
}

// Single-header section card. Replaces the repeated
// Card > CardHeader > (CardTitle + CardDescription [+ truncated note])
// scaffold and gives the refresh indicator a stable home in CardAction.
export function ViewSection({
  title,
  description,
  refreshing = false,
  truncated = false,
  actions,
  className,
  contentClassName,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  refreshing?: boolean;
  /** Appends the localized ' (truncated by API)' suffix to the description. */
  truncated?: boolean;
  actions?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description !== undefined || truncated ? (
          <CardDescription>
            {description}
            {truncated
              ? description !== undefined
                ? t('common.truncatedByApi')
                : t('common.truncatedByApi').trim()
              : ''}
          </CardDescription>
        ) : null}
        <CardAction>
          <RefreshDot active={refreshing} />
          {actions}
        </CardAction>
      </CardHeader>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}
