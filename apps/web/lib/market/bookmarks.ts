"use client";

/**
 * Client-safe localStorage watchlist store (`upb.bookmarks`) synced across components and tabs
 * through `useSyncExternalStore` and a custom window event.
 */

import { base58Encode } from "@upb/core/model/base58";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { useCallback, useSyncExternalStore } from "react";
import type { WalletSigner } from "../wallet/signing";

export const BOOKMARKS_KEY = "upb.bookmarks";
export const BOOKMARKS_EVENT = "upb:bookmarks";

export const DEFAULT_WATCHLIST_SYMBOLS = ["SOL", "USDT", "cbBTC"] as const;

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

/** Reads the current bookmarked mints from localStorage (defaults to 3 seeded tokens when unset or on the server). */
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

/** Replaces the localStorage watchlist with a synced list of Solana mints and notifies subscribers. */
export function replaceBookmarks(mints: readonly string[]): void {
  if (typeof window === "undefined") return;
  const clean = [...new Set(mints.filter((m) => typeof m === "string" && m.trim() !== ""))];
  const serialized = JSON.stringify(clean);
  try {
    window.localStorage.setItem(BOOKMARKS_KEY, serialized);
  } catch {
    // Storage full or blocked.
  }
  cachedRaw = serialized;
  cachedSet = clean.length > 0 ? new Set(clean) : EMPTY_SET;
  window.dispatchEvent(new Event(BOOKMARKS_EVENT));
}

/** Returns the current localStorage bookmark mint list (including non-reviewed tokens). */
export function readBookmarkMints(): readonly string[] {
  return Array.from(getSnapshot());
}

/** Loads a previously synced cross-device watchlist and merges it without wiping local edits. */
export async function hydrateWalletWatchlist(
  wallet: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res = await fetchFn(`/api/v1/account/watchlist/${encodeURIComponent(wallet)}`, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { mints?: readonly string[] | null };
    if (Array.isArray(body.mints)) {
      const merged = [...new Set([...Array.from(getSnapshot()), ...body.mints])];
      replaceBookmarks(merged);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Signs and syncs the current local watchlist to the server for cross-device persistence. */
export async function syncWalletWatchlist(
  signer: WalletSigner,
  mints: readonly string[],
  fetchFn: typeof fetch = fetch,
): Promise<{ readonly ok: boolean; readonly error: string | null }> {
  if (typeof signer.signMessage !== "function") {
    return { ok: false, error: "Wallet does not support message signing." };
  }
  const clean = [...new Set(mints.filter((m) => m.trim() !== ""))].slice(0, 100);
  const timestampMs = Date.now();
  const payload = new TextEncoder().encode(
    `pennysia:watchlist:${signer.address}:${timestampMs}:${clean.join(",")}`,
  );
  try {
    const sig = await signer.signMessage(payload);
    const res = await fetchFn(`/api/v1/account/watchlist/${encodeURIComponent(signer.address)}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ mints: clean, timestampMs, signature: base58Encode(sig) }),
    });
    if (!res.ok) return { ok: false, error: `Sync failed (HTTP ${res.status})` };
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Sync cancelled." };
  }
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
