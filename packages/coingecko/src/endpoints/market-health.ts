/**
 * CoinGecko category & global `/coins/markets` loader for Market Health terminal:
 * - Fetches live `1h/24h/7d` performance, `ath_change_percentage`, `high_24h`, `low_24h`,
 *   market cap, volume, and validated `coin-images.coingecko.com` logos.
 * - Strictly in-memory TTL cache (5 min <= 24 h, bounded 32 entries), single-flight per key,
 *   never caches failures, never synthesizes missing fields.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const CATEGORY_MARKETS_TTL_MS = 5 * 60_000;
export const CATEGORY_MARKETS_MAX_ENTRIES = 32;

const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CATEGORY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface CategoryMarketsQuery {
  readonly category?: string;
  readonly perPage?: number;
}

export interface CategoryMarketCoin {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly marketCapUsd: number | null;
  readonly marketCapRank: number | null;
  readonly volume24hUsd: number | null;
  readonly high24hUsd: number | null;
  readonly low24hUsd: number | null;
  readonly athChangePct: number | null;
  readonly observedAt: UnixMs | null;
}

export type CategoryMarketsLoader = (
  query: CategoryMarketsQuery,
  priority: CgPriority,
) => Promise<CgResult<readonly CategoryMarketCoin[]>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function parseIsoMs(v: unknown): UnixMs | null {
  const raw = str(v);
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isSafeInteger(ms) && ms >= 0 ? unixMs(ms) : null;
}

export function isValidCategorySlug(slug: string): boolean {
  return CATEGORY_SLUG_RE.test(slug);
}

function clampPerPage(query: CategoryMarketsQuery): number {
  const fallback = query.category !== undefined ? 60 : 100;
  const raw = query.perPage ?? fallback;
  if (!Number.isInteger(raw)) return fallback;
  return Math.max(1, Math.min(250, raw));
}

export function categoryMarketsRequest(query: CategoryMarketsQuery): CgCallRequest {
  const perPage = clampPerPage(query);
  const params: Record<string, string> = {
    vs_currency: "usd",
    order: "market_cap_desc",
    per_page: String(perPage),
    page: "1",
    sparkline: "false",
    price_change_percentage: "1h,24h,7d",
  };
  if (query.category !== undefined) {
    params["category"] = query.category;
  }
  return {
    host: "coins",
    path: "/coins/markets",
    query: params,
    endpoint:
      query.category !== undefined
        ? `CG coins/markets ${query.category}`
        : "CG coins/markets global",
  };
}

/** Parses `/coins/markets` rows including `ath_change_percentage` and 24h range. */
export function parseCategoryMarkets(json: unknown): CategoryMarketCoin[] | null {
  if (!Array.isArray(json)) return null;
  const out: CategoryMarketCoin[] = [];
  for (const row of json) {
    const c = rec(row);
    const id = str(c?.["id"]);
    const symbol = str(c?.["symbol"]);
    const name = str(c?.["name"]);
    if (c === null || id === null || symbol === null || name === null) continue;
    const rawLogo = str(c["image"]);
    const logoUrl = rawLogo?.startsWith(CG_IMAGE_PREFIX) ? rawLogo : null;
    out.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      logoUrl,
      priceUsd: pos(c["current_price"]),
      change1hPct: num(c["price_change_percentage_1h_in_currency"]),
      change24hPct:
        num(c["price_change_percentage_24h_in_currency"]) ?? num(c["price_change_percentage_24h"]),
      change7dPct: num(c["price_change_percentage_7d_in_currency"]),
      marketCapUsd: nonNeg(c["market_cap"]),
      marketCapRank: pos(c["market_cap_rank"]),
      volume24hUsd: nonNeg(c["total_volume"]),
      high24hUsd: pos(c["high_24h"]),
      low24hUsd: pos(c["low_24h"]),
      athChangePct: num(c["ath_change_percentage"]),
      observedAt: parseIsoMs(c["last_updated"]),
    });
  }
  return out;
}

export function createCategoryMarketsLoader(call: CgCall, clock: Clock): CategoryMarketsLoader {
  const cache = createTtlCache<readonly CategoryMarketCoin[]>(clock, CATEGORY_MARKETS_MAX_ENTRIES);
  const flight = singleFlight<CgResult<readonly CategoryMarketCoin[]>>();

  return (query, priority) => {
    const category = query.category?.trim();
    if (category !== undefined && !isValidCategorySlug(category)) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const perPage = clampPerPage({ ...(category !== undefined ? { category } : {}), ...query });
    const normalized: CategoryMarketsQuery =
      category !== undefined ? { category, perPage } : { perPage };
    const key = `${category ?? "__global__"}:${perPage}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });

    return flight(key, async () => {
      const res = await call(categoryMarketsRequest(normalized), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseCategoryMarkets(res.json);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, CATEGORY_MARKETS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
