/**
 * Provider-specific facts for the 22 direct on-chain Solana liquidity venues
 * shown on `/providers/[id]` detail pages.
 */
import type { DirectProviderId } from "./catalog-direct";

export interface DirectProviderFact {
  readonly label: string;
  readonly text: string;
}

function directFacts(liquidity: string, fee: string, guard: string): readonly DirectProviderFact[] {
  return [
    { label: "Liquidity", text: liquidity },
    { label: "Fee handling", text: fee },
    { label: "On-chain guard", text: guard },
  ];
}

export const DIRECT_PROVIDER_FACTS: Readonly<
  Record<DirectProviderId, readonly DirectProviderFact[]>
> = {
  raydium_cpmm: directFacts(
    "Direct on-chain Raydium CPMM pools supporting both SPL Token and Token-2022 pairs.",
    "Standard constant-product pool fees are included in the quoted output; 0% Pennysia markup.",
    "Quotes live pool vaults before signing and enforces your minimum output on-chain.",
  ),
  raydium_amm: directFacts(
    "Direct on-chain Raydium AMM v4 pools with deep legacy Solana pair liquidity.",
    "Pool swap fees are reflected directly in the quote; Pennysia adds 0% extra fee.",
    "Verifies the Raydium AMM v4 allowlist and enforces your signed minimum output.",
  ),
  raydium_clmm: directFacts(
    "Direct Raydium concentrated liquidity pools delivering tight spreads on major pairs.",
    "Concentrated-liquidity tier fees are included in the quote with zero Pennysia fee.",
    "Re-quotes live liquidity ticks before signing and wraps the swap with Pennysia's floor check.",
  ),
  orca: directFacts(
    "Direct Orca Whirlpool concentrated liquidity across SOL, stablecoins, and ecosystem pairs.",
    "Whirlpool tier fees are already reflected in the quoted output; 0% Pennysia fee.",
    "Verified against the Orca Whirlpool allowlist, simulated, and guarded on-chain.",
  ),
  meteora_dlmm: directFacts(
    "Direct Meteora DLMM discrete price bins offering low-slippage execution around active ranges.",
    "Base and dynamic volatility fees are included directly in the quote; 0% Pennysia fee.",
    "Verifies the Meteora DLMM allowlist and enforces your signed minimum output on-chain.",
  ),
  meteora_damm_v2: directFacts(
    "Direct Meteora DAMM v2 pools with programmable fee schedules for active spot pairs.",
    "Pool fee curves are reflected in the quoted output; zero Pennysia platform markup.",
    "Simulated before signing with your minimum output enforced on-chain.",
  ),
  meteora_damm_v1: directFacts(
    "Direct Meteora DAMM v1 constant-product and stable pools backed by dynamic yield vaults.",
    "Pool fees are included in the quoted output with zero extra Pennysia fee.",
    "Allowlist-verified DAMM v1 swap wrapped with Pennysia's on-chain minimum guard.",
  ),
  meteora_dbc: directFacts(
    "Direct Meteora Dynamic Bonding Curve launchpad pools quoted against live curve state.",
    "Bonding-curve fees are already reflected in the quote; zero Pennysia fee added.",
    "Re-checks live curve reserves before signing and enforces your minimum output on-chain.",
  ),
  pumpswap: directFacts(
    "Direct PumpSwap constant-product pools for graduated high-velocity Solana tokens.",
    "LP and protocol fees are reflected in the quoted output; zero Pennysia markup.",
    "Verifies the PumpSwap allowlist, simulates before signing, and enforces your floor.",
  ),
  pumpfun: directFacts(
    "Direct Pump.fun bonding-curve liquidity for newly launched Solana tokens.",
    "Bonding-curve fees are included directly in the quoted output; 0% Pennysia fee.",
    "Simulates against live curve state and enforces your minimum output on-chain.",
  ),
  launchlab: directFacts(
    "Direct Raydium LaunchLab bonding-curve pools for new Solana token launches.",
    "Launchpad curve fees are reflected in the quote; zero Pennysia platform fee.",
    "Allowlist-verified LaunchLab swap guarded by Pennysia's on-chain minimum check.",
  ),
  pancakeswap: directFacts(
    "Direct PancakeSwap v3 concentrated liquidity pools on Solana.",
    "Concentrated-liquidity pool fees are included in the quote; zero Pennysia fee added.",
    "Checks the PancakeSwap Solana allowlist and enforces your signed minimum output.",
  ),
  byreal: directFacts(
    "Direct Byreal concentrated liquidity pools across Solana spot pairs.",
    "Pool swap fees are already reflected in the quote with zero extra Pennysia fee.",
    "Simulates the direct swap before signing and enforces your minimum output on-chain.",
  ),
  saber: directFacts(
    "Direct Saber StableSwap pools designed for low-slippage stablecoin and pegged swaps.",
    "StableSwap pool fees are included in the quoted output; zero Pennysia fee added.",
    "Re-quotes live vaults before signing and enforces your signed minimum output on-chain.",
  ),
  sanctum: directFacts(
    "Direct Sanctum stake-pool liquidity for liquid staking tokens priced from live epoch state.",
    "Stake-pool deposit and withdrawal fees are included in the quote; 0% Pennysia markup.",
    "Verifies Sanctum instructions, simulates before signing, and enforces your floor.",
  ),
  sanctum_infinity: directFacts(
    "Direct Sanctum Infinity multi-LST pool enabling efficient swaps between liquid staking tokens.",
    "Dynamic LST pool fees are reflected in the quoted output; zero extra Pennysia fee.",
    "Allowlist-verified Infinity swap guarded by Pennysia's on-chain minimum check.",
  ),
  manifest: directFacts(
    "Direct Manifest on-chain central limit orderbook matching against resting limit orders.",
    "Zero protocol taker fee on Manifest; ranked net of Solana network fees and rent.",
    "Reads live orderbook levels before signing and enforces your minimum output on-chain.",
  ),
  archer: directFacts(
    "Direct Archer on-chain Solana orderbook liquidity for tight spot execution.",
    "Venue fill fees are reflected in the quote; zero Pennysia markup added.",
    "Allowlist-verified Archer swap simulated before signing with on-chain floor protection.",
  ),
  deriverse: directFacts(
    "Direct Deriverse on-chain Solana spot orderbook liquidity.",
    "Orderbook taker fees are included in the quoted output; zero Pennysia markup.",
    "Verifies the Deriverse allowlist and enforces your signed minimum output on-chain.",
  ),
  dooar: directFacts(
    "Direct DOOAR constant-product AMM pools on Solana.",
    "Standard pool fees are reflected directly in the quoted output; 0% Pennysia fee.",
    "Re-quotes live pool reserves before signing and enforces your minimum output on-chain.",
  ),
  metadao: directFacts(
    "Direct MetaDAO futarchy and conditional-market AMM pools on Solana.",
    "On-chain AMM pool fees are included in the quote with zero Pennysia markup.",
    "Allowlist-verified MetaDAO swap simulated before signing with on-chain floor protection.",
  ),
  omnipair: directFacts(
    "Direct Omnipair generalized AMM pools supporting permissionless Solana spot swaps.",
    "Pool fees are reflected in the quoted output; zero Pennysia platform fee added.",
    "Simulates against live pool state and enforces your minimum output on-chain.",
  ),
};
