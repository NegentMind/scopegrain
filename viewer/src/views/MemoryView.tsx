import { useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import {
  api,
  type MemoryLogName,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { useLocale, useT, type Locale } from '@/lib/i18n';
import {
  CopyValue,
  EmptyBox,
  ErrorBox,
  ListSkeleton,
  TagBadges,
} from '@/components/StatusBits';
import { MalformedNote, malformedDetail } from '@/components/MalformedNote';
import { fmtDateTime } from '@/lib/format';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';

const LOGS: MemoryLogName[] = [
  'lessons', 'outcomes', 'progress', 'activity', 'goals',
];

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

// Render a memory entry as structured columns instead of a JSON blob:
// each log keeps its own shape, so the table headers follow the log.
export function MemoryView() {
  const t = useT();
  const locale = useLocale();
  const [log, setLog] = useState<MemoryLogName>('lessons');
  const [tail, setTail] = useState(200);
  const [archives, setArchives] = useState(false);
  const { data, loading, error, reload } = useApi(
    () => api.memory(log, tail, archives),
    [log, tail, archives],
    `memory:${log}:${tail}:${archives ? 'arch' : 'live'}`,
  );

  const entries = data?.entries ?? [];
  const malformed = data?.malformed ?? [];

  const goalsView = log === 'goals';

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>{t('memory.title')}</CardTitle>
              <CardDescription>
                {entries.length} {t('memory.entries')}
                {' · '}{t('memory.windowLines')} {data?.tail ?? tail}
                {data?.truncated ? t('common.truncatedByApi') : ''}
              </CardDescription>
            </div>
            <div className="flex flex-wrap flex-col items-end gap-1.5 max-w-full min-w-0">
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={0}
              size="sm"
              value={log}
              onValueChange={(v) => v && setLog(v as MemoryLogName)}
              aria-label={t('memory.log')}
              className="flex-wrap justify-start max-w-full min-w-0"
            >
              {LOGS.map((l) => (
                <ToggleGroupItem key={l} value={l}>
                  {t(`memory.log.${l}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={0}
              size="sm"
              value={String(tail)}
              onValueChange={(v) => v && setTail(Number(v))}
              aria-label={t('memory.window')}
              className="flex-wrap justify-start max-w-full min-w-0"
            >
              {[50, 100, 200, 500, 1000].map((n) => (
                <ToggleGroupItem key={n} value={String(n)}>
                  {n}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={archives}
              onClick={() => setArchives((v) => !v)}
            >
              {t('memory.includeArchives')}
            </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <ListSkeleton />
          ) : error ? (
            <ErrorBox error={error} onRetry={reload} />
          ) : entries.length === 0 ? (
            <EmptyBox hint={t('memory.emptyHint')}>{t('memory.empty')}</EmptyBox>
          ) : goalsView ? (
            <GoalsTable entries={entries} locale={locale} />
          ) : (
            <EntriesTable log={log} entries={entries} locale={locale} />
          )}
          <MalformedNote
            count={malformed.length}
            details={malformed
              .map(malformedDetail)
              }
          />
        </CardContent>
      </Card>
      <NotesPanel />
    </div>
  );
}

// Read-only notes panel (f1-inbox-notes): the proven note store's read half
// inside the Memory view, so notes are visible without adding a 19th nav
// entry. Search is debounced; the API does the matching (title/body/tags).
const NOTES_SEARCH_DEBOUNCE_MS = 250;

function NotesPanel() {
  const t = useT();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(
      () => setDebounced(query.trim()), NOTES_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query]);
  const { data, loading, error, reload } = useApi(
    () => api.notes(debounced === '' ? undefined : debounced),
    [debounced],
    `notes:${debounced}`,
  );
  const notes = data?.notes ?? [];
  const malformed = data?.malformed ?? [];
  const filtered = debounced !== '';
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>{t('notes.title')}</CardTitle>
            <CardDescription>
              {notes.length} {t('notes.entries')}
              {data?.truncated ? t('common.truncatedByApi') : ''}
            </CardDescription>
          </div>
          <div className="w-full min-w-0 sm:w-72">
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('notes.searchPlaceholder')}
              aria-label={t('notes.search')}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <ListSkeleton rows={3} />
        ) : error ? (
          <ErrorBox error={error} onRetry={reload} />
        ) : notes.length === 0 ? (
          <EmptyBox
            announce={filtered}
            hint={filtered ? t('notes.noMatchHint') : t('notes.emptyHint')}
          >
            {filtered ? t('notes.noMatch') : t('notes.empty')}
          </EmptyBox>
        ) : (
          <ul className="space-y-2">
            {notes.map((note) => (
              <li key={note.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words">{note.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDateTime(note.createdAt, locale)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className="font-mono text-xs text-muted-foreground"
                      title={note.id}
                    >
                      {note.id.slice(0, 8)}
                    </span>
                    <CopyValue value={note.id} objectLabel={t('notes.id')} />
                  </div>
                </div>
                <p className="mt-2 line-clamp-3 text-sm whitespace-pre-wrap break-words text-muted-foreground">
                  {note.body}
                </p>
                {note.bodyTruncated ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('notes.bodyTruncated')}
                  </p>
                ) : null}
                <TagBadges tags={note.tags} className="mt-2" />
              </li>
            ))}
          </ul>
        )}
        <MalformedNote
          count={malformed.length}
          details={malformed.map(malformedDetail)}
        />
      </CardContent>
    </Card>
  );
}

function At({ value, locale }: { value: unknown; locale: Locale }) {
  const iso = str(value);
  return (
    <TableCell className="whitespace-nowrap font-mono tabular-nums text-xs text-muted-foreground">
      {iso ? fmtDateTime(iso, locale) : ''}
    </TableCell>
  );
}

function EntriesTable({
  log,
  entries,
  locale,
}: {
  log: MemoryLogName;
  entries: Record<string, unknown>[];
  locale: Locale;
}) {
  const t = useT();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-40">{t('memory.at')}</TableHead>
          {log === 'lessons' ? (
            <>
              <TableHead className="w-32">{t('memory.topic')}</TableHead>
              <TableHead>{t('memory.text')}</TableHead>
              <TableHead className="w-48">{t('memory.ref')}</TableHead>
            </>
          ) : log === 'outcomes' ? (
            <>
              <TableHead className="w-28">{t('memory.task')}</TableHead>
              <TableHead className="w-24">{t('memory.outcome')}</TableHead>
              <TableHead>{t('memory.skills')}</TableHead>
            </>
          ) : log === 'progress' ? (
            <>
              <TableHead className="w-28">{t('memory.task')}</TableHead>
              <TableHead className="w-24">{t('memory.outcome')}</TableHead>
              <TableHead>{t('memory.detail')}</TableHead>
            </>
          ) : (
            <>
              <TableHead className="w-32">{t('memory.action')}</TableHead>
              <TableHead>{t('memory.detail')}</TableHead>
            </>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((e, i) => (
          <TableRow key={i}>
            <At value={e.at} locale={locale} />
            {log === 'lessons' ? (
              <>
                <TableCell>
                  {str(e.topic) ? (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {str(e.topic)}
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="text-sm">{str(e.text) ?? ''}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {str(e.ref) ?? ''}
                </TableCell>
              </>
            ) : log === 'outcomes' ? (
              <>
                <TableCell className="font-mono text-xs break-all">
                  {str(e.taskId) ?? ''}
                </TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={cn(
                      str(e.outcome) === 'ok'
                        ? toneClasses('ok').badge
                        : toneClasses('err').badge,
                    )}
                  >
                    {str(e.outcome) ?? ''}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {Array.isArray(e.skills)
                    ? (e.skills as unknown[]).join(', ')
                    : str(e.detail) ?? ''}
                </TableCell>
              </>
            ) : log === 'progress' ? (
              <>
                <TableCell
                  className="font-mono text-xs"
                  title={str(e.taskId) ?? undefined}
                >
                  {(str(e.taskId) ?? '').slice(0, 8)}
                </TableCell>
                <TableCell>
                  {str(e.result) ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        str(e.result) === 'approve'
                          ? toneClasses('ok').badge
                          : toneClasses('neutral').badge,
                      )}
                    >
                      {str(e.result)}
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="text-sm">
                  {str(e.summary) ?? str(e.title) ?? ''}
                </TableCell>
              </>
            ) : (
              <>
                <TableCell>
                  {(str(e.action) ?? str(e.kind)) ? (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {str(e.action) ?? str(e.kind)}
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell className="text-sm">
                  {str(e.text) ?? str(e.detail) ?? str(e.summary)
                    ?? str(e.title) ?? ''}
                </TableCell>
              </>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Goal entries rendered as rows of structured data. The memory endpoint
// returns the raw goals worklog (id/title/description/status/horizon/
// metrics) — the linked-task join only exists on api.goals(), which is
// what GoalsView consumes.
function GoalsTable({
  entries,
  locale,
}: {
  entries: Record<string, unknown>[];
  locale: Locale;
}) {
  const t = useT();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-40">{t('memory.at')}</TableHead>
          <TableHead>{t('common.title')}</TableHead>
          <TableHead className="w-24">{t('goals.status')}</TableHead>
          <TableHead className="w-24">{t('goals.horizon')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((e, i) => (
          <TableRow key={i}>
            <At value={e.at} locale={locale} />
            <TableCell>
              <div className="space-y-1">
                <p className="text-sm font-medium">{str(e.title) ?? ''}</p>
                {str(e.description) ? (
                  <p className="text-xs text-muted-foreground">
                    {str(e.description)}
                  </p>
                ) : null}
              </div>
            </TableCell>
            <TableCell>
              <Badge variant="outline">{str(e.status) ?? ''}</Badge>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {str(e.horizon) ?? ''}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
