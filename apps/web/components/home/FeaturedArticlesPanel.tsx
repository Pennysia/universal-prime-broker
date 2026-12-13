"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { matchHeadlineTokens, type NewsRelatedToken } from "./MarketNewsPanel";
import s from "./MarketNewsPanel.module.css";

export const ARTICLES_LIMIT = 4;
export const COINGECKO_LEARN_URL = "https://www.coingecko.com/learn";
const CG_IMG = /^https:\/\/(?:assets|coin-images)\.coingecko\.com\//;
const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export interface FeaturedArticleCard {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly imageUrl: string | null;
  readonly byline: string;
  readonly published: string;
  readonly relatedTokens: readonly NewsRelatedToken[];
}

function formatArticleDate(postedAt: number | null, nowMs: number): string {
  if (postedAt === null) return "";
  if (nowMs > 0) {
    const days = Math.floor((nowMs - postedAt) / 86_400_000);
    if (days >= 0 && days < 30) {
      if (days < 1) return "Today";
      return `${days} ${days === 1 ? "day" : "days"} ago`;
    }
  }
  return DATE_FMT.format(new Date(postedAt));
}

function formatByline(sourceName: string | null, author: string | null): string {
  const source = sourceName?.trim() || "CoinGecko";
  const writer = author?.trim() || "";
  if (writer.length === 0 || writer.toLowerCase() === source.toLowerCase()) return source;
  return `${source} · ${writer}`;
}

/** Builds up to 4 live CoinGecko Learn featured guides; fails closed to [] when unavailable. */
export function buildFeaturedArticles(
  tokens: readonly EnrichedToken[],
  intelligence: HeroIntelligenceData | null,
): FeaturedArticleCard[] {
  const raw = intelligence?.articles ?? [];
  if (raw.length === 0) return [];
  const bySym = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
  const byCgId = new Map(
    tokens.flatMap((t) => (t.coingeckoId ? [[t.coingeckoId.toLowerCase(), t] as const] : [])),
  );
  const refMs = intelligence?.observedAt ?? 0;

  const out: FeaturedArticleCard[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= ARTICLES_LIMIT) break;
    if (!item.url.startsWith("https://") || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push({
      id: item.url,
      title: item.title,
      url: item.url,
      imageUrl: item.imageUrl && CG_IMG.test(item.imageUrl) ? item.imageUrl : null,
      byline: formatByline(item.sourceName, item.author),
      published: formatArticleDate(item.postedAt, refMs),
      relatedTokens: matchHeadlineTokens(item.title, item.relatedCoinIds, bySym, byCgId),
    });
  }
  return out;
}

function ArticleCard({ article }: { readonly article: FeaturedArticleCard }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? article.relatedTokens : article.relatedTokens.slice(0, 1);
  const extra = article.relatedTokens.length - 1;

  return (
    <article className={s["card"]}>
      <a
        href={article.url}
        target="_blank"
        rel="noopener noreferrer"
        className={s["cardLink"] ?? ""}
      >
        <div className={s["thumbWrap"]}>
          {article.imageUrl ? (
            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
            <img
              src={article.imageUrl}
              alt=""
              className={s["thumb"]}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className={s["thumbFallback"]} aria-hidden="true">
              CoinGecko Learn
            </div>
          )}
        </div>
        <h3 className={s["headline"]}>{article.title}</h3>
      </a>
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
        <span className={s["source"]}>{article.byline}</span>
        {article.published ? <span className={s["age"]}>{article.published}</span> : null}
      </div>
    </article>
  );
}

export interface FeaturedArticlesPanelProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
}

/** Static 4-card CoinGecko Learn editorial guides grid matching the Latest News layout. */
export function FeaturedArticlesPanel({ tokens, intelligence = null }: FeaturedArticlesPanelProps) {
  const articles = useMemo(
    () => buildFeaturedArticles(tokens, intelligence),
    [tokens, intelligence],
  );
  if (articles.length === 0) return null;

  return (
    <section className={s["section"]} aria-labelledby="featured-articles-heading">
      <div className={s["head"]}>
        <a
          href={COINGECKO_LEARN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={s["headLink"]}
        >
          <h2 id="featured-articles-heading" className={s["sectionTitle"]}>
            Featured Articles
          </h2>
          <span className={s["chev"]} aria-hidden="true">
            ›
          </span>
        </a>
      </div>
      <div className={s["grid"]}>
        {articles.map((article) => (
          <ArticleCard key={article.id} article={article} />
        ))}
      </div>
    </section>
  );
}
