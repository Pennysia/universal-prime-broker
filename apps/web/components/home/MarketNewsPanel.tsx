"use client";

import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { type EnrichedToken, formatPct } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatRelativeAge, type HeroIntelligenceData, type HeroIntelNews } from "./HeroIntelCards";
import styles from "./MarketNewsPanel.module.css";
import { useStageSwipe } from "./useStageSwipe";

type NewsWithImage = HeroIntelNews & { readonly imageUrl?: string | null };

export interface NewsTokenStat {
  readonly symbol: string;
  readonly change24hPct: number | null;
}

export interface MarketNewsSlide {
  readonly id: string;
  readonly kicker: string;
  readonly headline: string;
  readonly href: string;
  readonly external: boolean;
  readonly imageUrl: string | null;
  readonly stat: NewsTokenStat | null;
}

export const NEWS_PER_PAGE = 3;
const MAX_NEWS_SLIDES = 9;
const FALLBACK_SYMS = ["CBBTC", "SOL", "ETH", "JUP", "RAY", "BONK"] as const;
const CG_IMG = /^https:\/\/(?:assets|coin-images)\.coingecko\.com\//;

function matchLeadToken(
  tokens: readonly EnrichedToken[],
  ids: readonly string[],
): EnrichedToken | null {
  const byKey = new Map<string, EnrichedToken>();
  for (const t of tokens) {
    if (t.coingeckoId) byKey.set(t.coingeckoId.toLowerCase(), t);
    byKey.set(t.symbol.toUpperCase(), t);
  }
  for (const id of ids) {
    const k = id.toLowerCase();
    const btc = k === "bitcoin" ? (byKey.get("CBBTC") ?? byKey.get("WBTC")) : undefined;
    const hit = byKey.get(k) ?? btc ?? byKey.get(id.toUpperCase());
    if (hit) return hit;
  }
  for (const sym of FALLBACK_SYMS) {
    const hit = byKey.get(sym);
    if (hit) return hit;
  }
  return tokens[0] ?? null;
}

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
      const lead = matchLeadToken(tokens, a.relatedCoinIds);
      const age = formatRelativeAge(a.postedAt, refMs);
      const src = a.sourceName ?? "CoinGecko";
      return {
        id: a.url,
        kicker: `${src.toUpperCase()}${age ? ` · ${age.toUpperCase()}` : ""}`,
        headline: a.title,
        href: a.url,
        external: true,
        imageUrl: a.imageUrl && CG_IMG.test(a.imageUrl) ? a.imageUrl : null,
        stat: lead ? { symbol: lead.symbol, change24hPct: lead.change24hPct } : null,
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
    stat: { symbol: t.symbol, change24hPct: t.change24hPct },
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

export interface MarketNewsPanelProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}

/** Transparent-frame 3-stacked image-overlay news carousel paired beside Categories. */
export function MarketNewsPanel({ tokens, intelligence = null }: MarketNewsPanelProps) {
  const pages = chunkNewsPages(buildNewsSlides(tokens, intelligence), NEWS_PER_PAGE);
  const count = pages.length;
  const [nav, setNav] = useState<{ idx: number; dir: "next" | "prev" | null }>({
    idx: 0,
    dir: null,
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const active = count > 0 ? ((nav.idx % count) + count) % count : 0;
  const currentStories = pages[active] ?? [];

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

  useStageSwipe(stageRef, step);

  const onTabsKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
  };

  const stackCls = cx(
    styles["capsuleStack"],
    nav.dir === "next" && styles["slideInNext"],
    nav.dir === "prev" && styles["slideInPrev"],
  );

  return (
    <div className={styles["col"]}>
      <div className={styles["colHead"]}>
        <h2 id="market-news-heading" className={styles["sectionTitle"]}>
          News.
        </h2>
        <Link href="/news" className={styles["sectionBtn"]} prefetch={false}>
          All news →
        </Link>
      </div>

      <div className={styles["panel"]}>
        <div ref={stageRef} className={styles["stage"]} role="tabpanel" aria-label="Market news">
          <div key={active} className={stackCls}>
            {currentStories.map((slide) => {
              const hasImg = slide.imageUrl !== null;
              const isUp = slide.stat !== null && (slide.stat.change24hPct ?? 0) >= 0;
              return (
                <CapsuleLink
                  key={slide.id}
                  slide={slide}
                  className={cx(styles["capsule"], hasImg && styles["capsuleImg"])}
                >
                  {slide.imageUrl ? (
                    <>
                      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
                      <img
                        src={slide.imageUrl}
                        alt=""
                        className={styles["bgImg"]}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      <span className={styles["scrim"]} aria-hidden="true" />
                    </>
                  ) : null}

                  <span className={styles["capTop"]}>
                    <span className={styles["kicker"]}>{slide.kicker}</span>
                    <span className={styles["capRight"]}>
                      {slide.stat ? (
                        <span className={styles["statPill"]}>
                          <span className={styles["statSym"]}>{slide.stat.symbol}</span>
                          {slide.stat.change24hPct !== null ? (
                            <span
                              className={cx(
                                styles["statPct"],
                                isUp ? styles["toneUp"] : styles["toneDown"],
                              )}
                            >
                              {formatPct(slide.stat.change24hPct)}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                      <span className={styles["extIcon"]} aria-hidden="true">
                        ↗
                      </span>
                    </span>
                  </span>

                  <span className={styles["headline"]}>{slide.headline}</span>
                </CapsuleLink>
              );
            })}
          </div>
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
            {pages.map((page, i) => (
              <button
                key={page[0]?.id ?? i}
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
    </div>
  );
}
