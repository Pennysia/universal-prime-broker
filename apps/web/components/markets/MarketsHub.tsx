"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ExploreToolbar } from "../pages/ExploreToolbar";
import type { MarketCalendarWire } from "./calendar-model";
import { DeepPoolsPanel } from "./DeepPoolsPanel";
import type { MarketHealthWire } from "./health-types";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import { MarketsArticlesSection } from "./MarketsArticlesSection";
import { MarketsCalendarSection } from "./MarketsCalendarSection";
import styles from "./MarketsHub.module.css";
import { type MarketsNewsFeed, MarketsNewsHub } from "./MarketsNewsHub";
import { MARKETS_SECTIONS, type MarketsSectionId, MarketsSectionTabs } from "./MarketsSectionTabs";
import { TrendingPoolsCard } from "./MarketsTrendingPools";
import type { MacroRegimeWire } from "./macro-regime-types";
import {
  buildMarketsUrl,
  parseMarketsNewsFeedFromUrl,
  parseMarketsSectionFromUrl,
} from "./markets-url";
import { TreasuriesPanel, type TreasuriesWire } from "./TreasuriesPanel";
import type { LaunchpadToken } from "./types";

export type { MarketsNewsFeed, MarketsSectionId };
export { buildMarketsUrl, parseMarketsNewsFeedFromUrl, parseMarketsSectionFromUrl };

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsHubProps {
  /** When true (inside `/explore?tab=markets`), renders ExploreToolbar capsules directly in Explore's flow. */
  readonly embedded?: boolean;
  readonly initialSection?: MarketsSectionId;
  readonly initialNewsFeed?: MarketsNewsFeed;
  readonly initialHealth?: MarketHealthWire | null;
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialMacroRegime?: MacroRegimeWire | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
  readonly initialCalendar?: MarketCalendarWire | null;
  readonly initialTreasuries?: TreasuriesWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** Tabbed Market Data hub: Overview, DEX Pools, Treasuries, Calendar, News & Insights, and Articles. */
export function MarketsHub({
  embedded = false,
  initialSection = "overview",
  initialNewsFeed = "all",
  initialHealth,
  initialIntelligence,
  initialMacroRegime,
  initialUniverse,
  initialCalendar,
  initialTreasuries,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
  const [activeSection, setActiveSection] = useState<MarketsSectionId>(initialSection);
  const [newsFeed, setNewsFeed] = useState<MarketsNewsFeed>(initialNewsFeed);
  const [intelligence, setIntelligence] = useState<MarketIntelligenceWire | null>(
    initialIntelligence ?? null,
  );
  const [loading, setLoading] = useState(initialIntelligence === undefined);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      const init: RequestInit =
        signal === undefined
          ? { headers: { accept: "application/json" } }
          : { headers: { accept: "application/json" }, signal };
      try {
        const intelRes = await fetchFn("/api/v1/market/intelligence", init).catch(() => null);
        if (signal?.aborted) return;

        if (intelRes?.ok) {
          const body = (await intelRes.json().catch(() => null)) as MarketIntelligenceWire | null;
          if (body !== null && "observedAt" in body) {
            setIntelligence(body);
            return;
          }
        }
        setError("Live market intelligence feeds are temporarily unavailable.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [fetchFn],
  );

  const syncUrl = useCallback(
    (nextSection: MarketsSectionId, nextFeed: MarketsNewsFeed) => {
      if (typeof window === "undefined") return;
      const nextUrl = buildMarketsUrl(nextSection, nextFeed, embedded);
      if (
        `${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl
      ) {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [embedded],
  );

  const selectSection = useCallback(
    (nextSection: MarketsSectionId) => {
      setActiveSection(nextSection);
      syncUrl(nextSection, nextSection === "news" ? newsFeed : "all");
    },
    [newsFeed, syncUrl],
  );

  const selectNewsFeed = useCallback(
    (nextFeed: MarketsNewsFeed) => {
      setNewsFeed(nextFeed);
      syncUrl("news", nextFeed);
    },
    [syncUrl],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromUrl = () => {
      const target = parseMarketsSectionFromUrl(window.location.search, window.location.hash);
      if (target !== null) setActiveSection(target);
      if (target === "news") {
        setNewsFeed(parseMarketsNewsFeedFromUrl(window.location.search, window.location.hash));
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("hashchange", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("hashchange", syncFromUrl);
    };
  }, []);

  useEffect(() => {
    if (initialIntelligence !== undefined) return;
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [initialIntelligence, loadAll]);

  const effectiveNow = nowMs ?? intelligence?.observedAt ?? initialUniverse?.observedAt ?? 0;
  const resolvedInitialHealth =
    initialHealth !== undefined
      ? initialHealth
      : initialIntelligence !== undefined
        ? null
        : undefined;
  const activeTabLabel =
    MARKETS_SECTIONS.find((section) => section.id === activeSection)?.label ?? "Overview";

  const panelBody = (
    <>
      {error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          {error}
        </p>
      ) : null}

      <div
        role="tabpanel"
        id={`markets-panel-${activeSection}`}
        aria-labelledby={embedded ? undefined : `markets-tab-${activeSection}`}
        className={styles["tabPanelStack"]}
      >
        {activeSection === "overview" ? (
          <div id="overview">
            <MarketHealthTerminal
              fetchFn={fetchFn}
              {...(resolvedInitialHealth === undefined
                ? {}
                : { initialHealth: resolvedInitialHealth })}
            />
          </div>
        ) : activeSection === "pools" ? (
          <section id="pools" className={styles["section"]} aria-labelledby="pools-heading">
            <div className={styles["sectionHead"]}>
              <h2 id="pools-heading">Solana DEX pools</h2>
              <span className={styles["sectionHint"]}>
                Live on-chain liquidity &amp; order flow ·{" "}
                <Link href="/screener">Open Trading Screener →</Link>
              </span>
            </div>
            <TrendingPoolsCard pools={intelligence?.trendingPools ?? []} />
            <DeepPoolsPanel fetchFn={fetchFn} />
          </section>
        ) : activeSection === "treasuries" ? (
          <TreasuriesPanel
            fetchFn={fetchFn}
            {...(initialTreasuries !== undefined ? { initialData: initialTreasuries } : {})}
          />
        ) : activeSection === "calendar" ? (
          <MarketsCalendarSection
            nowMs={effectiveNow}
            fetchFn={fetchFn}
            {...(initialCalendar !== undefined
              ? { initialCalendar }
              : initialIntelligence !== undefined || initialUniverse !== undefined
                ? { initialCalendar: null }
                : {})}
          />
        ) : activeSection === "news" ? (
          <MarketsNewsHub
            news={intelligence?.news ?? []}
            loading={loading}
            nowMs={effectiveNow}
            activeFeed={newsFeed}
            onSelectFeed={selectNewsFeed}
            fetchFn={fetchFn}
            {...(initialMacroRegime !== undefined ? { initialMacroRegime } : {})}
          />
        ) : (
          <MarketsArticlesSection
            articles={intelligence?.articles ?? []}
            universe={initialUniverse ?? null}
            loading={loading}
            nowMs={effectiveNow}
            fetchFn={fetchFn}
          />
        )}
      </div>
    </>
  );

  if (embedded) {
    return (
      <>
        <ExploreToolbar
          category={activeSection}
          categories={MARKETS_SECTIONS}
          categoriesLabel="Filter market data"
          onSelectCategory={selectSection}
        />
        {panelBody}
      </>
    );
  }

  return (
    <article className={styles["page"]}>
      <header className={styles["sectionHeadBar"]}>
        <h1 className={styles["srOnly"]}>Markets · {activeTabLabel}</h1>
        <MarketsSectionTabs active={activeSection} onSelect={selectSection} />
      </header>
      {panelBody}
      <p className={styles["footNote"]}>
        Market health map, sectors, breadth, trending pools, treasuries, news, and articles powered
        by CoinGecko API. Missing values appear as — and are never synthesized.{" "}
        <Link href="/explore">Explore tokens</Link> · <Link href="/screener">Trading Screener</Link>{" "}
        · <Link href="/methodology">Methodology</Link> · <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
