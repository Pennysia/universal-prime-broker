"use client";

import Link from "next/link";
import { Fragment, type ReactNode, useRef } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { useMarketIntelligence } from "../../lib/market/intelligence-client";
import { cx } from "../../lib/ui/cx";
import type { HeroIntelligenceData } from "../home/HeroIntelCards";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./HeaderMarketStats.module.css";
import { useTickerScroll } from "./useTickerScroll";

const INT_FMT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const SOL_MINT = "So11111111111111111111111111111111111111112";

export interface HeaderMarketStatsProps {
  readonly initialData?: HeroIntelligenceData | null;
}

interface StatCardSpec {
  readonly id: string;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly value: ReactNode;
  readonly note?: ReactNode;
  readonly tone?: string | undefined;
  readonly href: string;
}

function formatInt(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return INT_FMT.format(Math.round(value));
}

function fearGreedTone(value: number): string | undefined {
  if (value <= 25) return styles["toneNeg"];
  if (value <= 45) return styles["toneWarn"];
  if (value < 55) return styles["toneMuted"];
  return styles["tonePos"];
}

function StatList({
  stats,
  clone = false,
}: {
  readonly stats: readonly StatCardSpec[];
  readonly clone?: boolean;
}) {
  return (
    <ul
      className={cx(styles["list"], clone && styles["listClone"])}
      aria-hidden={clone || undefined}
    >
      {stats.map((stat) => (
        <Fragment key={stat.id}>
          <li className={styles["item"]}>
            <Link
              href={stat.href}
              className={styles["link"]}
              tabIndex={clone ? -1 : undefined}
              prefetch={false}
            >
              {stat.icon}
              <span className={styles["label"]}>{stat.label}</span>
              <span className={cx(styles["val"], stat.tone)}>{stat.value}</span>
              {stat.note}
            </Link>
          </li>
          <li className={styles["divItem"]} aria-hidden="true" />
        </Fragment>
      ))}
    </ul>
  );
}

/**
 * Single-row live macro stats marquee at the very top of the navbar:
 * Coins, Exchanges, Market Cap (+24h %), 24h Volume, Crypto Sentiment, SOL Sentiment
 * (with Solana logo), and Fear & Greed — swipeable/draggable on touch & desktop,
 * seamlessly resuming smooth continuous motion from wherever the user leaves it.
 */
export function HeaderMarketStats({ initialData }: HeaderMarketStatsProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const liveIntel = useMarketIntelligence(initialData);
  const intel = initialData !== undefined ? initialData : liveIntel;
  const g = intel?.global ?? null;
  const fg = intel?.fearGreed ?? null;
  const cryptoUp = intel?.cryptoSentiment?.upPct ?? null;
  const solUp = intel?.solSentiment?.upPct ?? null;

  const stats: StatCardSpec[] = [];

  const coins = formatInt(g?.activeCryptocurrencies);
  if (coins !== null) {
    stats.push({ id: "coins", label: "Coins", value: coins, href: "/explore?tab=markets" });
  }

  const exchanges = formatInt(g?.marketsCount);
  if (exchanges !== null) {
    stats.push({
      id: "exchanges",
      label: "Exchanges",
      value: exchanges,
      href: "/explore?tab=markets",
    });
  }

  if (g?.totalMarketCapUsd != null) {
    stats.push({
      id: "mcap",
      label: "Market Cap",
      value: formatCompact(g.totalMarketCapUsd),
      note:
        g.marketCapChange24hPct != null ? (
          <ChangeBadge
            value={g.marketCapChange24hPct}
            variant="arrow"
            className={styles["notePct"] ?? ""}
          />
        ) : undefined,
      href: "/explore?tab=markets",
    });
  }

  if (g?.totalVolume24hUsd != null) {
    stats.push({
      id: "vol",
      label: "24h Volume",
      value: formatCompact(g.totalVolume24hUsd),
      href: "/explore?tab=markets",
    });
  }

  if (cryptoUp !== null && Number.isFinite(cryptoUp)) {
    const bullish = cryptoUp >= 50;
    const tone = bullish ? styles["tonePos"] : styles["toneNeg"];
    stats.push({
      id: "crypto-sent",
      label: "Crypto Sentiment",
      value: `${Math.round(cryptoUp)}%`,
      note: <span className={cx(styles["noteText"], tone)}>{bullish ? "Bullish" : "Bearish"}</span>,
      tone,
      href: "/explore?tab=markets",
    });
  }

  if (solUp !== null && Number.isFinite(solUp)) {
    const bullish = solUp >= 50;
    const tone = bullish ? styles["tonePos"] : styles["toneNeg"];
    stats.push({
      id: "sol-sent",
      icon: <TokenLogo url={null} mint={SOL_MINT} symbol="SOL" size={16} />,
      label: "SOL Sentiment",
      value: `${Math.round(solUp)}%`,
      note: <span className={cx(styles["noteText"], tone)}>{bullish ? "Bullish" : "Bearish"}</span>,
      tone,
      href: "/t/SOL",
    });
  }

  if (fg !== null) {
    stats.push({
      id: "fg",
      label: "Fear & Greed",
      value: `${fg.value}`,
      note: (
        <span className={cx(styles["noteText"], fearGreedTone(fg.value))}>{fg.classification}</span>
      ),
      tone: fearGreedTone(fg.value),
      href: "/explore?tab=markets",
    });
  }

  const { dragging, viewportHandlers } = useTickerScroll(viewportRef, trackRef, stats.length > 0);

  if (stats.length === 0) return null;

  return (
    <section className={styles["bar"]} aria-label="Global market stats">
      <div
        ref={viewportRef}
        className={cx(styles["viewport"], dragging && styles["viewportDragging"])}
        {...viewportHandlers}
      >
        <div ref={trackRef} className={styles["track"]}>
          <StatList stats={stats} />
          <StatList stats={stats} clone />
        </div>
      </div>
    </section>
  );
}
