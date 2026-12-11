/**
 * Pure chart range specs, strict GeckoTerminal OHLCV parser, and CoinGecko series helpers.
 */
import type { MarketChartDays, MarketChartPoint } from "@upb/coingecko/endpoints/market-chart";
import type { PoolInfo } from "@upb/coingecko/types";
import { parseDecimal } from "@upb/core/decimal";
import { isAddress, type Mint } from "@upb/core/model/amount";
import { asRecord, parseNonNegNumber, parsePosNumber } from "./http";
import type { CandlePoint, ChartRange, SeriesPoint } from "./types";

export interface ChartRangeSpec {
  timeframe: "minute" | "hour" | "day";
  aggregate: number;
  limit: number;
  freshMs: number;
  staleMs: number;
  marketChartDays: MarketChartDays;
}

/** Per-range OHLCV geometry and SWR cache bounds (fresh + stale <= 24 h). */
export const CHART_SPECS: Readonly<Record<ChartRange, ChartRangeSpec>> = {
  "1H": {
    timeframe: "minute",
    aggregate: 1,
    limit: 60,
    freshMs: 60_000,
    staleMs: 300_000,
    marketChartDays: "1",
  },
  "1D": {
    timeframe: "minute",
    aggregate: 15,
    limit: 96,
    freshMs: 120_000,
    staleMs: 900_000,
    marketChartDays: "1",
  },
  "1W": {
    timeframe: "hour",
    aggregate: 1,
    limit: 168,
    freshMs: 300_000,
    staleMs: 3_600_000,
    marketChartDays: "7",
  },
  "1M": {
    timeframe: "hour",
    aggregate: 4,
    limit: 180,
    freshMs: 900_000,
    staleMs: 7_200_000,
    marketChartDays: "30",
  },
  "1Y": {
    timeframe: "day",
    aggregate: 1,
    limit: 365,
    freshMs: 3_600_000,
    staleMs: 21_600_000,
    marketChartDays: "365",
  },
  ALL: {
    timeframe: "day",
    aggregate: 1,
    limit: 1000,
    freshMs: 7_200_000,
    staleMs: 43_200_000,
    marketChartDays: "max",
  },
};

function parseCandleRow(row: unknown): CandlePoint | null {
  if (!Array.isArray(row) || row.length < 5) return null;
  const [rawT, rawO, rawH, rawL, rawC, rawV] = row as unknown[];
  if (typeof rawT !== "number" || !Number.isSafeInteger(rawT) || rawT <= 0) return null;
  const o = parsePosNumber(rawO);
  const h = parsePosNumber(rawH);
  const l = parsePosNumber(rawL);
  const c = parsePosNumber(rawC);
  if (o === null || h === null || l === null || c === null || l > h || c < l || c > h) return null;
  const v = rawV === undefined || rawV === null ? null : parseNonNegNumber(rawV);
  return { t: rawT * 1000, o, h, l, c, v };
}

/** Strictly parses GeckoTerminal OHLCV; refuses base-mint mismatch or malformed/duplicate rows. */
export function parseOhlcvCandles(json: unknown, requestedMint: Mint): CandlePoint[] | null {
  const body = asRecord(json);
  const baseAddress = asRecord(asRecord(body?.["meta"])?.["base"])?.["address"];
  if (typeof baseAddress !== "string" || !isAddress(baseAddress) || baseAddress !== requestedMint) {
    return null;
  }
  const list = asRecord(asRecord(body?.["data"])?.["attributes"])?.["ohlcv_list"];
  if (!Array.isArray(list)) return null;
  const candles: CandlePoint[] = [];
  for (const row of list) {
    const point = parseCandleRow(row);
    if (point === null) return null;
    candles.push(point);
  }
  candles.sort((a, b) => a.t - b.t);
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i]?.t === candles[i - 1]?.t) return null;
  }
  return candles;
}

export function pickBestPool(pools: readonly PoolInfo[]): string | null {
  let best: { address: string; reserve: bigint } | null = null;
  for (const pool of pools) {
    if (!isAddress(pool.address)) continue;
    const parsed = pool.reserveUsd === null ? null : parseDecimal(pool.reserveUsd, 18, "truncate");
    const reserve = parsed?.ok ? parsed.value : -1n;
    if (best === null || reserve > best.reserve) best = { address: pool.address, reserve };
  }
  return best?.address ?? null;
}

export function toPriceCandles(points: readonly MarketChartPoint[]): CandlePoint[] {
  return points.map((p) => ({ t: p.t, o: p.v, h: p.v, l: p.v, c: p.v, v: null }));
}

export function sliceForRange(
  points: readonly SeriesPoint[],
  range: ChartRange,
): readonly SeriesPoint[] {
  if (range !== "1H" || points.length === 0) return points;
  const cutoff = (points[points.length - 1]?.t ?? 0) - 3_600_000;
  const sliced = points.filter((p) => p.t >= cutoff);
  return sliced.length > 0 ? sliced : points.slice(-12);
}
