"use client";

import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { useMarketIntelligence } from "../../lib/market/intelligence-client";
import { cx } from "../../lib/ui/cx";
import type { HeroIntelligenceData } from "../home/HeroIntelCards";
import { ChangeBadge } from "../visuals/Change";
import styles from "./HeaderMarketStats.module.css";

const INT_FMT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export interface HeaderMarketStatsProps {
  readonly initialData?: HeroIntelligenceData | null;
}

function formatInt(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return INT_FMT.format(Math.round(value));
}

function fearGreedTone(value: number): string | undefined {
  if (value <= 25) return styles["fgExtremeFear"];
  if (value <= 45) return styles["fgFear"];
  if (value < 55) return styles["fgNeutral"];
  return styles["fgGreed"];
}

/**
 * Full-width live market stats banner sitting at the very top of the hero section:
 * Coins, Exchanges, Market Cap (+24h %), 24h Vol, and Fear & Greed (fail-closed, zero dominance).
 */
export function HeaderMarketStats({ initialData }: HeaderMarketStatsProps) {
  const liveIntel = useMarketIntelligence(initialData);
  const intel = initialData !== undefined ? initialData : liveIntel;
  const g = intel?.global ?? null;
  const fg = intel?.fearGreed ?? null;

  const coins = formatInt(g?.activeCryptocurrencies);
  const exchanges = formatInt(g?.marketsCount);
  const mcap = g?.totalMarketCapUsd != null ? formatCompact(g.totalMarketCapUsd) : null;
  const vol = g?.totalVolume24hUsd != null ? formatCompact(g.totalVolume24hUsd) : null;

  if (coins === null && exchanges === null && mcap === null && vol === null && fg === null) {
    return null;
  }

  return (
    <div className={styles["banner"]}>
      <Link
        href="/markets"
        className={styles["ticker"]}
        aria-label="Global market stats"
        prefetch={false}
      >
        {coins !== null ? (
          <span className={styles["item"]}>
            <span className={styles["label"]}>Coins:</span>
            <span className={styles["val"]}>{coins}</span>
          </span>
        ) : null}

        {exchanges !== null ? (
          <span className={styles["item"]}>
            <span className={styles["label"]}>Exchanges:</span>
            <span className={styles["val"]}>{exchanges}</span>
          </span>
        ) : null}

        {mcap !== null ? (
          <span className={styles["item"]}>
            <span className={styles["label"]}>Market Cap:</span>
            <span className={styles["val"]}>{mcap}</span>
            {g?.marketCapChange24hPct != null ? (
              <ChangeBadge
                value={g.marketCapChange24hPct}
                variant="arrow"
                className={styles["pct"] ?? ""}
              />
            ) : null}
          </span>
        ) : null}

        {vol !== null ? (
          <span className={styles["item"]}>
            <span className={styles["label"]}>24h Vol:</span>
            <span className={styles["val"]}>{vol}</span>
          </span>
        ) : null}

        {fg !== null ? (
          <span className={styles["item"]}>
            <span className={styles["label"]}>Fear &amp; Greed:</span>
            <span className={cx(styles["val"], fearGreedTone(fg.value))}>
              {fg.classification} ({fg.value})
            </span>
          </span>
        ) : null}
      </Link>
    </div>
  );
}
