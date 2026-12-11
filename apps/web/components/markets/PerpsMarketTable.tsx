"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import styles from "./Markets.module.css";
import {
  formatCompactDecimalUsd,
  formatDecimalUsd,
  formatFundingBps,
  formatTakerFeeBps,
  perpTokenTradeTarget,
  venueLabel,
} from "./markets-model";
import type { PerpsMarket } from "./types";

function fundingTone(bps: number | null): string | undefined {
  if (bps === null || !Number.isFinite(bps) || Math.round(bps * 100) === 0) return undefined;
  return bps > 0 ? styles["positive"] : styles["negative"];
}

export interface PerpsMarketTableProps {
  readonly symbol: string;
  readonly rows: readonly PerpsMarket[];
  readonly onPreview: (symbol: string) => void;
}

export function PerpsMarketTable({ symbol, rows, onPreview }: PerpsMarketTableProps) {
  const tradeTarget = perpTokenTradeTarget(symbol, 5);

  return (
    <div className={styles["symbolSection"]}>
      <div className={styles["symbolSectionHead"]}>
        <h2 className={styles["symbolTitle"]}>
          <span>{symbol}-PERP</span>
          <span className={styles["countPill"]}>
            {rows.length} {rows.length === 1 ? "venue" : "venues"}
          </span>
        </h2>
        <div className={styles["symbolActions"]}>
          {tradeTarget !== null ? (
            <Link href={tradeTarget.href} className={styles["symbolActionLink"]}>
              Trade on /t/{tradeTarget.tokenSymbol} →
            </Link>
          ) : null}
          <button
            type="button"
            className={styles["symbolAction"]}
            onClick={() => onPreview(symbol)}
          >
            Preview {symbol}
          </button>
        </div>
      </div>
      <div className={styles["tableWrap"]}>
        <table className={styles["table"]}>
          <thead>
            <tr>
              <th scope="col">Venue</th>
              <th scope="col" className={styles["num"]}>
                Mark price
              </th>
              <th scope="col" className={styles["num"]}>
                Index price
              </th>
              <th scope="col" className={styles["num"]}>
                Funding (1h)
              </th>
              <th scope="col" className={styles["num"]}>
                Open interest
              </th>
              <th scope="col" className={styles["num"]}>
                Max lev.
              </th>
              <th scope="col" className={styles["num"]}>
                Taker fee
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((market) => (
              <tr key={`${market.symbol}-${market.venue}`}>
                <td className={styles["venueName"]}>{venueLabel(market.venue)}</td>
                <td className={styles["num"]}>{formatDecimalUsd(market.markPriceUsd)}</td>
                <td className={styles["num"]}>{formatDecimalUsd(market.indexPriceUsd)}</td>
                <td className={cx(styles["num"], fundingTone(market.fundingRateHourlyBps))}>
                  {formatFundingBps(market.fundingRateHourlyBps)}
                </td>
                <td className={styles["num"]}>{formatCompactDecimalUsd(market.openInterestUsd)}</td>
                <td className={styles["num"]}>{market.maxLeverage}x</td>
                <td className={styles["num"]}>{formatTakerFeeBps(market.takerFeeBps)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
