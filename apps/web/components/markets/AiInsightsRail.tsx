"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import { formatRelativeAge } from "./intelligence-types";
import styles from "./MacroRegime.module.css";
import {
  type MacroInsightWire,
  macroReasonMessage,
  resolveInsightCoinLink,
} from "./macro-regime-types";

export interface AiInsightsRailProps {
  readonly items: readonly MacroInsightWire[];
  readonly reason: string | null;
  readonly loading: boolean;
  readonly nowMs: number;
  readonly variant?: "rail" | "page";
  readonly maxItems?: number;
}

/**
 * Curated CoinGecko AI market narratives & coin insights feed.
 * Renders cleanly in both the compact `/markets` side rail (`variant="rail"`)
 * and the full `/news` AI Insights tab (`variant="page"`).
 */
export function AiInsightsRail({
  items,
  reason,
  loading,
  nowMs,
  variant = "rail",
  maxItems,
}: AiInsightsRailProps) {
  const limit = maxItems ?? (variant === "rail" ? 4 : 20);
  const visible = items.slice(0, limit);
  const headingId = variant === "rail" ? "mh-ai-insights-h" : "news-ai-insights-h";

  return (
    <section
      className={cx(styles["card"], variant === "rail" && styles["insightCardStretch"])}
      aria-labelledby={headingId}
    >
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h2 id={headingId} className={styles["title"]}>
            AI market insights
          </h2>
          <span className={styles["hint"]}>CoinGecko narratives</span>
        </div>
        {variant === "rail" ? (
          <Link
            href="/explore?tab=markets&section=news&feed=insights"
            className={styles["footerLink"]}
          >
            All insights →
          </Link>
        ) : null}
      </div>

      {loading && visible.length === 0 ? (
        <p className={styles["tierNotice"]} role="status">
          Loading AI market insights…
        </p>
      ) : visible.length === 0 ? (
        <p className={styles["tierNotice"]}>
          {reason !== null
            ? macroReasonMessage(reason, "AI Market Insights")
            : "No AI market insights published right now."}
        </p>
      ) : (
        <ul className={variant === "page" ? styles["insightGrid"] : styles["insightList"]}>
          {visible.map((item) => {
            const age = item.postedAt !== null ? formatRelativeAge(item.postedAt, nowMs) : null;
            const snippet =
              variant === "rail" && item.description.length > 140
                ? `${item.description.slice(0, 139).trimEnd()}…`
                : item.description;
            return (
              <li key={`${item.title}-${item.postedAt ?? 0}`} className={styles["insightItem"]}>
                <div className={styles["insightTop"]}>
                  <h3 className={styles["insightTitle"]}>{item.title}</h3>
                  {age !== null ? <span className={styles["insightAge"]}>{age}</span> : null}
                </div>
                <p className={styles["insightBody"]}>{snippet}</p>
                {item.relatedCoinIds.length > 0 ? (
                  <div className={styles["coinRow"]}>
                    {item.relatedCoinIds.slice(0, variant === "rail" ? 4 : 8).map((coinId) => {
                      const link = resolveInsightCoinLink(coinId);
                      return link.href !== null ? (
                        <Link key={coinId} href={link.href} className={styles["coinChip"]}>
                          {link.label}
                        </Link>
                      ) : (
                        <span key={coinId} className={styles["coinChipStatic"]}>
                          {link.label}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {variant === "rail" ? (
        <Link
          href="/explore?tab=markets&section=news&feed=insights"
          className={styles["insightBannerLink"]}
        >
          {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
          <img
            src="/brand/ai-insights-banner.jpg"
            alt=""
            className={styles["insightBannerImg"]}
            aria-hidden="true"
          />
          <span className={styles["insightBannerCaption"]}>
            <span className={styles["insightBannerLabel"]}>Narrative Desk</span>
            <span className={styles["insightBannerSub"]}>
              Live CoinGecko market intelligence &amp; catalysts →
            </span>
          </span>
        </Link>
      ) : null}
    </section>
  );
}
