import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookMarked,
  Camera,
  FileText,
  Flag,
  Gauge,
  Globe,
  Grid2x2,
  Handshake,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Menu,
  Monitor,
  MonitorCog,
  Moon,
  Newspaper,
  ScrollText,
  Search,
  Share2,
  SquareKanban,
  Sun,
  Timer,
  Workflow,
  Brain,
} from 'lucide-react';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  setUnpersistedDraftRisky,
  useUnpersistedDraftRisky,
} from '@/components/DocPanel';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { api } from '@/lib/api';
import { reloadAllApis } from '@/lib/useApi';
import {
  adoptProjectLocale,
  setLocale,
  useLocale,
  useT,
  type Locale,
} from '@/lib/i18n';
import { setTheme, useThemeChoice, type ThemeChoice } from '@/lib/theme';
// Route-level code-splitting (549): each view loads as its own chunk on
// first activation instead of shipping all 18 views in the initial
// bundle (870 kB single chunk before). Radix Tabs only mounts the active
// panel, so a lazy view's chunk is fetched when its tab is first opened;
// the Suspense fallback below covers that fetch. View modules keep their
// named exports — only these import sites change.
const WorkspaceView = lazy(() => import('@/views/WorkspaceView').then((m) => ({ default: m.WorkspaceView })));
const DomainsView = lazy(() => import('@/views/DomainsView').then((m) => ({ default: m.DomainsView })));
const TasksView = lazy(() => import('@/views/TasksView').then((m) => ({ default: m.TasksView })));
const BoardView = lazy(() => import('@/views/BoardView').then((m) => ({ default: m.BoardView })));
const PlansView = lazy(() => import('@/views/PlansView').then((m) => ({ default: m.PlansView })));
const GoalsView = lazy(() => import('@/views/GoalsView').then((m) => ({ default: m.GoalsView })));
const StateView = lazy(() => import('@/views/StateView').then((m) => ({ default: m.StateView })));
const SessionsView = lazy(() => import('@/views/SessionsView').then((m) => ({ default: m.SessionsView })));
const ApprovalsView = lazy(() => import('@/views/ApprovalsView').then((m) => ({ default: m.ApprovalsView })));
const JournalView = lazy(() => import('@/views/JournalView').then((m) => ({ default: m.JournalView })));
const ArtifactsView = lazy(() => import('@/views/ArtifactsView').then((m) => ({ default: m.ArtifactsView })));
const CapturesView = lazy(() => import('@/views/CapturesView').then((m) => ({ default: m.CapturesView })));
const MemoryView = lazy(() => import('@/views/MemoryView').then((m) => ({ default: m.MemoryView })));
const ReportsView = lazy(() => import('@/views/ReportsView').then((m) => ({ default: m.ReportsView })));
const GraphView = lazy(() => import('@/views/GraphView').then((m) => ({ default: m.GraphView })));
const MetricsView = lazy(() => import('@/views/MetricsView').then((m) => ({ default: m.MetricsView })));
const CatalogView = lazy(() => import('@/views/CatalogView').then((m) => ({ default: m.CatalogView })));
const SystemView = lazy(() => import('@/views/SystemView').then((m) => ({ default: m.SystemView })));
import { toneClasses } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { clearRoute, navigate, useHashRoute } from '@/lib/hashRoute';

// Pixel height of the sticky header below: py-3 (24) + logo h-8 (32) +
// 1px border = 57. The sidebar's sticky offset and max-height are bound
// to this constant; keep them in sync if the header layout changes. The
// header row wraps below md (434 reflow at 320px); the sidebar is hidden
// below md, so this offset only ever applies to the unwrapped header.
const HEADER_H_PX = 57;

// Sidebar sections (ux-structure N2): 18 flat items exceed comfortable
// scanning — group by concern. `section` keys resolve through
// `nav.section.*` in the i18n dicts.
const NAV_SECTIONS = ['work', 'log', 'system'] as const;

const NAV = [
  { value: 'workspace', section: 'work', labelKey: 'nav.workspace', descKey: 'nav.workspace.desc', icon: LayoutDashboard, component: WorkspaceView },
  { value: 'domains', section: 'work', labelKey: 'nav.domains', descKey: 'nav.domains.desc', icon: Grid2x2, component: DomainsView },
  { value: 'tasks', section: 'work', labelKey: 'nav.tasks', descKey: 'nav.tasks.desc', icon: ListTodo, component: TasksView },
  { value: 'board', section: 'work', labelKey: 'nav.board', descKey: 'nav.board.desc', icon: SquareKanban, component: BoardView },
  { value: 'plans', section: 'work', labelKey: 'nav.plans', descKey: 'nav.plans.desc', icon: Workflow, component: PlansView },
  { value: 'goals', section: 'work', labelKey: 'nav.goals', descKey: 'nav.goals.desc', icon: Flag, component: GoalsView },
  { value: 'state', section: 'work', labelKey: 'nav.state', descKey: 'nav.state.desc', icon: ListChecks, component: StateView },
  { value: 'sessions', section: 'work', labelKey: 'nav.sessions', descKey: 'nav.sessions.desc', icon: Timer, component: SessionsView },
  { value: 'approvals', section: 'work', labelKey: 'nav.approvals', descKey: 'nav.approvals.desc', icon: Handshake, component: ApprovalsView },
  { value: 'journal', section: 'log', labelKey: 'nav.journal', descKey: 'nav.journal.desc', icon: ScrollText, component: JournalView },
  { value: 'artifacts', section: 'log', labelKey: 'nav.artifacts', descKey: 'nav.artifacts.desc', icon: FileText, component: ArtifactsView },
  { value: 'captures', section: 'log', labelKey: 'nav.captures', descKey: 'nav.captures.desc', icon: Camera, component: CapturesView },
  { value: 'memory', section: 'log', labelKey: 'nav.memory', descKey: 'nav.memory.desc', icon: Brain, component: MemoryView },
  { value: 'reports', section: 'log', labelKey: 'nav.reports', descKey: 'nav.reports.desc', icon: Newspaper, component: ReportsView },
  { value: 'graph', section: 'system', labelKey: 'nav.graph', descKey: 'nav.graph.desc', icon: Share2, component: GraphView },
  { value: 'metrics', section: 'system', labelKey: 'nav.metrics', descKey: 'nav.metrics.desc', icon: Gauge, component: MetricsView },
  { value: 'catalog', section: 'system', labelKey: 'nav.catalog', descKey: 'nav.catalog.desc', icon: BookMarked, component: CatalogView },
  { value: 'system', section: 'system', labelKey: 'nav.system', descKey: 'nav.system.desc', icon: MonitorCog, component: SystemView },
] as const;

type NavValue = (typeof NAV)[number]['value'];
type NavSection = (typeof NAV_SECTIONS)[number];

function isNavValue(v: string): v is NavValue {
  return (NAV as readonly { value: string }[]).some((n) => n.value === v);
}

function useHealthPoll() {
  const [ok, setOk] = useState<boolean | null>(null);
  const [stale, setStale] = useState(false);
  const startedAt = useRef<string | null>(null);
  // Deliberately slower than the 10 s view polls (see usePoll in viz.tsx):
  // health is a coarse liveness signal, not store data.
  useEffect(() => {
    let cancelled = false;
    const check = () => {
      api
        .health()
        .then((h) => {
          if (cancelled) return;
          setOk(true);
          // A new startedAt means the API respawned (supervised reload or
          // manual restart): mounted queries may hold payloads shaped by
          // the old code — revalidate everything without a page reload.
          if (h.startedAt !== undefined) {
            if (startedAt.current !== null && startedAt.current !== h.startedAt) {
              reloadAllApis();
            }
            startedAt.current = h.startedAt;
          }
          // A supervised server self-heals within ~1s of a src change, so
          // its transient stale flag would only flash the banner; a manual
          // (--no-reload) server stays stale until restarted — flag it.
          setStale(h.stale === true && h.reloadMode !== 'supervised');
        })
        .catch(() => {
          if (cancelled) return;
          setOk(false);
          setStale(false);
        });
    };
    check();
    const timer = setInterval(check, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  return { ok, stale };
}

function LocaleSelect({
  onLocaleChange,
}: {
  // 711: App passes its guarded handler so a locale switch that would
  // reset a memory-only dirty catalog draft arms confirmation first.
  onLocaleChange?: (next: Locale) => void;
}) {
  const locale = useLocale();
  const t = useT();
  return (
    <Select
      value={locale}
      onValueChange={(v) => {
        const next = v as Locale;
        if (onLocaleChange) onLocaleChange(next);
        else setLocale(next);
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-auto gap-1.5"
        aria-label={t('app.locale')}
      >
        <Globe className="size-3.5 text-muted-foreground" aria-hidden />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="es">Español</SelectItem>
        <SelectItem value="en">English</SelectItem>
      </SelectContent>
    </Select>
  );
}

function ThemeSelect() {
  const theme = useThemeChoice();
  const t = useT();
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;
  return (
    <Select
      value={theme}
      onValueChange={(v) => setTheme(v as ThemeChoice)}
    >
      <SelectTrigger
        size="sm"
        className="w-auto gap-1.5"
        aria-label={t('app.theme')}
      >
        <Icon className="size-3.5 text-muted-foreground" aria-hidden />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="light">{t('app.theme.light')}</SelectItem>
        <SelectItem value="dark">{t('app.theme.dark')}</SelectItem>
        <SelectItem value="system">{t('app.theme.system')}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function NavFilterInput({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  const t = useT();
  return (
    <div className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('app.navFilter')}
        aria-label={t('app.navFilter')}
        className="pl-8"
      />
    </div>
  );
}

function HealthBadge({ healthy }: { healthy: boolean | null }) {
  const t = useT();
  return (
    <Badge
      variant="outline"
      role="status"
      aria-label={
        healthy === null
          ? t('app.api.aria.unknown')
          : healthy
            ? t('app.api.aria.ok')
            : t('app.api.aria.down')
      }
      className={cn(
        'gap-1.5 transition-colors',
        healthy === null && 'text-muted-foreground',
        healthy === true && toneClasses('ok').badge,
        healthy === false && toneClasses('err').badge,
      )}
    >
      <span className="relative flex h-1.5 w-1.5">
        {healthy === true && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-ok opacity-60" />
        )}
        <span
          className={cn(
            'relative inline-flex h-1.5 w-1.5 rounded-full',
            healthy === null && 'bg-muted-foreground',
            healthy === true && 'bg-ok',
            healthy === false && 'bg-err',
          )}
        />
      </span>
      {healthy === null
        ? t('app.api.unknown')
        : healthy
          ? t('app.api.ok')
          : t('app.api.down')}
    </Badge>
  );
}

export default function App() {
  const route = useHashRoute();
  const { ok: healthy, stale } = useHealthPoll();
  const locale = useLocale();
  const t = useT();
  // Unknown or empty hashes resolve to the default view; the hash itself
  // stays untouched so a typo does not silently rewrite the URL.
  const view: NavValue = isNavValue(route.view) ? route.view : 'workspace';
  const viewTitleRef = useRef<HTMLHeadingElement>(null);
  const [navFilter, setNavFilter] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Conteos del lateral SOLO desde la API real: totales del resumen del
  // workspace (tasks/plans, no paginados) y pendientes acotados de
  // approvals (con '+' si la página viene truncada). Sin dato, sin insignia.
  const [navCounts, setNavCounts] = useState<Partial<Record<NavValue, string>>>({});

  // 711: a dirty catalog draft storage refused to persist (496) lives
  // only in the panel's memory. Switching view unmounts it and
  // switching locale resets/remounts it, so both shell navigations
  // arm the same two-step discard confirmation as the intra-view
  // barrier instead of losing the text silently. Browser
  // back/forward (hashchange) cannot be held back this way and stays
  // named in the panel's persistent warning.
  const riskyDraft = useUnpersistedDraftRisky();
  const [pendingAppLeave, setPendingAppLeave] = useState<
    | { type: 'view'; view: NavValue }
    | { type: 'locale'; locale: Locale }
    | null
  >(null);
  useEffect(() => {
    if (!riskyDraft) setPendingAppLeave(null);
  }, [riskyDraft]);
  const requestView = (v: NavValue) => {
    if (riskyDraft && v !== view) {
      setPendingAppLeave({ type: 'view', view: v });
      return;
    }
    navigate(v);
  };
  const requestLocale = (next: Locale) => {
    if (riskyDraft && next !== locale) {
      setPendingAppLeave({ type: 'locale', locale: next });
      return;
    }
    setLocale(next);
  };
  const executePendingAppLeave = () => {
    if (pendingAppLeave === null) return;
    const pending = pendingAppLeave;
    setPendingAppLeave(null);
    setUnpersistedDraftRisky(false);
    if (pending.type === 'view') navigate(pending.view);
    else setLocale(pending.locale);
  };

  // Move focus to the view heading after every route change (tab
  // activation or deep-link entry): the tab trigger that held focus is
  // left behind in a list whose panel unmounted, dropping keyboard and
  // screen-reader users at <body> (BC-VD-002). Deferred by one frame so
  // the tab primitive's own post-activation focus management settles
  // first; the heading then wins deterministically. On the very first
  // mount focus only moves when the entry was an explicit deep link —
  // a plain load keeps focus at the document start (skip-link path).
  const firstRunRef = useRef(true);
  useEffect(() => {
    const isFirstRun = firstRunRef.current;
    firstRunRef.current = false;
    if (isFirstRun && !isNavValue(route.view)) return;
    const focusHeading = () => {
      const active = document.activeElement;
      // Don't steal focus from wherever the user deliberately put it in
      // the same frame; only follow <body> (focus lost) or the tab
      // trigger (the activation source itself).
      if (active === document.body || active?.getAttribute('role') === 'tab') {
        viewTitleRef.current?.focus({ preventScroll: true });
      }
    };
    if (typeof requestAnimationFrame !== 'function') {
      focusHeading();
      return;
    }
    const raf = requestAnimationFrame(focusHeading);
    return () => cancelAnimationFrame(raf);
  }, [view, route.view]);

  // Adopt the project-configured locale once, unless the user already chose.
  useEffect(() => {
    api
      .workspace()
      .then((ws) => {
        adoptProjectLocale(ws.project.locale);
        setNavCounts((prev) => ({
          ...prev,
          ...(ws.counts.tasks > 0 ? { tasks: String(ws.counts.tasks) } : {}),
          ...(ws.counts.plans > 0 ? { plans: String(ws.counts.plans) } : {}),
        }));
      })
      .catch(() => undefined);
  }, []);

  // Keep <html lang> in sync with the active locale (index.html ships 'es').
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  // Test isolation only: jsdom shares window.location across renders in
  // one file, so unmounting releases the route for the next mount.
  // Guarded by MODE — in dev StrictMode the simulated unmount would
  // otherwise clear a legitimate deep-link on first load.
  useEffect(
    () => () => {
      if (import.meta.env.MODE === 'test') clearRoute();
    },
    [],
  );

  // Conteo de aprobaciones pendientes para el badge de navegación:
  // acotado con '+' cuando la página viene truncada.
  useEffect(() => {
    let cancelled = false;
    api
      .approvals()
      .then((list) => {
        if (cancelled) return;
        const bounded = list.truncated === true || list.scanTruncated === true;
        const pending = list.approvals.filter((a) => a.status === 'pending').length;
        if (pending > 0) {
          setNavCounts((prev) => ({
            ...prev,
            approvals: `${pending}${bounded ? '+' : ''}`,
          }));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  // Buscador-filtro de navegación (DESIGN.md): filtra por etiqueta y
  // descripción localizadas; las secciones sin coincidencias desaparecen.
  const navQuery = navFilter.trim().toLowerCase();
  const matchesFilter = (labelKey: string, descKey: string) =>
    navQuery.length === 0 ||
    t(labelKey).toLowerCase().includes(navQuery) ||
    t(descKey).toLowerCase().includes(navQuery);
  const anyNavMatch = NAV.some((n) => matchesFilter(n.labelKey, n.descKey));

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [view]);

  const current = NAV.find((n) => n.value === view) ?? NAV[0];
  const CurrentIcon = current.icon;

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background text-foreground">
        {/* href stays for semantics but never navigates: '#main' would
            clobber the '#/view' route hash. Focus is moved explicitly. */}
        <a
          href="#main"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('main')?.focus();
          }}
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:ring-2 focus:ring-ring"
        >
          {t('app.skip')}
        </a>
        <header className="sticky top-0 z-10 border-b bg-background">
          <ErrorBoundary compact locale={locale}>
          <div className="mx-auto flex flex-wrap max-w-[88rem] items-center gap-3 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div
                className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"
                aria-hidden
              >
                <Activity className="size-4.5" />
              </div>
              <h1 className="text-lg font-semibold tracking-tight">
                {t('app.title')}
              </h1>
            </div>
            <NavFilterInput
              value={navFilter}
              onChange={setNavFilter}
              className="mx-auto hidden w-full max-w-xs flex-1 lg:block"
            />
            <div className="ml-auto flex items-center gap-2">
              <ThemeSelect />
              <LocaleSelect onLocaleChange={requestLocale} />
              <Separator orientation="vertical" className="h-5" />
              <HealthBadge healthy={healthy} />
            </div>
          </div>
          </ErrorBoundary>
        </header>

        {stale ? (
          <div
            role="status"
            className="border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-center text-xs text-warn"
          >
            {t('app.api.stale')}
          </div>
        ) : null}

        {pendingAppLeave ? (
          <div className="mx-auto max-w-[88rem] px-4 pt-3">
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>{t('catalog.leaveDiscardTitle')}</AlertTitle>
              <AlertDescription>{t('catalog.leaveDiscardDesc')}</AlertDescription>
              <AlertAction>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={executePendingAppLeave}
                >
                  {t('catalog.confirmDiscard')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPendingAppLeave(null)}
                >
                  {t('catalog.keepEditing')}
                </Button>
              </AlertAction>
            </Alert>
          </div>
        ) : null}

        <Tabs
          orientation="vertical"
          value={view}
          onValueChange={(v) => requestView(v as NavValue)}
          className="mx-auto max-w-[88rem] gap-0"
        >
          <aside className="hidden w-52 shrink-0 border-r md:block">
            <ErrorBoundary compact region={t('nav.views')} locale={locale}>
            <nav
              className="sticky overflow-y-auto"
              style={{
                top: HEADER_H_PX,
                maxHeight: `calc(100vh - ${HEADER_H_PX}px)`,
              }}
              aria-label={t('nav.views')}
            >
              <div className="px-2 pt-2 lg:hidden">
                <NavFilterInput value={navFilter} onChange={setNavFilter} />
              </div>
              <TabsList
                variant="line"
                className="h-auto w-full flex-col items-stretch gap-0.5 rounded-none p-2"
              >
                {NAV_SECTIONS.map((section: NavSection, i) => {
                  const items = NAV.filter(
                    (n) =>
                      n.section === section &&
                      matchesFilter(n.labelKey, n.descKey),
                  );
                  if (items.length === 0) return null;
                  return (
                    <div key={section} className="flex flex-col gap-0.5">
                      <div
                        className={cn(
                          'px-3 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground',
                          i === 0 ? 'pt-1' : 'pt-3',
                        )}
                      >
                        {t(`nav.section.${section}`)}
                      </div>
                      {items.map(({ value, labelKey, icon: Icon }) => (
                        <TabsTrigger
                          key={value}
                          value={value}
                          aria-current={value === view ? 'page' : undefined}
                          className="justify-start gap-2.5 rounded-md px-3 py-2 text-sm transition-colors duration-200 data-active:text-primary group-data-[variant=line]/tabs-list:data-active:after:bg-primary"
                        >
                          <Icon className="h-4 w-4" aria-hidden />
                          {t(labelKey)}
                          {navCounts[value] ? (
                            <Badge
                              variant="secondary"
                              className="ml-auto font-mono tabular-nums"
                            >
                              {navCounts[value]}
                            </Badge>
                          ) : null}
                        </TabsTrigger>
                      ))}
                    </div>
                  );
                })}
                {!anyNavMatch ? (
                  <p className="px-3 py-2 text-sm text-muted-foreground">
                    {t('app.navNoMatch')}
                  </p>
                ) : null}
              </TabsList>
            </nav>
            </ErrorBoundary>
          </aside>

          <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 pb-28 md:pb-6">

            <ErrorBoundary key={`view-header-${view}`} compact locale={locale}>
            <div
              key={`header-${view}`}
              className="mb-5 flex items-start gap-3 animate-in fade-in-50 slide-in-from-top-1 duration-200"
            >
              <div
                className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
                aria-hidden
              >
                <CurrentIcon className="size-4.5" />
              </div>
              <div>
                <h2
                  ref={viewTitleRef}
                  tabIndex={-1}
                  className="text-xl font-semibold leading-tight tracking-tight outline-none"
                >
                  {t(current.labelKey)}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {t(current.descKey)}
                </p>
              </div>
            </div>
            </ErrorBoundary>

            <ErrorBoundary
              key={`boundary-${view}`}
              region={t(current.labelKey)}
              locale={locale}
            >
              {NAV.map(({ value, component: View }) => (
                <TabsContent key={value} value={value}>
                  <Suspense
                    fallback={
                      <div
                        role="status"
                        aria-busy="true"
                        aria-label={t('common.loading')}
                        className="space-y-3 py-2"
                      >
                        <span className="sr-only">{t('common.loading')}</span>
                        <Skeleton className="h-8 w-56" aria-hidden />
                        <Skeleton className="h-28 w-full" aria-hidden />
                        <Skeleton className="h-14 w-full" aria-hidden />
                        <Skeleton className="h-14 w-full" aria-hidden />
                      </div>
                    }
                  >
                    <View />
                  </Suspense>
                </TabsContent>
              ))}
            </ErrorBoundary>
          </main>
        </Tabs>

        <nav
          aria-label={t('nav.views')}
          className="fixed inset-x-0 bottom-0 z-20 border-t bg-background md:hidden"
        >
          {mobileMenuOpen ? (
            <div id="sg-mobile-nav-panel" className="max-h-[62vh] overflow-y-auto border-b px-3 py-3">
              <NavFilterInput value={navFilter} onChange={setNavFilter} className="mb-3" />
              {NAV_SECTIONS.map((section) => {
                const items = NAV.filter(
                  (n) =>
                    n.section === section &&
                    matchesFilter(n.labelKey, n.descKey),
                );
                if (items.length === 0) return null;
                return (
                  <div key={section} className="mb-3 last:mb-0">
                    <div className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      {t(`nav.section.${section}`)}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {items.map(({ value, labelKey, icon: Icon }) => (
                        <Button
                          key={value}
                          type="button"
                          variant="ghost"
                          aria-current={value === view ? 'page' : undefined}
                          className="justify-start gap-2.5 px-3 py-2 text-sm data-[current=page]:text-primary"
                          data-current={value === view ? 'page' : undefined}
                          onClick={() => requestView(value)}
                        >
                          <Icon className="h-4 w-4" aria-hidden />
                          {t(labelKey)}
                          {navCounts[value] ? (
                            <Badge
                              variant="secondary"
                              className="ml-auto font-mono tabular-nums"
                            >
                              {navCounts[value]}
                            </Badge>
                          ) : null}
                        </Button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {!anyNavMatch ? (
                <p className="px-1 py-2 text-sm text-muted-foreground">
                  {t('app.navNoMatch')}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex items-stretch justify-around pb-[env(safe-area-inset-bottom)]">
            {(['workspace', 'tasks', 'board', 'approvals'] as const).map(
              (value) => {
                const item = NAV.find((n) => n.value === value)!;
                const Icon = item.icon;
                return (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    aria-current={value === view ? 'page' : undefined}
                    className="h-14 flex-1 flex-col gap-1 rounded-none text-xs data-[current=page]:text-primary"
                    data-current={value === view ? 'page' : undefined}
                    onClick={() => requestView(value)}
                  >
                    <Icon className="size-5" aria-hidden />
                    {t(item.labelKey)}
                  </Button>
                );
              },
            )}
            <Button
              type="button"
              variant="ghost"
              aria-expanded={mobileMenuOpen}
              aria-controls="sg-mobile-nav-panel"
              className="h-14 flex-1 flex-col gap-1 rounded-none text-xs"
              onClick={() => setMobileMenuOpen((open) => !open)}
            >
              <Menu className="size-5" aria-hidden />
              {t('app.mobileMenu')}
            </Button>
          </div>
        </nav>
      </div>
    </TooltipProvider>
  );
}
