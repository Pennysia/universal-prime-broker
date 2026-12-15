"use client";

import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  ANALYST_TIER_REQUIRED_COPY,
  formatSignedUsdValue,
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

/** Realized / Unrealized SPL PnL strip rendered alongside Prime Broker equity on `/portfolio`. */
export function PortfolioPnlStrip({ wallet, intel, loading = false }: PortfolioPnlStripProps) {
  if (intel === null) {
    if (!loading) return null;
    return (
      <section className={styles["card"]} aria-label="Realized and unrealized SPL PnL">
        <p className={styles["loadingNote"]}>Loading realized &amp; unrealized SPL PnL…</p>
      </section>
    );
  }

  const { summary, tierRequired, errors } = intel;
  const pnlError = tierRequired ? ANALYST_TIER_REQUIRED_COPY : errors.pnl;

  return (
    <section className={styles["card"]} aria-label="Realized and unrealized SPL PnL">
      <div className={styles["head"]}>
        <div className={styles["headLeft"]}>
          <h2 className={styles["title"]}>SPL Wallet PnL</h2>
          <span className={styles["sub"]}>On-chain realized &amp; unrealized performance</span>
        </div>
        <Link href={walletProfilerHref(wallet)} className={styles["headLink"]}>
          Open Wallet Profiler →
        </Link>
      </div>

      {pnlError !== null ? (
        <p className={styles["tierNotice"]} role="status">
          {pnlError}
        </p>
      ) : (
        <dl className={styles["kpiRow"]}>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Realized SPL PnL</dt>
            <dd className={cx(styles["kpiVal"], toneClass(summary.totalRealizedPnlUsd))}>
              {formatSignedUsdValue(summary.totalRealizedPnlUsd)}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Unrealized SPL PnL</dt>
            <dd className={cx(styles["kpiVal"], toneClass(summary.totalUnrealizedPnlUsd))}>
              {formatSignedUsdValue(summary.totalUnrealizedPnlUsd)}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Win Rate</dt>
            <dd className={styles["kpiVal"]}>
              {summary.winRatePct !== null ? `${summary.winRatePct.toFixed(1)}%` : "—"}
            </dd>
          </div>
          <div className={styles["kpi"]}>
            <dt className={styles["kpiLabel"]}>Traded Volume</dt>
            <dd className={styles["kpiVal"]}>{formatCompact(summary.totalVolumeUsd)}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
