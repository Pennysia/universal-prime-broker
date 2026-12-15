"use client";

import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedUsdValue,
  formatWalletIntelError,
  type WalletIntelWire,
  walletProfilerHref,
} from "../wallet-profiler/wallet-intel-api";
import styles from "./PortfolioRiskRadar.module.css";

export interface PortfolioPnlStripProps {
  readonly wallet: string;
  readonly intel: WalletIntelWire | null;
  readonly loading?: boolean;
}

function toneClass(value: number | null): string | undefined {
  if (value === null || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? styles["pos"] : styles["neg"];
}

/** Realized / Unrealized SPL PnL strip rendered on `/profile`. */
export function PortfolioPnlStrip({ wallet, intel, loading = false }: PortfolioPnlStripProps) {
  if (intel === null) {
    if (!loading) return null;
    return (
      <section className={styles["card"]} aria-label="On-chain SPL PnL">
        <p className={styles["loadingNote"]}>Loading on-chain PnL…</p>
      </section>
    );
  }

  const { summary, tierRequired, errors } = intel;
  const pnlError = formatWalletIntelError(errors.pnl, tierRequired);
  const hasAnyPnl =
    summary.totalRealizedPnlUsd !== null ||
    summary.totalUnrealizedPnlUsd !== null ||
    summary.winRatePct !== null ||
    summary.totalVolumeUsd !== null;

  return (
    <section className={styles["card"]} aria-label="On-chain SPL PnL">
      <div className={styles["head"]}>
        <div className={styles["headLeft"]}>
          <h3 className={styles["title"]}>On-chain PnL</h3>
          <span className={styles["sub"]}>Realized &amp; unrealized Solana swaps</span>
        </div>
        <Link href={walletProfilerHref(wallet)} className={styles["headLink"]}>
          Wallet Profiler →
        </Link>
      </div>

      {pnlError !== null ? (
        <p className={tierRequired ? styles["tierNotice"] : styles["quietNote"]} role="status">
          {pnlError}
        </p>
      ) : !hasAnyPnl ? (
        <p className={styles["quietNote"]} role="status">
          No on-chain swap PnL recorded for this wallet yet.
        </p>
      ) : (
        <dl className={styles["kpiRow"]}>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Realized PnL</dt>
            <dd className={cx(styles["kpiVal"], toneClass(summary.totalRealizedPnlUsd))}>
              {formatSignedUsdValue(summary.totalRealizedPnlUsd)}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Unrealized PnL</dt>
            <dd className={cx(styles["kpiVal"], toneClass(summary.totalUnrealizedPnlUsd))}>
              {formatSignedUsdValue(summary.totalUnrealizedPnlUsd)}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Win rate</dt>
            <dd className={styles["kpiVal"]}>
              {summary.winRatePct !== null ? `${summary.winRatePct.toFixed(1)}%` : "—"}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Traded volume</dt>
            <dd className={styles["kpiVal"]}>{formatCompact(summary.totalVolumeUsd)}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
