import { type EnrichedToken, formatUsd } from "../../../lib/market/catalog";
import { tokenPath } from "../../../lib/providers/catalog";
import { formatDecimalUsd } from "../../markets/markets-model";

export type SearchFeed = "trending" | "hot" | "gainers" | "losers" | "new";

export const SEARCH_FEED_TABS: readonly { readonly feed: SearchFeed; readonly label: string }[] = [
  { feed: "trending", label: "Trending" },
  { feed: "hot", label: "Hot" },
  { feed: "gainers", label: "Top Gainers" },
  { feed: "losers", label: "Top Losers" },
  { feed: "new", label: "Newly Listed" },
];

export const CARDS_PER_FEED = 8;
export const NEW_TOKENS_CACHE_TTL_MS = 60_000;
export const NEW_TOKENS_ENDPOINT = "/api/v1/new-tokens?filter=all";

export interface SearchNewToken {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | string | null;
  readonly holders: number | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly dex: string | null;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function compareNullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Selects and sorts up to `limit` reviewed tokens for a non-New search discovery tab. */
export function selectFeedCards(
  tokens: readonly EnrichedToken[],
  feed: Exclude<SearchFeed, "new">,
  limit = CARDS_PER_FEED,
): EnrichedToken[] {
  const list =
    feed === "gainers" || feed === "losers"
      ? tokens.filter((t) => t.category !== "stable")
      : [...tokens];

  if (feed === "trending") {
    list.sort(
      (a, b) =>
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        compareNullableDesc(a.marketCapUsd, b.marketCapUsd),
    );
  } else if (feed === "hot") {
    list.sort(
      (a, b) =>
        compareNullableDesc(a.marketCapUsd, b.marketCapUsd) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd),
    );
  } else if (feed === "gainers") {
    list.sort(
      (a, b) =>
        compareNullableDesc(a.change24hPct, b.change24hPct) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd),
    );
  } else {
    list.sort(
      (a, b) =>
        compareNullableAsc(a.change24hPct, b.change24hPct) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd),
    );
  }
  return list.slice(0, limit);
}

/** Formats a new-token USD price (number or decimal string) without JS float coercions. */
export function formatSearchNewPrice(price: number | string | null): string {
  if (typeof price === "number") return formatUsd(price);
  if (typeof price === "string") return formatDecimalUsd(price);
  return "—";
}

/** Resolves the token detail href for a newly discovered token (reviewed symbol or raw mint). */
export function resolveNewTokenHref(
  token: SearchNewToken,
  reviewedByMint: ReadonlyMap<string, EnrichedToken>,
): string {
  const reviewed = reviewedByMint.get(token.mint);
  return reviewed ? tokenPath(reviewed.symbol) : `/t/${encodeURIComponent(token.mint)}`;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function parsePriceUsd(value: unknown): number | string | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return null;
}

function parseNewToken(raw: unknown): SearchNewToken | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const mint = nonEmptyStringOrNull(row["mint"]);
  const symbol = nonEmptyStringOrNull(row["symbol"]);
  const name = nonEmptyStringOrNull(row["name"]);
  if (mint === null || symbol === null || name === null) return null;
  return {
    mint,
    symbol,
    name,
    logoUrl: nonEmptyStringOrNull(row["logoUrl"]),
    priceUsd: parsePriceUsd(row["priceUsd"]),
    holders: finiteOrNull(row["holders"]),
    liquidityUsd: finiteOrNull(row["liquidityUsd"]),
    volume24hUsd: finiteOrNull(row["volume24hUsd"]),
    dex: nonEmptyStringOrNull(row["dex"]),
  };
}

/** Defensively parses `/api/v1/new-tokens` responses, dropping malformed rows. */
export function parseNewTokensResponse(raw: unknown): readonly SearchNewToken[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as Record<string, unknown>)["tokens"];
  if (!Array.isArray(list)) return null;
  const parsed: SearchNewToken[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const token = parseNewToken(item);
    if (token !== null && !seen.has(token.mint)) {
      seen.add(token.mint);
      parsed.push(token);
    }
  }
  return parsed;
}

interface NewTokensCacheEntry {
  readonly tokens: readonly SearchNewToken[];
  readonly fetchedAt: number;
}

let cached: NewTokensCacheEntry | null = null;
let inflight: Promise<readonly SearchNewToken[] | null> | null = null;

export interface LoadSearchNewTokensOptions {
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
}

/**
 * Lazily fetches `/api/v1/new-tokens?filter=all` on search open or `New` tab click and caches it
 * in module memory for 60 seconds. Deduplicates concurrent calls and fails closed on errors.
 */
export async function loadSearchNewTokens(
  options: LoadSearchNewTokensOptions = {},
): Promise<readonly SearchNewToken[] | null> {
  const now = options.now ?? (() => Date.now());
  if (cached !== null && now() - cached.fetchedAt < NEW_TOKENS_CACHE_TTL_MS) {
    return cached.tokens;
  }
  if (inflight !== null) return inflight;

  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const request = (async (): Promise<readonly SearchNewToken[] | null> => {
    try {
      const response = await fetchFn(NEW_TOKENS_ENDPOINT, {
        headers: { accept: "application/json" },
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!response.ok) return cached?.tokens ?? null;
      const body: unknown = await response.json();
      const parsed = parseNewTokensResponse(body);
      if (parsed === null) return cached?.tokens ?? null;
      cached = { tokens: parsed, fetchedAt: now() };
      return parsed;
    } catch {
      return cached?.tokens ?? null;
    } finally {
      inflight = null;
    }
  })();

  inflight = request;
  return request;
}

/** Clears the module-level new-tokens cache (used in unit tests). */
export function resetSearchNewTokensCache(): void {
  cached = null;
  inflight = null;
}
