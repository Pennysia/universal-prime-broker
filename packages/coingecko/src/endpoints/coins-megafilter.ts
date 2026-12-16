/**
 * CoinGecko Analyst+ fundamental coin screener loader:
 * - `GET /coins/megafilter` (TTL 5 m; memory-only cache <= 24 h, single-flight dedup)
 * Supports filtering by category, market cap, 24h volume, FDV, 24h change, sort order and page.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const COINS_MEGAFILTER_TTL_MS = 5 * 60_000;
const CATEGORY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";
const MAX_COINS = 100;

export const COINS_MEGAFILTER_ORDERS = [
  "market_cap_desc",
  "market_cap_asc",
  "volume_desc",
  "volume_asc",
  "price_change_percentage_24h_desc",
  "price_change_percentage_24h_asc",
  "fdv_desc",
  "fdv_asc",
] as const;
export type CoinsMegafilterOrder = (typeof COINS_MEGAFILTER_ORDERS)[number];

const ORDER_SET: ReadonlySet<string> = new Set(COINS_MEGAFILTER_ORDERS);

export interface CoinsMegafilterParams {
  readonly category?: string;
  readonly marketCapUsdMin?: number;
  readonly marketCapUsdMax?: number;
  readonly volume24hUsdMin?: number;
  readonly fdvUsdMin?: number;
  readonly fdvUsdMax?: number;
  readonly priceChange24hMin?: number;
  readonly order?: CoinsMegafilterOrder;
  readonly page?: number;
  readonly perPage?: number;
}

export interface MegafilterCoin {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly marketCapRank: number | null;
  readonly fdvUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly change7dPct: number | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly athUsd: number | null;
  readonly athChangePct: number | null;
  readonly lastUpdated: UnixMs | null;
}

export interface CoinsMegafilterData {
  readonly coins: readonly MegafilterCoin[];
  readonly observedAt: UnixMs;
}

export type CoinsMegafilterLoader = (
  params?: CoinsMegafilterParams,
  priority?: CgPriority,
) => Promise<CgResult<CoinsMegafilterData>>;

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

function cgLogoUrl(v: unknown): string | null {
  const u = str(v);
  if (u === null) return null;
  return u.startsWith(CG_IMAGE_PREFIX) || u.startsWith(CG_ASSETS_PREFIX) ? u : null;
}

function parseIsoMs(v: unknown): UnixMs | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
}

function addNonNeg(out: Record<string, string>, key: string, value: number | undefined): boolean {
  if (value === undefined) return true;
  if (!Number.isFinite(value) || value < 0) return false;
  out[key] = String(Math.floor(value));
  return true;
}

/** Builds a validated `/coins/megafilter` request, or returns null when params are invalid. */
export function buildCoinsMegafilterRequest(
  params: CoinsMegafilterParams = {},
): CgCallRequest | null {
  const query: Record<string, string> = {
    vs_currency: "usd",
    price_change_percentage: "1h,24h,7d",
  };
  if (params.category !== undefined) {
    const slug = params.category.trim().toLowerCase();
    if (!CATEGORY_RE.test(slug)) return null;
    query["category"] = slug;
  }
  if (!addNonNeg(query, "market_cap_usd_min", params.marketCapUsdMin)) return null;
  if (!addNonNeg(query, "market_cap_usd_max", params.marketCapUsdMax)) return null;
  if (
    params.marketCapUsdMin !== undefined &&
    params.marketCapUsdMax !== undefined &&
    params.marketCapUsdMin > params.marketCapUsdMax
  ) {
    return null;
  }
  if (!addNonNeg(query, "volume_usd_min", params.volume24hUsdMin)) return null;
  if (!addNonNeg(query, "fdv_usd_min", params.fdvUsdMin)) return null;
  if (!addNonNeg(query, "fdv_usd_max", params.fdvUsdMax)) return null;
  if (
    params.fdvUsdMin !== undefined &&
    params.fdvUsdMax !== undefined &&
    params.fdvUsdMin > params.fdvUsdMax
  ) {
    return null;
  }
  if (params.priceChange24hMin !== undefined) {
    if (
      !Number.isFinite(params.priceChange24hMin) ||
      params.priceChange24hMin < -100 ||
      params.priceChange24hMin > 100_000
    ) {
      return null;
    }
    query["price_change_percentage_min"] = String(params.priceChange24hMin);
    query["price_change_percentage_duration"] = "24h";
  }
  const order = params.order ?? "market_cap_desc";
  if (!ORDER_SET.has(order)) return null;
  query["order"] = order;

  const page = params.page ?? 1;
  if (!Number.isInteger(page) || page < 1 || page > 10) return null;
  query["page"] = String(page);

  if (params.perPage !== undefined) {
    if (!Number.isInteger(params.perPage) || params.perPage < 1 || params.perPage > MAX_COINS) {
      return null;
    }
  }
  return {
    host: "coins",
    path: "/coins/megafilter",
    query,
    endpoint: "CG coins/megafilter",
  };
}

export function coinsMegafilterRequest(params: CoinsMegafilterParams = {}): CgCallRequest {
  const req = buildCoinsMegafilterRequest(params);
  if (req === null) throw new RangeError("coinsMegafilter: invalid filter parameters");
  return req;
}

function cacheKeyOf(req: CgCallRequest): string {
  return Object.entries(req.query)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/** Parses `/coins/megafilter` array or `{ data: [...] }` payload; null if malformed. */
export function parseCoinsMegafilter(
  json: unknown,
  observedAt: UnixMs,
): CoinsMegafilterData | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const coins: MegafilterCoin[] = [];
  for (const row of list) {
    if (coins.length >= MAX_COINS) break;
    const c = rec(row);
    const id = str(c?.["id"]);
    const symbol = str(c?.["symbol"]);
    const name = str(c?.["name"]);
    if (c === null || id === null || symbol === null || name === null) continue;
    const rank = pos(c["market_cap_rank"]);
    coins.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      logoUrl: cgLogoUrl(c["image"]),
      priceUsd: pos(c["current_price"]),
      marketCapUsd: nonNeg(c["market_cap"]),
      marketCapRank: rank !== null && Number.isInteger(rank) ? rank : null,
      fdvUsd: nonNeg(c["fully_diluted_valuation"]),
      volume24hUsd: nonNeg(c["total_volume"]),
      change1hPct: num(c["price_change_percentage_1h_in_currency"]),
      change24hPct:
        num(c["price_change_percentage_24h_in_currency"]) ?? num(c["price_change_percentage_24h"]),
      change7dPct: num(c["price_change_percentage_7d_in_currency"]),
      circulatingSupply: nonNeg(c["circulating_supply"]),
      totalSupply: nonNeg(c["total_supply"]),
      athUsd: pos(c["ath"]),
      athChangePct: num(c["ath_change_percentage"]),
      lastUpdated: parseIsoMs(c["last_updated"]),
    });
  }
  return { coins, observedAt };
}

export function createCoinsMegafilterLoader(call: CgCall, clock: Clock): CoinsMegafilterLoader {
  const cache = createTtlCache<CoinsMegafilterData>(clock, 64);
  const flight = singleFlight<CgResult<CoinsMegafilterData>>();
  const applyPerPage = (data: CoinsMegafilterData, perPage?: number): CoinsMegafilterData =>
    perPage !== undefined && data.coins.length > perPage
      ? { ...data, coins: data.coins.slice(0, perPage) }
      : data;
  return (params = {}, priority = "interactive") => {
    const req = buildCoinsMegafilterRequest(params);
    if (req === null) {
      return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
    }
    const key = cacheKeyOf(req);
    const hit = cache.get(key);
    if (hit !== undefined)
      return Promise.resolve({ ok: true, value: applyPerPage(hit, params.perPage) });
    return flight(key, async () => {
      const res = await call(req, priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseCoinsMegafilter(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(key, parsed, COINS_MEGAFILTER_TTL_MS);
      return { ok: true, value: parsed };
    }).then((res) => (res.ok ? { ok: true, value: applyPerPage(res.value, params.perPage) } : res));
  };
}
