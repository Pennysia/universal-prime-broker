/**
 * Display helpers for Pool Volume Participation % in `/report` (`FillTable` and `FillDrawer`).
 * Fails closed whenever `poolVolumeSharePct` is absent, non-finite, or `<= 0` (never shows `0%`).
 */
import type { FillRow } from "@upb/core/model/report";

/** Share threshold (%) at or above which a fill is flagged as oversized relative to candle volume. */
export const OVERSIZED_POOL_SHARE_PCT = 10;

const STABLE_SYMBOLS = new Set(["USDC", "USDT", "USDS", "PYUSD", "USDG", "FDUSD", "DAI"]);

export function validPoolSharePct(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function isOversizedPoolShare(value: number | null | undefined): boolean {
  const valid = validPoolSharePct(value);
  return valid !== null && valid >= OVERSIZED_POOL_SHARE_PCT;
}

export function formatPoolSharePct(value: number | null | undefined): string | null {
  const valid = validPoolSharePct(value);
  if (valid === null) return null;
  if (valid < 0.1) return "<0.1%";
  if (valid >= 100) return `${Math.round(valid)}%`;
  return `${valid.toFixed(1)}%`;
}

/** Picks the primary token symbol for a `/t/[symbol]` depth ladder link (prefers non-stable leg). */
export function depthTargetForFill(row: Pick<FillRow, "sell" | "buy">): {
  readonly symbol: string;
  readonly href: string;
} | null {
  const buySym = row.buy.symbol?.trim() || null;
  const sellSym = row.sell.symbol?.trim() || null;
  let chosen: string | null = null;
  if (buySym !== null && !STABLE_SYMBOLS.has(buySym.toUpperCase())) chosen = buySym;
  else if (sellSym !== null && !STABLE_SYMBOLS.has(sellSym.toUpperCase())) chosen = sellSym;
  else chosen = buySym ?? sellSym;
  if (chosen === null) return null;
  return { symbol: chosen, href: `/t/${encodeURIComponent(chosen)}` };
}
