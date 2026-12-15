"use client";

import Link from "next/link";
import {
  type EnrichedToken,
  formatCompact,
  formatCompactCount,
  formatUsd,
} from "../../lib/market/catalog";
import { formatMaxLeverageBadge } from "../../lib/perps/token-perps";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { DropIcon, HoldersIcon } from "../home/TopDiscoverStrip";
import { formatDecimalUsd } from "../markets/markets-model";
import type { LaunchpadToken } from "../markets/types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { formatDexName, formatLaunchpadAge, launchpadGateCounts } from "./explore-launchpad";
import styles from "./RankingPage.module.css";
import type { RankingCardSpec } from "./ranking-logic";

const FLAME_ICON = (
  <svg
    className={styles["flameIcon"]}
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
  </svg>
);

export interface RankingBoardCardProps {
  readonly spec: RankingCardSpec;
  readonly rows: readonly EnrichedToken[];
  readonly loadingNew: boolean;
  readonly onInspectSafety: (token: LaunchpadToken) => void;
}

/** Single Binance-style Top-10 ranking card for `/ranking` (Trending, Gainers, Losers, or Newly Listed). */
export function RankingBoardCard({
  spec,
  rows,
  loadingNew,
  onInspectSafety,
}: RankingBoardCardProps) {
  return (
    <section id={spec.id} className={styles["card"]} aria-labelledby={`rank-${spec.id}`}>
      <div className={styles["cardHead"]}>
        <span className={styles["headLeft"]}>
          <svg
            className={cx(styles["headIcon"], styles[spec.iconClass])}
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d={spec.iconPath} />
          </svg>
          <h2 id={`rank-${spec.id}`} className={styles["cardTitle"]}>
            {spec.title}
          </h2>
        </span>
        <span className={styles["topBadge"]}>Top {rows.length}</span>
      </div>

      {rows.length === 0 ? (
        <div className={styles["empty"]}>
          {spec.id === "new" && loadingNew
            ? "Scanning newly created Solana pools…"
            : "No tokens match this category yet."}
        </div>
      ) : (
        <>
          <div className={styles["colHead"]} aria-hidden="true">
            <span>Name</span>
            <span className={styles["colRight"]}>Price</span>
            <span className={styles["colRight"]}>{spec.metricHead}</span>
          </div>
          <ol className={styles["list"]}>
            {rows.map((token, idx) => {
              const launchpad = token.launchpad ?? null;
              const isVerified = token.verified !== false;
              const href = isVerified ? tokenPath(token.symbol) : tokenPath(token.mint);
              const priceText =
                launchpad !== null
                  ? formatDecimalUsd(launchpad.priceUsd)
                  : formatUsd(token.priceUsd);
              const sub =
                launchpad !== null
                  ? `${formatDexName(launchpad.dex)} · ${formatLaunchpadAge(launchpad.createdAt, launchpad.observedAt)}`
                  : token.name;
              const maxLev = formatMaxLeverageBadge(token.perps);
              const counts = launchpad ? launchpadGateCounts(launchpad) : null;

              return (
                <li key={`${token.mint}-${token.referencePool ?? idx}`} className={styles["item"]}>
                  <Link href={href} className={styles["row"]} prefetch={false}>
                    <span className={styles["ident"]}>
                      <span className={styles["rank"]}>{idx + 1}</span>
                      <TokenLogo
                        url={token.logoUrl}
                        mint={token.mint}
                        symbol={token.symbol}
                        size={28}
                      />
                      <span className={styles["names"]}>
                        <span className={styles["symRow"]}>
                          <span className={styles["sym"]}>{token.symbol}</span>
                          {maxLev !== null ? (
                            <span className={styles["levBadge"]}>{maxLev}</span>
                          ) : null}
                          {isVerified ? (
                            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                            <img
                              src="/brand/verified-badge.png"
                              width={15}
                              height={15}
                              alt="Verified"
                            />
                          ) : null}
                        </span>
                        <span className={styles["sub"]}>{sub}</span>
                      </span>
                    </span>
                    <span className={styles["price"]}>{priceText}</span>
                    <span className={styles["metric"]}>
                      {spec.id === "trending" ? (
                        <>
                          <span className={styles["volVal"]}>
                            {formatCompact(token.volume24hUsd)}
                          </span>
                          {FLAME_ICON}
                        </>
                      ) : spec.id === "new" ? (
                        <>
                          <span className={styles["metricChip"]} title="Holders">
                            <HoldersIcon className={styles["metricIcon"] ?? ""} />
                            <span>{formatCompactCount(token.holders)}</span>
                          </span>
                          <span className={styles["metricChip"]} title="Liquidity">
                            <DropIcon className={styles["metricIcon"] ?? ""} />
                            <span>{formatCompact(token.liquidityUsd)}</span>
                          </span>
                        </>
                      ) : (
                        <ChangeBadge
                          value={token.change24hPct}
                          variant="arrow"
                          className={styles["change"] ?? ""}
                        />
                      )}
                    </span>
                  </Link>
                  {launchpad !== null && counts !== null ? (
                    <button
                      type="button"
                      className={styles["researchBtn"]}
                      onClick={() => onInspectSafety(launchpad)}
                    >
                      {counts.passed}/{counts.total}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
