"use client";

import Link from "next/link";
import type { ReactNode } from "react";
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

interface StatCardSpec {
  readonly id: string;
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

/**
 * 8-card live macro stats strip at the top of the homepage Hero section:
 * Market Cap (+24h %), 24h Volume, Fear & Greed, DeFi Cap, DeFi 24h Vol, SOL Sentiment,
 * Coins, and Exchanges — 100% live CoinGecko + Alternative.me data, fail-closed per card.
 */
export function HeaderMarketStats({ initialData }: HeaderMarketStatsProps) {
  const liveIntel = useMarketIntelligence(initialData);
  const intel = initialData !== undefined ? initialData : liveIntel;
  const g = intel?.global ?? null;
  const defi = intel?.defi ?? null;
  const fg = intel?.fearGreed ?? null;
  const solUp = intel?.solSentiment?.upPct ?? null;

  const cards: StatCardSpec[] = [];

  if (g?.totalMarketCapUsd != null) {
    cards.push({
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
      href: "/markets",
    });
  }

  if (g?.totalVolume24hUsd != null) {
    cards.push({
      id: "vol",
      label: "24h Volume",
      value: formatCompact(g.totalVolume24hUsd),
      href: "/markets",
    });
  }

  if (fg !== null) {
    cards.push({
      id: "fg",
      label: "Fear & Greed",
      value: `${fg.value}`,
      note: (
        <span className={cx(styles["noteText"], fearGreedTone(fg.value))}>{fg.classification}</span>
      ),
      tone: fearGreedTone(fg.value),
      href: "/markets",
    });
  }

  if (defi?.defiMarketCapUsd != null) {
    cards.push({
      id: "defi-cap",
      label: "DeFi Cap",
      value: formatCompact(defi.defiMarketCapUsd),
      href: "/markets",
    });
  }

  if (defi?.tradingVolume24hUsd != null) {
    cards.push({
      id: "defi-vol",
      label: "DeFi 24h Vol",
      value: formatCompact(defi.tradingVolume24hUsd),
      href: "/markets",
    });
  }

  if (solUp !== null && Number.isFinite(solUp)) {
    const bullish = solUp >= 50;
    const tone = bullish ? styles["tonePos"] : styles["toneNeg"];
    cards.push({
      id: "sol-sent",
      label: "SOL Sentiment",
      value: `${Math.round(solUp)}%`,
      note: <span className={cx(styles["noteText"], tone)}>{bullish ? "Bullish" : "Bearish"}</span>,
      tone,
      href: "/t/SOL",
    });
  }

  const coins = formatInt(g?.activeCryptocurrencies);
  if (coins !== null) {
    cards.push({
      id: "coins",
      label: "Coins",
      value: coins,
      href: "/markets",
    });
  }

  const exchanges = formatInt(g?.marketsCount);
  if (exchanges !== null) {
    cards.push({
      id: "exchanges",
      label: "Exchanges",
      value: exchanges,
      href: "/markets",
    });
  }

  if (cards.length === 0) return null;

  return (
    <section className={styles["strip"]} aria-label="Global market stats">
      <ul className={styles["grid"]}>
        {cards.map((card) => (
          <li key={card.id} className={styles["item"]}>
            <Link href={card.href} className={styles["card"]} prefetch={false}>
              <span className={styles["valRow"]}>
                <span className={cx(styles["val"], card.tone)}>{card.value}</span>
                {card.note}
              </span>
              <span className={styles["label"]}>{card.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
