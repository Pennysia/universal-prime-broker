"use client";

import type { MetaView } from "@upb/core/contract/meta";
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import {
  type BiggestMovers,
  type EnrichedToken,
  formatCompact,
  type MarketPulse,
} from "../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ChangeBadge } from "../visuals/Change";
import { FeaturedTokenCard } from "./FeaturedTokenCard";
import { BiggestMovesCard } from "./HeroCards";
import {
  formatRelativeAge,
  type HeroIntelligenceData,
  MarketNewsCard,
  TrendingPoolsCard,
} from "./HeroIntelCards";
import { HeroSideRail, LiquidityPerpsSlide } from "./HeroSideRail";
import styles from "./HeroSpotlight.module.css";
import { HeroSpotlightChart } from "./HeroSpotlightChart";

export const HERO_SLIDE_LABELS = [
  "Market pulse",
  "Featured token",
  "Top movers",
  "Trending & pools",
  "Market news",
  "Liquidity & Perps",
] as const;

export interface HeroSpotlightProps {
  readonly tokens: readonly EnrichedToken[];
  readonly pulse: MarketPulse;
  readonly movers: BiggestMovers;
  readonly meta: MetaView | null;
  readonly intelligence: HeroIntelligenceData | null;
  readonly initialSlide?: number;
}

function MarketPulseSlide({
  tokens,
  pulse,
  intelligence,
}: {
  readonly tokens: readonly EnrichedToken[];
  readonly pulse: MarketPulse;
  readonly intelligence: HeroIntelligenceData | null;
}) {
  const g = intelligence?.global ?? null;
  const solUp = intelligence?.solSentiment?.upPct ?? null;
  const solDom = g?.solDominancePct ?? null;
  const refMs = intelligence?.observedAt ?? 0;
  const headlines = (intelligence?.news ?? [])
    .filter((a) => a.url.startsWith("https://"))
    .slice(0, 2);
  const capVal = (
    <>
      {formatCompact(g?.totalMarketCapUsd ?? null)}
      {g?.marketCapChange24hPct != null ? (
        <ChangeBadge value={g.marketCapChange24hPct} variant="arrow" />
      ) : null}
    </>
  );
  const breadthVal = (
    <>
      <span className={styles["up"]}>{pulse.upCount} up</span>
      <span className={styles["sepDot"]} aria-hidden="true">
        ·
      </span>
      <span className={styles["down"]}>{pulse.downCount} down</span>
    </>
  );
  const metrics: readonly (readonly [string, ReactNode])[] = [
    ["Global crypto cap", capVal],
    ["24h spot volume", formatCompact(pulse.totalVolume24h)],
    ["SOL dominance", solDom !== null ? `${solDom.toFixed(1)}%` : "—"],
    ["Solana breadth", breadthVal],
  ];

  return (
    <>
      <div className={styles["stageHead"]}>
        <div className={styles["stageTitleGroup"]}>
          <span className={styles["emblem"]} aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M5 17L10 12L13.5 15.5L19 7"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="19" cy="7" r="2.2" fill="currentColor" />
            </svg>
          </span>
          <div className={styles["stageTitleWrap"]}>
            <h2 className={styles["stageTitle"]}>Market pulse</h2>
            {solUp !== null ? (
              <span
                className={cx(
                  styles["sentimentTag"],
                  solUp >= 50 ? styles["sentimentUp"] : styles["sentimentDown"],
                )}
              >
                SOL {Math.round(solUp)}% bullish
              </span>
            ) : null}
          </div>
        </div>
        <Link
          href="/markets"
          className={styles["iconLink"]}
          aria-label="Open Markets hub"
          title="Open Markets hub"
          prefetch={false}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M7 17L17 7M9 7h8v8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
      </div>

      <div className={styles["pulseBody"]}>
        <div className={styles["pulseLeft"]}>
          <ul className={styles["metricRows"]} aria-label="Live market summary">
            {metrics.map(([label, value]) => (
              <li key={label} className={styles["metricRow"]}>
                <span className={styles["metricLabel"]}>{label}</span>
                <span className={styles["metricValue"]}>{value}</span>
              </li>
            ))}
          </ul>

          <ul className={styles["newsPreview"]} aria-label="Top market headlines">
            {headlines.length > 0 ? (
              headlines.map((a) => {
                const age = formatRelativeAge(a.postedAt, refMs);
                return (
                  <li key={a.url}>
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles["newsPreviewLink"]}
                    >
                      <span className={styles["newsPreviewMeta"]}>
                        {a.sourceName ?? "CoinGecko"}
                        {age ? ` · ${age}` : ""}
                      </span>
                      <span className={styles["newsPreviewHeadline"]}>{a.title}</span>
                    </a>
                  </li>
                );
              })
            ) : (
              <li>
                <Link href="/markets#news" className={styles["newsPreviewLink"]} prefetch={false}>
                  <span className={styles["newsPreviewMeta"]}>CoinGecko News</span>
                  <span className={styles["newsPreviewHeadline"]}>
                    Live market headlines, macro trends, and Solana ecosystem flows →
                  </span>
                </Link>
              </li>
            )}
          </ul>
        </div>

        <div className={styles["pulseRight"]}>
          <HeroSpotlightChart tokens={tokens} />
        </div>
      </div>

      <div className={styles["stageFoot"]}>
        <span>
          {formatCompact(pulse.totalVolume24h)} Vol · {tokens.length} tokens ·{" "}
          {PROVIDER_PROFILES.length} sources
        </span>
        <span className={styles["stageFootRight"]}>7D · CoinGecko</span>
      </div>
    </>
  );
}

/** Calm institutional 2-column Hero Spotlight with 6 switchable slides and 340px side rail. */
export function HeroSpotlight({
  tokens,
  pulse,
  movers,
  meta,
  intelligence,
  initialSlide = 0,
}: HeroSpotlightProps) {
  const n = HERO_SLIDE_LABELS.length;
  const [active, setActive] = useState(((initialSlide % n) + n) % n);
  const prevIdx = (active - 1 + n) % n;
  const nextIdx = (active + 1) % n;
  const prevLabel = HERO_SLIDE_LABELS[prevIdx] ?? "Previous";
  const nextLabel = HERO_SLIDE_LABELS[nextIdx] ?? "Next";
  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") setActive(prevIdx);
    else if (e.key === "ArrowRight") setActive(nextIdx);
  };

  return (
    <section className={styles["grid"]} aria-label="Market spotlight">
      <div className={styles["leftCol"]}>
        <div
          className={styles["stage"]}
          role="tabpanel"
          aria-label={HERO_SLIDE_LABELS[active] ?? "Market pulse"}
        >
          {active === 0 ? (
            <MarketPulseSlide tokens={tokens} pulse={pulse} intelligence={intelligence} />
          ) : active === 1 ? (
            <FeaturedTokenCard tokens={tokens} />
          ) : active === 2 ? (
            <BiggestMovesCard movers={movers} intelligence={intelligence} />
          ) : active === 3 ? (
            <TrendingPoolsCard intelligence={intelligence} />
          ) : active === 4 ? (
            <MarketNewsCard intelligence={intelligence} />
          ) : (
            <LiquidityPerpsSlide providers={meta?.providers ?? null} />
          )}
        </div>

        <div className={styles["navBar"]}>
          <button
            type="button"
            className={styles["navBtn"]}
            onClick={() => setActive(prevIdx)}
            aria-label={`Previous: ${prevLabel}`}
          >
            <span aria-hidden="true">‹</span>
            <span>{prevLabel}</span>
          </button>

          <div
            className={styles["dots"]}
            role="tablist"
            aria-label="Hero slides"
            onKeyDown={onTabsKey}
          >
            {HERO_SLIDE_LABELS.map((label, idx) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={idx === active}
                aria-label={`Show ${label}`}
                className={styles["dotBtn"]}
                onClick={() => setActive(idx)}
              >
                <span className={cx(styles["dotPill"], idx === active && styles["dotActive"])} />
              </button>
            ))}
          </div>

          <button
            type="button"
            className={cx(styles["navBtn"], styles["navBtnNext"])}
            onClick={() => setActive(nextIdx)}
            aria-label={`Next: ${nextLabel}`}
          >
            <span>{nextLabel}</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>

      <HeroSideRail tokens={tokens} />
    </section>
  );
}
