/**
 * The report summary. Every total is the sum of the rows that contribute to it and is null when
 * none does (never $0.00). Rows without a band (thin_pool) or with any unpriced reason are
 * shown but never counted, so the totals and the band always cover the same rows. Dollar totals
 * are signed like costUsd (positive = worse for the user): improvement is negative, and
 * net = cost + improvement + noise.
 */
import { rawToUsd } from "./bps";
import type { CentiBps, UnixMs, UsdE18 } from "./model/amount";
import type {
  FillRow,
  PlanId,
  ReferenceMethod,
  ReportSummary,
  Total,
  UnpricedReason,
} from "./model/report";
import { bandUsd } from "./report-math";
import { median, type Weighted, weightedMean } from "./stats";

export interface SummaryMeta {
  scanned: ReportSummary["scanned"];
  plan: PlanId;
  window: { from: UnixMs; to: UnixMs };
  limits: { maxSwaps: number; days: number };
}

/** A sum over values, or null over none. */
export function total(values: readonly UsdE18[]): Total | null {
  if (values.length === 0) return null;
  return { value: values.reduce((a, b) => a + b, 0n) as UsdE18, rows: values.length };
}

/** A row counts toward totals when it is priced, has a band and a class. */
export function contributes(row: FillRow): boolean {
  return row.unpricedReason === null && row.reference !== null && row.cost.class !== null;
}

function costsOf(rows: readonly FillRow[], keep: (row: FillRow) => boolean): UsdE18[] {
  return rows.flatMap((r) => (keep(r) && r.cost.costUsd !== null ? [r.cost.costUsd] : []));
}

function bandOf(row: FillRow): UsdE18 | null {
  const { marketOut } = row.cost;
  const band = row.reference?.bandCentiBps ?? null;
  const buyUsd = row.reference?.buyUsd ?? null;
  if (marketOut === null || band === null || buyUsd === null) return null;
  return bandUsd(marketOut, band, row.buy, buyUsd.value);
}

function notional(row: FillRow): Weighted | null {
  const { marketOut, vsMarketCentiBps } = row.cost;
  const buyUsd = row.reference?.buyUsd ?? null;
  if (marketOut === null || vsMarketCentiBps === null || buyUsd === null) return null;
  const weight = rawToUsd(
    { mint: row.buy.mint, raw: marketOut },
    row.buy.decimals,
    buyUsd.value,
    "floor",
  );
  return { value: vsMarketCentiBps, weight };
}

function count<K extends string>(keys: readonly K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  for (const k of keys) out[k] = (out[k] ?? 0) + 1;
  return out;
}

function worstOf(rows: readonly FillRow[]): ReportSummary["worst"] {
  let worst: { signature: string; lowerBoundCentiBps: CentiBps } | null = null;
  for (const row of rows) {
    const lb = row.cost.lowerBoundCentiBps;
    if (lb === null) continue;
    const better =
      worst === null ||
      lb > worst.lowerBoundCentiBps ||
      (lb === worst.lowerBoundCentiBps && row.signature < worst.signature);
    if (better) worst = { signature: row.signature, lowerBoundCentiBps: lb };
  }
  return worst;
}

/** The summary of a report's rows (design 3.6). */
export function summarize(rows: readonly FillRow[], meta: SummaryMeta): ReportSummary {
  const counted = rows.filter(contributes);
  const byClass = (c: string) => (r: FillRow) => r.cost.class === c;
  const unpriced = rows.flatMap((r) => (r.unpricedReason === null ? [] : [r.unpricedReason]));
  const methods = rows.flatMap((r) => (r.reference === null ? [] : [r.reference.evidence.method]));
  const vs = counted.flatMap((r) =>
    r.cost.vsMarketCentiBps === null ? [] : [r.cost.vsMarketCentiBps],
  );
  return {
    scanned: meta.scanned,
    priced: rows.length - unpriced.length,
    unpriced: count<UnpricedReason>(unpriced),
    cost: total(costsOf(counted, byClass("cost"))),
    improvement: total(costsOf(counted, byClass("improvement"))),
    net: total(costsOf(counted, () => true)),
    noise: total(costsOf(counted, byClass("noise"))),
    bandWorstCase: total(counted.flatMap((r) => bandOf(r) ?? [])),
    fees: total(rows.flatMap((r) => (r.cost.feesUsd === null ? [] : [r.cost.feesUsd]))),
    medianCentiBps: median(vs),
    notionalWeightedCentiBps: weightedMean(counted.flatMap((r) => notional(r) ?? [])),
    worst: worstOf(counted),
    methods: count<ReferenceMethod>(methods),
    plan: meta.plan,
    window: meta.window,
    limits: meta.limits,
  };
}
