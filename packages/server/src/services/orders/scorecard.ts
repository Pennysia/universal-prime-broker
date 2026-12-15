/**
 * Post-trade execution scorecard & in-memory Pool Volume Participation % for landed orders.
 *
 * Strictly memory-only with <= 24 h TTL from CoinGecko `fetchedAt`: never persisted to OrderStore
 * or disk (Hard Rule 13, ADR 0004). Only ReferenceEvidence IDs touch disk; OHLCV volumes and
 * derived participation percentages stay strictly transient in process memory.
 */
import { fillQuery } from "@upb/coingecko/reference/plan-windows";
import type { CoinGecko } from "@upb/coingecko/types";
import { BPS_ONE, floorDiv, rawToUsd } from "@upb/core/bps";
import type { UnixMs } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import type { FillRow } from "@upb/core/model/report";
import type { Clock } from "@upb/core/model/runtime";

/** Maximum retention for in-memory CoinGecko-derived pool-share values (24 h, Rule 13). */
export const SCORECARD_TTL_MS = 24 * 60 * 60 * 1000;
export const SCORECARD_MAX_ENTRIES = 5_000;
const USD_SCALE = 1e18;

/**
 * Exact integer basis-point delta: floor((landed - quoted) * 10_000 / quoted).
 * Positive = landed above quote; negative = shortfall. Returns null when quoted is absent or <= 0.
 */
export function computeQuotedVsLandedBps(
  quotedOutRaw: bigint | null | undefined,
  landedOutRaw: bigint,
): bigint | null {
  if (quotedOutRaw == null || quotedOutRaw <= 0n || landedOutRaw < 0n) return null;
  return floorDiv((landedOutRaw - quotedOutRaw) * BPS_ONE, quotedOutRaw);
}

/**
 * Pure trade-vs-candle volume participation % (e.g. `12.5` for 12.5%).
 * Fails closed to `null` on missing, non-finite, `<= 0`, or non-USD unit — never `0` or `NaN`.
 */
export function computePoolVolumeSharePct(
  tradeVolumeUsd: number | null | undefined,
  candleVolumeUsd: number | null | undefined,
  options?: { readonly candleCurrency?: "usd" | "token" },
): number | null {
  if (options?.candleCurrency !== undefined && options.candleCurrency !== "usd") return null;
  if (
    typeof tradeVolumeUsd !== "number" ||
    typeof candleVolumeUsd !== "number" ||
    !Number.isFinite(tradeVolumeUsd) ||
    !Number.isFinite(candleVolumeUsd) ||
    tradeVolumeUsd <= 0 ||
    candleVolumeUsd <= 0
  ) {
    return null;
  }
  const pct = (tradeVolumeUsd / candleVolumeUsd) * 100;
  if (!Number.isFinite(pct) || pct <= 0) return null;
  const rounded = Math.round(pct * 100) / 100;
  return rounded > 0 ? rounded : 0.01;
}

/**
 * Resolves `poolVolumeSharePct` in memory from the matched USD OHLCV candle for a receipt row.
 * Reads through CoinGecko's in-memory candle cache using the exact `fillQuery` window; fails
 * closed to `null` whenever volume is missing, <= 0, derived from another pool, or unavailable.
 */
export async function resolveReceiptPoolVolumeSharePct(
  coingecko: Pick<CoinGecko, "candles">,
  row: FillRow,
  now: UnixMs,
): Promise<number | null> {
  const ref = row.reference;
  if (ref === null || ref.buyUsd === null) return null;
  const { evidence, buyUsd } = ref;
  if (evidence.timeframe === "trade" || evidence.pools.length === 0) return null;
  if (buyUsd.value.base !== row.buy.mint || buyUsd.value.quote !== "usd") return null;
  if (
    (evidence.method === "pair_1s" || evidence.method === "pair_1m") &&
    buyUsd.source.endpoint.includes("derived from the sold token")
  ) {
    return null;
  }
  const pool =
    evidence.method === "usd_1s" || evidence.method === "usd_1m"
      ? (evidence.pools[1] ?? evidence.pools[0])
      : evidence.pools[0];
  if (pool === undefined) return null;
  const targetStart = buyUsd.observedAt ?? evidence.lastCandleStart;
  if (targetStart === null) return null;
  const tradeUsdE18 = rawToUsd(
    { mint: row.buy.mint, raw: row.stages.landed },
    row.buy.decimals,
    buyUsd.value,
    "floor",
  );
  if (tradeUsdE18 <= 0n) return null;
  const tradeUsd = Number(tradeUsdE18) / USD_SCALE;
  try {
    const query = fillQuery(
      { pool, timeframe: evidence.timeframe, currency: "usd", token: row.buy.mint },
      row.blockTime,
      now,
    );
    const loaded = await coingecko.candles(query, "report");
    if (!loaded.ok || loaded.value.quote !== "usd") return null;
    const candle = loaded.value.candles.find((c) => c.start === targetStart);
    return computePoolVolumeSharePct(tradeUsd, candle?.volume, { candleCurrency: "usd" });
  } catch {
    return null;
  }
}

interface CacheEntry {
  readonly sharePct: number | null;
  readonly expiresAt: number;
}

export interface ScorecardCache {
  set(orderId: string, sharePct: number | null, fetchedAt: UnixMs): void;
  get(orderId: string): number | null | undefined;
  size(): number;
}

/** Bounded in-memory cache of CoinGecko-derived receipt pool share (evicted <= 24 h, never disk). */
export function createScorecardCache(
  clock: Pick<Clock, "now">,
  options?: { maxEntries?: number; ttlMs?: number },
): ScorecardCache {
  const maxEntries = Math.max(1, options?.maxEntries ?? SCORECARD_MAX_ENTRIES);
  const ttlMs = Math.min(options?.ttlMs ?? SCORECARD_TTL_MS, SCORECARD_TTL_MS);
  const map = new Map<string, CacheEntry>();

  const sweep = (now: number) => {
    for (const [id, entry] of map) {
      if (now >= entry.expiresAt) map.delete(id);
    }
  };

  return {
    set(orderId, sharePct, fetchedAt) {
      const now = clock.now();
      sweep(now);
      const expiresAt = Math.min(now + ttlMs, fetchedAt + SCORECARD_TTL_MS);
      if (now >= expiresAt) {
        map.delete(orderId);
        return;
      }
      if (!map.has(orderId)) {
        while (map.size >= maxEntries) {
          const oldest = map.keys().next();
          if (oldest.done === true) break;
          map.delete(oldest.value);
        }
      }
      map.set(orderId, { sharePct, expiresAt });
    },
    get(orderId) {
      const entry = map.get(orderId);
      if (entry === undefined) return undefined;
      if (clock.now() >= entry.expiresAt) {
        map.delete(orderId);
        return undefined;
      }
      return entry.sharePct;
    },
    size: () => map.size,
  };
}

/** Attaches an in-memory `poolVolumeSharePct` onto a read-only `OrderView` without mutating store. */
export function attachReceiptPoolShare(
  view: OrderView,
  poolVolumeSharePct: number | null | undefined,
): OrderView {
  if (view.receipt === null || poolVolumeSharePct === undefined) return view;
  return {
    ...view,
    receipt: {
      ...view.receipt,
      row: { ...view.receipt.row, poolVolumeSharePct },
    },
  };
}
