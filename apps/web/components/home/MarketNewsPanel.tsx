"use client";

import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import type { HeroIntelligenceData, HeroIntelNews } from "./HeroIntelCards";
import s from "./MarketNewsPanel.module.css";
import { useStageSwipe } from "./useStageSwipe";

type NewsWithImage = HeroIntelNews & { readonly imageUrl?: string | null };
export type NewsRelatedToken = { readonly token: EnrichedToken; readonly ticker: string };

export interface MarketNewsSlide {
  readonly id: string;
  readonly source: string;
  readonly age: string;
  readonly headline: string;
  readonly href: string;
  readonly external: boolean;
  readonly imageUrl: string | null;
  readonly relatedTokens: readonly NewsRelatedToken[];
}

export const NEWS_PER_PAGE = 4;
const MAX_NEWS_SLIDES = 12;
const FALLBACK_SYMS = ["CBBTC", "SOL", "ETH", "JUP", "RAY", "BONK", "HYPE", "WIF"] as const;
const CG_IMG = /^https:\/\/(?:assets|coin-images)\.coingecko\.com\//;

const TOKEN_ALIASES: readonly (readonly [string, RegExp, string])[] = [
  ["CBBTC", /\b(?:bitcoin|btc|cbbtc|wbtc)\b/i, "bitcoin"],
  ["ETH", /\b(?:ethereum|ether|eth)\b/i, "ethereum"],
  ["SOL", /\b(?:solana|sol)\b/i, "solana"],
  ["HYPE", /\b(?:hyperliquid|hype)\b/i, "hyperliquid"],
  ["JUP", /\b(?:jupiter|jup)\b/i, "jupiter-exchange-solana"],
  ["BONK", /\bbonk\b/i, "bonk"],
  ["ZEC", /\b(?:zcash|zec)\b/i, "zcash"],
  ["RAY", /\b(?:raydium|ray)\b/i, "raydium"],
  ["WIF", /\b(?:dogwifhat|wif)\b/i, "dogwifcoin"],
  ["PENGU", /\b(?:pudgy\s+penguins|pengu)\b/i, "pudgy-penguins"],
  ["PUMP", /\b(?:pump\.fun|pumpfun|pump)\b/i, "pump-fun"],
  ["USDC", /\busdc\b/i, "usd-coin"],
  ["USDT", /\b(?:tether|usdt)\b/i, "tether"],
  ["XRP", /\b(?:ripple|xrp)\b/i, "ripple"],
];

const toTicker = (sym: string) =>
  sym.toUpperCase() === "CBBTC" || sym.toUpperCase() === "WBTC" ? "BTC" : sym;

function formatFriendlyAge(postedAt: number | null, nowMs: number): string {
  if (postedAt === null || nowMs <= 0) return "";
  const mins = Math.floor((nowMs - postedAt) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} ${mins === 1 ? "minute" : "minutes"} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs === 1 ? "about 1 hour ago" : `${hrs} hours ago`;
  const days = Math.floor(hrs / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function matchHeadlineTokens(
  headline: string,
  relatedIds: readonly string[],
  bySym: ReadonlyMap<string, EnrichedToken>,
  byCgId: ReadonlyMap<string, EnrichedToken>,
): NewsRelatedToken[] {
  const idSet = new Set(relatedIds.map((id) => id.toLowerCase()));
  const seen = new Set<string>();
  const out: NewsRelatedToken[] = [];
  const push = (token: EnrichedToken | undefined) => {
    const ticker = token ? toTicker(token.symbol) : "";
    if (!token || seen.has(token.mint) || seen.has(`t:${ticker}`)) return;
    seen.add(token.mint).add(`t:${ticker}`);
    out.push({ token, ticker });
  };
  for (const [sym, pat, cgId] of TOKEN_ALIASES) {
    if (!pat.test(headline) && !idSet.has(cgId)) continue;
    push(sym === "CBBTC" ? (bySym.get("CBBTC") ?? bySym.get("WBTC")) : bySym.get(sym));
  }
  for (const id of idSet) push(byCgId.get(id));
  return out;
}

/** Builds up to 12 live CoinGecko news items (falling back to top live Solana tokens). */
export function buildNewsSlides(
  tokens: readonly EnrichedToken[],
  intelligence: HeroIntelligenceData | null,
): MarketNewsSlide[] {
  const bySym = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
  const byCgId = new Map(
    tokens.flatMap((t) => (t.coingeckoId ? [[t.coingeckoId.toLowerCase(), t] as const] : [])),
  );
  const news = (intelligence?.news ?? [])
    .filter((a): a is NewsWithImage => a.url.startsWith("https://"))
    .slice(0, MAX_NEWS_SLIDES);
  const refMs = intelligence?.observedAt ?? 0;

  if (news.length > 0) {
    return news.map((a) => ({
      id: a.url,
      source: a.sourceName ?? "CoinGecko",
      age: formatFriendlyAge(a.postedAt, refMs),
      headline: a.title,
      href: a.url,
      external: true,
      imageUrl: a.imageUrl && CG_IMG.test(a.imageUrl) ? a.imageUrl : null,
      relatedTokens: matchHeadlineTokens(a.title, a.relatedCoinIds, bySym, byCgId),
    }));
  }

  const seen = new Set<string>();
  const picked: EnrichedToken[] = [];
  for (const t of [...FALLBACK_SYMS.map((k) => bySym.get(k)), ...tokens]) {
    if (!t || picked.length >= 8 || seen.has(t.mint)) continue;
    if (t.category === "stable" && !FALLBACK_SYMS.includes(t.symbol.toUpperCase() as never))
      continue;
    seen.add(t.mint);
    picked.push(t);
  }
  return picked.map((t) => ({
    id: t.mint,
    source: "Pennysia Markets",
    age: "Live routing",
    headline: `${t.name} (${t.symbol}) live routing across competing Solana liquidity sources`,
    href: tokenPath(t.symbol),
    external: false,
    imageUrl: null,
    relatedTokens: [{ token: t, ticker: toTicker(t.symbol) }],
  }));
}

/** Splits news stories into fixed-size carousel pages (default 4 editorial cards per page). */
export function chunkNewsPages<T>(items: readonly T[], size = NEWS_PER_PAGE): (readonly T[])[] {
  const step = Math.max(1, size);
  const pages: (readonly T[])[] = [];
  for (let i = 0; i < items.length; i += step) pages.push(items.slice(i, i + step));
  return pages;
}

function CapsuleLink(p: { slide: MarketNewsSlide; className?: string; children: ReactNode }) {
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

function NewsCard({ slide }: { readonly slide: MarketNewsSlide }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? slide.relatedTokens : slide.relatedTokens.slice(0, 1);
  const extra = slide.relatedTokens.length - 1;
  return (
    <article className={s["card"]}>
      <CapsuleLink slide={slide} className={s["cardLink"] ?? ""}>
        <div className={s["thumbWrap"]}>
          {slide.imageUrl ? (
            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
            <img
              src={slide.imageUrl}
              alt=""
              className={s["thumb"]}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className={s["thumbFallback"]} aria-hidden="true">
              {slide.source}
            </div>
          )}
        </div>
        <h3 className={s["headline"]}>{slide.headline}</h3>
      </CapsuleLink>
      {shown.length > 0 ? (
        <div className={s["tokenRow"]}>
          {shown.map(({ token: t, ticker }) => (
            <Link
              key={t.mint}
              href={tokenPath(t.symbol)}
              className={s["tokenPill"]}
              prefetch={false}
            >
              <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={16} />
              <span className={s["pillSym"]}>{ticker}</span>
              <ChangeBadge value={t.change24hPct} variant="arrow" className={s["pillPct"] ?? ""} />
            </Link>
          ))}
          {extra > 0 ? (
            <button
              type="button"
              className={s["morePill"]}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Less ▴" : `${extra} more ▾`}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={s["meta"]}>
        <span className={s["source"]}>{slide.source}</span>
        {slide.age ? <span className={s["age"]}>{slide.age}</span> : null}
      </div>
    </article>
  );
}

export interface MarketNewsPanelProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}

type NavState = { idx: number; dir: "next" | "prev" | null };

/** 4-column borderless editorial news card grid with live related-token pills and page controls. */
export function MarketNewsPanel({ tokens, intelligence = null }: MarketNewsPanelProps) {
  const pages = useMemo(
    () => chunkNewsPages(buildNewsSlides(tokens, intelligence), NEWS_PER_PAGE),
    [tokens, intelligence],
  );
  const count = pages.length;
  const [nav, setNav] = useState<NavState>({ idx: 0, dir: null });
  const stageRef = useRef<HTMLDivElement>(null);
  const active = count > 0 ? ((nav.idx % count) + count) % count : 0;
  const go = (idx: number, dir: "next" | "prev") =>
    count > 1 && setNav({ idx: ((idx % count) + count) % count, dir });
  const step = (d: number) => go(nav.idx + d, d >= 0 ? "next" : "prev");

  useStageSwipe(stageRef, (d) => {
    if (typeof window === "undefined" || !window.matchMedia("(max-width: 640px)").matches) step(d);
  });

  const cards = pages[active] ?? [];
  if (cards.length === 0) return null;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) =>
    e.key === "ArrowLeft" ? step(-1) : e.key === "ArrowRight" ? step(1) : undefined;
  const anim = nav.dir === "next" ? s["slideInNext"] : nav.dir === "prev" ? s["slideInPrev"] : "";
  const arrow = (d: -1 | 1) => (
    <button
      type="button"
      className={s["navBtn"]}
      onClick={() => step(d)}
      aria-label={d < 0 ? "Previous news page" : "Next news page"}
    >
      {d < 0 ? "‹ Prev" : "Next ›"}
    </button>
  );

  return (
    <section className={s["section"]} aria-labelledby="market-news-heading">
      <div className={s["head"]}>
        <Link href="/news" className={s["headLink"]} prefetch={false}>
          <h2 id="market-news-heading" className={s["sectionTitle"]}>
            News
          </h2>
          <span className={s["chev"]} aria-hidden="true">
            ›
          </span>
        </Link>
      </div>
      <div ref={stageRef} className={s["stage"]} role="tabpanel" aria-label="Market news">
        <div key={active} className={cx(s["grid"], anim)}>
          {cards.map((slide) => (
            <NewsCard key={slide.id} slide={slide} />
          ))}
        </div>
      </div>
      {count > 1 ? (
        <div className={s["navFoot"]}>
          {arrow(-1)}
          <div className={s["dots"]} role="tablist" aria-label="News pages" onKeyDown={onKey}>
            {pages.map((page, i) => (
              <button
                key={page[0]?.id ?? i}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`Show news page ${i + 1}`}
                className={s["dotBtn"]}
                onClick={() => go(i, i >= active ? "next" : "prev")}
              >
                <span className={cx(s["dotPill"], i === active && s["dotActive"])} />
              </button>
            ))}
          </div>
          {arrow(1)}
        </div>
      ) : null}
    </section>
  );
}
