"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { AiInsightsRail } from "../markets/AiInsightsRail";
import type { MarketIntelligenceWire } from "../markets/intelligence-types";
import { isMacroRegimeWire, type MacroRegimeWire } from "../markets/macro-regime-types";
import { NewsScreen } from "../markets/NewsScreen";
import styles from "./NewsInsightsPage.module.css";

export type NewsTabId = "news" | "insights";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export function parseNewsTabFromSearch(search: string): NewsTabId {
  const tab = new URLSearchParams(search).get("tab")?.trim().toLowerCase();
  return tab === "insights" ? "insights" : "news";
}

export interface NewsInsightsPageProps {
  readonly initialTab?: NewsTabId;
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialMacroRegime?: MacroRegimeWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** Tabbed `/news` page: Crypto Newsroom + CoinGecko AI Insights feed with graceful tier state. */
export function NewsInsightsPage({
  initialTab,
  initialIntelligence,
  initialMacroRegime,
  nowMs,
  fetchFn = defaultFetch,
}: NewsInsightsPageProps) {
  const [activeTab, setActiveTab] = useState<NewsTabId>(initialTab ?? "news");
  const [macroRegime, setMacroRegime] = useState<MacroRegimeWire | null>(
    initialMacroRegime ?? null,
  );
  const [insightsLoading, setInsightsLoading] = useState(
    initialTab === "insights" && initialMacroRegime === undefined,
  );

  useEffect(() => {
    if (initialTab !== undefined || typeof window === "undefined") return;
    setActiveTab(parseNewsTabFromSearch(window.location.search));
  }, [initialTab]);

  useEffect(() => {
    if (activeTab !== "insights" || initialMacroRegime !== undefined || macroRegime !== null) {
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
  }, [activeTab, fetchFn, initialMacroRegime, macroRegime]);

  const selectTab = (next: NewsTabId) => {
    setActiveTab(next);
    if (typeof window === "undefined") return;
    const url = next === "insights" ? "/news?tab=insights" : "/news";
    if (`${window.location.pathname}${window.location.search}` !== url) {
      window.history.replaceState(null, "", url);
    }
  };

  const effectiveNow = nowMs ?? macroRegime?.observedAt ?? initialIntelligence?.observedAt ?? 0;

  return (
    <div className={styles["shell"]}>
      <div className={styles["tabBar"]} role="tablist" aria-label="News and AI Insights">
        <button
          type="button"
          role="tab"
          id="news-tab-all"
          aria-selected={activeTab === "news"}
          aria-controls="news-panel-all"
          className={cx(styles["tabBtn"], activeTab === "news" && styles["tabBtnActive"])}
          onClick={() => selectTab("news")}
        >
          All News
        </button>
        <button
          type="button"
          role="tab"
          id="news-tab-insights"
          aria-selected={activeTab === "insights"}
          aria-controls="news-panel-insights"
          className={cx(styles["tabBtn"], activeTab === "insights" && styles["tabBtnActive"])}
          onClick={() => selectTab("insights")}
        >
          AI Insights
        </button>
      </div>

      {activeTab === "news" ? (
        <div role="tabpanel" id="news-panel-all" aria-labelledby="news-tab-all">
          <NewsScreen
            fetchFn={fetchFn}
            {...(initialIntelligence === undefined ? {} : { initialIntelligence })}
            {...(nowMs === undefined ? {} : { nowMs })}
          />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="news-panel-insights"
          aria-labelledby="news-tab-insights"
          className={styles["insightsWrap"]}
        >
          <Link href="/explore?tab=markets" className={styles["backLink"]}>
            ← Back to Market
          </Link>
          <AiInsightsRail
            items={macroRegime?.insights.items ?? []}
            reason={macroRegime?.insights.reason ?? null}
            loading={insightsLoading}
            nowMs={effectiveNow}
            variant="page"
          />
          <p className={styles["footNote"]}>
            AI market narratives provided by CoinGecko API.{" "}
            <Link href="/explore?tab=markets">Market Data</Link> ·{" "}
            <Link href="/explore?tab=bundles">Sector bundles</Link>
          </p>
        </div>
      )}
    </div>
  );
}
