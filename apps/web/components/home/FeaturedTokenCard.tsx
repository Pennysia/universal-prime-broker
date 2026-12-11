"use client";

import Link from "next/link";
import { useState } from "react";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import styles from "./HeroCards.module.css";

const PREFERRED_SYMBOLS = ["SOL", "JUP", "RAY"] as const;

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

/** Featured spotlight card with top-3 switcher pills, live price, 7d DotSpark, and Trade CTA. */
export function FeaturedTokenCard({ tokens }: FeaturedTokenCardProps) {
  const featured = selectFeaturedTokens(tokens);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const current = featured[selectedIndex % Math.max(1, featured.length)];

  if (!current) {
    return (
      <div className={styles["card"]}>
        <p className={styles["emptyNote"]}>No featured tokens available yet.</p>
      </div>
    );
  }

  return (
    <div className={styles["card"]}>
      <div className={styles["head"]}>
        <fieldset className={styles["switcher"]} aria-label="Featured tokens">
          {featured.map((token, idx) => (
            <button
              key={token.mint}
              type="button"
              aria-pressed={idx === selectedIndex}
              className={cx(styles["pill"], idx === selectedIndex && styles["pillActive"])}
              onClick={() => setSelectedIndex(idx)}
            >
              {token.symbol}
            </button>
          ))}
        </fieldset>
        <span className={styles["tag"]}>7d trend</span>
      </div>

      <div className={styles["tokenHead"]}>
        <div className={styles["tokenIdentity"]}>
          <TokenLogo url={current.logoUrl} mint={current.mint} symbol={current.symbol} size={40} />
          <div>
            <div className={styles["tokenNameRow"]}>
              <span className={styles["tokenName"]}>{current.name}</span>
              {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
              <img
                className={styles["verified"]}
                src="/brand/verified-badge.png"
                width={15}
                height={15}
                alt="Verified"
              />
            </div>
            <span className={styles["tokenSym"]}>{current.symbol}</span>
          </div>
        </div>

        <div className={styles["tokenQuote"]}>
          <data className={styles["tokenPrice"]} value={current.priceUsd ?? undefined}>
            {formatUsd(current.priceUsd)}
          </data>
          <ChangeBadge value={current.change24hPct} variant="pill" period="24h" />
        </div>
      </div>

      <figure className={styles["sparkWrap"]}>
        <DotSpark
          values={current.sparkline7d}
          change={current.change7dPct ?? current.change24hPct}
          size="hero"
          label={`7-day price trend for ${current.name}`}
        />
      </figure>

      <div className={styles["foot"]}>
        <p className={styles["footNote"]}>
          24h vol {formatCompact(current.volume24hUsd)} · Mkt cap{" "}
          {formatCompact(current.marketCapUsd)}
        </p>
        <Link href={tokenPath(current.symbol)} className={styles["primaryBtn"]} prefetch={false}>
          Trade {current.symbol} →
        </Link>
      </div>
    </div>
  );
}
