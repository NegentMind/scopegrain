import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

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
}: {
  fetchPage: (limit: number, offset: number) => Promise<PagedPage<T, M, Meta>>;
  pageSize?: number;
  getKey: (item: T) => string;
  resetKey?: string;
}): PagedState<T, M, Meta> {
  const [items, setItems] = useState<T[]>([]);
  const [malformed, setMalformed] = useState<M[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [scanTruncated, setScanTruncated] = useState(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const fetchRef = useRef(fetchPage);
  const getKeyRef = useRef(getKey);
  const pagesRef = useRef(1);
  const runRef = useRef(0);
  const truncatedRef = useRef(false);
  const busyRef = useRef(false);
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    fetchRef.current = fetchPage;
    getKeyRef.current = getKey;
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
      if (run !== runRef.current) return;
      // Defensive guard: an empty page that still claims more pages would
      // loop forever requesting growing offsets (scan-cap truncation used
      // to look exactly like this). Treat it as exhausted; scanTruncated
      // still surfaces the honest cause.
      if (lastPageEmpty) lastTruncated = false;
      truncatedRef.current = lastTruncated;
      setTruncated(lastTruncated);
      setScanTruncated(lastScanTruncated);
      if (lastMeta !== undefined) setMeta(lastMeta);
      setError(null);
      hasLoadedRef.current = true;
      setHasLoaded(true);
      if (replace) {
        // Dedupe within the replacement too: sequential page fetches can
        // overlap when items are inserted between requests (review P1-3).
        setItems(merge([], fetchedItems));
        setMalformed(appendMalformed([], fetchedMalformedPages));
      } else {
        setItems((prev) => merge(prev, fetchedItems));
        setMalformed((prev) => appendMalformed(prev, fetchedMalformedPages));
      }
      pagesRef.current = toPage + 1;
    } catch (e) {
      if (run !== runRef.current) return;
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

  // Initial load + reset on resetKey change.
  useEffect(() => {
    pagesRef.current = 1;
    truncatedRef.current = false;
    hasLoadedRef.current = false;
    setHasLoaded(false);
    setItems([]);
    setMalformed([]);
    setTruncated(false);
    setScanTruncated(false);
    setMeta(null);
    void loadRange(0, 0, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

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
