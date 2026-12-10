/**
 * Can this wallet pay for this order? In bigint only: the sell amount, the SOL every fee line
 * needs up front (rent included, even when recoverable later), and a SOL reserve kept back.
 */
import { SOL_MINT } from "./fees";
import type { Lamports, Raw, TokenAmount } from "./model/amount";
import type { FeeLine } from "./model/fees";

/** SOL left in the wallet after the order, for later fees and its own rent: 0.01 SOL. */
export const SOL_RESERVE_LAMPORTS = 10_000_000n as Lamports;

export interface FundsInput {
  sell: TokenAmount;
  /** The wallet's native SOL. */
  solLamports: Lamports;
  /** The sell token's balance; null when the wallet has no account for it. Unused for SOL. */
  sellTokenBalance: Raw | null;
  /**
   * Every fee line of the order: base, priority, tip and the ACTUAL rent of each account it
   * opens (output ATA, wSOL ATA), recoverable or not: the lamports are needed up front.
   */
  fees: readonly FeeLine[];
}

export type FundsCheck =
  | { ok: true; solNeeded: bigint; tokenNeeded: bigint }
  | {
      ok: false;
      reason: "insufficient_sol" | "insufficient_token";
      needed: bigint;
      available: bigint;
    };

/** Needs: sell amount (+ sell-mint fees) in the token, and SOL for fees, rent and the reserve. */
export function checkFunds(input: FundsInput): FundsCheck {
  const { sell, fees } = input;
  const paid = fees.filter((f) => f.payer === "wallet");
  const sumIn = (mint: string) =>
    paid.reduce((sum, f) => (f.amount.mint === mint ? sum + f.amount.raw : sum), 0n);
  const sellingSol = sell.mint === SOL_MINT;
  const tokenNeeded = sellingSol ? 0n : sell.raw + sumIn(sell.mint);
  if (!sellingSol) {
    const available = input.sellTokenBalance ?? 0n;
    if (available < tokenNeeded) {
      return { ok: false, reason: "insufficient_token", needed: tokenNeeded, available };
    }
  }
  const solNeeded = (sellingSol ? sell.raw : 0n) + sumIn(SOL_MINT) + SOL_RESERVE_LAMPORTS;
  if (input.solLamports < solNeeded) {
    return {
      ok: false,
      reason: "insufficient_sol",
      needed: solNeeded,
      available: input.solLamports,
    };
  }
  return { ok: true, solNeeded, tokenNeeded };
}
