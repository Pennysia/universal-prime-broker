"use client";

import type { MetaView } from "@upb/core/contract/meta";
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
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
import { HeroHealthCard } from "./HeroHealthCard";
import {
  formatRelativeAge,
  type HeroIntelligenceData,
  MarketNewsCard,
  TrendingPoolsCard,
} from "./HeroIntelCards";
import { HeroPromoShell, resolveHeroPromos } from "./HeroPromoShell";
import { HeroSideRail, LiquidityPerpsSlide } from "./HeroSideRail";
import styles from "./HeroSpotlight.module.css";
import { HeroSpotlightChart } from "./HeroSpotlightChart";
import { resolveSwipeDelta, SWIPE_MIN_PX, useStageSwipe } from "./useStageSwipe";

export { resolveSwipeDelta, SWIPE_MIN_PX };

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
  readonly belowHealth?: ReactNode;
}

function MarketPulseSlide({
  tokens,
  pulse,
  intelligence,
}: Pick<HeroSpotlightProps, "tokens" | "pulse" | "intelligence">) {
  const g = intelligence?.global ?? null;
  const solUp = intelligence?.solSentiment?.upPct ?? null;
  const solDom = g?.solDominancePct ?? null;
  const refMs = intelligence?.observedAt ?? 0;
  const news = (intelligence?.news ?? []).filter((a) => a.url.startsWith("https://")).slice(0, 2);
  const s = styles;
  const sentTone = solUp !== null && solUp >= 50 ? s["sentimentUp"] : s["sentimentDown"];
  const rows: readonly (readonly [string, ReactNode])[] = [
    [
      "Global crypto cap",
      <>
        {formatCompact(g?.totalMarketCapUsd ?? null)}
        {g?.marketCapChange24hPct != null ? (
          <ChangeBadge value={g.marketCapChange24hPct} variant="arrow" />
        ) : null}
      </>,
    ],
    ["24h spot volume", formatCompact(pulse.totalVolume24h)],
    ["SOL dominance", solDom !== null ? `${solDom.toFixed(1)}%` : "—"],
    [
      "Solana breadth",
      <>
        <span className={s["up"]}>{pulse.upCount} up</span>
        <span className={s["sepDot"]} aria-hidden="true">
          ·
        </span>
        <span className={s["down"]}>{pulse.downCount} down</span>
      </>,
    ],
  ];

  return (
    <>
      <div className={s["stageHead"]}>
        <div className={s["stageTitleGroup"]}>
          <span className={s["emblem"]} aria-hidden="true">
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
          <div className={s["stageTitleWrap"]}>
            <h2 className={s["stageTitle"]}>Market pulse</h2>
            {solUp !== null ? (
              <span className={cx(s["sentimentTag"], sentTone)}>
                SOL {Math.round(solUp)}% bullish
              </span>
            ) : null}
          </div>
        </div>
        <Link
          href="/markets"
          className={s["iconLink"]}
          aria-label="Open Markets hub"
          title="Open Markets hub"
          prefetch={false}
        >
          <span aria-hidden="true">↗</span>
        </Link>
      </div>

      <div className={s["pulseBody"]}>
        <div className={s["pulseLeft"]}>
          <ul className={s["metricRows"]} aria-label="Live market summary">
            {rows.map(([label, value]) => (
              <li key={label} className={s["metricRow"]}>
                <span className={s["metricLabel"]}>{label}</span>
                <span className={s["metricValue"]}>{value}</span>
              </li>
            ))}
          </ul>
          <ul className={s["newsPreview"]} aria-label="Top market headlines">
            {news.length > 0 ? (
              news.map((a) => (
                <li key={a.url}>
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={s["newsPreviewLink"]}
                  >
                    <span className={s["newsPreviewMeta"]}>
                      {a.sourceName ?? "CoinGecko"}
                      {a.postedAt !== null ? ` · ${formatRelativeAge(a.postedAt, refMs)}` : ""}
                    </span>
                    <span className={s["newsPreviewHeadline"]}>{a.title}</span>
                  </a>
                </li>
              ))
            ) : (
              <li>
                <Link href="/markets#news" className={s["newsPreviewLink"]} prefetch={false}>
                  <span className={s["newsPreviewMeta"]}>CoinGecko News</span>
                  <span className={s["newsPreviewHeadline"]}>
                    Live market headlines, macro trends, and Solana ecosystem flows →
                  </span>
                </Link>
              </li>
            )}
          </ul>
        </div>
        <div className={s["pulseRight"]}>
          <HeroSpotlightChart tokens={tokens} />
        </div>
      </div>

      <div className={s["stageFoot"]}>
        <span>
          {formatCompact(pulse.totalVolume24h)} Vol · {tokens.length} tokens ·{" "}
          {PROVIDER_PROFILES.length} sources
        </span>
        <span className={s["stageFootRight"]}>7D · CoinGecko</span>
      </div>
    </>
  );
}

/** Calm institutional 2-column Hero Spotlight with 6 swipeable slides and 340px side rail. */
export function HeroSpotlight(p: HeroSpotlightProps) {
  const n = HERO_SLIDE_LABELS.length;
  const [nav, setNav] = useState<{ idx: number; dir: "next" | "prev" | null }>({
    idx: (((p.initialSlide ?? 0) % n) + n) % n,
    dir: null,
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const { idx: active, dir } = nav;
  const prev = (active - 1 + n) % n;
  const next = (active + 1) % n;
  const prevLabel = HERO_SLIDE_LABELS[prev] ?? "Previous";
  const nextLabel = HERO_SLIDE_LABELS[next] ?? "Next";
  const goTo = (i: number, d: "next" | "prev") => setNav({ idx: ((i % n) + n) % n, dir: d });

  useStageSwipe(stageRef, (d) =>
    setNav((c) => ({ idx: (c.idx + d + n) % n, dir: d > 0 ? "next" : "prev" })),
  );

  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") goTo(prev, "prev");
    else if (e.key === "ArrowRight") goTo(next, "next");
  };

  const promos = resolveHeroPromos(p.tokens, p.pulse, p.intelligence);
  const slides: readonly ReactNode[] = [
    <MarketPulseSlide key="0" tokens={p.tokens} pulse={p.pulse} intelligence={p.intelligence} />,
    <FeaturedTokenCard key="1" tokens={p.tokens} />,
    <BiggestMovesCard key="2" movers={p.movers} intelligence={p.intelligence} />,
    <TrendingPoolsCard key="3" intelligence={p.intelligence} />,
    <MarketNewsCard key="4" intelligence={p.intelligence} />,
    <LiquidityPerpsSlide key="5" providers={p.meta?.providers ?? null} />,
  ];
  const s = styles;
  const bodyCls = cx(
    s["slideBody"],
    dir === "next" && s["slideInNext"],
    dir === "prev" && s["slideInPrev"],
  );
  const promoAt = (i: number) => promos[i] ?? promos[0];
  const renderPeek = (side: "left" | "right", i: number, label: string) => (
    <div className={cx(s["peekSlot"], side === "left" ? s["peekLeft"] : s["peekRight"])}>
      <div className={s["peekCard"]} aria-hidden="true" inert>
        <HeroPromoShell promo={promoAt(i)} peek>
          <div className={s["slideBody"]}>{slides[i]}</div>
        </HeroPromoShell>
      </div>
      <button
        type="button"
        className={s["peekHit"]}
        onClick={() => goTo(i, side === "left" ? "prev" : "next")}
        aria-label={`Show ${side === "left" ? "previous" : "next"} slide: ${label}`}
      />
    </div>
  );

  return (
    <section className={s["hero"]} aria-label="Market spotlight">
      <div className={s["stageWrap"]}>
        <div ref={stageRef} className={s["carousel"]}>
          {renderPeek("left", prev, prevLabel)}
          <div
            className={s["stage"]}
            role="tabpanel"
            aria-label={HERO_SLIDE_LABELS[active] ?? "Market pulse"}
          >
            <HeroPromoShell promo={promoAt(active)}>
              <div key={active} className={bodyCls}>
                {slides[active]}
              </div>
            </HeroPromoShell>
          </div>
          {renderPeek("right", next, nextLabel)}
        </div>
        <div className={s["navBar"]}>
          <button
            type="button"
            className={s["navBtn"]}
            onClick={() => goTo(prev, "prev")}
            aria-label={`Previous: ${prevLabel}`}
          >
            <span aria-hidden="true">‹</span>
            <span>{prevLabel}</span>
          </button>
          <div className={s["dots"]} role="tablist" aria-label="Hero slides" onKeyDown={onTabsKey}>
            {HERO_SLIDE_LABELS.map((label, i) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`Show ${label}`}
                className={s["dotBtn"]}
                onClick={() => goTo(i, i >= active ? "next" : "prev")}
              >
                <span className={cx(s["dotPill"], i === active && s["dotActive"])} />
              </button>
            ))}
          </div>
          <button
            type="button"
            className={cx(s["navBtn"], s["navBtnNext"])}
            onClick={() => goTo(next, "next")}
            aria-label={`Next: ${nextLabel}`}
          >
            <span>{nextLabel}</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
      <div className={s["grid"]}>
        <div className={s["leftCol"]}>
          <div className={s["healthWrap"]}>
            <HeroHealthCard />
          </div>
          {p.belowHealth}
        </div>
        <HeroSideRail tokens={p.tokens} />
      </div>
    </section>
  );
}
