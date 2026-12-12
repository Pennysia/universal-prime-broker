"use client";

import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { type EnrichedToken, formatPct, formatUsd } from "../../lib/market/catalog";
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
  readonly ctaLabel: string;
  readonly imageUrl: string | null;
  readonly fallbackSym: string;
  readonly fallbackSub: string;
  readonly stats: readonly NewsTokenStat[];
}

const DOT_CLS = [styles["dotS1"], styles["dotS2"]] as const;
const FALLBACK_SYMS = ["CBBTC", "SOL", "ETH", "JUP"] as const;
const CG_IMG = /^https:\/\/(?:assets|coin-images)\.coingecko\.com\//;

function matchTokens(tokens: readonly EnrichedToken[], ids: readonly string[]): EnrichedToken[] {
  const byKey = new Map<string, EnrichedToken>();
  for (const t of tokens) {
    if (t.coingeckoId) byKey.set(t.coingeckoId.toLowerCase(), t);
    byKey.set(t.symbol.toUpperCase(), t);
  }
  const out: EnrichedToken[] = [];
  const add = (t: EnrichedToken | undefined) => {
    if (t && out.length < 2 && !out.some((x) => x.mint === t.mint)) out.push(t);
  };
  for (const id of ids) {
    const k = id.toLowerCase();
    const btc = k === "bitcoin" ? (byKey.get("CBBTC") ?? byKey.get("WBTC")) : undefined;
    add(byKey.get(k) ?? btc ?? byKey.get(id.toUpperCase()));
  }
  for (const sym of FALLBACK_SYMS) add(byKey.get(sym));
  return out;
}

/** Builds up to 6 live CoinGecko news slides (falling back to top live Solana tokens). */
export function buildNewsSlides(
  tokens: readonly EnrichedToken[],
  intelligence: HeroIntelligenceData | null,
): MarketNewsSlide[] {
  const news = (intelligence?.news ?? [])
    .filter((a): a is NewsWithImage => a.url.startsWith("https://"))
    .slice(0, 6);
  const refMs = intelligence?.observedAt ?? 0;

  if (news.length > 0) {
    return news.map((a) => {
      const matched = matchTokens(tokens, a.relatedCoinIds);
      const lead = matched[0];
      const age = formatRelativeAge(a.postedAt, refMs);
      const src = a.sourceName ?? "CoinGecko";
      return {
        id: a.url,
        kicker: `${src.toUpperCase()}${age ? ` · ${age.toUpperCase()}` : ""}`,
        headline: a.title,
        href: a.url,
        external: true,
        ctaLabel: "Read article ↗",
        imageUrl: a.imageUrl && CG_IMG.test(a.imageUrl) ? a.imageUrl : null,
        fallbackSym: lead?.symbol ?? "SOL",
        fallbackSub: lead
          ? `${formatUsd(lead.priceUsd)} · ${formatPct(lead.change24hPct)}`
          : "Live market update",
        stats: matched.map((t) => ({ symbol: t.symbol, change24hPct: t.change24hPct })),
      };
    });
  }

  const featured = matchTokens(tokens, ["solana", "ethereum"]);
  const extra = tokens.filter(
    (t) => t.category !== "stable" && !featured.some((f) => f.mint === t.mint),
  );
  return [...featured, ...extra].slice(0, 4).map((t) => ({
    id: t.mint,
    kicker: `SOLANA ${t.categoryLabel.toUpperCase()} · LIVE`,
    headline: `${t.name} (${t.symbol}) live routing across competing Solana liquidity sources`,
    href: tokenPath(t.symbol),
    external: false,
    ctaLabel: `Trade ${t.symbol} ↗`,
    imageUrl: null,
    fallbackSym: t.symbol,
    fallbackSub: `${formatUsd(t.priceUsd)} · ${formatPct(t.change24hPct)}`,
    stats: [{ symbol: t.symbol, change24hPct: t.change24hPct }],
  }));
}

function StoryLink(p: {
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

/** Equal-height swipeable live News panel paired alongside Market Health. */
export function MarketNewsPanel({ tokens, intelligence = null }: MarketNewsPanelProps) {
  const slides = buildNewsSlides(tokens, intelligence);
  const count = slides.length;
  const [nav, setNav] = useState<{ idx: number; dir: "next" | "prev" | null }>({
    idx: 0,
    dir: null,
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const active = count > 0 ? ((nav.idx % count) + count) % count : 0;
  const slide = slides[active];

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

  const bodyCls = cx(
    styles["slideBody"],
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
          {slide ? (
            <div key={slide.id} className={bodyCls}>
              <StoryLink slide={slide} className={styles["coverLink"]}>
                {slide.imageUrl ? (
                  // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                  <img
                    src={slide.imageUrl}
                    alt=""
                    className={styles["coverImg"]}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className={styles["coverFallback"]}>
                    <span className={styles["fallbackSym"]}>{slide.fallbackSym}</span>
                    <span className={styles["fallbackSub"]}>{slide.fallbackSub}</span>
                  </div>
                )}
              </StoryLink>

              <div className={styles["copy"]}>
                <span className={styles["kicker"]}>{slide.kicker}</span>
                <StoryLink slide={slide} className={styles["headline"]}>
                  {slide.headline}
                </StoryLink>
              </div>

              <div className={styles["storyFoot"]}>
                <div className={styles["statRow"]}>
                  {slide.stats.map((st, idx) => (
                    <span key={st.symbol} className={styles["statPill"]}>
                      <span className={cx(styles["statDot"], DOT_CLS[idx])} aria-hidden="true" />
                      <span className={styles["statSym"]}>{st.symbol}</span>
                      <span
                        className={cx(
                          styles["statPct"],
                          st.change24hPct !== null && st.change24hPct >= 0
                            ? styles["toneUp"]
                            : styles["toneDown"],
                        )}
                      >
                        {formatPct(st.change24hPct)}
                      </span>
                    </span>
                  ))}
                </div>
                <StoryLink slide={slide} className={styles["ctaLink"]}>
                  {slide.ctaLabel}
                </StoryLink>
              </div>
            </div>
          ) : null}
        </div>

        <div className={styles["navFoot"]}>
          <button
            type="button"
            className={styles["navBtn"]}
            onClick={() => step(-1)}
            aria-label="Previous news story"
            disabled={count <= 1}
          >
            <span aria-hidden="true">‹</span>
            <span>Prev</span>
          </button>

          <div
            className={styles["dots"]}
            role="tablist"
            aria-label="News stories"
            onKeyDown={onTabsKey}
          >
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`Show news story ${i + 1}`}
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
            aria-label="Next news story"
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
