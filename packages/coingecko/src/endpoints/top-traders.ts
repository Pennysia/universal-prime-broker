/**
 * CoinGecko Analyst Pro Solana top token traders loader:
 * - `/onchain/networks/solana/tokens/{mint}/top_traders` (TTL 15m, Analyst+ exclusive)
 * Memory-only TTL cache (<= 24 h), single-flight per mint; fails closed and never caches errors.
 */
import { isAddress, type Mint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";

export const TOP_TRADERS_TTL_MS = 15 * 60_000;
export const TOP_TRADERS_MAX_ENTRIES = 256;
const MAX_TRADERS = 10;

export interface SolanaTopTrader {
  readonly address: string;
  readonly label: string | null;
  readonly realizedPnlUsd: number | null;
  readonly unrealizedPnlUsd: number | null;
  readonly avgBuyPriceUsd: number | null;
  readonly avgSellPriceUsd: number | null;
  readonly totalBuyUsd: number | null;
  readonly totalSellUsd: number | null;
  readonly totalBuyCount: number | null;
  readonly totalSellCount: number | null;
  readonly explorerUrl: string | null;
}

export interface SolanaTopTraders {
  readonly mint: Mint;
  readonly traders: readonly SolanaTopTrader[];
  readonly observedAt: UnixMs;
}

export interface TopTradersLoader {
  load(mint: Mint, priority?: CgPriority): Promise<CgResult<SolanaTopTraders>>;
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

const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};

const nonNegInt = (v: unknown): number | null => {
  const n = nonNeg(v);
  return n !== null ? Math.floor(n) : null;
};

function safeHttps(v: unknown): string | null {
  const raw = str(v);
  if (raw === null || !raw.startsWith("https://")) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function topTradersRequest(mint: Mint): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/top_traders`,
    query: {},
    endpoint: "CG solana/token/top_traders",
  };
}

/** Parses CoinGecko `/onchain/networks/solana/tokens/{mint}/top_traders`; null if malformed. */
export function parseTopTraders(
  mint: Mint,
  json: unknown,
  observedAt: UnixMs,
): SolanaTopTraders | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  const rawTraders = attrs?.["traders"];
  if (!Array.isArray(rawTraders)) return null;

  const traders: SolanaTopTrader[] = [];
  for (const entry of rawTraders) {
    if (traders.length >= MAX_TRADERS) break;
    const row = rec(entry);
    if (row === null) continue;
    const address = str(row["address"]);
    if (address === null || !isAddress(address)) continue;
    traders.push({
      address,
      label: str(row["label"]) ?? str(row["name"]),
      realizedPnlUsd: num(row["realized_pnl_usd"]),
      unrealizedPnlUsd: num(row["unrealized_pnl_usd"]),
      avgBuyPriceUsd: nonNeg(row["average_buy_price_usd"]),
      avgSellPriceUsd: nonNeg(row["average_sell_price_usd"]),
      totalBuyUsd: nonNeg(row["total_buy_usd"]),
      totalSellUsd: nonNeg(row["total_sell_usd"]),
      totalBuyCount: nonNegInt(row["total_buy_count"]),
      totalSellCount: nonNegInt(row["total_sell_count"]),
      explorerUrl: safeHttps(row["explorer_url"]),
    });
  }
  return { mint, traders, observedAt };
}

export function createTopTradersLoader(call: CgCall, clock: Clock): TopTradersLoader {
  const cache = createTtlCache<SolanaTopTraders>(clock, TOP_TRADERS_MAX_ENTRIES);
  const flight = singleFlight<CgResult<SolanaTopTraders>>();

  return {
    load(mint, priority = "interactive") {
      if (!isAddress(mint)) {
        return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
      }
      const hit = cache.get(mint);
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      return flight(mint, async () => {
        const res = await call(topTradersRequest(mint), priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseTopTraders(mint, res.json, res.fetchedAt);
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set(mint, parsed, TOP_TRADERS_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
