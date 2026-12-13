/**
 * Catalog metadata for the 22 direct on-chain Solana liquidity venues
 * (DEXs, CLMMs, DLMMs, bonding curves, LST pools, and on-chain orderbooks)
 * quoted directly from Solana RPC state without external HTTP APIs.
 */

export type DirectProviderId =
  | "raydium_cpmm"
  | "raydium_amm"
  | "raydium_clmm"
  | "orca"
  | "meteora_dlmm"
  | "meteora_damm_v2"
  | "meteora_damm_v1"
  | "meteora_dbc"
  | "pumpswap"
  | "pumpfun"
  | "launchlab"
  | "pancakeswap"
  | "byreal"
  | "saber"
  | "sanctum"
  | "sanctum_infinity"
  | "manifest"
  | "archer"
  | "deriverse"
  | "dooar"
  | "metadao"
  | "omnipair";

export interface DirectBaseProfile {
  readonly name: string;
  readonly category: "amm";
  readonly kindLabel: string;
  readonly keyed: false;
  readonly summary: string;
  readonly site: string;
  readonly x?: string;
  readonly docs?: string;
}

export const DIRECT_PROVIDER_BASE: Readonly<Record<DirectProviderId, DirectBaseProfile>> = {
  raydium_cpmm: {
    name: "Raydium CPMM",
    category: "amm",
    kindLabel: "Constant-product AMM",
    keyed: false,
    summary:
      "Raydium constant-product pools supporting SPL Token and Token-2022 mints, quoted directly via RPC.",
    site: "https://raydium.io",
    x: "Raydium",
    docs: "https://docs.raydium.io/",
  },
  raydium_amm: {
    name: "Raydium AMM v4",
    category: "amm",
    kindLabel: "Constant-product AMM",
    keyed: false,
    summary:
      "Raydium legacy hybrid AMM v4 liquidity pools on Solana, quoted directly from on-chain vault state.",
    site: "https://raydium.io",
    x: "Raydium",
    docs: "https://docs.raydium.io/",
  },
  raydium_clmm: {
    name: "Raydium CLMM",
    category: "amm",
    kindLabel: "Concentrated liquidity",
    keyed: false,
    summary:
      "Raydium tick-range concentrated liquidity pools on Solana, quoted directly via RPC tick arrays.",
    site: "https://raydium.io",
    x: "Raydium",
    docs: "https://docs.raydium.io/",
  },
  orca: {
    name: "Orca Whirlpool",
    category: "amm",
    kindLabel: "Concentrated liquidity",
    keyed: false,
    summary:
      "Orca Whirlpools concentrated liquidity pools across SOL, stablecoins, and Solana ecosystem pairs.",
    site: "https://www.orca.so",
    x: "orca_so",
    docs: "https://docs.orca.so/",
  },
  meteora_dlmm: {
    name: "Meteora DLMM",
    category: "amm",
    kindLabel: "Discrete-bin DLMM",
    keyed: false,
    summary:
      "Meteora Dynamic Liquidity Market Maker with zero-slippage discrete price bins and volatility fees.",
    site: "https://www.meteora.ag",
    x: "MeteoraAG",
    docs: "https://docs.meteora.ag/",
  },
  meteora_damm_v2: {
    name: "Meteora DAMM v2",
    category: "amm",
    kindLabel: "Dynamic AMM",
    keyed: false,
    summary:
      "Meteora Dynamic AMM v2 pools with programmable fee schedules and concentrated price curves.",
    site: "https://www.meteora.ag",
    x: "MeteoraAG",
    docs: "https://docs.meteora.ag/",
  },
  meteora_damm_v1: {
    name: "Meteora DAMM v1",
    category: "amm",
    kindLabel: "Dynamic AMM",
    keyed: false,
    summary:
      "Meteora Dynamic AMM v1 constant-product and stable pools backed by dynamic yield vaults.",
    site: "https://www.meteora.ag",
    x: "MeteoraAG",
    docs: "https://docs.meteora.ag/",
  },
  meteora_dbc: {
    name: "Meteora DBC",
    category: "amm",
    kindLabel: "Bonding curve",
    keyed: false,
    summary:
      "Meteora Dynamic Bonding Curve launchpad pools quoted directly from on-chain curve state.",
    site: "https://www.meteora.ag",
    x: "MeteoraAG",
    docs: "https://docs.meteora.ag/",
  },
  pumpswap: {
    name: "PumpSwap",
    category: "amm",
    kindLabel: "Constant-product AMM",
    keyed: false,
    summary:
      "Native Solana constant-product AMM for graduated Pump.fun tokens, quoted directly via RPC.",
    site: "https://swap.pump.fun",
    x: "pumpdotfun",
  },
  pumpfun: {
    name: "Pump.fun",
    category: "amm",
    kindLabel: "Bonding curve",
    keyed: false,
    summary:
      "Solana token launchpad bonding curves quoted directly from live on-chain curve reserves.",
    site: "https://pump.fun",
    x: "pumpdotfun",
  },
  launchlab: {
    name: "Raydium LaunchLab",
    category: "amm",
    kindLabel: "Bonding curve",
    keyed: false,
    summary:
      "Raydium's native Solana token launchpad bonding curve protocol quoted directly via RPC.",
    site: "https://raydium.io/launchpad",
    x: "Raydium",
    docs: "https://docs.raydium.io/",
  },
  pancakeswap: {
    name: "PancakeSwap",
    category: "amm",
    kindLabel: "Concentrated liquidity",
    keyed: false,
    summary:
      "PancakeSwap v3 concentrated liquidity pools on Solana, quoted directly from on-chain pool state.",
    site: "https://pancakeswap.finance",
    x: "PancakeSwap",
    docs: "https://docs.pancakeswap.finance/",
  },
  byreal: {
    name: "Byreal",
    category: "amm",
    kindLabel: "Concentrated liquidity",
    keyed: false,
    summary: "Solana-native concentrated liquidity DEX pools quoted directly via RPC tick state.",
    site: "https://www.byreal.io",
    x: "byreal_io",
  },
  saber: {
    name: "Saber",
    category: "amm",
    kindLabel: "StableSwap AMM",
    keyed: false,
    summary:
      "Solana StableSwap invariant AMM built for low-slippage pegged stablecoin and wrapped pairs.",
    site: "https://saberdao.io",
    x: "Saber_HQ",
  },
  sanctum: {
    name: "Sanctum",
    category: "amm",
    kindLabel: "Liquid staking (LST)",
    keyed: false,
    summary:
      "Solana liquid staking router and single-validator stake pool swaps priced from epoch state.",
    site: "https://www.sanctum.so",
    x: "sanctumso",
    docs: "https://learn.sanctum.so/",
  },
  sanctum_infinity: {
    name: "Sanctum Infinity",
    category: "amm",
    kindLabel: "Liquid staking (LST)",
    keyed: false,
    summary:
      "Sanctum's multi-LST liquidity pool enabling direct swaps across Solana liquid staking tokens.",
    site: "https://www.sanctum.so/infinity",
    x: "sanctumso",
    docs: "https://learn.sanctum.so/",
  },
  manifest: {
    name: "Manifest",
    category: "amm",
    kindLabel: "On-chain orderbook",
    keyed: false,
    summary: "Permissionless, zero-fee, formally verified Solana on-chain central limit orderbook.",
    site: "https://manifest.trade",
    x: "ManifestTrade",
    docs: "https://github.com/CKS-Systems/manifest",
  },
  archer: {
    name: "Archer",
    category: "amm",
    kindLabel: "On-chain orderbook",
    keyed: false,
    summary:
      "Solana on-chain orderbook and execution venue quoted directly from live book state via RPC.",
    site: "https://archer.exchange",
  },
  deriverse: {
    name: "Deriverse",
    category: "amm",
    kindLabel: "On-chain orderbook",
    keyed: false,
    summary:
      "Decentralized Solana on-chain orderbook and spot execution engine quoted directly via RPC.",
    site: "https://deriverse.io",
    x: "deriverse_io",
    docs: "https://docs.deriverse.io/",
  },
  dooar: {
    name: "DOOAR",
    category: "amm",
    kindLabel: "Constant-product AMM",
    keyed: false,
    summary:
      "STEPN ecosystem constant-product AMM pools on Solana, quoted directly from vault reserves.",
    site: "https://dooar.com",
    x: "Stepnofficial",
  },
  metadao: {
    name: "MetaDAO",
    category: "amm",
    kindLabel: "Futarchy AMM",
    keyed: false,
    summary:
      "MetaDAO futarchy and conditional-market AMM pools on Solana, quoted directly via RPC.",
    site: "https://metadao.fi",
    x: "MetaDAOProject",
    docs: "https://docs.metadao.fi/",
  },
  omnipair: {
    name: "Omnipair",
    category: "amm",
    kindLabel: "Generalized AMM",
    keyed: false,
    summary:
      "Permissionless Solana generalized AMM pools supporting spot swaps directly from on-chain state.",
    site: "https://omnipair.fi",
    x: "omnipair",
  },
};
