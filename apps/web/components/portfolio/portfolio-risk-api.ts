/**
 * Memory-only client types, fetcher, and formatting helpers for `GET /api/v1/account/risk`.
 * Never persists CoinGecko overhang or authority data to disk or browser storage (Rule 13).
 */
import { isAddress } from "@upb/core/model/amount";
import { tokenPath } from "../../lib/providers/catalog";

export interface PortfolioHedgeVenueWire {
  readonly venue: string;
  readonly symbol: string;
  readonly fundingRateHourlyBps: number | null;
  readonly shortCostHourlyBps: number | null;
  readonly maxLeverage: number | null;
  readonly href: string;
}

export interface PortfolioTopOverhangWalletWire {
  readonly address: string;
  readonly label: string;
  readonly blockchain: string | null;
  readonly pctOfTotal: number | null;
}

export interface PortfolioRugCheckWire {
  readonly score: number | null;
  readonly scoreNormalised: number | null;
  readonly lpLockedPct: number | null;
  readonly dangerCount: number;
  readonly warnCount: number;
  readonly topRisk: string | null;
}

export type RiskSeverityWire = "low" | "medium" | "high" | "unknown";

export interface PortfolioHoldingRiskWire {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly valueUsd: number | null;
  readonly nonCirculatingOverhangPct: number | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly topNonCirculatingWallet: PortfolioTopOverhangWalletWire | null;
  readonly supplyReason: string | null;
  readonly mintAuthority: "yes" | "no" | null;
  readonly freezeAuthority: "yes" | "no" | null;
  readonly regulatedIssuer?: boolean;
  readonly isHoneypot: "yes" | "no" | "unknown" | null;
  readonly gtScore: number | null;
  readonly top10HolderPct: number | null;
  readonly tokenInfoReason: string | null;
  readonly rugCheck: PortfolioRugCheckWire | null;
  readonly perpHedge: PortfolioHedgeVenueWire | null;
  readonly flags: readonly string[];
  readonly severity: RiskSeverityWire;
}

export interface PortfolioRiskResponseWire {
  readonly wallet: string;
  readonly observedAt: number;
  readonly summary: {
    readonly auditedCount: number;
    readonly totalHoldings: number;
    readonly highOverhangCount: number;
    readonly authorityRiskCount: number;
    readonly rugDangerCount: number;
    readonly hedgeableCount: number;
  };
  readonly holdings: readonly PortfolioHoldingRiskWire[];
}

export type PortfolioRiskFetchResult =
  | { readonly ok: true; readonly data: PortfolioRiskResponseWire }
  | { readonly ok: false; readonly message: string };

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

const VENUE_LABELS: Readonly<Record<string, string>> = {
  pacifica: "Pacifica",
  phoenix: "Phoenix",
  jupiter_perps: "Jupiter Perps",
  gmtrade: "GMTrade",
  bulk: "Bulk",
  bullet: "Bullet",
  imperial: "Imperial",
  velocity: "Velocity",
  hyperliquid: "Hyperliquid",
  orderly: "Orderly",
  lighter: "Lighter",
  aster: "Aster",
  backpack: "Backpack",
};

export function formatPerpVenueName(venue: string): string {
  return VENUE_LABELS[venue] ?? venue;
}

/** Canonical 1-click short perp hedge URL for any token symbol. */
export function perpShortHedgeHref(symbol: string): string {
  return `${tokenPath(symbol)}?mode=perp&side=short`;
}

/** Formats the cheapest short perp hedge rate (e.g. `Hyperliquid · +0.60 bps/h earn`). */
export function formatShortHedgeBadge(hedge: PortfolioHedgeVenueWire): string {
  const venueLabel = formatPerpVenueName(hedge.venue);
  if (hedge.shortCostHourlyBps === null || !Number.isFinite(hedge.shortCostHourlyBps)) {
    return venueLabel;
  }
  if (hedge.shortCostHourlyBps < 0) {
    return `${venueLabel} · +${Math.abs(hedge.shortCostHourlyBps).toFixed(2)} bps/h earn`;
  }
  if (hedge.shortCostHourlyBps > 0) {
    return `${venueLabel} · ${hedge.shortCostHourlyBps.toFixed(2)} bps/h cost`;
  }
  return `${venueLabel} · 0.00 bps/h`;
}

export function formatOverhangPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  return `${pct.toFixed(1)}%`;
}

/** Fetches `GET /api/v1/account/risk?wallet=...` strictly in memory. */
export async function fetchPortfolioRisk(
  wallet: string,
  fetchFn: typeof fetch = defaultFetch,
  signal?: AbortSignal,
): Promise<PortfolioRiskFetchResult> {
  const trimmed = wallet.trim();
  if (!isAddress(trimmed)) {
    return { ok: false, message: "invalid_wallet" };
  }
  try {
    const res = await fetchFn(`/api/v1/account/risk?wallet=${encodeURIComponent(trimmed)}`, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) return { ok: false, message: `status_${res.status}` };
    const body = (await res.json()) as PortfolioRiskResponseWire;
    if (typeof body !== "object" || body === null || !Array.isArray(body.holdings)) {
      return { ok: false, message: "bad_response" };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, message: "aborted" };
    }
    return { ok: false, message: "unreachable" };
  }
}
