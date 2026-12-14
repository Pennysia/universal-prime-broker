"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { type EnrichedToken, formatCompact, formatCompactCount } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { DropIcon, HoldersIcon } from "../home/TopDiscoverStrip";
import type { LaunchpadToken } from "../markets/types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./ExploreFeedCards.module.css";
import { launchpadToEnrichedToken } from "./explore-launchpad";

export type HighlightFeedId = "trending" | "hot" | "gainers" | "losers" | "new";

export interface HighlightFeedMeta {
  readonly id: HighlightFeedId;
  readonly title: string;
  readonly iconPath: string;
  readonly iconClass: string;
}

export const HIGHLIGHT_FEEDS: readonly HighlightFeedMeta[] = [
  {
    id: "trending",
    title: "Trending",
    iconPath:
      "M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z",
    iconClass: "icoTrending",
  },
  {
    id: "hot",
    title: "Hot",
    iconPath: "M13 2 4.5 13.5H11L10 22l9.5-12H13z",
    iconClass: "icoHot",
  },
  {
    id: "gainers",
    title: "Top Gainers",
    iconPath: "M16 6l2.3 2.3-4.9 4.9-4-4L2 16.6 3.4 18l6-6 4 4 6.3-6.3L22 12V6z",
    iconClass: "icoGainers",
  },
  {
    id: "losers",
    title: "Top Losers",
    iconPath: "M16 18l2.3-2.3-4.9-4.9-4 4L2 7.4 3.4 6l6 6 4-4 6.3 6.3L22 12v6z",
    iconClass: "icoLosers",
  },
  {
    id: "new",
    title: "Newly Listed",
    iconPath: "M12 2.5 14.4 9l6.6 2.4-6.6 2.4L12 20.5l-2.4-6.7L3 11.4 9.6 9 12 2.5z",
    iconClass: "icoNew",
  },
];

const FEED_BY_ID = new Map<HighlightFeedId, HighlightFeedMeta>(
  HIGHLIGHT_FEEDS.map((meta) => [meta.id, meta]),
);

function desc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function asc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Selects the top `limit` tokens for one of the Explore highlight feeds. */
export function selectHighlightFeedTokens(
  feed: HighlightFeedId,
  reviewed: readonly EnrichedToken[],
  launchpad: readonly LaunchpadToken[],
  reviewedByMint: ReadonlyMap<string, EnrichedToken>,
  limit: number,
  verifiedOnly: boolean,
): EnrichedToken[] {
  if (feed === "new") {
    const items = launchpad.map((t) => launchpadToEnrichedToken(t, reviewedByMint));
    const filtered = verifiedOnly ? items.filter((t) => t.verified !== false) : items;
    return filtered.slice(0, limit);
  }

  const base = verifiedOnly ? reviewed.filter((t) => t.verified !== false) : reviewed;
  const nonStables = base.filter((t) => t.category !== "stable");

  if (feed === "trending") {
    const pool = nonStables.length > 0 ? nonStables : base;
    return [...pool]
      .sort((a, b) => desc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol))
      .slice(0, limit);
  }
  if (feed === "hot") {
    const movers = nonStables.filter((t) => t.change24hPct !== null);
    const pool = movers.length > 0 ? movers : nonStables;
    return [...pool]
      .sort((a, b) => {
        const av = a.change24hPct === null ? null : Math.abs(a.change24hPct);
        const bv = b.change24hPct === null ? null : Math.abs(b.change24hPct);
        return desc(av, bv) || a.symbol.localeCompare(b.symbol);
      })
      .slice(0, limit);
  }
  if (feed === "gainers") {
    const pos = nonStables.filter((t) => t.change24hPct !== null && t.change24hPct > 0);
    const pool = pos.length > 0 ? pos : nonStables;
    return [...pool]
      .sort((a, b) => desc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol))
      .slice(0, limit);
  }
  const neg = nonStables.filter((t) => t.change24hPct !== null && t.change24hPct < 0);
  const pool = neg.length > 0 ? neg : nonStables;
  return [...pool]
    .sort((a, b) => asc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);
}

const FLAME_SVG = (
  <svg
    className={styles["flameIcon"]}
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
  </svg>
);

export function renderFeedRightMetric(feed: HighlightFeedId, token: EnrichedToken): ReactNode {
  if (feed === "trending") {
    return (
      <>
        <span className={styles["volVal"]}>
          {token.volume24hUsd !== null ? `${formatCompact(token.volume24hUsd)} vol` : "—"}
        </span>
        {FLAME_SVG}
      </>
    );
  }
  if (feed === "new") {
    return (
      <>
        <span className={styles["metricChip"]} title="Holders">
          <HoldersIcon className={styles["metricIcon"] ?? ""} />
          <span>{formatCompactCount(token.holders)}</span>
        </span>
        <span className={styles["metricChip"]} title="Liquidity">
          <DropIcon className={styles["metricIcon"] ?? ""} />
          <span>{formatCompact(token.liquidityUsd)}</span>
        </span>
      </>
    );
  }
  return (
    <ChangeBadge value={token.change24hPct} variant="arrow" className={styles["change"] ?? ""} />
  );
}

export interface ExploreFeedCardsProps {
  readonly tokens: readonly EnrichedToken[];
  readonly newTokens: readonly LaunchpadToken[];
  readonly loadingNew: boolean;
  readonly verifiedOnly: boolean;
  readonly onOpenFeed: (feed: HighlightFeedId) => void;
}

/**
 * Four homepage-style Top 5 highlight cards at the top of `/explore`:
 * Trending, Hot, combined Top Gainers / Top Losers (with inline toggle switch), and Newly Listed.
 * Clicking a card expands its Top 10 in a modal.
 */
export function ExploreFeedCards({
  tokens,
  newTokens,
  loadingNew,
  verifiedOnly,
  onOpenFeed,
}: ExploreFeedCardsProps) {
  const [moversMode, setMoversMode] = useState<"gainers" | "losers">("gainers");
  const byMint = new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t]));
  const cardFeeds: readonly HighlightFeedId[] = ["trending", "hot", moversMode, "new"];

  return (
    <section className={styles["grid"]} aria-label="Top 5 token highlights">
      {cardFeeds.map((feedId) => {
        const meta = FEED_BY_ID.get(feedId);
        if (!meta) return null;
        const isMoversCard = feedId === "gainers" || feedId === "losers";
        const rows = selectHighlightFeedTokens(feedId, tokens, newTokens, byMint, 5, verifiedOnly);

        return (
          <div key={isMoversCard ? "movers" : feedId} className={styles["card"]}>
            <button
              type="button"
              className={styles["cardBgTrigger"]}
              aria-label={`Expand ${meta.title} top 10`}
              onClick={() => onOpenFeed(feedId)}
            />
            <div className={styles["cardHead"]}>
              <span className={styles["headLeft"]}>
                <svg
                  className={cx(styles["headIcon"], styles[meta.iconClass])}
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d={meta.iconPath} />
                </svg>
                <h2 className={styles["cardTitle"]}>{meta.title}</h2>
              </span>

              {isMoversCard ? (
                <fieldset className={styles["moverSwitch"]} aria-label="Switch gainers or losers">
                  <button
                    type="button"
                    className={cx(
                      styles["switchBtn"],
                      moversMode === "gainers" && styles["switchBtnUp"],
                    )}
                    aria-pressed={moversMode === "gainers"}
                    onClick={() => setMoversMode("gainers")}
                  >
                    Gainers
                  </button>
                  <button
                    type="button"
                    className={cx(
                      styles["switchBtn"],
                      moversMode === "losers" && styles["switchBtnDown"],
                    )}
                    aria-pressed={moversMode === "losers"}
                    onClick={() => setMoversMode("losers")}
                  >
                    Losers
                  </button>
                </fieldset>
              ) : (
                <span className={styles["expandHint"]} aria-hidden="true">
                  Top 10 ›
                </span>
              )}
            </div>

            {rows.length === 0 ? (
              <div className={styles["empty"]}>
                {feedId === "new" && loadingNew
                  ? "Scanning new Solana pools…"
                  : verifiedOnly && feedId === "new"
                    ? "No verified newly listed pools yet."
                    : "No matching tokens yet."}
              </div>
            ) : (
              <ol className={styles["list"]}>
                {rows.map((token) => {
                  const idx = rows.indexOf(token);
                  const href =
                    token.verified === false ? tokenPath(token.mint) : tokenPath(token.symbol);
                  return (
                    <li key={`${token.mint}-${token.referencePool ?? "c"}`}>
                      <Link href={href} className={styles["row"]} prefetch={false}>
                        <span className={styles["tokenCell"]}>
                          <span className={styles["rank"]}>{idx + 1}</span>
                          <TokenLogo
                            url={token.logoUrl}
                            mint={token.mint}
                            symbol={token.symbol}
                            size={28}
                          />
                          <span className={styles["sym"]}>{token.symbol}</span>
                        </span>
                        <span className={styles["right"]}>
                          {renderFeedRightMetric(feedId, token)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        );
      })}
    </section>
  );
}
