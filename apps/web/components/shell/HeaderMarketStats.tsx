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
 * Live macro stats strip at the top of the homepage Hero section, ordered by
 * trader & market-explorer priority: Market Cap (+24h %), 24h Volume, Fear & Greed,
 * SOL Sentiment, Crypto Sentiment, Coins, and Exchanges. Cards dynamically expand
 * to fill the full row width regardless of how many upstream feeds are live.
 */
export function HeaderMarketStats({ initialData }: HeaderMarketStatsProps) {
  const liveIntel = useMarketIntelligence(initialData);
  const intel = initialData !== undefined ? initialData : liveIntel;
  const g = intel?.global ?? null;
  const fg = intel?.fearGreed ?? null;
  const cryptoUp = intel?.cryptoSentiment?.upPct ?? null;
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

  if (cryptoUp !== null && Number.isFinite(cryptoUp)) {
    const bullish = cryptoUp >= 50;
    const tone = bullish ? styles["tonePos"] : styles["toneNeg"];
    cards.push({
      id: "crypto-sent",
      label: "Crypto Sentiment",
      value: `${Math.round(cryptoUp)}%`,
      note: <span className={cx(styles["noteText"], tone)}>{bullish ? "Bullish" : "Bearish"}</span>,
      tone,
      href: "/markets",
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

  const isOdd = cards.length % 2 === 1;

  return (
    <section className={styles["strip"]} aria-label="Global market stats">
      <ul className={cx(styles["grid"], !isOdd && styles["gridEven"])}>
        {cards.map((card, index) => (
          <li
            key={card.id}
            className={cx(styles["item"], isOdd && index === 0 && styles["itemWide"])}
          >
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
