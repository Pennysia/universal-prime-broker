import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

/**
 * Recently searched and recently viewed tokens stored in browser localStorage as mint lists,
 * newest first. Fails silently to empty arrays when storage is unavailable.
 */
export type RecentKind = "searched" | "viewed";

export const RECENT_KEYS: Readonly<Record<RecentKind, string>> = {
  searched: "pennysia.recent.searched.v1",
  viewed: "pennysia.recent.viewed.v1",
};

/** Maximum recent tokens kept and displayed per list. */
export const MAX_RECENT = 5;

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Parses a stored JSON mint list into unique valid mints (at most MAX_RECENT). */
export function parseRecent(raw: string | null): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item === "string" && MINT.test(item) && !out.includes(item)) {
      out.push(item);
    }
    if (out.length >= MAX_RECENT) break;
  }
  return out;
}

/** Moves or inserts `mint` at the front of `list`, capped at MAX_RECENT. */
export function withFirst(list: readonly string[], mint: string): string[] {
  return [mint, ...list.filter((entry) => entry !== mint)].slice(0, MAX_RECENT);
}

export function readRecent(kind: RecentKind): string[] {
  if (typeof window === "undefined") return [];
  try {
    return parseRecent(window.localStorage.getItem(RECENT_KEYS[kind]));
  } catch {
    return [];
  }
}

export function pushRecent(kind: RecentKind, mint: string): void {
  if (typeof window === "undefined" || !MINT.test(mint)) return;
  try {
    const next = withFirst(readRecent(kind), mint);
    window.localStorage.setItem(RECENT_KEYS[kind], JSON.stringify(next));
  } catch {
    // Storage unavailable or quota exceeded; skip persistence cleanly.
  }
}

export function clearRecent(kind: RecentKind): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RECENT_KEYS[kind]);
  } catch {
    // Storage unavailable; nothing to clear.
  }
}

const TOKEN_BY_KEY = new Map<string, (typeof REVIEWED_TOKENS)[number]>(
  REVIEWED_TOKENS.flatMap((token) => [
    [token.mint, token],
    [token.symbol.toLowerCase(), token],
  ]),
);

/** Records a `/t/<symbol-or-mint>` visit in recent history when it resolves to a valid mint. */
export function recordVisitedTokenPath(pathname: string | null): void {
  if (!pathname) return;
  const match = /^\/t\/([^/]+)/.exec(pathname);
  if (!match?.[1]) return;
  try {
    const key = decodeURIComponent(match[1]);
    const token = TOKEN_BY_KEY.get(key) ?? TOKEN_BY_KEY.get(key.toLowerCase());
    if (token) pushRecent("viewed", token.mint);
    else if (MINT.test(key)) pushRecent("viewed", key);
  } catch {
    // Ignore malformed URI segment.
  }
}
