"use client";

import Link from "next/link";
import { useMemo } from "react";
import { perpManageHref } from "../account/perps-account-api";
import { computeFundingCarryOpportunities, formatBreakEven } from "./funding-carry";
import { venueLabel } from "./markets-model";
import styles from "./PerpsFundingCarryPanel.module.css";
import type { PerpsMarket } from "./types";

export interface PerpsFundingCarryPanelProps {
  readonly marketsBySymbol: Readonly<Record<string, readonly PerpsMarket[]>>;
  readonly onPreview: (symbol: string) => void;
}

function fmtApr(v: number): string {
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)}%`;
}

/** Live cross-venue funding-rate carry scanner ranking delta-neutral opportunities across Solana perps. */
export function PerpsFundingCarryPanel({
  marketsBySymbol,
  onPreview,
}: PerpsFundingCarryPanelProps) {
  const opps = useMemo(
    () => computeFundingCarryOpportunities(marketsBySymbol, { minAprPct: 2, limit: 6 }),
    [marketsBySymbol],
  );

  if (opps.length === 0) return null;

  return (
    <section className={styles["card"]} aria-label="Cross-venue funding carry opportunities">
      <div className={styles["head"]}>
        <div>
          <h2 className={styles["title"]}>Delta-Neutral Funding Carry Scanner</h2>
          <p className={styles["sub"]}>
            Live annualized funding spreads across two-sided Solana perp venues (round-trip taker
            fee break-even shown separately).
          </p>
        </div>
        <span className={styles["pill"]}>{opps.length} live spreads</span>
      </div>

      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Long leg</th>
              <th scope="col">Short leg</th>
              <th scope="col" className={styles["num"]}>
                Carry APR
              </th>
              <th scope="col" className={styles["num"]}>
                Fee break-even
              </th>
              <th scope="col" className={styles["num"]}>
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {opps.map((o) => (
              <tr key={o.symbol}>
                <td>
                  <button
                    type="button"
                    className={styles["symBtn"]}
                    onClick={() => onPreview(o.symbol)}
                  >
                    {o.symbol}-PERP
                  </button>
                  {o.bothExecutable ? <span className={styles["execTag"]}>Exec</span> : null}
                </td>
                <td>
                  <span className={styles["venue"]}>{venueLabel(o.longVenue)}</span>{" "}
                  <span className={styles["muted"]}>({fmtApr(o.longFundingAprPct)})</span>
                </td>
                <td>
                  <span className={styles["venue"]}>{venueLabel(o.shortVenue)}</span>{" "}
                  <span className={styles["muted"]}>({fmtApr(o.shortFundingAprPct)})</span>
                </td>
                <td className={styles["numPos"]}>{fmtApr(o.netCarryAprPct)}</td>
                <td className={styles["num"]}>
                  {formatBreakEven(o.breakEvenHours)}{" "}
                  <span className={styles["muted"]}>({o.roundTripFeeBps} bps)</span>
                </td>
                <td className={styles["num"]}>
                  <Link href={perpManageHref(o.symbol, 2)} className={styles["tradeLink"]}>
                    Trade →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
