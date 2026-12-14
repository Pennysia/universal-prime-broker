/**
 * CoinGecko Analyst Pro parameterized Solana pools screener:
 * - `/onchain/pools/megafilter?networks=solana&...` (TTL 5m)
 * Supports DEX, liquidity, volume, FDV, pool age, tx count, sort, and GT Score checks.
 * Memory-only cache (<= 24 h), single-flight per canonical filter key; fails closed.
 */
import { isAddress, type Mint, mint as toMint } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const POOL_SCREENER_TTL_MS = 5 * 60_000;
export const POOL_SCREENER_MAX_ENTRIES = 64;
const MAX_POOLS = 20;
const NETWORK_PREFIX = "solana_";

export const SCREENER_SORTS = [
  "h24_volume_usd_desc",
  "h24_tx_count_desc",
  "reserve_in_usd_desc",
  "pool_created_at_desc",
  "h24_price_change_percentage_desc",
  "h1_price_change_percentage_desc",
  "m5_trending",
  "h1_trending",
  "h6_trending",
  "h24_trending",
] as const;
export type ScreenerSort = (typeof SCREENER_SORTS)[number];

export const SCREENER_DEXES = [
  "raydium",
  "raydium-clmm",
  "raydium-launchlab",
  "orca",
  "meteora",
  "meteora-damm-v2",
  "meteora-dbc",
  "pumpswap",
  "pump-fun",
  "pancakeswap-v3-solana",
  "manifest",
  "saros-dlmm",
  "humidifi",
] as const;
export type ScreenerDex = (typeof SCREENER_DEXES)[number];

export const SCREENER_CHECKS = ["good_gt_score", "on_coingecko", "has_social"] as const;
export type ScreenerCheck = (typeof SCREENER_CHECKS)[number];

const SORT_SET: ReadonlySet<string> = new Set(SCREENER_SORTS);
const DEX_SET: ReadonlySet<string> = new Set(SCREENER_DEXES);
const CHECK_SET: ReadonlySet<string> = new Set(SCREENER_CHECKS);

export interface SolanaPoolScreenerQuery {
  readonly sort?: ScreenerSort;
  readonly dexes?: readonly ScreenerDex[];
  readonly fdvUsdMin?: number;
  readonly fdvUsdMax?: number;
  readonly reserveUsdMin?: number;
  readonly reserveUsdMax?: number;
  readonly volume24hUsdMin?: number;
  readonly poolCreatedHourMax?: number;
  readonly txCount24hMin?: number;
  readonly buys24hMin?: number;
  readonly checks?: readonly ScreenerCheck[];
  readonly quoteTokenAddresses?: readonly Mint[];
  readonly page?: number;
}

export interface ScreenedSolanaPool {
  readonly poolAddress: string;
  readonly name: string;
  readonly dex: string | null;
  readonly priceUsd: number | null;
  readonly change5mPct: number | null;
  readonly change1hPct: number | null;
  readonly change6hPct: number | null;
  readonly change24hPct: number | null;
  readonly volume1hUsd?: number | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly marketCapUsd: number | null;
  readonly buys1h?: number | null;
  readonly sells1h?: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly buyers24h: number | null;
  readonly sellers24h: number | null;
  readonly poolCreatedAt: string | null;
  readonly baseTokenMint: Mint | null;
  readonly quoteTokenMint: Mint | null;
}

export interface SolanaPoolScreenerLoader {
  screen(
    query: SolanaPoolScreenerQuery,
    priority?: CgPriority,
  ): Promise<CgResult<readonly ScreenedSolanaPool[]>>;
}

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

function parseSolanaRelMint(v: unknown): Mint | null {
  const id = str(rec(rec(v)?.["data"])?.["id"]);
  if (id === null || !id.startsWith(NETWORK_PREFIX)) return null;
  const addr = id.slice(NETWORK_PREFIX.length);
  return isAddress(addr) ? toMint(addr) : null;
}

function parseIsoDate(v: unknown): string | null {
  const raw = str(v);
  return raw !== null && Number.isFinite(Date.parse(raw)) ? raw : null;
}

function addPositive(out: Record<string, string>, key: string, value: number | undefined): void {
  if (value !== undefined && Number.isFinite(value)) {
    const floored = Math.floor(value);
    if (floored > 0) out[key] = String(floored);
  }
}

/** Builds a normalized `/onchain/pools/megafilter` request restricted strictly to Solana. */
export function solanaPoolScreenerRequest(query: SolanaPoolScreenerQuery = {}): CgCallRequest {
  const sort =
    query.sort !== undefined && SORT_SET.has(query.sort) ? query.sort : "h24_volume_usd_desc";
  const page =
    query.page !== undefined && Number.isInteger(query.page) && query.page >= 1 && query.page <= 5
      ? query.page
      : 1;
  const params: Record<string, string> = {
    networks: "solana",
    sort,
    page: String(page),
  };

  const dexes = [...new Set((query.dexes ?? []).filter((d) => DEX_SET.has(d)))].sort();
  if (dexes.length > 0) params["dexes"] = dexes.join(",");

  const checks = [...new Set((query.checks ?? []).filter((c) => CHECK_SET.has(c)))].sort();
  if (checks.length > 0) params["checks"] = checks.join(",");

  const quotes = [...new Set((query.quoteTokenAddresses ?? []).filter((a) => isAddress(a)))]
    .sort()
    .slice(0, 10);
  if (quotes.length > 0) params["quote_token_addresses"] = quotes.join(",");

  addPositive(params, "fdv_usd_min", query.fdvUsdMin);
  addPositive(params, "fdv_usd_max", query.fdvUsdMax);
  addPositive(params, "reserve_in_usd_min", query.reserveUsdMin);
  addPositive(params, "reserve_in_usd_max", query.reserveUsdMax);
  addPositive(params, "h24_volume_usd_min", query.volume24hUsdMin);
  addPositive(params, "pool_created_hour_max", query.poolCreatedHourMax);
  addPositive(params, "tx_count_min", query.txCount24hMin);
  addPositive(params, "buys_min", query.buys24hMin);
  if ("tx_count_min" in params || "buys_min" in params) {
    params["tx_count_duration"] = "24h";
  }

  return {
    host: "onchain",
    path: "/pools/megafilter",
    query: params,
    endpoint: "CG onchain/pools/megafilter",
  };
}

function cacheKeyOf(req: CgCallRequest): string {
  const entries = Object.entries(req.query ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([k, v]) => `${k}=${v}`).join("&");
}

/** Parses `/onchain/pools/megafilter` JSON:API payload into up to 20 screened Solana pools. */
export function parseScreenedSolanaPools(json: unknown): ScreenedSolanaPool[] | null {
  const list = rec(json)?.["data"];
  if (!Array.isArray(list)) return null;
  const out: ScreenedSolanaPool[] = [];
  for (const row of list) {
    if (out.length >= MAX_POOLS) break;
    const item = rec(row);
    const attrs = rec(item?.["attributes"]);
    const rels = rec(item?.["relationships"]);
    const poolAddress = str(attrs?.["address"]);
    const name = str(attrs?.["name"]);
    if (poolAddress === null || !isAddress(poolAddress) || name === null) continue;
    const chg = rec(attrs?.["price_change_percentage"]);
    const vol = rec(attrs?.["volume_usd"]);
    const txs = rec(attrs?.["transactions"]);
    const tx1 = rec(txs?.["h1"]);
    const tx24 = rec(txs?.["h24"]);
    const vol1h = nonNeg(vol?.["h1"]);
    const b1h = nonNeg(tx1?.["buys"]);
    const s1h = nonNeg(tx1?.["sells"]);
    out.push({
      poolAddress,
      name,
      dex: str(rec(rec(rels?.["dex"])?.["data"])?.["id"]),
      priceUsd: pos(attrs?.["base_token_price_usd"]),
      change5mPct: num(chg?.["m5"]),
      change1hPct: num(chg?.["h1"]),
      change6hPct: num(chg?.["h6"]),
      change24hPct: num(chg?.["h24"]),
      ...(vol1h === null ? {} : { volume1hUsd: vol1h }),
      volume24hUsd: nonNeg(vol?.["h24"]),
      reserveUsd: nonNeg(attrs?.["reserve_in_usd"]),
      fdvUsd: pos(attrs?.["fdv_usd"]),
      marketCapUsd: pos(attrs?.["market_cap_usd"]),
      ...(b1h === null ? {} : { buys1h: b1h }),
      ...(s1h === null ? {} : { sells1h: s1h }),
      buys24h: nonNeg(tx24?.["buys"]),
      sells24h: nonNeg(tx24?.["sells"]),
      buyers24h: nonNeg(tx24?.["buyers"]),
      sellers24h: nonNeg(tx24?.["sellers"]),
      poolCreatedAt: parseIsoDate(attrs?.["pool_created_at"]),
      baseTokenMint: parseSolanaRelMint(rels?.["base_token"]),
      quoteTokenMint: parseSolanaRelMint(rels?.["quote_token"]),
    });
  }
  return out;
}

export function createSolanaPoolScreenerLoader(
  call: CgCall,
  clock: Clock,
): SolanaPoolScreenerLoader {
  const cache = createTtlCache<readonly ScreenedSolanaPool[]>(clock, POOL_SCREENER_MAX_ENTRIES);
  const flight = singleFlight<CgResult<readonly ScreenedSolanaPool[]>>();

  return {
    screen(query, priority = "interactive") {
      const req = solanaPoolScreenerRequest(query);
      const key = cacheKeyOf(req);
      const hit = cache.get(key);
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      return flight(key, async () => {
        const res = await call(req, priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseScreenedSolanaPools(res.json);
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set(key, parsed, POOL_SCREENER_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
