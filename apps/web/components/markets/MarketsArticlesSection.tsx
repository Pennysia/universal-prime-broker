"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { COINGECKO_LEARN_URL } from "../home/FeaturedArticlesPanel";
import { matchHeadlineTokens, type NewsRelatedToken } from "../home/MarketNewsPanel";
import cardStyles from "../home/MarketNewsPanel.module.css";
import { SkeletonCardList } from "../ui/Skeleton";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import {
  type NewsArticleWire,
  safeHttpsHref,
  safeNewsImageUrl,
  type TokenUniverseWire,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { dedupeNewsArticles } from "./MarketsNewsHub";

const DATE_FMT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatGuideDate(postedAt: number | null, nowMs: number): string {
  if (postedAt === null || !Number.isFinite(postedAt)) return "";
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

function ArticleCardItem({
  item,
}: {
  readonly item: {
    readonly article: NewsArticleWire;
    readonly href: string;
    readonly imageUrl: string | null;
    readonly byline: string;
    readonly published: string;
    readonly relatedTokens: readonly NewsRelatedToken[];
  };
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? item.relatedTokens : item.relatedTokens.slice(0, 1);
  const extra = item.relatedTokens.length - 1;

  return (
    <article className={cardStyles["card"]}>
      <a
        href={item.href}
        target="_blank"
        rel="noopener noreferrer"
        className={cardStyles["cardLink"]}
      >
        <div className={cardStyles["thumbWrap"]}>
          {item.imageUrl !== null ? (
            // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
            <img
              src={item.imageUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className={cardStyles["thumb"]}
            />
          ) : (
            <div className={cardStyles["thumbFallback"]} aria-hidden="true">
              CoinGecko Learn
            </div>
          )}
        </div>
        <h3 className={cardStyles["headline"]}>{item.article.title}</h3>
      </a>
      {shown.length > 0 ? (
        <div className={cardStyles["tokenRow"]}>
          {shown.map(({ token: t, ticker }) => (
            <Link
              key={t.mint}
              href={tokenPath(t.symbol)}
              className={cardStyles["tokenPill"]}
              prefetch={false}
            >
              <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={16} />
              <span className={cardStyles["pillSym"]}>{ticker}</span>
              <ChangeBadge
                value={t.change24hPct}
                variant="arrow"
                className={cardStyles["pillPct"] ?? ""}
              />
            </Link>
          ))}
          {extra > 0 ? (
            <button
              type="button"
              className={cardStyles["morePill"]}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Less ▴" : `${extra} more ▾`}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={cardStyles["meta"]}>
        <span className={cardStyles["source"]}>{item.byline}</span>
        {item.published ? <span className={cardStyles["age"]}>{item.published}</span> : null}
      </div>
    </article>
  );
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsArticlesSectionProps {
  readonly articles: readonly NewsArticleWire[];
  readonly universe: TokenUniverseWire | null;
  readonly loading: boolean;
  readonly nowMs: number;
  readonly fetchFn?: typeof fetch;
}

/** Dedicated Articles editorial grid matching the homepage Featured Articles 4-column standard. */
export function MarketsArticlesSection({
  articles,
  universe,
  loading,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsArticlesSectionProps) {
  const [liveMarket, setLiveMarket] = useState<readonly TokenMarketData[] | null>(null);

  useEffect(() => {
    if (universe !== null) return;
    const ctrl = new AbortController();
    void fetchFn("/api/v1/market", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) =>
        res.ok
          ? (res.json().catch(() => null) as Promise<{ tokens?: TokenMarketData[] } | null>)
          : null,
      )
      .then((body) => {
        if (!ctrl.signal.aborted && Array.isArray(body?.tokens)) {
          setLiveMarket(body.tokens);
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [fetchFn, universe]);

  const { bySym, byCgId } = useMemo(() => {
    const marketRows: readonly TokenMarketData[] =
      universe !== null
        ? universe.tokens.map((t) => ({ ...t, observedAt: universe.observedAt }))
        : (liveMarket ?? []);
    const enriched = enrichTokens(REVIEWED_TOKENS, marketRows);
    return {
      bySym: new Map(enriched.map((t) => [t.symbol.toUpperCase(), t])),
      byCgId: new Map(
        enriched.flatMap((t) => (t.coingeckoId ? [[t.coingeckoId.toLowerCase(), t] as const] : [])),
      ),
    };
  }, [liveMarket, universe]);

  const items = useMemo(
    () =>
      dedupeNewsArticles(articles)
        .map((article) => {
          const href = safeHttpsHref(article.url);
          if (href === null) return null;
          return {
            article,
            href,
            imageUrl: safeNewsImageUrl(article.imageUrl),
            byline: formatByline(article.sourceName, article.author),
            published: formatGuideDate(article.postedAt, nowMs),
            relatedTokens: matchHeadlineTokens(
              article.title,
              article.relatedCoinIds,
              bySym,
              byCgId,
            ),
          };
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    [articles, byCgId, bySym, nowMs],
  );

  return (
    <section id="articles" className={styles["section"]} aria-labelledby="articles-heading">
      <div className={styles["sectionHead"]}>
        <div className={styles["newsHeadLeft"]}>
          <h2 id="articles-heading">Featured articles</h2>
          <span className={styles["sectionHint"]}>
            Curated research &amp; educational guides from CoinGecko Learn
          </span>
        </div>
        <a
          href={COINGECKO_LEARN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["allNewsLink"]}
        >
          CoinGecko Learn ↗
        </a>
      </div>

      {loading && items.length === 0 ? (
        <SkeletonCardList cards={4} label="Loading featured articles…" />
      ) : items.length === 0 ? (
        <p className={styles["emptyBox"]}>No featured articles available right now.</p>
      ) : (
        <div className={cardStyles["grid"]}>
          {items.map((item) => (
            <ArticleCardItem key={item.href} item={item} />
          ))}
        </div>
      )}
    </section>
  );
}
