/**
 * CoinGecko macro & market-mover intelligence loaders:
 * - `/global` (TTL 3m)
 * - `/global/decentralized_finance_defi` (TTL 5m)
 * - `/search/trending` (TTL 5m)
 * - `/coins/top_gainers_losers` (TTL 3m)
 * Memory-only TTL cache (<= 24 h), single-flight per endpoint; failures are never cached.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const GLOBAL_TTL_MS = 3 * 60_000;
export const DEFI_TTL_MS = 5 * 60_000;
export const TRENDING_TTL_MS = 5 * 60_000;
export const MOVERS_TTL_MS = 3 * 60_000;

const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";

export interface GlobalMarketData {
  readonly totalMarketCapUsd: number | null;
  readonly totalVolume24hUsd: number | null;
  readonly marketCapChange24hPct: number | null;
  readonly btcDominancePct: number | null;
  readonly ethDominancePct: number | null;
  readonly solDominancePct: number | null;
  readonly activeCryptocurrencies: number | null;
  readonly marketsCount: number | null;
  readonly observedAt: UnixMs;
}

export interface DefiMarketData {
  readonly defiMarketCapUsd: number | null;
  readonly tradingVolume24hUsd: number | null;
  readonly defiDominancePct: number | null;
  readonly topCoinName: string | null;
  readonly observedAt: UnixMs;
}

export interface TrendingCoin {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly marketCapRank: number | null;
}

export interface TrendingCategory {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
}

export interface TrendingData {
  readonly coins: readonly TrendingCoin[];
  readonly categories: readonly TrendingCategory[];
  readonly observedAt: UnixMs;
}

export interface MarketMover {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
  readonly marketCapRank: number | null;
}

export interface TopMoversData {
  readonly gainers: readonly MarketMover[];
  readonly losers: readonly MarketMover[];
  readonly observedAt: UnixMs;
}

export type GlobalLoader = (priority: CgPriority) => Promise<CgResult<GlobalMarketData>>;
export type DefiLoader = (priority: CgPriority) => Promise<CgResult<DefiMarketData>>;
export type TrendingLoader = (priority: CgPriority) => Promise<CgResult<TrendingData>>;
export type TopMoversLoader = (priority: CgPriority) => Promise<CgResult<TopMoversData>>;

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

const cgLogo = (v: unknown): string | null => {
  const u = str(v);
  return u?.startsWith(CG_IMAGE_PREFIX) ? u : null;
};

export const globalRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/global",
  query: {},
  endpoint: "CG global",
});

export const defiRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/global/decentralized_finance_defi",
  query: {},
  endpoint: "CG global/defi",
});

export const trendingRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/search/trending",
  query: {},
  endpoint: "CG search/trending",
});

export const topMoversRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/coins/top_gainers_losers",
  query: { vs_currency: "usd", duration: "24h", top_coins: "300" },
  endpoint: "CG coins/top_gainers_losers",
});

export function parseGlobal(json: unknown, observedAt: UnixMs): GlobalMarketData | null {
  const d = rec(rec(json)?.["data"]);
  if (d === null) return null;
  const caps = rec(d["total_market_cap"]);
  const vols = rec(d["total_volume"]);
  const pcts = rec(d["market_cap_percentage"]);
  return {
    totalMarketCapUsd: pos(caps?.["usd"]),
    totalVolume24hUsd: nonNeg(vols?.["usd"]),
    marketCapChange24hPct: num(d["market_cap_change_percentage_24h_usd"]),
    btcDominancePct: nonNeg(pcts?.["btc"]),
    ethDominancePct: nonNeg(pcts?.["eth"]),
    solDominancePct: nonNeg(pcts?.["sol"]),
    activeCryptocurrencies: nonNeg(d["active_cryptocurrencies"]),
    marketsCount: nonNeg(d["markets"]),
    observedAt,
  };
}

export function parseDefi(json: unknown, observedAt: UnixMs): DefiMarketData | null {
  const d = rec(rec(json)?.["data"]);
  if (d === null) return null;
  return {
    defiMarketCapUsd: pos(d["defi_market_cap"]),
    tradingVolume24hUsd: nonNeg(d["trading_volume_24h"]),
    defiDominancePct: nonNeg(d["defi_dominance"]),
    topCoinName: str(d["top_coin_name"]),
    observedAt,
  };
}

export function parseTrending(json: unknown, observedAt: UnixMs): TrendingData | null {
  const body = rec(json);
  if (body === null || !Array.isArray(body["coins"])) return null;
  const coins: TrendingCoin[] = [];
  for (const row of body["coins"]) {
    if (coins.length >= 10) break;
    const item = rec(rec(row)?.["item"]);
    const id = str(item?.["id"]);
    const symbol = str(item?.["symbol"]);
    const name = str(item?.["name"]);
    if (id === null || symbol === null || name === null) continue;
    const data = rec(item?.["data"]);
    const chgMap = rec(data?.["price_change_percentage_24h"]);
    coins.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      logoUrl: cgLogo(item?.["small"]) ?? cgLogo(item?.["thumb"]) ?? cgLogo(item?.["large"]),
      priceUsd: pos(data?.["price"]),
      change24hPct: num(chgMap?.["usd"]),
      marketCapRank: pos(item?.["market_cap_rank"]),
    });
  }

  const categories: TrendingCategory[] = [];
  const rawCats = Array.isArray(body["categories"]) ? body["categories"] : [];
  for (const row of rawCats) {
    if (categories.length >= 6) break;
    const c = rec(row);
    const name = str(c?.["name"]);
    if (c === null || name === null) continue;
    const id = str(c["slug"]) ?? (typeof c["id"] === "number" ? String(c["id"]) : str(c["id"]));
    if (id === null) continue;
    const data = rec(c["data"]);
    const chg = rec(data?.["market_cap_change_percentage_24h"]);
    categories.push({
      id,
      name,
      marketCapUsd: pos(data?.["market_cap"]),
      change24hPct: num(chg?.["usd"]),
      volume24hUsd: nonNeg(data?.["total_volume"]),
    });
  }

  return { coins, categories, observedAt };
}

function parseMoverList(raw: unknown): MarketMover[] {
  if (!Array.isArray(raw)) return [];
  const out: MarketMover[] = [];
  for (const entry of raw) {
    if (out.length >= 12) break;
    const m = rec(entry);
    const id = str(m?.["id"]);
    const symbol = str(m?.["symbol"]);
    const name = str(m?.["name"]);
    if (id === null || symbol === null || name === null) continue;
    out.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      logoUrl: cgLogo(m?.["image"]),
      priceUsd: pos(m?.["usd"]),
      change24hPct: num(m?.["usd_24h_change"]),
      volume24hUsd: nonNeg(m?.["usd_24h_vol"]),
      marketCapRank: pos(m?.["market_cap_rank"]),
    });
  }
  return out;
}

export function parseTopMovers(json: unknown, observedAt: UnixMs): TopMoversData | null {
  const body = rec(json);
  if (
    body === null ||
    (!Array.isArray(body["top_gainers"]) && !Array.isArray(body["top_losers"]))
  ) {
    return null;
  }
  return {
    gainers: parseMoverList(body["top_gainers"]),
    losers: parseMoverList(body["top_losers"]),
    observedAt,
  };
}

function makeCachedLoader<T>(
  call: CgCall,
  clock: Clock,
  ttlMs: number,
  req: () => CgCallRequest,
  parse: (json: unknown, now: UnixMs) => T | null,
): (priority: CgPriority) => Promise<CgResult<T>> {
  const cache = createTtlCache<T>(clock, 2);
  const flight = singleFlight<CgResult<T>>();
  return (priority) => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(req(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parse(res.json, clock.now());
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, ttlMs);
      return { ok: true, value: parsed };
    });
  };
}

export const createGlobalLoader = (call: CgCall, clock: Clock): GlobalLoader =>
  makeCachedLoader(call, clock, GLOBAL_TTL_MS, globalRequest, parseGlobal);

export const createDefiLoader = (call: CgCall, clock: Clock): DefiLoader =>
  makeCachedLoader(call, clock, DEFI_TTL_MS, defiRequest, parseDefi);

export const createTrendingLoader = (call: CgCall, clock: Clock): TrendingLoader =>
  makeCachedLoader(call, clock, TRENDING_TTL_MS, trendingRequest, parseTrending);

export const createTopMoversLoader = (call: CgCall, clock: Clock): TopMoversLoader =>
  makeCachedLoader(call, clock, MOVERS_TTL_MS, topMoversRequest, parseTopMovers);
