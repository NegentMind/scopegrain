import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  /** True while a background revalidate is in flight (data stays visible). */
  refreshing: boolean;
  error: ApiError | Error | null;
  reload: () => void;
}

// Module-level stale-while-revalidate store: survives view switches and
// remounts (TabsContent unmounts), so a remount replays the last payload
// instantly and revalidates in the background instead of flashing a
// skeleton. Entries are JSON snapshots — the same dedup marker the hook
// already used — capped FIFO so a long session stays bounded.
const SWR_CAP = 150;
const swrCache = new Map<string, string>();
// Shared-query coalescing (872): mounted hooks register their key. When a
// second component mounts the SAME key while another subscriber already
// holds (or is fetching) the payload - App shell + view, DaySummary +
// DomainsView, lazy view chunk settling after the shell hook - it replays
// the shared cache/joins the in-flight promise instead of firing a
// duplicate GET. On a standalone remount (no subscriber left) the hook
// still revalidates as before.
const subscribers = new Map<string, number>();
// In-flight requests keyed by SWR key: two components mounting the same
// query concurrently share ONE promise instead of duplicating the GET.
const inflight = new Map<string, Promise<unknown>>();
const RELOAD_EVENT = 'sg:api-reload';

export function reloadAllApis() {
  window.dispatchEvent(new Event(RELOAD_EVENT));
}

/** Test seam: drop every cached payload. */
export function clearApiCache() {
  swrCache.clear();
  inflight.clear();
}

function sharedFetch<T>(
  key: string | undefined,
  fetcher: () => Promise<T>,
): Promise<T> {
  if (key === undefined) return Promise.resolve().then(fetcher);
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing !== undefined) return existing;
  const p = Promise.resolve().then(fetcher);
  inflight.set(key, p);
  const done = () => {
    if (inflight.get(key) === p) inflight.delete(key);
  };
  p.then(done, done);
  return p;
}

function swrSet(key: string, json: string) {
  if (swrCache.size >= SWR_CAP && !swrCache.has(key)) {
    const oldest = swrCache.keys().next().value;
    if (oldest !== undefined) swrCache.delete(oldest);
  }
  swrCache.set(key, json);
}

// Shared-store accessors (713): the ONE cache system in the repo. Any hook
// that opts into SWR (useApi today, usePagedList via `cacheKey`) reads and
// writes through these accessors over the same Map above — never a second
// Map. Keys are caller-owned namespaces: usePagedList entries use a
// `paged:` prefix so they can never collide with a useApi payload key
// (e.g. WorkspaceDomainGrid's 'plans'/'sessions') sharing this store, and
// `clearApiCache()` drops every entry, paged included. Values are JSON
// snapshots (FIFO-capped at SWR_CAP, no TTL — invalidation stays
// `sg:api-reload` / reload(), exactly as before).
export function getApiCache(key: string): string | undefined {
  return swrCache.get(key);
}

export function setApiCache(key: string, json: string) {
  swrSet(key, json);
}

// Minimal fetch hook: loading/error/empty handling stays in the views.
// `deps` re-triggers the request (e.g. selected artifact kind); every value
// captured by the fetcher closure must be listed there or the view keeps
// showing the previous params' payload.
// `key` opts into the SWR cache: it must uniquely name the request
// (include every dep — `artifact-doc:${kind}:${name}`), or a different
// params set would replay the wrong payload.
// reload() is a silent revalidate: existing data stays on screen, the result
// is only committed when it structurally changed, and a background failure
// keeps the stale payload instead of blanking the panel. A deps change is
// NOT silent: the previous payload is dropped up front so it is never
// attributed to the new params, and a failure surfaces as an error.
export function useApi<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[] = [],
  key?: string,
): ApiState<T> {
  // Initialize from the SWR snapshot so a remount replays instantly —
  // zero skeleton frames, not just fewer. The effect still revalidates.
  const [data, setData] = useState<T | null>(() => {
    const cached = key !== undefined ? swrCache.get(key) : undefined;
    return cached !== undefined ? (JSON.parse(cached) as T) : null;
  });
  const [loading, setLoading] = useState(
    () => !(key !== undefined && swrCache.has(key)));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [tick, setTick] = useState(0);
  const silent = useRef(false);
  const lastJson = useRef<string | null>(
    key !== undefined ? (swrCache.get(key) ?? null) : null);

  const reload = useCallback(() => {
    silent.current = true;
    setTick((t) => t + 1);
  }, []);

  // Register this mounted hook as a subscriber of its shared key (872).
  // Declared before the fetch effect so the count is current when the
  // fetch effect decides whether another subscriber already owns it.
  useEffect(() => {
    if (key === undefined) return;
    subscribers.set(key, (subscribers.get(key) ?? 0) + 1);
    return () => {
      const left = (subscribers.get(key) ?? 1) - 1;
      if (left > 0) subscribers.set(key, left);
      else subscribers.delete(key);
    };
  }, [key]);

  // A supervised API restart (or a manual `view` respawn) makes cached
  // payloads potentially stale - the App health watcher fires this event
  // and every mounted query revalidates without a page reload.
  useEffect(() => {
    const onReload = () => reload();
    window.addEventListener(RELOAD_EVENT, onReload);
    return () => window.removeEventListener(RELOAD_EVENT, onReload);
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    const isSilent = silent.current;
    silent.current = false;
    if (isSilent && lastJson.current !== null) {
      setRefreshing(true);
    } else {
      // Mount or deps change: replay the cached payload under this key
      // when present — same JSON marker, so a no-change revalidation
      // costs zero renders and the panel never flashes a skeleton.
      const cached = key !== undefined ? swrCache.get(key) : undefined;
      lastJson.current = cached ?? null;
      if (cached !== undefined) {
        setData(JSON.parse(cached) as T);
        setLoading(false);
        setRefreshing(true);
        setError(null);
      } else {
        setData(null);
        setLoading(true);
        setError(null);
      }
    }
    // Shared query (872): when another mounted subscriber already owns
    // this key and its payload is cached (with no revalidation in flight),
    // replay it without a second network call. Silent reloads/polls always
    // bypass this; a standalone remount has no other subscriber and still
    // revalidates.
    const sharedByAnother = key !== undefined
      && (subscribers.get(key) ?? 0) > 1
      && swrCache.has(key)
      && !inflight.has(key);
    if (!isSilent && sharedByAnother) {
      setLoading(false);
      setRefreshing(false);
      setError(null);
      return () => {
        cancelled = true;
      };
    }
    sharedFetch(key, fetcher)
      .then((d) => {
        if (cancelled) return;
        const json = JSON.stringify(d);
        if (json !== lastJson.current) {
          lastJson.current = json;
          setData(d);
        }
        if (key !== undefined) swrSet(key, json);
        setError(null);
        setLoading(false);
        setRefreshing(false);
      })
      .catch((e) => {
        if (cancelled) return;
        // A failed background poll keeps the stale data on screen; only a
        // failure with nothing to show surfaces an error.
        if (lastJson.current === null) {
          setError(e instanceof Error ? e : new Error(String(e)));
        }
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { data, loading, refreshing, error, reload };
}
