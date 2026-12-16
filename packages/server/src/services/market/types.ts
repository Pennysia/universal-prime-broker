/**
 * Wire DTOs for the market & token intelligence endpoints.
 * Missing observations are always `null` (never `0`), token raw amounts are canonical decimal
 * strings backed by `bigint`, and every payload carries its source and observation timestamp.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";

export type ChartRange = "1H" | "1D" | "1W" | "1M" | "1Y" | "ALL";

export const CHART_RANGES: readonly ChartRange[] = ["1H", "1D", "1W", "1M", "1Y", "ALL"];

export type ChartMetric = "price" | "mcap";

export function isChartRange(value: unknown): value is ChartRange {
  return typeof value === "string" && (CHART_RANGES as readonly string[]).includes(value);
}

export interface SeriesPoint {
  t: number;
  v: number;
}

export interface PricePoint {
  t: number;
  p: number;
}

export interface ChartOverlays {
  readonly marketCap?: readonly SeriesPoint[];
  readonly supply?: readonly SeriesPoint[];
  readonly volume?: readonly SeriesPoint[];
  readonly volumePeriodMs: number | null;
  readonly volumeSource: "geckoterminal" | "coingecko" | null;
  readonly holders?: readonly SeriesPoint[];
  readonly liquidity?: readonly SeriesPoint[];
  readonly traders?: readonly SeriesPoint[];
}

export interface CandlePoint {
  /** Period start timestamp in epoch milliseconds. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Period USD volume when reported by upstream; null when absent. */
  v: number | null;
}

export interface TokenChartResponse {
  mint: string;
  range: ChartRange;
  poolAddress: string | null;
  candles: CandlePoint[];
  priceSeries?: readonly PricePoint[];
  marketCapSeries?: readonly SeriesPoint[];
  overlays?: ChartOverlays;
  source: "geckoterminal" | "coingecko" | null;
  observedAt: UnixMs | null;
  reason: string | null;
}

export interface TokenPoolInfo {
  address: string;
  dex: string;
  baseSymbol: string | null;
  quoteSymbol: string | null;
  priceUsd: number | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
}

export interface TokenPoolsResponse {
  mint: string;
  pools: TokenPoolInfo[];
  source: "geckoterminal";
  observedAt: UnixMs;
}

export interface TokenTradeInfo {
  txHash: string;
  blockTime: UnixMs;
  side: "buy" | "sell";
  volumeUsd: number | null;
  priceUsd: number | null;
  fromAmount: string;
  toAmount: string;
  poolAddress: string;
}

export interface TokenTradesResponse {
  mint: string;
  poolAddress: string | null;
  trades: TokenTradeInfo[];
  source: "geckoterminal";
  observedAt: UnixMs;
}

export interface TokenHolderInfo {
  address: string;
  amountRaw: string;
  pct: number;
}

export interface TokenHoldersResponse {
  mint: string;
  supplyRaw: string;
  decimals: number;
  holders: TokenHolderInfo[];
  top10Pct: number;
  observedAt: UnixMs;
  source: "solana_rpc";
}

export interface DepthTier {
  sizeUsd: number;
  outRaw: string | null;
  impactBps: number | null;
  /** Executable fill vs CoinGecko global USD reference in bps (positive = worse, null if stale/absent). */
  vsReferenceBps?: number | null;
  provider: ProviderId | null;
  available: boolean;
}

export interface TokenDepthResponse {
  mint: string;
  quoteMint: string;
  tiers: DepthTier[];
  /** Canonical decimal USD global reference price (CoinGecko), null when stale/absent. */
  referencePriceUsd?: string | null;
  /** Observation timestamp of the global reference price, null when stale/absent. */
  referenceObservedAt?: UnixMs | null;
  /** Explicit fail-closed reason when global reference comparison is unavailable. */
  referenceReason?: string | null;
  observedAt: UnixMs;
  source: "providers";
}

export interface OrderbookLevel {
  price: number;
  size: number;
  total: number;
  venue?: string;
}

export interface OrderbookVenueStat {
  venue: string;
  healthy: boolean;
  latencyMs: number | null;
  stale: boolean;
  bestBid: number | null;
  bestAsk: number | null;
}

export interface OrderbookResponse {
  mint?: string;
  symbol: string | null;
  mode: "l2" | "depth";
  venue: string | null;
  venues?: readonly string[];
  bids: readonly OrderbookLevel[];
  asks: readonly OrderbookLevel[];
  midPrice: number | null;
  spreadBps: number | null;
  crossed?: boolean;
  arbEdgeBps?: number | null;
  venueStats?: readonly OrderbookVenueStat[];
  observedAt: UnixMs | null;
  source: string | null;
  reason: string | null;
}

export interface StreamMarketPrice {
  mint: string;
  priceUsd: number | null;
  observedAt: UnixMs | null;
}

export interface StreamMarketEvent {
  prices: StreamMarketPrice[];
  observedAt: UnixMs | null;
  source: "coingecko" | null;
  reason: string | null;
}

export interface StreamHeartbeatEvent {
  ts: UnixMs;
}
