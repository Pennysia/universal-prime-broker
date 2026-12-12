"use client";

import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatRelativeAge, type HeroIntelligenceData, type HeroIntelNews } from "./HeroIntelCards";
import styles from "./MarketNewsPanel.module.css";
import { useStageSwipe } from "./useStageSwipe";

type NewsWithImage = HeroIntelNews & { readonly imageUrl?: string | null };

export interface MarketNewsSlide {
  readonly id: string;
  readonly kicker: string;
  readonly headline: string;
  readonly href: string;
  readonly external: boolean;
  readonly imageUrl: string | null;
}

export const NEWS_PER_PAGE = 3;
const MAX_NEWS_SLIDES = 9;
const FALLBACK_SYMS = ["CBBTC", "SOL", "ETH", "JUP", "RAY", "BONK"] as const;
const CG_IMG = /^https:\/\/(?:assets|coin-images)\.coingecko\.com\//;

/** Builds up to 9 live CoinGecko news items (falling back to top live Solana tokens). */
export function buildNewsSlides(
  tokens: readonly EnrichedToken[],
  intelligence: HeroIntelligenceData | null,
): MarketNewsSlide[] {
  const news = (intelligence?.news ?? [])
    .filter((a): a is NewsWithImage => a.url.startsWith("https://"))
    .slice(0, MAX_NEWS_SLIDES);
  const refMs = intelligence?.observedAt ?? 0;

  if (news.length > 0) {
    return news.map((a) => {
      const age = formatRelativeAge(a.postedAt, refMs);
      const src = a.sourceName ?? "CoinGecko";
      return {
        id: a.url,
        kicker: `${src.toUpperCase()}${age ? ` · ${age.toUpperCase()}` : ""}`,
        headline: a.title,
        href: a.url,
        external: true,
        imageUrl: a.imageUrl && CG_IMG.test(a.imageUrl) ? a.imageUrl : null,
      };
    });
  }

  const picked: EnrichedToken[] = [];
  for (const sym of FALLBACK_SYMS) {
    const hit = tokens.find((t) => t.symbol.toUpperCase() === sym);
    if (hit && !picked.some((p) => p.mint === hit.mint)) picked.push(hit);
  }
  for (const t of tokens) {
    if (picked.length >= 6) break;
    if (t.category !== "stable" && !picked.some((p) => p.mint === t.mint)) picked.push(t);
  }
  return picked.slice(0, 6).map((t) => ({
    id: t.mint,
    kicker: `SOLANA ${t.categoryLabel.toUpperCase()} · LIVE`,
    headline: `${t.name} (${t.symbol}) live routing across competing Solana liquidity sources`,
    href: tokenPath(t.symbol),
    external: false,
    imageUrl: null,
  }));
}

/** Splits news stories into fixed-size carousel pages (default 3 stacked stories per page). */
export function chunkNewsPages<T>(items: readonly T[], size = NEWS_PER_PAGE): (readonly T[])[] {
  const step = Math.max(1, size);
  const pages: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += step) {
    pages.push(items.slice(i, i + step));
  }
  return pages;
}

function CapsuleLink(p: {
  readonly slide: MarketNewsSlide;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return p.slide.external ? (
    <a href={p.slide.href} target="_blank" rel="noopener noreferrer" className={p.className}>
      {p.children}
    </a>
  ) : (
    <Link href={p.slide.href} className={p.className} prefetch={false}>
      {p.children}
    </Link>
  );
}

function CoverBackdrop({ imageUrl }: { readonly imageUrl: string | null }) {
  if (!imageUrl) return null;
  return (
    <>
      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
      <img
        src={imageUrl}
        alt=""
        className={styles["bgImg"]}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      <span className={styles["scrim"]} aria-hidden="true" />
    </>
  );
}

function PeekCard(p: {
  readonly slide: MarketNewsSlide;
  readonly side: "left" | "right";
  readonly onClick: () => void;
}) {
  const isLeft = p.side === "left";
  return (
    <button
      type="button"
      className={cx(
        styles["peekBtn"],
        isLeft ? styles["peekLeft"] : styles["peekRight"],
        p.slide.imageUrl !== null && styles["cardImg"],
      )}
      aria-label={`${isLeft ? "Previous" : "Next"} news: ${p.slide.headline}`}
      onClick={p.onClick}
    >
      <CoverBackdrop imageUrl={p.slide.imageUrl} />
      <span className={styles["peekBody"]}>
        <span className={styles["kicker"]}>{p.slide.kicker}</span>
        <span className={styles["peekHeadline"]}>{p.slide.headline}</span>
      </span>
    </button>
  );
}

export interface MarketNewsPanelProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}

/** Full-width center-focused horizontal peek news carousel with bottom-anchored image scrim. */
export function MarketNewsPanel({ tokens, intelligence = null }: MarketNewsPanelProps) {
  const slides = buildNewsSlides(tokens, intelligence);
  const count = slides.length;
  const [nav, setNav] = useState<{ idx: number; dir: "next" | "prev" | null }>({
    idx: 0,
    dir: null,
  });
  const trackRef = useRef<HTMLDivElement>(null);
  const active = count > 0 ? ((nav.idx % count) + count) % count : 0;

  const step = (delta: number) => {
    if (count <= 1) return;
    setNav((c) => ({
      idx: (c.idx + delta + count) % count,
      dir: delta >= 0 ? "next" : "prev",
    }));
  };
  const goTo = (i: number) => {
    if (count <= 1) return;
    setNav({ idx: ((i % count) + count) % count, dir: i >= active ? "next" : "prev" });
  };

  useStageSwipe(trackRef, step);

  if (count === 0) return null;

  const cur = slides[active];
  if (!cur) return null;
  const prev = count > 1 ? (slides[(active - 1 + count) % count] ?? null) : null;
  const next = count > 1 ? (slides[(active + 1) % count] ?? null) : null;

  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
  };

  const centerCls = cx(
    styles["centerCard"],
    cur.imageUrl !== null && styles["cardImg"],
    nav.dir === "next" && styles["slideInNext"],
    nav.dir === "prev" && styles["slideInPrev"],
  );

  return (
    <section className={styles["section"]} aria-labelledby="market-news-heading">
      <div className={styles["head"]}>
        <h2 id="market-news-heading" className={styles["sectionTitle"]}>
          News.
        </h2>
        <Link href="/news" className={styles["sectionBtn"]} prefetch={false}>
          All news →
        </Link>
      </div>

      <div className={styles["panel"]}>
        <div
          ref={trackRef}
          className={cx(styles["track"], count <= 1 && styles["trackSingle"])}
          role="tabpanel"
          aria-label="Market news"
        >
          {prev ? <PeekCard slide={prev} side="left" onClick={() => step(-1)} /> : null}

          <div className={styles["centerSlot"]}>
            <CapsuleLink key={cur.id} slide={cur} className={centerCls}>
              <CoverBackdrop imageUrl={cur.imageUrl} />
              <span className={styles["capTop"]}>
                <span className={styles["kicker"]}>{cur.kicker}</span>
                <span className={styles["extIcon"]} aria-hidden="true">
                  ↗
                </span>
              </span>
              <span className={styles["headline"]}>{cur.headline}</span>
            </CapsuleLink>
          </div>

          {next ? <PeekCard slide={next} side="right" onClick={() => step(1)} /> : null}
        </div>

        <div className={styles["navFoot"]}>
          <button
            type="button"
            className={styles["navBtn"]}
            onClick={() => step(-1)}
            aria-label="Previous news page"
            disabled={count <= 1}
          >
            <span aria-hidden="true">‹</span>
            <span>Prev</span>
          </button>

          <div
            className={styles["dots"]}
            role="tablist"
            aria-label="News pages"
            onKeyDown={onTabsKey}
          >
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`Show news page ${i + 1}`}
                className={styles["dotBtn"]}
                onClick={() => goTo(i)}
              >
                <span className={cx(styles["dotPill"], i === active && styles["dotActive"])} />
              </button>
            ))}
          </div>

          <button
            type="button"
            className={styles["navBtn"]}
            onClick={() => step(1)}
            aria-label="Next news page"
            disabled={count <= 1}
          >
            <span>Next</span>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    </section>
  );
}
