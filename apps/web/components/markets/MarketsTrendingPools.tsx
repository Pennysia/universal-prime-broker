"use client";

import { DASH } from "@upb/core/format";
import Link from "next/link";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { ChangeBadge } from "../visuals/Change";
import type { TrendingPoolWire } from "./intelligence-types";
import styles from "./MarketsHub.module.css";

function PoolBuySellBar({
  buys,
  sells,
}: {
  readonly buys: number | null;
  readonly sells: number | null;
}) {
  if (buys === null || sells === null || buys + sells <= 0)
    return <span className={styles["muted"]}>{DASH}</span>;
  const buyPct = Math.round((buys / (buys + sells)) * 100);
  return (
    <div className={styles["ratioCell"]}>
      <svg
        className={styles["ratioBar"]}
        viewBox="0 0 100 5"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${buys} buys vs ${sells} sells (${buyPct}% buys)`}
      >
        <rect x={0} y={0} width={buyPct} height={5} className={styles["barUp"]} />
        <rect x={buyPct} y={0} width={100 - buyPct} height={5} className={styles["barDown"]} />
      </svg>
      <span className={styles["ratioText"]}>
        {buys}B / {sells}S
      </span>
    </div>
  );
}

/** Trending Solana DEX pools table with live buys/sells ratio bar. */
export function TrendingPoolsCard({ pools }: { readonly pools: readonly TrendingPoolWire[] }) {
  return (
    <div className={styles["panel"]}>
      <div className={styles["panelHead"]}>
        <h3>Trending Solana DEX pools</h3>
        <span className={styles["sectionHint"]}>Live on-chain activity</span>
      </div>
      {pools.length === 0 ? (
        <p className={styles["emptyInline"]}>No trending Solana pools returned right now.</p>
      ) : (
        <div className={styles["tableScroll"]}>
          <table className={styles["cleanTable"]}>
            <thead>
              <tr>
                <th scope="col">Pool</th>
                <th scope="col" className={styles["num"]}>
                  Price
                </th>
                <th scope="col" className={styles["num"]}>
                  24h
                </th>
                <th scope="col" className={styles["num"]}>
                  Vol 24h
                </th>
                <th scope="col" className={styles["num"]}>
                  Liquidity
                </th>
                <th scope="col" className={styles["num"]}>
                  Buys / Sells
                </th>
              </tr>
            </thead>
            <tbody>
              {pools.slice(0, 8).map((pool) => {
                const href = pool.baseTokenMint
                  ? `/t/${encodeURIComponent(pool.baseTokenMint)}`
                  : null;
                return (
                  <tr key={pool.poolAddress}>
                    <td>
                      <div className={styles["poolId"]}>
                        {href !== null ? (
                          <Link href={href} className={styles["poolLink"]}>
                            {pool.name}
                          </Link>
                        ) : (
                          <span className={styles["moverSym"]}>{pool.name}</span>
                        )}
                        <span className={styles["moverName"]}>{pool.dex ?? "Solana DEX"}</span>
                      </div>
                    </td>
                    <td className={styles["num"]}>{formatUsd(pool.priceUsd)}</td>
                    <td className={styles["num"]}>
                      <ChangeBadge value={pool.change24hPct} variant="arrow" />
                    </td>
                    <td className={styles["num"]}>{formatCompact(pool.volume24hUsd)}</td>
                    <td className={styles["num"]}>{formatCompact(pool.reserveUsd)}</td>
                    <td className={styles["num"]}>
                      <PoolBuySellBar buys={pool.buys24h} sells={pool.sells24h} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
