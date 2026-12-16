"use client";

/**
 * Shared wire DTOs, pure formatting helpers, explorer URL builders, and abort-safe fetch hook
 * for `/t/[symbol]` token intelligence & depth components.
 */

import { DASH, formatAge, formatBps, formatScaled } from "@upb/core/format";
import { type CentiBps, isAddress, type UnixMs } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";

export type ChartRange = "1H" | "1D" | "1W" | "1M" | "1Y" | "ALL";

export const CHART_RANGES: readonly ChartRange[] = ["1H", "1D", "1W", "1M", "1Y", "ALL"];

export type ChartMetric = "price" | "mcap";

export type ChartEngine = "pennysia" | "tradingview" | "geckoterminal";

export interface SeriesPoint {
  readonly t: number;
  readonly v: number;
}

export interface PricePoint {
  readonly t: number;
  readonly p: number;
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
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  readonly v: number | null;
}

export interface TokenChartResponse {
  readonly mint: string;
  readonly range: ChartRange;
  readonly poolAddress: string | null;
  readonly candles: readonly CandlePoint[];
  readonly priceSeries?: readonly PricePoint[];
  readonly marketCapSeries?: readonly SeriesPoint[];
  readonly overlays?: ChartOverlays;
  readonly source: "geckoterminal" | "coingecko" | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export interface OrderbookLevel {
  readonly price: number;
  readonly size: number;
  readonly total: number;
  readonly venue?: string;
}

export interface OrderbookVenueStat {
  readonly venue: string;
  readonly healthy: boolean;
  readonly latencyMs: number | null;
  readonly stale: boolean;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
}

export interface OrderbookResponse {
  readonly mint?: string;
  readonly symbol: string | null;
  readonly mode: "l2" | "depth";
  readonly venue: string | null;
  readonly venues?: readonly string[];
  readonly bids: readonly OrderbookLevel[];
  readonly asks: readonly OrderbookLevel[];
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  readonly crossed?: boolean;
  readonly arbEdgeBps?: number | null;
  readonly venueStats?: readonly OrderbookVenueStat[];
  readonly observedAt: UnixMs | null;
  readonly source: string | null;
  readonly reason: string | null;
}

export interface TokenPoolInfo {
  readonly address: string;
  readonly dex: string;
  readonly baseSymbol: string | null;
  readonly quoteSymbol: string | null;
  readonly priceUsd: number | null;
  readonly reserveUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly priceChange24hPct: number | null;
}

export interface TokenPoolsResponse {
  readonly mint: string;
  readonly pools: readonly TokenPoolInfo[];
  readonly source: "geckoterminal";
  readonly observedAt: UnixMs;
}

export interface TokenTradeInfo {
  readonly txHash: string;
  readonly blockTime: UnixMs;
  readonly side: "buy" | "sell";
  readonly volumeUsd: number | null;
  readonly priceUsd: number | null;
  readonly fromAmount: string;
  readonly toAmount: string;
  readonly poolAddress: string;
}

export interface TokenTradesResponse {
  readonly mint: string;
  readonly poolAddress: string | null;
  readonly trades: readonly TokenTradeInfo[];
  readonly source: "geckoterminal";
  readonly observedAt: UnixMs;
}

export interface TokenHolderInfo {
  readonly address: string;
  readonly amountRaw: string;
  readonly pct: number;
}

export interface TokenHoldersResponse {
  readonly mint: string;
  readonly supplyRaw: string;
  readonly decimals: number;
  readonly holders: readonly TokenHolderInfo[];
  readonly top10Pct: number;
  readonly observedAt: UnixMs;
  readonly source: "solana_rpc";
}

export interface DepthTier {
  readonly sizeUsd: number;
  readonly outRaw: string | null;
  readonly impactBps: number | null;
  readonly provider: ProviderId | null;
  readonly available: boolean;
}

export interface TokenDepthResponse {
  readonly mint: string;
  readonly quoteMint: string;
  readonly tiers: readonly DepthTier[];
  readonly observedAt: UnixMs;
  readonly source: "providers";
}

export type AlertDirection = "above" | "below";

export type VapidStatusResponse =
  | { readonly enabled: false }
  | { readonly enabled: true; readonly publicKey: string };

export interface AlertView {
  readonly id: string;
  readonly mint: string;
  readonly symbol: string;
  readonly direction: AlertDirection;
  readonly targetPriceUsd: string;
  readonly createdAt: UnixMs;
  readonly triggeredAt: UnixMs | null;
  readonly triggeredPriceUsd: string | null;
}

const UNSIGNED_INT = /^\d+$/;
const SOLANAFM_ORIGIN = "https://solana.fm";
const GECKOTERMINAL_ORIGIN = "https://www.geckoterminal.com";

const DEX_LABELS: Readonly<Record<string, string>> = {
  raydium: "Raydium",
  "raydium-clmm": "Raydium CLMM",
  "raydium-cpmm": "Raydium CPMM",
  orca: "Orca",
  whirlpool: "Orca Whirlpool",
  meteora: "Meteora",
  "meteora-dlmm": "Meteora DLMM",
  "meteora-damm-v2": "Meteora DAMM v2",
  phoenix: "Phoenix",
  lifinity: "Lifinity",
  openbook: "OpenBook",
  pumpswap: "PumpSwap",
  "pump-fun": "Pump.fun",
  stabble: "Stabble",
};

const MONTHS_SHORT = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Formats a GeckoTerminal DEX slug into a readable label. */
export function formatDexName(dex: string): string {
  const key = dex.trim().toLowerCase();
  if (DEX_LABELS[key] !== undefined) return DEX_LABELS[key];
  if (key.length === 0) return DASH;
  return key
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => `${p.slice(0, 1).toUpperCase()}${p.slice(1)}`)
    .join(" ");
}

/** Formats an unsigned raw integer token amount using exact bigint scaling. */
export function formatRawBalance(raw: string | null | undefined, decimals: number): string {
  if (raw === null || raw === undefined || !UNSIGNED_INT.test(raw)) return DASH;
  if (!Number.isInteger(decimals) || decimals < 0) return DASH;
  try {
    return formatScaled(BigInt(raw), decimals);
  } catch {
    return DASH;
  }
}

export function formatImpactBps(impactBps: number | null | undefined): string {
  if (impactBps === null || impactBps === undefined || !Number.isFinite(impactBps)) return DASH;
  return formatBps(BigInt(Math.round(impactBps * 100)) as CentiBps);
}

export function formatSharePct(pct: number | null | undefined): string {
  return pct === null || pct === undefined || !Number.isFinite(pct) ? DASH : `${pct.toFixed(2)}%`;
}

/** Formats a past timestamp relative to `nowMs` (`14 s ago`, `3 min ago`, `5 h ago`, `2 d ago`). */
export function formatTimeAgo(timestampMs: number | null | undefined, nowMs: number): string {
  if (timestampMs === null || timestampMs === undefined || !Number.isFinite(timestampMs)) {
    return DASH;
  }
  const diff = Math.max(0, nowMs - timestampMs);
  if (diff >= 48 * 3_600_000) return `${Math.floor(diff / 86_400_000)} d ago`;
  const age = formatAge(diff, "exact");
  return age === DASH ? DASH : `${age} ago`;
}

/** Formats a candle epoch-ms timestamp in UTC for the active chart range. */
export function formatCandleTime(tsMs: number, range: ChartRange): string {
  if (!Number.isFinite(tsMs)) return DASH;
  const d = new Date(tsMs);
  const mon = MONTHS_SHORT[d.getUTCMonth()] ?? "";
  const day = d.getUTCDate();
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  if (range === "1H" || range === "1D") return `${mon} ${day}, ${hh}:${mm} UTC`;
  if (range === "1Y" || range === "ALL") return `${mon} ${day}, ${d.getUTCFullYear()}`;
  return `${mon} ${day}, ${hh}:00 UTC`;
}

/** Compact X-axis tick label matching the active range (`09:55`, `May 12`, `2025`). */
export function formatAxisTime(tsMs: number, range: ChartRange): string {
  if (!Number.isFinite(tsMs)) return "";
  const d = new Date(tsMs);
  const mon = MONTHS_SHORT[d.getUTCMonth()] ?? "";
  const day = d.getUTCDate();
  if (range === "1H" || range === "1D") {
    const h24 = d.getUTCHours();
    const suffix = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${pad2(d.getUTCMinutes())} ${suffix}`;
  }
  if (range === "ALL") return `${mon} '${String(d.getUTCFullYear()).slice(-2)}`;
  return `${mon} ${day}`;
}

export function solanafmUrl(address: string): string | null {
  return isAddress(address) ? `${SOLANAFM_ORIGIN}/address/${address}` : null;
}

export function geckoTokenUrl(mint: string): string | null {
  return isAddress(mint) ? `${GECKOTERMINAL_ORIGIN}/solana/tokens/${mint}` : null;
}

/** Decodes a URL-safe base64 VAPID public key into bytes. */
export function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const standard = `${base64Url}${padding}`.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(standard);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
