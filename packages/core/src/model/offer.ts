/**
 * Quotes, offers and the quote book. Every offer is quoted from the endpoint we execute;
 * provider payloads and instructions never leave the server.
 */
import type { CentiBps, Mint, Price, Raw, TokenAmount, UnixMs, Wallet } from "./amount";
import type { FeeLine, NetOut } from "./fees";
import type { Observed } from "./observed";

export type ProviderId =
  | "jupiter"
  | "raptor"
  | "raydium"
  | "zerox"
  | "titan"
  | "okx"
  | "dflow"
  | "bitget"
  | "binance"
  | "hashflow"
  | "liquidmesh"
  | "jupiterz"
  | "oneinch"
  | "delora"
  | "sunrise"
  | "lifi"
  | "relay"
  | "debridge"
  | "rubic"
  | "rango"
  | "rocketx"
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
/** aggregator: routes over pools; rfq: market maker signs firm price; intent: solver/cross-chain; amm: direct on-chain. */
export type ProviderKind = "aggregator" | "rfq" | "intent" | "amm";

export const PROVIDER_ORDER: readonly ProviderId[] = [
  "jupiter",
  "raptor",
  "raydium",
  "zerox",
  "titan",
  "okx",
  "dflow",
  "bitget",
  "binance",
  "hashflow",
  "liquidmesh",
  "jupiterz",
  "oneinch",
  "delora",
  "sunrise",
  "lifi",
  "relay",
  "debridge",
  "rubic",
  "rango",
  "rocketx",
  "raydium_cpmm",
  "raydium_amm",
  "raydium_clmm",
  "orca",
  "meteora_dlmm",
  "meteora_damm_v2",
  "meteora_damm_v1",
  "meteora_dbc",
  "pumpswap",
  "pumpfun",
  "launchlab",
  "pancakeswap",
  "byreal",
  "saber",
  "sanctum",
  "sanctum_infinity",
  "manifest",
  "archer",
  "deriverse",
  "dooar",
  "metadao",
  "omnipair",
];

export interface QuoteRequest {
  sell: Mint;
  buy: Mint;
  amount: Raw;
  slippageBps: number;
  taker: Wallet | null;
}

export interface RouteHop {
  venue: string;
  inMint: Mint;
  outMint: Mint;
  shareBps: number;
}

export type VsMarketReason = "no_reference" | "stale_reference" | "age_unknown";

export interface Offer {
  /** `${provider}:${routeHash}` */
  id: string;
  provider: ProviderId;
  sell: TokenAmount;
  /** Gross, from the endpoint we execute. */
  out: TokenAmount;
  /** floorAfterSlippage(out, slippageBps); signed exactly into the Lighthouse guard. */
  floor: { raw: Raw; enforcedBy: "lighthouse" };
  fees: FeeLine[];
  net: NetOut;
  /** Always on GROSS out. */
  vsMarket: {
    costCentiBps: CentiBps | null;
    reason: VsMarketReason | null;
    /** Both prices usable under MAX_AGE_MS.shopGate. */
    gateKnown: boolean;
  };
  route: { hops: RouteHop[] };
  /** The provider's own figure, labelled as such and never used by us. */
  providerImpactPct: number | null;
  /** Stamped before the fetch. */
  quotedAt: UnixMs;
  /** min(provider expiry, quotedAt + 10 s). */
  expiresAt: UnixMs;
}

export type ProviderStatus =
  | "ok"
  | "no_route"
  | "rate_limited"
  | "paced"
  | "timeout"
  | "invalid_response"
  | "unavailable"
  | "needs_key"
  | "needs_wallet";

export interface ProviderOutcome {
  provider: ProviderId;
  status: ProviderStatus;
  ms: number | null;
}

export interface ShopReference {
  /** USD per token, by mint. */
  sell: Observed<Price> | null;
  buy: Observed<Price> | null;
  marketOut: Raw | null;
}

export interface QuoteBook {
  quoteId: string;
  request: QuoteRequest;
  createdAt: UnixMs;
  expiresAt: UnixMs;
  /** gross only when some fee could not be priced (shown). */
  rankedBy: "net" | "gross";
  offers: Offer[];
  outcomes: ProviderOutcome[];
  reference: ShopReference;
}

/** Signature of the one ranking (implemented in @upb/core/rank). */
export type RankFn = (offers: readonly Offer[]) => { offers: Offer[]; rankedBy: "net" | "gross" };

/** Shop quote validity cap. */
export const OFFER_TTL_MS = 10_000;
