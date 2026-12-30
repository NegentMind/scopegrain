import { useCallback, useRef } from 'react';
import { api, ApiError } from './api';

// The write token is minted per server start. A manual `view` restart (the
// health watcher reloads APIs without remounting views) rotates it, so a
// token cached forever makes every later PUT fail 403 WRITE_TOKEN_INVALID.
// 878 (W-05): on that exact error, drop the cached token, fetch a fresh one
// and retry the operation ONCE. Any other error propagates unchanged.
export function isWriteTokenInvalid(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'WRITE_TOKEN_INVALID';
}

export function useWriteToken() {
  const tokenRef = useRef<string | null>(null);

  const fetchToken = useCallback(async () => {
    tokenRef.current = (await api.writeToken()).writeToken;
    return tokenRef.current;
  }, []);

  const ensureToken = useCallback(async () => {
    if (tokenRef.current === null) return fetchToken();
    return tokenRef.current;
  }, [fetchToken]);

  const runWithToken = useCallback(async <T,>(
    fn: (token: string) => Promise<T>,
  ): Promise<T> => {
    const token = await ensureToken();
    try {
      return await fn(token);
    } catch (error) {
      if (!isWriteTokenInvalid(error)) throw error;
      tokenRef.current = null;
      const fresh = await fetchToken();
      return fn(fresh);
    }
  }, [ensureToken, fetchToken]);

  return { ensureToken, runWithToken };
}
