"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { type EnrichedToken, formatCompact, formatPct, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./FeaturedTokenCard.module.css";

const PREFERRED_SYMBOLS = ["SOL", "JUP", "RAY"] as const;
const HERO_DOT_GRID = { cols: 84, rows: 26, scale: 0.75 } as const;

/** Picks top 3 non-stable tokens by 24h volume, falling back to SOL, JUP, RAY. */
export function selectFeaturedTokens(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const nonStables = tokens.filter((t) => t.category !== "stable");
  const withVolume = nonStables.filter((t) => t.volume24hUsd !== null && t.volume24hUsd > 0);
  if (withVolume.length >= 3) {
    return [...withVolume]
      .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
      .slice(0, 3);
  }
  const preferred: EnrichedToken[] = [];
  for (const sym of PREFERRED_SYMBOLS) {
    const match = nonStables.find((t) => t.symbol.toUpperCase() === sym);
    if (match) preferred.push(match);
  }
  for (const token of nonStables) {
    if (preferred.length >= 3) break;
    if (!preferred.some((p) => p.mint === token.mint)) preferred.push(token);
  }
  return preferred.slice(0, 3);
}

export interface FeaturedTokenCardProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Featured spotlight card with interactive token tabs, live 7d SVG chart, stats, and Trade CTA. */
export function FeaturedTokenCard({ tokens }: FeaturedTokenCardProps) {
  const featured = selectFeaturedTokens(tokens);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const activeIndex = selectedIndex % Math.max(1, featured.length);
  const current = featured[activeIndex];

  if (!current) {
    return (
      <section className={styles["card"]} aria-label="Featured token">
        <p className={styles["emptyNote"]}>Market data is loading. Refresh in a moment.</p>
      </section>
    );
  }

  const chart = current.sparkline7d;
  const hasChart = chart !== null && chart.length > 1;
  const hi = hasChart ? Math.max(...chart) : null;
  const lo = hasChart ? Math.min(...chart) : null;

  const stats: readonly { label: string; value: string; icon: ReactNode }[] = [
    {
      label: "Volume 24h",
      value: formatCompact(current.volume24hUsd),
      icon: (
        <path d="M12.5 2.5c.6 3.2 3.2 5.3 4.7 7.4 1.2 1.7 1.9 3.5 1.9 5.3a7 7 0 0 1-14 0c0-2.5 1.1-4.5 2.6-6 .1 1.8.8 3 2 3.6-.4-3.7.8-7.2 2.8-10.3z" />
      ),
    },
    {
      label: "Market cap",
      value: formatCompact(current.marketCapUsd),
      icon: <path d="M4 19h16M7 15v-4M12 15V7M17 15v-6" />,
    },
    {
      label: "24h high",
      value: formatUsd(current.high24hUsd),
      icon: <path d="M4 17l5-5 4 4 7-7M14 9h6v6" />,
    },
    {
      label: "24h low",
      value: formatUsd(current.low24hUsd),
      icon: <path d="M4 7l5 5 4-4 7 7M14 15h6V9" />,
    },
  ];

  return (
    <section className={styles["card"]} aria-label="Featured token">
      <div className={styles["head"]}>
        <Link href={tokenPath(current.symbol)} className={styles["titleLink"]} prefetch={false}>
          <TokenLogo url={current.logoUrl} mint={current.mint} symbol={current.symbol} size={44} />
          <span className={styles["identity"]}>
            <span className={styles["badges"]}>
              <span className={styles["rankTag"]}>#{activeIndex + 1} Featured</span>
              <span className={styles["verifiedLabel"]}>
                {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                <img
                  className={styles["verifiedIcon"]}
                  src="/brand/verified-badge.png"
                  width={15}
                  height={15}
                  alt=""
                />
                Verified
              </span>
            </span>
            <h2 className={styles["name"]}>
              {current.name} <span className={styles["sym"]}>{current.symbol}</span>
            </h2>
          </span>
        </Link>

        <div className={styles["quote"]}>
          <data className={styles["price"]} value={current.priceUsd ?? undefined}>
            {formatUsd(current.priceUsd)}
          </data>
          <span className={styles["changes"]}>
            <ChangeBadge value={current.change24hPct} variant="pill" period="24h" />
            {current.change7dPct !== null ? (
              <span
                className={cx(
                  styles["change7d"],
                  current.change7dPct >= 0 ? styles["up"] : styles["down"],
                )}
              >
                {formatPct(current.change7dPct)} <span className={styles["mutedPeriod"]}>7d</span>
              </span>
            ) : null}
          </span>
        </div>
      </div>

      {hasChart && hi !== null && lo !== null ? (
        <figure className={styles["chartWrap"]}>
          <DotSpark
            key={current.mint}
            values={chart}
            change={current.change7dPct ?? current.change24hPct}
            size="hero"
            grid={HERO_DOT_GRID}
            className={styles["chart"] ?? ""}
            label={`7-day price chart for ${current.name}: high ${formatUsd(hi)}, low ${formatUsd(lo)}`}
          />
          <figcaption className={styles["chartAxis"]}>
            <span>7 days ago</span>
            <span>
              High {formatUsd(hi)} · Low {formatUsd(lo)}
            </span>
            <span>Now</span>
          </figcaption>
        </figure>
      ) : (
        <div className={styles["chartEmpty"]}>No price history yet.</div>
      )}

      <ul className={styles["stats"]}>
        {stats.map((stat) => (
          <li key={stat.label} className={styles["stat"]}>
            <svg
              className={styles["statIcon"]}
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {stat.icon}
            </svg>
            <span className={styles["statLabel"]}>{stat.label}</span>
            <span className={styles["statValue"]}>{stat.value}</span>
          </li>
        ))}
      </ul>

      <div className={styles["foot"]}>
        <fieldset className={styles["switcher"]} aria-label="Featured tokens">
          {featured.map((token, idx) => (
            <button
              key={token.mint}
              type="button"
              aria-pressed={idx === activeIndex}
              className={cx(styles["pill"], idx === activeIndex && styles["pillActive"])}
              onClick={() => setSelectedIndex(idx)}
            >
              {token.symbol}
            </button>
          ))}
        </fieldset>
        <Link href={tokenPath(current.symbol)} className={styles["primaryBtn"]} prefetch={false}>
          Trade {current.symbol} →
        </Link>
      </div>
    </section>
  );
}
