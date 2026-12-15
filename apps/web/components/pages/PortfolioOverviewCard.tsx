"use client";

import { rawToUsd } from "@upb/core/format";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  computeUnifiedEquityText,
  formatSignedUsdDecimal,
  formatUsdDecimal,
  type PerpsAccountWire,
  parseSignedUsdE18,
} from "../account/perps-account-api";
import { ChangeBadge } from "../visuals/Change";
import {
  formatSignedUsdValue,
  formatWalletIntelError,
  type WalletIntelWire,
  walletProfilerHref,
} from "../wallet-profiler/wallet-intel-api";
import { type PortfolioChartHover, PortfolioDotChart } from "./PortfolioDotChart";
import styles from "./pages.module.css";
import { buildPortfolioEquitySeries, type PortfolioChartRange } from "./portfolio-equity-chart";
import type { PortfolioSummary } from "./portfolio-math";

export interface UnifiedSummaryStripProps {
  readonly wallet?: string | null;
  readonly summary: PortfolioSummary | null;
  readonly perpsAccount: PerpsAccountWire | null;
  readonly perpsLoading: boolean;
  readonly walletIntel?: WalletIntelWire | null;
  readonly intelLoading?: boolean;
}

function pnlToneClass(value: number | null): string | undefined {
  if (value === null || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? styles["upText"] : styles["downText"];
}

/** Single unified Portfolio overview card combining total equity, spot/perps balances, and on-chain PnL. */
export function UnifiedSummaryStrip({
  wallet = null,
  summary,
  perpsAccount,
  perpsLoading,
  walletIntel = null,
  intelLoading = false,
}: UnifiedSummaryStripProps) {
  const [chartRange, setChartRange] = useState<PortfolioChartRange>("1D");
  const [hoverPoint, setHoverPoint] = useState<PortfolioChartHover | null>(null);

  const unifiedEquityText = computeUnifiedEquityText(
    summary?.totalReviewedUsd ?? null,
    perpsAccount,
  );
  const perpCollE18 =
    perpsAccount !== null ? parseSignedUsdE18(perpsAccount.totalCollateralUsd) : null;
  const perpPnlE18 =
    perpsAccount !== null ? parseSignedUsdE18(perpsAccount.totalUnrealizedPnlUsd) : null;
  const perpNetE18 = (perpCollE18 ?? 0n) + (perpPnlE18 ?? 0n);
  const perpEquityUsd =
    perpNetE18 > 0n
      ? (rawToUsd(perpNetE18, 18, 1) ?? 0)
      : perpNetE18 < 0n
        ? -(rawToUsd(-perpNetE18, 18, 1) ?? 0)
        : 0;
  const holdings = summary?.holdings ?? [];
  const has7d = useMemo(
    () => holdings.some((h) => (h.token.sparkline7d?.length ?? 0) >= 2),
    [holdings],
  );
  const activeRange: PortfolioChartRange = chartRange === "7D" && !has7d ? "1D" : chartRange;
  const equitySeries = useMemo(
    () => buildPortfolioEquitySeries(holdings, activeRange, perpEquityUsd),
    [holdings, activeRange, perpEquityUsd],
  );
  const displayEquity = hoverPoint !== null ? formatUsd(hoverPoint.valueUsd) : unifiedEquityText;
  const displayPct =
    hoverPoint !== null
      ? hoverPoint.changePct
      : (equitySeries?.changePct ?? summary?.weightedChange24hPct ?? null);
  const displayDeltaUsd =
    hoverPoint !== null ? hoverPoint.deltaUsd : (equitySeries?.deltaUsd ?? null);

  const perpPositionsCount = perpsAccount !== null ? perpsAccount.positions.length : null;
  const perpPnlTone =
    perpPnlE18 !== null && perpPnlE18 > 0n
      ? styles["upText"]
      : perpPnlE18 !== null && perpPnlE18 < 0n
        ? styles["downText"]
        : undefined;
  const showPerpPnl = perpPnlE18 !== null && perpPnlE18 !== 0n;

  const pnlError =
    walletIntel !== null
      ? formatWalletIntelError(walletIntel.errors.pnl, walletIntel.tierRequired)
      : null;
  const pnlSummary = walletIntel?.summary ?? null;

  return (
    <section className={styles["pfOverviewCard"]} aria-label="Portfolio overview">
      <div className={styles["pfOverviewHero"]}>
        <div className={styles["pfHeroLeft"]}>
          <div className={styles["pfTotalRow"]}>
            <p className={styles["pfTotalValue"]}>{displayEquity}</p>
            {displayPct !== null ? <ChangeBadge value={displayPct} variant="pill" /> : null}
          </div>
          <div className={styles["pfHeroSubRow"]}>
            {displayDeltaUsd !== null ? (
              <span className={cx(styles["pfDeltaSub"], pnlToneClass(displayDeltaUsd))}>
                {formatSignedUsdValue(displayDeltaUsd)} · {activeRange}
              </span>
            ) : null}
            {wallet !== null ? (
              <Link href={walletProfilerHref(wallet)} className={styles["pfProfilerLink"]}>
                Wallet Profiler →
              </Link>
            ) : null}
          </div>
        </div>

        <PortfolioDotChart
          range={activeRange}
          series={equitySeries}
          has7d={has7d}
          onRangeChange={setChartRange}
          onHoverChange={setHoverPoint}
        />
      </div>

      <dl className={styles["pfMetricRow"]} aria-label="Account balances">
        <div className={styles["pfMetricCell"]}>
          <dt>Spot</dt>
          <dd className={styles["pfMetricVal"]}>
            {summary === null ? "—" : formatUsd(summary.totalReviewedUsd)}
          </dd>
        </div>
        <div className={styles["pfMetricCell"]}>
          <dt>Perp margin</dt>
          <dd className={styles["pfMetricVal"]}>
            {perpsAccount === null
              ? perpsLoading
                ? "…"
                : "—"
              : formatUsdDecimal(perpsAccount.totalCollateralUsd)}
            {showPerpPnl && perpsAccount !== null ? (
              <span className={cx(styles["pfMetricInlineSub"], perpPnlTone)}>
                {formatSignedUsdDecimal(perpsAccount.totalUnrealizedPnlUsd)}
              </span>
            ) : null}
          </dd>
        </div>
        <div className={styles["pfMetricCell"]}>
          <dt>Open perps</dt>
          <dd className={styles["pfMetricVal"]}>
            {perpPositionsCount === null ? "—" : String(perpPositionsCount)}
          </dd>
        </div>
        <div className={styles["pfMetricCell"]}>
          <dt>Cash (USDC)</dt>
          <dd className={styles["pfMetricVal"]}>{summary === null ? "—" : summary.cashUsdcText}</dd>
        </div>
      </dl>

      {walletIntel !== null || intelLoading ? (
        <div className={styles["pfOverviewDivider"]}>
          {walletIntel === null ? (
            <p className={styles["pfPnlNote"]}>Loading on-chain PnL…</p>
          ) : pnlError !== null ? (
            <p className={styles["pfPnlNote"]} role="status">
              {pnlError}
            </p>
          ) : (
            <dl className={styles["pfMetricRow"]} aria-label="On-chain PnL">
              <div className={styles["pfMetricCell"]}>
                <dt>Realized PnL</dt>
                <dd
                  className={cx(
                    styles["pfMetricVal"],
                    pnlToneClass(pnlSummary?.totalRealizedPnlUsd ?? null),
                  )}
                >
                  {formatSignedUsdValue(pnlSummary?.totalRealizedPnlUsd ?? null)}
                </dd>
              </div>
              <div className={styles["pfMetricCell"]}>
                <dt>Unrealized PnL</dt>
                <dd
                  className={cx(
                    styles["pfMetricVal"],
                    pnlToneClass(pnlSummary?.totalUnrealizedPnlUsd ?? null),
                  )}
                >
                  {formatSignedUsdValue(pnlSummary?.totalUnrealizedPnlUsd ?? null)}
                </dd>
              </div>
              <div className={styles["pfMetricCell"]}>
                <dt>Win rate</dt>
                <dd className={styles["pfMetricVal"]}>
                  {pnlSummary?.winRatePct !== null && pnlSummary?.winRatePct !== undefined
                    ? `${pnlSummary.winRatePct.toFixed(1)}%`
                    : "—"}
                </dd>
              </div>
              <div className={styles["pfMetricCell"]}>
                <dt>Traded volume</dt>
                <dd className={styles["pfMetricVal"]}>
                  {formatCompact(pnlSummary?.totalVolumeUsd ?? null)}
                </dd>
              </div>
            </dl>
          )}
        </div>
      ) : null}
    </section>
  );
}
