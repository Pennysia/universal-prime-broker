/**
 * Static non-secret catalog metadata for every spot provider, perps venue, and infrastructure
 * integration surfaced in the Admin Console snapshot. Never holds credentials or URLs.
 */
import { type KeyedProvider, PROVIDER_VARS } from "@upb/config/schema";
import type { AdminIntegrationCategory, ALL_PERPS_VENUE_IDS } from "@upb/core/contract/admin";
import type { ProviderId, ProviderKind } from "@upb/core/model/offer";
import { DIRECT_VENUE_IDS } from "@upb/sources/direct/entries";
import { PROVIDER_ENTRIES, type ProviderEntry } from "@upb/sources/registry";

export interface SpotProviderMeta {
  readonly name: string;
  readonly category: Extract<
    AdminIntegrationCategory,
    "spot_aggregator" | "spot_escrow" | "spot_direct_amm"
  >;
  readonly kind: ProviderKind;
  readonly notes: string;
}

export interface PerpsVenueMeta {
  readonly id: (typeof ALL_PERPS_VENUE_IDS)[number];
  readonly name: string;
  readonly kind: string;
  readonly envKeys: readonly string[];
  readonly notes: string;
}

const DIRECT_SET: ReadonlySet<string> = new Set(DIRECT_VENUE_IDS);

export const SPOT_PROVIDER_META: Readonly<Record<ProviderId, SpotProviderMeta>> = Object.freeze({
  jupiter: {
    name: "Jupiter",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap aggregator (optional API key for higher rate limits)",
  },
  raptor: {
    name: "Raptor",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Keyless atomic Solana swap aggregator",
  },
  raydium: {
    name: "Raydium Router",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Keyless atomic Raydium trade router",
  },
  zerox: {
    name: "0x",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap aggregator via 0x API",
  },
  titan: {
    name: "Titan",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana meta-aggregator via Titan",
  },
  okx: {
    name: "OKX DEX",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana DEX aggregator via OKX Web3 API",
  },
  dflow: {
    name: "DFlow",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap router via DFlow",
  },
  bitget: {
    name: "Bitget Wallet",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap aggregator via Bitget Wallet API",
  },
  binance: {
    name: "Binance Web3",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap router via Binance Web3",
  },
  hashflow: {
    name: "Hashflow",
    category: "spot_escrow",
    kind: "rfq",
    notes: "Firm RFQ market-maker swap with signed quotes",
  },
  liquidmesh: {
    name: "LiquidMesh",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap router via LiquidMesh",
  },
  jupiterz: {
    name: "JupiterZ RFQ",
    category: "spot_escrow",
    kind: "rfq",
    notes: "Firm RFQ market-maker swap via JupiterZ",
  },
  oneinch: {
    name: "1inch Fusion",
    category: "spot_escrow",
    kind: "rfq",
    notes: "Async on-chain escrow intent auction via 1inch Fusion",
  },
  delora: {
    name: "DeLora",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap aggregator via DeLora",
  },
  sunrise: {
    name: "Sunrise",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana swap router via Sunrise",
  },
  lifi: {
    name: "LI.FI",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana meta-aggregator (optional API key for higher limits)",
  },
  relay: {
    name: "Relay",
    category: "spot_escrow",
    kind: "intent",
    notes: "Solver intent swap via Relay (optional API key)",
  },
  debridge: {
    name: "deBridge DLN",
    category: "spot_escrow",
    kind: "intent",
    notes: "Keyless solver intent swap via deBridge DLN",
  },
  rubic: {
    name: "Rubic",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Keyless atomic Solana meta-aggregator",
  },
  rango: {
    name: "Rango",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana meta-aggregator via Rango Exchange",
  },
  rocketx: {
    name: "RocketX",
    category: "spot_aggregator",
    kind: "aggregator",
    notes: "Atomic Solana DEX aggregator via RocketX",
  },
  raydium_cpmm: directMeta("Raydium CPMM"),
  raydium_amm: directMeta("Raydium AMM v4"),
  raydium_clmm: directMeta("Raydium CLMM"),
  orca: directMeta("Orca Whirlpools"),
  meteora_dlmm: directMeta("Meteora DLMM"),
  meteora_damm_v2: directMeta("Meteora DAMM v2"),
  meteora_damm_v1: directMeta("Meteora DAMM v1"),
  meteora_dbc: directMeta("Meteora DBC"),
  pumpswap: directMeta("PumpSwap"),
  pumpfun: directMeta("pump.fun"),
  launchlab: directMeta("Raydium LaunchLab"),
  pancakeswap: directMeta("PancakeSwap CLMM"),
  byreal: directMeta("Byreal CLMM"),
  saber: directMeta("Saber StableSwap"),
  sanctum: directMeta("Sanctum Stake Pool"),
  sanctum_infinity: directMeta("Sanctum Infinity"),
  manifest: directMeta("Manifest CLOB"),
  archer: directMeta("Archer"),
  deriverse: directMeta("Deriverse"),
  dooar: directMeta("DOOAR v2"),
  metadao: directMeta("MetaDAO AMM"),
  omnipair: directMeta("Omnipair"),
});

function directMeta(name: string): SpotProviderMeta {
  return {
    name,
    category: "spot_direct_amm",
    kind: "amm",
    notes: "Keyless direct on-chain Solana pool execution via RPC",
  };
}

export const PERPS_VENUE_META: readonly PerpsVenueMeta[] = Object.freeze([
  {
    id: "pacifica",
    name: "Pacifica",
    kind: "solana_clob",
    envKeys: ["PACIFICA_API_KEY"],
    notes: "Solana-native CLOB perps (open, close, deposit, withdraw; optional API key)",
  },
  {
    id: "phoenix",
    name: "Phoenix Perps",
    kind: "solana_clob",
    envKeys: [],
    notes: "Keyless Solana-native CLOB perps (deposit, withdraw, L2 orderbook)",
  },
  {
    id: "jupiter_perps",
    name: "Jupiter Perps",
    kind: "solana_pool",
    envKeys: [],
    notes: "Keyless on-chain Solana perps pool via RPC (open, close)",
  },
  {
    id: "gmtrade",
    name: "GMTrade",
    kind: "solana_perps",
    envKeys: [],
    notes: "Keyless on-chain Solana perps via gmsol_store RPC (open, close, live positions)",
  },
  {
    id: "bulk",
    name: "Bulk",
    kind: "solana_clob",
    envKeys: [],
    notes: "Keyless Solana-native validator-embedded CLOB perps (open, close, deposit, withdraw)",
  },
  {
    id: "bullet",
    name: "Bullet",
    kind: "solana_clob",
    envKeys: [],
    notes: "Keyless Solana network-extension CLOB L2 book & hourly funding",
  },
  {
    id: "imperial",
    name: "Imperial",
    kind: "solana_clob",
    envKeys: [],
    notes: "Keyless Solana Armada CLOB L2 orderbook & funding comparison",
  },
  {
    id: "velocity",
    name: "Velocity",
    kind: "solana_clob",
    envKeys: [],
    notes: "Keyless Solana DLOB + vAMM L2 orderbook & funding comparison",
  },
  {
    id: "hyperliquid",
    name: "Hyperliquid",
    kind: "omnichain_perps",
    envKeys: [],
    notes: "Paused by default (non-Solana EVM); enable in Admin for multi-chain L2 & funding",
  },
  {
    id: "orderly",
    name: "Orderly",
    kind: "omnichain_perps",
    envKeys: [],
    notes: "Offline until Orderly Broker ID & credentials are configured",
  },
  {
    id: "lighter",
    name: "Lighter",
    kind: "omnichain_perps",
    envKeys: [],
    notes:
      "Paused by default (non-Solana zk-L2); enable in Admin for multi-chain markets & funding",
  },
  {
    id: "aster",
    name: "Aster",
    kind: "omnichain_perps",
    envKeys: [],
    notes: "Paused by default (non-Solana EVM); enable in Admin for multi-chain L2 & funding",
  },
  {
    id: "backpack",
    name: "Backpack",
    kind: "omnichain_perps",
    envKeys: [],
    notes: "Paused by default (off-chain CEX); enable in Admin for multi-chain L2 & funding",
  },
]);

export const PROVIDER_ENTRY_MAP: ReadonlyMap<ProviderId, ProviderEntry> = new Map(
  PROVIDER_ENTRIES.map((e) => [e.id, e]),
);
export const isDirectProvider = (id: ProviderId): boolean => DIRECT_SET.has(id);
export function envKeysForProvider(id: ProviderId): string[] {
  const v = PROVIDER_VARS[id as KeyedProvider] as
    | { key: string; secret?: string; passphrase?: string; project?: string }
    | undefined;
  return v ? [v.key, v.secret, v.passphrase, v.project].filter((k): k is string => !!k) : [];
}
