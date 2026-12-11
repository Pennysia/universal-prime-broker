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
  // Token
  { symbol: "ORCA", name: "Orca", coingeckoId: "orca" },
  { symbol: "KMNO", name: "Kamino", coingeckoId: "kamino" },
  { symbol: "MPLX", name: "Metaplex", coingeckoId: "metaplex" },
  { symbol: "MET", name: "Meteora", coingeckoId: "meteora" },
  { symbol: "DBR", name: "deBridge", coingeckoId: "debridge" },
  { symbol: "ORE", name: "ORE", coingeckoId: "ore" },
  { symbol: "PUMP", name: "Pump.fun", coingeckoId: "pump-fun" },
  // Stablecoin
  { symbol: "PYUSD", name: "PayPal USD", coingeckoId: "paypal-usd" },
  { symbol: "USDG", name: "Global Dollar", coingeckoId: "global-dollar" },
  { symbol: "USD1", name: "World Liberty Financial USD", coingeckoId: "usd1-wlfi" },
  { symbol: "USDS", name: "USDS", coingeckoId: "usds" },
  { symbol: "EURC", name: "EURC", coingeckoId: "euro-coin" },
  // Wrapped
  { symbol: "cbBTC", name: "Coinbase Wrapped BTC", coingeckoId: "coinbase-wrapped-btc" },
  { symbol: "WBTC", name: "Wrapped BTC (Wormhole)", coingeckoId: "wrapped-btc-wormhole" },
  {
    symbol: "ETH",
    name: "Ether (Wormhole)",
    coingeckoId: "ethereum",
    mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
  },
  {
    symbol: "ZEC",
    name: "Zcash",
    coingeckoId: "zcash",
    mint: "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS",
  },
  {
    symbol: "HYPE",
    name: "Hyperliquid",
    coingeckoId: "hyperliquid",
    mint: "98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g",
  },
  // LST
  { symbol: "JitoSOL", name: "Jito Staked SOL", coingeckoId: "jito-staked-sol" },
  { symbol: "JupSOL", name: "Jupiter Staked SOL", coingeckoId: "jupiter-staked-sol" },
  { symbol: "BNSOL", name: "Binance Staked SOL", coingeckoId: "binance-staked-sol" },
  { symbol: "dSOL", name: "Drift Staked SOL", coingeckoId: "drift-staked-sol" },
  { symbol: "INF", name: "Sanctum Infinity", coingeckoId: "socean-staked-sol" },
  { symbol: "bSOL", name: "BlazeStake Staked SOL", coingeckoId: "blazestake-staked-sol" },
  // Meme
  { symbol: "TRUMP", name: "Official Trump", coingeckoId: "official-trump" },
  { symbol: "PENGU", name: "Pudgy Penguins", coingeckoId: "pudgy-penguins" },
  { symbol: "FARTCOIN", name: "Fartcoin", coingeckoId: "fartcoin" },
  // Stock
  { symbol: "AAPLx", name: "Apple xStock", coingeckoId: "apple-xstock" },
  { symbol: "MSFTx", name: "Microsoft xStock", coingeckoId: "microsoft-xstock" },
  { symbol: "GOOGLx", name: "Alphabet xStock", coingeckoId: "alphabet-xstock" },
  { symbol: "AMZNx", name: "Amazon xStock", coingeckoId: "amazon-xstock" },
  { symbol: "NVDAx", name: "NVIDIA xStock", coingeckoId: "nvidia-xstock" },
  { symbol: "METAx", name: "Meta xStock", coingeckoId: "meta-xstock" },
  { symbol: "TSLAx", name: "Tesla xStock", coingeckoId: "tesla-xstock" },
  { symbol: "SPYx", name: "SP500 xStock", coingeckoId: "sp500-xstock" },
  { symbol: "QQQx", name: "Nasdaq xStock", coingeckoId: "nasdaq-xstock" },
  { symbol: "CRCLx", name: "Circle xStock", coingeckoId: "circle-xstock" },
  { symbol: "MSTRx", name: "MicroStrategy xStock", coingeckoId: "microstrategy-xstock" },
  { symbol: "GMEx", name: "GameStop xStock", coingeckoId: "gamestop-xstock" },
  // Fund
  {
    symbol: "JLP",
    name: "Jupiter Perps LP",
    coingeckoId: "jupiter-perpetuals-liquidity-provider-token",
  },
  // Commodity
  { symbol: "GLDx", name: "Gold xStock", coingeckoId: "gold-xstock" },
];
