"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { MarketCalendarWire } from "./calendar-model";
import { DeepPoolsPanel } from "./DeepPoolsPanel";
import type { MarketHealthWire } from "./health-types";
import type { MarketIntelligenceWire, TokenUniverseWire } from "./intelligence-types";
import { MarketHealthTerminal } from "./MarketHealthTerminal";
import { MarketsCalendarSection } from "./MarketsCalendarSection";
import { MarketsDiscoverStrip } from "./MarketsDiscoverStrip";
import styles from "./MarketsHub.module.css";
import { MarketsNewsSection } from "./MarketsNewsSection";
import { MARKETS_SECTIONS, type MarketsSectionId, MarketsSectionTabs } from "./MarketsSectionTabs";
import { TrendingPoolsCard } from "./MarketsTrendingPools";
import { MarketsUniverseTable } from "./MarketsUniverseTable";
import { RwaDeskPanel, type RwasWire } from "./RwaDeskPanel";
import { TreasuriesPanel, type TreasuriesWire } from "./TreasuriesPanel";
import type { LaunchpadToken, NewTokensResponse } from "./types";

export type { MarketsSectionId };

const VALID_SECTIONS: Readonly<Record<string, MarketsSectionId>> = {
  overview: "overview",
  discover: "discover",
  universe: "universe",
  pools: "pools",
  rwa: "rwa",
  rwas: "rwa",
  treasuries: "treasuries",
  calendar: "calendar",
  news: "news",
};

const HASH_TO_SECTION: Readonly<Record<string, MarketsSectionId>> = {
  "#overview": "overview",
  "#health": "overview",
  "#discover": "discover",
  "#universe": "universe",
  "#pools": "pools",
  "#rwa": "rwa",
  "#rwas": "rwa",
  "#treasuries": "treasuries",
  "#calendar": "calendar",
  "#events": "calendar",
  "#trending": "discover",
  "#movers": "overview",
  "#news": "news",
};

/** Parses `?tab=...` or `#discover`/`#universe`/`#pools`/`#calendar`/`#news` deep links into a section id. */
export function parseMarketsSectionFromUrl(search: string, hash: string): MarketsSectionId | null {
  const rawTab = new URLSearchParams(search).get("tab")?.trim().toLowerCase() ?? "";
  const fromQuery = VALID_SECTIONS[rawTab];
  if (fromQuery !== undefined) return fromQuery;
  return HASH_TO_SECTION[hash.trim().toLowerCase()] ?? null;
}

/** Builds clean shareable `/markets?...` URL omitting the default `overview` tab. */
export function buildMarketsUrl(section: MarketsSectionId): string {
  return section === "overview" ? "/markets" : `/markets?tab=${section}`;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export interface MarketsHubProps {
  readonly initialSection?: MarketsSectionId;
  readonly initialHealth?: MarketHealthWire | null;
  readonly initialIntelligence?: MarketIntelligenceWire | null;
  readonly initialUniverse?: TokenUniverseWire | null;
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
  readonly initialCalendar?: MarketCalendarWire | null;
  readonly initialRwas?: RwasWire | null;
  readonly initialTreasuries?: TreasuriesWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/** `/markets` tabbed intelligence hub: Overview, Discover, Universe, DEX Pools, Calendar, and News subpages. */
export function MarketsHub({
  initialSection = "overview",
  initialHealth,
  initialIntelligence,
  initialUniverse,
  initialNewTokens,
  initialCalendar,
  initialRwas,
  initialTreasuries,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsHubProps) {
  const [activeSection, setActiveSection] = useState<MarketsSectionId>(initialSection);
  const [intelligence, setIntelligence] = useState<MarketIntelligenceWire | null>(
    initialIntelligence ?? null,
  );
  const [universe, setUniverse] = useState<TokenUniverseWire | null>(initialUniverse ?? null);
  const [newTokens, setNewTokens] = useState<readonly LaunchpadToken[] | null>(
    initialNewTokens ?? null,
  );
  const [loading, setLoading] = useState(
    initialIntelligence === undefined && initialUniverse === undefined,
  );
  const [loadingNew, setLoadingNew] = useState(
    initialNewTokens === undefined &&
      initialIntelligence === undefined &&
      initialUniverse === undefined,
  );
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadingNew(true);
      setError(null);
      const init: RequestInit =
        signal === undefined
          ? { headers: { accept: "application/json" } }
          : { headers: { accept: "application/json" }, signal };
      try {
        const [intelRes, uniRes, newRes] = await Promise.all([
          fetchFn("/api/v1/market/intelligence", init).catch(() => null),
          fetchFn("/api/v1/tokens/universe?limit=300", init).catch(() => null),
          fetchFn("/api/v1/new-tokens?filter=all", init).catch(() => null),
        ]);
        if (signal?.aborted) return;

        let loadedAny = false;
        if (intelRes?.ok) {
          const body = (await intelRes.json().catch(() => null)) as MarketIntelligenceWire | null;
          if (body !== null && "observedAt" in body) {
            setIntelligence(body);
            loadedAny = true;
          }
        }
        if (uniRes?.ok) {
          const body = (await uniRes.json().catch(() => null)) as TokenUniverseWire | null;
          if (body !== null && Array.isArray(body.tokens)) {
            setUniverse(body);
            loadedAny = true;
          }
        }
        if (newRes?.ok) {
          const body = (await newRes.json().catch(() => null)) as NewTokensResponse | null;
          if (body !== null && Array.isArray(body.tokens)) {
            setNewTokens(body.tokens);
          }
        }
        if (!loadedAny) {
          setError("Live market intelligence feeds are temporarily unavailable.");
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLoadingNew(false);
        }
      }
    },
    [fetchFn],
  );

  const selectSection = useCallback((nextSection: MarketsSectionId) => {
    setActiveSection(nextSection);
    if (typeof window === "undefined") return;
    const nextUrl = buildMarketsUrl(nextSection);
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromUrl = () => {
      const target = parseMarketsSectionFromUrl(window.location.search, window.location.hash);
      if (target !== null) setActiveSection(target);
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
    if (initialIntelligence !== undefined || initialUniverse !== undefined) return;
    const ctrl = new AbortController();
    void loadAll(ctrl.signal);
    return () => ctrl.abort();
  }, [initialIntelligence, initialUniverse, loadAll]);

  const effectiveNow = nowMs ?? intelligence?.observedAt ?? universe?.observedAt ?? 0;
  const resolvedInitialHealth =
    initialHealth !== undefined
      ? initialHealth
      : initialIntelligence !== undefined || initialUniverse !== undefined
        ? null
        : undefined;
  const activeTabLabel =
    MARKETS_SECTIONS.find((section) => section.id === activeSection)?.label ?? "Overview";

  return (
    <article className={styles["page"]}>
      <header className={styles["sectionHeadBar"]}>
        <h1 className={styles["srOnly"]}>Markets · {activeTabLabel}</h1>
        <MarketsSectionTabs active={activeSection} onSelect={selectSection} />
      </header>

      {error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          {error}
        </p>
      ) : null}

      <div
        role="tabpanel"
        id={`markets-panel-${activeSection}`}
        aria-labelledby={`markets-tab-${activeSection}`}
        className={styles["tabPanelStack"]}
      >
        {activeSection === "overview" ? (
          <div id="overview">
            <MarketHealthTerminal
              fetchFn={fetchFn}
              onSeeAllUniverse={() => selectSection("universe")}
              {...(resolvedInitialHealth === undefined
                ? {}
                : { initialHealth: resolvedInitialHealth })}
            />
          </div>
        ) : activeSection === "discover" ? (
          <MarketsDiscoverStrip
            universe={universe}
            newTokens={newTokens}
            loadingUniverse={loading}
            loadingNew={loadingNew}
            nowMs={effectiveNow}
          />
        ) : activeSection === "universe" ? (
          <MarketsUniverseTable universe={universe} loading={loading} />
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
        ) : activeSection === "rwa" ? (
          <RwaDeskPanel
            fetchFn={fetchFn}
            {...(initialRwas !== undefined ? { initialData: initialRwas } : {})}
          />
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
        ) : (
          <MarketsNewsSection
            news={intelligence?.news ?? []}
            nowMs={effectiveNow}
            allNewsHref="/news"
            showEmpty
          />
        )}
      </div>

      <p className={styles["footNote"]}>
        Market health map, sectors, breadth, trending pools, ecosystem markets, and news powered by
        CoinGecko API. Missing values appear as — and are never synthesized.{" "}
        <Link href="/screener">Trading Screener</Link> · <Link href="/news">All news</Link> ·{" "}
        <Link href="/methodology">Methodology</Link> · <Link href="/perps">Solana Perps</Link>
      </p>
    </article>
  );
}
