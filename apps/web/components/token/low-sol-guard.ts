/**
 * Exact-bigint Solana gas & ATA-rent reserve pre-trade guard.
 * Flags connected wallets with `< 0.005 SOL` BEFORE they hit a simulation failure so they can
 * deposit SOL or reclaim locked rent from empty token accounts in 1 click.
 */
import type { WalletBalances } from "@upb/core/contract/balances";
import { toDecimalString } from "@upb/core/decimal";

/** Minimum SOL recommended for Solana base fee + priority fee + new ATA rent (~0.005 SOL). */
export const MIN_SOL_GAS_LAMPORTS = 5_000_000n;

export interface LowSolAssessment {
  readonly low: boolean;
  readonly lamports: bigint;
  readonly formattedSol: string;
}

/** Evaluates whether a connected wallet's native SOL balance is below the safe gas floor. */
export function assessSolGasReserve(
  balances: WalletBalances | null | undefined,
): LowSolAssessment | null {
  if (balances === null || balances === undefined) return null;
  const raw = BigInt(balances.lamports);
  if (raw < 0n) return null;
  const full = toDecimalString(raw, 9);
  const [w = "0", f = ""] = full.split(".");
  const trim = f.slice(0, 4).replace(/0+$/, "");
  const formattedSol = trim ? `${w}.${trim}` : w;
  return {
    low: raw < MIN_SOL_GAS_LAMPORTS,
    lamports: raw,
    formattedSol,
  };
}
