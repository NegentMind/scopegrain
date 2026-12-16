import {
  Fragment, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { AlertTriangle, Copy, Pencil, RefreshCw, Save, Trash2, X } from 'lucide-react';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import {
  Card, CardContent,
} from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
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
  ApiError,
  type CatalogDepKey,
  type CatalogEntry,
  type RuleIndexItem,
} from '@/lib/api';
import { navigate } from '@/lib/hashRoute';
import { focusRowById } from '@/lib/focusDetail';
import { handleRovingKeys, useRovingTabindex } from '@/components/SelectableRow';
import { normalizeForSearch } from '@/lib/format';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { buildDocIndex, resolveDocRef } from '@/lib/docIndex';
import { Markdown } from '@/components/Markdown';
import { useApi } from '@/lib/useApi';
import { useT, useLocale } from '@/lib/i18n';
import { CATALOG_DESC_ES } from '@/lib/catalogEs';
import {
  DebouncedLiveRegion,
  EmptyBox,
  ErrorBox,
  ListSkeleton,
} from '@/components/StatusBits';
import { setUnpersistedDraftRisky } from '@/components/DocPanel';

const KIND_ORDER = [
  'command', 'agent', 'skill', 'prompt', 'rule', 'reference', 'profile', 'mcp',
];

const DEP_KEYS: CatalogDepKey[] = [
  'agents', 'skills', 'rules', 'references', 'prompts', 'mcps',
];

// Catalog tab-stop model (506 P2-2): the per-row toggle buttons (entry
// rows here, rule-id buttons in RulesPanel) form ONE roving stop per
// table — ArrowDown/ArrowUp/Home/End move focus between toggles only
// (focusOnly: expanding/navigating stays deliberate Enter/click, never
// an arrow side effect). Documented per-row exception: the binding
// chips in Bindings (and the `+n` overflow buttons) keep their own tab
// stops — each chip is a distinct navigate-to-bound-doc action, not
// row activation, so collapsing them into the toggle stop would hide
// reachable actions. Actions inside an expanded doc panel likewise
// keep their own stops.
const CATALOG_TOGGLE_SELECTOR = '[data-slot="catalog-row-toggle"]';

function BindingsGroup({
  dk,
  ids,
  onNavigate,
}: {
  dk: CatalogDepKey;
  ids: string[];
  onNavigate?: (kind: string, id: string) => void;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const CHIP_CAP = 3;
  const rest = ids.slice(CHIP_CAP);
  const chip = (id: string) => (
    <button
      key={id}
      type="button"
      title={t('catalog.viewDoc')}
      className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => onNavigate?.(dk.slice(0, -1), id)}
    >
      {/* 509 (3)+(6): the binding id is visible text (expanded from the
          +n overflow by keyboard); long ids reflow under the badge base
          h-5/overflow-hidden/whitespace-nowrap instead of clipping. */}
      <Badge
        variant="secondary"
        className="h-auto max-w-full whitespace-normal break-all font-mono text-xs hover:bg-accent"
      >
        {id}
      </Badge>
    </button>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="text-xs text-muted-foreground">
        {t(`catalog.dep.${dk}`)}:
      </span>
      {ids.slice(0, CHIP_CAP).map(chip)}
      {rest.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`+${rest.length} ${t(`catalog.dep.${dk}`)}`}
            className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setExpanded((e) => !e)}
          >
            <Badge
              variant="outline"
              className="font-mono text-xs hover:bg-accent"
            >
              +{rest.length}
            </Badge>
          </button>
          {expanded ? rest.map(chip) : null}
        </>
      ) : null}
    </span>
  );
}

function Bindings({
  entry,
  onNavigate,
}: {
  entry: CatalogEntry;
  onNavigate?: (kind: string, id: string) => void;
}) {
  const t = useT();
  const groups = DEP_KEYS.filter(
    (dk) => Array.isArray(entry[dk]) && entry[dk]!.length > 0,
  );
  if (groups.length === 0) {
    return <span className="text-muted-foreground">{t('common.none')}</span>;
  }
  // Cap visible chips per dep group (audit P2-09): the full binding list
  // was a wall of badges; the overflow collapses into a `+n` button that
  // expands the remaining ids in place (BC-VI-025).
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      {groups.map((dk) => (
        <BindingsGroup
          key={dk}
          dk={dk}
          ids={entry[dk]!}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  );
}

// Draft persistence (BC-VI-005): the in-progress text survives panel
// switches, view changes and reloads in localStorage, keyed by kind:id and
// stamped with the sha256 it was derived from. It is restored only when
// that sha still matches the loaded document; a stale draft is offered
// explicitly (re-base onto the current version or discard), never dropped
// or silently re-based.
function draftStorageKey(kind: string, id: string): string {
  return `sg-catalog-draft:${kind}:${id}`;
}

function readStoredDraft(kind: string, id: string):
  { draft: string; sha256: string } | null {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(kind, id));
    if (raw === null) return null;
    const value = JSON.parse(raw) as { draft?: unknown; sha256?: unknown };
    if (typeof value?.draft !== 'string' || typeof value?.sha256 !== 'string') {
      return null;
    }
    return { draft: value.draft, sha256: value.sha256 };
  } catch { return null; }
}

// Returns true when the draft was persisted. False means storage is
// unavailable (quota/permissions/private mode): the draft survives only
// in memory, and the caller must arm/warn before any action that would
// unmount the panel (496, BC-VD-016 P3 follow-up) — beforeunload alone
// covered only page unload.
function storeDraft(kind: string, id: string, draft: string, sha256: string): boolean {
  try {
    window.localStorage.setItem(draftStorageKey(kind, id),
      JSON.stringify({ draft, sha256 }));
    return true;
  } catch { return false; }
}

function clearStoredDraft(kind: string, id: string) {
  try {
    window.localStorage.removeItem(draftStorageKey(kind, id));
  } catch { /* best effort */ }
}

function DocPanel({
  kind,
  id,
  onInternalLink,
  onUnpersistedDirtyChange,
  onClose,
}: {
  kind: string;
  id: string;
  onInternalLink?: (href: string) => boolean;
  // 499 point (3), decided: Escape in read mode folds the row via
  // this callback (parent owns `open` and its dirty-leave barrier)
  // and this panel returns focus to the row toggle — mirroring
  // edit-mode Escape (cancel + focus toggle, BC-VI-009) instead of
  // leaving read-mode Escape a silent no-op.
  onClose?: () => void;
  // 496: reported true only while editing a dirty draft that storage
  // refused to persist, so the parent can arm a discard confirmation
  // before folding the row, switching kind or navigating away.
  onUnpersistedDirtyChange?: (risky: boolean) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(
    () => api.catalogDoc(kind, id, locale),
    [kind, id, locale],
    `catalog-doc:${kind}:${id}:${locale}`,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<
    { code?: string; message: string } | null
  >(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  // Anchored base of the active edit: the sha256 of the payload the draft
  // was derived from. The PUT challenges this sha, not the one of the
  // latest render.
  const [editBase, setEditBase] = useState<
    { sha256: string; body: string } | null
  >(null);
  const [restored, setRestored] = useState(false);
  const [rebased, setRebased] = useState(false);
  const [rebaseRequested, setRebaseRequested] = useState(false);
  const [staleDraft, setStaleDraft] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmStaleDiscard, setConfirmStaleDiscard] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [copied, setCopied] = useState(false);
  // 496: last persist attempt failed — the dirty draft is memory-only.
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const draftRef = useRef('');
  // 711: Cancel keeps an in-memory snapshot so reopening Edit can
  // restore a draft storage refused (startEdit only reads storage).
  // Cleared on discard/save/reload and on kind/id/locale reset.
  const memoryDraftRef = useRef<{
    sha256: string; body: string; draft: string;
  } | null>(null);
  // Stable ref callback: focuses the textarea exactly once when the
  // editor mounts (editing started), never on re-renders.
  const focusTextareaOnMount = useCallback((el: HTMLTextAreaElement | null) => {
    if (el) el.focus({ preventScroll: true });
  }, []);
  // Generation token: a save that resolves after the panel moved to another
  // document must not close or clear the newer edit.
  const saveRun = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  // 499: read-mode Escape folds the row (parent owns `open`) and
  // returns focus to its toggle. Same containment pattern as the
  // shared DocPanel: only Escape originating inside this panel, and
  // never over an event a descendant already consumed. While editing
  // this is inert — the textarea's own Escape cancels the edit and
  // focuses the toggle (BC-VI-009).
  useEffect(() => {
    if (!onClose || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as Node | null;
      if (!target || !panelRef.current?.contains(target)) return;
      e.preventDefault();
      onClose();
      focusRowById(`catalog-toggle-${id}`);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, editing, id]);

  // A different doc drops all local edit state — a draft belongs to the
  // specific kind/id/locale payload it was started from. Locale is part of
  // the identity: switching EN<->ES swaps the rendered document under an
  // open draft, so a save could carry text written against another payload.
  useEffect(() => {
    saveRun.current += 1;
    setEditing(false);
    setDraft('');
    setSaving(false);
    setSaveError(null);
    setConflict(false);
    setSaved(false);
    setEditBase(null);
    setRestored(false);
    setRebased(false);
    setRebaseRequested(false);
    setStaleDraft(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    setStorageUnavailable(false);
    memoryDraftRef.current = null;
  }, [kind, id, locale]);

  // Persist every keystroke of an active edit so switching documents,
  // kinds or views (and a full reload) can restore it. Cancel keeps the
  // stored draft; only Discard or a successful save clears it.
  useEffect(() => {
    if (editing && editBase !== null) {
      // A clean draft (== base body) needs no storage: clear any previous
      // entry so discards/restores never resurrect superseded text.
      if (draft === editBase.body) {
        clearStoredDraft(kind, id);
        setStorageUnavailable(false);
      } else {
        // 496: a refused persist marks the draft memory-only so the
        // warning and the parent's leave-arming can engage.
        setStorageUnavailable(!storeDraft(kind, id, draft, editBase.sha256));
      }
    }
    draftRef.current = draft;
  }, [kind, id, draft, editing, editBase]);

  // Dirty guard: leaving the page with unsaved changes asks first.
  const dirty = editing && editBase !== null && draft !== editBase.body;
  // 496: the risky state is exactly editing && dirty && !storageAvailable
  // (inverted storage flag). Report it so panel-unmounting actions in
  // the parent (fold, kind switch, navigate) arm instead of losing text.
  const unpersistedDirty = editing && dirty && storageUnavailable;
  useEffect(() => {
    onUnpersistedDirtyChange?.(unpersistedDirty);
    // 711: mirror to the app-scope store so App can arm view/locale
    // leaves that are outside this view's own pendingLeave barrier.
    setUnpersistedDraftRisky(unpersistedDirty);
  }, [unpersistedDirty, onUnpersistedDirtyChange]);
  useEffect(
    () => () => {
      onUnpersistedDirtyChange?.(false);
      setUnpersistedDraftRisky(false);
    },
    [onUnpersistedDirtyChange],
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // 409 rebase: once the reload lands with a newer sha, re-anchor the
  // preserved draft on it (the text itself is untouched).
  useEffect(() => {
    if (!rebaseRequested) return;
    const freshSha = data?.doc?.sha256;
    const freshBody = data?.doc?.body;
    if (freshSha && editBase && freshSha !== editBase.sha256
        && typeof freshBody === 'string') {
      setEditBase({ sha256: freshSha, body: freshBody });
      setConflict(false);
      setRebased(true);
      setRebaseRequested(false);
      setConfirmDiscard(false);
      setConfirmStaleDiscard(false);
      setConfirmReload(false);
      setCopied(false);
    }
    // Otherwise keep waiting: reload() is still in flight with old data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, rebaseRequested]);

  // The save confirmation is a transient status, not a persistent
  // banner: auto-dismiss after ~3 s (audit H9).
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);

  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.doc) {
    return <EmptyBox>{t('catalog.docMissing')}</EmptyBox>;
  }
  const d = data.doc;
  // Edit requires: write-enabled API (writable) + a pinned sha256 to CAS
  // on + the full body — a truncated render must never round-trip back
  // to disk.
  const canEdit = d.writable === true && d.sha256 !== null && !d.truncated;
  // While editing, the header must show the sha the PUT will challenge,
  // not the latest render: a revalidation mid-edit would otherwise show a
  // version the save is not anchored to.
  const shownSha = editing && editBase ? editBase.sha256 : d.sha256;

  const startEdit = () => {
    if (d.sha256 === null) return;
    setRebaseRequested(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    const stored = readStoredDraft(kind, id);
    if (stored !== null && stored.sha256 === d.sha256) {
      setDraft(stored.draft);
      setRestored(stored.draft !== d.body);
      setStaleDraft(false);
      setEditBase({ sha256: d.sha256, body: d.body });
    } else if (stored !== null) {
      // Stale draft (the file changed since): never discard silently and
      // never save it against the old anchor. Show the text with an
      // explicit rebase-or-discard choice; Save stays disabled meanwhile.
      setDraft(stored.draft);
      setRestored(false);
      setStaleDraft(true);
      setEditBase({ sha256: stored.sha256, body: d.body });
    } else if (memoryDraftRef.current !== null
      && memoryDraftRef.current.sha256 === d.sha256) {
      // 711: no stored draft (storage refused it) but Cancel kept one
      // in memory against this same payload — restore it openly.
      const mem = memoryDraftRef.current;
      setDraft(mem.draft);
      setRestored(mem.draft !== d.body);
      setStaleDraft(false);
      setEditBase({ sha256: d.sha256, body: mem.body });
    } else if (memoryDraftRef.current !== null) {
      // 711: the file changed since Cancel: same explicit stale choice
      // as a stored draft, never a silent re-base.
      const mem = memoryDraftRef.current;
      setDraft(mem.draft);
      setRestored(false);
      setStaleDraft(true);
      setEditBase({ sha256: mem.sha256, body: d.body });
    } else {
      setDraft(d.body);
      setRestored(false);
      setStaleDraft(false);
      setEditBase({ sha256: d.sha256, body: d.body });
    }
    setEditing(true);
    setSaveError(null);
    setConflict(false);
    setSaved(false);
    setRebased(false);
  };
  const useStaleDraft = () => {
    if (d.sha256 === null) return;
    setEditBase({ sha256: d.sha256, body: d.body });
    setStaleDraft(false);
    setRestored(false);
    setRebased(true);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
  };
  const discardStaleDraft = () => {
    if (d.sha256 === null) return;
    memoryDraftRef.current = null;
    clearStoredDraft(kind, id);
    setDraft(d.body);
    setEditBase({ sha256: d.sha256, body: d.body });
    setStaleDraft(false);
    setRestored(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
  };
  const cancelEdit = () => {
    // Cancel closes the editor but KEEPS the stored draft for restore.
    // 711: when storage refused the draft, snapshot it in memory so
    // reopening Edit restores it instead of silently restarting from
    // the document body (a later Discard/save clears the snapshot).
    if (editing && editBase !== null) {
      memoryDraftRef.current = {
        sha256: editBase.sha256, body: editBase.body, draft,
      };
    }
    setRebaseRequested(false);
    setStaleDraft(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    setEditing(false);
    setSaveError(null);
    setConflict(false);
    setEditBase(null);
    setRestored(false);
    setRebased(false);
  };
  const discardDraft = () => {
    setRebaseRequested(false);
    setStaleDraft(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    memoryDraftRef.current = null;
    clearStoredDraft(kind, id);
    setDraft('');
    setEditing(false);
    setSaveError(null);
    setConflict(false);
    setEditBase(null);
    setRestored(false);
    setRebased(false);
  };
  const saveEdit = async () => {
    if (editBase === null || staleDraft) return;
    const run = ++saveRun.current;
    const toSave = draft;
    const baseSha = editBase.sha256;
    setSaving(true);
    setSaveError(null);
    setConflict(false);
    try {
      const result = await api.catalogDocWrite(kind, id, toSave, baseSha);
      if (run !== saveRun.current) return;
      if (draftRef.current === toSave) {
        memoryDraftRef.current = null;
        clearStoredDraft(kind, id);
        setEditing(false);
        setDraft('');
        setEditBase(null);
        setRestored(false);
        setRebased(false);
        setStaleDraft(false);
        setSaved(true);
        reload();
      } else {
        // Typed during the save (should not happen with readOnly): keep
        // editing, re-anchored on the just-written version.
        memoryDraftRef.current = null;
        setEditBase({ sha256: result.sha256, body: toSave });
        setSaved(true);
      }
    } catch (e) {
      if (run !== saveRun.current) return;
      if (e instanceof ApiError && e.status === 409) {
        // A fresh conflict starts unarmed: no confirmation or copied
        // notice from a previous conflict may carry over (BC-VD-016).
        setConfirmDiscard(false);
        setConfirmStaleDiscard(false);
        setConfirmReload(false);
        setCopied(false);
        setConflict(true);
      } else {
        setSaveError({
          code: e instanceof ApiError ? e.code : undefined,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    } finally {
      if (run === saveRun.current) setSaving(false);
    }
  };
  const reloadDoc = () => {
    // Explicit discard path (behind the armed confirmation in the
    // conflict alert): reload the on-disk version, drop the draft.
    setRebaseRequested(false);
    setStaleDraft(false);
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    memoryDraftRef.current = null;
    clearStoredDraft(kind, id);
    setEditing(false);
    setDraft('');
    setSaveError(null);
    setConflict(false);
    setEditBase(null);
    setRestored(false);
    setRebased(false);
    reload();
  };
  const reloadKeepingDraft = () => {
    // Keep the draft text; the rebase effect re-anchors it on the fresh
    // sha when the reload lands, then the user saves explicitly. Armed
    // confirmations and the copied notice belong to this conflict
    // round only — reset them so a later conflict starts unarmed.
    setConfirmDiscard(false);
    setConfirmStaleDiscard(false);
    setConfirmReload(false);
    setCopied(false);
    setRebaseRequested(true);
    reload();
  };
  // Destructive actions stay one explicit confirmation away from the
  // draft text (BC-VD-016): Discard and the 409 reload both clear the
  // stored draft, so the first click arms and the second executes.
  const handleDiscardClick = () => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    discardDraft();
  };
  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      // Clipboard unavailable or denied: no success is claimed, and any
      // earlier copied notice for a previous text is withdrawn.
      setCopied(false);
    }
  };

  return (
    <div ref={panelRef} className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-mono text-xs text-muted-foreground">
          {d.path} · {d.bytes} B
          {shownSha ? ` · sha256:${shownSha.slice(0, 12)}…` : ''}
          {d.truncated ? ` · ${t('catalog.docTruncated')}` : ''}
        </div>
        {locale === 'es' && d.locale === 'en' ? (
          <div role="status" className="text-xs text-warn">
            {t('catalog.docCanonical')}
          </div>
        ) : null}
        {canEdit && !editing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={startEdit}
          >
            <Pencil />
            {t('catalog.edit')}
          </Button>
        ) : null}
      </div>
      {saved && !editing ? (
        <div role="status" className="text-xs text-ok">
          {t('catalog.saved')}
        </div>
      ) : null}
      {editing ? (
        <div className="space-y-2">
          {staleDraft ? (
            <Alert>
              <AlertTriangle />
              <AlertTitle>{t('catalog.staleTitle')}</AlertTitle>
              <AlertDescription>
                <span className="block">{t('catalog.staleDesc')}</span>
                <span className="mt-1 block font-mono text-xs">
                  {t('catalog.yourDraft')}: {draft.length} ·{' '}
                  {t('catalog.baseVersion')}: {editBase?.body.length ?? d.body.length}
                </span>
              </AlertDescription>
              <AlertAction>
                <Button type="button" size="sm" onClick={useStaleDraft}>
                  {t('catalog.useStaleDraft')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void copyDraft()}
                >
                  <Copy />
                  {t('catalog.copyDraft')}
                </Button>
                <Button
                  type="button"
                  variant={confirmStaleDiscard ? 'destructive' : 'outline'}
                  size="sm"
                  onClick={() => {
                    if (!confirmStaleDiscard) {
                      setConfirmStaleDiscard(true);
                      return;
                    }
                    discardStaleDraft();
                  }}
                >
                  {confirmStaleDiscard
                    ? t('catalog.confirmDiscard')
                    : t('catalog.discardStaleDraft')}
                </Button>
              </AlertAction>
              {copied ? (
                <span role="status" className="mt-1 block text-xs">
                  {t('catalog.draftCopied')}
                </span>
              ) : null}
            </Alert>
          ) : null}
          {conflict ? (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>{t('catalog.conflictTitle')}</AlertTitle>
              <AlertDescription>
                <span className="block">{t('catalog.conflictDesc')}</span>
                <span className="mt-1 block font-mono text-xs">
                  {t('catalog.yourDraft')}: {draft.length} ·{' '}
                  {t('catalog.baseVersion')}: {editBase?.body.length ?? d.body.length}
                </span>
              </AlertDescription>
              <AlertAction>
                <Button
                  type="button"
                  size="sm"
                  onClick={reloadKeepingDraft}
                >
                  <RefreshCw />
                  {t('catalog.keepDraftReload')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void copyDraft()}
                >
                  <Copy />
                  {t('catalog.copyDraft')}
                </Button>
                <Button
                  type="button"
                  variant={confirmReload ? 'destructive' : 'outline'}
                  size="sm"
                  onClick={() => {
                    if (!confirmReload) {
                      setConfirmReload(true);
                      return;
                    }
                    reloadDoc();
                  }}
                >
                  <RefreshCw />
                  {confirmReload
                    ? t('catalog.confirmReload')
                    : t('catalog.reloadDoc')}
                </Button>
              </AlertAction>
              {copied ? (
                <span role="status" className="mt-1 block text-xs">
                  {t('catalog.draftCopied')}
                </span>
              ) : null}
            </Alert>
          ) : null}
          {saveError ? <ErrorBox error={saveError} /> : null}
          {restored ? (
            <div role="status" className="text-xs text-muted-foreground">
              {t('catalog.draftRestored')}
            </div>
          ) : null}
          {rebased ? (
            <div role="status" className="text-xs text-ok">
              {t('catalog.draftRebased')}
            </div>
          ) : null}
          {unpersistedDirty ? (
            <div role="status" className="text-xs text-warn">
              {t('catalog.draftStorageUnavailable')}
            </div>
          ) : null}
          <textarea
            ref={focusTextareaOnMount}
            value={draft}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !saving) {
                e.preventDefault();
                cancelEdit();
                focusRowById(`catalog-toggle-${id}`);
              }
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              // The clipboard holds the copied snapshot; editing makes
              // the copied notice stale, so withdraw it (BC-VD-016 P3).
              if (copied) setCopied(false);
            }}
            readOnly={saving}
            aria-busy={saving}
            aria-label={t('catalog.editArea')}
            spellCheck={false}
            className="h-[28rem] w-full rounded-md border bg-muted/30 p-4 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <div className="flex items-center gap-2">
            {(confirmDiscard || confirmStaleDiscard || confirmReload) ? (
              <span role="status" className="sr-only">
                {t('catalog.confirmDiscardHint')}
              </span>
            ) : (
              <span role="status" className="sr-only" />
            )}
            {dirty ? (
              <span role="status" className="text-xs text-warn">
                {t('catalog.unsavedChanges')}
              </span>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => void saveEdit()}
              disabled={saving || staleDraft}
            >
              <Save />
              {saving ? t('catalog.saving') : t('catalog.save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={cancelEdit}
              disabled={saving}
            >
              <X />
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant={confirmDiscard ? 'destructive' : 'ghost'}
              size="sm"
              onClick={handleDiscardClick}
              disabled={saving}
            >
              <Trash2 />
              {confirmDiscard
                ? t('catalog.confirmDiscard')
                : t('catalog.discardDraft')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-md border bg-muted/30 p-4">
          <Markdown onInternalLink={onInternalLink}>{d.body}</Markdown>
        </div>
      )}
    </div>
  );
}

const RULE_STATUS_TONE: Record<string, Tone> = {
  active: 'ok',
  proposed: 'info',
  archived: 'neutral',
};

// Rules index panel (read-only): the lifecycle surface the workspace
// catalog + local overlay expose — hydrated meta, never the rule body
// (that stays behind the catalog doc panel). A rule whose bytes drifted
// or whose frontmatter failed closed lands in `malformed` with its
// code; the index never fabricates a status for it.
function RulesPanel({
  onOpenDoc,
  onOpenCaptures,
}: {
  onOpenDoc: (id: string) => void;
  onOpenCaptures: () => void;
}) {
  const t = useT();
  // Hook before the loading/error early returns below (506 P2-2).
  const rulesRoving = useRovingTabindex<HTMLTableSectionElement>(
    CATALOG_TOGGLE_SELECTOR);
  const { data, loading, error, reload } = useApi(() => api.rulesIndex(), [], 'rules');
  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const items = data?.rules?.items ?? [];
  const malformed = data?.rules?.malformed ?? [];
  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">{t('catalog.rules.title')}</h2>
            <p className="text-xs text-muted-foreground">
              {t('catalog.rules.desc')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenCaptures}
            title={t('catalog.rules.capturesHint')}
          >
            {t('catalog.rules.openCaptures')}
          </Button>
        </div>
        {malformed.length > 0 ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>{t('catalog.rules.malformedTitle')}</AlertTitle>
            <AlertDescription className="font-mono text-xs">
              {malformed.map((m) => `${m.id} (${m.code})`).join(' · ')}
            </AlertDescription>
          </Alert>
        ) : null}
        {items.length === 0 ? (
          <EmptyBox>{t('catalog.rules.empty')}</EmptyBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-56">{t('common.id')}</TableHead>
                <TableHead>{t('catalog.rules.status')}</TableHead>
                <TableHead>{t('catalog.rules.origin')}</TableHead>
                <TableHead>{t('catalog.rules.activation')}</TableHead>
                <TableHead>{t('catalog.rules.enforcement')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody {...rulesRoving}>
              {items.map((r: RuleIndexItem, i: number) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-slot="catalog-row-toggle"
                        tabIndex={i === 0 ? 0 : -1}
                        onKeyDown={(ev) => handleRovingKeys(
                          ev, CATALOG_TOGGLE_SELECTOR, { focusOnly: true })}
                        onClick={() => onOpenDoc(r.id)}
                        aria-label={`${t('catalog.viewDoc')}: ${r.id}`}
                        title={t('catalog.viewDoc')}
                        className="focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Badge variant="outline" className="font-mono">
                          {r.id}
                        </Badge>
                      </button>
                      {r.overlay === 'local' ? (
                        <Badge
                          variant="secondary"
                          className="font-mono text-xs"
                        >
                          {t('catalog.rules.local')}
                        </Badge>
                      ) : null}
                      {r.category ? (
                        <Badge variant="secondary" className="text-xs">
                          {r.category}
                        </Badge>
                      ) : null}
                    </div>
                    {r.path ? (
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {r.path}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        'inline-flex rounded-md border px-1.5 py-0.5 text-xs font-medium',
                        toneClasses(RULE_STATUS_TONE[r.status ?? ''] ?? 'warn').badge,
                      )}
                    >
                      {r.status ?? t('common.none')}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.origin ?? t('common.none')}
                  </TableCell>
                  <TableCell>
                    {r.activation?.globs?.length ? (
                      <div className="flex max-w-xs flex-wrap gap-1">
                        {r.activation.globs.slice(0, 3).map((g) => (
                          <Badge
                            key={g}
                            variant="secondary"
                            className="font-mono text-xs"
                          >
                            {g}
                          </Badge>
                        ))}
                        {r.activation.globs.length > 3 ? (
                          <span className="text-xs text-muted-foreground">
                            +{r.activation.globs.length - 3}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t('catalog.rules.transversal')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <span
                      className={cn(
                        toneClasses(r.enforcement?.level === 'strict' ? 'warn' : 'neutral').text,
                      )}
                    >
                      {r.enforcement?.level ?? t('common.none')}
                    </span>
                    {r.enforcement?.verificationRef ? (
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {r.enforcement.verificationRef}
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {data?.rules?.truncated ? (
          <p className="text-xs text-muted-foreground">
            {t('catalog.docTruncated')}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

// 496: a panel-unmounting action deferred until the user confirms
// discarding a draft that storage could not persist.
type PendingLeave =
  | { type: 'toggle'; id: string }
  | { type: 'kind'; kind: string }
  | { type: 'navigate'; kind: string; id: string }
  // 711: App-scope navigation triggered from inside this view (the
  // rules panel's Open Captures button) unmounts the panel just like
  // a sidebar tab, so it arms here too instead of navigating silently.
  | { type: 'view'; view: string };

export function CatalogView() {
  const t = useT();
  const locale = useLocale();
  const { data, loading, error, reload } = useApi(() => api.catalog(), [], 'catalog');
  const [kind, setKind] = useState<string>('command');
  const desc = useMemo(() => {
    if (locale !== 'es') return (e: CatalogEntry) => e.description;
    return (e: CatalogEntry) =>
      CATALOG_DESC_ES[`${kind}:${e.id}`] ?? e.description;
  }, [locale, kind]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // 496: the open panel reports a dirty draft storage refused to
  // persist; panel-unmounting actions then arm pendingLeave instead of
  // executing, and clearing the risk (save/discard/cancel in the
  // editor, or unmount) disarms it.
  const [unpersistedDirty, setUnpersistedDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<PendingLeave | null>(null);
  const handleUnpersistedDirtyChange = useCallback((risky: boolean) => {
    setUnpersistedDirty(risky);
    if (!risky) setPendingLeave(null);
  }, []);
  // 506 P2-2: one roving stop for the entry-toggle column (see the
  // CATALOG_TOGGLE_SELECTOR note); attached to the entries TableBody.
  const entriesRoving = useRovingTabindex<HTMLTableSectionElement>(
    CATALOG_TOGGLE_SELECTOR);

  const docIndex = useMemo(
    () => buildDocIndex(data?.catalog?.entries ?? {}),
    [data],
  );

  const navigateDocDirect = (targetKind: string, id: string) => {
    setKind(targetKind);
    setQ('');
    setOpen(id);
    requestAnimationFrame(() => {
      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document
        .getElementById(`catalog-row-${id}`)
        ?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    });
  };

  // 496: any action that would unmount the panel holding a memory-only
  // dirty draft (fold/open another row, switch kind, navigate to a doc)
  // arms a two-step confirmation instead of executing silently; the
  // banner's Confirm discard is the second step, Keep editing disarms.
  const navigateDoc = (targetKind: string, id: string) => {
    if (unpersistedDirty) {
      setPendingLeave({ type: 'navigate', kind: targetKind, id });
      return;
    }
    navigateDocDirect(targetKind, id);
  };

  const handleRowToggle = (id: string) => {
    if (unpersistedDirty && open !== null) {
      setPendingLeave({ type: 'toggle', id });
      return;
    }
    setOpen(open === id ? null : id);
  };

  const handleKindChange = (v: string) => {
    if (!v) return;
    if (unpersistedDirty && v !== kind) {
      setPendingLeave({ type: 'kind', kind: v });
      return;
    }
    setKind(v);
  };

  const executePendingLeave = () => {
    if (pendingLeave === null) return;
    const pending = pendingLeave;
    setPendingLeave(null);
    setUnpersistedDirty(false);
    if (pending.type === 'toggle') {
      setOpen(open === pending.id ? null : pending.id);
    } else if (pending.type === 'kind') {
      setKind(pending.kind);
    } else if (pending.type === 'view') {
      navigate(pending.view);
    } else {
      navigateDocDirect(pending.kind, pending.id);
    }
  };

  // 711: App-view navigation from inside the catalog (rules panel ->
  // Captures) arms the same confirmation when the draft is memory-only.
  const handleOpenCaptures = () => {
    if (unpersistedDirty) {
      setPendingLeave({ type: 'view', view: 'captures' });
      return;
    }
    navigate('captures');
  };

  const handleInternalLink = (href: string): boolean => {
    const ref = resolveDocRef(href, docIndex);
    if (!ref) return false;
    navigateDoc(ref.kind, ref.id);
    return true;
  };

  const kindEntries = useMemo(
    () => data?.catalog?.entries?.[kind] ?? [],
    [data, kind],
  );
  const entries = useMemo(() => {
    const needle = normalizeForSearch(q.trim());
    if (!needle) return kindEntries;
    return kindEntries.filter((e) =>
      normalizeForSearch(e.id).includes(needle)
      || normalizeForSearch(desc(e)).includes(needle)
      || normalizeForSearch(e.path ?? '').includes(needle));
  }, [kindEntries, q, desc]);
  // Single toggle tab stop: the open entry when present in the
  // filtered list, else the first row — filtering never orphans the
  // table (506 P2-2, same fallback shape as BC-VI-013).
  const toggleStopIdx = Math.max(0, entries.findIndex((e) => e.id === open));

  if (loading) return <ListSkeleton label={t('common.loading')} />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const counts = data?.catalog?.counts ?? {};
  // 502 P2-2: the filter runs over the loaded entries of the kind only;
  // while the catalog listing is capped, a zero count is loaded-scoped,
  // not store-scoped — declare it next to the filter/counter.
  const loadedOnlyNote = data?.catalog?.truncated === true && q.trim() !== ''
    ? t('catalog.filterLoadedOnly')
    : null;
  // 502 P2-1: announce the match counter through the debounced live
  // region (no per-keystroke chatter, no focus theft).
  const filterAnnouncement = q.trim() === ''
    ? null
    : `${entries.length} / ${kindEntries.length} ${t('catalog.matches')}`
      + (loadedOnlyNote ? `. ${loadedOnlyNote}` : '');

  return (
    <div className="space-y-4">
    <Card>
      {/* No duplicated CardHeader (audit P2-07): the view header above
          already shows title + description. */}
      <CardContent className="space-y-4">
        {pendingLeave ? (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>{t('catalog.leaveDiscardTitle')}</AlertTitle>
            <AlertDescription>{t('catalog.leaveDiscardDesc')}</AlertDescription>
            <AlertAction>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={executePendingLeave}
              >
                {t('catalog.confirmDiscard')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPendingLeave(null)}
              >
                {t('catalog.keepEditing')}
              </Button>
            </AlertAction>
          </Alert>
        ) : null}
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={2}
          size="sm"
          value={kind}
          onValueChange={handleKindChange}
          aria-label={t('catalog.kindLabel')}
          className="flex-wrap justify-start"
        >
          {KIND_ORDER.filter((k) => counts[k] !== undefined).map((k) => {
            const loaded = data?.catalog?.entries?.[k]?.length ?? 0;
            return (
              <ToggleGroupItem key={k} value={k}>
                {t(`catalog.kind.${k}`)}
                <Badge variant="secondary" className="ml-1.5 font-mono">
                  {loaded < counts[k] ? `${loaded}+` : counts[k]}
                </Badge>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        {data?.catalog?.truncated ? (
          <p className="text-xs text-muted-foreground">
            {t('common.truncatedByApi')}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('catalog.filter')}
            className="w-full max-w-sm"
            aria-label={t('catalog.filter')}
          />
          {q.trim() !== '' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('common.clear')}
                onClick={() => setQ('')}
              >
                <X />
                {t('common.clear')}
              </Button>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {entries.length} / {kindEntries.length} {t('catalog.matches')}
              </span>
            </>
          ) : null}
          <DebouncedLiveRegion message={filterAnnouncement} />
        </div>
        {loadedOnlyNote ? (
          <p className="text-xs text-muted-foreground">{loadedOnlyNote}</p>
        ) : null}
        {entries.length === 0 ? (
          q.trim() !== '' ? (
            <EmptyBox title={t('catalog.noMatch')} announce>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setQ('')}
              >
                {t('common.clear')}
              </Button>
            </EmptyBox>
          ) : (
            <EmptyBox hint={t('catalog.emptyHint')}>{t('catalog.empty')}</EmptyBox>
          )
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-64">{t('common.id')}</TableHead>
                <TableHead>{t('common.description')}</TableHead>
                <TableHead className="w-[38%]">{t('catalog.bindings')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody {...entriesRoving}>
              {entries.map((e, i) => (
                <Fragment key={e.id}>
                  <TableRow id={`catalog-row-${e.id}`}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-slot="catalog-row-toggle"
                          tabIndex={i === toggleStopIdx ? 0 : -1}
                          onKeyDown={(ev) => handleRovingKeys(
                            ev, CATALOG_TOGGLE_SELECTOR, { focusOnly: true })}
                          id={`catalog-toggle-${e.id}`}
                          aria-label={`${t('catalog.viewDoc')}: ${e.id}`}
                          className="focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => handleRowToggle(e.id)}
                          aria-expanded={open === e.id}
                          aria-controls={
                            open === e.id ? `catalog-doc-${e.id}` : undefined
                          }
                          title={t('catalog.viewDoc')}
                        >
                          <Badge
                            variant="outline"
                            className="h-auto max-w-full whitespace-normal break-all font-mono"
                          >
                            {e.id}
                          </Badge>
                        </button>
                        {(e.modes ?? []).map((m) => (
                          <Badge
                            key={m}
                            variant="secondary"
                            className="font-mono text-xs"
                          >
                            {m}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <div>{desc(e)}</div>
                      {e.path ? (
                        <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {e.path}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Bindings entry={e} onNavigate={navigateDoc} />
                    </TableCell>
                  </TableRow>
                  {open === e.id ? (
                    <TableRow>
                      <TableCell colSpan={3} id={`catalog-doc-${e.id}`}>
                        <DocPanel
                          key={`${kind}:${e.id}:${locale}`}
                          kind={kind}
                          id={e.id}
                          onInternalLink={handleInternalLink}
                          onUnpersistedDirtyChange={handleUnpersistedDirtyChange}
                          onClose={() => handleRowToggle(e.id)}
                        />
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
    <RulesPanel
      onOpenDoc={(id) => navigateDoc('rule', id)}
      onOpenCaptures={handleOpenCaptures}
    />
    </div>
  );
}
