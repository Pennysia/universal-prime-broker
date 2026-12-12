"use client";

/**
 * Client-safe localStorage watchlist store (`upb.bookmarks`) synced across components and tabs
 * through `useSyncExternalStore` and a custom window event.
 */

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useCallback, useSyncExternalStore } from "react";

export const BOOKMARKS_KEY = "upb.bookmarks";
export const BOOKMARKS_EVENT = "upb:bookmarks";

export const DEFAULT_WATCHLIST_SYMBOLS = ["SOL", "ETH", "cbBTC", "JUP", "BONK"] as const;

const MINT_BY_SYMBOL = new Map<string, string>(
  REVIEWED_TOKENS.map((token) => [token.symbol, token.mint]),
);

export const DEFAULT_WATCHLIST_MINTS: readonly string[] = Object.freeze(
  DEFAULT_WATCHLIST_SYMBOLS.flatMap((symbol) => {
    const mint = MINT_BY_SYMBOL.get(symbol);
    return mint === undefined ? [] : [mint];
  }),
);

const DEFAULT_SET: ReadonlySet<string> = new Set(DEFAULT_WATCHLIST_MINTS);
const EMPTY_SET: ReadonlySet<string> = new Set();

const UNINITIALIZED = Symbol("bookmarks-uninitialized");
let cachedRaw: string | null | typeof UNINITIALIZED = UNINITIALIZED;
let cachedSet: ReadonlySet<string> = DEFAULT_SET;

function parseRaw(raw: string | null): ReadonlySet<string> {
  if (raw === null) return DEFAULT_SET;
  if (raw === "") return EMPTY_SET;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_SET;
    const valid = parsed.filter((item): item is string => typeof item === "string" && item !== "");
    return valid.length > 0 ? new Set(valid) : EMPTY_SET;
  } catch {
    return EMPTY_SET;
  }
}

function getSnapshot(): ReadonlySet<string> {
  if (typeof window === "undefined") return DEFAULT_SET;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(BOOKMARKS_KEY);
  } catch {
    return DEFAULT_SET;
  }
  if (raw === cachedRaw) return cachedSet;
  cachedRaw = raw;
  cachedSet = parseRaw(raw);
  return cachedSet;
}

function getServerSnapshot(): ReadonlySet<string> {
  return DEFAULT_SET;
}

function subscribe(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === BOOKMARKS_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(BOOKMARKS_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BOOKMARKS_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reads the current bookmarked mints from localStorage (defaults to 5 seeded tokens when unset or on the server). */
export function readBookmarks(): ReadonlySet<string> {
  return getSnapshot();
}

/** Toggles a token mint in the localStorage watchlist and notifies all subscribers. */
export function toggleBookmark(mint: string): void {
  if (typeof window === "undefined" || mint === "") return;
  const next = new Set(getSnapshot());
  if (next.has(mint)) {
    next.delete(mint);
  } else {
    next.add(mint);
  }
  const serialized = JSON.stringify(Array.from(next));
  try {
    window.localStorage.setItem(BOOKMARKS_KEY, serialized);
  } catch {
    // Storage full or blocked; keep in-memory snapshot in sync for this session.
  }
  cachedRaw = serialized;
  cachedSet = next.size > 0 ? next : EMPTY_SET;
  window.dispatchEvent(new Event(BOOKMARKS_EVENT));
}

export interface BookmarksState {
  readonly ids: ReadonlySet<string>;
  has(mint: string): boolean;
  toggle(mint: string): void;
}

/** Subscribes to the persistent token watchlist in localStorage. */
export function useBookmarks(): BookmarksState {
  const ids = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const has = useCallback((mint: string) => ids.has(mint), [ids]);
  const toggle = useCallback((mint: string) => toggleBookmark(mint), []);
  return { ids, has, toggle };
}
