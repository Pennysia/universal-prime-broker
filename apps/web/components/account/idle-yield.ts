/**
 * Pure BigInt idle-SOL & yield-bearing LST calculations for `/profile`.
 * Never synthesizes APYs — surfaces real live LST/SOL exchange rates & liquidity depth
 * routed through Sanctum and our 43-venue Solana spot router.
 */
import type { WalletBalances } from "@upb/core/contract/balances";
import { rawToUsd } from "@upb/core/format";
import type { EnrichedToken } from "../../lib/market/catalog";

/** Minimum native SOL balance (0.5 SOL) before prompting to put idle SOL to work. */
export const IDLE_SOL_THRESHOLD_LAMPORTS = 500_000_000n;
/** Always keep 0.05 SOL untouched for Solana transaction fees and account rent. */
export const IDLE_SOL_GAS_RESERVE_LAMPORTS = 50_000_000n;

export const FEATURED_LST_SYMBOLS = ["JitoSOL", "mSOL", "JupSOL", "INF"] as const;

export interface LstOption {
  readonly symbol: string;
  readonly name: string;
  readonly mint: string;
  readonly logoUrl: string | null;
  readonly solPerLst: number | null;
  readonly liquidityUsd: number | null;
}

export interface IdleYieldPlan {
  readonly stakeableLamports: bigint;
  readonly stakeableUsd: number | null;
  readonly existingLstUsd: number | null;
  readonly existingLstCount: number;
  readonly options: readonly LstOption[];
}

/** Computes stakeable idle SOL (above gas buffer), existing LST holdings, and live LST options. */
export function computeIdleYieldPlan(
  balances: WalletBalances | null | undefined,
  tokens: readonly EnrichedToken[],
): IdleYieldPlan | null {
  if (balances === null || balances === undefined) return null;

  const solToken = tokens.find((t) => t.symbol === "SOL") ?? null;
  const solPrice = solToken?.priceUsd ?? null;
  const lamports = balances.lamports;
  const stakeableLamports =
    lamports >= IDLE_SOL_THRESHOLD_LAMPORTS ? lamports - IDLE_SOL_GAS_RESERVE_LAMPORTS : 0n;
  const stakeableUsd = stakeableLamports > 0n ? rawToUsd(stakeableLamports, 9, solPrice) : null;

  const tokenBalances = balances.tokens as Readonly<Record<string, bigint | undefined>>;
  let existingLstUsdSum = 0;
  let hasLstUsd = false;
  let existingLstCount = 0;
  for (const t of tokens) {
    if (t.category !== "lst") continue;
    const raw = tokenBalances[t.mint] ?? 0n;
    if (raw <= 0n) continue;
    existingLstCount += 1;
    const usd = rawToUsd(raw, t.decimals, t.priceUsd);
    if (usd !== null) {
      existingLstUsdSum += usd;
      hasLstUsd = true;
    }
  }

  const bySym = new Map(tokens.map((t) => [t.symbol, t]));
  const options: LstOption[] = [];
  for (const sym of FEATURED_LST_SYMBOLS) {
    const t = bySym.get(sym);
    if (t === undefined) continue;
    const solPerLst =
      t.priceUsd !== null && solPrice !== null && solPrice > 0 ? t.priceUsd / solPrice : null;
    options.push({
      symbol: t.symbol,
      name: t.name,
      mint: t.mint,
      logoUrl: t.logoUrl,
      solPerLst,
      liquidityUsd: t.liquidityUsd,
    });
  }

  if (stakeableLamports <= 0n && existingLstCount === 0) return null;
  return {
    stakeableLamports,
    stakeableUsd,
    existingLstUsd: hasLstUsd ? existingLstUsdSum : null,
    existingLstCount,
    options,
  };
}
