import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import { DIRECT_PROVIDER_BASE } from "./catalog-direct";
import { PROVIDER_FACTS, type ProviderFact } from "./facts";

export type ProviderCategoryId = "aggregator" | "rfq" | "amm";

export interface ProviderCategory {
  readonly id: ProviderCategoryId;
  readonly label: string;
  readonly about: string;
}

export interface ProviderProfile {
  readonly id: ProviderId;
  readonly name: string;
  readonly category: ProviderCategoryId;
  readonly kindLabel: string;
  readonly keyed: boolean;
  readonly summary: string;
  readonly site: string;
  readonly x?: string;
  readonly docs?: string;
  readonly differences: readonly ProviderFact[];
}

export const PROVIDER_CATEGORIES: readonly ProviderCategory[] = [
  {
    id: "aggregator",
    label: "Aggregators",
    about: "Route each swap across Solana exchanges and market makers, returning one swap route.",
  },
  {
    id: "rfq",
    label: "Market makers (RFQ)",
    about: "Professional market makers quoting firm, signed prices with no AMM slippage.",
  },
  {
    id: "amm",
    label: "AMM pools",
    about:
      "Direct on-chain Solana DEXs, concentrated liquidity pools, launchpads, LST pools, and orderbooks.",
  },
];

type BaseProfile = Omit<ProviderProfile, "id" | "differences">;

const BASE: Readonly<Record<ProviderId, BaseProfile>> = {
  jupiter: {
    name: "Jupiter",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: false,
    summary: "Solana swap aggregator routing across major DEX pools and market makers.",
    site: "https://jup.ag",
    x: "JupiterExchange",
    docs: "https://dev.jup.ag/",
  },
  raydium: {
    name: "Raydium",
    category: "amm",
    kindLabel: "Exchange (AMM & CLMM)",
    keyed: false,
    summary:
      "One of Solana's primary DEX protocols (AMM v4, CPMM, and CLMM pools), quoted directly.",
    site: "https://raydium.io",
    x: "Raydium",
    docs: "https://docs.raydium.io/",
  },
  raptor: {
    name: "Raptor",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: false,
    summary: "Solana Tracker's swap aggregator routing across dozens of Solana pools and venues.",
    site: "https://www.solanatracker.io/raptor",
    x: "solanatrackr",
    docs: "https://docs.solanatracker.io",
  },
  zerox: {
    name: "0x",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Multi-chain swap aggregator routing Solana liquidity across DEXs and market makers.",
    site: "https://0x.org",
    x: "0xProject",
    docs: "https://0x.org/docs",
  },
  titan: {
    name: "Titan",
    category: "aggregator",
    kindLabel: "Meta-aggregator",
    keyed: true,
    summary: "Meta-aggregator comparing routes across multiple Solana routers including its own.",
    site: "https://titan.exchange",
    x: "Titan_Exchange",
  },
  okx: {
    name: "OKX DEX",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "OKX's on-chain Solana swap aggregator routing across liquidity pools.",
    site: "https://web3.okx.com",
    x: "wallet",
  },
  dflow: {
    name: "DFlow",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Solana order-flow router connecting AMMs and specialized liquidity venues.",
    site: "https://dflow.net",
    x: "dflow",
  },
  bitget: {
    name: "Bitget Wallet",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Bitget Wallet's Solana swap aggregator routing across on-chain exchanges.",
    site: "https://web3.bitget.com",
    x: "BitgetWallet",
    docs: "https://web3.bitget.com/docs",
  },
  binance: {
    name: "Binance Wallet",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Binance Wallet's Solana swap router comparing multiple liquidity venues.",
    site: "https://web3.binance.com",
  },
  hashflow: {
    name: "Hashflow",
    category: "rfq",
    kindLabel: "Market makers (RFQ)",
    keyed: true,
    summary: "Professional market makers quoting firm, signed RFQ prices with zero AMM slippage.",
    site: "https://www.hashflow.com",
    x: "hashflow",
    docs: "https://docs.hashflow.com/hashflow",
  },
  liquidmesh: {
    name: "LiquidMesh",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Solana swap aggregator routing across AMM pools and market-maker liquidity.",
    site: "https://liquidmesh.io",
    docs: "https://docs.liquidmesh.io",
  },
  jupiterz: {
    name: "JupiterZ",
    category: "rfq",
    kindLabel: "Market makers (RFQ)",
    keyed: true,
    summary: "Jupiter's firm-quote RFQ orderflow engine with zero AMM price impact.",
    site: "https://jup.ag",
    x: "JupiterExchange",
    docs: "https://dev.jup.ag/",
  },
  oneinch: {
    name: "1inch",
    category: "rfq",
    kindLabel: "Market makers (Fusion)",
    keyed: true,
    summary: "1inch Solana intent-based swap quoting with Dutch-auction resolver fills.",
    site: "https://1inch.io",
    x: "1inch",
    docs: "https://portal.1inch.dev/",
  },
  delora: {
    name: "Delora",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Solana multi-venue swap router quoting deep on-chain liquidity pools.",
    site: "https://delora.build",
  },
  sunrise: {
    name: "Sunrise",
    category: "aggregator",
    kindLabel: "Swap aggregator",
    keyed: true,
    summary: "Solana router aggregating major AMMs and concentrated liquidity pools.",
    site: "https://sunrise.trade",
  },
  lifi: {
    name: "LI.FI",
    category: "aggregator",
    kindLabel: "Meta-aggregator",
    keyed: false,
    summary:
      "Solana and cross-chain meta-aggregator routing over reviewed Solana routers and bridges.",
    site: "https://li.fi",
    x: "lifiprotocol",
    docs: "https://docs.li.fi",
  },
  relay: {
    name: "Relay",
    category: "aggregator",
    kindLabel: "Intent router",
    keyed: false,
    summary:
      "Solver and intent execution router delivering atomic Solana instructions and cross-chain fills.",
    site: "https://relay.link",
    x: "RelayProtocol",
    docs: "https://docs.relay.link",
  },
  debridge: {
    name: "deBridge DLN",
    category: "aggregator",
    kindLabel: "Intent network",
    keyed: false,
    summary: "Same-chain Solana swap and cross-chain intent liquidity network.",
    site: "https://debridge.finance",
    x: "deBridgeFinance",
    docs: "https://docs.debridge.finance",
  },
  rubic: {
    name: "Rubic",
    category: "aggregator",
    kindLabel: "Meta-aggregator",
    keyed: false,
    summary: "Multi-chain meta-aggregator routing same-chain Solana swaps with zero platform fee.",
    site: "https://rubic.exchange",
    x: "CryptoRubic",
    docs: "https://docs.rubic.finance",
  },
  rango: {
    name: "Rango",
    category: "aggregator",
    kindLabel: "Meta-aggregator",
    keyed: true,
    summary: "Multi-chain DEX and bridge meta-aggregator routing on-chain Solana swaps.",
    site: "https://rango.exchange",
    x: "RangoExchange",
    docs: "https://docs.rango.exchange",
  },
  rocketx: {
    name: "RocketX",
    category: "aggregator",
    kindLabel: "Meta-aggregator",
    keyed: true,
    summary: "Hybrid aggregator restricted to verified on-chain Solana DEX swap routes.",
    site: "https://www.rocketx.exchange",
    x: "RocketXexchange",
  },
  ...DIRECT_PROVIDER_BASE,
};

export const PROVIDER_PROFILES: readonly ProviderProfile[] = PROVIDER_ORDER.map((id) => ({
  id,
  ...BASE[id],
  differences: PROVIDER_FACTS[id],
}));

export function providerProfile(id: string): ProviderProfile | null {
  return Object.hasOwn(BASE, id)
    ? {
        id: id as ProviderId,
        ...BASE[id as ProviderId],
        differences: PROVIDER_FACTS[id as ProviderId],
      }
    : null;
}

export function providerPath(id: string): string {
  return `/providers/${encodeURIComponent(id)}`;
}

export function tokenPath(symbol: string): string {
  return `/t/${encodeURIComponent(symbol)}`;
}
