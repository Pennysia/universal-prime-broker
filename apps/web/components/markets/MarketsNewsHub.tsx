"use client";

import { useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { SkeletonCardList } from "../ui/Skeleton";
import { AiInsightsRail } from "./AiInsightsRail";
import type { NewsArticleWire } from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";
import {
  isMacroRegimeWire,
  type MacroInsightWire,
  type MacroRegimeWire,
} from "./macro-regime-types";

export type MarketsNewsFeed = "all" | "insights";

const MAX_PUBLISHER_FILTERS = 6;
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

/** Deduplicates news articles by normalized URL and headline while preserving newest order. */
export function dedupeNewsArticles(items: readonly NewsArticleWire[]): NewsArticleWire[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const out: NewsArticleWire[] = [];
  for (const item of items) {
    const urlKey = item.url.trim().toLowerCase();
    const titleKey = item.title.trim().toLowerCase();
    if (
      urlKey.length === 0 ||
      seenUrls.has(urlKey) ||
      (titleKey.length > 0 && seenTitles.has(titleKey))
    ) {
      continue;
    }
    seenUrls.add(urlKey);
    if (titleKey.length > 0) seenTitles.add(titleKey);
    out.push(item);
  }
  return out;
}

/** Deduplicates CoinGecko AI market insight items by normalized title. */
export function dedupeInsightItems(items: readonly MacroInsightWire[]): MacroInsightWire[] {
  const seen = new Set<string>();
  const out: MacroInsightWire[] = [];
  for (const item of items) {
    const key = item.title.trim().toLowerCase();
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export interface MarketsNewsHubProps {
  readonly news: readonly NewsArticleWire[];
  readonly loading: boolean;
  readonly nowMs: number;
  readonly activeFeed: MarketsNewsFeed;
  readonly onSelectFeed: (feed: MarketsNewsFeed) => void;
  readonly initialMacroRegime?: MacroRegimeWire | null;
  readonly fetchFn?: typeof fetch;
}

/**
 * Consolidated `/markets?tab=news` desk combining the CoinGecko Newsroom (with publisher
 * filters & deduplication) and CoinGecko AI Market Insights under one unified tab.
 */
export function MarketsNewsHub({
  news,
  loading,
  nowMs,
  activeFeed,
  onSelectFeed,
  initialMacroRegime,
  fetchFn = defaultFetch,
}: MarketsNewsHubProps) {
  const [publisher, setPublisher] = useState<string>("all");
  const [macroRegime, setMacroRegime] = useState<MacroRegimeWire | null>(
    initialMacroRegime ?? null,
  );
  const [insightsLoading, setInsightsLoading] = useState(
    activeFeed === "insights" && initialMacroRegime === undefined,
  );

  useEffect(() => {
    if (activeFeed !== "insights" || initialMacroRegime !== undefined || macroRegime !== null) {
      return;
    }
    const ctrl = new AbortController();
    setInsightsLoading(true);
    void fetchFn("/api/v1/market/macro-regime", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json().catch(() => null) as Promise<unknown>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && isMacroRegimeWire(body)) setMacroRegime(body);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setInsightsLoading(false);
      });
    return () => ctrl.abort();
  }, [activeFeed, fetchFn, initialMacroRegime, macroRegime]);

  const uniqueNews = useMemo(() => dedupeNewsArticles(news), [news]);

  const publishers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of uniqueNews) {
      const name = item.sourceName?.trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, MAX_PUBLISHER_FILTERS)
      .map(([name]) => name);
  }, [uniqueNews]);

  const activePublisher = publisher !== "all" && publishers.includes(publisher) ? publisher : "all";

  const filteredNews = useMemo(
    () =>
      activePublisher === "all"
        ? uniqueNews
        : uniqueNews.filter((item) => (item.sourceName?.trim() ?? "") === activePublisher),
    [uniqueNews, activePublisher],
  );

  const uniqueInsights = useMemo(
    () => dedupeInsightItems(macroRegime?.insights.items ?? []),
    [macroRegime?.insights.items],
  );

  const effectiveNow = nowMs || macroRegime?.observedAt || 0;

  return (
    <div id="news" className={styles["section"]}>
      <div className={styles["newsSubBar"]}>
        <div className={styles["newsSubTabs"]} role="tablist" aria-label="News and AI Insights">
          <button
            type="button"
            role="tab"
            id="markets-news-sub-all"
            aria-selected={activeFeed === "all"}
            aria-controls="markets-news-subpanel-all"
            className={cx(styles["newsSubBtn"], activeFeed === "all" && styles["newsSubBtnActive"])}
            onClick={() => onSelectFeed("all")}
          >
            All News
          </button>
          <button
            type="button"
            role="tab"
            id="markets-news-sub-insights"
            aria-selected={activeFeed === "insights"}
            aria-controls="markets-news-subpanel-insights"
            className={cx(
              styles["newsSubBtn"],
              activeFeed === "insights" && styles["newsSubBtnActive"],
            )}
            onClick={() => onSelectFeed("insights")}
          >
            AI Insights
          </button>
        </div>

        {activeFeed === "all" && publishers.length > 1 ? (
          <nav className={styles["publisherBar"]} aria-label="Filter news by publisher">
            <button
              type="button"
              aria-pressed={activePublisher === "all"}
              className={cx(
                styles["publisherBtn"],
                activePublisher === "all" && styles["publisherBtnActive"],
              )}
              onClick={() => setPublisher("all")}
            >
              All
            </button>
            {publishers.map((name) => {
              const active = activePublisher === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["publisherBtn"], active && styles["publisherBtnActive"])}
                  onClick={() => setPublisher(name)}
                >
                  {name}
                </button>
              );
            })}
          </nav>
        ) : null}
      </div>

      {activeFeed === "all" ? (
        <div
          role="tabpanel"
          id="markets-news-subpanel-all"
          aria-labelledby="markets-news-sub-all"
          className={styles["section"]}
        >
          {loading && uniqueNews.length === 0 ? (
            <SkeletonCardList cards={6} label="Loading latest crypto news…" />
          ) : (
            <MarketsNewsSection news={filteredNews} nowMs={effectiveNow} showEmpty />
          )}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="markets-news-subpanel-insights"
          aria-labelledby="markets-news-sub-insights"
          className={styles["section"]}
        >
          <AiInsightsRail
            items={uniqueInsights}
            reason={macroRegime?.insights.reason ?? null}
            loading={insightsLoading}
            nowMs={effectiveNow}
            variant="page"
          />
        </div>
      )}
    </div>
  );
}
