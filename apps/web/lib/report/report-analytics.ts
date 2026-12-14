/**
 * Pure bigint Fill-Report analytics: execution grade, venue leakage scorecard, biggest leaks,
 * and swap filtering. Never synthesizes prices, fills, or USD figures; missing values stay null.
 */

import { formatBps, formatUsd } from "@upb/core/format";
import type { CentiBps, UsdE18 } from "@upb/core/model/amount";
import type { FillRow, ReportSummary } from "@upb/core/model/report";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export type ExecutionGradeLetter = "A" | "B" | "C" | "D" | "F";
export type ExecutionGradeTone = "positive" | "neutral" | "warn" | "negative";
export type FillFilterId = "all" | "leaks" | "improved" | "flagged" | "unscored";

export interface ExecutionVerdict {
  readonly grade: ExecutionGradeLetter | null;
  readonly tone: ExecutionGradeTone;
  readonly headline: string;
  readonly detail: string;
  readonly pricedCount: number;
  readonly leakCount: number;
  readonly improvedCount: number;
  readonly flaggedCount: number;
  readonly upbMedianCentiBps: CentiBps | null;
  readonly externalMedianCentiBps: CentiBps | null;
}

export interface VenueLeakageRow {
  readonly venue: string;
  readonly swaps: number;
  readonly priced: number;
  readonly leaks: number;
  readonly improved: number;
  readonly flagged: number;
  readonly medianCentiBps: CentiBps | null;
  readonly netUsdE18: UsdE18 | null;
  readonly valuedCount: number;
  readonly worstLowerBoundCentiBps: CentiBps | null;
}

export interface LeakSpotlight {
  readonly row: FillRow;
  readonly tradeSymbol: string | null;
}

const REVIEWED_BY_MINT = new Map(REVIEWED_TOKENS.map((t) => [t.mint, t.symbol]));
const REVIEWED_BY_SYM = new Map(REVIEWED_TOKENS.map((t) => [t.symbol.toUpperCase(), t.symbol]));

function medianBigint(values: readonly bigint[]): bigint | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1];
  const b = sorted[mid];
  return a !== undefined && b !== undefined ? (a + b) / 2n : null;
}

function tradeSymbolFor(row: FillRow): string | null {
  for (const leg of [row.buy, row.sell]) {
    const byMint = REVIEWED_BY_MINT.get(leg.mint);
    if (byMint !== undefined && byMint !== "USDC" && byMint !== "USDT") return byMint;
    if (leg.symbol !== null) {
      const bySym = REVIEWED_BY_SYM.get(leg.symbol.trim().toUpperCase());
      if (bySym !== undefined && bySym !== "USDC" && bySym !== "USDT") return bySym;
    }
  }
  return REVIEWED_BY_MINT.get(row.buy.mint) ?? REVIEWED_BY_MINT.get(row.sell.mint) ?? null;
}

/** Derives an objective execution grade & plain-English verdict strictly from real scored fills. */
export function computeExecutionVerdict(
  summary: ReportSummary,
  rows: readonly FillRow[],
): ExecutionVerdict {
  const pricedRows = rows.filter(
    (r) => r.unpricedReason === null && r.cost.vsMarketCentiBps !== null,
  );
  const leakCount = pricedRows.filter((r) => r.cost.class === "cost").length;
  const improvedCount = pricedRows.filter((r) => r.cost.class === "improvement").length;
  const flaggedCount = rows.filter((r) => r.flags.includes("anomalous")).length;

  const upbBps = pricedRows
    .filter((r) => r.via === "upb" && r.cost.vsMarketCentiBps !== null)
    .map((r) => r.cost.vsMarketCentiBps as bigint);
  const extBps = pricedRows
    .filter((r) => r.via === "external" && r.cost.vsMarketCentiBps !== null)
    .map((r) => r.cost.vsMarketCentiBps as bigint);

  const upbMedianCentiBps = medianBigint(upbBps) as CentiBps | null;
  const externalMedianCentiBps = medianBigint(extBps) as CentiBps | null;

  const med = summary.medianCentiBps;
  if (pricedRows.length === 0 || med === null) {
    return {
      grade: null,
      tone: "neutral",
      headline: "Not enough priced swaps to grade yet",
      detail:
        rows.length === 0
          ? "No qualifying swaps were found in the scanned window for this wallet."
          : `${rows.length} swaps scanned, but none passed market-reference liquidity and band checks.`,
      pricedCount: 0,
      leakCount,
      improvedCount,
      flaggedCount,
      upbMedianCentiBps,
      externalMedianCentiBps,
    };
  }

  let grade: ExecutionGradeLetter;
  let tone: ExecutionGradeTone;
  if (med <= 1_500n && flaggedCount === 0) {
    grade = "A";
    tone = "positive";
  } else if (med <= 5_000n) {
    grade = "B";
    tone = "positive";
  } else if (med <= 12_500n) {
    grade = "C";
    tone = "neutral";
  } else if (med <= 25_000n) {
    grade = "D";
    tone = "warn";
  } else {
    grade = "F";
    tone = "negative";
  }

  const netUsd = summary.net?.value ?? null;
  let headline: string;
  if (netUsd !== null && netUsd > 0n) {
    headline = `Execution leaked ${formatUsd(netUsd)} vs market mid`;
  } else if (netUsd !== null && netUsd < 0n) {
    headline = `Execution beat market mid by ${formatUsd(-netUsd as UsdE18)}`;
  } else if (med <= 0n) {
    headline = `Median execution beat market by ${formatBps(-med as CentiBps)}`;
  } else {
    headline = `Median execution trailed market by ${formatBps(med)}`;
  }

  const parts = [
    `${pricedRows.length} priced ${pricedRows.length === 1 ? "swap" : "swaps"}`,
    leakCount > 0 ? `${leakCount} leaked beyond band` : "0 leaks beyond band",
    improvedCount > 0 ? `${improvedCount} beat market` : null,
    flaggedCount > 0 ? `${flaggedCount} anomalous outlier${flaggedCount === 1 ? "" : "s"}` : null,
  ].filter((p): p is string => p !== null);

  return {
    grade,
    tone,
    headline,
    detail: parts.join(" · "),
    pricedCount: pricedRows.length,
    leakCount,
    improvedCount,
    flaggedCount,
    upbMedianCentiBps,
    externalMedianCentiBps,
  };
}

/** Aggregates real fills by DEX/router venue, sorted by worst leakage first. */
export function groupFillsByVenue(rows: readonly FillRow[]): readonly VenueLeakageRow[] {
  const byVenue = new Map<string, FillRow[]>();
  for (const row of rows) {
    const label = row.venue.label.trim() || "Unknown venue";
    const list = byVenue.get(label) ?? [];
    list.push(row);
    byVenue.set(label, list);
  }

  const out: VenueLeakageRow[] = [];
  for (const [venue, list] of byVenue.entries()) {
    const bpsValues: bigint[] = [];
    let leaks = 0;
    let improved = 0;
    let flagged = 0;
    let netSum = 0n;
    let valuedCount = 0;
    let worst: bigint | null = null;

    for (const r of list) {
      if (r.flags.includes("anomalous")) flagged += 1;
      if (r.unpricedReason !== null) continue;
      if (r.cost.vsMarketCentiBps !== null) bpsValues.push(r.cost.vsMarketCentiBps);
      if (r.cost.class === "cost") leaks += 1;
      if (r.cost.class === "improvement") improved += 1;
      if (r.cost.costUsd !== null) {
        netSum += r.cost.costUsd;
        valuedCount += 1;
      }
      if (
        r.cost.lowerBoundCentiBps !== null &&
        (worst === null || r.cost.lowerBoundCentiBps > worst)
      ) {
        worst = r.cost.lowerBoundCentiBps;
      }
    }

    out.push({
      venue,
      swaps: list.length,
      priced: bpsValues.length,
      leaks,
      improved,
      flagged,
      medianCentiBps: medianBigint(bpsValues) as CentiBps | null,
      netUsdE18: valuedCount > 0 ? (netSum as UsdE18) : null,
      valuedCount,
      worstLowerBoundCentiBps: worst as CentiBps | null,
    });
  }

  return out.sort((a, b) => {
    const aNet = a.netUsdE18 ?? 0n;
    const bNet = b.netUsdE18 ?? 0n;
    if (aNet !== bNet) return aNet > bNet ? -1 : 1;
    const aMed = a.medianCentiBps ?? -1_000_000n;
    const bMed = b.medianCentiBps ?? -1_000_000n;
    if (aMed !== bMed) return aMed > bMed ? -1 : 1;
    return b.swaps - a.swaps;
  });
}

/** Returns up to `limit` worst real execution leaks (lowerBound > 0 or class === "cost"). */
export function findBiggestLeaks(rows: readonly FillRow[], limit = 3): readonly LeakSpotlight[] {
  return rows
    .filter(
      (r) =>
        r.unpricedReason === null &&
        (r.cost.class === "cost" ||
          (r.cost.lowerBoundCentiBps !== null && r.cost.lowerBoundCentiBps > 0n)),
    )
    .sort((a, b) => {
      const aUsd = a.cost.costUsd ?? 0n;
      const bUsd = b.cost.costUsd ?? 0n;
      if (aUsd !== bUsd) return aUsd > bUsd ? -1 : 1;
      const aLb = a.cost.lowerBoundCentiBps ?? 0n;
      const bLb = b.cost.lowerBoundCentiBps ?? 0n;
      return aLb > bLb ? -1 : aLb < bLb ? 1 : 0;
    })
    .slice(0, limit)
    .map((row) => ({ row, tradeSymbol: tradeSymbolFor(row) }));
}

export function filterFillRows(
  rows: readonly FillRow[],
  filter: FillFilterId,
  venue: string | null,
): readonly FillRow[] {
  return rows.filter((r) => {
    if (venue !== null && (r.venue.label.trim() || "Unknown venue") !== venue) return false;
    if (filter === "leaks") return r.unpricedReason === null && r.cost.class === "cost";
    if (filter === "improved") return r.unpricedReason === null && r.cost.class === "improvement";
    if (filter === "flagged") return r.flags.includes("anomalous");
    if (filter === "unscored") return r.unpricedReason !== null;
    return true;
  });
}
