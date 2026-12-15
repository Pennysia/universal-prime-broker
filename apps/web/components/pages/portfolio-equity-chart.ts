/**
 * Pure portfolio equity curve builder derived strictly from real observed token sparklines
 * (`sparkline24h` / `sparkline7d`) and bigint-safe holding quantities. Never synthesizes data.
 */

import { holdingUsdValue, type PortfolioHolding } from "./portfolio-math";

export type PortfolioChartRange = "1D" | "7D";

export interface PortfolioEquitySeries {
  readonly range: PortfolioChartRange;
  readonly points: readonly number[];
  readonly startUsd: number;
  readonly endUsd: number;
  readonly deltaUsd: number;
  readonly changePct: number | null;
}

const TARGET_SAMPLES = 48;

function sampleSeries(values: readonly number[], count: number): number[] {
  if (values.length <= 1 || count <= 1) return [...values];
  const out: number[] = [];
  const lastIdx = values.length - 1;
  for (let i = 0; i < count; i += 1) {
    const pos = (i / (count - 1)) * lastIdx;
    const lo = Math.floor(pos);
    const hi = Math.min(lastIdx, lo + 1);
    const a = values[lo] ?? 0;
    const b = values[hi] ?? a;
    out.push(a + (b - a) * (pos - lo));
  }
  return out;
}

function seriesForHolding(
  holding: PortfolioHolding,
  range: PortfolioChartRange,
): readonly number[] | null {
  if (range === "7D") {
    const s7 = holding.token.sparkline7d;
    return s7 && s7.length >= 2 ? s7 : null;
  }
  const s24 = holding.token.sparkline24h;
  if (s24 && s24.length >= 2) return s24;
  const s7 = holding.token.sparkline7d;
  if (s7 && s7.length >= 14) {
    const sliceLen = Math.max(2, Math.round(s7.length / 7));
    return s7.slice(-sliceLen);
  }
  return s7 && s7.length >= 2 ? s7 : null;
}

/**
 * Computes the aligned USD portfolio value curve across `holdings` plus constant `perpEquityUsd`.
 * Returns `null` when no holding has an observed sparkline for the requested range.
 */
export function buildPortfolioEquitySeries(
  holdings: readonly PortfolioHolding[],
  range: PortfolioChartRange,
  perpEquityUsd = 0,
): PortfolioEquitySeries | null {
  const weighted: { readonly qty: number; readonly series: readonly number[] }[] = [];
  let staticUsd = Number.isFinite(perpEquityUsd) ? perpEquityUsd : 0;

  for (const row of holdings) {
    const series = seriesForHolding(row, range);
    if (series !== null) {
      const qty = holdingUsdValue(row.raw, row.token.decimals, 1);
      if (qty !== null && Number.isFinite(qty) && qty > 0) {
        weighted.push({ qty, series });
        continue;
      }
    }
    if (row.valueUsd !== null && Number.isFinite(row.valueUsd)) {
      staticUsd += row.valueUsd;
    }
  }

  if (weighted.length === 0) return null;

  const maxLen = Math.max(...weighted.map((w) => w.series.length));
  const sampleCount = Math.max(2, Math.min(TARGET_SAMPLES, maxLen));
  const totals = Array.from({ length: sampleCount }, () => staticUsd);

  for (const item of weighted) {
    const sampled = sampleSeries(item.series, sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      totals[i] = (totals[i] ?? 0) + item.qty * (sampled[i] ?? 0);
    }
  }

  const startUsd = totals[0] ?? 0;
  const endUsd = totals[totals.length - 1] ?? startUsd;
  const deltaUsd = endUsd - startUsd;
  const changePct = startUsd > 0 ? (deltaUsd / startUsd) * 100 : null;

  return { range, points: totals, startUsd, endUsd, deltaUsd, changePct };
}
