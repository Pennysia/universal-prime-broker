"use client";

import { DASH, MINUS } from "@upb/core/format";
import Link from "next/link";
import { useEffect, useState } from "react";
import { providerProfile } from "../../lib/providers/catalog";
import { Badge } from "../ui/Badge";
import styles from "./Account.module.css";
import type { PortfolioOrdersPageWire } from "./account-api";
import { computeWalletExecutionScorecard, type WalletExecutionScorecard } from "./wallet-savings";

export interface WalletExecutionCardProps {
  readonly wallet: string;
  readonly fetchFn?: typeof fetch;
}

function fmtBps(bps: bigint | null): string {
  if (bps === null) return DASH;
  if (bps > 0n) return `+${bps.toString()} bps`;
  if (bps < 0n) return `${MINUS}${(-bps).toString()} bps`;
  return "0 bps";
}

/** Personal execution proof card showing landed-vs-quoted accuracy for this wallet's Pennysia fills. */
export function WalletExecutionCard({ wallet, fetchFn = fetch }: WalletExecutionCardProps) {
  const [stats, setStats] = useState<WalletExecutionScorecard | null>(null);

  useEffect(() => {
    setStats(null);
    const ctrl = new AbortController();
    fetchFn(`/api/v1/portfolio/${encodeURIComponent(wallet)}/orders?limit=100`, {
      signal: ctrl.signal,
      headers: { accept: "application/json" },
    })
      .then((res) => (res.ok ? (res.json() as Promise<PortfolioOrdersPageWire>) : null))
      .then((page) => {
        if (!ctrl.signal.aborted && page !== null) {
          setStats(computeWalletExecutionScorecard(page.orders));
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [wallet, fetchFn]);

  if (stats === null || stats.landedCount === 0) return null;

  const topVenue =
    stats.topProvider !== null
      ? (providerProfile(stats.topProvider as never)?.name ?? stats.topProvider)
      : DASH;

  return (
    <section className={styles["card"]} aria-label="Personal execution track record">
      <div className={styles["cardHead"]}>
        <div className={styles["cardTitleGroup"]}>
          <h2 className={styles["cardTitle"]}>Your execution scorecard</h2>
          <Badge tone="positive">{stats.landedCount} settled</Badge>
        </div>
        <Link href={`/report?wallet=${encodeURIComponent(wallet)}`} className={styles["csvLink"]}>
          Full CoinGecko audit →
        </Link>
      </div>
      <dl className={styles["metricGrid"]}>
        <div className={styles["metric"]}>
          <dt>Beat-quote rate</dt>
          <dd className={styles["metricValue"]}>{stats.beatQuotePctText ?? DASH}</dd>
          <dd className={styles["metricHint"]}>
            {stats.positiveSlippageCount} with positive price improvement
          </dd>
        </div>
        <div className={styles["metric"]}>
          <dt>Median vs quote</dt>
          <dd className={styles["metricValue"]}>{fmtBps(stats.medianVsQuoteBps)}</dd>
          <dd className={styles["metricHint"]}>Exact on-chain landed vs quoted</dd>
        </div>
        <div className={styles["metric"]}>
          <dt>Top winning venue</dt>
          <dd className={styles["metricValue"]}>{topVenue}</dd>
          <dd className={styles["metricHint"]}>Most frequent best-net route</dd>
        </div>
      </dl>
    </section>
  );
}
