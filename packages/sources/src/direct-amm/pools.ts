/**
 * Canonical Solana mainnet direct AMM pool directory (Raydium CPMM & Saber StableSwap),
 * live-verified on Solana mainnet 2026-12-13 (direct-amm/NOTES.md).
 */
import { type Address, address } from "@solana/kit";
import { type Mint, mint } from "@upb/core/model/amount";

export type DirectAmmVenue = "raydium-cpmm" | "saber";

export interface DirectAmmPoolSpec {
  readonly poolAddress: Address;
  readonly venue: DirectAmmVenue;
  readonly label: string;
  readonly mintA: Mint;
  readonly mintB: Mint;
  readonly feeNum: bigint;
  readonly feeDenom: bigint;
  readonly ammConfig?: Address;
}

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");

export const DIRECT_AMM_POOLS: readonly DirectAmmPoolSpec[] = Object.freeze([
  {
    poolAddress: address("47hq28mcL7q5GhBg7epyGF2dnuJd4MKFt8QhT7CzYUp4"),
    venue: "raydium-cpmm",
    label: "Raydium CPMM (SOL/USDC)",
    mintA: SOL,
    mintB: USDC,
    feeNum: 3_000n,
    feeDenom: 1_000_000n,
  },
  {
    poolAddress: address("AddZXoGEs6pR6bgp51vjNasKN8jFnizsu6j5P3PSphqk"),
    venue: "raydium-cpmm",
    label: "Raydium CPMM (SOL/USDT)",
    mintA: SOL,
    mintB: USDT,
    feeNum: 3_000n,
    feeDenom: 1_000_000n,
  },
  {
    poolAddress: address("YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe"),
    venue: "saber",
    label: "Saber StableSwap (USDC/USDT)",
    mintA: USDC,
    mintB: USDT,
    feeNum: 4n,
    feeDenom: 10_000n,
  },
  {
    poolAddress: address("BakaWqcYAhwR2oGWBw3iHzmSiJqQ3j1uvvBm4DPxg1dU"),
    venue: "raydium-cpmm",
    label: "Raydium CPMM (JUP/SOL)",
    mintA: JUP,
    mintB: SOL,
    feeNum: 2_500n,
    feeDenom: 1_000_000n,
  },
  {
    poolAddress: address("5hinZuqbN8Va93CMWSHZJBAUKdgN99FXAD2g3spnHy7N"),
    venue: "raydium-cpmm",
    label: "Raydium CPMM (BONK/SOL)",
    mintA: BONK,
    mintB: SOL,
    feeNum: 2_500n,
    feeDenom: 1_000_000n,
  },
]);

/** Returns all direct pools supporting the unordered `(sell, buy)` pair. */
export function findDirectPools(
  sell: Mint,
  buy: Mint,
  pools: readonly DirectAmmPoolSpec[] = DIRECT_AMM_POOLS,
): readonly DirectAmmPoolSpec[] {
  if (sell === buy) return [];
  return pools.filter(
    (p) => (p.mintA === sell && p.mintB === buy) || (p.mintA === buy && p.mintB === sell),
  );
}
