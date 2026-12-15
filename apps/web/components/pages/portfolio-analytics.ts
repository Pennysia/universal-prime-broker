/**
 * Pure Portfolio Analytics & Risk Alerts derived strictly from observed CoinGecko
 * market data, wallet spot holdings, watchlist, and open perp positions (zero extra API calls).
 */
import type { EnrichedToken } from "../../lib/market/catalog";
import { type PerpsAccountWire, parseSignedUsdE18 } from "../account/perps-account-api";
import type { PortfolioSummary } from "./portfolio-math";

export interface ContributorMetric {
  readonly symbol: string;
  readonly change24hPct: number;
  readonly pnl24hUsd: number;
}

export type ConcentrationGrade = "diversified" | "moderate" | "concentrated";

export interface PortfolioAlert {
  readonly code: string;
  readonly severity: "danger" | "warn" | "info" | "ok";
  readonly title: string;
  readonly detail: string;
  readonly href?: string;
}

export interface PortfolioAnalyticsReport {
  readonly estimated24hPnlUsd: number | null;
  readonly solBenchmark24hPct: number | null;
  readonly alphaVsSol24hPct: number | null;
  readonly topContributor: ContributorMetric | null;
  readonly worstContributor: ContributorMetric | null;
  readonly topHoldingSymbol: string | null;
  readonly topHoldingSharePct: number | null;
  readonly hhi: number | null;
  readonly concentrationGrade: ConcentrationGrade | null;
  readonly stableSharePct: number | null;
  readonly highVolSharePct: number | null;
  readonly alerts: readonly PortfolioAlert[];
}

function holding24hPnlUsd(valueUsd: number, change24hPct: number): number | null {
  const denom = 100 + change24hPct;
  if (!Number.isFinite(denom) || denom <= 0) return null;
  return valueUsd - (valueUsd * 100) / denom;
}

export function buildPortfolioAnalytics(input: {
  readonly summary: PortfolioSummary | null;
  readonly perpsAccount: PerpsAccountWire | null;
  readonly savedTokens: readonly EnrichedToken[];
  readonly solChange24hPct: number | null;
}): PortfolioAnalyticsReport | null {
  const { summary, perpsAccount, savedTokens, solChange24hPct } = input;
  if (summary === null || summary.holdings.length === 0) return null;

  const totalUsd = summary.totalReviewedUsd;
  const priced = summary.holdings.filter((h) => h.valueUsd !== null && h.valueUsd > 0);
  if (totalUsd === null || totalUsd <= 0 || priced.length === 0) return null;

  let pnlSum = 0;
  let pnlCount = 0;
  let hhiSum = 0;
  let stableUsd = 0;
  let highVolUsd = 0;
  const contributors: ContributorMetric[] = [];

  for (const h of priced) {
    const val = h.valueUsd as number;
    const share = (val / totalUsd) * 100;
    hhiSum += share * share;
    if (h.token.category === "stable") stableUsd += val;
    const chg = h.token.change24hPct;
    const isHighVol =
      h.token.category === "meme" || (chg !== null && Number.isFinite(chg) && Math.abs(chg) >= 8);
    if (isHighVol) highVolUsd += val;
    if (chg !== null && Number.isFinite(chg)) {
      const pnl = holding24hPnlUsd(val, chg);
      if (pnl !== null) {
        pnlSum += pnl;
        pnlCount += 1;
        contributors.push({ symbol: h.token.symbol, change24hPct: chg, pnl24hUsd: pnl });
      }
    }
  }

  contributors.sort((a, b) => b.pnl24hUsd - a.pnl24hUsd);
  const topContributor = contributors[0] && contributors[0].pnl24hUsd > 0 ? contributors[0] : null;
  const lastContrib = contributors[contributors.length - 1];
  const worstContributor = lastContrib && lastContrib.pnl24hUsd < 0 ? lastContrib : null;

  const topHolding = priced[0];
  const topHoldingSharePct = topHolding?.sharePct ?? null;
  const hhi = Math.round(hhiSum);
  const concentrationGrade: ConcentrationGrade =
    hhi >= 5000 ? "concentrated" : hhi >= 2500 ? "moderate" : "diversified";
  const stableSharePct = Math.round((stableUsd / totalUsd) * 1000) / 10;
  const highVolSharePct = Math.round((highVolUsd / totalUsd) * 1000) / 10;
  const alphaVsSol24hPct =
    summary.weightedChange24hPct !== null &&
    solChange24hPct !== null &&
    Number.isFinite(solChange24hPct)
      ? Math.round((summary.weightedChange24hPct - solChange24hPct) * 100) / 100
      : null;

  const alerts: PortfolioAlert[] = [];

  if (
    topHolding !== undefined &&
    topHolding.token.category !== "stable" &&
    topHoldingSharePct !== null &&
    topHoldingSharePct >= 65
  ) {
    alerts.push({
      code: "single_asset_concentration",
      severity: "warn",
      title: `Concentrated in ${topHolding.token.symbol} (${topHoldingSharePct.toFixed(0)}%)`,
      detail: "Over 65% of spot equity sits in one non-stable token; consider rebalancing.",
      href: `/t/${encodeURIComponent(topHolding.token.symbol)}`,
    });
  }

  if (stableSharePct < 5 && highVolSharePct >= 40) {
    alerts.push({
      code: "low_dry_powder",
      severity: "warn",
      title: `Low stablecoin buffer (${stableSharePct.toFixed(1)}%)`,
      detail: `${highVolSharePct.toFixed(0)}% of holdings are in high-volatility tokens with <5% stablecoin reserve.`,
      href: "/explore?tab=markets&section=pools",
    });
  }

  const bigMovers = priced
    .filter((h) => h.token.change24hPct !== null && Math.abs(h.token.change24hPct) >= 8)
    .sort((a, b) => Math.abs(b.token.change24hPct ?? 0) - Math.abs(a.token.change24hPct ?? 0))
    .slice(0, 2);
  for (const m of bigMovers) {
    const chg = m.token.change24hPct as number;
    const sign = chg >= 0 ? "+" : "";
    alerts.push({
      code: `holding_mover_${m.token.symbol}`,
      severity: chg <= -12 ? "danger" : chg < 0 ? "warn" : "ok",
      title: `${m.token.symbol} moved ${sign}${chg.toFixed(1)}% (24h)`,
      detail: `Active holding represents ${m.sharePct?.toFixed(1) ?? "—"}% of reviewed spot equity.`,
      href: `/t/${encodeURIComponent(m.token.symbol)}`,
    });
  }

  if (perpsAccount !== null && perpsAccount.positions.length > 0) {
    const pnlE18 = parseSignedUsdE18(perpsAccount.totalUnrealizedPnlUsd);
    if (pnlE18 !== null && pnlE18 < 0n) {
      alerts.push({
        code: "perp_drawdown",
        severity: "warn",
        title: `Open perp drawdown across ${perpsAccount.positions.length} position${perpsAccount.positions.length === 1 ? "" : "s"}`,
        detail: "Review margin health, funding rates, and liquidation distance on Perps.",
        href: "/perps",
      });
    }
  }

  const alertedHoldingMints = new Set(bigMovers.map((m) => m.token.mint));
  const watchBreakout = savedTokens
    .filter(
      (t) =>
        !alertedHoldingMints.has(t.mint) &&
        t.change24hPct !== null &&
        Math.abs(t.change24hPct) >= 8,
    )
    .sort((a, b) => Math.abs(b.change24hPct ?? 0) - Math.abs(a.change24hPct ?? 0))[0];
  if (watchBreakout !== undefined && watchBreakout.change24hPct !== null) {
    const sign = watchBreakout.change24hPct >= 0 ? "+" : "";
    alerts.push({
      code: `watchlist_mover_${watchBreakout.symbol}`,
      severity: "info",
      title: `Watchlist alert: ${watchBreakout.symbol} ${sign}${watchBreakout.change24hPct.toFixed(1)}%`,
      detail: "Tracked token exceeded ±8% 24h move threshold on CoinGecko.",
      href: `/t/${encodeURIComponent(watchBreakout.symbol)}`,
    });
  }

  return {
    estimated24hPnlUsd: pnlCount > 0 ? pnlSum : null,
    solBenchmark24hPct: solChange24hPct,
    alphaVsSol24hPct,
    topContributor,
    worstContributor,
    topHoldingSymbol: topHolding?.token.symbol ?? null,
    topHoldingSharePct,
    hhi,
    concentrationGrade,
    stableSharePct,
    highVolSharePct,
    alerts,
  };
}
