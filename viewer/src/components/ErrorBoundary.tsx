import { Component, useCallback, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t, currentLocale, type Locale } from '@/lib/i18n';

interface Props {
  children: ReactNode;
  // Display name of the protected region (a nav label), used in the fallback.
  region?: string;
  // Locale is resolved by the owner and passed down so the class boundary
  // stays free of hook subscriptions. Optional for the root boundary in
  // main.tsx, which resolves the current locale itself.
  locale?: Locale;
  // Smaller fallback for panels/cards inside a view (BC-VD-001).
  compact?: boolean;
  // Root boundary: retry reloads the page instead of clearing state,
  // because the crashed subtree is the app shell itself.
  reloadOnRetry?: boolean;
}

interface State {
  error: Error | null;
  reloads: number;
}

function Fallback({
  error,
  region,
  locale,
  compact,
  root,
  retryDisabled,
  onRetry,
}: {
  error: Error;
  region?: string;
  locale: Locale;
  compact?: boolean;
  root?: boolean;
  retryDisabled?: boolean;
  onRetry: () => void;
}) {
  // Stable callback: an inline ref re-attaches on every render, which
  // would re-focus the alert on each parent re-render (poll/keystroke)
  // and steal focus from healthy sibling sections. Focus only when the
  // crash actually dropped focus to <body>.
  const boxRef = useCallback((el: HTMLDivElement | null) => {
    if (el && (document.activeElement === document.body
      || document.activeElement === null)) {
      el.focus({ preventScroll: true });
    }
  }, []);
  return (
    <div
      role="alert"
      tabIndex={-1}
      ref={boxRef}
      className={
        'flex flex-col items-center justify-center gap-4 rounded-lg border border-destructive/40 bg-destructive/5 text-center outline-none ' +
        (compact ? 'px-4 py-6' : 'px-6 py-12')
      }
    >
      <AlertTriangle className="size-8 text-destructive" aria-hidden />
      <div className="space-y-1">
        <h2 className="text-base font-semibold">
          {t(locale, root ? 'error.rootTitle' : 'error.title')}
        </h2>
        <p className="max-w-md text-sm text-muted-foreground">
          {root
            ? t(locale, 'error.rootDesc')
            : region
              ? t(locale, 'error.viewDescNamed').replace('{region}', region)
              : t(locale, 'error.viewDesc')}
        </p>
      </div>
      <details className="max-w-xl text-left">
        <summary className="cursor-pointer text-xs text-muted-foreground underline-offset-2 hover:underline">
          {t(locale, 'error.details')}
        </summary>
        <pre className="mt-2 max-h-40 overflow-auto rounded-md border bg-muted/50 p-3 text-xs whitespace-pre-wrap break-all">
          {error.message}
        </pre>
      </details>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={retryDisabled}
      >
        {t(locale, 'common.retry')}
      </Button>
    </div>
  );
}

// Reload attempts for the root boundary must survive the reload itself:
// the counter lives in sessionStorage with a sliding window, and resets
// after a sustained healthy mount. In-memory state alone resets to 0 on
// every real navigation, which made the cap unreachable (review P2).
const RELOAD_KEY = 'sg-root-reloads';
const RELOAD_WINDOW_MS = 60_000;
const RELOAD_CAP = 3;
const HEALTHY_RESET_MS = 10_000;

function readReloads(): number {
  try {
    const raw = sessionStorage.getItem(RELOAD_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { count?: unknown; firstAt?: unknown };
    if (typeof parsed.firstAt !== 'number'
      || Date.now() - parsed.firstAt > RELOAD_WINDOW_MS) {
      return 0;
    }
    return typeof parsed.count === 'number' ? parsed.count : 0;
  } catch {
    return 0;
  }
}

function recordReload(): number {
  try {
    const now = Date.now();
    let count = 1;
    let firstAt = now;
    const raw = sessionStorage.getItem(RELOAD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { count?: unknown; firstAt?: unknown };
      if (typeof parsed.firstAt === 'number'
        && now - parsed.firstAt <= RELOAD_WINDOW_MS
        && typeof parsed.count === 'number') {
        count = parsed.count + 1;
        firstAt = parsed.firstAt;
      }
    }
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ count, firstAt }));
    return count;
  } catch {
    return 1;
  }
}

function clearReloads() {
  try {
    sessionStorage.removeItem(RELOAD_KEY);
  } catch {
    // storage unavailable — the cap simply stays in-memory for this mount
  }
}

// Render-crash isolation: a faulting view swaps to an accessible fallback
// instead of unmounting the whole shell. Remounting the boundary (the owner
// keys it by the active view) or pressing Retry clears the error state.
export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    error: null,
    reloads: this.props.reloadOnRetry ? readReloads() : 0,
  };
  private healthyTimer: number | undefined;

  static getDerivedStateFromError(error: Error): Pick<State, 'error'> {
    return { error };
  }

  componentDidMount() {
    if (!this.props.reloadOnRetry || this.state.error) return;
    // A sustained healthy mount forgives past reload attempts, in
    // storage and in this instance's state alike.
    this.healthyTimer = window.setTimeout(() => {
      clearReloads();
      if (this.state.reloads > 0) this.setState({ reloads: 0 });
    }, HEALTHY_RESET_MS);
  }

  componentWillUnmount() {
    if (this.healthyTimer !== undefined) {
      window.clearTimeout(this.healthyTimer);
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[viewer] render crash', this.props.region ?? '', error, info);
  }

  private retry = () => {
    if (this.props.reloadOnRetry) {
      if (this.state.reloads >= RELOAD_CAP) return;
      const count = recordReload();
      this.setState({ reloads: count }, () => {
        if (count <= RELOAD_CAP) window.location.reload();
      });
      return;
    }
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (error) {
      return (
        <Fallback
          error={error}
          region={this.props.region}
          locale={this.props.locale ?? currentLocale()}
          compact={this.props.compact}
          root={this.props.reloadOnRetry === true}
          retryDisabled={this.props.reloadOnRetry === true
            && this.state.reloads >= RELOAD_CAP}
          onRetry={this.retry}
        />
      );
    }
    return this.props.children;
  }
}
