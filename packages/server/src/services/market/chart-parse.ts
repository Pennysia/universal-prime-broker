/**
 * Pure chart range specs, strict GeckoTerminal OHLCV parser, canonical price selector,
 * and multi-series overlay builders (marketCap, supply/circulation, volume).
 */
import type {
  MarketChartData,
  MarketChartDays,
  MarketChartPoint,
} from "@upb/coingecko/endpoints/market-chart";
import type { PoolInfo } from "@upb/coingecko/types";
import { parseDecimal } from "@upb/core/decimal";
import { isAddress, type Mint, type UnixMs } from "@upb/core/model/amount";
import { asRecord, parseNonNegNumber, parsePosNumber } from "./http";
import type { CandlePoint, ChartOverlays, ChartRange, PricePoint, SeriesPoint } from "./types";

export interface ChartRangeSpec {
  timeframe: "minute" | "hour" | "day";
  aggregate: number;
  limit: number;
  freshMs: number;
  staleMs: number;
  marketChartDays: MarketChartDays;
}

const spec = (
  timeframe: ChartRangeSpec["timeframe"],
  aggregate: number,
  limit: number,
  freshMs: number,
  staleMs: number,
  marketChartDays: MarketChartDays,
): ChartRangeSpec => ({ timeframe, aggregate, limit, freshMs, staleMs, marketChartDays });

/** Per-range OHLCV geometry and SWR cache bounds (fresh + stale <= 24 h). */
export const CHART_SPECS: Readonly<Record<ChartRange, ChartRangeSpec>> = {
  "1H": spec("minute", 1, 60, 60_000, 300_000, "1"),
  "1D": spec("minute", 15, 96, 120_000, 900_000, "1"),
  "1W": spec("hour", 1, 168, 300_000, 3_600_000, "7"),
  "1M": spec("hour", 4, 180, 900_000, 7_200_000, "30"),
  "1Y": spec("day", 1, 365, 3_600_000, 21_600_000, "365"),
  ALL: spec("day", 1, 1000, 7_200_000, 43_200_000, "max"),
};

const MAX_1H_STALE_MS = 20 * 60_000;
const MAX_1H_DIVERGENCE = 0.05;
const MIN_GT_VOLUME_COVERAGE = 0.65;

function seriesSpanMs(points: readonly { readonly t: number }[]): number {
  const first = points[0];
  const last = points[points.length - 1];
  return first !== undefined && last !== undefined ? Math.max(0, last.t - first.t) : 0;
}

function overlapSpanMs(
  points: readonly { readonly t: number }[],
  periodMs: number,
  viewStart: number,
  viewEnd: number,
): number {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    const a = Math.max(viewStart, pt.t);
    const b = Math.min(viewEnd, pt.t + periodMs);
    if (b <= a) continue;
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return hi > lo ? hi - lo : 0;
}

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

function candlePeriodMs(spec: ChartRangeSpec): number {
  const unit =
    spec.timeframe === "minute" ? 60_000 : spec.timeframe === "hour" ? 3_600_000 : 86_400_000;
  return spec.aggregate * unit;
}

function medianDeltaMs(points: readonly SeriesPoint[]): number | null {
  const deltas: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    if (prev !== undefined && cur !== undefined && cur.t > prev.t) deltas.push(cur.t - prev.t);
  }
  if (deltas.length === 0) return null;
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)] ?? null;
}

/** Derives circulating supply points (`marketCap / price`) aligned by CoinGecko timestamp. */
export function buildSupplySeries(
  prices: readonly MarketChartPoint[],
  marketCaps: readonly MarketChartPoint[],
): SeriesPoint[] {
  if (prices.length < 2 || marketCaps.length < 2) return [];
  const priceByT = new Map<number, number>();
  for (const p of prices) priceByT.set(p.t, p.v);
  const out: SeriesPoint[] = [];
  for (const cap of marketCaps) {
    const price = priceByT.get(cap.t);
    if (price === undefined || price <= 0 || cap.v <= 0) continue;
    const supply = cap.v / price;
    if (Number.isFinite(supply) && supply > 0) out.push({ t: cap.t, v: supply });
  }
  return out;
}

/**
 * Selects the canonical price line:
 * - `1D..ALL`: CoinGecko global price points when >= 2 available (matching header & CoinGecko).
 * - `1H`: GeckoTerminal 1-min closes when fresh (<= 20 min) & within 5% of CoinGecko, else CoinGecko 1H.
 * - Fallback: GeckoTerminal closes when CoinGecko is unavailable.
 */
export function selectPriceSeries(
  range: ChartRange,
  candles: readonly CandlePoint[],
  mc: MarketChartData | null,
  now: UnixMs,
): readonly PricePoint[] | undefined {
  if (mc !== null) {
    const cgPrices = sliceForRange(mc.prices, range);
    if (range === "1H") {
      const lastGt = candles[candles.length - 1];
      const lastCg = cgPrices[cgPrices.length - 1];
      if (
        candles.length >= 2 &&
        lastGt !== undefined &&
        lastCg !== undefined &&
        now - lastGt.t <= MAX_1H_STALE_MS &&
        Math.abs(lastGt.c - lastCg.v) / lastCg.v <= MAX_1H_DIVERGENCE
      ) {
        const recent = candles.filter((c) => c.t >= lastGt.t - 3_600_000);
        if (recent.length >= 2 && (recent.length >= 15 || recent.length >= cgPrices.length)) {
          return recent.map((c) => ({ t: c.t, p: c.c }));
        }
      }
    }
    if (cgPrices.length >= 2) return cgPrices.map((pt) => ({ t: pt.t, p: pt.v }));
  }
  return candles.length > 0 ? candles.map((c) => ({ t: c.t, p: c.c })) : undefined;
}

/** Builds real multi-series chart overlays with zero synthesized data. */
export function buildChartOverlays(
  range: ChartRange,
  candles: readonly CandlePoint[],
  mc: MarketChartData | null,
  priceSeries?: readonly PricePoint[],
): ChartOverlays {
  const marketCap = mc !== null ? sliceForRange(mc.marketCaps, range) : [];
  const supply =
    mc !== null ? sliceForRange(buildSupplySeries(mc.prices, mc.marketCaps), range) : [];

  const gtVols: SeriesPoint[] = [];
  let gtPositive = 0;
  for (const c of candles) {
    if (c.v !== null && c.v >= 0) {
      gtVols.push({ t: c.t, v: c.v });
      if (c.v > 0) gtPositive += 1;
    }
  }

  const cgVols = mc !== null ? sliceForRange(mc.totalVolumes, range) : [];
  const cgPositive = cgVols.filter((p) => p.v > 0).length;
  const gtPeriod = candlePeriodMs(CHART_SPECS[range]);
  const cgPeriod = medianDeltaMs(cgVols) ?? gtPeriod;
  const viewPts = priceSeries && priceSeries.length >= 2 ? priceSeries : cgVols;
  const viewStart = viewPts[0]?.t ?? 0;
  const viewEnd = viewPts[viewPts.length - 1]?.t ?? 0;
  const targetSpan = Math.max(0, viewEnd - viewStart);
  const gtSpan =
    gtVols.length < 2
      ? 0
      : targetSpan > 0
        ? overlapSpanMs(gtVols, gtPeriod, viewStart, viewEnd)
        : seriesSpanMs(gtVols) + gtPeriod;
  const cgSpan =
    cgVols.length < 2
      ? 0
      : targetSpan > 0
        ? overlapSpanMs(cgVols, cgPeriod, viewStart, viewEnd)
        : seriesSpanMs(cgVols);
  const gtInViewPositive =
    targetSpan > 0
      ? gtVols.filter((p) => p.v > 0 && p.t + gtPeriod > viewStart && p.t <= viewEnd).length
      : gtPositive;
  const gtAdequate =
    targetSpan <= 0 ||
    gtSpan >= targetSpan * MIN_GT_VOLUME_COVERAGE ||
    (range === "1H" && gtInViewPositive >= 2);

  let volume: readonly SeriesPoint[] | undefined;
  let volumePeriodMs: number | null = null;
  let volumeSource: "geckoterminal" | "coingecko" | null = null;

  if (gtPositive >= 2 && (gtAdequate || cgPositive < 2 || cgSpan <= gtSpan)) {
    volume = gtVols;
    volumePeriodMs = gtPeriod;
    volumeSource = "geckoterminal";
  } else if (cgPositive >= 2) {
    volume = cgVols;
    volumePeriodMs = medianDeltaMs(cgVols);
    volumeSource = "coingecko";
  }

  return {
    ...(marketCap.length >= 2 ? { marketCap } : {}),
    ...(supply.length >= 2 ? { supply } : {}),
    ...(volume !== undefined ? { volume } : {}),
    volumePeriodMs,
    volumeSource,
  };
}
