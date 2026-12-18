/**
 * Pure exact-bigint personal execution scorecard computed over a wallet's settled Pennysia swaps.
 * Measures landed-vs-quoted basis points, beat-quote rate, and positive-slippage fills without
 * ever synthesizing missing values (`null` whenever 0 fills are measurable).
 */
import { BPS_ONE, floorDiv } from "@upb/core/bps";
import { type PortfolioOrderWire, parseBigIntString } from "./account-api";

export interface WalletExecutionScorecard {
  readonly landedCount: number;
  readonly beatQuoteCount: number;
  readonly positiveSlippageCount: number;
  /** Beat-quote rate formatted directly from exact bigint tenths (e.g. "66.6%"). */
  readonly beatQuotePctText: string | null;
  readonly medianVsQuoteBps: bigint | null;
  readonly topProvider: string | null;
}

/** Computes exact landed-vs-quoted metrics across a wallet's settled swap orders. */
export function computeWalletExecutionScorecard(
  orders: readonly PortfolioOrderWire[],
): WalletExecutionScorecard {
  const deltas: bigint[] = [];
  const providerCounts = new Map<string, number>();
  let beatQuoteCount = 0;
  let positiveSlippageCount = 0;

  for (const order of orders) {
    if (order.state !== "landed") continue;
    const expected = parseBigIntString(order.terms.expectedOut.raw);
    const landed = parseBigIntString(
      order.receipt?.row.landedNet ?? order.receipt?.row.buy?.raw ?? null,
    );
    if (expected === null || expected <= 0n || landed === null || landed < 0n) continue;

    const bps = floorDiv((landed - expected) * BPS_ONE, expected);
    deltas.push(bps);
    if (landed >= expected) beatQuoteCount += 1;
    if (landed > expected) positiveSlippageCount += 1;
    providerCounts.set(order.provider, (providerCounts.get(order.provider) ?? 0) + 1);
  }

  const landedCount = deltas.length;
  if (landedCount === 0) {
    return {
      landedCount: 0,
      beatQuoteCount: 0,
      positiveSlippageCount: 0,
      beatQuotePctText: null,
      medianVsQuoteBps: null,
      topProvider: null,
    };
  }

  const sorted = [...deltas].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = sorted.length >> 1;
  const medianBig =
    sorted.length % 2 === 1
      ? (sorted[mid] as bigint)
      : floorDiv((sorted[mid - 1] as bigint) + (sorted[mid] as bigint), 2n);

  const beatTenths = (BigInt(beatQuoteCount) * 1_000n) / BigInt(landedCount);
  const beatWhole = beatTenths / 10n;
  const beatFrac = beatTenths % 10n;
  let topProvider: string | null = null;
  let topCount = 0;
  for (const [provider, count] of providerCounts) {
    if (count > topCount) {
      topCount = count;
      topProvider = provider;
    }
  }

  return {
    landedCount,
    beatQuoteCount,
    positiveSlippageCount,
    beatQuotePctText: `${beatWhole.toString()}.${beatFrac.toString()}%`,
    medianVsQuoteBps: medianBig,
    topProvider,
  };
}
