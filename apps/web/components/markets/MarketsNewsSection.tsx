"use client";

import { formatRelativeAge, type NewsArticleWire, safeHttpsHref } from "./intelligence-types";
import styles from "./MarketsHub.module.css";

export interface MarketsNewsSectionProps {
  readonly news: readonly NewsArticleWire[];
  readonly nowMs: number;
}

/** Latest crypto news & articles section (`#news`) backed by CoinGecko `/news`. */
export function MarketsNewsSection({ news, nowMs }: MarketsNewsSectionProps) {
  return (
    <section id="news" className={styles["section"]} aria-labelledby="news-heading">
      <div className={styles["sectionHead"]}>
        <h2 id="news-heading">Latest crypto news</h2>
        <span className={styles["sectionHint"]}>Live CoinGecko news feed</span>
      </div>
      {news.length === 0 ? (
        <p className={styles["emptyBox"]}>No live news articles returned right now.</p>
      ) : (
        <ul className={styles["newsGrid"]}>
          {news.map((article) => {
            const safeUrl = safeHttpsHref(article.url);
            if (safeUrl === null) return null;
            return (
              <li key={safeUrl}>
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["newsCard"]}
                >
                  <span className={styles["newsMeta"]}>
                    <span className={styles["newsSource"]}>
                      {article.sourceName ?? "CoinGecko"}
                    </span>
                    <span>{formatRelativeAge(article.postedAt, nowMs)}</span>
                  </span>
                  <span className={styles["newsTitle"]}>{article.title}</span>
                  <span className={styles["newsFoot"]}>
                    {article.author ? <span>{article.author}</span> : null}
                    {article.relatedCoinIds.length > 0 ? (
                      <span className={styles["newsTags"]}>
                        {article.relatedCoinIds.slice(0, 3).join(" · ")}
                      </span>
                    ) : null}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
