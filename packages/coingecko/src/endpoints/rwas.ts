/**
 * CoinGecko Demo+ tokenized RWA markets loader (memory-only cache <= 24 h):
 * - `GET /rwas/markets` (TTL 30 m)
 * Single-flight dedup; failures are never cached; missing numeric fields stay null.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const RWA_MARKETS_TTL_MS = 30 * 60_000;
const CG_IMAGE_PREFIX = "https://coin-images.coingecko.com/";
const CG_ASSETS_PREFIX = "https://assets.coingecko.com/";
const MAX_MARKETS = 100;

export interface RwaMarketEntry {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: string | null;
  readonly issuer: string | null;
  readonly chain: string | null;
  readonly logoUrl: string | null;
  readonly priceUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly change24hPct: number | null;
  readonly yieldPct: number | null;
  readonly lastUpdated: UnixMs | null;
}

export interface RwaMarketsData {
  readonly markets: readonly RwaMarketEntry[];
  readonly observedAt: UnixMs;
}

export type RwaMarketsLoader = (priority?: CgPriority) => Promise<CgResult<RwaMarketsData>>;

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

export const rwaMarketsRequest = (): CgCallRequest => ({
  host: "coins",
  path: "/rwas/markets",
  query: {},
  endpoint: "CG rwas/markets",
});

/** Parses `/rwas/markets` array or `{ data: [...] }` payload; null if malformed. */
export function parseRwaMarkets(json: unknown, observedAt: UnixMs): RwaMarketsData | null {
  const list = Array.isArray(json) ? json : rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const markets: RwaMarketEntry[] = [];
  for (const row of list) {
    if (markets.length >= MAX_MARKETS) break;
    const item = rec(row);
    const id = str(item?.["id"]) ?? str(item?.["coin_id"]);
    const symbol = str(item?.["symbol"]);
    const name = str(item?.["name"]);
    if (item === null || id === null || symbol === null || name === null) continue;
    const tmd = rec(item["tokenized_market_data"]);
    markets.push({
      id,
      symbol: symbol.toUpperCase(),
      name,
      assetClass: str(item["asset_type"]) ?? str(item["asset_class"]) ?? str(item["category"]),
      issuer: str(item["issuer"]) ?? str(item["platform"]),
      chain: str(item["chain"]) ?? str(item["network"]),
      logoUrl: cgLogoUrl(item["image"]),
      priceUsd: pos(tmd?.["current_price"]) ?? pos(item["current_price"]) ?? pos(item["price_usd"]),
      marketCapUsd:
        nonNeg(tmd?.["market_cap"]) ?? nonNeg(item["market_cap"]) ?? nonNeg(item["market_cap_usd"]),
      volume24hUsd:
        nonNeg(tmd?.["total_volume"]) ??
        nonNeg(item["total_volume"]) ??
        nonNeg(item["volume_24h_usd"]),
      change24hPct:
        num(tmd?.["price_change_percentage_24h"]) ?? num(item["price_change_percentage_24h"]),
      yieldPct: num(item["apy"]) ?? num(item["yield_pct"]),
      lastUpdated: parseIsoMs(tmd?.["last_updated"]) ?? parseIsoMs(item["last_updated"]),
    });
  }
  markets.sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1));
  return { markets, observedAt };
}

export function createRwaMarketsLoader(call: CgCall, clock: Clock): RwaMarketsLoader {
  const cache = createTtlCache<RwaMarketsData>(clock, 2);
  const flight = singleFlight<CgResult<RwaMarketsData>>();
  return (priority = "interactive") => {
    const hit = cache.get("singleton");
    if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
    return flight("singleton", async () => {
      const res = await call(rwaMarketsRequest(), priority);
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseRwaMarkets(res.json, res.fetchedAt);
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set("singleton", parsed, RWA_MARKETS_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
