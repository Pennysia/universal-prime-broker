import type { ProviderId } from "@upb/core/model/offer";
import { providerPath } from "./catalog";

export interface DirectAmmInfo {
  readonly id: string;
  readonly logoProvider?: ProviderId;
  readonly logoVenue?: string;
  readonly href: string;
  readonly external?: boolean;
  readonly name: string;
  readonly kind: string;
  readonly summary: string;
}

/** Pure server- and client-safe catalog of the 12 direct on-chain Solana AMMs & orderbooks. */
export const DIRECT_SOLANA_AMMS: readonly DirectAmmInfo[] = [
  {
    id: "raydium-cpmm",
    logoProvider: "raydium_cpmm",
    href: providerPath("raydium_cpmm"),
    name: "Raydium CPMM",
    kind: "Constant-product AMM",
    summary: "Standard xy=k pools supporting SPL Token and Token-2022 mints.",
  },
  {
    id: "raydium-clmm",
    logoProvider: "raydium_clmm",
    href: providerPath("raydium_clmm"),
    name: "Raydium CLMM",
    kind: "Concentrated liquidity",
    summary: "Tick-range concentrated pools for tight major-pair spreads.",
  },
  {
    id: "raydium-amm-v4",
    logoProvider: "raydium_amm",
    href: providerPath("raydium_amm"),
    name: "Raydium AMM v4",
    kind: "Legacy hybrid AMM",
    summary: "Deep legacy Solana pools paired with OpenBook liquidity.",
  },
  {
    id: "orca-whirlpool",
    logoProvider: "orca",
    href: providerPath("orca"),
    name: "Orca Whirlpool",
    kind: "Concentrated liquidity",
    summary: "Concentrated liquidity pools across SOL, stablecoins, and LSTs.",
  },
  {
    id: "meteora-dlmm",
    logoProvider: "meteora_dlmm",
    href: providerPath("meteora_dlmm"),
    name: "Meteora DLMM",
    kind: "Dynamic bin AMM",
    summary: "Zero-slippage discrete price bins with dynamic volatility fees.",
  },
  {
    id: "meteora-damm",
    logoProvider: "meteora_damm_v2",
    href: providerPath("meteora_damm_v2"),
    name: "Meteora DAMM v2",
    kind: "Dynamic AMM",
    summary: "Programmable fee curve pools for high-turnover spot pairs.",
  },
  {
    id: "meteora-pools",
    logoProvider: "meteora_damm_v1",
    href: providerPath("meteora_damm_v1"),
    name: "Meteora Pools",
    kind: "Stable & volatile pools",
    summary: "Multi-asset stable and LST pools with yield-aware reserves.",
  },
  {
    id: "pumpswap",
    logoProvider: "pumpswap",
    href: providerPath("pumpswap"),
    name: "PumpSwap",
    kind: "Constant-product AMM",
    summary: "Native Solana launchpad graduation pools for high-velocity tokens.",
  },
  {
    id: "phoenix",
    logoVenue: "phoenix",
    href: "/perps",
    name: "Phoenix",
    kind: "On-chain CLOB",
    summary: "Crankless central limit order book settling atomically in one tx.",
  },
  {
    id: "lifinity",
    logoVenue: "lifinity",
    href: "https://lifinity.io",
    external: true,
    name: "Lifinity",
    kind: "Proactive MM",
    summary: "Oracle-anchored proactive market maker pools reducing IL.",
  },
  {
    id: "openbook-v2",
    logoVenue: "openbook",
    href: "https://github.com/openbook-dex",
    external: true,
    name: "OpenBook v2",
    kind: "On-chain CLOB",
    summary: "Community-governed central limit order book on Solana mainnet.",
  },
  {
    id: "saros",
    logoVenue: "saros",
    href: "https://saros.xyz",
    external: true,
    name: "Saros",
    kind: "Constant-product AMM",
    summary: "Solana AMM liquidity pools routed across ecosystem pairs.",
  },
];
