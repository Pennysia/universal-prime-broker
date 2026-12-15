import type { ProviderId } from "@upb/core/model/offer";
import { DIRECT_PROVIDER_FACTS } from "./facts-direct";

export interface ProviderFact {
  readonly label: string;
  readonly text: string;
}

function facts(
  first: readonly [string, string],
  second: readonly [string, string],
  third: readonly [string, string],
): readonly ProviderFact[] {
  return [
    { label: first[0], text: first[1] },
    { label: second[0], text: second[1] },
    { label: third[0], text: third[1] },
  ];
}

/** Provider-specific differences displayed on each `/providers/[id]` detail page. */
export const PROVIDER_FACTS: Readonly<Record<ProviderId, readonly ProviderFact[]>> = {
  jupiter: facts(
    [
      "Liquidity",
      "Aggregates major Solana DEX pools, concentrated liquidity venues, and market makers in one quote.",
    ],
    [
      "Fee handling",
      "Pool fees are already reflected inside the quoted output; Pennysia adds 0% platform fee.",
    ],
    [
      "On-chain guard",
      "Verified against Pennysia's safety checks with your signed minimum output enforced on-chain.",
    ],
  ),
  raydium: facts(
    [
      "Liquidity",
      "Direct pool routing across Raydium AMM v4, CPMM, and concentrated liquidity markets.",
    ],
    ["Fee handling", "Pool swap fees are embedded in the quote; Pennysia adds no extra fee."],
    [
      "On-chain guard",
      "Only the verified Raydium swap instruction is included inside your guarded transaction.",
    ],
  ),
  raptor: facts(
    [
      "Liquidity",
      "Broad Solana DEX coverage across both deep blue-chip pairs and long-tail ecosystem pools.",
    ],
    [
      "Fee handling",
      "Ranked strictly by net output to your wallet after estimated network fees and account rent.",
    ],
    ["On-chain guard", "Single verified swap route checked and guarded on-chain before you sign."],
  ),
  zerox: facts(
    [
      "Liquidity",
      "Multi-source Solana swap routing drawing from major AMMs and private market-maker quotes.",
    ],
    [
      "Fee handling",
      "Quotes are ranked strictly by net output to your wallet with zero Pennysia markup.",
    ],
    [
      "On-chain guard",
      "Route is checked for safe accounts and signers, simulated, and protected by your signed floor.",
    ],
  ),
  titan: facts(
    [
      "Routing",
      "Meta-aggregates multiple Solana swap routers per quote and surfaces the strongest route.",
    ],
    ["Fee handling", "Any venue fee is already inside the quoted output; Pennysia adds 0% fee."],
    [
      "On-chain guard",
      "Verified for exact input mint and amount, then wrapped in Pennysia's on-chain minimum check.",
    ],
  ),
  okx: facts(
    [
      "Liquidity",
      "On-chain Solana swap routing across leading DEX pools and concentrated liquidity venues.",
    ],
    [
      "Fee handling",
      "Zero Pennysia commission; routes with unexpected fee accounts are rejected automatically.",
    ],
    [
      "On-chain guard",
      "Simulated before you sign with your minimum output enforced directly on-chain.",
    ],
  ),
  dflow: facts(
    [
      "Liquidity",
      "Solana order-flow router connecting on-chain AMMs and specialized liquidity venues.",
    ],
    [
      "Safety check",
      "Every action in the swap route is verified before signing to prevent hidden fee transfers.",
    ],
    [
      "On-chain guard",
      "Composed inside Pennysia's guarded transaction and simulated before you sign.",
    ],
  ),
  bitget: facts(
    ["Liquidity", "Multi-venue Solana swap aggregation routing across deep on-chain pools."],
    [
      "Fee handling",
      "Ranked purely by net output after protocol and network fees, with 0% Pennysia fee.",
    ],
    [
      "On-chain guard",
      "Single-step routes verified on-chain with Pennysia's minimum-output protection.",
    ],
  ),
  binance: facts(
    ["Liquidity", "Solana DEX router comparing multiple on-chain liquidity venues per swap."],
    [
      "Fee handling",
      "Routes that attempt to add unexpected third-party fee accounts are automatically refused.",
    ],
    [
      "On-chain guard",
      "Verified swap route simulated before signing with your minimum output enforced on-chain.",
    ],
  ),
  hashflow: facts(
    [
      "Firm quotes",
      "Professional market makers sign firm quotes for an exact output amount before expiry.",
    ],
    [
      "Slippage",
      "Zero AMM price impact on filled RFQ orders, often winning on larger trade sizes.",
    ],
    [
      "On-chain guard",
      "Verified against the Hashflow program allowlist and simulated with Pennysia's floor check.",
    ],
  ),
  liquidmesh: facts(
    [
      "Liquidity",
      "Routes across Solana AMM pools and market-maker liquidity to improve execution on size.",
    ],
    [
      "Fee handling",
      "Ranked net of network fees and any new-account rent, with zero Pennysia fee.",
    ],
    [
      "On-chain guard",
      "Swap route checked against Pennysia's allowlist and wrapped in an on-chain minimum check.",
    ],
  ),
  jupiterz: facts(
    ["Firm quotes", "Market makers quote firm output prices before expiry with zero AMM slippage."],
    [
      "Execution",
      "Competes directly against on-chain AMMs and aggregators for every eligible Solana pair.",
    ],
    [
      "On-chain guard",
      "Verified against the JupiterZ program allowlist and wrapped with Pennysia's minimum check.",
    ],
  ),
  oneinch: facts(
    [
      "Execution",
      "Intent-based swap quoting backed by competing resolvers filling against live liquidity.",
    ],
    [
      "Order protection",
      "Deterministic escrow order verified against exact token mints and output floor.",
    ],
    [
      "On-chain guard",
      "Zero hidden fee skims or foreign signers; simulated before your wallet signs.",
    ],
  ),
  delora: facts(
    [
      "Liquidity",
      "Multi-venue Solana swap router sourcing competitive quotes across on-chain pools.",
    ],
    ["Fee handling", "Zero Pennysia fee; ranked net of estimated priority fees and account rent."],
    [
      "On-chain guard",
      "Single verified swap route guarded on-chain with your signed minimum output.",
    ],
  ),
  sunrise: facts(
    ["Liquidity", "Solana routing engine aggregating major AMMs and concentrated liquidity pools."],
    [
      "Fee handling",
      "Zero Pennysia markup; extra unexpected fee transfers are refused automatically.",
    ],
    [
      "On-chain guard",
      "Verified against the Sunrise program allowlist and simulated with Pennysia's floor check.",
    ],
  ),
  lifi: facts(
    [
      "Routing",
      "Meta-aggregates reviewed Solana swap routers to surface the strongest atomic on-chain route.",
    ],
    [
      "Fee handling",
      "Any venue fee is shown transparently inside the quote; Pennysia adds 0% platform fee.",
    ],
    [
      "On-chain guard",
      "Allowlist-verified swap instruction with your signed minimum output enforced on-chain.",
    ],
  ),
  relay: facts(
    ["Routing", "Solver and intent router delivering fast atomic Solana swap execution."],
    [
      "Fee handling",
      "Ranked strictly by net tokens delivered to your wallet with 0% Pennysia fee.",
    ],
    [
      "On-chain guard",
      "Foreign signers and unknown programs are refused; Pennysia enforces your minimum floor.",
    ],
  ),
  debridge: facts(
    [
      "Routing",
      "Same-chain Solana liquidity routing powered by the deBridge DLN execution engine.",
    ],
    [
      "Fee handling",
      "Zero Pennysia fee; ranked strictly by net output after network fees and account rent.",
    ],
    [
      "On-chain guard",
      "Decoded, allowlist-verified, and protected with Pennysia's on-chain minimum check.",
    ],
  ),
  rubic: facts(
    [
      "Routing",
      "Meta-aggregator comparing Solana DEX liquidity routes for atomic same-chain swaps.",
    ],
    ["Fee handling", "Ranked net of all route and network costs with zero Pennysia markup."],
    [
      "On-chain guard",
      "Allowlisted Solana swap route guarded on-chain with your signed minimum output.",
    ],
  ),
  rango: facts(
    [
      "Routing",
      "Meta-aggregates Solana DEX routers to uncover competitive atomic on-chain swap paths.",
    ],
    ["Fee handling", "Quoted output reflects all route fees; Pennysia adds 0% platform markup."],
    [
      "On-chain guard",
      "Single allowlisted swap route verified against your signed minimum output.",
    ],
  ),
  rocketx: facts(
    [
      "DEX-only",
      "Strictly restricted to non-custodial on-chain Solana DEX swaps—custodial routes are excluded.",
    ],
    ["Fee handling", "Ranked purely by net output delivered to your wallet with 0% Pennysia fee."],
    [
      "On-chain guard",
      "Swap instruction verified against Pennysia's safety checks and guarded on-chain.",
    ],
  ),
  ...DIRECT_PROVIDER_FACTS,
};
