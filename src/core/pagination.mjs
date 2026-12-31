// SPDX-License-Identifier: Apache-2.0
// Cursor pagination shared by listing surfaces (MCP tools and the CLI).
import { err } from './errors.mjs';

export const DEFAULT_PAGE = 100;

// `cursor` is an opaque offset string returned as `nextCursor` by the
// previous page; `limit` bounds the page. Invalid input fails closed instead
// of silently returning the first page again. A cursor at or beyond the end
// is not an error: it yields an empty page with nextCursor null (a stale
// offset after deletions must not resurrect earlier items).
/**
 * @template T
 * @param {T[]} items
 * @param {{ limit?: number, cursor?: string, defaultLimit?: number }} [options]
 * @returns {{ page: T[], nextCursor: string | null }}
 */
export function paginate(items, { limit, cursor, defaultLimit } = {}) {
  const lim = limit ?? defaultLimit ?? DEFAULT_PAGE;
  if (!Number.isSafeInteger(lim) || lim < 1) {
    throw err('INVALID_ARGS', 'limit must be a positive integer');
  }
  let offset = 0;
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^\d+$/.test(cursor)) {
      throw err('INVALID_ARGS', 'cursor must be a non-negative integer string');
    }
    offset = Number(cursor);
    // Digits alone are not an offset: Number() silently rounds past 2^53 and
    // the caller would get an empty page instead of knowing the cursor is
    // unusable.
    if (!Number.isSafeInteger(offset)) {
      throw err('INVALID_ARGS', 'cursor must be a safe integer offset');
    }
  }
  const page = items.slice(offset, offset + lim);
  const next = offset + lim < items.length ? String(offset + lim) : null;
  return { page, nextCursor: next };
}
