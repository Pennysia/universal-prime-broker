/**
 * The receipt's figures (design 6.1): every ladder stage GROSS in buy-token units, from the
 * market at quote (CoinGecko by mint) through quoted, minimum and simulated to landed; fees on
 * their own lines; net at the end; and two labelled market rows, the one at quote and the one
 * before the fill (GeckoTerminal candles), which may still be pending.
 */
import { convert } from "@upb/core/bps";
import type { Price, Raw } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillRow } from "@upb/core/model/report";

export interface ReceiptStep {
  id: "marketAtQuote" | "quoted" | "builtMin" | "simulated" | "landed";
  label: string;
  raw: bigint | null;
  why: string;
  /** The value's source, for the market row. */
  source: Observed<Price> | null;
}

/**
 * The market at quote in buy units: from the row's recorded pair price (buy per sell), or else
 * the quote book's market out from the same CoinGecko reference when the page still has it.
 */
export function marketAtQuote(row: FillRow, bookMarketOut: Raw | null): bigint | null {
  const price = row.stages.quoteMarket;
  if (price !== null && price.value.base === row.sell.mint && price.value.quote === row.buy.mint) {
    const out = convert(row.sell, row.sell.decimals, price.value, row.buy.decimals, "floor");
    return out?.raw ?? null;
  }
  return bookMarketOut;
}

export function receiptLadder(row: FillRow, bookMarketOut: Raw | null): ReceiptStep[] {
  const { stages } = row;
  return [
    {
      id: "marketAtQuote",
      label: "Market at quote",
      raw: marketAtQuote(row, bookMarketOut),
      why: "No CoinGecko pair price recorded",
      source: stages.quoteMarket,
    },
    { id: "quoted", label: "Quoted", raw: stages.quoted, why: "No quote recorded", source: null },
    {
      id: "builtMin",
      label: "Minimum",
      raw: stages.builtMin,
      why: "No minimum recorded",
      source: null,
    },
    {
      id: "simulated",
      label: "Simulated",
      raw: stages.simulated,
      why: "No simulation recorded",
      source: null,
    },
    { id: "landed", label: "Landed", raw: stages.landed, why: "Not landed", source: null },
  ];
}

export type BeforeFill =
  | { kind: "priced"; raw: bigint | null }
  | { kind: "pending" }
  /**
   * Not scored, with the report's reason. A guarded row (decision 0006) keeps its reference
   * but has no market out; a thin_pool row keeps both, shown but never counted.
   */
  | { kind: "unpriced"; reason: NonNullable<FillRow["unpricedReason"]>; raw: bigint | null };

/** The market before the fill: priced, still pending (the candle is not final), or not scored. */
export function marketBeforeFill(row: FillRow): BeforeFill {
  const reason = row.unpricedReason;
  if (reason === "pending") return { kind: "pending" };
  if (reason !== null) return { kind: "unpriced", reason, raw: row.cost.marketOut };
  return { kind: "priced", raw: row.cost.marketOut };
}
