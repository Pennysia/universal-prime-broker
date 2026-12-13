"use client";

import Link from "next/link";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { useMarketIntelligence } from "../../lib/market/intelligence-client";
import { cx } from "../../lib/ui/cx";
import type { HeroIntelligenceData } from "../home/HeroIntelCards";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { handleRowWheel, stepRowScroll } from "./category-tabs";
import styles from "./HeaderMarketStats.module.css";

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

/**
 * Single-row live macro stats ticker at the very top of the navbar:
 * Coins, Exchanges, Market Cap (+24h %), 24h Volume, Crypto Sentiment, SOL Sentiment
 * (with Solana logo), and Fear & Greed — spread evenly with floating vertical dividers.
 */
export function HeaderMarketStats({ initialData }: HeaderMarketStatsProps) {
  const liveIntel = useMarketIntelligence(initialData);
  const intel = initialData !== undefined ? initialData : liveIntel;
  const g = intel?.global ?? null;
  const fg = intel?.fearGreed ?? null;
  const cryptoUp = intel?.cryptoSentiment?.upPct ?? null;
  const solUp = intel?.solSentiment?.upPct ?? null;

  const listRef = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const statCount =
    (g?.activeCryptocurrencies != null ? 1 : 0) +
    (g?.marketsCount != null ? 1 : 0) +
    (g?.totalMarketCapUsd != null ? 1 : 0) +
    (g?.totalVolume24hUsd != null ? 1 : 0) +
    (cryptoUp !== null && Number.isFinite(cryptoUp) ? 1 : 0) +
    (solUp !== null && Number.isFinite(solUp) ? 1 : 0) +
    (fg !== null ? 1 : 0);

  const measure = useCallback(() => {
    const el = listRef.current;
    if (el === null) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setMore((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el === null || statCount === 0) return;
    measure();
    const onWheel = (event: WheelEvent) => handleRowWheel(el, event);
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", onWheel);
      ro?.disconnect();
    };
  }, [measure, statCount]);

  const stats: StatCardSpec[] = [];

  const coins = formatInt(g?.activeCryptocurrencies);
  if (coins !== null) {
    stats.push({
      id: "coins",
      label: "Coins",
      value: coins,
      href: "/markets",
    });
  }

  const exchanges = formatInt(g?.marketsCount);
  if (exchanges !== null) {
    stats.push({
      id: "exchanges",
      label: "Exchanges",
      value: exchanges,
      href: "/markets",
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
      href: "/markets",
    });
  }

  if (g?.totalVolume24hUsd != null) {
    stats.push({
      id: "vol",
      label: "24h Volume",
      value: formatCompact(g.totalVolume24hUsd),
      href: "/markets",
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
      href: "/markets",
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
      href: "/markets",
    });
  }

  if (stats.length === 0) return null;

  return (
    <section className={styles["bar"]} aria-label="Global market stats">
      <div className={styles["inner"]}>
        <div className={styles["edgeWrap"]}>
          <ul className={styles["list"]} ref={listRef}>
            {stats.map((stat, index) => (
              <Fragment key={stat.id}>
                {index > 0 ? <li className={styles["divItem"]} aria-hidden="true" /> : null}
                <li className={styles["item"]}>
                  <Link href={stat.href} className={styles["link"]} prefetch={false}>
                    {stat.icon}
                    <span className={styles["label"]}>{stat.label}</span>
                    <span className={cx(styles["val"], stat.tone)}>{stat.value}</span>
                    {stat.note}
                  </Link>
                </li>
              </Fragment>
            ))}
          </ul>

          {(["left", "right"] as const).map((side) => (
            <button
              key={side}
              type="button"
              tabIndex={more[side] ? 0 : -1}
              aria-hidden={!more[side] || undefined}
              aria-label={
                side === "left" ? "Scroll market stats left" : "Scroll market stats right"
              }
              className={cx(
                styles["edgeArrow"],
                side === "left" ? styles["edgeLeft"] : styles["edgeRight"],
                more[side] && styles["edgeOn"],
              )}
              onClick={() => stepRowScroll(listRef.current, side === "left" ? -1 : 1)}
            >
              <svg
                className={styles["edgeArrowIcon"]}
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
              </svg>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
