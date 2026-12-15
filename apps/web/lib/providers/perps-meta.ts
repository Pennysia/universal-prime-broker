import type { PerpsVenueId } from "../../components/markets/types";

export interface PerpsVenueProfile {
  readonly id: PerpsVenueId;
  readonly name: string;
  readonly kind: string;
  readonly summary: string;
}

/** Pure server- and client-safe catalog of all 10 integrated perpetual futures venues. */
export const PERPS_VENUE_META: readonly PerpsVenueProfile[] = [
  {
    id: "pacifica",
    name: "Pacifica",
    kind: "Solana-native · Hybrid L2 CLOB",
    summary:
      "High-throughput Solana perpetual orderbook with live L2 depth and cross/isolated margin.",
  },
  {
    id: "phoenix",
    name: "Phoenix Perps",
    kind: "Solana-native · On-chain CLOB",
    summary: "Orderbook perpetual markets with transparent L2 depth and risk-factored margin.",
  },
  {
    id: "jupiter_perps",
    name: "Jupiter Perps",
    kind: "Solana-native · JLP Pool Perps",
    summary:
      "Oracle-priced SOL, ETH, and BTC perpetual liquidity backed directly by on-chain JLP custody.",
  },
  {
    id: "gmtrade",
    name: "GMTrade",
    kind: "Solana-native · On-chain Perps",
    summary:
      "Solana-native perpetual futures venue with oracle-priced execution and on-chain margin.",
  },
  {
    id: "bulk",
    name: "Bulk",
    kind: "Solana-native · Validator CLOB",
    summary:
      "Validator-embedded Solana perpetual orderbook with live L2 depth, portfolio margin, and hourly funding.",
  },
  {
    id: "hyperliquid",
    name: "Hyperliquid",
    kind: "Omnichain · L1 CLOB",
    summary:
      "High-liquidity perpetual orderbook with live L2 depth, hourly funding, and broad asset coverage.",
  },
  {
    id: "orderly",
    name: "Orderly",
    kind: "Omnichain · Shared CLOB",
    summary:
      "Cross-chain omnichain perpetual orderbook aggregating liquidity across EVM and Solana markets.",
  },
  {
    id: "lighter",
    name: "Lighter",
    kind: "Omnichain · ZK CLOB",
    summary:
      "Verifiable zero-knowledge perpetual orderbook with low-fee execution and transparent margin tiers.",
  },
  {
    id: "aster",
    name: "Aster",
    kind: "Omnichain · Multi-chain CLOB",
    summary:
      "Multi-chain perpetual exchange with live L2 orderbook depth and deep USDT-quoted pairs.",
  },
  {
    id: "backpack",
    name: "Backpack",
    kind: "Omnichain · USDC CLOB",
    summary:
      "Solana-ecosystem perpetual exchange with deep live L2 orderbook depth, hourly funding, and USDC margin.",
  },
];
