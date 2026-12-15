"use client";

import Link from "next/link";
import cardStyles from "../home/MarketNewsPanel.module.css";
import {
  formatRelativeAge,
  type NewsArticleWire,
  safeHttpsHref,
  safeNewsImageUrl,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";

export interface MarketsNewsSectionProps {
  readonly news: readonly NewsArticleWire[];
  readonly nowMs: number;
  readonly showEmpty?: boolean;
  readonly previewCount?: number;
  readonly allNewsHref?: string;
}

/** 4-column borderless editorial newsroom (`#news`) matching the homepage Latest News standard. */
export function MarketsNewsSection({
  news,
  nowMs,
  showEmpty = false,
  previewCount,
  allNewsHref,
}: MarketsNewsSectionProps) {
  const allValid = news
    .map((article) => {
      const href = safeHttpsHref(article.url);
      if (href === null) return null;
      return {
        article,
        href,
        imageUrl: safeNewsImageUrl(article.imageUrl),
        source: article.sourceName ?? "CoinGecko",
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const articles = previewCount !== undefined ? allValid.slice(0, previewCount) : allValid;

  if (articles.length === 0) {
    if (!showEmpty) return null;
    return (
      <section id="news" className={styles["section"]} aria-labelledby="news-heading">
        <div className={styles["sectionHead"]}>
          <div className={styles["newsHeadLeft"]}>
            <h2 id="news-heading">Crypto news</h2>
            <span className={styles["sectionHint"]}>
              Curated by CoinGecko News API · articles open on original publisher
            </span>
          </div>
          {allNewsHref !== undefined ? (
            <Link href={allNewsHref} className={styles["allNewsLink"]}>
              All news →
            </Link>
          ) : null}
        </div>
        <p className={styles["emptyBox"]}>No live news articles returned right now.</p>
      </section>
    );
  }

  return (
    <section id="news" className={styles["section"]} aria-labelledby="news-heading">
      <div className={styles["sectionHead"]}>
        <div className={styles["newsHeadLeft"]}>
          <h2 id="news-heading">Crypto news</h2>
          <span className={styles["sectionHint"]}>
            Curated by CoinGecko News API · articles open on original publisher
          </span>
        </div>
        {allNewsHref !== undefined ? (
          <Link href={allNewsHref} className={styles["allNewsLink"]}>
            All news →
          </Link>
        ) : null}
      </div>

      <div className={cardStyles["grid"]}>
        {articles.map((item) => (
          <article key={item.href} className={cardStyles["card"]}>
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
                    {item.source}
                  </div>
                )}
              </div>
              <h3 className={cardStyles["headline"]}>{item.article.title}</h3>
            </a>
            {item.article.relatedCoinIds.length > 0 ? (
              <div className={cardStyles["tokenRow"]}>
                {item.article.relatedCoinIds.slice(0, 3).map((coin) => (
                  <span key={coin} className={styles["newsTagPill"]}>
                    {coin}
                  </span>
                ))}
              </div>
            ) : null}
            <div className={cardStyles["meta"]}>
              <span className={cardStyles["source"]}>{item.source}</span>
              <span className={cardStyles["age"]}>
                {formatRelativeAge(item.article.postedAt, nowMs)}
              </span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
