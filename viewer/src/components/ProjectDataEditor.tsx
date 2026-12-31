import { useEffect, useMemo, useState } from 'react';
import {
  api,
  type DataEditApplied,
  type DataEditPreview,
  type DataField,
  type DataMetaKey,
  type MalformedEntry,
  type TaskSummary,
} from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { usePagedList } from '@/lib/usePagedList';
import { useWriteToken } from '@/lib/writeToken';
import { normalizeForSearch } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ViewSection } from '@/components/ViewSection';
import { EmptyBox, ErrorBox, ListSkeleton } from '@/components/StatusBits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';

type TokenRunner = <T>(fn: (token: string) => Promise<T>) => Promise<T>;

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

function errorBits(e: Error): { code?: string; message: string; status?: number } {
  const code = (e as { code?: unknown }).code;
  const status = (e as { status?: unknown }).status;
  return {
    ...(typeof code === 'string' ? { code } : {}),
    message: e.message,
    ...(typeof status === 'number' ? { status } : {}),
  };
}

// Shared preview -> confirm -> CAS apply state machine for every governed
// data form. The CAS token is always taken from the preview itself, so an
// apply can only ever carry the exact state the user was shown.
function useCasEdit(runWithToken: TokenRunner) {
  const [preview, setPreview] = useState<DataEditPreview | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const reset = () => {
    setPreview(null);
    setConfirming(false);
  };

  const runPreview = async (
    fn: (token: string) => Promise<DataEditPreview>,
  ) => {
    setBusy(true);
    setError(null);
    reset();
    try {
      setPreview(await runWithToken(fn));
    } catch (e) {
      setError(asError(e));
    } finally {
      setBusy(false);
    }
  };

  const runApply = async (
    fn: (token: string, p: DataEditPreview) => Promise<DataEditApplied>,
    onApplied?: (result: DataEditApplied) => void,
  ) => {
    if (preview === null) return;
    setBusy(true);
    setError(null);
    try {
      const result = await runWithToken((token) => fn(token, preview));
      setPreview(null);
      setConfirming(false);
      onApplied?.(result);
    } catch (e) {
      setError(asError(e));
      setPreview(null);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return {
    preview, error, busy, confirming, setConfirming,
    reset, runPreview, runApply,
  };
}

// Generic controls + preview/apply block shared by the three data domains.
function CasControls({
  writable, busy, preview, confirming, setConfirming, onPreview,
}: {
  writable: boolean;
  busy: boolean;
  preview: DataEditPreview | null;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
  onPreview: () => void;
}) {
  const t = useT();
  if (!writable) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button" size="sm" variant="outline" disabled={busy}
        onClick={onPreview}
      >
        {t('data.preview')}
      </Button>
      <Button
        type="button" size="sm"
        disabled={busy || preview === null || confirming}
        onClick={() => setConfirming(true)}
      >
        {t('data.apply')}
      </Button>
    </div>
  );
}

function PreviewBox({
  preview, confirming, busy, setConfirming, onApply,
}: {
  preview: DataEditPreview | null;
  confirming: boolean;
  busy: boolean;
  setConfirming: (v: boolean) => void;
  onApply: () => void;
}) {
  const t = useT();
  if (preview === null) return null;
  return (
    <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{t('data.previewLabel')}</span>
        {preview.changed ? null : (
          <span className="text-muted-foreground">({t('data.noChange')})</span>
        )}
        {preview.mechanism === 'revision' ? (
          <span className="text-muted-foreground">
            {t('data.revision')}: <code>{preview.revision}</code>
            {' → '}
            <code>{preview.nextRevision}</code>
          </span>
        ) : null}
      </div>
      {preview.diff !== undefined ? (
        <div className="mt-1 max-h-64 overflow-auto font-mono">
          {preview.diff.map((line, i) => (
            <div
              key={i}
              className={cn(
                line.op === 'add' ? toneClasses('ok').text
                  : line.op === 'del' ? toneClasses('err').text
                    : 'text-muted-foreground',
              )}
            >
              <span aria-hidden>
                {line.op === 'add' ? '+' : line.op === 'del' ? '-' : ' '}
              </span>
              <span className="sr-only">
                {line.op === 'add'
                  ? `${t('data.diffAdded')} `
                  : line.op === 'del' ? `${t('data.diffRemoved')} ` : ''}
              </span>
              {line.text === '' ? '\u00a0' : line.text}
            </div>
          ))}
          {preview.diffTruncated ? (
            <div className="text-muted-foreground">…</div>
          ) : null}
        </div>
      ) : (
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          <div>
            <div className="text-muted-foreground">{t('data.current')}</div>
            <ValueLines value={preview.current} />
          </div>
          <div>
            <div className="text-muted-foreground">{t('data.proposed')}</div>
            <ValueLines value={preview.proposed} />
          </div>
        </div>
      )}
      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="font-medium">{t('data.confirm')}</span>
          <Button type="button" size="sm" disabled={busy} onClick={onApply}>
            {t('data.confirmYes')}
          </Button>
          <Button
            type="button" size="sm" variant="ghost" disabled={busy}
            onClick={() => setConfirming(false)}
          >
            {t('common.cancel')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AppliedBox({ applied }: { applied: DataEditApplied | null }) {
  const t = useT();
  if (applied === null) return null;
  const detail = applied.note !== undefined
    ? `${applied.note.title} (${applied.note.id})`
    : applied.revision !== undefined
      ? `${t('data.revision')} ${applied.revision}`
      : `${applied.digest ?? ''}`;
  return (
    <div
      role="status"
      className={cn('rounded-md border px-3 py-2 text-xs',
        toneClasses('ok').badge)}
    >
      {t('data.applied')}: <code>{detail}</code>
      {applied.backup ? (
        <span className="ml-2 text-muted-foreground">
          {t('data.backup')}: <code>{applied.backup}</code>
        </span>
      ) : null}
    </div>
  );
}

function ValueLines({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <code className="text-xs">null</code>;
  }
  if (typeof value !== 'object') {
    return <code className="text-xs">{String(value)}</code>;
  }
  if (Array.isArray(value)) {
    return <code className="text-xs">[{value.map(String).join(', ')}]</code>;
  }
  return (
    <div className="text-xs">
      {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
        <div key={k}>
          <span className="text-muted-foreground">{k}: </span>
          <code>{v === null || v === undefined ? 'null'
            : typeof v === 'object' ? JSON.stringify(v) : String(v)}</code>
        </div>
      ))}
    </div>
  );
}

// Owner's context.md: the file is never edited automatically, so this form
// starts from the live content, previews a bounded line diff and only then
// applies the exact digest that was previewed.
function ContextDataForm({
  field, writable, runWithToken, applied, onApplied, onAppliedResult,
}: {
  field: DataField;
  writable: boolean;
  runWithToken: TokenRunner;
  applied: DataEditApplied | null;
  onApplied: () => void;
  onAppliedResult: (result: DataEditApplied) => void;
}) {
  const t = useT();
  const contextError = field.current?.error;
  const editable = writable && contextError === undefined;
  const initial = field.current?.content ?? '';
  const [draft, setDraft] = useState(initial);
  const cas = useCasEdit(runWithToken);
  const change = (value: string) => {
    setDraft(value);
    cas.reset();
  };
  return (
    <div role="group" aria-label={t('data.context')} className="space-y-2">
      <h3 className="text-sm font-medium">{t('data.context')}</h3>
      <p className="text-xs text-muted-foreground">{t('data.contextDesc')}</p>
      <code className="block font-mono text-xs text-muted-foreground">
        {field.path}
      </code>
      {contextError !== undefined ? (
        <div className="space-y-1">
          <ErrorBox error={contextError} />
          <p role="status" className="text-xs text-muted-foreground">
            {t('data.contextUnavailable')}
          </p>
        </div>
      ) : null}
      <textarea
        aria-label={t('data.context')}
        value={contextError !== undefined ? '' : draft}
        disabled={!editable || cas.busy}
        onChange={(e) => change(e.target.value)}
        rows={8}
        className="w-full rounded-md border bg-background px-2 py-1 font-mono text-xs"
      />
      <CasControls
        writable={editable}
        busy={cas.busy}
        preview={cas.preview}
        confirming={cas.confirming}
        setConfirming={cas.setConfirming}
        onPreview={() => cas.runPreview(
          (token) => api.dataPreview('context-md', draft, token))}
      />
      <PreviewBox
        preview={cas.preview}
        confirming={cas.confirming}
        busy={cas.busy}
        setConfirming={cas.setConfirming}
        onApply={() => cas.runApply(
          (token, p) => api.dataApply(
            'context-md', draft, { expectedDigest: p.digest ?? null }, token),
          (result) => {
            onAppliedResult(result);
            onApplied();
          })}
      />
      <AppliedBox applied={applied} />
      {cas.error !== null ? <ErrorBox error={errorBits(cas.error)} /> : null}
    </div>
  );
}

// Notes are append-only: the form creates a superseding note (same tags,
// a supersedes link) and never mutates the selected one.
function NoteDataForm({
  writable, runWithToken, applied, onApplied, onAppliedResult,
}: {
  writable: boolean;
  runWithToken: TokenRunner;
  applied: DataEditApplied | null;
  onApplied: () => void;
  onAppliedResult: (result: DataEditApplied) => void;
}) {
  const t = useT();
  // 878 (W-03): notes are searchable server-side (?q=) and the truncated
  // cut is declared instead of silently hiding notes beyond the page.
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAppliedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const notes = useApi(
    () => api.notes(appliedQuery === '' ? undefined : appliedQuery, 200),
    [appliedQuery],
    `data-notes:${appliedQuery}`,
  );
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState('');
  const cas = useCasEdit(runWithToken);
  const list = notes.data?.notes ?? [];
  const notesTruncated = notes.data?.truncated === true;
  const selected = list.find((n) => n.id === target);
  const refresh = () => {
    notes.reload();
    onApplied();
  };

  const change = (fn: () => void) => {
    fn();
    cas.reset();
  };

  const value = () => ({
    title,
    body,
    ...(tags.trim() === '' ? {} : {
      tags: tags.split(',').map((x) => x.trim()).filter(Boolean),
    }),
  });

  const pickTarget = (id: string) => {
    change(() => {
      setTarget(id);
      const note = list.find((n) => n.id === id);
      setTags(note === undefined ? '' : note.tags.join(', '));
    });
  };

  return (
    <div role="group" aria-label={t('data.note')} className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-medium">{t('data.note')}</h3>
      <p className="text-xs text-muted-foreground">{t('data.noteDesc')}</p>
      <label className="block text-xs">
        {t('data.searchNotes')}
        <Input
          aria-label={t('data.searchNotes')}
          placeholder={t('data.searchNotes')}
          value={query}
          disabled={cas.busy}
          onChange={(e) => change(() => setQuery(e.target.value))}
          className="mt-1 h-8 max-w-sm text-xs"
        />
      </label>
      {notesTruncated ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('data.notesTruncated')}
        </p>
      ) : null}
      {notes.loading ? (
        <ListSkeleton rows={1} label={t('common.loading')} />
      ) : notes.error ? (
        <ErrorBox error={notes.error} onRetry={notes.reload} />
      ) : list.length === 0 ? (
        <EmptyBox>{t('data.noTarget')}</EmptyBox>
      ) : (
        <>
          <label className="block text-xs">
            {t('data.noteSupersedes')}
            <select
              aria-label={t('data.noteSupersedes')}
              value={target}
              disabled={!writable || cas.busy}
              onChange={(e) => pickTarget(e.target.value)}
              className="mt-1 h-8 w-full rounded-md border bg-background px-2 text-xs"
            >
              <option value="">{t('data.noteNone')}</option>
              {list.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title} ({n.id})
                </option>
              ))}
            </select>
          </label>
          {selected !== undefined ? (
            <p className="text-xs text-muted-foreground">
              {t('data.current')}: <code>{selected.title}</code>
              {' · '}[{selected.tags.join(', ')}]
            </p>
          ) : null}
          <label className="block text-xs">
            {t('data.noteTitle')}
            <Input
              aria-label={t('data.noteTitle')}
              value={title}
              disabled={!writable || cas.busy}
              onChange={(e) => change(() => setTitle(e.target.value))}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <label className="block text-xs">
            {t('data.noteBody')}
            <textarea
              aria-label={t('data.noteBody')}
              value={body}
              disabled={!writable || cas.busy}
              onChange={(e) => change(() => setBody(e.target.value))}
              rows={3}
              className="mt-1 w-full rounded-md border bg-background px-2 py-1 text-xs"
            />
          </label>
          <label className="block text-xs">
            {t('data.noteTags')}
            <Input
              aria-label={t('data.noteTags')}
              value={tags}
              disabled={!writable || cas.busy}
              onChange={(e) => change(() => setTags(e.target.value))}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <CasControls
            writable={writable && target !== ''}
            busy={cas.busy}
            preview={cas.preview}
            confirming={cas.confirming}
            setConfirming={cas.setConfirming}
            onPreview={() => cas.runPreview(
              (token) => api.dataPreview('note', value(), token, target))}
          />
          <PreviewBox
            preview={cas.preview}
            confirming={cas.confirming}
            busy={cas.busy}
            setConfirming={cas.setConfirming}
            onApply={() => cas.runApply(
              (token, p) => api.dataApply(
                'note', value(), { expectedDigest: p.digest ?? null },
                token, target),
              (result) => {
                onAppliedResult(result);
                refresh();
              })}
          />
          <AppliedBox applied={applied} />
          {cas.error !== null ? <ErrorBox error={errorBits(cas.error)} /> : null}
        </>
      )}
    </div>
  );
}

const selectClass = 'h-8 rounded-md border bg-background px-2 text-xs';

function metaInputSpec(field: DataField, key: string): DataMetaKey | undefined {
  return field.keys?.find((k) => k.id === key);
}

// One task semantic field: the value is a closed shape (never raw JSON),
// previewed through the same updateTaskMeta validator the apply uses, then
// applied with the previewed task revision.
function TaskRow({
  field, task, writable, runWithToken, applied, onApplied, onAppliedResult,
}: {
  field: DataField;
  task: TaskSummary;
  writable: boolean;
  runWithToken: TokenRunner;
  applied: DataEditApplied | null;
  onApplied: () => void;
  onAppliedResult: (result: DataEditApplied) => void;
}) {
  const t = useT();
  const [kind, setKind] = useState('');
  const [reason, setReason] = useState('');
  const [by, setBy] = useState('');
  const [text, setText] = useState('');
  const [metaKey, setMetaKey] = useState(field.keys?.[0]?.id ?? '');
  const cas = useCasEdit(runWithToken);
  const change = (fn: () => void) => {
    fn();
    cas.reset();
  };
  const metaSpec = metaInputSpec(field, metaKey);

  const build = (): { ok: true; value: unknown } | { ok: false } => {
    if (field.id === 'task-disposition') {
      return {
        ok: true,
        value: kind === '' ? null : {
          kind,
          ...(reason.trim() === '' ? {} : { reason }),
          ...(by.trim() === '' ? {} : { by }),
        },
      };
    }
    if (field.id === 'task-meta') {
      if (metaSpec === undefined) return { ok: false };
      if (metaSpec.kind === 'list') {
        return {
          ok: true,
          value: {
            [metaKey]: text.split(',')
              .map((x) => x.trim()).filter(Boolean),
          },
        };
      }
      return {
        ok: true,
        value: { [metaKey]: text.trim() === '' ? null : text.trim() },
      };
    }
    return { ok: true, value: text.trim() === '' ? null : text.trim() };
  };
  const built = build();

  const inputs = field.id === 'task-disposition' ? (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={t('data.field.task-disposition')}
        value={kind}
        disabled={!writable || cas.busy}
        onChange={(e) => change(() => setKind(e.target.value))}
        className={selectClass}
      >
        <option value="">{t('data.active')}</option>
        {(field.options ?? []).map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
      <Input
        aria-label={t('data.reason')}
        placeholder={t('data.reason')}
        value={reason}
        disabled={!writable || cas.busy || kind === ''}
        onChange={(e) => change(() => setReason(e.target.value))}
        className="h-8 max-w-52 text-xs"
      />
      <Input
        aria-label={t('data.by')}
        placeholder={t('data.by')}
        value={by}
        disabled={!writable || cas.busy || kind === ''}
        onChange={(e) => change(() => setBy(e.target.value))}
        className="h-8 max-w-40 text-xs"
      />
      <span className="text-xs text-muted-foreground">
        {t('data.current')}: <code>{task.disposition?.kind ?? 'active'}</code>
      </span>
    </div>
  ) : field.id === 'task-meta' ? (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={t('data.metaKey')}
        value={metaKey}
        disabled={!writable || cas.busy}
        onChange={(e) => change(() => { setMetaKey(e.target.value); setText(''); })}
        className={selectClass}
      >
        {(field.keys ?? []).map((k) => (
          <option key={k.id} value={k.id}>{k.id}</option>
        ))}
      </select>
      {metaSpec?.kind === 'enum' ? (
        <select
          aria-label={t('data.metaValue')}
          value={text}
          disabled={!writable || cas.busy}
          onChange={(e) => change(() => setText(e.target.value))}
          className={selectClass}
        >
          <option value="">null</option>
          {(metaSpec.options ?? []).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      ) : (
        <Input
          aria-label={t('data.metaValue')}
          placeholder={metaSpec?.kind === 'list' ? 'a, b, c' : t('data.metaValue')}
          value={text}
          disabled={!writable || cas.busy}
          onChange={(e) => change(() => setText(e.target.value))}
          className="h-8 max-w-md text-xs"
        />
      )}
    </div>
  ) : (
    <div className="flex flex-wrap items-center gap-2">
      {field.id === 'task-priority' ? (
        <select
          aria-label={t('data.field.task-priority')}
          value={text}
          disabled={!writable || cas.busy}
          onChange={(e) => change(() => setText(e.target.value))}
          className={selectClass}
        >
          <option value="">null</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      ) : (
        <Input
          aria-label={t(`data.field.${field.id}`)}
          value={text}
          disabled={!writable || cas.busy}
          onChange={(e) => change(() => setText(e.target.value))}
          className="h-8 max-w-md font-mono text-xs"
        />
      )}
    </div>
  );

  const runPreview = () => {
    if (!built.ok) return;
    cas.runPreview((token) => api.dataPreview(
      field.id, built.value, token, task.id));
  };
  const runApply = () => {
    if (!built.ok) return;
    cas.runApply(
      (token, p) => api.dataApply(
        field.id, built.value,
        { expectedRevision: p.revision ?? -1 }, token, task.id),
      (result) => {
        onAppliedResult(result);
        onApplied();
      },
    );
  };

  return (
    <div role="group" aria-label={field.id} className="space-y-1.5 border-b pb-3 last:border-b-0">
      <div className="text-xs font-medium">
        {t(`data.field.${field.id}`)}
        <span className="ml-2 font-normal text-muted-foreground">
          {t('data.revision')} <code>{task.revision}</code>
        </span>
      </div>
      {inputs}
      <CasControls
        writable={writable && built.ok}
        busy={cas.busy}
        preview={cas.preview}
        confirming={cas.confirming}
        setConfirming={cas.setConfirming}
        onPreview={runPreview}
      />
      <PreviewBox
        preview={cas.preview}
        confirming={cas.confirming}
        busy={cas.busy}
        setConfirming={cas.setConfirming}
        onApply={runApply}
      />
      <AppliedBox applied={applied} />
      {cas.error !== null ? <ErrorBox error={errorBits(cas.error)} /> : null}
    </div>
  );
}

function TaskDataEditor({
  fields, writable, runWithToken, applied, onAppliedResult,
}: {
  fields: DataField[];
  writable: boolean;
  runWithToken: TokenRunner;
  applied: { scope: string; result: DataEditApplied } | null;
  onAppliedResult: (scope: string, result: DataEditApplied) => void;
}) {
  const t = useT();
  // 878 (W-03): reuse the accumulated offset pagination the Tasks view
  // uses, so a task beyond the first 200 records is reachable via Load
  // more, and declare the truncation cut next to the selector. A text
  // filter narrows the loaded tasks by title or id.
  const list = usePagedList<TaskSummary, MalformedEntry>({
    pageSize: 200,
    getKey: (task) => task.id,
    cacheKey: 'paged:data-tasks',
    fetchPage: async (limit, offset) => {
      const r = await api.tasks(limit, offset);
      return {
        items: r.tasks,
        malformed: r.malformed,
        truncated: r.truncated,
        scanTruncated: r.scanTruncated === true,
      };
    },
  });
  const [taskId, setTaskId] = useState('');
  const [q, setQ] = useState('');
  const loaded = list.items;
  const selected = loaded.find((task) => task.id === taskId);
  const filtered = useMemo(() => {
    const needle = normalizeForSearch(q.trim());
    if (needle === '') return loaded;
    return loaded.filter((task) =>
      normalizeForSearch(task.title).includes(needle)
      || normalizeForSearch(task.id).includes(needle));
  }, [loaded, q]);
  // Keep the selected task visible in the option list while a filter is
  // active, so the current selection never renders as a blank select.
  const options = selected !== undefined && !filtered.includes(selected)
    ? [selected, ...filtered]
    : filtered;
  const truncated = list.truncated || list.scanTruncated;
  const fieldRows = fields.filter((f) => f.target === 'task-id');

  return (
    <div role="group" aria-label={t('data.task')} className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-medium">{t('data.task')}</h3>
      <p className="text-xs text-muted-foreground">{t('data.taskDesc')}</p>
      {list.loading && loaded.length === 0 ? (
        <ListSkeleton rows={1} label={t('common.loading')} />
      ) : list.error && loaded.length === 0 ? (
        <ErrorBox error={list.error} onRetry={list.reload} />
      ) : (
        <>
          <Input
            aria-label={t('data.searchTasks')}
            placeholder={t('data.searchTasks')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-8 max-w-sm text-xs"
          />
          {truncated ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t('data.tasksTruncated')}
            </p>
          ) : null}
          <select
            aria-label={t('data.taskSelect')}
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            className={selectClass}
          >
            <option value="">{t('data.taskNone')}</option>
            {options.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title} ({task.id.slice(0, 8)})
              </option>
            ))}
          </select>
          {list.truncated ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={list.loadMore}
                disabled={list.loadingMore}
              >
                {list.loadingMore
                  ? t('common.loading')
                  : `${t('common.loadMore')} (${loaded.length})`}
              </Button>
            </div>
          ) : null}
          {list.error && loaded.length > 0 ? (
            <ErrorBox error={list.error} onRetry={list.reload} />
          ) : null}
        </>
      )}
      {selected !== undefined ? (
        <div className="space-y-3">
          {fieldRows.map((field) => {
            const scope = `task:${selected.id}:${field.id}`;
            return (
              <TaskRow
                key={`${field.id}:${selected.id}:${selected.revision}`}
                field={field}
                task={selected}
                writable={writable}
                runWithToken={runWithToken}
                applied={applied?.scope === scope ? applied.result : null}
                onApplied={list.reload}
                onAppliedResult={(result) => onAppliedResult(scope, result)}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// System-view section (f3-project-data-edit): governed manual edits of the
// project data through the opt-in local API. With the server started
// without --allow-data-write every control is disabled and the section says
// how to enable it - it never falls back to a JSON editor.
export function ProjectDataEditor() {
  const t = useT();
  const cat = useApi(() => api.data(), [], 'data');
  const { runWithToken } = useWriteToken();
  // Persistent confirmation (W-06): kept here so a form/row remount after
  // the post-apply reload (digest/revision key change) keeps it visible.
  const [persistedApplied, setPersistedApplied] = useState<{
    scope: string;
    result: DataEditApplied;
  } | null>(null);

  const data = cat.data?.data;
  const contextField = data?.fields.find((f) => f.id === 'context-md');
  return (
    <ViewSection
      title={t('data.title')}
      description={t('data.desc')}
      refreshing={cat.refreshing}
    >
      {cat.loading ? (
        <ListSkeleton rows={3} label={t('common.loading')} />
      ) : cat.error ? (
        <ErrorBox error={cat.error} onRetry={cat.reload} />
      ) : data === undefined ? (
        <EmptyBox>{t('data.unavailable')}</EmptyBox>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={toneClasses(data.writable ? 'ok' : 'warn').badge}
            >
              {data.writable ? t('data.enabled') : t('data.disabled')}
            </Badge>
          </div>
          {data.writable ? null : (
            <p className="text-xs text-muted-foreground">
              {t('data.disabledHint')}
              {' '}
              <code>scopegrain view --allow-data-write</code>
            </p>
          )}
          {contextField !== undefined ? (
            <ContextDataForm
              key={`${contextField.current?.digest ?? 'absent'}:${contextField.current?.bytes ?? 0}`}
              field={contextField}
              writable={data.writable}
              runWithToken={runWithToken}
              applied={persistedApplied?.scope === 'context-md'
                ? persistedApplied.result : null}
              onAppliedResult={(result) => setPersistedApplied({
                scope: 'context-md', result,
              })}
              onApplied={cat.reload}
            />
          ) : null}
          {data.writable ? (
            <>
              <NoteDataForm
                writable={data.writable}
                runWithToken={runWithToken}
                applied={persistedApplied?.scope === 'note'
                  ? persistedApplied.result : null}
                onAppliedResult={(result) => setPersistedApplied({
                  scope: 'note', result,
                })}
                onApplied={() => cat.reload()}
              />
              <TaskDataEditor
                fields={data.fields}
                writable={data.writable}
                runWithToken={runWithToken}
                applied={persistedApplied}
                onAppliedResult={(scope, result) => setPersistedApplied({
                  scope, result,
                })}
              />
            </>
          ) : null}
          <div className="space-y-1 border-t pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('data.excluded')}
            </h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {data.excluded.map((entry) => (
                <li key={entry.id}>
                  <code className="font-mono">{entry.id}</code>
                  {' — '}
                  {entry.reason}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </ViewSection>
  );
}

// Exported for the component tests: the individual governed forms.
export { ContextDataForm, NoteDataForm, TaskRow, TaskDataEditor };
