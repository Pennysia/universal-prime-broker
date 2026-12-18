"use client";

import { useEffect, useState } from "react";
import styles from "./PrimeFinancingCard.module.css";

interface KaminoReserveWire {
  readonly symbol: string;
  readonly mint: string;
  readonly supplyApyPct: number | null;
  readonly borrowApyPct: number | null;
  readonly maxLtvPct: number | null;
  readonly totalSupplyUsd: number | null;
}

interface FinancingWire {
  readonly source: "kamino";
  readonly reserves: readonly KaminoReserveWire[];
  readonly estimatedBorrowPowerUsd: number | null;
  readonly kaminoPosition: {
    readonly depositsUsd: number;
    readonly borrowsUsd: number;
    readonly ltvPct: number | null;
    readonly borrowLimitUsd: number | null;
  } | null;
}

export interface PrimeFinancingCardProps {
  readonly wallet: string;
  readonly fetchFn?: typeof fetch;
}

function fmtUsd(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${Math.round(v).toLocaleString("en-US")}`;
  return `$${v.toFixed(2)}`;
}

/** Live non-custodial Kamino Lend yield & borrowing-power summary for `/profile`. */
export function PrimeFinancingCard({ wallet, fetchFn = fetch }: PrimeFinancingCardProps) {
  const [data, setData] = useState<FinancingWire | null>(null);

  useEffect(() => {
    setData(null);
    const ctrl = new AbortController();
    fetchFn(`/api/v1/account/financing?wallet=${encodeURIComponent(wallet)}`, {
      signal: ctrl.signal,
      headers: { accept: "application/json" },
    })
      .then((res) => (res.ok ? (res.json() as Promise<FinancingWire>) : null))
      .then((payload) => {
        if (!ctrl.signal.aborted && payload !== null && payload.reserves.length > 0) {
          setData(payload);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [wallet, fetchFn]);

  if (data === null) return null;

  const topReserves = data.reserves
    .filter((r) => r.supplyApyPct !== null && r.supplyApyPct > 0.05)
    .slice(0, 4);

  return (
    <section className={styles["card"]} aria-label="Prime financing and yield">
      <div className={styles["head"]}>
        <h2 className={styles["title"]}>Prime Earn &amp; Borrow</h2>
        <span className={styles["source"]}>Kamino live</span>
      </div>

      {data.estimatedBorrowPowerUsd !== null && data.estimatedBorrowPowerUsd >= 1 ? (
        <div className={styles["powerRow"]}>
          <span className={styles["powerLabel"]}>Est. borrow power</span>
          <span className={styles["powerValue"]}>{fmtUsd(data.estimatedBorrowPowerUsd)} USDC</span>
        </div>
      ) : null}

      {data.kaminoPosition !== null ? (
        <div className={styles["posBox"]}>
          <span>Deposited {fmtUsd(data.kaminoPosition.depositsUsd)}</span>
          <span>Borrowed {fmtUsd(data.kaminoPosition.borrowsUsd)}</span>
          {data.kaminoPosition.ltvPct !== null ? (
            <span>LTV {data.kaminoPosition.ltvPct.toFixed(1)}%</span>
          ) : null}
        </div>
      ) : null}

      {topReserves.length > 0 ? (
        <ul className={styles["list"]}>
          {topReserves.map((r) => (
            <li key={r.mint} className={styles["row"]}>
              <div className={styles["left"]}>
                <span className={styles["sym"]}>{r.symbol}</span>
                <span className={styles["meta"]}>
                  {r.maxLtvPct !== null && r.maxLtvPct > 0 ? `LTV ${r.maxLtvPct}% · ` : ""}
                  {r.totalSupplyUsd !== null ? `${fmtUsd(r.totalSupplyUsd)} TVL` : "Main Market"}
                </span>
              </div>
              <span className={styles["apy"]}>
                {r.supplyApyPct !== null ? `${r.supplyApyPct.toFixed(2)}% APY` : "—"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <a
        href="https://app.kamino.finance/lending"
        target="_blank"
        rel="noopener noreferrer"
        className={styles["cta"]}
      >
        Supply or borrow on Kamino ↗
      </a>
    </section>
  );
}
