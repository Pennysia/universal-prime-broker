/** The tokens we list, in display order. Symbols and names are ours; CoinGecko ids locate them. */
import type { ReviewedInput } from "./transform";

export const REVIEWED: readonly ReviewedInput[] = [
  {
    symbol: "SOL",
    name: "Solana",
    coingeckoId: "solana",
    mint: "So11111111111111111111111111111111111111112",
  },
  { symbol: "USDC", name: "USD Coin", coingeckoId: "usd-coin" },
  { symbol: "USDT", name: "Tether USD", coingeckoId: "tether" },
  { symbol: "JUP", name: "Jupiter", coingeckoId: "jupiter-exchange-solana" },
  { symbol: "BONK", name: "Bonk", coingeckoId: "bonk" },
  { symbol: "WIF", name: "dogwifhat", coingeckoId: "dogwifcoin" },
  { symbol: "JTO", name: "Jito", coingeckoId: "jito-governance-token" },
  { symbol: "PYTH", name: "Pyth Network", coingeckoId: "pyth-network" },
  { symbol: "RAY", name: "Raydium", coingeckoId: "raydium" },
  { symbol: "mSOL", name: "Marinade staked SOL", coingeckoId: "msol" },
];
