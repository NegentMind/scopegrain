import { AlertTriangle } from 'lucide-react';
import { currentLocale, t as translate, useT } from '@/lib/i18n';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';

const MAX_MESSAGE_CHARS = 120;

// One detail formatter for every malformed shape the API emits:
// {file,error:{code,message}} (store dirs), {file,code,line} (worklog
// logs) and {line} (legacy worklog tail). Keeps the raw line / id as a
// suffix so same-file entries stay distinguishable. Never returns '':
// an empty-string code counts as absent (366), and when nothing usable
// remains the localized unknown label stands in.
export function malformedDetail(entry: unknown): string {
  const unknown = translate(currentLocale(), 'common.unknown');
  if (entry === null || typeof entry !== 'object') return unknown;
  const e = entry as {
    file?: unknown; code?: unknown; line?: unknown; id?: unknown;
    error?: { code?: unknown; message?: unknown };
  };
  const file = typeof e.file === 'string' && e.file ? e.file : null;
  const code = typeof e.error?.code === 'string' && e.error.code
    ? e.error.code
    : typeof e.code === 'string' && e.code ? e.code : null;
  const head = file && code ? `${file}: ${code}` : file ?? code;
  // 366: surface error.message (e.g. the verify envelope reason) as a
  // truncated suffix instead of showing the code alone.
  const rawMessage = typeof e.error?.message === 'string'
    && e.error.message.trim() ? e.error.message.trim() : null;
  const message = rawMessage === null ? null
    : rawMessage.length > MAX_MESSAGE_CHARS
      ? `${rawMessage.slice(0, MAX_MESSAGE_CHARS)}…`
      : rawMessage;
  const tail = typeof e.line === 'string' && e.line
    ? e.line.slice(0, 60)
    : typeof e.id === 'string' && e.id ? e.id.slice(0, 8) : null;
  const parts = [head, message, tail].filter(
    (p): p is string => p !== null && p !== '');
  return parts.length > 0 ? parts.join(' ') : unknown;
}

// Compact notice for entries the API surfaced but could not parse. Replaces
// the ad-hoc "N malformed entries" paragraphs copied across views: a single
// destructive-tinted block with the count plus optional per-entry detail
// lines (file: CODE or the raw malformed line).
export function MalformedNote({
  count,
  details,
  className,
}: {
  count: number;
  details?: string[];
  className?: string;
}) {
  const t = useT();
  const tone = toneClasses('err');
  if (count <= 0) return null;
  const shown = details?.slice(0, 10) ?? [];
  const extra = details ? Math.max(0, details.length - shown.length) : 0;
  return (
    <div
      className={cn(
        'mt-4 space-y-1 rounded-md border p-2.5 text-xs',
        tone.border,
        tone.bg,
        className,
      )}
    >
      <p className={cn('flex items-center gap-1.5 font-medium', tone.text)}>
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        {count} {t('common.malformedEntries')}
      </p>
      {shown.map((d, i) => (
        <p key={i} className="break-all font-mono text-muted-foreground">
          {d}
        </p>
      ))}
      {extra > 0 ? (
        <p className="font-mono text-muted-foreground">+{extra}…</p>
      ) : null}
    </div>
  );
}
