"use client";

import { formatCompact } from "../../lib/market/catalog";
import type { HoldersChartWire, TopTraderWire } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import styles from "./Screener.module.css";

export interface ScreenerDeepIntelProps {
  readonly holdersChart?: HoldersChartWire | null;
  readonly topTraders?: readonly TopTraderWire[] | null;
}

function buildSparklinePoints(points: readonly { readonly count: number }[]): string {
  if (points.length < 2) return "";
  let min = points[0]?.count ?? 0;
  let max = min;
  for (const p of points) {
    if (p.count < min) min = p.count;
    if (p.count > max) max = p.count;
  }
  const span = max - min;
  const lastIdx = points.length - 1;
  return points
    .map((p, i) => {
      const x = (i / lastIdx) * 100;
      const y = span === 0 ? 12 : 22 - ((p.count - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function formatSignedUsd(v: number | null): string {
  if (v === null) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${formatCompact(Math.abs(v))}`;
}

/** On-demand CoinGecko Analyst Pro deep signals: 7d holder growth + top profitable traders. */
export function ScreenerDeepIntel({ holdersChart, topTraders }: ScreenerDeepIntelProps) {
  const hasChart =
    holdersChart != null && (holdersChart.latestCount !== null || holdersChart.points.length >= 2);
  const traders = (topTraders ?? []).slice(0, 5);
  if (!hasChart && traders.length === 0) return null;

  const spark = hasChart ? buildSparklinePoints(holdersChart.points) : "";
  const chg = holdersChart?.changePct ?? null;

  return (
    <div className={styles["deepWrap"]}>
      {hasChart ? (
        <div className={styles["holderTrendRow"]}>
          <span className={styles["deepLabel"]}>{holdersChart.days}d Holders</span>
          {spark ? (
            <svg
              className={styles["holderSpark"]}
              viewBox="0 0 100 24"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                fill="none"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={chg !== null && chg < 0 ? styles["sparkNeg"] : styles["sparkPos"]}
                points={spark}
              />
            </svg>
          ) : null}
          <strong className={styles["statVal"]}>
            {holdersChart.latestCount !== null
              ? holdersChart.latestCount.toLocaleString("en-US")
              : "—"}
          </strong>
          {chg !== null ? (
            <span className={chg >= 0 ? styles["statPos"] : styles["statNeg"]}>
              {chg >= 0 ? "+" : ""}
              {chg.toFixed(1)}%
            </span>
          ) : null}
        </div>
      ) : null}

      {traders.length > 0 ? (
        <div className={styles["tradersBlock"]}>
          <span className={styles["deepLabel"]}>Top Traders (CoinGecko Onchain)</span>
          <div className={styles["tableScroll"]}>
            <table className={styles["traderTable"]}>
              <thead>
                <tr>
                  <th scope="col" className={styles["traderHead"]}>
                    Wallet
                  </th>
                  <th scope="col" className={cx(styles["traderHead"], styles["num"])}>
                    Realized PnL
                  </th>
                  <th scope="col" className={cx(styles["traderHead"], styles["num"])}>
                    Unrealized
                  </th>
                  <th scope="col" className={cx(styles["traderHead"], styles["num"])}>
                    Bought
                  </th>
                  <th scope="col" className={cx(styles["traderHead"], styles["num"])}>
                    Sold
                  </th>
                  <th scope="col" className={cx(styles["traderHead"], styles["num"])}>
                    Swaps
                  </th>
                </tr>
              </thead>
              <tbody>
                {traders.map((t) => {
                  const display = t.label ?? shortAddress(t.address);
                  const swaps =
                    t.totalBuyCount !== null || t.totalSellCount !== null
                      ? `${t.totalBuyCount ?? 0}B / ${t.totalSellCount ?? 0}S`
                      : "—";
                  return (
                    <tr key={t.address} className={styles["traderRow"]}>
                      <td className={styles["traderCell"]}>
                        {t.explorerUrl !== null ? (
                          <a
                            href={t.explorerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={styles["traderLink"]}
                          >
                            {display}
                          </a>
                        ) : (
                          <span>{display}</span>
                        )}
                      </td>
                      <td
                        className={cx(
                          styles["traderCell"],
                          styles["num"],
                          t.realizedPnlUsd !== null &&
                            (t.realizedPnlUsd >= 0 ? styles["statPos"] : styles["statNeg"]),
                        )}
                      >
                        {formatSignedUsd(t.realizedPnlUsd)}
                      </td>
                      <td
                        className={cx(
                          styles["traderCell"],
                          styles["num"],
                          t.unrealizedPnlUsd !== null &&
                            (t.unrealizedPnlUsd >= 0 ? styles["statPos"] : styles["statNeg"]),
                        )}
                      >
                        {formatSignedUsd(t.unrealizedPnlUsd)}
                      </td>
                      <td className={cx(styles["traderCell"], styles["num"])}>
                        {formatCompact(t.totalBuyUsd)}
                      </td>
                      <td className={cx(styles["traderCell"], styles["num"])}>
                        {formatCompact(t.totalSellUsd)}
                      </td>
                      <td className={cx(styles["traderCell"], styles["num"])}>{swaps}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
