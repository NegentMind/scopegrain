import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { getApiCache, setApiCache } from './useApi';

export interface PagedPage<T, M, Meta = unknown> {
  items: T[];
  malformed: M[];
  truncated: boolean;
  /** The directory scan itself was capped server-side (records beyond the
   * scan cap are unreachable by offset); distinct from has-next-page. */
  scanTruncated?: boolean;
  /** Opaque per-response metadata committed atomically with the items
   * (e.g. GraphFiles envelope in GraphView — review P2-2). */
  meta?: Meta;
}

export interface PagedState<T, M, Meta = unknown> {
  items: T[];
  malformed: M[];
  truncated: boolean;
  scanTruncated: boolean;
  meta: Meta | null;
  loading: boolean;
  loadingMore: boolean;
  /** True while a background revalidate (reload/poll) is in flight. */
  refreshing: boolean;
  /** True once any load has succeeded (even an empty page). Views use it
   * to tell "never loaded" (full-section ErrorBox) from "loaded empty,
   * reload failed" (empty state + inline error) — 405 P4. */
  hasLoaded: boolean;
  error: ApiError | Error | null;
  loadMore: () => void;
  reload: () => void;
}

// Accumulated multi-page snapshot persisted in the shared useApi SWR store
// (713): the whole loaded range as one JSON payload under the caller's
// `paged:`-namespaced cacheKey — the SAME Map/FIFO/invalidation as useApi,
// never a second cache system. A snapshot that fails to parse or validate
// is a cache miss, never a crash or a cross-query replay.
interface PagedCacheSnapshot<T, M, Meta> {
  pages: number;
  items: T[];
  malformed: M[];
  truncated: boolean;
  scanTruncated: boolean;
  meta: Meta | null;
}

function readPagedSnapshot<T, M, Meta>(
  cacheKey: string,
): PagedCacheSnapshot<T, M, Meta> | null {
  const raw = getApiCache(cacheKey);
  if (raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw) as PagedCacheSnapshot<T, M, Meta>;
    if (
      typeof parsed?.pages !== 'number' || parsed.pages < 1
      || !Array.isArray(parsed.items) || !Array.isArray(parsed.malformed)
      || typeof parsed.truncated !== 'boolean'
    ) return null;
    return {
      ...parsed,
      scanTruncated: parsed.scanTruncated === true,
      meta: parsed.meta ?? null,
    };
  } catch {
    return null;
  }
}

// Effective hydration identity (713 fix): cacheKey alone is NOT enough — a
// resetKey-only change must also invalidate a previous hydration, so the
// identity combines both. Views already embed their resetKey variables in
// cacheKey; this keeps generic callers correct when they do not.
function hydrationIdentity(
  cacheKey: string | undefined,
  resetKey: string,
): string | null {
  return cacheKey === undefined ? null : `${cacheKey}\u0000${resetKey}`;
}

function writePagedSnapshot<T, M, Meta>(
  cacheKey: string,
  snapshot: PagedCacheSnapshot<T, M, Meta>,
) {
  try {
    setApiCache(cacheKey, JSON.stringify(snapshot));
  } catch {
    // Non-serializable payload (should not happen for API JSON): skip the
    // cache write rather than break the list that just loaded fine.
  }
}

// Cumulative offset pagination for list views (BC-VI-007): fetches pages
// by server offset, dedupes by identity key, accumulates malformed across
// pages, and refetches every loaded page on the global api-reload event
// (supervised restart) or reload(). Changing resetKey restarts at page 0.
// fetchPage/getKey are read through refs synced after every render, so
// inline closures in views always see fresh captures.
export function usePagedList<T, M = unknown, Meta = unknown>({
  fetchPage,
  pageSize = 200,
  getKey,
  resetKey = '',
  cacheKey,
}: {
  fetchPage: (limit: number, offset: number) => Promise<PagedPage<T, M, Meta>>;
  pageSize?: number;
  getKey: (item: T) => string;
  resetKey?: string;
  // Opt-in SWR snapshot in the shared useApi store (713): must uniquely name
  // the query — include every resetKey variable (order/kind/archived…) and
  // use a `paged:` prefix so entries never collide with useApi payload keys.
  // With a hit, a remount replays every loaded page synchronously (no
  // skeleton) and then revalidates in the background — the page-0 refetch
  // is non-blocking and happens after the first render, never gating it;
  // reload()/sg:api-reload revalidate the same way. Omitting it preserves
  // the legacy no-cache behavior exactly.
  cacheKey?: string;
}): PagedState<T, M, Meta> {
  // Hydrate from the snapshot in the state initializers so the very first
  // render after a remount already shows the loaded pages — zero skeleton
  // frames, mirroring useApi's useState initializer replay.
  const [initialSnapshot] = useState<PagedCacheSnapshot<T, M, Meta> | null>(
    () => (cacheKey !== undefined ? readPagedSnapshot<T, M, Meta>(cacheKey) : null),
  );
  const [items, setItems] = useState<T[]>(() => initialSnapshot?.items ?? []);
  const [malformed, setMalformed] = useState<M[]>(() => initialSnapshot?.malformed ?? []);
  const [truncated, setTruncated] = useState(() => initialSnapshot?.truncated ?? false);
  const [scanTruncated, setScanTruncated] = useState(() => initialSnapshot?.scanTruncated ?? false);
  const [meta, setMeta] = useState<Meta | null>(() => initialSnapshot?.meta ?? null);
  const [loading, setLoading] = useState(() => initialSnapshot === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(() => initialSnapshot !== null);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const fetchRef = useRef(fetchPage);
  const getKeyRef = useRef(getKey);
  const keyRef = useRef(cacheKey);
  const resetKeyRef = useRef(resetKey);
  // Query generation (713 fix): bumped on every hydration / identity
  // change so an in-flight run from the previous key can neither commit
  // state nor persist its snapshot under the new key.
  const generationRef = useRef(0);
  const pagesRef = useRef(initialSnapshot?.pages ?? 1);
  const runRef = useRef(0);
  const truncatedRef = useRef(initialSnapshot?.truncated ?? false);
  const busyRef = useRef(false);
  const hasLoadedRef = useRef(initialSnapshot !== null);
  // Mirrors of the accumulated state so a successful loadRange can compute
  // the exact resulting snapshot to persist (replace and append alike).
  const itemsRef = useRef<T[]>(initialSnapshot?.items ?? []);
  const malformedRef = useRef<M[]>(initialSnapshot?.malformed ?? []);
  const metaRef = useRef<Meta | null>(initialSnapshot?.meta ?? null);
  const hydratedIdentityRef = useRef<string | null>(
    initialSnapshot !== null ? hydrationIdentity(cacheKey, resetKey) : null,
  );

  useEffect(() => {
    fetchRef.current = fetchPage;
    getKeyRef.current = getKey;
    keyRef.current = cacheKey;
    resetKeyRef.current = resetKey;
  });

  // Invalidate any in-flight run on unmount so late resolutions cannot
  // setState on an unmounted view.
  useEffect(() => () => {
    runRef.current += 1;
  }, []);

  const merge = (prev: T[], next: T[]): T[] => {
    const keyOf = getKeyRef.current;
    const seen = new Set(prev.map(keyOf));
    const out = [...prev];
    for (const item of next) {
      const key = keyOf(item);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  };

  // List endpoints rescan the whole store on every page and repeat the
  // full malformed list per page (listStoreDir/listUuidDirs), so the
  // accumulated malformed dedupes by value ACROSS pages. Duplicates
  // within a single page are preserved (e.g. two identical broken lines
  // in one response are two entries, review P3-1).
  const malformedKey = (m: M): string => {
    try { return JSON.stringify(m); } catch { return String(m); }
  };
  const appendMalformed = (prev: M[], pages: M[][]): M[] => {
    const out = [...prev];
    const seenEarlier = new Set(prev.map(malformedKey));
    for (const pageList of pages) {
      const pageKeys = new Set<string>();
      for (const m of pageList) {
        const key = malformedKey(m);
        if (!seenEarlier.has(key)) out.push(m);
        pageKeys.add(key);
      }
      for (const key of pageKeys) seenEarlier.add(key);
    }
    return out;
  };

  const loadRange = useCallback(async (fromPage: number, toPage: number,
      replace: boolean) => {
    const run = ++runRef.current;
    // Capture the query generation + identity this run belongs to (713
    // fix): if the key/resetKey changes while fetches are in flight, the
    // generation bump invalidates this run — it must neither commit state
    // for the new key nor persist its snapshot under the new cacheKey.
    const gen = generationRef.current;
    const runCacheKey = keyRef.current;
    const runResetKey = resetKeyRef.current;
    busyRef.current = true;
    if (replace && !hasLoadedRef.current) setLoading(true);
    else if (replace) setRefreshing(true);
    else setLoadingMore(true);
    let lastTruncated = truncatedRef.current;
    let lastScanTruncated = false;
    let lastMeta: Meta | undefined;
    let lastPageEmpty = false;
    try {
      const fetchedItems: T[] = [];
      const fetchedMalformedPages: M[][] = [];
      for (let p = fromPage; p <= toPage; p += 1) {
        const page = await fetchRef.current(pageSize, p * pageSize);
        if (run !== runRef.current) return;
        fetchedItems.push(...page.items);
        fetchedMalformedPages.push(page.malformed);
        lastTruncated = page.truncated;
        lastScanTruncated = page.scanTruncated === true;
        if (page.meta !== undefined) lastMeta = page.meta;
        lastPageEmpty = page.items.length === 0;
      }
      if (run !== runRef.current || gen !== generationRef.current) return;
      // Defensive guard: an empty page that still claims more pages would
      // loop forever requesting growing offsets (scan-cap truncation used
      // to look exactly like this). Treat it as exhausted; scanTruncated
      // still surfaces the honest cause.
      if (lastPageEmpty) lastTruncated = false;
      truncatedRef.current = lastTruncated;
      setTruncated(lastTruncated);
      setScanTruncated(lastScanTruncated);
      // Meta is committed atomically with the items; a page without meta
      // keeps the previously committed one (existing contract).
      const resultingMeta: Meta | null =
        lastMeta !== undefined ? lastMeta : metaRef.current;
      metaRef.current = resultingMeta;
      setMeta(resultingMeta);
      setError(null);
      hasLoadedRef.current = true;
      setHasLoaded(true);
      // Dedupe within the replacement too: sequential page fetches can
      // overlap when items are inserted between requests (review P1-3).
      const resultingItems = replace
        ? merge([], fetchedItems)
        : merge(itemsRef.current, fetchedItems);
      const resultingMalformed = replace
        ? appendMalformed([], fetchedMalformedPages)
        : appendMalformed(malformedRef.current, fetchedMalformedPages);
      itemsRef.current = resultingItems;
      malformedRef.current = resultingMalformed;
      setItems(resultingItems);
      setMalformed(resultingMalformed);
      pagesRef.current = toPage + 1;
      // Persist the accumulated range (713): every successful replace AND
      // append refreshes the shared-store snapshot, so a remount replays
      // exactly the pages the user had loaded — no more, no fewer. The
      // write goes under the key captured when this run STARTED and only
      // if its generation is still current — a stale run finishing after
      // a key switch can never persist under the new key.
      if (runCacheKey !== undefined && gen === generationRef.current) {
        writePagedSnapshot(runCacheKey, {
          pages: toPage + 1,
          items: resultingItems,
          malformed: resultingMalformed,
          truncated: lastTruncated,
          scanTruncated: lastScanTruncated,
          meta: resultingMeta,
        });
        hydratedIdentityRef.current = hydrationIdentity(runCacheKey, runResetKey);
      }
    } catch (e) {
      if (run !== runRef.current || gen !== generationRef.current) return;
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      if (run === runRef.current) {
        busyRef.current = false;
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize, resetKey]);

  const reload = useCallback(() => {
    void loadRange(0, Math.max(0, pagesRef.current - 1), true);
  }, [loadRange]);

  const loadMore = useCallback(() => {
    if (busyRef.current || !truncatedRef.current) return;
    void loadRange(pagesRef.current, pagesRef.current, false);
  }, [loadRange]);

  // Initial load + reset on resetKey/cacheKey change (713 fix):
  // - Identity is cacheKey+resetKey combined: a resetKey-only change is a
  //   new query identity and is never suppressed by a previous hydration.
  // - Every hydration/identity change bumps the generation (and run), so
  //   an in-flight run from the previous key is discarded wholesale —
  //   never committed, never persisted under the new key.
  // - A cache hit replays synchronously (mount: state initializers already
  //   did, this effect only revalidates; key switch: hydrate here in one
  //   commit) and then revalidates IN THE BACKGROUND — loadRange with
  //   hasLoaded already true sets refreshing, never loading, so the cached
  //   pages stay on screen; a failed revalidation keeps the snapshot and
  //   only declares the error. A miss keeps the legacy reset path.
  useEffect(() => {
    const identity = hydrationIdentity(cacheKey, resetKey);
    if (
      identity !== null
      && hydratedIdentityRef.current === identity
      && hasLoadedRef.current
    ) {
      // Mount replay already on screen: background revalidation.
      void loadRange(0, Math.max(0, pagesRef.current - 1), true);
      return;
    }
    generationRef.current += 1;
    runRef.current += 1;
    const snap = cacheKey !== undefined
      ? readPagedSnapshot<T, M, Meta>(cacheKey)
      : null;
    if (snap) {
      pagesRef.current = snap.pages;
      truncatedRef.current = snap.truncated;
      hasLoadedRef.current = true;
      itemsRef.current = snap.items;
      malformedRef.current = snap.malformed;
      metaRef.current = snap.meta;
      hydratedIdentityRef.current = identity;
      setItems(snap.items);
      setMalformed(snap.malformed);
      setTruncated(snap.truncated);
      setScanTruncated(snap.scanTruncated);
      setMeta(snap.meta);
      setHasLoaded(true);
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
      setError(null);
      void loadRange(0, Math.max(0, snap.pages - 1), true);
      return;
    }
    hydratedIdentityRef.current = null;
    pagesRef.current = 1;
    truncatedRef.current = false;
    hasLoadedRef.current = false;
    itemsRef.current = [];
    malformedRef.current = [];
    metaRef.current = null;
    setHasLoaded(false);
    setItems([]);
    setMalformed([]);
    setTruncated(false);
    setScanTruncated(false);
    setMeta(null);
    void loadRange(0, 0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, cacheKey]);

  // Supervised-restart revalidation, same contract as useApi.
  useEffect(() => {
    const onReload = () => reload();
    window.addEventListener('sg:api-reload', onReload);
    return () => window.removeEventListener('sg:api-reload', onReload);
  }, [reload]);

  return {
    items, malformed, truncated, scanTruncated, meta,
    loading, loadingMore, refreshing, hasLoaded, error, loadMore, reload,
  };
}
