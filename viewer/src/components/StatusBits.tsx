import { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowDownWideNarrow, ArrowUpNarrowWide, Check, Copy, Inbox, RefreshCw,
} from 'lucide-react';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { CaptureStatus, ListOrder } from '@/lib/api';
import { useT, useTEnum } from '@/lib/i18n';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';

// Pipeline phases are positions in a flow, not health: they render as
// neutral mono. Color is reserved for outcome (audit E1 triad + neutral).
const STATE_TONE: Record<string, Tone> = {
  PLAN: 'neutral',
  ACT: 'neutral',
  VERIFY: 'neutral',
  COLLATERAL: 'neutral',
  RESEARCH: 'neutral',
  EVALUATE: 'neutral',
  REVIEW: 'neutral',
  ACCEPT: 'ok',
  CLOSE: 'neutral',
  STALL: 'warn',
  ABANDON: 'err',
};

export function StateBadge({ state }: { state: string }) {
  const t = useT();
  return (
    <Badge
      variant="outline"
      title={state}
      className={cn(
        'font-mono',
        toneClasses(STATE_TONE[state] ?? 'neutral').badge,
      )}
    >
      {t(`state.${state}`) === `state.${state}` ? state : t(`state.${state}`)}
    </Badge>
  );
}

export function TagBadges({
  tags,
  limit,
  className,
}: {
  tags?: string[] | null;
  limit?: number;
  className?: string;
}) {
  const t = useT();
  if (!tags?.length) return null;
  const shown = limit === undefined ? tags : tags.slice(0, limit);
  const hidden = tags.length - shown.length;
  // role="group" admits the accessible name: a bare span's aria-label
  // is not well supported on elements with no valid role (axe
  // aria-prohibited-attr, H2-710) and some AT ignores it entirely.
  return (
    <span
      role="group"
      className={cn('inline-flex max-w-full flex-wrap items-center gap-1', className)}
      aria-label={t('tasks.tags')}
    >
      {shown.map((tag, i) => (
        <Badge
          key={`${tag}:${i}`}
          variant="outline"
          title={tag}
          className="max-w-36 font-mono text-2xs"
        >
          {tag}
        </Badge>
      ))}
      {hidden > 0 ? (
        <Badge
          variant="secondary"
          title={tags.join(', ')}
          className="font-mono text-2xs"
        >
          +{hidden}
        </Badge>
      ) : null}
    </span>
  );
}

const OWNERSHIP_TONE: Record<CaptureStatus, Tone> = {
  proved: 'ok',
  drifted: 'warn',
  unconfirmed: 'warn',
  unproved: 'neutral',
  malformed: 'err',
  error: 'err',
};

export function OwnershipBadge({ status }: { status: CaptureStatus }) {
  const t = useT();
  const te = useTEnum();
  return (
    <Badge
      variant="outline"
      title={status === 'proved'
        ? t('captures.ownershipConfirmed')
        : t('captures.ownershipUnconfirmed')}
      className={cn(
        'font-mono',
        toneClasses(OWNERSHIP_TONE[status] ?? 'err').badge,
      )}
    >
      {te('cap', status)}
      <span className="sr-only">
        : {status === 'proved'
          ? t('captures.ownershipConfirmed')
          : t('captures.ownershipUnconfirmed')}
      </span>
    </Badge>
  );
}

const JOURNAL_TONE: Record<string, Tone> = {
  committed: 'ok',
  prepared: 'warn',
  abandoned: 'err',
};

export function JournalStateBadge({ state }: { state: string }) {
  const te = useTEnum();
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-mono',
        toneClasses(JOURNAL_TONE[state] ?? 'neutral').badge,
      )}
    >
      {te('jstate', state)}
    </Badge>
  );
}

export function ErrorBox({
  error,
  onRetry,
}: {
  error: { code?: string; message: string; status?: number };
  onRetry?: () => void;
}) {
  const t = useT();
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertTitle>
        {error.code ? `${error.code}` : t('common.requestFailed')}
        {error.status ? ` (HTTP ${error.status})` : ''}
      </AlertTitle>
      <AlertDescription className="break-words">
        {error.message}
      </AlertDescription>
      {onRetry ? (
        <AlertAction>
          <Button
            variant="default"
            size="sm"
            onClick={onRetry}
            aria-label={t('error.retryAria')}
          >
            <RefreshCw />
            {t('common.retry')}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}

// Sort-order toggle for date-ordered lists (BC-VI-012): the visible
// label states the criterion currently applied; pressing flips it.
export function SortOrderToggle({
  order, onChange,
}: {
  order: ListOrder;
  onChange: (order: ListOrder) => void;
}) {
  const t = useT();
  const desc = order === 'desc';
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={desc}
      aria-label={`${t('common.sortOrder')}: ${desc ? t('common.newestFirst') : t('common.oldestFirst')}`}
      onClick={() => onChange(desc ? 'asc' : 'desc')}
    >
      {desc
        ? <ArrowDownWideNarrow aria-hidden />
        : <ArrowUpNarrowWide aria-hidden />}
      {desc ? t('common.newestFirst') : t('common.oldestFirst')}
    </Button>
  );
}

// Copy-to-clipboard icon button shared by detail surfaces (BC-VI-022):
// a failed/denied clipboard never claims success. The accessible name
// always names the copied object; key by value at the call site so a
// cached detail switch never inherits another value's copied state.
export function CopyValue({ value, objectLabel }: { value: string; objectLabel: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const label = copied
    ? `${t('common.copied')}: ${objectLabel}`
    : `${t('common.copy')} ${objectLabel}`;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={onCopy}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  );
}

// Polite live region for filter counters (502 P2-1, WCAG 4.1.3): the
// message only replaces the announced text once it has settled for
// 300 ms, so typing through a search box does not speak every keystroke.
// The region stays mounted (message null clears it) and never takes
// focus; sighted users keep the visible counter next to the filters.
export function DebouncedLiveRegion({ message }: { message: string | null }) {
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const next = message ?? '';
    const id = setTimeout(() => setAnnounced(next), 300);
    return () => clearTimeout(id);
  }, [message]);
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {announced}
    </span>
  );
}

export function EmptyBox({
  title,
  icon,
  announce = false,
  hint,
  children,
}: {
  title?: React.ReactNode;
  icon?: React.ReactNode;
  /** Opt-in polite announcement for filtered-empty states (502 P2-1);
   * plain prompts (select-a-task hints) stay silent by default. */
  announce?: boolean;
  /** Siguiente acción o explicación breve bajo el mensaje de vacío. */
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Empty
      role={announce ? 'status' : undefined}
      aria-live={announce ? 'polite' : undefined}
    >
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {icon ?? <Inbox aria-hidden="true" />}
        </EmptyMedia>
        {title ? <EmptyTitle>{title}</EmptyTitle> : null}
        <EmptyDescription>{children}</EmptyDescription>
        {hint ? (
          <p className="text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </EmptyHeader>
    </Empty>
  );
}

export function ListSkeleton({
  rows = 5,
  label,
}: {
  rows?: number;
  label?: string;
}) {
  const t = useT();
  return (
    <div className="space-y-2" role="status" aria-busy="true" aria-label={label ?? t('common.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          aria-hidden
          className="flex h-14 items-center gap-3 rounded-lg border px-3"
        >
          <Skeleton className="h-4 w-24 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="h-5 w-14 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

// Truncated id with the full value reachable (BC-VI-014): the trigger is
// a plain <span> (asChild) — never an inert focusable <button> — with
// tabIndex={-1} so it adds no tab stop inside roving tables. Hover or
// programmatic focus opens the Radix tooltip with the full id; screen
// readers get the full id as sr-only text (the visible 8 chars are
// aria-hidden). Sighted keyboard users reach the full id in the detail
// panel opened from the row.
export function ShortId({ id, className }: { id: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={-1}
          className={cn(
            'cursor-default font-mono text-xs text-muted-foreground',
            className,
          )}
        >
          <span className="sr-only">{id}</span>
          <span aria-hidden="true">{id.slice(0, 8)}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="font-mono">{id}</TooltipContent>
    </Tooltip>
  );
}
