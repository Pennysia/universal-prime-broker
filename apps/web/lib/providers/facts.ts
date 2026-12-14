import type { ProviderId } from "@upb/core/model/offer";
import { DIRECT_PROVIDER_FACTS } from "./facts-direct";

export interface ProviderFact {
  readonly label: string;
  readonly text: string;
}

/** Provider-specific differences displayed on each `/providers/[id]` detail page. */
export const PROVIDER_FACTS: Readonly<Record<ProviderId, readonly ProviderFact[]>> = {
  jupiter: [
    {
      label: "Access",
      text: "Works without an API key; an optional key raises rate limits.",
    },
    {
      label: "Fee handling",
      text: "Zero platform fee requested; pool fees are already inside the quoted output.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia extracts the swap instruction, checks the allowlist, and appends its own minimum check.",
    },
  ],
  raydium: [
    {
      label: "Access",
      text: "Keyless public swap API with direct pool routing across Raydium markets.",
    },
    {
      label: "Fee handling",
      text: "Pool swap fees are embedded in the quote; Pennysia adds no extra fee.",
    },
    {
      label: "On-chain guard",
      text: "Only the verified Raydium swap instruction is kept inside Pennysia's guarded transaction.",
    },
  ],
  raptor: [
    {
      label: "Access",
      text: "Keyless integration with broad coverage across long-tail and major Solana pools.",
    },
    {
      label: "Fee handling",
      text: "Zero partner fee requested; ranked net of estimated priority fees and rent.",
    },
    {
      label: "On-chain guard",
      text: "Single swap instruction extracted, checked against the allowlist, and guarded on-chain.",
    },
  ],
  zerox: [
    { label: "Access", text: "Requires a 0x API key on the server (ZEROX_API_KEY)." },
    {
      label: "Fee handling",
      text: "Platform fees are refused; quotes are ranked strictly by net output to your wallet.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia parses the returned route, rejects unknown programs or foreign signers, and enforces your floor.",
    },
  ],
  titan: [
    { label: "Access", text: "Requires a Titan API key on the server (TITAN_API_KEY)." },
    {
      label: "Routing",
      text: "Queries multiple underlying routers per quote and surfaces the strongest route.",
    },
    {
      label: "On-chain guard",
      text: "Swap instruction is decoded, checked for mints and exact input amount, and wrapped in Pennysia's guard.",
    },
  ],
  okx: [
    {
      label: "Access",
      text: "Requires signed OKX API credentials (OKX_API_KEY, secret, and passphrase).",
    },
    {
      label: "Fee handling",
      text: "Zero commission requested; routes with extra fee accounts are rejected.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia rebuilds the outer transaction, simulates it, and enforces the minimum output on-chain.",
    },
  ],
  dflow: [
    { label: "Access", text: "Requires a DFlow API key on the server (DFLOW_API_KEY)." },
    {
      label: "Instruction check",
      text: "Forward-decodes every action in the swap payload to refuse hidden fee transfers or sponsors.",
    },
    {
      label: "On-chain guard",
      text: "Composed inside Pennysia's guarded transaction and simulated before you sign.",
    },
  ],
  bitget: [
    {
      label: "Access",
      text: "Requires Bitget Wallet API credentials (BITGET_API_KEY and secret).",
    },
    {
      label: "Fee handling",
      text: "Zero-fee routes only; any route adding third-party fee transfers is rejected.",
    },
    {
      label: "On-chain guard",
      text: "Single-step routes verified on-chain with Pennysia's minimum-output assertion.",
    },
  ],
  binance: [
    {
      label: "Access",
      text: "Requires signed Binance Wallet credentials (BINANCE_API_KEY and secret).",
    },
    {
      label: "Fee handling",
      text: "Routes that attempt to open third-party fee accounts at your expense are refused.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia verifies the exact swap instruction and appends an on-chain minimum-output check.",
    },
  ],
  hashflow: [
    {
      label: "Access",
      text: "Requires Hashflow RFQ credentials (HASHFLOW_API_KEY and HASHFLOW_SOURCE).",
    },
    {
      label: "Firm quotes",
      text: "Quotes are signed by a market maker for an exact output amount before expiry.",
    },
    {
      label: "On-chain guard",
      text: "Verified against the Hashflow program allowlist and simulated with Pennysia's minimum check.",
    },
  ],
  liquidmesh: [
    {
      label: "Access",
      text: "Requires signed LiquidMesh API credentials (LIQUIDMESH_API_KEY and private key).",
    },
    {
      label: "Fee handling",
      text: "Ranked net of network fees and any new-account rent, with zero Pennysia fee.",
    },
    {
      label: "On-chain guard",
      text: "Swap instruction checked against the allowlist and wrapped in Pennysia's on-chain guard.",
    },
  ],
  jupiterz: [
    { label: "Access", text: "Requires a JupiterZ API key on the server (JUPITERZ_API_KEY)." },
    {
      label: "Firm quotes",
      text: "Market makers sign firm output quotes before expiry with zero AMM slippage.",
    },
    {
      label: "On-chain guard",
      text: "Verified against the JupiterZ program allowlist and wrapped with Pennysia's minimum check.",
    },
  ],
  oneinch: [
    { label: "Access", text: "Requires a 1inch Portal API key on the server (ONEINCH_API_KEY)." },
    {
      label: "Order creation",
      text: "Deterministic escrow order instruction checked against exact mints and amounts.",
    },
    {
      label: "On-chain guard",
      text: "Zero foreign signers or fee skims; simulated before the wallet signs.",
    },
  ],
  delora: [
    {
      label: "Access",
      text: "Requires Delora credentials on the server (DELORA_API_KEY and DELORA_PROJECT_ID).",
    },
    {
      label: "Fee handling",
      text: "Zero platform fee requested; ranked net of estimated priority fees and rent.",
    },
    {
      label: "On-chain guard",
      text: "Single swap instruction extracted, allowlist-verified, and guarded on-chain.",
    },
  ],
  sunrise: [
    { label: "Access", text: "Requires a Sunrise API key on the server (SUNRISE_API_KEY)." },
    {
      label: "Fee handling",
      text: "Zero partner fee requested; extra fee transfers are refused at parse time.",
    },
    {
      label: "On-chain guard",
      text: "Verified against the Sunrise program allowlist and simulated with Pennysia's floor check.",
    },
  ],
  lifi: [
    {
      label: "Access",
      text: "Works without an API key; an optional key (LIFI_API_KEY) raises rate limits.",
    },
    {
      label: "Routing",
      text: "Meta-aggregates reviewed Solana swap routers and bridges, surfacing the strongest atomic route.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia extracts the allowlisted swap instruction, checks signers, and enforces your floor on-chain.",
    },
  ],
  relay: [
    {
      label: "Access",
      text: "Works without an API key; an optional key (RELAY_API_KEY) raises rate limits.",
    },
    {
      label: "Routing",
      text: "Solver and intent router returning atomic Solana swap instructions and address lookup tables.",
    },
    {
      label: "On-chain guard",
      text: "Foreign signers and unknown programs are refused; Pennysia appends its own minimum-output guard.",
    },
  ],
  debridge: [
    {
      label: "Access",
      text: "Keyless public DLN same-chain Solana estimation and transaction endpoints.",
    },
    {
      label: "Fee handling",
      text: "Zero platform fee requested; ranked strictly by net output after network fees and rent.",
    },
    {
      label: "On-chain guard",
      text: "Pennysia decodes the transaction, extracts the allowlisted swap instruction, and enforces your floor on-chain.",
    },
  ],
  rubic: [
    { label: "Access", text: "Keyless public Rubic API using referrer identification." },
    { label: "Fee handling", text: "Zero protocol and percent fee enforced on every quote." },
    {
      label: "On-chain guard",
      text: "Allowlisted Solana swap instruction extracted and guarded with Pennysia's minimum check.",
    },
  ],
  rango: [
    { label: "Access", text: "Requires a Rango API key on the server (RANGO_API_KEY)." },
    {
      label: "Routing",
      text: "Meta-aggregates Solana routers and returns a serialized v0 swap transaction.",
    },
    {
      label: "On-chain guard",
      text: "Single allowlisted swap instruction extracted and verified against Pennysia's floor.",
    },
  ],
  rocketx: [
    { label: "Access", text: "Requires a RocketX API key on the server (ROCKETX_API_KEY)." },
    {
      label: "DEX-only",
      text: "Strictly restricted to on-chain Solana DEX quotes; CEX and deposit-address routes are refused.",
    },
    {
      label: "On-chain guard",
      text: "Zero partner fee requested; swap instruction extracted and guarded on-chain.",
    },
  ],
  ...DIRECT_PROVIDER_FACTS,
};
