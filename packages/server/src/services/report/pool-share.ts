/**
 * In-memory Pool Volume Participation % for fill reports.
 *
 * Computes a swap's USD notional as a share of the matched pool OHLCV candle's USD volume.
 * Always fails closed to `null` when candle volume is missing, `<= 0`, non-finite, or when the
 * candle's currency unit is not USD (Rule 3, 6, 12). Derived strictly in memory from existing
 * OHLCV responses and never persisted to disk (Rule 13).
 */
import type { CandleSeries } from "@upb/coingecko/types";
import { rawToUsd } from "@upb/core/bps";
import type { Mint, Price, Raw } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillReference } from "@upb/core/model/report";

/** Share threshold at or above which a fill is flagged as oversized relative to pool candle flow. */
export const OVERSIZED_POOL_SHARE_PCT = 10;

const USD_SCALE = 1e18;

/**
 * Pure trade-vs-candle volume participation helper in percent (e.g. `12.5` for 12.5%).
 * Fails closed to `null` whenever either input is absent, non-finite, or `<= 0`, or when
 * the candle unit does not match USD — never `0` or `NaN`.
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
  // Tiny positive fills (< 0.005%) stay positive (0.01%) rather than collapsing to 0.
  return rounded > 0 ? rounded : 0.01;
}

/** Exact-bigint trade USD notional from the bought leg and its observed USD price. */
export function tradeVolumeUsdFromLeg(
  buy: { readonly mint: Mint; readonly raw: Raw; readonly decimals: number },
  buyUsd: Observed<Price> | null | undefined,
): number | null {
  if (buyUsd == null || buy.raw <= 0n) return null;
  if (buyUsd.value.base !== buy.mint || buyUsd.value.quote !== "usd") return null;
  const usdE18 = rawToUsd({ mint: buy.mint, raw: buy.raw }, buy.decimals, buyUsd.value, "floor");
  if (usdE18 <= 0n) return null;
  const usd = Number(usdE18) / USD_SCALE;
  return Number.isFinite(usd) && usd > 0 ? usd : null;
}

function matchedCandleVolumeUsd(
  seriesList: readonly CandleSeries[],
  pool: string,
  timeframe: "second" | "minute",
  targetStartMs: number | null,
): number | null {
  for (const series of seriesList) {
    if (
      series.query.currency !== "usd" ||
      series.quote !== "usd" ||
      series.query.pool !== pool ||
      series.query.timeframe !== timeframe
    ) {
      continue;
    }
    if (targetStartMs === null) continue;
    const candle = series.candles.find((c) => c.start === targetStartMs);
    if (candle === undefined) continue;
    const vol = candle.volume;
    if (typeof vol === "number" && Number.isFinite(vol) && vol > 0) return vol;
  }
  return null;
}

/**
 * Extracts the matched USD candle volume from already-fetched OHLCV series for `reference`.
 * Fails closed to `null` for `prior_trade`, derived-from-other-pool USD prices, non-USD series,
 * missing volume, or `volume <= 0`.
 */
export function candleVolumeForReference(
  seriesList: readonly CandleSeries[],
  reference: FillReference | null,
): number | null {
  if (reference === null) return null;
  const { evidence, buyUsd } = reference;
  if (evidence.timeframe === "trade" || evidence.pools.length === 0) return null;
  const tf = evidence.timeframe;
  if (evidence.method === "pair_1s" || evidence.method === "pair_1m") {
    const pool = evidence.pools[0];
    if (pool === undefined) return null;
    // If buyUsd was derived from another pool, do not mix that pool's volume with this pair pool.
    if (buyUsd?.source.endpoint.includes("derived from the sold token")) return null;
    const targetStart = buyUsd?.observedAt ?? evidence.lastCandleStart;
    return matchedCandleVolumeUsd(seriesList, pool, tf, targetStart);
  }
  // usd_1s / usd_1m: match buy pool at buyUsd.observedAt (and sell pool if available, taking the
  // tighter positive pool volume as the bottleneck).
  const volumes: number[] = [];
  const sellPool = evidence.pools[0];
  const buyPool = evidence.pools[1];
  if (buyPool !== undefined) {
    const buyVol = matchedCandleVolumeUsd(
      seriesList,
      buyPool,
      tf,
      buyUsd?.observedAt ?? evidence.lastCandleStart,
    );
    if (buyVol !== null) volumes.push(buyVol);
  }
  if (sellPool !== undefined) {
    const sellVol = matchedCandleVolumeUsd(seriesList, sellPool, tf, evidence.lastCandleStart);
    if (sellVol !== null) volumes.push(sellVol);
  }
  if (volumes.length === 0) return null;
  return Math.min(...volumes);
}

/** Computes in-memory `poolVolumeSharePct` for one priced fill from observed USD OHLCV series. */
export function poolShareForFill(
  seriesList: readonly CandleSeries[],
  buy: { readonly mint: Mint; readonly raw: Raw; readonly decimals: number },
  reference: FillReference | null,
): number | null {
  if (reference === null) return null;
  const tradeUsd = tradeVolumeUsdFromLeg(buy, reference.buyUsd);
  const candleUsd = candleVolumeForReference(seriesList, reference);
  return computePoolVolumeSharePct(tradeUsd, candleUsd, { candleCurrency: "usd" });
}
