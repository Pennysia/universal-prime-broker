/**
 * Provider-specific facts for the 22 direct on-chain Solana liquidity venues
 * shown on `/providers/[id]` detail pages.
 */
import type { DirectProviderId } from "./catalog-direct";

export interface DirectProviderFact {
  readonly label: string;
  readonly text: string;
}

function directFacts(access: string, fee: string, guard: string): readonly DirectProviderFact[] {
  return [
    { label: "Access", text: access },
    { label: "Fee handling", text: fee },
    { label: "On-chain guard", text: guard },
  ];
}

export const DIRECT_PROVIDER_FACTS: Readonly<
  Record<DirectProviderId, readonly DirectProviderFact[]>
> = {
  raydium_cpmm: directFacts(
    "Keyless on-chain quoting from Raydium CPMM pool vaults via Solana RPC.",
    "Exact constant-product pool fee math in bigint; zero Pennysia markup added.",
    "Re-quotes live vaults before signing and asserts your minimum output on-chain.",
  ),
  raydium_amm: directFacts(
    "Keyless on-chain quoting directly from Raydium AMM v4 vault and market accounts.",
    "Pool swap fees computed directly in bigint from on-chain AMM parameters.",
    "Verifies the Raydium AMM v4 instruction allowlist and enforces your signed floor.",
  ),
  raydium_clmm: directFacts(
    "Keyless on-chain quoting across Raydium CLMM pool state and tick arrays via RPC.",
    "Exact concentrated-liquidity tick-crossing fee math in bigint; zero Pennysia fee.",
    "Re-quotes live ticks before signing and wraps the swap with Pennysia's minimum check.",
  ),
  orca: directFacts(
    "Keyless on-chain quoting from Orca Whirlpool state and tick arrays via Solana RPC.",
    "Whirlpool tier fees computed in exact bigint; zero Pennysia fee added.",
    "Checks the Orca Whirlpool allowlist, simulates on RPC, and enforces your floor on-chain.",
  ),
  meteora_dlmm: directFacts(
    "Keyless on-chain quoting from Meteora DLMM active bin arrays directly via RPC.",
    "Exact discrete-bin base and dynamic volatility fees computed in bigint.",
    "Verifies the Meteora DLMM instruction allowlist and asserts your minimum output on-chain.",
  ),
  meteora_damm_v2: directFacts(
    "Keyless on-chain quoting directly from Meteora DAMM v2 pool accounts via Solana RPC.",
    "Programmable pool fee curves evaluated in exact bigint; zero Pennysia markup.",
    "Simulates the direct DAMM v2 swap on RPC and enforces your signed minimum output.",
  ),
  meteora_damm_v1: directFacts(
    "Keyless on-chain quoting from Meteora DAMM v1 pool and yield vault state via RPC.",
    "Pool and vault withdrawal math calculated in exact bigint with zero extra platform fee.",
    "Allowlist-verified DAMM v1 instruction wrapped with Pennysia's on-chain minimum guard.",
  ),
  meteora_dbc: directFacts(
    "Keyless on-chain quoting directly from Meteora Dynamic Bonding Curve state via RPC.",
    "Bonding-curve fee schedule computed in exact bigint; zero Pennysia fee added.",
    "Re-checks live curve reserves before signing and enforces your minimum output on-chain.",
  ),
  pumpswap: directFacts(
    "Keyless on-chain quoting directly from PumpSwap constant-product pool reserves via RPC.",
    "Exact xy=k LP and protocol fees evaluated in bigint; zero Pennysia markup.",
    "Verifies the PumpSwap program allowlist, simulates on RPC, and asserts your floor.",
  ),
  pumpfun: directFacts(
    "Keyless on-chain quoting from live Pump.fun bonding-curve accounts via Solana RPC.",
    "Curve fee math calculated in exact bigint directly from on-chain global config.",
    "Simulates against live bonding-curve state and enforces your minimum output on-chain.",
  ),
  launchlab: directFacts(
    "Keyless on-chain quoting from Raydium LaunchLab bonding-curve accounts via RPC.",
    "Launchpad curve fees evaluated in exact bigint; zero Pennysia platform fee.",
    "Allowlist-verified LaunchLab swap instruction guarded by Pennysia's on-chain floor.",
  ),
  pancakeswap: directFacts(
    "Keyless on-chain quoting from PancakeSwap Solana CLMM pools and tick arrays via RPC.",
    "Exact concentrated-liquidity pool fee math in bigint; zero Pennysia fee added.",
    "Checks the PancakeSwap Solana program allowlist and enforces your signed minimum output.",
  ),
  byreal: directFacts(
    "Keyless on-chain quoting from Byreal concentrated-liquidity pool accounts via Solana RPC.",
    "Tick-range swap fee math computed in exact bigint with zero extra platform fee.",
    "Simulates the direct Byreal swap on RPC and asserts your minimum output on-chain.",
  ),
  saber: directFacts(
    "Keyless on-chain quoting directly from Saber StableSwap vault balances via Solana RPC.",
    "Exact StableSwap invariant and admin fee math in bigint; zero Pennysia fee added.",
    "Re-quotes live vaults before signing and enforces your signed minimum output on-chain.",
  ),
  sanctum: directFacts(
    "Keyless on-chain quoting from Sanctum stake pool and epoch state via Solana RPC.",
    "Stake-pool deposit and withdrawal fees computed in exact bigint; zero Pennysia markup.",
    "Verifies Sanctum program instructions, simulates on RPC, and enforces your floor.",
  ),
  sanctum_infinity: directFacts(
    "Keyless on-chain quoting from Sanctum Infinity multi-LST pool reserves via Solana RPC.",
    "Dynamic LST pool pricing and rebalance fees evaluated in exact bigint; zero extra fee.",
    "Allowlist-verified Infinity swap instruction guarded by Pennysia's on-chain minimum check.",
  ),
  manifest: directFacts(
    "Keyless on-chain quoting directly from Manifest central limit orderbook resting orders.",
    "Zero protocol taker fee on Manifest; ranked net of Solana network fees and rent.",
    "Walks live on-chain book levels before signing and enforces your minimum output on-chain.",
  ),
  archer: directFacts(
    "Keyless on-chain quoting directly from Archer Solana orderbook accounts via RPC.",
    "Orderbook fill amounts and venue fees computed in exact bigint; zero Pennysia fee.",
    "Allowlist-verified Archer instruction simulated on RPC with Pennysia's floor guard.",
  ),
  deriverse: directFacts(
    "Keyless on-chain quoting from Deriverse Solana orderbook state via Solana RPC.",
    "Spot orderbook taker fees computed in exact bigint; zero Pennysia markup added.",
    "Verifies the Deriverse program allowlist and enforces your signed minimum output on-chain.",
  ),
  dooar: directFacts(
    "Keyless on-chain quoting directly from DOOAR constant-product vaults via Solana RPC.",
    "Exact xy=k pool fee math in bigint; zero Pennysia platform fee added.",
    "Re-quotes live vault reserves before signing and asserts your minimum output on-chain.",
  ),
  metadao: directFacts(
    "Keyless on-chain quoting from MetaDAO futarchy AMM pool accounts via Solana RPC.",
    "Exact on-chain AMM pool fee math in bigint with zero Pennysia markup.",
    "Allowlist-verified MetaDAO instruction simulated on RPC with on-chain floor protection.",
  ),
  omnipair: directFacts(
    "Keyless on-chain quoting directly from Omnipair generalized AMM pools via Solana RPC.",
    "Exact invariant and pool fee math in bigint; zero Pennysia platform fee added.",
    "Simulates against live pool state and asserts your minimum output on-chain.",
  ),
};
