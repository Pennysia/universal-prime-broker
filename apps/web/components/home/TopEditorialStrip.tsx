"use client";

import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { type EnrichedToken, formatCompact, formatPct, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatRelativeAge, type HeroIntelligenceData, type HeroIntelNews } from "./HeroIntelCards";
import styles from "./TopEditorialStrip.module.css";
import { useStageSwipe } from "./useStageSwipe";

type EditorialNews = HeroIntelNews & { readonly imageUrl?: string | null };
export type EditorialStat = {
  readonly symbol: string;
  readonly change24hPct: number | null;
  readonly spark: readonly number[] | null;
};
export type EditorialSlide = {
  readonly id: string;
  readonly kicker: string;
  readonly headline: string;
  readonly href: string;
  readonly external: boolean;
  readonly ctaLabel: string;
  readonly imageUrl: string | null;
  readonly fallbackSym: string;
  readonly fallbackSub: string;
  readonly footer: string;
  readonly stats: readonly EditorialStat[];
};

const DOT_CLS = [styles["dotS1"], styles["dotS2"], styles["dotS3"]] as const;
const LINE_COLORS = ["var(--chart-s1)", "var(--chart-s2)", "var(--chart-s3)"] as const;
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

/** Builds live editorial slides from CoinGecko news (falling back to top Solana tokens). */
export function buildEditorialSlides(
  tokens: readonly EnrichedToken[],
  intelligence: HeroIntelligenceData | null,
): EditorialSlide[] {
  const news = (intelligence?.news ?? [])
    .filter((a): a is EditorialNews => a.url.startsWith("https://"))
    .slice(0, 5);
  const refMs = intelligence?.observedAt ?? 0;
  const globalVol = intelligence?.global?.totalVolume24hUsd ?? null;

  if (news.length > 0) {
    return news.map((a) => {
      const matched = matchTokens(tokens, a.relatedCoinIds);
      const lead = matched[0];
      const age = formatRelativeAge(a.postedAt, refMs);
      const src = a.sourceName ?? "CoinGecko";
      const vol = lead?.volume24hUsd ?? globalVol;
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
          : "Live",
        footer: `${vol !== null ? `${formatCompact(vol)} 24h vol · ` : ""}${src}`,
        stats: matched.map((t) => ({
          symbol: t.symbol,
          change24hPct: t.change24hPct,
          spark: t.sparkline7d,
        })),
      };
    });
  }

  const featured = matchTokens(tokens, ["solana", "ethereum"]);
  const extra = tokens.filter(
    (t) => t.category !== "stable" && !featured.some((f) => f.mint === t.mint),
  );
  return [...featured, ...extra].slice(0, 3).map((t) => ({
    id: t.mint,
    kicker: `SOLANA ${t.categoryLabel.toUpperCase()} · LIVE`,
    headline: `${t.name} (${t.symbol}) live across 15 competing liquidity sources`,
    href: tokenPath(t.symbol),
    external: false,
    ctaLabel: `Trade ${t.symbol} ↗`,
    imageUrl: null,
    fallbackSym: t.symbol,
    fallbackSub: `${formatUsd(t.priceUsd)} · ${formatPct(t.change24hPct)}`,
    footer: `${formatCompact(t.volume24hUsd)} 24h vol · Pennysia Prime`,
    stats: [{ symbol: t.symbol, change24hPct: t.change24hPct, spark: t.sparkline7d }],
  }));
}

function SlideLink(p: { slide: EditorialSlide; cls: string | undefined; children: ReactNode }) {
  return p.slide.external ? (
    <a href={p.slide.href} target="_blank" rel="noopener noreferrer" className={p.cls}>
      {p.children}
    </a>
  ) : (
    <Link href={p.slide.href} className={p.cls} prefetch={false}>
      {p.children}
    </Link>
  );
}

function CoverImg({ src, cls }: { src: string; cls: string | undefined }) {
  // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
  return <img src={src} alt="" className={cls} loading="lazy" referrerPolicy="no-referrer" />;
}

function EdgeBtn(p: { dir: "prev" | "next"; onClick: () => void }) {
  const isPrev = p.dir === "prev";
  return (
    <button
      type="button"
      className={cx(styles["edgeBtn"], styles[isPrev ? "edgePrev" : "edgeNext"])}
      aria-label={isPrev ? "Previous editorial story" : "Next editorial story"}
      onClick={p.onClick}
    >
      <span aria-hidden="true">{isPrev ? "‹" : "›"}</span>
    </button>
  );
}

function MiniSpark({ stats }: { readonly stats: readonly EditorialStat[] }) {
  const series = stats.flatMap((s, idx) => {
    const base = s.spark?.[0] ?? 0;
    if (!s.spark || s.spark.length < 2 || base <= 0) return [];
    const pts = s.spark.map((v) => ((v - base) / base) * 100);
    return [{ sym: s.symbol, color: LINE_COLORS[idx] ?? "var(--chart-s1)", pts }];
  });
  if (series.length === 0) return null;
  const all = series.flatMap((s) => s.pts);
  const [lo, hi] = [Math.min(0, ...all), Math.max(0, ...all)];
  const pad = Math.max(1.5, (hi - lo) * 0.15);
  const [minV, span] = [lo - pad, hi + pad - (lo - pad) || 1];
  const yOf = (v: number) => Math.round((6 + (1 - (v - minV) / span) * 38) * 10) / 10;

  return (
    <svg className={styles["sparkSvg"]} viewBox="0 0 240 50" aria-hidden="true">
      <line x1="0" y1={yOf(0)} x2="232" y2={yOf(0)} stroke="var(--border)" strokeDasharray="2 4" />
      {series.map((s) => {
        const denom = Math.max(1, s.pts.length - 1);
        const pts = s.pts.map((v, i) => ({ x: Math.round((i / denom) * 2300) / 10, y: yOf(v) }));
        const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
        const end = pts.at(-1) ?? { x: 0, y: 25 };
        return (
          <g key={s.sym}>
            <path d={d} fill="none" stroke={s.color} strokeWidth="1.7" strokeLinecap="round" />
            <circle cx={end.x} cy={end.y} r="4.5" fill={s.color} fillOpacity="0.22" />
            <circle cx={end.x} cy={end.y} r="2.4" fill={s.color} />
          </g>
        );
      })}
    </svg>
  );
}

/** Compact Kalshi-style editorial strip above HeroSpotlight with peeking slides and touch swipe. */
export function TopEditorialStrip(props: {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence: HeroIntelligenceData | null;
  readonly initialSlide?: number;
}) {
  const slides = buildEditorialSlides(props.tokens, props.intelligence);
  const n = slides.length;
  const start = n > 0 ? (((props.initialSlide ?? 0) % n) + n) % n : 0;
  const [nav, setNav] = useState<{ idx: number; dir: "next" | "prev" | null }>({
    idx: start,
    dir: null,
  });
  const trackRef = useRef<HTMLDivElement>(null);
  const step = (d: 1 | -1) =>
    setNav((c) => ({ idx: (c.idx + d + n) % n, dir: d > 0 ? "next" : "prev" }));
  useStageSwipe(trackRef, (d) => n > 1 && step(d));
  if (n === 0) return null;

  const active = nav.idx % n;
  const [prev, cur, next] = [
    slides[(active - 1 + n) % n],
    slides[active],
    slides[(active + 1) % n],
  ];
  if (!cur) return null;

  const s = styles;
  const animCls = cx(
    s["slide"],
    nav.dir === "next" && s["slideInNext"],
    nav.dir === "prev" && s["slideInPrev"],
  );
  const pctCls = (v: number | null) =>
    v === null ? s["statFlat"] : v >= 0 ? s["statUp"] : s["statDown"];

  return (
    <section className={s["strip"]} aria-label="Editorial market spotlight">
      {n > 1 ? <EdgeBtn dir="prev" onClick={() => step(-1)} /> : null}
      <div ref={trackRef} className={s["track"]}>
        <button
          type="button"
          className={cx(s["peekBtn"], s["peekLeft"])}
          aria-label={prev ? `Previous: ${prev.headline}` : "Previous story"}
          onClick={() => step(-1)}
        >
          {prev ? (
            <span className={s["peekInner"]}>
              {prev.imageUrl ? (
                <CoverImg src={prev.imageUrl} cls={s["peekCover"]} />
              ) : (
                <span className={s["peekCoverFallback"]} aria-hidden="true" />
              )}
              <span className={s["kicker"]}>{prev.kicker}</span>
            </span>
          ) : null}
        </button>

        <div className={s["centerSlot"]}>
          <article key={cur.id} className={animCls}>
            <div className={s["left"]}>
              <span className={s["kicker"]}>{cur.kicker}</span>
              <h2 className={s["headline"]}>
                <SlideLink slide={cur} cls={s["headlineLink"]}>
                  {cur.headline}
                </SlideLink>
              </h2>
              <ul className={s["statPills"]} aria-label="Related market moves">
                {cur.stats.map((st, idx) => (
                  <li key={st.symbol} className={s["statPill"]}>
                    <span className={cx(s["dot"], DOT_CLS[idx])} aria-hidden="true" />
                    <span className={s["statSym"]}>{st.symbol}</span>
                    <span className={pctCls(st.change24hPct)}>{formatPct(st.change24hPct)}</span>
                  </li>
                ))}
              </ul>
              <MiniSpark stats={cur.stats} />
              <span className={s["foot"]}>{cur.footer}</span>
            </div>

            <div className={s["right"]}>
              <div className={s["coverWrap"]}>
                {cur.imageUrl ? (
                  <CoverImg src={cur.imageUrl} cls={s["coverImg"]} />
                ) : (
                  <div className={s["coverFallback"]}>
                    <span className={s["fallbackSym"]}>{cur.fallbackSym}</span>
                    <span className={s["fallbackSub"]}>{cur.fallbackSub}</span>
                  </div>
                )}
              </div>
              <SlideLink slide={cur} cls={s["readLink"]}>
                {cur.ctaLabel}
              </SlideLink>
            </div>
          </article>
        </div>

        <button
          type="button"
          className={cx(s["peekBtn"], s["peekRight"])}
          aria-label={next ? `Next: ${next.headline}` : "Next story"}
          onClick={() => step(1)}
        >
          {next ? (
            <span className={s["peekInner"]}>
              <span className={s["kicker"]}>{next.kicker}</span>
              <span className={s["headline"]}>{next.headline}</span>
              <span className={s["foot"]}>{next.footer}</span>
            </span>
          ) : null}
        </button>
      </div>
      {n > 1 ? <EdgeBtn dir="next" onClick={() => step(1)} /> : null}
    </section>
  );
}
