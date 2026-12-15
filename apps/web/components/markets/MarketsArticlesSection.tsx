"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { COINGECKO_LEARN_URL } from "../home/FeaturedArticlesPanel";
import { matchHeadlineTokens, type NewsRelatedToken } from "../home/MarketNewsPanel";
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

function ArticleCover({
  imageUrl,
  label,
}: {
  readonly imageUrl: string | null;
  readonly label: string;
}) {
  if (imageUrl !== null) {
    return (
      <div className={styles["newsMediaWrap"]}>
        {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className={styles["newsCoverImg"]}
        />
      </div>
    );
  }
  return (
    <div className={styles["newsMediaWrap"]} aria-hidden="true">
      <svg
        className={styles["newsCoverFallback"]}
        viewBox="0 0 320 180"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <rect x={0} y={0} width={320} height={180} className={styles["newsFallbackBg"]} />
        <line x1={0} y1={135} x2={320} y2={65} className={styles["newsFallbackLine"]} />
        <line x1={0} y1={155} x2={320} y2={105} className={styles["newsFallbackLine"]} />
        <text x={20} y={158} className={styles["newsFallbackText"]}>
          {label}
        </text>
      </svg>
    </div>
  );
}

function ArticleTokenPills({
  tokens,
  limit,
  className,
}: {
  readonly tokens: readonly NewsRelatedToken[];
  readonly limit: number;
  readonly className: string | undefined;
}) {
  if (tokens.length === 0) return null;
  return (
    <div className={className}>
      {tokens.slice(0, limit).map(({ token: t, ticker }) => (
        <Link
          key={t.mint}
          href={tokenPath(t.symbol)}
          className={styles["articleTokenPill"]}
          prefetch={false}
        >
          <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={16} />
          <span>{ticker}</span>
          <ChangeBadge value={t.change24hPct} variant="arrow" />
        </Link>
      ))}
    </div>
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

/** Dedicated `/markets?tab=articles` editorial library backed by CoinGecko Learn featured guides. */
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

  const [lead, ...rest] = items;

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
        <p className={styles["emptyBox"]} role="status">
          Loading featured articles…
        </p>
      ) : items.length === 0 ? (
        <p className={styles["emptyBox"]}>No featured articles available right now.</p>
      ) : (
        <>
          {lead !== undefined ? (
            <article className={styles["articleLeadCard"]}>
              <a
                href={lead.href}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["articleLeadMedia"]}
              >
                <ArticleCover imageUrl={lead.imageUrl} label="CoinGecko Learn" />
              </a>
              <div className={styles["newsLeadBody"]}>
                <div className={styles["newsMeta"]}>
                  <span className={styles["newsSource"]}>{lead.byline}</span>
                  {lead.published ? <span>{lead.published}</span> : null}
                </div>
                <a
                  href={lead.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["articleTitleLink"]}
                >
                  <h3 className={styles["newsLeadTitle"]}>{lead.article.title}</h3>
                </a>
                <ArticleTokenPills
                  tokens={lead.relatedTokens}
                  limit={4}
                  className={styles["articleTokenRow"]}
                />
                <div className={styles["newsFoot"]}>
                  <span>Guide</span>
                  <a
                    href={lead.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles["newsReadCta"]}
                  >
                    Read article ↗
                  </a>
                </div>
              </div>
            </article>
          ) : null}

          {rest.length > 0 ? (
            <ul className={styles["newsPhotoGrid"]}>
              {rest.map((item) => (
                <li key={item.href}>
                  <article className={styles["articlePhotoCard"]}>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles["articleCardLink"]}
                    >
                      <ArticleCover imageUrl={item.imageUrl} label="CoinGecko Learn" />
                      <div className={styles["articlePhotoTop"]}>
                        <span className={styles["newsMeta"]}>
                          <span className={styles["newsSource"]}>{item.byline}</span>
                          {item.published ? <span>{item.published} ↗</span> : <span>↗</span>}
                        </span>
                        <span className={styles["newsPhotoTitle"]}>{item.article.title}</span>
                      </div>
                    </a>
                    <ArticleTokenPills
                      tokens={item.relatedTokens}
                      limit={3}
                      className={styles["articleCardTokens"]}
                    />
                  </article>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
