"use client";

import Link from "next/link";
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
import styles from "./pages.module.css";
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
  const unifiedEquityText = computeUnifiedEquityText(
    summary?.totalReviewedUsd ?? null,
    perpsAccount,
  );
  const perpPnlE18 =
    perpsAccount !== null ? parseSignedUsdE18(perpsAccount.totalUnrealizedPnlUsd) : null;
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
      <div className={styles["pfOverviewHead"]}>
        <div className={styles["pfTotalRow"]}>
          <p className={styles["pfTotalValue"]}>{unifiedEquityText}</p>
          {summary?.weightedChange24hPct !== null && summary?.weightedChange24hPct !== undefined ? (
            <ChangeBadge value={summary.weightedChange24hPct} variant="pill" />
          ) : null}
        </div>
        {wallet !== null ? (
          <Link href={walletProfilerHref(wallet)} className={styles["pfProfilerLink"]}>
            Wallet Profiler →
          </Link>
        ) : null}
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
