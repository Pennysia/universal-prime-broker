/**
 * Wire DTOs and pure formatting/tier helpers for `TokenCexDepthCard`.
 */
import { DASH, MINUS } from "@upb/core/format";
import type { BadgeTone } from "../ui/Badge";
import type { DepthTierWithRef, TokenDepthWithRef } from "./depth/TokenDepthCard";

export interface CexVenueDepthWire {
  readonly exchangeId: "binance" | "coinbase" | "bybit" | "okx" | "kraken";
  readonly exchangeName: string;
  readonly exchangeLogo: string | null;
  readonly pair: string;
  readonly lastUsd: number | null;
  readonly bidAskSpreadPct: number | null;
  readonly bidAskSpreadBps: number | null;
  readonly costToMoveUpUsd: number | null;
  readonly costToMoveDownUsd: number | null;
  readonly volumeUsd: number | null;
  readonly tradeUrl: string | null;
  readonly lastTradedAt: number | null;
}

export interface CexDepthSummaryWire {
  readonly venueCount: number;
  readonly bestSpreadPct: number | null;
  readonly bestSpreadVenue: string | null;
  readonly totalDepthUpUsd: number | null;
  readonly totalDepthDownUsd: number | null;
  readonly totalVolumeUsd: number | null;
}

export interface TokenCexDepthPayload {
  readonly key: string;
  readonly mint: string | null;
  readonly coinId: string | null;
  readonly venues: readonly CexVenueDepthWire[];
  readonly summary: CexDepthSummaryWire;
  readonly source: "coingecko" | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}

export function formatSpreadPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return DASH;
  return `${pct.toFixed(3)}%`;
}

export function formatSpreadBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  return `${bps.toFixed(1)} bps`;
}

export function spreadTone(bps: number | null): BadgeTone {
  if (bps === null) return "neutral";
  if (bps <= 3) return "positive";
  if (bps <= 15) return "neutral";
  return "warn";
}

export function formatVsRef(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return DASH;
  if (bps === 0) return "0 bps vs ref";
  return bps < 0 ? `${MINUS}${Math.abs(bps)} bps vs ref` : `+${bps} bps vs ref`;
}

export function pickBenchmarkTier(depth: TokenDepthWithRef | null): DepthTierWithRef | null {
  if (!depth) return null;
  return (
    depth.tiers.find((t) => t.sizeUsd === 10_000 && t.available) ??
    depth.tiers.find((t) => t.sizeUsd === 1_000 && t.available) ??
    depth.tiers.find((t) => t.available) ??
    null
  );
}
