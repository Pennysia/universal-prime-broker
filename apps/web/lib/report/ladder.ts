/**
 * The fill drawer's figures, all GROSS in buy-token units (design 3.6): the ladder from quote
 * to landed for a fill made through us, market before fill → landed for one found on chain,
 * then the fee lines apart and the net.
 */
import { SOL_DECIMALS, SOL_MINT } from "@upb/core/fees";
import type { FeeKind, FeeLine } from "@upb/core/model/fees";
import type { FillRow } from "@upb/core/model/report";
import { unpricedTitle } from "./reasons";

export interface LadderStep {
  id: "quoted" | "builtMin" | "simulated" | "market" | "landed";
  label: string;
  raw: bigint | null;
  why: string;
}

export function ladder(row: FillRow): LadderStep[] {
  const market: LadderStep = {
    id: "market",
    label: "Market before fill",
    raw: row.cost.marketOut,
    why: row.unpricedReason === null ? "No reference" : unpricedTitle(row.unpricedReason),
  };
  const landed: LadderStep = {
    id: "landed",
    label: "Landed",
    raw: row.stages.landed,
    why: "Not landed",
  };
  if (row.via === "external") return [market, landed];
  return [
    { id: "quoted", label: "Quoted", raw: row.stages.quoted, why: "No quote recorded" },
    { id: "builtMin", label: "Minimum", raw: row.stages.builtMin, why: "No minimum recorded" },
    {
      id: "simulated",
      label: "Simulated",
      raw: row.stages.simulated,
      why: "No simulation recorded",
    },
    market,
    landed,
  ];
}

export function feeLabel(kind: FeeKind): string {
  switch (kind) {
    case "base":
      return "Network fee";
    case "priority":
      return "Priority fee";
    case "tip":
      return "Tip";
    case "account_rent":
      return "Account rent";
    case "third_party":
      return "Third-party fee";
    case "platform":
      return "Platform fee";
  }
}

/** The decimals of a fee's mint when this row knows them (SOL, or one of its two legs). */
export function feeDecimals(fee: FeeLine, row: FillRow): number | null {
  const mint = fee.amount.mint;
  if (mint === SOL_MINT) return SOL_DECIMALS;
  if (mint === row.buy.mint) return row.buy.decimals;
  if (mint === row.sell.mint) return row.sell.decimals;
  return null;
}

/** The symbol of a fee's mint, when known. */
export function feeSymbol(fee: FeeLine, row: FillRow): string | null {
  const mint = fee.amount.mint;
  if (mint === row.buy.mint) return row.buy.symbol;
  if (mint === row.sell.mint) return row.sell.symbol;
  if (mint === SOL_MINT) return "SOL";
  return null;
}

/** "included in quote", "recoverable", "paid by another account": what a fee line does not count toward. */
export function feeNote(fee: FeeLine): string | null {
  if (fee.included === true) return "included in quote";
  if (fee.payer === "other") return "paid by another account";
  if (fee.recoverable) return "recoverable";
  if (fee.basis === "estimated") return "estimated";
  return null;
}

/** Fee lines with stable keys (kind, mint, amount, destination, and a repeat count). */
export function keyedFees(fees: readonly FeeLine[]): { key: string; fee: FeeLine }[] {
  const seen = new Map<string, number>();
  return fees.map((fee) => {
    const base = `${fee.kind}:${fee.amount.mint}:${fee.amount.raw}:${fee.to ?? ""}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}:${n}`, fee };
  });
}
