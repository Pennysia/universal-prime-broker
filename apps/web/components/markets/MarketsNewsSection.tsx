"use client";

import Link from "next/link";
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

function NewsCover({
  imageUrl,
  sourceName,
}: {
  readonly imageUrl: string | null;
  readonly sourceName: string;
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
          {sourceName}
        </text>
      </svg>
    </div>
  );
}

/** Editorial photo newsroom (`#news`) backed by CoinGecko `/news`. */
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

  const [lead, ...rest] = articles;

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

      {lead !== undefined ? (
        <a
          href={lead.href}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["newsLead"]}
        >
          <div className={styles["newsLeadMedia"]}>
            <NewsCover imageUrl={lead.imageUrl} sourceName={lead.source} />
          </div>
          <div className={styles["newsLeadBody"]}>
            <div className={styles["newsMeta"]}>
              <span className={styles["newsSource"]}>{lead.source}</span>
              <span>{formatRelativeAge(lead.article.postedAt, nowMs)}</span>
            </div>
            <h3 className={styles["newsLeadTitle"]}>{lead.article.title}</h3>
            {lead.article.relatedCoinIds.length > 0 ? (
              <div className={styles["newsTagRow"]}>
                {lead.article.relatedCoinIds.slice(0, 4).map((coin) => (
                  <span key={coin} className={styles["newsTagPill"]}>
                    {coin}
                  </span>
                ))}
              </div>
            ) : null}
            <div className={styles["newsFoot"]}>
              <span>{lead.article.author ?? "Editorial"}</span>
              <span className={styles["newsReadCta"]}>Read on {lead.source} ↗</span>
            </div>
          </div>
        </a>
      ) : null}

      {rest.length > 0 ? (
        <ul className={styles["newsPhotoGrid"]}>
          {rest.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className={styles["newsPhotoCard"]}
              >
                <NewsCover imageUrl={item.imageUrl} sourceName={item.source} />
                <div className={styles["newsPhotoBody"]}>
                  <span className={styles["newsMeta"]}>
                    <span className={styles["newsSource"]}>{item.source}</span>
                    <span>{formatRelativeAge(item.article.postedAt, nowMs)} ↗</span>
                  </span>
                  <span className={styles["newsPhotoTitle"]}>{item.article.title}</span>
                  <span className={styles["newsFoot"]}>
                    <span>{item.article.author ?? item.source}</span>
                    {item.article.relatedCoinIds.length > 0 ? (
                      <span className={styles["newsTags"]}>
                        {item.article.relatedCoinIds.slice(0, 2).join(" · ")}
                      </span>
                    ) : null}
                  </span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
